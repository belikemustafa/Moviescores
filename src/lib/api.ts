import type {
  GenreItem,
  MovieDetailResponse,
  PublicConfigResponse,
  SearchResponse,
  SuggestItem,
} from "../../shared/types";

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: "GET",
    headers: { Accept: "application/json" },
    credentials: "same-origin",
    signal,
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) msg = body.error;
    } catch {
      // Ignore parse error
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export async function apiGetConfig(): Promise<PublicConfigResponse> {
  return fetchJson<PublicConfigResponse>("/api/config");
}

export async function apiSuggest(query: string, signal?: AbortSignal): Promise<SuggestItem[]> {
  const params = new URLSearchParams({ q: query });
  const data = await fetchJson<{ results: SuggestItem[] }>(`/api/suggest?${params}`, signal);
  return data.results;
}

export async function apiSearch(
  query: string,
  page = 1,
  signal?: AbortSignal
): Promise<SearchResponse> {
  const params = new URLSearchParams({ page: String(page) });
  if (query.trim()) params.set("q", query.trim());
  return fetchJson<SearchResponse>(`/api/search?${params}`, signal);
}

export async function apiGetMovie(
  tmdbId: number,
  signal?: AbortSignal
): Promise<MovieDetailResponse> {
  return fetchJson<MovieDetailResponse>(`/api/movie/${tmdbId}`, signal);
}

export async function apiGetCompareMovies(
  tmdbIds: number[],
  signal?: AbortSignal
): Promise<MovieDetailResponse[]> {
  const params = new URLSearchParams({ ids: tmdbIds.join(",") });
  const data = await fetchJson<{ movies: MovieDetailResponse[] }>(`/api/scores?${params}`, signal);
  return data.movies;
}

export async function apiGetGenres(): Promise<GenreItem[]> {
  const data = await fetchJson<{ genres: GenreItem[] }>("/api/genres");
  return data.genres;
}

export async function apiLookupImdbBulk(
  imdbIds: string[]
): Promise<Record<string, [number, number]>> {
  const out: Record<string, [number, number]> = {};
  for (let i = 0; i < imdbIds.length; i += 100) {
    const chunk = imdbIds.slice(i, i + 100);
    if (chunk.length === 0) continue;
    const params = new URLSearchParams({ ids: chunk.join(",") });
    const data = await fetchJson<{ scores: Record<string, [number, number]> }>(
      `/api/imdb?${params}`
    );
    Object.assign(out, data.scores);
  }
  return out;
}
