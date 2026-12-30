/// <reference lib="webworker" />
import type { SliceWorkerRequest, WorkerOutboundMessage } from '../types/puzzle';
import { bakePuzzleAtlases } from '../engine/slicer';

const ctx: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (event: MessageEvent<SliceWorkerRequest>) => {
  const msg = event.data;
  if (!msg || msg.type !== 'SLICE_PUZZLE') return;

  try {
    const result = await bakePuzzleAtlases({
      imageBitmap: msg.imageBitmap,
      rows: msg.rows,
      cols: msg.cols,
      seed: msg.seed,
      runAutoSort: msg.runAutoSort,
      edgeDetection: msg.edgeDetection,
      onProgress: (stage, percent, message) => {
        const progressMsg: WorkerOutboundMessage = {
          type: 'PROGRESS',
          requestId: msg.requestId,
          stage,
          percent,
          message,
        };
        ctx.postMessage(progressMsg);
      },
    });

    // Free transferred source bitmap inside worker
    msg.imageBitmap.close();

    const response: WorkerOutboundMessage = {
      type: 'SLICE_COMPLETE',
      requestId: msg.requestId,
      result,
    };

    // Zero-copy transfer of baked tray & GPU mask atlas ImageBitmaps back to main thread
    ctx.postMessage(response, [...result.atlases, ...result.maskAtlases]);
  } catch (err) {
    try {
      msg.imageBitmap?.close();
    } catch {
      // ignore
    }
    const errorMsg: WorkerOutboundMessage = {
      type: 'ERROR',
      requestId: msg.requestId,
      error: err instanceof Error ? err.message : String(err),
    };
    ctx.postMessage(errorMsg);
  }
};
