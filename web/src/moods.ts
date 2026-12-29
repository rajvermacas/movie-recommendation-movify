import type { MoodName } from './types';
import type { Theme } from './themes/engine';
import { clamp, cssAlpha, cssRgb255 } from './themes/color';
import { eraWeights } from './themes/era';

export type MoodDef = {
  label: string;
  skyTop: string;
  skyBot: string;
  cloud: string;
  sun: string;
  blobA: string;
  blobB: string;
  glint: string;
  deep: string;
  haze: string;
  accentDeep: string;
  particle: string;
  glass: string;
  glassA: number;
  line: string;
  ink: string;
  sunI: number;
  blobSpeed: number;
  blobAmp: number;
  drift: number;
};

export const MOOD_DEFS: Record<MoodName, MoodDef> = {
  daylight: { label: 'Daylight',       skyTop: '#dff1ff', skyBot: '#fbe3f1', cloud: '#ffffff', sun: '#ffc94d', blobA: '#5b8cff', blobB: '#ff86b8', glint: '#ffc94d', deep: '#9bb8ff', haze: '#eef2ff', accentDeep: '#2f4fd0', particle: '#ffffff', glass: '#ffffff', glassA: 0.68, line: '#ffffff', ink: '#14213d', sunI: 0.11, blobSpeed: 1,    blobAmp: 1,    drift: 1 },
  dark:     { label: 'Dark and tense', skyTop: '#171040', skyBot: '#33215e', cloud: '#5f74d6', sun: '#ff5a76', blobA: '#4f7cff', blobB: '#ff3b57', glint: '#ffd166', deep: '#b03a5b', haze: '#93a7ff', accentDeep: '#ff8fa5', particle: '#aebfff', glass: '#141a3d', glassA: 0.74, line: '#aebfff', ink: '#eef1ff', sunI: 0.06, blobSpeed: 0.8,  blobAmp: 0.9,  drift: 0.7 },
  wild:     { label: 'Adventurous',           skyTop: '#f04dff', skyBot: '#ffc21a', cloud: '#ffd9f7', sun: '#fff23d', blobA: '#8b2bff', blobB: '#ff2fb3', glint: '#ffe23d', deep: '#c2189e', haze: '#ffc2ee', accentDeep: '#a8007d', particle: '#ffffff', glass: '#fff0fd', glassA: 0.8,  line: '#ffffff', ink: '#33054d', sunI: 0.2,  blobSpeed: 1.6,  blobAmp: 1.3,  drift: 2.1 },
  dreamy:   { label: 'Dreamy',         skyTop: '#b9a5ff', skyBot: '#cfe9ff', cloud: '#ffffff', sun: '#fff3b0', blobA: '#7fb2ff', blobB: '#ff9fd0', glint: '#fff3b0', deep: '#c3b2ff', haze: '#e6dcff', accentDeep: '#6a3df0', particle: '#ffffff', glass: '#ffffff', glassA: 0.76, line: '#ffffff', ink: '#2c2358', sunI: 0.1,  blobSpeed: 0.55, blobAmp: 0.7,  drift: 0.5 },
  mind:     { label: 'Mind-bending',   skyTop: '#06324a', skyBot: '#3b1d6e', cloud: '#1fb6c9', sun: '#54f2ff', blobA: '#12c2b8', blobB: '#8b3dff', glint: '#54f2ff', deep: '#274b9f', haze: '#7fe7dc', accentDeep: '#7df2ff', particle: '#8ff2ff', glass: '#061a28', glassA: 0.76, line: '#8ff2ff', ink: '#d8fbff', sunI: 0.12, blobSpeed: 1.15, blobAmp: 1.1,  drift: 1.2 },
  warm:     { label: 'Warm-hearted',   skyTop: '#ffd9c2', skyBot: '#fff1d6', cloud: '#fff8ee', sun: '#ffc94d', blobA: '#ff9e7a', blobB: '#ff7a9e', glint: '#ffc94d', deep: '#ffab8a', haze: '#ffe3c2', accentDeep: '#c22e5c', particle: '#ffffff', glass: '#fffaf0', glassA: 0.82, line: '#ffffff', ink: '#43182b', sunI: 0.16, blobSpeed: 0.85, blobAmp: 0.95, drift: 0.8 },
};

export const MOOD_CH = [
  'skyTop', 'skyBot', 'cloud', 'sun', 'blobA', 'blobB', 'glint', 'deep', 'haze', 'accentDeep', 'particle', 'glass', 'line', 'ink',
] as const;
export type MoodColorKey = (typeof MOOD_CH)[number];
export const MOOD_NUM = ['glassA', 'sunI', 'blobSpeed', 'blobAmp', 'drift'] as const;
export type MoodNumKey = (typeof MOOD_NUM)[number];
export type RGBTuple = [number, number, number];

export type CompiledMood = {
  label: string;
  colors: Record<MoodColorKey, RGBTuple>;
  linColors: Record<MoodColorKey, RGBTuple>;
  nums: Record<MoodNumKey, number>;
  bgLum: number;
};

export type MoodFx = {
  patternIntensity: number;
  vignette: number;
  grain: number;
  glowI: number;
  blobScale: number;
  particleCount: number;
  eraClassic: number;
  era70s: number;
  era80s: number;
  era90s: number;
  era00s: number;
  era10s: number;
  era20s: number;
  eraRed: number;
};
export const DEFAULT_FX: MoodFx = {
  patternIntensity: 0.45, vignette: 0.18, grain: 0.12, glowI: 0.6, blobScale: 1, particleCount: 120,
  eraClassic: 0, era70s: 0, era80s: 0, era90s: 0, era00s: 0, era10s: 0, era20s: 0, eraRed: 0,
};

export type MoodSample = {
  colors: Record<MoodColorKey, RGBTuple>;
  nums: Record<MoodNumKey, number>;
  fx: MoodFx;
  effect: string | null;
  isLight: boolean;
};

function hexRGB(hex: string): RGBTuple {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
function linVal(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
function srgbVal(v: number): number {
  const c = Math.max(0, Math.min(1, v));
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}
function bgLumOf(glassLin: RGBTuple, skyTopLin: RGBTuple, glassA: number): number {
  return (
    0.2126 * (glassLin[0] * glassA + skyTopLin[0] * (1 - glassA)) +
    0.7152 * (glassLin[1] * glassA + skyTopLin[1] * (1 - glassA)) +
    0.0722 * (glassLin[2] * glassA + skyTopLin[2] * (1 - glassA))
  );
}

export const MOODS: Record<MoodName, CompiledMood> = {} as Record<MoodName, CompiledMood>;
for (const name of Object.keys(MOOD_DEFS) as MoodName[]) {
  const def = MOOD_DEFS[name];
  const colors = {} as Record<MoodColorKey, RGBTuple>;
  const linColors = {} as Record<MoodColorKey, RGBTuple>;
  for (const ch of MOOD_CH) {
    const rgb = hexRGB(def[ch]);
    colors[ch] = rgb;
    linColors[ch] = [linVal(rgb[0]), linVal(rgb[1]), linVal(rgb[2])];
  }
  const nums = {} as Record<MoodNumKey, number>;
  for (const n of MOOD_NUM) nums[n] = def[n];
  MOODS[name] = { label: def.label, colors, linColors, nums, bgLum: bgLumOf(linColors.glass, linColors.skyTop, def.glassA) };
}

export function resolveMoodName(raw: string | undefined | null): MoodName | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (s in MOOD_DEFS) return s as MoodName;
  if (s.includes('dark') || s.includes('tense') || s.includes('noir') || s.includes('thrill')) return 'dark';
  if (s.includes('wild') || s.includes('chaos') || s.includes('electric') || s.includes('intense')) return 'wild';
  if (s.includes('dream') || s.includes('soft') || s.includes('ethereal') || s.includes('pastel')) return 'dreamy';
  if (s.includes('mind') || s.includes('puzzle') || s.includes('sci-fi') || s.includes('surreal')) return 'mind';
  if (s.includes('warm') || s.includes('cozy') || s.includes('happy') || s.includes('heart')) return 'warm';
  if (s.includes('day') || s.includes('light') || s.includes('bright') || s.includes('default')) return 'daylight';
  return null;
}

export function inferMoodFromGenres(genreIds: number[]): MoodName {
  const set = new Set(genreIds);
  if (set.has(878) || set.has(9648)) return 'mind';
  if (set.has(27) || set.has(53) || set.has(80)) return 'dark';
  if (set.has(10751) || set.has(35)) return 'warm';
  if (set.has(14) || set.has(10749) || set.has(16)) return 'dreamy';
  if (set.has(28) || set.has(12)) return 'wild';
  return 'daylight';
}

/** Convert a lab Theme into the scene sample shape (colours 0..1 sRGB, nums, fx). */
type ThemeTarget = CompiledMood & { fx: MoodFx; effect: string | null; isLight: boolean };
function themeToTarget(theme: Theme): ThemeTarget {
  const pick = (css: string): RGBTuple => {
    const c = cssRgb255(css);
    return [c[0] / 255, c[1] / 255, c[2] / 255];
  };
  const raw: Record<MoodColorKey, string> = {
    skyTop: theme.bg1, skyBot: theme.bg2, cloud: theme.bg3, sun: theme.accent2,
    blobA: theme.blobA, blobB: theme.blobB, glint: theme.blobC, deep: theme.accent2,
    haze: theme.bg3, accentDeep: theme.accentText, particle: theme.particle,
    glass: theme.glass, line: theme.line, ink: theme.ink,
  };
  const colors = {} as Record<MoodColorKey, RGBTuple>;
  const linColors = {} as Record<MoodColorKey, RGBTuple>;
  for (const ch of MOOD_CH) {
    colors[ch] = pick(raw[ch]);
    linColors[ch] = [linVal(colors[ch][0]), linVal(colors[ch][1]), linVal(colors[ch][2])];
  }
  const glassA = cssAlpha(theme.glass, theme.isLight ? 0.72 : 0.78);
  return {
    label: theme.look,
    colors, linColors,
    nums: {
      glassA,
      sunI: clamp(theme.glowI * 0.1, 0.02, 0.22),
      blobSpeed: theme.blobSpeed,
      blobAmp: theme.blobAmp,
      drift: theme.drift,
    },
    bgLum: bgLumOf(linColors.glass, linColors.skyBot, glassA),
    fx: {
      patternIntensity: theme.patternIntensity, vignette: theme.vignette, grain: theme.grain,
      glowI: theme.glowI, blobScale: theme.blobScale, particleCount: theme.particleCount,
      ...eraWeights(theme.era ?? null),
      eraRed: theme.crimeFamily ? 1 : 0,
    },
    effect: theme.effect,
    isLight: theme.isLight,
  };
}

/** Legacy named mood expressed as a Theme (for blending, e.g. tinted Daylight home). */
export function moodToTheme(name: MoodName): Theme {
  const d = MOOD_DEFS[name];
  return {
    bg1: d.skyTop, bg2: d.skyBot, bg3: d.haze,
    glass: d.glass, glassStrong: d.glass, line: d.line,
    ink: d.ink, muted: d.ink, faint: d.ink,
    accent: d.accentDeep, accentText: d.accentDeep, onAccent: '#ffffff',
    accent2: d.deep, blobA: d.blobA, blobB: d.blobB, blobC: d.glint,
    glow: d.sun, particle: d.particle, chip: d.haze, chipInk: d.ink,
    blobSpeed: d.blobSpeed, blobAmp: d.blobAmp, particleCount: 120,
    vignette: 0.15, grain: 0.1, glowI: 0.8, patternIntensity: 0.45, drift: d.drift,
    signature: 'soft-breath', pairName: null, vibe: null, vibes: [],
    effect: null, blobScale: 1, mood: name, moodLabel: d.label, look: d.label,
    duotone: false, isLight: MOODS[name].bgLum > 0.18,
    genreNames: [], hues: { primary: 210, partner: 320, accent: 45 }, posterHues: [], era: null,
  };
}

function createSample(source: CompiledMood): MoodSample {
  const colors = {} as Record<MoodColorKey, RGBTuple>;
  for (const ch of MOOD_CH) colors[ch] = [source.colors[ch][0], source.colors[ch][1], source.colors[ch][2]];
  const nums = {} as Record<MoodNumKey, number>;
  for (const n of MOOD_NUM) nums[n] = source.nums[n];
  return { colors, nums, fx: { ...DEFAULT_FX }, effect: null, isLight: source.bgLum > 0.18 };
}

export class MoodController {
  readonly current: MoodSample = createSample(MOODS.daylight);
  private from: MoodSample = createSample(MOODS.daylight);
  private fromLin: Record<MoodColorKey, RGBTuple> = (() => {
    const out = {} as Record<MoodColorKey, RGBTuple>;
    for (const ch of MOOD_CH) out[ch] = [...MOODS.daylight.linColors[ch]] as RGBTuple;
    return out;
  })();
  private to: CompiledMood = MOODS.daylight;
  private toFx: MoodFx = { ...DEFAULT_FX };
  private toEffect: string | null = null;
  private toIsLight = true;
  private toCss: Theme | null = null;
  private fromCss: Theme | null = null;
  private toCssIsTheme = false;
  private activeName: MoodName = 'daylight';
  private trans: { start: number; dur: number } | null = null;
  private raf = 0;
  private switchT = 0.5;
  private fromBgLum = MOODS.daylight.bgLum;

  get name(): MoodName {
    return this.activeName;
  }

  private applyCSS(useToInk: boolean): void {
    const root = document.documentElement.style;
    const css = (a: RGBTuple) => `rgb(${Math.round(a[0] * 255)},${Math.round(a[1] * 255)},${Math.round(a[2] * 255)})`;
    const cssA = (a: RGBTuple, al: number) => `rgba(${Math.round(a[0] * 255)},${Math.round(a[1] * 255)},${Math.round(a[2] * 255)},${al.toFixed(3)})`;
    const ink = useToInk ? this.to.colors.ink : this.from.colors.ink;
    root.setProperty('--sky1', css(this.current.colors.skyTop));
    root.setProperty('--sky2', css(this.current.colors.skyBot));
    root.setProperty('--blue', css(this.current.colors.blobA));
    root.setProperty('--pink', css(this.current.colors.blobB));
    root.setProperty('--yellow', css(this.current.colors.glint));
    root.setProperty('--line', css(this.current.colors.line));
    root.setProperty('--accent-deep', css(this.current.colors.accentDeep));
    root.setProperty('--ink', css(ink));
    const themeCss = useToInk ? this.toCss : this.fromCss;
    if (themeCss) {
      root.setProperty('--ink-muted', themeCss.muted);
      root.setProperty('--ink-faint', themeCss.faint);
      root.setProperty('--glass', cssA(this.current.colors.glass, this.current.nums.glassA));
      root.setProperty('--glass-strong', themeCss.glassStrong);
      root.setProperty('--line', themeCss.line);
      root.setProperty('--accent', themeCss.accent);
      root.setProperty('--accent-text', themeCss.accentText);
      root.setProperty('--accent-deep', themeCss.accentText);
      root.setProperty('--on-accent', themeCss.onAccent);
      root.setProperty('--chip', themeCss.chip);
      root.setProperty('--chip-ink', themeCss.chipInk);
    } else {
      root.setProperty('--ink-muted', cssA(ink, 0.88));
      root.setProperty('--ink-faint', cssA(ink, 0.72));
      root.setProperty('--glass', cssA(this.current.colors.glass, this.current.nums.glassA));
      root.setProperty('--glass-strong', cssA(this.current.colors.glass, Math.min(1, this.current.nums.glassA + 0.14)));
      // Reset every theme-only variable so no stale title-theme values
      // survive the return to a named mood.
      const acc = this.current.colors.accentDeep;
      root.setProperty('--accent', css(acc));
      root.setProperty('--accent-text', css(acc));
      const accLum = 0.2126 * linVal(acc[0]) + 0.7152 * linVal(acc[1]) + 0.0722 * linVal(acc[2]);
      root.setProperty('--on-accent', accLum > 0.18 ? '#14213d' : '#ffffff');
      root.setProperty('--chip', cssA(this.current.colors.glass, Math.min(1, this.current.nums.glassA + 0.14)));
      root.setProperty('--chip-ink', css(ink));
    }
  }

  init(): void {
    this.applyCSS(true);
  }

  private beginTransition(target: CompiledMood, fx: MoodFx, effect: string | null, isLight: boolean, css: Theme | null): void {
    for (const ch of MOOD_CH) {
      for (let i = 0; i < 3; i++) {
        this.from.colors[ch][i] = this.current.colors[ch][i];
        this.fromLin[ch][i] = linVal(this.current.colors[ch][i]);
      }
    }
    for (const n of MOOD_NUM) this.from.nums[n] = this.current.nums[n];
    this.from.fx = { ...this.current.fx };
    this.from.effect = this.current.effect;
    this.from.isLight = this.current.isLight;
    this.fromBgLum = bgLumOf(this.fromLin.glass, this.fromLin.skyTop, this.current.nums.glassA);
    this.to = target;
    this.toFx = fx;
    this.toEffect = effect;
    this.toIsLight = isLight;
    this.fromCss = this.toCss;
    this.toCss = css;
    this.toCssIsTheme = css !== null;
    const denom = this.fromBgLum - this.to.bgLum;
    this.switchT = Math.abs(denom) < 1e-4 ? 0.5 : Math.max(0, Math.min(1, (this.fromBgLum - 0.183) / denom));

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      for (const ch of MOOD_CH) for (let i = 0; i < 3; i++) this.current.colors[ch][i] = this.to.colors[ch][i];
      for (const n of MOOD_NUM) this.current.nums[n] = this.to.nums[n];
      this.current.fx = { ...this.toFx };
      this.current.effect = this.toEffect;
      this.current.isLight = this.toIsLight;
      this.trans = null;
      if (this.raf) {
        cancelAnimationFrame(this.raf);
        this.raf = 0;
      }
      this.applyCSS(true);
      return;
    }
    this.trans = { start: performance.now(), dur: 1200 };
    if (!this.raf) this.raf = requestAnimationFrame(this.tick);
  }

  setMood(name: MoodName): void {
    if (!MOODS[name] || (name === this.activeName && !this.trans && !this.toCssIsTheme)) return;
    this.activeName = name;
    const fx: MoodFx = {
      ...DEFAULT_FX,
      vignette: MOODS[name].bgLum > 0.18 ? 0.1 : 0.32,
      particleCount: 120,
    };
    this.beginTransition(MOODS[name], fx, null, MOODS[name].bgLum > 0.18, null);
  }

  /** Apply a full lab theme (per-title vibe theme) with the blended transition. */
  setTheme(theme: Theme): void {
    this.activeName = resolveMoodName(theme.mood) ?? this.activeName;
    const target = themeToTarget(theme);
    this.beginTransition(target, target.fx, target.effect, target.isLight, theme);
  }

  private tick = (now: number): void => {
    if (!this.trans) {
      this.raf = 0;
      return;
    }
    let t = (now - this.trans.start) / this.trans.dur;
    if (t > 1) t = 1;
    else if (t < 0) t = 0;
    const e = t * t * (3 - 2 * t);
    for (const ch of MOOD_CH) {
      for (let i = 0; i < 3; i++) {
        this.current.colors[ch][i] = srgbVal(this.fromLin[ch][i] + (this.to.linColors[ch][i] - this.fromLin[ch][i]) * e);
      }
    }
    for (const n of MOOD_NUM) this.current.nums[n] = this.from.nums[n] + (this.to.nums[n] - this.from.nums[n]) * e;
    (Object.keys(this.toFx) as Array<keyof MoodFx>).forEach((k) => {
      this.current.fx[k] = this.from.fx[k] + (this.toFx[k] - this.from.fx[k]) * e;
    });
    const past = t >= this.switchT;
    this.current.effect = past ? this.toEffect : this.from.effect;
    this.current.isLight = past ? this.toIsLight : this.from.isLight;
    this.applyCSS(past);
    if (t < 1) {
      this.raf = requestAnimationFrame(this.tick);
    } else {
      this.trans = null;
      this.raf = 0;
      this.applyCSS(true);
    }
  };

  dispose(): void {
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    this.trans = null;
  }
}

export const moodController = new MoodController();
