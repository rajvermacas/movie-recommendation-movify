// Ported from mockup/theme-vibes.js (hand-designed per vibe). Fields: h/h2/a OKLCH hues,
// band [bgLightnessLo,bgHi], sat chroma scale, blob [speed,amp,scale], effect id.
export type VibeMoodVector = { brightness: number; warmth: number; tension: number; energy: number; wonder: number };
export type TitleVibesInput = { lead: string; supporting: Array<{ id: string; strength: number }>; mood?: Partial<VibeMoodVector>; source?: string };
export type VibeDef = { label: string; h: number; h2: number; a: number; band: [number, number]; sat: number; blobSpeed: number; blobAmp: number; blobScale: number; effect: string; blobL: number | null };
export type EffectDef = { pattern: string | null; particles: string | null };
export const EFFECTS: Record<string, EffectDef> = {
  "blinds": {
    "pattern": "blinds",
    "particles": null
  },
  "fog": {
    "pattern": "fog",
    "particles": "fog"
  },
  "sheen": {
    "pattern": "sheen",
    "particles": null
  },
  "tight": {
    "pattern": null,
    "particles": null
  },
  "bloom": {
    "pattern": "bloom",
    "particles": null
  },
  "bokeh": {
    "pattern": null,
    "particles": "bokeh"
  },
  "streaks": {
    "pattern": "streaks",
    "particles": "streaks"
  },
  "hue-cycle": {
    "pattern": null,
    "particles": null
  },
  "burst": {
    "pattern": "rays",
    "particles": "sparkle"
  },
  "scan": {
    "pattern": "scan-grid",
    "particles": null
  },
  "rain": {
    "pattern": null,
    "particles": "rain"
  },
  "soft-rain": {
    "pattern": null,
    "particles": "soft-rain"
  },
  "embers": {
    "pattern": null,
    "particles": "embers"
  },
  "ash": {
    "pattern": null,
    "particles": "ash"
  },
  "fireflies": {
    "pattern": null,
    "particles": "fireflies"
  },
  "ripples": {
    "pattern": "ripples",
    "particles": null
  },
  "columns": {
    "pattern": "columns",
    "particles": null
  },
  "lamp": {
    "pattern": "lamp",
    "particles": null
  },
  "prairie": {
    "pattern": "horizon",
    "particles": "dust"
  },
  "fold": {
    "pattern": "grid-bend",
    "particles": null
  },
  "godrays": {
    "pattern": "godrays",
    "particles": null
  },
  "grain": {
    "pattern": "paper-grain",
    "particles": null
  },
  "sparkle": {
    "pattern": null,
    "particles": "sparkle"
  },
  "dust": {
    "pattern": null,
    "particles": "dust"
  },
  "stars": {
    "pattern": null,
    "particles": "stars"
  }
};
export const VIBES: Record<string, VibeDef> = {
  "mystery": {
    "label": "Mystery",
    "h": 18,
    "h2": 335,
    "a": 58,
    "band": [
      0.18,
      0.3
    ],
    "sat": 0.8,
    "blobSpeed": 0.5,
    "blobAmp": 0.7,
    "blobScale": 0.95,
    "effect": "fog",
    "blobL": null
  },
  "crime": {
    "label": "Crime",
    "h": 14,
    "h2": 325,
    "a": 55,
    "band": [
      0.16,
      0.28
    ],
    "sat": 0.75,
    "blobSpeed": 0.7,
    "blobAmp": 0.8,
    "blobScale": 1,
    "effect": "blinds",
    "blobL": null
  },
  "organized-crime": {
    "label": "Organized crime",
    "h": 350,
    "h2": 85,
    "a": 82,
    "band": [
      0.17,
      0.28
    ],
    "sat": 1.05,
    "blobSpeed": 0.38,
    "blobAmp": 0.55,
    "blobScale": 1.02,
    "effect": "lamp",
    "blobL": 0.5
  },
  "claustrophobic": {
    "label": "Claustrophobic",
    "h": 152,
    "h2": 128,
    "a": 185,
    "band": [
      0.2,
      0.3
    ],
    "sat": 0.4,
    "blobSpeed": 0.3,
    "blobAmp": 0.45,
    "blobScale": 0.78,
    "effect": "tight",
    "blobL": null
  },
  "romantic": {
    "label": "Romantic",
    "h": 348,
    "h2": 82,
    "a": 330,
    "band": [
      0.62,
      0.85
    ],
    "sat": 0.85,
    "blobSpeed": 0.5,
    "blobAmp": 0.8,
    "blobScale": 1,
    "effect": "bloom",
    "blobL": null
  },
  "love": {
    "label": "Love",
    "h": 16,
    "h2": 335,
    "a": 52,
    "band": [
      0.58,
      0.82
    ],
    "sat": 1.05,
    "blobSpeed": 0.85,
    "blobAmp": 1,
    "blobScale": 1.05,
    "effect": "bokeh",
    "blobL": null
  },
  "sexy": {
    "label": "Sexy",
    "h": 295,
    "h2": 335,
    "a": 315,
    "band": [
      0.18,
      0.3
    ],
    "sat": 0.95,
    "blobSpeed": 0.45,
    "blobAmp": 0.65,
    "blobScale": 1,
    "effect": "sheen",
    "blobL": null
  },
  "wild": {
    "label": "Wild",
    "h": 62,
    "h2": 12,
    "a": 165,
    "band": [
      0.62,
      0.86
    ],
    "sat": 0.65,
    "blobSpeed": 0.8,
    "blobAmp": 1.15,
    "blobScale": 1,
    "effect": "prairie",
    "blobL": null
  },
  "mind-bending": {
    "label": "Mind-bending",
    "h": 262,
    "h2": 185,
    "a": 340,
    "band": [
      0.2,
      0.34
    ],
    "sat": 1.05,
    "blobSpeed": 0.8,
    "blobAmp": 0.9,
    "blobScale": 1,
    "effect": "fold",
    "blobL": null
  },
  "mind-blowing": {
    "label": "Mind-blowing",
    "h": 262,
    "h2": 282,
    "a": 258,
    "band": [
      0.15,
      0.24
    ],
    "sat": 0.9,
    "blobSpeed": 0.5,
    "blobAmp": 0.7,
    "blobScale": 1.18,
    "effect": "burst",
    "blobL": null
  },
  "heist": {
    "label": "Heist",
    "h": 222,
    "h2": 190,
    "a": 205,
    "band": [
      0.14,
      0.24
    ],
    "sat": 0.95,
    "blobSpeed": 0.7,
    "blobAmp": 0.8,
    "blobScale": 1,
    "effect": "scan",
    "blobL": null
  },
  "psychological": {
    "label": "Psychological",
    "h": 212,
    "h2": 278,
    "a": 198,
    "band": [
      0.22,
      0.36
    ],
    "sat": 0.55,
    "blobSpeed": 0.55,
    "blobAmp": 0.75,
    "blobScale": 0.95,
    "effect": "fog",
    "blobL": null
  },
  "slow-burn": {
    "label": "Slow burn",
    "h": 24,
    "h2": 205,
    "a": 48,
    "band": [
      0.26,
      0.38
    ],
    "sat": 0.75,
    "blobSpeed": 0.4,
    "blobAmp": 0.6,
    "blobScale": 1,
    "effect": "embers",
    "blobL": null
  },
  "neon-noir": {
    "label": "Neon noir",
    "h": 318,
    "h2": 188,
    "a": 82,
    "band": [
      0.13,
      0.24
    ],
    "sat": 1.15,
    "blobSpeed": 0.9,
    "blobAmp": 0.9,
    "blobScale": 1,
    "effect": "rain",
    "blobL": null
  },
  "revenge": {
    "label": "Revenge",
    "h": 8,
    "h2": 222,
    "a": 20,
    "band": [
      0.13,
      0.22
    ],
    "sat": 1,
    "blobSpeed": 0.7,
    "blobAmp": 0.9,
    "blobScale": 1,
    "effect": "ash",
    "blobL": null
  },
  "survival": {
    "label": "Survival",
    "h": 205,
    "h2": 228,
    "a": 28,
    "band": [
      0.4,
      0.62
    ],
    "sat": 0.55,
    "blobSpeed": 0.6,
    "blobAmp": 0.7,
    "blobScale": 1,
    "effect": "dust",
    "blobL": null
  },
  "courtroom": {
    "label": "Courtroom",
    "h": 248,
    "h2": 78,
    "a": 68,
    "band": [
      0.55,
      0.8
    ],
    "sat": 0.5,
    "blobSpeed": 0.4,
    "blobAmp": 0.5,
    "blobScale": 1,
    "effect": "columns",
    "blobL": null
  },
  "dystopian": {
    "label": "Dystopian",
    "h": 198,
    "h2": 214,
    "a": 64,
    "band": [
      0.24,
      0.38
    ],
    "sat": 0.45,
    "blobSpeed": 0.5,
    "blobAmp": 0.6,
    "blobScale": 1,
    "effect": "dust",
    "blobL": null
  },
  "cyberpunk": {
    "label": "Cyberpunk",
    "h": 160,
    "h2": 300,
    "a": 95,
    "band": [
      0.16,
      0.34
    ],
    "sat": 1.45,
    "blobSpeed": 1.2,
    "blobAmp": 1.1,
    "blobScale": 1,
    "effect": "scan",
    "blobL": null
  },
  "space": {
    "label": "Space",
    "h": 232,
    "h2": 258,
    "a": 205,
    "band": [
      0.14,
      0.24
    ],
    "sat": 0.9,
    "blobSpeed": 0.45,
    "blobAmp": 0.6,
    "blobScale": 1.05,
    "effect": "stars",
    "blobL": null
  },
  "time-travel": {
    "label": "Time travel",
    "h": 188,
    "h2": 42,
    "a": 78,
    "band": [
      0.17,
      0.29
    ],
    "sat": 0.95,
    "blobSpeed": 0.65,
    "blobAmp": 0.85,
    "blobScale": 1,
    "effect": "ripples",
    "blobL": null
  },
  "supernatural": {
    "label": "Supernatural",
    "h": 172,
    "h2": 148,
    "a": 36,
    "band": [
      0.15,
      0.27
    ],
    "sat": 0.95,
    "blobSpeed": 0.6,
    "blobAmp": 0.85,
    "blobScale": 1,
    "effect": "fireflies",
    "blobL": null
  },
  "folk-horror": {
    "label": "Folk horror",
    "h": 138,
    "h2": 66,
    "a": 12,
    "band": [
      0.16,
      0.28
    ],
    "sat": 0.7,
    "blobSpeed": 0.45,
    "blobAmp": 0.65,
    "blobScale": 0.98,
    "effect": "fog",
    "blobL": null
  },
  "slasher": {
    "label": "Slasher",
    "h": 352,
    "h2": 238,
    "a": 212,
    "band": [
      0.12,
      0.22
    ],
    "sat": 1.05,
    "blobSpeed": 1.3,
    "blobAmp": 1,
    "blobScale": 1,
    "effect": "streaks",
    "blobL": null
  },
  "coming-of-age": {
    "label": "Coming of age",
    "h": 162,
    "h2": 24,
    "a": 202,
    "band": [
      0.6,
      0.84
    ],
    "sat": 1,
    "blobSpeed": 0.9,
    "blobAmp": 1,
    "blobScale": 1.02,
    "effect": "bokeh",
    "blobL": null
  },
  "feel-good": {
    "label": "Feel-good",
    "h": 52,
    "h2": 332,
    "a": 204,
    "band": [
      0.68,
      0.9
    ],
    "sat": 1,
    "blobSpeed": 0.9,
    "blobAmp": 1,
    "blobScale": 1.03,
    "effect": "sparkle",
    "blobL": null
  },
  "tearjerker": {
    "label": "Tearjerker",
    "h": 212,
    "h2": 68,
    "a": 330,
    "band": [
      0.48,
      0.7
    ],
    "sat": 0.5,
    "blobSpeed": 0.45,
    "blobAmp": 0.6,
    "blobScale": 1,
    "effect": "soft-rain",
    "blobL": null
  },
  "bittersweet": {
    "label": "Bittersweet",
    "h": 268,
    "h2": 342,
    "a": 72,
    "band": [
      0.3,
      0.5
    ],
    "sat": 0.85,
    "blobSpeed": 0.55,
    "blobAmp": 0.75,
    "blobScale": 1,
    "effect": "bloom",
    "blobL": null
  },
  "satire": {
    "label": "Satire",
    "h": 92,
    "h2": 322,
    "a": 192,
    "band": [
      0.62,
      0.85
    ],
    "sat": 1.15,
    "blobSpeed": 1.2,
    "blobAmp": 1,
    "blobScale": 1.02,
    "effect": "sparkle",
    "blobL": null
  },
  "dark-comedy": {
    "label": "Dark comedy",
    "h": 125,
    "h2": 330,
    "a": 58,
    "band": [
      0.18,
      0.3
    ],
    "sat": 0.95,
    "blobSpeed": 1,
    "blobAmp": 1.1,
    "blobScale": 1,
    "effect": "sparkle",
    "blobL": null
  },
  "epic": {
    "label": "Epic",
    "h": 80,
    "h2": 338,
    "a": 345,
    "band": [
      0.32,
      0.48
    ],
    "sat": 1.15,
    "blobSpeed": 0.6,
    "blobAmp": 0.8,
    "blobScale": 1.06,
    "effect": "godrays",
    "blobL": null
  },
  "nostalgic": {
    "label": "Nostalgic",
    "h": 52,
    "h2": 342,
    "a": 84,
    "band": [
      0.42,
      0.62
    ],
    "sat": 0.65,
    "blobSpeed": 0.5,
    "blobAmp": 0.7,
    "blobScale": 1,
    "effect": "grain",
    "blobL": null
  },
  "whimsical": {
    "label": "Whimsical",
    "h": 340,
    "h2": 158,
    "a": 58,
    "band": [
      0.62,
      0.86
    ],
    "sat": 1.05,
    "blobSpeed": 1,
    "blobAmp": 1.1,
    "blobScale": 1.03,
    "effect": "sparkle",
    "blobL": null
  },
  "martial-arts": {
    "label": "Martial arts",
    "h": 14,
    "h2": 48,
    "a": 252,
    "band": [
      0.24,
      0.4
    ],
    "sat": 1.1,
    "blobSpeed": 1.25,
    "blobAmp": 1.05,
    "blobScale": 1,
    "effect": "streaks",
    "blobL": null
  }
};
export const VIBE_ORDER: readonly string[] = ["mystery","crime","organized-crime","claustrophobic","romantic","love","sexy","wild","mind-bending","mind-blowing","heist","psychological","slow-burn","neon-noir","revenge","survival","courtroom","dystopian","cyberpunk","space","time-travel","supernatural","folk-horror","slasher","coming-of-age","feel-good","tearjerker","bittersweet","satire","dark-comedy","epic","nostalgic","whimsical","martial-arts"];
/** Server vibes with no lab theme of their own -> nearest relative theme. */
export const VIBE_RELATIVE: Record<string, string> = {
  "spy": "mystery",
  "sports": "feel-good",
  "road-trip": "wild",
  "political": "courtroom",
  "paranoia": "psychological",
  "obsession": "psychological",
  "cat-and-mouse": "crime",
  "serial-killer": "mystery",
  "prison": "claustrophobic",
  "gothic": "supernatural",
  "body-horror": "slasher",
  "post-apocalyptic": "dystopian",
  "heartbreak": "tearjerker",
  "loneliness": "bittersweet",
  "forbidden-love": "romantic",
  "healing": "bittersweet",
  "friendship": "feel-good",
  "family-bonds": "feel-good",
  "inspiring": "feel-good",
  "adrenaline": "wild",
  "chaotic": "wild",
  "masala": "feel-good",
  "party": "whimsical",
  "absurd": "satire",
  "swagger": "neon-noir",
  "underdog": "epic",
  "dreamlike": "psychological",
  "cosy-rainy-day": "romantic",
  "hypnotic": "mind-bending",
  "mythic": "epic",
  "retro-80s": "cyberpunk",
  "small-town-secrets": "folk-horror",
  "winter": "survival",
  "deep-sea": "space"
};
/** Resolved vibe ids that belong to the murder/crime/mystery (red) family. */
export const CRIME_FAMILY_VIBE_IDS: ReadonlySet<string> = new Set([
  'mystery', 'crime', 'organized-crime', 'heist', 'neon-noir',
]);
export function resolveVibeDef(id: string): VibeDef | null { if (Object.hasOwn(VIBES, id)) return VIBES[id]; const rel = Object.hasOwn(VIBE_RELATIVE, id) ? VIBE_RELATIVE[id] : null; return rel && Object.hasOwn(VIBES, rel) ? VIBES[rel] : null; }
export function resolveVibeThemeId(id: string): string { return Object.hasOwn(VIBES, id) ? id : (Object.hasOwn(VIBE_RELATIVE, id) ? VIBE_RELATIVE[id] : id); }
