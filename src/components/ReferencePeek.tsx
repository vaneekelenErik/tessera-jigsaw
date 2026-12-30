import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye, GripHorizontal, Maximize2, Minimize2, X } from 'lucide-react';

interface ReferencePeekProps {
  imageUrl: string;
  title: string;
  onGhostOpacityChange: (alpha: number) => void;
}

/**
 * PRD 3.5 Reference Image Peek:
 * - Press-and-hold thumbnail button overlays a ghosted reference image over the puzzle board.
 * - Quick tap/click opens a movable floating Picture-in-Picture reference window.
 */
export function ReferencePeek({
  imageUrl,
  title,
  onGhostOpacityChange,
}: ReferencePeekProps) {
  const [pipOpen, setPipOpen] = useState(false);
  const [pipLarge, setPipLarge] = useState(false);
  const [isHoldingGhost, setIsHoldingGhost] = useState(false);
  const [pipPos, setPipPos] = useState(() => ({
    x: 12,
    y:
      typeof window !== 'undefined'
        ? Math.max(72, Math.min(window.innerHeight - 260, Math.round(window.innerHeight * 0.42)))
        : 180,
  }));

  const holdTimerRef = useRef<number | null>(null);
  const heldTriggeredRef = useRef(false);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
      onGhostOpacityChange(0);
    };
  }, [onGhostOpacityChange]);

  const handleThumbPointerDown = () => {
    heldTriggeredRef.current = false;
    holdTimerRef.current = window.setTimeout(() => {
      heldTriggeredRef.current = true;
      setIsHoldingGhost(true);
      onGhostOpacityChange(0.36);
    }, 180);
  };

  const handleThumbPointerUpOrLeave = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (heldTriggeredRef.current) {
      setIsHoldingGhost(false);
      onGhostOpacityChange(0);
    }
  };

  const handleThumbClick = () => {
    if (heldTriggeredRef.current) {
      heldTriggeredRef.current = false;
      return;
    }
    setPipOpen((v) => !v);
  };

  // Drag floating PiP reference window
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      const minW = Math.min(200, window.innerWidth - 24);
      const nx = Math.max(8, Math.min(window.innerWidth - minW - 8, dragRef.current.origX + (e.clientX - dragRef.current.startX)));
      const ny = Math.max(56, Math.min(window.innerHeight - 150, dragRef.current.origY + (e.clientY - dragRef.current.startY)));
      setPipPos({ x: nx, y: ny });
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, []);

  return (
    <>
      <button
        type="button"
        id="btn-reference-peek"
        className={`reference-peek-btn${isHoldingGhost ? ' is-peeking' : ''}${pipOpen ? ' is-active' : ''}`}
        onPointerDown={handleThumbPointerDown}
        onPointerUp={handleThumbPointerUpOrLeave}
        onPointerCancel={handleThumbPointerUpOrLeave}
        onPointerLeave={handleThumbPointerUpOrLeave}
        onContextMenu={(e) => e.preventDefault()}
        onClick={handleThumbClick}
        title="Hold to ghost over board · Tap for floating preview"
        aria-label="Reference image peek: hold for board overlay or tap for preview window"
      >
        <img src={imageUrl} alt={title} className="reference-peek-thumb" draggable={false} />
        <span className="reference-peek-badge">
          <Eye size={11} />
          <span className="reference-peek-label">{isHoldingGhost ? 'Peeking' : 'Peek'}</span>
        </span>
      </button>

      {pipOpen &&
        createPortal(
          <div
            id="reference-pip-window"
            className={`reference-pip${pipLarge ? ' is-large' : ''}`}
            style={{ left: `${pipPos.x}px`, top: `${pipPos.y}px` }}
          >
            <div
              className="reference-pip-header"
              onPointerDown={(e) => {
                e.preventDefault();
                dragRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: pipPos.x,
                  origY: pipPos.y,
                };
              }}
            >
              <span className="reference-pip-title">
                <GripHorizontal size={14} />
                <span>Reference</span>
              </span>
              <div className="reference-pip-actions">
                <button
                  type="button"
                  className="tray-mini-btn"
                  onClick={() => setPipLarge((v) => !v)}
                  aria-label={pipLarge ? 'Shrink reference preview' : 'Enlarge reference preview'}
                >
                  {pipLarge ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                </button>
                <button
                  type="button"
                  className="tray-mini-btn"
                  onClick={() => setPipOpen(false)}
                  aria-label="Close reference preview"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
            <div className="reference-pip-body">
              <img src={imageUrl} alt={title} draggable={false} />
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
