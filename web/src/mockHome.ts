import type { HomeResponse } from './types';

// Dev-only fallback used only if /api/home returns 404 while server/ is being built in parallel.
// Never imported in production builds (guarded by import.meta.env.DEV in App.tsx).
export const DEV_MOCK_HOME: HomeResponse = {
  personalised: false,
  galaxy: [
    { id: 27205, type: 'movie', title: 'Inception', year: '2010', overview: 'A thief steals secrets through dream-sharing.', posterUrl: null, backdropUrl: null, rating: 8.4, votes: 36000, language: 'en', genreIds: [28, 878], mood: 'mind', ignored: null },
    { id: 496243, type: 'movie', title: 'Parasite', year: '2019', overview: 'A poor family schemes to become employed by a wealthy household.', posterUrl: null, backdropUrl: null, rating: 8.5, votes: 18000, language: 'ko', genreIds: [35, 53], mood: 'dark', ignored: null },
    { id: 70523, type: 'tv', title: 'Dark', year: '2017', overview: 'A missing child sets four families on a frantic hunt for answers.', posterUrl: null, backdropUrl: null, rating: 8.4, votes: 6800, language: 'de', genreIds: [18, 9648, 878], mood: 'mind', ignored: null },
    { id: 146233, type: 'movie', title: 'Prisoners', year: '2013', overview: 'A desperate father takes matters into his own hands.', posterUrl: null, backdropUrl: null, rating: 8.1, votes: 12000, language: 'en', genreIds: [18, 53, 80], mood: 'dark', ignored: null },
    { id: 372058, type: 'movie', title: 'Your Name.', year: '2016', overview: 'Two strangers find themselves linked in a bizarre way.', posterUrl: null, backdropUrl: null, rating: 8.5, votes: 11000, language: 'ja', genreIds: [16, 10749, 18], mood: 'dreamy', ignored: null },
    { id: 346648, type: 'movie', title: 'Paddington 2', year: '2017', overview: 'Paddington picks up odd jobs to buy a pop-up book.', posterUrl: null, backdropUrl: null, rating: 7.5, votes: 2500, language: 'en', genreIds: [12, 35, 10751], mood: 'warm', ignored: null },
  ],
  vault: [
    { id: 220289, type: 'movie', title: 'Coherence', year: '2013', overview: 'Strange things happen on the night of a comet.', posterUrl: null, backdropUrl: null, rating: 7.2, votes: 3200, language: 'en', genreIds: [53, 878], mood: 'mind', ignored: 86 },
    { id: 491584, type: 'movie', title: 'Burning', year: '2018', overview: 'An aspiring writer meets a mysterious stranger.', posterUrl: null, backdropUrl: null, rating: 7.5, votes: 2100, language: 'ko', genreIds: [9648, 18, 53], mood: 'dreamy', ignored: 82 },
    { id: 14139, type: 'movie', title: 'Timecrimes', year: '2007', overview: 'A man accidentally travels back in time.', posterUrl: null, backdropUrl: null, rating: 7.0, votes: 1800, language: 'es', genreIds: [878, 53], mood: 'mind', ignored: 89 },
  ],
};
