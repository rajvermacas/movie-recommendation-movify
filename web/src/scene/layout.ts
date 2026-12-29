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
  // Keep resting globe cleanly between header and input pill with ~150-170px front posters at 1440x900
  const baseDist = aspect >= 1.1 ? 25.0 : aspect >= 0.75 ? 30 : 36;
  const distMin = baseDist * 0.78;
  const distMax = baseDist * 1.38;
  const targetDist = Math.min(distMax, Math.max(distMin, baseDist * zoomRatio));
  const compY = mobile ? 1.2 : 1.35;
  const posterScaleBase = mobile ? 0.8 : 1.44;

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

export function assignCardPosition(
  rec: CardRecord,
  i: number,
  n: number,
  mode: SceneViewMode,
  compY: number,
): void {
  const sphereR = mode === 'vault' ? 8.8 : 8.9;

  // For 1-5 titles, keep them front and centre in a clean arc rather than orbiting behind the orb
  if (n <= 5) {
    if (n === 1) {
      rec.localPos.set(0, 0, 5.2);
    } else if (n === 2) {
      const side = i === 0 ? -1 : 1;
      rec.localPos.set(side * 2.5, 0, 5.0);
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
    const vRow = i % 2;
    const vSlot = Math.floor(i / 2);
    const vCount = vRow ? Math.floor(n / 2) : Math.ceil(n / 2);
    const safeCount = Math.max(1, vCount);
    const vLat = (vRow ? -21 : 21) * (Math.PI / 180);
    const step = (Math.PI * 2) / safeCount;
    const vLon = vSlot * step + (vRow ? step / 2 : 0) + Math.PI / 8;
    rec.vaultLocalPos = new THREE.Vector3(
      sphereR * Math.cos(vLat) * Math.sin(vLon),
      sphereR * Math.sin(vLat),
      sphereR * Math.cos(vLat) * Math.cos(vLon),
    );
    rec.localPos.copy(rec.vaultLocalPos);
  } else if (mode === 'subset') {
    const offset = Math.PI / 8;
    if (n <= 12) {
      const lon = offset + i * ((Math.PI * 2) / Math.max(1, n));
      rec.localPos.set(sphereR * Math.sin(lon), 0, sphereR * Math.cos(lon));
    } else {
      const row = Math.floor(i / Math.ceil(n / 2));
      const perRow = Math.ceil(n / 2);
      const slot = i % perRow;
      const lat = (row === 0 ? 18 : -18) * (Math.PI / 180);
      const step = (Math.PI * 2) / Math.max(1, perRow);
      const lon = slot * step + (row === 1 ? step / 2 : 0) + offset;
      rec.localPos.set(
        sphereR * Math.cos(lat) * Math.sin(lon),
        sphereR * Math.sin(lat),
        sphereR * Math.cos(lat) * Math.cos(lon),
      );
    }
    rec.vaultLocalPos = null;
  } else {
    // Galaxy: 3 staggered latitude rows to minimize vertical/horizontal title overlap
    const perRow = Math.max(1, Math.min(8, Math.ceil(n / 3)));
    const row = n <= 8 ? 1 : Math.floor(i / perRow);
    const slot = n <= 8 ? i : i % perRow;
    const latDeg = n <= 8 ? 0 : row === 0 ? 28 : row === 1 ? 0 : -28;
    const lat = latDeg * (Math.PI / 180);
    const countInRow = n <= 8 ? n : row === 2 ? Math.max(1, n - perRow * 2) : perRow;
    const step = (Math.PI * 2) / countInRow;
    const rowOffset = row === 1 ? step / 2 : row === 2 ? step / 4 : 0;
    const lon = slot * step + rowOffset;
    rec.localPos.set(
      sphereR * Math.cos(lat) * Math.sin(lon),
      sphereR * Math.sin(lat),
      sphereR * Math.cos(lat) * Math.cos(lon),
    );
    rec.vaultLocalPos = null;
  }

  const m = 3.0 / Math.max(1, rec.localPos.length());
  rec.introStart.set(
    rec.localPos.x * m,
    compY + rec.localPos.y * m * 0.44,
    rec.localPos.z * m,
  );
}
