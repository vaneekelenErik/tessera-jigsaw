import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BakedPuzzleAtlasResult,
  PuzzleAsset,
  PuzzleLibraryEntry,
  PuzzleSettings,
  PuzzleState,
} from './types/puzzle';
import { slicePuzzleInWorker } from './engine/workerClient';
import { createInitialPuzzleState } from './engine/puzzleFactory';
import {
  deletePuzzle,
  getPuzzleAsset,
  getPuzzleState,
  listSavedPuzzles,
  savePuzzleAsset,
  savePuzzleStateImmediate,
} from './storage/db';
import { StudioView, type NewPuzzleLaunchConfig } from './components/StudioView';
import { PuzzleWorkspace } from './components/PuzzleWorkspace';

interface ActiveSession {
  id: string;
  title: string;
  imageUrl: string;
  baked: BakedPuzzleAtlasResult;
  initialState: PuzzleState;
}

export function App() {
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [library, setLibrary] = useState<PuzzleLibraryEntry[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [progressInfo, setProgressInfo] = useState<{ percent: number; message: string } | null>(null);

  const libraryUrlsRef = useRef<string[]>([]);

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

  const refreshLibrary = useCallback(async () => {
    try {
      const entries = await listSavedPuzzles();
      // Revoke old library thumbnail object URLs before replacing (iOS Safari hygiene)
      for (const oldUrl of libraryUrlsRef.current) {
        URL.revokeObjectURL(oldUrl);
      }
      libraryUrlsRef.current = entries
        .map((e) => e.thumbnailUrl)
        .filter((u): u is string => Boolean(u));
      setLibrary(entries);
    } catch {
      setLibrary([]);
    }
  }, []);

  useEffect(() => {
    void refreshLibrary();
    return () => {
      for (const u of libraryUrlsRef.current) URL.revokeObjectURL(u);
    };
  }, [refreshLibrary]);

  const handleStartNewPuzzle = async (config: NewPuzzleLaunchConfig) => {
    setIsBusy(true);
    setProgressInfo({ percent: 4, message: 'Starting Web Worker slicer…' });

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

      const asset: PuzzleAsset = {
        id,
        title: config.title,
        imageBlob: config.imageBlob,
        thumbnailBlob: config.thumbnailBlob,
        imageWidth: config.width,
        imageHeight: config.height,
        createdAt: Date.now(),
      };

      // Split IndexedDB persistence: write asset once + initial lightweight state
      await savePuzzleAsset(asset);
      await savePuzzleStateImmediate(initialState);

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
    } finally {
      setIsBusy(false);
      setProgressInfo(null);
    }
  };

  const handleResumePuzzle = async (puzzleId: string) => {
    setIsBusy(true);
    setProgressInfo({ percent: 8, message: 'Loading saved puzzle from IndexedDB…' });

    try {
      const [asset, savedState] = await Promise.all([
        getPuzzleAsset(puzzleId),
        getPuzzleState(puzzleId),
      ]);
      if (!asset || !savedState) {
        await refreshLibrary();
        return;
      }

      // Deterministically reconstruct the exact same Bézier sprites & OKLab features from stored seed
      const baked = await slicePuzzleInWorker({
        imageBlob: asset.imageBlob,
        rows: savedState.settings.rows,
        cols: savedState.settings.cols,
        seed: savedState.settings.seed,
        runAutoSort: false, // Trays & piece assignments are already persisted in savedState!
        edgeDetection: savedState.settings.edgeDetection,
        onProgress: ({ percent, message }) => setProgressInfo({ percent, message }),
      });

      const imageUrl = URL.createObjectURL(asset.imageBlob);

      setSession((prev) => {
        disposeSessionResources(prev);
        return {
          id: asset.id,
          title: asset.title || 'Saved Puzzle',
          imageUrl,
          baked,
          initialState: {
            ...savedState,
            hasPlayedIntro: true,
          },
        };
      });
    } finally {
      setIsBusy(false);
      setProgressInfo(null);
    }
  };

  const handleReplayPuzzle = async () => {
    if (!session) return;
    const currentId = session.id;
    const asset = await getPuzzleAsset(currentId);
    const savedState = await getPuzzleState(currentId);
    if (!asset || !savedState) return;

    setIsBusy(true);
    setProgressInfo({ percent: 10, message: 'Shuffling pieces for replay…' });
    try {
      const freshSeed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
      const nextSettings: PuzzleSettings = { ...savedState.settings, seed: freshSeed };

      const baked = await slicePuzzleInWorker({
        imageBlob: asset.imageBlob,
        rows: nextSettings.rows,
        cols: nextSettings.cols,
        seed: freshSeed,
        runAutoSort: nextSettings.sortingMode === 'auto',
        edgeDetection: nextSettings.edgeDetection,
        onProgress: ({ percent, message }) => setProgressInfo({ percent, message }),
      });

      const freshState = createInitialPuzzleState({
        id: asset.id,
        settings: nextSettings,
        baked,
      });

      await savePuzzleStateImmediate(freshState);
      const imageUrl = URL.createObjectURL(asset.imageBlob);

      setSession((prev) => {
        disposeSessionResources(prev);
        return {
          id: asset.id,
          title: asset.title,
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
    void refreshLibrary();
  };

  const handleDeletePuzzle = async (puzzleId: string) => {
    await deletePuzzle(puzzleId);
    await refreshLibrary();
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
      library={library}
      isBusy={isBusy}
      progressInfo={progressInfo}
      onStartNewPuzzle={(cfg) => void handleStartNewPuzzle(cfg)}
      onResumePuzzle={(id) => void handleResumePuzzle(id)}
      onDeletePuzzle={(id) => void handleDeletePuzzle(id)}
    />
  );
}

export default App;
