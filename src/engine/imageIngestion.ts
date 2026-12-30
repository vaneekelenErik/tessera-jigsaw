import type { CropRect } from '../types/puzzle';

const MAX_EDGE_PX = 4096;
const THUMB_MAX_PX = 480;

const ACCEPTED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

export interface IngestedImage {
  blob: Blob;
  thumbnailBlob: Blob;
  previewUrl: string;
  width: number;
  height: number;
  title: string;
  originalWidth: number;
  originalHeight: number;
  isExtremeAspect: boolean;
}

export function isHeicFile(file: File | Blob, filename = ''): boolean {
  const type = (file.type || '').toLowerCase();
  const name = filename.toLowerCase();
  return (
    type === 'image/heic' ||
    type === 'image/heif' ||
    name.endsWith('.heic') ||
    name.endsWith('.heif')
  );
}

export function validateImageFile(file: File): string | null {
  const type = (file.type || '').toLowerCase();
  const name = file.name.toLowerCase();
  const hasKnownExt = /\.(jpe?g|png|webp|heic|heif)$/i.test(name);

  if (type && !ACCEPTED_MIME_TYPES.has(type) && !hasKnownExt) {
    return 'Unsupported format. Please choose a JPEG, PNG, WebP, or HEIC photo.';
  }
  if (file.size > 60 * 1024 * 1024) {
    return 'This image is over 60 MB. Please choose a smaller photo.';
  }
  return null;
}

/**
 * Decodes an image Blob/File with:
 * - HEIC/HEIF conversion via heic2any (dynamic import)
 * - Automatic EXIF orientation normalization (`imageOrientation: 'from-image'`)
 * - Wide-gamut Display P3 -> sRGB normalization via `{ colorSpace: 'srgb' }` canvas
 * - Resolution cap at 4096px longest edge to protect mobile GPU texture limits
 * - Optional normalized crop rect
 */
export async function ingestImageBlob(
  source: File | Blob,
  titleHint?: string,
  crop?: CropRect
): Promise<IngestedImage> {
  let workingBlob: Blob = source;
  const filename = source instanceof File ? source.name : titleHint ?? 'Untitled Puzzle';

  // 1. Decode HEIC/HEIF if needed
  if (isHeicFile(source, filename)) {
    try {
      const heicMod = await import('heic2any');
      const converter = heicMod.default ?? (heicMod as unknown as typeof heicMod.default);
      const converted = await converter({
        blob: source,
        toType: 'image/jpeg',
        quality: 0.92,
      });
      workingBlob = Array.isArray(converted) ? converted[0] : converted;
    } catch {
      // Some Safari versions decode HEIC natively — fall through to native decode
      workingBlob = source;
    }
  }

  // 2. Decode with EXIF auto-orientation
  let bitmap: ImageBitmap | null = null;
  let fallbackImg: HTMLImageElement | null = null;
  let srcW = 0;
  let srcH = 0;

  try {
    bitmap = await createImageBitmap(workingBlob, {
      imageOrientation: 'from-image',
      colorSpaceConversion: 'default',
    });
    srcW = bitmap.width;
    srcH = bitmap.height;
  } catch {
    // Fallback for browsers that do not support options on createImageBitmap
    const tempUrl = URL.createObjectURL(workingBlob);
    try {
      fallbackImg = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Could not decode this image file.'));
        img.src = tempUrl;
      });
      srcW = fallbackImg.naturalWidth;
      srcH = fallbackImg.naturalHeight;
    } finally {
      URL.revokeObjectURL(tempUrl);
    }
  }

  try {
    // 3. Apply optional crop in source coordinates
    const sx = crop ? Math.round(crop.x * srcW) : 0;
    const sy = crop ? Math.round(crop.y * srcH) : 0;
    const sw = crop ? Math.max(64, Math.round(crop.w * srcW)) : srcW;
    const sh = crop ? Math.max(64, Math.round(crop.h * srcH)) : srcH;

    // 4. Cap longest edge to 4096px
    const maxDim = Math.max(sw, sh);
    const scale = maxDim > MAX_EDGE_PX ? MAX_EDGE_PX / maxDim : 1;
    const outW = Math.max(64, Math.round(sw * scale));
    const outH = Math.max(64, Math.round(sh * scale));

    // 5. Render into an sRGB canvas (normalizes Display P3 -> sRGB & bakes EXIF rotation)
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' }) ?? canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (bitmap) {
      ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, outW, outH);
    } else if (fallbackImg) {
      ctx.drawImage(fallbackImg, sx, sy, sw, sh, 0, 0, outW, outH);
    }

    const normalizedBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode normalized image.'))),
        'image/jpeg',
        0.92
      );
    });

    // 6. Generate lightweight library thumbnail
    const thumbScale = Math.min(1, THUMB_MAX_PX / Math.max(outW, outH));
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = Math.max(32, Math.round(outW * thumbScale));
    thumbCanvas.height = Math.max(32, Math.round(outH * thumbScale));
    const tCtx = thumbCanvas.getContext('2d', { colorSpace: 'srgb' }) ?? thumbCanvas.getContext('2d');
    if (tCtx) {
      tCtx.imageSmoothingEnabled = true;
      tCtx.imageSmoothingQuality = 'high';
      tCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
    }

    const thumbnailBlob = await new Promise<Blob>((resolve) => {
      thumbCanvas.toBlob(
        (b) => resolve(b ?? normalizedBlob),
        'image/jpeg',
        0.82
      );
    });

    // Free temporary canvases immediately for mobile Safari memory hygiene
    canvas.width = 0;
    canvas.height = 0;
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;

    const aspect = outW / Math.max(1, outH);
    const isExtremeAspect = aspect > 2.2 || aspect < 0.45;
    const cleanTitle = (titleHint || filename)
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim() || 'Personal Photo';

    return {
      blob: normalizedBlob,
      thumbnailBlob,
      previewUrl: URL.createObjectURL(normalizedBlob),
      width: outW,
      height: outH,
      title: cleanTitle,
      originalWidth: srcW,
      originalHeight: srcH,
      isExtremeAspect,
    };
  } finally {
    bitmap?.close();
  }
}

/**
 * Checks whether the uploaded image resolution is gently low for the selected piece count.
 * E.g. PRD AC: warns if < 1200px wide for 800 pieces (roughly < 38px per piece edge).
 */
export function getLowResolutionWarning(
  width: number,
  height: number,
  rows: number,
  cols: number
): string | null {
  const totalPieces = rows * cols;
  const pxPerPiece = Math.min(width / Math.max(1, cols), height / Math.max(1, rows));
  const longest = Math.max(width, height);

  if (totalPieces >= 600 && longest < 1200) {
    return `This photo (${width}×${height}px) is relatively small for ${totalPieces} pieces. Pieces may look slightly soft when zoomed in—consider 200–400 pieces for crispest detail.`;
  }
  if (pxPerPiece < 34) {
    return `Each piece averages ~${Math.round(pxPerPiece)}px from the source photo (${width}×${height}px). Choosing fewer pieces will keep fine details sharper.`;
  }
  return null;
}

export interface CuratedSample {
  id: string;
  title: string;
  subtitle: string;
  url: string;
  recommendedPieces: number;
}

export const CURATED_SAMPLES: CuratedSample[] = [
  {
    id: 'alpine-village',
    title: 'Alpine Lakeside Village',
    subtitle: 'Golden hour chalets & mountain reflection',
    url: '/samples/alpine-village.jpg',
    recommendedPieces: 100,
  },
  {
    id: 'botanical-conservatory',
    title: 'Victorian Conservatory',
    subtitle: 'Orchids, stained glass & tiled walkway',
    url: '/samples/botanical-conservatory.jpg',
    recommendedPieces: 200,
  },
  {
    id: 'harbor-sunset',
    title: 'Mediterranean Harbor',
    subtitle: 'Painted wooden boats at dusk',
    url: '/samples/harbor-sunset.jpg',
    recommendedPieces: 100,
  },
];
