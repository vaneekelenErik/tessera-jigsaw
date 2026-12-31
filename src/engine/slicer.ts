import type {
  BakedPuzzleAtlasResult,
  EdgeDetectionMode,
  MaskSpriteFrame,
  PieceColorFeature,
  PieceSpriteFrame,
} from '../types/puzzle';
import { generateEdgeGraph, tracePiecePath } from './grid';
import { rgbToOklab, runAdaptiveColorSort } from './oklab';

const ATLAS_SIZE = 2048;
const ATLAS_PADDING = 4;
const TAB_BLEED_RATIO = 0.30; // Covers max tabDepth (0.25) + bevel stroke + safety margin
const SAMPLE_GRID = 16; // PRD: 16x16 per-piece OKLab sampling

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
type AnyCtx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function createSurface(width: number, height: number): { canvas: AnyCanvas; ctx: AnyCtx } {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: false });
    if (!ctx) throw new Error('Failed to create OffscreenCanvas 2D context');
    return { canvas, ctx };
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Failed to create Canvas 2D context');
  return { canvas, ctx };
}

function createReadableSurface(width: number, height: number): { canvas: AnyCanvas; ctx: AnyCtx } {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Failed to create OffscreenCanvas 2D context');
    return { canvas, ctx };
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Failed to create Canvas 2D context');
  return { canvas, ctx };
}

async function surfaceToBitmap(canvas: AnyCanvas): Promise<ImageBitmap> {
  if (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas) {
    return canvas.transferToImageBitmap();
  }
  return createImageBitmap(canvas as HTMLCanvasElement);
}

/**
 * Computes comfortable logical world piece dimensions, compact tray-thumbnail atlas dimensions,
 * and crisp GPU mask+bevel atlas dimensions.
 *
 * Tier 2 GPU Architecture:
 * - Board pieces sample the 100% native full-resolution photo directly on the GPU via dual-texture
 *   shader, so piece image sharpness is NEVER limited by atlas cell size!
 * - `maskCellW/H` controls only the smooth anti-aliased Bézier cutout + sculpted bevel mask.
 * - `thumbCellW/H` powers crisp 2D canvas thumbnails inside the frosted-glass trays & drag ghosts.
 */
function computeDimensions(
  imageWidth: number,
  imageHeight: number,
  rows: number,
  cols: number
): {
  pieceWidth: number;
  pieceHeight: number;
  thumbCellW: number;
  thumbCellH: number;
  thumbScale: number;
  maskCellW: number;
  maskCellH: number;
  maskScale: number;
} {
  const totalPieces = rows * cols;
  const aspect = imageWidth / Math.max(1, imageHeight);

  // Logical board size scales smoothly with sqrt(pieces) so pieces feel naturally sized
  const baseCell = totalPieces <= 120 ? 104 : totalPieces <= 250 ? 94 : totalPieces <= 450 ? 86 : 78;
  const pieceWidth = Math.round(baseCell * Math.sqrt(aspect / (cols / rows)));
  const pieceHeight = Math.round(pieceWidth / ((imageWidth / cols) / (imageHeight / rows)));
  const maxPieceDim = Math.max(pieceWidth, pieceHeight);

  // High-DPI tray thumbnail atlas (crisp Retina tray tiles & drag ghosts even at 400-800 pieces)
  const targetThumbMax = totalPieces > 450 ? 116 : totalPieces > 200 ? 124 : 136;
  const thumbScale = targetThumbMax / maxPieceDim;
  const thumbCellW = Math.max(44, Math.round(pieceWidth * thumbScale));
  const thumbCellH = Math.max(44, Math.round(pieceHeight * thumbScale));

  // High-resolution Bézier mask+bevel atlas (keeps cutout curves & bevels crisp at 300% zoom
  // while capping GPU mipmapped VRAM safely under iOS Safari limits even at 800 pieces)
  let targetMaskMax = 208;
  if (totalPieces > 500) targetMaskMax = 136;
  else if (totalPieces > 300) targetMaskMax = 152;
  else if (totalPieces > 150) targetMaskMax = 176;

  const maskScale = targetMaskMax / maxPieceDim;
  const maskCellW = Math.max(64, Math.round(pieceWidth * maskScale));
  const maskCellH = Math.max(64, Math.round(pieceHeight * maskScale));

  return {
    pieceWidth,
    pieceHeight,
    thumbCellW,
    thumbCellH,
    thumbScale: thumbCellW / pieceWidth,
    maskCellW,
    maskCellH,
    maskScale: maskCellW / pieceWidth,
  };
}

/**
 * Samples a baked piece sprite onto a 16x16 grid and computes perceptual OKLab mean & variance.
 */
function samplePieceOklab(
  sampleCtx: AnyCtx,
  pieceCanvas: AnyCanvas,
  pieceId: number
): PieceColorFeature {
  sampleCtx.clearRect(0, 0, SAMPLE_GRID, SAMPLE_GRID);
  sampleCtx.drawImage(pieceCanvas, 0, 0, SAMPLE_GRID, SAMPLE_GRID);
  const { data } = sampleCtx.getImageData(0, 0, SAMPLE_GRID, SAMPLE_GRID);

  let count = 0;
  let sumL = 0;
  let sumA = 0;
  let sumB = 0;
  const Ls: number[] = [];
  const As: number[] = [];
  const Bs: number[] = [];

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 160) continue;
    const [L, a, b] = rgbToOklab(data[i], data[i + 1], data[i + 2]);
    Ls.push(L);
    As.push(a);
    Bs.push(b);
    sumL += L;
    sumA += a;
    sumB += b;
    count++;
  }

  if (count === 0) {
    return { pieceId, meanL: 0.5, meanA: 0, meanB: 0, variance: 0 };
  }

  const meanL = sumL / count;
  const meanA = sumA / count;
  const meanB = sumB / count;

  let sqDiffSum = 0;
  for (let i = 0; i < count; i++) {
    const dL = (Ls[i] - meanL) * 1.1;
    const da = (As[i] - meanA) * 1.75;
    const db = (Bs[i] - meanB) * 1.75;
    sqDiffSum += dL * dL + da * da + db * db;
  }

  const variance = Math.sqrt(sqDiffSum / count);
  return { pieceId, meanL, meanA, meanB, variance };
}

export interface BakeOptions {
  imageBitmap: ImageBitmap;
  rows: number;
  cols: number;
  seed: number;
  runAutoSort: boolean;
  edgeDetection: EdgeDetectionMode;
  onProgress?: (stage: 'slicing' | 'atlasing' | 'clustering', percent: number, message: string) => void;
}

/**
 * Slices the puzzle into:
 * 1. Compact tray-thumbnail atlases (`atlases`) for instant 2D canvas tray grids & ghosts
 * 2. Tier 2 orthogonal Mask+Bevel atlases (`maskAtlases`) where:
 *      - R = top-left cardboard bevel highlight
 *      - G = bottom-right cardboard bevel shadow
 *      - B = hairline die-cut crease
 *      - A = single-pass anti-aliased Bézier cutout mask
 *    paired with exact full-resolution photo UVs so the WebGL board samples the full 4K photo directly!
 */
export async function bakePuzzleAtlases(options: BakeOptions): Promise<BakedPuzzleAtlasResult> {
  const { imageBitmap, rows, cols, seed, runAutoSort, edgeDetection, onProgress } = options;
  const totalPieces = rows * cols;
  const imgW = imageBitmap.width;
  const imgH = imageBitmap.height;

  onProgress?.('slicing', 5, `Generating ${totalPieces} unique jigsaw edges…`);

  const graph = generateEdgeGraph(rows, cols, seed);
  const {
    pieceWidth,
    pieceHeight,
    thumbCellW,
    thumbCellH,
    thumbScale,
    maskCellW,
    maskCellH,
    maskScale,
  } = computeDimensions(imgW, imgH, rows, cols);

  // Tray thumbnail sprite geometry
  const thumbBleedX = Math.ceil(thumbCellW * TAB_BLEED_RATIO);
  const thumbBleedY = Math.ceil(thumbCellH * TAB_BLEED_RATIO);
  const thumbSpriteW = thumbCellW + thumbBleedX * 2;
  const thumbSpriteH = thumbCellH + thumbBleedY * 2;

  // Mask+bevel sprite geometry (exact rational bleed ratios match full-res photo UVs to IEEE-754 precision!)
  const maskBleedX = Math.ceil(maskCellW * TAB_BLEED_RATIO);
  const maskBleedY = Math.ceil(maskCellH * TAB_BLEED_RATIO);
  const maskSpriteW = maskCellW + maskBleedX * 2;
  const maskSpriteH = maskCellH + maskBleedY * 2;

  const maskBleedFracX = maskBleedX / maskCellW;
  const maskBleedFracY = maskBleedY / maskCellH;
  const localHalfW = pieceWidth * (0.5 + maskBleedFracX);
  const localHalfH = pieceHeight * (0.5 + maskBleedFracY);

  // Source image cell size
  const srcCellW = imgW / cols;
  const srcCellH = imgH / rows;
  const scaleFromSrcX = thumbCellW / srcCellW;
  const scaleFromSrcY = thumbCellH / srcCellH;

  // Reused scratch canvases (tiny memory footprint)
  const { canvas: thumbCanvas, ctx: thumbCtx } = createSurface(thumbSpriteW, thumbSpriteH);
  const { canvas: maskCanvas, ctx: maskCtx } = createSurface(maskSpriteW, maskSpriteH);
  const { ctx: sampleCtx } = createReadableSurface(SAMPLE_GRID, SAMPLE_GRID);

  // Grid packing for tray thumbnail atlases
  const thumbSlotW = thumbSpriteW + ATLAS_PADDING;
  const thumbSlotH = thumbSpriteH + ATLAS_PADDING;
  const thumbSlotsPerRow = Math.max(1, Math.floor((ATLAS_SIZE - ATLAS_PADDING) / thumbSlotW));
  const thumbSlotsPerCol = Math.max(1, Math.floor((ATLAS_SIZE - ATLAS_PADDING) / thumbSlotH));
  const thumbSlotsPerAtlas = thumbSlotsPerRow * thumbSlotsPerCol;

  const thumbAtlasSurfaces: Array<{ canvas: AnyCanvas; ctx: AnyCtx }> = [];
  const ensureThumbAtlas = (atlasIndex: number) => {
    while (thumbAtlasSurfaces.length <= atlasIndex) {
      thumbAtlasSurfaces.push(createSurface(ATLAS_SIZE, ATLAS_SIZE));
    }
    return thumbAtlasSurfaces[atlasIndex];
  };

  // Grid packing for GPU Mask+Bevel atlases
  const maskSlotW = maskSpriteW + ATLAS_PADDING;
  const maskSlotH = maskSpriteH + ATLAS_PADDING;
  const maskSlotsPerRow = Math.max(1, Math.floor((ATLAS_SIZE - ATLAS_PADDING) / maskSlotW));
  const maskSlotsPerCol = Math.max(1, Math.floor((ATLAS_SIZE - ATLAS_PADDING) / maskSlotH));
  const maskSlotsPerAtlas = maskSlotsPerRow * maskSlotsPerCol;

  const maskAtlasSurfaces: Array<{ canvas: AnyCanvas; ctx: AnyCtx }> = [];
  const ensureMaskAtlas = (atlasIndex: number) => {
    while (maskAtlasSurfaces.length <= atlasIndex) {
      maskAtlasSurfaces.push(createSurface(ATLAS_SIZE, ATLAS_SIZE));
    }
    return maskAtlasSurfaces[atlasIndex];
  };

  const frames: PieceSpriteFrame[] = new Array(totalPieces);
  const maskFrames: MaskSpriteFrame[] = new Array(totalPieces);
  const colorFeatures: PieceColorFeature[] = new Array(totalPieces);

  const progressStep = Math.max(1, Math.floor(totalPieces / 18));
  const thumbBevelOffset = Math.max(0.9, Math.min(1.6, thumbCellW * 0.014));
  const maskBevelOffset = Math.max(1.2, Math.min(2.6, maskCellW * 0.014));

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const pieceId = r * cols + c;

      // ---- 1. Bake compact tray thumbnail + sample OKLab ----
      thumbCtx.clearRect(0, 0, thumbSpriteW, thumbSpriteH);
      thumbCtx.save();

      tracePiecePath(thumbCtx, graph, r, c, thumbBleedX, thumbBleedY, thumbCellW, thumbCellH);
      thumbCtx.clip();

      const rawSrcX = c * srcCellW - thumbBleedX / scaleFromSrcX;
      const rawSrcY = r * srcCellH - thumbBleedY / scaleFromSrcY;
      const rawSrcW = thumbSpriteW / scaleFromSrcX;
      const rawSrcH = thumbSpriteH / scaleFromSrcY;

      const clampedSrcX = Math.max(0, rawSrcX);
      const clampedSrcY = Math.max(0, rawSrcY);
      const clampedSrcR = Math.min(imgW, rawSrcX + rawSrcW);
      const clampedSrcB = Math.min(imgH, rawSrcY + rawSrcH);
      const copyW = clampedSrcR - clampedSrcX;
      const copyH = clampedSrcB - clampedSrcY;

      if (copyW > 0 && copyH > 0) {
        const destX = (clampedSrcX - rawSrcX) * scaleFromSrcX;
        const destY = (clampedSrcY - rawSrcY) * scaleFromSrcY;
        const destW = copyW * scaleFromSrcX;
        const destH = copyH * scaleFromSrcY;
        thumbCtx.imageSmoothingEnabled = true;
        thumbCtx.imageSmoothingQuality = 'high';
        thumbCtx.drawImage(imageBitmap, clampedSrcX, clampedSrcY, copyW, copyH, destX, destY, destW, destH);
      }

      // Subtle tray thumbnail bevel
      thumbCtx.save();
      thumbCtx.translate(thumbBevelOffset, thumbBevelOffset);
      tracePiecePath(thumbCtx, graph, r, c, thumbBleedX, thumbBleedY, thumbCellW, thumbCellH);
      thumbCtx.strokeStyle = 'rgba(255, 252, 245, 0.30)';
      thumbCtx.lineWidth = thumbBevelOffset * 1.4;
      thumbCtx.stroke();
      thumbCtx.restore();

      thumbCtx.save();
      thumbCtx.translate(-thumbBevelOffset, -thumbBevelOffset);
      tracePiecePath(thumbCtx, graph, r, c, thumbBleedX, thumbBleedY, thumbCellW, thumbCellH);
      thumbCtx.strokeStyle = 'rgba(15, 12, 10, 0.28)';
      thumbCtx.lineWidth = thumbBevelOffset * 1.4;
      thumbCtx.stroke();
      thumbCtx.restore();

      tracePiecePath(thumbCtx, graph, r, c, thumbBleedX, thumbBleedY, thumbCellW, thumbCellH);
      thumbCtx.strokeStyle = 'rgba(20, 18, 16, 0.22)';
      thumbCtx.lineWidth = Math.max(0.8, thumbScale * 0.8);
      thumbCtx.stroke();
      thumbCtx.restore();

      // Sample 16x16 OKLab color & variance for adaptive color sorting
      colorFeatures[pieceId] = samplePieceOklab(sampleCtx, thumbCanvas, pieceId);

      // Blit into tray thumbnail atlas
      const tAtlasIdx = Math.floor(pieceId / thumbSlotsPerAtlas);
      const tLocalIdx = pieceId % thumbSlotsPerAtlas;
      const tCol = tLocalIdx % thumbSlotsPerRow;
      const tRow = Math.floor(tLocalIdx / thumbSlotsPerRow);
      const tax = ATLAS_PADDING + tCol * thumbSlotW;
      const tay = ATLAS_PADDING + tRow * thumbSlotH;

      ensureThumbAtlas(tAtlasIdx).ctx.drawImage(thumbCanvas, tax, tay);

      frames[pieceId] = {
        pieceId,
        atlasIndex: tAtlasIdx,
        x: tax,
        y: tay,
        w: thumbSpriteW,
        h: thumbSpriteH,
        centerOffsetX: thumbBleedX + thumbCellW * 0.5,
        centerOffsetY: thumbBleedY + thumbCellH * 0.5,
      };

      // ---- 2. Bake Tier 2 orthogonal GPU Mask+Bevel tile ----
      // R = top-left highlight, G = bottom-right shadow, B = die-cut crease, A = anti-aliased cutout mask
      maskCtx.clearRect(0, 0, maskSpriteW, maskSpriteH);
      maskCtx.save();
      tracePiecePath(maskCtx, graph, r, c, maskBleedX, maskBleedY, maskCellW, maskCellH);
      maskCtx.fillStyle = '#000000';
      maskCtx.fill();
      maskCtx.clip();

      maskCtx.globalCompositeOperation = 'lighter';

      // R channel: top-left bevel highlight
      maskCtx.save();
      maskCtx.translate(maskBevelOffset, maskBevelOffset);
      tracePiecePath(maskCtx, graph, r, c, maskBleedX, maskBleedY, maskCellW, maskCellH);
      maskCtx.strokeStyle = 'rgb(255, 0, 0)';
      maskCtx.lineWidth = maskBevelOffset * 1.45;
      maskCtx.stroke();
      maskCtx.restore();

      // G channel: bottom-right bevel shadow
      maskCtx.save();
      maskCtx.translate(-maskBevelOffset, -maskBevelOffset);
      tracePiecePath(maskCtx, graph, r, c, maskBleedX, maskBleedY, maskCellW, maskCellH);
      maskCtx.strokeStyle = 'rgb(0, 255, 0)';
      maskCtx.lineWidth = maskBevelOffset * 1.45;
      maskCtx.stroke();
      maskCtx.restore();

      // B channel: crisp hairline die-cut crease
      tracePiecePath(maskCtx, graph, r, c, maskBleedX, maskBleedY, maskCellW, maskCellH);
      maskCtx.strokeStyle = 'rgb(0, 0, 255)';
      maskCtx.lineWidth = Math.max(1.0, maskCellW * 0.0085);
      maskCtx.stroke();
      maskCtx.restore();

      // Single-pass destination-in alpha mask pass guarantees zero additive alpha fattening on 1px edges
      maskCtx.save();
      maskCtx.globalCompositeOperation = 'destination-in';
      tracePiecePath(maskCtx, graph, r, c, maskBleedX, maskBleedY, maskCellW, maskCellH);
      maskCtx.fillStyle = '#000000';
      maskCtx.fill();
      maskCtx.restore();

      const mAtlasIdx = Math.floor(pieceId / maskSlotsPerAtlas);
      const mLocalIdx = pieceId % maskSlotsPerAtlas;
      const mCol = mLocalIdx % maskSlotsPerRow;
      const mRow = Math.floor(mLocalIdx / maskSlotsPerRow);
      const max = ATLAS_PADDING + mCol * maskSlotW;
      const may = ATLAS_PADDING + mRow * maskSlotH;

      ensureMaskAtlas(mAtlasIdx).ctx.drawImage(maskCanvas, max, may);

      maskFrames[pieceId] = {
        pieceId,
        atlasIndex: mAtlasIdx,
        x: max,
        y: may,
        w: maskSpriteW,
        h: maskSpriteH,
        centerOffsetX: maskBleedX + maskCellW * 0.5,
        centerOffsetY: maskBleedY + maskCellH * 0.5,
        photoU0: (c - maskBleedFracX) / cols,
        photoV0: (r - maskBleedFracY) / rows,
        photoU1: (c + 1 + maskBleedFracX) / cols,
        photoV1: (r + 1 + maskBleedFracY) / rows,
        localLeft: -localHalfW,
        localTop: -localHalfH,
        localRight: localHalfW,
        localBottom: localHalfH,
      };

      if (pieceId % progressStep === 0) {
        const pct = 10 + Math.round((pieceId / totalPieces) * 68);
        onProgress?.('slicing', pct, `Cutting piece ${pieceId + 1} of ${totalPieces}…`);
      }
    }
  }

  onProgress?.('atlasing', 82, 'Preparing high-resolution board…');

  const atlases: ImageBitmap[] = [];
  for (const surface of thumbAtlasSurfaces) {
    atlases.push(await surfaceToBitmap(surface.canvas));
  }

  const maskAtlases: ImageBitmap[] = [];
  for (const surface of maskAtlasSurfaces) {
    maskAtlases.push(await surfaceToBitmap(surface.canvas));
  }

  let autoTrays;
  let autoTrayAssignments;

  if (runAutoSort) {
    onProgress?.('clustering', 92, 'Sorting pieces by color…');
    const featureMap = new Map<number, PieceColorFeature>();
    for (const f of colorFeatures) featureMap.set(f.pieceId, f);

    const pieceMeta = Array.from({ length: totalPieces }, (_, id) => {
      const r = Math.floor(id / cols);
      const c = id % cols;
      const isCorner = (r === 0 || r === rows - 1) && (c === 0 || c === cols - 1);
      const isEdge = r === 0 || r === rows - 1 || c === 0 || c === cols - 1;
      return { id, isCorner, isEdge };
    });

    const sorted = runAdaptiveColorSort({
      pieces: pieceMeta,
      features: featureMap,
      edgeDetection,
      seed,
    });
    autoTrays = sorted.trays;
    autoTrayAssignments = sorted.assignments;
  }

  onProgress?.('clustering', 100, 'Ready to play!');

  return {
    atlases,
    frames,
    maskAtlases,
    maskFrames,
    maskAtlasSize: ATLAS_SIZE,
    maskScale,
    colorFeatures,
    pieceWidth,
    pieceHeight,
    spriteScale: thumbScale,
    boardWidth: pieceWidth * cols,
    boardHeight: pieceHeight * rows,
    autoTrays,
    autoTrayAssignments,
  };
}
