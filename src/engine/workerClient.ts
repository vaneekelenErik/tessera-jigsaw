import type {
  BakedPuzzleAtlasResult,
  EdgeDetectionMode,
  SliceWorkerRequest,
  WorkerOutboundMessage,
} from '../types/puzzle';
import { bakePuzzleAtlases } from './slicer';

export interface SliceProgressCallback {
  (progress: { stage: 'slicing' | 'atlasing' | 'clustering'; percent: number; message: string }): void;
}

/**
 * Runs procedural slicing + texture atlasing + optional OKLab clustering inside a Web Worker
 * using OffscreenCanvas, with graceful fallback to main thread if OffscreenCanvas is unavailable.
 */
export async function slicePuzzleInWorker(params: {
  imageBlob: Blob;
  rows: number;
  cols: number;
  seed: number;
  runAutoSort: boolean;
  edgeDetection: EdgeDetectionMode;
  onProgress?: SliceProgressCallback;
}): Promise<BakedPuzzleAtlasResult> {
  const { imageBlob, rows, cols, seed, runAutoSort, edgeDetection, onProgress } = params;
  const bitmap = await createImageBitmap(imageBlob);

  const supportsWorkerOffscreen =
    typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined';

  const runOnMainThread = async (existingBitmap?: ImageBitmap): Promise<BakedPuzzleAtlasResult> => {
    const bmp = existingBitmap ?? (await createImageBitmap(imageBlob));
    try {
      return await bakePuzzleAtlases({
        imageBitmap: bmp,
        rows,
        cols,
        seed,
        runAutoSort,
        edgeDetection,
        onProgress: (stage, percent, message) => onProgress?.({ stage, percent, message }),
      });
    } finally {
      try {
        bmp.close();
      } catch {
        // ignore already closed/detached bitmap
      }
    }
  };

  if (!supportsWorkerOffscreen) {
    return runOnMainThread(bitmap);
  }

  return new Promise<BakedPuzzleAtlasResult>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../worker/puzzleWorker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      runOnMainThread(bitmap).then(resolve, reject);
      return;
    }

    const requestId = `slice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let settled = false;

    const cleanup = () => {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    };

    worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
      const msg = event.data;
      if (!msg || msg.requestId !== requestId || settled) return;

      if (msg.type === 'PROGRESS') {
        onProgress?.({ stage: msg.stage, percent: msg.percent, message: msg.message });
      } else if (msg.type === 'SLICE_COMPLETE') {
        settled = true;
        cleanup();
        resolve(msg.result);
      } else if (msg.type === 'ERROR') {
        settled = true;
        cleanup();
        reject(new Error(msg.error));
      }
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      console.warn(
        '[Tessera] Slicing worker failed to initialize, falling back to main thread:',
        err.message || err.type
      );
      // Original bitmap was transferred to the worker; decode a fresh bitmap from imageBlob
      runOnMainThread().then(resolve, reject);
    };

    const req: SliceWorkerRequest = {
      type: 'SLICE_PUZZLE',
      requestId,
      imageBitmap: bitmap,
      rows,
      cols,
      seed,
      runAutoSort,
      edgeDetection,
    };

    worker.postMessage(req, [bitmap]);
  });
}
