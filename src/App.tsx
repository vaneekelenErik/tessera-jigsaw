import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import type {
  BakedPuzzleAtlasResult,
  PuzzleLibraryEntry,
  PuzzleSettings,
  PuzzleState,
} from './types/puzzle';
import { slicePuzzleInWorker } from './engine/workerClient';
import { createInitialPuzzleState } from './engine/puzzleFactory';
import {
  auth,
  getStandaloneBrowserUrl,
  signInWithGoogle,
  signOutUser,
} from './firebase';
import {
  createCloudPuzzle,
  deleteCloudPuzzle,
  loadCloudPuzzle,
  saveCloudPuzzleStateImmediate,
  subscribeUserPuzzles,
} from './storage/cloudPuzzles';
import { StudioView, type AuthAlertState, type NewPuzzleLaunchConfig } from './components/StudioView';
import { PuzzleWorkspace } from './components/PuzzleWorkspace';

interface ActiveSession {
  id: string;
  title: string;
  imageUrl: string;
  baked: BakedPuzzleAtlasResult;
  initialState: PuzzleState;
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authAlert, setAuthAlert] = useState<AuthAlertState | null>(null);

  const [session, setSession] = useState<ActiveSession | null>(null);
  const [library, setLibrary] = useState<PuzzleLibraryEntry[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [progressInfo, setProgressInfo] = useState<{ percent: number; message: string } | null>(null);

  const disposeSessionResources = useCallback((oldSession: ActiveSession | null) => {
    if (!oldSession) return;
    URL.revokeObjectURL(oldSession.imageUrl);
    for (const bmp of oldSession.baked.atlases) {
      try {
        bmp.close();
      } catch {
        // already closed or transferred
      }
    }
  }, []);

  // Gate all Firestore puzzle queries strictly inside onAuthStateChanged
  useEffect(() => {
    let unsubPuzzles: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, (nextUser) => {
      if (unsubPuzzles) {
        unsubPuzzles();
        unsubPuzzles = null;
      }

      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        setLibrary([]);
        return;
      }

      setAuthAlert(null);
      unsubPuzzles = subscribeUserPuzzles(
        nextUser.uid,
        (entries) => {
          setLibrary(entries);
        },
        () => {
          setAuthAlert({
            message: 'Unable to sync your saved puzzles right now. Please try reloading.',
            needsStandaloneBrowser: false,
            standaloneUrl: getStandaloneBrowserUrl(),
          });
        }
      );
    });

    return () => {
      if (unsubPuzzles) unsubPuzzles();
      unsubAuth();
    };
  }, []);

  const handleSignIn = useCallback(async (): Promise<User | null> => {
    setAuthBusy(true);
    setAuthAlert(null);
    try {
      const outcome = await signInWithGoogle();
      if (!outcome.user && outcome.errorMessage) {
        setAuthAlert({
          message: outcome.errorMessage,
          needsStandaloneBrowser: outcome.needsStandaloneBrowser,
          standaloneUrl: outcome.standaloneUrl,
        });
      }
      return outcome.user;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    setAuthBusy(true);
    try {
      await signOutUser();
      setSession((prev) => {
        disposeSessionResources(prev);
        return null;
      });
    } finally {
      setAuthBusy(false);
    }
  }, [disposeSessionResources]);

  const handleStartNewPuzzle = async (config: NewPuzzleLaunchConfig) => {
    // Deferred Sign-In on Save: let visitors configure freely, then sign in with Google on first save
    let activeUser = auth.currentUser;
    if (!activeUser) {
      activeUser = await handleSignIn();
      if (!activeUser) return;
    }

    setIsBusy(true);
    setAuthAlert(null);
    setProgressInfo({ percent: 4, message: 'Preparing your puzzle…' });

    try {
      const id = `puz-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;

      const settings: PuzzleSettings = {
        targetPieceCount: config.targetPieceCount,
        rows: config.rows,
        cols: config.cols,
        rotationEnabled: config.rotationEnabled,
        sortingMode: config.sortingMode,
        edgeDetection: config.edgeDetection,
        initialPlacement: config.initialPlacement,
        seed,
        matTheme: config.matTheme,
      };

      const baked = await slicePuzzleInWorker({
        imageBlob: config.imageBlob,
        rows: settings.rows,
        cols: settings.cols,
        seed: settings.seed,
        runAutoSort: settings.sortingMode === 'auto',
        edgeDetection: settings.edgeDetection,
        onProgress: ({ percent, message }) => setProgressInfo({ percent, message }),
      });

      const initialState = createInitialPuzzleState({ id, settings, baked });

      setProgressInfo({ percent: 94, message: 'Saving to your puzzle library…' });

      await createCloudPuzzle({
        uid: activeUser.uid,
        id,
        title: config.title,
        imageBlob: config.imageBlob,
        thumbnailBlob: config.thumbnailBlob,
        sampleUrl: config.sampleUrl,
        width: config.width,
        height: config.height,
        initialState,
      });

      const imageUrl = URL.createObjectURL(config.imageBlob);

      setSession((prev) => {
        disposeSessionResources(prev);
        return {
          id,
          title: config.title,
          imageUrl,
          baked,
          initialState,
        };
      });
    } catch (err) {
      setAuthAlert({
        message:
          err instanceof Error && !err.message.startsWith('{')
            ? err.message
            : 'Could not save your puzzle to your account. Please try again.',
        needsStandaloneBrowser: false,
        standaloneUrl: getStandaloneBrowserUrl(),
      });
    } finally {
      setIsBusy(false);
      setProgressInfo(null);
    }
  };

  const handleResumePuzzle = async (puzzleId: string) => {
    if (!auth.currentUser) {
      const signedIn = await handleSignIn();
      if (!signedIn) return;
    }

    setIsBusy(true);
    setAuthAlert(null);
    setProgressInfo({ percent: 8, message: 'Opening saved puzzle…' });

    try {
      const loaded = await loadCloudPuzzle(puzzleId);
      if (!loaded) {
        setAuthAlert({
          message: 'That saved puzzle could not be found.',
          needsStandaloneBrowser: false,
          standaloneUrl: getStandaloneBrowserUrl(),
        });
        return;
      }

      // Deterministically reconstruct the exact same Bézier sprites & OKLab features from stored seed
      const baked = await slicePuzzleInWorker({
        imageBlob: loaded.imageBlob,
        rows: loaded.state.settings.rows,
        cols: loaded.state.settings.cols,
        seed: loaded.state.settings.seed,
        runAutoSort: false, // Trays & piece assignments are already persisted in loaded.state
        edgeDetection: loaded.state.settings.edgeDetection,
        onProgress: ({ percent, message }) => setProgressInfo({ percent, message }),
      });

      const imageUrl = URL.createObjectURL(loaded.imageBlob);

      setSession((prev) => {
        disposeSessionResources(prev);
        return {
          id: loaded.state.id,
          title: loaded.title || 'Saved Puzzle',
          imageUrl,
          baked,
          initialState: {
            ...loaded.state,
            hasPlayedIntro: true,
          },
        };
      });
    } catch (err) {
      setAuthAlert({
        message:
          err instanceof Error && !err.message.startsWith('{')
            ? err.message
            : 'Could not open that saved puzzle. Please try again.',
        needsStandaloneBrowser: false,
        standaloneUrl: getStandaloneBrowserUrl(),
      });
    } finally {
      setIsBusy(false);
      setProgressInfo(null);
    }
  };

  const handleReplayPuzzle = async () => {
    if (!session || !auth.currentUser) return;
    const currentId = session.id;

    setIsBusy(true);
    setProgressInfo({ percent: 10, message: 'Shuffling pieces for replay…' });
    try {
      const loaded = await loadCloudPuzzle(currentId);
      if (!loaded) return;

      const freshSeed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
      const nextSettings: PuzzleSettings = { ...loaded.state.settings, seed: freshSeed };

      const baked = await slicePuzzleInWorker({
        imageBlob: loaded.imageBlob,
        rows: nextSettings.rows,
        cols: nextSettings.cols,
        seed: freshSeed,
        runAutoSort: nextSettings.sortingMode === 'auto',
        edgeDetection: nextSettings.edgeDetection,
        onProgress: ({ percent, message }) => setProgressInfo({ percent, message }),
      });

      const freshState = createInitialPuzzleState({
        id: loaded.state.id,
        settings: nextSettings,
        baked,
      });

      await saveCloudPuzzleStateImmediate(freshState);
      const imageUrl = URL.createObjectURL(loaded.imageBlob);

      setSession((prev) => {
        disposeSessionResources(prev);
        return {
          id: loaded.state.id,
          title: loaded.title,
          imageUrl,
          baked,
          initialState: freshState,
        };
      });
    } finally {
      setIsBusy(false);
      setProgressInfo(null);
    }
  };

  const handleExitToLibrary = () => {
    setSession((prev) => {
      disposeSessionResources(prev);
      return null;
    });
  };

  const handleDeletePuzzle = async (puzzleId: string) => {
    if (!auth.currentUser) return;
    try {
      await deleteCloudPuzzle(puzzleId);
    } catch {
      setAuthAlert({
        message: 'Could not delete that puzzle right now. Please try again.',
        needsStandaloneBrowser: false,
        standaloneUrl: getStandaloneBrowserUrl(),
      });
    }
  };

  if (session) {
    return (
      <PuzzleWorkspace
        key={`${session.id}-${session.initialState.settings.seed}`}
        title={session.title}
        imageUrl={session.imageUrl}
        baked={session.baked}
        initialState={session.initialState}
        onExitToLibrary={handleExitToLibrary}
        onReplayPuzzle={() => void handleReplayPuzzle()}
      />
    );
  }

  return (
    <StudioView
      user={user}
      authReady={authReady}
      authBusy={authBusy}
      authAlert={authAlert}
      library={library}
      isBusy={isBusy}
      progressInfo={progressInfo}
      onSignIn={() => void handleSignIn()}
      onSignOut={() => void handleSignOut()}
      onDismissAuthAlert={() => setAuthAlert(null)}
      onStartNewPuzzle={(cfg) => void handleStartNewPuzzle(cfg)}
      onResumePuzzle={(id) => void handleResumePuzzle(id)}
      onDeletePuzzle={(id) => void handleDeletePuzzle(id)}
    />
  );
}

export default App;
