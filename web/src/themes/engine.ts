// Living-theme engine ported from mockup/theme-engine.js (typed, no globals).
// themeFor({vibe:{lead,supporting}|null, genreIds, mood}) -> Theme.
// A vibe without its own theme resolves via VIBE_RELATIVE; without vibes,
// genres + mood decide (two titles with the same broad mood still differ).
import {
  blendOklch, clamp, compositeRgb, contrastOfRgb, cssOf, hexToOklch, hueDist, hueLerp, hueMean,
  lerp, oklchToRgb255, parseColor, rgb255ToHex, smooth,
  type Oklch, type Rgb255,
} from './color.ts';
import { resolveVibeDef, resolveVibeThemeId, VIBES, type TitleVibesInput, type VibeDef, type VibeMoodVector } from './vibes.ts';

export type GenreDef = { name: string; h: number; p: number; a: number; c: number; w: number; fam: string };
export const GENRES: Record<number, GenreDef> = {
  28: { name: 'Action', h: 25, p: 50, a: 95, c: 0.17, w: 1.20, fam: 'action' },
  12: { name: 'Adventure', h: 80, p: 35, a: 95, c: 0.13, w: 0.80, fam: 'adventure' },
  16: { name: 'Animation', h: 300, p: 160, a: 50, c: 0.13, w: 1.10, fam: 'animation' },
  35: { name: 'Comedy', h: 64, p: 330, a: 48, c: 0.14, w: 0.90, fam: 'comedy' },
  80: { name: 'Crime', h: 252, p: 282, a: 20, c: 0.09, w: 1.00, fam: 'crime' },
  99: { name: 'Documentary', h: 200, p: 60, a: 180, c: 0.05, w: 0.60, fam: 'documentary' },
  18: { name: 'Drama', h: 262, p: 292, a: 40, c: 0.06, w: 0.35, fam: 'drama' },
  10751: { name: 'Family', h: 60, p: 330, a: 160, c: 0.12, w: 0.70, fam: 'family' },
  14: { name: 'Fantasy', h: 292, p: 160, a: 45, c: 0.14, w: 1.10, fam: 'fantasy' },
  36: { name: 'History', h: 92, p: 32, a: 205, c: 0.08, w: 0.80, fam: 'history' },
  27: { name: 'Horror', h: 14, p: 275, a: 158, c: 0.14, w: 1.30, fam: 'horror' },
  10402: { name: 'Music', h: 332, p: 45, a: 200, c: 0.15, w: 1.00, fam: 'music' },
  9648: { name: 'Mystery', h: 232, p: 190, a: 300, c: 0.09, w: 1.00, fam: 'mystery' },
  10749: { name: 'Romance', h: 350, p: 322, a: 45, c: 0.13, w: 1.00, fam: 'romance' },
  878: { name: 'Sci-Fi', h: 172, p: 262, a: 322, c: 0.14, w: 1.15, fam: 'scifi' },
  53: { name: 'Thriller', h: 222, p: 342, a: 182, c: 0.11, w: 1.05, fam: 'thriller' },
  10752: { name: 'War', h: 98, p: 42, a: 212, c: 0.08, w: 1.10, fam: 'war' },
  37: { name: 'Western', h: 48, p: 22, a: 192, c: 0.12, w: 1.20, fam: 'western' },
  10759: { name: 'Action & Adventure', h: 42, p: 190, a: 80, c: 0.14, w: 0.90, fam: 'action' },
  10762: { name: 'Kids', h: 125, p: 315, a: 45, c: 0.13, w: 0.90, fam: 'animation' },
  10763: { name: 'News', h: 212, p: 180, a: 320, c: 0.05, w: 0.50, fam: 'documentary' },
  10764: { name: 'Reality', h: 322, p: 95, a: 200, c: 0.10, w: 0.60, fam: 'comedy' },
  10765: { name: 'Sci-Fi & Fantasy', h: 242, p: 302, a: 160, c: 0.13, w: 1.00, fam: 'scifi' },
  10766: { name: 'Soap', h: 342, p: 42, a: 300, c: 0.10, w: 0.60, fam: 'romance' },
  10767: { name: 'Talk', h: 182, p: 330, a: 50, c: 0.08, w: 0.50, fam: 'comedy' },
  10768: { name: 'War & Politics', h: 102, p: 222, a: 35, c: 0.08, w: 0.90, fam: 'war' },
};
export const FAM_SIGNATURE: Record<string, string> = {
  horror: 'heartbeat', scifi: 'scan-grid', romance: 'bloom', crime: 'blinds', comedy: 'bounce',
  fantasy: 'fireflies', war: 'ash-drift', music: 'ripples', mystery: 'fog', action: 'streaks',
  animation: 'gloss', western: 'heat-shimmer', documentary: 'paper-grain', history: 'engraved',
  thriller: 'pulse', drama: 'soft-breath', adventure: 'trail-light', family: 'warm-dots',
};
const PAIR_SIGNATURE: Record<string, readonly [string, string]> = {
  '27+878': ['techno-dread', 'scan-heartbeat'], '35+80': ['mischievous', 'blinds-bounce'],
  '14+10749': ['enchanted romance', 'bloom-fireflies'], '10749+10752': ['love under fire', 'bloom-ash'],
  '16+10749': ['dreamlike romance', 'bloom-gloss'], '18+878': ['cosmic melancholy', 'scan-grid'],
  '18+80': ['gritty noir', 'blinds'], '18+53': ['slow dread', 'pulse'],
  '27+53': ['nerve-racking', 'heartbeat'], '18+14': ['dark fable', 'fireflies'],
  '28+878': ['chrome rush', 'streaks-scan'], '12+14': ['epic quest', 'trail-fireflies'],
  '16+14': ['wonder tale', 'gloss-fireflies'], '18+10402': ['backbeat ache', 'ripples'],
  '35+18': ['bittersweet comedy', 'bounce-soft'], '36+10752': ['war chronicle', 'ash-engraved'],
  '37+18': ['dust elegy', 'shimmer-soft'], '16+10402': ['song of colour', 'ripples-gloss'],
  '53+9648': ['paranoid puzzle', 'fog-pulse'], '18+9648': ['cold case', 'fog'],
};
function pairKey(ids: readonly number[]): string {
  return [...ids].sort((a, b) => a - b).join('+');
}
export const NAMED_MOODS: Record<string, readonly number[]> = {
  cosy: [0.72, 0.85, 0.10, 0.35, 0.30], bittersweet: [0.52, 0.66, 0.34, 0.34, 0.46],
  eerie: [0.25, 0.30, 0.80, 0.40, 0.52], epic: [0.36, 0.55, 0.55, 0.76, 0.80],
  'neon-noir': [0.14, 0.28, 0.85, 0.70, 0.55], melancholic: [0.30, 0.42, 0.40, 0.24, 0.30],
  whimsical: [0.72, 0.60, 0.28, 0.82, 0.62], bleak: [0.20, 0.26, 0.72, 0.18, 0.04],
  euphoric: [0.66, 0.80, 0.18, 0.96, 0.72], dreamlike: [0.52, 0.50, 0.30, 0.45, 0.92],
  'nerve-racking': [0.17, 0.35, 0.96, 0.66, 0.24], tender: [0.64, 0.82, 0.20, 0.30, 0.46],
  mischievous: [0.42, 0.55, 0.55, 0.88, 0.40], majestic: [0.38, 0.60, 0.45, 0.60, 0.86],
  haunting: [0.22, 0.35, 0.72, 0.34, 0.66], gritty: [0.28, 0.52, 0.76, 0.50, 0.08],
  nostalgic: [0.60, 0.76, 0.30, 0.34, 0.42], hypnotic: [0.24, 0.35, 0.66, 0.50, 0.82],
  feverish: [0.36, 0.86, 0.86, 0.97, 0.30], serene: [0.70, 0.55, 0.10, 0.20, 0.52],
  rebellious: [0.30, 0.62, 0.72, 0.92, 0.18], romantic: [0.50, 0.76, 0.30, 0.42, 0.72],
  cosmic: [0.22, 0.30, 0.50, 0.56, 0.97], sombre: [0.17, 0.46, 0.62, 0.24, 0.08],
};
const MOOD_W = [1.25, 1.0, 1.15, 1.0, 1.15];
export function nameMood(vector: Partial<VibeMoodVector>): string {
  const v = [vector.brightness || 0, vector.warmth || 0, vector.tension || 0, vector.energy || 0, vector.wonder || 0];
  let best = 'dreamlike';
  let bd = 1e9;
  for (const k of Object.keys(NAMED_MOODS)) {
    const c = NAMED_MOODS[k];
    let d = 0;
    for (let i = 0; i < 5; i++) { const df = (v[i] - c[i]) * MOOD_W[i]; d += df * df; }
    if (d < bd) { bd = d; best = k; }
  }
  return best;
}
const HUE_NAMES: ReadonlyArray<readonly [number, string]> = [
  [12, 'red'], [32, 'ember'], [50, 'amber'], [72, 'gold'], [95, 'chartreuse'],
  [140, 'green'], [175, 'teal'], [205, 'cyan'], [232, 'azure'], [262, 'violet'],
  [292, 'purple'], [335, 'magenta'], [351, 'pink'], [361, 'red'],
];
function hueName(h: number): string {
  for (const [lim, name] of HUE_NAMES) if (h <= lim) return name;
  return 'red';
}
function deMud(o: Oklch, strict: boolean): Oklch {
  const h = o.h;
  if (h > 36 && h < 118) {
    if (o.l < 0.45 && strict) { o.h = h < 78 ? 32 : 122; if (o.c > 0.17) o.c = 0.17; }
    else if (strict && o.l < 0.68 && o.c < 0.12) { o.h = h < 78 ? 30 : 124; if (o.c < 0.12) o.c = 0.12; }
  }
  return o;
}
function strengthFactor(s: number | string | undefined): number {
  if (s == null) return 1;
  if (typeof s === 'string') return ({ subtle: 0.55, balanced: 1, bold: 1.3 } as Record<string, number>)[s] || 1;
  return clamp(Number(s) || 1, 0.3, 1.8);
}

export type ThemeInput = {
  vibe?: { lead: string; supporting?: Array<{ id: string; strength: number }>; mood?: Partial<VibeMoodVector> } | null;
  vibes?: Array<string | { id: string; strength?: number }> | null;
  genreIds?: readonly number[];
  mood?: Partial<VibeMoodVector> | null;
  posterColors?: readonly string[];
  posterTouch?: number;
  strength?: number | string;
};
export type Theme = {
  bg1: string; bg2: string; bg3: string;
  glass: string; glassStrong: string; line: string;
  ink: string; muted: string; faint: string;
  accent: string; accentText: string; onAccent: string;
  accent2: string; blobA: string; blobB: string; blobC: string;
  glow: string; particle: string; chip: string; chipInk: string;
  blobSpeed: number; blobAmp: number; particleCount: number;
  vignette: number; grain: number; glowI: number; patternIntensity: number; drift: number;
  signature: string; pairName: string | null;
  vibe: string | null; vibes: Array<{ id: string; strength: number }>;
  effect: string | null; blobScale: number;
  mood: string; moodLabel: string; look: string;
  duotone: boolean; isLight: boolean;
  genreNames: string[];
  hues: { primary: number; partner: number; accent: number };
  posterHues: number[];
};

type VibeEntry = { id: string; v: VibeDef; strength: number };

export function themeFor(input: ThemeInput = {}): Theme {
  let ids = (input.genreIds || []).filter((id) => GENRES[id]);
  if (!ids.length) ids = [18];
  const moodIn: Partial<VibeMoodVector> = input.mood || input.vibe?.mood || {};
  const B = clamp(moodIn.brightness != null ? moodIn.brightness : 0.5, 0, 1);
  const W = clamp(moodIn.warmth != null ? moodIn.warmth : 0.5, 0, 1);
  const T = clamp(moodIn.tension != null ? moodIn.tension : 0.5, 0, 1);
  const E = clamp(moodIn.energy != null ? moodIn.energy : 0.5, 0, 1);
  const WO = clamp(moodIn.wonder != null ? moodIn.wonder : 0.5, 0, 1);
  const posterColors = (input.posterColors || []).filter(Boolean);
  const vibesIn: Array<string | { id: string; strength?: number }> | null =
    input.vibes ?? (input.vibe ? [{ id: input.vibe.lead, strength: 1 }, ...(input.vibe.supporting || []).map((s) => ({ id: s.id, strength: s.strength }))] : null);
  const vibes: VibeEntry[] = [];
  if (vibesIn) {
    for (const x of vibesIn) {
      const id = typeof x === 'string' ? x : x.id;
      const v = resolveVibeDef(id);
      if (v) vibes.push({ id: resolveVibeThemeId(id), v, strength: typeof x === 'string' ? 0.6 : x.strength != null ? clamp(x.strength, 0, 1) : 0.6 });
      if (vibes.length >= 3) break;
    }
    void VIBES;
  }
  const leadV: VibeDef | null = vibes[0] ? vibes[0].v : null;
  const leadVibeId: string | null = vibes[0] ? vibes[0].id : null;
  const touch = input.posterTouch != null ? clamp(input.posterTouch, 0, 1) : posterColors.length ? 0.5 : 0;
  const strF = strengthFactor(input.strength);
  const chromaGain = Math.pow(strF, 1.25) * (0.62 + E * 0.72) * (1 - T * 0.24);

  const entries = ids.map((id, i) => ({ id, g: GENRES[id], w: GENRES[id].w * (i === 0 ? 1.15 : 1) })).sort((a, b) => b.w - a.w);
  const top = entries[0];
  const second = entries[1] || null;
  const duotone = Boolean(second && hueDist(top.g.h, second.g.h) > 80 && second.w >= 0.5 * top.w);

  let primaryH: number, partnerH: number, accentH: number;
  let posterHue: number | null = null;
  for (const hex of posterColors) {
    const po = hexToOklch(hex);
    if (po.c >= 0.035 && po.l > 0.05 && po.l < 0.97) { posterHue = po.h; break; }
  }
  if (duotone && second) {
    let lead = top;
    let partnerGenre = second;
    if (posterHue != null && hueDist(second.g.h, posterHue) + 40 < hueDist(top.g.h, posterHue)) {
      lead = second; partnerGenre = top;
    }
    primaryH = lead.g.h;
    let cand = [partnerGenre.g.p, partnerGenre.g.h].filter((h) => hueDist(primaryH, h) > 55);
    if (!cand.length) cand = [partnerGenre.g.p, partnerGenre.g.h];
    const nearPoster = posterHue != null ? [...cand].sort((a, b) => hueDist(a, posterHue!) - hueDist(b, posterHue!))[0] : null;
    if (nearPoster != null && posterHue != null && hueDist(nearPoster, posterHue) <= 60) partnerH = nearPoster;
    else {
      const clean = cand.filter((h) => !(h > 28 && h < 92));
      partnerH = clean.length ? clean[0] : cand[0];
    }
    if (hueDist(primaryH, partnerH) > 120) partnerH = hueLerp(primaryH, partnerH, 0.45);
    accentH = hueLerp(top.g.a, second.g.a, 0.5);
  } else {
    primaryH = hueMean(entries.map((e) => [e.g.h, e.w] as const));
    partnerH = hueMean(entries.map((e) => [e.g.p, e.w] as const));
    accentH = hueMean(entries.map((e) => [e.g.a, e.w] as const));
  }
  let chromaBase = entries.reduce((s, e) => s + e.g.c * e.w, 0) / entries.reduce((s, e) => s + e.w, 0);

  const pull = touch * 0.35;
  const posterHues: number[] = [];
  posterColors.slice(0, 3).forEach((hex, i) => {
    const o = hexToOklch(hex);
    if (o.c < 0.035 || o.l < 0.05 || o.l > 0.97) return;
    posterHues.push(o.h);
    const f = pull * (i === 0 ? 1 : 0.65);
    partnerH = hueLerp(partnerH, o.h, f * 0.5);
    accentH = hueLerp(accentH, o.h, f);
    chromaBase = lerp(chromaBase, Math.max(o.c, 0.05), f * 0.45);
  });

  const warmShift = (W - 0.5) * 36;
  primaryH = (primaryH + warmShift + 360) % 360;
  partnerH = (partnerH + warmShift + 360) % 360;
  accentH = (accentH + warmShift * 0.6 + 360) % 360;
  let vibeBand: readonly [number, number] | null = null;
  if (leadV) {
    primaryH = (leadV.h + warmShift * 0.5 + 360) % 360;
    const sup1 = vibes[1] || null;
    const sup2 = vibes[2] || null;
    let partnerTarget = (sup1 ? hueLerp(leadV.h2, sup1.v.h, 0.35 * sup1.strength) : leadV.h2) + warmShift * 0.5;
    partnerTarget = ((partnerTarget % 360) + 360) % 360;
    if (partnerTarget > 38 && partnerTarget < 118) partnerTarget = partnerTarget < 78 ? 34 : 122;
    const blendedPartner = hueLerp(partnerTarget, partnerH, sup1 ? 0.18 : 0.15);
    partnerH = blendedPartner > 38 && blendedPartner < 118 ? partnerTarget : blendedPartner;
    const accentTarget = (sup2 ? hueLerp(leadV.a, sup2.v.a, 0.4) : sup1 ? hueLerp(leadV.a, sup1.v.a, 0.3) : leadV.a) + warmShift * 0.3;
    accentH = hueLerp(accentH, ((accentTarget % 360) + 360) % 360, sup2 ? 0.5 : sup1 ? 0.45 : 0.55);
    vibeBand = leadV.band;
  }
  let bgBase: number;
  if (vibeBand) bgBase = clamp(lerp(vibeBand[0], vibeBand[1], B) - T * 0.02, 0.08, 0.96);
  else {
    const lightT = smooth(0.44, 0.56, B);
    bgBase = lightT > 0.5 ? lerp(0.80, 0.93, (B - 0.5) * 2) : lerp(0.325, 0.22, (0.5 - B) * 2);
    bgBase = clamp(bgBase - (lightT > 0.5 ? T * 0.03 : T * 0.035), 0.17, 0.95);
  }
  const isLight = bgBase > 0.5;

  let bgC = clamp(chromaBase * chromaGain * (leadV ? leadV.sat : 1), 0.012, isLight ? 0.105 : 0.19);
  if (leadV) bgC = clamp(Math.max(bgC, 0.085 * leadV.sat), 0.012, isLight ? 0.105 : 0.19);
  if (isLight) bgC = Math.min(bgC, 0.11 * (0.55 + strF * 0.5));
  const bg1: Oklch = { l: clamp(bgBase + 0.045, 0.12, 0.94), c: bgC, h: primaryH };
  const bg2: Oklch = { l: bgBase, c: bgC * 0.92, h: duotone ? hueLerp(primaryH, partnerH, 0.35) : partnerH };
  const bg3: Oklch = { l: clamp(bgBase + (isLight ? 0.02 : -0.005), 0.10, 0.95), c: bgC * 0.8, h: (accentH + 25) % 360 };
  const bg2r = oklchToRgb255(bg2);

  let blobCbase = clamp(chromaBase * 1.45 * chromaGain * (0.75 + E * 0.45) * (leadV ? leadV.sat : 1), 0.05, 0.23);
  if (leadV) blobCbase = Math.max(blobCbase, Math.min(0.16 * leadV.sat, 0.23));
  const blobA: Oklch = { l: isLight ? 0.63 : leadV && leadV.band[1] < 0.35 ? 0.57 : top.g.fam === 'horror' ? 0.57 : 0.66, c: blobCbase * (top.g.fam === 'horror' ? 1.18 : 1), h: primaryH };
  const blobB: Oklch = { l: isLight ? 0.66 : 0.63, c: blobCbase * 0.95, h: partnerH };
  if (leadV && leadV.blobL != null) { blobA.l = leadV.blobL; blobB.l = Math.min(0.72, leadV.blobL + 0.06); }
  /* Spec override: organized crime blob is truly burgundy with restrained gold, not pink/teal. */
  if (leadVibeId === 'organized-crime') {
    blobA.h = 24; blobA.l = 0.40; blobA.c = clamp(blobCbase * 0.9, 0.10, 0.16);
    blobB.h = 85; blobB.l = 0.60; blobB.c = 0.06;
  }
  const blobC: Oklch = { l: clamp(0.7 + WO * 0.12, 0.6, 0.85), c: clamp(blobCbase * 0.7, 0.03, 0.17), h: accentH };
  const accent2: Oklch = { l: isLight ? 0.6 : 0.7, c: clamp(blobCbase * 0.85, 0.04, 0.2), h: partnerH };
  deMud(bg1, !isLight); deMud(bg2, !isLight); deMud(bg3, !isLight);
  deMud(blobA, !isLight); deMud(blobB, !isLight); deMud(blobC, !isLight); deMud(accent2, !isLight);
  if (leadVibeId === 'organized-crime') { blobA.h = 24; blobB.h = 85; }

  const glassO: Oklch = { l: isLight ? 0.965 : 0.10, c: clamp(bgC * 0.35, 0.004, 0.05), h: primaryH };
  const glassA = isLight ? 0.72 : 0.78;
  const glassR: Rgb255 = oklchToRgb255(glassO);
  const effBgStrong = compositeRgb(glassR, Math.min(1, glassA + 0.14), bg2r);
  const inkO: Oklch = { l: isLight ? 0.20 : 0.93, c: clamp(bgC * 0.45, 0.01, 0.045), h: primaryH };
  let guard = 0;
  while (contrastOfRgb(oklchToRgb255(inkO), effBgStrong) < 5 && guard++ < 40) {
    inkO.l = clamp(inkO.l + (isLight ? -0.02 : 0.02), 0.07, 0.99);
  }
  const inkR = oklchToRgb255(inkO);
  const safeAlpha = (alpha: number, floor: number): number => {
    let a = alpha;
    let g2 = 0;
    while (a < 0.96 && contrastOfRgb(compositeRgb(inkR, a, effBgStrong), effBgStrong) < floor && g2++ < 30) a += 0.03;
    return a;
  };
  const mutedA = safeAlpha(0.82, 4.8);
  const faintA = safeAlpha(0.68, 4.75);
  const accentTextO: Oklch = { l: isLight ? 0.40 : 0.72, c: clamp(blobCbase * 0.9, 0.04, 0.19), h: hueLerp(accentH, primaryH, 0.35) };
  deMud(accentTextO, true);
  guard = 0;
  while (contrastOfRgb(oklchToRgb255(accentTextO), effBgStrong) < 4.8 && guard++ < 40) {
    accentTextO.l = clamp(accentTextO.l + (isLight ? -0.02 : 0.02), 0.08, 0.97);
  }
  const accentO: Oklch = { l: isLight ? 0.58 : 0.62, c: clamp(blobCbase, 0.05, 0.21), h: accentH };
  deMud(accentO, !isLight);
  const onAccentDark: Oklch = { l: 0.16, c: 0.02, h: primaryH };
  const useWhite = contrastOfRgb([255, 255, 255], oklchToRgb255(accentO)) >= contrastOfRgb(oklchToRgb255(onAccentDark), oklchToRgb255(accentO));
  const onAccentO: Oklch = useWhite ? { l: 0.99, c: 0.004, h: accentH } : onAccentDark;
  guard = 0;
  while (contrastOfRgb(oklchToRgb255(onAccentO), oklchToRgb255(accentO)) < 4.6 && guard++ < 40) {
    accentO.l = clamp(accentO.l + (useWhite ? -0.02 : 0.02), 0.10, 0.92);
  }
  const chipR = compositeRgb(oklchToRgb255(accentO), 0.16, effBgStrong);

  const pk = pairKey(ids);
  let pair = PAIR_SIGNATURE[pk] || null;
  if (!pair && ids.length > 2) pair = PAIR_SIGNATURE[pairKey([entries[0].id, entries[1].id])] || null;
  const signature = pair ? pair[1] : FAM_SIGNATURE[top.g.fam] || 'soft-breath';
  const fam = top.g.fam;
  let blobSpeed = clamp((0.35 + E * 1.5) * (fam === 'horror' ? 0.55 : fam === 'comedy' ? 1.25 : fam === 'music' ? 1.45 : fam === 'animation' ? 1.2 : 1), 0.15, 3.2);
  let blobAmp = clamp(0.55 + E * 0.75 + (fam === 'comedy' ? 0.35 : fam === 'animation' ? 0.2 : 0) - (fam === 'horror' ? 0.18 : 0), 0.25, 1.9);
  const particleCount = Math.round(clamp(22 + E * 85 + WO * 65 + T * 14 + (signature.indexOf('fireflies') > -1 ? 45 : 0) + (signature.indexOf('ash') > -1 ? -8 : 0), 8, 230));
  let vignette = clamp((isLight ? 0.10 : 0.30) + T * 0.42 + (fam === 'horror' ? 0.12 : 0), 0.04, 0.85);
  let grain = clamp(0.10 + (1 - E) * 0.22 + (fam === 'documentary' ? 0.28 : fam === 'history' ? 0.18 : fam === 'horror' ? 0.12 : 0), 0.03, 0.55);
  const glowI = clamp(0.30 + WO * 0.85 + E * 0.25, 0.15, 1.6);
  if (leadV) {
    blobSpeed = clamp(leadV.blobSpeed * (0.7 + E * 0.6), 0.1, 3.4);
    blobAmp = clamp(leadV.blobAmp * (0.75 + E * 0.5), 0.15, 2.0);
    if (leadV.effect === 'tight') vignette = Math.max(vignette, 0.78);
    if (leadV.effect === 'grain') grain = clamp(grain + 0.14, 0.03, 0.6);
  }
  const moodName = nameMood({ brightness: B, warmth: W, tension: T, energy: E, wonder: WO });
  const primName = hueName(primaryH);
  const partName = hueName(partnerH);
  const accName = hueName(accentH);
  const qualifier = isLight ? 'pale ' + primName : B < 0.28 ? 'midnight ' + primName : 'deep ' + primName;
  const warmWord = W > 0.62 ? 'warm ' : W < 0.38 ? 'cool ' : '';
  const look = qualifier + ' with ' + warmWord + partName + ' light' + (duotone ? ' and ' + accName + ' fire' : '');
  const genreNames = ids.map((id) => GENRES[id].name);

  return {
    bg1: cssOf(bg1), bg2: cssOf(bg2), bg3: cssOf(bg3),
    glass: cssOf(glassO, glassA), glassStrong: cssOf(glassO, Math.min(1, glassA + 0.14)),
    line: cssOf(inkO, 0.20),
    ink: cssOf(inkO), muted: cssOf(inkO, mutedA), faint: cssOf(inkO, faintA),
    accent: cssOf(accentO), accentText: cssOf(accentTextO), onAccent: cssOf(onAccentO),
    accent2: cssOf(accent2),
    blobA: cssOf(blobA), blobB: cssOf(blobB), blobC: cssOf(blobC),
    glow: cssOf(accent2, clamp(0.35 + WO * 0.3, 0.3, 0.62)), particle: cssOf(blobC),
    chip: rgb255ToHex(chipR[0], chipR[1], chipR[2]), chipInk: cssOf(inkO),
    blobSpeed, blobAmp, particleCount,
    vignette, grain, glowI,
    patternIntensity: clamp(0.45 + WO * 0.55, 0.3, 1),
    drift: clamp(0.4 + E * 1.2, 0.3, 2.2),
    signature, pairName: pair ? pair[0] : null,
    vibe: leadVibeId,
    vibes: vibes.map((x) => ({ id: x.id, strength: x.strength })),
    effect: leadV ? leadV.effect : null, blobScale: leadV ? leadV.blobScale : 1,
    mood: moodName, moodLabel: moodName.replace(/-/g, ' '),
    look, duotone, isLight,
    genreNames,
    hues: { primary: primaryH, partner: partnerH, accent: accentH },
    posterHues,
  };
}

export const COLOR_KEYS = ['bg1', 'bg2', 'bg3', 'glass', 'glassStrong', 'line', 'ink', 'muted', 'faint',
  'accent', 'accentText', 'onAccent', 'accent2', 'blobA', 'blobB', 'blobC', 'glow', 'particle', 'chip', 'chipInk'] as const;
export const NUM_KEYS = ['blobSpeed', 'blobAmp', 'particleCount', 'vignette', 'grain', 'glowI', 'patternIntensity', 'drift'] as const;

export function blend(themeA: Theme, themeB: Theme, t0: number): Theme {
  const t = clamp(t0, 0, 1);
  const out = {} as Theme;
  for (const k of COLOR_KEYS) {
    const a = parseColor(themeA[k]);
    const b = parseColor(themeB[k]);
    const o = blendOklch(a.o, b.o, t);
    (out as unknown as Record<string, unknown>)[k] = cssOf(o, lerp(a.a, b.a, t));
  }
  for (const k of NUM_KEYS) {
    (out as unknown as Record<string, unknown>)[k] = lerp(themeA[k] || 0, themeB[k] || 0, t);
  }
  const src = t < 0.5 ? themeA : themeB;
  out.signature = src.signature; out.pairName = src.pairName;
  out.vibe = src.vibe; out.vibes = src.vibes; out.effect = src.effect; out.blobScale = src.blobScale;
  out.mood = src.mood; out.moodLabel = src.moodLabel; out.look = src.look;
  out.duotone = src.duotone; out.isLight = src.isLight; out.genreNames = src.genreNames;
  out.hues = src.hues; out.posterHues = src.posterHues;
  return out;
}

export type { TitleVibesInput };
