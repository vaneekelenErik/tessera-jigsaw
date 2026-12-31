import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Compass, Play, Sparkles, X } from 'lucide-react';
import { useI18n, type TranslationKey } from '../i18n/I18nContext';
import type { ComplexityTier, ImageBankCategory } from '../types/puzzle';
import {
  COMPLEXITY_TIERS,
  FEATURED_SHELF_IDS,
  getTodaysFeaturedWasgij,
  IMAGE_BANK_CATALOG,
  IMAGE_BANK_CATEGORIES,
  type DailyFeaturedWasgijItem,
  type ImageBankItem,
} from '../data/imageBank';

const CATEGORY_LABEL_KEYS: Record<ImageBankCategory, TranslationKey> = {
  villages: 'bank.catVillages',
  nature: 'bank.catNature',
  comics: 'bank.catComics',
  patterns: 'bank.catPatterns',
};

const COMPLEXITY_LABEL_KEYS: Record<ComplexityTier, TranslationKey> = {
  relaxing: 'bank.tierRelaxing',
  balanced: 'bank.tierBalanced',
  challenging: 'bank.tierChallenging',
  brutal: 'bank.tierBrutal',
};

interface ImageBankSheetProps {
  isOpen: boolean;
  initialCategory?: ImageBankCategory | 'all';
  initialComplexity?: ComplexityTier | 'all';
  selectedItemId?: string | null;
  onSelectTemplate: (item: ImageBankItem) => void;
  onPlayDailyFeatured: (daily: DailyFeaturedWasgijItem) => void;
  onClose: () => void;
}

export function ImageBankSheet({
  isOpen,
  initialCategory = 'all',
  initialComplexity = 'all',
  selectedItemId,
  onSelectTemplate,
  onPlayDailyFeatured,
  onClose,
}: ImageBankSheetProps) {
  const { locale, t } = useI18n();
  const [category, setCategory] = useState<ImageBankCategory | 'all'>(initialCategory);
  const [complexity, setComplexity] = useState<ComplexityTier | 'all'>(initialComplexity);
  const daily = useMemo(() => getTodaysFeaturedWasgij(), []);

  useEffect(() => {
    if (isOpen) {
      setCategory(initialCategory);
      setComplexity(initialComplexity);
    }
  }, [isOpen, initialCategory, initialComplexity]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  const filtered = useMemo(() => {
    return IMAGE_BANK_CATALOG.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (complexity !== 'all' && item.complexityTier !== complexity) return false;
      return true;
    });
  }, [category, complexity]);

  if (!isOpen) return null;

  const showDailyPin = category === 'all' && complexity === 'all';

  return createPortal(
    <div
      id="image-bank-backdrop"
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('bank.sheetTitle')}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div id="image-bank-sheet" className="image-bank-sheet">
        <div className="sheet-drag-handle" aria-hidden="true" />

        <div className="image-bank-header">
          <div className="image-bank-title-row">
            <h2>{t('bank.sheetTitle')}</h2>
            <span className="image-bank-count mono-num">{filtered.length}</span>
          </div>
          <button
            type="button"
            id="btn-close-image-bank"
            className="modal-close-btn"
            onClick={onClose}
            aria-label={t('common.close')}
          >
            <X size={18} />
          </button>
        </div>

        {/* Sticky 2-Row Filter Bar: Theme + Visual Complexity */}
        <div className="image-bank-filters">
          <div className="bank-filter-row" role="group" aria-label={t('bank.filterThemeAria')}>
            <button
              type="button"
              id="btn-bank-cat-all"
              className={`bank-filter-chip${category === 'all' ? ' is-active' : ''}`}
              onClick={() => setCategory('all')}
            >
              {t('bank.allThemes')}
            </button>
            {IMAGE_BANK_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                id={`btn-bank-cat-${cat}`}
                className={`bank-filter-chip${category === cat ? ' is-active' : ''}`}
                onClick={() => setCategory(cat)}
              >
                {t(CATEGORY_LABEL_KEYS[cat])}
              </button>
            ))}
          </div>

          <div className="bank-filter-row" role="group" aria-label={t('bank.filterComplexityAria')}>
            <button
              type="button"
              id="btn-bank-tier-all"
              className={`bank-filter-chip${complexity === 'all' ? ' is-active' : ''}`}
              onClick={() => setComplexity('all')}
            >
              {t('bank.allLevels')}
            </button>
            {COMPLEXITY_TIERS.map((tier) => (
              <button
                key={tier}
                type="button"
                id={`btn-bank-tier-${tier}`}
                className={`bank-filter-chip${complexity === tier ? ' is-active' : ''}`}
                onClick={() => setComplexity(tier)}
              >
                <span className={`complexity-dot is-${tier}`} aria-hidden="true" />
                <span>{t(COMPLEXITY_LABEL_KEYS[tier])}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="image-bank-scroll">
          {showDailyPin && (
            <div id="sheet-daily-featured-card" className="daily-featured-banner">
              <img
                src={daily.clueThumbUrl}
                alt={daily.title[locale]}
                className="daily-featured-thumb"
                loading="lazy"
              />
              <div className="daily-featured-copy">
                <span className="daily-featured-eyebrow">
                  <Sparkles size={12} />
                  <span>{t('bank.dailyBadge')}</span>
                </span>
                <h3>{daily.title[locale]}</h3>
                <p>{daily.boxTagline[locale]}</p>
              </div>
              <button
                type="button"
                id="btn-sheet-play-daily"
                className="btn-primary-warm daily-featured-cta"
                onClick={() => {
                  onClose();
                  onPlayDailyFeatured(daily);
                }}
              >
                <Play size={14} />
                <span>{t('bank.playDailyBtn')}</span>
              </button>
            </div>
          )}

          <div className="image-bank-grid">
            {filtered.map((item) => (
              <button
                key={item.id}
                type="button"
                id={`btn-bank-item-${item.id}`}
                className={`bank-card${selectedItemId === item.id ? ' is-selected' : ''}`}
                onClick={() => {
                  onSelectTemplate(item);
                  onClose();
                }}
              >
                <div className="bank-card-media">
                  <img
                    src={item.thumbUrl}
                    alt={item.title[locale]}
                    loading="lazy"
                    decoding="async"
                  />
                  <span className={`bank-tier-pill is-${item.complexityTier}`}>
                    <span className={`complexity-dot is-${item.complexityTier}`} aria-hidden="true" />
                    <span>{t(COMPLEXITY_LABEL_KEYS[item.complexityTier])}</span>
                  </span>
                </div>
                <div className="bank-card-body">
                  <strong className="bank-card-title">{item.title[locale]}</strong>
                  <span className="bank-card-meta">
                    {t(CATEGORY_LABEL_KEYS[item.category])} · {item.recommendedPieces}{' '}
                    {t('common.pcsShort')}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

interface ImageBankShelfProps {
  selectedItemId?: string | null;
  onSelectTemplate: (item: ImageBankItem) => void;
  onPlayDailyFeatured: (daily: DailyFeaturedWasgijItem) => void;
  onOpenSheet: (category?: ImageBankCategory | 'all') => void;
}

export function ImageBankShelf({
  selectedItemId,
  onSelectTemplate,
  onPlayDailyFeatured,
  onOpenSheet,
}: ImageBankShelfProps) {
  const { locale, t } = useI18n();
  const daily = useMemo(() => getTodaysFeaturedWasgij(), []);

  const shelfCards = useMemo(() => {
    const byId = new Map(IMAGE_BANK_CATALOG.map((item) => [item.id, item]));
    const picked = FEATURED_SHELF_IDS.map((id) => byId.get(id)).filter(
      (x): x is ImageBankItem => Boolean(x)
    );
    // Add 2 extra varied items for mobile horizontal scroll peek
    const extra = IMAGE_BANK_CATALOG.filter((item) => !picked.some((p) => p.id === item.id)).slice(
      0,
      2
    );
    return [...picked, ...extra];
  }, []);

  return (
    <section
      id="image-bank-shelf"
      className="image-bank-shelf"
      aria-label={t('bank.shelfAria')}
    >
      <div className="bank-shelf-header">
        <div className="bank-shelf-title-wrap">
          <span className="section-eyebrow">{t('bank.shelfHeading')}</span>
          <span className="bank-shelf-pill mono-num">{t('bank.shelfCountPill')}</span>
        </div>

        <div className="bank-shelf-shortcuts">
          <div className="bank-shelf-theme-pills">
            {IMAGE_BANK_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                className="bank-quick-theme-btn"
                onClick={() => onOpenSheet(cat)}
              >
                {t(CATEGORY_LABEL_KEYS[cat])}
              </button>
            ))}
          </div>
          <button
            type="button"
            id="btn-shelf-browse-all"
            className="bank-browse-all-btn"
            onClick={() => onOpenSheet('all')}
          >
            <span>{t('bank.browseAllBtn')}</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </div>

      {/* Today's Featured AI Wasgij Spotlight (0 Credits) */}
      <div id="home-daily-featured-card" className="daily-featured-banner is-shelf">
        <img
          src={daily.clueThumbUrl}
          alt={daily.title[locale]}
          className="daily-featured-thumb"
          loading="lazy"
        />
        <div className="daily-featured-copy">
          <span className="daily-featured-eyebrow">
            <Sparkles size={12} />
            <span>{t('bank.dailyBadge')}</span>
          </span>
          <h3>{daily.title[locale]}</h3>
          <p>{daily.boxTagline[locale]}</p>
        </div>
        <button
          type="button"
          id="btn-home-play-daily"
          className="btn-primary-warm daily-featured-cta"
          onClick={() => onPlayDailyFeatured(daily)}
        >
          <Play size={14} />
          <span>{t('bank.playDailyBtn')}</span>
        </button>
      </div>

      {/* Curated Preview Row (4-col grid on desktop, horizontal peek strip on mobile) */}
      <div className="bank-peek-strip">
        {shelfCards.map((item, idx) => (
          <button
            key={item.id}
            type="button"
            id={`btn-shelf-card-${item.id}`}
            className={`bank-card${selectedItemId === item.id ? ' is-selected' : ''}${idx >= 4 ? ' is-mobile-only-peek' : ''}`}
            onClick={() => {
              onSelectTemplate(item);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            <div className="bank-card-media">
              <img
                src={item.thumbUrl}
                alt={item.title[locale]}
                loading="lazy"
                decoding="async"
              />
              <span className={`bank-tier-pill is-${item.complexityTier}`}>
                <span className={`complexity-dot is-${item.complexityTier}`} aria-hidden="true" />
                <span>{t(COMPLEXITY_LABEL_KEYS[item.complexityTier])}</span>
              </span>
            </div>
            <div className="bank-card-body">
              <strong className="bank-card-title">{item.title[locale]}</strong>
              <span className="bank-card-meta">
                {t(CATEGORY_LABEL_KEYS[item.category])} · {item.recommendedPieces}{' '}
                {t('common.pcsShort')}
              </span>
            </div>
          </button>
        ))}

        {/* Mobile End-Cap Card */}
        <button
          type="button"
          className="bank-card bank-endcap-card"
          onClick={() => onOpenSheet('all')}
        >
          <div className="bank-endcap-inner">
            <Compass size={22} />
            <strong>{t('bank.seeAll32')}</strong>
            <span>{t('bank.endcapSub')}</span>
          </div>
        </button>
      </div>
    </section>
  );
}
