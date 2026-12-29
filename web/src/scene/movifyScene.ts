import * as THREE from 'three';
import type { ReactionKind, StageTitle } from '../types';
import { moodController } from '../moods';
import { createAtmosphere } from './atmosphere';
import type { Atmosphere } from './atmosphere';
import { createHeroBlob } from './blob';
import type { HeroBlob } from './blob';
import { CameraRig } from './camera';
import { PosterCardManager } from './cards';
import { GlobeControls } from './controls';
import { computeLayoutMetrics } from './layout';
import type {
  LayoutMetrics,
  SceneCallbacks,
  SceneUpdateState,
  SceneViewMode,
  VaultBadgePos,
} from './types';

export type { SceneCallbacks, SceneUpdateState, SceneViewMode, VaultBadgePos };

export function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl =
      Boolean(window.WebGLRenderingContext) && (c.getContext('webgl2') || c.getContext('webgl'));
    if (!gl) return false;
    const ext = gl.getExtension('WEBGL_lose_context');
    if (ext) ext.loseContext();
    return true;
  } catch {
    return false;
  }
}

export class MovifyScene {
  private callbacks: SceneCallbacks;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private sceneRoot: THREE.Group;
  private atmosphere: Atmosphere;
  private heroBlob: HeroBlob;
  private cameraRig: CameraRig;
  private cardManager: PosterCardManager;
  private controls: GlobeControls;

  private metrics: LayoutMetrics = {
    width: window.innerWidth,
    height: Math.max(1, window.innerHeight),
    aspect: window.innerWidth / Math.max(1, window.innerHeight),
    mobile: window.innerWidth <= 720,
    spread: 1,
    baseDist: 23,
    distMin: 18.4,
    distMax: 31.74,
    compY: 1.0,
    posterScaleBase: 1.36,
  };

  private currentTitles: StageTitle[] = [];
  private mode: SceneViewMode = 'galaxy';
  private selectedKey: string | null = null;
  private highlightKey: string | null = null;
  private chatOpen = false;
  private reactions: Record<string, ReactionKind> = {};
  private lastFocusToken = 0;

  private reduced: MediaQueryList;
  private introActive = false;
  private introElapsed = 0;
  private splash = 0;
  private pixelRatio = 1;
  private slowFrames = 0;
  private elapsed = 0;
  private lastFrame = performance.now();
  private raf = 0;
  private paused = false;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, callbacks: SceneCallbacks) {
    this.callbacks = callbacks;
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.introActive = !this.reduced.matches;

    THREE.ColorManagement.enabled = false;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(0xdff1ff, 1);

    this.scene = new THREE.Scene();
    this.sceneRoot = new THREE.Group();
    this.scene.add(this.sceneRoot);

    this.cameraRig = new CameraRig(window.innerWidth / Math.max(1, window.innerHeight));
    this.atmosphere = createAtmosphere(this.scene);
    this.heroBlob = createHeroBlob(this.scene);
    this.cardManager = new PosterCardManager(
      this.sceneRoot,
      this.renderer.capabilities.getMaxAnisotropy(),
    );

    this.controls = new GlobeControls({
      canvas,
      scene: this.scene,
      camera: this.cameraRig.camera,
      getMetrics: () => this.metrics,
      getSelectedKey: () => this.selectedKey,
      getActiveMeshes: () => this.cardManager.activeMeshes,
      getCardByKey: (key) => this.cardManager.cards.get(key),
      getScrollContainer: () => this.callbacks.getScrollContainer?.() ?? null,
      isReduced: () => this.reduced.matches,
      isSmallSet: () => this.currentTitles.length <= 5,
      skipIntro: () => this.skipIntro(),
      onSelectTitle: (item) => this.callbacks.onSelectTitle(item),
      onBackgroundClick: () => this.callbacks.onBackgroundClick(),
    });

    this.updateLayout();
    window.addEventListener('resize', this.updateLayout);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    if (import.meta.env.DEV) {
      (window as unknown as Record<string, unknown>).__movifyDebug = () => {
        const w = this.metrics.width;
        const h = this.metrics.height;
        const cam = this.cameraRig.camera;
        const tanHalfFov = Math.tan((cam.fov * Math.PI) / 360);
        const cards = this.cardManager.list.map((c) => {
          const v = c.mesh.position.clone().project(cam);
          const d = Math.max(0.1, cam.position.distanceTo(c.mesh.position));
          const hh = ((2.43 * 0.5 * c.scale) / (2 * d * tanHalfFov)) * h;
          const hw = hh * (1.62 / 2.43);
          return {
            key: c.key,
            title: c.item.title,
            x: Number(((v.x * 0.5 + 0.5) * w).toFixed(1)),
            y: Number(((-v.y * 0.5 + 0.5) * h).toFixed(1)),
            z: Number(c.mesh.position.z.toFixed(2)),
            top: Number(((-v.y * 0.5 + 0.5) * h - hh).toFixed(1)),
            bottom: Number(((-v.y * 0.5 + 0.5) * h + hh).toFixed(1)),
            widthPx: Number((hw * 2).toFixed(1)),
            hasRealPoster: c.hasRealPoster,
            visible: c.mesh.visible,
          };
        });
        return {
          mode: this.mode,
          ringRot: Number(this.controls.ringRot.toFixed(4)),
          targetRingRot: Number(this.controls.targetRingRot.toFixed(4)),
          globePitch: Number(this.controls.globePitch.toFixed(4)),
          targetGlobePitch: Number(this.controls.targetGlobePitch.toFixed(4)),
          dist: Number(this.controls.dist.toFixed(3)),
          targetDist: Number(this.controls.targetDist.toFixed(3)),
          freeCenterX:
            !this.metrics.mobile
              ? ((this.chatOpen ? 380 : 0) + (w - (this.selectedKey ? 410 : 0))) * 0.5
              : w * 0.5,
          cards,
        };
      };
    }

    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  public pulse(): void {
    this.splash = 1;
  }

  public setState(next: SceneUpdateState): void {
    const modeChanged = next.mode !== this.mode;
    const prevSelected = this.selectedKey;
    const titleKeysChanged =
      next.titles.length !== this.currentTitles.length ||
      next.titles.some((t, i) => t.key !== this.currentTitles[i]?.key);

    this.mode = next.mode;
    this.currentTitles = next.titles;
    this.selectedKey = next.selectedKey;
    this.highlightKey = next.highlightKey;
    this.chatOpen = next.chatOpen;
    this.reactions = next.reactions;

    const shouldFocusFirst =
      typeof next.subsetFocusToken === 'number' &&
      next.subsetFocusToken > 0 &&
      next.subsetFocusToken !== this.lastFocusToken;
    if (typeof next.subsetFocusToken === 'number') {
      this.lastFocusToken = next.subsetFocusToken;
    }

    if (modeChanged || titleKeysChanged) {
      this.cardManager.syncCards(next.titles, next.mode, this.metrics.compY);
      if (modeChanged || shouldFocusFirst) {
        this.splash = 1;
      }
      if (shouldFocusFirst && next.titles.length > 0) {
        const offset = next.titles.length <= 5 ? 0 : Math.PI / 8;
        this.controls.focusAngle(offset);
      }
      if (!next.selectedKey) {
        this.controls.panelFocus = false;
      }
    }

    if (next.selectedKey && next.selectedKey !== prevSelected) {
      const rec = this.cardManager.cards.get(next.selectedKey);
      if (rec) this.controls.focusCard(rec);
    } else if (!next.selectedKey && prevSelected) {
      this.controls.panelFocus = false;
      this.controls.noteInput();
    }

    this.cardManager.rebuildActiveMeshes();
    this.cardManager.computeTargets({
      mode: this.mode,
      elapsed: this.elapsed,
      spread: this.metrics.spread,
      compY: this.metrics.compY,
      globeQuat: this.controls.globeQuat,
      reactions: this.reactions,
      selectedKey: this.selectedKey,
    });
  }

  private skipIntro(): void {
    if (this.introActive) {
      this.introActive = false;
      this.introElapsed = 2;
    }
  }

  private updateLayout = (): void => {
    const { metrics, targetDist } = computeLayoutMetrics(
      window.innerWidth,
      window.innerHeight,
      this.metrics.baseDist,
      this.controls.targetDist,
    );
    this.metrics = metrics;
    this.controls.targetDist = targetDist;
    if (this.controls.dist < metrics.distMin) {
      this.controls.dist = metrics.distMin;
    }
    this.heroBlob.group.position.set(0, metrics.compY, 0);
    this.cardManager.refreshIntroStarts(metrics.compY);
    this.renderer.setSize(metrics.width, metrics.height, false);
    this.cameraRig.updateProjection(metrics.aspect);
  };

  private onVisibilityChange = (): void => {
    if (document.hidden) {
      this.paused = true;
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    } else if (this.paused && !this.disposed) {
      this.paused = false;
      this.lastFrame = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    }
  };

  private frame = (now: number): void => {
    if (this.paused || this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const realDt = Math.min(0.25, Math.max(0, (now - this.lastFrame) / 1000));
    const dt = Math.min(0.05, realDt);
    this.lastFrame = now;

    if (realDt > 0.022 && this.pixelRatio > 1) {
      if (++this.slowFrames > 45) {
        this.slowFrames = 0;
        this.pixelRatio = Math.max(1, this.pixelRatio - 0.25);
        this.renderer.setPixelRatio(this.pixelRatio);
      }
    } else {
      this.slowFrames = Math.max(0, this.slowFrames - 1);
    }

    const reduced = this.reduced.matches;
    const motion = reduced ? 0.12 : 1;
    this.elapsed += dt * motion;
    let introMix = 1;
    if (this.introActive) {
      this.introElapsed += realDt;
      const p = Math.min(1, this.introElapsed / 1.4);
      introMix = 1 - Math.pow(1 - p, 3);
      if (p >= 1) this.introActive = false;
    }

    this.controls.step(realDt, dt);

    const panelOpen = Boolean(this.selectedKey);
    const selectedCard = this.selectedKey ? this.cardManager.cards.get(this.selectedKey) : undefined;
    this.cameraRig.update({
      metrics: this.metrics,
      dist: this.controls.dist,
      introMix,
      realDt,
      reduced,
      panelOpen,
      panelFocus: this.controls.panelFocus,
      chatOpen: this.chatOpen,
      selectedCard,
    });

    const mood = moodController.current;
    this.splash *= Math.exp(-1.9 * dt);
    if (this.splash < 0.001) this.splash = 0;

    this.atmosphere.update(this.elapsed, dt, motion, reduced, mood);
    this.heroBlob.update({
      elapsed: this.elapsed,
      realDt,
      splash: this.splash,
      pointerInside: this.controls.pointerInside,
      pointerStrength: this.controls.pointerStrength,
      pointerSmooth: this.controls.pointerSmooth,
      reduced,
      mood,
      isVault: this.mode === 'vault',
      globeQuat: this.controls.globeQuat,
    });

    this.cardManager.computeTargets({
      mode: this.mode,
      elapsed: this.elapsed,
      spread: this.metrics.spread,
      compY: this.metrics.compY,
      globeQuat: this.controls.globeQuat,
      reactions: this.reactions,
      selectedKey: this.selectedKey,
    });
    this.cardManager.updateVisuals({
      realDt,
      elapsed: this.elapsed,
      introActive: this.introActive,
      introElapsed: this.introElapsed,
      posterScaleBase: this.metrics.posterScaleBase,
      hoveredKey: this.controls.hoveredKey,
      highlightKey: this.highlightKey,
      pointerSmooth: this.controls.pointerSmooth,
      reactions: this.reactions,
      mood,
    });

    this.controls.updateHover();

    this.cardManager.computeVaultBadges({
      isVault: this.mode === 'vault',
      panelOpen,
      chatOpen: this.chatOpen,
      metrics: this.metrics,
      camera: this.cameraRig.camera,
      onVaultBadges: this.callbacks.onVaultBadges,
    });

    this.renderer.render(this.scene, this.cameraRig.camera);
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    window.removeEventListener('resize', this.updateLayout);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.controls.dispose();
    this.cardManager.dispose();
    this.atmosphere.dispose();
    this.heroBlob.dispose();
    this.renderer.dispose();
    if (import.meta.env.DEV) {
      delete (window as unknown as Record<string, unknown>).__movifyDebug;
    }
  }
}
