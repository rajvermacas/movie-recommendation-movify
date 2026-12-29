import * as THREE from 'three';
import type { StageTitle } from '../types';
import type { CardRecord, LayoutMetrics } from './types';
import { PITCH_MAX } from './types';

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
  onBackgroundClick: () => void;
};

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

export class GlobeControls {
  ringRot = 0;
  targetRingRot = 0;
  dist = 19.5;
  targetDist = 19.5;
  globePitch = 0;
  targetGlobePitch = 0;
  pitchVel = 0;
  globeQuat = new THREE.Quaternion();
  panelFocus = false;

  pointerStrength = 0;
  pointerSmooth = new THREE.Vector2(0, 0);
  pointerInside = false;
  hoveredKey: string | null = null;

  private globeEuler = new THREE.Euler(0, 0, 0, 'YXZ');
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
  private pinchStartDist = 0;
  private pinchStartTargetDist = 0;
  private pointerMoved = false;

  private raycaster = new THREE.Raycaster();
  private pickVec = new THREE.Vector2();
  private hits: THREE.Intersection[] = [];
  private deps: ControlsDeps;

  constructor(deps: ControlsDeps) {
    this.deps = deps;
    this.bind();
  }

  private clampDist(v: number): number {
    const m = this.deps.getMetrics();
    return Math.min(m.distMax, Math.max(m.distMin, v));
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

  focusCard(rec: CardRecord): void {
    this.panelFocus = true;
    const p = rec.mesh.position;
    this.targetRingRot =
      this.ringRot -
      Math.atan2(p.x, p.z * Math.cos(this.globePitch) - p.y * Math.sin(this.globePitch));
    this.targetGlobePitch = 0;
    this.velRot = 0;
    this.velPitch = 0;
  }

  focusAngle(offset: number): void {
    const delta = Math.atan2(
      Math.sin(-offset - this.targetRingRot),
      Math.cos(-offset - this.targetRingRot),
    );
    this.targetRingRot += delta;
    this.velRot = 0;
    this.targetGlobePitch = 0;
  }

  private updatePointer(e: PointerEvent): void {
    this.pointerNdc.x = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
    this.pointerNdc.y = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;
    this.pointerMoved = true;
    this.pointerInside = true;
    this.pointerTargetStrength = Math.max(0, 1 - this.pointerNdc.length() * 0.75);
  }

  private pickAt(): string | null {
    this.raycaster.setFromCamera(this.pickVec.copy(this.pointerNdc), this.deps.camera);
    this.hits.length = 0;
    this.raycaster.intersectObjects(this.deps.getActiveMeshes(), false, this.hits);
    for (let i = 0; i < this.hits.length; i++) {
      const key = this.hits[i].object.userData.key as string | undefined;
      if (!key) continue;
      const c = this.deps.getCardByKey(key);
      if (c && c.targetOpacity > 0.3 && c.op > 0.25) return key;
    }
    return null;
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
      this.targetRingRot += this.velRot * realDt;
      this.targetGlobePitch = Math.max(
        -PITCH_MAX,
        Math.min(PITCH_MAX, this.targetGlobePitch + this.velPitch * realDt),
      );
      this.targetDist = this.clampDist(this.targetDist + this.velDist * realDt);
    } else if (!this.dragging && !this.pinching && nowMs - this.lastInputAt > 120) {
      this.targetRingRot += this.velRot * realDt;
      this.targetGlobePitch = Math.max(
        -PITCH_MAX,
        Math.min(PITCH_MAX, this.targetGlobePitch + this.velPitch * realDt),
      );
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
    if (idle && !panelOpen) {
      this.targetGlobePitch += (0 - this.targetGlobePitch) * (1 - Math.exp(-1.1 * realDt));
      if (smallSet) {
        // Keep 1-5 title sets front-facing gently when idle instead of orbiting offscreen
        const shortest = Math.atan2(
          Math.sin(0 - this.targetRingRot),
          Math.cos(0 - this.targetRingRot),
        );
        this.targetRingRot += shortest * (1 - Math.exp(-1.1 * realDt));
      }
    }
    const canAuto = !reduced && !smallSet && !this.hoveredKey && idle && !panelOpen;
    this.autoBlend +=
      ((canAuto ? 1 : 0) - this.autoBlend) * (1 - Math.exp(-(canAuto ? 1.1 : 6) * realDt));
    if (this.autoBlend > 0.001) {
      this.targetRingRot += 0.07 * this.autoBlend * realDt;
    }

    this.ringRot += (this.targetRingRot - this.ringRot) * (1 - Math.exp(-9 * realDt));
    this.dist += (this.targetDist - this.dist) * (1 - Math.exp(-6.5 * realDt));

    const pdt = Math.min(realDt, 0.033);
    this.pitchVel += ((this.targetGlobePitch - this.globePitch) * 120 - this.pitchVel * 22) * pdt;
    this.globePitch += this.pitchVel * pdt;
    if (this.globePitch > PITCH_MAX) {
      this.globePitch = PITCH_MAX;
      this.pitchVel = 0;
    }
    if (this.globePitch < -PITCH_MAX) {
      this.globePitch = -PITCH_MAX;
      this.pitchVel = 0;
    }
    this.globeQuat.setFromEuler(this.globeEuler.set(this.globePitch, this.ringRot, 0));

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
        this.hoveredKey = this.pickAt();
        this.deps.canvas.classList.toggle('pointing', Boolean(this.hoveredKey));
      } else {
        this.hoveredKey = null;
        this.deps.canvas.classList.remove('pointing');
      }
    }
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.deps.skipIntro();
    this.noteInput();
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

  private onPointerMove = (e: PointerEvent): void => {
    this.updatePointer(e);
    if (this.pointers.has(e.pointerId)) {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (this.pointers.size === 2 && this.pinching) {
      const pts = Array.from(this.pointers.values());
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      this.targetDist = this.clampDist(
        this.pinchStartTargetDist -
          (d - this.pinchStartDist) * 0.045 * (this.deps.getMetrics().baseDist / 19.5),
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
      this.dragged = true;
    }
    const dtEv = Math.max(0.008, ((e.timeStamp || performance.now()) - this.lastMoveT) / 1000);
    const dYaw = dx * 0.0052;
    const dPitch = dy * 0.0052;
    this.targetRingRot += dYaw;
    this.targetGlobePitch = Math.max(
      -PITCH_MAX,
      Math.min(PITCH_MAX, this.targetGlobePitch + dPitch),
    );
    this.velRot = this.velRot * 0.65 + Math.max(-3.5, Math.min(3.5, dYaw / dtEv)) * 0.35;
    this.velPitch = this.velPitch * 0.65 + Math.max(-3, Math.min(3, dPitch / dtEv)) * 0.35;
    this.releasePanelFocus();
    this.noteInput();
    this.lastMoveT = e.timeStamp || performance.now();
  };

  private endPointer(e: PointerEvent, cancelled: boolean): void {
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
      this.deps.canvas.classList.remove('pointing');
      if (!wasDragged && !wasPinch && !cancelled) {
        this.updatePointer(e);
        this.deps.scene.updateMatrixWorld();
        const key = this.pickAt();
        if (key) {
          const card = this.deps.getCardByKey(key);
          if (card) this.deps.onSelectTitle(card.item);
        } else if (this.deps.getSelectedKey()) {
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
    this.deps.canvas.classList.remove('pointing');
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    this.deps.skipIntro();
    const mult = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1;
    const dx = e.deltaX * mult;
    const dy = e.deltaY * mult;
    if (e.ctrlKey) {
      const dDist = dy * 0.012 * (this.deps.getMetrics().baseDist / 19.5);
      this.targetDist = this.clampDist(this.targetDist + dDist);
      this.velDist = 0;
    } else {
      const dYaw = -dx * 0.0022;
      const dPitch = -dy * 0.0022;
      this.targetRingRot += dYaw;
      this.targetGlobePitch = Math.max(
        -PITCH_MAX,
        Math.min(PITCH_MAX, this.targetGlobePitch + dPitch),
      );
      this.velRot = 0;
      this.velPitch = 0;
    }
    this.releasePanelFocus();
    this.noteInput();
  };

  private onGestureStart = (e: Event): void => {
    e.preventDefault();
    this.deps.skipIntro();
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
    this.releasePanelFocus();
    this.noteInput();
    if (!this.keysHeld.has(e.key)) {
      this.keysHeld.add(e.key);
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') this.velRot = 0;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') this.velPitch = 0;
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (this.keysHeld.delete(e.key)) {
      this.noteInput();
      if (this.deps.isReduced()) {
        this.velRot = 0;
        this.velPitch = 0;
        this.velDist = 0;
      }
    }
  };

  private onBlur = (): void => {
    this.keysHeld.clear();
  };

  private bind(): void {
    const c = this.deps.canvas;
    c.addEventListener('pointerdown', this.onPointerDown);
    c.addEventListener('pointermove', this.onPointerMove);
    c.addEventListener('pointerup', this.onPointerUp);
    c.addEventListener('pointercancel', this.onPointerCancel);
    c.addEventListener('pointerleave', this.onPointerLeave);
    c.addEventListener('wheel', this.onWheel, { passive: false });
    c.addEventListener('gesturestart', this.onGestureStart, { passive: false });
    c.addEventListener('gesturechange', this.onGestureChange, { passive: false });
    c.addEventListener('gestureend', this.onGestureEnd, { passive: false });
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
    c.removeEventListener('pointerleave', this.onPointerLeave);
    c.removeEventListener('wheel', this.onWheel);
    c.removeEventListener('gesturestart', this.onGestureStart);
    c.removeEventListener('gesturechange', this.onGestureChange);
    c.removeEventListener('gestureend', this.onGestureEnd);
    c.removeEventListener('touchmove', this.onTouchMove);
    document.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }
}
