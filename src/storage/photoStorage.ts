import { Bytes, deleteDoc, doc, getDoc, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { getPuzzleAsset, savePuzzleAsset } from './db';
import type { AvifEncodeRequest, AvifEncodeResponse } from '../worker/avifEncoderWorker';

export type PhotoStorageKind = 'sample' | 'firestore_photo' | 'r2_url';

export interface StoredPhotoDescriptor {
  photoStorageKind: PhotoStorageKind;
  photoSource: string;
  thumbnailDataUrl: string;
}

export interface PhotoUploadRequest {
  uid: string;
  puzzleId: string;
  title: string;
  imageBlob: Blob;
  thumbnailBlob?: Blob;
  sampleUrl?: string;
  width: number;
  height: number;
  createdAt: number;
}

/**
 * Swappable photo storage contract.
 * Default implementation stores built-in sample URLs by reference and encodes
 * user-uploaded photos as compact binary `Bytes` (AVIF with SharpYUV or WebP/JPEG fallback)
 * in Firestore (`puzzlePhotos/{puzzleId}`), achieving up to 2600px within the 1 MiB cap.
 * A Cloudflare R2 provider can implement this exact interface later without
 * touching React components or Firestore puzzle state.
 */
export interface PhotoStorageProvider {
  uploadPhoto(req: PhotoUploadRequest): Promise<StoredPhotoDescriptor>;
  downloadPhoto(params: {
    puzzleId: string;
    photoStorageKind: PhotoStorageKind;
    photoSource: string;
  }): Promise<Blob>;
  deletePhoto(params: {
    puzzleId: string;
    photoStorageKind: PhotoStorageKind;
    photoSource: string;
  }): Promise<void>;
}

// Firestore native `Bytes` has 0% Base64 overhead -> up to 900 KB of pure compressed image bytes!
const MAX_FIRESTORE_IMAGE_BYTES = 900_000;
const MAX_THUMB_DATA_URL_CHARS = 135_000;
const CLOUD_PHOTO_MAX_EDGE = 2600;

let avifDecodeSupportPromise: Promise<boolean> | null = null;
let avifWorkerInstance: Worker | null = null;
let avifReqSeq = 0;

// Minimal valid 1x1 AVIF buffer to probe native browser AVIF decoding support in <2ms
const TINY_AVIF_BASE64 =
  'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADybWV0YQAAAAAAAAAoaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAGxpYmF2aWYAAAAADnBpdG0AAAAAAAEAAAAeaWxvYwAAAABEAAABAAEAAAABAAABGgAAAB0AAAAoaWluZgAAAAAAAQAAABppbmZlAgAAAAABAABhdjAxQ29sb3IAAAAAamlwcnAAAABLaXBjbwAAABRpc3BlAAAAAAAAAAEAAAABAAAAEHBpeGkAAAAAAwgICAAAAAxhdjFDgQ0MAAAAABNjb2xybmNseAACAAIAAYAAAAAXaXBtYQAAAAAAAAABAAEEAQKDBAAAACVtZGF0EgAKCBgANogQEAwgMg8f8D///8WfhwB8+ErK42A=';

function checkAvifDecodeSupported(): Promise<boolean> {
  if (!avifDecodeSupportPromise) {
    avifDecodeSupportPromise = (async () => {
      try {
        const bin = atob(TINY_AVIF_BASE64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/avif' }));
        bmp.close();
        return true;
      } catch {
        return false;
      }
    })();
  }
  return avifDecodeSupportPromise;
}

function encodeAvifInWorker(
  imageData: ImageData,
  quality: number,
  speed = 7,
  timeoutMs = 10_000
): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    try {
      if (!avifWorkerInstance) {
        avifWorkerInstance = new Worker(
          new URL('../worker/avifEncoderWorker.ts', import.meta.url),
          { type: 'module' }
        );
      }
      const worker = avifWorkerInstance;
      const reqId = `avif-${++avifReqSeq}`;

      // Copy pixel buffer so we can transfer it cleanly without mutating caller's ImageData
      const copy = new Uint8Array(imageData.data.byteLength);
      copy.set(imageData.data);

      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        worker.removeEventListener('message', onMsg);
        resolve(null);
      }, timeoutMs);

      const onMsg = (ev: MessageEvent<AvifEncodeResponse>) => {
        if (ev.data.id !== reqId) return;
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        worker.removeEventListener('message', onMsg);
        if (ev.data.avifBuffer && ev.data.avifBuffer.byteLength > 0) {
          resolve(new Uint8Array(ev.data.avifBuffer));
        } else {
          resolve(null);
        }
      };

      worker.addEventListener('message', onMsg);
      const req: AvifEncodeRequest = {
        id: reqId,
        rgbaBuffer: copy.buffer,
        width: imageData.width,
        height: imageData.height,
        quality,
        speed,
      };
      worker.postMessage(req, [copy.buffer]);
    } catch {
      resolve(null);
    }
  });
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

async function canvasToBlobBytes(
  canvas: HTMLCanvasElement,
  mime: 'image/webp' | 'image/jpeg',
  quality: number
): Promise<{ bytes: Uint8Array; mimeType: 'image/webp' | 'image/jpeg' } | null> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), mime, quality)
  );
  if (!blob) return null;
  // Safari returns image/png when asked for image/webp — reject unintended PNG fallback
  if (mime === 'image/webp' && blob.type !== 'image/webp') return null;
  const buf = await blob.arrayBuffer();
  return { bytes: new Uint8Array(buf), mimeType: mime };
}

/**
 * Encodes a photo into native binary bytes (<= 900 KB) maximizing visual sharpness:
 * 1. If original file is already a crisp web format <= 900 KB & <= 2600 px, store untouched (0 re-encode loss!).
 * 2. Otherwise try SharpYUV AVIF via background Web Worker (30-46% smaller than JPEG -> preserves up to 2600px!).
 * 3. Seamless fallback to WebP / JPEG binary bytes if AVIF unavailable or exceeds budget.
 */
export async function encodeCloudPhotoBytes(blob: Blob): Promise<{
  bytes: Uint8Array;
  mimeType: 'image/avif' | 'image/webp' | 'image/jpeg' | 'image/png';
  width: number;
  height: number;
}> {
  const bitmap = await createImageBitmap(blob);
  try {
    const srcW = bitmap.width;
    const srcH = bitmap.height;
    const srcMime = (blob.type || '').toLowerCase();

    // Zero-loss fast path: already crisp & within our 900 KB binary budget!
    if (
      blob.size >= 16 &&
      blob.size <= MAX_FIRESTORE_IMAGE_BYTES &&
      srcW >= 32 &&
      srcH >= 32 &&
      Math.max(srcW, srcH) <= CLOUD_PHOTO_MAX_EDGE &&
      (srcMime === 'image/avif' ||
        srcMime === 'image/webp' ||
        srcMime === 'image/jpeg' ||
        srcMime === 'image/png')
    ) {
      const raw = new Uint8Array(await blob.arrayBuffer());
      return {
        bytes: raw,
        mimeType: srcMime as 'image/avif' | 'image/webp' | 'image/jpeg' | 'image/png',
        width: srcW,
        height: srcH,
      };
    }

    const canDecodeAvif = await checkAvifDecodeSupported();
    const edgeSteps = [CLOUD_PHOTO_MAX_EDGE, 2048, 1600, 1280];

    // Pass 1: Try SharpYUV AVIF in Web Worker (best perceptual sharpness per byte!)
    if (canDecodeAvif) {
      for (const maxEdge of edgeSteps.slice(0, 2)) {
        const scale = Math.min(1, maxEdge / Math.max(srcW, srcH, 1));
        const w = Math.max(32, Math.round(srcW * scale));
        const h = Math.max(32, Math.round(srcH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { colorSpace: 'srgb' }) ?? canvas.getContext('2d');
        if (!ctx) break;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        canvas.width = 0;
        canvas.height = 0;

        for (const q of [68, 58, 48]) {
          const avifBytes = await encodeAvifInWorker(imgData, q, 7);
          if (!avifBytes) break; // Worker failed/timed out -> jump immediately to fast WebP/JPEG
          if (avifBytes.byteLength <= MAX_FIRESTORE_IMAGE_BYTES) {
            return { bytes: avifBytes, mimeType: 'image/avif', width: w, height: h };
          }
        }
      }
    }

    // Pass 2: Fast native WebP -> JPEG binary fallback (still +45% larger budget than Base64!)
    const qualities = [0.88, 0.80, 0.72, 0.62, 0.52];
    for (const maxEdge of edgeSteps) {
      const scale = Math.min(1, maxEdge / Math.max(srcW, srcH, 1));
      const w = Math.max(32, Math.round(srcW * scale));
      const h = Math.max(32, Math.round(srcH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb' }) ?? canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to create canvas context for photo compression');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, w, h);

      for (const q of qualities) {
        const webpRes = await canvasToBlobBytes(canvas, 'image/webp', q);
        if (webpRes && webpRes.bytes.byteLength <= MAX_FIRESTORE_IMAGE_BYTES) {
          canvas.width = 0;
          canvas.height = 0;
          return { bytes: webpRes.bytes, mimeType: 'image/webp', width: w, height: h };
        }
        const jpgRes = await canvasToBlobBytes(canvas, 'image/jpeg', q);
        if (jpgRes && jpgRes.bytes.byteLength <= MAX_FIRESTORE_IMAGE_BYTES) {
          canvas.width = 0;
          canvas.height = 0;
          return { bytes: jpgRes.bytes, mimeType: 'image/jpeg', width: w, height: h };
        }
      }
      canvas.width = 0;
      canvas.height = 0;
    }

    // Guaranteed compact fallback
    const fbScale = Math.min(1, 960 / Math.max(srcW, srcH, 1));
    const fw = Math.max(32, Math.round(srcW * fbScale));
    const fh = Math.max(32, Math.round(srcH * fbScale));
    const fbCanvas = document.createElement('canvas');
    fbCanvas.width = fw;
    fbCanvas.height = fh;
    const fbCtx = fbCanvas.getContext('2d');
    if (!fbCtx) throw new Error('Unable to create fallback canvas context');
    fbCtx.drawImage(bitmap, 0, 0, fw, fh);
    const fbRes = await canvasToBlobBytes(fbCanvas, 'image/jpeg', 0.6);
    fbCanvas.width = 0;
    fbCanvas.height = 0;
    if (!fbRes) throw new Error('Failed to encode photo for storage');
    return { bytes: fbRes.bytes, mimeType: 'image/jpeg', width: fw, height: fh };
  } finally {
    bitmap.close();
  }
}

async function encodeThumbnailDataUrl(blob: Blob): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 360 / Math.max(bitmap.width, bitmap.height, 1));
    const w = Math.max(32, Math.round(bitmap.width * scale));
    const h = Math.max(32, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' }) ?? canvas.getContext('2d');
    if (!ctx) return '';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, w, h);

    for (const q of [0.82, 0.72, 0.6]) {
      const webpUrl = canvas.toDataURL('image/webp', q);
      const url = webpUrl.startsWith('data:image/webp;base64,')
        ? webpUrl
        : canvas.toDataURL('image/jpeg', q);
      if (url.length <= MAX_THUMB_DATA_URL_CHARS) {
        canvas.width = 0;
        canvas.height = 0;
        return url;
      }
    }
    canvas.width = 0;
    canvas.height = 0;
    return '';
  } finally {
    bitmap.close();
  }
}

class FirestorePhotoStorageProvider implements PhotoStorageProvider {
  async uploadPhoto(req: PhotoUploadRequest): Promise<StoredPhotoDescriptor> {
    // Cache full local asset in IndexedDB for instant offline/same-device reopen
    try {
      await savePuzzleAsset({
        id: req.puzzleId,
        title: req.title,
        imageBlob: req.imageBlob,
        thumbnailBlob: req.thumbnailBlob,
        imageWidth: req.width,
        imageHeight: req.height,
        createdAt: req.createdAt,
      });
    } catch {
      // Local IndexedDB cache is optional when syncing to Firestore
    }

    // Built-in sample photos store only their relative path (0 Firestore photo bytes)
    if (req.sampleUrl && req.sampleUrl.startsWith('/samples/')) {
      let thumbDataUrl = '';
      try {
        if (req.thumbnailBlob) {
          thumbDataUrl = await encodeThumbnailDataUrl(req.thumbnailBlob);
        }
      } catch {
        thumbDataUrl = '';
      }
      return {
        photoStorageKind: 'sample',
        photoSource: req.sampleUrl,
        thumbnailDataUrl: thumbDataUrl,
      };
    }

    // Custom user photo: encode as binary Bytes (AVIF SharpYUV or WebP/JPEG fallback) up to 2600px!
    const encodedFull = await encodeCloudPhotoBytes(req.imageBlob);

    let thumbDataUrl = '';
    try {
      thumbDataUrl = await encodeThumbnailDataUrl(req.thumbnailBlob ?? req.imageBlob);
    } catch {
      thumbDataUrl = '';
    }

    const photoPath = `puzzlePhotos/${req.puzzleId}`;
    try {
      await setDoc(doc(db, 'puzzlePhotos', req.puzzleId), {
        ownerId: req.uid,
        puzzleId: req.puzzleId,
        mimeType: encodedFull.mimeType,
        imageBytes: Bytes.fromUint8Array(encodedFull.bytes),
        width: encodedFull.width,
        height: encodedFull.height,
        createdAt: req.createdAt,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, photoPath);
    }

    return {
      photoStorageKind: 'firestore_photo',
      photoSource: req.puzzleId,
      thumbnailDataUrl: thumbDataUrl,
    };
  }

  async downloadPhoto(params: {
    puzzleId: string;
    photoStorageKind: PhotoStorageKind;
    photoSource: string;
  }): Promise<Blob> {
    // 1. Check fast local IndexedDB cache first
    try {
      const cached = await getPuzzleAsset(params.puzzleId);
      if (cached?.imageBlob) {
        return cached.imageBlob;
      }
    } catch {
      // Ignore cache miss
    }

    // 2. Sample photo path
    if (params.photoStorageKind === 'sample') {
      const resp = await fetch(params.photoSource);
      if (!resp.ok) {
        throw new Error('Could not load the sample puzzle photo.');
      }
      return resp.blob();
    }

    // 3. External R2 / HTTPS photo URL (future R2 adapter support)
    if (params.photoStorageKind === 'r2_url') {
      const resp = await fetch(params.photoSource);
      if (!resp.ok) {
        throw new Error('Could not load the puzzle photo from storage.');
      }
      return resp.blob();
    }

    // 4. Firestore `puzzlePhotos/{puzzleId}` document (supports new binary Bytes + legacy DataURL)
    const photoDocId = params.photoSource || params.puzzleId;
    const photoPath = `puzzlePhotos/${photoDocId}`;
    let snap;
    try {
      snap = await getDoc(doc(db, 'puzzlePhotos', photoDocId));
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, photoPath);
    }

    if (!snap.exists()) {
      throw new Error('Saved puzzle photo could not be found.');
    }

    const data = snap.data() as {
      mimeType?: string;
      imageBytes?: Bytes;
      imageDataUrl?: string;
      width?: number;
      height?: number;
      createdAt?: number;
    };

    let blob: Blob;
    if (data.imageBytes && typeof data.imageBytes.toUint8Array === 'function') {
      const raw = data.imageBytes.toUint8Array();
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      blob = new Blob([copy], { type: data.mimeType || 'image/avif' });
    } else if (data.imageDataUrl) {
      blob = await dataUrlToBlob(data.imageDataUrl);
    } else {
      throw new Error('Saved puzzle photo data is incomplete.');
    }

    // Populate local IndexedDB cache so future opens on this device are instant
    try {
      await savePuzzleAsset({
        id: params.puzzleId,
        title: '',
        imageBlob: blob,
        imageWidth: data.width ?? 1200,
        imageHeight: data.height ?? 900,
        createdAt: data.createdAt ?? Date.now(),
      });
    } catch {
      // Optional cache
    }

    return blob;
  }

  async deletePhoto(params: {
    puzzleId: string;
    photoStorageKind: PhotoStorageKind;
    photoSource: string;
  }): Promise<void> {
    if (params.photoStorageKind !== 'firestore_photo') return;
    const photoDocId = params.photoSource || params.puzzleId;
    const photoPath = `puzzlePhotos/${photoDocId}`;
    try {
      await deleteDoc(doc(db, 'puzzlePhotos', photoDocId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, photoPath);
    }
  }
}

export const photoStorageProvider: PhotoStorageProvider = new FirestorePhotoStorageProvider();
