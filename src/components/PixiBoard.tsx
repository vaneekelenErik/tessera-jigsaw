import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  Application,
  Container,
  Graphics,
  ImageSource,
  Mesh,
  Rectangle,
  RendererType,
  Sprite,
  Texture,
  type Geometry,
  type Shader,
} from 'pixi.js';
import type {
  BakedPuzzleAtlasResult,
  MatTheme,
  PieceState,
  PuzzleSettings,
  RotationAngle,
} from '../types/puzzle';
import { drawAllCutLines, generateEdgeGraph } from '../engine/grid';
import { findClusterSnapMatch, rotateVec } from '../engine/unionFind';
import { audioEngine } from '../engine/audio';
import {
  createFullResPieceShader,
  createPieceQuadGeometry,
} from '../engine/pieceShader';
import { useI18n } from '../i18n/I18nContext';

export interface PixiBoardHandle {
  fitToScreen: () => void;
  zoomBy: (factor: number) => void;
  tidyLoosePieces: () => void;
  beginExternalPieceDrag: (
    pieceId: number,
    clientX: number,
    clientY: number,
    pointerId: number,
    pointerType: string
  ) => void;
  rotateActiveOrHovered: () => void;
  syncFromExternalState: (pieces: PieceState[]) => void;
}

export interface TrayDropTarget {
  trayId: string;
  zone: 'tab' | 'body';
}

export interface BoardDragOverTrayInfo {
  pieceId: number;
  rotation: RotationAngle;
  clientX: number;
  clientY: number;
  trayId: string;
  zone: 'tab' | 'body';
  isCluster: boolean;
}

interface PixiBoardProps {
  baked: BakedPuzzleAtlasResult;
  imageUrl: string;
  settings: PuzzleSettings;
  initialPieces: PieceState[];
  playIntro: boolean;
  completed: boolean;
  matTheme: MatTheme;
  ghostOverlayOpacity: number;
  selectedTapPieceId: number | null;
  onPiecesMutated: (pieces: PieceState[], isComplete: boolean) => void;
  onIntroFinished: () => void;
  onTapPlaceConsumed: (pieceId: number) => void;
  onCheckTrayDrop: (clientX: number, clientY: number) => TrayDropTarget | null;
  onReturnPieceToTray: (pieceId: number, trayId: string) => void;
  onBoardDragOverTrayChange: (info: BoardDragOverTrayInfo | null) => void;
  onExternalDragEnded?: () => void;
  onZoomChange?: (zoomPercent: number) => void;
}

interface PieceVisual {
  id: number;
  sprite: Mesh<Geometry, Shader> | Sprite;
  shadow: Sprite;
  /** Animated visual overrides (for 120ms spring rotation, 100ms magnetic snap, tidy tween) */
  animStartX?: number;
  animStartY?: number;
  animTargetX?: number;
  animTargetY?: number;
  animPosStartTime?: number;
  animPosDuration?: number;
  animStartRot?: number;
  animTargetRot?: number;
  animRotStartTime?: number;
  animRotDuration?: number;
}

interface SeamShimmer {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  startTime: number;
  duration: number;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3.0;
const TOUCH_DRAG_OFFSET_PX = 28; // PRD 3.3: 24-32px upward offset on touch drag

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeOutBack(t: number): number {
  const c1 = 1.45;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

export const PixiBoard = forwardRef<PixiBoardHandle, PixiBoardProps>(function PixiBoard(
  {
    baked,
    imageUrl,
    settings,
    initialPieces,
    playIntro,
    completed,
    matTheme,
    ghostOverlayOpacity,
    selectedTapPieceId,
    onPiecesMutated,
    onIntroFinished,
    onTapPlaceConsumed,
    onCheckTrayDrop,
    onReturnPieceToTray,
    onBoardDragOverTrayChange,
    onExternalDragEnded,
    onZoomChange,
  },
  ref
) {
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [boardError, setBoardError] = useState<boolean>(false);

  // Live mutable refs so 60 FPS ticker & pointer handlers never stall on React re-renders
  const piecesRef = useRef<PieceState[]>(initialPieces.map((p) => ({ ...p })));
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const completedRef = useRef(completed);
  completedRef.current = completed;
  const ghostOpacityRef = useRef(ghostOverlayOpacity);
  ghostOpacityRef.current = ghostOverlayOpacity;
  const matThemeRef = useRef(matTheme);
  matThemeRef.current = matTheme;
  const selectedTapRef = useRef(selectedTapPieceId);
  selectedTapRef.current = selectedTapPieceId;

  const callbacksRef = useRef({
    onPiecesMutated,
    onIntroFinished,
    onTapPlaceConsumed,
    onCheckTrayDrop,
    onReturnPieceToTray,
    onBoardDragOverTrayChange,
    onExternalDragEnded,
    onZoomChange,
  });
  callbacksRef.current = {
    onPiecesMutated,
    onIntroFinished,
    onTapPlaceConsumed,
    onCheckTrayDrop,
    onReturnPieceToTray,
    onBoardDragOverTrayChange,
    onExternalDragEnded,
    onZoomChange,
  };

  // Pixi runtime references exposed to imperative methods
  const runtimeRef = useRef<{
    fitToScreen: () => void;
    zoomBy: (factor: number) => void;
    tidyLoosePieces: () => void;
    beginExternalPieceDrag: (
      pieceId: number,
      clientX: number,
      clientY: number,
      pointerId: number,
      pointerType: string
    ) => void;
    rotateActiveOrHovered: () => void;
    syncFromExternalState: (pieces: PieceState[]) => void;
    updateGuideTheme: (theme: MatTheme) => void;
    updateGhostOpacity: (alpha: number) => void;
    triggerCompletionReveal: () => void;
  } | null>(null);

  useImperativeHandle(ref, () => ({
    fitToScreen: () => runtimeRef.current?.fitToScreen(),
    zoomBy: (factor: number) => runtimeRef.current?.zoomBy(factor),
    tidyLoosePieces: () => runtimeRef.current?.tidyLoosePieces(),
    beginExternalPieceDrag: (pid, cx, cy, ptrId, ptrType) =>
      runtimeRef.current?.beginExternalPieceDrag(pid, cx, cy, ptrId, ptrType),
    rotateActiveOrHovered: () => runtimeRef.current?.rotateActiveOrHovered(),
    syncFromExternalState: (pieces) => runtimeRef.current?.syncFromExternalState(pieces),
  }));

  useEffect(() => {
    runtimeRef.current?.updateGuideTheme(matTheme);
  }, [matTheme]);

  useEffect(() => {
    runtimeRef.current?.updateGhostOpacity(ghostOverlayOpacity);
  }, [ghostOverlayOpacity]);

  useEffect(() => {
    if (completed) {
      runtimeRef.current?.triggerCompletionReveal();
    }
  }, [completed]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let destroyed = false;
    let activeApp: Application | null = null;
    setBoardError(false);

    // Textures, shaders & geometries we must explicitly destroy for iOS Safari VRAM hygiene
    const ownedBaseTextures: Texture[] = [];
    const ownedMaskTextures: Texture[] = [];
    const ownedPieceTextures: Texture[] = [];
    const ownedGeometries: Geometry[] = [];
    const ownedShaders: Shader[] = [];
    let fullPhotoTexture: Texture | null = null;
    let cutLinesTexture: Texture | null = null;
    let cleanupListeners: (() => void) | null = null;

    const initBoard = async () => {
      const initOptions = {
        resizeTo: host,
        antialias: true,
        backgroundAlpha: 0,
        resolution: Math.min(window.devicePixelRatio || 1, 3),
        autoDensity: true,
      };

      let app = new Application();
      try {
        await app.init({ ...initOptions, preference: 'webgl' });
      } catch (webglErr) {
        try {
          app.destroy(true);
        } catch {
          // ignore partial init failure
        }
        if (destroyed) return;
        app = new Application();
        try {
          await app.init({ ...initOptions, preference: 'canvas' });
        } catch {
          throw webglErr;
        }
      }

      if (destroyed) {
        app.destroy(true, { children: true, texture: true, textureSource: true });
        return;
      }
      activeApp = app;

      const canvas = app.canvas;
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      canvas.style.touchAction = 'none';
      host.innerHTML = '';
      host.appendChild(canvas);

      const visuals = new Map<number, PieceVisual>();

      // World hierarchy
      const world = new Container();
      app.stage.addChild(world);

      const boardGuideGfx = new Graphics();
      world.addChild(boardGuideGfx);

      const ghostSprite = new Sprite();
      ghostSprite.alpha = 0;
      ghostSprite.visible = false;
      ghostSprite.eventMode = 'none';
      world.addChild(ghostSprite);

      // Snapped clusters stay on a lower layer so loose single pieces never hide underneath
      const clusterLayer = new Container();
      clusterLayer.sortableChildren = true;
      world.addChild(clusterLayer);

      const looseLayer = new Container();
      looseLayer.sortableChildren = true;
      world.addChild(looseLayer);

      // Dragged cluster + dynamic shadow layer (shadows ONLY on lifted pieces!)
      const dragShadowLayer = new Container();
      world.addChild(dragShadowLayer);

      const dragLayer = new Container();
      world.addChild(dragLayer);

      // Completion reveal crisp photo sprite (fades in smoothly over completed board)
      const revealPhotoSprite = new Sprite();
      revealPhotoSprite.alpha = 0;
      revealPhotoSprite.visible = false;
      revealPhotoSprite.eventMode = 'none';
      world.addChild(revealPhotoSprite);

      // Intro overlay (full photo + animated cut lines)
      const introContainer = new Container();
      introContainer.visible = false;
      world.addChild(introContainer);

      const fxGraphics = new Graphics();
      world.addChild(fxGraphics);

      // Load original 100% native full-resolution photo texture (used directly by Tier 2 piece shader,
      // Ghost Peek, Shuffle Intro, & Completion Reveal — zero downsampling!)
      const loadFullPhoto = async () => {
        try {
          const resp = await fetch(imageUrl);
          const blob = await resp.blob();
          const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
          if (destroyed) {
            bmp.close();
            return;
          }
          const src = new ImageSource({
            resource: bmp,
            scaleMode: 'linear',
            autoGenerateMipmaps: true,
            maxAnisotropy: 8,
          });
          fullPhotoTexture = new Texture({ source: src });

          ghostSprite.texture = fullPhotoTexture;
          ghostSprite.width = baked.boardWidth;
          ghostSprite.height = baked.boardHeight;

          revealPhotoSprite.texture = fullPhotoTexture;
          revealPhotoSprite.width = baked.boardWidth;
          revealPhotoSprite.height = baked.boardHeight;

          if (completedRef.current) {
            revealPhotoSprite.visible = true;
            revealPhotoSprite.alpha = 1;
          }
        } catch {
          // Non-fatal: falls back to tray atlas sprites below
        }
      };

      const fullPhotoPromise = loadFullPhoto();
      await fullPhotoPromise;
      if (destroyed) return;

      // Draw crisp, tactile board guide mat frame
      const drawBoardGuide = (theme: MatTheme) => {
        boardGuideGfx.clear();
        const pad = 16;
        const fillColor =
          theme === 'dark' ? 0x090e15 : theme === 'mid' ? 0x564f46 : 0xd5cdc0;
        const fillAlpha = theme === 'dark' ? 0.42 : theme === 'mid' ? 0.28 : 0.38;
        const borderColor =
          theme === 'dark' ? 0x94a3b8 : theme === 'mid' ? 0xf5efe6 : 0x5e564d;
        const borderAlpha = theme === 'dark' ? 0.4 : theme === 'mid' ? 0.44 : 0.4;
        const tickColor =
          theme === 'dark' ? 0xe2e8f0 : theme === 'mid' ? 0xfffaf2 : 0x3d362e;
        const tickAlpha = theme === 'dark' ? 0.66 : theme === 'mid' ? 0.72 : 0.64;

        boardGuideGfx.roundRect(
          -pad,
          -pad,
          baked.boardWidth + pad * 2,
          baked.boardHeight + pad * 2,
          14
        );
        boardGuideGfx.fill({ color: fillColor, alpha: fillAlpha });
        boardGuideGfx.stroke({ color: borderColor, alpha: borderAlpha, width: 2 });

        // Subtle inner target photo frame outline
        const bw = baked.boardWidth;
        const bh = baked.boardHeight;
        boardGuideGfx
          .rect(0, 0, bw, bh)
          .stroke({ color: borderColor, alpha: borderAlpha * 0.45, width: 1 });

        // Crisp inner corner ticks showing exact target photo frame
        const tick = Math.min(30, baked.pieceWidth * 0.48);
        boardGuideGfx
          .moveTo(0, tick)
          .lineTo(0, 0)
          .lineTo(tick, 0)
          .moveTo(bw - tick, 0)
          .lineTo(bw, 0)
          .lineTo(bw, tick)
          .moveTo(bw, bh - tick)
          .lineTo(bw, bh)
          .lineTo(bw - tick, bh)
          .moveTo(tick, bh)
          .lineTo(0, bh)
          .lineTo(0, bh - tick)
          .stroke({ color: tickColor, alpha: tickAlpha, width: 2.25 });
      };
      drawBoardGuide(matThemeRef.current);

      // Instantiate board pieces using Tier 2 full-resolution GPU Mesh + Mask/Bevel shader!
      // Only enable custom GLSL shader meshes when WebGL is active (Canvas2D fallback uses Sprites).
      const isWebGLRenderer = app.renderer.type === RendererType.WEBGL;
      const useTier2Gpu = Boolean(
        isWebGLRenderer &&
          fullPhotoTexture &&
          baked.maskAtlases.length > 0 &&
          baked.maskFrames.length === baked.frames.length
      );
      const basePieceScale = useTier2Gpu ? 1 : 1 / baked.spriteScale;

      if (useTier2Gpu && fullPhotoTexture) {
        for (const maskBitmap of baked.maskAtlases) {
          const maskSource = new ImageSource({
            resource: maskBitmap,
            scaleMode: 'linear',
            autoGenerateMipmaps: true,
            maxAnisotropy: 8,
          });
          const maskTex = new Texture({ source: maskSource });
          ownedMaskTextures.push(maskTex);
          ownedShaders.push(createFullResPieceShader(fullPhotoTexture, maskTex));
        }

        const invMaskScale = 1 / baked.maskScale;
        for (const mFrame of baked.maskFrames) {
          const maskTex = ownedMaskTextures[mFrame.atlasIndex];
          const shader = ownedShaders[mFrame.atlasIndex];
          const geometry = createPieceQuadGeometry(mFrame, baked.maskAtlasSize);
          ownedGeometries.push(geometry);

          const pieceMesh = new Mesh<Geometry, Shader>({
            geometry,
            shader,
            roundPixels: false,
          });

          // Crisp drop shadow sprite using the exact same anti-aliased Bézier cutout frame
          const shadowTex = new Texture({
            source: maskTex.source,
            frame: new Rectangle(mFrame.x, mFrame.y, mFrame.w, mFrame.h),
          });
          ownedPieceTextures.push(shadowTex);

          const shadow = new Sprite(shadowTex);
          shadow.anchor.set(mFrame.centerOffsetX / mFrame.w, mFrame.centerOffsetY / mFrame.h);
          shadow.scale.set(invMaskScale);
          shadow.tint = 0x090b0f;
          shadow.alpha = 0.30;
          shadow.visible = false;

          visuals.set(mFrame.pieceId, { id: mFrame.pieceId, sprite: pieceMesh, shadow });
        }
      } else {
        // Defensive fallback if full-res photo texture could not be decoded or Canvas2D renderer is active
        for (const bitmap of baked.atlases) {
          const source = new ImageSource({
            resource: bitmap,
            scaleMode: 'linear',
            autoGenerateMipmaps: true,
            maxAnisotropy: 8,
          });
          ownedBaseTextures.push(new Texture({ source }));
        }

        const invScale = 1 / baked.spriteScale;
        for (const frame of baked.frames) {
          const baseTex = ownedBaseTextures[frame.atlasIndex];
          const tex = new Texture({
            source: baseTex.source,
            frame: new Rectangle(frame.x, frame.y, frame.w, frame.h),
          });
          ownedPieceTextures.push(tex);

          const anchorX = frame.centerOffsetX / frame.w;
          const anchorY = frame.centerOffsetY / frame.h;

          const sprite = new Sprite(tex);
          sprite.anchor.set(anchorX, anchorY);
          sprite.scale.set(invScale);

          const shadow = new Sprite(tex);
          shadow.anchor.set(anchorX, anchorY);
          shadow.scale.set(invScale);
          shadow.tint = 0x090b0f;
          shadow.alpha = 0.30;
          shadow.visible = false;

          visuals.set(frame.pieceId, { id: frame.pieceId, sprite, shadow });
        }
      }

      // Camera helpers
      const camera = { x: 0, y: 0, scale: 1 };

      const applyCamera = () => {
        world.position.set(camera.x, camera.y);
        world.scale.set(camera.scale);
        callbacksRef.current.onZoomChange?.(Math.round(camera.scale * 100));
      };

      const screenToWorld = (clientX: number, clientY: number) => {
        const rect = canvas.getBoundingClientRect();
        const sx = clientX - rect.left;
        const sy = clientY - rect.top;
        return {
          x: (sx - camera.x) / camera.scale,
          y: (sy - camera.y) / camera.scale,
          sx,
          sy,
        };
      };

      const fitToScreen = () => {
        const vw = host.clientWidth || window.innerWidth;
        const vh = host.clientHeight || window.innerHeight;
        const isCompactPhone = vw <= 680;
        const isShortLandscape = vh < 520 && vw > vh;

        let leftSafe = isCompactPhone ? 18 : 64;
        let rightSafe = isCompactPhone ? 18 : 64;
        let topSafe = isShortLandscape ? 16 : 84;
        const bottomSafe = isShortLandscape ? 68 : 82;

        // Frame board cleanly in the unobstructed play zone around the tray drawer
        const trayEl = document.getElementById('translucent-tray-shell');
        if (trayEl && !completedRef.current) {
          const r = trayEl.getBoundingClientRect();
          if (trayEl.classList.contains('dock-right')) {
            rightSafe = Math.max(rightSafe, Math.min(vw - r.left + 16, vw * 0.44));
            topSafe = Math.min(topSafe, isShortLandscape ? 16 : 28);
          } else if (trayEl.classList.contains('dock-top')) {
            if (isCompactPhone) {
              topSafe = Math.max(topSafe, Math.min(r.bottom + 14, vh * 0.37));
            } else {
              topSafe = Math.max(topSafe, Math.min(r.bottom + 12, vh * 0.22));
            }
          }
        }

        const availW = Math.max(180, vw - leftSafe - rightSafe);
        const availH = Math.max(160, vh - topSafe - bottomSafe);

        // If board has scattered pieces around perimeter (e.g. Quick Snap), frame all scattered pieces cleanly
        const isPerimeter =
          settingsRef.current.initialPlacement === 'board_perimeter' && !completedRef.current;
        const targetW = isPerimeter
          ? baked.boardWidth + baked.pieceWidth * 2.6
          : baked.boardWidth * 1.08;
        const targetH = isPerimeter
          ? baked.boardHeight + baked.pieceHeight * 2.6
          : baked.boardHeight * 1.08;
        const scale = Math.max(
          MIN_ZOOM,
          Math.min(MAX_ZOOM, Math.min(availW / targetW, availH / targetH))
        );
        camera.scale = scale;
        camera.x = leftSafe + (availW - baked.boardWidth * scale) / 2;
        camera.y = topSafe + (availH - baked.boardHeight * scale) / 2;
        applyCamera();
      };

      const zoomAtPoint = (newScale: number, screenX: number, screenY: number) => {
        const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, newScale));
        const wx = (screenX - camera.x) / camera.scale;
        const wy = (screenY - camera.y) / camera.scale;
        camera.scale = clamped;
        camera.x = screenX - wx * clamped;
        camera.y = screenY - wy * clamped;
        applyCamera();
      };

      const zoomBy = (factor: number) => {
        const vw = host.clientWidth || window.innerWidth;
        const vh = host.clientHeight || window.innerHeight;
        zoomAtPoint(camera.scale * factor, vw / 2, vh / 2);
      };

      // Group size helper for Z-layering (clusters on clusterLayer, singles on looseLayer)
      const computeGroupSizes = (): Map<number, number> => {
        const counts = new Map<number, number>();
        for (const p of piecesRef.current) {
          if (p.location === 'board') {
            counts.set(p.groupId, (counts.get(p.groupId) ?? 0) + 1);
          }
        }
        return counts;
      };

      let nextLooseZ = 1500;
      let nextClusterZ = 10;
      for (const p of piecesRef.current) {
        if (p.zIndex >= nextLooseZ) nextLooseZ = p.zIndex + 1;
      }

      // Sync Pixi containers & transforms from piecesRef
      const syncBoardSprites = (draggedGroupId: number | null = null) => {
        const groupSizes = computeGroupSizes();

        for (const p of piecesRef.current) {
          const vis = visuals.get(p.id);
          if (!vis) continue;

          if (p.location !== 'board') {
            vis.sprite.visible = false;
            vis.shadow.visible = false;
            if (vis.sprite.parent) vis.sprite.parent.removeChild(vis.sprite);
            if (vis.shadow.parent) vis.shadow.parent.removeChild(vis.shadow);
            continue;
          }

          vis.sprite.visible = true;
          // Only overwrite transform if no tween is currently running on this piece
          if (!vis.animPosStartTime) {
            vis.sprite.position.set(p.x, p.y);
          }
          if (!vis.animRotStartTime) {
            vis.sprite.rotation = degToRad(p.rotation);
          }

          const isDragged = draggedGroupId !== null && p.groupId === draggedGroupId;
          const isCluster = (groupSizes.get(p.groupId) ?? 1) > 1;

          if (isDragged) {
            if (vis.sprite.parent !== dragLayer) dragLayer.addChild(vis.sprite);
            if (vis.shadow.parent !== dragShadowLayer) dragShadowLayer.addChild(vis.shadow);
            vis.shadow.visible = true;
            vis.shadow.position.set(vis.sprite.x + 10 / camera.scale, vis.sprite.y + 14 / camera.scale);
            vis.shadow.rotation = vis.sprite.rotation;
          } else {
            vis.shadow.visible = false;
            if (vis.shadow.parent) vis.shadow.parent.removeChild(vis.shadow);
            const targetLayer = isCluster ? clusterLayer : looseLayer;
            if (vis.sprite.parent !== targetLayer) targetLayer.addChild(vis.sprite);
            vis.sprite.zIndex = isCluster ? Math.min(p.zIndex, 999) : Math.max(p.zIndex, 1000);
          }
        }
      };

      fitToScreen();
      syncBoardSprites();

      // Hit-test topmost board piece at world coordinate (looseLayer checked before clusterLayer!)
      // On touchscreens, checks exact piece bounds first, then falls back to a 28px screen-space fingertip slop.
      const hitTestPiece = (wx: number, wy: number, isTouch = false): PieceState | null => {
        const hitW = baked.pieceWidth * 0.62;
        const hitH = baked.pieceHeight * 0.62;
        const groupSizes = computeGroupSizes();

        let best: PieceState | null = null;
        let bestLayerRank = -1;
        let bestZ = -Infinity;

        for (const p of piecesRef.current) {
          if (p.location !== 'board') continue;
          const dx = wx - p.x;
          const dy = wy - p.y;
          // Transform delta into piece's unrotated local frame
          const invRot = ((360 - p.rotation) % 360) as RotationAngle;
          const local = rotateVec(dx, dy, invRot);
          if (Math.abs(local.x) <= hitW && Math.abs(local.y) <= hitH) {
            const isSingle = (groupSizes.get(p.groupId) ?? 1) === 1;
            const layerRank = isSingle ? 2 : 1;
            if (layerRank > bestLayerRank || (layerRank === bestLayerRank && p.zIndex > bestZ)) {
              best = p;
              bestLayerRank = layerRank;
              bestZ = p.zIndex;
            }
          }
        }
        if (best || !isTouch) return best;

        // Touch fingertip slop fallback (28px CSS radius) for small pieces when zoomed out on mobile
        const touchRadiusWorld = 28 / Math.max(0.1, camera.scale);
        const slopW = Math.max(hitW, touchRadiusWorld);
        const slopH = Math.max(hitH, touchRadiusWorld);
        let nearest: PieceState | null = null;
        let nearestScore = Infinity;

        for (const p of piecesRef.current) {
          if (p.location !== 'board') continue;
          const dx = wx - p.x;
          const dy = wy - p.y;
          const invRot = ((360 - p.rotation) % 360) as RotationAngle;
          const local = rotateVec(dx, dy, invRot);
          if (Math.abs(local.x) <= slopW && Math.abs(local.y) <= slopH) {
            const distSq = dx * dx + dy * dy;
            // Slightly prefer loose single pieces over snapped clusters on tie
            const isSingle = (groupSizes.get(p.groupId) ?? 1) === 1;
            const score = isSingle ? distSq * 0.85 : distSq;
            if (score < nearestScore) {
              nearestScore = score;
              nearest = p;
            }
          }
        }
        return nearest;
      };

      // Seam shimmer FX list
      const shimmers: SeamShimmer[] = [];
      const spawnSeamShimmers = (seams: Array<{ pieceA: number; pieceB: number }>) => {
        const now = performance.now();
        for (const { pieceA, pieceB } of seams) {
          const pa = piecesRef.current[pieceA];
          const pb = piecesRef.current[pieceB];
          if (!pa || !pb) continue;
          const mx = (pa.x + pb.x) * 0.5;
          const my = (pa.y + pb.y) * 0.5;
          // Seam segment is perpendicular to vector pa -> pb
          const dx = pb.x - pa.x;
          const dy = pb.y - pa.y;
          const len = Math.hypot(dx, dy) || 1;
          const halfSpan = Math.min(baked.pieceWidth, baked.pieceHeight) * 0.55;
          const px = (-dy / len) * halfSpan;
          const py = (dx / len) * halfSpan;
          shimmers.push({
            x1: mx - px,
            y1: my - py,
            x2: mx + px,
            y2: my + py,
            startTime: now,
            duration: 460,
          });
        }
      };

      // Completion reveal animation state
      let completionRevealStart: number | null = completedRef.current ? -1 : null;
      const triggerCompletionReveal = () => {
        if (completionRevealStart !== null) return;
        completionRevealStart = performance.now();
        // Gently align the finished single cluster cleanly to the board frame if needed
        const first = piecesRef.current[0];
        if (first && first.rotation === 0) {
          const targetX = (first.col + 0.5) * baked.pieceWidth;
          const targetY = (first.row + 0.5) * baked.pieceHeight;
          const dx = targetX - first.x;
          const dy = targetY - first.y;
          if (Math.hypot(dx, dy) > 1) {
            const now = performance.now();
            for (const p of piecesRef.current) {
              const vis = visuals.get(p.id);
              if (vis) {
                vis.animStartX = p.x;
                vis.animStartY = p.y;
                vis.animTargetX = p.x + dx;
                vis.animTargetY = p.y + dy;
                vis.animPosStartTime = now;
                vis.animPosDuration = 380;
              }
              p.x += dx;
              p.y += dy;
            }
          }
          revealPhotoSprite.position.set(0, 0);
          revealPhotoSprite.rotation = 0;
        } else if (first) {
          // If finished rotated, position reveal photo to match cluster orientation
          revealPhotoSprite.visible = false;
          return;
        }
        revealPhotoSprite.visible = true;
        revealPhotoSprite.alpha = 0;
        fitToScreen();
      };

      // Rotate a piece/cluster 90° clockwise around a pivot with 120ms spring animation
      const rotateGroup = (groupId: number, pivotX: number, pivotY: number, clockwise = true) => {
        if (!settingsRef.current.rotationEnabled || completedRef.current) return;
        const deltaDeg = clockwise ? 90 : 270;
        const now = performance.now();

        for (const p of piecesRef.current) {
          if (p.location !== 'board' || p.groupId !== groupId) continue;
          const oldRot = p.rotation;
          const newRot = ((p.rotation + deltaDeg) % 360) as RotationAngle;
          const relX = p.x - pivotX;
          const relY = p.y - pivotY;
          const rotated = rotateVec(relX, relY, deltaDeg as RotationAngle);
          const newX = pivotX + rotated.x;
          const newY = pivotY + rotated.y;

          const vis = visuals.get(p.id);
          if (vis) {
            vis.animStartX = p.x;
            vis.animStartY = p.y;
            vis.animTargetX = newX;
            vis.animTargetY = newY;
            vis.animPosStartTime = now;
            vis.animPosDuration = 120;

            vis.animStartRot = degToRad(oldRot);
            vis.animTargetRot = degToRad(oldRot + (clockwise ? 90 : -90));
            vis.animRotStartTime = now;
            vis.animRotDuration = 120;
          }

          p.x = newX;
          p.y = newY;
          p.rotation = newRot;
        }

        audioEngine.playRotate();
      };

      // Check snap & merge after drop or tap-place
      const settleAndSnapGroup = (groupId: number, silentIfNoMatch = false): boolean => {
        const match = findClusterSnapMatch({
          pieces: piecesRef.current,
          rows: settingsRef.current.rows,
          cols: settingsRef.current.cols,
          pieceW: baked.pieceWidth,
          pieceH: baked.pieceHeight,
          draggedGroupId: groupId,
          toleranceFactor: 0.23,
        });

        const now = performance.now();

        if (match) {
          // Animate dragged cluster magnetically locking into place (100ms ease-out)
          for (const p of piecesRef.current) {
            if (p.location === 'board' && p.groupId === groupId) {
              const vis = visuals.get(p.id);
              if (vis) {
                vis.animStartX = p.x;
                vis.animStartY = p.y;
                vis.animTargetX = p.x + match.deltaX;
                vis.animTargetY = p.y + match.deltaY;
                vis.animPosStartTime = now;
                vis.animPosDuration = 100;
              }
              p.x += match.deltaX;
              p.y += match.deltaY;
            }
          }

          // Merge all touching groups into the anchor's groupId (Union-Find merge)
          const anchorGroupId = piecesRef.current[match.anchorPieceId].groupId;
          const mergeSet = new Set<number>([groupId, ...match.mergedGroupRoots]);
          const clusterZ = nextClusterZ++;
          if (nextClusterZ > 980) nextClusterZ = 10;

          for (const p of piecesRef.current) {
            if (p.location === 'board' && mergeSet.has(p.groupId)) {
              p.groupId = anchorGroupId;
              p.zIndex = clusterZ;
            }
          }

          spawnSeamShimmers(match.joinedSeams);
          audioEngine.playSnap(match.joinedSeams.length);

          // Check win condition: all pieces on board in 1 single group
          const firstG = piecesRef.current[0]?.groupId;
          const isComplete = piecesRef.current.every(
            (p) => p.location === 'board' && p.groupId === firstG
          );

          syncBoardSprites(null);

          if (isComplete) {
            audioEngine.playComplete();
            triggerCompletionReveal();
          }

          callbacksRef.current.onPiecesMutated(
            piecesRef.current.map((p) => ({ ...p })),
            isComplete
          );
          return true;
        } else {
          // No red error flash — peaceful neutral settle on table
          if (!silentIfNoMatch) {
            audioEngine.playPlaceOnTable();
          }
          const groupSizes = computeGroupSizes();
          const isCluster = (groupSizes.get(groupId) ?? 1) > 1;
          const newZ = isCluster ? nextClusterZ++ : nextLooseZ++;
          for (const p of piecesRef.current) {
            if (p.location === 'board' && p.groupId === groupId) {
              p.zIndex = newZ;
            }
          }
          syncBoardSprites(null);
          callbacksRef.current.onPiecesMutated(
            piecesRef.current.map((p) => ({ ...p })),
            false
          );
          return false;
        }
      };

      // Tidy loose pieces out from underneath growing clusters (PRD FR-09)
      const tidyLoosePieces = () => {
        const groupSizes = computeGroupSizes();
        const clusterBoxes: Array<{ minX: number; minY: number; maxX: number; maxY: number; cx: number; cy: number }> = [];
        const byGroup = new Map<number, PieceState[]>();

        for (const p of piecesRef.current) {
          if (p.location !== 'board') continue;
          if ((groupSizes.get(p.groupId) ?? 1) > 1) {
            const arr = byGroup.get(p.groupId) ?? [];
            arr.push(p);
            byGroup.set(p.groupId, arr);
          }
        }

        const padX = baked.pieceWidth * 0.72;
        const padY = baked.pieceHeight * 0.72;
        for (const members of byGroup.values()) {
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          for (const m of members) {
            if (m.x < minX) minX = m.x;
            if (m.y < minY) minY = m.y;
            if (m.x > maxX) maxX = m.x;
            if (m.y > maxY) maxY = m.y;
          }
          clusterBoxes.push({
            minX: minX - padX,
            minY: minY - padY,
            maxX: maxX + padX,
            maxY: maxY + padY,
            cx: (minX + maxX) * 0.5,
            cy: (minY + maxY) * 0.5,
          });
        }

        // Also treat the center board frame as a clearing zone if no clusters exist yet
        if (clusterBoxes.length === 0) {
          clusterBoxes.push({
            minX: 0,
            minY: 0,
            maxX: baked.boardWidth,
            maxY: baked.boardHeight,
            cx: baked.boardWidth * 0.5,
            cy: baked.boardHeight * 0.5,
          });
        }

        const now = performance.now();
        let movedAny = false;
        const step = Math.max(baked.pieceWidth, baked.pieceHeight) * 1.05;

        for (const p of piecesRef.current) {
          if (p.location !== 'board') continue;
          if ((groupSizes.get(p.groupId) ?? 1) > 1) continue;

          for (const box of clusterBoxes) {
            if (p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY) {
              // Push radially outward past the nearest box edge
              const distL = p.x - box.minX;
              const distR = box.maxX - p.x;
              const distT = p.y - box.minY;
              const distB = box.maxY - p.y;
              const minD = Math.min(distL, distR, distT, distB);

              let nx = p.x;
              let ny = p.y;
              if (minD === distL) nx = box.minX - step * 0.65;
              else if (minD === distR) nx = box.maxX + step * 0.65;
              else if (minD === distT) ny = box.minY - step * 0.65;
              else ny = box.maxY + step * 0.65;

              const vis = visuals.get(p.id);
              if (vis) {
                vis.animStartX = p.x;
                vis.animStartY = p.y;
                vis.animTargetX = nx;
                vis.animTargetY = ny;
                vis.animPosStartTime = now;
                vis.animPosDuration = 260;
              }
              p.x = nx;
              p.y = ny;
              movedAny = true;
              break;
            }
          }
        }

        if (movedAny) {
          audioEngine.playPlaceOnTable();
          callbacksRef.current.onPiecesMutated(
            piecesRef.current.map((p) => ({ ...p })),
            false
          );
        }
      };

      // --- Pointer & Multi-Touch State Machine ---
      interface ActivePointer {
        id: number;
        x: number;
        y: number;
        type: string;
      }
      const pointers = new Map<number, ActivePointer>();

      interface DragState {
        pointerId: number;
        pointerType: string;
        pieceId: number;
        groupId: number;
        isSinglePiece: boolean;
        fromExternalTray: boolean;
        startClientX: number;
        startClientY: number;
        lastWorldX: number;
        lastWorldY: number;
        hasMoved: boolean;
        touchOffsetApplied: boolean;
        /** Secondary finger tap-to-rotate vs pinch-zoom detector */
        secondFinger?: {
          pointerId: number;
          startX: number;
          startY: number;
          startTime: number;
        };
      }

      let dragState: DragState | null = null;
      let panState: { pointerId: number; lastX: number; lastY: number } | null = null;
      let pinchState: { dist: number; midX: number; midY: number } | null = null;
      let hoveredPieceId: number | null = null;
      let hadTrayHoverOverlay = false;

      const clearTrayHover = () => {
        if (hadTrayHoverOverlay) {
          hadTrayHoverOverlay = false;
          callbacksRef.current.onBoardDragOverTrayChange(null);
        }
      };

      const checkTrayDropAtPointer = (clientX: number, clientY: number, touchLifted: boolean) => {
        // Check exact pointer first; on touch, also check lifted piece center 28px above fingertip
        const direct = callbacksRef.current.onCheckTrayDrop(clientX, clientY);
        if (direct) return direct;
        if (touchLifted) {
          return callbacksRef.current.onCheckTrayDrop(clientX, clientY - TOUCH_DRAG_OFFSET_PX);
        }
        return null;
      };

      const startPinchFromPointers = () => {
        const pts = Array.from(pointers.values());
        if (pts.length < 2) return;
        const [a, b] = pts;
        pinchState = {
          dist: Math.max(10, Math.hypot(b.x - a.x, b.y - a.y)),
          midX: (a.x + b.x) * 0.5,
          midY: (a.y + b.y) * 0.5,
        };
      };

      const cancelActiveDragPeacefully = () => {
        if (!dragState) return;
        const wasExternal = dragState.fromExternalTray;
        dragState = null;
        clearTrayHover();
        syncBoardSprites(null);
        callbacksRef.current.onPiecesMutated(
          piecesRef.current.map((p) => ({ ...p })),
          false
        );
        if (wasExternal) {
          callbacksRef.current.onExternalDragEnded?.();
        }
      };

      // External handoff when player drags a piece out of a translucent tray!
      const beginExternalPieceDrag = (
        pieceId: number,
        clientX: number,
        clientY: number,
        pointerId: number,
        pointerType: string
      ) => {
        const piece = piecesRef.current[pieceId];
        if (!piece) return;

        const w = screenToWorld(clientX, clientY);
        const touchLift = pointerType === 'touch' ? TOUCH_DRAG_OFFSET_PX / camera.scale : 0;

        if (piece.trayId) piece.lastTrayId = piece.trayId;
        piece.location = 'board';
        piece.trayId = null;
        piece.groupId = piece.id;
        piece.x = w.x;
        piece.y = w.y - touchLift;
        piece.zIndex = nextLooseZ++;

        pointers.set(pointerId, { id: pointerId, x: clientX, y: clientY, type: pointerType });

        try {
          canvas.setPointerCapture(pointerId);
        } catch {
          // ignore if synthetic or already released
        }

        dragState = {
          pointerId,
          pointerType,
          pieceId: piece.id,
          groupId: piece.groupId,
          isSinglePiece: true,
          fromExternalTray: true,
          startClientX: clientX,
          startClientY: clientY,
          lastWorldX: w.x,
          lastWorldY: w.y,
          hasMoved: true,
          touchOffsetApplied: pointerType === 'touch',
        };

        syncBoardSprites(piece.groupId);
      };

      const handlePointerDown = (e: PointerEvent) => {
        if (e.button === 2) {
          // Right-click while dragging rotates piece 90° CW
          if (dragState) {
            e.preventDefault();
            const p = piecesRef.current[dragState.pieceId];
            if (p) rotateGroup(dragState.groupId, p.x, p.y, true);
          }
          return;
        }
        if (e.button !== 0 && e.pointerType === 'mouse') return;

        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // ignore if synthetic event
        }

        // A primary touch means no other finger is down: purge stale touch pointers whose
        // pointerup was swallowed (iOS system gestures), or every later tap becomes a pinch.
        if (e.pointerType === 'touch' && e.isPrimary && pointers.size > 0) {
          for (const [id, ptr] of pointers) {
            if (ptr.type === 'touch' && id !== e.pointerId) pointers.delete(id);
          }
          pinchState = null;
          panState = null;
          if (dragState && dragState.pointerId !== e.pointerId) cancelActiveDragPeacefully();
        }

        pointers.set(e.pointerId, {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          type: e.pointerType,
        });

        // Multi-touch handling: 2nd finger landed
        if (pointers.size >= 2) {
          if (dragState && dragState.pointerType === 'touch') {
            // Record potential 2nd-finger tap-to-rotate; if it moves >12px we switch to pinch-zoom!
            if (!dragState.secondFinger) {
              dragState.secondFinger = {
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                startTime: performance.now(),
              };
              return;
            }
          }
          // Cancel single-finger pan or drag cleanly and enter pinch-zoom
          panState = null;
          cancelActiveDragPeacefully();
          startPinchFromPointers();
          return;
        }

        // Tap-to-Place Accessibility Mode (PRD FR-10)
        if (selectedTapRef.current !== null && !completedRef.current) {
          const piece = piecesRef.current[selectedTapRef.current];
          if (piece) {
            const w = screenToWorld(e.clientX, e.clientY);
            if (piece.trayId) piece.lastTrayId = piece.trayId;
            piece.location = 'board';
            piece.trayId = null;
            piece.groupId = piece.id;
            piece.x = w.x;
            piece.y = w.y;
            piece.zIndex = nextLooseZ++;
            callbacksRef.current.onTapPlaceConsumed(piece.id);
            syncBoardSprites(null);
            settleAndSnapGroup(piece.groupId);
            return;
          }
        }

        const w = screenToWorld(e.clientX, e.clientY);
        const hit = !completedRef.current
          ? hitTestPiece(w.x, w.y, e.pointerType === 'touch')
          : null;

        if (hit) {
          const groupSizes = computeGroupSizes();
          const isSingle = (groupSizes.get(hit.groupId) ?? 1) === 1;
          dragState = {
            pointerId: e.pointerId,
            pointerType: e.pointerType,
            pieceId: hit.id,
            groupId: hit.groupId,
            isSinglePiece: isSingle,
            fromExternalTray: false,
            startClientX: e.clientX,
            startClientY: e.clientY,
            lastWorldX: w.x,
            lastWorldY: w.y,
            hasMoved: false,
            touchOffsetApplied: false,
          };
          syncBoardSprites(hit.groupId);
        } else {
          panState = {
            pointerId: e.pointerId,
            lastX: e.clientX,
            lastY: e.clientY,
          };
        }
      };

      const handlePointerMove = (e: PointerEvent) => {
        if (pointers.has(e.pointerId)) {
          pointers.set(e.pointerId, {
            id: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            type: e.pointerType,
          });
        } else if (e.pointerType === 'mouse' && !dragState && !panState) {
          // Track hovered piece for desktop `R` key rotation
          const w = screenToWorld(e.clientX, e.clientY);
          const hit = hitTestPiece(w.x, w.y);
          hoveredPieceId = hit ? hit.id : null;
          canvas.style.cursor = hit ? 'grab' : selectedTapRef.current !== null ? 'crosshair' : 'default';
          return;
        }

        // Check if 2nd finger during touch-drag is actually pinching -> cancel drag & pinch-zoom!
        if (dragState?.secondFinger && dragState.secondFinger.pointerId === e.pointerId) {
          const distMoved = Math.hypot(
            e.clientX - dragState.secondFinger.startX,
            e.clientY - dragState.secondFinger.startY
          );
          if (distMoved > 18) {
            cancelActiveDragPeacefully();
            startPinchFromPointers();
          }
          return;
        }

        // Active 2-finger pinch-zoom + pan
        if (pinchState && pointers.size >= 2) {
          const pts = Array.from(pointers.values());
          const [a, b] = pts;
          const newDist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y));
          const newMidX = (a.x + b.x) * 0.5;
          const newMidY = (a.y + b.y) * 0.5;

          const rect = canvas.getBoundingClientRect();
          const scaleFactor = newDist / pinchState.dist;

          // Pan by midpoint delta
          camera.x += newMidX - pinchState.midX;
          camera.y += newMidY - pinchState.midY;
          zoomAtPoint(camera.scale * scaleFactor, newMidX - rect.left, newMidY - rect.top);

          pinchState = { dist: newDist, midX: newMidX, midY: newMidY };
          return;
        }

        // Active piece/cluster drag
        if (dragState && dragState.pointerId === e.pointerId) {
          const moveDist = Math.hypot(
            e.clientX - dragState.startClientX,
            e.clientY - dragState.startClientY
          );

          // Touch fingers naturally roll 7–13px during a tap; require 14px before activating drag
          const dragThreshold = dragState.pointerType === 'touch' ? 14 : 6;
          if (!dragState.hasMoved && moveDist > dragThreshold) {
            dragState.hasMoved = true;
            canvas.style.cursor = 'grabbing';

            // Apply 28px upward finger-visibility offset once touch drag activates
            if (dragState.pointerType === 'touch' && !dragState.touchOffsetApplied) {
              dragState.touchOffsetApplied = true;
              const liftWorld = TOUCH_DRAG_OFFSET_PX / camera.scale;
              for (const p of piecesRef.current) {
                if (p.location === 'board' && p.groupId === dragState.groupId) {
                  p.y -= liftWorld;
                }
              }
            }
          }

          if (dragState.hasMoved) {
            const w = screenToWorld(e.clientX, e.clientY);
            const dx = w.x - dragState.lastWorldX;
            const dy = w.y - dragState.lastWorldY;
            dragState.lastWorldX = w.x;
            dragState.lastWorldY = w.y;

            for (const p of piecesRef.current) {
              if (p.location === 'board' && p.groupId === dragState.groupId) {
                p.x += dx;
                p.y += dy;
                const vis = visuals.get(p.id);
                if (vis) {
                  vis.animPosStartTime = undefined;
                  vis.sprite.position.set(p.x, p.y);
                  vis.shadow.position.set(
                    p.x + 10 / camera.scale,
                    p.y + 14 / camera.scale
                  );
                }
              }
            }

            // Highlight tray tab/drawer & lift floating ghost above glass when dragging over trays
            const dropTarget = checkTrayDropAtPointer(
              e.clientX,
              e.clientY,
              dragState.touchOffsetApplied
            );
            if (dropTarget) {
              const draggedPiece = piecesRef.current[dragState.pieceId];
              hadTrayHoverOverlay = true;
              callbacksRef.current.onBoardDragOverTrayChange({
                pieceId: dragState.pieceId,
                rotation: draggedPiece?.rotation ?? 0,
                clientX: e.clientX,
                clientY: dragState.touchOffsetApplied ? e.clientY - TOUCH_DRAG_OFFSET_PX : e.clientY,
                trayId: dropTarget.trayId,
                zone: dropTarget.zone,
                isCluster: !dragState.isSinglePiece,
              });
            } else if (hadTrayHoverOverlay) {
              clearTrayHover();
            }
          }
          return;
        }

        // Active 1-finger / mouse camera pan
        if (panState && panState.pointerId === e.pointerId) {
          camera.x += e.clientX - panState.lastX;
          camera.y += e.clientY - panState.lastY;
          panState.lastX = e.clientX;
          panState.lastY = e.clientY;
          applyCamera();
        }
      };

      const handlePointerUpOrCancel = (e: PointerEvent) => {
        const isCancelled = e.type === 'pointercancel';
        pointers.delete(e.pointerId);

        // 2nd finger quick tap during touch-drag => rotate piece 90° clockwise!
        if (dragState?.secondFinger && dragState.secondFinger.pointerId === e.pointerId) {
          const sf = dragState.secondFinger;
          dragState.secondFinger = undefined;
          if (!isCancelled) {
            const elapsed = performance.now() - sf.startTime;
            const dist = Math.hypot(e.clientX - sf.startX, e.clientY - sf.startY);
            if (elapsed < 350 && dist <= 18) {
              const p = piecesRef.current[dragState.pieceId];
              if (p) rotateGroup(dragState.groupId, p.x, p.y, true);
            }
          }
          return;
        }

        if (pinchState && pointers.size < 2) {
          pinchState = null;
        }

        if (panState && panState.pointerId === e.pointerId) {
          panState = null;
        }

        if (dragState && dragState.pointerId === e.pointerId) {
          const active = dragState;
          dragState = null;
          canvas.style.cursor = 'default';
          clearTrayHover();

          if (isCancelled) {
            syncBoardSprites(null);
            callbacksRef.current.onPiecesMutated(
              piecesRef.current.map((p) => ({ ...p })),
              false
            );
            if (active.fromExternalTray) {
              callbacksRef.current.onExternalDragEnded?.();
            }
            return;
          }

          if (!active.hasMoved) {
            // Quick tap/click on a board piece rotates it 90° CW!
            const p = piecesRef.current[active.pieceId];
            if (p && settingsRef.current.rotationEnabled) {
              rotateGroup(active.groupId, p.x, p.y, true);
              syncBoardSprites(null);
              // Check if rotating in place created a snap match!
              settleAndSnapGroup(active.groupId, true);
            } else {
              syncBoardSprites(null);
            }
            return;
          }

          // Check if dropped onto any tray tab, open tray drawer body, or tray bar
          if (active.isSinglePiece) {
            const dropTarget = checkTrayDropAtPointer(
              e.clientX,
              e.clientY,
              active.touchOffsetApplied
            );
            if (dropTarget) {
              const p = piecesRef.current[active.pieceId];
              if (p) {
                p.location = 'tray';
                p.trayId = dropTarget.trayId;
                p.lastTrayId = dropTarget.trayId;
                p.groupId = p.id;
                syncBoardSprites(null);
                audioEngine.playQuickSortZip();
                callbacksRef.current.onReturnPieceToTray(p.id, dropTarget.trayId);
                callbacksRef.current.onPiecesMutated(
                  piecesRef.current.map((item) => ({ ...item })),
                  false
                );
                if (active.fromExternalTray) {
                  callbacksRef.current.onExternalDragEnded?.();
                }
                return;
              }
            }
          }

          settleAndSnapGroup(active.groupId);
          if (active.fromExternalTray) {
            callbacksRef.current.onExternalDragEnded?.();
          }
        }
      };

      const handleWheel = (e: WheelEvent) => {
        e.preventDefault();
        // Desktop: scroll wheel while dragging rotates piece 90°!
        if (dragState && settingsRef.current.rotationEnabled) {
          const p = piecesRef.current[dragState.pieceId];
          if (p) {
            rotateGroup(dragState.groupId, p.x, p.y, e.deltaY >= 0);
          }
          return;
        }
        const rect = canvas.getBoundingClientRect();
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        zoomAtPoint(camera.scale * factor, e.clientX - rect.left, e.clientY - rect.top);
      };

      const handleContextMenu = (e: MouseEvent) => {
        if (dragState) e.preventDefault();
      };

      const rotateActiveOrHovered = () => {
        if (!settingsRef.current.rotationEnabled || completedRef.current) return;
        if (dragState) {
          const p = piecesRef.current[dragState.pieceId];
          if (p) rotateGroup(dragState.groupId, p.x, p.y, true);
          return;
        }
        if (hoveredPieceId !== null) {
          const p = piecesRef.current[hoveredPieceId];
          if (p && p.location === 'board') {
            rotateGroup(p.groupId, p.x, p.y, true);
            settleAndSnapGroup(p.groupId);
          }
        }
      };

      const handleKeyDown = (e: KeyboardEvent) => {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;

        if (e.key === 'r' || e.key === 'R' || e.code === 'Space') {
          if (dragState || hoveredPieceId !== null) {
            e.preventDefault();
            rotateActiveOrHovered();
          }
        } else if (e.key === '0' || e.key === 'f' || e.key === 'F') {
          fitToScreen();
        } else if (e.key === '=' || e.key === '+') {
          zoomBy(1.18);
        } else if (e.key === '-') {
          zoomBy(1 / 1.18);
        }
      };

      let lastAspectLandscape = window.innerWidth > window.innerHeight;
      let orientTimer: number | null = null;
      const handleOrientationOrResize = () => {
        const isLandscape = window.innerWidth > window.innerHeight;
        if (isLandscape !== lastAspectLandscape) {
          lastAspectLandscape = isLandscape;
          if (orientTimer !== null) window.clearTimeout(orientTimer);
          orientTimer = window.setTimeout(() => {
            if (!destroyed) fitToScreen();
          }, 140);
        }
      };

      canvas.addEventListener('pointerdown', handlePointerDown);
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUpOrCancel);
      window.addEventListener('pointercancel', handlePointerUpOrCancel);
      canvas.addEventListener('wheel', handleWheel, { passive: false });
      canvas.addEventListener('contextmenu', handleContextMenu);
      window.addEventListener('keydown', handleKeyDown);
      window.addEventListener('resize', handleOrientationOrResize);
      window.addEventListener('orientationchange', handleOrientationOrResize);

      cleanupListeners = () => {
        if (orientTimer !== null) window.clearTimeout(orientTimer);
        canvas.removeEventListener('pointerdown', handlePointerDown);
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUpOrCancel);
        window.removeEventListener('pointercancel', handlePointerUpOrCancel);
        canvas.removeEventListener('wheel', handleWheel);
        canvas.removeEventListener('contextmenu', handleContextMenu);
        window.removeEventListener('keydown', handleKeyDown);
        window.removeEventListener('resize', handleOrientationOrResize);
        window.removeEventListener('orientationchange', handleOrientationOrResize);
      };

      // --- Shuffle Intro Animation (PRD 3.5) ---
      // 1. Show full photo on unobstructed canvas (0..900ms)
      // 2. Progressive die-cut sweep across the photo + crisp cut beat (900..1780ms)
      // 3. Staggered Tier 2 pieces fan & sweep onward into tray/perimeter (1780..2650ms)
      // 4. Fire onIntroFinished() so the tray glides smoothly into view
      let introStartTime: number | null = null;
      let introPhaseSprite: Sprite | null = null;
      let introCutSprite: Sprite | null = null;
      let introCutMask: Graphics | null = null;
      let introCutGlint: Graphics | null = null;
      let introPieceTargets: Array<{
        id: number;
        startX: number;
        startY: number;
        fanX: number;
        fanY: number;
        endX: number;
        endY: number;
        endRot: number;
        stagger: number;
        goesToTray: boolean;
      }> = [];

      if (playIntro && !completedRef.current) {
        await fullPhotoPromise;
        if (!destroyed && fullPhotoTexture) {
          introContainer.visible = true;
          clusterLayer.visible = false;
          looseLayer.visible = false;

          introPhaseSprite = new Sprite(fullPhotoTexture);
          introPhaseSprite.width = baked.boardWidth;
          introPhaseSprite.height = baked.boardHeight;
          introPhaseSprite.alpha = 0;
          introContainer.addChild(introPhaseSprite);

          // Render crisp dual-pass cut lines (subtle dark groove + warm ivory highlight)
          // so puzzle piece outlines stand out clearly over both bright and dark photo areas
          const cutCanvas = document.createElement('canvas');
          const scaleCut = Math.min(1, 1400 / Math.max(baked.boardWidth, baked.boardHeight));
          cutCanvas.width = Math.max(64, Math.round(baked.boardWidth * scaleCut));
          cutCanvas.height = Math.max(64, Math.round(baked.boardHeight * scaleCut));
          const cCtx = cutCanvas.getContext('2d');
          if (cCtx) {
            const graph = generateEdgeGraph(
              settingsRef.current.rows,
              settingsRef.current.cols,
              settingsRef.current.seed
            );
            const cellW = baked.pieceWidth * scaleCut;
            const cellH = baked.pieceHeight * scaleCut;

            cCtx.lineCap = 'round';
            cCtx.lineJoin = 'round';
            cCtx.strokeStyle = 'rgba(12, 14, 18, 0.58)';
            cCtx.lineWidth = Math.max(2.2, 3.4 * scaleCut);
            drawAllCutLines(cCtx, graph, cellW, cellH);

            cCtx.strokeStyle = 'rgba(255, 250, 240, 0.94)';
            cCtx.lineWidth = Math.max(1.25, 1.85 * scaleCut);
            drawAllCutLines(cCtx, graph, cellW, cellH);

            const cutSrc = new ImageSource({ resource: cutCanvas, scaleMode: 'linear' });
            cutLinesTexture = new Texture({ source: cutSrc });
            introCutSprite = new Sprite(cutLinesTexture);
            introCutSprite.width = baked.boardWidth;
            introCutSprite.height = baked.boardHeight;
            introCutSprite.alpha = 0;

            // Progressive top-to-bottom reveal mask so the cut visibly slices across the photo
            introCutMask = new Graphics();
            introCutMask.rect(0, 0, baked.boardWidth, 0.1).fill(0xffffff);
            introContainer.addChild(introCutMask);
            introCutSprite.mask = introCutMask;
            introContainer.addChild(introCutSprite);

            // Subtle luminous cutting line traveling along the sweep front
            introCutGlint = new Graphics();
            introCutGlint.visible = false;
            introContainer.addChild(introCutGlint);
          }

          const cx = baked.boardWidth * 0.5;
          const cy = baked.boardHeight * 0.5;
          const traySweepY = -baked.boardHeight * 0.42;
          const maxRows = Math.max(1, settingsRef.current.rows - 1);
          const maxCols = Math.max(1, settingsRef.current.cols - 1);

          introPieceTargets = piecesRef.current.map((p) => {
            const sx = (p.col + 0.5) * baked.pieceWidth;
            const sy = (p.row + 0.5) * baked.pieceHeight;
            const ang = Math.atan2(sy - cy, sx - cx);
            const dist = Math.hypot(sx - cx, sy - cy) + 80;
            const fanX = sx + Math.cos(ang) * dist * 0.24;
            const fanY = sy + Math.sin(ang) * dist * 0.24;
            const goesToTray = p.location === 'tray';
            // Organic cascading wave stagger (top rows peel slightly ahead into top tray)
            const rowFrac = p.row / maxRows;
            const colSpread = Math.abs(p.col / maxCols - 0.5) * 0.4;
            const stagger = Math.min(0.22, rowFrac * 0.16 + colSpread * 0.12);

            return {
              id: p.id,
              startX: sx,
              startY: sy,
              fanX,
              fanY,
              endX: goesToTray ? cx + (sx - cx) * 0.36 : p.x,
              endY: goesToTray ? traySweepY : p.y,
              endRot: degToRad(p.rotation),
              stagger,
              goesToTray,
            };
          });

          introStartTime = performance.now();
        } else if (!destroyed) {
          // Defensive guarantee: if full photo failed to decode, reveal tray immediately
          callbacksRef.current.onIntroFinished();
        }
      }

      // Paint first frame immediately (board outline + intro photo)
      app.render();

      // --- 60 FPS Animation Ticker ---
      app.ticker.add(() => {
        const now = performance.now();

        // 1. Shuffle Intro Animation timeline
        if (introStartTime !== null) {
          const elapsed = now - introStartTime;
          const T_FADE_IN = 180;
          const T_SHOW = 900;
          const T_CUT_SWEEP = 1620;
          const T_CUT_HOLD = 1780;
          const T_SWEEP = 2640;

          if (elapsed < T_SHOW) {
            // Stage 1: Crisp full-resolution photo alone on the craft table
            if (introPhaseSprite) {
              introPhaseSprite.alpha = Math.min(1, easeOutCubic(elapsed / T_FADE_IN));
            }
            if (introCutSprite) introCutSprite.alpha = 0;
            if (introCutGlint) introCutGlint.visible = false;
          } else if (elapsed < T_CUT_SWEEP) {
            // Stage 2a: Progressive die-cut lines sweep smoothly across the photo
            if (introPhaseSprite) introPhaseSprite.alpha = 1;
            const t = easeOutCubic((elapsed - T_SHOW) / (T_CUT_SWEEP - T_SHOW));
            const revealH = Math.max(1, baked.boardHeight * t);
            if (introCutSprite) {
              introCutSprite.alpha = Math.min(1, t * 2.4);
            }
            if (introCutMask) {
              introCutMask.clear();
              introCutMask.rect(0, 0, baked.boardWidth, revealH).fill(0xffffff);
            }
            if (introCutGlint) {
              const glintAlpha = Math.sin(t * Math.PI) * 0.65;
              introCutGlint.visible = glintAlpha > 0.02;
              introCutGlint.clear();
              introCutGlint
                .rect(0, Math.max(0, revealH - 6), baked.boardWidth, 6)
                .fill({ color: 0xfff8eb, alpha: glintAlpha * 0.35 })
                .moveTo(0, revealH)
                .lineTo(baked.boardWidth, revealH)
                .stroke({ color: 0xfffaf0, alpha: glintAlpha, width: 2.2 });
            }
          } else if (elapsed < T_CUT_HOLD) {
            // Stage 2b: Brief crisp beat showing the fully-cut jigsaw grid before pieces lift off
            if (introCutSprite) introCutSprite.alpha = 1;
            if (introCutMask) {
              introCutMask.clear();
              introCutMask.rect(0, 0, baked.boardWidth, baked.boardHeight).fill(0xffffff);
            }
            if (introCutGlint) introCutGlint.visible = false;
          } else if (elapsed < T_SWEEP) {
            // Stage 3: Swap seamlessly to full-res GPU pieces & sweep onward
            if (introContainer.visible) {
              introContainer.visible = false;
              clusterLayer.visible = true;
              looseLayer.visible = true;
              for (const item of introPieceTargets) {
                const vis = visuals.get(item.id);
                if (!vis) continue;
                vis.sprite.visible = true;
                vis.sprite.alpha = 1;
                vis.sprite.position.set(item.startX, item.startY);
                vis.sprite.rotation = 0;
                vis.sprite.scale.set(basePieceScale);
                if (vis.sprite.parent !== looseLayer) looseLayer.addChild(vis.sprite);
              }
            }
            const rawT = (elapsed - T_CUT_HOLD) / (T_SWEEP - T_CUT_HOLD);
            for (const item of introPieceTargets) {
              const vis = visuals.get(item.id);
              if (!vis) continue;
              const localT = Math.max(0, Math.min(1, (rawT - item.stagger) / (1 - item.stagger)));
              const e = easeOutCubic(localT);
              // Quadratic Bézier from exact photo grid -> gentle fan -> onward target
              const inv = 1 - e;
              const x = inv * inv * item.startX + 2 * inv * e * item.fanX + e * e * item.endX;
              const y = inv * inv * item.startY + 2 * inv * e * item.fanY + e * e * item.endY;
              vis.sprite.position.set(x, y);
              vis.sprite.rotation = item.endRot * e;
              if (item.goesToTray) {
                vis.sprite.alpha = Math.max(0, 1 - Math.max(0, (localT - 0.58) / 0.42));
                vis.sprite.scale.set(basePieceScale * (1 - 0.36 * e));
              } else {
                vis.sprite.scale.set(basePieceScale);
              }
            }
          } else {
            // Stage 4: Intro complete — restore exact native scale/alpha, sync board, & reveal tray!
            introStartTime = null;
            introContainer.visible = false;
            if (introCutSprite) introCutSprite.mask = null;
            if (introCutMask) {
              introCutMask.destroy();
              introCutMask = null;
            }
            if (introCutGlint) {
              introCutGlint.destroy();
              introCutGlint = null;
            }
            clusterLayer.visible = true;
            looseLayer.visible = true;
            for (const vis of visuals.values()) {
              vis.sprite.alpha = 1;
              vis.sprite.scale.set(basePieceScale);
            }
            syncBoardSprites(null);
            callbacksRef.current.onIntroFinished();
          }
          return;
        }

        // 2. Per-piece micro-animations (100ms magnetic snap, 120ms spring rotation, tidy push)
        for (const vis of visuals.values()) {
          if (vis.animPosStartTime !== undefined && vis.animPosDuration) {
            const t = Math.min(1, (now - vis.animPosStartTime) / vis.animPosDuration);
            const e = easeOutCubic(t);
            const x = vis.animStartX! + (vis.animTargetX! - vis.animStartX!) * e;
            const y = vis.animStartY! + (vis.animTargetY! - vis.animStartY!) * e;
            vis.sprite.position.set(x, y);
            if (vis.shadow.visible) {
              vis.shadow.position.set(x + 10 / camera.scale, y + 14 / camera.scale);
            }
            if (t >= 1) {
              vis.animPosStartTime = undefined;
            }
          }

          if (vis.animRotStartTime !== undefined && vis.animRotDuration) {
            const t = Math.min(1, (now - vis.animRotStartTime) / vis.animRotDuration);
            const e = easeOutBack(t);
            const rot = vis.animStartRot! + (vis.animTargetRot! - vis.animStartRot!) * e;
            vis.sprite.rotation = rot;
            if (vis.shadow.visible) {
              vis.shadow.rotation = rot;
            }
            if (t >= 1) {
              const p = piecesRef.current[vis.id];
              vis.sprite.rotation = p ? degToRad(p.rotation) : vis.animTargetRot!;
              if (vis.shadow.visible) vis.shadow.rotation = vis.sprite.rotation;
              vis.animRotStartTime = undefined;
            }
          }
        }

        // 3. Soft seam shimmers on newly snapped edges
        fxGraphics.clear();
        if (shimmers.length > 0) {
          for (let i = shimmers.length - 1; i >= 0; i--) {
            const sh = shimmers[i];
            const t = (now - sh.startTime) / sh.duration;
            if (t >= 1) {
              shimmers.splice(i, 1);
              continue;
            }
            const alpha = Math.sin(t * Math.PI) * 0.85;
            const travel = easeOutCubic(t);
            const hx = sh.x1 + (sh.x2 - sh.x1) * travel;
            const hy = sh.y1 + (sh.y2 - sh.y1) * travel;

            // Soft warm ivory-gold seam glow
            fxGraphics
              .moveTo(sh.x1, sh.y1)
              .lineTo(sh.x2, sh.y2)
              .stroke({ color: 0xfef3c7, alpha: alpha * 0.65, width: 4.5 / camera.scale, cap: 'round' });

            // Traveling highlight bead
            fxGraphics
              .circle(hx, hy, 5.5 / camera.scale)
              .fill({ color: 0xfffbeb, alpha });
          }
        }

        // 4. Completion Reveal: fade out cut lines to show crisp original photo
        if (completionRevealStart !== null && completionRevealStart > 0 && revealPhotoSprite.visible) {
          const t = Math.min(1, (now - completionRevealStart) / 950);
          revealPhotoSprite.alpha = easeOutCubic(t);
          if (t >= 1) {
            completionRevealStart = -1;
          }
        }
      });

      // Bind imperative runtime bridge
      runtimeRef.current = {
        fitToScreen,
        zoomBy,
        tidyLoosePieces,
        beginExternalPieceDrag,
        rotateActiveOrHovered,
        syncFromExternalState: (nextPieces: PieceState[]) => {
          piecesRef.current = nextPieces.map((p) => ({ ...p }));
          syncBoardSprites(dragState?.groupId ?? null);
        },
        updateGuideTheme: drawBoardGuide,
        updateGhostOpacity: (alpha: number) => {
          ghostSprite.alpha = alpha;
          ghostSprite.visible = alpha > 0.01;
        },
        triggerCompletionReveal,
      };

      // Apply initial ghost opacity if active
      if (ghostOpacityRef.current > 0.01) {
        ghostSprite.alpha = ghostOpacityRef.current;
        ghostSprite.visible = true;
      }
    };

    initBoard().catch((err) => {
      if (destroyed) return;
      const msg = err instanceof Error ? err.message : String(err);
      const isChunkMismatch =
        /importing a module script failed|failed to fetch dynamically imported module|loading chunk|mime type/i.test(
          msg
        );

      if (isChunkMismatch) {
        const key = 'tessera_board_chunk_reload_at';
        try {
          const last = Number(sessionStorage.getItem(key) || '0');
          if (Date.now() - last > 15_000) {
            sessionStorage.setItem(key, String(Date.now()));
            window.location.reload();
            return;
          }
        } catch {
          // fall through to inline prompt
        }
      }

      setBoardError(true);
    });

    return () => {
      destroyed = true;
      runtimeRef.current = null;
      cleanupListeners?.();

      // Explicit iOS Safari VRAM hygiene: destroy all textures, shaders, geometries & ImageSources
      for (const tex of ownedPieceTextures) {
        tex.destroy(false);
      }
      for (const base of ownedBaseTextures) {
        base.destroy(true);
      }
      for (const maskTex of ownedMaskTextures) {
        maskTex.destroy(true);
      }
      for (const geom of ownedGeometries) {
        geom.destroy(true);
      }
      for (const sh of ownedShaders) {
        sh.destroy(false);
      }
      fullPhotoTexture?.destroy(true);
      cutLinesTexture?.destroy(true);

      try {
        activeApp?.destroy(true, { children: true, texture: true, textureSource: true });
      } catch {
        // App may not have finished init if unmounted immediately
      }
    };
  }, [baked, imageUrl]);

  return (
    <div
      ref={hostRef}
      id="puzzle-board-canvas-host"
      className={`board-canvas-host mat-theme-${matTheme}`}
      aria-label={t('board.canvasAria')}
    >
      {boardError && (
        <div
          role="alert"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            padding: '24px',
            pointerEvents: 'auto',
          }}
        >
          <div
            style={{
              maxWidth: '340px',
              padding: '18px 20px',
              borderRadius: '14px',
              background: 'rgba(18, 25, 38, 0.94)',
              border: '1px solid rgba(255, 255, 255, 0.16)',
              color: '#f8fafc',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              alignItems: 'center',
            }}
          >
            <p style={{ margin: 0, fontSize: '0.88rem', lineHeight: 1.45 }}>
              {t('board.loadError')}
            </p>
            <button
              type="button"
              className="btn-primary-warm"
              onClick={() => window.location.reload()}
            >
              {t('board.reloadApp')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
