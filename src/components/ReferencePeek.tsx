import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye, GripHorizontal, Lightbulb, Maximize2, Minimize2, Sparkles, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type { ActiveWasgijContext } from '../types/puzzle';

interface ReferencePeekProps {
  imageUrl: string;
  title: string;
  wasgijContext?: ActiveWasgijContext;
  onWasgijHintUnlock?: (count: 0 | 1 | 2 | 3) => void;
  onGhostOpacityChange: (alpha: number) => void;
}

/**
 * PRD 3.5 Reference Image Peek + Wasgij Box Cover Peek:
 * - Classic mode: press-and-hold overlays a ghosted reference image; quick tap opens floating PiP.
 * - Wasgij mode: Ghost Overlay is strictly disabled; shows the Box Cover Clue + tagline +
 *   sequential 3-Hint Folded Leaflet (with 1-step confirmation so players never spoil accidentally).
 */
export function ReferencePeek({
  imageUrl,
  title,
  wasgijContext,
  onWasgijHintUnlock,
  onGhostOpacityChange,
}: ReferencePeekProps) {
  const { t } = useI18n();
  const isWasgij = Boolean(wasgijContext);
  const displayUrl = wasgijContext ? wasgijContext.clueImageUrl : imageUrl;

  const [pipOpen, setPipOpen] = useState(false);
  const [pipLarge, setPipLarge] = useState(false);
  const [isHoldingGhost, setIsHoldingGhost] = useState(false);
  const [confirmingHint, setConfirmingHint] = useState(false);
  const [pipPos, setPipPos] = useState(() => ({
    x: 12,
    y:
      typeof window !== 'undefined'
        ? Math.max(72, Math.min(window.innerHeight - 300, Math.round(window.innerHeight * 0.34)))
        : 160,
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
    // Zero-spoiler invariant: never allow press-and-hold Ghost Overlay in Wasgij mode
    if (isWasgij) return;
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
    setConfirmingHint(false);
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

  const unlockedCount = wasgijContext?.unlockedHintCount ?? 0;
  const unlockedHints = wasgijContext ? wasgijContext.hintsLeaflet.slice(0, unlockedCount) : [];
  const nextHintNum = unlockedCount + 1;

  const handleConfirmRevealHint = () => {
    if (!wasgijContext || unlockedCount >= 3) return;
    const next = Math.min(3, unlockedCount + 1) as 0 | 1 | 2 | 3;
    setConfirmingHint(false);
    onWasgijHintUnlock?.(next);
  };

  return (
    <>
      <button
        type="button"
        id="btn-reference-peek"
        className={`reference-peek-btn${isHoldingGhost ? ' is-peeking' : ''}${pipOpen ? ' is-active' : ''}${isWasgij ? ' is-wasgij-clue' : ''}`}
        onPointerDown={handleThumbPointerDown}
        onPointerUp={handleThumbPointerUpOrLeave}
        onPointerCancel={handleThumbPointerUpOrLeave}
        onPointerLeave={handleThumbPointerUpOrLeave}
        onContextMenu={(e) => e.preventDefault()}
        onClick={handleThumbClick}
        title={isWasgij ? t('peek.boxClueTitle') : t('peek.title')}
        aria-label={isWasgij ? t('peek.boxClueAria') : t('peek.aria')}
      >
        <img src={displayUrl} alt={title} className="reference-peek-thumb" draggable={false} />
        <span className="reference-peek-badge">
          {isWasgij ? <Sparkles size={11} /> : <Eye size={11} />}
          <span className="reference-peek-label">
            {isWasgij
              ? t('peek.boxClue')
              : isHoldingGhost
                ? t('peek.peeking')
                : t('peek.peek')}
          </span>
        </span>
      </button>

      {pipOpen &&
        createPortal(
          <div
            id="reference-pip-window"
            className={`reference-pip${pipLarge ? ' is-large' : ''}${isWasgij ? ' is-wasgij-pip' : ''}`}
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
                <span>{isWasgij ? t('peek.boxClue') : t('peek.reference')}</span>
              </span>
              <div className="reference-pip-actions">
                <button
                  type="button"
                  className="tray-mini-btn"
                  onClick={() => setPipLarge((v) => !v)}
                  aria-label={pipLarge ? t('peek.shrinkAria') : t('peek.enlargeAria')}
                >
                  {pipLarge ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                </button>
                <button
                  type="button"
                  className="tray-mini-btn"
                  onClick={() => setPipOpen(false)}
                  aria-label={t('peek.closeAria')}
                >
                  <X size={14} />
                </button>
              </div>
            </div>
            <div className="reference-pip-body">
              <img src={displayUrl} alt={title} draggable={false} />
              {wasgijContext && (
                <div className="wasgij-pip-meta">
                  <p className="wasgij-pip-tagline">“{wasgijContext.boxTagline}”</p>
                  <div id="wasgij-hints-leaflet" className="wasgij-hints-leaflet">
                    <div className="wasgij-hints-head">
                      <Lightbulb size={13} />
                      <span>{t('peek.hintsTitle')}</span>
                      <span className="mono-num wasgij-hints-counter">{unlockedCount}/3</span>
                    </div>

                    {unlockedHints.length > 0 && (
                      <ol className="wasgij-hints-list">
                        {unlockedHints.map((hint, idx) => (
                          <li key={idx} className="wasgij-hint-item">
                            <span className="wasgij-hint-num mono-num">{idx + 1}</span>
                            <span>{hint}</span>
                          </li>
                        ))}
                      </ol>
                    )}

                    {unlockedCount < 3 ? (
                      confirmingHint ? (
                        <div className="wasgij-hint-confirm">
                          <span>{t('peek.confirmHintCopy')}</span>
                          <div className="wasgij-hint-confirm-actions">
                            <button
                              type="button"
                              id="btn-wasgij-confirm-hint"
                              className="btn-primary-warm btn-xs"
                              onClick={handleConfirmRevealHint}
                            >
                              {t('peek.confirmReveal')}
                            </button>
                            <button
                              type="button"
                              className="btn-ghost-sm btn-xs"
                              onClick={() => setConfirmingHint(false)}
                            >
                              {t('common.cancel')}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          id="btn-wasgij-reveal-hint"
                          className="wasgij-reveal-hint-btn"
                          onClick={() => setConfirmingHint(true)}
                        >
                          <Lightbulb size={13} />
                          <span>{t('peek.revealHintBtn', { n: nextHintNum })}</span>
                        </button>
                      )
                    ) : (
                      <p className="wasgij-hints-done">{t('peek.allHintsRevealed')}</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
