import type { EdgeCurveParams, PuzzleEdgeGraph } from '../types/puzzle';
import { createRng, randRange } from './prng';

/**
 * Computes optimal rows (R) and columns (C) matching the image aspect ratio
 * so puzzle pieces remain roughly square, close to the target piece count.
 */
export function computeAspectGrid(
  imageWidth: number,
  imageHeight: number,
  targetPieces: number
): { rows: number; cols: number; actualCount: number } {
  const clampedTarget = Math.max(12, Math.min(850, Math.round(targetPieces)));
  const aspect = Math.max(0.25, Math.min(4.0, imageWidth / Math.max(1, imageHeight)));

  let bestCols = Math.max(2, Math.round(Math.sqrt(clampedTarget * aspect)));
  let bestRows = Math.max(2, Math.round(clampedTarget / bestCols));
  let bestScore = Infinity;

  // Search nearby integer grids for the best balance of target count & squareness
  for (let c = Math.max(2, bestCols - 3); c <= bestCols + 3; c++) {
    for (let r = Math.max(2, Math.floor(clampedTarget / c) - 2); r <= Math.ceil(clampedTarget / c) + 2; r++) {
      if (r < 2 || c < 2) continue;
      const count = r * c;
      const countError = Math.abs(count - clampedTarget) / clampedTarget;
      const pieceAspect = (imageWidth / c) / (imageHeight / r);
      const squareError = Math.abs(Math.log(pieceAspect));
      const score = countError * 1.15 + squareError * 0.85;
      if (score < bestScore) {
        bestScore = score;
        bestCols = c;
        bestRows = r;
      }
    }
  }

  return {
    rows: bestRows,
    cols: bestCols,
    actualCount: bestRows * bestCols,
  };
}

/**
 * Generates a deterministic shared interior edge graph with organic jitter
 * so even uniform-color regions (like blue skies) remain solvable by piece shape.
 */
export function generateEdgeGraph(
  rows: number,
  cols: number,
  seed: number
): PuzzleEdgeGraph {
  const rng = createRng(seed ^ 0x9e3779b9);

  const makeEdge = (): EdgeCurveParams => ({
    sign: rng() < 0.5 ? 1 : -1,
    offset: randRange(rng, -0.07, 0.07),
    tabDepth: randRange(rng, 0.20, 0.25),
    neckWidth: randRange(rng, 0.075, 0.105),
    headWidth: randRange(rng, 0.16, 0.205),
    asymmetry: randRange(rng, -0.028, 0.028),
    bulb: randRange(rng, 0.055, 0.085),
  });

  const hEdges: EdgeCurveParams[][] = [];
  for (let r = 0; r < rows - 1; r++) {
    const rowEdges: EdgeCurveParams[] = [];
    for (let c = 0; c < cols; c++) {
      rowEdges.push(makeEdge());
    }
    hEdges.push(rowEdges);
  }

  const vEdges: EdgeCurveParams[][] = [];
  for (let r = 0; r < rows; r++) {
    const rowEdges: EdgeCurveParams[] = [];
    for (let c = 0; c < cols - 1; c++) {
      rowEdges.push(makeEdge());
    }
    vEdges.push(rowEdges);
  }

  return { rows, cols, hEdges, vEdges };
}

interface Pt {
  x: number;
  y: number;
}

/**
 * Builds classic interlocking jigsaw Cubic Bézier control points in canonical unit edge space:
 * u in [0..1] along edge direction from start -> end,
 * v perpendicular (positive v = tab protrudes to the right-hand normal of edge vector).
 *
 * The canonical curve is built strictly from start -> end for a shared edge, and when
 * traced in reverse by the neighboring piece, we reverse the exact cubic Bézier segments
 * so adjacent pieces interlock with 0-pixel mathematical seams.
 */
function buildCanonicalEdgeSegments(edge: EdgeCurveParams): Array<[Pt, Pt, Pt]> {
  const s = edge.sign;
  const cx = 0.5 + edge.offset;
  const d = edge.tabDepth * s;
  const nw = edge.neckWidth;
  const hw = edge.headWidth;
  const asym = edge.asymmetry;
  const bulb = edge.bulb * s;

  // Shoulder entry points
  const s1x = cx - nw * 1.45;
  const s2x = cx + nw * 1.45;

  // Neck pinch points
  const n1x = cx - nw + asym * 0.35;
  const n2x = cx + nw + asym * 0.35;
  const neckY = d * 0.24;

  // Crown apex
  const topX = cx + asym * 0.6;
  const topY = d;

  // 4 smooth cubic Bézier segments forming a realistic classic wooden/cardboard jigsaw tab:
  // Seg 1: (0,0) -> (n1x, neckY) gentle dip then rise into left neck
  // Seg 2: (n1x, neckY) -> (topX, topY) swell around left bulb to crown
  // Seg 3: (topX, topY) -> (n2x, neckY) curve around right bulb back to right neck
  // Seg 4: (n2x, neckY) -> (1,0) smooth shoulder exit back to corner
  const seg1: [Pt, Pt, Pt] = [
    { x: Math.max(0.08, s1x * 0.55), y: -bulb * 0.35 },
    { x: s1x, y: -bulb * 0.55 },
    { x: n1x, y: neckY },
  ];

  const seg2: [Pt, Pt, Pt] = [
    { x: cx - hw * 1.15 + asym * 0.2, y: d * 0.52 },
    { x: cx - hw * 0.92 + asym * 0.5, y: topY + bulb * 0.22 },
    { x: topX, y: topY },
  ];

  const seg3: [Pt, Pt, Pt] = [
    { x: cx + hw * 0.92 + asym * 0.5, y: topY + bulb * 0.22 },
    { x: cx + hw * 1.15 + asym * 0.2, y: d * 0.52 },
    { x: n2x, y: neckY },
  ];

  const seg4: [Pt, Pt, Pt] = [
    { x: s2x, y: -bulb * 0.55 },
    { x: Math.min(0.92, 1 - (1 - s2x) * 0.55), y: -bulb * 0.35 },
    { x: 1, y: 0 },
  ];

  return [seg1, seg2, seg3, seg4];
}

/**
 * Traces one edge of a puzzle piece from (x0, y0) to (x1, y1) onto a CanvasRenderingContext2D
 * or OffscreenCanvasRenderingContext2D.
 *
 * When `reversed` is true, the canonical edge was defined from (x1, y1) -> (x0, y0), so we
 * reverse the Bézier segments verbatim to guarantee exact interlocking symmetry.
 */
function traceEdge(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  edge: EdgeCurveParams | null,
  reversed: boolean
): void {
  if (!edge || edge.sign === 0) {
    ctx.lineTo(x1, y1);
    return;
  }

  // Canonical frame origin & basis vectors always point along the canonical edge direction:
  // canonical start -> canonical end
  const ax = reversed ? x1 : x0;
  const ay = reversed ? y1 : y0;
  const bx = reversed ? x0 : x1;
  const by = reversed ? y0 : y1;

  const dx = bx - ax;
  const dy = by - ay;
  // Perpendicular normal in canonical direction (rotated +90 deg in screen coords: (-dy, dx))
  const nx = -dy;
  const ny = dx;

  const mapPt = (p: Pt): Pt => ({
    x: ax + dx * p.x + nx * p.y,
    y: ay + dy * p.x + ny * p.y,
  });

  const segments = buildCanonicalEdgeSegments(edge);

  if (!reversed) {
    for (const [c1, c2, end] of segments) {
      const m1 = mapPt(c1);
      const m2 = mapPt(c2);
      const me = mapPt(end);
      ctx.bezierCurveTo(m1.x, m1.y, m2.x, m2.y, me.x, me.y);
    }
  } else {
    // Reconstruct full point chain [start, (c1,c2,end)...] and traverse backwards
    const startPt: Pt = { x: 0, y: 0 };
    for (let i = segments.length - 1; i >= 0; i--) {
      const [c1, c2] = segments[i];
      const prevEnd = i === 0 ? startPt : segments[i - 1][2];
      const m1 = mapPt(c2);
      const m2 = mapPt(c1);
      const me = mapPt(prevEnd);
      ctx.bezierCurveTo(m1.x, m1.y, m2.x, m2.y, me.x, me.y);
    }
  }
}

/**
 * Traces the complete closed jigsaw outline of piece (row, col) positioned with its
 * base rectangle top-left at (ox, oy) and cell size (cellW, cellH).
 */
export function tracePiecePath(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  graph: PuzzleEdgeGraph,
  row: number,
  col: number,
  ox: number,
  oy: number,
  cellW: number,
  cellH: number
): void {
  const xL = ox;
  const xR = ox + cellW;
  const yT = oy;
  const yB = oy + cellH;

  // Shared edge lookup:
  // Top edge = hEdges[row - 1][col] (canonical left -> right)
  // Right edge = vEdges[row][col] (canonical top -> bottom)
  // Bottom edge = hEdges[row][col] (canonical left -> right, traced right -> left => reversed)
  // Left edge = vEdges[row][col - 1] (canonical top -> bottom, traced bottom -> top => reversed)
  const topEdge = row > 0 ? graph.hEdges[row - 1][col] : null;
  const rightEdge = col < graph.cols - 1 ? graph.vEdges[row][col] : null;
  const bottomEdge = row < graph.rows - 1 ? graph.hEdges[row][col] : null;
  const leftEdge = col > 0 ? graph.vEdges[row][col - 1] : null;

  ctx.beginPath();
  ctx.moveTo(xL, yT);
  traceEdge(ctx, xL, yT, xR, yT, topEdge, false);
  traceEdge(ctx, xR, yT, xR, yB, rightEdge, false);
  traceEdge(ctx, xR, yB, xL, yB, bottomEdge, true);
  traceEdge(ctx, xL, yB, xL, yT, leftEdge, true);
  ctx.closePath();
}

/**
 * Draws all interior cut lines for the Shuffle Intro animation overlay.
 */
export function drawAllCutLines(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  graph: PuzzleEdgeGraph,
  cellW: number,
  cellH: number
): void {
  // Horizontal interior cuts
  for (let r = 0; r < graph.rows - 1; r++) {
    const y = (r + 1) * cellH;
    for (let c = 0; c < graph.cols; c++) {
      const x0 = c * cellW;
      const x1 = (c + 1) * cellW;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      traceEdge(ctx, x0, y, x1, y, graph.hEdges[r][c], false);
      ctx.stroke();
    }
  }
  // Vertical interior cuts
  for (let r = 0; r < graph.rows; r++) {
    const y0 = r * cellH;
    const y1 = (r + 1) * cellH;
    for (let c = 0; c < graph.cols - 1; c++) {
      const x = (c + 1) * cellW;
      ctx.beginPath();
      ctx.moveTo(x, y0);
      traceEdge(ctx, x, y0, x, y1, graph.vEdges[r][c], false);
      ctx.stroke();
    }
  }
}
