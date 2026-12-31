import { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Award,
  Clock,
  Columns2,
  Eye,
  Grid3x3,
  Plus,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type { ActiveWasgijContext, AiPuzzleMeta } from '../types/puzzle';
import {
  SNAP_REACTION_EMOJIS,
  type ActiveMysterySnapContext,
} from '../types/social';
import type { AuthScreenMode } from './AuthScreen';

interface CompletionModalProps {
  title: string;
  elapsedSeconds: number;
  totalPieces: number;
  rows: number;
  cols: number;
  rotationEnabled: boolean;
  mysteryContext?: ActiveMysterySnapContext;
  wasgijContext?: ActiveWasgijContext;
  solutionImageUrl?: string;
  aiMeta?: AiPuzzleMeta;
  user?: User | null;
  myReaction?: string;
  reactionStatus?: 'idle' | 'saving' | 'saved' | 'error';
  onReact?: (emoji: string) => void;
  onSendSnapBack?: () => void;
  onOpenAuth?: (mode: AuthScreenMode) => void;
  onReplay: () => void;
  onNewPuzzle: () => void;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function CompletionModal({
  title,
  elapsedSeconds,
  totalPieces,
  rows,
  cols,
  rotationEnabled,
  mysteryContext,
  wasgijContext,
  solutionImageUrl,
  aiMeta,
  user,
  myReaction,
  reactionStatus = 'idle',
  onReact,
  onSendSnapBack,
  onOpenAuth,
  onReplay,
  onNewPuzzle,
}: CompletionModalProps) {
  const { t } = useI18n();
  const [admiring, setAdmiring] = useState(false);
  const [compareMode, setCompareMode] = useState<'slider' | 'side'>('slider');
  const [sliderPct, setSliderPct] = useState(50);

  if (admiring) {
    return (
      <div className="completion-admire-bar">
        <button
          type="button"
          className="hud-pill-btn"
          onClick={() => setAdmiring(false)}
        >
          <Award size={15} />
          <span>{t('completion.showSummary')}</span>
        </button>
      </div>
    );
  }

  const isMystery = Boolean(mysteryContext);
  const isWasgij = Boolean(wasgijContext && solutionImageUrl);
  const snap = mysteryContext?.snap;
  const unlockedCaption = mysteryContext?.unlockedCaption?.trim() || '';
  const attempts = mysteryContext?.attempts ?? [];

  return (
    <div id="completion-reveal-card" className="completion-overlay" role="dialog" aria-label={t('completion.dialogAria')}>
      <div className={`completion-card${isMystery ? ' is-mystery-reveal' : ''}${isWasgij ? ' is-wasgij-reveal' : ''}`}>
        <div className="completion-badge">
          {isMystery || isWasgij ? <Sparkles size={18} /> : <Award size={20} />}
          <span>
            {isMystery
              ? t('completion.mysteryBadge')
              : isWasgij
                ? t('completion.wasgijBadge')
                : t('completion.puzzleBadge')}
          </span>
        </div>

        <h2 className="completion-title">
          {isMystery && snap ? t('completion.fromSender', { name: snap.senderName }) : title}
        </h2>

        {isMystery && unlockedCaption ? (
          <blockquote className="mystery-reveal-caption">
            “{unlockedCaption}”
          </blockquote>
        ) : isWasgij && wasgijContext ? (
          <p className="completion-subtitle">“{wasgijContext.boxTagline}”</p>
        ) : (
          <p className="completion-subtitle">
            {t('completion.allConnected', { count: totalPieces })}
          </p>
        )}

        {/* Wasgij Clue vs. Solution Interactive Reveal */}
        {isWasgij && wasgijContext && solutionImageUrl && (
          <div id="wasgij-reveal-compare" className="wasgij-compare-block">
            <div className="wasgij-compare-bar">
              <div className="wasgij-compare-toggle" role="tablist">
                <button
                  type="button"
                  id="btn-compare-slider"
                  role="tab"
                  aria-selected={compareMode === 'slider'}
                  className={`wasgij-compare-tab${compareMode === 'slider' ? ' is-active' : ''}`}
                  onClick={() => setCompareMode('slider')}
                >
                  <SlidersHorizontal size={12} />
                  <span>{t('completion.compareSlider')}</span>
                </button>
                <button
                  type="button"
                  id="btn-compare-side"
                  role="tab"
                  aria-selected={compareMode === 'side'}
                  className={`wasgij-compare-tab${compareMode === 'side' ? ' is-active' : ''}`}
                  onClick={() => setCompareMode('side')}
                >
                  <Columns2 size={12} />
                  <span>{t('completion.compareSideBySide')}</span>
                </button>
              </div>
            </div>

            {compareMode === 'slider' ? (
              <div className="wasgij-compare-stage">
                <img
                  src={solutionImageUrl}
                  alt={t('completion.solutionLabel')}
                  className="wasgij-compare-base"
                  draggable={false}
                />
                <div
                  className="wasgij-compare-clue-layer"
                  style={{ clipPath: `inset(0 ${100 - sliderPct}% 0 0)` }}
                >
                  <img
                    src={wasgijContext.clueImageUrl}
                    alt={t('completion.boxClueLabel')}
                    draggable={false}
                  />
                </div>
                <div
                  className="wasgij-compare-divider"
                  style={{ left: `${sliderPct}%` }}
                  aria-hidden="true"
                >
                  <span className="wasgij-compare-knob">↔</span>
                </div>
                <span className="wasgij-compare-tag is-left">{t('completion.boxClueLabel')}</span>
                <span className="wasgij-compare-tag is-right">{t('completion.solutionLabel')}</span>
                <input
                  id="wasgij-compare-slider"
                  type="range"
                  min={0}
                  max={100}
                  value={sliderPct}
                  onChange={(e) => setSliderPct(Number(e.target.value))}
                  className="wasgij-compare-range"
                  aria-label={t('completion.compareSliderAria')}
                />
              </div>
            ) : (
              <div className="wasgij-compare-side-grid">
                <figure className="wasgij-compare-figure">
                  <img src={wasgijContext.clueImageUrl} alt={t('completion.boxClueLabel')} />
                  <figcaption>{t('completion.boxClueLabel')}</figcaption>
                </figure>
                <figure className="wasgij-compare-figure">
                  <img src={solutionImageUrl} alt={t('completion.solutionLabel')} />
                  <figcaption>{t('completion.solutionLabel')}</figcaption>
                </figure>
              </div>
            )}
          </div>
        )}

        <div className="completion-stats">
          <div className="completion-stat">
            <Clock size={16} />
            <span className="stat-val">{formatDuration(elapsedSeconds)}</span>
            <span className="stat-lbl">{t('completion.yourTime')}</span>
          </div>
          <div className="completion-stat">
            <Grid3x3 size={16} />
            <span className="stat-val">{totalPieces}</span>
            <span className="stat-lbl">
              {cols}×{rows} · {rotationEnabled ? t('common.turns90') : t('common.upright')}
            </span>
          </div>
        </div>

        {aiMeta?.synthIdPresent && (
          <p className="completion-synthid-note">{t('completion.synthIdNote')}</p>
        )}

        {/* Mystery Snap Emoji Reaction Bar */}
        {isMystery && (
          <div className="mystery-reaction-block">
            <span className="mystery-reaction-label">
              {user ? t('completion.reactLabel') : t('completion.reactGuestLabel')}
            </span>
            {user ? (
              <>
                <div className="mystery-reaction-row" role="group" aria-label={t('completion.reactionsAria')}>
                  {SNAP_REACTION_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      className={`mystery-emoji-btn${myReaction === emoji ? ' is-selected' : ''}`}
                      onClick={() => onReact?.(emoji)}
                      aria-label={t('completion.reactWithAria', { emoji })}
                      aria-pressed={myReaction === emoji}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
                {reactionStatus !== 'idle' && (
                  <span
                    className={`mystery-reaction-status is-${reactionStatus}`}
                    role={reactionStatus === 'error' ? 'alert' : 'status'}
                  >
                    {reactionStatus === 'saving'
                      ? t('completion.sendingReaction')
                      : reactionStatus === 'saved' && myReaction
                        ? t('completion.sentReaction', {
                            emoji: myReaction,
                            name: snap?.senderName || t('common.friend'),
                          })
                        : reactionStatus === 'error'
                          ? t('completion.reactionError')
                          : ''}
                  </span>
                )}
              </>
            ) : (
              <button
                type="button"
                className="btn-secondary-soft"
                onClick={() => onOpenAuth?.('signup')}
              >
                {t('auth.ctaGoogleSignIn')}
              </button>
            )}
          </div>
        )}

        {/* Group / Friend Solve Leaderboard */}
        {isMystery && attempts.length > 0 && (
          <div className="mystery-leaderboard">
            <div className="mystery-leaderboard-head">
              <Trophy size={13} />
              <span>
                {attempts.length === 1
                  ? t('completion.unlockedBySingular', { count: attempts.length })
                  : t('completion.unlockedByPlural', { count: attempts.length })}
              </span>
            </div>
            <ul className="mystery-leaderboard-list">
              {attempts.slice(0, 5).map((att, idx) => (
                <li key={att.solverId} className="mystery-leaderboard-item">
                  <span className="mystery-lb-rank">#{idx + 1}</span>
                  <span className="mystery-lb-name">{att.solverName}</span>
                  {att.reactionEmoji && (
                    <span className="mystery-lb-emoji" aria-hidden="true">
                      {att.reactionEmoji}
                    </span>
                  )}
                  <span className="mystery-lb-time mono-num">
                    {formatDuration(att.elapsedSeconds)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="completion-actions">
          <button
            type="button"
            className="btn-secondary-soft"
            onClick={() => setAdmiring(true)}
          >
            <Eye size={15} />
            <span>{t('completion.admire')}</span>
          </button>
          <button
            type="button"
            id="btn-replay-puzzle"
            className="btn-secondary-soft"
            onClick={onReplay}
          >
            <RotateCcw size={15} />
            <span>{t('completion.replay')}</span>
          </button>
          {isMystery && onSendSnapBack ? (
            <button
              type="button"
              id="btn-send-snap-back"
              className="btn-primary-warm"
              onClick={onSendSnapBack}
            >
              <Send size={15} />
              <span>{t('completion.sendOneBack')}</span>
            </button>
          ) : (
            <button
              type="button"
              id="btn-completion-new-puzzle"
              className="btn-primary-warm"
              onClick={onNewPuzzle}
            >
              <Plus size={15} />
              <span>{t('completion.newPuzzle')}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
