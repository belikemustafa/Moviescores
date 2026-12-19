import { getCached, setCached } from "./cache";
import type { Env, ScoreValue } from "./types";

const UA = "ScoreThis/1.0 (+https://github.com/belikemustafa/Moviescores)";
const NEGATIVE_TTL = 6 * 3600; // 6 hours on miss/block so we never hammer upstream

function scoreTtlForYear(year: number | null): number {
  const currentYear = new Date().getUTCFullYear();
  return year !== null && currentYear - year <= 1 ? 14 * 86400 : 60 * 86400;
}

function clampPct(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function titleSlug(title: string, sep: "_" | "-"): string {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, sep)
    .replace(new RegExp(`^${sep}+|${sep}+$`, "g"), "")
    .slice(0, 90);
}

export interface DirectRtResult {
  rtCritics: ScoreValue | null;
  rtAudience: ScoreValue | null;
}

/**
 * Parses Rotten Tomatoes' embedded `media-scorecard-json` script tag from a public film page.
 * Returns both Critics (Tomatometer) and Audience (Popcornmeter) scores.
 * Degrades cleanly to nulls on any non-200 / missing / blocked response.
 */
export function parseRottenTomatoesHtml(html: string): DirectRtResult {
  const m = /<script[^>]+id=["']media-scorecard-json["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m || !m[1]) return { rtCritics: null, rtAudience: null };

  try {
    const data = JSON.parse(m[1]) as {
      criticsScore?: { scorePercent?: string; score?: string | number };
      audienceScore?: { scorePercent?: string; score?: string | number };
    };

    const parsePct = (obj?: { scorePercent?: string; score?: string | number }): number | null => {
      if (!obj) return null;
      const raw = obj.scorePercent ?? (obj.score !== undefined ? String(obj.score) : "");
      const pm = /^(\d{1,3})%?$/.exec(raw.trim());
      if (!pm || !pm[1]) return null;
      const n = Number.parseInt(pm[1], 10);
      return n >= 0 && n <= 100 ? n : null;
    };

    const critics = parsePct(data.criticsScore);
    const audience = parsePct(data.audienceScore);

    return {
      rtCritics:
        critics !== null
          ? { value: critics, scale: 100, unit: "%", normalized: critics, source: "direct" }
          : null,
      rtAudience:
        audience !== null
          ? { value: audience, scale: 100, unit: "%", normalized: audience, source: "direct" }
          : null,
    };
  } catch {
    return { rtCritics: null, rtAudience: null };
  }
}

export async function fetchDirectRottenTomatoes(
  env: Env,
  tmdbId: number,
  rtId: string | null,
  title: string,
  year: number | null
): Promise<DirectRtResult> {
  const key = `direct:rt:${tmdbId}`;
  const cached = await getCached<DirectRtResult>(env, key);
  if (cached) return cached;

  const candidates: string[] = [];
  if (rtId && /^m\/[a-z0-9_-]{1,120}$/i.test(rtId)) {
    candidates.push(rtId);
  } else {
    const slug = titleSlug(title, "_");
    if (slug) {
      if (year) candidates.push(`m/${slug}_${year}`);
      candidates.push(`m/${slug}`);
    }
  }

  for (const path of candidates) {
    if (!/^m\/[a-z0-9_-]{1,120}$/i.test(path)) continue;
    try {
      const res = await fetch(`https://www.rottentomatoes.com/${path}`, {
        headers: { Accept: "text/html", "User-Agent": UA },
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) continue;
      const html = await res.text();
      const parsed = parseRottenTomatoesHtml(html);
      if (parsed.rtCritics || parsed.rtAudience) {
        await setCached(env, key, parsed, scoreTtlForYear(year));
        return parsed;
      }
    } catch {
      // Non-fatal; degrade gracefully
    }
  }

  const empty: DirectRtResult = { rtCritics: null, rtAudience: null };
  await setCached(env, key, empty, NEGATIVE_TTL);
  return empty;
}

export function parseJsonLdAggregateRating(html: string): { value: number; best: number } | null {
  const regex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const raw = (match[1] ?? "").replace(/\/\*[\s\S]*?\*\//g, "").trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const agg = parsed.aggregateRating as
        | { ratingValue?: number | string; bestRating?: number | string }
        | undefined;
      if (!agg || agg.ratingValue === undefined) continue;
      const value = Number.parseFloat(String(agg.ratingValue));
      const best = agg.bestRating !== undefined ? Number.parseFloat(String(agg.bestRating)) : 100;
      if (Number.isFinite(value) && value > 0 && Number.isFinite(best) && best > 0) {
        return { value, best };
      }
    } catch {
      // Try next JSON-LD block
    }
  }
  return null;
}

export async function fetchDirectLetterboxd(
  env: Env,
  tmdbId: number,
  lbId: string | null,
  title: string,
  year: number | null
): Promise<ScoreValue | null> {
  const key = `direct:lb:${tmdbId}`;
  const cached = await getCached<{ score: ScoreValue | null }>(env, key);
  if (cached) return cached.score;

  const candidates: string[] = [];
  if (lbId && /^[a-z0-9_-]{1,120}$/i.test(lbId)) {
    candidates.push(lbId);
  } else {
    const slug = titleSlug(title, "-");
    if (slug) {
      if (year) candidates.push(`${slug}-${year}`);
      candidates.push(slug);
    }
  }

  for (const slug of candidates) {
    if (!/^[a-z0-9_-]{1,120}$/i.test(slug)) continue;
    try {
      const res = await fetch(`https://letterboxd.com/film/${slug}/`, {
        headers: { Accept: "text/html", "User-Agent": UA },
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) continue;
      const html = await res.text();
      const agg = parseJsonLdAggregateRating(html);
      if (agg && agg.value > 0 && agg.value <= 5) {
        const val = Math.round(agg.value * 100) / 100;
        const score: ScoreValue = {
          value: val,
          scale: 5,
          unit: "/5",
          normalized: clampPct(val * 20),
          source: "direct",
        };
        await setCached(env, key, { score }, 7 * 86400);
        return score;
      }
    } catch {
      // Degrade gracefully
    }
  }

  await setCached(env, key, { score: null }, NEGATIVE_TTL);
  return null;
}

export async function fetchDirectMetacritic(
  env: Env,
  tmdbId: number,
  mcId: string | null,
  title: string,
  year: number | null
): Promise<ScoreValue | null> {
  const key = `direct:mc:${tmdbId}`;
  const cached = await getCached<{ score: ScoreValue | null }>(env, key);
  if (cached) return cached.score;

  const candidates: string[] = [];
  if (mcId && /^movie\/[a-z0-9_-]{1,120}$/i.test(mcId)) {
    candidates.push(mcId);
  } else {
    const slug = titleSlug(title, "-");
    if (slug) candidates.push(`movie/${slug}`);
  }

  for (const path of candidates) {
    if (!/^movie\/[a-z0-9_-]{1,120}$/i.test(path)) continue;
    try {
      const res = await fetch(`https://www.metacritic.com/${path}/`, {
        headers: { Accept: "text/html", "User-Agent": UA },
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) continue;
      const html = await res.text();
      const agg = parseJsonLdAggregateRating(html);
      if (agg && agg.value > 0 && agg.value <= 100) {
        const val = clampPct(agg.value);
        const score: ScoreValue = {
          value: val,
          scale: 100,
          unit: "/100",
          normalized: val,
          source: "direct",
        };
        await setCached(env, key, { score }, scoreTtlForYear(year));
        return score;
      }
    } catch {
      // Degrade gracefully
    }
  }

  await setCached(env, key, { score: null }, NEGATIVE_TTL);
  return null;
}
