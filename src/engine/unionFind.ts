import type { PieceState, RotationAngle } from '../types/puzzle';

/**
 * Disjoint Set (Union-Find) for rigid-body puzzle piece clustering.
 * Pieces snapped together share a `groupId` and move/rotate as one unit.
 */
export class UnionFind {
  private parent: Int32Array;
  private size: Int32Array;

  constructor(count: number, pieces?: PieceState[]) {
    this.parent = new Int32Array(count);
    this.size = new Int32Array(count);

    for (let i = 0; i < count; i++) {
      this.parent[i] = i;
      this.size[i] = 1;
    }

    if (pieces) {
      const groupRoot = new Map<number, number>();
      for (const p of pieces) {
        const existing = groupRoot.get(p.groupId);
        if (existing === undefined) {
          groupRoot.set(p.groupId, p.id);
        } else {
          this.union(existing, p.id);
        }
      }
    }
  }

  find(x: number): number {
    let root = x;
    while (this.parent[root] !== root) {
      root = this.parent[root];
    }
    let cur = x;
    while (cur !== root) {
      const next = this.parent[cur];
      this.parent[cur] = root;
      cur = next;
    }
    return root;
  }

  union(a: number, b: number): number {
    let ra = this.find(a);
    let rb = this.find(b);
    if (ra === rb) return ra;
    if (this.size[ra] < this.size[rb]) {
      [ra, rb] = [rb, ra];
    }
    this.parent[rb] = ra;
    this.size[ra] += this.size[rb];
    return ra;
  }

  getSize(x: number): number {
    return this.size[this.find(x)];
  }
}

/**
 * Rotates a local offset vector (dx, dy) clockwise by angle (0, 90, 180, 270 degrees)
 * in screen coordinates (x right, y down).
 */
export function rotateVec(dx: number, dy: number, rotation: RotationAngle): { x: number; y: number } {
  switch (rotation) {
    case 0:
      return { x: dx, y: dy };
    case 90:
      return { x: -dy, y: dx };
    case 180:
      return { x: -dx, y: -dy };
    case 270:
      return { x: dy, y: -dx };
  }
}

export interface SnapMatch {
  /** Target stationary piece we snap onto */
  anchorPieceId: number;
  /** Dragged piece that matched its neighbor */
  draggedPieceId: number;
  /** Translation delta to apply to the entire dragged cluster so it aligns cleanly */
  deltaX: number;
  deltaY: number;
  /** All newly joined neighbor pairs (for drawing seam shimmers) */
  joinedSeams: Array<{ pieceA: number; pieceB: number }>;
  /** All stationary group roots that will merge with the dragged group */
  mergedGroupRoots: number[];
}

/**
 * Checks whether any piece in `draggedGroupIds` is within snap tolerance (22% of piece width)
 * of a true grid neighbor on the board with matching orientation.
 */
export function findClusterSnapMatch(params: {
  pieces: PieceState[];
  rows: number;
  cols: number;
  pieceW: number;
  pieceH: number;
  draggedGroupId: number;
  toleranceFactor?: number;
}): SnapMatch | null {
  const { pieces, rows, cols, pieceW, pieceH, draggedGroupId, toleranceFactor = 0.22 } = params;

  const snapTolerance = Math.min(pieceW, pieceH) * toleranceFactor;
  const draggedPieces = pieces.filter(
    (p) => p.location === 'board' && p.groupId === draggedGroupId
  );
  if (draggedPieces.length === 0) return null;

  const byGrid = (r: number, c: number): PieceState | undefined => {
    if (r < 0 || r >= rows || c < 0 || c >= cols) return undefined;
    return pieces[r * cols + c];
  };

  let bestAnchor: PieceState | null = null;
  let bestDragged: PieceState | null = null;
  let bestDist = Infinity;
  let bestDeltaX = 0;
  let bestDeltaY = 0;

  const dirs: Array<[number, number]> = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];

  for (const dp of draggedPieces) {
    for (const [dr, dc] of dirs) {
      const nb = byGrid(dp.row + dr, dp.col + dc);
      if (!nb) continue;
      if (nb.location !== 'board') continue;
      if (nb.groupId === draggedGroupId) continue;
      if (nb.rotation !== dp.rotation) continue;

      // Expected position of `dp` relative to `nb` given their shared rotation
      // Unrotated delta from nb -> dp is (-dc * pieceW, -dr * pieceH) because nb is at (dp.row+dr, dp.col+dc)
      const localOffset = rotateVec(-dc * pieceW, -dr * pieceH, nb.rotation);
      const expectedX = nb.x + localOffset.x;
      const expectedY = nb.y + localOffset.y;

      const dx = expectedX - dp.x;
      const dy = expectedY - dp.y;
      const dist = Math.hypot(dx, dy);

      if (dist <= snapTolerance && dist < bestDist) {
        bestDist = dist;
        bestAnchor = nb;
        bestDragged = dp;
        bestDeltaX = dx;
        bestDeltaY = dy;
      }
    }
  }

  if (!bestAnchor || !bestDragged) return null;

  // After applying (bestDeltaX, bestDeltaY) to the dragged cluster, check ALL neighbors
  // that now align simultaneously (e.g., snapping a piece into an L-shaped pocket!)
  const joinedSeams: Array<{ pieceA: number; pieceB: number }> = [];
  const mergedGroupSet = new Set<number>();

  for (const dp of draggedPieces) {
    const snappedX = dp.x + bestDeltaX;
    const snappedY = dp.y + bestDeltaY;

    for (const [dr, dc] of dirs) {
      const nb = byGrid(dp.row + dr, dp.col + dc);
      if (!nb || nb.location !== 'board' || nb.groupId === draggedGroupId) continue;
      if (nb.rotation !== dp.rotation) continue;

      const localOffset = rotateVec(-dc * pieceW, -dr * pieceH, nb.rotation);
      const expectedX = nb.x + localOffset.x;
      const expectedY = nb.y + localOffset.y;

      // Allow tight secondary lock (within 6px) when multiple adjacent clusters touch simultaneously
      if (Math.hypot(expectedX - snappedX, expectedY - snappedY) <= Math.max(8, snapTolerance * 0.45)) {
        joinedSeams.push({ pieceA: dp.id, pieceB: nb.id });
        mergedGroupSet.add(nb.groupId);
      }
    }
  }

  return {
    anchorPieceId: bestAnchor.id,
    draggedPieceId: bestDragged.id,
    deltaX: bestDeltaX,
    deltaY: bestDeltaY,
    joinedSeams,
    mergedGroupRoots: Array.from(mergedGroupSet),
  };
}

/**
 * Computes completion percentage based on connected piece edges / cluster consolidation.
 * 0% at start (N independent groups), 100% when all pieces form 1 single board cluster.
 */
export function computeProgressStats(pieces: PieceState[]): {
  placedOnBoard: number;
  connectedGroups: number;
  progressPercent: number;
  isComplete: boolean;
} {
  const total = pieces.length;
  if (total <= 1) {
    return { placedOnBoard: total, connectedGroups: 1, progressPercent: 100, isComplete: true };
  }

  let placedOnBoard = 0;
  const boardGroupSizes = new Map<number, number>();
  for (const p of pieces) {
    if (p.location === 'board') {
      placedOnBoard++;
      boardGroupSizes.set(p.groupId, (boardGroupSizes.get(p.groupId) ?? 0) + 1);
    }
  }

  // Every merge reduces the number of independent pieces/groups by 1; total merges to win = total - 1
  let mergesDone = 0;
  for (const sz of boardGroupSizes.values()) {
    mergesDone += sz - 1;
  }

  const maxMerges = total - 1;
  const isComplete = placedOnBoard === total && boardGroupSizes.size === 1;
  const progressPercent = isComplete
    ? 100
    : Math.min(99, Math.round((mergesDone / maxMerges) * 100));

  return {
    placedOnBoard,
    connectedGroups: boardGroupSizes.size,
    progressPercent,
    isComplete,
  };
}
