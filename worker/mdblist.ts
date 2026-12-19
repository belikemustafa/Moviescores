import { getCached, isQuotaExhausted, markQuotaExhausted, setCached } from "./cache";
import type { Env, ScoreValue } from "./types";

const MDBLIST_BASE = "https://api.mdblist.com/tmdb/movie";
const OMDB_BASE = "https://www.omdbapi.com/";

export interface AggregatedExternalScores {
  imdb: ScoreValue | null;
  rtCritics: ScoreValue | null;
  rtAudience: ScoreValue | null;
  metacritic: ScoreValue | null;
  letterboxd: ScoreValue | null;
  trakt: ScoreValue | null;
  metacriticUser: ScoreValue | null;
  rogerEbert: ScoreValue | null;
  myAnimeList: ScoreValue | null;
}

const EMPTY_SCORES: AggregatedExternalScores = {
  imdb: null,
  rtCritics: null,
  rtAudience: null,
  metacritic: null,
  letterboxd: null,
  trakt: null,
  metacriticUser: null,
  rogerEbert: null,
  myAnimeList: null,
};

interface MdbListRating {
  source?: string;
  value?: number | null;
  score?: number | null;
}

interface MdbListRaw {
  ratings?: MdbListRating[];
  error?: string;
}

function scoreTtlForYear(year: number | null): number {
  const currentYear = new Date().getUTCFullYear();
  if (year !== null && currentYear - year <= 1) {
    return 14 * 86400; // 14 days for recent releases
  }
  return 60 * 86400; // 60 days for catalog films
}

function clampPct(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

export async function fetchMdbListScores(
  env: Env,
  tmdbId: number,
  year: number | null
): Promise<AggregatedExternalScores | null> {
  if (!env.MDBLIST_API_KEY) return null;

  const cacheKey = `mdblist:movie:${tmdbId}`;
  const cached = await getCached<AggregatedExternalScores>(env, cacheKey);
  if (cached) return cached;

  if (await isQuotaExhausted(env, "mdblist")) return null;

  try {
    const url = new URL(`${MDBLIST_BASE}/${tmdbId}`);
    url.searchParams.set("apikey", env.MDBLIST_API_KEY);
    const res = await fetch(url.toString(), {
      headers: { Accept: "application/json" },
    });

    if (res.status === 429) {
      await markQuotaExhausted(env, "mdblist");
      return null;
    }
    if (!res.ok) return null;

    const raw = (await res.json()) as MdbListRaw;
    if (raw.error && /limit|quota/i.test(raw.error)) {
      await markQuotaExhausted(env, "mdblist");
      return null;
    }

    const out: AggregatedExternalScores = { ...EMPTY_SCORES };
    for (const r of raw.ratings ?? []) {
      const src = (r.source ?? "").toLowerCase();
      const val = typeof r.value === "number" && Number.isFinite(r.value) ? r.value : null;
      const pct = typeof r.score === "number" && Number.isFinite(r.score) ? r.score : null;
      if (val === null && pct === null) continue;

      if (src === "imdb" && val !== null && val > 0 && val <= 10) {
        out.imdb = { value: Math.round(val * 10) / 10, scale: 10, unit: "/10", normalized: clampPct(val * 10), source: "mdblist" };
      } else if (src === "tomatoes") {
        const v = clampPct(val ?? pct ?? 0);
        if (v > 0) out.rtCritics = { value: v, scale: 100, unit: "%", normalized: v, source: "mdblist" };
      } else if (src === "popcorn") {
        const v = clampPct(val ?? pct ?? 0);
        if (v > 0) out.rtAudience = { value: v, scale: 100, unit: "%", normalized: v, source: "mdblist" };
      } else if (src === "metacritic") {
        const v = clampPct(val ?? pct ?? 0);
        if (v > 0) out.metacritic = { value: v, scale: 100, unit: "/100", normalized: v, source: "mdblist" };
      } else if (src === "metacriticuser" && val !== null && val > 0 && val <= 10) {
        out.metacriticUser = { value: Math.round(val * 10) / 10, scale: 10, unit: "/10", normalized: clampPct(val * 10), source: "mdblist" };
      } else if (src === "letterboxd" && val !== null && val > 0 && val <= 5) {
        out.letterboxd = { value: Math.round(val * 100) / 100, scale: 5, unit: "/5", normalized: clampPct(val * 20), source: "mdblist" };
      } else if (src === "trakt") {
        const v = clampPct(val ?? pct ?? 0);
        if (v > 0) out.trakt = { value: v, scale: 100, unit: "%", normalized: v, source: "mdblist" };
      } else if (src === "rogerebert" && val !== null && val > 0 && val <= 4) {
        // Roger Ebert uses 4-star scale; normalize to /5 equivalent or preserve 0..100 bar
        const scaled5 = Math.round((val / 4) * 5 * 10) / 10;
        out.rogerEbert = { value: scaled5, scale: 5, unit: "/5", normalized: clampPct((val / 4) * 100), source: "mdblist" };
      } else if (src === "myanimelist" && val !== null && val > 0 && val <= 10) {
        out.myAnimeList = { value: Math.round(val * 10) / 10, scale: 10, unit: "/10", normalized: clampPct(val * 10), source: "mdblist" };
      }
    }

    await setCached(env, cacheKey, out, scoreTtlForYear(year));
    return out;
  } catch {
    return null;
  }
}

interface OmdbRaw {
  Response?: string;
  Error?: string;
  imdbRating?: string;
  Metascore?: string;
  Ratings?: Array<{ Source?: string; Value?: string }>;
}

/**
 * Optional OMDb fallback (only invoked if OMDB_API_KEY secret is set and MDBList did not supply RT/MC).
 */
export async function fetchOmdbFallback(
  env: Env,
  imdbId: string,
  year: number | null
): Promise<Partial<AggregatedExternalScores> | null> {
  if (!env.OMDB_API_KEY) return null;

  const cacheKey = `omdb:movie:${imdbId}`;
  const cached = await getCached<Partial<AggregatedExternalScores>>(env, cacheKey);
  if (cached) return cached;

  if (await isQuotaExhausted(env, "omdb")) return null;

  try {
    const url = new URL(OMDB_BASE);
    url.searchParams.set("apikey", env.OMDB_API_KEY);
    url.searchParams.set("i", imdbId);
    const res = await fetch(url.toString(), { headers: { Accept: "application/json" } });
    if (res.status === 401 || res.status === 429) {
      await markQuotaExhausted(env, "omdb");
      return null;
    }
    if (!res.ok) return null;
    const raw = (await res.json()) as OmdbRaw;
    if (raw.Response === "False" && raw.Error && /limit/i.test(raw.Error)) {
      await markQuotaExhausted(env, "omdb");
      return null;
    }

    const out: Partial<AggregatedExternalScores> = {};
    const imdbVal = Number.parseFloat(raw.imdbRating ?? "");
    if (Number.isFinite(imdbVal) && imdbVal > 0 && imdbVal <= 10) {
      out.imdb = { value: Math.round(imdbVal * 10) / 10, scale: 10, unit: "/10", normalized: clampPct(imdbVal * 10), source: "omdb" };
    }
    const mcVal = Number.parseInt(raw.Metascore ?? "", 10);
    if (Number.isFinite(mcVal) && mcVal > 0 && mcVal <= 100) {
      out.metacritic = { value: mcVal, scale: 100, unit: "/100", normalized: mcVal, source: "omdb" };
    }
    for (const r of raw.Ratings ?? []) {
      if (r.Source === "Rotten Tomatoes" && typeof r.Value === "string") {
        const m = /^(\d{1,3})%$/.exec(r.Value.trim());
        if (m && m[1]) {
          const v = clampPct(Number.parseInt(m[1], 10));
          out.rtCritics = { value: v, scale: 100, unit: "%", normalized: v, source: "omdb" };
        }
      }
    }

    await setCached(env, cacheKey, out, scoreTtlForYear(year));
    return out;
  } catch {
    return null;
  }
}
