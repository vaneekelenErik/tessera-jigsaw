import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crop, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import type { CropRect } from '../types/puzzle';

export type CropPreset = 'original' | 'custom' | '1:1' | '4:3' | '3:4' | '3:2' | '16:9';

export const CROP_PRESET_LIST: readonly CropPreset[] = [
  'original',
  'custom',
  '1:1',
  '4:3',
  '3:4',
  '3:2',
  '16:9',
];

export const FULL_CROP_RECT: CropRect = { x: 0, y: 0, w: 1, h: 1 };

export function getPresetAspectRatio(preset: CropPreset): number | null {
  switch (preset) {
    case '1:1':
      return 1;
    case '4:3':
      return 4 / 3;
    case '3:4':
      return 3 / 4;
    case '3:2':
      return 3 / 2;
    case '16:9':
      return 16 / 9;
    default:
      return null;
  }
}

export function isFullCropRect(rect: CropRect): boolean {
  return rect.x <= 0.002 && rect.y <= 0.002 && rect.w >= 0.996 && rect.h >= 0.996;
}

export function computeMaxCropForAspect(srcW: number, srcH: number, targetRatio: number): CropRect {
  const srcRatio = srcW / Math.max(1, srcH);
  if (Math.abs(srcRatio - targetRatio) < 0.005) {
    return { x: 0, y: 0, w: 1, h: 1 };
  }
  if (srcRatio > targetRatio) {
    const w = targetRatio / srcRatio;
    return { x: (1 - w) / 2, y: 0, w, h: 1 };
  }
  const h = srcRatio / targetRatio;
  return { x: 0, y: (1 - h) / 2, w: 1, h };
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e';

interface InteractivePhotoCropperProps {
  imageUrl: string;
  imageAlt: string;
  sourceWidth: number;
  sourceHeight: number;
  isExtremeAspect: boolean;
  cropPreset: CropPreset;
  cropRect: CropRect;
  isEditing: boolean;
  onPresetChange: (preset: CropPreset, nextRect: CropRect) => void;
  onCropChange: (nextRect: CropRect, nextPreset?: CropPreset) => void;
}

interface CropStageProps {
  imageUrl: string;
  imageAlt: string;
  sourceWidth: number;
  sourceHeight: number;
  cropPreset: CropPreset;
  cropRect: CropRect;
  isEditing: boolean;
  onCropChange: (nextRect: CropRect, nextPreset?: CropPreset) => void;
}

export function PhotoCropStage({
  imageUrl,
  imageAlt,
  sourceWidth,
  sourceHeight,
  cropPreset,
  cropRect,
  isEditing,
  onCropChange,
}: CropStageProps) {
  const { t } = useI18n();
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [draggingHandle, setDraggingHandle] = useState<DragHandle | null>(null);

  const srcRatio = sourceWidth / Math.max(1, sourceHeight);
  const lockedAspect = getPresetAspectRatio(cropPreset);
  const minW = Math.max(0.12, Math.min(0.5, 160 / Math.max(1, sourceWidth)));
  const minH = Math.max(0.12, Math.min(0.5, 160 / Math.max(1, sourceHeight)));

  // Active drag state stored in ref for zero-lag 60fps updates
  const dragRef = useRef<{
    handle: DragHandle;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    frameW: number;
    frameH: number;
    startRect: CropRect;
  } | null>(null);

  // Pinch-to-zoom state for two-finger touch gestures inside the crop frame
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    startDist: number;
    startRect: CropRect;
    startCenterX: number;
    startCenterY: number;
    frameW: number;
    frameH: number;
  } | null>(null);

  const applyScaleAroundCenter = useCallback(
    (startRect: CropRect, scaleFactor: number, shiftDx = 0, shiftDy = 0): CropRect => {
      // scaleFactor > 1 zooms IN (smaller crop box); scaleFactor < 1 zooms OUT (larger crop box)
      const currentAspect = (startRect.w / Math.max(0.001, startRect.h)) * srcRatio;
      const ratio = lockedAspect ?? currentAspect;
      const maxBox = computeMaxCropForAspect(sourceWidth, sourceHeight, ratio);
      const effMinW = Math.min(maxBox.w, Math.max(minW, minH * (ratio / srcRatio)));
      const nextW = clamp(startRect.w / scaleFactor, effMinW, maxBox.w);
      const nextH = clamp(nextW * (srcRatio / ratio), Math.min(maxBox.h, minH), maxBox.h);
      const cx = startRect.x + startRect.w / 2 + shiftDx;
      const cy = startRect.y + startRect.h / 2 + shiftDy;
      const nextX = clamp(cx - nextW / 2, 0, 1 - nextW);
      const nextY = clamp(cy - nextH / 2, 0, 1 - nextH);
      return { x: nextX, y: nextY, w: nextW, h: nextH };
    },
    [lockedAspect, minH, minW, sourceHeight, sourceWidth, srcRatio]
  );

  const computeDragRect = useCallback(
    (handle: DragHandle, start: CropRect, dx: number, dy: number): CropRect => {
      if (handle === 'move') {
        return {
          x: clamp(start.x + dx, 0, 1 - start.w),
          y: clamp(start.y + dy, 0, 1 - start.h),
          w: start.w,
          h: start.h,
        };
      }

      // Freeform edges (only active when no aspect lock is set)
      if (!lockedAspect) {
        if (handle === 'e') {
          return { ...start, w: clamp(start.w + dx, minW, 1 - start.x) };
        }
        if (handle === 'w') {
          const right = start.x + start.w;
          const nextX = clamp(start.x + dx, 0, right - minW);
          return { ...start, x: nextX, w: right - nextX };
        }
        if (handle === 's') {
          return { ...start, h: clamp(start.h + dy, minH, 1 - start.y) };
        }
        if (handle === 'n') {
          const bottom = start.y + start.h;
          const nextY = clamp(start.y + dy, 0, bottom - minH);
          return { ...start, y: nextY, h: bottom - nextY };
        }

        // Freeform corners
        let nextX = start.x;
        let nextY = start.y;
        let nextW = start.w;
        let nextH = start.h;

        if (handle === 'se' || handle === 'ne') {
          nextW = clamp(start.w + dx, minW, 1 - start.x);
        } else {
          const right = start.x + start.w;
          nextX = clamp(start.x + dx, 0, right - minW);
          nextW = right - nextX;
        }

        if (handle === 'se' || handle === 'sw') {
          nextH = clamp(start.h + dy, minH, 1 - start.y);
        } else {
          const bottom = start.y + start.h;
          nextY = clamp(start.y + dy, 0, bottom - minH);
          nextH = bottom - nextY;
        }

        return { x: nextX, y: nextY, w: nextW, h: nextH };
      }

      // Aspect-locked corners: anchor opposite corner & preserve lockedAspect
      const wPerH = lockedAspect / srcRatio;
      const hPerW = srcRatio / lockedAspect;
      const anchorX = handle === 'se' || handle === 'ne' ? start.x : start.x + start.w;
      const anchorY = handle === 'se' || handle === 'sw' ? start.y : start.y + start.h;
      const maxAvailW = handle === 'se' || handle === 'ne' ? 1 - anchorX : anchorX;
      const maxAvailH = handle === 'se' || handle === 'sw' ? 1 - anchorY : anchorY;

      const signedDx = handle === 'se' || handle === 'ne' ? dx : -dx;
      const signedDy = handle === 'se' || handle === 'sw' ? dy : -dy;
      const candWFromX = start.w + signedDx;
      const candWFromY = (start.h + signedDy) * wPerH;
      const chosenW =
        Math.abs(candWFromX - start.w) >= Math.abs(candWFromY - start.w) ? candWFromX : candWFromY;

      const maxW = Math.min(maxAvailW, maxAvailH * wPerH);
      const effMinW = Math.min(maxW, Math.max(minW, minH * wPerH));
      const nextW = clamp(chosenW, effMinW, maxW);
      const nextH = nextW * hPerW;

      const nextX = handle === 'se' || handle === 'ne' ? anchorX : anchorX - nextW;
      const nextY = handle === 'se' || handle === 'sw' ? anchorY : anchorY - nextH;
      return {
        x: clamp(nextX, 0, 1 - nextW),
        y: clamp(nextY, 0, 1 - nextH),
        w: nextW,
        h: nextH,
      };
    },
    [lockedAspect, minH, minW, srcRatio]
  );

  const startHandleDrag = (e: React.PointerEvent, handle: DragHandle) => {
    if (!isEditing) return;
    e.preventDefault();
    e.stopPropagation();

    const frame = frameRef.current;
    if (!frame) return;
    const bounds = frame.getBoundingClientRect();
    if (bounds.width < 10 || bounds.height < 10) return;

    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Two active pointers -> switch cleanly into pinch-to-zoom mode
    if (pointersRef.current.size === 2) {
      dragRef.current = null;
      const pts = [...pointersRef.current.values()];
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchRef.current = {
        startDist: Math.max(12, dist),
        startRect: cropRect,
        startCenterX: (pts[0].x + pts[1].x) / 2,
        startCenterY: (pts[0].y + pts[1].y) / 2,
        frameW: bounds.width,
        frameH: bounds.height,
      };
      setDraggingHandle('move');
      return;
    }

    pinchRef.current = null;
    dragRef.current = {
      handle,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      frameW: bounds.width,
      frameH: bounds.height,
      startRect: cropRect,
    };
    setDraggingHandle(handle);

    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer capture
    }
  };

  useEffect(() => {
    if (!draggingHandle) return;

    const handlePointerMove = (e: PointerEvent) => {
      if (pointersRef.current.has(e.pointerId)) {
        pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }

      if (pinchRef.current && pointersRef.current.size >= 2) {
        const pts = [...pointersRef.current.values()];
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const cx = (pts[0].x + pts[1].x) / 2;
        const cy = (pts[0].y + pts[1].y) / 2;
        const scale = clamp(dist / pinchRef.current.startDist, 0.25, 4);
        const shiftDx = (pinchRef.current.startCenterX - cx) / pinchRef.current.frameW;
        const shiftDy = (pinchRef.current.startCenterY - cy) / pinchRef.current.frameH;
        const nextRect = applyScaleAroundCenter(pinchRef.current.startRect, scale, shiftDx, shiftDy);
        const nextPreset = cropPreset === 'original' && !isFullCropRect(nextRect) ? 'custom' : undefined;
        onCropChange(nextRect, nextPreset);
        return;
      }

      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;

      const dx = (e.clientX - drag.startClientX) / drag.frameW;
      const dy = (e.clientY - drag.startClientY) / drag.frameH;
      const nextRect = computeDragRect(drag.handle, drag.startRect, dx, dy);
      const nextPreset = cropPreset === 'original' && !isFullCropRect(nextRect) ? 'custom' : undefined;
      onCropChange(nextRect, nextPreset);
    };

    const handlePointerEnd = (e: PointerEvent) => {
      pointersRef.current.delete(e.pointerId);
      if (pointersRef.current.size < 2) {
        pinchRef.current = null;
      }
      if (dragRef.current && e.pointerId === dragRef.current.pointerId) {
        dragRef.current = null;
      }
      if (!dragRef.current && !pinchRef.current) {
        setDraggingHandle(null);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
    };
  }, [applyScaleAroundCenter, computeDragRect, cropPreset, draggingHandle, onCropChange]);

  const showOverlay = isEditing || !isFullCropRect(cropRect);
  const showEdgeHandles = isEditing && !lockedAspect;

  return (
    <div className={`photo-preview-stage${isEditing ? ' is-crop-editing' : ''}`}>
      <div
        ref={frameRef}
        className={`photo-crop-frame${isEditing ? ' is-crop-editing' : ''}`}
        onPointerDown={(e) => {
          if (isEditing && pointersRef.current.size === 1) {
            startHandleDrag(e, 'move');
          }
        }}
      >
        <img
          src={imageUrl}
          alt={imageAlt}
          className="photo-preview-img"
          draggable={false}
        />

        {showOverlay && (
          <div
            id="crop-preview-box"
            className={`crop-preview-box${isEditing ? ' is-interactive' : ''}${draggingHandle ? ' is-dragging' : ''}`}
            style={{
              left: `${cropRect.x * 100}%`,
              top: `${cropRect.y * 100}%`,
              width: `${cropRect.w * 100}%`,
              height: `${cropRect.h * 100}%`,
            }}
            onPointerDown={(e) => startHandleDrag(e, 'move')}
            role={isEditing ? 'region' : undefined}
            aria-label={isEditing ? t('studio.cropAreaAria') : undefined}
          >
            {/* Classic 3x3 rule-of-thirds framing guides while editing */}
            {isEditing && (
              <div className="crop-thirds-grid" aria-hidden="true">
                <span className="crop-grid-line is-v1" />
                <span className="crop-grid-line is-v2" />
                <span className="crop-grid-line is-h1" />
                <span className="crop-grid-line is-h2" />
              </div>
            )}

            {/* 4 Corner resize handles */}
            {isEditing && (
              <>
                {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                  <button
                    key={corner}
                    type="button"
                    id={`crop-handle-${corner}`}
                    className={`crop-handle is-corner is-${corner}`}
                    aria-label={t('studio.cropResizeAria')}
                    onPointerDown={(e) => startHandleDrag(e, corner)}
                  />
                ))}
              </>
            )}

            {/* 4 Edge resize handles (freeform / original mode) */}
            {showEdgeHandles && (
              <>
                {(['n', 's', 'w', 'e'] as const).map((edge) => (
                  <button
                    key={edge}
                    type="button"
                    id={`crop-handle-${edge}`}
                    className={`crop-handle is-edge is-${edge}`}
                    aria-label={t('studio.cropResizeAria')}
                    onPointerDown={(e) => startHandleDrag(e, edge)}
                  />
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function PhotoCropToolbar({
  sourceWidth,
  sourceHeight,
  isExtremeAspect,
  cropPreset,
  cropRect,
  onPresetChange,
  onCropChange,
}: Omit<InteractivePhotoCropperProps, 'imageUrl' | 'imageAlt' | 'isEditing'>) {
  const { t } = useI18n();
  const srcRatio = sourceWidth / Math.max(1, sourceHeight);
  const lockedAspect = getPresetAspectRatio(cropPreset);
  const minW = Math.max(0.12, Math.min(0.5, 160 / Math.max(1, sourceWidth)));
  const minH = Math.max(0.12, Math.min(0.5, 160 / Math.max(1, sourceHeight)));

  const currentAspect = useMemo(
    () => lockedAspect ?? (cropRect.w / Math.max(0.001, cropRect.h)) * srcRatio,
    [cropRect.h, cropRect.w, lockedAspect, srcRatio]
  );

  const maxBoxForCurrentAspect = useMemo(
    () => computeMaxCropForAspect(sourceWidth, sourceHeight, currentAspect),
    [currentAspect, sourceHeight, sourceWidth]
  );

  const maxZoom = useMemo(() => {
    const effMinW = Math.max(minW, minH * (currentAspect / srcRatio));
    return clamp(maxBoxForCurrentAspect.w / Math.max(0.01, effMinW), 1, 4);
  }, [currentAspect, maxBoxForCurrentAspect.w, minH, minW, srcRatio]);

  const currentZoom = useMemo(() => {
    const raw = maxBoxForCurrentAspect.w / Math.max(0.01, cropRect.w);
    return clamp(raw, 1, maxZoom);
  }, [cropRect.w, maxBoxForCurrentAspect.w, maxZoom]);

  const handleZoomChange = (nextZoomRaw: number) => {
    const nextZoom = clamp(nextZoomRaw, 1, maxZoom);
    const nextW = clamp(maxBoxForCurrentAspect.w / nextZoom, minW, maxBoxForCurrentAspect.w);
    const nextH = clamp(
      nextW * (srcRatio / currentAspect),
      Math.min(maxBoxForCurrentAspect.h, minH),
      maxBoxForCurrentAspect.h
    );
    const cx = cropRect.x + cropRect.w / 2;
    const cy = cropRect.y + cropRect.h / 2;
    const nextX = clamp(cx - nextW / 2, 0, 1 - nextW);
    const nextY = clamp(cy - nextH / 2, 0, 1 - nextH);
    const nextRect = { x: nextX, y: nextY, w: nextW, h: nextH };

    if (cropPreset === 'original' && nextZoom > 1.01) {
      onCropChange(nextRect, 'custom');
    } else if (isFullCropRect(nextRect) && cropPreset === 'custom') {
      onCropChange(FULL_CROP_RECT, 'original');
    } else {
      onCropChange(nextRect);
    }
  };

  const handleSelectPreset = (preset: CropPreset) => {
    if (preset === 'original') {
      onPresetChange('original', FULL_CROP_RECT);
      return;
    }
    if (preset === 'custom') {
      // If coming from untouched full image, inset slightly so freeform handles & frame are unmistakable
      if (isFullCropRect(cropRect)) {
        onPresetChange('custom', { x: 0.06, y: 0.06, w: 0.88, h: 0.88 });
      } else {
        onPresetChange('custom', cropRect);
      }
      return;
    }
    const ratio = getPresetAspectRatio(preset);
    if (!ratio) return;
    onPresetChange(preset, computeMaxCropForAspect(sourceWidth, sourceHeight, ratio));
  };

  const croppedPxW = Math.max(64, Math.round(cropRect.w * sourceWidth));
  const croppedPxH = Math.max(64, Math.round(cropRect.h * sourceHeight));
  const isModified = !isFullCropRect(cropRect) || cropPreset !== 'original';

  return (
    <div id="crop-toolbar" className="crop-toolbar">
      <div className="crop-toolbar-head">
        <div className="crop-toolbar-label">
          <Crop size={14} />
          <span>
            {isExtremeAspect ? t('studio.cropExtremeHint') : t('studio.cropInteractiveHint')}
          </span>
        </div>
        <span className="crop-dims-badge mono-num">
          {croppedPxW}×{croppedPxH}
        </span>
      </div>

      <div className="crop-preset-row" role="group" aria-label={t('studio.cropLabel')}>
        {CROP_PRESET_LIST.map((preset) => (
          <button
            key={preset}
            type="button"
            id={`btn-crop-preset-${preset.replace(':', 'x')}`}
            className={`preset-chip${cropPreset === preset ? ' is-active' : ''}`}
            onClick={() => handleSelectPreset(preset)}
          >
            {preset === 'original'
              ? t('studio.cropOriginal')
              : preset === 'custom'
                ? t('studio.cropFree')
                : preset}
          </button>
        ))}
      </div>

      {/* Enlarge / Shrink Zoom Controls + Reset */}
      <div className="crop-zoom-row">
        <button
          type="button"
          id="btn-crop-zoom-out"
          className="crop-zoom-step-btn"
          disabled={currentZoom <= 1.01}
          onClick={() => handleZoomChange(currentZoom - 0.25)}
          aria-label={t('studio.cropZoomOutAria')}
          title={t('studio.cropZoomOutAria')}
        >
          <ZoomOut size={15} />
        </button>

        <input
          id="slider-crop-zoom"
          type="range"
          min={1}
          max={Number(maxZoom.toFixed(2))}
          step={0.02}
          value={Number(currentZoom.toFixed(2))}
          disabled={maxZoom <= 1.01}
          onChange={(e) => handleZoomChange(Number(e.target.value))}
          className="warm-slider crop-zoom-slider"
          aria-label={t('studio.cropZoomAria')}
        />

        <button
          type="button"
          id="btn-crop-zoom-in"
          className="crop-zoom-step-btn"
          disabled={currentZoom >= maxZoom - 0.01}
          onClick={() => handleZoomChange(currentZoom + 0.25)}
          aria-label={t('studio.cropZoomInAria')}
          title={t('studio.cropZoomInAria')}
        >
          <ZoomIn size={15} />
        </button>

        <span id="crop-zoom-readout" className="crop-zoom-readout mono-num">
          {currentZoom.toFixed(1)}×
        </span>

        <button
          type="button"
          id="btn-crop-reset"
          className="btn-ghost-sm crop-reset-btn"
          disabled={!isModified}
          onClick={() => onPresetChange('original', FULL_CROP_RECT)}
        >
          <RotateCcw size={13} />
          <span>{t('studio.cropReset')}</span>
        </button>
      </div>
    </div>
  );
}
