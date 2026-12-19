export interface ScoreValue {
  value: number;
  scale: 5 | 10 | 100;
  unit: "%" | "/10" | "/5" | "/100";
  normalized: number; // 0..100 for aligned bars
  source: "imdb_dataset" | "tmdb" | "mdblist" | "omdb" | "wikidata" | "direct";
}

export interface MovieScores {
  imdb: ScoreValue | null;
  rtCritics: ScoreValue | null;
  rtAudience: ScoreValue | null;
  metacritic: ScoreValue | null;
  letterboxd: ScoreValue | null;
  tmdb: ScoreValue | null;
  // Extra optional API-backed sources (user can toggle on in "Add Score Sites")
  trakt: ScoreValue | null;
  metacriticUser: ScoreValue | null;
  rogerEbert: ScoreValue | null;
  myAnimeList: ScoreValue | null;
  ign: ScoreValue | null;
}

export interface SuggestItem {
  tmdbId: number;
  title: string;
  year: number | null;
  posterPath: string | null;
}

export interface SearchResultItem {
  tmdbId: number;
  imdbId: string | null;
  title: string;
  year: number | null;
  posterPath: string | null;
  backdropPath: string | null;
  genreIds: number[];
  tmdbScore: number | null;
  imdbScore: number | null;
}

export interface SearchResponse {
  query: string;
  page: number;
  totalPages: number;
  results: SearchResultItem[];
}

export interface GenreItem {
  id: number;
  name: string;
}

export interface MovieDetailResponse {
  tmdbId: number;
  imdbId: string | null;
  title: string;
  originalTitle: string | null;
  year: number | null;
  releaseDate: string | null;
  runtime: number | null;
  director: string | null;
  cast: string[];
  genres: GenreItem[];
  tagline: string | null;
  overview: string | null;
  posterPath: string | null;
  backdropPath: string | null;
  scores: MovieScores;
}

export interface PublicConfigResponse {
  appName: string;
  googleClientId: string | null;
}
