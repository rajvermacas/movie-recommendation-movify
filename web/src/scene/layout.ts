import * as THREE from 'three';
import type { CardRecord, LayoutMetrics, SceneViewMode } from './types';

export function computeLayoutMetrics(
  w: number,
  hRaw: number,
  prevBaseDist: number,
  prevTargetDist: number,
): { metrics: LayoutMetrics; targetDist: number } {
  const h = Math.max(1, hRaw);
  const aspect = w / h;
  const mobile = w <= 720;
  const spread = Math.min(1, Math.max(0.55, aspect * 1.18));
  const zoomRatio = prevTargetDist / Math.max(1, prevBaseDist);
  const baseDist = aspect >= 1.1 ? 25.0 : aspect >= 0.75 ? 30 : 36;
  // Posters orbit at about 8.9, so 13 brings the front ones close without the camera entering the ring.
  const distMin = mobile ? 16 : 13;
  const distMax = baseDist * 1.7;
  const targetDist = Math.min(distMax, Math.max(distMin, baseDist * zoomRatio));
  const compY = mobile ? 1.2 : 1.35;
  const posterScaleBase = mobile ? 0.8 : 1.38;

  return {
    metrics: {
      width: w,
      height: h,
      aspect,
      mobile,
      spread,
      baseDist,
      distMin,
      distMax,
      compY,
      posterScaleBase,
    },
    targetDist,
  };
}

function setSpherePoint(out: THREE.Vector3, radius: number, latDeg: number, lonRad: number): void {
  const lat = (latDeg * Math.PI) / 180;
  out.set(
    radius * Math.cos(lat) * Math.sin(lonRad),
    radius * Math.sin(lat),
    radius * Math.cos(lat) * Math.cos(lonRad),
  );
}

/**
 * Evenly distributes items across bands including both poles so infinite vertical
 * rotation never reveals an empty polar cap.
 */
export function assignCardPosition(
  rec: CardRecord,
  i: number,
  n: number,
  mode: SceneViewMode,
  compY: number,
): void {
  const sphereR = mode === 'vault' ? 8.8 : 8.9;

  if (n <= 5) {
    if (n === 1) {
      rec.localPos.set(0, 0, 5.2);
    } else if (n === 2) {
      rec.localPos.set(i === 0 ? -2.5 : 2.5, 0, 5.0);
    } else if (n === 3) {
      const xs = [-3.9, 0, 3.9];
      const zs = [4.4, 5.4, 4.4];
      rec.localPos.set(xs[i], i === 1 ? 0 : 0.2, zs[i]);
    } else {
      const span = n === 4 ? 0.34 : 0.29;
      const angle = (i - (n - 1) / 2) * span;
      const r = 7.2;
      rec.localPos.set(
        Math.sin(angle) * r,
        -Math.abs(i - (n - 1) / 2) * 0.28 + 0.15,
        Math.cos(angle) * r * 0.84,
      );
    }
    rec.vaultLocalPos = null;
  } else if (mode === 'vault') {
    // 3 bands with poles populated (e.g. for 14: 3 north, 8 middle, 3 south)
    const polarCount = Math.max(2, Math.floor(n * 0.22));
    const eqCount = Math.max(1, n - polarCount * 2);
    if (i < polarCount) {
      const step = (Math.PI * 2) / polarCount;
      setSpherePoint(rec.localPos, sphereR, 50, i * step + Math.PI / 6);
    } else if (i < polarCount + eqCount) {
      const j = i - polarCount;
      const step = (Math.PI * 2) / eqCount;
      setSpherePoint(rec.localPos, sphereR, 0, j * step + step * 0.5);
    } else {
      const j = i - polarCount - eqCount;
      const southCount = Math.max(1, n - polarCount - eqCount);
      const step = (Math.PI * 2) / southCount;
      setSpherePoint(rec.localPos, sphereR, -50, j * step + Math.PI / 3);
    }
    rec.vaultLocalPos = rec.localPos.clone();
  } else {
    // Fibonacci sphere keeps all latitudes including both North & South poles balanced
    const golden = Math.PI * (3 - Math.sqrt(5));
    const y = 1 - ((i + 0.5) / n) * 2;
    const clampedY = Math.max(-0.92, Math.min(0.92, y));
    const rAtY = Math.sqrt(Math.max(0, 1 - clampedY * clampedY));
    const theta = golden * i;
    rec.localPos.set(
      Math.sin(theta) * rAtY * sphereR,
      clampedY * sphereR,
      Math.cos(theta) * rAtY * sphereR,
    );
    rec.vaultLocalPos = null;
  }

  const m = 3.0 / Math.max(1, rec.localPos.length());
  rec.introStart.set(
    rec.localPos.x * m,
    compY + rec.localPos.y * m * 0.48,
    rec.localPos.z * m,
  );
}
