import { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Award,
  Clock,
  Eye,
  Grid3x3,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Trophy,
} from 'lucide-react';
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
  user,
  myReaction,
  reactionStatus = 'idle',
  onReact,
  onSendSnapBack,
  onOpenAuth,
  onReplay,
  onNewPuzzle,
}: CompletionModalProps) {
  const [admiring, setAdmiring] = useState(false);

  if (admiring) {
    return (
      <div className="completion-admire-bar">
        <button
          type="button"
          className="hud-pill-btn"
          onClick={() => setAdmiring(false)}
        >
          <Award size={15} />
          <span>Show Summary</span>
        </button>
      </div>
    );
  }

  const isMystery = Boolean(mysteryContext);
  const snap = mysteryContext?.snap;
  const unlockedCaption = mysteryContext?.unlockedCaption?.trim() || '';
  const attempts = mysteryContext?.attempts ?? [];

  return (
    <div id="completion-reveal-card" className="completion-overlay" role="dialog" aria-label="Puzzle complete">
      <div className={`completion-card${isMystery ? ' is-mystery-reveal' : ''}`}>
        <div className="completion-badge">
          {isMystery ? <Sparkles size={18} /> : <Award size={20} />}
          <span>{isMystery ? 'Mystery Snap Unlocked!' : 'Puzzle Complete'}</span>
        </div>

        <h2 className="completion-title">
          {isMystery && snap ? `From ${snap.senderName}` : title}
        </h2>

        {isMystery && unlockedCaption ? (
          <blockquote className="mystery-reveal-caption">
            “{unlockedCaption}”
          </blockquote>
        ) : (
          <p className="completion-subtitle">
            All {totalPieces} pieces connected.
          </p>
        )}

        <div className="completion-stats">
          <div className="completion-stat">
            <Clock size={16} />
            <span className="stat-val">{formatDuration(elapsedSeconds)}</span>
            <span className="stat-lbl">Your Time</span>
          </div>
          <div className="completion-stat">
            <Grid3x3 size={16} />
            <span className="stat-val">{totalPieces}</span>
            <span className="stat-lbl">
              {cols}×{rows} · {rotationEnabled ? '90° Turns' : 'Upright'}
            </span>
          </div>
        </div>

        {/* Mystery Snap Emoji Reaction Bar */}
        {isMystery && (
          <div className="mystery-reaction-block">
            <span className="mystery-reaction-label">
              {user ? 'React to this Snap' : 'Sign in to send a reaction & post your time'}
            </span>
            {user ? (
              <>
                <div className="mystery-reaction-row" role="group" aria-label="Emoji reactions">
                  {SNAP_REACTION_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      className={`mystery-emoji-btn${myReaction === emoji ? ' is-selected' : ''}`}
                      onClick={() => onReact?.(emoji)}
                      aria-label={`React with ${emoji}`}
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
                      ? 'Sending reaction…'
                      : reactionStatus === 'saved' && myReaction
                        ? `Sent ${myReaction} to ${snap?.senderName || 'sender'}!`
                        : reactionStatus === 'error'
                          ? 'Could not save reaction — tap again to retry.'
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
                Sign in with Google
              </button>
            )}
          </div>
        )}

        {/* Group / Friend Solve Leaderboard */}
        {isMystery && attempts.length > 0 && (
          <div className="mystery-leaderboard">
            <div className="mystery-leaderboard-head">
              <Trophy size={13} />
              <span>Unlocked by {attempts.length} {attempts.length === 1 ? 'player' : 'players'}</span>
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
            <span>Admire</span>
          </button>
          <button
            type="button"
            id="btn-replay-puzzle"
            className="btn-secondary-soft"
            onClick={onReplay}
          >
            <RotateCcw size={15} />
            <span>Replay</span>
          </button>
          {isMystery && onSendSnapBack ? (
            <button
              type="button"
              id="btn-send-snap-back"
              className="btn-primary-warm"
              onClick={onSendSnapBack}
            >
              <Send size={15} />
              <span>Send One Back</span>
            </button>
          ) : (
            <button
              type="button"
              id="btn-completion-new-puzzle"
              className="btn-primary-warm"
              onClick={onNewPuzzle}
            >
              <Plus size={15} />
              <span>New Puzzle</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
