// Era grading: the vibe decides the main colours, the decade of the title
// gently grades them (texture/light live in the sky shader, see shaders.ts).
// withEra() never touches ink / glass / accent text colours, so text
// contrast is unchanged, and themeFor()'s own output is left alone.
import { clamp, cssOf, parseColor, type Oklch } from './color.ts';
import type { Era, Theme } from './engine.ts';

export type { Era };
export const ERAS: readonly Exclude<Era, null>[] = ['classic', '70s', '80s', '90s', '00s', '10s', '20s'];

const ERA_SET = new Set<string>(ERAS);
const ERA_BY_DECADE: Record<number, Era> = {
  1970: '70s', 1980: '80s', 1990: '90s', 2000: '00s', 2010: '10s', 2020: '20s',
};

export function eraOf(year: string | number | null | undefined): Era {
  if (year == null) return null;
  let y: number;
  if (typeof year === 'number') {
    if (!Number.isFinite(year)) return null;
    y = Math.floor(year);
  } else if (typeof year === 'string') {
    const s = year.trim();
    if (!s) return null;
    const m = s.match(/^(\d{4})/);
    if (!m) return null;
    y = parseInt(m[1], 10);
  } else {
    return null;
  }
  if (!Number.isFinite(y) || y < 1888 || y > 2100) return null;
  if (y < 1970) return 'classic';
  const decade = Math.floor(y / 10) * 10;
  return ERA_BY_DECADE[decade] ?? '20s';
}

export type EraFxKey =
  | 'eraClassic' | 'era70s' | 'era80s' | 'era90s' | 'era00s' | 'era10s' | 'era20s';

export const ERA_FX_KEYS: readonly EraFxKey[] = [
  'eraClassic', 'era70s', 'era80s', 'era90s', 'era00s', 'era10s', 'era20s',
];

const ERA_FX_KEY: Record<string, EraFxKey> = {
  classic: 'eraClassic', '70s': 'era70s', '80s': 'era80s', '90s': 'era90s',
  '00s': 'era00s', '10s': 'era10s', '20s': 'era20s',
};

/** One-hot era weights for MoodFx (all zero when there is no era). */
export function eraWeights(era: Era | null | undefined): Record<EraFxKey, number> {
  const out: Record<EraFxKey, number> = {
    eraClassic: 0, era70s: 0, era80s: 0, era90s: 0, era00s: 0, era10s: 0, era20s: 0,
  };
  if (era && ERA_FX_KEY[era]) out[ERA_FX_KEY[era]] = 1;
  return out;
}

type RoleGrade = { dl: number; cm: number; ht: number | null; ha: number };
type EraGrade = { bg: RoleGrade; blobA: RoleGrade; blobB: RoleGrade; blobC: RoleGrade };

const GRADES: Record<string, EraGrade> = {
  classic: {
    bg: { dl: 0.02, cm: 0.52, ht: 62, ha: 0.18 },
    blobA: { dl: 0, cm: 0.58, ht: 50, ha: 0.18 },
    blobB: { dl: 0, cm: 0.58, ht: 75, ha: 0.18 },
    blobC: { dl: 0, cm: 0.6, ht: 45, ha: 0.16 },
  },
  '70s': {
    bg: { dl: 0.05, cm: 0.88, ht: 65, ha: 0.22 },
    blobA: { dl: 0, cm: 0.92, ht: 45, ha: 0.24 },
    blobB: { dl: 0, cm: 0.9, ht: 95, ha: 0.2 },
    blobC: { dl: 0, cm: 0.92, ht: 50, ha: 0.18 },
  },
  '80s': {
    bg: { dl: -0.005, cm: 1.18, ht: 285, ha: 0.18 },
    blobA: { dl: 0, cm: 1.25, ht: 328, ha: 0.38 },
    blobB: { dl: 0, cm: 1.25, ht: 198, ha: 0.38 },
    blobC: { dl: 0, cm: 1.2, ht: 335, ha: 0.3 },
  },
  '90s': {
    bg: { dl: 0, cm: 0.92, ht: 195, ha: 0.16 },
    blobA: { dl: 0, cm: 0.95, ht: 190, ha: 0.22 },
    blobB: { dl: 0, cm: 0.95, ht: 268, ha: 0.24 },
    blobC: { dl: 0, cm: 1.0, ht: 300, ha: 0.2 },
  },
  '00s': {
    bg: { dl: 0.015, cm: 1.05, ht: 195, ha: 0.22 },
    blobA: { dl: 0, cm: 1.05, ht: 200, ha: 0.3 },
    blobB: { dl: 0, cm: 1.05, ht: 175, ha: 0.3 },
    blobC: { dl: 0, cm: 1.05, ht: 190, ha: 0.25 },
  },
  '10s': {
    bg: { dl: 0, cm: 1.02, ht: 200, ha: 0.18 },
    blobA: { dl: 0, cm: 1.02, ht: 185, ha: 0.32 },
    blobB: { dl: 0, cm: 1.02, ht: 48, ha: 0.28 },
    blobC: { dl: 0, cm: 1.02, ht: 40, ha: 0.2 },
  },
  '20s': {
    bg: { dl: 0.005, cm: 1.08, ht: null, ha: 0 },
    blobA: { dl: 0, cm: 1.08, ht: null, ha: 0 },
    blobB: { dl: 0, cm: 1.08, ht: null, ha: 0 },
    blobC: { dl: 0, cm: 1.08, ht: null, ha: 0 },
  },
};

function gradeColor(css: string, g: RoleGrade, era: Era, isBg: boolean, isLight: boolean, keepSat = false, redTheme = false): string {
  const { o, a } = parseColor(css);
  let ha = g.ha;
  // Avoid painting amber/brown onto near-black backgrounds.
  if (isBg && o.l < 0.28 && (era === '70s' || era === 'classic')) ha *= 0.55;
  // The era sits on top of the genre hue family: cap the hue shift so a red
  // crime/mystery film stays red in every decade.
  let h = o.h;
  if (g.ht != null) {
    const delta = (((g.ht - o.h + 540) % 360) - 180) * ha;
    const maxShift = isBg ? (redTheme ? 8 : 15) : (redTheme ? 18 : 30);
    h = (((o.h + clamp(delta, -maxShift, maxShift)) % 360) + 360) % 360;
  }
  const c = clamp(Math.max(o.c * g.cm, keepSat ? o.c * 0.62 : 0), 0.004, isBg ? (isLight ? 0.13 : 0.26) : 0.27);
  let l = clamp(o.l + g.dl, 0.06, 0.97);
  if (isBg) {
    // Keep light themes light and dark themes dark.
    l = isLight ? Math.max(l, 0.55) : Math.min(l, 0.46);
  }
  const graded: Oklch = { l, c, h };
  return cssOf(graded, a);
}

/** Return a new Theme graded for the era of `year` (or an Era literal). */
export function withEra(theme: Theme, year: string | number | null | undefined): Theme {
  const era: Era =
    typeof year === 'string' && ERA_SET.has(year.trim()) ? (year.trim() as Era) : eraOf(year);
  if (!era) return { ...theme, era: null };
  const g = GRADES[era];
  // Red crime/mystery themes stay clearly saturated under faded-stock eras.
  const bg1o = parseColor(theme.bg1).o;
  const redTheme =
    theme.crimeFamily === true ||
    (bg1o.c >= 0.04 && (bg1o.h <= 35 || bg1o.h >= 330));
  const keepSat = redTheme && (era === 'classic' || era === '70s');
  const out: Theme = {
    ...theme,
    era,
    bg1: gradeColor(theme.bg1, g.bg, era, true, theme.isLight, keepSat, redTheme),
    bg2: gradeColor(theme.bg2, g.bg, era, true, theme.isLight, keepSat, redTheme),
    bg3: gradeColor(theme.bg3, g.bg, era, true, theme.isLight, keepSat, redTheme),
    blobA: gradeColor(theme.blobA, g.blobA, era, false, theme.isLight, keepSat, redTheme),
    blobB: gradeColor(theme.blobB, g.blobB, era, false, theme.isLight, keepSat, redTheme),
    blobC: gradeColor(theme.blobC, g.blobC, era, false, theme.isLight, keepSat, redTheme),
    accent2: gradeColor(theme.accent2, g.blobB, era, false, theme.isLight, keepSat, redTheme),
    glow: gradeColor(theme.glow, g.blobB, era, false, theme.isLight, keepSat, redTheme),
    particle: gradeColor(theme.particle, g.blobC, era, false, theme.isLight, keepSat, redTheme),
  };
  switch (era) {
    case 'classic':
      out.grain = clamp(out.grain + 0.16, 0.03, 0.72);
      out.vignette = clamp(out.vignette + 0.22, 0.04, 0.95);
      out.glowI = clamp(out.glowI * 0.85, 0.05, 1.8);
      break;
    case '70s':
      out.grain = clamp(out.grain + 0.1, 0.03, 0.66);
      out.vignette = clamp(out.vignette + 0.08, 0.04, 0.92);
      out.glowI = clamp(out.glowI * 0.95, 0.05, 1.8);
      break;
    case '80s':
      out.grain = clamp(out.grain + 0.02, 0.03, 0.62);
      out.vignette = clamp(out.vignette + 0.03, 0.04, 0.9);
      out.glowI = clamp(out.glowI * 1.15, 0.05, 1.9);
      break;
    case '90s':
      out.grain = clamp(out.grain + 0.12, 0.03, 0.68);
      out.vignette = clamp(out.vignette + 0.05, 0.04, 0.92);
      break;
    case '00s':
      out.grain = clamp(out.grain * 0.65, 0.02, 0.6);
      out.vignette = clamp(out.vignette - 0.02, 0.03, 0.9);
      out.glowI = clamp(out.glowI * 1.2, 0.05, 1.9);
      break;
    case '10s':
      out.grain = clamp(out.grain * 0.7, 0.02, 0.6);
      out.vignette = clamp(out.vignette + 0.04, 0.04, 0.9);
      break;
    case '20s':
      out.grain = clamp(out.grain * 0.3, 0.01, 0.5);
      out.vignette = clamp(out.vignette * 0.85, 0.03, 0.9);
      out.glowI = clamp(out.glowI * 1.05, 0.05, 1.9);
      break;
  }
  return out;
}
