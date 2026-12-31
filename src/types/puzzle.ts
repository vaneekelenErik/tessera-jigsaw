// Core data models from Master PRD v2.0 + runtime & worker contracts

export type SortingMode = 'auto' | 'manual';
export type EdgeDetectionMode = 'off' | 'edges' | 'corners_and_edges';
export type InitialPlacementMode = 'tray' | 'board_perimeter';
export type MatTheme = 'dark' | 'mid' | 'light';
export type RotationAngle = 0 | 90 | 180 | 270;
export type TrayType = 'unsorted' | 'corners' | 'edges' | 'mixed' | 'color' | 'custom';
export type TrayDockMode = 'top' | 'right';

export type PuzzleMode = 'classic' | 'wasgij';
export type PuzzleSource =
  | 'local_upload'
  | 'image_bank'
  | 'ai_studio'
  | 'ai_wasgij'
  | 'daily_featured';
export type ComplexityTier = 'relaxing' | 'balanced' | 'challenging' | 'brutal';
export type ImageBankCategory = 'villages' | 'nature' | 'comics' | 'patterns';
export type WasgijTwistType = 'mystery' | 'original' | 'destiny';

export interface TemplatePuzzleMeta {
  templateId: string;
  title: string;
  complexityTier: ComplexityTier;
  category: ImageBankCategory;
}

export interface WasgijPuzzleMeta {
  twistType: WasgijTwistType;
  clueImageBlob: Blob;
  boxTagline: string;
  hintsLeaflet: [string, string, string];
  unlockedHintCount: 0 | 1 | 2 | 3;
  solutionRevealed: boolean;
}

export interface AiPuzzleMeta {
  modelUsed: string;
  resolution: '1K' | '2K';
  styleMasterId?: string;
  complexityTier?: ComplexityTier;
  synthIdPresent: true;
  previewMode?: boolean;
}

export interface ActiveWasgijContext {
  twistType: WasgijTwistType;
  clueImageUrl: string;
  boxTagline: string;
  hintsLeaflet: [string, string, string];
  unlockedHintCount: 0 | 1 | 2 | 3;
  solutionRevealed: boolean;
}

// Stored once in IndexedDB `puzzle_assets` store
export interface PuzzleAsset {
  id: string;
  title: string;
  imageBlob: Blob;
  thumbnailBlob?: Blob;
  imageWidth: number;
  imageHeight: number;
  createdAt: number;
  mode?: PuzzleMode;
  source?: PuzzleSource;
  templateMeta?: TemplatePuzzleMeta;
  wasgijMeta?: WasgijPuzzleMeta;
  aiMeta?: AiPuzzleMeta;
}

// Stored and debounced in IndexedDB `puzzle_state` store
export interface PuzzleState {
  id: string; // Matches PuzzleAsset.id
  updatedAt: number;
  elapsedSeconds: number;
  completed: boolean;
  hasPlayedIntro?: boolean;
  settings: PuzzleSettings;
  trays: Tray[];
  pieces: PieceState[];
}

export interface PuzzleSettings {
  targetPieceCount: number;
  rows: number;
  cols: number;
  rotationEnabled: boolean;
  sortingMode: SortingMode;
  edgeDetection: EdgeDetectionMode;
  initialPlacement: InitialPlacementMode; // Used when sortingMode === 'manual'
  seed: number;
  matTheme: MatTheme;
}

export interface Tray {
  id: string;
  type: TrayType;
  origin: 'system' | 'user';
  label: string; // Always editable by the user
  hexColor?: string; // OKLab cluster centroid or user-picked swatch
  iconId: string; // WCAG 1.4.1 non-color identifier
  sortOrder: number;
}

export interface PieceState {
  id: number; // 0 to (rows * cols - 1)
  row: number; // Correct grid row
  col: number; // Correct grid col
  isCorner: boolean;
  isEdge: boolean;
  groupId: number; // Union-Find cluster root ID
  location: 'tray' | 'board';
  trayId: string | null;
  lastTrayId?: string | null; // Remembers origin tray when dragged onto the board
  x: number; // Board world coordinates (piece center)
  y: number;
  rotation: RotationAngle;
  zIndex: number;
}

// Summary entry for the "My Puzzles" library
export interface PuzzleLibraryEntry {
  id: string;
  title: string;
  thumbnailUrl?: string;
  imageWidth: number;
  imageHeight: number;
  createdAt: number;
  updatedAt: number;
  elapsedSeconds: number;
  completed: boolean;
  totalPieces: number;
  placedConnections: number;
  progressPercent: number;
  rows: number;
  cols: number;
  rotationEnabled: boolean;
  mode?: PuzzleMode;
  source?: PuzzleSource;
  complexityTier?: ComplexityTier;
}

// Procedural Bézier edge descriptor shared by adjacent pieces
export interface EdgeCurveParams {
  /** +1 means tab protrudes in positive axis direction (right for vertical edge, down for horizontal edge), -1 opposite, 0 flat border */
  sign: -1 | 0 | 1;
  /** Offset of tab center along edge (-0.08 to +0.08) */
  offset: number;
  /** Height/protrusion of tab relative to edge length (0.19 to 0.25) */
  tabDepth: number;
  /** Neck half-width relative to edge length (0.075 to 0.105) */
  neckWidth: number;
  /** Head half-width relative to edge length (0.155 to 0.195) */
  headWidth: number;
  /** Subtle shoulder asymmetry (-0.025 to +0.025) */
  asymmetry: number;
  /** Curvature bulb factor */
  bulb: number;
}

export interface PuzzleEdgeGraph {
  rows: number;
  cols: number;
  /** Horizontal interior edges: (rows - 1) x cols */
  hEdges: EdgeCurveParams[][];
  /** Vertical interior edges: rows x (cols - 1) */
  vEdges: EdgeCurveParams[][];
}

// Sprite frame inside a packed 2048x2048 texture atlas
export interface PieceSpriteFrame {
  pieceId: number;
  atlasIndex: number;
  /** Rect in atlas pixels */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Center of the piece's base cell relative to sprite top-left (in sprite px) */
  centerOffsetX: number;
  centerOffsetY: number;
}

// Tier 2 GPU full-resolution mask+bevel frame mapping a piece onto the full-res source photo texture
export interface MaskSpriteFrame {
  pieceId: number;
  atlasIndex: number;
  /** Rect in mask atlas pixels */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Center of the piece's base cell relative to mask rect top-left (in mask px) */
  centerOffsetX: number;
  centerOffsetY: number;
  /** Exact normalized [0..1] UVs into the full-resolution source photo texture (including tab bleed) */
  photoU0: number;
  photoV0: number;
  photoU1: number;
  photoV1: number;
  /** Exact centered logical world quad bounds relative to piece center (0, 0) */
  localLeft: number;
  localTop: number;
  localRight: number;
  localBottom: number;
}

// Per-piece OKLab perceptual sample extracted during slicing (cached so mid-game Auto-Sort is instant)
export interface PieceColorFeature {
  pieceId: number;
  meanL: number;
  meanA: number;
  meanB: number;
  variance: number; // Perceptual standard deviation in OKLab
}

export interface BakedPuzzleAtlasResult {
  atlases: ImageBitmap[];
  frames: PieceSpriteFrame[];
  maskAtlases: ImageBitmap[];
  maskFrames: MaskSpriteFrame[];
  maskAtlasSize: number;
  maskScale: number;
  colorFeatures: PieceColorFeature[];
  pieceWidth: number; // Logical world px per grid cell width
  pieceHeight: number; // Logical world px per grid cell height
  spriteScale: number; // Ratio between tray atlas sprite px and logical world px
  boardWidth: number;
  boardHeight: number;
  autoTrays?: Tray[];
  autoTrayAssignments?: Record<number, string>;
}

// Worker messages
export interface SliceWorkerRequest {
  type: 'SLICE_PUZZLE';
  requestId: string;
  imageBitmap: ImageBitmap;
  rows: number;
  cols: number;
  seed: number;
  runAutoSort: boolean;
  edgeDetection: EdgeDetectionMode;
}

export interface SliceWorkerProgress {
  type: 'PROGRESS';
  requestId: string;
  stage: 'slicing' | 'atlasing' | 'clustering';
  percent: number;
  message: string;
}

export interface SliceWorkerResponse {
  type: 'SLICE_COMPLETE';
  requestId: string;
  result: BakedPuzzleAtlasResult;
}

export interface SliceWorkerError {
  type: 'ERROR';
  requestId: string;
  error: string;
}

export type WorkerOutboundMessage =
  | SliceWorkerProgress
  | SliceWorkerResponse
  | SliceWorkerError;

// Crop box normalized [0..1]
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
