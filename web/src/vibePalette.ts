import type { MoodName } from './types';
import { inferMoodFromGenres } from './moods';

/**
 * Temporary map from AI vibe id to one of the six existing palettes.
 * Will be replaced by the new theme engine.
 */
const VIBE_PALETTE_MAP: Record<string, MoodName> = {
  // dark — tense, shadowed, noir, horror, crime
  crime: 'dark',
  'organized-crime': 'dark',
  claustrophobic: 'dark',
  heist: 'dark',
  'slow-burn': 'dark',
  'neon-noir': 'dark',
  revenge: 'dark',
  survival: 'dark',
  courtroom: 'dark',
  spy: 'dark',
  dystopian: 'dark',
  supernatural: 'dark',
  'folk-horror': 'dark',
  slasher: 'dark',
  political: 'dark',
  paranoia: 'dark',
  obsession: 'dark',
  'cat-and-mouse': 'dark',
  'serial-killer': 'dark',
  prison: 'dark',
  gothic: 'dark',
  'body-horror': 'dark',
  'post-apocalyptic': 'dark',
  'small-town-secrets': 'dark',
  winter: 'dark',
  'deep-sea': 'dark',

  // mind — cerebral, sci-fi, puzzle, hypnotic
  mystery: 'mind',
  'mind-bending': 'mind',
  'mind-blowing': 'mind',
  psychological: 'mind',
  cyberpunk: 'mind',
  space: 'mind',
  'time-travel': 'mind',
  hypnotic: 'mind',
  absurd: 'mind',
  'dark-comedy': 'mind',
  satire: 'mind',

  // wild — raw frontier, adrenaline, chaotic, epic
  wild: 'wild',
  epic: 'wild',
  sports: 'wild',
  'martial-arts': 'wild',
  adrenaline: 'wild',
  chaotic: 'wild',
  masala: 'wild',
  party: 'wild',
  swagger: 'wild',
  underdog: 'wild',
  mythic: 'wild',
  'retro-80s': 'wild',

  // dreamy — ethereal, longing, nostalgic, whimsical
  dreamlike: 'dreamy',
  whimsical: 'dreamy',
  nostalgic: 'dreamy',
  loneliness: 'dreamy',
  bittersweet: 'dreamy',
  'coming-of-age': 'dreamy',
  'cosy-rainy-day': 'dreamy',
  heartbreak: 'dreamy',
  'forbidden-love': 'dreamy',

  // warm — affectionate, comforting, uplifting
  romantic: 'warm',
  love: 'warm',
  sexy: 'warm',
  'feel-good': 'warm',
  tearjerker: 'warm',
  'road-trip': 'warm',
  healing: 'warm',
  friendship: 'warm',
  'family-bonds': 'warm',
  inspiring: 'warm',
};

export function paletteForVibe(
  vibeId: string | null | undefined,
  genreIds: readonly number[] = [],
): MoodName {
  if (vibeId && vibeId in VIBE_PALETTE_MAP) {
    return VIBE_PALETTE_MAP[vibeId];
  }
  if (genreIds.length > 0) {
    return inferMoodFromGenres([...genreIds]);
  }
  return 'daylight';
}
