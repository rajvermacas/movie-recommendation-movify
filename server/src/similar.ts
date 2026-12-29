import { normalizeTitleText } from './home-helpers.ts';
import { moodFor } from './home-helpers.ts';
import type { MemoryStore } from './memory.ts';
import type { MediaType, TitleCard, TitleDetails, TmdbClient } from './tools/tmdb.ts';
import type { TitleVibes, VibeId } from './vibes.ts';
import { VIBE_GENRE_FALLBACK, VIBE_KEYWORD_TERMS, vibeRefKey } from './vibes.ts';

export type SimilarFocus = 'cast' | 'theme' | 'mood' | 'era' | 'director';

export type SimilarDeps = {
  tmdb: Pick<
    TmdbClient,
    | 'getTitleDetails'
    | 'getTitleRecommendations'
    | 'getTitleSimilar'
    | 'getPersonFilmography'
    | 'getPersonCreditCards'
    | 'searchTitles'
    | 'searchPeople'
    | 'searchKeywords'
    | 'discoverTitles'
    | 'verifyTitleById'
  >;
  memory: Pick<MemoryStore, 'list' | 'getExcludedSets'>;
  getCachedVibes?: (type: MediaType, id: number) => TitleVibes | null;
  seedCardsForVibe?: (vibe: VibeId) => TitleCard[];
  forYou?: (query: { view: 'galaxy' | 'vault'; limit?: number }, signal?: AbortSignal) => Promise<{
    picks: Array<{ id: number; type: MediaType; title: string; year: string | null; posterUrl: string | null; rating: number | null; votes: number; language: string | null; genreIds: number[]; because?: { title: string } | null }>;
  }>;
};

export type SimilarSeedRef = { type: MediaType; id: number };

export type SimilarPick = TitleCard & { why: string[]; axes: string[] };

export type SimilarResult = {
  seed: { type: MediaType; id: number; title: string; year: string | null } | null;
  resolvedBy?: string;
  picks: SimilarPick[];
  alreadyLoved: Array<{ type: MediaType; id: number; title: string; year: string | null; why: string[] }>;
  error?: string;
};

const CAST_BILLING_SCORE = [3.5, 1.5, 1];
const PERSON_ONLY_CAP = 2;
const THEME_CHECK_LIMIT = 60;
/** Keywords that describe the source or the tone, not what the story is about. */
const GENERIC_KEYWORD_RE =
  /^(based on|remake|sequel|prequel|spin off|woman director|independent film|aftercreditsstinger|duringcreditsstinger|beautiful landscapes|journey around the world|cult film|affectation|intense|awestruck|dramatic|tragedy|\d{4}s$|\d+th century)/i;

function fold(s: string): string {
  return normalizeTitleText(s);
}

function wordsOf(s: string): string[] {
  return fold(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && w !== 'the' && w !== 'and');
}

const EXCLUDED_TITLE_RE = /\b(making of|behind the scenes|documentary)\b/i;

function qualityOk(card: TitleCard): boolean {
  if (!card.posterUrl) return false;
  if (card.rating === null || card.rating < 6.8) return false;
  if (card.votes < 80 && !(card.rating >= 8 && card.votes >= 50)) return false;
  if (card.genreIds.includes(99) || card.genreIds.includes(10767)) return false; // documentary / talk
  if (EXCLUDED_TITLE_RE.test(card.title)) return false;
  return true;
}

async function resolveSeed(
  deps: SimilarDeps,
  input: { type?: MediaType; id?: number; title?: string },
  seedHint: SimilarSeedRef | undefined,
  userMessage: string | undefined,
  signal?: AbortSignal,
): Promise<{ card: TitleCard; details: TitleDetails | null; resolvedBy: string } | null> {
  const load = async (type: MediaType, id: number): Promise<TitleDetails | null> => {
    try {
      return await deps.tmdb.getTitleDetails(type, id, signal);
    } catch {
      return null;
    }
  };

  if (input.type && input.id) {
    const details = await load(input.type, input.id);
    if (details) return { card: details, details, resolvedBy: 'id' };
  } else if (input.title?.trim()) {
    const query = input.title.trim();
    // 1) Exact name (with the popular-favourite dominance rule).
    try {
      const results = await deps.tmdb.searchTitles(query, { type: 'multi', limit: 10, signal });
      const exact = results.filter((r) => fold(r.title) === fold(query));
      if (exact.length === 1) {
        const details = await load(exact[0]!.type, exact[0]!.id);
        if (details) return { card: details, details, resolvedBy: 'exact title' };
      }
      if (exact.length > 1) {
        const byVotes = [...exact].sort((a, b) => b.votes - a.votes);
        const top = byVotes[0]!;
        const next = byVotes[1]!;
        if (top.votes >= 500 && top.votes >= 10 * next.votes) {
          const details = await load(top.type, top.id);
          if (details) return { card: details, details, resolvedBy: 'exact popular title' };
        }
      }
      // 2) Fuzzy word overlap ("The Legends Fall" -> "Legends of the Fall").
      const qWords = wordsOf(query);
      const fuzzy = results
        .filter((r) => {
          const tw = new Set(wordsOf(r.title));
          return qWords.length > 0 && qWords.every((w) => tw.has(w));
        })
        .sort((a, b) => b.votes - a.votes);
      if (fuzzy[0]) {
        const details = await load(fuzzy[0].type, fuzzy[0].id);
        if (details) return { card: details, details, resolvedBy: 'fuzzy title words' };
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }
    // 3) Person + title words ("by Brad Peter, I think The Legends Fall"):
    // resolve the person, then find the title among their credits.
    const personName = extractPersonName(userMessage, query);
    if (personName) {
      try {
        const people = await deps.tmdb.searchPeople(personName, { limit: 10, signal });
        const firstToken = fold(personName).split(' ')[0];
        const person =
          people.find((p) => fold(p.name) === fold(personName)) ??
          [...people].filter((p) => fold(p.name).split(' ')[0] === firstToken).sort((a, b) => b.popularity - a.popularity)[0];
        if (person) {
          const film = await deps.tmdb.getPersonFilmography(person.id, signal);
          const qWords = wordsOf(query);
          const hit = [...film.credits]
            .filter((c) => qWords.every((w) => new Set(wordsOf(c.title)).has(w)))
            .sort((a, b) => b.votes - a.votes)[0];
          if (hit) {
            const details = await load(hit.type, hit.id);
            if (details) return { card: details, details, resolvedBy: `person ${film.name} + title words` };
          }
        }
      } catch (err) {
        if (signal?.aborted) throw err;
      }
    }
  }

  if (seedHint) {
    const details = await load(seedHint.type, seedHint.id);
    if (details) return { card: details, details, resolvedBy: 'open/last discussed title' };
  }
  return null;
}

/** Best-effort extraction of a person name from the user message ("by Brad Peter"). */
function extractPersonName(message: string | undefined, titleQuery: string): string | null {
  if (!message) return null;
  const byMatch = /\bby\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})/.exec(message);
  if (byMatch) return byMatch[1]!;
  // Capitalized multiword sequences in the message that are not part of the title query.
  const titleWords = new Set(wordsOf(titleQuery));
  const seqs = message.match(/[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+/g) ?? [];
  for (const seq of seqs) {
    if (!wordsOf(seq).every((w) => titleWords.has(w))) return seq;
  }
  return null;
}

type Axis = 'cast' | 'director' | 'theme' | 'vibe' | 'mood' | 'era' | 'genre' | 'taste' | 'corec';

type Candidate = {
  card: TitleCard;
  axes: Set<Axis>;
  why: string[];
  score: number;
};

const GENRE_OR_ERA_AXES = new Set<Axis>(['genre', 'era', 'mood']);

export async function findSimilarTitles(
  deps: SimilarDeps,
  input: {
    type?: MediaType;
    id?: number;
    title?: string;
    focus?: SimilarFocus;
    limit?: number;
    seedHint?: SimilarSeedRef;
    userMessage?: string;
    signal?: AbortSignal;
  },
): Promise<SimilarResult> {
  const signal = input.signal;
  const limit = Math.min(12, Math.max(1, input.limit ?? 8));
  const resolved = await resolveSeed(deps, input, input.seedHint, input.userMessage, signal).catch(() => null);
  if (!resolved) {
    return { seed: null, picks: [], alreadyLoved: [], error: 'Could not identify the title to compare with. Ask which title they mean.' };
  }
  const seed = resolved.card;
  const seedRef = `${seed.type}:${seed.id}`;
  const details = resolved.details;
  const seedVibes = deps.getCachedVibes?.(seed.type, seed.id) ?? null;
  const seedMood = moodFor(seed.genreIds);
  const seedCast = details?.cast.slice(0, 3) ?? [];
  const seedDirectors = details?.directors.slice(0, 2) ?? [];

  const excluded = deps.memory.getExcludedSets();
  const excludedRefs = new Set<string>([...excluded.seenRefs, ...excluded.notForMeRefs, ...excluded.lovedRefs]);
  const excludedNames = new Set<string>([...excluded.seenNames, ...excluded.notForMeNames, ...excluded.lovedNames]);

  const pool = new Map<string, Candidate>();
  const add = (card: TitleCard, axis: Axis, why: string, score: number) => {
    const ref = `${card.type}:${card.id}`;
    if (ref === seedRef || excludedRefs.has(ref) || excludedNames.has(fold(card.title))) return;
    if (!qualityOk(card)) return;
    let cand = pool.get(ref);
    if (!cand) {
      cand = { card, axes: new Set(), why: [], score: 0 };
      pool.set(ref, cand);
    }
    if (cand.card.genreIds.length === 0 && card.genreIds.length > 0) cand.card = card;
    cand.axes.add(axis);
    // The same reason can arrive from several sources; it counts once.
    if (cand.why.includes(why)) return;
    cand.why.push(why);
    cand.score += score;
  };

  const focusBoost = (axis: Axis): number => {
    switch (input.focus) {
      case 'cast':
        return axis === 'cast' ? 1.8 : 1;
      case 'director':
        return axis === 'director' ? 2 : 1;
      case 'theme':
        return axis === 'theme' ? 1.8 : 1;
      case 'mood':
        return axis === 'vibe' || axis === 'mood' ? 1.6 : 1;
      case 'era':
        return axis === 'era' ? 2 : 1;
      default:
        return 1;
    }
  };
  const addBoosted = (card: TitleCard, axis: Axis, why: string, score: number) =>
    add(card, axis, why, score * focusBoost(axis));

  // Gather sources in parallel; a failing source is simply skipped.
  const jobs: Array<Promise<void>> = [];

  jobs.push(
    (async () => {
      try {
        const recs = await deps.tmdb.getTitleRecommendations(seed.type, seed.id, 1, signal);
        recs.forEach((c, i) => addBoosted(c, 'corec', `recommended alongside ${seed.title}`, Math.max(0.6, 3 - i * 0.25)));
      } catch { /* skip source */ }
    })(),
  );
  jobs.push(
    (async () => {
      try {
        const sims = await deps.tmdb.getTitleSimilar(seed.type, seed.id, signal);
        sims.forEach((c, i) => addBoosted(c, 'corec', `similar to ${seed.title}`, Math.max(0.4, 2 - i * 0.2)));
      } catch { /* skip source */ }
    })(),
  );
  for (const [billing, person] of seedCast.entries()) {
    const castScore = CAST_BILLING_SCORE[billing] ?? 1;
    jobs.push(
      (async () => {
        try {
          const film = await deps.tmdb.getPersonFilmography(person.id, signal);
          for (const credit of film.credits) {
            const card: TitleCard = {
              id: credit.id, type: credit.type, title: credit.title, year: credit.year,
              overview: '', posterUrl: credit.posterUrl, backdropUrl: null,
              rating: credit.rating, votes: credit.votes, language: null, genreIds: [],
            };
            addBoosted(card, 'cast', `${person.name} also stars in it`, castScore);
          }
          // Filmography is capped at the person's 24 biggest credits; widen
          // recall with a people+genre discover (e.g. mid-popularity dramas).
          try {
            for (const page of [1, 2, 3]) {
              const byPerson = await deps.tmdb.discoverTitles({
                type: seed.type,
                withPeople: String(person.id),
                ...(seed.genreIds.length > 0 ? { withGenres: seed.genreIds.join('|') } : {}),
                sortBy: 'popularity.desc',
                limit: 20,
                page,
              }, signal);
              for (const card of byPerson) {
                addBoosted(card, 'cast', `${person.name} also stars in it`, castScore);
              }
            }
          } catch { /* skip widening source */ }
        } catch { /* skip source */ }
      })(),
    );
  }
  for (const director of seedDirectors) {
    jobs.push(
      (async () => {
        try {
          const credits = await deps.tmdb.getPersonCreditCards(director.id, signal);
          for (const card of credits.directingCredits) {
            addBoosted(card, 'director', `also directed by ${director.name}`, 4);
          }
        } catch { /* skip source */ }
      })(),
    );
  }
  const seedKeywords = (details?.keywords ?? []).filter((k) => !GENERIC_KEYWORD_RE.test(k));
  if (seedKeywords.length > 0) {
    jobs.push(
      (async () => {
        try {
          const keywordIds: Array<{ id: number; name: string }> = [];
          for (const term of seedKeywords.slice(0, 6)) {
            try {
              const found = await deps.tmdb.searchKeywords(term, signal);
              const hit = found.find((k) => fold(k.name) === fold(term)) ?? found[0];
              if (hit && !keywordIds.some((k) => k.id === hit.id)) keywordIds.push(hit);
            } catch { /* skip term */ }
          }
          if (keywordIds.length === 0) return;
          for (const type of ['movie', 'tv'] as const) {
            try {
              const pages = type === seed.type ? [1, 2, 3] : [1];
              for (const page of pages) {
              const found = await deps.tmdb.discoverTitles({
                type,
                withKeywords: keywordIds.map((k) => k.id).join('|'),
                sortBy: 'popularity.desc',
                limit: 20,
                page,
              }, signal);
              for (const card of found) {
                addBoosted(card, 'theme', 'similar themes', 1);
              }
              }
            } catch { /* skip type */ }
          }
        } catch { /* skip source */ }
      })(),
    );
  }
  if (seedVibes) {
    jobs.push(
      (async () => {
        try {
          const vibeCards = deps.seedCardsForVibe?.(seedVibes.lead) ?? [];
          for (const card of vibeCards.slice(0, 30)) {
            addBoosted(card, 'vibe', `same lead vibe: ${seedVibes.lead}`, 3);
          }
          for (const sup of seedVibes.supporting) {
            const extra = deps.seedCardsForVibe?.(sup.id) ?? [];
            for (const card of extra.slice(0, 15)) {
              addBoosted(card, 'vibe', `shares the ${sup.id} vibe`, 1.5);
            }
          }
        } catch { /* skip source */ }
      })(),
    );
  }
  const forYouFn = deps.forYou;
  if (forYouFn) {
    jobs.push(
      (async () => {
        try {
          const fy = await forYouFn({ view: 'galaxy', limit: 12 }, signal);
          for (const pick of fy.picks) {
            const card: TitleCard = {
              id: pick.id, type: pick.type, title: pick.title, year: pick.year, overview: '',
              posterUrl: pick.posterUrl, backdropUrl: null, rating: pick.rating, votes: pick.votes,
              language: pick.language, genreIds: pick.genreIds,
            };
            addBoosted(card, 'taste', pick.because ? `because you loved ${pick.because.title}` : 'picked for your taste', 1.5);
          }
        } catch { /* skip source */ }
      })(),
    );
  }
  await Promise.allSettled(jobs);

  // Genre / era / mood closeness for every candidate (weak axes).
  for (const cand of pool.values()) {
    const sharedGenres = cand.card.genreIds.filter((g) => seed.genreIds.includes(g));
    if (sharedGenres.length > 0) {
      cand.axes.add('genre');
      cand.score += sharedGenres.length * 0.3 * focusBoost('genre');
    }
    if (moodFor(cand.card.genreIds) === seedMood) {
      cand.axes.add('mood');
      cand.score += 0.7 * focusBoost('mood');
    }
    const yearDiff = cand.card.year && seed.year ? Math.abs(Number(cand.card.year) - Number(seed.year)) : null;
    if (yearDiff !== null && yearDiff <= 10) {
      cand.axes.add('era');
      cand.score += (yearDiff <= 2 ? 1.2 : yearDiff <= 5 ? 0.6 : 0.3) * focusBoost('era');
    }
    if (seed.language && cand.card.language === seed.language) cand.score += seed.language === 'en' ? 0.5 : 3;
    if (cand.card.type !== seed.type) cand.score -= 1;
  }

  // How many real themes does each strong candidate share with the seed? A
  // shared actor alone says little; the same actor in the same kind of story
  // is the best match.
  if (seedKeywords.length > 0) {
    const seedThemes = new Set(seedKeywords.map(fold));
    const toCheck = [...pool.values()].sort((a, b) => b.score - a.score).slice(0, THEME_CHECK_LIMIT);
    const leadCast = seedCast[0] ? `${seedCast[0].name} also stars in it` : null;
    for (const cand of pool.values()) {
      if (leadCast && cand.why.includes(leadCast) && !toCheck.includes(cand)) toCheck.push(cand);
    }
    let next = 0;
    const worker = async () => {
      while (next < toCheck.length && !signal?.aborted) {
        const cand = toCheck[next++]!;
        try {
          const d = await deps.tmdb.getTitleDetails(cand.card.type, cand.card.id, signal);
          const shared = d.keywords.filter((k) => seedThemes.has(fold(k)));

          if (shared.length === 0) continue;
          cand.axes.add('theme');
          cand.score += Math.min(6, shared.length * 1.5) * focusBoost('theme');
          cand.why = cand.why.filter((w) => w !== 'similar themes');
          cand.why.unshift(`shares themes: ${shared.slice(0, 3).join(', ')}`);
          if (cand.axes.has('cast') || cand.axes.has('director')) cand.score += 1 + shared.length;
        } catch { /* keep existing score */ }
      }
    };
    await Promise.all(Array.from({ length: 10 }, worker));
  }

  const ranked = [...pool.values()].sort((a, b) => b.score - a.score);
  // Same person, unrelated story: allowed, but only a couple of them.
  const isPersonOnly = (c: Candidate) =>
    input.focus !== 'cast' && input.focus !== 'director' &&
    (c.axes.has('cast') || c.axes.has('director')) &&
    !c.axes.has('theme') && !c.axes.has('vibe') && !c.axes.has('corec');
  const isGenreEraOnly = (c: Candidate) => [...c.axes].every((a) => GENRE_OR_ERA_AXES.has(a));
  // Someone who asks for films like a Hindi one mostly wants Hindi ones.
  const isForeign = (c: Candidate) =>
    seed.language !== null && seed.language !== 'en' && c.card.language !== null && c.card.language !== seed.language;
  const foreignCap = Math.floor(limit / 4);
  const picks: Candidate[] = [];
  const pickedRefs = new Set<string>();
  const take = (c: Candidate) => {
    picks.push(c);
    pickedRefs.add(`${c.card.type}:${c.card.id}`);
  };
  // 1) best cast/director pick, 2) best theme pick, 3) fill by score.
  const castPick = ranked.find((c) => c.axes.has('cast') || c.axes.has('director'));
  if (castPick && picks.length < limit) take(castPick);
  const themePick = ranked.find((c) => !pickedRefs.has(`${c.card.type}:${c.card.id}`) && c.axes.has('theme'));
  if (themePick && picks.length < limit) take(themePick);
  const genreEraCap = Math.ceil(limit / 2);
  let genreEraOnlyCount = picks.filter(isGenreEraOnly).length;
  for (const c of ranked) {
    if (picks.length >= limit) break;
    if (pickedRefs.has(`${c.card.type}:${c.card.id}`)) continue;
    if (isGenreEraOnly(c) && genreEraOnlyCount >= genreEraCap) continue;
    if (isPersonOnly(c) && picks.filter(isPersonOnly).length >= PERSON_ONLY_CAP) continue;
    if (isForeign(c) && picks.filter(isForeign).length >= foreignCap) continue;
    take(c);
    if (isGenreEraOnly(c)) genreEraOnlyCount += 1;
  }
  for (const c of ranked) {
    if (picks.length >= limit) break;
    if (pickedRefs.has(`${c.card.type}:${c.card.id}`) || isForeign(c)) continue;
    take(c);
  }

  // alreadyLoved: up to 3 loved titles close to the seed.
  const alreadyLoved: SimilarResult['alreadyLoved'] = [];
  try {
    const lovedEntries = deps.memory.list('loved').filter((e) => e.titleRef && e.titleRef !== seedRef);
    const scored: Array<{ ref: string; type: MediaType; id: number; title: string; year: string | null; why: string[]; score: number }> = [];
    const seenLoved = new Set<string>();
    const lovedCache = new Map<string, TitleDetails>();
    const queue = [...new Set(lovedEntries.map((e) => e.titleRef!))];
    const loadLoved = async () => {
      for (let ref = queue.shift(); ref && !signal?.aborted; ref = queue.shift()) {
        const [type, id] = ref.split(':') as [MediaType, string];
        try { lovedCache.set(ref, await deps.tmdb.getTitleDetails(type, Number(id), signal)); } catch { /* skipped */ }
      }
    };
    await Promise.all(Array.from({ length: 10 }, loadLoved));
    for (const entry of lovedEntries) {
      const parsed = /^((movie|tv):(\d+))$/.exec(entry.titleRef ?? '');
      if (!parsed || seenLoved.has(parsed[1]!)) continue;
      seenLoved.add(parsed[1]!);
      const type = parsed[2] as MediaType;
      const id = Number(parsed[3]);
      const lovedDetails = lovedCache.get(parsed[1]!) ?? null;
      const why: string[] = [];
      let score = 0;
      const sharedGenres = (lovedDetails?.genreIds ?? []).filter((g) => seed.genreIds.includes(g));
      if (sharedGenres.length > 0) { score += sharedGenres.length * 0.5; why.push(`shares genres with ${seed.title}`); }
      if (details && lovedDetails) {
        const sharedCast = lovedDetails.cast.filter((c) => seedCast.some((s) => s.id === c.id));
        for (const c of sharedCast.slice(0, 1)) { score += 3; why.push(`${c.name} is in both`); }
        if (lovedDetails.directors.some((d) => seedDirectors.some((s) => s.id === d.id))) {
          score += 3;
          why.push(`same director as ${seed.title}`);
        }
        const sharedKw = lovedDetails.keywords.filter((k) => seedKeywords.some((sk) => fold(sk) === fold(k)));
        if (sharedKw.length > 0) { score += sharedKw.length; why.push(`shares themes: ${sharedKw.slice(0, 2).join(', ')}`); }
      }
      const lovedVibes = deps.getCachedVibes?.(type, id) ?? null;
      if (lovedVibes && seedVibes) {
        if (lovedVibes.lead === seedVibes.lead) { score += 3; why.push(`same feeling: ${seedVibes.lead}`); }
        else if (lovedVibes.supporting.some((s) => s.id === seedVibes.lead && s.strength >= 0.5) || seedVibes.supporting.some((s) => s.id === lovedVibes.lead && s.strength >= 0.5)) {
          score += 1.5;
          why.push(`similar feeling (${lovedVibes.lead})`);
        }
      }
      if (score > 0) {
        scored.push({
          ref: parsed[1]!, type, id,
          title: lovedDetails?.title ?? entry.value,
          year: lovedDetails?.year ?? null,
          why: why.slice(0, 3),
          score,
        });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    for (const s of scored.slice(0, 3)) {
      alreadyLoved.push({ type: s.type, id: s.id, title: s.title, year: s.year, why: s.why });
    }
  } catch { /* alreadyLoved is best-effort */ }

  return {
    seed: { type: seed.type, id: seed.id, title: seed.title, year: seed.year },
    resolvedBy: resolved.resolvedBy,
    picks: picks.map((c) => ({
      ...c.card,
      overview: '',
      why: c.why.slice(0, 3),
      axes: [...c.axes],
    })),
    alreadyLoved,
  };
}
