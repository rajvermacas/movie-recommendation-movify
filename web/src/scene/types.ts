import type * as THREE from 'three';
import type { ReactionKind, StageTitle } from '../types';

export type VaultBadgePos = {
  key: string;
  ignored: number;
  x: number;
  y: number;
  opacity: number;
  visible: boolean;
};

export type SceneCallbacks = {
  onSelectTitle: (item: StageTitle) => void;
  onBackgroundClick: () => void;
  onVaultBadges?: (badges: VaultBadgePos[]) => void;
  getScrollContainer?: () => HTMLElement | null;
};

export type SceneViewMode = 'galaxy' | 'vault' | 'subset';

export type SceneUpdateState = {
  mode: SceneViewMode;
  titles: StageTitle[];
  selectedKey: string | null;
  highlightKey: string | null;
  chatOpen: boolean;
  reactions: Record<string, ReactionKind>;
  subsetFocusToken?: number;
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
};

export const CARD_W = 1.62;
export const CARD_H = 2.43;
export const PITCH_MAX = (65 * Math.PI) / 180;
