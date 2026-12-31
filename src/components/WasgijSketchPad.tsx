import { useCallback, useEffect, useRef, useState } from 'react';
import { Trash2, Undo2 } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

const SKETCH_COLORS = [
  { hex: '#1f1c18', label: 'Ink' },
  { hex: '#c4623a', label: 'Terracotta' },
  { hex: '#2a6fb3', label: 'Cobalt' },
  { hex: '#2f7d57', label: 'Pine' },
  { hex: '#d99b26', label: 'Ochre' },
] as const;

interface Stroke {
  color: string;
  points: Array<{ x: number; y: number }>;
}

interface WasgijSketchPadProps {
  onSketchChange: (dataUrl: string | null) => void;
}

const CANVAS_W = 640;
const CANVAS_H = 480;

export function WasgijSketchPad({ onSketchChange }: WasgijSketchPadProps) {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [color, setColor] = useState<string>(SKETCH_COLORS[0].hex);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const activeStrokeRef = useRef<Stroke | null>(null);

  const redraw = useCallback((list: Stroke[], active?: Stroke | null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#fffdf8';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

    // Subtle sketchbook dot grid so rough framing feels natural
    ctx.fillStyle = 'rgba(44, 38, 32, 0.08)';
    for (let x = 32; x < CANVAS_W; x += 48) {
      for (let y = 32; y < CANVAS_H; y += 48) {
        ctx.beginPath();
        ctx.arc(x, y, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const drawOne = (s: Stroke) => {
      if (s.points.length === 0) return;
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (s.points.length === 1) {
        ctx.beginPath();
        ctx.arc(s.points[0].x, s.points[0].y, 3.5, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      ctx.beginPath();
      ctx.moveTo(s.points[0].x, s.points[0].y);
      for (let i = 1; i < s.points.length; i++) {
        ctx.lineTo(s.points[i].x, s.points[i].y);
      }
      ctx.stroke();
    };

    for (const s of list) drawOne(s);
    if (active) drawOne(active);
  }, []);

  useEffect(() => {
    redraw(strokes, null);
    if (strokes.length === 0) {
      onSketchChange(null);
    } else if (canvasRef.current) {
      onSketchChange(canvasRef.current.toDataURL('image/png'));
    }
  }, [strokes, redraw, onSketchChange]);

  const toCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * CANVAS_W,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * CANVAS_H,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const pt = toCanvasPoint(e);
    const nextStroke: Stroke = { color, points: [pt] };
    activeStrokeRef.current = nextStroke;
    redraw(strokes, nextStroke);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic event fallback
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const active = activeStrokeRef.current;
    if (!active) return;
    e.preventDefault();
    active.points.push(toCanvasPoint(e));
    redraw(strokes, active);
  };

  const finishStroke = () => {
    const active = activeStrokeRef.current;
    if (!active) return;
    activeStrokeRef.current = null;
    setStrokes((prev) => [...prev, active]);
  };

  return (
    <div id="wasgij-sketch-pad" className="sketch-pad-wrap">
      <div className="sketch-canvas-box">
        <canvas
          ref={canvasRef}
          id="wasgij-sketch-canvas"
          width={CANVAS_W}
          height={CANVAS_H}
          className="sketch-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          aria-label={t('ai.sketchCanvasAria')}
        />
        {strokes.length === 0 && (
          <span className="sketch-empty-hint" aria-hidden="true">
            {t('ai.sketchHint')}
          </span>
        )}
      </div>

      <div className="sketch-toolbar">
        <div className="sketch-swatches" role="radiogroup" aria-label={t('ai.sketchColorAria')}>
          {SKETCH_COLORS.map((swatch) => (
            <button
              key={swatch.hex}
              type="button"
              role="radio"
              aria-checked={color === swatch.hex}
              aria-label={swatch.label}
              className={`sketch-swatch${color === swatch.hex ? ' is-active' : ''}`}
              style={{ backgroundColor: swatch.hex }}
              onClick={() => setColor(swatch.hex)}
            />
          ))}
        </div>

        <div className="sketch-actions">
          <button
            type="button"
            id="btn-sketch-undo"
            className="btn-ghost-sm"
            disabled={strokes.length === 0}
            onClick={() => setStrokes((prev) => prev.slice(0, -1))}
          >
            <Undo2 size={14} />
            <span>{t('common.undo')}</span>
          </button>
          <button
            type="button"
            id="btn-sketch-clear"
            className="btn-ghost-sm"
            disabled={strokes.length === 0}
            onClick={() => setStrokes([])}
          >
            <Trash2 size={14} />
            <span>{t('ai.sketchClear')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
