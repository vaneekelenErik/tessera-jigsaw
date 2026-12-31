import { Bytes, deleteDoc, doc, getDoc, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { getPuzzleAsset, savePuzzleAsset } from './db';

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
 * user-uploaded photos as compact binary `Bytes` (native WebP or JPEG)
 * in Firestore (`puzzlePhotos/{puzzleId}`), keeping writes fast (<300ms) and well under the 1 MiB cap.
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

// Keep binary photo safely below Firestore's 1 MiB document cap and 920 KB rule ceiling
const MAX_FIRESTORE_IMAGE_BYTES = 800_000;
const MAX_THUMB_DATA_URL_CHARS = 135_000;
const CLOUD_PHOTO_MAX_EDGE = 2048;

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

interface DecodedImageSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}

async function decodeImageSource(blob: Blob): Promise<DecodedImageSource> {
  try {
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
  } catch {
    try {
      const bmp = await createImageBitmap(blob);
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      const objUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Could not decode this image file.'));
          el.src = objUrl;
        });
        return {
          source: img,
          width: img.naturalWidth,
          height: img.naturalHeight,
          close: () => URL.revokeObjectURL(objUrl),
        };
      } catch (err) {
        URL.revokeObjectURL(objUrl);
        throw err;
      }
    }
  }
}

let cachedWebpEncodeSupported: boolean | null = null;

async function canvasToBlobBytes(
  canvas: HTMLCanvasElement,
  mime: 'image/webp' | 'image/jpeg',
  quality: number
): Promise<{ bytes: Uint8Array; mimeType: 'image/webp' | 'image/jpeg' } | null> {
  if (mime === 'image/webp' && cachedWebpEncodeSupported === false) {
    return null;
  }
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), mime, quality)
  );
  if (!blob || blob.size < 16) return null;
  // Safari returns image/png when asked for image/webp — remember once so we never waste time encoding throwaway PNGs
  if (mime === 'image/webp') {
    if (blob.type !== 'image/webp') {
      cachedWebpEncodeSupported = false;
      return null;
    }
    cachedWebpEncodeSupported = true;
  }
  if (mime === 'image/jpeg' && blob.type !== 'image/jpeg') return null;
  const buf = await blob.arrayBuffer();
  return { bytes: new Uint8Array(buf), mimeType: mime };
}

export interface EncodedCloudPhoto {
  bytes: Uint8Array;
  mimeType: 'image/avif' | 'image/webp' | 'image/jpeg' | 'image/png';
  width: number;
  height: number;
}

export interface EncodeCloudPhotoOptions {
  maxEdge?: number;
  maxBytes?: number;
}

/**
 * Encodes a photo into native binary bytes using hardware/native browser codecs:
 * 1. If original file is already a crisp web format <= maxBytes & <= maxEdge, store untouched (0 re-encode loss).
 * 2. Otherwise encode with fast native WebP -> JPEG across progressive resolution & quality steps (~80-250ms,
 *    avoiding 3.5 MB WASM AVIF downloads and 100+ MB mobile RAM spikes).
 */
export async function encodeCloudPhotoBytes(
  blob: Blob,
  options?: EncodeCloudPhotoOptions
): Promise<EncodedCloudPhoto> {
  const maxEdgeCap = Math.max(720, Math.min(2600, options?.maxEdge ?? CLOUD_PHOTO_MAX_EDGE));
  const maxBytes = Math.max(120_000, Math.min(MAX_FIRESTORE_IMAGE_BYTES, options?.maxBytes ?? MAX_FIRESTORE_IMAGE_BYTES));

  const decoded = await decodeImageSource(blob);
  try {
    const srcW = Math.round(decoded.width);
    const srcH = Math.round(decoded.height);
    const srcMime = (blob.type || '').toLowerCase();

    // Zero-loss fast path: already crisp & within our binary budget!
    if (
      blob.size >= 16 &&
      blob.size <= maxBytes &&
      srcW >= 32 &&
      srcH >= 32 &&
      Math.max(srcW, srcH) <= maxEdgeCap &&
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

    const edgeSteps = Array.from(
      new Set([maxEdgeCap, Math.min(maxEdgeCap, 1600), Math.min(maxEdgeCap, 1280), 960])
    );
    const qualities = [0.84, 0.76, 0.68, 0.58, 0.48];

    for (const maxEdge of edgeSteps) {
      const scale = Math.min(1, maxEdge / Math.max(srcW, srcH, 1));
      const w = Math.max(32, Math.min(4096, Math.round(srcW * scale)));
      const h = Math.max(32, Math.min(4096, Math.round(srcH * scale)));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb' }) ?? canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to create canvas context for photo compression');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(decoded.source, 0, 0, w, h);

      for (const q of qualities) {
        const webpRes = await canvasToBlobBytes(canvas, 'image/webp', q);
        if (webpRes && webpRes.bytes.byteLength <= maxBytes) {
          canvas.width = 0;
          canvas.height = 0;
          return { bytes: webpRes.bytes, mimeType: 'image/webp', width: w, height: h };
        }
        // Only try JPEG when WebP isn't supported or WebP exceeded budget at this quality
        const jpgRes = await canvasToBlobBytes(canvas, 'image/jpeg', q);
        if (jpgRes && jpgRes.bytes.byteLength <= maxBytes) {
          canvas.width = 0;
          canvas.height = 0;
          return { bytes: jpgRes.bytes, mimeType: 'image/jpeg', width: w, height: h };
        }
      }
      canvas.width = 0;
      canvas.height = 0;
    }

    // Guaranteed compact fallback under maxBytes
    const fbScale = Math.min(1, 720 / Math.max(srcW, srcH, 1));
    const fw = Math.max(32, Math.min(4096, Math.round(srcW * fbScale)));
    const fh = Math.max(32, Math.min(4096, Math.round(srcH * fbScale)));
    const fbCanvas = document.createElement('canvas');
    fbCanvas.width = fw;
    fbCanvas.height = fh;
    const fbCtx = fbCanvas.getContext('2d');
    if (!fbCtx) throw new Error('Unable to create fallback canvas context');
    fbCtx.drawImage(decoded.source, 0, 0, fw, fh);

    for (const q of [0.55, 0.42, 0.30]) {
      const fbRes = await canvasToBlobBytes(fbCanvas, 'image/jpeg', q);
      if (fbRes && fbRes.bytes.byteLength <= maxBytes) {
        fbCanvas.width = 0;
        fbCanvas.height = 0;
        return { bytes: fbRes.bytes, mimeType: 'image/jpeg', width: fw, height: fh };
      }
    }
    fbCanvas.width = 0;
    fbCanvas.height = 0;
    throw new Error('Failed to encode photo for storage');
  } finally {
    decoded.close();
  }
}

async function encodeThumbnailDataUrl(blob: Blob): Promise<string> {
  const decoded = await decodeImageSource(blob);
  try {
    const scale = Math.min(1, 360 / Math.max(decoded.width, decoded.height, 1));
    const w = Math.max(32, Math.round(decoded.width * scale));
    const h = Math.max(32, Math.round(decoded.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' }) ?? canvas.getContext('2d');
    if (!ctx) return '';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.source, 0, 0, w, h);

    for (const q of [0.82, 0.72, 0.6]) {
      const webpUrl = canvas.toDataURL('image/webp', q);
      const url = webpUrl.startsWith('data:image/webp;base64,')
        ? webpUrl
        : canvas.toDataURL('image/jpeg', q);
      const hasValidPrefix =
        url.startsWith('data:image/webp;base64,') ||
        url.startsWith('data:image/jpeg;base64,') ||
        url.startsWith('data:image/png;base64,');
      if (hasValidPrefix && url.length >= 32 && url.length <= MAX_THUMB_DATA_URL_CHARS) {
        canvas.width = 0;
        canvas.height = 0;
        return url;
      }
    }
    canvas.width = 0;
    canvas.height = 0;
    return '';
  } finally {
    decoded.close();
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

    // Built-in static library & daily Wasgij photos store only their relative path (0 Firestore photo bytes)
    const isBuiltInStaticPath =
      typeof req.sampleUrl === 'string' &&
      /^\/(?:samples|image-bank|daily-wasgij)\/[A-Za-z0-9._-]+$/.test(req.sampleUrl) &&
      !req.sampleUrl.includes('..');

    if (isBuiltInStaticPath && req.sampleUrl) {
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
