export type MediaType = 'movie' | 'tv';

export type MoodName = 'daylight' | 'dark' | 'wild' | 'dreamy' | 'mind' | 'warm';

export type TitleCard = {
  id: number;
  type: MediaType;
  title: string;
  year: string | null;
  overview: string;
  posterUrl: string | null;
  backdropUrl: string | null;
  rating: number | null;
  votes: number;
  language: string | null;
  genreIds: number[];
};

export type HomeTitle = TitleCard & {
  mood: MoodName;
  ignored: number | null;
};

export type HomeResponse = {
  galaxy: HomeTitle[];
  vault: HomeTitle[];
  personalised: boolean;
};

export type FreshResponse = {
  titles: HomeTitle[];
  personalised: boolean;
  recycled: boolean;
};

export type RatingScore = {
  source: 'imdb' | 'rt' | 'rt_audience' | 'metacritic' | 'letterboxd';
  label: string;
  value: number;
  scale: '/10' | '%' | '/100' | '/5';
  display: string;
  votes?: number;
};

export type RatingsResult = {
  provider: 'mdblist' | 'omdb';
  imdbId: string | null;
  scores: RatingScore[];
};

export type CastMember = {
  id: number;
  name: string;
  character: string;
  profileUrl: string | null;
};

export type CrewMember = {
  id: number;
  name: string;
  job: string;
  department: string;
  profileUrl: string | null;
};

export type WatchProvidersIN = {
  link: string | null;
  flatrate: string[];
  rent: string[];
  buy: string[];
};

export type TitleDetailsResponse = TitleCard & {
  imdbId: string | null;
  runtimeMinutes: number | null;
  seasons: number | null;
  genres: string[];
  cast: CastMember[];
  directors: CrewMember[];
  watchProvidersIN: WatchProvidersIN;
  synopsis?: string | null;
  mood?: MoodName;
  ratings?: RatingsResult | null;
  externalRatings?: RatingsResult | null;
  ratingsError?: string;
};

export type SynopsisResponse = {
  synopsis: string;
  source: 'ai' | 'fallback';
};

export type PersonCredit = {
  id: number;
  type: MediaType;
  title: string;
  year: string | null;
  role: string;
  posterUrl: string | null;
  rating: number | null;
  votes: number;
};

export type PersonDetails = {
  id: number;
  name: string;
  biography: string;
  knownForDepartment: string | null;
  birthday: string | null;
  profileUrl: string | null;
  credits: PersonCredit[];
};

export type TasteKind =
  | 'like'
  | 'dislike'
  | 'avoid'
  | 'language'
  | 'mood'
  | 'person'
  | 'loved'
  | 'not_for_me'
  | 'seen';

export type TasteStrength = 'always' | 'usually';
export type TasteSource = 'said' | 'reaction';

export type TasteEntry = {
  id: string;
  kind: TasteKind;
  value: string;
  titleRef?: string;
  strength: TasteStrength;
  source: TasteSource;
  quote: string;
  createdAt: number;
  reason?: string | null;
};

export type ReasonMutationResponse = {
  entry: TasteEntry;
  reason: string | null;
};

export type MemoryChange = {
  action: 'added' | 'replaced' | 'forgot' | 'cleared';
  entry?: TasteEntry;
  replacedIds?: string[];
  removedCount?: number;
};

export type OpinionKind = 'loved' | 'not_for_me';
export type ReactionKind = 'loved' | 'not_for_me' | 'seen';

export type TitleReactionState = {
  loved: boolean;
  notForMe: boolean;
  watched: boolean;
};

export type ReactionMutationResponse = MemoryChange & TitleReactionState;

export type SearchResult = {
  type: MediaType;
  id: number;
  title: string;
  year: string | null;
  posterUrl: string | null;
  rating: number | null;
  loved: boolean;
  notForMe: boolean;
  watched: boolean;
};

export type LibraryItem = {
  type: MediaType | null;
  id: number | null;
  title: string;
  year: string | null;
  posterUrl: string | null;
  loved: boolean;
  notForMe: boolean;
  watched: boolean;
  updatedAt: number;
  entryIds: string[];
  reason?: string | null;
};

export type LibraryTab = 'loved' | 'not_for_me' | 'watched' | 'taste';

export type ShownTitle = TitleCard & { reason: string };

export type AgentActionName =
  | 'show_titles'
  | 'open_title'
  | 'show_person'
  | 'open_vault'
  | 'set_mood';

export type AgentEvent =
  | { type: 'step'; tool: string; label: string }
  | { type: 'action'; name: AgentActionName; args: Record<string, unknown> }
  | { type: 'message'; text: string; titles: ShownTitle[]; suggestions: string[] }
  | { type: 'memory'; change: MemoryChange }
  | { type: 'error'; message: string }
  | { type: 'done' };

export type UIState = {
  view?: 'stage' | 'title' | 'person' | 'vault';
  activeMood?: string;
  selectedTitleType?: MediaType;
  selectedTitleId?: number;
  selectedPersonId?: number;
  selectedPersonName?: string;
  visibleTitleIds?: number[];
};

export type SuggestionsResponse = {
  suggestions: string[];
};

export type HealthResponse = {
  ok: boolean;
  configured: {
    ai: boolean;
    tmdb: boolean;
    ratings: boolean;
    web: boolean;
  };
  model?: string;
  reasoningEffort?: string;
};

export type StageTitle = {
  key: string; // `${type}:${id}`
  id: number;
  type: MediaType;
  title: string;
  year: string | null;
  overview: string;
  posterUrl: string | null;
  rating: number | null;
  votes: number;
  mood: MoodName;
  ignored: number | null;
  reason?: string;
  role?: string;
};

export type ReactionUndoItem = {
  key: string;
  type: MediaType;
  id: number;
  title: string;
  prevState: TitleReactionState;
  prevSeenOnly: boolean;
  newState: TitleReactionState;
  createdEntryId: string | null;
  prevReason?: string | null;
};

export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  steps: string[];
  titles: ShownTitle[];
  suggestions: string[];
  memories: TasteEntry[];
  undoneMemoryIds: Record<string, boolean>;
  memoryErrors: Record<string, string>;
  error?: string;
  retryText?: string;
  working?: boolean;
  stopped?: boolean;
};

export function titleKey(type: MediaType, id: number): string {
  return `${type}:${id}`;
}
