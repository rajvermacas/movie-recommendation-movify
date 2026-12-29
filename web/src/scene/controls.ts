import * as THREE from 'three';
import type { StageTitle } from '../types';
import type { CardRecord, LayoutMetrics } from './types';
import { CAM_DIR_X, CAM_DIR_Y, CAM_DIR_Z } from './types';

export type ControlsDeps = {
  canvas: HTMLCanvasElement;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  getMetrics: () => LayoutMetrics;
  getSelectedKey: () => string | null;
  getActiveMeshes: () => THREE.Mesh[];
  getCardByKey: (key: string) => CardRecord | undefined;
  getScrollContainer: () => HTMLElement | null;
  isReduced: () => boolean;
  isSmallSet: () => boolean;
  skipIntro: () => void;
  onSelectTitle: (item: StageTitle) => void;
  onHoverTitle?: (item: StageTitle) => void;
  onBackgroundClick: () => void;
  /** Absolute angle (rad) travelled by direct user input only. */
  onUserSpinAngle?: (angleAbsRad: number) => void;
  /** Central ball screen circle + front-surface depth, or null. */
  getBallInfo?: () => { x: number; y: number; radiusPx: number; frontDist: number } | null;
  /** Click (no drag) landed on the ball with no poster in front of it. */
  onBallClick?: () => void;
  /** User started spinning by drag, wheel or arrow keys. */
  onBallSpinStart?: () => void;
  /** Ball hover entered/left (for glow/wobble). */
  onBallHover?: (hover: boolean) => void;
};

const KEY_TWINS: Record<string, string> = { '+': '=', '=': '+', '-': '_', _: '-' };
const ARROW_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  '+',
  '=',
  '-',
  '_',
]);

// Exact orthonormal camera screen axes (fixed slight elevation, zero roll)
const SCREEN_RIGHT = new THREE.Vector3(1, 0, 0);
const CAM_DIR = new THREE.Vector3(CAM_DIR_X, CAM_DIR_Y, CAM_DIR_Z).normalize();
const SCREEN_UP = new THREE.Vector3().crossVectors(CAM_DIR, SCREEN_RIGHT).normalize();
const IDENTITY_QUAT = new THREE.Quaternion();

/**
 * Infinite quaternion-based globe controls. Every horizontal/vertical input
 * premultiplies about the fixed camera screen axes so the front of the globe
 * always follows the fingers in every orientation with zero pole flip or limit.
 */
export class GlobeControls {
  globeQuat = new THREE.Quaternion();
  targetQuat = new THREE.Quaternion();
  dist = 25;
  targetDist = 25;
  panelFocus = false;

  pointerStrength = 0;
  pointerSmooth = new THREE.Vector2(0, 0);
  pointerInside = false;
  hoveredKey: string | null = null;
  ballHovered = false;
  private lastPickDist = Infinity;

  // Cumulative counters for telemetry/debugging
  totalYaw = 0;
  totalPitch = 0;

  private velRot = 0;
  private velPitch = 0;
  private velDist = 0;
  private gestureStartTargetDist = 0;
  private lastInputAt = performance.now();
  private autoBlend = 0;
  private lastMoveT = 0;
  private keysHeld = new Set<string>();
  private pointerTargetStrength = 0;
  private pointerNdc = new THREE.Vector2(0, 0);
  private frameNo = 0;
  private pointers = new Map<number, { x: number; y: number }>();
  private dragging = false;
  private dragged = false;
  private lastX = 0;
  private lastY = 0;
  private downX = 0;
  private downY = 0;
  private pinchDist = 0;
  private pinching = false;
  private pinchMoved = false;
  private hoverPendingKey: string | null = null;
  private hoverFiredKey: string | null = null;
  private hoverDeadline = 0;
  private pinchStartDist = 0;
  private pinchStartTargetDist = 0;
  private pointerMoved = false;

  private qH = new THREE.Quaternion();
  private qV = new THREE.Quaternion();
  private qDelta = new THREE.Quaternion();
  private tmpFrom = new THREE.Vector3();
  private raycaster = new THREE.Raycaster();
  private pickVec = new THREE.Vector2();
  private hits: THREE.Intersection[] = [];
  private deps: ControlsDeps;

  constructor(deps: ControlsDeps) {
    this.deps = deps;
    this.bind();
  }

  get isGliding(): boolean {
    return this.glide !== null;
  }

  private glide: { from: THREE.Quaternion; to: THREE.Quaternion; t: number; dur: number } | null =
    null;
  private distVel = 0;

  /**
   * Smoothly glide the globe to an absolute orientation (focus a card,
   * reset to front). Ease-in-out over a duration scaled by the angle, by
   * real elapsed time, so the first frame never teleports like an
   * exponential slerp toward a jumped target would.
   */
  private startGlide(to: THREE.Quaternion): void {
    const angle = this.globeQuat.angleTo(to);
    this.targetQuat.copy(to);
    if (angle < 0.002) {
      this.globeQuat.copy(to);
      this.glide = null;
      return;
    }
    const durScale = this.deps.isReduced() ? 0.45 : 1;
    const dur = Math.max(0.55, Math.min(1.15, 0.5 + angle * 0.55)) * durScale;
    this.glide = {
      from: this.globeQuat.clone(),
      to: to.clone(),
      t: 0,
      dur: Math.max(0.12, dur),
    };
  }

  private applyScreenDelta(dYaw: number, dPitch: number, fromAuto = false): void {
    if (this.glide && (dYaw !== 0 || dPitch !== 0)) {
      if (fromAuto) return; // idle auto-spin never interrupts a glide
      // User input takes over from the current visual orientation.
      this.targetQuat.copy(this.globeQuat);
      this.glide = null;
    }
    if (dYaw !== 0) {
      this.qH.setFromAxisAngle(SCREEN_UP, dYaw);
      this.targetQuat.premultiply(this.qH);
      this.totalYaw += dYaw;
    }
    if (dPitch !== 0) {
      this.qV.setFromAxisAngle(SCREEN_RIGHT, dPitch);
      this.targetQuat.premultiply(this.qV);
      this.totalPitch += dPitch;
    }
    this.targetQuat.normalize();
  }

  private clampDist(v: number): number {
    const m = this.deps.getMetrics();
    return Math.min(m.distMax, Math.max(m.distMin, v));
  }

  /**
   * An open card is shown from close up. Zooming starts from that view, not
   * from the farther resting distance, so pinching in never moves away first.
   */
  private startZoom(): void {
    if (!this.panelFocus || !this.deps.getSelectedKey()) return;
    const m = this.deps.getMetrics();
    const p = this.deps.camera.position;
    const seen = this.clampDist(Math.hypot(p.x, p.y - m.compY, p.z));
    if (seen < this.targetDist) {
      this.targetDist = seen;
      this.dist = seen;
      this.distVel = 0;
    }
    this.releasePanelFocus();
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

  noteInput(): void {
    this.lastInputAt = performance.now();
    this.autoBlend = 0;
  }

  private releasePanelFocus(): void {
    if (this.deps.getSelectedKey()) this.panelFocus = false;
  }

  private panelCanScroll(down: boolean): boolean {
    const scroller = this.deps.getScrollContainer();
    if (!scroller) return false;
    return (
      scroller.scrollHeight > scroller.clientHeight + 1 &&
      (down
        ? scroller.scrollTop < scroller.scrollHeight - scroller.clientHeight - 1
        : scroller.scrollTop > 0)
    );
  }

  /** Rotate target orientation by the shortest arc so `rec` faces the camera. */
  focusCard(rec: CardRecord): void {
    this.panelFocus = true;
    const base = rec.vaultLocalPos ?? rec.localPos;
    if (base.lengthSq() < 1e-6) return;
    this.tmpFrom.copy(base).normalize().applyQuaternion(this.targetQuat).normalize();
    this.qDelta.setFromUnitVectors(this.tmpFrom, CAM_DIR);
    this.targetQuat.premultiply(this.qDelta).normalize();
    this.velRot = 0;
    this.velPitch = 0;
    this.startGlide(this.targetQuat);
  }

  resetFront(): void {
    this.targetQuat.identity();
    this.velRot = 0;
    this.velPitch = 0;
    this.startGlide(IDENTITY_QUAT);
  }

  private updatePointer(e: PointerEvent): void {
    this.pointerNdc.x = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    this.pointerNdc.y = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;
    this.pointerMoved = true;
    this.pointerInside = true;
    this.pointerTargetStrength = Math.max(0, 1 - this.pointerNdc.length() * 0.75);
  }

  private pickAt(forClick = false): string | null {
    this.lastPickDist = Infinity;
    this.raycaster.setFromCamera(this.pickVec.copy(this.pointerNdc), this.deps.camera);
    this.hits.length = 0;
    this.raycaster.intersectObjects(this.deps.getActiveMeshes(), false, this.hits);
    for (let i = 0; i < this.hits.length; i++) {
      const key = this.hits[i].object.userData.key as string | undefined;
      if (!key) continue;
      const c = this.deps.getCardByKey(key);
      if (!c || c.key !== key) continue;
      if (forClick) {
        // Clicks work right after load: painted, fading-in and even
        // not-yet-painted posters open (details load by id). A poster
        // mid swap-out still shows its current title, so it may open too.
        if (c.targetOpacity > 0.15 && (c.op > 0.08 || c.texReady || c.awaitingPaint)) {
          this.lastPickDist = this.hits[i].distance;
          return key;
        }
      } else if (!c.swapFlipping && c.texReady && c.targetOpacity > 0.3 && c.op > 0.25) {
        this.lastPickDist = this.hits[i].distance;
        return key;
      }
    }
    return null;
  }

  /** Ball screen circle test at client coords; poster distance decides ties. */
  private ballAt(clientX: number, clientY: number): boolean {
    const ball = this.deps.getBallInfo?.();
    if (!ball) return false;
    const dx = clientX - ball.x;
    const dy = clientY - ball.y;
    return dx * dx + dy * dy <= ball.radiusPx * ball.radiusPx * 1.04;
  }

  /** True when the picked poster sits in front of the ball's front surface. */
  private posterInFrontOfBall(pickedKey: string | null): boolean {
    if (!pickedKey) return false;
    const ball = this.deps.getBallInfo?.();
    if (!ball) return false;
    return this.lastPickDist < ball.frontDist;
  }

  private setBallHovered(hover: boolean): void {
    if (this.ballHovered === hover) return;
    this.ballHovered = hover;
    this.deps.canvas.classList.toggle('ball-hover', hover);
    this.deps.onBallHover?.(hover);
  }

  step(realDt: number, dt: number): void {
    const nowMs = performance.now();
    const panelOpen = Boolean(this.deps.getSelectedKey());
    const keysActive = !this.isTextFocused() && this.keysHeld.size > 0;
    const scroller = this.deps.getScrollContainer();
    const metrics = this.deps.getMetrics();
    const reduced = this.deps.isReduced();

    if (keysActive) {
      const wantRotVel =
        ((this.keysHeld.has('ArrowRight') ? 1 : 0) - (this.keysHeld.has('ArrowLeft') ? 1 : 0)) *
        1.5;
      let wantPitchVel =
        ((this.keysHeld.has('ArrowDown') ? 1 : 0) - (this.keysHeld.has('ArrowUp') ? 1 : 0)) * 1.1;
      if (wantPitchVel !== 0 && panelOpen && scroller && scroller.contains(document.activeElement)) {
        if (this.keysHeld.has('ArrowDown') && this.panelCanScroll(true)) wantPitchVel -= 1.1;
        if (this.keysHeld.has('ArrowUp') && this.panelCanScroll(false)) wantPitchVel += 1.1;
      }
      const zoomKey = this.keysHeld.has('+') || this.keysHeld.has('=');
      const outKey = this.keysHeld.has('-') || this.keysHeld.has('_');
      const wantDistVel = ((outKey ? 1 : 0) - (zoomKey ? 1 : 0)) * 6.5 * (metrics.baseDist / 19.5);
      const kk = 1 - Math.exp(-8 * realDt);
      this.velRot += (wantRotVel - this.velRot) * kk;
      this.velPitch += (wantPitchVel - this.velPitch) * kk;
      this.velDist += (wantDistVel - this.velDist) * kk;
      this.applyScreenDelta(this.velRot * realDt, this.velPitch * realDt);
      this.deps.onUserSpinAngle?.(Math.hypot(this.velRot * realDt, this.velPitch * realDt));
      this.targetDist = this.clampDist(this.targetDist + this.velDist * realDt);
    } else if (!this.dragging && !this.pinching && nowMs - this.lastInputAt > 120) {
      if (this.velRot !== 0 || this.velPitch !== 0) {
        this.applyScreenDelta(this.velRot * realDt, this.velPitch * realDt);
      }
      this.targetDist = this.clampDist(this.targetDist + this.velDist * realDt);
      const decay = Math.exp(-2.4 * realDt);
      this.velRot *= decay;
      this.velPitch *= decay;
      this.velDist *= decay;
      if (Math.abs(this.velRot) < 0.003) this.velRot = 0;
      if (Math.abs(this.velPitch) < 0.003) this.velPitch = 0;
      if (Math.abs(this.velDist) < 0.02) this.velDist = 0;
    }

    const idle = !this.dragging && !this.pinching && !keysActive && nowMs - this.lastInputAt > 3000;
    const smallSet = this.deps.isSmallSet();
    if (idle && !panelOpen && smallSet && !this.glide) {
      // Keep 1-5 title sets front-facing gently when idle instead of leaving
      // them behind the orb (glide, never a snap).
      if (this.globeQuat.angleTo(IDENTITY_QUAT) > 0.02) this.startGlide(IDENTITY_QUAT);
    }
    // No vertical spring back to level for globes: stays where user left it; auto-spin turns about screen UP
    const canAuto = !reduced && !smallSet && !this.hoveredKey && idle && !panelOpen;
    this.autoBlend +=
      ((canAuto ? 1 : 0) - this.autoBlend) * (1 - Math.exp(-(canAuto ? 1.1 : 6) * realDt));
    if (this.autoBlend > 0.001) {
      this.applyScreenDelta(0.07 * this.autoBlend * realDt, 0, true);
    }

    if (this.glide) {
      const g = this.glide;
      g.t += realDt / g.dur;
      const p = Math.min(1, g.t);
      const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      this.globeQuat.slerpQuaternions(g.from, g.to, e).normalize();
      if (p >= 1) this.glide = null;
    } else {
      const kQuat = 1 - Math.exp(-(reduced ? 22 : 10) * realDt);
      this.globeQuat.slerp(this.targetQuat, kQuat).normalize();
    }
    // Critically damped zoom spring (zero initial velocity on target jumps).
    {
      const omegaD = reduced ? 14 : 6.5;
      const acc =
        (this.targetDist - this.dist) * omegaD * omegaD - this.distVel * 2 * omegaD;
      this.distVel += acc * realDt;
      this.dist += this.distVel * realDt;
      const m = metrics;
      if (this.dist < m.distMin * 0.7) {
        this.dist = m.distMin * 0.7;
        this.distVel = 0;
      }
    }

    this.pointerStrength +=
      (this.pointerTargetStrength - this.pointerStrength) * (1 - Math.exp(-4 * dt));
    this.pointerSmooth.x +=
      (this.pointerNdc.x - this.pointerSmooth.x) * (1 - Math.exp(-5 * dt));
    this.pointerSmooth.y +=
      (this.pointerNdc.y - this.pointerSmooth.y) * (1 - Math.exp(-5 * dt));
  }

  updateHover(): void {
    if (this.pointerMoved || (this.pointerInside && (this.frameNo = (this.frameNo + 1) % 6) === 0)) {
      this.pointerMoved = false;
      if (!this.dragging && this.pointerInside) {
        this.deps.scene.updateMatrixWorld();
        const prevKey = this.hoveredKey;
        const picked = this.pickAt();
        // A poster in front of the ball always wins; over the ball itself
        // (no front poster under the pointer) the ball wins over back posters.
        const m = this.deps.getMetrics();
        const clientX = ((this.pointerNdc.x * 0.5 + 0.5) * m.width);
        const clientY = ((-this.pointerNdc.y * 0.5 + 0.5) * m.height);
        const overBall = this.ballAt(clientX, clientY) && !this.posterInFrontOfBall(picked);
        this.hoveredKey = overBall ? null : picked;
        this.setBallHovered(overBall);
        this.deps.canvas.classList.toggle('pointing', Boolean(this.hoveredKey));
        if (this.hoveredKey !== prevKey) {
          this.hoverPendingKey = this.hoveredKey;
          this.hoverFiredKey = null;
          this.hoverDeadline = performance.now() + 150;
        }
      } else {
        this.hoveredKey = null;
        this.hoverPendingKey = null;
        this.hoverFiredKey = null;
        this.setBallHovered(false);
        this.deps.canvas.classList.remove('pointing');
      }
    }
    // Pointer resting on the same poster for ~150 ms starts its prefetch.
    if (
      this.hoveredKey &&
      this.hoverPendingKey === this.hoveredKey &&
      this.hoverFiredKey !== this.hoveredKey &&
      !this.dragging &&
      performance.now() >= this.hoverDeadline
    ) {
      const card = this.deps.getCardByKey(this.hoveredKey);
      if (card) this.deps.onHoverTitle?.(card.item);
      this.hoverFiredKey = this.hoveredKey;
    }
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.deps.skipIntro();
    this.noteInput();
    // A new first press means any pointer still remembered was never released.
    if (e.isPrimary && this.pointers.size > 0) this.releaseAllPointers();
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.updatePointer(e);
    if (this.pointers.size === 1) {
      this.dragging = true;
      this.dragged = false;
      this.pinching = false;
      this.pinchMoved = false;
      this.downX = this.lastX = e.clientX;
      this.downY = this.lastY = e.clientY;
      this.lastMoveT = e.timeStamp || performance.now();
      this.velRot = 0;
      this.velPitch = 0;
      this.velDist = 0;
      this.deps.canvas.classList.add('grabbing');
      try {
        this.deps.canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    } else if (this.pointers.size === 2) {
      const pts = Array.from(this.pointers.values());
      this.pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      this.pinchStartDist = this.pinchDist;
      this.startZoom();
      this.pinchStartTargetDist = this.targetDist;
      this.pinching = true;
      this.pinchMoved = true;
      this.dragging = false;
      this.dragged = true;
      this.velRot = 0;
      this.velPitch = 0;
      this.velDist = 0;
    }
  };

  /**
   * The browser can drop a release (let go outside the page, app switch,
   * system gesture). Without this the globe stays grabbed and ignores posters.
   */
  private releaseAllPointers(): void {
    const canvas = this.deps.canvas;
    const ids = Array.from(this.pointers.keys());
    this.pointers.clear();
    this.dragging = false;
    this.dragged = false;
    this.pinching = false;
    this.pinchMoved = false;
    this.pinchDist = 0;
    this.velRot = 0;
    this.velPitch = 0;
    canvas.classList.remove('grabbing');
    for (const id of ids) {
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    }
  }

  private onVisibilityChange = (): void => {
    if (document.hidden) this.releaseAllPointers();
  };

  private onLostCapture = (e: PointerEvent): void => this.endPointer(e, true);

  private onPointerMove = (e: PointerEvent): void => {
    this.updatePointer(e);
    if (e.pointerType === 'mouse' && this.pointers.size > 0 && (e.buttons & 1) === 0) {
      this.releaseAllPointers();
    }
    if (this.pointers.has(e.pointerId)) {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (this.pointers.size === 2 && this.pinching) {
      const pts = Array.from(this.pointers.values());
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      // Proportional like ctrl-wheel/gesture zoom: same finger travel
      // changes the same fraction of distance at any zoom level.
      this.targetDist = this.clampDist(
        this.pinchStartTargetDist * (this.pinchStartDist / Math.max(1, d)),
      );
      this.releasePanelFocus();
      this.noteInput();
      this.dragged = true;
      return;
    }
    if (!this.dragging) return;
    const dx = e.clientX - this.lastX;
    const dy = e.clientY - this.lastY;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > 7) {
      if (!this.dragged) this.deps.onBallSpinStart?.();
      this.dragged = true;
    }
    const dtEv = Math.max(0.008, ((e.timeStamp || performance.now()) - this.lastMoveT) / 1000);
    const dYaw = dx * 0.0052;
    const dPitch = dy * 0.0052;
    this.applyScreenDelta(dYaw, dPitch);
    this.deps.onUserSpinAngle?.(Math.hypot(dYaw, dPitch));
    this.velRot = this.velRot * 0.65 + Math.max(-3.5, Math.min(3.5, dYaw / dtEv)) * 0.35;
    this.velPitch = this.velPitch * 0.65 + Math.max(-3, Math.min(3, dPitch / dtEv)) * 0.35;
    this.releasePanelFocus();
    this.noteInput();
    this.lastMoveT = e.timeStamp || performance.now();
  };

  private endPointer(e: PointerEvent, cancelled: boolean): void {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) {
      this.pinching = false;
      this.pinchDist = 0;
    }
    if (this.pointers.size === 0) {
      this.deps.canvas.classList.remove('grabbing');
      const wasDragged = this.dragged;
      const wasPinch = this.pinchMoved;
      this.dragging = false;
      this.dragged = false;
      this.pinching = false;
      this.pinchMoved = false;
      this.hoveredKey = null;
      this.setBallHovered(false);
      this.deps.canvas.classList.remove('pointing');
      if (!wasDragged && !wasPinch && !cancelled) {
        this.updatePointer(e);
        this.deps.scene.updateMatrixWorld();
        const key = this.pickAt(true);
        if (!this.posterInFrontOfBall(key) && this.ballAt(e.clientX, e.clientY)) {
          this.deps.onBallClick?.();
        } else if (key) {
          const card = this.deps.getCardByKey(key);
          if (card) this.deps.onSelectTitle(card.item);
        } else {
          this.deps.onBackgroundClick();
        }
      }
    } else {
      this.dragging = false;
      this.dragged = true;
      const p = this.pointers.values().next().value;
      if (p) {
        this.lastX = p.x;
        this.lastY = p.y;
      }
    }
  }

  private onPointerUp = (e: PointerEvent): void => this.endPointer(e, false);
  private onPointerCancel = (e: PointerEvent): void => this.endPointer(e, true);
  private onPointerLeave = (): void => {
    this.pointerInside = false;
    this.pointerTargetStrength = 0;
    this.hoveredKey = null;
    this.setBallHovered(false);
    this.deps.canvas.classList.remove('pointing');
  };
  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.deps.skipIntro();
    const mult = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1;
    const dx = e.deltaX * mult;
    const dy = e.deltaY * mult;
    if (e.ctrlKey) {
      this.startZoom();
      // Proportional, so a pinch feels the same near and far
      this.targetDist = this.clampDist(this.targetDist * Math.exp(dy * 0.006));
      this.velDist = 0;
    } else {
      // Exact mockup sensitivity; no own inertia on wheel
      this.applyScreenDelta(-dx * 0.0022, -dy * 0.0022);
      this.deps.onUserSpinAngle?.(Math.hypot(dx * 0.0022, dy * 0.0022));
      this.velRot = 0;
      this.velPitch = 0;
    }
    this.releasePanelFocus();
    this.deps.onBallSpinStart?.();
    this.noteInput();
  };

  // Pinches over cards, the search box or the header zoom the globe too;
  // otherwise the browser would zoom the whole page instead.
  private onWindowWheel = (e: WheelEvent): void => {
    if (e.ctrlKey && e.target !== this.deps.canvas) this.onWheel(e);
  };

  private onGestureStart = (e: Event): void => {
    e.preventDefault();
    this.deps.skipIntro();
    this.startZoom();
    this.gestureStartTargetDist = this.targetDist;
    this.velDist = 0;
    this.noteInput();
  };

  private onGestureChange = (e: Event): void => {
    e.preventDefault();
    const scale = (e as unknown as { scale?: number }).scale;
    if (typeof scale === 'number' && scale > 0) {
      this.targetDist = this.clampDist(this.gestureStartTargetDist / scale);
    }
    this.releasePanelFocus();
    this.noteInput();
  };

  private onGestureEnd = (e: Event): void => {
    e.preventDefault();
  };

  private onTouchMove = (e: TouchEvent): void => {
    if (e.cancelable) e.preventDefault();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!ARROW_KEYS.has(e.key)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return; // preserve browser zoom/nav shortcuts
    if (this.isTextFocused()) return;
    const scroller = this.deps.getScrollContainer();
    if (
      this.deps.getSelectedKey() &&
      scroller &&
      scroller.contains(document.activeElement) &&
      ((e.key === 'ArrowDown' && this.panelCanScroll(true)) ||
        (e.key === 'ArrowUp' && this.panelCanScroll(false)))
    ) {
      return;
    }
    e.preventDefault();
    this.deps.skipIntro();
    this.deps.onBallSpinStart?.();
    if (!e.key.startsWith('Arrow')) this.startZoom();
    this.releasePanelFocus();
    this.noteInput();
    if (!this.keysHeld.has(e.key)) {
      this.keysHeld.add(e.key);
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') this.velRot = 0;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') this.velPitch = 0;
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    // Shift may be released first, so "+" can come back up as "=" (and "_" as "-").
    const twin = KEY_TWINS[e.key];
    const twinHeld = twin !== undefined && this.keysHeld.delete(twin);
    if (this.keysHeld.delete(e.key) || twinHeld) {
      this.noteInput();
      if (this.deps.isReduced()) {
        this.velRot = 0;
        this.velPitch = 0;
        this.velDist = 0;
      }
    }
  };

  private onBlur = (): void => {
    this.releaseAllPointers();
    this.keysHeld.clear();
  };

  private bind(): void {
    const c = this.deps.canvas;
    c.addEventListener('pointerdown', this.onPointerDown);
    c.addEventListener('pointermove', this.onPointerMove);
    c.addEventListener('pointerup', this.onPointerUp);
    c.addEventListener('pointercancel', this.onPointerCancel);
    c.addEventListener('lostpointercapture', this.onLostCapture);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    c.addEventListener('pointerleave', this.onPointerLeave);
    c.addEventListener('contextmenu', this.onContextMenu);
    c.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('wheel', this.onWindowWheel, { passive: false });
    window.addEventListener('gesturestart', this.onGestureStart, { passive: false });
    window.addEventListener('gesturechange', this.onGestureChange, { passive: false });
    window.addEventListener('gestureend', this.onGestureEnd, { passive: false });
    c.addEventListener('touchmove', this.onTouchMove, { passive: false });
    document.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  dispose(): void {
    const c = this.deps.canvas;
    c.removeEventListener('pointerdown', this.onPointerDown);
    c.removeEventListener('pointermove', this.onPointerMove);
    c.removeEventListener('pointerup', this.onPointerUp);
    c.removeEventListener('pointercancel', this.onPointerCancel);
    c.removeEventListener('lostpointercapture', this.onLostCapture);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    c.removeEventListener('pointerleave', this.onPointerLeave);
    c.removeEventListener('contextmenu', this.onContextMenu);
    c.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('wheel', this.onWindowWheel);
    window.removeEventListener('gesturestart', this.onGestureStart);
    window.removeEventListener('gesturechange', this.onGestureChange);
    window.removeEventListener('gestureend', this.onGestureEnd);
    c.removeEventListener('touchmove', this.onTouchMove);
    document.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }
}
