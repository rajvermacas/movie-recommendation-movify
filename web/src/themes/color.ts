// OKLCH colour plumbing ported from mockup/theme-engine.js (pure, typed, no globals).
export type Oklch = { l: number; c: number; h: number };
export type Rgb255 = [number, number, number];

export const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export function smooth(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

export function srgbToLin(c: number): number {
  c = clamp(c, 0, 1);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
export function linToSrgb(c: number): number {
  c = clamp(c, 0, 1);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}
export function hexToRgb255(hex: string): Rgb255 {
  let h = String(hex || '').trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgb255ToHex(r: number, g: number, b: number): string {
  const p = (v: number): string => {
    const s = Math.round(clamp(v, 0, 255)).toString(16);
    return s.length < 2 ? '0' + s : s;
  };
  return '#' + p(r) + p(g) + p(b);
}
function linToOklab(r: number, g: number, b: number): [number, number, number] {
  let l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  let m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  let s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  l = Math.cbrt(l); m = Math.cbrt(m); s = Math.cbrt(s);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}
function oklabToLin(L: number, a: number, b: number): [number, number, number] {
  let l = L + 0.3963377774 * a + 0.2158037573 * b;
  let m = L - 0.1055613458 * a - 0.0638541728 * b;
  let s = L - 0.0894841775 * a - 1.2914855480 * b;
  l = l * l * l; m = m * m * m; s = s * s * s;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ];
}
export function rgb255ToOklch(r: number, g: number, b: number): Oklch {
  const lab = linToOklab(srgbToLin(r / 255), srgbToLin(g / 255), srgbToLin(b / 255));
  return {
    l: lab[0],
    c: Math.sqrt(lab[1] * lab[1] + lab[2] * lab[2]),
    h: (Math.atan2(lab[2], lab[1]) * 180) / Math.PI < 0
      ? (Math.atan2(lab[2], lab[1]) * 180) / Math.PI + 360
      : (Math.atan2(lab[2], lab[1]) * 180) / Math.PI,
  };
}
export function oklchToRgb255(o: Oklch): Rgb255 {
  let c = o.c;
  let lin: [number, number, number] = [0, 0, 0];
  let guard = 0;
  while (guard++ < 28) {
    const a = c * Math.cos((o.h * Math.PI) / 180);
    const b = c * Math.sin((o.h * Math.PI) / 180);
    lin = oklabToLin(o.l, a, b);
    if (lin[0] >= -0.002 && lin[0] <= 1.002 && lin[1] >= -0.002 && lin[1] <= 1.002 && lin[2] >= -0.002 && lin[2] <= 1.002) break;
    c *= 0.9;
  }
  return [Math.round(clamp(linToSrgb(lin[0]), 0, 1) * 255), Math.round(clamp(linToSrgb(lin[1]), 0, 1) * 255), Math.round(clamp(linToSrgb(lin[2]), 0, 1) * 255)];
}
export function oklchToHex(o: Oklch): string {
  const c = oklchToRgb255(o);
  return rgb255ToHex(c[0], c[1], c[2]);
}
export function hexToOklch(hex: string): Oklch {
  const c = hexToRgb255(hex);
  return rgb255ToOklch(c[0], c[1], c[2]);
}
export function cssOf(o: Oklch, alpha?: number): string {
  const c = oklchToRgb255(o);
  if (alpha == null || alpha >= 0.999) return rgb255ToHex(c[0], c[1], c[2]);
  return `rgba(${c[0]},${c[1]},${c[2]},${clamp(alpha, 0, 1).toFixed(3)})`;
}
export function parseColor(str: string | Oklch): { o: Oklch; a: number } {
  if (typeof str === 'object' && str !== null && 'l' in str) return { o: str, a: 1 };
  const s = String(str || '').trim();
  const m = s.match(/^rgba?\(([^)]+)\)$/i);
  if (m) {
    const p = m[1].split(',').map((x) => parseFloat(x));
    return { o: rgb255ToOklch(p[0] | 0, p[1] | 0, p[2] | 0), a: p.length > 3 ? clamp(p[3], 0, 1) : 1 };
  }
  const m2 = s.match(/^oklch\(([^)]+)\)$/i);
  if (m2) {
    const q = m2[1].trim().split(/\s+/);
    let al = 1;
    const slash = m2[1].split('/');
    if (slash.length > 1) al = parseFloat(slash[1]);
    return { o: { l: parseFloat(q[0]), c: parseFloat(q[1]), h: parseFloat((q[2] || '0').replace(/deg$/, '')) }, a: al };
  }
  const hx = hexToRgb255(s);
  return { o: rgb255ToOklch(hx[0], hx[1], hx[2]), a: 1 };
}
export function hueDist(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}
export function hueLerp(a: number, b: number, t: number): number {
  const d = (((b - a + 540) % 360) - 180);
  return (((a + d * t) % 360) + 360) % 360;
}
export function hueMean(pairs: ReadonlyArray<readonly [number, number]>): number {
  let x = 0, y = 0, tw = 0;
  for (const [hue, w] of pairs) {
    const r = (hue * Math.PI) / 180;
    x += Math.cos(r) * w; y += Math.sin(r) * w; tw += w;
  }
  if (tw === 0 || Math.sqrt(x * x + y * y) < 1e-9) return pairs.length ? pairs[0][0] : 210;
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
export function luminance255(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLin(r / 255) + 0.7152 * srgbToLin(g / 255) + 0.0722 * srgbToLin(b / 255);
}
export function contrastOfRgb(fg: Rgb255, bg: Rgb255): number {
  const l1 = luminance255(fg[0], fg[1], fg[2]);
  const l2 = luminance255(bg[0], bg[1], bg[2]);
  const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}
export function compositeRgb(fg: Rgb255, alpha: number, bg: Rgb255): Rgb255 {
  const fl = fg.map((v) => srgbToLin(v / 255));
  const bl = bg.map((v) => srgbToLin(v / 255));
  return fl.map((v, i) => Math.round(linToSrgb(v * alpha + bl[i] * (1 - alpha)) * 255)) as Rgb255;
}
export function blendOklch(a: Oklch, b: Oklch, t: number): Oklch {
  return { l: lerp(a.l, b.l, t), c: lerp(a.c, b.c, t), h: hueLerp(a.h, b.h, t) };
}
export function cssAlpha(css: string | undefined, fallback: number): number {
  if (!css) return fallback;
  const m = css.match(/rgba?\([^)]*,\s*([0-9.]+)\s*\)\s*$/i);
  return m ? clamp(parseFloat(m[1]), 0, 1) : fallback;
}
export function cssRgb255(css: string): Rgb255 {
  const { o } = parseColor(css);
  return oklchToRgb255(o);
}
