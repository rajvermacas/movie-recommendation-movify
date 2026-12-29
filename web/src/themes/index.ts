export { themeFor, blend, nameMood, GENRES, FAM_SIGNATURE, NAMED_MOODS, COLOR_KEYS, NUM_KEYS } from './engine.ts';
export type { Theme, ThemeInput, GenreDef, Era } from './engine.ts';
export { eraOf, withEra, eraWeights, ERAS, ERA_FX_KEYS } from './era.ts';
export type { EraFxKey } from './era.ts';
export { EFFECTS, VIBES, VIBE_ORDER, VIBE_RELATIVE, resolveVibeDef, resolveVibeThemeId } from './vibes.ts';
export type { VibeDef, EffectDef, TitleVibesInput, VibeMoodVector } from './vibes.ts';
export {
  clamp, lerp, smooth, srgbToLin, linToSrgb, hexToRgb255, rgb255ToHex, rgb255ToOklch, oklchToRgb255,
  oklchToHex, hexToOklch, cssOf, parseColor, hueDist, hueLerp, hueMean, luminance255, contrastOfRgb,
  compositeRgb, blendOklch, cssAlpha, cssRgb255,
} from './color.ts';
export type { Oklch, Rgb255 } from './color.ts';
