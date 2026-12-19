import { getCached, setCached } from "./cache";
import type { Env, ScoreValue } from "./types";

const WIKIDATA_SPARQL = "https://query.wikidata.org/sparql";

export interface WikidataScores {
  rtCritics: ScoreValue | null;
  metacritic: ScoreValue | null;
  ign: ScoreValue | null;
}

interface SparqlBinding {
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

/**
 * Free, unlimited fallback via Wikidata SPARQL (P444 review score + P447 scored by).
 * IMDb ID is strictly validated before interpolating into the SPARQL query.
 */
export async function fetchWikidataFallback(
  env: Env,
  imdbId: string
): Promise<WikidataScores> {
  const empty: WikidataScores = { rtCritics: null, metacritic: null, ign: null };
  if (!/^tt\d{7,9}$/.test(imdbId)) return empty;

  const key = `wikidata:${imdbId}`;
  const cached = await getCached<WikidataScores>(env, key);
  if (cached) return cached;

  const query = `
    SELECT ?score ?by WHERE {
      ?film wdt:P345 "${imdbId}" .
      ?film p:P444 ?stmt .
      ?stmt ps:P444 ?score .
      ?stmt pq:P447 ?by .
      VALUES ?by { wd:Q105584 wd:Q150248 wd:Q207708 }
    } LIMIT 12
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
    });
    if (!res.ok) return empty;

    const json = (await res.json()) as { results?: { bindings?: SparqlBinding[] } };
    const out: WikidataScores = { ...empty };

    for (const row of json.results?.bindings ?? []) {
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
