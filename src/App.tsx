import { useCallback, useEffect, useRef, useState } from 'react';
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
import {
  AuthScreen,
  type AuthAlertState,
  type AuthScreenMode,
} from './components/AuthScreen';
import { StudioView, type NewPuzzleLaunchConfig } from './components/StudioView';
import { PuzzleWorkspace } from './components/PuzzleWorkspace';

interface UnsavedPuzzleMeta {
  imageBlob: Blob;
  thumbnailBlob: Blob;
  sampleUrl?: string;
  width: number;
  height: number;
}

interface ActiveSession {
  id: string;
  title: string;
  imageUrl: string;
  baked: BakedPuzzleAtlasResult;
  initialState: PuzzleState;
  isSavedToCloud: boolean;
  unsavedMeta?: UnsavedPuzzleMeta;
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authAlert, setAuthAlert] = useState<AuthAlertState | null>(null);

  // Dedicated Sign Up / Log In screen state
  const [authScreenOpen, setAuthScreenOpen] = useState(false);
  const [authScreenMode, setAuthScreenMode] = useState<AuthScreenMode>('signup');

  const [session, setSession] = useState<ActiveSession | null>(null);
  const [library, setLibrary] = useState<PuzzleLibraryEntry[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [progressInfo, setProgressInfo] = useState<{ percent: number; message: string } | null>(null);

  const latestStateRef = useRef<PuzzleState | null>(null);
  const syncingUnsavedIdRef = useRef<string | null>(null);

  const disposeSessionResources = useCallback((oldSession: ActiveSession | null) => {
    if (!oldSession) return;
    URL.revokeObjectURL(oldSession.imageUrl);
    for (const bmp of [...oldSession.baked.atlases, ...oldSession.baked.maskAtlases]) {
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
      setAuthScreenOpen(false);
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

  // When a player signs up or logs in while playing an unsaved puzzle, immediately
  // save their active board (with current piece positions, trays, and timer) to Firestore!
  useEffect(() => {
    if (!user || !session || session.isSavedToCloud || !session.unsavedMeta) return;
    if (syncingUnsavedIdRef.current === session.id) return;

    syncingUnsavedIdRef.current = session.id;
    const meta = session.unsavedMeta;
    const currentState =
      latestStateRef.current?.id === session.id
        ? latestStateRef.current
        : session.initialState;

    void createCloudPuzzle({
      uid: user.uid,
      id: session.id,
      title: session.title,
      imageBlob: meta.imageBlob,
      thumbnailBlob: meta.thumbnailBlob,
      sampleUrl: meta.sampleUrl,
      width: meta.width,
      height: meta.height,
      initialState: currentState,
    })
      .then(() => {
        setSession((prev) => {
          if (!prev || prev.id !== session.id) return prev;
          return {
            ...prev,
            isSavedToCloud: true,
            unsavedMeta: undefined,
          };
        });
      })
      .catch(() => {
        setAuthAlert({
          message: 'Signed in, but could not save your active puzzle yet. Please try again.',
          needsStandaloneBrowser: false,
          standaloneUrl: getStandaloneBrowserUrl(),
        });
      })
      .finally(() => {
        if (syncingUnsavedIdRef.current === session.id) {
          syncingUnsavedIdRef.current = null;
        }
      });
  }, [user, session]);

  const handleOpenAuthScreen = useCallback((mode: AuthScreenMode) => {
    setAuthAlert(null);
    setAuthScreenMode(mode);
    setAuthScreenOpen(true);
  }, []);

  const handleContinueWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthAlert(null);
    try {
      const outcome = await signInWithGoogle();
      if (outcome.user) {
        setAuthScreenOpen(false);
      } else if (outcome.errorMessage) {
        setAuthAlert({
          message: outcome.errorMessage,
          needsStandaloneBrowser: outcome.needsStandaloneBrowser,
          standaloneUrl: outcome.standaloneUrl,
        });
      }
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
      latestStateRef.current = null;
    } finally {
      setAuthBusy(false);
    }
  }, [disposeSessionResources]);

  const handleStartNewPuzzle = async (config: NewPuzzleLaunchConfig) => {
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
      const activeUser = auth.currentUser;
      let savedToCloud = false;

      // Signed-in players save immediately to Firestore; signed-out players jump straight
      // into the puzzle and are gently invited to sign up / log in after starting!
      if (activeUser) {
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
        savedToCloud = true;
      }

      const imageUrl = URL.createObjectURL(config.imageBlob);
      latestStateRef.current = initialState;

      setSession((prev) => {
        disposeSessionResources(prev);
        return {
          id,
          title: config.title,
          imageUrl,
          baked,
          initialState,
          isSavedToCloud: savedToCloud,
          unsavedMeta: savedToCloud
            ? undefined
            : {
                imageBlob: config.imageBlob,
                thumbnailBlob: config.thumbnailBlob,
                sampleUrl: config.sampleUrl,
                width: config.width,
                height: config.height,
              },
        };
      });
    } catch (err) {
      setAuthAlert({
        message:
          err instanceof Error && !err.message.startsWith('{')
            ? err.message
            : 'Could not start or save your puzzle. Please try again.',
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
      handleOpenAuthScreen('login');
      return;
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

      const baked = await slicePuzzleInWorker({
        imageBlob: loaded.imageBlob,
        rows: loaded.state.settings.rows,
        cols: loaded.state.settings.cols,
        seed: loaded.state.settings.seed,
        runAutoSort: false,
        edgeDetection: loaded.state.settings.edgeDetection,
        onProgress: ({ percent, message }) => setProgressInfo({ percent, message }),
      });

      const imageUrl = URL.createObjectURL(loaded.imageBlob);
      const resumedState: PuzzleState = {
        ...loaded.state,
        hasPlayedIntro: true,
      };
      latestStateRef.current = resumedState;

      setSession((prev) => {
        disposeSessionResources(prev);
        return {
          id: loaded.state.id,
          title: loaded.title || 'Saved Puzzle',
          imageUrl,
          baked,
          initialState: resumedState,
          isSavedToCloud: true,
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
    if (!session) return;

    setIsBusy(true);
    setProgressInfo({ percent: 10, message: 'Shuffling pieces for replay…' });
    try {
      let imageBlob: Blob;
      let baseSettings = session.initialState.settings;
      let title = session.title;

      if (session.isSavedToCloud && auth.currentUser) {
        const loaded = await loadCloudPuzzle(session.id);
        if (!loaded) return;
        imageBlob = loaded.imageBlob;
        baseSettings = loaded.state.settings;
        title = loaded.title;
      } else if (session.unsavedMeta) {
        imageBlob = session.unsavedMeta.imageBlob;
      } else {
        return;
      }

      const freshSeed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
      const nextSettings: PuzzleSettings = { ...baseSettings, seed: freshSeed };

      const baked = await slicePuzzleInWorker({
        imageBlob,
        rows: nextSettings.rows,
        cols: nextSettings.cols,
        seed: freshSeed,
        runAutoSort: nextSettings.sortingMode === 'auto',
        edgeDetection: nextSettings.edgeDetection,
        onProgress: ({ percent, message }) => setProgressInfo({ percent, message }),
      });

      const freshState = createInitialPuzzleState({
        id: session.id,
        settings: nextSettings,
        baked,
      });

      if (session.isSavedToCloud && auth.currentUser) {
        await saveCloudPuzzleStateImmediate(freshState);
      }

      const imageUrl = URL.createObjectURL(imageBlob);
      latestStateRef.current = freshState;

      setSession((prev) => {
        disposeSessionResources(prev);
        return {
          id: session.id,
          title,
          imageUrl,
          baked,
          initialState: freshState,
          isSavedToCloud: session.isSavedToCloud,
          unsavedMeta: session.unsavedMeta,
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
    latestStateRef.current = null;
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

  const hasUnsavedPuzzle = Boolean(session && !session.isSavedToCloud);

  return (
    <>
      {session ? (
        <PuzzleWorkspace
          key={`${session.id}-${session.initialState.settings.seed}`}
          title={session.title}
          imageUrl={session.imageUrl}
          baked={session.baked}
          initialState={session.initialState}
          user={user}
          authBusy={authBusy}
          savedCount={library.length}
          isSavedToCloud={session.isSavedToCloud}
          onStateChange={(next) => {
            latestStateRef.current = next;
          }}
          onOpenAuth={handleOpenAuthScreen}
          onSignOut={() => void handleSignOut()}
          onExitToLibrary={handleExitToLibrary}
          onReplayPuzzle={() => void handleReplayPuzzle()}
        />
      ) : (
        <StudioView
          user={user}
          authReady={authReady}
          authBusy={authBusy}
          authAlert={!authScreenOpen ? authAlert : null}
          library={library}
          isBusy={isBusy}
          progressInfo={progressInfo}
          onOpenAuth={handleOpenAuthScreen}
          onSignOut={() => void handleSignOut()}
          onDismissAuthAlert={() => setAuthAlert(null)}
          onStartNewPuzzle={(cfg) => void handleStartNewPuzzle(cfg)}
          onResumePuzzle={(id) => void handleResumePuzzle(id)}
          onDeletePuzzle={(id) => void handleDeletePuzzle(id)}
        />
      )}

      <AuthScreen
        isOpen={authScreenOpen}
        mode={authScreenMode}
        authBusy={authBusy}
        authAlert={authAlert}
        hasUnsavedPuzzle={hasUnsavedPuzzle}
        onChangeMode={(nextMode) => {
          setAuthAlert(null);
          setAuthScreenMode(nextMode);
        }}
        onContinueWithGoogle={() => void handleContinueWithGoogle()}
        onClose={() => setAuthScreenOpen(false)}
        onDismissAlert={() => setAuthAlert(null)}
      />
    </>
  );
}

export default App;
