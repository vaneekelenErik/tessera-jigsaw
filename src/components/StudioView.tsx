import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Crop,
  ExternalLink,
  FolderOpen,
  Frame,
  Grid3x3,
  ImagePlus,
  Layers,
  LayoutGrid,
  LogIn,
  Mail,
  Play,
  RotateCw,
  Send,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type {
  AiPuzzleMeta,
  CropRect,
  EdgeDetectionMode,
  ImageBankCategory,
  InitialPlacementMode,
  MatTheme,
  PuzzleLibraryEntry,
  PuzzleMode,
  PuzzleSource,
  SortingMode,
  TemplatePuzzleMeta,
  WasgijPuzzleMeta,
} from '../types/puzzle';
import type {
  FriendshipRecord,
  MysterySnapDoc,
  PendingFriendInvite,
  PublicUserProfile,
  SnapReplyTarget,
  SolvedSnapRecord,
} from '../types/social';
import { computeAspectGrid } from '../engine/grid';
import {
  ingestImageBlob,
  validateImageFile,
  type IngestedImage,
} from '../engine/imageIngestion';
import type { DailyFeaturedWasgijItem, ImageBankItem } from '../data/imageBank';
import { getFriendPeerInfo } from '../storage/friends';
import { formatDuration } from './CompletionModal';
import type { AuthAlertState, AuthScreenMode } from './AuthScreen';
import { AiStudioPanel } from './AiStudioPanel';
import { FriendsView } from './FriendsView';
import { ImageBankSheet, ImageBankShelf } from './ImageBankSheet';
import {
  FULL_CROP_RECT,
  isFullCropRect,
  PhotoCropStage,
  PhotoCropToolbar,
  type CropPreset,
} from './InteractivePhotoCropper';
import { ProfileMenu } from './ProfileMenu';
import { SendSnapModal } from './SendSnapModal';
import { SocialInboxView } from './SocialInboxView';

export type StudioTab = 'create' | 'inbox' | 'puzzles' | 'friends';
type CreateMode = 'solo' | 'ai' | 'snap';
type PuzzlesFilter = 'in_progress' | 'completed' | 'snaps';

const PIECE_PRESETS = [9, 12, 24, 50, 100, 200];

export interface NewPuzzleLaunchConfig {
  imageBlob: Blob;
  thumbnailBlob: Blob;
  sampleUrl?: string;
  title: string;
  width: number;
  height: number;
  targetPieceCount: number;
  rows: number;
  cols: number;
  rotationEnabled: boolean;
  sortingMode: SortingMode;
  edgeDetection: EdgeDetectionMode;
  initialPlacement: InitialPlacementMode;
  matTheme: MatTheme;
  mode?: PuzzleMode;
  source?: PuzzleSource;
  templateMeta?: TemplatePuzzleMeta;
  wasgijMeta?: WasgijPuzzleMeta;
  aiMeta?: AiPuzzleMeta;
}

interface StudioViewProps {
  user: User | null;
  authReady: boolean;
  authBusy: boolean;
  authAlert: AuthAlertState | null;
  library: PuzzleLibraryEntry[];
  profile: PublicUserProfile | null;
  friendships: FriendshipRecord[];
  receivedSnaps: MysterySnapDoc[];
  sentSnaps: MysterySnapDoc[];
  solvedSnaps: SolvedSnapRecord[];
  pendingInvite?: PendingFriendInvite | null;
  pendingInviteBusy?: boolean;
  onAcceptPendingInvite?: () => void;
  onDeclinePendingInvite?: () => void;
  replyTarget?: SnapReplyTarget | null;
  onClearReplyTarget?: () => void;
  activeTab: StudioTab;
  onTabChange: (tab: StudioTab) => void;
  isBusy: boolean;
  progressInfo: { percent: number; message: string } | null;
  onProfileUpdated: (next: PublicUserProfile) => void;
  onOpenSnap: (snap: MysterySnapDoc) => void;
  onOpenAuth: (mode: AuthScreenMode) => void;
  onSignOut: () => void;
  onDismissAuthAlert: () => void;
  onStartNewPuzzle: (config: NewPuzzleLaunchConfig) => void;
  onResumePuzzle: (puzzleId: string) => void;
  onDeletePuzzle: (puzzleId: string) => void;
  onDeleteSolvedSnap: (snapId: string) => void;
}

export function StudioView({
  user,
  authReady,
  authBusy,
  authAlert,
  library,
  profile,
  friendships,
  receivedSnaps,
  sentSnaps,
  solvedSnaps,
  pendingInvite,
  pendingInviteBusy = false,
  onAcceptPendingInvite,
  onDeclinePendingInvite,
  replyTarget,
  onClearReplyTarget,
  activeTab,
  onTabChange,
  isBusy,
  progressInfo,
  onProfileUpdated,
  onOpenSnap,
  onOpenAuth,
  onSignOut,
  onDismissAuthAlert,
  onStartNewPuzzle,
  onResumePuzzle,
  onDeletePuzzle,
  onDeleteSolvedSnap,
}: StudioViewProps) {
  const { locale, t, localizeError } = useI18n();
  const [createMode, setCreateMode] = useState<CreateMode>('solo');
  const [puzzlesFilter, setPuzzlesFilter] = useState<PuzzlesFilter>('in_progress');
  const [selectedFriendUid, setSelectedFriendUid] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [ingestingLabel, setIngestingLabel] = useState<string | null>(null);

  // Image Bank drawer / modal state
  const [imageBankOpen, setImageBankOpen] = useState(false);
  const [bankInitialCategory, setBankInitialCategory] = useState<ImageBankCategory | 'all'>('all');
  const [selectedBankItem, setSelectedBankItem] = useState<ImageBankItem | null>(null);

  // Clear friend drill-down when leaving Friends tab
  useEffect(() => {
    if (activeTab !== 'friends' && selectedFriendUid) {
      setSelectedFriendUid(null);
    }
  }, [activeTab, selectedFriendUid]);

  // Selected source image state
  const [sourceBlob, setSourceBlob] = useState<Blob | null>(null);
  const [selectedSampleUrl, setSelectedSampleUrl] = useState<string | undefined>(undefined);
  const [ingested, setIngested] = useState<IngestedImage | null>(null);
  const [titleDraft, setTitleDraft] = useState('');

  // Optional interactive crop framing (freeform + locked presets, pan & zoom)
  const [showCropTools, setShowCropTools] = useState(false);
  const [cropPreset, setCropPreset] = useState<CropPreset>('original');
  const [cropRect, setCropRect] = useState<CropRect>(FULL_CROP_RECT);
  const [croppedSnapPhoto, setCroppedSnapPhoto] = useState<{
    blob: Blob;
    width: number;
    height: number;
  } | null>(null);

  // Modular setup toggles (PRD 3.2 & 3.3)
  const [targetPieces, setTargetPieces] = useState(100);
  // PRD 3.3: No Rotation defaults ON for small phone screens under 500px wide
  const [rotationEnabled, setRotationEnabled] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 500 : true
  );
  const [sortingMode, setSortingMode] = useState<SortingMode>('auto');
  const [edgeDetection, setEdgeDetection] = useState<EdgeDetectionMode>('corners_and_edges');
  const [initialPlacement, setInitialPlacement] = useState<InitialPlacementMode>('tray');
  const [matTheme, setMatTheme] = useState<MatTheme>('dark');
  const [showMoreOptions, setShowMoreOptions] = useState(false);

  // Send Mystery Snap modal state (direct Reply / Friend Snap modal flows)
  const [sendSnapOpen, setSendSnapOpen] = useState(false);
  const [sendSnapBlob, setSendSnapBlob] = useState<Blob | null>(null);
  const [directFriendTarget, setDirectFriendTarget] = useState<SnapReplyTarget | null>(null);
  const [isReplyModalFlow, setIsReplyModalFlow] = useState(false);

  // Auto-open dedicated Reply modal when user tapped "Send One Back" on a solved Mystery Snap
  useEffect(() => {
    if (!replyTarget) return;
    if (!user) {
      onOpenAuth('signup');
      return;
    }
    if (!profile) return;
    setSendSnapBlob(null);
    setDirectFriendTarget(replyTarget);
    setIsReplyModalFlow(true);
    setSendSnapOpen(true);
  }, [replyTarget, user, profile, onOpenAuth]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  // Revoke preview URL on replacement or unmount (iOS Safari memory hygiene)
  useEffect(() => {
    const url = ingested?.previewUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [ingested?.previewUrl]);

  const loadImageSource = async (
    blob: File | Blob,
    labelHint?: string,
    recommendedPieces?: number,
    sampleUrl?: string
  ) => {
    setUploadError(null);
    setIngestingLabel(t('studio.preparingPhoto'));
    try {
      const processed = await ingestImageBlob(blob, labelHint);
      setSourceBlob(processed.blob);
      setSelectedSampleUrl(sampleUrl);
      setIngested(processed);
      setTitleDraft(processed.title);
      setCropPreset('original');
      setCropRect(FULL_CROP_RECT);
      setShowCropTools(processed.isExtremeAspect);
      if (recommendedPieces) setTargetPieces(recommendedPieces);
    } catch (err) {
      setUploadError(localizeError(err, 'studio.readImageError'));
    } finally {
      setIngestingLabel(null);
    }
  };

  const handleFileSelected = (file: File | undefined | null) => {
    if (!file) return;
    const err = validateImageFile(file);
    if (err) {
      setUploadError(localizeError(err, 'studio.readImageError'));
      return;
    }
    setSelectedBankItem(null);
    void loadImageSource(file, file.name, undefined, undefined);
  };

  const handleOpenImageBank = (category: ImageBankCategory | 'all' = 'all') => {
    setBankInitialCategory(category);
    setImageBankOpen(true);
  };

  const handleSelectBankTemplate = async (item: ImageBankItem) => {
    setImageBankOpen(false);
    if (createMode === 'ai') {
      setCreateMode('solo');
    }
    setUploadError(null);
    const localizedTitle = item.title[locale];
    setIngestingLabel(t('studio.loadingSample', { title: localizedTitle }));
    try {
      const resp = await fetch(item.imageUrl);
      if (!resp.ok) throw new Error(t('studio.loadSampleError'));
      const blob = await resp.blob();
      setSelectedBankItem(item);
      await loadImageSource(blob, localizedTitle, item.recommendedPieces, item.imageUrl);
    } catch (err) {
      setUploadError(localizeError(err, 'studio.loadSampleError'));
      setIngestingLabel(null);
    }
  };

  const handlePlayDailyFeatured = async (daily: DailyFeaturedWasgijItem) => {
    if (isBusy) return;
    setImageBankOpen(false);
    setUploadError(null);
    const localizedTitle = daily.title[locale];
    setIngestingLabel(t('studio.loadingSample', { title: localizedTitle }));
    try {
      const [clueResp, solResp] = await Promise.all([
        fetch(daily.clueUrl),
        fetch(daily.solutionUrl),
      ]);
      if (!clueResp.ok || !solResp.ok) {
        throw new Error(t('studio.loadSampleError'));
      }
      const [clueBlob, solBlob] = await Promise.all([clueResp.blob(), solResp.blob()]);
      const processed = await ingestImageBlob(solBlob, localizedTitle);
      // Zero-spoiler hygiene: never keep a preview URL of the hidden Wasgij solution
      URL.revokeObjectURL(processed.previewUrl);

      const grid = computeAspectGrid(processed.width, processed.height, daily.recommendedPieces);
      onStartNewPuzzle({
        imageBlob: processed.blob,
        thumbnailBlob: clueBlob,
        title: localizedTitle,
        width: processed.width,
        height: processed.height,
        targetPieceCount: daily.recommendedPieces,
        rows: grid.rows,
        cols: grid.cols,
        rotationEnabled,
        sortingMode,
        edgeDetection,
        initialPlacement: sortingMode === 'manual' ? initialPlacement : 'tray',
        matTheme,
        mode: 'wasgij',
        source: 'daily_featured',
        wasgijMeta: {
          twistType: daily.twistType,
          clueImageBlob: clueBlob,
          boxTagline: daily.boxTagline[locale],
          hintsLeaflet: daily.hintsLeaflet[locale],
          unlockedHintCount: 0,
          solutionRevealed: false,
        },
        aiMeta: {
          modelUsed: 'nano-banana-3',
          resolution: '2K',
          synthIdPresent: true,
        },
      });
    } catch (err) {
      setUploadError(localizeError(err, 'studio.loadSampleError'));
    } finally {
      setIngestingLabel(null);
    }
  };

  const handleSendAiAsSnap = async (blob: Blob, title: string) => {
    setSelectedBankItem(null);
    await loadImageSource(blob, title, undefined, undefined);
    setCreateMode('snap');
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    handleFileSelected(file);
  };

  // Compute effective crop rect (undefined when untouched full image for zero-recompression pass-through)
  const activeCropRect = useMemo(() => {
    if (!ingested || isFullCropRect(cropRect)) return undefined;
    return cropRect;
  }, [ingested, cropRect]);

  const effectiveDims = useMemo(() => {
    if (!ingested) return { width: 1600, height: 1200 };
    if (!activeCropRect) return { width: ingested.width, height: ingested.height };
    return {
      width: Math.max(64, Math.round(ingested.width * activeCropRect.w)),
      height: Math.max(64, Math.round(ingested.height * activeCropRect.h)),
    };
  }, [ingested, activeCropRect]);

  const gridInfo = useMemo(
    () => computeAspectGrid(effectiveDims.width, effectiveDims.height, targetPieces),
    [effectiveDims.width, effectiveDims.height, targetPieces]
  );

  const lowResWarning = useMemo(() => {
    if (!ingested) return null;
    const totalPieces = gridInfo.rows * gridInfo.cols;
    const pxPerPiece = Math.min(
      effectiveDims.width / Math.max(1, gridInfo.cols),
      effectiveDims.height / Math.max(1, gridInfo.rows)
    );
    const longest = Math.max(effectiveDims.width, effectiveDims.height);
    if (totalPieces >= 600 && longest < 1200) {
      return t('studio.lowResLarge', {
        width: effectiveDims.width,
        height: effectiveDims.height,
        totalPieces,
      });
    }
    if (pxPerPiece < 34) {
      return t('studio.lowResPx', {
        px: Math.round(pxPerPiece),
        width: effectiveDims.width,
        height: effectiveDims.height,
      });
    }
    return null;
  }, [ingested, effectiveDims.width, effectiveDims.height, gridInfo.rows, gridInfo.cols, t]);

  const handleLaunch = async () => {
    if (!ingested || !sourceBlob || isBusy) return;

    let finalBlob = ingested.blob;
    let finalThumb = ingested.thumbnailBlob;
    let finalW = ingested.width;
    let finalH = ingested.height;
    let finalSampleUrl = selectedSampleUrl;

    // Apply crop cleanly if user picked a crop framing
    if (activeCropRect) {
      setIngestingLabel(t('studio.croppingPhoto'));
      try {
        const cropped = await ingestImageBlob(sourceBlob, titleDraft || ingested.title, activeCropRect);
        finalBlob = cropped.blob;
        finalThumb = cropped.thumbnailBlob;
        finalW = cropped.width;
        finalH = cropped.height;
        finalSampleUrl = undefined;
        URL.revokeObjectURL(cropped.previewUrl);
      } finally {
        setIngestingLabel(null);
      }
    }

    onStartNewPuzzle({
      imageBlob: finalBlob,
      thumbnailBlob: finalThumb,
      sampleUrl: finalSampleUrl,
      title: titleDraft.trim() || ingested.title,
      width: finalW,
      height: finalH,
      targetPieceCount: targetPieces,
      rows: gridInfo.rows,
      cols: gridInfo.cols,
      rotationEnabled,
      sortingMode,
      edgeDetection,
      initialPlacement: sortingMode === 'manual' ? initialPlacement : 'tray',
      matTheme,
      mode: 'classic',
      source: selectedBankItem ? 'image_bank' : 'local_upload',
      templateMeta: selectedBankItem
        ? {
            templateId: selectedBankItem.id,
            title: selectedBankItem.title[locale],
            category: selectedBankItem.category,
            complexityTier: selectedBankItem.complexityTier,
          }
        : undefined,
    });
  };

  // Prepare cropped photo (debounced 280ms so interactive crop dragging stays 60fps)
  useEffect(() => {
    if (createMode !== 'snap' || !activeCropRect || !sourceBlob || !ingested) {
      setCroppedSnapPhoto(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void ingestImageBlob(sourceBlob, ingested.title, activeCropRect)
        .then((cropped) => {
          URL.revokeObjectURL(cropped.previewUrl);
          if (!cancelled) {
            setCroppedSnapPhoto({
              blob: cropped.blob,
              width: cropped.width,
              height: cropped.height,
            });
          }
        })
        .catch(() => {
          if (!cancelled) setCroppedSnapPhoto(null);
        });
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [createMode, activeCropRect, sourceBlob, ingested]);

  const solvedSnapIds = useMemo(() => new Set(solvedSnaps.map((s) => s.snapId)), [solvedSnaps]);

  const unopenedReceivedSnaps = useMemo(
    () => receivedSnaps.filter((snap) => !solvedSnapIds.has(snap.id)),
    [receivedSnaps, solvedSnapIds]
  );

  const pendingFriendRequestCount = useMemo(() => {
    if (!user) return 0;
    return friendships.filter(
      (f) => f.status === 'pending' && getFriendPeerInfo(f, user.uid).isIncomingRequest
    ).length;
  }, [friendships, user]);

  // Actionable-only badges: never badge Create or Puzzles!
  const inboxBadgeCount = unopenedReceivedSnaps.length;
  const friendsBadgeCount = pendingFriendRequestCount + (pendingInvite ? 1 : 0);

  const selectedFriendName = useMemo(() => {
    if (!selectedFriendUid || !user) return null;
    for (const f of friendships) {
      if (f.status !== 'accepted') continue;
      const peer = getFriendPeerInfo(f, user.uid);
      if (peer.uid === selectedFriendUid) return peer.displayName;
    }
    return null;
  }, [friendships, selectedFriendUid, user]);

  const inProgressPuzzles = useMemo(() => library.filter((e) => !e.completed), [library]);
  const completedPuzzles = useMemo(() => library.filter((e) => e.completed), [library]);

  const handleSelectNavTab = (tab: StudioTab) => {
    if (tab === 'friends' && activeTab === 'friends' && selectedFriendUid) {
      setSelectedFriendUid(null);
      return;
    }
    onTabChange(tab);
  };

  const handleOpenFriendSnapComposer = (friendUid: string) => {
    if (!user) return;
    const found = friendships
      .filter((f) => f.status === 'accepted')
      .map((f) => getFriendPeerInfo(f, user.uid))
      .find((peer) => peer.uid === friendUid);
    setSendSnapBlob(null);
    setDirectFriendTarget(
      found
        ? { uid: found.uid, name: found.displayName, handle: found.handle }
        : { uid: friendUid, name: t('common.friend'), handle: '' }
    );
    setIsReplyModalFlow(false);
    setSendSnapOpen(true);
  };

  const edgeSummaryLabel =
    edgeDetection === 'corners_and_edges'
      ? t('studio.edgesSummaryBoth')
      : edgeDetection === 'edges'
        ? t('studio.edgesSummaryEdges')
        : t('studio.edgesSummaryOff');
  const matSummaryLabel =
    matTheme === 'dark'
      ? t('studio.matSummaryDark')
      : matTheme === 'mid'
        ? t('studio.matSummaryMid')
        : t('studio.matSummaryLight');

  const mobileHeaderTitle =
    activeTab === 'inbox'
      ? t('nav.inbox')
      : activeTab === 'puzzles'
        ? t('nav.puzzles')
        : activeTab === 'friends'
          ? t('nav.friends')
          : null;

  return (
    <div className="studio-page">
      {/* Responsive Top Header: Desktop 4-tab bar / Mobile compact 52px contextual bar */}
      <header className="studio-header">
        {/* Desktop Brand (always visible >= 768px; on mobile shown on Create tab) */}
        <div
          className={`studio-brand${activeTab !== 'create' ? ' hide-mobile-brand' : ''}`}
        >
          <div className="studio-logo-mark" aria-hidden="true">
            <Grid3x3 size={20} />
          </div>
          <div>
            <h1 className="studio-wordmark">Tessera</h1>
            <p className="studio-tagline">{t('meta.tagline')}</p>
          </div>
        </div>

        {/* Mobile Contextual Header Left (< 768px on Inbox, Puzzles, Friends, or Friend Detail) */}
        {activeTab === 'friends' && selectedFriendName ? (
          <div className="mobile-context-left">
            <button
              type="button"
              id="btn-mobile-back-friends"
              className="mobile-back-btn"
              onClick={() => setSelectedFriendUid(null)}
            >
              <ArrowLeft size={18} />
              <span>{t('friends.detailBack')}</span>
            </button>
            <span className="mobile-context-sep" aria-hidden="true">
              /
            </span>
            <h1 className="mobile-context-title is-sub">{selectedFriendName}</h1>
          </div>
        ) : mobileHeaderTitle ? (
          <div className="mobile-context-left">
            <h1 className="mobile-context-title">{mobileHeaderTitle}</h1>
          </div>
        ) : null}

        <div className="studio-header-right">
          {/* Desktop 4-Tab Pill Navigation (>= 768px) */}
          <nav className="studio-nav studio-nav-four" aria-label={t('nav.studioSectionsAria')}>
            <button
              type="button"
              id="tab-create-puzzle"
              className={`studio-nav-btn${activeTab === 'create' ? ' is-active' : ''}`}
              onClick={() => handleSelectNavTab('create')}
            >
              <ImagePlus size={16} />
              <span>{t('nav.create')}</span>
            </button>
            <button
              type="button"
              id="tab-social-inbox"
              className={`studio-nav-btn${activeTab === 'inbox' ? ' is-active' : ''}`}
              onClick={() => handleSelectNavTab('inbox')}
            >
              <Mail size={16} />
              <span>{t('nav.inbox')}</span>
              {inboxBadgeCount > 0 && <span className="nav-count-badge">{inboxBadgeCount}</span>}
            </button>
            <button
              type="button"
              id="tab-my-puzzles"
              className={`studio-nav-btn${activeTab === 'puzzles' ? ' is-active' : ''}`}
              onClick={() => handleSelectNavTab('puzzles')}
            >
              <LayoutGrid size={16} />
              <span>{t('nav.puzzles')}</span>
            </button>
            <button
              type="button"
              id="tab-friends"
              className={`studio-nav-btn${activeTab === 'friends' ? ' is-active' : ''}`}
              onClick={() => handleSelectNavTab('friends')}
            >
              <Users size={16} />
              <span>{t('nav.friends')}</span>
              {friendsBadgeCount > 0 && (
                <span className="nav-count-badge">{friendsBadgeCount}</span>
              )}
            </button>
          </nav>

          {authReady && (
            <ProfileMenu
              user={user}
              profile={profile}
              onProfileUpdated={onProfileUpdated}
              authBusy={authBusy}
              savedCount={library.length}
              variant="studio"
              onOpenAuth={onOpenAuth}
              onSignOut={onSignOut}
            />
          )}
        </div>
      </header>

      {authAlert && (
        <div
          className={`studio-auth-banner${authAlert.tone === 'success' ? ' is-success' : ''}`}
          role={authAlert.tone === 'success' ? 'status' : 'alert'}
        >
          <div className="studio-auth-banner-text">
            {authAlert.tone === 'success' ? <Check size={16} /> : <AlertTriangle size={16} />}
            <span>{authAlert.message}</span>
            {authAlert.needsStandaloneBrowser && (
              <a
                href={authAlert.standaloneUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="auth-browser-link"
              >
                <ExternalLink size={13} />
                <span>{t('studio.openInBrowser')}</span>
              </a>
            )}
          </div>
          <button
            type="button"
            className="auth-banner-close"
            onClick={onDismissAuthAlert}
            aria-label={t('studio.dismissNoticeAria')}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="studio-main">
        {activeTab === 'create' ? (
          <div
            className={`studio-create-stack${createMode === 'solo' && !ingested ? ' is-mobile-bank-first' : ''}`}
          >
            <div className="studio-create-workspace">
              {/* Top 3-Segment Switch: Solo | AI Studio | Snap */}
              <div className="create-mode-switch-wrap">
                <div
                  id="create-mode-switch"
                  className="section-segmented-switch is-three"
                  role="tablist"
                  aria-label={t('studio.modeAria')}
                >
                  <button
                    type="button"
                    id="subtab-create-solo"
                    role="tab"
                    aria-selected={createMode === 'solo'}
                    className={`section-seg-btn${createMode === 'solo' ? ' is-active' : ''}`}
                    onClick={() => setCreateMode('solo')}
                  >
                    <Grid3x3 size={15} />
                    <span>{t('studio.modeSolo')}</span>
                  </button>
                  <button
                    type="button"
                    id="subtab-create-ai"
                    role="tab"
                    aria-selected={createMode === 'ai'}
                    className={`section-seg-btn${createMode === 'ai' ? ' is-active' : ''}`}
                    onClick={() => setCreateMode('ai')}
                  >
                    <Sparkles size={15} />
                    <span>{t('studio.modeAi')}</span>
                  </button>
                  <button
                    type="button"
                    id="subtab-create-snap"
                    role="tab"
                    aria-selected={createMode === 'snap'}
                    className={`section-seg-btn${createMode === 'snap' ? ' is-active' : ''}`}
                    onClick={() => setCreateMode('snap')}
                  >
                    <Send size={15} />
                    <span>{t('studio.modeSnap')}</span>
                  </button>
                </div>
              </div>

              {createMode === 'ai' ? (
                <AiStudioPanel
                  user={user}
                  loadedSoloPhoto={ingested}
                  isBusy={isBusy || Boolean(ingestingLabel)}
                  defaultMatTheme={matTheme}
                  defaultSortingMode={sortingMode}
                  onStartNewPuzzle={onStartNewPuzzle}
                  onSendGeneratedAsSnap={(blob, title) => {
                    void handleSendAiAsSnap(blob, title);
                  }}
                  onPlayDailyFeatured={(daily) => {
                    void handlePlayDailyFeatured(daily);
                  }}
                  onOpenImageBank={() => handleOpenImageBank('all')}
                  onSwitchToPhotoMode={() => setCreateMode('solo')}
                  onOpenAuth={onOpenAuth}
                />
              ) : (
              <div className="studio-create-layout">
              {/* Left Column: Shared Photo Picker + Preview (preserved across Solo <-> Snap) */}
              <section className="studio-photo-column" aria-label={t('studio.choosePhotoAria')}>
                <input
                  ref={fileInputRef}
                  type="file"
                  id="input-photo-upload"
                  className="sr-only"
                  accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
                  onChange={(e) => {
                    handleFileSelected(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={cameraInputRef}
                  type="file"
                  id="input-photo-camera"
                  className="sr-only"
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => {
                    handleFileSelected(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />

                {!ingested ? (
                  <div
                    id="photo-dropzone"
                    className={`upload-dropzone${isDragOver ? ' is-drag-over' : ''}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragOver(true);
                    }}
                    onDragLeave={() => setIsDragOver(false)}
                    onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        fileInputRef.current?.click();
                      }
                    }}
                  >
                    <div className="upload-icon-circle">
                      {createMode === 'snap' ? <Camera size={22} /> : <Upload size={22} />}
                    </div>
                    <h2 className="upload-heading">
                      {createMode === 'snap' ? t('studio.snapDropHeading') : t('studio.dropHeading')}
                    </h2>
                    <p className="upload-sub">
                      {createMode === 'snap' ? t('studio.snapDropSub') : t('studio.dropSub')}
                    </p>
                    <div className="upload-cta-row">
                      <span className="btn-primary-warm upload-cta">{t('studio.choosePhoto')}</span>
                      <button
                        type="button"
                        id="btn-take-camera-photo"
                        className="btn-secondary-soft upload-cta"
                        onClick={(e) => {
                          e.stopPropagation();
                          cameraInputRef.current?.click();
                        }}
                      >
                        <Camera size={15} />
                        <span>{t('studio.takePhoto')}</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      id="btn-dropzone-browse-bank"
                      className="upload-bank-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenImageBank('all');
                      }}
                    >
                      <BookOpen size={15} />
                      <span>{t('bank.dropzoneBrowseBtn')}</span>
                    </button>
                  </div>
                ) : (
                  <div className="photo-preview-card">
                    <PhotoCropStage
                      imageUrl={ingested.previewUrl}
                      imageAlt={titleDraft || ingested.title}
                      sourceWidth={ingested.width}
                      sourceHeight={ingested.height}
                      cropPreset={cropPreset}
                      cropRect={cropRect}
                      isEditing={showCropTools}
                      onCropChange={(nextRect, nextPreset) => {
                        setCropRect(nextRect);
                        if (nextPreset) setCropPreset(nextPreset);
                      }}
                    />

                    <div
                      className={`photo-preview-bar${createMode === 'snap' ? ' is-snap-mode' : ''}`}
                    >
                      {createMode === 'solo' ? (
                        <input
                          type="text"
                          id="input-puzzle-title"
                          className="photo-title-input"
                          value={titleDraft}
                          onChange={(e) => setTitleDraft(e.target.value)}
                          placeholder={t('studio.namePuzzlePlaceholder')}
                          maxLength={48}
                          aria-label={t('studio.puzzleTitleAria')}
                        />
                      ) : (
                        <span className="snap-photo-ready-badge">
                          <Sparkles size={14} />
                          <span>{t('studio.snapPhotoReady')}</span>
                        </span>
                      )}
                      <div className="photo-preview-actions">
                        <button
                          type="button"
                          id="btn-preview-open-bank"
                          className="btn-ghost-sm"
                          onClick={() => handleOpenImageBank('all')}
                          title={t('bank.sheetTitle')}
                        >
                          <BookOpen size={14} />
                          <span>{t('bank.libraryBtn')}</span>
                        </button>
                        <button
                          type="button"
                          id="btn-toggle-crop"
                          className={`btn-ghost-sm${showCropTools ? ' is-active' : ''}${activeCropRect ? ' has-crop' : ''}`}
                          onClick={() => setShowCropTools((v) => !v)}
                          title={t('studio.cropTitle')}
                        >
                          <Crop size={14} />
                          <span>{showCropTools ? t('common.done') : t('studio.crop')}</span>
                        </button>
                        <button
                          type="button"
                          className="btn-ghost-sm"
                          onClick={() => fileInputRef.current?.click()}
                        >
                          <Upload size={14} />
                          <span>{t('common.change')}</span>
                        </button>
                      </div>
                    </div>

                    {showCropTools && (
                      <PhotoCropToolbar
                        sourceWidth={ingested.width}
                        sourceHeight={ingested.height}
                        isExtremeAspect={ingested.isExtremeAspect}
                        cropPreset={cropPreset}
                        cropRect={cropRect}
                        onPresetChange={(nextPreset, nextRect) => {
                          setCropPreset(nextPreset);
                          setCropRect(nextRect);
                        }}
                        onCropChange={(nextRect, nextPreset) => {
                          setCropRect(nextRect);
                          if (nextPreset) setCropPreset(nextPreset);
                        }}
                      />
                    )}
                  </div>
                )}

                {uploadError && (
                  <div className="studio-alert is-error" role="alert">
                    <AlertTriangle size={16} />
                    <span>{uploadError}</span>
                  </div>
                )}
              </section>

              {/* Right Column: Solo Puzzle Setup OR Inline Mystery Snap Composer */}
              <section
                className="studio-config-column"
                aria-label={createMode === 'snap' ? t('sendSnap.dialogAria') : t('studio.setupAria')}
              >
                {createMode === 'solo' ? (
                  <div className="config-panel">
                    <div className="config-header">
                      <Sliders size={17} />
                      <h2>{t('studio.setupTitle')}</h2>
                    </div>

                    {/* 1. Piece Count (6 to 800) with exact aspect-matched grid readout */}
                    <div className="config-group">
                      <div className="config-label-row">
                        <label htmlFor="slider-piece-count" className="config-label">
                          {t('studio.pieceCount')}
                        </label>
                        <span id="grid-dimensions-readout" className="grid-readout mono-num">
                          {t('studio.pieceCountReadout', {
                            count: gridInfo.actualCount,
                            cols: gridInfo.cols,
                            rows: gridInfo.rows,
                          })}
                        </span>
                      </div>

                      <div className="preset-row">
                        {PIECE_PRESETS.map((n) => (
                          <button
                            key={n}
                            type="button"
                            id={`btn-pieces-${n}`}
                            className={`preset-chip mono-num${targetPieces === n ? ' is-active' : ''}`}
                            onClick={() => setTargetPieces(n)}
                          >
                            {n}
                          </button>
                        ))}
                      </div>

                      <input
                        id="slider-piece-count"
                        type="range"
                        min={6}
                        max={800}
                        step={2}
                        value={targetPieces}
                        onChange={(e) => setTargetPieces(Number(e.target.value))}
                        className="warm-slider"
                        aria-label={t('studio.pieceSliderAria')}
                      />

                      {lowResWarning && (
                        <div className="studio-alert is-warn" role="status">
                          <AlertTriangle size={15} />
                          <span>{lowResWarning}</span>
                        </div>
                      )}
                    </div>

                    {/* 2. Piece Orientation */}
                    <div className="config-group">
                      <span className="config-label">
                        <RotateCw size={14} /> {t('studio.rotation')}
                      </span>
                      <div className="segmented-two">
                        <button
                          type="button"
                          id="btn-rotation-off"
                          className={`seg-btn${!rotationEnabled ? ' is-active' : ''}`}
                          onClick={() => setRotationEnabled(false)}
                        >
                          <strong>{t('common.upright')}</strong>
                          <span>{t('studio.rotationOffSub')}</span>
                        </button>
                        <button
                          type="button"
                          id="btn-rotation-on"
                          className={`seg-btn${rotationEnabled ? ' is-active' : ''}`}
                          onClick={() => setRotationEnabled(true)}
                        >
                          <strong>{t('common.turns90')}</strong>
                          <span>{t('studio.rotationOnSub')}</span>
                        </button>
                      </div>
                    </div>

                    {/* 3. Modular Sorting Mode */}
                    <div className="config-group">
                      <span className="config-label">
                        <Sparkles size={14} /> {t('studio.trays')}
                      </span>
                      <div className="segmented-two">
                        <button
                          type="button"
                          id="btn-sort-auto"
                          className={`seg-btn${sortingMode === 'auto' ? ' is-active' : ''}`}
                          onClick={() => setSortingMode('auto')}
                        >
                          <strong>{t('studio.autoSort')}</strong>
                          <span>{t('studio.autoSortSub')}</span>
                        </button>
                        <button
                          type="button"
                          id="btn-sort-manual"
                          className={`seg-btn${sortingMode === 'manual' ? ' is-active' : ''}`}
                          onClick={() => setSortingMode('manual')}
                        >
                          <strong>{t('studio.manual')}</strong>
                          <span>{t('studio.manualSub')}</span>
                        </button>
                      </div>

                      {sortingMode === 'manual' && (
                        <div className="sub-option-row">
                          <span className="sub-option-label">{t('studio.startPiecesIn')}</span>
                          <div className="inline-pills">
                            <button
                              type="button"
                              className={`preset-chip${initialPlacement === 'tray' ? ' is-active' : ''}`}
                              onClick={() => setInitialPlacement('tray')}
                            >
                              {t('studio.unsortedTray')}
                            </button>
                            <button
                              type="button"
                              className={`preset-chip${initialPlacement === 'board_perimeter' ? ' is-active' : ''}`}
                              onClick={() => setInitialPlacement('board_perimeter')}
                            >
                              {t('studio.aroundBoard')}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 4. Progressive Disclosure: Edge/Corner Sorting & Table Mat */}
                    <div className="disclosure-block">
                      <button
                        type="button"
                        id="btn-more-table-options"
                        className="disclosure-trigger"
                        aria-expanded={showMoreOptions}
                        onClick={() => setShowMoreOptions((v) => !v)}
                      >
                        <span className="disclosure-title">{t('studio.moreOptions')}</span>
                        <span className="disclosure-summary">
                          {edgeSummaryLabel} · {matSummaryLabel}
                          {showMoreOptions ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                        </span>
                      </button>

                      {showMoreOptions && (
                        <div className="disclosure-content">
                          <div className="config-group">
                            <span className="config-label">
                              <Frame size={14} /> {t('studio.edgesCorners')}
                            </span>
                            <div className="segmented-three">
                              <button
                                type="button"
                                id="btn-edge-off"
                                className={`seg-btn${edgeDetection === 'off' ? ' is-active' : ''}`}
                                onClick={() => setEdgeDetection('off')}
                              >
                                <strong>{t('studio.edgesOff')}</strong>
                                <span>{t('studio.edgesOffSub')}</span>
                              </button>
                              <button
                                type="button"
                                id="btn-edge-edges"
                                className={`seg-btn${edgeDetection === 'edges' ? ' is-active' : ''}`}
                                onClick={() => setEdgeDetection('edges')}
                              >
                                <strong>{t('studio.edgesOnly')}</strong>
                                <span>{t('studio.edgesOnlySub')}</span>
                              </button>
                              <button
                                type="button"
                                id="btn-edge-corners"
                                className={`seg-btn${edgeDetection === 'corners_and_edges' ? ' is-active' : ''}`}
                                onClick={() => setEdgeDetection('corners_and_edges')}
                              >
                                <strong>{t('studio.edgesAndCorners')}</strong>
                                <span>{t('studio.edgesAndCornersSub')}</span>
                              </button>
                            </div>
                          </div>

                          <div className="config-group">
                            <span className="config-label">
                              <Layers size={14} /> {t('studio.tableMat')}
                            </span>
                            <div className="mat-choice-row">
                              {(
                                [
                                  { id: 'dark', label: t('studio.matDark') },
                                  { id: 'mid', label: t('studio.matMid') },
                                  { id: 'light', label: t('studio.matLight') },
                                ] as const
                              ).map((m) => (
                                <button
                                  key={m.id}
                                  type="button"
                                  className={`mat-choice-btn${matTheme === m.id ? ' is-active' : ''}`}
                                  onClick={() => setMatTheme(m.id)}
                                >
                                  <span className={`mat-dot mat-swatch-${m.id}`} />
                                  <span>{m.label}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      id="btn-start-puzzle"
                      className="btn-start-puzzle"
                      disabled={!ingested || isBusy || Boolean(ingestingLabel)}
                      onClick={() => void handleLaunch()}
                    >
                      <Play size={18} />
                      <span>
                        {ingested
                          ? t('studio.startPuzzleBtn', { count: gridInfo.actualCount })
                          : t('studio.choosePhotoToStart')}
                      </span>
                    </button>
                  </div>
                ) : !user ? (
                  <div id="snap-inline-guest-card" className="config-panel snap-guest-inline-card">
                    <div className="config-header">
                      <Send size={17} />
                      <h2>{t('sendSnap.inlineHeaderTitle')}</h2>
                    </div>
                    <div className="snap-guest-inline-body">
                      <div className="snap-guest-inline-icon" aria-hidden="true">
                        <Sparkles size={24} />
                      </div>
                      <h3>{t('studio.snapGuestHeading')}</h3>
                      <p>{t('studio.snapGuestCopy')}</p>
                      <button
                        type="button"
                        id="btn-inline-snap-signin"
                        className="btn-start-puzzle"
                        disabled={authBusy}
                        onClick={() => onOpenAuth('signup')}
                      >
                        <LogIn size={17} />
                        <span>{t('studio.snapGuestBtn')}</span>
                      </button>
                    </div>
                  </div>
                ) : !profile ? (
                  <div className="config-panel snap-guest-inline-card">
                    <div className="config-header">
                      <Send size={17} />
                      <h2>{t('sendSnap.inlineHeaderTitle')}</h2>
                    </div>
                    <p className="snap-inline-loading">{t('common.loading')}</p>
                  </div>
                ) : (
                  <SendSnapModal
                    variant="inline"
                    isOpen={!sendSnapOpen}
                    user={user}
                    senderProfile={profile}
                    imageBlob={
                      activeCropRect ? croppedSnapPhoto?.blob ?? null : ingested?.blob ?? null
                    }
                    imageWidth={
                      activeCropRect
                        ? croppedSnapPhoto?.width ?? effectiveDims.width
                        : ingested?.width ?? 1200
                    }
                    imageHeight={
                      activeCropRect
                        ? croppedSnapPhoto?.height ?? effectiveDims.height
                        : ingested?.height ?? 900
                    }
                    previewUrl={ingested?.previewUrl ?? null}
                    friendships={friendships}
                    onProfileUpdated={onProfileUpdated}
                    onClose={() => {}}
                    onOpenFriendsTab={() => onTabChange('friends')}
                    onOpenInboxTab={() => onTabChange('inbox')}
                  />
                )}
              </section>
              </div>
              )}
            </div>

            {/* Free Puzzle Library Shelf + Daily Featured Wasgij (Solo mode) */}
            {createMode === 'solo' && (
              <ImageBankShelf
                selectedItemId={selectedBankItem?.id ?? null}
                onSelectTemplate={(item) => {
                  void handleSelectBankTemplate(item);
                }}
                onPlayDailyFeatured={(daily) => {
                  void handlePlayDailyFeatured(daily);
                }}
                onOpenSheet={(cat) => handleOpenImageBank(cat)}
              />
            )}
          </div>
        ) : activeTab === 'inbox' ? (
          <SocialInboxView
            user={user}
            profile={profile}
            receivedSnaps={unopenedReceivedSnaps}
            sentSnaps={sentSnaps}
            solvedSnapsCount={solvedSnaps.length}
            onOpenSnap={onOpenSnap}
            onGoToCreate={() => {
              setCreateMode('snap');
              onTabChange('create');
            }}
            onGoToSolvedSnaps={() => {
              setPuzzlesFilter('snaps');
              onTabChange('puzzles');
            }}
            onOpenAuth={onOpenAuth}
          />
        ) : activeTab === 'friends' ? (
          <FriendsView
            user={user}
            profile={profile}
            friendships={friendships}
            receivedSnaps={unopenedReceivedSnaps}
            sentSnaps={sentSnaps}
            solvedSnaps={solvedSnaps}
            pendingInvite={pendingInvite}
            pendingInviteBusy={pendingInviteBusy}
            selectedFriendUid={selectedFriendUid}
            onSelectFriendUid={setSelectedFriendUid}
            onAcceptPendingInvite={onAcceptPendingInvite}
            onDeclinePendingInvite={onDeclinePendingInvite}
            onProfileUpdated={onProfileUpdated}
            onOpenSnap={onOpenSnap}
            onComposeSnapToFriend={handleOpenFriendSnapComposer}
            onOpenAuth={onOpenAuth}
          />
        ) : (
          /* Unified Puzzles Archive: In Progress | Completed | Solved Snaps */
          <section className="library-section" aria-label={t('library.aria')}>
            {user && (
              <div className="library-header">
                <div>
                  <h2 className="hide-mobile-heading">{t('puzzles.title')}</h2>
                  <p>
                    {puzzlesFilter === 'snaps'
                      ? t('puzzles.snapsSub')
                      : t('library.subSignedIn')}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn-primary-warm hide-mobile-create-btn"
                  onClick={() => {
                    setCreateMode('solo');
                    onTabChange('create');
                  }}
                >
                  <ImagePlus size={16} />
                  <span>{t('library.createNew')}</span>
                </button>
              </div>
            )}

            {user && (
              <div
                className="puzzles-filter-bar"
                role="tablist"
                aria-label={t('puzzles.filterAria')}
              >
                <button
                  type="button"
                  id="filter-puzzles-wip"
                  role="tab"
                  aria-selected={puzzlesFilter === 'in_progress'}
                  className={`puzzles-filter-chip${puzzlesFilter === 'in_progress' ? ' is-active' : ''}`}
                  onClick={() => setPuzzlesFilter('in_progress')}
                >
                  <span>{t('puzzles.filterInProgress')}</span>
                  {inProgressPuzzles.length > 0 && (
                    <span className="puzzles-chip-count mono-num">{inProgressPuzzles.length}</span>
                  )}
                </button>
                <button
                  type="button"
                  id="filter-puzzles-completed"
                  role="tab"
                  aria-selected={puzzlesFilter === 'completed'}
                  className={`puzzles-filter-chip${puzzlesFilter === 'completed' ? ' is-active' : ''}`}
                  onClick={() => setPuzzlesFilter('completed')}
                >
                  <span>{t('puzzles.filterCompleted')}</span>
                  {completedPuzzles.length > 0 && (
                    <span className="puzzles-chip-count mono-num">{completedPuzzles.length}</span>
                  )}
                </button>
                <button
                  type="button"
                  id="filter-puzzles-snaps"
                  role="tab"
                  aria-selected={puzzlesFilter === 'snaps'}
                  className={`puzzles-filter-chip${puzzlesFilter === 'snaps' ? ' is-active' : ''}`}
                  onClick={() => setPuzzlesFilter('snaps')}
                >
                  <span>{t('puzzles.filterSnaps')}</span>
                  {solvedSnaps.length > 0 && (
                    <span className="puzzles-chip-count mono-num">{solvedSnaps.length}</span>
                  )}
                </button>
              </div>
            )}

            {!user ? (
              <div className="library-empty">
                <FolderOpen size={30} />
                <h3>{t('library.guestHeading')}</h3>
                <p>{t('library.guestSub')}</p>
                <div className="library-auth-actions">
                  <button
                    type="button"
                    id="btn-library-signup"
                    className="btn-primary-warm"
                    onClick={() => onOpenAuth('signup')}
                    disabled={authBusy}
                  >
                    <UserPlus size={16} />
                    <span>{t('profile.signUp')}</span>
                  </button>
                  <button
                    type="button"
                    id="btn-library-login"
                    className="btn-secondary-warm"
                    onClick={() => onOpenAuth('login')}
                    disabled={authBusy}
                  >
                    <LogIn size={16} />
                    <span>{t('profile.logIn')}</span>
                  </button>
                </div>
              </div>
            ) : puzzlesFilter === 'snaps' ? (
              solvedSnaps.length === 0 ? (
                <div className="library-empty">
                  <Sparkles size={30} />
                  <h3>{t('puzzles.snapsEmptyHeading')}</h3>
                  <p>{t('puzzles.snapsEmptySub')}</p>
                  <button
                    type="button"
                    className="btn-primary-warm"
                    onClick={() => onTabChange('inbox')}
                  >
                    {t('nav.inbox')}
                  </button>
                </div>
              ) : (
                <div className="library-grid">
                  {solvedSnaps.map((rec) => (
                    <article key={rec.snapId} className="library-card is-solved-snap">
                      <div className="library-card-media">
                        {rec.thumbnailDataUrl ? (
                          <img src={rec.thumbnailDataUrl} alt={rec.senderName} />
                        ) : (
                          <div className="solved-snap-placeholder">
                            <Sparkles size={26} />
                          </div>
                        )}
                        <span className="library-status-pill is-done">
                          {rec.reactionEmoji ? `${rec.reactionEmoji} ` : ''}
                          {t('library.completed')}
                        </span>
                      </div>
                      <div className="library-card-body">
                        <span className="solved-snap-eyebrow">
                          {t('puzzles.fromSender', { name: rec.senderName })}
                        </span>
                        <h3>{rec.teaserHint || t('app.mysteryTitle', { name: rec.senderName })}</h3>
                        {rec.secretCaption && (
                          <p className="solved-snap-caption">“{rec.secretCaption}”</p>
                        )}
                        <div className="library-card-meta mono-num">
                          <span>
                            {rec.pieceCount} {t('common.pcsShort')}
                          </span>
                          <span>·</span>
                          <span className="inline-icon-meta">
                            <Clock size={12} /> {formatDuration(rec.elapsedSeconds)}
                          </span>
                        </div>
                        <div className="library-card-actions">
                          <button
                            type="button"
                            className="btn-primary-warm btn-resume"
                            onClick={() => {
                              setSendSnapBlob(null);
                              setDirectFriendTarget({
                                uid: rec.senderId,
                                name: rec.senderName,
                                handle: rec.senderHandle,
                              });
                              setIsReplyModalFlow(true);
                              setSendSnapOpen(true);
                            }}
                          >
                            <Send size={14} />
                            <span>{t('completion.sendOneBack')}</span>
                          </button>
                          <button
                            type="button"
                            className="btn-icon-danger"
                            onClick={() => onDeleteSolvedSnap(rec.snapId)}
                            title={t('common.delete')}
                            aria-label={t('puzzles.deleteSolvedAria', { name: rec.senderName })}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )
            ) : (
              (() => {
                const visibleList =
                  puzzlesFilter === 'completed' ? completedPuzzles : inProgressPuzzles;
                if (visibleList.length === 0) {
                  return (
                    <div className="library-empty">
                      <FolderOpen size={30} />
                      <h3>
                        {puzzlesFilter === 'completed'
                          ? t('puzzles.completedEmptyHeading')
                          : t('puzzles.inProgressEmptyHeading')}
                      </h3>
                      <p>
                        {puzzlesFilter === 'completed'
                          ? t('puzzles.completedEmptySub')
                          : t('puzzles.inProgressEmptySub')}
                      </p>
                      <button
                        type="button"
                        className="btn-primary-warm"
                        onClick={() => {
                          setCreateMode('solo');
                          onTabChange('create');
                        }}
                      >
                        {t('library.startFirstBtn')}
                      </button>
                    </div>
                  );
                }
                return (
                  <div className="library-grid">
                    {visibleList.map((entry) => (
                      <article key={entry.id} className="library-card">
                        <div className="library-card-media">
                          {entry.thumbnailUrl && (
                            <img src={entry.thumbnailUrl} alt={entry.title} />
                          )}
                          <span className={`library-status-pill${entry.completed ? ' is-done' : ''}`}>
                            {entry.completed ? t('library.completed') : `${entry.progressPercent}%`}
                          </span>
                        </div>
                        <div className="library-card-body">
                          <h3>{entry.title}</h3>
                          <div className="library-card-meta mono-num">
                            <span>
                              {entry.totalPieces} {t('common.pcsShort')} ({entry.cols}×{entry.rows})
                            </span>
                            <span>·</span>
                            <span className="inline-icon-meta">
                              <Clock size={12} /> {formatDuration(entry.elapsedSeconds)}
                            </span>
                          </div>
                          <div className="library-progress-track" aria-hidden="true">
                            <div
                              className="library-progress-fill"
                              style={{ width: `${entry.progressPercent}%` }}
                            />
                          </div>
                          <div className="library-card-actions">
                            <button
                              type="button"
                              className="btn-primary-warm btn-resume"
                              onClick={() => onResumePuzzle(entry.id)}
                            >
                              <Play size={14} />
                              <span>{entry.completed ? t('library.view') : t('library.resume')}</span>
                            </button>
                            <button
                              type="button"
                              className="btn-icon-danger"
                              onClick={() => onDeletePuzzle(entry.id)}
                              title={t('library.deleteTitle')}
                              aria-label={t('library.deleteAria', { title: entry.title })}
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </div>
                      </article>
                    ))}
                  </div>
                );
              })()
            )}
          </section>
        )}
      </main>

      {/* Mobile Sticky 4-Tab Bottom Navigation (< 768px only) */}
      <nav
        className="mobile-bottom-nav"
        id="mobile-bottom-nav"
        aria-label={t('nav.studioSectionsAria')}
      >
        <button
          type="button"
          id="mob-tab-create"
          className={`mobile-nav-item${activeTab === 'create' ? ' is-active' : ''}`}
          onClick={() => handleSelectNavTab('create')}
        >
          <span className="mobile-nav-icon-wrap">
            <ImagePlus size={20} />
          </span>
          <span className="mobile-nav-label">{t('nav.create')}</span>
        </button>

        <button
          type="button"
          id="mob-tab-inbox"
          className={`mobile-nav-item${activeTab === 'inbox' ? ' is-active' : ''}`}
          onClick={() => handleSelectNavTab('inbox')}
        >
          <span className="mobile-nav-icon-wrap">
            <Mail size={20} />
            {inboxBadgeCount > 0 && (
              <span className="mobile-nav-badge mono-num">
                {inboxBadgeCount > 9 ? '9+' : inboxBadgeCount}
              </span>
            )}
          </span>
          <span className="mobile-nav-label">{t('nav.inbox')}</span>
        </button>

        <button
          type="button"
          id="mob-tab-puzzles"
          className={`mobile-nav-item${activeTab === 'puzzles' ? ' is-active' : ''}`}
          onClick={() => handleSelectNavTab('puzzles')}
        >
          <span className="mobile-nav-icon-wrap">
            <LayoutGrid size={20} />
          </span>
          <span className="mobile-nav-label">{t('nav.puzzles')}</span>
        </button>

        <button
          type="button"
          id="mob-tab-friends"
          className={`mobile-nav-item${activeTab === 'friends' ? ' is-active' : ''}`}
          onClick={() => handleSelectNavTab('friends')}
        >
          <span className="mobile-nav-icon-wrap">
            <Users size={20} />
            {friendsBadgeCount > 0 && (
              <span className="mobile-nav-badge mono-num">
                {friendsBadgeCount > 9 ? '9+' : friendsBadgeCount}
              </span>
            )}
          </span>
          <span className="mobile-nav-label">{t('nav.friends')}</span>
        </button>
      </nav>

      {/* Send Mystery Snap Modal (direct Reply / Friend Snap flows) */}
      <SendSnapModal
        isOpen={sendSnapOpen}
        user={user}
        senderProfile={profile}
        imageBlob={sendSnapBlob}
        imageWidth={1200}
        imageHeight={900}
        previewUrl={sendSnapBlob ? ingested?.previewUrl ?? null : null}
        friendships={friendships}
        replyTarget={directFriendTarget}
        isReplyFlow={isReplyModalFlow}
        initialPieceCount={sendSnapBlob ? targetPieces : undefined}
        initialRotationEnabled={sendSnapBlob ? rotationEnabled : undefined}
        onProfileUpdated={onProfileUpdated}
        onClose={() => {
          setSendSnapOpen(false);
          setDirectFriendTarget(null);
          setIsReplyModalFlow(false);
          onClearReplyTarget?.();
        }}
        onOpenFriendsTab={() => onTabChange('friends')}
        onOpenInboxTab={() => {
          setSendSnapOpen(false);
          setDirectFriendTarget(null);
          setIsReplyModalFlow(false);
          onClearReplyTarget?.();
          onTabChange('inbox');
        }}
      />

      {/* Reusable 32-Puzzle Image Bank Bottom Sheet / Modal */}
      <ImageBankSheet
        isOpen={imageBankOpen}
        initialCategory={bankInitialCategory}
        selectedItemId={selectedBankItem?.id ?? null}
        onSelectTemplate={(item) => {
          void handleSelectBankTemplate(item);
        }}
        onPlayDailyFeatured={(daily) => {
          void handlePlayDailyFeatured(daily);
        }}
        onClose={() => setImageBankOpen(false)}
      />

      {/* Non-blocking Web Worker Slicing / Loading Overlay */}
      {(isBusy || ingestingLabel) && (
        <div className="slicing-overlay" role="status" aria-live="polite">
          <div className="slicing-card">
            <div className="slicing-spinner" aria-hidden="true" />
            <h3>{progressInfo ? progressInfo.message : ingestingLabel}</h3>
            {progressInfo && (
              <>
                <div className="slicing-bar-track">
                  <div
                    className="slicing-bar-fill"
                    style={{ width: `${Math.max(6, progressInfo.percent)}%` }}
                  />
                </div>
                <span className="slicing-pct mono-num">{progressInfo.percent}%</span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
