import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { BakedPuzzleAtlasResult, RotationAngle } from '../types/puzzle';
import { useI18n } from '../i18n/I18nContext';

interface FloatingPieceGhostProps {
  baked: BakedPuzzleAtlasResult;
  pieceId: number;
  rotation: RotationAngle;
  clientX: number;
  clientY: number;
  targetLabel?: string | null;
  hintLabel?: string | null;
}

const GHOST_SIZE = 74;

/**
 * Crisp floating piece preview rendered in a document.body portal (z-index: 80)
 * so dragged pieces remain clearly visible ABOVE frosted-glass trays during
 * tray-to-tray sorting and board-to-tray returns.
 */
export function FloatingPieceGhost({
  baked,
  pieceId,
  rotation,
  clientX,
  clientY,
  targetLabel,
  hintLabel,
}: FloatingPieceGhostProps) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frame = baked.frames[pieceId];
  const atlas = frame ? baked.atlases[frame.atlasIndex] : undefined;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !frame || !atlas) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.round(GHOST_SIZE * dpr);
    canvas.height = Math.round(GHOST_SIZE * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, GHOST_SIZE, GHOST_SIZE);

    const scale = Math.min((GHOST_SIZE - 8) / frame.w, (GHOST_SIZE - 8) / frame.h);
    const drawW = frame.w * scale;
    const drawH = frame.h * scale;

    ctx.save();
    ctx.translate(GHOST_SIZE / 2, GHOST_SIZE / 2);
    ctx.rotate((rotation * Math.PI) / 180);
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
  }, [atlas, frame, rotation]);

  if (!frame || !atlas) return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
  const safeX = Math.max(46, Math.min(vw - 46, clientX));
  const safeY = Math.max(44, Math.min(vh - 68, clientY));

  return createPortal(
    <div
      className="floating-piece-ghost"
      style={{
        transform: `translate3d(${safeX}px, ${safeY}px, 0)`,
      }}
      aria-hidden="true"
    >
      <div className={`floating-piece-chip${targetLabel ? ' has-target' : ''}`}>
        <canvas
          ref={canvasRef}
          width={GHOST_SIZE}
          height={GHOST_SIZE}
          className="floating-piece-canvas"
        />
      </div>
      {targetLabel && (
        <span className="floating-piece-badge">{t('tray.dropInto', { tray: targetLabel })}</span>
      )}
      {!targetLabel && hintLabel && (
        <span className="floating-piece-badge is-subtle">{hintLabel}</span>
      )}
    </div>,
    document.body
  );
}
