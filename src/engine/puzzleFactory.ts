import type {
  BakedPuzzleAtlasResult,
  PieceState,
  PuzzleSettings,
  PuzzleState,
  RotationAngle,
  Tray,
} from '../types/puzzle';
import { createRng, shuffleArray } from './prng';

const ROTATIONS: RotationAngle[] = [0, 90, 180, 270];

/**
 * Builds the initial PuzzleState (trays + piece positions, rotations, and assignments)
 * from the baked atlas result and player settings.
 */
export function createInitialPuzzleState(params: {
  id: string;
  settings: PuzzleSettings;
  baked: BakedPuzzleAtlasResult;
}): PuzzleState {
  const { id, settings, baked } = params;
  const { rows, cols, rotationEnabled, sortingMode, edgeDetection, initialPlacement, seed } = settings;
  const totalPieces = rows * cols;
  const rng = createRng(seed ^ 0x517cc1b7);

  const trays: Tray[] = [];
  const trayAssignments = new Map<number, string>();

  if (sortingMode === 'auto' && baked.autoTrays && baked.autoTrayAssignments) {
    // Include an Unsorted fallback tray only if needed later (e.g., if user deletes a tray)
    for (const t of baked.autoTrays) {
      trays.push({ ...t });
    }
    for (const [pidStr, trayId] of Object.entries(baked.autoTrayAssignments)) {
      trayAssignments.set(Number(pidStr), trayId);
    }
  } else {
    // Manual (DIY Trays) mode
    let sortOrder = 0;

    if (edgeDetection === 'corners_and_edges') {
      trays.push({
        id: 'sys-corners',
        type: 'corners',
        origin: 'system',
        label: 'Corners',
        hexColor: '#d97742',
        iconId: 'corner-frame',
        sortOrder: sortOrder++,
      });
      trays.push({
        id: 'sys-edges',
        type: 'edges',
        origin: 'system',
        label: 'Edges',
        hexColor: '#5c8f83',
        iconId: 'border-frame',
        sortOrder: sortOrder++,
      });
    } else if (edgeDetection === 'edges') {
      trays.push({
        id: 'sys-edges',
        type: 'edges',
        origin: 'system',
        label: 'Edges',
        hexColor: '#5c8f83',
        iconId: 'border-frame',
        sortOrder: sortOrder++,
      });
    }

    trays.push({
      id: 'sys-unsorted',
      type: 'unsorted',
      origin: 'system',
      label: 'Unsorted',
      hexColor: '#8d8478',
      iconId: 'layers',
      sortOrder: sortOrder++,
    });

    for (let pid = 0; pid < totalPieces; pid++) {
      const r = Math.floor(pid / cols);
      const c = pid % cols;
      const isCorner = (r === 0 || r === rows - 1) && (c === 0 || c === cols - 1);
      const isEdge = r === 0 || r === rows - 1 || c === 0 || c === cols - 1;

      if (edgeDetection === 'corners_and_edges') {
        if (isCorner) trayAssignments.set(pid, 'sys-corners');
        else if (isEdge) trayAssignments.set(pid, 'sys-edges');
        else trayAssignments.set(pid, 'sys-unsorted');
      } else if (edgeDetection === 'edges') {
        if (isEdge) trayAssignments.set(pid, 'sys-edges');
        else trayAssignments.set(pid, 'sys-unsorted');
      } else {
        trayAssignments.set(pid, 'sys-unsorted');
      }
    }
  }

  // Board perimeter scatter coordinates (when manual + board_perimeter is selected)
  const scatterAroundPerimeter = sortingMode === 'manual' && initialPlacement === 'board_perimeter';
  const pieceIdsShuffled = shuffleArray(
    Array.from({ length: totalPieces }, (_, i) => i),
    rng
  );

  // Compute clean ring positions around the board rectangle for perimeter scatter
  const perimeterCoords = new Map<number, { x: number; y: number }>();
  if (scatterAroundPerimeter) {
    const bw = baked.boardWidth;
    const bh = baked.boardHeight;
    const pw = baked.pieceWidth;
    const ph = baked.pieceHeight;
    const ringMargin = Math.max(pw, ph) * 1.15;
    const step = Math.max(pw, ph) * 1.18;

    // Distribute pieces around rings outside [0..bw, 0..bh]
    let ring = 0;
    let placed = 0;
    while (placed < pieceIdsShuffled.length) {
      const offset = ringMargin + ring * step;
      const minX = -offset;
      const maxX = bw + offset;
      const minY = -offset;
      const maxY = bh + offset;

      const slots: Array<{ x: number; y: number }> = [];
      for (let x = minX; x <= maxX; x += step) {
        slots.push({ x, y: minY });
        slots.push({ x, y: maxY });
      }
      for (let y = minY + step; y <= maxY - step; y += step) {
        slots.push({ x: minX, y });
        slots.push({ x: maxX, y });
      }

      const shuffledSlots = shuffleArray(slots, rng);
      for (const s of shuffledSlots) {
        if (placed >= pieceIdsShuffled.length) break;
        const pid = pieceIdsShuffled[placed++];
        perimeterCoords.set(pid, {
          x: s.x + (rng() - 0.5) * pw * 0.25,
          y: s.y + (rng() - 0.5) * ph * 0.25,
        });
      }
      ring++;
    }
  }

  const pieces: PieceState[] = new Array(totalPieces);

  for (let pid = 0; pid < totalPieces; pid++) {
    const row = Math.floor(pid / cols);
    const col = pid % cols;
    const isCorner = (row === 0 || row === rows - 1) && (col === 0 || col === cols - 1);
    const isEdge = row === 0 || row === rows - 1 || col === 0 || col === cols - 1;
    const rotation: RotationAngle = rotationEnabled
      ? ROTATIONS[Math.floor(rng() * 4)]
      : 0;

    // If perimeter scatter AND piece belongs to unsorted (or edgeDetection is off), place on board perimeter
    const assignedTray = trayAssignments.get(pid) ?? trays[0]?.id ?? 'sys-unsorted';
    const putOnPerimeter = scatterAroundPerimeter && assignedTray === 'sys-unsorted';
    const coord = perimeterCoords.get(pid);

    pieces[pid] = {
      id: pid,
      row,
      col,
      isCorner,
      isEdge,
      groupId: pid,
      location: putOnPerimeter ? 'board' : 'tray',
      trayId: putOnPerimeter ? null : assignedTray,
      lastTrayId: assignedTray,
      x: coord ? coord.x : (col + 0.5) * baked.pieceWidth,
      y: coord ? coord.y : (row + 0.5) * baked.pieceHeight,
      rotation,
      zIndex: 1000 + pid,
    };
  }

  return {
    id,
    updatedAt: Date.now(),
    elapsedSeconds: 0,
    completed: false,
    hasPlayedIntro: false,
    settings,
    trays,
    pieces,
  };
}
