import * as THREE from 'three';
import type { CardRecord, LayoutMetrics } from './types';
import { CAM_DIR_X, CAM_DIR_Y, CAM_DIR_Z } from './types';

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  private desiredCam = new THREE.Vector3();
  private desiredLook = new THREE.Vector3(0, 0.55, 0);
  private camLook = new THREE.Vector3(0, 0.55, 0);
  private camDirVec = new THREE.Vector3(CAM_DIR_X, CAM_DIR_Y, CAM_DIR_Z).normalize();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(46, aspect, 0.1, 140);
  }

  updateProjection(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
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
    const leftInset = !metrics.mobile && chatOpen ? 380 : 0;
    const rightInset = !metrics.mobile && panelOpen ? 410 : 0;
    const freeW = Math.max(320, w - leftInset - rightInset);
    const centerOffsetPx = (leftInset - rightInset) * 0.5;
    const tanHalfFov = Math.tan((this.camera.fov * Math.PI) / 360);

    // Rest look slightly below compY so the globe fits cleanly between header and input pill + hint
    this.desiredLook.set(0, metrics.compY - (metrics.mobile ? 0.55 : 0.72), 0);
    let camDist = viewDist;

    if (panelOpen && panelFocus && selectedCard && selectedCard.mesh.position.z > -3) {
      this.desiredLook.copy(selectedCard.mesh.position);
      camDist = (metrics.mobile ? 15 : 11.5) * (metrics.baseDist / 19.5);
      if (chatOpen && !metrics.mobile) {
        camDist *= 1.32;
      }
      if (!metrics.mobile) {
        const visW = 2 * camDist * tanHalfFov * (w / h);
        this.desiredLook.x -= (centerOffsetPx / w) * visW * 0.52;
      } else {
        this.desiredLook.y -= 1.15;
      }
    } else if (panelOpen || chatOpen) {
      if (metrics.mobile) {
        this.desiredLook.y -= panelOpen ? 5.2 : 4.6;
        camDist = viewDist * (panelOpen ? 1.05 : 1.18);
      } else {
        if (leftInset > 0 && rightInset > 0) {
          camDist = viewDist * Math.max(1.32, Math.min(1.62, (w * 0.72) / freeW));
        } else {
          camDist = viewDist * Math.max(1.06, Math.min(1.18, (w * 0.8) / freeW));
        }
        const visW = 2 * camDist * tanHalfFov * (w / h);
        this.desiredLook.x = -(centerOffsetPx / w) * visW;
      }
    }

    this.desiredCam.copy(this.desiredLook).addScaledVector(this.camDirVec, camDist);
    const kCam = 1 - Math.exp(-(reduced ? 18 : 7.5) * realDt);
    this.camera.position.lerp(this.desiredCam, kCam);
    this.camLook.lerp(this.desiredLook, kCam);
    this.camera.lookAt(this.camLook);
  }
}
