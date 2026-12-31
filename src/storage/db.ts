import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { PuzzleAsset, PuzzleLibraryEntry, PuzzleState } from '../types/puzzle';
import { computeProgressStats } from '../engine/unionFind';

const DB_NAME = 'tessera-jigsaw-db';
const DB_VERSION = 1;

interface TesseraDB extends DBSchema {
  puzzle_assets: {
    key: string;
    value: PuzzleAsset;
    indexes: { 'by-created': number };
  };
  puzzle_state: {
    key: string;
    value: PuzzleState;
    indexes: { 'by-updated': number };
  };
}

let dbPromise: Promise<IDBPDatabase<TesseraDB>> | null = null;

function getDb(): Promise<IDBPDatabase<TesseraDB>> {
  if (!dbPromise) {
    dbPromise = openDB<TesseraDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('puzzle_assets')) {
          const assets = db.createObjectStore('puzzle_assets', { keyPath: 'id' });
          assets.createIndex('by-created', 'createdAt');
        }
        if (!db.objectStoreNames.contains('puzzle_state')) {
          const states = db.createObjectStore('puzzle_state', { keyPath: 'id' });
          states.createIndex('by-updated', 'updatedAt');
        }
      },
    });
  }
  return dbPromise;
}

/**
 * Write-once asset persistence (`puzzle_assets` store).
 * Never re-writes multi-MB image blobs during gameplay.
 */
export async function savePuzzleAsset(asset: PuzzleAsset): Promise<void> {
  const db = await getDb();
  await db.put('puzzle_assets', asset);
}

export async function getPuzzleAsset(id: string): Promise<PuzzleAsset | undefined> {
  const db = await getDb();
  return db.get('puzzle_assets', id);
}

/**
 * Lightweight state persistence (`puzzle_state` store).
 */
export async function savePuzzleStateImmediate(state: PuzzleState): Promise<void> {
  const db = await getDb();
  await db.put('puzzle_state', {
    ...state,
    updatedAt: Date.now(),
  });
}

export async function getPuzzleState(id: string): Promise<PuzzleState | undefined> {
  const db = await getDb();
  return db.get('puzzle_state', id);
}

export async function deletePuzzle(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['puzzle_assets', 'puzzle_state'], 'readwrite');
  await Promise.all([
    tx.objectStore('puzzle_assets').delete(id),
    tx.objectStore('puzzle_state').delete(id),
    tx.done,
  ]);
}

export async function updateWasgijMetaProgress(
  id: string,
  patch: { unlockedHintCount?: 0 | 1 | 2 | 3; solutionRevealed?: boolean }
): Promise<void> {
  const db = await getDb();
  const asset = await db.get('puzzle_assets', id);
  if (!asset?.wasgijMeta) return;
  await db.put('puzzle_assets', {
    ...asset,
    wasgijMeta: {
      ...asset.wasgijMeta,
      ...patch,
    },
  });
}

/**
 * Lists all saved puzzles for the "My Puzzles" library, sorted by most recently played.
 */
export async function listSavedPuzzles(): Promise<PuzzleLibraryEntry[]> {
  const db = await getDb();
  const [assets, states] = await Promise.all([
    db.getAll('puzzle_assets'),
    db.getAll('puzzle_state'),
  ]);

  const assetMap = new Map<string, PuzzleAsset>();
  for (const a of assets) assetMap.set(a.id, a);

  const entries: PuzzleLibraryEntry[] = [];

  for (const state of states) {
    const asset = assetMap.get(state.id);
    if (!asset) continue;

    const stats = computeProgressStats(state.pieces);
    const isCompleted = state.completed || stats.isComplete;
    // Zero-spoiler guard: unsolved Wasgij puzzles ALWAYS show the Box Cover clue as their thumbnail
    const thumbBlob =
      asset.mode === 'wasgij' && !isCompleted && asset.wasgijMeta?.clueImageBlob
        ? asset.wasgijMeta.clueImageBlob
        : asset.thumbnailBlob ?? asset.imageBlob;
    const thumbnailUrl = thumbBlob ? URL.createObjectURL(thumbBlob) : undefined;

    entries.push({
      id: state.id,
      title: asset.title || 'Personal Photo',
      thumbnailUrl,
      imageWidth: asset.imageWidth,
      imageHeight: asset.imageHeight,
      createdAt: asset.createdAt,
      updatedAt: state.updatedAt,
      elapsedSeconds: state.elapsedSeconds,
      completed: isCompleted,
      totalPieces: state.pieces.length,
      placedConnections: stats.placedOnBoard,
      progressPercent: state.completed ? 100 : stats.progressPercent,
      rows: state.settings.rows,
      cols: state.settings.cols,
      rotationEnabled: state.settings.rotationEnabled,
      mode: asset.mode,
      source: asset.source,
      complexityTier: asset.templateMeta?.complexityTier ?? asset.aiMeta?.complexityTier,
    });
  }

  entries.sort((a, b) => b.updatedAt - a.updatedAt);
  return entries;
}

/**
 * Creates a debounced state saver (PRD target: <= 500ms after any user action)
 * with an explicit flush() for pagehide / unmount hygiene.
 */
export function createDebouncedStateSaver(delayMs = 350) {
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
    try {
      await savePuzzleStateImmediate(toWrite);
    } catch {
      // IndexedDB quota or private browsing fallback — keep playing smoothly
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
