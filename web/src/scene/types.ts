import type * as THREE from 'three';
import type { StageTitle, TitleReactionState } from '../types';

export type VaultBadgePos = {
  key: string;
  ignored: number;
  x: number;
  y: number;
  opacity: number;
  visible: boolean;
};

export type SpinChargeUiState = {
  charge: number;
  x: number;
  y: number;
  radiusPx: number;
  visible: boolean;
};

export type BallScreenInfo = {
  x: number;
  y: number;
  radiusPx: number;
  /** Camera distance to the ball's front surface (poster depth compare). */
  frontDist: number;
};

export type SceneCallbacks = {
  onSelectTitle: (item: StageTitle) => void;
  onHoverTitle?: (item: StageTitle) => void;
  onBackgroundClick: () => void;
  onVaultBadges?: (badges: VaultBadgePos[]) => void;
  getScrollContainer?: () => HTMLElement | null;
  /** Spin-to-refresh: enabled only in Galaxy/Vault with nothing open. */
  isSpinEnabled?: () => boolean;
  onSpinPrefetch?: (view: 'galaxy' | 'vault') => void;
  onSpinTrigger?: (view: 'galaxy' | 'vault') => void;
  onSpinChargeUi?: (state: SpinChargeUiState) => void;
  /** Throttled projection of the central ball (for the mood-bubble overlay). */
  onBallScreen?: (info: BallScreenInfo | null) => void;
  /** Click (no drag) on the ball itself, with no poster in front of it. */
  onBallClick?: () => void;
  /** User started spinning (drag/wheel/arrow keys): close mood bubbles. */
  onBallSpinStart?: () => void;
};

export type SceneViewMode = 'galaxy' | 'vault' | 'subset';

export type SceneUpdateState = {
  mode: SceneViewMode;
  titles: StageTitle[];
  selectedKey: string | null;
  highlightKey: string | null;
  chatOpen: boolean;
  reactions: Record<string, TitleReactionState>;
  subsetFocusToken?: number;
  /** Incremented when titles arrive via spin-refresh / New picks / Previous picks. */
  waveSwapToken?: number;
  /** Incremented when a home payload is applied after a reaction/memory/library change. */
  setChangeToken?: number;
  setChangeKind?: 'reaction' | 'home';
  /** Title whose reaction triggered a 'reaction' change (the marked poster). */
  reactionKey?: string | null;
  /** Mood bubbles open: globe motion slows while posters stay visible. */
  moodBubblesOpen?: boolean;
};

export type CardRecord = {
  key: string;
  index: number;
  item: StageTitle;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  shadow: THREE.Mesh;
  shadowMaterial: THREE.MeshBasicMaterial;
  localPos: THREE.Vector3;
  vaultLocalPos: THREE.Vector3 | null;
  bobPhase: number;
  bobSpeed: number;
  targetPos: THREE.Vector3;
  vel: THREE.Vector3;
  introStart: THREE.Vector3;
  targetYaw: number;
  targetOpacity: number;
  targetScale: number;
  haze: number;
  op: number;
  hover: number;
  scale: number;
  hasRealPoster: boolean;
  posterUrlAttempted: string | null;
  // Wave-swap flip visuals (1 = untouched)
  swapScaleFactor: number;
  swapOpacityFactor: number;
  swapYawExtra: number;
  swapFlipping: boolean;
  // Unified set-change animation state (see PosterCardManager.beginSetChange)
  swapPhase: 'idle' | 'deferred' | 'wait' | 'waitBack' | 'out' | 'awaitPaint' | 'in';
  swapT: number;
  swapFromOpacity: number;
  swapFromScale: number;
  swapGentle: boolean;
  awaitingPaint: boolean;
  paintQueued: boolean;
  posterToken: number;
  texReady: boolean;
};

export type LayoutMetrics = {
  width: number;
  height: number;
  aspect: number;
  mobile: boolean;
  spread: number;
  baseDist: number;
  distMin: number;
  distMax: number;
  compY: number;
  posterScaleBase: number;
  fitRadius: number;
};

export const CARD_W = 1.62;
export const CARD_H = 2.43;
// Fixed camera elevation direction, matching CameraRig (zero roll)
export const CAM_DIR_X = 0;
export const CAM_DIR_Y = 0.184;
export const CAM_DIR_Z = 0.983;
