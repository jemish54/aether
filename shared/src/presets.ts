import { emptyFilter, type DiscoverFilter, type RailSource } from './home.js';

export const PRESET_CATEGORIES = [
  { id: 'popular', label: 'Popular' },
  { id: 'charts', label: 'Charts' },
  { id: 'now', label: 'Now showing' },
  { id: 'moods', label: 'Moods' },
  { id: 'movie-genres', label: 'Movie genres' },
  { id: 'tv-genres', label: 'Series genres' },
  { id: 'world', label: 'Around the world' },
  { id: 'decades', label: 'Decades' },
] as const;
export type PresetCategory = (typeof PRESET_CATEGORIES)[number]['id'];

/** A ready-made row. Its id is also the id of the row it adds, so "already on your home page" is a lookup. */
export interface RowPreset {
  id: string;
  title: string;
  blurb: string;
  category: PresetCategory;
  source: RailSource;
}

const MOVIE = {
  action: 28, adventure: 12, animation: 16, comedy: 35, crime: 80, documentary: 99, drama: 18, family: 10751,
  fantasy: 14, history: 36, horror: 27, music: 10402, mystery: 9648, romance: 10749, scifi: 878, thriller: 53,
  war: 10752, western: 37,
} as const;
const TV = {
  actionAdventure: 10759, animation: 16, comedy: 35, crime: 80, documentary: 99, drama: 18, family: 10751,
  kids: 10762, mystery: 9648, reality: 10764, scifiFantasy: 10765, warPolitics: 10768, western: 37,
} as const;

const find = (type: DiscoverFilter['type'], patch: Partial<DiscoverFilter>): RailSource => ({
  kind: 'discover',
  ...emptyFilter(type),
  ...patch,
});
const movies = (patch: Partial<DiscoverFilter>) => find('movie', patch);
const series = (patch: Partial<DiscoverFilter>) => find('tv', patch);
const list = (name: Extract<RailSource, { kind: 'builtin' }>['list']): RailSource => ({ kind: 'builtin', list: name });

const p = (id: string, category: PresetCategory, title: string, blurb: string, source: RailSource): RowPreset => ({
  id,
  title,
  blurb,
  category,
  source,
});

const movieGenre = (key: keyof typeof MOVIE, title: string, blurb: string) =>
  p(`movies-${key}`, 'movie-genres', title, blurb, movies({ genres: [MOVIE[key]] }));
const seriesGenre = (id: string, key: keyof typeof TV, title: string, blurb: string) =>
  p(id, 'tv-genres', title, blurb, series({ genres: [TV[key]] }));

export const ROW_PRESETS: readonly RowPreset[] = [
  // Popular: these four are what a fresh install shows.
  p('trending-movies', 'popular', 'Trending Movies', 'What everyone is watching this week.', list('trending-movies')),
  p('trending-tv', 'popular', 'Trending Series', 'The most-watched series this week.', list('trending-tv')),
  p('popular-movies', 'popular', 'Popular Movies', 'All-time crowd favourites.', list('popular-movies')),
  p('popular-tv', 'popular', 'Popular Series', 'Series people keep coming back to.', list('popular-tv')),

  p('top-rated-movies', 'charts', 'Top Rated Movies', 'The highest-rated films on TMDB.', list('top-rated-movies')),
  p('top-rated-tv', 'charts', 'Top Rated Series', 'The highest-rated series on TMDB.', list('top-rated-tv')),
  p('new-movies', 'charts', 'New Movies Worth Watching', 'Recent releases rated 6 or higher.', movies({ sort: 'newest', minRating: 6 })),
  p('new-series', 'charts', 'New Series Worth Watching', 'Recent series rated 6 or higher.', series({ sort: 'newest', minRating: 6 })),

  p('now-playing', 'now', 'In Theatres Now', 'Movies currently on the big screen.', list('now-playing')),
  p('upcoming', 'now', 'Coming Soon', 'Movies arriving in theatres soon.', list('upcoming')),
  p('airing-today', 'now', 'Airing Today', 'Series with an episode out today.', list('airing-today')),
  p('on-the-air', 'now', 'On the Air', 'Series with an episode in the next week.', list('on-the-air')),

  p('mood-feel-good', 'moods', 'Feel-Good Movies', 'Warm comedies the whole family can share.', movies({ genres: [MOVIE.comedy, MOVIE.family], sort: 'top-rated', minRating: 6.5 })),
  p('mood-date-night', 'moods', 'Date Night', 'Romantic comedies, best first.', movies({ genres: [MOVIE.romance, MOVIE.comedy], sort: 'top-rated' })),
  p('mood-edge-of-seat', 'moods', 'Edge of Your Seat', 'Thrillers with a mystery at the centre.', movies({ genres: [MOVIE.thriller, MOVIE.mystery], sort: 'top-rated' })),
  p('mood-mind-bending', 'moods', 'Mind-Bending Sci-Fi', 'Science fiction that rewards a second viewing.', movies({ genres: [MOVIE.scifi, MOVIE.mystery], sort: 'top-rated', minRating: 7 })),
  p('mood-scary-night', 'moods', 'Scary Night In', 'The best-rated horror.', movies({ genres: [MOVIE.horror], sort: 'top-rated', minRating: 6.5 })),
  p('mood-laugh', 'moods', 'Laugh Out Loud', 'The best-rated comedies.', movies({ genres: [MOVIE.comedy], sort: 'top-rated', minRating: 7 })),
  p('mood-epic-fantasy', 'moods', 'Epic Fantasy', 'Quests, dragons and worlds to get lost in.', movies({ genres: [MOVIE.fantasy, MOVIE.adventure], sort: 'top-rated' })),
  p('mood-cozy-animation', 'moods', 'Cozy Animation', 'Animated films for every age.', movies({ genres: [MOVIE.animation, MOVIE.family], sort: 'top-rated', minRating: 7 })),
  p('mood-true-stories', 'moods', 'Based on History', 'Dramas rooted in real events.', movies({ genres: [MOVIE.history, MOVIE.drama], sort: 'top-rated' })),
  p('mood-binge-crime', 'moods', 'Binge-Worthy Crime', 'Crime series you cannot stop at one episode.', series({ genres: [TV.crime], sort: 'top-rated' })),

  movieGenre('action', 'Action Movies', 'Explosions, chases and fights.'),
  movieGenre('adventure', 'Adventure Movies', 'Journeys and big discoveries.'),
  movieGenre('animation', 'Animated Movies', 'Animation for every age.'),
  movieGenre('comedy', 'Comedy Movies', 'Films that aim to make you laugh.'),
  movieGenre('crime', 'Crime Movies', 'Heists, gangsters and detectives.'),
  movieGenre('documentary', 'Documentary Movies', 'Real stories on film.'),
  movieGenre('drama', 'Drama Movies', 'Character-driven stories.'),
  movieGenre('family', 'Family Movies', 'Something for everyone at home.'),
  movieGenre('fantasy', 'Fantasy Movies', 'Magic and mythical worlds.'),
  movieGenre('history', 'History Movies', 'Stories from the past.'),
  movieGenre('horror', 'Horror Movies', 'Keep the lights on.'),
  movieGenre('music', 'Music Movies', 'Musicals, bands and biopics.'),
  movieGenre('mystery', 'Mystery Movies', 'Whodunits and puzzles.'),
  movieGenre('romance', 'Romance Movies', 'Love stories.'),
  movieGenre('scifi', 'Sci-Fi Movies', 'Futures, aliens and technology.'),
  movieGenre('thriller', 'Thriller Movies', 'Tension from start to finish.'),
  movieGenre('war', 'War Movies', 'Conflict on screen.'),
  movieGenre('western', 'Western Movies', 'Frontier tales.'),

  seriesGenre('series-action', 'actionAdventure', 'Action & Adventure Series', 'Big stakes, week after week.'),
  seriesGenre('series-animation', 'animation', 'Animated Series', 'Cartoons and anime-style shows.'),
  seriesGenre('series-comedy', 'comedy', 'Comedy Series', 'Sitcoms and sketch shows.'),
  seriesGenre('series-crime', 'crime', 'Crime Series', 'Cases, cops and criminals.'),
  seriesGenre('series-documentary', 'documentary', 'Documentary Series', 'Real stories in several parts.'),
  seriesGenre('series-drama', 'drama', 'Drama Series', 'Long-form storytelling.'),
  seriesGenre('series-family', 'family', 'Family Series', 'Shows to watch together.'),
  seriesGenre('series-kids', 'kids', 'Kids Series', 'Made for younger viewers.'),
  seriesGenre('series-mystery', 'mystery', 'Mystery Series', 'Slow-burn puzzles.'),
  seriesGenre('series-reality', 'reality', 'Reality Series', 'Unscripted and competitive.'),
  seriesGenre('series-scifi', 'scifiFantasy', 'Sci-Fi & Fantasy Series', 'Other worlds, every episode.'),
  seriesGenre('series-war', 'warPolitics', 'War & Politics Series', 'Power and conflict.'),
  seriesGenre('series-western', 'western', 'Western Series', 'The frontier on television.'),

  p('world-anime-series', 'world', 'Anime Series', 'Japanese animated series.', series({ genres: [TV.animation], language: 'ja' })),
  p('world-anime-movies', 'world', 'Anime Movies', 'Japanese animated films.', movies({ genres: [MOVIE.animation], language: 'ja' })),
  p('world-k-drama', 'world', 'K-Drama', 'Korean dramas.', series({ genres: [TV.drama], language: 'ko' })),
  p('world-korean-movies', 'world', 'Korean Movies', 'The best of Korean cinema.', movies({ language: 'ko', sort: 'top-rated' })),
  p('world-bollywood', 'world', 'Bollywood', 'Hindi-language films.', movies({ language: 'hi' })),
  p('world-indian-series', 'world', 'Indian Series', 'Hindi-language series.', series({ language: 'hi' })),
  p('world-japanese-movies', 'world', 'Japanese Movies', 'The best of Japanese cinema.', movies({ language: 'ja', sort: 'top-rated' })),
  p('world-french-cinema', 'world', 'French Cinema', 'Films in French.', movies({ language: 'fr', sort: 'top-rated' })),
  p('world-italian-cinema', 'world', 'Italian Cinema', 'Films in Italian.', movies({ language: 'it', sort: 'top-rated' })),
  p('world-spanish-series', 'world', 'Spanish Series', 'Series in Spanish.', series({ language: 'es' })),
  p('world-german-series', 'world', 'German Series', 'Series in German.', series({ language: 'de' })),
  p('world-turkish-series', 'world', 'Turkish Series', 'Series in Turkish.', series({ language: 'tr' })),
  p('world-chinese-movies', 'world', 'Chinese Movies', 'Films in Mandarin.', movies({ language: 'zh', sort: 'top-rated' })),

  // Regional rows: "popular" is TMDB's worldwide score, narrowed to what is made, shown or streamed there.
  p('region-in-streaming-movies', 'world', 'Popular in India: Movies', 'Movies you can stream in India, most popular first.', movies({ availableIn: { country: 'IN', providers: [], kinds: ['flatrate', 'free', 'ads'] } })),
  p('region-in-streaming-series', 'world', 'Popular in India: Series', 'Series you can stream in India, most popular first.', series({ availableIn: { country: 'IN', providers: [], kinds: ['flatrate', 'free', 'ads'] } })),
  p('region-in-cinemas', 'world', 'New in Indian Cinemas', 'Films released in India, newest first.', movies({ releasedIn: 'IN', sort: 'newest' })),
  p('region-made-in-india', 'world', 'Made in India', 'Films produced in India, in any language.', movies({ originCountry: 'IN' })),
  p('region-made-in-india-series', 'world', 'Made in India: Series', 'Series produced in India, in any language.', series({ originCountry: 'IN' })),
  p('region-tamil', 'world', 'Tamil Movies', 'Films in Tamil.', movies({ language: 'ta' })),
  p('region-telugu', 'world', 'Telugu Movies', 'Films in Telugu.', movies({ language: 'te' })),
  p('region-uk-streaming', 'world', 'Popular in the UK', 'Movies you can stream in the United Kingdom.', movies({ availableIn: { country: 'GB', providers: [], kinds: ['flatrate', 'free', 'ads'] } })),
  p('region-us-streaming', 'world', 'Popular in the US', 'Movies you can stream in the United States.', movies({ availableIn: { country: 'US', providers: [], kinds: ['flatrate', 'free', 'ads'] } })),
  p('world-british-series', 'world', 'British Series', 'Series made in the United Kingdom.', series({ originCountry: 'GB' })),

  p('more-short-films', 'movie-genres', 'Quick Watches', 'Well-rated films under 90 minutes.', movies({ runtimeMax: 89, sort: 'top-rated' })),
  p('more-epics', 'movie-genres', 'Epics', 'Well-rated films over 2 and a half hours.', movies({ runtimeMin: 150, sort: 'top-rated' })),
  p('more-returning-series', 'tv-genres', 'Still Running', 'Series that are still on the air.', series({ status: 'returning' })),
  p('more-finished-series', 'tv-genres', 'Finished Series', 'Complete series you can binge, best first.', series({ status: 'ended', sort: 'top-rated' })),
  p('more-action-no-horror', 'moods', 'Action Without the Scares', 'Action films with no horror.', movies({ genres: [MOVIE.action], excludeGenres: [MOVIE.horror] })),

  p('decade-2020s', 'decades', 'Best of the 2020s', 'Top-rated films so far this decade.', movies({ sort: 'top-rated', yearFrom: 2020, yearTo: 2029 })),
  p('decade-2010s', 'decades', 'Best of the 2010s', 'Top-rated films, 2010 to 2019.', movies({ sort: 'top-rated', yearFrom: 2010, yearTo: 2019 })),
  p('decade-2000s', 'decades', 'Best of the 2000s', 'Top-rated films, 2000 to 2009.', movies({ sort: 'top-rated', yearFrom: 2000, yearTo: 2009 })),
  p('decade-1990s', 'decades', 'Best of the 90s', 'Top-rated films, 1990 to 1999.', movies({ sort: 'top-rated', yearFrom: 1990, yearTo: 1999 })),
  p('decade-1980s', 'decades', 'Best of the 80s', 'Top-rated films, 1980 to 1989.', movies({ sort: 'top-rated', yearFrom: 1980, yearTo: 1989 })),
  p('decade-1970s', 'decades', 'Best of the 70s', 'Top-rated films, 1970 to 1979.', movies({ sort: 'top-rated', yearFrom: 1970, yearTo: 1979 })),
  p('decade-classics', 'decades', 'Golden Age Classics', 'Top-rated films before 1970.', movies({ sort: 'top-rated', yearTo: 1969 })),
  p('decade-series-2010s', 'decades', 'Series of the 2010s', 'Top-rated series, 2010 to 2019.', series({ sort: 'top-rated', yearFrom: 2010, yearTo: 2019 })),
  p('decade-series-2000s', 'decades', 'Series of the 2000s', 'Top-rated series, 2000 to 2009.', series({ sort: 'top-rated', yearFrom: 2000, yearTo: 2009 })),
  p('decade-series-1990s', 'decades', 'Series of the 90s', 'Top-rated series, 1990 to 1999.', series({ sort: 'top-rated', yearFrom: 1990, yearTo: 1999 })),
];

export const presetById = (id: string): RowPreset | undefined => ROW_PRESETS.find((r) => r.id === id);

/** The languages the filter editor offers, by ISO 639-1 code. */
export const LANGUAGES: readonly { code: string; name: string }[] = [
  { code: 'en', name: 'English' }, { code: 'ja', name: 'Japanese' }, { code: 'ko', name: 'Korean' },
  { code: 'hi', name: 'Hindi' }, { code: 'es', name: 'Spanish' }, { code: 'fr', name: 'French' },
  { code: 'de', name: 'German' }, { code: 'it', name: 'Italian' }, { code: 'pt', name: 'Portuguese' },
  { code: 'tr', name: 'Turkish' }, { code: 'zh', name: 'Chinese' }, { code: 'th', name: 'Thai' },
  { code: 'ru', name: 'Russian' }, { code: 'ta', name: 'Tamil' }, { code: 'te', name: 'Telugu' },
];

/** The countries the region filter offers, by ISO 3166-1 code. */
export const COUNTRIES: readonly { code: string; name: string }[] = [
  ['AR', 'Argentina'], ['AU', 'Australia'], ['AT', 'Austria'], ['BD', 'Bangladesh'], ['BE', 'Belgium'], ['BR', 'Brazil'],
  ['CA', 'Canada'], ['CL', 'Chile'], ['CN', 'China'], ['CO', 'Colombia'], ['CZ', 'Czechia'], ['DK', 'Denmark'],
  ['EG', 'Egypt'], ['FI', 'Finland'], ['FR', 'France'], ['DE', 'Germany'], ['GR', 'Greece'], ['HK', 'Hong Kong'],
  ['HU', 'Hungary'], ['IN', 'India'], ['ID', 'Indonesia'], ['IE', 'Ireland'], ['IL', 'Israel'], ['IT', 'Italy'],
  ['JP', 'Japan'], ['MY', 'Malaysia'], ['MX', 'Mexico'], ['NP', 'Nepal'], ['NL', 'Netherlands'], ['NZ', 'New Zealand'],
  ['NG', 'Nigeria'], ['NO', 'Norway'], ['PK', 'Pakistan'], ['PE', 'Peru'], ['PH', 'Philippines'], ['PL', 'Poland'],
  ['PT', 'Portugal'], ['RO', 'Romania'], ['RU', 'Russia'], ['SA', 'Saudi Arabia'], ['SG', 'Singapore'], ['ZA', 'South Africa'],
  ['KR', 'South Korea'], ['ES', 'Spain'], ['LK', 'Sri Lanka'], ['SE', 'Sweden'], ['CH', 'Switzerland'], ['TW', 'Taiwan'],
  ['TH', 'Thailand'], ['TR', 'Türkiye'], ['UA', 'Ukraine'], ['AE', 'United Arab Emirates'], ['GB', 'United Kingdom'],
  ['US', 'United States'], ['VN', 'Vietnam'],
].map(([code, name]) => ({ code: code!, name: name! }));

export const countryName = (code: string | null | undefined): string | undefined => COUNTRIES.find((c) => c.code === code)?.name;
