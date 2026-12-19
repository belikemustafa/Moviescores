import { pruneExpiredCache } from "./cache";
import {
  fetchDirectLetterboxd,
  fetchDirectMetacritic,
  fetchDirectRottenTomatoes,
} from "./direct-scores";
import { lookupImdbRatings, type ImdbShardEntry } from "./imdb";
import { fetchMdbListScores, fetchOmdbFallback } from "./mdblist";
import {
  applySecurityHeaders,
  checkRateLimit,
  errorResponse,
  jsonResponse,
  validateImdbIdList,
  validatePage,
  validateQuery,
  validateTmdbId,
  validateTmdbIdList,
} from "./security";
import {
  getGenres,
  getMovieDetails,
  getPopularMovies,
  searchMovies,
  suggestMovies,
} from "./tmdb";
import type { Env, MovieDetailResponse, MovieScores, PublicConfigResponse } from "./types";
import { fetchWikidataMovieData } from "./wikidata";

async function buildMovieDetail(env: Env, tmdbId: number): Promise<MovieDetailResponse> {
  const detail = await getMovieDetails(env, tmdbId);

  // Stage 1: Unlimited free sources (IMDb local shards + Wikidata slugs/scores + optional MDBList if configured)
  const [imdbMap, wd, mdbScores] = await Promise.all([
    detail.imdbId
      ? lookupImdbRatings(env, [detail.imdbId])
      : Promise.resolve<Record<string, ImdbShardEntry>>({}),
    detail.imdbId
      ? fetchWikidataMovieData(env, detail.imdbId)
      : Promise.resolve({
          rtId: null,
          mcId: null,
          lbId: null,
          rtCritics: null,
          metacritic: null,
          ign: null,
        }),
    fetchMdbListScores(env, tmdbId, detail.year),
  ]);

  const imdbShard = detail.imdbId ? imdbMap[detail.imdbId] : undefined;

  const scores: MovieScores = {
    imdb: imdbShard
      ? {
          value: imdbShard[0],
          scale: 10,
          unit: "/10",
          normalized: Math.max(0, Math.min(100, Math.round(imdbShard[0] * 10))),
          source: "imdb_dataset",
        }
      : mdbScores?.imdb ?? null,
    rtCritics: mdbScores?.rtCritics ?? null,
    rtAudience: mdbScores?.rtAudience ?? null,
    metacritic: mdbScores?.metacritic ?? null,
    letterboxd: mdbScores?.letterboxd ?? null,
    tmdb:
      detail.tmdbScore !== null
        ? {
            value: detail.tmdbScore,
            scale: 10,
            unit: "/10",
            normalized: Math.max(0, Math.min(100, Math.round(detail.tmdbScore * 10))),
            source: "tmdb",
          }
        : null,
    trakt: mdbScores?.trakt ?? null,
    metacriticUser: mdbScores?.metacriticUser ?? null,
    rogerEbert: mdbScores?.rogerEbert ?? null,
    myAnimeList: mdbScores?.myAnimeList ?? null,
    ign: wd.ign,
  };

  // Stage 2: Unlimited direct structured lookups (cached 7-60 days in D1) for any missing core score
  const needRt = !scores.rtCritics || !scores.rtAudience;
  const needLb = !scores.letterboxd;
  const needMc = !scores.metacritic;

  const [directRt, directLb, directMc] = await Promise.all([
    needRt
      ? fetchDirectRottenTomatoes(env, tmdbId, wd.rtId, detail.title, detail.year)
      : Promise.resolve({ rtCritics: null, rtAudience: null }),
    needLb
      ? fetchDirectLetterboxd(env, tmdbId, wd.lbId, detail.title, detail.year)
      : Promise.resolve(null),
    needMc
      ? fetchDirectMetacritic(env, tmdbId, wd.mcId, detail.title, detail.year)
      : Promise.resolve(null),
  ]);

  if (!scores.rtCritics && directRt.rtCritics) scores.rtCritics = directRt.rtCritics;
  if (!scores.rtAudience && directRt.rtAudience) scores.rtAudience = directRt.rtAudience;
  if (!scores.letterboxd && directLb) scores.letterboxd = directLb;
  if (!scores.metacritic && directMc) scores.metacritic = directMc;

  // Stage 3: Wikidata P444 fallback & optional OMDb fallback if any score is still missing
  if (!scores.rtCritics && wd.rtCritics) scores.rtCritics = wd.rtCritics;
  if (!scores.metacritic && wd.metacritic) scores.metacritic = wd.metacritic;

  if (detail.imdbId && (!scores.rtCritics || !scores.metacritic || !scores.imdb)) {
    const omdb = await fetchOmdbFallback(env, detail.imdbId, detail.year);
    if (omdb) {
      if (!scores.imdb && omdb.imdb) scores.imdb = omdb.imdb;
      if (!scores.rtCritics && omdb.rtCritics) scores.rtCritics = omdb.rtCritics;
      if (!scores.metacritic && omdb.metacritic) scores.metacritic = omdb.metacritic;
    }
  }

  return {
    tmdbId: detail.tmdbId,
    imdbId: detail.imdbId,
    title: detail.title,
    originalTitle: detail.originalTitle,
    year: detail.year,
    releaseDate: detail.releaseDate,
    runtime: detail.runtime,
    director: detail.director,
    cast: detail.cast,
    genres: detail.genres,
    tagline: detail.tagline,
    overview: detail.overview,
    posterPath: detail.posterPath,
    backdropPath: detail.backdropPath,
    scores,
  };
}

async function handleApi(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return errorResponse(405, "Method not allowed");
  }

  const clientIp = request.headers.get("CF-Connecting-IP") ?? "local";
  const path = url.pathname;

  const isHeavy = path.startsWith("/api/movie/") || path === "/api/scores";
  const rl = checkRateLimit(clientIp, isHeavy ? "heavy" : "api", isHeavy ? 30 : 90, 60_000);
  if (!rl.allowed) {
    const res = errorResponse(429, "Too many requests");
    res.headers.set("Retry-After", String(rl.retryAfterSec));
    return res;
  }

  try {
    if (path === "/api/config") {
      const cfg: PublicConfigResponse = {
        appName: env.APP_NAME ?? "Score This",
        googleClientId: env.GOOGLE_CLIENT_ID ?? null,
      };
      return jsonResponse(cfg, 200, "public, max-age=300");
    }

    if (path === "/api/suggest") {
      const q = validateQuery(url.searchParams.get("q"));
      if (!q) return errorResponse(400, "Invalid query");
      const items = await suggestMovies(env, q);
      return jsonResponse({ results: items }, 200, "public, max-age=300");
    }

    if (path === "/api/search") {
      const q = validateQuery(url.searchParams.get("q"));
      const page = validatePage(url.searchParams.get("page"));
      if (!q) {
        const popular = await getPopularMovies(env, page);
        return jsonResponse(popular, 200, "public, max-age=600");
      }
      const results = await searchMovies(env, q, page);
      return jsonResponse(results, 200, "public, max-age=300");
    }

    if (path === "/api/genres") {
      const genres = await getGenres(env);
      return jsonResponse({ genres }, 200, "public, max-age=86400");
    }

    if (path === "/api/imdb") {
      const ids = validateImdbIdList(url.searchParams.get("ids"), 100);
      if (!ids) return errorResponse(400, "Invalid IMDb ID list");
      const scores = await lookupImdbRatings(env, ids);
      return jsonResponse({ scores }, 200, "public, max-age=3600");
    }

    if (path === "/api/scores") {
      const ids = validateTmdbIdList(url.searchParams.get("ids"), 4);
      if (!ids) return errorResponse(400, "Invalid movie ID list");
      const movies = await Promise.all(ids.map((id) => buildMovieDetail(env, id)));
      return jsonResponse({ movies }, 200, "public, max-age=300");
    }

    const movieMatch = /^\/api\/movie\/(\d{1,9})$/.exec(path);
    if (movieMatch) {
      const tmdbId = validateTmdbId(movieMatch[1]);
      if (tmdbId === null) return errorResponse(400, "Invalid movie ID");
      const detail = await buildMovieDetail(env, tmdbId);
      return jsonResponse(detail, 200, "public, max-age=300");
    }

    return errorResponse(404, "Not found");
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("TMDB HTTP 404")) {
      return errorResponse(404, "Movie not found");
    }
    return errorResponse(502, "Upstream service unavailable");
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Block public access to private IMDb shard assets
    if (url.pathname === "/_imdb" || url.pathname.startsWith("/_imdb/")) {
      return errorResponse(404, "Not found");
    }

    if (url.pathname.startsWith("/api/")) {
      return handleApi(request, env, url);
    }

    // Serve SPA static assets with hardened security headers
    const assetRes = await env.ASSETS.fetch(request);
    const secured = new Response(assetRes.body, assetRes);
    applySecurityHeaders(secured.headers);
    return secured;
  },

  async scheduled(_event: ScheduledEvent, env: Env): Promise<void> {
    await pruneExpiredCache(env);
  },
};
