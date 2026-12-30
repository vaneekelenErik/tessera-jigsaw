import { useState } from 'react';
import { Award, Clock, Eye, Grid3x3, Plus, RotateCcw } from 'lucide-react';

interface CompletionModalProps {
  title: string;
  elapsedSeconds: number;
  totalPieces: number;
  rows: number;
  cols: number;
  rotationEnabled: boolean;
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

  return (
    <div id="completion-reveal-card" className="completion-overlay" role="dialog" aria-label="Puzzle complete">
      <div className="completion-card">
        <div className="completion-badge">
          <Award size={20} />
          <span>Puzzle Complete</span>
        </div>

        <h2 className="completion-title">{title}</h2>
        <p className="completion-subtitle">
          Every seam has settled into place. Enjoy the finished photograph.
        </p>

        <div className="completion-stats">
          <div className="completion-stat">
            <Clock size={16} />
            <span className="stat-val">{formatDuration(elapsedSeconds)}</span>
            <span className="stat-lbl">Time</span>
          </div>
          <div className="completion-stat">
            <Grid3x3 size={16} />
            <span className="stat-val">{totalPieces}</span>
            <span className="stat-lbl">
              {cols}×{rows} · {rotationEnabled ? '90° Rot' : 'Upright'}
            </span>
          </div>
        </div>

        <div className="completion-actions">
          <button
            type="button"
            className="btn-secondary-soft"
            onClick={() => setAdmiring(true)}
          >
            <Eye size={15} />
            <span>Admire Photo</span>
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
          <button
            type="button"
            id="btn-completion-new-puzzle"
            className="btn-primary-warm"
            onClick={onNewPuzzle}
          >
            <Plus size={15} />
            <span>New Puzzle</span>
          </button>
        </div>
      </div>
    </div>
  );
}
