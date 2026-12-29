import * as THREE from 'three';
import type { StageTitle, TitleReactionState } from '../types';
import { moodController } from '../moods';
import { createAtmosphere } from './atmosphere';
import type { Atmosphere } from './atmosphere';
import { createHeroBlob } from './blob';
import type { HeroBlob } from './blob';
import { CameraRig } from './camera';
import { PosterCardManager } from './cards';
import { GlobeControls } from './controls';
import { SpinChargeTracker, SPIN } from '../spinRefresh';
import { computeLayoutMetrics } from './layout';
import type {
  BallScreenInfo,
  LayoutMetrics,
  SceneCallbacks,
  SceneUpdateState,
  SceneViewMode,
  VaultBadgePos,
} from './types';

export type { BallScreenInfo, SceneCallbacks, SceneUpdateState, SceneViewMode, VaultBadgePos };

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
  private spinTracker: SpinChargeTracker;
  private spinCharge = 0;
  private lastWaveToken = 0;
  private ringGroup: THREE.Group;
  private ringProgress: THREE.Mesh;
  private ringProgressMat: THREE.MeshBasicMaterial;
  private ringBgMat: THREE.MeshBasicMaterial;
  private lastRingQuantized = -1;
  private lastSpinUiSignature = '';
  private spinUiVisible = false;
  private ballInfo: BallScreenInfo | null = null;
  private lastBallSignature = '';
  private bubblesOpen = false;
  private ballHoverPrev = false;

  private metrics: LayoutMetrics = {
    width: window.innerWidth,
    height: Math.max(1, window.innerHeight),
    aspect: window.innerWidth / Math.max(1, window.innerHeight),
    mobile: window.innerWidth <= 720,
    spread: 1,
    baseDist: 25,
    distMin: 18.4,
    distMax: 31.74,
    compY: 1.0,
    posterScaleBase: 1.36,
    fitRadius: 10,
  };

  private currentTitles: StageTitle[] = [];
  private mode: SceneViewMode = 'galaxy';
  private selectedKey: string | null = null;
  private highlightKey: string | null = null;
  private chatOpen = false;
  private reactions: Record<string, TitleReactionState> = {};
  private lastFocusToken = 0;
  private lastSetChangeToken = 0;
  private lastSelectionClosedAt = 0;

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
      (tex) => this.renderer.initTexture(tex),
    );
    this.cardManager.setReducedMotion(this.reduced.matches);

    // Thin progress ring around the blob (visible from ~35% spin charge).
    this.ringGroup = new THREE.Group();
    this.ringBgMat = new THREE.MeshBasicMaterial({
      color: 0x5b8cff,
      transparent: true,
      opacity: 0.22,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    const ringBg = new THREE.Mesh(new THREE.RingGeometry(3.05, 3.13, 72), this.ringBgMat);
    ringBg.renderOrder = 998;
    this.ringGroup.add(ringBg);
    this.ringProgressMat = new THREE.MeshBasicMaterial({
      color: 0xff86b8,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.ringProgress = new THREE.Mesh(new THREE.RingGeometry(3.05, 3.13, 72, 1, 0, 0.01), this.ringProgressMat);
    this.ringProgress.renderOrder = 999;
    this.ringGroup.add(this.ringProgress);
    this.ringGroup.visible = false;
    this.scene.add(this.ringGroup);

    this.spinTracker = new SpinChargeTracker({
      // Spin-to-refresh also works while the title card is open (the open
      // poster's slot is protected). Still off while typing in a text field.
      // The page decides per view: on in Galaxy, Vault and categories, off for people.
      isEnabled: () =>
        !this.isTextFocused() &&
        this.callbacks.isSpinEnabled?.() !== false,
      onCharge: (charge) => {
        this.spinCharge = charge;
      },
      onPrefetch: () => {
        this.callbacks.onSpinPrefetch?.(this.mode === 'vault' ? 'vault' : 'galaxy');
      },
      onTrigger: () => {
        this.callbacks.onSpinTrigger?.(this.mode === 'vault' ? 'vault' : 'galaxy');
      },
    });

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
      onHoverTitle: (item) => this.callbacks.onHoverTitle?.(item),
      onBackgroundClick: () => this.callbacks.onBackgroundClick(),
      onUserSpinAngle: (angleAbs) => this.spinTracker.feed(angleAbs, performance.now()),
      getBallInfo: () => this.ballInfo,
      onBallClick: () => this.callbacks.onBallClick?.(),
      onBallSpinStart: () => this.callbacks.onBallSpinStart?.(),
      onBallHover: (hover) => {
        if (hover && !this.ballHoverPrev) this.splash = Math.max(this.splash, 0.4);
        this.ballHoverPrev = hover;
      },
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
          quat: this.controls.globeQuat.toArray().map((n) => Number(n.toFixed(4))),
          totalYaw: Number(this.controls.totalYaw.toFixed(4)),
          totalPitch: Number(this.controls.totalPitch.toFixed(4)),
          dist: Number(this.controls.dist.toFixed(3)),
          targetDist: Number(this.controls.targetDist.toFixed(3)),
          gliding: this.controls.isGliding,
          baseDist: Number(this.metrics.baseDist.toFixed(2)),
          fitRadius: Number(this.metrics.fitRadius.toFixed(2)),
          spread: Number(this.metrics.spread.toFixed(3)),
          posterScaleBase: Number(this.metrics.posterScaleBase.toFixed(2)),
          spinCharge: Number(this.spinCharge.toFixed(4)),
          spinSpeed: Number(this.spinTracker.speedRadPerSec.toFixed(3)),
          spinTriggers: this.spinTracker.triggerCount,
          spinPrefetches: this.spinTracker.prefetchCount,
          spinDebug: this.spinTracker.debugState(performance.now()),
          wavePending: this.cardManager.hasPendingWave,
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

  public pulse(strength = 1): void {
    this.splash = Math.max(this.splash, strength);
  }

  public resetSpinCharge(): void {
    this.spinTracker.reset();
    this.spinCharge = 0;
  }

  private isTextFocused(): boolean {
    const a = document.activeElement;
    return Boolean(
      a &&
        (a.tagName === 'INPUT' ||
          a.tagName === 'TEXTAREA' ||
          a.tagName === 'SELECT' ||
          (a as HTMLElement).isContentEditable),
    );
  }

  public setState(next: SceneUpdateState): void {
    if (typeof next.moodBubblesOpen === 'boolean') this.bubblesOpen = next.moodBubblesOpen;
    const now = performance.now();
    const modeChanged = next.mode !== this.mode;
    const prevSelected = this.selectedKey;
    const selectionChanged = next.selectedKey !== prevSelected;
    const titleKeysChanged =
      next.titles.length !== this.currentTitles.length ||
      next.titles.some((t, i) => t.key !== this.currentTitles[i]?.key);
    const waveTokenChanged =
      typeof next.waveSwapToken === 'number' &&
      next.waveSwapToken > 0 &&
      next.waveSwapToken !== this.lastWaveToken;
    if (typeof next.waveSwapToken === 'number' && next.waveSwapToken > 0) {
      this.lastWaveToken = next.waveSwapToken;
    }
    const setChangeTokenChanged =
      typeof next.setChangeToken === 'number' &&
      next.setChangeToken > 0 &&
      next.setChangeToken !== this.lastSetChangeToken;
    if (typeof next.setChangeToken === 'number' && next.setChangeToken > 0) {
      this.lastSetChangeToken = next.setChangeToken;
    }
    const isWaveSwap =
      waveTokenChanged &&
      !modeChanged &&
      (next.mode === 'galaxy' || next.mode === 'vault') &&
      this.cardManager.list.length > 0 &&
      next.titles.length > 0;
    const isReactionChange = setChangeTokenChanged && next.setChangeKind === 'reaction';
    const isHomeChange = setChangeTokenChanged && next.setChangeKind !== 'reaction';

    if (prevSelected && !next.selectedKey) this.lastSelectionClosedAt = now;

    this.mode = next.mode;
    this.currentTitles = next.titles;
    this.selectedKey = next.selectedKey;
    this.highlightKey = next.highlightKey;
    this.chatOpen = next.chatOpen;
    this.reactions = next.reactions;
    this.cardManager.setReducedMotion(this.reduced.matches);
    this.cardManager.setProtectKey(next.selectedKey);

    const shouldFocusFirst =
      typeof next.subsetFocusToken === 'number' &&
      next.subsetFocusToken > 0 &&
      next.subsetFocusToken !== this.lastFocusToken;
    if (typeof next.subsetFocusToken === 'number') {
      this.lastFocusToken = next.subsetFocusToken;
    }

    const mgr = this.cardManager;
    const compY = this.metrics.compY;
    const quat = this.controls.globeQuat;

    if (isWaveSwap) {
      // Spin-refresh / New picks / Previous picks. Works with the title card
      // open too: the selected slot is protected, every other slot swaps.
      this.splash = Math.max(this.splash, 0.55);
      if (!next.selectedKey) this.controls.panelFocus = false;
      mgr.beginSetChange(next.titles, next.mode, compY, {
        full: true,
        protectKey: next.selectedKey,
        globeQuat: quat,
      });
    } else if (modeChanged && this.cardManager.list.length >= 0) {
      // A real view/subset change always wins over a reaction payload that
      // lands in the same beat: full re-layout path below.
      mgr.beginSetChange(next.titles, next.mode, compY, {
        full: true,
        recomputePositions: true,
        protectKey: next.selectedKey,
        globeQuat: quat,
      });
      if (mgr.hasDeferredPendings) mgr.releaseDeferredAfter(0);
      this.splash = 1;
      if (shouldFocusFirst && next.titles.length > 0 && next.titles.length <= 5) {
        this.controls.resetFront();
      }
      if (!next.selectedKey) {
        this.controls.panelFocus = false;
      }
    } else if (isReactionChange) {
      // Love it / Not for me refresh: do nothing while the title card is
      // open; start ~300 ms after it closes, at most ~6 visible changes.
      const priorityKey = next.reactionKey ?? next.selectedKey ?? prevSelected;
      if (next.selectedKey) {
        mgr.beginSetChange(next.titles, next.mode, compY, {
          limited: true,
          deferred: true,
          protectKey: next.selectedKey,
          priorityKey,
          globeQuat: quat,
        });
      } else {
        const sinceClose = this.lastSelectionClosedAt > 0 ? now - this.lastSelectionClosedAt : 9999;
        const waitForClose = sinceClose < 300;
        mgr.beginSetChange(next.titles, next.mode, compY, {
          limited: true,
          deferred: waitForClose,
          protectKey: null,
          priorityKey,
          releaseAt: waitForClose ? this.lastSelectionClosedAt + 300 : now,
          globeQuat: quat,
        });
      }
    } else if (isHomeChange && !modeChanged) {
      // Chat memory / library-driven home refresh: shared smooth path,
      // selected slot protected if a card happens to be open.
      mgr.beginSetChange(next.titles, next.mode, compY, {
        full: true,
        protectKey: next.selectedKey,
        globeQuat: quat,
      });
    } else if (modeChanged || titleKeysChanged) {
      // Galaxy <-> vault, person/chat/category subsets, initial load.
      mgr.beginSetChange(next.titles, next.mode, compY, {
        full: true,
        recomputePositions: true,
        protectKey: next.selectedKey,
        globeQuat: quat,
      });
      if (mgr.hasDeferredPendings) mgr.releaseDeferredAfter(0);
      if (modeChanged || shouldFocusFirst) {
        this.splash = 1;
      }
      if (shouldFocusFirst && next.titles.length > 0 && next.titles.length <= 5) {
        this.controls.resetFront();
      }
      if (!next.selectedKey) {
        this.controls.panelFocus = false;
      }
    } else if (selectionChanged && mgr.list.length > 0) {
      if (!next.selectedKey && prevSelected) {
        if (mgr.hasDeferredPendings) {
          // Reaction change: start ~300 ms after the card closes.
          mgr.releaseDeferredAfter(300);
        } else if (mgr.hasDivergenceFrom(this.currentTitles)) {
          // e.g. spin-while-open retained the selected poster: closing now
          // leaves exactly the new set.
          mgr.beginSetChange(this.currentTitles, this.mode, compY, {
            full: true,
            protectKey: null,
            globeQuat: quat,
          });
        }
      } else if (next.selectedKey) {
        // Opened/switched card: protect its slot; re-plan any held-over
        // remainder (a previously protected slot now swaps to its held title).
        if (mgr.hasDivergenceFrom(this.currentTitles)) {
          mgr.beginSetChange(this.currentTitles, this.mode, compY, {
            full: true,
            deferred: mgr.hasDeferredPendings,
            protectKey: next.selectedKey,
            globeQuat: quat,
          });
        }
      }
    }

    if (this.callbacks.isSpinEnabled?.() === false) {
      this.spinTracker.reset();
      this.spinCharge = 0;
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

  /** Projected ball centre/radius for hit-testing + the mood-bubble overlay. */
  private updateBallScreen(): void {
    const cam = this.cameraRig.camera;
    const center = this.heroBlob.group.position;
    const v = center.clone().project(cam);
    const edge = new THREE.Vector3(2.9, center.y, 0).project(cam);
    const x = (v.x * 0.5 + 0.5) * this.metrics.width;
    const y = (-v.y * 0.5 + 0.5) * this.metrics.height;
    const radiusPx = Math.abs((edge.x * 0.5 + 0.5) * this.metrics.width - x);
    const info: BallScreenInfo = {
      x,
      y,
      radiusPx,
      frontDist: cam.position.distanceTo(center) - 2.9,
    };
    this.ballInfo = info;
    if (this.callbacks.onBallScreen) {
      const sig = `${Math.round(x)}:${Math.round(y)}:${Math.round(radiusPx)}`;
      if (sig !== this.lastBallSignature) {
        this.lastBallSignature = sig;
        this.callbacks.onBallScreen(info);
      }
    }
  }

  private updateSpinRing(): void {
    // Visible beside the open card too (camera frames the free area).
    const show = this.spinCharge >= SPIN.FEEDBACK_THRESHOLD;
    this.ringGroup.visible = show;
    if (!show) {
      if (this.spinUiVisible) {
        this.spinUiVisible = false;
        this.lastSpinUiSignature = '';
        this.callbacks.onSpinChargeUi?.({ charge: 0, x: 0, y: 0, radiusPx: 0, visible: false });
      }
      this.lastRingQuantized = -1;
      return;
    }
    const cam = this.cameraRig.camera;
    this.ringGroup.position.copy(this.heroBlob.group.position);
    this.ringGroup.lookAt(cam.position);
    const quantized = Math.round(this.spinCharge * 50); // 0.02 steps
    if (quantized !== this.lastRingQuantized) {
      this.lastRingQuantized = quantized;
      const theta = Math.max(0.02, this.spinCharge * Math.PI * 2);
      const old = this.ringProgress.geometry;
      this.ringProgress.geometry = new THREE.RingGeometry(3.05, 3.13, 72, 1, 0, theta);
      this.ringProgress.rotation.z = Math.PI / 2 - theta;
      old.dispose();
      const fade = Math.min(1, Math.max(0, (this.spinCharge - SPIN.FEEDBACK_THRESHOLD) / 0.15));
      this.ringProgressMat.opacity = 0.25 + 0.7 * fade;
      this.ringBgMat.opacity = 0.08 + 0.16 * fade;
    }
    // DOM label position (projection of the blob centre), throttled.
    if (this.callbacks.onSpinChargeUi) {
      const v = this.heroBlob.group.position.clone().project(cam);
      const edge = new THREE.Vector3(3.1, this.heroBlob.group.position.y, 0).project(cam);
      const x = (v.x * 0.5 + 0.5) * this.metrics.width;
      const y = (-v.y * 0.5 + 0.5) * this.metrics.height;
      const radiusPx = Math.abs((edge.x * 0.5 + 0.5) * this.metrics.width - x);
      const sig = `${quantized}:${Math.round(x)}:${Math.round(y)}:${Math.round(radiusPx)}`;
      if (sig !== this.lastSpinUiSignature) {
        this.lastSpinUiSignature = sig;
        this.spinUiVisible = true;
        this.callbacks.onSpinChargeUi({
          charge: this.spinCharge,
          x,
          y,
          radiusPx,
          visible: true,
        });
      }
    }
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
    // Cap the step used by every animation integrator: a single long frame
    // (texture upload stall, GC) slows motion briefly instead of moving
    // posters by many frames' worth in one frame. Normal-rate motion is
    // unaffected and stays frame-rate independent.
    const sdt = Math.min(realDt, 0.05);
    let introMix = 1;
    if (this.introActive) {
      this.introElapsed += sdt;
      const p = Math.min(1, this.introElapsed / 1.4);
      introMix = 1 - Math.pow(1 - p, 3);
      if (p >= 1) this.introActive = false;
    }

    this.controls.step(this.bubblesOpen ? sdt * 0.35 : sdt, dt);
    this.spinTracker.tick(now, sdt);

    const panelOpen = Boolean(this.selectedKey);
    const selectedCard = this.selectedKey ? this.cardManager.cards.get(this.selectedKey) : undefined;
    this.cameraRig.update({
      metrics: this.metrics,
      dist: this.controls.dist,
      introMix,
      realDt: sdt,
      reduced,
      panelOpen,
      panelFocus: this.controls.panelFocus,
      chatOpen: this.chatOpen,
      selectedCard,
    });

    this.updateBallScreen();

    const mood = moodController.current;
    this.splash *= Math.exp(-1.9 * dt);
    if (this.splash < 0.001) this.splash = 0;

    this.atmosphere.update(this.elapsed, dt, motion, reduced, mood);
    this.heroBlob.update({
      elapsed: this.elapsed,
      realDt: sdt,
      splash: this.splash,
      pointerInside: this.controls.pointerInside,
      pointerStrength: this.controls.pointerStrength,
      pointerSmooth: this.controls.pointerSmooth,
      reduced,
      mood,
      isVault: this.mode === 'vault',
      globeQuat: this.controls.globeQuat,
      spinCharge: this.spinCharge,
    });
    this.updateSpinRing();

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
      realDt: this.bubblesOpen ? sdt * 0.5 : sdt,
      elapsed: this.elapsed,
      introActive: this.introActive,
      introElapsed: this.introElapsed,
      posterScaleBase: this.metrics.posterScaleBase,
      hoveredKey: this.controls.hoveredKey,
      highlightKey: this.highlightKey,
      pointerSmooth: this.controls.pointerSmooth,
      reactions: this.reactions,
      mood,
      reduced,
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
    this.spinTracker.reset();
    this.ringProgress.geometry.dispose();
    this.ringProgressMat.dispose();
    this.ringBgMat.dispose();
    this.cardManager.dispose();
    this.atmosphere.dispose();
    this.heroBlob.dispose();
    this.renderer.dispose();
    if (import.meta.env.DEV) {
      delete (window as unknown as Record<string, unknown>).__movifyDebug;
    }
  }
}
