import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Camera,
  Dices,
  EyeOff,
  Image as ImageIcon,
  Layers,
  Lock,
  LogIn,
  Paintbrush,
  Pencil,
  Play,
  RotateCw,
  Send,
  Sparkles,
  Type,
  Upload,
  Wand2,
} from 'lucide-react';
import { useI18n, type TranslationKey } from '../i18n/I18nContext';
import type {
  AiPuzzleMeta,
  ComplexityTier,
  MatTheme,
  SortingMode,
  WasgijTwistType,
} from '../types/puzzle';
import {
  AI_STYLE_MASTERS,
  SURPRISE_STUDIO_PROMPTS,
  SURPRISE_WASGIJ_PROMPTS,
  WASGIJ_TWIST_MODES,
  type AiStyleMasterId,
} from '../data/aiPromptMasters';
import {
  COMPLEXITY_TIERS,
  getTodaysFeaturedWasgij,
  type DailyFeaturedWasgijItem,
} from '../data/imageBank';
import { computeAspectGrid } from '../engine/grid';
import { ingestImageBlob, validateImageFile, type IngestedImage } from '../engine/imageIngestion';
import {
  AiProxyError,
  blobToDataUrl,
  dataUrlToBlob,
  fetchAiQuota,
  generateAiStudioPuzzle,
  requestWasgijDirect,
  requestWasgijSolution,
  type AiQuotaStatus,
} from '../storage/aiClient';
import type { AuthScreenMode } from './AuthScreen';
import { WasgijSketchPad } from './WasgijSketchPad';
import type { NewPuzzleLaunchConfig } from './StudioView';

type AiSubMode = 'studio' | 'wasgij';
type WasgijInputMode = 'text' | 'photo' | 'sketch';
type WasgijTheaterStage = 'idle' | 'directing' | 'painting_solution' | 'ready';

const AI_PIECE_PRESETS = [24, 50, 100, 200, 400] as const;

const STYLE_LABEL_KEYS: Record<AiStyleMasterId, TranslationKey> = {
  wimmelbilder: 'ai.styleWimmelbilder',
  painterly_oil: 'ai.styleOil',
  isometric_diorama: 'ai.styleDiorama',
  editorial_photo: 'ai.styleEditorial',
};

const COMPLEXITY_LABEL_KEYS: Record<ComplexityTier, TranslationKey> = {
  relaxing: 'bank.tierRelaxing',
  balanced: 'bank.tierBalanced',
  challenging: 'bank.tierChallenging',
  brutal: 'bank.tierBrutal',
};

const TWIST_COPY_KEYS: Record<WasgijTwistType, { title: TranslationKey; sub: TranslationKey }> = {
  mystery: { title: 'ai.twistMystery', sub: 'ai.twistMysterySub' },
  original: { title: 'ai.twistOriginal', sub: 'ai.twistOriginalSub' },
  destiny: { title: 'ai.twistDestiny', sub: 'ai.twistDestinySub' },
};

interface AiStudioPanelProps {
  user: User | null;
  loadedSoloPhoto: IngestedImage | null;
  isBusy: boolean;
  defaultMatTheme: MatTheme;
  defaultSortingMode: SortingMode;
  onStartNewPuzzle: (config: NewPuzzleLaunchConfig) => void;
  onSendGeneratedAsSnap: (blob: Blob, title: string) => void;
  onPlayDailyFeatured: (daily: DailyFeaturedWasgijItem) => void;
  onOpenImageBank: () => void;
  onSwitchToPhotoMode: () => void;
  onOpenAuth: (mode: AuthScreenMode) => void;
}

interface GeneratedStudioResult {
  title: string;
  imageBlob: Blob;
  previewUrl: string;
  width: number;
  height: number;
  thumbnailBlob: Blob;
  aiMeta: AiPuzzleMeta;
}

interface GeneratedWasgijResult {
  title: string;
  twistType: WasgijTwistType;
  clueImageBlob: Blob;
  cluePreviewUrl: string;
  boxTagline: string;
  hintsLeaflet: [string, string, string];
  solutionBlob: Blob | null;
  solutionWidth: number;
  solutionHeight: number;
  solutionThumbBlob: Blob | null;
  aiMeta?: AiPuzzleMeta;
}

export function AiStudioPanel({
  user,
  loadedSoloPhoto,
  isBusy,
  defaultMatTheme,
  defaultSortingMode,
  onStartNewPuzzle,
  onSendGeneratedAsSnap,
  onPlayDailyFeatured,
  onOpenImageBank,
  onSwitchToPhotoMode,
  onOpenAuth,
}: AiStudioPanelProps) {
  const { locale, t } = useI18n();
  const daily = useMemo(() => getTodaysFeaturedWasgij(), []);

  const [subMode, setSubMode] = useState<AiSubMode>('wasgij');
  const [quota, setQuota] = useState<AiQuotaStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Shared launch controls for generated artwork
  const [pieceCount, setPieceCount] = useState<number>(100);
  const [rotationEnabled, setRotationEnabled] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 500 : true
  );

  // Classic AI Studio state
  const [studioSubject, setStudioSubject] = useState('');
  const [styleMasterId, setStyleMasterId] = useState<AiStyleMasterId>('wimmelbilder');
  const [complexityTier, setComplexityTier] = useState<ComplexityTier>('balanced');
  const [studioGenerating, setStudioGenerating] = useState(false);
  const [studioStageIdx, setStudioStageIdx] = useState(0);
  const [studioResult, setStudioResult] = useState<GeneratedStudioResult | null>(null);
  const [studioTitleDraft, setStudioTitleDraft] = useState('');

  // AI Wasgij state
  const [wasgijInputMode, setWasgijInputMode] = useState<WasgijInputMode>('text');
  const [wasgijTwist, setWasgijTwist] = useState<WasgijTwistType>('mystery');
  const [wasgijPrompt, setWasgijPrompt] = useState('');
  const [wasgijSketchDataUrl, setWasgijSketchDataUrl] = useState<string | null>(null);
  const [wasgijPhotoBlob, setWasgijPhotoBlob] = useState<Blob | null>(null);
  const [wasgijPhotoPreviewUrl, setWasgijPhotoPreviewUrl] = useState<string | null>(null);
  const [wasgijStage, setWasgijStage] = useState<WasgijTheaterStage>('idle');
  const [wasgijResult, setWasgijResult] = useState<GeneratedWasgijResult | null>(null);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  // Fetch server-authoritative quota whenever auth state changes
  const refreshQuota = useCallback(async () => {
    try {
      const next = await fetchAiQuota(user);
      setQuota(next);
    } catch {
      // Soft fallback if offline
    }
  }, [user]);

  useEffect(() => {
    void refreshQuota();
  }, [refreshQuota]);

  // Revoke transient object URLs on unmount / replacement
  useEffect(() => {
    const url = studioResult?.previewUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [studioResult?.previewUrl]);

  useEffect(() => {
    const url = wasgijResult?.cluePreviewUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [wasgijResult?.cluePreviewUrl]);

  useEffect(() => {
    const url = wasgijPhotoPreviewUrl;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [wasgijPhotoPreviewUrl]);

  // Playful Studio loading theater micro-copy rotation
  useEffect(() => {
    if (!studioGenerating) {
      setStudioStageIdx(0);
      return;
    }
    const timer = window.setInterval(() => {
      setStudioStageIdx((prev) => (prev + 1) % 3);
    }, 2400);
    return () => window.clearInterval(timer);
  }, [studioGenerating]);

  const formattedResetDate = useMemo(() => {
    if (!quota?.resetAt) return '';
    try {
      return new Intl.DateTimeFormat(locale === 'nl' ? 'nl-NL' : 'en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(quota.resetAt));
    } catch {
      return quota.resetAt.slice(0, 10);
    }
  }, [quota?.resetAt, locale]);

  const outOfQuota = Boolean(quota && quota.remaining <= 0);
  const targetResolution = pieceCount > 200 ? '2K' : '1K';

  const handleSurpriseStudio = () => {
    const list = SURPRISE_STUDIO_PROMPTS[locale];
    const currentIdx = list.indexOf(studioSubject as never);
    const next = list[(currentIdx + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length];
    setStudioSubject(next);
    setError(null);
  };

  const handleSurpriseWasgij = () => {
    const list = SURPRISE_WASGIJ_PROMPTS[locale];
    const currentIdx = list.indexOf(wasgijPrompt as never);
    const next = list[(currentIdx + 1 + Math.floor(Math.random() * (list.length - 1))) % list.length];
    setWasgijPrompt(next);
    setError(null);
  };

  const handleWasgijFilePicked = (file: File | undefined | null) => {
    if (!file) return;
    const err = validateImageFile(file);
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    setWasgijPhotoBlob(file);
    setWasgijPhotoPreviewUrl(URL.createObjectURL(file));
  };

  const handleUseLoadedSoloPhoto = () => {
    if (!loadedSoloPhoto) return;
    setError(null);
    setWasgijPhotoBlob(loadedSoloPhoto.blob);
    setWasgijPhotoPreviewUrl(URL.createObjectURL(loadedSoloPhoto.blob));
  };

  const handleGenerateStudio = async () => {
    if (studioGenerating || outOfQuota) return;
    if (studioSubject.trim().length < 3) {
      setError(t('ai.subjectRequiredErr'));
      return;
    }
    setError(null);
    setStudioGenerating(true);
    try {
      const res = await generateAiStudioPuzzle(user, {
        subject: studioSubject.trim(),
        styleMasterId,
        complexityTier,
        pieceCount,
      });
      setQuota(res.quota);
      const rawBlob = await dataUrlToBlob(res.imageDataUrl);
      const ingested = await ingestImageBlob(rawBlob, res.title);
      setStudioResult({
        title: res.title,
        imageBlob: ingested.blob,
        previewUrl: ingested.previewUrl,
        width: ingested.width,
        height: ingested.height,
        thumbnailBlob: ingested.thumbnailBlob,
        aiMeta: res.aiMeta,
      });
      setStudioTitleDraft(res.title);
    } catch (err) {
      if (err instanceof AiProxyError) {
        if (err.quota) setQuota(err.quota);
        setError(
          err.code === 'SAFETY_BLOCKED'
            ? t('ai.safetyBlockedErr')
            : err.code === 'QUOTA_EXCEEDED'
              ? t('ai.quotaExceededErr')
              : err.message
        );
      } else {
        setError(t('ai.genericFailErr'));
      }
    } finally {
      setStudioGenerating(false);
    }
  };

  const handleGenerateWasgij = async () => {
    if (wasgijStage === 'directing' || wasgijStage === 'painting_solution' || outOfQuota) return;
    if (wasgijInputMode === 'text' && wasgijPrompt.trim().length < 3) {
      setError(t('ai.wasgijPromptRequiredErr'));
      return;
    }
    if (wasgijInputMode === 'photo' && !wasgijPhotoBlob) {
      setError(t('ai.wasgijPhotoRequiredErr'));
      return;
    }
    if (wasgijInputMode === 'sketch' && !wasgijSketchDataUrl) {
      setError(t('ai.wasgijSketchRequiredErr'));
      return;
    }

    setError(null);
    setWasgijResult(null);
    setWasgijStage('directing');

    try {
      let referenceImageDataUrl: string | undefined;
      if (wasgijInputMode === 'photo' && wasgijPhotoBlob) {
        // Compress reference photo before ephemeral proxy upload
        const pre = await ingestImageBlob(wasgijPhotoBlob, 'wasgij-ref');
        URL.revokeObjectURL(pre.previewUrl);
        referenceImageDataUrl = await blobToDataUrl(pre.blob);
      } else if (wasgijInputMode === 'sketch' && wasgijSketchDataUrl) {
        referenceImageDataUrl = wasgijSketchDataUrl;
      }

      // Step 1: Puzzle Director + Box Cover (0–3s)
      const directed = await requestWasgijDirect(user, {
        inputMode: wasgijInputMode,
        twistType: wasgijTwist,
        promptText: wasgijPrompt.trim(),
        referenceImageDataUrl,
        locale,
      });

      // Immediately reveal Box Cover + boxTagline while Hidden Solution renders!
      const clueBlob = await dataUrlToBlob(directed.clueImageDataUrl);
      const cluePreviewUrl = URL.createObjectURL(clueBlob);

      setWasgijResult({
        title: directed.title,
        twistType: directed.twistType,
        clueImageBlob: clueBlob,
        cluePreviewUrl,
        boxTagline: directed.boxTagline,
        hintsLeaflet: directed.hintsLeaflet,
        solutionBlob: null,
        solutionWidth: 1408,
        solutionHeight: 1056,
        solutionThumbBlob: null,
      });
      setWasgijStage('painting_solution');

      // Step 2: Hidden Solution (Image-to-Image, zero-spoiler ingestion)
      const sol = await requestWasgijSolution(user, {
        twistType: directed.twistType,
        solutionPrompt: directed.solutionPrompt,
        clueImageDataUrl: directed.clueImageDataUrl,
        pieceCount,
      });
      setQuota(sol.quota);

      // Zero-spoiler ingestion: decode solution dimensions & thumbnail in memory without ever painting to DOM
      const solRawBlob = await dataUrlToBlob(sol.solutionImageDataUrl);
      const solIngested = await ingestImageBlob(solRawBlob, directed.title);
      URL.revokeObjectURL(solIngested.previewUrl);

      setWasgijResult((prev) =>
        prev
          ? {
              ...prev,
              solutionBlob: solIngested.blob,
              solutionWidth: solIngested.width,
              solutionHeight: solIngested.height,
              solutionThumbBlob: solIngested.thumbnailBlob,
              aiMeta: sol.aiMeta,
            }
          : null
      );
      setWasgijStage('ready');
    } catch (err) {
      setWasgijStage('idle');
      if (err instanceof AiProxyError) {
        if (err.quota) setQuota(err.quota);
        setError(
          err.code === 'SAFETY_BLOCKED'
            ? t('ai.safetyBlockedErr')
            : err.code === 'QUOTA_EXCEEDED'
              ? t('ai.quotaExceededErr')
              : err.message
        );
      } else {
        setError(t('ai.genericFailErr'));
      }
    }
  };

  const handleLaunchStudioResult = () => {
    if (!studioResult || isBusy) return;
    const grid = computeAspectGrid(studioResult.width, studioResult.height, pieceCount);
    onStartNewPuzzle({
      imageBlob: studioResult.imageBlob,
      thumbnailBlob: studioResult.thumbnailBlob,
      title: studioTitleDraft.trim() || studioResult.title,
      width: studioResult.width,
      height: studioResult.height,
      targetPieceCount: pieceCount,
      rows: grid.rows,
      cols: grid.cols,
      rotationEnabled,
      sortingMode: defaultSortingMode,
      edgeDetection: 'corners_and_edges',
      initialPlacement: 'tray',
      matTheme: defaultMatTheme,
      mode: 'classic',
      source: 'ai_studio',
      aiMeta: studioResult.aiMeta,
    });
  };

  const handleLaunchWasgijResult = () => {
    if (!wasgijResult || !wasgijResult.solutionBlob || isBusy) return;
    const grid = computeAspectGrid(
      wasgijResult.solutionWidth,
      wasgijResult.solutionHeight,
      pieceCount
    );
    onStartNewPuzzle({
      imageBlob: wasgijResult.solutionBlob,
      thumbnailBlob: wasgijResult.solutionThumbBlob ?? wasgijResult.clueImageBlob,
      title: wasgijResult.title,
      width: wasgijResult.solutionWidth,
      height: wasgijResult.solutionHeight,
      targetPieceCount: pieceCount,
      rows: grid.rows,
      cols: grid.cols,
      rotationEnabled,
      sortingMode: defaultSortingMode,
      edgeDetection: 'corners_and_edges',
      initialPlacement: 'tray',
      matTheme: defaultMatTheme,
      mode: 'wasgij',
      source: 'ai_wasgij',
      wasgijMeta: {
        twistType: wasgijResult.twistType,
        clueImageBlob: wasgijResult.clueImageBlob,
        boxTagline: wasgijResult.boxTagline,
        hintsLeaflet: wasgijResult.hintsLeaflet,
        unlockedHintCount: 0,
        solutionRevealed: false,
      },
      aiMeta: wasgijResult.aiMeta,
    });
  };

  const quotaPillText = useMemo(() => {
    if (!quota) return t('common.loading');
    if (quota.isGuest) {
      return quota.remaining > 0 ? t('ai.quotaGuestReady') : t('ai.quotaGuestUsed');
    }
    if (quota.remaining > 0) {
      return t('ai.quotaUserLeft', { remaining: quota.remaining, limit: quota.limit });
    }
    return t('ai.quotaUserReset', { date: formattedResetDate });
  }, [quota, t, formattedResetDate]);

  const generateCtaLabel = (kind: 'studio' | 'wasgij') => {
    if (kind === 'studio' && studioGenerating) return t('ai.generatingArt');
    if (kind === 'wasgij' && (wasgijStage === 'directing' || wasgijStage === 'painting_solution')) {
      return t('ai.craftingTwist');
    }
    if (quota?.isGuest && quota.remaining > 0) {
      return kind === 'wasgij' ? t('ai.ctaWasgijFreeTrial') : t('ai.ctaStudioFreeTrial');
    }
    if (quota && quota.remaining > 0) {
      return kind === 'wasgij'
        ? t('ai.ctaWasgijUses', { remaining: quota.remaining, limit: quota.limit })
        : t('ai.ctaStudioUses', { remaining: quota.remaining, limit: quota.limit });
    }
    return kind === 'wasgij' ? t('ai.ctaWasgijBase') : t('ai.ctaStudioBase');
  };

  const studioStageMessages = [
    t('ai.studioTheater1'),
    t('ai.studioTheater2'),
    t('ai.studioTheater3', { count: pieceCount }),
  ];

  const isWasgijBusy = wasgijStage === 'directing' || wasgijStage === 'painting_solution';

  return (
    <div id="ai-studio-panel" className="ai-studio-wrap">
      {/* Top Sub-Bar: Classic AI | AI Wasgij + Calm Quota Pill */}
      <div className="ai-subbar">
        <div className="ai-submode-switch" role="tablist" aria-label={t('ai.submodeAria')}>
          <button
            type="button"
            id="btn-ai-submode-wasgij"
            role="tab"
            aria-selected={subMode === 'wasgij'}
            className={`ai-submode-btn${subMode === 'wasgij' ? ' is-active' : ''}`}
            onClick={() => {
              setSubMode('wasgij');
              setError(null);
            }}
          >
            <EyeOff size={14} />
            <span>{t('ai.subWasgij')}</span>
          </button>
          <button
            type="button"
            id="btn-ai-submode-studio"
            role="tab"
            aria-selected={subMode === 'studio'}
            className={`ai-submode-btn${subMode === 'studio' ? ' is-active' : ''}`}
            onClick={() => {
              setSubMode('studio');
              setError(null);
            }}
          >
            <Paintbrush size={14} />
            <span>{t('ai.subClassic')}</span>
          </button>
        </div>

        <div className="ai-quota-cluster">
          {quota && !quota.liveAiConfigured && (
            <span className="ai-preview-badge" title={t('ai.previewBadgeTitle')}>
              {t('ai.previewBadge')}
            </span>
          )}
          <span
            id="ai-quota-pill"
            className={`ai-quota-pill${outOfQuota ? ' is-empty' : quota?.isGuest ? ' is-guest' : ' is-signed-in'}`}
          >
            <Sparkles size={13} />
            <span>{quotaPillText}</span>
          </span>
        </div>
      </div>

      {/* 2-Column Workspace Matching Solo & Snap */}
      <div className="studio-create-layout ai-create-layout">
        {/* Left Column: Creation Controls */}
        <section className="config-panel ai-controls-card">
          {subMode === 'studio' ? (
            <>
              <div className="config-header">
                <Paintbrush size={17} />
                <h2>{t('ai.studioHeading')}</h2>
              </div>

              <div className="config-group">
                <div className="config-label-row">
                  <label htmlFor="input-ai-subject" className="config-label">
                    {t('ai.subjectLabel')}
                  </label>
                  <button
                    type="button"
                    id="btn-ai-surprise-studio"
                    className="ai-surprise-btn"
                    onClick={handleSurpriseStudio}
                  >
                    <Dices size={13} />
                    <span>{t('ai.surpriseMe')}</span>
                  </button>
                </div>
                <textarea
                  id="input-ai-subject"
                  className="snap-text-input ai-prompt-textarea"
                  rows={2}
                  maxLength={320}
                  value={studioSubject}
                  onChange={(e) => setStudioSubject(e.target.value)}
                  placeholder={t('ai.subjectPlaceholder')}
                />
              </div>

              <div className="config-group">
                <span className="config-label">
                  <Wand2 size={14} /> {t('ai.styleLabel')}
                </span>
                <div className="ai-chip-grid">
                  {AI_STYLE_MASTERS.map((style) => (
                    <button
                      key={style.id}
                      type="button"
                      id={`btn-ai-style-${style.id}`}
                      className={`ai-master-chip${styleMasterId === style.id ? ' is-active' : ''}`}
                      onClick={() => setStyleMasterId(style.id)}
                    >
                      {t(STYLE_LABEL_KEYS[style.id])}
                    </button>
                  ))}
                </div>
              </div>

              <div className="config-group">
                <span className="config-label">
                  <Layers size={14} /> {t('ai.complexityLabel')}
                </span>
                <div className="ai-chip-grid">
                  {COMPLEXITY_TIERS.map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      id={`btn-ai-tier-${tier}`}
                      className={`ai-master-chip${complexityTier === tier ? ' is-active' : ''}`}
                      onClick={() => setComplexityTier(tier)}
                    >
                      <span className={`complexity-dot is-${tier}`} aria-hidden="true" />
                      <span>{t(COMPLEXITY_LABEL_KEYS[tier])}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="config-group">
                <div className="config-label-row">
                  <span className="config-label">{t('studio.pieceCount')}</span>
                  <span className="grid-readout mono-num">
                    {pieceCount} {t('common.pcsShort')} · {targetResolution}
                  </span>
                </div>
                <div className="preset-row">
                  {AI_PIECE_PRESETS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`preset-chip mono-num${pieceCount === n ? ' is-active' : ''}`}
                      onClick={() => setPieceCount(n)}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="config-header">
                <EyeOff size={17} />
                <h2>{t('ai.wasgijHeading')}</h2>
              </div>
              <p className="ai-wasgij-explainer">{t('ai.wasgijExplainer')}</p>

              {/* 3-Way Input Source: Text | Photo | Sketch */}
              <div className="config-group">
                <span className="config-label">{t('ai.inputSourceLabel')}</span>
                <div className="ai-input-source-row" role="tablist" aria-label={t('ai.inputSourceLabel')}>
                  <button
                    type="button"
                    id="btn-wasgij-src-text"
                    role="tab"
                    aria-selected={wasgijInputMode === 'text'}
                    className={`ai-source-pill${wasgijInputMode === 'text' ? ' is-active' : ''}`}
                    onClick={() => {
                      setWasgijInputMode('text');
                      setError(null);
                    }}
                  >
                    <Type size={14} />
                    <span>{t('ai.srcText')}</span>
                  </button>
                  <button
                    type="button"
                    id="btn-wasgij-src-photo"
                    role="tab"
                    aria-selected={wasgijInputMode === 'photo'}
                    className={`ai-source-pill${wasgijInputMode === 'photo' ? ' is-active' : ''}`}
                    onClick={() => {
                      setWasgijInputMode('photo');
                      setError(null);
                    }}
                  >
                    <ImageIcon size={14} />
                    <span>{t('ai.srcPhoto')}</span>
                  </button>
                  <button
                    type="button"
                    id="btn-wasgij-src-sketch"
                    role="tab"
                    aria-selected={wasgijInputMode === 'sketch'}
                    className={`ai-source-pill${wasgijInputMode === 'sketch' ? ' is-active' : ''}`}
                    onClick={() => {
                      setWasgijInputMode('sketch');
                      setError(null);
                    }}
                  >
                    <Pencil size={14} />
                    <span>{t('ai.srcSketch')}</span>
                  </button>
                </div>

                {wasgijInputMode === 'text' && (
                  <div className="ai-input-panel">
                    <div className="config-label-row">
                      <label htmlFor="input-wasgij-prompt" className="sub-option-label">
                        {t('ai.wasgijSceneLabel')}
                      </label>
                      <button
                        type="button"
                        id="btn-ai-surprise-wasgij"
                        className="ai-surprise-btn"
                        onClick={handleSurpriseWasgij}
                      >
                        <Dices size={13} />
                        <span>{t('ai.surpriseMe')}</span>
                      </button>
                    </div>
                    <textarea
                      id="input-wasgij-prompt"
                      className="snap-text-input ai-prompt-textarea"
                      rows={2}
                      maxLength={300}
                      value={wasgijPrompt}
                      onChange={(e) => setWasgijPrompt(e.target.value)}
                      placeholder={t('ai.wasgijPromptPlaceholder')}
                    />
                  </div>
                )}

                {wasgijInputMode === 'photo' && (
                  <div className="ai-input-panel">
                    <input
                      ref={photoInputRef}
                      type="file"
                      className="sr-only"
                      accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
                      onChange={(e) => {
                        handleWasgijFilePicked(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                    <input
                      ref={cameraInputRef}
                      type="file"
                      className="sr-only"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => {
                        handleWasgijFilePicked(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                    <p className="ai-photo-expectation">{t('ai.wasgijPhotoNote')}</p>
                    {wasgijPhotoPreviewUrl ? (
                      <div className="ai-ref-photo-bar">
                        <img
                          src={wasgijPhotoPreviewUrl}
                          alt={t('ai.wasgijRefAlt')}
                          className="ai-ref-photo-thumb"
                        />
                        <div className="ai-ref-photo-meta">
                          <strong>{t('ai.wasgijBoxCoverReady')}</strong>
                          <span>{t('ai.wasgijComicStyleNote')}</span>
                        </div>
                        <button
                          type="button"
                          className="btn-ghost-sm"
                          onClick={() => photoInputRef.current?.click()}
                        >
                          {t('common.change')}
                        </button>
                      </div>
                    ) : (
                      <div className="ai-photo-pick-actions">
                        <button
                          type="button"
                          className="btn-secondary-soft"
                          onClick={() => photoInputRef.current?.click()}
                        >
                          <Upload size={14} />
                          <span>{t('studio.choosePhoto')}</span>
                        </button>
                        <button
                          type="button"
                          className="btn-secondary-soft"
                          onClick={() => cameraInputRef.current?.click()}
                        >
                          <Camera size={14} />
                          <span>{t('studio.takePhoto')}</span>
                        </button>
                        {loadedSoloPhoto && (
                          <button
                            type="button"
                            className="btn-ghost-sm"
                            onClick={handleUseLoadedSoloPhoto}
                          >
                            {t('ai.useCurrentPhoto')}
                          </button>
                        )}
                      </div>
                    )}
                    <input
                      type="text"
                      className="snap-text-input"
                      maxLength={180}
                      value={wasgijPrompt}
                      onChange={(e) => setWasgijPrompt(e.target.value)}
                      placeholder={t('ai.wasgijOptionalCaption')}
                    />
                  </div>
                )}

                {wasgijInputMode === 'sketch' && (
                  <div className="ai-input-panel">
                    <WasgijSketchPad onSketchChange={setWasgijSketchDataUrl} />
                    <input
                      type="text"
                      className="snap-text-input"
                      maxLength={180}
                      value={wasgijPrompt}
                      onChange={(e) => setWasgijPrompt(e.target.value)}
                      placeholder={t('ai.sketchCaptionPlaceholder')}
                    />
                  </div>
                )}
              </div>

              {/* Twist Mode Selector */}
              <div className="config-group">
                <span className="config-label">
                  <Sparkles size={14} /> {t('ai.twistModeLabel')}
                </span>
                <div className="segmented-three">
                  {WASGIJ_TWIST_MODES.map((twist) => (
                    <button
                      key={twist}
                      type="button"
                      id={`btn-wasgij-twist-${twist}`}
                      className={`seg-btn${wasgijTwist === twist ? ' is-active' : ''}`}
                      onClick={() => setWasgijTwist(twist)}
                    >
                      <strong>{t(TWIST_COPY_KEYS[twist].title)}</strong>
                      <span>{t(TWIST_COPY_KEYS[twist].sub)}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {error && (
            <div className="studio-alert is-error" role="alert">
              <AlertTriangle size={15} />
              <span>{error}</span>
            </div>
          )}

          {/* Zero-Quota Soft-Landing Card (§6.1 — Never a Dead End!) */}
          {outOfQuota ? (
            <div id="ai-zero-quota-card" className="ai-zero-quota-card">
              <div className="ai-zero-quota-copy">
                <strong>
                  {quota?.isGuest
                    ? t('ai.guestQuotaTitle')
                    : t('ai.userQuotaTitle', { date: formattedResetDate })}
                </strong>
                <p>
                  {quota?.isGuest ? t('ai.guestQuotaCopy') : t('ai.userQuotaCopy')}
                </p>
              </div>
              <div className="ai-zero-quota-actions">
                {quota?.isGuest ? (
                  <button
                    type="button"
                    id="btn-quota-signup"
                    className="btn-primary-warm"
                    onClick={() => onOpenAuth('signup')}
                  >
                    <LogIn size={15} />
                    <span>{t('studio.snapGuestBtn')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    id="btn-quota-play-daily"
                    className="btn-primary-warm"
                    onClick={() => onPlayDailyFeatured(daily)}
                  >
                    <Play size={15} />
                    <span>{t('ai.playDailyZeroCost')}</span>
                  </button>
                )}
                <button
                  type="button"
                  id="btn-quota-browse-bank"
                  className="btn-secondary-soft"
                  onClick={onOpenImageBank}
                >
                  {t('ai.browseFreeBankBtn')}
                </button>
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={onSwitchToPhotoMode}
                >
                  {t('ai.uploadOwnPhotoBtn')}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              id={subMode === 'wasgij' ? 'btn-generate-wasgij' : 'btn-generate-studio'}
              className="btn-start-puzzle"
              disabled={subMode === 'studio' ? studioGenerating : isWasgijBusy}
              onClick={() =>
                void (subMode === 'studio' ? handleGenerateStudio() : handleGenerateWasgij())
              }
            >
              <Sparkles size={17} />
              <span>{generateCtaLabel(subMode)}</span>
            </button>
          )}
        </section>

        {/* Right Column: Live Preview Stage, Wasgij Loading Theater & Instant Launch */}
        <section className="config-panel ai-stage-card" aria-label={t('ai.stageAria')}>
          {subMode === 'wasgij' ? (
            wasgijStage === 'directing' ? (
              <div id="wasgij-theater-directing" className="ai-theater-box">
                <div className="slicing-spinner" aria-hidden="true" />
                <h3>{t('ai.wasgijTheaterStep1')}</h3>
                <p>{t('ai.wasgijTheaterStep1Sub')}</p>
              </div>
            ) : wasgijResult ? (
              <div id="wasgij-result-stage" className="ai-result-stage">
                <div className="wasgij-box-cover-frame">
                  <img
                    src={wasgijResult.cluePreviewUrl}
                    alt={wasgijResult.title}
                    className="ai-generated-preview-img"
                  />
                  <span className="wasgij-clue-pill">
                    <Lock size={12} />
                    <span>
                      {wasgijStage === 'painting_solution'
                        ? t('ai.wasgijCuttingSecret')
                        : t('ai.wasgijHiddenSealedBadge')}
                    </span>
                  </span>
                </div>

                <div className="wasgij-clue-caption-card">
                  <span className="wasgij-box-eyebrow">{t('ai.boxCoverLabel')}</span>
                  <h3>{wasgijResult.title}</h3>
                  <p>{wasgijResult.boxTagline}</p>
                </div>

                {wasgijStage === 'painting_solution' ? (
                  <div className="wasgij-theater-banner" role="status">
                    <div className="slicing-spinner is-mini" aria-hidden="true" />
                    <span>{t('ai.wasgijTheaterStep2')}</span>
                  </div>
                ) : (
                  <>
                    <div className="ai-quick-launch-opts">
                      <div className="preset-row">
                        {AI_PIECE_PRESETS.map((n) => (
                          <button
                            key={n}
                            type="button"
                            className={`preset-chip mono-num${pieceCount === n ? ' is-active' : ''}`}
                            onClick={() => setPieceCount(n)}
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                      <label className="snap-checkbox-pill">
                        <input
                          type="checkbox"
                          checked={rotationEnabled}
                          onChange={(e) => setRotationEnabled(e.target.checked)}
                        />
                        <RotateCw size={13} />
                        <span>{t('common.spin90')}</span>
                      </label>
                    </div>

                    <button
                      type="button"
                      id="btn-launch-wasgij-puzzle"
                      className="btn-start-puzzle"
                      disabled={isBusy || !wasgijResult.solutionBlob}
                      onClick={handleLaunchWasgijResult}
                    >
                      <Play size={17} />
                      <span>{t('ai.startWasgijBtn', { count: pieceCount })}</span>
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="ai-idle-stage">
                <div className="wasgij-diagram" aria-hidden="true">
                  <div className="wasgij-diagram-tile">
                    <Sparkles size={18} />
                    <span>{t('ai.diagramBoxClue')}</span>
                  </div>
                  <span className="wasgij-diagram-arrow">→</span>
                  <div className="wasgij-diagram-tile is-secret">
                    <EyeOff size={18} />
                    <span>{t('ai.diagramHiddenTwist')}</span>
                  </div>
                </div>
                <h3>{t('ai.wasgijIdleTitle')}</h3>
                <p>{t('ai.wasgijIdleCopy')}</p>
                <button
                  type="button"
                  id="btn-ai-idle-play-daily"
                  className="btn-secondary-soft"
                  onClick={() => onPlayDailyFeatured(daily)}
                >
                  <Play size={14} />
                  <span>{t('ai.playDailyZeroCost')}</span>
                </button>
              </div>
            )
          ) : studioGenerating ? (
            <div id="studio-theater-loading" className="ai-theater-box">
              <div className="slicing-spinner" aria-hidden="true" />
              <h3>{studioStageMessages[studioStageIdx]}</h3>
              <p>{t('ai.studioTheaterSub', { res: targetResolution })}</p>
            </div>
          ) : studioResult ? (
            <div id="studio-result-stage" className="ai-result-stage">
              <div className="wasgij-box-cover-frame">
                <img
                  src={studioResult.previewUrl}
                  alt={studioTitleDraft || studioResult.title}
                  className="ai-generated-preview-img"
                />
                <span className="wasgij-clue-pill is-ai">
                  <Sparkles size={12} />
                  <span>
                    {t('ai.synthIdBadge', { res: studioResult.aiMeta.resolution })}
                  </span>
                </span>
              </div>

              <input
                type="text"
                className="snap-text-input"
                value={studioTitleDraft}
                onChange={(e) => setStudioTitleDraft(e.target.value)}
                maxLength={48}
                aria-label={t('studio.puzzleTitleAria')}
              />

              <div className="ai-quick-launch-opts">
                <div className="preset-row">
                  {AI_PIECE_PRESETS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`preset-chip mono-num${pieceCount === n ? ' is-active' : ''}`}
                      onClick={() => setPieceCount(n)}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <label className="snap-checkbox-pill">
                  <input
                    type="checkbox"
                    checked={rotationEnabled}
                    onChange={(e) => setRotationEnabled(e.target.checked)}
                  />
                  <RotateCw size={13} />
                  <span>{t('common.spin90')}</span>
                </label>
              </div>

              <div className="ai-result-actions">
                <button
                  type="button"
                  id="btn-launch-studio-puzzle"
                  className="btn-start-puzzle"
                  disabled={isBusy}
                  onClick={handleLaunchStudioResult}
                >
                  <Play size={17} />
                  <span>{t('studio.startPuzzleBtn', { count: pieceCount })}</span>
                </button>
                <button
                  type="button"
                  id="btn-studio-send-snap"
                  className="btn-secondary-soft"
                  onClick={() =>
                    onSendGeneratedAsSnap(
                      studioResult.imageBlob,
                      studioTitleDraft.trim() || studioResult.title
                    )
                  }
                >
                  <Send size={15} />
                  <span>{t('studio.sendMysterySnapBtn')}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="ai-idle-stage">
              <div className="snap-guest-inline-icon" aria-hidden="true">
                <Paintbrush size={24} />
              </div>
              <h3>{t('ai.studioIdleTitle')}</h3>
              <p>{t('ai.studioIdleCopy')}</p>
              <button
                type="button"
                className="btn-secondary-soft"
                onClick={onOpenImageBank}
              >
                <span>{t('ai.browseFreeBankBtn')}</span>
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
