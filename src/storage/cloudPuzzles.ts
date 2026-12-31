import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { computeProgressStats } from '../engine/unionFind';
import type {
  PieceState,
  PuzzleLibraryEntry,
  PuzzleSettings,
  PuzzleState,
  Tray,
} from '../types/puzzle';
import { deletePuzzle as deleteLocalCachePuzzle } from './db';
import { photoStorageProvider, type PhotoStorageKind } from './photoStorage';

export interface SavedPuzzleDoc {
  ownerId: string;
  title: string;
  imageWidth: number;
  imageHeight: number;
  photoStorageKind: PhotoStorageKind;
  photoSource: string;
  thumbnailDataUrl?: string;
  createdAt: number;
  updatedAt: number;
  elapsedSeconds: number;
  completed: boolean;
  hasPlayedIntro?: boolean;
  totalPieces: number;
  placedConnections: number;
  progressPercent: number;
  settings: PuzzleSettings;
  trays: Tray[];
  piecesJson: string;
}

function sanitizeTitle(title: string): string {
  const cleaned = title.trim().slice(0, 80);
  return cleaned.length > 0 ? cleaned : 'Personal Photo';
}

function sanitizeTrays(trays: Tray[]): Tray[] {
  return trays.slice(0, 30).map((t) => ({
    id: String(t.id).slice(0, 64),
    type: t.type,
    origin: t.origin,
    label: String(t.label).trim().slice(0, 48) || 'Tray',
    ...(t.hexColor ? { hexColor: String(t.hexColor).slice(0, 16) } : {}),
    iconId: String(t.iconId || 'layers').slice(0, 32),
    sortOrder: Math.round(t.sortOrder),
  }));
}

function docToLibraryEntry(id: string, data: SavedPuzzleDoc): PuzzleLibraryEntry {
  const thumbUrl =
    data.thumbnailDataUrl ||
    (data.photoStorageKind === 'sample' || data.photoStorageKind === 'r2_url'
      ? data.photoSource
      : undefined);

  return {
    id,
    title: data.title || 'Saved Puzzle',
    thumbnailUrl: thumbUrl,
    imageWidth: data.imageWidth,
    imageHeight: data.imageHeight,
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
    elapsedSeconds: data.elapsedSeconds,
    completed: data.completed,
    totalPieces: data.totalPieces,
    placedConnections: data.placedConnections,
    progressPercent: data.completed ? 100 : data.progressPercent,
    rows: data.settings.rows,
    cols: data.settings.cols,
    rotationEnabled: data.settings.rotationEnabled,
  };
}

/**
 * Attaches a scoped real-time Firestore listener for the signed-in user's puzzles.
 * Must only be called when `uid` is authenticated (`onAuthStateChanged`).
 */
export function subscribeUserPuzzles(
  uid: string,
  onUpdate: (entries: PuzzleLibraryEntry[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'puzzles'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snapshot) => {
      const entries: PuzzleLibraryEntry[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as SavedPuzzleDoc;
        if (data && data.settings) {
          entries.push(docToLibraryEntry(docSnap.id, data));
        }
      });
      entries.sort((a, b) => b.updatedAt - a.updatedAt);
      onUpdate(entries);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'puzzles');
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    }
  );
}

/**
 * Persists a newly created puzzle (photo + initial state) to Firestore.
 */
export async function createCloudPuzzle(params: {
  uid: string;
  id: string;
  title: string;
  imageBlob: Blob;
  thumbnailBlob?: Blob;
  sampleUrl?: string;
  width: number;
  height: number;
  initialState: PuzzleState;
}): Promise<void> {
  const now = Date.now();
  const safeTitle = sanitizeTitle(params.title);

  const storedPhoto = await photoStorageProvider.uploadPhoto({
    uid: params.uid,
    puzzleId: params.id,
    title: safeTitle,
    imageBlob: params.imageBlob,
    thumbnailBlob: params.thumbnailBlob,
    sampleUrl: params.sampleUrl,
    width: params.width,
    height: params.height,
    createdAt: now,
  });

  const stats = computeProgressStats(params.initialState.pieces);
  const piecesJson = JSON.stringify(params.initialState.pieces);
  const totalPieces = Math.max(1, Math.min(1200, Math.round(params.initialState.pieces.length)));
  const rawSettings = params.initialState.settings;
  const safeSettings: PuzzleSettings = {
    targetPieceCount: Math.max(4, Math.min(1200, Math.round(rawSettings.targetPieceCount))),
    rows: Math.max(2, Math.min(60, Math.round(rawSettings.rows))),
    cols: Math.max(2, Math.min(60, Math.round(rawSettings.cols))),
    rotationEnabled: Boolean(rawSettings.rotationEnabled),
    sortingMode: rawSettings.sortingMode,
    edgeDetection: rawSettings.edgeDetection,
    initialPlacement: rawSettings.initialPlacement,
    seed: Math.max(0, Math.trunc(rawSettings.seed)),
    matTheme: rawSettings.matTheme,
  };

  const docData: SavedPuzzleDoc = {
    ownerId: params.uid,
    title: safeTitle,
    imageWidth: Math.max(32, Math.min(8192, Math.round(params.width))),
    imageHeight: Math.max(32, Math.min(8192, Math.round(params.height))),
    photoStorageKind: storedPhoto.photoStorageKind,
    photoSource: storedPhoto.photoSource,
    ...(storedPhoto.thumbnailDataUrl ? { thumbnailDataUrl: storedPhoto.thumbnailDataUrl } : {}),
    createdAt: now,
    updatedAt: now,
    elapsedSeconds: Math.max(0, Math.round(params.initialState.elapsedSeconds)),
    completed: Boolean(params.initialState.completed || stats.isComplete),
    hasPlayedIntro: Boolean(params.initialState.hasPlayedIntro),
    totalPieces,
    placedConnections: Math.max(0, Math.min(totalPieces, Math.round(stats.placedOnBoard))),
    progressPercent: Math.max(
      0,
      Math.min(100, Math.round(params.initialState.completed ? 100 : stats.progressPercent))
    ),
    settings: safeSettings,
    trays: sanitizeTrays(params.initialState.trays),
    piecesJson,
  };

  const path = `puzzles/${params.id}`;
  try {
    await setDoc(doc(db, 'puzzles', params.id), docData);
  } catch (err) {
    if (storedPhoto.photoStorageKind === 'firestore_photo') {
      try {
        await photoStorageProvider.deletePhoto({
          puzzleId: params.id,
          photoStorageKind: storedPhoto.photoStorageKind,
          photoSource: storedPhoto.photoSource,
        });
      } catch {
        // ignore cleanup failure
      }
    }
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

/**
 * Updates mutable puzzle progress fields in Firestore without touching immutable
 * ownership or photo fields.
 */
export async function saveCloudPuzzleStateImmediate(state: PuzzleState): Promise<void> {
  const stats = computeProgressStats(state.pieces);
  const completed = Boolean(state.completed || stats.isComplete);
  const path = `puzzles/${state.id}`;

  try {
    await updateDoc(doc(db, 'puzzles', state.id), {
      updatedAt: Math.max(Date.now(), state.updatedAt || 0),
      elapsedSeconds: Math.max(0, Math.round(state.elapsedSeconds)),
      completed,
      hasPlayedIntro: Boolean(state.hasPlayedIntro),
      totalPieces: state.pieces.length,
      placedConnections: stats.placedOnBoard,
      progressPercent: completed ? 100 : stats.progressPercent,
      settings: state.settings,
      trays: sanitizeTrays(state.trays),
      piecesJson: JSON.stringify(state.pieces),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

/**
 * Loads a saved puzzle document and resolves its source photo Blob via PhotoStorageProvider.
 */
export async function loadCloudPuzzle(puzzleId: string): Promise<{
  title: string;
  imageBlob: Blob;
  state: PuzzleState;
} | null> {
  const path = `puzzles/${puzzleId}`;
  let snap;
  try {
    snap = await getDoc(doc(db, 'puzzles', puzzleId));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!snap.exists()) return null;
  const data = snap.data() as SavedPuzzleDoc;

  const pieces = JSON.parse(data.piecesJson) as PieceState[];
  const imageBlob = await photoStorageProvider.downloadPhoto({
    puzzleId,
    photoStorageKind: data.photoStorageKind,
    photoSource: data.photoSource,
  });

  const state: PuzzleState = {
    id: puzzleId,
    updatedAt: data.updatedAt,
    elapsedSeconds: data.elapsedSeconds,
    completed: data.completed,
    hasPlayedIntro: data.hasPlayedIntro ?? true,
    settings: data.settings,
    trays: data.trays,
    pieces,
  };

  return {
    title: data.title || 'Saved Puzzle',
    imageBlob,
    state,
  };
}

/**
 * Deletes both the puzzle state document and any custom photo document from Firestore,
 * plus local IndexedDB cache if present.
 */
export async function deleteCloudPuzzle(puzzleId: string): Promise<void> {
  const path = `puzzles/${puzzleId}`;
  let photoMeta: { photoStorageKind: PhotoStorageKind; photoSource: string } | null = null;

  try {
    const snap = await getDoc(doc(db, 'puzzles', puzzleId));
    if (snap.exists()) {
      const data = snap.data() as SavedPuzzleDoc;
      photoMeta = {
        photoStorageKind: data.photoStorageKind,
        photoSource: data.photoSource,
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  try {
    await deleteDoc(doc(db, 'puzzles', puzzleId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }

  if (photoMeta) {
    try {
      await photoStorageProvider.deletePhoto({
        puzzleId,
        photoStorageKind: photoMeta.photoStorageKind,
        photoSource: photoMeta.photoSource,
      });
    } catch {
      // Photo doc may already be absent; puzzle doc deletion already succeeded
    }
  }

  try {
    await deleteLocalCachePuzzle(puzzleId);
  } catch {
    // Ignore local cache cleanup errors
  }
}

/**
 * Creates a debounced Firestore state saver with explicit flush() on pagehide/unmount.
 */
export function createDebouncedCloudStateSaver(
  delayMs = 700,
  onSyncStatus?: (status: 'saving' | 'saved' | 'error') => void
) {
  let timer: number | null = null;
  let pendingState: PuzzleState | null = null;

  const flush = async () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
    if (!pendingState) return;
    const toWrite = pendingState;
    pendingState = null;
    onSyncStatus?.('saving');
    try {
      await saveCloudPuzzleStateImmediate(toWrite);
      onSyncStatus?.('saved');
    } catch {
      onSyncStatus?.('error');
    }
  };

  const schedule = (state: PuzzleState) => {
    pendingState = state;
    if (timer !== null) {
      window.clearTimeout(timer);
    }
    timer = window.setTimeout(() => {
      timer = null;
      void flush();
    }, delayMs);
  };

  return { schedule, flush };
}
