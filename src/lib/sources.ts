import type { MovieDetailResponse, ScoreValue } from "../../shared/types";
import { sanitizeExternalUrl } from "./dom";

export type ScoreScale = "10" | "5" | "100" | "percent";

export interface ScoreSourceDef {
  id: string;
  label: string;
  scale: ScoreScale;
  /** Built-in API key inside MovieScores, if auto-fetched from Worker */
  apiField?: keyof MovieDetailResponse["scores"];
  /** Optional lookup URL template using {title}, {year}, {imdbId} */
  lookupTemplate?: string;
  core?: boolean;
  custom?: boolean;
}

export const CORE_SOURCES: ScoreSourceDef[] = [
  { id: "imdb", label: "IMDb", scale: "10", apiField: "imdb", lookupTemplate: "https://www.imdb.com/title/{imdbId}/", core: true },
  { id: "rtCritics", label: "RT Critics", scale: "percent", apiField: "rtCritics", lookupTemplate: "https://www.rottentomatoes.com/search?search={title}", core: true },
  { id: "rtAudience", label: "RT Audience", scale: "percent", apiField: "rtAudience", lookupTemplate: "https://www.rottentomatoes.com/search?search={title}", core: true },
  { id: "metacritic", label: "Metacritic", scale: "100", apiField: "metacritic", lookupTemplate: "https://www.metacritic.com/search/{title}/", core: true },
  { id: "letterboxd", label: "Letterboxd", scale: "5", apiField: "letterboxd", lookupTemplate: "https://letterboxd.com/search/{title}/", core: true },
  { id: "tmdb", label: "TMDB", scale: "10", apiField: "tmdb", core: true },
];

export const OPTIONAL_PRESET_SOURCES: ScoreSourceDef[] = [
  { id: "ign", label: "IGN", scale: "10", apiField: "ign", lookupTemplate: "https://www.ign.com/search?q={title}+review" },
  { id: "amazon", label: "Amazon", scale: "5", lookupTemplate: "https://www.amazon.com/s?k={title}+movie&i=instant-video" },
  { id: "trakt", label: "Trakt", scale: "percent", apiField: "trakt", lookupTemplate: "https://trakt.tv/search/movies?query={title}" },
  { id: "rogerEbert", label: "Roger Ebert", scale: "5", apiField: "rogerEbert", lookupTemplate: "https://www.rogerebert.com/search?utf8=%E2%9C%93&q={title}" },
  { id: "metacriticUser", label: "Metacritic User", scale: "10", apiField: "metacriticUser", lookupTemplate: "https://www.metacritic.com/search/{title}/" },
  { id: "myAnimeList", label: "MyAnimeList", scale: "10", apiField: "myAnimeList", lookupTemplate: "https://myanimelist.net/anime.php?q={title}" },
  { id: "commonSense", label: "Common Sense", scale: "5", lookupTemplate: "https://www.commonsensemedia.org/search/{title}" },
];

export interface SourcePreferences {
  enabledExtraIds: string[];
  customSources: ScoreSourceDef[];
}

const PREFS_KEY = "scorethis:sources:v1";

export function loadSourcePreferences(): SourcePreferences {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { enabledExtraIds: [], customSources: [] };
    const parsed = JSON.parse(raw) as Partial<SourcePreferences>;
    const enabledExtraIds = Array.isArray(parsed.enabledExtraIds)
      ? parsed.enabledExtraIds.filter((x): x is string => typeof x === "string")
      : [];
    const customSources = Array.isArray(parsed.customSources)
      ? parsed.customSources.filter(isValidCustomSource).slice(0, 20)
      : [];
    return { enabledExtraIds, customSources };
  } catch {
    return { enabledExtraIds: [], customSources: [] };
  }
}

export function saveSourcePreferences(prefs: SourcePreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Non-fatal
  }
}

function isValidCustomSource(s: unknown): s is ScoreSourceDef {
  if (!s || typeof s !== "object") return false;
  const obj = s as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    /^[a-z0-9_-]{2,32}$/.test(obj.id) &&
    typeof obj.label === "string" &&
    obj.label.trim().length >= 1 &&
    obj.label.trim().length <= 24 &&
    (obj.scale === "10" || obj.scale === "5" || obj.scale === "100" || obj.scale === "percent")
  );
}

export function getActiveSources(prefs: SourcePreferences): ScoreSourceDef[] {
  const extras = OPTIONAL_PRESET_SOURCES.filter((s) => prefs.enabledExtraIds.includes(s.id));
  const customs = prefs.customSources.filter((s) => prefs.enabledExtraIds.includes(s.id));
  return [...CORE_SOURCES, ...extras, ...customs];
}

export function createCustomSource(
  label: string,
  scale: ScoreScale,
  lookupTemplate?: string
): ScoreSourceDef | null {
  const cleanLabel = label.trim().slice(0, 24);
  if (!cleanLabel) return null;
  const slug = cleanLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 20);
  const id = `custom_${slug || "site"}_${Date.now().toString(36).slice(-4)}`;

  let validTemplate: string | undefined;
  if (lookupTemplate && lookupTemplate.trim()) {
    const testUrl = sanitizeExternalUrl(lookupTemplate.trim().replace(/\{title\}|\{year\}|\{imdbId\}/g, "test"));
    if (testUrl) validTemplate = lookupTemplate.trim();
  }

  return {
    id,
    label: cleanLabel,
    scale,
    lookupTemplate: validTemplate,
    custom: true,
  };
}

export function buildLookupUrl(
  source: ScoreSourceDef,
  movie: { title: string; year: number | null; imdbId: string | null }
): string | null {
  if (!source.lookupTemplate) return null;
  if (source.lookupTemplate.includes("{imdbId}") && !movie.imdbId) return null;
  const filled = source.lookupTemplate
    .replace(/\{title\}/g, encodeURIComponent(movie.title))
    .replace(/\{year\}/g, movie.year ? String(movie.year) : "")
    .replace(/\{imdbId\}/g, movie.imdbId ? encodeURIComponent(movie.imdbId) : "");
  return sanitizeExternalUrl(filled);
}

export function maxForScale(scale: ScoreScale): number {
  if (scale === "5") return 5;
  if (scale === "10") return 10;
  return 100;
}

export function formatSourceValue(
  scale: ScoreScale,
  val: number | null
): { text: string; unit: string; normalized: number } {
  if (val === null || !Number.isFinite(val)) {
    return { text: "—", unit: "", normalized: 0 };
  }
  if (scale === "percent") {
    const n = Math.max(0, Math.min(100, Math.round(val)));
    return { text: `${n}%`, unit: "", normalized: n };
  }
  if (scale === "100") {
    const n = Math.max(0, Math.min(100, Math.round(val)));
    return { text: String(n), unit: "/ 100", normalized: n };
  }
  if (scale === "5") {
    const n = Math.max(0, Math.min(5, Math.round(val * 100) / 100));
    return { text: n.toFixed(n % 1 === 0 ? 1 : 2).replace(/(\.\d)0$/, "$1"), unit: "/ 5", normalized: Math.round(n * 20) };
  }
  const n = Math.max(0, Math.min(10, Math.round(val * 10) / 10));
  return { text: n.toFixed(1), unit: "/ 10", normalized: Math.round(n * 10) };
}

export function resolveScoreForMovie(
  source: ScoreSourceDef,
  movie: MovieDetailResponse,
  customMap?: Record<string, number>
): { text: string; unit: string; normalized: number; isUserEntered: boolean } {
  // User-entered manual override for custom / web-only sources (like Amazon or IGN)
  const manual = customMap?.[source.id];
  if (typeof manual === "number" && Number.isFinite(manual)) {
    return { ...formatSourceValue(source.scale, manual), isUserEntered: true };
  }
  if (source.apiField) {
    const apiVal: ScoreValue | null = movie.scores[source.apiField];
    if (apiVal) {
      return { ...formatSourceValue(source.scale, apiVal.value), isUserEntered: false };
    }
  }
  return { text: "—", unit: "", normalized: 0, isUserEntered: false };
}
