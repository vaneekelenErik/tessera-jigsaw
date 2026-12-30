import { deleteDoc, doc, getDoc, setDoc } from 'firebase/firestore';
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
 * Default implementation stores built-in sample URLs by reference and compresses
 * user-uploaded photos into Firestore (`puzzlePhotos/{puzzleId}`).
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

const MAX_PHOTO_DATA_URL_CHARS = 860_000;
const MAX_THUMB_DATA_URL_CHARS = 135_000;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode image as data URL'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

async function encodeImageWithinLimit(
  blob: Blob,
  maxEdge: number,
  maxChars: number
): Promise<{ dataUrl: string; mimeType: 'image/webp' | 'image/jpeg'; width: number; height: number }> {
  const bitmap = await createImageBitmap(blob);
  try {
    let targetMaxEdge = maxEdge;
    const qualities = [0.84, 0.76, 0.66, 0.56, 0.46];

    for (let pass = 0; pass < 3; pass++) {
      const scale = Math.min(1, targetMaxEdge / Math.max(bitmap.width, bitmap.height, 1));
      const w = Math.max(32, Math.round(bitmap.width * scale));
      const h = Math.max(32, Math.round(bitmap.height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to create canvas context for photo compression');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, w, h);

      for (const quality of qualities) {
        const webpUrl = canvas.toDataURL('image/webp', quality);
        const isWebp = webpUrl.startsWith('data:image/webp;base64,');
        const candidateUrl = isWebp ? webpUrl : canvas.toDataURL('image/jpeg', quality);
        const mimeType: 'image/webp' | 'image/jpeg' = isWebp ? 'image/webp' : 'image/jpeg';

        if (candidateUrl.length <= maxChars) {
          return { dataUrl: candidateUrl, mimeType, width: w, height: h };
        }
      }

      targetMaxEdge = Math.round(targetMaxEdge * 0.75);
    }

    // Final guaranteed-compact fallback
    const fallbackScale = Math.min(1, 720 / Math.max(bitmap.width, bitmap.height, 1));
    const fw = Math.max(32, Math.round(bitmap.width * fallbackScale));
    const fh = Math.max(32, Math.round(bitmap.height * fallbackScale));
    const canvas = document.createElement('canvas');
    canvas.width = fw;
    canvas.height = fh;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to create fallback canvas context');
    ctx.drawImage(bitmap, 0, 0, fw, fh);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.55);
    return { dataUrl, mimeType: 'image/jpeg', width: fw, height: fh };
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
          const encoded = await encodeImageWithinLimit(
            req.thumbnailBlob,
            320,
            MAX_THUMB_DATA_URL_CHARS
          );
          thumbDataUrl = encoded.dataUrl;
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

    // Custom user photo: encode crisp WebP/JPEG safely under Firestore's 1 MiB document cap
    const encodedFull = await encodeImageWithinLimit(
      req.imageBlob,
      1600,
      MAX_PHOTO_DATA_URL_CHARS
    );

    const thumbSource = req.thumbnailBlob ?? req.imageBlob;
    let thumbDataUrl = '';
    try {
      const encodedThumb = await encodeImageWithinLimit(
        thumbSource,
        360,
        MAX_THUMB_DATA_URL_CHARS
      );
      thumbDataUrl = encodedThumb.dataUrl;
    } catch {
      thumbDataUrl = await blobToDataUrl(thumbSource).then((u) =>
        u.length <= MAX_THUMB_DATA_URL_CHARS ? u : ''
      );
    }

    const photoPath = `puzzlePhotos/${req.puzzleId}`;
    try {
      await setDoc(doc(db, 'puzzlePhotos', req.puzzleId), {
        ownerId: req.uid,
        puzzleId: req.puzzleId,
        mimeType: encodedFull.mimeType,
        imageDataUrl: encodedFull.dataUrl,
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

    // 4. Firestore `puzzlePhotos/{puzzleId}` document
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
      imageDataUrl?: string;
      width?: number;
      height?: number;
      createdAt?: number;
    };
    if (!data.imageDataUrl) {
      throw new Error('Saved puzzle photo data is incomplete.');
    }

    const blob = await dataUrlToBlob(data.imageDataUrl);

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
