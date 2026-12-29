import type { MoodName } from './types';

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
  'skyTop',
  'skyBot',
  'cloud',
  'sun',
  'blobA',
  'blobB',
  'glint',
  'deep',
  'haze',
  'accentDeep',
  'particle',
  'glass',
  'line',
  'ink',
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

export type MoodSample = {
  colors: Record<MoodColorKey, RGBTuple>;
  nums: Record<MoodNumKey, number>;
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
  for (const n of MOOD_NUM) {
    nums[n] = def[n];
  }
  MOODS[name] = {
    label: def.label,
    colors,
    linColors,
    nums,
    bgLum: bgLumOf(linColors.glass, linColors.skyTop, def.glassA),
  };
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
  if (set.has(878) || set.has(9648)) return 'mind'; // Sci-Fi, Mystery
  if (set.has(27) || set.has(53) || set.has(80)) return 'dark'; // Horror, Thriller, Crime
  if (set.has(10751) || set.has(35)) return 'warm'; // Family, Comedy
  if (set.has(14) || set.has(10749) || set.has(16)) return 'dreamy'; // Fantasy, Romance, Animation
  if (set.has(28) || set.has(12)) return 'wild'; // Action, Adventure
  return 'daylight';
}

function createSample(source: CompiledMood): MoodSample {
  const colors = {} as Record<MoodColorKey, RGBTuple>;
  for (const ch of MOOD_CH) {
    colors[ch] = [source.colors[ch][0], source.colors[ch][1], source.colors[ch][2]];
  }
  const nums = {} as Record<MoodNumKey, number>;
  for (const n of MOOD_NUM) {
    nums[n] = source.nums[n];
  }
  return { colors, nums };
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
    const css = (a: RGBTuple) =>
      `rgb(${Math.round(a[0] * 255)},${Math.round(a[1] * 255)},${Math.round(a[2] * 255)})`;
    const cssA = (a: RGBTuple, al: number) =>
      `rgba(${Math.round(a[0] * 255)},${Math.round(a[1] * 255)},${Math.round(a[2] * 255)},${al.toFixed(3)})`;
    const ink = useToInk ? this.to.colors.ink : this.from.colors.ink;
    root.setProperty('--sky1', css(this.current.colors.skyTop));
    root.setProperty('--sky2', css(this.current.colors.skyBot));
    root.setProperty('--blue', css(this.current.colors.blobA));
    root.setProperty('--pink', css(this.current.colors.blobB));
    root.setProperty('--yellow', css(this.current.colors.glint));
    root.setProperty('--line', css(this.current.colors.line));
    root.setProperty('--accent-deep', css(this.current.colors.accentDeep));
    root.setProperty('--ink', css(ink));
    root.setProperty('--ink-muted', cssA(ink, 0.88));
    root.setProperty('--ink-faint', cssA(ink, 0.72));
    root.setProperty('--glass', cssA(this.current.colors.glass, this.current.nums.glassA));
    root.setProperty(
      '--glass-strong',
      cssA(this.current.colors.glass, Math.min(1, this.current.nums.glassA + 0.14)),
    );
  }

  init(): void {
    this.applyCSS(true);
  }

  setMood(name: MoodName): void {
    if (!MOODS[name] || (name === this.activeName && !this.trans)) return;
    for (const ch of MOOD_CH) {
      for (let i = 0; i < 3; i++) {
        this.from.colors[ch][i] = this.current.colors[ch][i];
        this.fromLin[ch][i] = linVal(this.current.colors[ch][i]);
      }
    }
    for (const n of MOOD_NUM) {
      this.from.nums[n] = this.current.nums[n];
    }
    this.fromBgLum = bgLumOf(this.fromLin.glass, this.fromLin.skyTop, this.current.nums.glassA);
    this.to = MOODS[name];
    this.activeName = name;
    const denom = this.fromBgLum - this.to.bgLum;
    this.switchT =
      Math.abs(denom) < 1e-4 ? 0.5 : Math.max(0, Math.min(1, (this.fromBgLum - 0.183) / denom));

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      for (const ch of MOOD_CH) {
        for (let i = 0; i < 3; i++) this.current.colors[ch][i] = this.to.colors[ch][i];
      }
      for (const n of MOOD_NUM) this.current.nums[n] = this.to.nums[n];
      this.trans = null;
      this.applyCSS(true);
      return;
    }

    this.trans = { start: performance.now(), dur: 1200 };
    if (!this.raf) {
      this.raf = requestAnimationFrame(this.tick);
    }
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
        this.current.colors[ch][i] = srgbVal(
          this.fromLin[ch][i] + (this.to.linColors[ch][i] - this.fromLin[ch][i]) * e,
        );
      }
    }
    for (const n of MOOD_NUM) {
      this.current.nums[n] = this.from.nums[n] + (this.to.nums[n] - this.from.nums[n]) * e;
    }
    this.applyCSS(t >= this.switchT);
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
