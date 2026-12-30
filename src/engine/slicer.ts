import type {
  BakedPuzzleAtlasResult,
  EdgeDetectionMode,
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
 * Computes comfortable logical world piece dimensions and VRAM-safe atlas sprite cell dimensions.
 * Guarantees 800-piece puzzles remain well under the 256 MB WebGL texture cap (~96-128 MB max).
 */
function computeDimensions(
  imageWidth: number,
  imageHeight: number,
  rows: number,
  cols: number
): {
  pieceWidth: number;
  pieceHeight: number;
  spriteCellW: number;
  spriteCellH: number;
  spriteScale: number;
} {
  const totalPieces = rows * cols;
  const aspect = imageWidth / Math.max(1, imageHeight);

  // Logical board size scales smoothly with sqrt(pieces) so pieces feel naturally sized
  const baseCell = totalPieces <= 120 ? 104 : totalPieces <= 250 ? 94 : totalPieces <= 450 ? 86 : 78;
  const pieceWidth = Math.round(baseCell * Math.sqrt(aspect / (cols / rows)));
  const pieceHeight = Math.round(pieceWidth / ((imageWidth / cols) / (imageHeight / rows)));

  // Atlas sprite cell resolution balances crisp zoom detail with <256 MB GPU budget
  // At 800 pieces, spriteCell ~ 104px => padded sprite ~ 168px => 12x12 = 144/atlas => 6 atlases (~96 MB VRAM)
  let targetSpriteMax = 172;
  if (totalPieces > 500) targetSpriteMax = 108;
  else if (totalPieces > 300) targetSpriteMax = 128;
  else if (totalPieces > 150) targetSpriteMax = 148;

  // Never needlessly upscale far beyond source pixels
  const srcCellMax = Math.max(imageWidth / cols, imageHeight / rows);
  const clampedCellMax = Math.max(64, Math.min(targetSpriteMax, Math.ceil(srcCellMax * 1.25)));

  const spriteScale = clampedCellMax / Math.max(pieceWidth, pieceHeight);
  const spriteCellW = Math.max(40, Math.round(pieceWidth * spriteScale));
  const spriteCellH = Math.max(40, Math.round(pieceHeight * spriteScale));

  return {
    pieceWidth,
    pieceHeight,
    spriteCellW,
    spriteCellH,
    spriteScale: spriteCellW / pieceWidth,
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
    if (data[i + 3] < 160) continue; // Ignore transparent exterior around tabs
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
 * Slices the source image into interlocking Cubic Bézier sprites with subtle cardboard
 * bevel lighting, packs them into 2048x2048 WebGL texture atlases, extracts 16x16 OKLab
 * color features, and optionally runs adaptive OKLab color sorting.
 */
export async function bakePuzzleAtlases(options: BakeOptions): Promise<BakedPuzzleAtlasResult> {
  const { imageBitmap, rows, cols, seed, runAutoSort, edgeDetection, onProgress } = options;
  const totalPieces = rows * cols;
  const imgW = imageBitmap.width;
  const imgH = imageBitmap.height;

  onProgress?.('slicing', 5, `Generating ${totalPieces} unique jigsaw edges…`);

  const graph = generateEdgeGraph(rows, cols, seed);
  const { pieceWidth, pieceHeight, spriteCellW, spriteCellH, spriteScale } = computeDimensions(
    imgW,
    imgH,
    rows,
    cols
  );

  // Bleed padding around the base cell so outward tabs + bevel never clip
  const bleedX = Math.ceil(spriteCellW * TAB_BLEED_RATIO);
  const bleedY = Math.ceil(spriteCellH * TAB_BLEED_RATIO);
  const spriteW = spriteCellW + bleedX * 2;
  const spriteH = spriteCellH + bleedY * 2;

  // Source image cell size
  const srcCellW = imgW / cols;
  const srcCellH = imgH / rows;
  const scaleFromSrcX = spriteCellW / srcCellW;
  const scaleFromSrcY = spriteCellH / srcCellH;

  // Reused scratch canvas for baking one piece at a time (tiny memory footprint)
  const { canvas: pieceCanvas, ctx: pieceCtx } = createSurface(spriteW, spriteH);
  const { ctx: sampleCtx } = createReadableSurface(SAMPLE_GRID, SAMPLE_GRID);

  // Grid packing inside 2048x2048 atlases
  const slotW = spriteW + ATLAS_PADDING;
  const slotH = spriteH + ATLAS_PADDING;
  const slotsPerRow = Math.max(1, Math.floor((ATLAS_SIZE - ATLAS_PADDING) / slotW));
  const slotsPerCol = Math.max(1, Math.floor((ATLAS_SIZE - ATLAS_PADDING) / slotH));
  const slotsPerAtlas = slotsPerRow * slotsPerCol;

  const atlasSurfaces: Array<{ canvas: AnyCanvas; ctx: AnyCtx }> = [];
  const ensureAtlas = (atlasIndex: number) => {
    while (atlasSurfaces.length <= atlasIndex) {
      atlasSurfaces.push(createSurface(ATLAS_SIZE, ATLAS_SIZE));
    }
    return atlasSurfaces[atlasIndex];
  };

  const frames: PieceSpriteFrame[] = new Array(totalPieces);
  const colorFeatures: PieceColorFeature[] = new Array(totalPieces);

  const progressStep = Math.max(1, Math.floor(totalPieces / 18));

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const pieceId = r * cols + c;

      // Clear scratch canvas
      pieceCtx.clearRect(0, 0, spriteW, spriteH);
      pieceCtx.save();

      // Trace interlocking piece outline with base cell at (bleedX, bleedY)
      tracePiecePath(pieceCtx, graph, r, c, bleedX, bleedY, spriteCellW, spriteCellH);
      pieceCtx.clip();

      // Draw image region aligned so piece (r, c) maps cleanly into (bleedX, bleedY, spriteCellW, spriteCellH)
      // Expand source read rect to cover tab bleed, clamped to image bounds
      const rawSrcX = c * srcCellW - bleedX / scaleFromSrcX;
      const rawSrcY = r * srcCellH - bleedY / scaleFromSrcY;
      const rawSrcW = spriteW / scaleFromSrcX;
      const rawSrcH = spriteH / scaleFromSrcY;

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
        pieceCtx.imageSmoothingEnabled = true;
        pieceCtx.imageSmoothingQuality = 'high';
        pieceCtx.drawImage(imageBitmap, clampedSrcX, clampedSrcY, copyW, copyH, destX, destY, destW, destH);
      }

      // Tactile cardboard bevel: subtle top-left inner highlight & bottom-right inner shadow
      // Drawn inside clip so edges feel sculpted without adding harsh outlines
      const bevelOffset = Math.max(1.1, Math.min(2.2, spriteCellW * 0.015));

      pieceCtx.save();
      pieceCtx.translate(bevelOffset, bevelOffset);
      tracePiecePath(pieceCtx, graph, r, c, bleedX, bleedY, spriteCellW, spriteCellH);
      pieceCtx.strokeStyle = 'rgba(255, 252, 245, 0.34)';
      pieceCtx.lineWidth = bevelOffset * 1.45;
      pieceCtx.stroke();
      pieceCtx.restore();

      pieceCtx.save();
      pieceCtx.translate(-bevelOffset, -bevelOffset);
      tracePiecePath(pieceCtx, graph, r, c, bleedX, bleedY, spriteCellW, spriteCellH);
      pieceCtx.strokeStyle = 'rgba(15, 12, 10, 0.32)';
      pieceCtx.lineWidth = bevelOffset * 1.45;
      pieceCtx.stroke();
      pieceCtx.restore();

      // Hairline physical die-cut crease edge
      tracePiecePath(pieceCtx, graph, r, c, bleedX, bleedY, spriteCellW, spriteCellH);
      pieceCtx.strokeStyle = 'rgba(20, 18, 16, 0.24)';
      pieceCtx.lineWidth = Math.max(0.85, spriteScale * 0.85);
      pieceCtx.stroke();

      pieceCtx.restore();

      // Sample 16x16 OKLab color & variance for adaptive color sorting
      colorFeatures[pieceId] = samplePieceOklab(sampleCtx, pieceCanvas, pieceId);

      // Blit into packed 2048x2048 atlas sheet
      const atlasIndex = Math.floor(pieceId / slotsPerAtlas);
      const localIndex = pieceId % slotsPerAtlas;
      const slotCol = localIndex % slotsPerRow;
      const slotRow = Math.floor(localIndex / slotsPerRow);
      const ax = ATLAS_PADDING + slotCol * slotW;
      const ay = ATLAS_PADDING + slotRow * slotH;

      const atlas = ensureAtlas(atlasIndex);
      atlas.ctx.drawImage(pieceCanvas, ax, ay);

      frames[pieceId] = {
        pieceId,
        atlasIndex,
        x: ax,
        y: ay,
        w: spriteW,
        h: spriteH,
        centerOffsetX: bleedX + spriteCellW * 0.5,
        centerOffsetY: bleedY + spriteCellH * 0.5,
      };

      if (pieceId % progressStep === 0) {
        const pct = 10 + Math.round((pieceId / totalPieces) * 68);
        onProgress?.('slicing', pct, `Cutting piece ${pieceId + 1} of ${totalPieces}…`);
      }
    }
  }

  onProgress?.('atlasing', 82, `Packing ${atlasSurfaces.length} WebGL texture ${atlasSurfaces.length === 1 ? 'atlas' : 'atlases'}…`);

  const atlases: ImageBitmap[] = [];
  for (const surface of atlasSurfaces) {
    atlases.push(await surfaceToBitmap(surface.canvas));
  }

  let autoTrays;
  let autoTrayAssignments;

  if (runAutoSort) {
    onProgress?.('clustering', 92, 'Grouping pieces with OKLab color analysis…');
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
    colorFeatures,
    pieceWidth,
    pieceHeight,
    spriteScale,
    boardWidth: pieceWidth * cols,
    boardHeight: pieceHeight * rows,
    autoTrays,
    autoTrayAssignments,
  };
}
