import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  Globe,
  Hand,
  Inbox,
  Lock,
  Maximize,
  Minus,
  PanelRight,
  PanelTop,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type {
  ActiveWasgijContext,
  AiPuzzleMeta,
  BakedPuzzleAtlasResult,
  MatTheme,
  PieceColorFeature,
  PieceState,
  PuzzleState,
  RotationAngle,
  Tray,
  TrayDockMode,
} from '../types/puzzle';
import type { ActiveMysterySnapContext, PublicUserProfile } from '../types/social';
import { computeProgressStats } from '../engine/unionFind';
import { runAdaptiveColorSort } from '../engine/oklab';
import { audioEngine } from '../engine/audio';
import { createDebouncedCloudStateSaver } from '../storage/cloudPuzzles';
import {
  PixiBoard,
  type BoardDragOverTrayInfo,
  type PixiBoardHandle,
  type TrayDropTarget,
} from './PixiBoard';
import { TranslucentTray } from './TranslucentTray';
import { FloatingPieceGhost } from './FloatingPieceGhost';
import { ReferencePeek } from './ReferencePeek';
import { CompletionModal, formatDuration } from './CompletionModal';
import type { AuthScreenMode } from './AuthScreen';
import { ProfileMenu } from './ProfileMenu';

interface PuzzleWorkspaceProps {
  title: string;
  imageUrl: string;
  baked: BakedPuzzleAtlasResult;
  initialState: PuzzleState;
  user: User | null;
  profile?: PublicUserProfile | null;
  onProfileUpdated?: (next: PublicUserProfile) => void;
  authBusy: boolean;
  savedCount: number;
  isSavedToCloud: boolean;
  isCloudSaving?: boolean;
  mysteryContext?: ActiveMysterySnapContext;
  wasgijContext?: ActiveWasgijContext;
  aiMeta?: AiPuzzleMeta;
  onWasgijHintUnlock?: (count: 0 | 1 | 2 | 3) => void;
  onWasgijComplete?: () => void;
  myMysteryReaction?: string;
  myMysteryReactionStatus?: 'idle' | 'saving' | 'saved' | 'error';
  onMysteryComplete?: (elapsedSeconds: number) => void;
  onMysteryReact?: (emoji: string) => void;
  onSendSnapBack?: () => void;
  onStateChange?: (state: PuzzleState) => void;
  onOpenAuth: (mode: AuthScreenMode) => void;
  onSignOut: () => void;
  onExitToLibrary: () => void;
  onOpenPuzzles?: () => void;
  onReplayPuzzle: () => void;
}

export function PuzzleWorkspace({
  title,
  imageUrl,
  baked,
  initialState,
  user,
  profile,
  onProfileUpdated,
  authBusy,
  savedCount,
  isSavedToCloud,
  isCloudSaving = false,
  mysteryContext,
  wasgijContext,
  aiMeta,
  onWasgijHintUnlock,
  onWasgijComplete,
  myMysteryReaction,
  myMysteryReactionStatus,
  onMysteryComplete,
  onMysteryReact,
  onSendSnapBack,
  onStateChange,
  onOpenAuth,
  onSignOut,
  onExitToLibrary,
  onOpenPuzzles,
  onReplayPuzzle,
}: PuzzleWorkspaceProps) {
  const { locale, setLocale, t, localizeTrayLabel } = useI18n();
  const [puzzleState, setPuzzleState] = useState<PuzzleState>(initialState);
  const [ghostOpacity, setGhostOpacity] = useState(0);
  const [muted, setMuted] = useState(() => audioEngine.isMuted());
  const [tapToPlaceMode, setTapToPlaceMode] = useState(false);
  const [selectedTapPieceId, setSelectedTapPieceId] = useState<number | null>(null);
  const [boardDragOverTray, setBoardDragOverTray] = useState<BoardDragOverTrayInfo | null>(null);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [toastState, setToastState] = useState<{ message: string; canUndo?: boolean } | null>(null);
  const [tableSettingsOpen, setTableSettingsOpen] = useState(false);
  const [externalDropSignal, setExternalDropSignal] = useState(0);
  const [syncStatus, setSyncStatus] = useState<'saving' | 'saved' | 'error'>('saved');
  const [showSaveNudge, setShowSaveNudge] = useState(false);
  const [blurHintUsed, setBlurHintUsed] = useState(false);
  const [showBlurHint, setShowBlurHint] = useState(false);

  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1200,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const [dockMode, setDockMode] = useState<TrayDockMode>(() => {
    if (typeof window !== 'undefined' && window.innerHeight < 520 && window.innerWidth >= 640) {
      return 'right';
    }
    return 'top';
  });

  const boardRef = useRef<PixiBoardHandle | null>(null);
  const settingsAnchorRef = useRef<HTMLDivElement | null>(null);
  const settingsPopoverRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<PuzzleState>(puzzleState);
  stateRef.current = puzzleState;

  const isSavedRef = useRef(isSavedToCloud);
  const prevSavedRef = useRef(isSavedToCloud);
  isSavedRef.current = isSavedToCloud;

  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;

  const onMysteryCompleteRef = useRef(onMysteryComplete);
  onMysteryCompleteRef.current = onMysteryComplete;
  const mysteryCompletedReportedRef = useRef(initialState.completed);

  const onWasgijCompleteRef = useRef(onWasgijComplete);
  onWasgijCompleteRef.current = onWasgijComplete;
  const wasgijCompletedReportedRef = useRef(initialState.completed);

  const saverRef = useRef(createDebouncedCloudStateSaver(700, setSyncStatus));
  const toastTimerRef = useRef<number | null>(null);
  const blurHintTimerRef = useRef<number | null>(null);
  const undoReturnSnapshotRef = useRef<PieceState[] | null>(null);

  // Report Mystery Snap completion once when the final piece locks in
  useEffect(() => {
    if (mysteryContext && puzzleState.completed && !mysteryCompletedReportedRef.current) {
      mysteryCompletedReportedRef.current = true;
      onMysteryCompleteRef.current?.(puzzleState.elapsedSeconds);
    }
  }, [mysteryContext, puzzleState.completed, puzzleState.elapsedSeconds]);

  // Report Wasgij completion once so IndexedDB unlocks the solution thumbnail
  useEffect(() => {
    if (wasgijContext && puzzleState.completed && !wasgijCompletedReportedRef.current) {
      wasgijCompletedReportedRef.current = true;
      onWasgijCompleteRef.current?.();
    }
  }, [wasgijContext, puzzleState.completed]);

  // Close Table Settings popover on outside click or Escape
  useEffect(() => {
    if (!tableSettingsOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      const insideAnchor = Boolean(settingsAnchorRef.current?.contains(target));
      const insidePopover = Boolean(settingsPopoverRef.current?.contains(target));
      if (!insideAnchor && !insidePopover) {
        setTableSettingsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTableSettingsOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [tableSettingsOpen]);

  const showToast = useCallback((msg: string, options?: { canUndo?: boolean; durationMs?: number }) => {
    const canUndo = Boolean(options?.canUndo);
    if (!canUndo) {
      undoReturnSnapshotRef.current = null;
    }
    setToastState({ message: msg, canUndo });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastState(null);
      undoReturnSnapshotRef.current = null;
    }, options?.durationMs ?? (canUndo ? 6500 : 2400));
  }, []);

  const isIntroActive = !mysteryContext && !wasgijContext && !puzzleState.hasPlayedIntro && !puzzleState.completed;

  // Show gentle Save Progress nudge AFTER the intro finishes (solo unsaved puzzles only; Mystery Snaps invite at reveal)
  useEffect(() => {
    if (user || isSavedToCloud || isIntroActive || mysteryContext) {
      setShowSaveNudge(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setShowSaveNudge(true);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [user, isSavedToCloud, isIntroActive, mysteryContext]);

  // Confirm with a calm toast only when a guest puzzle finishes syncing after signing in
  const startedAsGuestRef = useRef(!user);
  useEffect(() => {
    if (!prevSavedRef.current && isSavedToCloud) {
      setSyncStatus('saved');
      if (startedAsGuestRef.current) {
        startedAsGuestRef.current = false;
        showToast(t('toast.puzzleSaved'));
      }
    }
    prevSavedRef.current = isSavedToCloud;
  }, [isSavedToCloud, showToast, t]);

  // Track viewport size & orientation to enable side-docking on landscape phones, tablets, and desktop
  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      setViewport({ width: w, height: h });
      const supportsSide = w >= 860 || (w >= 640 && h < 520 && w > h * 1.15);
      if (!supportsSide) {
        setDockMode('top');
      } else if (h < 520 && w >= 640) {
        setDockMode('right');
      }
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  const canSideDock =
    viewport.width >= 860 ||
    (viewport.width >= 640 && viewport.height < 520 && viewport.width > viewport.height * 1.15);

  // Persist every state change debounced when signed in & synced, and keep App's live snapshot current.
  const commitState = useCallback(
    (updater: (prev: PuzzleState) => PuzzleState, syncBoard = false) => {
      setPuzzleState((prev) => {
        const next = updater(prev);
        stateRef.current = next;
        onStateChangeRef.current?.(next);
        if (isSavedRef.current) {
          saverRef.current.schedule(next);
        }
        if (syncBoard) {
          boardRef.current?.syncFromExternalState(next.pieces);
        }
        return next;
      });
    },
    []
  );

  useEffect(() => {
    const flushNow = () => {
      if (isSavedRef.current) {
        void saverRef.current.flush();
      }
    };
    window.addEventListener('pagehide', flushNow);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      flushNow();
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Elapsed timer (pauses during intro animation, when tab hidden, or when puzzle complete)
  useEffect(() => {
    if (puzzleState.completed || isIntroActive) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      commitState((prev) =>
        prev.completed
          ? prev
          : { ...prev, elapsedSeconds: prev.elapsedSeconds + 1 }
      );
    }, 1000);
    return () => window.clearInterval(interval);
  }, [puzzleState.completed, isIntroActive, commitState]);

  const progress = useMemo(
    () => computeProgressStats(puzzleState.pieces),
    [puzzleState.pieces]
  );

  // Board piece mutation handler
  const handlePiecesMutated = useCallback(
    (nextPieces: PieceState[], isComplete: boolean) => {
      commitState((prev) => ({
        ...prev,
        pieces: nextPieces,
        completed: prev.completed || isComplete,
      }));
    },
    [commitState]
  );

  const handleIntroFinished = useCallback(() => {
    commitState((prev) => ({ ...prev, hasPlayedIntro: true }));
    // Once the post-intro tray slides into view, gently frame the board in the unobstructed area
    window.setTimeout(() => {
      boardRef.current?.fitToScreen();
    }, 280);
  }, [commitState]);

  // Rock-solid bounding-rect hit-testing for tray tabs, open tray drawer body, and tray bar fallback.
  // Works reliably under pointer capture, across Safari/Chrome/Firefox, and near viewport top edge.
  const handleCheckTrayDrop = useCallback(
    (clientX: number, clientY: number): TrayDropTarget | null => {
      const shell = document.getElementById('translucent-tray-shell');
      if (!shell) return null;

      const cx = Math.max(1, Math.min(window.innerWidth - 1, clientX));
      const cy = Math.max(1, Math.min(window.innerHeight - 1, clientY));

      // Priority 1: Direct hit on any specific tray tab (with generous 6px vertical padding)
      const tabs = shell.querySelectorAll<HTMLElement>('[data-tray-drop-id]');
      for (const tab of tabs) {
        const r = tab.getBoundingClientRect();
        if (cx >= r.left - 3 && cx <= r.right + 3 && cy >= r.top - 6 && cy <= r.bottom + 6) {
          const trayId = tab.dataset.trayDropId;
          if (trayId) return { trayId, zone: 'tab' };
        }
      }

      // Priority 2: Anywhere inside the open translucent drawer body -> drops into the active tray!
      const body = shell.querySelector<HTMLElement>('[data-tray-body-drop-id]');
      if (body) {
        const r = body.getBoundingClientRect();
        if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) {
          const trayId = body.dataset.trayBodyDropId;
          if (trayId) return { trayId, zone: 'body' };
        }
      }

      // Priority 3: Anywhere on the tab bar container (e.g. gap between tabs) -> active tray fallback
      const bar = shell.querySelector<HTMLElement>('[data-tray-bar-fallback-id]');
      if (bar) {
        const r = bar.getBoundingClientRect();
        if (cx >= r.left && cx <= r.right && cy >= r.top - 4 && cy <= r.bottom + 6) {
          const trayId = bar.dataset.trayBarFallbackId;
          if (trayId) return { trayId, zone: 'tab' };
        }
      }

      return null;
    },
    []
  );

  const handleReturnPieceToTray = useCallback(
    (pieceId: number, trayId: string) => {
      const tray = stateRef.current.trays.find((tr) => tr.id === trayId);
      if (tray) {
        showToast(t('toast.movedPieceToTray', { tray: localizeTrayLabel(tray.label, tray.type) }));
      }
      void pieceId;
    },
    [showToast, t, localizeTrayLabel]
  );

  const handleDragOutPiece = useCallback(
    (pieceId: number, clientX: number, clientY: number, pointerId: number, pointerType: string) => {
      setSelectedTapPieceId(null);
      boardRef.current?.beginExternalPieceDrag(pieceId, clientX, clientY, pointerId, pointerType);
    },
    []
  );

  const handleTapPlaceConsumed = useCallback(() => {
    setSelectedTapPieceId(null);
    setExternalDropSignal((c) => c + 1);
  }, []);

  const handleExternalDragEnded = useCallback(() => {
    setExternalDropSignal((c) => c + 1);
  }, []);

  // Move piece between trays (Quick-Sort or Tray-to-Tray drag)
  const handleMovePieceToTray = useCallback(
    (pieceId: number, targetTrayId: string) => {
      const tray = stateRef.current.trays.find((tr) => tr.id === targetTrayId);
      commitState(
        (prev) => ({
          ...prev,
          pieces: prev.pieces.map((p) =>
            p.id === pieceId
              ? { ...p, location: 'tray', trayId: targetTrayId, lastTrayId: targetTrayId }
              : p
          ),
        }),
        true
      );
      if (tray) {
        showToast(t('toast.movedPieceToTray', { tray: localizeTrayLabel(tray.label, tray.type) }));
      }
    },
    [commitState, showToast, t, localizeTrayLabel]
  );

  // Quick tap on a tray piece turns it 90° clockwise (board live refs synced so drag-outs keep the angle)
  const handleRotateTrayPiece = useCallback(
    (pieceId: number) => {
      if (!stateRef.current.settings.rotationEnabled || stateRef.current.completed) return;
      commitState(
        (prev) => ({
          ...prev,
          pieces: prev.pieces.map((p) =>
            p.id === pieceId && p.location === 'tray'
              ? { ...p, rotation: ((p.rotation + 90) % 360) as RotationAngle }
              : p
          ),
        }),
        true
      );
    },
    [commitState]
  );

  // Create custom DIY tray
  const handleCreateCustomTray = useCallback(
    (label: string, hexColor: string, iconId: string): string => {
      const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      commitState((prev) => {
        const maxOrder = prev.trays.reduce((m, tr) => Math.max(m, tr.sortOrder), 0);
        const newTray: Tray = {
          id,
          type: 'custom',
          origin: 'user',
          label,
          hexColor,
          iconId,
          sortOrder: maxOrder + 1,
        };
        return { ...prev, trays: [...prev.trays, newTray] };
      });
      showToast(t('toast.createdTray', { tray: label }));
      return id;
    },
    [commitState, showToast, t]
  );

  const handleRenameTray = useCallback(
    (trayId: string, nextLabel: string) => {
      commitState((prev) => ({
        ...prev,
        trays: prev.trays.map((tr) => (tr.id === trayId ? { ...tr, label: nextLabel } : tr)),
      }));
    },
    [commitState]
  );

  const handleMergeTrays = useCallback(
    (sourceTrayId: string, targetTrayId: string) => {
      if (sourceTrayId === targetTrayId) return;
      const src = stateRef.current.trays.find((tr) => tr.id === sourceTrayId);
      const dst = stateRef.current.trays.find((tr) => tr.id === targetTrayId);
      commitState(
        (prev) => ({
          ...prev,
          trays: prev.trays.filter((tr) => tr.id !== sourceTrayId),
          pieces: prev.pieces.map((p) => {
            if (p.location === 'tray' && p.trayId === sourceTrayId) {
              return { ...p, trayId: targetTrayId, lastTrayId: targetTrayId };
            }
            if (p.lastTrayId === sourceTrayId) {
              return { ...p, lastTrayId: targetTrayId };
            }
            return p;
          }),
        }),
        true
      );
      if (src && dst) {
        showToast(
          t('toast.mergedTrays', {
            src: localizeTrayLabel(src.label, src.type),
            dst: localizeTrayLabel(dst.label, dst.type),
          })
        );
      }
    },
    [commitState, showToast, t, localizeTrayLabel]
  );

  const handleDeleteTray = useCallback(
    (trayId: string) => {
      const doomed = stateRef.current.trays.find((tr) => tr.id === trayId);
      if (!doomed || doomed.type === 'unsorted') return;

      commitState(
        (prev) => {
          let unsorted = prev.trays.find((tr) => tr.type === 'unsorted');
          const nextTrays = prev.trays.filter((tr) => tr.id !== trayId);

          if (!unsorted) {
            const maxOrder = nextTrays.reduce((m, tr) => Math.max(m, tr.sortOrder), 0);
            unsorted = {
              id: 'sys-unsorted',
              type: 'unsorted',
              origin: 'system',
              label: 'Unsorted',
              hexColor: '#8d8478',
              iconId: 'layers',
              sortOrder: maxOrder + 1,
            };
            nextTrays.push(unsorted);
          }

          const unsortedId = unsorted.id;
          return {
            ...prev,
            trays: nextTrays,
            pieces: prev.pieces.map((p) => {
              if (p.location === 'tray' && p.trayId === trayId) {
                return { ...p, trayId: unsortedId, lastTrayId: unsortedId };
              }
              if (p.lastTrayId === trayId) {
                return { ...p, lastTrayId: unsortedId };
              }
              return p;
            }),
          };
        },
        true
      );
      showToast(t('toast.deletedTray', { tray: localizeTrayLabel(doomed.label, doomed.type) }));
    },
    [commitState, showToast, t, localizeTrayLabel]
  );

  // Mid-Game Assist (PRD 3.2): Strictly processes pieces in Unsorted, never alters custom trays or board!
  const handleAutoSortUnsorted = useCallback(() => {
    const prev = stateRef.current;
    const unsortedTray = prev.trays.find((tr) => tr.type === 'unsorted');
    if (!unsortedTray) return;

    const unsortedPieces = prev.pieces.filter(
      (p) => p.location === 'tray' && p.trayId === unsortedTray.id
    );
    if (unsortedPieces.length === 0) return;

    const featureMap = new Map<number, PieceColorFeature>();
    for (const f of baked.colorFeatures) featureMap.set(f.pieceId, f);

    const maxOrder = prev.trays.reduce((m, tr) => Math.max(m, tr.sortOrder), 0);
    const result = runAdaptiveColorSort({
      pieces: unsortedPieces.map((p) => ({ id: p.id, isCorner: p.isCorner, isEdge: p.isEdge })),
      features: featureMap,
      edgeDetection: 'off',
      seed: prev.settings.seed ^ Date.now(),
      existingSortOrderStart: maxOrder + 1,
      trayIdPrefix: `assist-${Date.now()}`,
    });

    commitState(
      (cur) => ({
        ...cur,
        trays: [...cur.trays, ...result.trays],
        pieces: cur.pieces.map((p) => {
          const assigned = result.assignments[p.id];
          return assigned ? { ...p, trayId: assigned, lastTrayId: assigned } : p;
        }),
      }),
      true
    );

    audioEngine.playQuickSortZip();
    showToast(
      unsortedPieces.length === 1
        ? t('toast.autoSortedSingular', { trays: result.trays.length })
        : t('toast.autoSortedPlural', {
            pieces: unsortedPieces.length,
            trays: result.trays.length,
          })
    );
  }, [baked.colorFeatures, commitState, showToast, t]);

  const handleExtractRemainingEdges = useCallback(() => {
    const prev = stateRef.current;
    const unsortedTray = prev.trays.find((tr) => tr.type === 'unsorted');
    if (!unsortedTray) return;

    const edgeIds = new Set(
      prev.pieces
        .filter((p) => p.location === 'tray' && p.trayId === unsortedTray.id && (p.isEdge || p.isCorner))
        .map((p) => p.id)
    );
    if (edgeIds.size === 0) return;

    commitState(
      (cur) => {
        let edgesTray = cur.trays.find((tr) => tr.type === 'edges');
        let nextTrays = cur.trays;
        if (!edgesTray) {
          edgesTray = {
            id: `assist-edges-${Date.now()}`,
            type: 'edges',
            origin: 'system',
            label: 'Edges',
            hexColor: '#5c8f83',
            iconId: 'border-frame',
            sortOrder: -1,
          };
          nextTrays = [edgesTray, ...cur.trays];
        }
        const targetId = edgesTray.id;
        return {
          ...cur,
          trays: nextTrays,
          pieces: cur.pieces.map((p) =>
            edgeIds.has(p.id) ? { ...p, trayId: targetId, lastTrayId: targetId } : p
          ),
        };
      },
      true
    );

    audioEngine.playQuickSortZip();
    showToast(
      edgeIds.size === 1
        ? t('toast.extractedEdgesSingular')
        : t('toast.extractedEdgesPlural', { count: edgeIds.size })
    );
  }, [commitState, showToast, t]);

  // Count single unattached ("loose") pieces currently sitting on the board
  const looseBoardCount = useMemo(() => {
    const groupSizes = new Map<number, number>();
    for (const p of puzzleState.pieces) {
      if (p.location === 'board') {
        groupSizes.set(p.groupId, (groupSizes.get(p.groupId) ?? 0) + 1);
      }
    }
    let loose = 0;
    for (const p of puzzleState.pieces) {
      if (p.location === 'board' && (groupSizes.get(p.groupId) ?? 0) === 1) {
        loose++;
      }
    }
    return loose;
  }, [puzzleState.pieces]);

  // Auto-return all loose single board pieces back into their origin trays (leaving snapped clusters untouched!)
  const handleReturnLooseToTrays = useCallback(() => {
    const cur = stateRef.current;
    const groupSizes = new Map<number, number>();
    for (const p of cur.pieces) {
      if (p.location === 'board') {
        groupSizes.set(p.groupId, (groupSizes.get(p.groupId) ?? 0) + 1);
      }
    }

    const looseIds = new Set<number>();
    for (const p of cur.pieces) {
      if (p.location === 'board' && (groupSizes.get(p.groupId) ?? 0) === 1) {
        looseIds.add(p.id);
      }
    }

    if (looseIds.size === 0) {
      showToast(t('toast.noLoosePieces'));
      return;
    }

    // Save exact snapshot so player can one-tap Undo
    undoReturnSnapshotRef.current = cur.pieces.map((p) => ({ ...p }));

    commitState(
      (prev) => {
        let nextTrays = prev.trays;
        const validTrayIds = new Set(nextTrays.map((tr) => tr.id));
        const cornersTray = nextTrays.find((tr) => tr.type === 'corners');
        const edgesTray = nextTrays.find((tr) => tr.type === 'edges');
        let unsortedTray = nextTrays.find((tr) => tr.type === 'unsorted');

        const ensureFallbackTrayId = (): string => {
          if (unsortedTray) return unsortedTray.id;
          if (nextTrays.length > 0) return nextTrays[0].id;
          unsortedTray = {
            id: 'sys-unsorted',
            type: 'unsorted',
            origin: 'system',
            label: 'Unsorted',
            hexColor: '#8d8478',
            iconId: 'layers',
            sortOrder: 0,
          };
          nextTrays = [...nextTrays, unsortedTray];
          validTrayIds.add(unsortedTray.id);
          return unsortedTray.id;
        };

        const nextPieces = prev.pieces.map((p) => {
          if (!looseIds.has(p.id)) return p;
          let destTrayId: string;
          if (p.lastTrayId && validTrayIds.has(p.lastTrayId)) {
            destTrayId = p.lastTrayId;
          } else if (p.isCorner && cornersTray) {
            destTrayId = cornersTray.id;
          } else if (p.isEdge && edgesTray) {
            destTrayId = edgesTray.id;
          } else {
            destTrayId = ensureFallbackTrayId();
          }
          return {
            ...p,
            location: 'tray' as const,
            trayId: destTrayId,
            lastTrayId: destTrayId,
            groupId: p.id,
          };
        });

        return {
          ...prev,
          trays: nextTrays,
          pieces: nextPieces,
        };
      },
      true
    );

    audioEngine.playQuickSortZip();
    const n = looseIds.size;
    showToast(
      n === 1 ? t('toast.returnedLooseSingular') : t('toast.returnedLoosePlural', { count: n }),
      { canUndo: true }
    );
  }, [commitState, showToast, t]);

  const handleUndoReturnLoose = useCallback(() => {
    const snapshot = undoReturnSnapshotRef.current;
    if (!snapshot) return;
    undoReturnSnapshotRef.current = null;
    commitState(
      (prev) => ({
        ...prev,
        pieces: snapshot.map((p) => ({ ...p })),
      }),
      true
    );
    audioEngine.playPlaceOnTable();
    showToast(t('toast.restoredPieces'));
  }, [commitState, showToast, t]);

  const handleMatThemeChange = (matTheme: MatTheme) => {
    commitState((prev) => ({
      ...prev,
      settings: { ...prev.settings, matTheme },
    }));
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    audioEngine.setMuted(next);
  };

  const handleBack = async () => {
    await saverRef.current.flush();
    onExitToLibrary();
  };

  const handleOpenPuzzles = async () => {
    await saverRef.current.flush();
    if (onOpenPuzzles) {
      onOpenPuzzles();
    } else {
      onExitToLibrary();
    }
  };

  const hoveredTrayLabel = useMemo(() => {
    if (!boardDragOverTray || boardDragOverTray.isCluster) return null;
    const found = puzzleState.trays.find((tr) => tr.id === boardDragOverTray.trayId);
    return found ? localizeTrayLabel(found.label, found.type) : null;
  }, [boardDragOverTray, puzzleState.trays, localizeTrayLabel]);

  const isQuickSnapNoTray = useMemo(() => {
    if (!mysteryContext) return false;
    return (
      puzzleState.settings.initialPlacement === 'board_perimeter' &&
      puzzleState.pieces.every((p) => p.location === 'board')
    );
  }, [mysteryContext, puzzleState.settings.initialPlacement, puzzleState.pieces]);

  const handleTriggerBlurHint = () => {
    if (!mysteryContext?.snap.allowBlurHint || blurHintUsed) return;
    setBlurHintUsed(true);
    setShowBlurHint(true);
    if (blurHintTimerRef.current !== null) window.clearTimeout(blurHintTimerRef.current);
    blurHintTimerRef.current = window.setTimeout(() => {
      setShowBlurHint(false);
    }, 2200);
  };

  useEffect(() => {
    return () => {
      if (blurHintTimerRef.current !== null) window.clearTimeout(blurHintTimerRef.current);
    };
  }, []);

  return (
    <main className={`workspace-root mat-theme-${puzzleState.settings.matTheme}`}>
      {/* 90%+ Viewport GPU-Accelerated PixiJS v8 Board */}
      <PixiBoard
        ref={boardRef}
        baked={baked}
        imageUrl={imageUrl}
        settings={puzzleState.settings}
        initialPieces={puzzleState.pieces}
        playIntro={!mysteryContext && !wasgijContext && !puzzleState.hasPlayedIntro && !puzzleState.completed}
        completed={puzzleState.completed}
        matTheme={puzzleState.settings.matTheme}
        ghostOverlayOpacity={(mysteryContext || wasgijContext) && !puzzleState.completed ? 0 : ghostOpacity}
        selectedTapPieceId={selectedTapPieceId}
        onPiecesMutated={handlePiecesMutated}
        onIntroFinished={handleIntroFinished}
        onTapPlaceConsumed={handleTapPlaceConsumed}
        onCheckTrayDrop={handleCheckTrayDrop}
        onReturnPieceToTray={handleReturnPieceToTray}
        onBoardDragOverTrayChange={setBoardDragOverTray}
        onExternalDragEnded={handleExternalDragEnded}
        onZoomChange={setZoomPercent}
      />

      {/* Mystery Snap Header Banner (when tray is hidden in Quick Snap mode) */}
      {mysteryContext && !puzzleState.completed && isQuickSnapNoTray && (
        <div className="mystery-top-pill" role="status">
          <Lock size={13} />
          <span>
            {t('workspace.quickSnapFrom')} <strong>{mysteryContext.snap.senderName}</strong>
            {mysteryContext.snap.teaserHint ? ` · “${mysteryContext.snap.teaserHint}”` : ''}
          </span>
        </div>
      )}

      {/* Optional 1-Time 2-second Heavily Blurred Color Hint Overlay */}
      {showBlurHint && mysteryContext && !puzzleState.completed && (
        <div className="mystery-blur-hint-overlay" role="status" aria-live="polite">
          <img
            src={imageUrl}
            alt={t('workspace.blurHintAlt')}
            className="mystery-blur-hint-img"
            draggable={false}
          />
          <span className="mystery-blur-hint-label">{t('workspace.blurHintOverlayLabel')}</span>
        </div>
      )}

      {/* Modular Frosted-Glass Pull-Down / Side-Dockable Trays */}
      {!puzzleState.completed && !isQuickSnapNoTray ? (
        <TranslucentTray
          baked={baked}
          trays={puzzleState.trays}
          pieces={puzzleState.pieces}
          dockMode={canSideDock ? dockMode : 'top'}
          onToggleDockMode={() => setDockMode((m) => (m === 'top' ? 'right' : 'top'))}
          canSideDock={canSideDock}
          tapToPlaceMode={tapToPlaceMode}
          selectedTapPieceId={selectedTapPieceId}
          dragHoverTrayId={boardDragOverTray && !boardDragOverTray.isCluster ? boardDragOverTray.trayId : null}
          dragHoverZone={boardDragOverTray && !boardDragOverTray.isCluster ? boardDragOverTray.zone : null}
          looseBoardCount={looseBoardCount}
          externalDropSignal={externalDropSignal}
          hiddenForIntro={isIntroActive}
          openOnIntroReveal={puzzleState.settings.initialPlacement === 'tray'}
          trailingBarAction={
            <ProfileMenu
              user={user}
              profile={profile}
              onProfileUpdated={onProfileUpdated}
              authBusy={authBusy}
              savedCount={savedCount}
              variant="workspace"
              hasUnsavedPuzzle={!isSavedToCloud && !isCloudSaving && !mysteryContext}
              showSaveNudge={showSaveNudge}
              onDismissSaveNudge={() => setShowSaveNudge(false)}
              onOpenAuth={onOpenAuth}
              onSignOut={onSignOut}
              onOpenLibrary={user ? () => void handleOpenPuzzles() : undefined}
            />
          }
          rotationEnabled={puzzleState.settings.rotationEnabled && !puzzleState.completed}
          onRotateTrayPiece={handleRotateTrayPiece}
          onSelectTapPiece={setSelectedTapPieceId}
          onDragOutPiece={handleDragOutPiece}
          onMovePieceToTray={handleMovePieceToTray}
          onCreateCustomTray={handleCreateCustomTray}
          onRenameTray={handleRenameTray}
          onMergeTrays={handleMergeTrays}
          onDeleteTray={handleDeleteTray}
          onAutoSortUnsorted={handleAutoSortUnsorted}
          onExtractRemainingEdges={handleExtractRemainingEdges}
          onReturnLooseToTrays={handleReturnLooseToTrays}
        />
      ) : (
        <div className="workspace-floating-profile">
          <ProfileMenu
            user={user}
            profile={profile}
            onProfileUpdated={onProfileUpdated}
            authBusy={authBusy}
            savedCount={savedCount}
            variant="workspace"
            hasUnsavedPuzzle={!isSavedToCloud && !isCloudSaving && !mysteryContext}
            showSaveNudge={showSaveNudge}
            onDismissSaveNudge={() => setShowSaveNudge(false)}
            onOpenAuth={onOpenAuth}
            onSignOut={onSignOut}
            onOpenLibrary={user ? () => void handleOpenPuzzles() : undefined}
          />
        </div>
      )}

      {/* Floating Piece Ghost when dragging a board piece over the frosted-glass tray */}
      {boardDragOverTray && (
        <FloatingPieceGhost
          baked={baked}
          pieceId={boardDragOverTray.pieceId}
          rotation={boardDragOverTray.rotation}
          clientX={boardDragOverTray.clientX}
          clientY={boardDragOverTray.clientY}
          targetLabel={boardDragOverTray.zone === 'tab' ? hoveredTrayLabel : null}
          hintLabel={boardDragOverTray.isCluster ? t('workspace.joinedStayOnBoard') : null}
        />
      )}

      {/* Selected Piece Banner for Tap-to-Place */}
      {selectedTapPieceId !== null && !puzzleState.completed && (
        <div className="tap-place-banner" role="status">
          <Hand size={15} />
          <span>{t('workspace.tapBoardToPlace')}</span>
          <button
            type="button"
            className="tray-mini-btn"
            onClick={() => setSelectedTapPieceId(null)}
            aria-label={t('workspace.cancelSelectionAria')}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Gentle Status Toast (with optional 1-tap Undo for bulk return to trays) */}
      {toastState && (
        <div
          id="workspace-toast"
          className={`workspace-toast${toastState.canUndo ? ' has-action' : ''}`}
          role="status"
          aria-live="polite"
        >
          <span>{toastState.message}</span>
          {toastState.canUndo && (
            <button
              type="button"
              id="btn-undo-return-loose"
              className="toast-undo-btn"
              onClick={handleUndoReturnLoose}
            >
              <Undo2 size={13} />
              <span>{t('common.undo')}</span>
            </button>
          )}
        </div>
      )}

      {/* Bottom Floating Cozy HUD Bar — Progressively Disclosed */}
      <div
        className={`workspace-bottom-hud${isIntroActive ? ' is-intro-hidden' : ''}`}
        aria-hidden={isIntroActive || undefined}
      >
        {/* Left: Back + Title + Progress + Timer */}
        <div className="hud-cluster hud-info-cluster">
          <button
            type="button"
            id="btn-back-to-studio"
            className="hud-icon-btn"
            onClick={handleBack}
            title={t('workspace.backToStudio')}
            aria-label={t('workspace.backToStudio')}
          >
            <ArrowLeft size={17} />
          </button>
          <div className="hud-meta">
            <span className="hud-title">{title}</span>
            <span className="hud-stats">
              <strong className="mono-num">{puzzleState.completed ? 100 : progress.progressPercent}%</strong>
              <span className="hud-sep">·</span>
              <span className="mono-num">{formatDuration(puzzleState.elapsedSeconds)}</span>
              <span className="hud-sep hud-save-sep">·</span>
              {isSavedToCloud || isCloudSaving ? (
                <span
                  className={`hud-sync-pill is-${isCloudSaving && !isSavedToCloud ? 'saving' : syncStatus}`}
                  title={
                    isCloudSaving && !isSavedToCloud
                      ? t('workspace.syncSavingTitle')
                      : syncStatus === 'saving'
                        ? t('workspace.syncSavingTitle')
                        : syncStatus === 'error'
                          ? t('workspace.syncErrorTitle')
                          : t('workspace.syncSavedTitle')
                  }
                >
                  <span className="hud-sync-dot" aria-hidden="true" />
                  <span className="hide-xs">
                    {isCloudSaving && !isSavedToCloud
                      ? t('common.saving')
                      : syncStatus === 'saving'
                        ? t('common.saving')
                        : syncStatus === 'error'
                          ? t('common.paused')
                          : t('common.saved')}
                  </span>
                </span>
              ) : (
                <button
                  type="button"
                  id="btn-hud-save-progress"
                  className="hud-unsaved-btn"
                  onClick={() => onOpenAuth('signup')}
                  title={t('workspace.savePromptTitle')}
                >
                  <span className="hud-sync-dot is-unsaved" aria-hidden="true" />
                  <span>{t('common.save')}</span>
                </button>
              )}
            </span>
          </div>
        </div>

        {/* Center: Calm Active Play Controls + Progressive Loose-Piece Tools + Table Popover */}
        <div className="hud-cluster hud-controls">
          <div className="hud-zoom-group">
            <button
              type="button"
              className="hud-icon-btn hud-zoom-step-btn"
              onClick={() => boardRef.current?.zoomBy(1 / 1.2)}
              title={t('workspace.zoomOutTitle')}
              aria-label={t('workspace.zoomOutAria')}
            >
              <Minus size={14} />
            </button>
            <button
              type="button"
              id="btn-fit-screen"
              className="hud-zoom-readout mono-num"
              onClick={() => boardRef.current?.fitToScreen()}
              title={t('workspace.fitScreenTitle')}
              aria-label={t('workspace.fitScreenAria', { pct: zoomPercent })}
            >
              <Maximize size={13} />
              <span className="hud-zoom-pct">{zoomPercent}%</span>
            </button>
            <button
              type="button"
              className="hud-icon-btn hud-zoom-step-btn"
              onClick={() => boardRef.current?.zoomBy(1.2)}
              title={t('workspace.zoomInTitle')}
              aria-label={t('workspace.zoomInAria')}
            >
              <Plus size={14} />
            </button>
          </div>

          {/* Progressively disclosed: only shown when loose unattached pieces are sitting on the board */}
          {looseBoardCount > 0 && !puzzleState.completed && (
            <>
              <span className="hud-divider" />
              <button
                type="button"
                id="btn-tidy-loose"
                className="hud-pill-btn"
                onClick={() => {
                  boardRef.current?.tidyLoosePieces();
                  showToast(t('toast.spreadLoose'));
                }}
                title={t('workspace.tidyTitle')}
                aria-label={t('workspace.tidyAria')}
              >
                <Sparkles size={14} />
                <span className="hide-xs">{t('workspace.tidyBtn')}</span>
              </button>

              {!isQuickSnapNoTray && (
                <button
                  type="button"
                  id="btn-return-loose-to-trays"
                  className="hud-pill-btn"
                  onClick={handleReturnLooseToTrays}
                  title={
                    looseBoardCount === 1
                      ? t('workspace.putBackTitleSingular')
                      : t('workspace.putBackTitlePlural', { count: looseBoardCount })
                  }
                  aria-label={
                    looseBoardCount === 1
                      ? t('workspace.putBackAriaSingular')
                      : t('workspace.putBackAriaPlural', { count: looseBoardCount })
                  }
                >
                  <Inbox size={14} />
                  <span className="hide-xs">{t('workspace.putBackBtn')}</span>
                  <span className="hud-count-badge">{looseBoardCount}</span>
                </button>
              )}
            </>
          )}

          {/* Active Tap-to-Place indicator so player can exit in 1 click */}
          {tapToPlaceMode && !puzzleState.completed && (
            <>
              <span className="hud-divider" />
              <button
                type="button"
                id="btn-tap-to-place-active-pill"
                className="hud-pill-btn is-active"
                onClick={() => {
                  setTapToPlaceMode(false);
                  setSelectedTapPieceId(null);
                  showToast(t('toast.directDrag'));
                }}
                title={t('workspace.tapPlaceActiveTitle')}
                aria-label={t('workspace.tapPlaceExitAria')}
              >
                <Hand size={14} />
                <span className="hide-xs">{t('workspace.tapPlacePill')}</span>
                <X size={12} />
              </button>
            </>
          )}

          <span className="hud-divider" />

          {/* Table Preferences Popover (Mat, Zoom on mobile, Sound, Tap-to-Place, Tray Position, Language) */}
          <div ref={settingsAnchorRef} className="table-settings-anchor">
            <button
              type="button"
              id="btn-table-settings"
              className={`hud-pill-btn${tableSettingsOpen ? ' is-active' : ''}`}
              aria-expanded={tableSettingsOpen}
              aria-haspopup="dialog"
              onClick={() => setTableSettingsOpen((v) => !v)}
              title={t('workspace.tableSettingsTitle')}
              aria-label={t('workspace.tableSettingsAria')}
            >
              <SlidersHorizontal size={14} />
              <span className="hide-xs">{t('workspace.tableBtn')}</span>
            </button>

            {tableSettingsOpen &&
              typeof document !== 'undefined' &&
              createPortal(
                <div
                  ref={settingsPopoverRef}
                  id="table-settings-popover"
                  className="table-settings-popover"
                  role="dialog"
                  aria-label={t('workspace.tableSettingsAria')}
                >
                  <div className="table-pref-group">
                    <span className="table-pref-label">{t('workspace.tableMat')}</span>
                    <div className="table-pref-mats" role="group" aria-label={t('workspace.tableMatAria')}>
                      {(
                        [
                          { id: 'dark', label: t('workspace.matDarkShort') },
                          { id: 'mid', label: t('workspace.matMidShort') },
                          { id: 'light', label: t('workspace.matLightShort') },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          id={`btn-mat-${m.id}`}
                          className={`table-pref-chip${puzzleState.settings.matTheme === m.id ? ' is-active' : ''}`}
                          onClick={() => handleMatThemeChange(m.id)}
                        >
                          <span className={`mat-dot mat-swatch-${m.id}`} />
                          <span>{m.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* One-handed mobile zoom controls (complementing native pinch-zoom) */}
                  <div className="table-pref-row table-pref-mobile-only">
                    <div className="table-pref-text">
                      <span className="table-pref-label">{t('workspace.boardZoom')}</span>
                      <span className="table-pref-sub">{t('workspace.boardZoomSub')}</span>
                    </div>
                    <div className="table-pref-zoom-controls">
                      <button
                        type="button"
                        className="table-pref-zoom-btn"
                        onClick={() => boardRef.current?.zoomBy(1 / 1.2)}
                        aria-label={t('workspace.zoomOutAria')}
                      >
                        <Minus size={14} />
                      </button>
                      <button
                        type="button"
                        className="table-pref-zoom-fit mono-num"
                        onClick={() => boardRef.current?.fitToScreen()}
                        aria-label={t('workspace.resetZoomAria')}
                      >
                        {zoomPercent}%
                      </button>
                      <button
                        type="button"
                        className="table-pref-zoom-btn"
                        onClick={() => boardRef.current?.zoomBy(1.2)}
                        aria-label={t('workspace.zoomInAria')}
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="table-pref-row">
                    <div className="table-pref-text">
                      <span className="table-pref-label">{t('workspace.tapToPlace')}</span>
                      <span className="table-pref-sub">{t('workspace.tapToPlaceSub')}</span>
                    </div>
                    <button
                      type="button"
                      id="btn-tap-to-place-mode"
                      className={`table-pref-toggle${tapToPlaceMode ? ' is-on' : ''}`}
                      role="switch"
                      aria-checked={tapToPlaceMode}
                      onClick={() => {
                        const next = !tapToPlaceMode;
                        setTapToPlaceMode(next);
                        if (!next) setSelectedTapPieceId(null);
                      }}
                    >
                      {tapToPlaceMode ? t('common.on') : t('common.off')}
                    </button>
                  </div>

                  <div className="table-pref-row">
                    <div className="table-pref-text">
                      <span className="table-pref-label">{t('workspace.soundHaptics')}</span>
                      <span className="table-pref-sub">{t('workspace.soundHapticsSub')}</span>
                    </div>
                    <button
                      type="button"
                      id="btn-sound-toggle"
                      className={`table-pref-toggle${!muted ? ' is-on' : ''}`}
                      role="switch"
                      aria-checked={!muted}
                      onClick={toggleMute}
                    >
                      {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                      <span>{muted ? t('common.off') : t('common.on')}</span>
                    </button>
                  </div>

                  {canSideDock && (
                    <div className="table-pref-row">
                      <div className="table-pref-text">
                        <span className="table-pref-label">{t('workspace.trayLayout')}</span>
                        <span className="table-pref-sub">{t('workspace.trayLayoutSub')}</span>
                      </div>
                      <button
                        type="button"
                        id="btn-dock-mode-toggle"
                        className="table-pref-toggle"
                        onClick={() => setDockMode((m) => (m === 'top' ? 'right' : 'top'))}
                      >
                        {dockMode === 'top' ? <PanelTop size={13} /> : <PanelRight size={13} />}
                        <span>{dockMode === 'top' ? t('workspace.trayTop') : t('workspace.traySide')}</span>
                      </button>
                    </div>
                  )}

                  <div className="table-pref-row">
                    <div className="table-pref-text">
                      <span className="table-pref-label">
                        <Globe size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
                        {t('lang.label')}
                      </span>
                    </div>
                    <div className="table-pref-lang-pills" role="group" aria-label={t('lang.label')}>
                      <button
                        type="button"
                        id="btn-table-lang-en"
                        className={`table-pref-lang-btn${locale === 'en' ? ' is-active' : ''}`}
                        aria-pressed={locale === 'en'}
                        onClick={() => setLocale('en')}
                      >
                        EN
                      </button>
                      <button
                        type="button"
                        id="btn-table-lang-nl"
                        className={`table-pref-lang-btn${locale === 'nl' ? ' is-active' : ''}`}
                        aria-pressed={locale === 'nl'}
                        onClick={() => setLocale('nl')}
                      >
                        NL
                      </button>
                    </div>
                  </div>

                  {puzzleState.settings.rotationEnabled && (
                    <div className="table-pref-shortcut-note">
                      {t('workspace.rotateHintBefore')} <kbd>R</kbd> {t('workspace.rotateHintAfter')}
                    </div>
                  )}
                </div>,
                document.body
              )}
          </div>
        </div>

        {/* Right: Reference Image Peek (Hidden in Mystery Mode until solved!) */}
        <div className="hud-peek-slot">
          {mysteryContext && !puzzleState.completed ? (
            mysteryContext.snap.allowBlurHint ? (
              <button
                type="button"
                id="btn-mystery-blur-hint"
                className={`mystery-hint-hud-btn${blurHintUsed ? ' is-used' : ''}`}
                disabled={blurHintUsed}
                onClick={handleTriggerBlurHint}
                title={blurHintUsed ? t('workspace.blurHintUsedTitle') : t('workspace.blurHintTitle')}
                aria-label={blurHintUsed ? t('workspace.blurHintUsedTitle') : t('workspace.blurHintTitle')}
              >
                <Eye size={15} />
                <span>{blurHintUsed ? t('workspace.blurHintUsed') : t('workspace.blurHint')}</span>
              </button>
            ) : (
              <div
                className="mystery-blind-badge"
                title={t('workspace.blindBadgeTitle')}
                aria-label={t('workspace.blindBadgeAria')}
              >
                <EyeOff size={15} />
                <span className="hide-xs">{t('workspace.blindLabel')}</span>
              </div>
            )
          ) : (
            <ReferencePeek
              imageUrl={imageUrl}
              title={title}
              wasgijContext={wasgijContext}
              onWasgijHintUnlock={onWasgijHintUnlock}
              onGhostOpacityChange={setGhostOpacity}
            />
          )}
        </div>
      </div>

      {/* Completion Reveal Card */}
      {puzzleState.completed && (
        <CompletionModal
          title={title}
          elapsedSeconds={puzzleState.elapsedSeconds}
          totalPieces={puzzleState.pieces.length}
          rows={puzzleState.settings.rows}
          cols={puzzleState.settings.cols}
          rotationEnabled={puzzleState.settings.rotationEnabled}
          mysteryContext={mysteryContext}
          wasgijContext={wasgijContext}
          solutionImageUrl={imageUrl}
          aiMeta={aiMeta}
          user={user}
          myReaction={myMysteryReaction}
          reactionStatus={myMysteryReactionStatus}
          onReact={onMysteryReact}
          onSendSnapBack={onSendSnapBack}
          onOpenAuth={onOpenAuth}
          onReplay={onReplayPuzzle}
          onNewPuzzle={handleBack}
        />
      )}
    </main>
  );
}
