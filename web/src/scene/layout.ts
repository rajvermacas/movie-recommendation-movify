import type { CardRecord, LayoutMetrics, SceneViewMode } from './types';

export const HEADER_INSET = 88;
export const HEADER_INSET_MOBILE = 64;
export const DOCK_INSET = 150;
export const DOCK_INSET_MOBILE = 140;
export const CAMERA_FOV = 46;

/** Distance at which a sphere of `fitRadius` fits inside the free rectangle. */
export function computeFitDistance(
  fitRadius: number,
  h: number,
  freeW: number,
  freeH: number,
): number {
  const tanHalf = Math.tan((CAMERA_FOV * Math.PI) / 360);
  const limiting = Math.max(80, Math.min(freeW, freeH));
  return (fitRadius * h) / (tanHalf * limiting);
}

/**
 * Camera distance while a side panel or the chat covers part of the screen.
 * The resting zoom fits the globe into the free area; zooming in or out from
 * there still reaches the full range.
 */
export function panelViewDistance(dist: number, m: LayoutMetrics, fitDist: number): number {
  const fit = Math.max(m.baseDist, fitDist);
  if (dist >= m.baseDist) return dist * (fit / m.baseDist);
  const span = Math.max(0.001, m.baseDist - m.distMin);
  return m.distMin + (dist - m.distMin) * ((fit - m.distMin) / span);
}

export function computeLayoutMetrics(
  w: number,
  hRaw: number,
  prevBaseDist: number,
  prevTargetDist: number,
): { metrics: LayoutMetrics; targetDist: number } {
  const h = Math.max(1, hRaw);
  const aspect = w / h;
  const mobile = w <= 720;
  const spread = Math.min(
    1,
    Math.max(mobile ? 0.4 : 0.55, aspect * (mobile ? 0.95 : 1.18)),
  );
  const zoomRatio = prevTargetDist / Math.max(1, prevBaseDist);
  const compY = mobile ? 1.2 : 1.35;
  const posterScaleBase = mobile ? 1.5 : 1.38;
  // Bounding radius of the true (unflattened) poster sphere plus part of a
  // poster extending beyond its centre point. The sphere is isotropic, so
  // this fit holds in every orientation.
  const fitRadius = 8.9 * spread + 2.43 * 0.5 * posterScaleBase * 0.55;
  const topInset = mobile ? HEADER_INSET_MOBILE : HEADER_INSET;
  const bottomInset = mobile ? DOCK_INSET_MOBILE : DOCK_INSET;
  const freeH = Math.max(220, h - topInset - bottomInset);
  const baseDist = computeFitDistance(fitRadius, h, w, freeH);
  // Posters orbit at about 8.9*spread, so 13 brings the front ones close
  // without the camera entering the ring.
  const distMin = mobile ? 12 : 13;
  const distMax = baseDist * 1.7;
  const targetDist = Math.min(distMax, Math.max(distMin, baseDist * zoomRatio));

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
      fitRadius,
    },
    targetDist,
  };
}

/**
 * Evenly distributes items over the whole sphere (Fibonacci, poles included,
 * no clamping or bands) so infinite vertical rotation in any orientation
 * never reveals an empty band or polar cap.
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
  } else {
    const golden = Math.PI * (3 - Math.sqrt(5));
    const y = 1 - ((i + 0.5) / n) * 2;
    const rAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = golden * i;
    rec.localPos.set(
      Math.sin(theta) * rAtY * sphereR,
      y * sphereR,
      Math.cos(theta) * rAtY * sphereR,
    );
    rec.vaultLocalPos = mode === 'vault' ? rec.localPos.clone() : null;
  }

  const m = 3.0 / Math.max(1, rec.localPos.length());
  rec.introStart.set(rec.localPos.x * m, compY + rec.localPos.y * m, rec.localPos.z * m);
}
