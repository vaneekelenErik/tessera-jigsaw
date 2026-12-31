import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Frame,
  Inbox,
  Merge,
  MoreHorizontal,
  PanelRight,
  PanelTop,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import type {
  BakedPuzzleAtlasResult,
  PieceSpriteFrame,
  PieceState,
  RotationAngle,
  Tray,
  TrayDockMode,
} from '../types/puzzle';
import { CUSTOM_TRAY_SWATCHES, TRAY_ICON_IDS, TrayIcon } from './TrayIcons';
import { FloatingPieceGhost } from './FloatingPieceGhost';
import { audioEngine } from '../engine/audio';
import { useI18n } from '../i18n/I18nContext';

interface TranslucentTrayProps {
  baked: BakedPuzzleAtlasResult;
  trays: Tray[];
  pieces: PieceState[];
  dockMode: TrayDockMode;
  onToggleDockMode: () => void;
  canSideDock: boolean;
  tapToPlaceMode: boolean;
  selectedTapPieceId: number | null;
  dragHoverTrayId: string | null;
  dragHoverZone: 'tab' | 'body' | null;
  looseBoardCount: number;
  externalDropSignal: number;
  hiddenForIntro?: boolean;
  openOnIntroReveal?: boolean;
  trailingBarAction?: React.ReactNode;
  /** When true, a quick tap on a tray piece turns it 90° clockwise (unless Tap-to-Place mode is on) */
  rotationEnabled?: boolean;
  onRotateTrayPiece?: (pieceId: number) => void;
  onSelectTapPiece: (pieceId: number | null) => void;
  onDragOutPiece: (
    pieceId: number,
    clientX: number,
    clientY: number,
    pointerId: number,
    pointerType: string
  ) => void;
  onMovePieceToTray: (pieceId: number, targetTrayId: string) => void;
  onCreateCustomTray: (label: string, hexColor: string, iconId: string) => string;
  onRenameTray: (trayId: string, nextLabel: string) => void;
  onMergeTrays: (sourceTrayId: string, targetTrayId: string) => void;
  onDeleteTray: (trayId: string) => void;
  onAutoSortUnsorted: () => void;
  onExtractRemainingEdges: () => void;
  onReturnLooseToTrays: () => void;
}

const TILE_SIZE = 74;
const TILE_GAP = 8;

interface PieceThumbProps {
  piece: PieceState;
  frame: PieceSpriteFrame;
  atlas: ImageBitmap;
  isSelected: boolean;
  quickSortActive: boolean;
  onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>, piece: PieceState) => void;
  onClick: (piece: PieceState) => void;
}

/**
 * Renders an individual baked piece thumbnail directly from the WebGL atlas ImageBitmap
 * inside a tiny canvas (zero extra memory, crisp interlocking silhouette + rotation).
 */
const PieceThumb = memo(function PieceThumb({
  piece,
  frame,
  atlas,
  isSelected,
  quickSortActive,
  onPointerDown,
  onClick,
}: PieceThumbProps) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const size = TILE_SIZE - 8;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, size, size);

    const scale = Math.min((size - 6) / frame.w, (size - 6) / frame.h);
    const drawW = frame.w * scale;
    const drawH = frame.h * scale;

    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.rotate((piece.rotation * Math.PI) / 180);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      atlas,
      frame.x,
      frame.y,
      frame.w,
      frame.h,
      -drawW / 2,
      -drawH / 2,
      drawW,
      drawH
    );
    ctx.restore();
  }, [atlas, frame, piece.rotation]);

  const roleSuffix = piece.isCorner
    ? t('tray.pieceCornerSuffix')
    : piece.isEdge
      ? t('tray.pieceEdgeSuffix')
      : '';

  return (
    <button
      type="button"
      className={`tray-piece-tile${isSelected ? ' is-selected' : ''}${quickSortActive ? ' is-quicksort' : ''}`}
      onPointerDown={(e) => onPointerDown(e, piece)}
      onClick={() => onClick(piece)}
      aria-label={`${t('tray.pieceAria', { id: piece.id + 1 })}${roleSuffix}`}
    >
      <canvas ref={canvasRef} className="tray-piece-canvas" />
      {piece.isCorner && (
        <span className="tray-piece-corner-dot" title={t('tray.cornerPieceTitle')} />
      )}
    </button>
  );
});

export function TranslucentTray({
  baked,
  trays,
  pieces,
  dockMode,
  onToggleDockMode,
  canSideDock,
  tapToPlaceMode,
  selectedTapPieceId,
  dragHoverTrayId,
  dragHoverZone,
  looseBoardCount,
  externalDropSignal,
  hiddenForIntro = false,
  openOnIntroReveal = true,
  trailingBarAction,
  rotationEnabled = false,
  onRotateTrayPiece,
  onSelectTapPiece,
  onDragOutPiece,
  onMovePieceToTray,
  onCreateCustomTray,
  onRenameTray,
  onMergeTrays,
  onDeleteTray,
  onAutoSortUnsorted,
  onExtractRemainingEdges,
  onReturnLooseToTrays,
}: TranslucentTrayProps) {
  const { t, localizeTrayLabel } = useI18n();
  const [isOpen, setIsOpen] = useState(() => !hiddenForIntro && openOnIntroReveal);
  const [activeTrayId, setActiveTrayId] = useState<string>(() => trays[0]?.id ?? '');

  // Tracks whether the tray auto-minimized for a tray->board drag/tap-place so it can
  // smoothly reopen on drop — cleared immediately on any manual open/close by the player!
  const pendingAutoReopenRef = useRef(false);
  const reopenTimerRef = useRef<number | null>(null);
  const introRevealTimerRef = useRef<number | null>(null);
  const wasHiddenForIntroRef = useRef(hiddenForIntro);

  const cancelPendingReopen = useCallback(() => {
    pendingAutoReopenRef.current = false;
    if (reopenTimerRef.current !== null) {
      window.clearTimeout(reopenTimerRef.current);
      reopenTimerRef.current = null;
    }
    if (introRevealTimerRef.current !== null) {
      window.clearTimeout(introRevealTimerRef.current);
      introRevealTimerRef.current = null;
    }
  }, []);

  const setOpenManually = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      cancelPendingReopen();
      setIsOpen(next);
    },
    [cancelPendingReopen]
  );

  // When the opening photo -> cut -> sweep intro completes, glide the tray bar in first,
  // then unfold the drawer smoothly so pieces feel freshly delivered into their trays.
  useEffect(() => {
    const prevHidden = wasHiddenForIntroRef.current;
    wasHiddenForIntroRef.current = hiddenForIntro;

    if (hiddenForIntro) {
      cancelPendingReopen();
      setIsOpen(false);
      return;
    }

    if (prevHidden && !hiddenForIntro && openOnIntroReveal) {
      if (introRevealTimerRef.current !== null) {
        window.clearTimeout(introRevealTimerRef.current);
      }
      introRevealTimerRef.current = window.setTimeout(() => {
        introRevealTimerRef.current = null;
        setIsOpen(true);
      }, 220);
    }

    return () => {
      if (introRevealTimerRef.current !== null) {
        window.clearTimeout(introRevealTimerRef.current);
        introRevealTimerRef.current = null;
      }
    };
  }, [hiddenForIntro, openOnIntroReveal, cancelPendingReopen]);

  // Quick-Sort Mode (PRD 3.2: pick destination tray, then tap pieces to zip them straight in)
  const [quickSortMode, setQuickSortMode] = useState(false);
  const [quickSortDestId, setQuickSortDestId] = useState<string>('');

  // Tray management dialogs
  const [showNewTrayForm, setShowNewTrayForm] = useState(false);
  const [newTrayLabel, setNewTrayLabel] = useState('');
  const [newTrayColor, setNewTrayColor] = useState(CUSTOM_TRAY_SWATCHES[0]);
  const [newTrayIcon, setNewTrayIcon] = useState<string>(TRAY_ICON_IDS[0]);

  const [showTrayMenu, setShowTrayMenu] = useState(false);
  const [renamingTrayId, setRenamingTrayId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [mergeSourceId, setMergeSourceId] = useState<string | null>(null);

  // Virtualization scroll tracking
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const tabBarRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportDims, setViewportDims] = useState({ width: 420, height: 260 });

  // Direct-manipulation bottom-center (top dock) / left-center (side dock) drag handle state
  const [customOpenHeight, setCustomOpenHeight] = useState<number | null>(null);
  const [liveDragHeight, setLiveDragHeight] = useState<number | null>(null);
  const [customSideWidth, setCustomSideWidth] = useState<number | null>(null);
  const [liveDragWidth, setLiveDragWidth] = useState<number | null>(null);
  const handleDragRef = useRef<{
    pointerId: number;
    axis: 'y' | 'x';
    startCoord: number;
    startSize: number;
    collapsedSize: number;
    lastCoord: number;
    lastTime: number;
    velocity: number;
    moved: boolean;
    wasOpen: boolean;
  } | null>(null);
  const suppressHandleClickRef = useRef(false);

  // Active tray-to-tray or tray-to-board drag gesture tracking
  const dragAttemptRef = useRef<{
    pieceId: number;
    sourceTrayId: string;
    rotation: RotationAngle;
    pointerId: number;
    pointerType: string;
    startX: number;
    startY: number;
    isDragging: boolean;
    handedOff: boolean;
    overTabId: string | null;
  } | null>(null);
  const [trayDragGhost, setTrayDragGhost] = useState<{
    pieceId: number;
    sourceTrayId: string;
    rotation: RotationAngle;
    x: number;
    y: number;
    overTabId: string | null;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  const sortedTrays = useMemo(
    () => trays.slice().sort((a, b) => a.sortOrder - b.sortOrder),
    [trays]
  );

  // Keep activeTrayId valid if trays change (e.g., after merge/delete/auto-sort)
  useEffect(() => {
    if (!sortedTrays.some((t) => t.id === activeTrayId)) {
      setActiveTrayId(sortedTrays[0]?.id ?? '');
    }
  }, [sortedTrays, activeTrayId]);

  // Count pieces per tray & list active tray pieces
  const { countsByTray, activePieces, unsortedCount, unsortedEdgeCount } = useMemo(() => {
    const counts = new Map<string, number>();
    const active: PieceState[] = [];
    let uCount = 0;
    let uEdges = 0;
    const unsortedTray = trays.find((t) => t.type === 'unsorted');

    for (const p of pieces) {
      if (p.location !== 'tray' || !p.trayId) continue;
      counts.set(p.trayId, (counts.get(p.trayId) ?? 0) + 1);
      if (p.trayId === activeTrayId) {
        active.push(p);
      }
      if (unsortedTray && p.trayId === unsortedTray.id) {
        uCount++;
        if (p.isEdge || p.isCorner) uEdges++;
      }
    }

    // Keep Corners pinned first if any corners share an Edges tray
    active.sort((a, b) => {
      if (a.isCorner !== b.isCorner) return a.isCorner ? -1 : 1;
      return a.id - b.id;
    });

    return {
      countsByTray: counts,
      activePieces: active,
      unsortedCount: uCount,
      unsortedEdgeCount: uEdges,
    };
  }, [pieces, trays, activeTrayId]);

  const activeTray = sortedTrays.find((t) => t.id === activeTrayId) ?? sortedTrays[0] ?? null;

  // Reveal drawer body live as soon as the player pulls the handle down from collapsed
  const collapsedBarHeight = (tabBarRef.current?.offsetHeight ?? 48) + 20;
  const showBody =
    isOpen ||
    (dockMode === 'top' && liveDragHeight !== null && liveDragHeight > collapsedBarHeight + 16) ||
    (dockMode === 'right' && liveDragWidth !== null && liveDragWidth > 265);

  // Measure scroll viewport for grid virtualization (handles 800 pieces effortlessly)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !showBody) return;
    const update = () => {
      setViewportDims({
        width: Math.max(160, el.clientWidth),
        height: Math.max(100, el.clientHeight),
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [showBody, dockMode]);

  // Reset scroll when switching tabs
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
      setScrollTop(0);
    }
  }, [activeTrayId]);

  // Virtualized rows computation
  const colsPerRow = Math.max(2, Math.floor((viewportDims.width - 16 + TILE_GAP) / (TILE_SIZE + TILE_GAP)));
  const rowHeight = TILE_SIZE + TILE_GAP;
  const totalRows = Math.ceil(activePieces.length / colsPerRow);
  const totalContentHeight = Math.max(rowHeight, totalRows * rowHeight + 12);

  const overscanRows = 2;
  const startRow = Math.max(0, Math.floor(scrollTop / rowHeight) - overscanRows);
  const visibleRowCount = Math.ceil(viewportDims.height / rowHeight) + overscanRows * 2;
  const endRow = Math.min(totalRows, startRow + visibleRowCount);

  const visibleSlice = useMemo(() => {
    const startIdx = startRow * colsPerRow;
    const endIdx = Math.min(activePieces.length, endRow * colsPerRow);
    return activePieces.slice(startIdx, endIdx).map((piece, idx) => {
      const globalIdx = startIdx + idx;
      const r = Math.floor(globalIdx / colsPerRow);
      const c = globalIdx % colsPerRow;
      return {
        piece,
        top: r * rowHeight + 6,
        left: c * (TILE_SIZE + TILE_GAP) + 8,
      };
    });
  }, [activePieces, startRow, endRow, colsPerRow, rowHeight]);

  // Hit-test tray tabs via getBoundingClientRect (immune to pointer capture & z-index quirks)
  const hitTestTrayTab = useCallback((clientX: number, clientY: number): string | null => {
    const tabs = drawerRef.current?.querySelectorAll<HTMLElement>('[data-tray-drop-id]');
    if (!tabs) return null;
    const pad = 6;
    for (const tab of tabs) {
      const r = tab.getBoundingClientRect();
      if (
        clientX >= r.left - 2 &&
        clientX <= r.right + 2 &&
        clientY >= r.top - pad &&
        clientY <= r.bottom + pad
      ) {
        return tab.dataset.trayDropId ?? null;
      }
    }
    return null;
  }, []);

  // Tray-to-Tray drag AND instant Tray-to-Board auto-minimize handoff
  useEffect(() => {
    const onWindowPointerMove = (e: PointerEvent) => {
      const attempt = dragAttemptRef.current;
      if (!attempt || attempt.pointerId !== e.pointerId || attempt.handedOff) return;
      if (quickSortMode || tapToPlaceMode) return;

      const dx = e.clientX - attempt.startX;
      const dy = e.clientY - attempt.startY;
      const dist = Math.hypot(dx, dy);
      if (!attempt.isDragging && dist < 8) return;

      attempt.isDragging = true;
      suppressNextClickRef.current = true;

      const overTab = hitTestTrayTab(e.clientX, e.clientY);
      attempt.overTabId = overTab;

      const drawerRect = drawerRef.current?.getBoundingClientRect();
      const crossedOutOfDrawer = drawerRect
        ? dockMode === 'top'
          ? e.clientY > drawerRect.bottom - 10
          : e.clientX < drawerRect.left + 10
        : dist > 24;

      // Instant auto-minimize the moment the player starts dragging toward the board
      // (while keeping the tray open when dragging upward onto a tray tab to sort!)
      const startedBoardDrag =
        !overTab &&
        (dockMode === 'top'
          ? dy >= 10 && dy >= Math.abs(dx) * 0.45
          : -dx >= 10 && -dx >= Math.abs(dy) * 0.45);

      if (crossedOutOfDrawer || startedBoardDrag) {
        attempt.handedOff = true;
        setTrayDragGhost(null);
        pendingAutoReopenRef.current = true;
        setIsOpen(false);
        onDragOutPiece(attempt.pieceId, e.clientX, e.clientY, e.pointerId, e.pointerType);
        return;
      }

      // Show crisp floating piece preview above frosted-glass tabs while dragging toward another tab
      setTrayDragGhost({
        pieceId: attempt.pieceId,
        sourceTrayId: attempt.sourceTrayId,
        rotation: attempt.rotation,
        x: e.clientX,
        y: attempt.pointerType === 'touch' ? e.clientY - 24 : e.clientY,
        overTabId: overTab,
      });
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      const attempt = dragAttemptRef.current;
      if (!attempt || attempt.pointerId !== e.pointerId) return;
      dragAttemptRef.current = null;
      setTrayDragGhost(null);

      if (attempt.isDragging) {
        if (!attempt.handedOff) {
          const dropTabId = hitTestTrayTab(e.clientX, e.clientY) ?? attempt.overTabId;
          if (dropTabId && dropTabId !== attempt.sourceTrayId) {
            audioEngine.playQuickSortZip();
            onMovePieceToTray(attempt.pieceId, dropTabId);
          }
        }
        // Reset click suppression on next tick so future taps work cleanly
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 0);
      }
    };

    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
    };
  }, [dockMode, quickSortMode, tapToPlaceMode, hitTestTrayTab, onDragOutPiece, onMovePieceToTray]);

  const handlePiecePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>, piece: PieceState) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (quickSortMode || tapToPlaceMode) return;
      suppressNextClickRef.current = false;
      dragAttemptRef.current = {
        pieceId: piece.id,
        sourceTrayId: piece.trayId ?? activeTrayId,
        rotation: piece.rotation,
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        isDragging: false,
        handedOff: false,
        overTabId: null,
      };
    },
    [quickSortMode, tapToPlaceMode, activeTrayId]
  );

  const handlePieceClick = useCallback(
    (piece: PieceState) => {
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        return;
      }

      if (quickSortMode) {
        const dest = quickSortDestId;
        if (dest && dest !== piece.trayId) {
          audioEngine.playQuickSortZip();
          onMovePieceToTray(piece.id, dest);
        }
        return;
      }

      // Quick tap on a tray piece turns it 90° in place, matching board taps (tray stays open)
      if (rotationEnabled && !tapToPlaceMode && onRotateTrayPiece) {
        audioEngine.playRotate();
        onRotateTrayPiece(piece.id);
        return;
      }

      // Tap-to-Place mode (or upright puzzles): tapping selects the piece for placement,
      // auto-minimizes, and reopens after placement
      audioEngine.playRotate();
      onSelectTapPiece(piece.id);
      pendingAutoReopenRef.current = true;
      setIsOpen(false);
    },
    [
      quickSortMode,
      quickSortDestId,
      onMovePieceToTray,
      onSelectTapPiece,
      rotationEnabled,
      tapToPlaceMode,
      onRotateTrayPiece,
    ]
  );

  const handleSubmitNewTray = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTrayLabel.trim();
    if (!trimmed) return;
    const createdId = onCreateCustomTray(trimmed, newTrayColor, newTrayIcon);
    setNewTrayLabel('');
    setShowNewTrayForm(false);
    if (quickSortMode) {
      setQuickSortDestId(createdId);
    } else {
      setActiveTrayId(createdId);
    }
  };

  const handleCommitRename = () => {
    if (renamingTrayId && renameDraft.trim()) {
      onRenameTray(renamingTrayId, renameDraft.trim());
    }
    setRenamingTrayId(null);
  };

  const toggleQuickSort = () => {
    const next = !quickSortMode;
    setQuickSortMode(next);
    if (next) {
      setOpenManually(true);
      // Pre-select a destination tray different from the active tray if one exists
      const other = sortedTrays.find((t) => t.id !== activeTrayId && t.type !== 'unsorted')
        ?? sortedTrays.find((t) => t.id !== activeTrayId);
      if (other) {
        setQuickSortDestId(other.id);
      } else {
        setShowNewTrayForm(true);
      }
    }
  };

  const totalRemainingInTrays = useMemo(
    () => pieces.reduce((acc, p) => acc + (p.location === 'tray' ? 1 : 0), 0),
    [pieces]
  );

  const totalRemainingRef = useRef(totalRemainingInTrays);
  totalRemainingRef.current = totalRemainingInTrays;

  // Smoothly auto-reopen the tray after dropping a tray-originated piece onto the board
  // (skipped if the player manually toggled the tray or if all trays are now empty)
  useEffect(() => {
    if (externalDropSignal === 0) return;
    if (!pendingAutoReopenRef.current) return;
    pendingAutoReopenRef.current = false;

    if (reopenTimerRef.current !== null) {
      window.clearTimeout(reopenTimerRef.current);
      reopenTimerRef.current = null;
    }

    if (totalRemainingRef.current <= 0) return;

    reopenTimerRef.current = window.setTimeout(() => {
      reopenTimerRef.current = null;
      setIsOpen(true);
    }, 130);
  }, [externalDropSignal]);

  // Clean up any pending auto-reopen timer on unmount
  useEffect(() => {
    return () => {
      if (reopenTimerRef.current !== null) {
        window.clearTimeout(reopenTimerRef.current);
        reopenTimerRef.current = null;
      }
    };
  }, []);

  const otherTraysForMerge = sortedTrays.filter((t) => t.id !== activeTray?.id);

  // Highlight hovered tab whether dragging from board OR dragging from another tray
  const effectiveHoverTabId =
    (trayDragGhost?.overTabId && trayDragGhost.overTabId !== trayDragGhost.sourceTrayId
      ? trayDragGhost.overTabId
      : null) ?? dragHoverTrayId;

  const isBodyDropTarget =
    isOpen && Boolean(dragHoverTrayId) && dragHoverZone === 'body' && activeTray?.id === dragHoverTrayId;

  const ghostTargetTrayLabel = useMemo(() => {
    if (!trayDragGhost?.overTabId || trayDragGhost.overTabId === trayDragGhost.sourceTrayId) {
      return null;
    }
    const target = sortedTrays.find((tr) => tr.id === trayDragGhost.overTabId);
    return target ? localizeTrayLabel(target.label, target.type) : null;
  }, [trayDragGhost, sortedTrays, localizeTrayLabel]);

  // Direct-manipulation drag handle handlers (pull down to slide open, push up to close, or drag to resize)
  const handleResizePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.stopPropagation();
    cancelPendingReopen();

    const shellRect = drawerRef.current?.getBoundingClientRect();
    const isTop = dockMode === 'top';
    const collapsedSize = isTop ? (tabBarRef.current?.offsetHeight ?? 48) + 20 : 240;
    const startSize = shellRect ? (isTop ? shellRect.height : shellRect.width) : collapsedSize;
    const startCoord = isTop ? e.clientY : e.clientX;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }

    handleDragRef.current = {
      pointerId: e.pointerId,
      axis: isTop ? 'y' : 'x',
      startCoord,
      startSize,
      collapsedSize,
      lastCoord: startCoord,
      lastTime: performance.now(),
      velocity: 0,
      moved: false,
      wasOpen: isOpen,
    };
  };

  const handleResizePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = handleDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const coord = drag.axis === 'y' ? e.clientY : e.clientX;
    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    const deltaSinceLast = coord - drag.lastCoord;
    drag.velocity = drag.velocity * 0.4 + (deltaSinceLast / dt) * 0.6;
    drag.lastCoord = coord;
    drag.lastTime = now;

    if (!drag.moved && Math.abs(coord - drag.startCoord) >= 6) {
      drag.moved = true;
      suppressHandleClickRef.current = true;
    }
    if (!drag.moved) return;

    if (drag.axis === 'y') {
      const maxH = Math.min(540, Math.round(window.innerHeight * 0.68));
      const nextH = Math.max(drag.collapsedSize, Math.min(maxH, drag.startSize + (coord - drag.startCoord)));
      setLiveDragHeight(nextH);
    } else {
      const maxW = Math.min(520, Math.round(window.innerWidth * 0.52));
      // Pulling leftwards increases right-docked rail width
      const nextW = Math.max(drag.collapsedSize, Math.min(maxW, drag.startSize - (coord - drag.startCoord)));
      setLiveDragWidth(nextW);
    }
  };

  const handleResizePointerUpOrCancel = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = handleDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    handleDragRef.current = null;

    if (!drag.moved) {
      setLiveDragHeight(null);
      setLiveDragWidth(null);
      return;
    }

    const coord = drag.axis === 'y' ? e.clientY : e.clientX;

    if (drag.axis === 'y') {
      const maxH = Math.min(540, Math.round(window.innerHeight * 0.68));
      const minOpenH = Math.max(drag.collapsedSize + 100, 175);
      const finalH = Math.max(drag.collapsedSize, Math.min(maxH, drag.startSize + (coord - drag.startCoord)));
      setLiveDragHeight(null);

      // Flick UP or pushed close to the top bar -> snap shut cleanly
      if (drag.velocity < -0.35 || finalH < drag.collapsedSize + 70) {
        setOpenManually(false);
      } else if (!drag.wasOpen && drag.velocity > 0.35 && finalH < minOpenH) {
        // Quick flick DOWN from collapsed -> open to remembered or default height
        setOpenManually(true);
      } else {
        setOpenManually(true);
        setCustomOpenHeight(Math.max(minOpenH, Math.min(maxH, Math.round(finalH))));
      }
    } else {
      const maxW = Math.min(520, Math.round(window.innerWidth * 0.52));
      const minOpenW = 280;
      const finalW = Math.max(drag.collapsedSize, Math.min(maxW, drag.startSize - (coord - drag.startCoord)));
      setLiveDragWidth(null);

      // Flick RIGHT or pushed narrow -> collapse side rail
      if (drag.velocity > 0.35 || finalW < drag.collapsedSize + 40) {
        setOpenManually(false);
      } else {
        setOpenManually(true);
        setCustomSideWidth(Math.max(minOpenW, Math.min(maxW, Math.round(finalW))));
      }
    }

    window.setTimeout(() => {
      suppressHandleClickRef.current = false;
    }, 0);
  };

  const handleResizeClick = () => {
    if (suppressHandleClickRef.current) {
      suppressHandleClickRef.current = false;
      return;
    }
    setOpenManually((v) => !v);
  };

  const isResizing = liveDragHeight !== null || liveDragWidth !== null;

  const shellStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (dockMode === 'top') {
      if (liveDragHeight !== null) return { height: `${liveDragHeight}px` };
      if (isOpen && customOpenHeight !== null) {
        const clamped = Math.min(customOpenHeight, Math.round(window.innerHeight * 0.68));
        return { height: `${clamped}px` };
      }
      return undefined;
    }
    if (liveDragWidth !== null) return { width: `${liveDragWidth}px` };
    if (isOpen && customSideWidth !== null) {
      return { width: `${Math.min(customSideWidth, Math.round(window.innerWidth * 0.52))}px` };
    }
    return undefined;
  }, [dockMode, isOpen, liveDragHeight, customOpenHeight, liveDragWidth, customSideWidth]);

  return (
    <aside
      ref={drawerRef}
      id="translucent-tray-shell"
      className={`tray-shell dock-${dockMode}${showBody ? ' is-open' : ' is-collapsed'}${hiddenForIntro ? ' is-intro-hidden' : ''}${isResizing ? ' is-resizing' : ''}${effectiveHoverTabId || isBodyDropTarget ? ' has-drop-hover' : ''}`}
      style={shellStyle}
      aria-label={t('tray.asideAria')}
      aria-hidden={hiddenForIntro || undefined}
    >
      {/* Left-Edge Slide Handle when docked to Right Side Rail */}
      {dockMode === 'right' && (
        <button
          type="button"
          id="tray-drag-handle"
          className="tray-drag-handle-side"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerUpOrCancel}
          onPointerCancel={handleResizePointerUpOrCancel}
          onClick={handleResizeClick}
          title={isOpen ? t('tray.sideHandleOpenTitle') : t('tray.sideHandleClosedTitle')}
          aria-label={isOpen ? t('tray.sideHandleOpenAria') : t('tray.sideHandleClosedAria')}
        >
          <span className="tray-drag-pill" aria-hidden="true" />
        </button>
      )}

      {/* Compact Tab Bar (always visible & acts as drop targets for board pieces AND tray-to-tray sorting) */}
      <div
        ref={tabBarRef}
        className="tray-tab-bar"
        data-tray-bar-fallback-id={activeTray?.id ?? ''}
      >
        <div className="tray-tabs-scroll" role="tablist" aria-label={t('tray.tabsAria')}>
          {sortedTrays.map((tray) => {
            const count = countsByTray.get(tray.id) ?? 0;
            const isActive = tray.id === activeTray?.id;
            const isDropTarget = effectiveHoverTabId === tray.id;
            const displayLabel = localizeTrayLabel(tray.label, tray.type);
            return (
              <button
                key={tray.id}
                type="button"
                role="tab"
                aria-selected={isActive && isOpen}
                data-tray-drop-id={tray.id}
                className={`tray-tab${isActive && isOpen ? ' is-active' : ''}${isDropTarget ? ' is-drop-target' : ''}${count === 0 ? ' is-empty' : ''}`}
                onClick={() => {
                  if (isActive && isOpen) {
                    setOpenManually(false);
                  } else {
                    setActiveTrayId(tray.id);
                    setOpenManually(true);
                  }
                }}
              >
                <span
                  className="tray-swatch"
                  style={{ backgroundColor: tray.hexColor || '#8d8478' }}
                  aria-hidden="true"
                >
                  <TrayIcon iconId={tray.iconId} size={11} className="tray-swatch-icon" />
                </span>
                <span className="tray-tab-label">{displayLabel}</span>
                <span className="tray-tab-count">{count}</span>
              </button>
            );
          })}

          <button
            type="button"
            id="btn-new-tray"
            className="tray-tab tray-tab-add"
            onClick={() => {
              setOpenManually(true);
              setShowNewTrayForm((v) => !v);
            }}
            title={t('tray.createCustomTitle')}
          >
            <Plus size={14} />
            <span>{t('tray.newTray')}</span>
          </button>
        </div>

        <div className="tray-bar-actions">
          {canSideDock && (
            <button
              type="button"
              className="tray-icon-btn"
              onClick={onToggleDockMode}
              title={dockMode === 'top' ? t('tray.dockRightTitle') : t('tray.dockTopTitle')}
              aria-label={dockMode === 'top' ? t('tray.dockRightTitle') : t('tray.dockTopTitle')}
            >
              {dockMode === 'top' ? <PanelRight size={16} /> : <PanelTop size={16} />}
            </button>
          )}
          <button
            type="button"
            id="btn-toggle-tray-drawer"
            className="tray-icon-btn"
            onClick={() => setOpenManually((v) => !v)}
            title={
              isOpen
                ? t('tray.collapseTitle')
                : totalRemainingInTrays === 1
                  ? t('tray.openTitleSingular')
                  : t('tray.openTitlePlural', { count: totalRemainingInTrays })
            }
            aria-label={isOpen ? t('tray.collapseTitle') : t('tray.openAria')}
          >
            {isOpen ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
          </button>
          {trailingBarAction}
        </div>
      </div>

      {/* Expandable Frosted-Glass Drawer Body (also accepts board piece drops anywhere inside!) */}
      {showBody && (
        <div
          className={`tray-drawer-body${isBodyDropTarget ? ' is-body-drop-target' : ''}`}
          data-tray-body-drop-id={activeTray?.id ?? ''}
        >
          {isBodyDropTarget && activeTray && (
            <div className="tray-body-drop-overlay" aria-hidden="true">
              <span>
                {t('tray.releaseToPlace', {
                  tray: localizeTrayLabel(activeTray.label, activeTray.type),
                })}
              </span>
            </div>
          )}
          {/* Active Tray Toolbar */}
          <div className="tray-toolbar">
            <div className="tray-toolbar-left">
              {renamingTrayId && activeTray && renamingTrayId === activeTray.id ? (
                <form
                  className="tray-rename-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleCommitRename();
                  }}
                >
                  <input
                    type="text"
                    className="tray-rename-input"
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    maxLength={28}
                    autoFocus
                    onBlur={handleCommitRename}
                    aria-label={t('tray.renameAria')}
                  />
                  <button type="submit" className="tray-mini-btn" aria-label={t('tray.saveNameAria')}>
                    <Check size={14} />
                  </button>
                </form>
              ) : (
                activeTray && (
                  <div className="tray-active-heading">
                    <span className="tray-active-meta">
                      {activePieces.length}{' '}
                      {activePieces.length === 1
                        ? t('common.pieceSingular')
                        : t('common.piecePlural')}
                    </span>
                  </div>
                )
              )}
            </div>

            <div className="tray-toolbar-right">
              <button
                type="button"
                id="btn-quicksort-toggle"
                className={`tray-pill-btn${quickSortMode ? ' is-active' : ''}`}
                onClick={toggleQuickSort}
                title={t('tray.quickSortTitle')}
              >
                <Zap size={13} />
                <span>{t('tray.quickSort')}</span>
              </button>

              <div className="tray-menu-anchor">
                <button
                  type="button"
                  id="btn-tray-options-menu"
                  className="tray-icon-btn"
                  onClick={() => setShowTrayMenu((v) => !v)}
                  title={t('tray.optionsAria')}
                  aria-label={t('tray.optionsAria')}
                >
                  <MoreHorizontal size={16} />
                </button>

                {showTrayMenu && activeTray && (
                  <div className="tray-popover-menu" role="menu">
                    <button
                      type="button"
                      className="tray-menu-item"
                      onClick={() => {
                        setRenamingTrayId(activeTray.id);
                        setRenameDraft(localizeTrayLabel(activeTray.label, activeTray.type));
                        setShowTrayMenu(false);
                      }}
                    >
                      <Pencil size={14} />
                      <span>
                        {t('tray.renameItem', {
                          tray: localizeTrayLabel(activeTray.label, activeTray.type),
                        })}
                      </span>
                    </button>

                    {otherTraysForMerge.length > 0 && (
                      <button
                        type="button"
                        className="tray-menu-item"
                        onClick={() => {
                          setMergeSourceId(activeTray.id);
                          setShowTrayMenu(false);
                        }}
                      >
                        <Merge size={14} />
                        <span>{t('tray.mergeItem')}</span>
                      </button>
                    )}

                    {activeTray.type !== 'unsorted' && (
                      <button
                        type="button"
                        className="tray-menu-item is-danger"
                        onClick={() => {
                          onDeleteTray(activeTray.id);
                          setShowTrayMenu(false);
                        }}
                      >
                        <Trash2 size={14} />
                        <span>{t('tray.deleteItem')}</span>
                      </button>
                    )}

                    {/* Return loose unplaced board pieces back into their origin trays */}
                    {looseBoardCount > 0 && (
                      <>
                        <div className="tray-menu-divider" />
                        <button
                          type="button"
                          id="btn-menu-return-loose"
                          className="tray-menu-item"
                          onClick={() => {
                            onReturnLooseToTrays();
                            setShowTrayMenu(false);
                          }}
                        >
                          <Inbox size={14} />
                          <span>{t('tray.putBackLooseItem', { count: looseBoardCount })}</span>
                        </button>
                      </>
                    )}

                    {/* On-demand sorting for Unsorted pool only */}
                    {unsortedCount > 0 && (
                      <>
                        <div className="tray-menu-divider" />
                        <div className="tray-menu-section-title">
                          {t('tray.unsortedSection', { count: unsortedCount })}
                        </div>
                        <button
                          type="button"
                          id="btn-midgame-autosort"
                          className="tray-menu-item"
                          onClick={() => {
                            onAutoSortUnsorted();
                            setShowTrayMenu(false);
                          }}
                        >
                          <Wand2 size={14} />
                          <span>{t('tray.sortByColor')}</span>
                        </button>
                        {unsortedEdgeCount > 0 && (
                          <button
                            type="button"
                            id="btn-midgame-extract-edges"
                            className="tray-menu-item"
                            onClick={() => {
                              onExtractRemainingEdges();
                              setShowTrayMenu(false);
                            }}
                          >
                            <Frame size={14} />
                            <span>{t('tray.separateEdges', { count: unsortedEdgeCount })}</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Quick-Sort Destination Ribbon */}
          {quickSortMode && (
            <div className="quicksort-banner">
              <div className="quicksort-banner-top">
                <span className="quicksort-label">
                  <Zap size={13} /> {t('tray.quickSortBanner')}
                </span>
                <button
                  type="button"
                  className="tray-mini-btn"
                  onClick={() => setQuickSortMode(false)}
                  aria-label={t('tray.exitQuickSortAria')}
                >
                  {t('common.done')}
                </button>
              </div>
              <div className="quicksort-dest-list">
                {sortedTrays
                  .filter((tr) => tr.id !== activeTray?.id)
                  .map((tr) => (
                    <button
                      key={tr.id}
                      type="button"
                      className={`quicksort-dest-chip${quickSortDestId === tr.id ? ' is-selected' : ''}`}
                      onClick={() => setQuickSortDestId(tr.id)}
                    >
                      <span
                        className="tray-swatch"
                        style={{ backgroundColor: tr.hexColor || '#8d8478' }}
                      >
                        <TrayIcon iconId={tr.iconId} size={10} className="tray-swatch-icon" />
                      </span>
                      <span>{localizeTrayLabel(tr.label, tr.type)}</span>
                    </button>
                  ))}
                <button
                  type="button"
                  className="quicksort-dest-chip is-add"
                  onClick={() => setShowNewTrayForm(true)}
                >
                  <Plus size={12} />
                  <span>{t('tray.newTray')}</span>
                </button>
              </div>
            </div>
          )}

          {/* Create New Custom Tray Inline Form */}
          {showNewTrayForm && (
            <form className="new-tray-form" onSubmit={handleSubmitNewTray}>
              <div className="new-tray-row">
                <input
                  type="text"
                  id="input-new-tray-name"
                  className="new-tray-input"
                  placeholder={t('tray.newTrayPlaceholder')}
                  value={newTrayLabel}
                  onChange={(e) => setNewTrayLabel(e.target.value)}
                  maxLength={28}
                  autoFocus
                />
                <button type="submit" id="btn-confirm-new-tray" className="btn-primary-xs">
                  {t('common.add')}
                </button>
                <button
                  type="button"
                  className="tray-mini-btn"
                  onClick={() => setShowNewTrayForm(false)}
                  aria-label={t('tray.cancelNewTrayAria')}
                >
                  <X size={14} />
                </button>
              </div>
              <div className="new-tray-pickers">
                <div className="swatch-picker-row" aria-label={t('tray.colorAria')}>
                  {CUSTOM_TRAY_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      className={`swatch-dot-btn${newTrayColor === hex ? ' is-selected' : ''}`}
                      style={{ backgroundColor: hex }}
                      onClick={() => setNewTrayColor(hex)}
                      aria-label={`${t('tray.colorAria')} ${hex}`}
                    />
                  ))}
                </div>
                <div className="icon-picker-row" aria-label={t('tray.symbolAria')}>
                  {TRAY_ICON_IDS.slice(0, 8).map((iconId) => (
                    <button
                      key={iconId}
                      type="button"
                      className={`icon-pick-btn${newTrayIcon === iconId ? ' is-selected' : ''}`}
                      onClick={() => setNewTrayIcon(iconId)}
                      aria-label={`${t('tray.symbolAria')} ${iconId}`}
                    >
                      <TrayIcon iconId={iconId} size={13} />
                    </button>
                  ))}
                </div>
              </div>
            </form>
          )}

          {/* Merge Tray Selector */}
          {mergeSourceId && activeTray && (
            <div className="merge-tray-bar">
              <span>
                {t('tray.mergeIntoPrompt', {
                  tray: localizeTrayLabel(activeTray.label, activeTray.type),
                })}
              </span>
              <div className="quicksort-dest-list">
                {otherTraysForMerge.map((target) => (
                  <button
                    key={target.id}
                    type="button"
                    className="quicksort-dest-chip"
                    onClick={() => {
                      onMergeTrays(mergeSourceId, target.id);
                      setActiveTrayId(target.id);
                      setMergeSourceId(null);
                    }}
                  >
                    <span
                      className="tray-swatch"
                      style={{ backgroundColor: target.hexColor || '#8d8478' }}
                    >
                      <TrayIcon iconId={target.iconId} size={10} className="tray-swatch-icon" />
                    </span>
                    <span>{localizeTrayLabel(target.label, target.type)}</span>
                  </button>
                ))}
                <button
                  type="button"
                  className="tray-mini-btn"
                  onClick={() => setMergeSourceId(null)}
                >
                  {t('common.cancel')}
                </button>
              </div>
            </div>
          )}

          {/* Virtualized Piece Grid */}
          <div
            ref={scrollRef}
            className="tray-grid-viewport"
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          >
            {activePieces.length === 0 ? (
              <div className="tray-empty-state">
                <Sparkles size={18} />
                <span>
                  {totalRemainingInTrays === 0
                    ? t('tray.emptyAllOnBoard')
                    : t('tray.emptyTray')}
                </span>
              </div>
            ) : (
              <div
                className="tray-grid-canvas"
                style={{ height: `${totalContentHeight}px` }}
              >
                {visibleSlice.map(({ piece, top, left }) => {
                  const frame = baked.frames[piece.id];
                  const atlas = frame ? baked.atlases[frame.atlasIndex] : undefined;
                  if (!frame || !atlas) return null;
                  return (
                    <div
                      key={piece.id}
                      className="tray-piece-slot"
                      style={{
                        transform: `translate3d(${left}px, ${top}px, 0)`,
                        width: `${TILE_SIZE}px`,
                        height: `${TILE_SIZE}px`,
                      }}
                    >
                      <PieceThumb
                        piece={piece}
                        frame={frame}
                        atlas={atlas}
                        isSelected={selectedTapPieceId === piece.id}
                        quickSortActive={quickSortMode}
                        onPointerDown={handlePiecePointerDown}
                        onClick={handlePieceClick}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Progressively disclosed footer hint: only shown during onboarding (0 pieces placed) or active modes */}
          {(quickSortMode || tapToPlaceMode || totalRemainingInTrays === pieces.length) && (
            <div className="tray-footer-hint">
              {quickSortMode
                ? t('tray.footerHintQuickSort')
                : tapToPlaceMode
                  ? t('tray.footerHintTapPlace')
                  : rotationEnabled
                    ? t('tray.footerHintRotate')
                    : t('tray.footerHintDefault')}
            </div>
          )}
        </div>
      )}

      {/* Centered Bottom Slide / Push / Resize Handle (Top Pull-Down Drawer) */}
      {dockMode === 'top' && (
        <button
          type="button"
          id="tray-drag-handle"
          className="tray-drag-handle"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerUpOrCancel}
          onPointerCancel={handleResizePointerUpOrCancel}
          onClick={handleResizeClick}
          title={isOpen ? t('tray.topHandleOpenTitle') : t('tray.topHandleClosedTitle')}
          aria-label={isOpen ? t('tray.topHandleOpenAria') : t('tray.topHandleClosedAria')}
          aria-expanded={isOpen}
        >
          <span className="tray-drag-pill" aria-hidden="true" />
        </button>
      )}

      {trayDragGhost && (
        <FloatingPieceGhost
          baked={baked}
          pieceId={trayDragGhost.pieceId}
          rotation={trayDragGhost.rotation}
          clientX={trayDragGhost.x}
          clientY={trayDragGhost.y}
          targetLabel={ghostTargetTrayLabel}
        />
      )}
    </aside>
  );
}
