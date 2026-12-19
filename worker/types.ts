export * from "../shared/types";

export interface Env {
  ASSETS: Fetcher;
  CACHE_DB?: D1Database;
  TMDB_API_KEY?: string;
  MDBLIST_API_KEY?: string;
  OMDB_API_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  APP_NAME?: string;
}
