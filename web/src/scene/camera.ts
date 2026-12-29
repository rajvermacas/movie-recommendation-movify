import * as THREE from 'three';
import type { CardRecord, LayoutMetrics } from './types';
import { CAM_DIR_X, CAM_DIR_Y, CAM_DIR_Z } from './types';
import {
  computeFitDistance,
  DOCK_INSET,
  DOCK_INSET_MOBILE,
  HEADER_INSET,
  HEADER_INSET_MOBILE,
  panelViewDistance,
} from './layout';

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  private desiredCam = new THREE.Vector3();
  private desiredLook = new THREE.Vector3(0, 0.55, 0);
  private camLook = new THREE.Vector3(0, 0.55, 0);
  private camDirVec = new THREE.Vector3(CAM_DIR_X, CAM_DIR_Y, CAM_DIR_Z).normalize();
  private camVel = new THREE.Vector3();
  private lookVel = new THREE.Vector3();
  private springTmp = new THREE.Vector3();
  private initialized = false;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(46, aspect, 0.1, 140);
  }

  updateProjection(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Critically damped spring step (zero initial velocity => no first-frame jump). */
  private spring(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    target: THREE.Vector3,
    omega: number,
    dt: number,
  ): void {
    const steps = Math.max(1, Math.min(24, Math.ceil(dt / 0.008)));
    const h = dt / steps;
    for (let s = 0; s < steps; s++) {
      this.springTmp.copy(target).sub(pos);
      vel.addScaledVector(this.springTmp, omega * omega * h);
      vel.addScaledVector(vel, -2 * omega * h);
      pos.addScaledVector(vel, h);
    }
  }

  update(params: {
    metrics: LayoutMetrics;
    dist: number;
    introMix: number;
    realDt: number;
    reduced: boolean;
    panelOpen: boolean;
    panelFocus: boolean;
    chatOpen: boolean;
    selectedCard: CardRecord | undefined;
  }): void {
    const {
      metrics,
      dist,
      introMix,
      realDt,
      reduced,
      panelOpen,
      panelFocus,
      chatOpen,
      selectedCard,
    } = params;
    const w = metrics.width;
    const h = metrics.height;
    const viewDist = dist + (1 - introMix) * 7;
    const tanHalfFov = Math.tan((this.camera.fov * Math.PI) / 360);

    // Free rectangle between header, dock/sheets and side panels.
    const leftInset = !metrics.mobile && chatOpen ? 380 : 0;
    const rightInset = !metrics.mobile && panelOpen ? 410 : 0;
    const topInset = metrics.mobile ? HEADER_INSET_MOBILE : HEADER_INSET;
    let bottomInset = metrics.mobile ? DOCK_INSET_MOBILE : DOCK_INSET;
    if (metrics.mobile && chatOpen) bottomInset = h * 0.6 + 8;
    else if (metrics.mobile && panelOpen) bottomInset = h * 0.68 + 8;
    const freeW = Math.max(160, w - leftInset - rightInset);
    const freeH = Math.max(160, h - topInset - bottomInset);
    const centreShiftX = (leftInset - rightInset) * 0.5;
    const centreShiftY = (topInset - bottomInset) * 0.5;
    const fitDist = computeFitDistance(metrics.fitRadius, h, freeW, freeH);

    this.desiredLook.set(0, metrics.compY, 0);
    let camDist = viewDist;

    if (panelOpen && panelFocus && selectedCard && selectedCard.mesh.position.z > -3) {
      this.desiredLook.copy(selectedCard.mesh.position);
      camDist = metrics.fitRadius * (metrics.mobile ? 4.2 : 1.9);
      if (chatOpen && !metrics.mobile) {
        camDist *= 1.3;
      }
      if (!metrics.mobile) {
        const visW = 2 * camDist * tanHalfFov * (w / h);
        this.desiredLook.x -= (centreShiftX / w) * visW * 0.52;
      } else {
        this.desiredLook.y -= 1.15;
      }
    } else {
      // Fit the (isotropic) globe to the free area whenever a panel or the
      // chat sheet is open, while keeping the user's own zoom.
      if (panelOpen || chatOpen) {
        camDist = panelViewDistance(viewDist, metrics, fitDist);
      }
      // Zooming in on an open card heads for its poster while that faces the
      // viewer; spinning it away hands the view back to the globe centre.
      let aimX = 0;
      let aimY = metrics.compY;
      let planeDist = camDist;
      if (panelOpen && selectedCard) {
        const pos = selectedCard.mesh.position;
        const closeness =
          (metrics.baseDist - dist) / Math.max(0.001, metrics.baseDist - metrics.distMin);
        const mix =
          THREE.MathUtils.smoothstep(closeness, 0, 0.6) * THREE.MathUtils.smoothstep(pos.z, 1, 5);
        const dir = this.camDirVec;
        aimX += (pos.x - (pos.z * dir.x) / dir.z) * mix;
        aimY += (pos.y - (pos.z * dir.y) / dir.z - metrics.compY) * mix;
        planeDist = Math.max(1, camDist - pos.z * mix);
      }
      const visH = 2 * planeDist * tanHalfFov;
      const visW = visH * (w / h);
      this.desiredLook.x = aimX - (centreShiftX / w) * visW;
      this.desiredLook.y = aimY + (centreShiftY / h) * visH;
    }

    this.desiredCam.copy(this.desiredLook).addScaledVector(this.camDirVec, camDist);

    if (!this.initialized) {
      this.camera.position.copy(this.desiredCam);
      this.camLook.copy(this.desiredLook);
      this.camVel.set(0, 0, 0);
      this.lookVel.set(0, 0, 0);
      this.initialized = true;
    } else {
      const omegaPos = reduced ? 10 : 4.2;
      const omegaLook = reduced ? 10 : 4.6;
      this.spring(this.camera.position, this.camVel, this.desiredCam, omegaPos, realDt);
      this.spring(this.camLook, this.lookVel, this.desiredLook, omegaLook, realDt);
    }
    this.camera.lookAt(this.camLook);
  }
}
