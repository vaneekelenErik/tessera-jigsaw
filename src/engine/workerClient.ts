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

  if (!supportsWorkerOffscreen) {
    try {
      return await bakePuzzleAtlases({
        imageBitmap: bitmap,
        rows,
        cols,
        seed,
        runAutoSort,
        edgeDetection,
        onProgress: (stage, percent, message) => onProgress?.({ stage, percent, message }),
      });
    } finally {
      bitmap.close();
    }
  }

  return new Promise<BakedPuzzleAtlasResult>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../worker/puzzleWorker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      // Fallback if bundler/environment blocks module workers
      bakePuzzleAtlases({
        imageBitmap: bitmap,
        rows,
        cols,
        seed,
        runAutoSort,
        edgeDetection,
        onProgress: (stage, percent, message) => onProgress?.({ stage, percent, message }),
      })
        .then((res) => {
          bitmap.close();
          resolve(res);
        })
        .catch((err) => {
          bitmap.close();
          reject(err);
        });
      return;
    }

    const requestId = `slice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const cleanup = () => {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    };

    worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
      const msg = event.data;
      if (!msg || msg.requestId !== requestId) return;

      if (msg.type === 'PROGRESS') {
        onProgress?.({ stage: msg.stage, percent: msg.percent, message: msg.message });
      } else if (msg.type === 'SLICE_COMPLETE') {
        cleanup();
        resolve(msg.result);
      } else if (msg.type === 'ERROR') {
        cleanup();
        reject(new Error(msg.error));
      }
    };

    worker.onerror = (err) => {
      cleanup();
      reject(new Error(err.message || 'Puzzle slicing worker failed'));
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
