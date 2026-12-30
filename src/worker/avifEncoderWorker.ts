/// <reference lib="webworker" />
import avifEncFactory, { type AVIFModule } from '@jsquash/avif/codec/enc/avif_enc.js';
import avifEncWasmUrl from '@jsquash/avif/codec/enc/avif_enc.wasm?url';

export interface AvifEncodeRequest {
  id: string;
  rgbaBuffer: ArrayBuffer;
  width: number;
  height: number;
  quality: number;
  speed: number;
}

export interface AvifEncodeResponse {
  id: string;
  avifBuffer?: ArrayBuffer;
  error?: string;
}

const workerScope: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;
let modulePromise: Promise<AVIFModule> | null = null;

function getAvifModule(): Promise<AVIFModule> {
  if (modulePromise) return modulePromise;
  const created = avifEncFactory({
    noInitialRun: true,
    locateFile: (file: string) => (file.endsWith('.wasm') ? avifEncWasmUrl : file),
  });
  modulePromise = created;
  return created;
}

workerScope.onmessage = async (event: MessageEvent<AvifEncodeRequest>) => {
  const { id, rgbaBuffer, width, height, quality, speed } = event.data;
  try {
    const mod = await getAvifModule();
    const input = new Uint8Array(rgbaBuffer);
    const encoded = mod.encode(input, width, height, {
      quality,
      qualityAlpha: -1,
      denoiseLevel: 0,
      tileRowsLog2: 0,
      tileColsLog2: 0,
      speed,
      subsample: 1, // YUV 4:2:0 with SharpYUV below
      chromaDeltaQ: false,
      sharpness: 0,
      enableSharpYUV: true, // Preserves razor-sharp red/orange/blue edges on jigsaw pieces
      tune: 0, // auto
      bitDepth: 8,
    });

    if (!encoded || encoded.byteLength === 0) {
      const errResp: AvifEncodeResponse = { id, error: 'AVIF encoder returned empty output' };
      workerScope.postMessage(errResp);
      return;
    }

    // Copy into standalone transferable ArrayBuffer (WASM heap buffer cannot be transferred directly)
    const outCopy = new Uint8Array(encoded.byteLength);
    outCopy.set(encoded);
    const resp: AvifEncodeResponse = { id, avifBuffer: outCopy.buffer };
    workerScope.postMessage(resp, [outCopy.buffer]);
  } catch (err) {
    const errResp: AvifEncodeResponse = {
      id,
      error: err instanceof Error ? err.message : String(err),
    };
    workerScope.postMessage(errResp);
  }
};
