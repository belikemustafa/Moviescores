import { getCached, setCached } from "./cache";
import { lookupImdbRatings } from "./imdb";
import type { Env, GenreItem, SearchResponse, SearchResultItem, SuggestItem } from "./types";

const TMDB_BASE = "https://api.themoviedb.org/3";

function parseYear(dateStr: unknown): number | null {
  if (typeof dateStr !== "string" || dateStr.length < 4) return null;
  const y = Number.parseInt(dateStr.slice(0, 4), 10);
  return Number.isFinite(y) && y >= 1888 && y <= 2100 ? y : null;
}

function safePosterPath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  return /^\/[A-Za-z0-9_.-]+\.(jpg|jpeg|png|webp)$/i.test(raw) ? raw : null;
}

async function tmdbFetch<T>(env: Env, path: string, params: Record<string, string> = {}): Promise<T> {
  if (!env.TMDB_API_KEY) {
    throw new Error("TMDB API key not configured");
  }
  const url = new URL(`${TMDB_BASE}${path}`);
  url.searchParams.set("api_key", env.TMDB_API_KEY);
  url.searchParams.set("language", "en-US");
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  const res = await fetch(url.toString(), {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`TMDB HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

interface TmdbSearchRaw {
  page: number;
  total_pages: number;
  results: Array<{
    id: number;
    title: string;
    release_date?: string;
    poster_path?: string | null;
    backdrop_path?: string | null;
    genre_ids?: number[];
    vote_average?: number;
    vote_count?: number;
  }>;
}

export async function suggestMovies(env: Env, query: string): Promise<SuggestItem[]> {
  const key = `tmdb:suggest:${query.toLowerCase()}`;
  const cached = await getCached<SuggestItem[]>(env, key);
  if (cached) return cached;

  const raw = await tmdbFetch<TmdbSearchRaw>(env, "/search/movie", {
    query,
    include_adult: "false",
    page: "1",
  });

  const items: SuggestItem[] = (raw.results ?? []).slice(0, 8).map((r) => ({
    tmdbId: r.id,
    title: String(r.title ?? ""),
    year: parseYear(r.release_date),
    posterPath: safePosterPath(r.poster_path),
  }));

  await setCached(env, key, items, 3600);
  return items;
}

export async function getExternalImdbId(env: Env, tmdbId: number): Promise<string | null> {
  const key = `tmdb:ext:${tmdbId}`;
  const cached = await getCached<string | null>(env, key);
  if (cached !== null) return cached === "" ? null : cached;

  try {
    const raw = await tmdbFetch<{ imdb_id?: string | null }>(env, `/movie/${tmdbId}/external_ids`);
    const id = typeof raw.imdb_id === "string" && /^tt\d{7,9}$/.test(raw.imdb_id) ? raw.imdb_id : null;
    await setCached(env, key, id ?? "", 30 * 86400);
    return id;
  } catch {
    return null;
  }
}

async function enrichWithImdb(
  env: Env,
  rawResults: TmdbSearchRaw["results"]
): Promise<SearchResultItem[]> {
  const slice = (rawResults ?? []).slice(0, 20);
  const imdbIds = await Promise.all(slice.map((r) => getExternalImdbId(env, r.id)));
  const validImdbIds = imdbIds.filter((x): x is string => x !== null);
  const imdbMap = await lookupImdbRatings(env, validImdbIds);

  return slice.map((r, idx) => {
    const imdbId = imdbIds[idx] ?? null;
    const imdbEntry = imdbId ? imdbMap[imdbId] : undefined;
    const tmdbScore =
      typeof r.vote_average === "number" && (r.vote_count ?? 0) > 0
        ? Math.round(r.vote_average * 10) / 10
        : null;
    return {
      tmdbId: r.id,
      imdbId,
      title: String(r.title ?? ""),
      year: parseYear(r.release_date),
      posterPath: safePosterPath(r.poster_path),
      backdropPath: safePosterPath(r.backdrop_path),
      genreIds: Array.isArray(r.genre_ids)
        ? r.genre_ids.filter((g): g is number => typeof g === "number")
        : [],
      tmdbScore,
      imdbScore: imdbEntry ? imdbEntry[0] : null,
    };
  });
}

export async function searchMovies(
  env: Env,
  query: string,
  page: number
): Promise<SearchResponse> {
  const key = `tmdb:search:v2:${query.toLowerCase()}:p${page}`;
  const cached = await getCached<SearchResponse>(env, key);
  if (cached) return cached;

  const raw = await tmdbFetch<TmdbSearchRaw>(env, "/search/movie", {
    query,
    include_adult: "false",
    page: String(page),
  });

  const results = await enrichWithImdb(env, raw.results ?? []);
  const response: SearchResponse = {
    query,
    page: raw.page ?? page,
    totalPages: Math.min(raw.total_pages ?? 1, 50),
    results,
  };

  await setCached(env, key, response, 3600);
  return response;
}

export async function getPopularMovies(env: Env, page = 1): Promise<SearchResponse> {
  const key = `tmdb:popular:v2:p${page}`;
  const cached = await getCached<SearchResponse>(env, key);
  if (cached) return cached;

  const raw = await tmdbFetch<TmdbSearchRaw>(env, "/movie/popular", {
    page: String(page),
  });

  const results = await enrichWithImdb(env, raw.results ?? []);
  const response: SearchResponse = {
    query: "",
    page: raw.page ?? page,
    totalPages: Math.min(raw.total_pages ?? 1, 20),
    results,
  };

  await setCached(env, key, response, 6 * 3600);
  return response;
}

export interface TmdbMovieFull {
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
  tmdbScore: number | null;
  tmdbVotes: number;
}

interface TmdbDetailRaw {
  id: number;
  title: string;
  original_title?: string;
  release_date?: string;
  runtime?: number | null;
  tagline?: string | null;
  overview?: string | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
  vote_average?: number;
  vote_count?: number;
  genres?: Array<{ id: number; name: string }>;
  external_ids?: { imdb_id?: string | null };
  credits?: {
    crew?: Array<{ job?: string; name?: string }>;
    cast?: Array<{ name?: string }>;
  };
}

export async function getMovieDetails(env: Env, tmdbId: number): Promise<TmdbMovieFull> {
  const key = `tmdb:movie:${tmdbId}`;
  const cached = await getCached<TmdbMovieFull>(env, key);
  if (cached) return cached;

  const raw = await tmdbFetch<TmdbDetailRaw>(env, `/movie/${tmdbId}`, {
    append_to_response: "external_ids,credits",
  });

  const imdbRaw = raw.external_ids?.imdb_id;
  const imdbId = typeof imdbRaw === "string" && /^tt\d{7,9}$/.test(imdbRaw) ? imdbRaw : null;

  const director =
    raw.credits?.crew?.find((c) => c.job === "Director" && typeof c.name === "string")?.name ?? null;
  const cast = (raw.credits?.cast ?? [])
    .map((c) => c.name)
    .filter((n): n is string => typeof n === "string" && n.length > 0)
    .slice(0, 6);

  const detail: TmdbMovieFull = {
    tmdbId: raw.id,
    imdbId,
    title: String(raw.title ?? ""),
    originalTitle:
      raw.original_title && raw.original_title !== raw.title ? raw.original_title : null,
    year: parseYear(raw.release_date),
    releaseDate: typeof raw.release_date === "string" && raw.release_date.length > 0 ? raw.release_date : null,
    runtime: typeof raw.runtime === "number" && raw.runtime > 0 ? raw.runtime : null,
    director,
    cast,
    genres: (raw.genres ?? [])
      .filter((g) => typeof g.id === "number" && typeof g.name === "string")
      .map((g) => ({ id: g.id, name: g.name })),
    tagline: typeof raw.tagline === "string" && raw.tagline.trim().length > 0 ? raw.tagline.trim() : null,
    overview: typeof raw.overview === "string" && raw.overview.trim().length > 0 ? raw.overview.trim() : null,
    posterPath: safePosterPath(raw.poster_path),
    backdropPath: safePosterPath(raw.backdrop_path),
    tmdbScore:
      typeof raw.vote_average === "number" && (raw.vote_count ?? 0) > 0
        ? Math.round(raw.vote_average * 10) / 10
        : null,
    tmdbVotes: typeof raw.vote_count === "number" ? raw.vote_count : 0,
  };

  if (imdbId) {
    await setCached(env, `tmdb:ext:${tmdbId}`, imdbId, 30 * 86400);
  }
  await setCached(env, key, detail, 86400);
  return detail;
}

export async function getGenres(env: Env): Promise<GenreItem[]> {
  const key = "tmdb:genres";
  const cached = await getCached<GenreItem[]>(env, key);
  if (cached) return cached;

  const raw = await tmdbFetch<{ genres?: GenreItem[] }>(env, "/genre/movie/list");
  const genres = (raw.genres ?? [])
    .filter((g) => typeof g.id === "number" && typeof g.name === "string")
    .map((g) => ({ id: g.id, name: g.name }));

  await setCached(env, key, genres, 7 * 86400);
  return genres;
}
