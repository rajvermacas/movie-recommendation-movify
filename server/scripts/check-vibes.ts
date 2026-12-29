import { createModel, getReasoningProviderOptions } from '../src/ai.ts';
import { loadConfig } from '../src/config.ts';
import { openDatabase } from '../src/db.ts';
import { createTmdbClient } from '../src/tools/tmdb.ts';
import type { MediaType } from '../src/tools/tmdb.ts';
import { createVibesService } from '../src/vibes.ts';
import type { VibeId, VibeTagInput } from '../src/vibes.ts';

/**
 * Accuracy check for vibe tagging (run by hand, not in npm test):
 *   npm run check:vibes
 * The acceptable lead vibes below were written BEFORE running the model.
 * To improve accuracy, change definitions/prompts in src/vibes.ts — not
 * these expected answers. Uses an in-memory cache so every run really
 * calls the model. Target: >= 85% lead accuracy over 60 titles.
 */
type Expected = { title: string; year?: number; type: MediaType; acceptable: VibeId[] };

const EXPECTED: Expected[] = [
  // Hindi (12)
  { title: 'Sholay', year: 1975, type: 'movie', acceptable: ['wild', 'friendship', 'adrenaline'] },
  { title: 'Lagaan', year: 2001, type: 'movie', acceptable: ['inspiring', 'feel-good', 'epic'] },
  { title: 'Dilwale Dulhania Le Jayenge', year: 1995, type: 'movie', acceptable: ['romantic', 'love'] },
  { title: '3 Idiots', year: 2009, type: 'movie', acceptable: ['feel-good', 'friendship', 'coming-of-age'] },
  { title: 'Dangal', year: 2016, type: 'movie', acceptable: ['sports', 'inspiring', 'underdog'] },
  { title: 'Devdas', year: 2002, type: 'movie', acceptable: ['tearjerker', 'heartbreak'] },
  { title: 'Gangs of Wasseypur', year: 2012, type: 'movie', acceptable: ['revenge', 'organized-crime', 'crime'] },
  { title: 'Andhadhun', year: 2018, type: 'movie', acceptable: ['dark-comedy', 'satire', 'psychological'] },
  { title: 'Kahaani', year: 2012, type: 'movie', acceptable: ['mystery', 'psychological', 'crime'] },
  { title: 'Queen', year: 2013, type: 'movie', acceptable: ['feel-good', 'healing'] },
  { title: 'Barfi!', year: 2012, type: 'movie', acceptable: ['whimsical', 'romantic', 'feel-good'] },
  { title: 'PK', year: 2014, type: 'movie', acceptable: ['satire', 'feel-good', 'absurd'] },
  // English (20)
  { title: 'Se7en', year: 1995, type: 'movie', acceptable: ['serial-killer', 'mystery', 'psychological'] },
  { title: 'The Silence of the Lambs', year: 1991, type: 'movie', acceptable: ['serial-killer', 'psychological'] },
  { title: 'Heat', year: 1995, type: 'movie', acceptable: ['heist', 'crime'] },
  { title: 'The Godfather', year: 1972, type: 'movie', acceptable: ['organized-crime', 'family-bonds'] },
  { title: 'The Shawshank Redemption', year: 1994, type: 'movie', acceptable: ['prison', 'inspiring', 'friendship'] },
  { title: 'Inception', year: 2010, type: 'movie', acceptable: ['mind-bending', 'dreamlike'] },
  { title: 'Interstellar', year: 2014, type: 'movie', acceptable: ['space', 'mind-blowing', 'tearjerker'] },
  { title: 'The Dark Knight', year: 2008, type: 'movie', acceptable: ['crime', 'psychological'] },
  { title: 'Prisoners', year: 2013, type: 'movie', acceptable: ['psychological', 'mystery', 'crime'] },
  { title: 'Mad Max: Fury Road', year: 2015, type: 'movie', acceptable: ['adrenaline', 'chaotic', 'post-apocalyptic'] },
  { title: 'Whiplash', year: 2014, type: 'movie', acceptable: ['obsession', 'psychological'] },
  { title: 'Joker', year: 2019, type: 'movie', acceptable: ['psychological', 'loneliness', 'crime'] },
  { title: 'Get Out', year: 2017, type: 'movie', acceptable: ['psychological', 'mystery', 'supernatural'] },
  { title: 'Rocky', year: 1976, type: 'movie', acceptable: ['sports', 'underdog', 'inspiring'] },
  { title: 'Titanic', year: 1997, type: 'movie', acceptable: ['love', 'romantic', 'tearjerker'] },
  { title: 'Back to the Future', year: 1985, type: 'movie', acceptable: ['time-travel', 'nostalgic', 'feel-good'] },
  { title: 'The Matrix', year: 1999, type: 'movie', acceptable: ['cyberpunk', 'mind-blowing', 'dystopian'] },
  { title: 'Arrival', year: 2016, type: 'movie', acceptable: ['mind-bending', 'mind-blowing', 'dreamlike'] },
  { title: 'Her', year: 2013, type: 'movie', acceptable: ['loneliness', 'romantic', 'dreamlike'] },
  { title: 'Knives Out', year: 2019, type: 'movie', acceptable: ['mystery', 'dark-comedy', 'satire'] },
  // Korean (8)
  { title: 'Parasite', year: 2019, type: 'movie', acceptable: ['satire', 'dark-comedy', 'psychological'] },
  { title: 'Oldboy', year: 2003, type: 'movie', acceptable: ['revenge', 'psychological', 'mystery'] },
  { title: 'Memories of Murder', year: 2003, type: 'movie', acceptable: ['serial-killer', 'mystery', 'crime'] },
  { title: 'Train to Busan', year: 2016, type: 'movie', acceptable: ['survival'] },
  { title: 'Squid Game', year: 2021, type: 'tv', acceptable: ['survival', 'dystopian', 'psychological'] },
  { title: 'Decision to Leave', year: 2022, type: 'movie', acceptable: ['obsession', 'mystery', 'romantic'] },
  { title: 'Burning', year: 2018, type: 'movie', acceptable: ['slow-burn', 'psychological', 'mystery'] },
  { title: 'The Handmaiden', year: 2016, type: 'movie', acceptable: ['sexy', 'psychological', 'revenge'] },
  // Japanese (8)
  { title: 'Spirited Away', year: 2001, type: 'movie', acceptable: ['whimsical', 'dreamlike', 'coming-of-age'] },
  { title: 'Your Name', year: 2016, type: 'movie', acceptable: ['romantic', 'dreamlike', 'time-travel'] },
  { title: 'Seven Samurai', year: 1954, type: 'movie', acceptable: ['epic', 'wild'] },
  { title: 'Grave of the Fireflies', year: 1988, type: 'movie', acceptable: ['tearjerker', 'bittersweet', 'heartbreak'] },
  { title: 'Ring', year: 1998, type: 'movie', acceptable: ['supernatural'] },
  { title: 'Tokyo Story', year: 1953, type: 'movie', acceptable: ['bittersweet', 'nostalgic', 'family-bonds'] },
  { title: 'Perfect Days', year: 2023, type: 'movie', acceptable: ['healing', 'slow-burn'] },
  { title: 'Godzilla Minus One', year: 2023, type: 'movie', acceptable: ['epic', 'survival', 'mythic'] },
  // European (12)
  { title: 'Amélie', year: 2001, type: 'movie', acceptable: ['whimsical', 'romantic', 'feel-good'] },
  { title: "Pan's Labyrinth", year: 2006, type: 'movie', acceptable: ['dreamlike', 'folk-horror', 'whimsical'] },
  { title: 'The Lives of Others', year: 2006, type: 'movie', acceptable: ['political', 'paranoia', 'psychological'] },
  { title: 'Caché', year: 2005, type: 'movie', acceptable: ['paranoia', 'psychological', 'mystery'] },
  { title: 'Ida', year: 2013, type: 'movie', acceptable: ['bittersweet', 'loneliness', 'slow-burn'] },
  { title: 'Life Is Beautiful', year: 1997, type: 'movie', acceptable: ['tearjerker', 'bittersweet', 'heartbreak'] },
  { title: 'Cinema Paradiso', year: 1988, type: 'movie', acceptable: ['nostalgic', 'bittersweet', 'heartbreak'] },
  { title: 'The Secret in Their Eyes', year: 2009, type: 'movie', acceptable: ['crime', 'mystery'] },
  { title: 'The Hunt', year: 2012, type: 'movie', acceptable: ['paranoia', 'psychological'] },
  { title: 'Victoria', year: 2015, type: 'movie', acceptable: ['chaotic', 'adrenaline'] },
  { title: 'The Intouchables', year: 2011, type: 'movie', acceptable: ['feel-good', 'friendship', 'inspiring'] },
  { title: 'Dark', year: 2017, type: 'tv', acceptable: ['time-travel', 'mind-bending', 'mystery'] },
];

function fold(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ');
}

async function main(): Promise<void> {
  const startedAll = Date.now();
  const config = loadConfig();
  if (!config.openCodeApiKey) {
    console.error('FAIL: OPENCODE_API_KEY is missing. Set it in ../.env and retry.');
    process.exitCode = 1;
    return;
  }
  if (!config.tmdbApiToken) {
    console.error('FAIL: TMDB_API_TOKEN is missing. Set it in ../.env and retry.');
    process.exitCode = 1;
    return;
  }

  const db = openDatabase(':memory:');
  const tmdb = createTmdbClient({ apiToken: config.tmdbApiToken, db });
  const reasoning = getReasoningProviderOptions(config);
  const batchStats: Array<{ titles: number; inputTokens?: number; outputTokens?: number; durationMs: number }> = [];
  const vibes = createVibesService({
    db,
    modelFactory: (sessionId) => createModel(config, sessionId),
    providerOptions: { ...reasoning, openai: { ...reasoning.openai, reasoningEffort: 'low' as const } },
    onBatchStats: (s) => batchStats.push(s),
    timeoutMs: 60_000,
  });

  const inputs: VibeTagInput[] = [];
  const inputByExpected = new Map<number, VibeTagInput>();
  const misses: string[] = [];

  for (const [index, expected] of EXPECTED.entries()) {
    try {
      const found = await tmdb.searchTitles(expected.title, { type: 'multi', limit: 20 });
      const exact = found.filter((t) => fold(t.title) === fold(expected.title) && t.type === expected.type);
      const fuzzy = found.filter(
        (t) =>
          t.type === expected.type &&
          (fold(t.title).startsWith(fold(expected.title)) || fold(expected.title).startsWith(fold(t.title))),
      );
      const pool = exact.length > 0 ? exact : fuzzy;
      const byYear = expected.year
        ? pool.filter((t) => t.year === String(expected.year))
        : [];
      const pick = byYear[0] ?? [...pool].sort((a, b) => b.votes - a.votes)[0];
      if (!pick) {
        misses.push(`${expected.title} (${expected.year ?? '?'}): NOT FOUND on TMDB`);
        console.log(`MISS ${expected.title}: not found`);
        continue;
      }
      const details = await tmdb.getTitleDetails(pick.type, pick.id);
      const input: VibeTagInput = {
        type: details.type,
        id: details.id,
        title: details.title,
        year: details.year,
        genres: details.genres,
        language: details.language,
        keywords: details.keywords,
        overview: details.overview,
      };
      inputs.push(input);
      inputByExpected.set(index, input);
    } catch (err) {
      misses.push(`${expected.title}: TMDB lookup failed (${err instanceof Error ? err.message : 'error'})`);
      console.log(`MISS ${expected.title}: lookup failed`);
    }
  }

  const tagged = await vibes.tagBatch(inputs);
  for (const s of batchStats) {
    console.log(
      `batch titles=${s.titles} in=${s.inputTokens ?? '?'} out=${s.outputTokens ?? '?'} ${s.durationMs}ms`,
    );
  }

  let hits = 0;
  EXPECTED.forEach((expected, index) => {
    const input = inputByExpected.get(index);
    if (!input) return;
    const tag = tagged.get(`${input.type}:${input.id}`);
    const got = tag?.lead ?? 'none';
    if (tag && expected.acceptable.includes(tag.lead) && tag.source === 'ai') {
      hits += 1;
      console.log(`HIT  ${expected.title} (${input.year ?? '?'}): ${got}`);
    } else {
      misses.push(
        `${expected.title} (${input.year ?? '?'}): expected one of [${expected.acceptable.join(', ')}], got ${got} (source=${tag?.source ?? 'none'})`,
      );
      console.log(`MISS ${expected.title} (${input.year ?? '?'}): got ${got} expected [${expected.acceptable.join(', ')}]`);
    }
  });

  const accuracy = EXPECTED.length > 0 ? hits / EXPECTED.length : 0;
  console.log(
    `\nAccuracy: ${hits}/${EXPECTED.length} = ${(accuracy * 100).toFixed(1)}% (target >= 85%) in ${Math.round((Date.now() - startedAll) / 1000)}s, ${batchStats.length} batches`,
  );
  if (misses.length > 0) {
    console.log('Misses:');
    for (const m of misses) console.log(`- ${m}`);
  }
  if (accuracy < 0.85) process.exitCode = 1;
  db.close();
}

await main();
