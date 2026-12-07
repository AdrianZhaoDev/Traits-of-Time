import type { GameAudio } from '../../audio';
import type { HomeBackdrop } from '../../home-art';
import type { GamePlatform } from '../../platform';
import type { ReignsArtRegistry } from '../art';
import type {
  CardSide,
  MegaphoneMode,
  SwipeAppSnapshot,
  SwipeControllerPort,
  SwipeStat,
} from '../types';
import type { StageHitRegistry } from './hit';
import type { Rect } from './math';
import type { CanvasScrollView } from './scroll';

export type CodexTab = 'relics' | 'deaths' | 'combos' | 'titles' | 'talents';

export interface StatVisualState {
  displayValue: number;
  trailValue: number;
  pulse: number;
  flash: 'none' | 'gain' | 'loss';
  flashAlpha: number;
}

export interface CardMotionState {
  offsetX: number;
  offsetY: number;
  rotationRad: number;
  scale: number;
  alpha: number;
  thresholdX: number;
  previewSide: CardSide | null;
  flinging: boolean;
  dealProgress: number; // 0 -> 1
}

export interface RadialWheelState {
  active: boolean;
  originX: number;
  originY: number;
  pointerX: number;
  pointerY: number;
  hoveredMode: MegaphoneMode | null;
  openProgress: number; // 0 -> 1
}

export interface RelicDragState {
  active: boolean;
  relicId: string;
  slotIndex: number;
  x: number;
  y: number;
  targetStat: SwipeStat | null;
  overCard: boolean;
}

export interface StageLocalUiState {
  menuOpen: boolean;
  rulesOpen: boolean;
  recapOpen: boolean;
  ageNoticeOpen: boolean;
  codexTab: CodexTab;
  vibrationEnabled: boolean;
  pressedId: string | null;
  focusedId: string | null;
  comboBanner: { name: string; elapsed: number; duration: number } | null;
  bossBanner: { title: string; elapsed: number; duration: number } | null;
}

export interface StageDrawContext {
  ctx: CanvasRenderingContext2D;
  width: number; // always 750 logical units
  height: number;
  safeTop: number;
  safeBottom: number;
  cssScale: number; // 750 / viewportWidth
  now: number;
  reducedMotion: boolean;
  state: SwipeAppSnapshot;
  controller: SwipeControllerPort;
  audio: GameAudio;
  platform: GamePlatform;
  art: ReignsArtRegistry;
  homeBackdrop: HomeBackdrop;
  relicIcons: ReadonlyMap<string, string>;
  hits: StageHitRegistry;
  scrolls: Map<string, CanvasScrollView>;
  statsVisual: Record<SwipeStat, StatVisualState>;
  cardMotion: CardMotionState;
  wheel: RadialWheelState;
  relicDrag: RelicDragState;
  local: StageLocalUiState;
  statRects: Record<SwipeStat, Rect>;
  cardRect: Rect;
  megaphoneRect: Rect;
  relicSlotRects: Rect[];
  onMutateLocal: () => void;
  onTriggerAction: (invoke: () => unknown) => void;
}
