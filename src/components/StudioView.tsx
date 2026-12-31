import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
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
  X,
} from 'lucide-react';
import { useI18n, type TranslationKey } from '../i18n/I18nContext';
import type {
  CropRect,
  EdgeDetectionMode,
  InitialPlacementMode,
  MatTheme,
  PuzzleLibraryEntry,
  SortingMode,
} from '../types/puzzle';
import type {
  FriendshipRecord,
  MysterySnapDoc,
  PendingFriendInvite,
  PublicUserProfile,
  SnapReplyTarget,
} from '../types/social';
import { computeAspectGrid } from '../engine/grid';
import {
  CURATED_SAMPLES,
  ingestImageBlob,
  validateImageFile,
  type CuratedSample,
  type IngestedImage,
} from '../engine/imageIngestion';
import { getFriendPeerInfo } from '../storage/friends';
import { formatDuration } from './CompletionModal';
import type { AuthAlertState, AuthScreenMode } from './AuthScreen';
import { ProfileMenu } from './ProfileMenu';
import { SendSnapModal } from './SendSnapModal';
import { SocialInboxView } from './SocialInboxView';

const PIECE_PRESETS = [9, 12, 24, 50, 100, 200];

const SAMPLE_I18N_KEYS: Record<string, { title: TranslationKey; subtitle: TranslationKey }> = {
  'alpine-village': {
    title: 'sample.alpine-village.title',
    subtitle: 'sample.alpine-village.subtitle',
  },
  'botanical-conservatory': {
    title: 'sample.botanical-conservatory.title',
    subtitle: 'sample.botanical-conservatory.subtitle',
  },
  'harbor-sunset': {
    title: 'sample.harbor-sunset.title',
    subtitle: 'sample.harbor-sunset.subtitle',
  },
};

type CropPreset = 'original' | '4:3' | '3:2' | '1:1' | '16:9';

function computeCropForAspect(srcW: number, srcH: number, preset: CropPreset): CropRect | undefined {
  if (preset === 'original') return undefined;
  const targetRatio =
    preset === '4:3' ? 4 / 3 : preset === '3:2' ? 3 / 2 : preset === '1:1' ? 1 : 16 / 9;
  const srcRatio = srcW / Math.max(1, srcH);

  if (Math.abs(srcRatio - targetRatio) < 0.02) return undefined;
  if (srcRatio > targetRatio) {
    // Wider than target: crop left/right symmetrically
    const w = targetRatio / srcRatio;
    return { x: (1 - w) / 2, y: 0, w, h: 1 };
  } else {
    // Taller than target: crop top/bottom symmetrically
    const h = srcRatio / targetRatio;
    return { x: 0, y: (1 - h) / 2, w: 1, h };
  }
}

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
  pendingInvite?: PendingFriendInvite | null;
  pendingInviteBusy?: boolean;
  onAcceptPendingInvite?: () => void;
  onDeclinePendingInvite?: () => void;
  replyTarget?: SnapReplyTarget | null;
  onClearReplyTarget?: () => void;
  initialTab?: 'create' | 'inbox' | 'library';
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
  pendingInvite,
  pendingInviteBusy = false,
  onAcceptPendingInvite,
  onDeclinePendingInvite,
  replyTarget,
  onClearReplyTarget,
  initialTab = 'create',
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
}: StudioViewProps) {
  const { t, localizeError } = useI18n();
  const [activeTab, setActiveTab] = useState<'create' | 'inbox' | 'library'>(initialTab);
  const [isDragOver, setIsDragOver] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [ingestingLabel, setIngestingLabel] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Selected source image state
  const [sourceBlob, setSourceBlob] = useState<Blob | null>(null);
  const [selectedSampleUrl, setSelectedSampleUrl] = useState<string | undefined>(undefined);
  const [ingested, setIngested] = useState<IngestedImage | null>(null);
  const [titleDraft, setTitleDraft] = useState('');

  // Optional crop preview for extreme aspect ratios or custom framing
  const [showCropTools, setShowCropTools] = useState(false);
  const [cropPreset, setCropPreset] = useState<CropPreset>('original');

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

  // Send Mystery Snap modal state (supports Studio photo OR direct Reply / Friend Snap flow)
  const [sendSnapOpen, setSendSnapOpen] = useState(false);
  const [sendSnapBlob, setSendSnapBlob] = useState<Blob | null>(null);
  const [sendSnapDims, setSendSnapDims] = useState<{ width: number; height: number }>({
    width: 1200,
    height: 900,
  });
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
    void loadImageSource(file, file.name, undefined, undefined);
  };

  const getSampleTitle = (sample: CuratedSample) => {
    const keys = SAMPLE_I18N_KEYS[sample.id];
    return keys ? t(keys.title) : sample.title;
  };

  const getSampleSubtitle = (sample: CuratedSample) => {
    const keys = SAMPLE_I18N_KEYS[sample.id];
    return keys ? t(keys.subtitle) : sample.subtitle;
  };

  const handleSelectSample = async (sample: CuratedSample) => {
    setUploadError(null);
    const localizedTitle = getSampleTitle(sample);
    setIngestingLabel(t('studio.loadingSample', { title: localizedTitle }));
    try {
      const resp = await fetch(sample.url);
      if (!resp.ok) throw new Error(t('studio.loadSampleError'));
      const blob = await resp.blob();
      await loadImageSource(blob, localizedTitle, sample.recommendedPieces, sample.url);
    } catch (err) {
      setUploadError(localizeError(err, 'studio.loadSampleError'));
      setIngestingLabel(null);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    handleFileSelected(file);
  };

  // Compute effective dimensions when a crop preset is active
  const activeCropRect = useMemo(() => {
    if (!ingested) return undefined;
    return computeCropForAspect(ingested.width, ingested.height, cropPreset);
  }, [ingested, cropPreset]);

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
    });
  };

  const handlePrepareSendSnap = async () => {
    if (!user) {
      onOpenAuth('signup');
      return;
    }
    if (!ingested || !sourceBlob) return;

    let finalBlob = ingested.blob;
    let finalW = ingested.width;
    let finalH = ingested.height;

    if (activeCropRect) {
      setIngestingLabel(t('studio.preparingPhoto'));
      try {
        const cropped = await ingestImageBlob(sourceBlob, titleDraft || ingested.title, activeCropRect);
        finalBlob = cropped.blob;
        finalW = cropped.width;
        finalH = cropped.height;
        URL.revokeObjectURL(cropped.previewUrl);
      } finally {
        setIngestingLabel(null);
      }
    }

    setSendSnapBlob(finalBlob);
    setSendSnapDims({ width: finalW, height: finalH });
    setSendSnapOpen(true);
  };

  const pendingFriendRequestCount = useMemo(() => {
    if (!user) return 0;
    return friendships.filter(
      (f) => f.status === 'pending' && getFriendPeerInfo(f, user.uid).isIncomingRequest
    ).length;
  }, [friendships, user]);

  const inboxBadgeCount =
    receivedSnaps.length + pendingFriendRequestCount + (pendingInvite ? 1 : 0);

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

  return (
    <div className="studio-page">
      {/* Top Editorial Header */}
      <header className="studio-header">
        <div className="studio-brand">
          <div className="studio-logo-mark" aria-hidden="true">
            <Grid3x3 size={20} />
          </div>
          <div>
            <h1 className="studio-wordmark">Tessera</h1>
            <p className="studio-tagline">{t('meta.tagline')}</p>
          </div>
        </div>

        <div className="studio-header-right">
          <nav className="studio-nav studio-nav-three" aria-label={t('nav.studioSectionsAria')}>
            <button
              type="button"
              id="tab-create-puzzle"
              className={`studio-nav-btn${activeTab === 'create' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('create')}
            >
              <ImagePlus size={16} />
              <span>{t('nav.create')}</span>
            </button>
            <button
              type="button"
              id="tab-social-inbox"
              className={`studio-nav-btn${activeTab === 'inbox' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('inbox')}
            >
              <Mail size={16} />
              <span>{t('nav.inbox')}</span>
              {inboxBadgeCount > 0 && <span className="nav-count-badge">{inboxBadgeCount}</span>}
            </button>
            <button
              type="button"
              id="tab-my-puzzles"
              className={`studio-nav-btn${activeTab === 'library' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('library')}
            >
              <FolderOpen size={16} />
              <span>{t('nav.saved')}</span>
              {library.length > 0 && <span className="nav-count-badge">{library.length}</span>}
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
              onOpenLibrary={user ? () => setActiveTab('library') : undefined}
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
          <div className="studio-create-stack">
            <div className="studio-create-layout">
            {/* Left Column: Photo Picker + Preview */}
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
                    <Upload size={22} />
                  </div>
                  <h2 className="upload-heading">{t('studio.dropHeading')}</h2>
                  <p className="upload-sub">{t('studio.dropSub')}</p>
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
                    className="upload-sample-link"
                    onClick={(e) => {
                      e.stopPropagation();
                      document
                        .getElementById('sample-gallery-section')
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                  >
                    {t('studio.trySampleLink')}
                  </button>
                </div>
              ) : (
                <div className="photo-preview-card">
                  <div className="photo-preview-stage">
                    <div className="photo-crop-frame">
                      <img
                        src={ingested.previewUrl}
                        alt={titleDraft || ingested.title}
                        className="photo-preview-img"
                      />
                      {/* Visual Crop Mask Overlay when cropping */}
                      {activeCropRect && (
                        <div
                          className="crop-preview-box"
                          style={{
                            left: `${activeCropRect.x * 100}%`,
                            top: `${activeCropRect.y * 100}%`,
                            width: `${activeCropRect.w * 100}%`,
                            height: `${activeCropRect.h * 100}%`,
                          }}
                        />
                      )}
                    </div>
                  </div>

                  <div className="photo-preview-bar">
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
                    <div className="photo-preview-actions">
                      <button
                        type="button"
                        className={`btn-ghost-sm${showCropTools ? ' is-active' : ''}`}
                        onClick={() => setShowCropTools((v) => !v)}
                        title={t('studio.cropTitle')}
                      >
                        <Crop size={14} />
                        <span>{t('studio.crop')}</span>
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
                    <div className="crop-toolbar">
                      <div className="crop-toolbar-label">
                        <Crop size={14} />
                        <span>
                          {ingested.isExtremeAspect
                            ? t('studio.cropExtremeHint')
                            : t('studio.cropLabel')}
                        </span>
                      </div>
                      <div className="crop-preset-row">
                        {(['original', '4:3', '3:2', '1:1', '16:9'] as CropPreset[]).map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            className={`preset-chip${cropPreset === preset ? ' is-active' : ''}`}
                            onClick={() => setCropPreset(preset)}
                          >
                            {preset === 'original' ? t('studio.cropOriginal') : preset}
                          </button>
                        ))}
                      </div>
                    </div>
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

            {/* Right Column: Primary Puzzle Choices + Progressive Disclosure for Advanced Options */}
            <section className="studio-config-column" aria-label={t('studio.setupAria')}>
              <div className="config-panel">
                <div className="config-header">
                  <Sliders size={17} />
                  <h2>{t('studio.setupTitle')}</h2>
                </div>

                {/* 1. Piece Count (50 to 800) with exact aspect-matched grid readout */}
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

                  <button
                    type="button"
                    id="btn-send-mystery-snap"
                    className="btn-send-snap-cta"
                    disabled={!ingested || isBusy || Boolean(ingestingLabel)}
                    onClick={() => void handlePrepareSendSnap()}
                  >
                    <Send size={16} />
                    <span>{t('studio.sendMysterySnapBtn')}</span>
                  </button>
                </div>
              </section>
            </div>

            {/* Curated Sample Gallery below Puzzle Setup & CTAs so controls stay above the fold */}
            <section
              id="sample-gallery-section"
              className="sample-gallery-block"
              aria-label={t('studio.sampleGalleryAria')}
            >
              <div className="section-label-row">
                <span className="section-eyebrow">{t('studio.sampleGalleryHeading')}</span>
              </div>
              <div className="sample-grid">
                {CURATED_SAMPLES.map((sample) => {
                  const sampleTitle = getSampleTitle(sample);
                  const sampleSub = getSampleSubtitle(sample);
                  return (
                    <button
                      key={sample.id}
                      type="button"
                      id={`btn-sample-${sample.id}`}
                      className={`sample-card${selectedSampleUrl === sample.url ? ' is-selected' : ''}`}
                      onClick={() => {
                        void handleSelectSample(sample);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                    >
                      <img src={sample.url} alt={sampleTitle} className="sample-thumb" />
                      <div className="sample-meta">
                        <span className="sample-title">{sampleTitle}</span>
                        <span className="sample-sub">{sampleSub}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </div>
        ) : activeTab === 'inbox' ? (
          <SocialInboxView
            user={user}
            profile={profile}
            friendships={friendships}
            receivedSnaps={receivedSnaps}
            sentSnaps={sentSnaps}
            pendingInvite={pendingInvite}
            pendingInviteBusy={pendingInviteBusy}
            onAcceptPendingInvite={onAcceptPendingInvite}
            onDeclinePendingInvite={onDeclinePendingInvite}
            onProfileUpdated={onProfileUpdated}
            onOpenSnap={onOpenSnap}
            onComposeSnapToFriend={(friend) => {
              setSendSnapBlob(null);
              setDirectFriendTarget(friend);
              setIsReplyModalFlow(false);
              setSendSnapOpen(true);
            }}
            onOpenAuth={onOpenAuth}
          />
        ) : (
          /* My Puzzles Library View */
          <section className="library-section" aria-label={t('library.aria')}>
            <div className="library-header">
              <div>
                <h2>{t('library.title')}</h2>
                <p>{user ? t('library.subSignedIn') : t('library.subGuest')}</p>
              </div>
              <button
                type="button"
                className="btn-primary-warm"
                onClick={() => setActiveTab('create')}
              >
                <ImagePlus size={16} />
                <span>{t('library.createNew')}</span>
              </button>
            </div>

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
            ) : library.length === 0 ? (
              <div className="library-empty">
                <FolderOpen size={30} />
                <h3>{t('library.emptyHeading')}</h3>
                <p>{t('library.emptySub')}</p>
                <button
                  type="button"
                  className="btn-primary-warm"
                  onClick={() => setActiveTab('create')}
                >
                  {t('library.startFirstBtn')}
                </button>
              </div>
            ) : (
              <div className="library-grid">
                {library.map((entry) => (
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
            )}
          </section>
        )}
      </main>

      {/* Send Mystery Snap Modal (supports Studio photo OR direct Reply / Friend Snap flow) */}
      <SendSnapModal
        isOpen={sendSnapOpen}
        user={user}
        senderProfile={profile}
        imageBlob={sendSnapBlob}
        imageWidth={sendSnapDims.width}
        imageHeight={sendSnapDims.height}
        previewUrl={sendSnapBlob ? ingested?.previewUrl ?? null : null}
        friendships={friendships}
        replyTarget={directFriendTarget}
        isReplyFlow={isReplyModalFlow}
        onProfileUpdated={onProfileUpdated}
        onClose={() => {
          setSendSnapOpen(false);
          setDirectFriendTarget(null);
          setIsReplyModalFlow(false);
          onClearReplyTarget?.();
        }}
        onOpenFriendsTab={() => setActiveTab('inbox')}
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
