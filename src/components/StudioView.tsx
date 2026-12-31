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
  getLowResolutionWarning,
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
    setIngestingLabel('Preparing photo…');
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
      setUploadError(err instanceof Error ? err.message : 'Unable to read that image file.');
    } finally {
      setIngestingLabel(null);
    }
  };

  const handleFileSelected = (file: File | undefined | null) => {
    if (!file) return;
    const err = validateImageFile(file);
    if (err) {
      setUploadError(err);
      return;
    }
    void loadImageSource(file, file.name, undefined, undefined);
  };

  const handleSelectSample = async (sample: CuratedSample) => {
    setUploadError(null);
    setIngestingLabel(`Loading "${sample.title}"…`);
    try {
      const resp = await fetch(sample.url);
      if (!resp.ok) throw new Error('Could not load sample image.');
      const blob = await resp.blob();
      await loadImageSource(blob, sample.title, sample.recommendedPieces, sample.url);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Could not load sample image.');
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

  const lowResWarning = useMemo(
    () =>
      ingested
        ? getLowResolutionWarning(effectiveDims.width, effectiveDims.height, gridInfo.rows, gridInfo.cols)
        : null,
    [ingested, effectiveDims.width, effectiveDims.height, gridInfo.rows, gridInfo.cols]
  );

  const handleLaunch = async () => {
    if (!ingested || !sourceBlob || isBusy) return;

    let finalBlob = ingested.blob;
    let finalThumb = ingested.thumbnailBlob;
    let finalW = ingested.width;
    let finalH = ingested.height;
    let finalSampleUrl = selectedSampleUrl;

    // Apply crop cleanly if user picked a crop framing
    if (activeCropRect) {
      setIngestingLabel('Cropping photo…');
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
      setIngestingLabel('Preparing photo…');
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
      ? 'Corners + Edges'
      : edgeDetection === 'edges'
        ? 'Edges tray'
        : 'Edges mixed';
  const matSummaryLabel =
    matTheme === 'dark' ? 'Dark mat' : matTheme === 'mid' ? 'Neutral mat' : 'Light mat';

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
            <p className="studio-tagline">Personal photo jigsaw puzzles — play solo or send to friends</p>
          </div>
        </div>

        <div className="studio-header-right">
          <nav className="studio-nav studio-nav-three" aria-label="Studio sections">
            <button
              type="button"
              id="tab-create-puzzle"
              className={`studio-nav-btn${activeTab === 'create' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('create')}
            >
              <ImagePlus size={16} />
              <span>Create</span>
            </button>
            <button
              type="button"
              id="tab-social-inbox"
              className={`studio-nav-btn${activeTab === 'inbox' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('inbox')}
            >
              <Mail size={16} />
              <span>Inbox</span>
              {inboxBadgeCount > 0 && <span className="nav-count-badge">{inboxBadgeCount}</span>}
            </button>
            <button
              type="button"
              id="tab-my-puzzles"
              className={`studio-nav-btn${activeTab === 'library' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('library')}
            >
              <FolderOpen size={16} />
              <span>Saved</span>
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
                <span>Open in Browser to Sign In</span>
              </a>
            )}
          </div>
          <button
            type="button"
            className="auth-banner-close"
            onClick={onDismissAuthAlert}
            aria-label="Dismiss notice"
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
            <section className="studio-photo-column" aria-label="Choose puzzle photo">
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
                  <h2 className="upload-heading">Drop or snap a photo to start</h2>
                  <p className="upload-sub">
                    Play solo or scramble it into a private Mystery Snap.
                  </p>
                  <div className="upload-cta-row">
                    <span className="btn-primary-warm upload-cta">Choose Photo</span>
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
                      <span>Take Photo</span>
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
                    Or try a sample photo ↓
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
                      placeholder="Name your puzzle…"
                      maxLength={48}
                      aria-label="Puzzle title"
                    />
                    <div className="photo-preview-actions">
                      <button
                        type="button"
                        className={`btn-ghost-sm${showCropTools ? ' is-active' : ''}`}
                        onClick={() => setShowCropTools((v) => !v)}
                        title="Crop photo aspect ratio"
                      >
                        <Crop size={14} />
                        <span>Crop</span>
                      </button>
                      <button
                        type="button"
                        className="btn-ghost-sm"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload size={14} />
                        <span>Change</span>
                      </button>
                    </div>
                  </div>

                  {showCropTools && (
                    <div className="crop-toolbar">
                      <div className="crop-toolbar-label">
                        <Crop size={14} />
                        <span>
                          {ingested.isExtremeAspect
                            ? 'Very wide or tall photo — crop for more even piece shapes:'
                            : 'Aspect crop:'}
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
                            {preset === 'original' ? 'Original' : preset}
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
            <section className="studio-config-column" aria-label="Puzzle setup controls">
              <div className="config-panel">
                <div className="config-header">
                  <Sliders size={17} />
                  <h2>Puzzle Setup</h2>
                </div>

                {/* 1. Piece Count (50 to 800) with exact aspect-matched grid readout */}
                <div className="config-group">
                  <div className="config-label-row">
                    <label htmlFor="slider-piece-count" className="config-label">
                      Piece Count
                    </label>
                    <span id="grid-dimensions-readout" className="grid-readout mono-num">
                      {gridInfo.actualCount} pieces · {gridInfo.cols}×{gridInfo.rows}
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
                    aria-label="Target piece count from 6 to 800"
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
                    <RotateCw size={14} /> Rotation
                  </span>
                  <div className="segmented-two">
                    <button
                      type="button"
                      id="btn-rotation-off"
                      className={`seg-btn${!rotationEnabled ? ' is-active' : ''}`}
                      onClick={() => setRotationEnabled(false)}
                    >
                      <strong>Upright</strong>
                      <span>No rotation needed</span>
                    </button>
                    <button
                      type="button"
                      id="btn-rotation-on"
                      className={`seg-btn${rotationEnabled ? ' is-active' : ''}`}
                      onClick={() => setRotationEnabled(true)}
                    >
                      <strong>90° Turns</strong>
                      <span>Tap or press R to turn</span>
                    </button>
                  </div>
                </div>

                {/* 3. Modular Sorting Mode */}
                <div className="config-group">
                  <span className="config-label">
                    <Sparkles size={14} /> Trays
                  </span>
                  <div className="segmented-two">
                    <button
                      type="button"
                      id="btn-sort-auto"
                      className={`seg-btn${sortingMode === 'auto' ? ' is-active' : ''}`}
                      onClick={() => setSortingMode('auto')}
                    >
                      <strong>Auto-Sort</strong>
                      <span>Grouped by color &amp; detail</span>
                    </button>
                    <button
                      type="button"
                      id="btn-sort-manual"
                      className={`seg-btn${sortingMode === 'manual' ? ' is-active' : ''}`}
                      onClick={() => setSortingMode('manual')}
                    >
                      <strong>Manual</strong>
                      <span>Sort your own trays</span>
                    </button>
                  </div>

                  {sortingMode === 'manual' && (
                    <div className="sub-option-row">
                      <span className="sub-option-label">Start pieces in:</span>
                      <div className="inline-pills">
                        <button
                          type="button"
                          className={`preset-chip${initialPlacement === 'tray' ? ' is-active' : ''}`}
                          onClick={() => setInitialPlacement('tray')}
                        >
                          Unsorted Tray
                        </button>
                        <button
                          type="button"
                          className={`preset-chip${initialPlacement === 'board_perimeter' ? ' is-active' : ''}`}
                          onClick={() => setInitialPlacement('board_perimeter')}
                        >
                          Around Board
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
                    <span className="disclosure-title">More options</span>
                    <span className="disclosure-summary">
                      {edgeSummaryLabel} · {matSummaryLabel}
                      {showMoreOptions ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    </span>
                  </button>

                  {showMoreOptions && (
                    <div className="disclosure-content">
                      <div className="config-group">
                        <span className="config-label">
                          <Frame size={14} /> Edges &amp; Corners
                        </span>
                        <div className="segmented-three">
                          <button
                            type="button"
                            id="btn-edge-off"
                            className={`seg-btn${edgeDetection === 'off' ? ' is-active' : ''}`}
                            onClick={() => setEdgeDetection('off')}
                          >
                            <strong>Off</strong>
                            <span>Mixed in</span>
                          </button>
                          <button
                            type="button"
                            id="btn-edge-edges"
                            className={`seg-btn${edgeDetection === 'edges' ? ' is-active' : ''}`}
                            onClick={() => setEdgeDetection('edges')}
                          >
                            <strong>Edges</strong>
                            <span>Border tray</span>
                          </button>
                          <button
                            type="button"
                            id="btn-edge-corners"
                            className={`seg-btn${edgeDetection === 'corners_and_edges' ? ' is-active' : ''}`}
                            onClick={() => setEdgeDetection('corners_and_edges')}
                          >
                            <strong>Corners + Edges</strong>
                            <span>Separate corners</span>
                          </button>
                        </div>
                      </div>

                      <div className="config-group">
                        <span className="config-label">
                          <Layers size={14} /> Table Mat
                        </span>
                        <div className="mat-choice-row">
                          {(
                            [
                              { id: 'dark', label: 'Dark Slate' },
                              { id: 'mid', label: 'Mid Neutral' },
                              { id: 'light', label: 'Light Felt' },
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
                      ? `Start Puzzle · ${gridInfo.actualCount} pieces`
                      : 'Choose a photo to start'}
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
                    <span>Send as Mystery Snap</span>
                  </button>
                </div>
              </section>
            </div>

            {/* Curated Sample Gallery below Puzzle Setup & CTAs so controls stay above the fold */}
            <section
              id="sample-gallery-section"
              className="sample-gallery-block"
              aria-label="Sample photos"
            >
              <div className="section-label-row">
                <span className="section-eyebrow">Or try a sample photo</span>
              </div>
              <div className="sample-grid">
                {CURATED_SAMPLES.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    id={`btn-sample-${sample.id}`}
                    className={`sample-card${ingested?.title === sample.title ? ' is-selected' : ''}`}
                    onClick={() => {
                      void handleSelectSample(sample);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  >
                    <img src={sample.url} alt={sample.title} className="sample-thumb" />
                    <div className="sample-meta">
                      <span className="sample-title">{sample.title}</span>
                      <span className="sample-sub">{sample.subtitle}</span>
                    </div>
                  </button>
                ))}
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
          <section className="library-section" aria-label="My saved puzzles">
            <div className="library-header">
              <div>
                <h2>My Puzzles</h2>
                <p>
                  {user
                    ? 'Saved automatically to your account across devices.'
                    : 'Sign in with Google to access your saved puzzles across devices.'}
                </p>
              </div>
              <button
                type="button"
                className="btn-primary-warm"
                onClick={() => setActiveTab('create')}
              >
                <ImagePlus size={16} />
                <span>Create New</span>
              </button>
            </div>

            {!user ? (
              <div className="library-empty">
                <FolderOpen size={30} />
                <h3>Sign in to view your saved puzzles</h3>
                <p>Your puzzle progress, custom trays, and uploaded photos stay synced to your account.</p>
                <div className="library-auth-actions">
                  <button
                    type="button"
                    id="btn-library-signup"
                    className="btn-primary-warm"
                    onClick={() => onOpenAuth('signup')}
                    disabled={authBusy}
                  >
                    <UserPlus size={16} />
                    <span>Sign Up</span>
                  </button>
                  <button
                    type="button"
                    id="btn-library-login"
                    className="btn-secondary-warm"
                    onClick={() => onOpenAuth('login')}
                    disabled={authBusy}
                  >
                    <LogIn size={16} />
                    <span>Log In</span>
                  </button>
                </div>
              </div>
            ) : library.length === 0 ? (
              <div className="library-empty">
                <FolderOpen size={30} />
                <h3>No saved puzzles yet</h3>
                <p>Start a puzzle and your progress will appear here automatically.</p>
                <button
                  type="button"
                  className="btn-primary-warm"
                  onClick={() => setActiveTab('create')}
                >
                  Start Your First Puzzle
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
                        {entry.completed ? 'Completed' : `${entry.progressPercent}%`}
                      </span>
                    </div>
                    <div className="library-card-body">
                      <h3>{entry.title}</h3>
                      <div className="library-card-meta mono-num">
                        <span>
                          {entry.totalPieces} pcs ({entry.cols}×{entry.rows})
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
                          <span>{entry.completed ? 'View' : 'Resume'}</span>
                        </button>
                        <button
                          type="button"
                          className="btn-icon-danger"
                          onClick={() => onDeletePuzzle(entry.id)}
                          title="Delete saved puzzle"
                          aria-label={`Delete ${entry.title}`}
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
