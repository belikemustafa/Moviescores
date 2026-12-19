import { getCached, setCached } from "./cache";
import type { Env, ScoreValue } from "./types";

const WIKIDATA_SPARQL = "https://query.wikidata.org/sparql";

export interface WikidataMovieData {
  rtId: string | null; // e.g. "m/parasite_2019"
  mcId: string | null; // e.g. "movie/parasite"
  lbId: string | null; // e.g. "parasite-2019"
  rtCritics: ScoreValue | null;
  metacritic: ScoreValue | null;
  ign: ScoreValue | null;
}

interface SparqlBinding {
  rtId?: { value?: string };
  mcId?: { value?: string };
  lbId?: { value?: string };
  score?: { value?: string };
  by?: { value?: string };
}

function parsePercentOrHundred(raw: string): number | null {
  const pct = /^(\d{1,3})%$/.exec(raw.trim());
  if (pct && pct[1]) {
    const n = Number.parseInt(pct[1], 10);
    return n >= 0 && n <= 100 ? n : null;
  }
  const frac = /^(\d{1,3})\/100$/.exec(raw.trim());
  if (frac && frac[1]) {
    const n = Number.parseInt(frac[1], 10);
    return n >= 0 && n <= 100 ? n : null;
  }
  return null;
}

function parseOutOfTen(raw: string): number | null {
  const m = /^(\d(?:\.\d)?|10(?:\.0)?)\/10$/.exec(raw.trim());
  if (m && m[1]) {
    const n = Number.parseFloat(m[1]);
    return n >= 0 && n <= 10 ? Math.round(n * 10) / 10 : null;
  }
  return null;
}

function safeRtId(raw: string | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim().replace(/^\/+/, "");
  return /^m\/[a-z0-9_-]{1,120}$/i.test(v) ? v : null;
}

function safeMcId(raw: string | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim().replace(/^\/+|\/+$/g, "");
  return /^movie\/[a-z0-9_-]{1,120}$/i.test(v) ? v : null;
}

function safeLbId(raw: string | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim().replace(/^\/+|\/+$/g, "");
  return /^[a-z0-9_-]{1,120}$/i.test(v) ? v : null;
}

/**
 * Free, unlimited Wikidata SPARQL query returning:
 * - Canonical external slugs: Rotten Tomatoes (P1258), Metacritic (P1712), Letterboxd (P6127)
 * - Fallback review scores (P444 / P447): Rotten Tomatoes, Metacritic, IGN
 */
export async function fetchWikidataMovieData(
  env: Env,
  imdbId: string
): Promise<WikidataMovieData> {
  const empty: WikidataMovieData = {
    rtId: null,
    mcId: null,
    lbId: null,
    rtCritics: null,
    metacritic: null,
    ign: null,
  };
  if (!/^tt\d{7,9}$/.test(imdbId)) return empty;

  const key = `wikidata:v2:${imdbId}`;
  const cached = await getCached<WikidataMovieData>(env, key);
  if (cached) return cached;

  const query = `
    SELECT ?rtId ?mcId ?lbId ?score ?by WHERE {
      ?film wdt:P345 "${imdbId}" .
      OPTIONAL { ?film wdt:P1258 ?rtId . }
      OPTIONAL { ?film wdt:P1712 ?mcId . }
      OPTIONAL { ?film wdt:P6127 ?lbId . }
      OPTIONAL {
        ?film p:P444 ?stmt .
        ?stmt ps:P444 ?score .
        ?stmt pq:P447 ?by .
        VALUES ?by { wd:Q105584 wd:Q150248 wd:Q207708 }
      }
    } LIMIT 20
  `;

  try {
    const url = new URL(WIKIDATA_SPARQL);
    url.searchParams.set("query", query);
    url.searchParams.set("format", "json");

    const res = await fetch(url.toString(), {
      headers: {
        Accept: "application/sparql-results+json",
        "User-Agent": "ScoreThis/1.0 (https://github.com/belikemustafa/Moviescores)",
      },
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return empty;

    const json = (await res.json()) as { results?: { bindings?: SparqlBinding[] } };
    const out: WikidataMovieData = { ...empty };

    for (const row of json.results?.bindings ?? []) {
      if (!out.rtId) out.rtId = safeRtId(row.rtId?.value);
      if (!out.mcId) out.mcId = safeMcId(row.mcId?.value);
      if (!out.lbId) out.lbId = safeLbId(row.lbId?.value);

      const scoreText = row.score?.value ?? "";
      const byUri = row.by?.value ?? "";

      if (byUri.endsWith("/Q105584") && !out.rtCritics) {
        const v = parsePercentOrHundred(scoreText);
        if (v !== null) {
          out.rtCritics = { value: v, scale: 100, unit: "%", normalized: v, source: "wikidata" };
        }
      } else if (byUri.endsWith("/Q150248") && !out.metacritic) {
        const v = parsePercentOrHundred(scoreText);
        if (v !== null) {
          out.metacritic = { value: v, scale: 100, unit: "/100", normalized: v, source: "wikidata" };
        }
      } else if (byUri.endsWith("/Q207708") && !out.ign) {
        const v = parseOutOfTen(scoreText);
        if (v !== null) {
          out.ign = { value: v, scale: 10, unit: "/10", normalized: Math.round(v * 10), source: "wikidata" };
        }
      }
    }

    await setCached(env, key, out, 30 * 86400);
    return out;
  } catch {
    return empty;
  }
}
