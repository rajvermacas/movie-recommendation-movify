import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VIBES, VIBE_KEYWORD_TERMS, isVibeId } from './vibes.ts';
import type { TitleVibes, VibeId, VibeTagger } from './vibes.ts';
import type { MediaType, TitleCard, TmdbKeyword } from './tools/tmdb.ts';

/**
 * Vibe category helpers for the home feed: keyword resolution, catalogue
 * example resolution, deadline-bounded tagging/confirmation of candidates,
 * and the committed vibe seed (data-seed/vibes.json) loaded into memory.
 */

export type VibeBucket = {
  key: string;
  language: string;
  type: MediaType;
  section: 'galaxy' | 'vault';
  items: TitleCard[];
};

export type VibeTaggingInput = {
  getCachedVibes?: (type: MediaType, id: number) => TitleVibes | null;
  tagVibes?: VibeTagger;
  searchKeywords?: (query: string, signal?: AbortSignal) => Promise<readonly TmdbKeyword[]>;
  searchTitles?: (query: string, signal?: AbortSignal) => Promise<readonly TitleCard[]>;
  suggestVibeTitles?: (vibe: VibeId, signal?: AbortSignal) => Promise<readonly TitleCard[]>;
};

function foldName(s: string): string {
  return s.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
}

export async function resolveVibeKeywords(
  vibe: VibeId | null | undefined,
  searchKeywords: VibeTaggingInput['searchKeywords'],
  signal?: AbortSignal,
): Promise<string | undefined> {
  if (!vibe || !searchKeywords) return undefined;
  const terms = VIBE_KEYWORD_TERMS[vibe] ?? [];
  const settledTerms = await Promise.allSettled(terms.map((term) => searchKeywords(term, signal)));
  const ids: number[] = [];
  terms.forEach((term, i) => {
    const result = settledTerms[i];
    if (result?.status !== 'fulfilled') return;
    const hit = result.value.find((k) => foldName(k.name) === foldName(term));
    if (hit && !ids.includes(hit.id)) ids.push(hit.id);
  });
  return ids.length > 0 ? ids.join('|') : undefined;
}

/** Resolve a vibe's catalogue example titles against TMDB (exact name, most votes). */
export async function resolveVibeExampleCards(
  input: VibeTaggingInput,
  vibe: VibeId,
  signal?: AbortSignal,
): Promise<TitleCard[]> {
  if (!input.searchTitles) return [];
  const entry = VIBES.find((v) => v.id === vibe);
  if (!entry) return [];
  const cards: TitleCard[] = [];
  const seenRefs = new Set<string>();
  for (const exampleTitle of entry.examples) {
    try {
      const results = await input.searchTitles(exampleTitle, signal);
      const exact = results
        .filter((c) => foldName(c.title) === foldName(exampleTitle))
        .sort((a, b) => b.votes - a.votes);
      const pick = exact[0];
      if (pick && !seenRefs.has(`${pick.type}:${pick.id}`)) {
        seenRefs.add(`${pick.type}:${pick.id}`);
        cards.push(pick);
      }
    } catch {
      // Skip this example; other candidates still apply.
    }
  }
  return cards;
}

/**
 * Tag cards with an overall deadline: cached tags are used immediately and
 * only untagged cards are sent to the tagger; if tagging runs past the
 * deadline the caller proceeds with what is already confirmed while tagging
 * continues in the background (shared in-flight in the vibes service), so
 * the next call has more.
 */
export async function tagCardsWithDeadline(
  input: VibeTaggingInput,
  cards: readonly TitleCard[],
  deadline: number,
): Promise<Map<string, TitleVibes>> {
  const out = new Map<string, TitleVibes>();
  const missing: TitleCard[] = [];
  for (const card of cards) {
    const cached = input.getCachedVibes?.(card.type, card.id);
    if (cached) out.set(`${card.type}:${card.id}`, cached);
    else missing.push(card);
  }
  if (!input.tagVibes || missing.length === 0) return out;
  const remaining = deadline - Date.now();
  if (remaining <= 0) return out;
  const tagging = input.tagVibes(missing, undefined);
  tagging.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('vibe tagging deadline')), remaining);
  });
  try {
    const tags = await Promise.race([tagging, timeout]);
    for (const [ref, tag] of tags) out.set(ref, tag);
  } catch {
    // Deadline or failure: cached tags only; tagging continues in background.
  } finally {
    if (timer) clearTimeout(timer);
  }
  return out;
}

export function vibeTagMatches(tag: TitleVibes | null | undefined, vibe: VibeId): boolean {
  return tag != null && (tag.lead === vibe || tag.supporting.some((s) => s.id === vibe && s.strength >= 0.5));
}

/**
 * Confirm candidates for a vibe category inside discover buckets: catalogue
 * examples and AI suggestions join their buckets, up to 80 round-robin
 * candidates are tagged (deadline-bounded), and buckets are filtered to
 * confirmed titles only. Returns the confirmed tag map for selection.
 */
export async function applyVibeConfirmation(
  input: VibeTaggingInput,
  buckets: VibeBucket[],
  vibe: VibeId,
  view: 'galaxy' | 'vault',
  deadline: number,
  signal?: AbortSignal,
): Promise<Map<string, TitleVibes>> {
  const sectionBuckets = buckets.filter((b) => b.section === view);
  const collectCandidates = () => {
    const collected: TitleCard[] = [];
    const refs = new Set<string>();
    const pointers = new Map<VibeBucket, number>(sectionBuckets.map((b) => [b, 0]));
    let progressed = true;
    while (progressed && collected.length < 80) {
      progressed = false;
      for (const bucket of sectionBuckets) {
        const idx = pointers.get(bucket) ?? 0;
        if (idx >= bucket.items.length) continue;
        pointers.set(bucket, idx + 1);
        progressed = true;
        const card = bucket.items[idx]!;
        const ref = `${card.type}:${card.id}`;
        if (!refs.has(ref)) {
          refs.add(ref);
          collected.push(card);
          if (collected.length >= 80) break;
        }
      }
    }
    return collected;
  };
  const filterBuckets = (tags: Map<string, TitleVibes>) => {
    for (const bucket of buckets) {
      if (bucket.section === view) {
        bucket.items = bucket.items.filter((card) =>
          vibeTagMatches(tags.get(`${card.type}:${card.id}`), vibe),
        );
      }
    }
  };

  // Fast path: any seed/cached confirmed titles already in the buckets mean
  // this request must not wait for AI at all. Answer from cache now and tag
  // the rest in the background for the next call.
  let candidates = collectCandidates();
  const cachedTags = new Map<string, TitleVibes>();
  for (const card of candidates) {
    const tag = input.getCachedVibes?.(card.type, card.id);
    if (tag) cachedTags.set(`${card.type}:${card.id}`, tag);
  }
  const cachedConfirmed = [...cachedTags.values()].filter((tag) => vibeTagMatches(tag, vibe)).length;
  if (cachedConfirmed > 0) {
    if (input.tagVibes) {
      const missing = candidates.filter((c) => !cachedTags.has(`${c.type}:${c.id}`));
      if (missing.length > 0) void input.tagVibes(missing, undefined).catch(() => {});
    }
    filterBuckets(cachedTags);
    return cachedTags;
  }

  // Slow path (nothing cached yet): examples + suggestions join the buckets,
  // then deadline-bounded tagging confirms what it can in time.
  const exampleCards = await resolveVibeExampleCards(input, vibe, signal);
  let suggestedCards: readonly TitleCard[] = [];
  if (input.suggestVibeTitles && Date.now() < deadline) {
    try {
      const remaining = deadline - Date.now();
      const suggestPromise = input.suggestVibeTitles(vibe, undefined);
      suggestPromise.catch(() => {});
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('vibe suggestions deadline')), remaining);
      });
      try {
        suggestedCards = await Promise.race([suggestPromise, timeout]);
      } catch {
        suggestedCards = [];
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch {
      suggestedCards = [];
    }
  }
  for (const card of [...exampleCards, ...suggestedCards]) {
    const lang = card.language ?? 'en';
    const target =
      sectionBuckets.find((b) => b.language === lang && b.type === card.type) ??
      sectionBuckets.find((b) => b.type === card.type);
    if (target && !target.items.some((i) => i.type === card.type && i.id === card.id)) {
      target.items.unshift(card);
    }
  }
  candidates = collectCandidates();
  const tags = await tagCardsWithDeadline(input, candidates, deadline);
  filterBuckets(tags);
  return tags;
}

// ── Committed seed (data-seed/vibes.json) ────────────────────────────────────

export type VibeSeedEntry = {
  type: MediaType;
  id: number;
  title: string;
  year: string | null;
  language: string | null;
  genreIds: number[];
  genres: string[];
  posterPath: string | null;
  rating: number | null;
  votes: number;
  lead: VibeId;
  supporting: Array<{ id: VibeId; strength: number }>;
  mood: TitleVibes['mood'];
};

export type VibeSeed = {
  version: number;
  promptVersion: string;
  entries: VibeSeedEntry[];
  byRef: Map<string, VibeSeedEntry>;
};

const EMPTY_SEED: VibeSeed = { version: 0, promptVersion: '', entries: [], byRef: new Map() };

export function loadVibeSeedFrom(path: string): VibeSeed {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown; promptVersion?: unknown; entries?: unknown };
    if (!Array.isArray(parsed.entries)) return EMPTY_SEED;
    const entries: VibeSeedEntry[] = [];
    const byRef = new Map<string, VibeSeedEntry>();
    for (const raw of parsed.entries as Array<Record<string, unknown>>) {
      if (!raw || typeof raw !== 'object') continue;
      const type = raw.type === 'movie' || raw.type === 'tv' ? raw.type : null;
      const id = typeof raw.id === 'number' && Number.isInteger(raw.id) && raw.id > 0 ? raw.id : null;
      const lead = typeof raw.lead === 'string' && isVibeId(raw.lead) ? raw.lead : null;
      if (!type || !id || !lead || typeof raw.title !== 'string') continue;
      const entry: VibeSeedEntry = {
        type,
        id,
        title: raw.title,
        year: typeof raw.year === 'string' ? raw.year : null,
        language: typeof raw.language === 'string' ? raw.language : null,
        genreIds: Array.isArray(raw.genreIds) ? raw.genreIds.filter((g): g is number => typeof g === 'number') : [],
        genres: Array.isArray(raw.genres) ? raw.genres.filter((g): g is string => typeof g === 'string') : [],
        posterPath: typeof raw.posterPath === 'string' ? raw.posterPath : null,
        rating: typeof raw.rating === 'number' ? raw.rating : null,
        votes: typeof raw.votes === 'number' ? raw.votes : 0,
        lead,
        supporting: Array.isArray(raw.supporting)
          ? (raw.supporting as Array<{ id: unknown; strength: unknown }>)
              .filter((s) => s && typeof s.id === 'string' && isVibeId(s.id as string) && typeof s.strength === 'number')
              .map((s) => ({ id: s.id as VibeId, strength: Math.min(1, Math.max(0, s.strength as number)) }))
          : [],
        mood: {
          brightness: 0.5, warmth: 0.5, tension: 0.5, energy: 0.5, wonder: 0.5,
          ...((raw.mood as Record<string, unknown> | undefined) ?? {}),
        } as TitleVibes['mood'],
      };
      entries.push(entry);
      byRef.set(`${entry.type}:${entry.id}`, entry);
    }
    return {
      version: typeof parsed.version === 'number' ? parsed.version : 0,
      promptVersion: typeof parsed.promptVersion === 'string' ? parsed.promptVersion : '',
      entries,
      byRef,
    };
  } catch {
    return EMPTY_SEED;
  }
}

let cachedSeed: VibeSeed | undefined;

export function loadVibeSeed(): VibeSeed {
  if (cachedSeed) return cachedSeed;
  const path = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'data-seed', 'vibes.json');
  cachedSeed = existsSync(path) ? loadVibeSeedFrom(path) : EMPTY_SEED;
  return cachedSeed;
}

export function seedTag(seed: VibeSeed, type: MediaType, id: number): TitleVibes | null {
  const entry = seed.byRef.get(`${type}:${id}`);
  if (!entry) return null;
  return { lead: entry.lead, supporting: entry.supporting, mood: entry.mood, source: 'ai' };
}

export function seedEntryToCard(entry: VibeSeedEntry): TitleCard {
  return {
    id: entry.id,
    type: entry.type,
    title: entry.title,
    year: entry.year,
    overview: '',
    posterUrl: entry.posterPath
      ? `https://image.tmdb.org/t/p/w500${entry.posterPath.startsWith('/') ? entry.posterPath : `/${entry.posterPath}`}`
      : null,
    backdropUrl: null,
    rating: entry.rating,
    votes: entry.votes,
    language: entry.language,
    genreIds: entry.genreIds,
  };
}

/** Group seed cards into home-style buckets for one section. */
export function seedBuckets(cards: readonly TitleCard[], section: 'galaxy' | 'vault'): VibeBucket[] {
  const byKey = new Map<string, VibeBucket>();
  for (const card of cards) {
    const language = card.language ?? 'en';
    const key = `${section}:${language}:${card.type}`;
    let bucket = byKey.get(key);
    if (!bucket) {
      bucket = { key, language, type: card.type, section, items: [] };
      byKey.set(key, bucket);
    }
    bucket.items.push(card);
  }
  return [...byKey.values()];
}

/** Seed titles confirmed for a vibe, lead matches first, then strength, then votes. */
export function seedCardsForVibe(seed: VibeSeed, vibe: VibeId): TitleCard[] {
  const fit = (e: VibeSeedEntry): number => {
    if (e.lead === vibe) return 2;
    const s = e.supporting.find((x) => x.id === vibe);
    return s && s.strength >= 0.5 ? 1 : 0;
  };
  const strength = (e: VibeSeedEntry) =>
    e.lead === vibe ? 1 : (e.supporting.find((x) => x.id === vibe)?.strength ?? 0);
  return seed.entries
    .filter((e) => fit(e) > 0)
    .sort((a, b) => fit(b) - fit(a) || strength(b) - strength(a) || b.votes - a.votes)
    .map(seedEntryToCard);
}
