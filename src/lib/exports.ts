import { isValidHalfStepRating, type RatingRecord } from "./db";

const MAX_IMPORT_BYTES = 2 * 1024 * 1024; // 2 MB cap

/**
 * Escapes CSV values safely and neutralizes spreadsheet formula injection (=, +, -, @, tab, CR).
 */
export function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

type RatedRecord = Omit<RatingRecord, "rating"> & { rating: number };

function activeRated(records: RatingRecord[]): RatedRecord[] {
  return records
    .filter((r): r is RatedRecord => r.rating !== null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function isoDateOnly(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : "";
}

export function exportLetterboxdCsv(records: RatingRecord[]): { csv: string; zeroCount: number } {
  const rows = activeRated(records);
  let zeroCount = 0;
  const lines = ["tmdbID,imdbID,Title,Year,Rating,WatchedDate"];
  for (const r of rows) {
    let ratingStr = "";
    if (r.rating === 0) {
      zeroCount += 1; // Letterboxd minimum is 0.5; leave blank and warn user
    } else {
      ratingStr = String(r.rating);
    }
    lines.push(
      [
        csvEscape(r.tmdbId),
        csvEscape(r.imdbId ?? ""),
        csvEscape(r.title),
        csvEscape(r.year ?? ""),
        csvEscape(ratingStr),
        csvEscape(isoDateOnly(r.ratedAt)),
      ].join(",")
    );
  }
  return { csv: lines.join("\n") + "\n", zeroCount };
}

export function exportImdbCsv(records: RatingRecord[]): string {
  const rows = activeRated(records);
  const lines = ["Const,Your Rating,Date Rated,Title,URL,Title Type,Year"];
  for (const r of rows) {
    // IMDb 1–10 integer scale; 0 maps to 1
    const rating10 = Math.max(1, Math.min(10, Math.round(r.rating * 2)));
    const url = r.imdbId ? `https://www.imdb.com/title/${r.imdbId}/` : "";
    lines.push(
      [
        csvEscape(r.imdbId ?? ""),
        csvEscape(rating10),
        csvEscape(isoDateOnly(r.ratedAt)),
        csvEscape(r.title),
        csvEscape(url),
        csvEscape("Movie"),
        csvEscape(r.year ?? ""),
      ].join(",")
    );
  }
  return lines.join("\n") + "\n";
}

export function exportCircleRanksCsv(records: RatingRecord[]): string {
  const rows = activeRated(records);
  const lines = ["imdbID,tmdbID,Title,Year,Rating10"];
  for (const r of rows) {
    const rating10 = Math.max(0, Math.min(10, Math.round(r.rating * 2 * 10) / 10));
    lines.push(
      [
        csvEscape(r.imdbId ?? ""),
        csvEscape(r.tmdbId),
        csvEscape(r.title),
        csvEscape(r.year ?? ""),
        csvEscape(rating10),
      ].join(",")
    );
  }
  return lines.join("\n") + "\n";
}

export function exportBackupJson(records: RatingRecord[]): string {
  return JSON.stringify({ version: 1, ratings: records }, null, 2);
}

/**
 * Strictly validates imported JSON backup files:
 * - enforces size cap
 * - strips prototype-pollution keys
 * - validates field types and rating step bounds
 * - tolerates unknown/optional forward-compatible fields
 */
export function parseBackupJson(rawText: string): RatingRecord[] {
  if (rawText.length > MAX_IMPORT_BYTES) {
    throw new Error("Backup file exceeds 2 MB limit");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Invalid JSON file");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid backup format");
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.version !== 1 || !Array.isArray(obj.ratings)) {
    throw new Error("Unsupported backup version");
  }

  const out: RatingRecord[] = [];
  for (const item of obj.ratings) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.tmdbId !== "number" || !Number.isInteger(rec.tmdbId) || rec.tmdbId < 1) {
      continue;
    }
    if (typeof rec.title !== "string" || rec.title.trim().length === 0) continue;

    let rating: number | null = null;
    if (rec.rating !== null && rec.rating !== undefined) {
      if (typeof rec.rating !== "number" || !isValidHalfStepRating(rec.rating)) continue;
      rating = rec.rating;
    }

    const imdbId =
      typeof rec.imdbId === "string" && /^tt\d{7,9}$/.test(rec.imdbId) ? rec.imdbId : null;
    const year =
      typeof rec.year === "number" && Number.isInteger(rec.year) && rec.year >= 1888 && rec.year <= 2100
        ? rec.year
        : null;
    const now = new Date().toISOString();
    const ratedAt = typeof rec.ratedAt === "string" && !Number.isNaN(Date.parse(rec.ratedAt)) ? rec.ratedAt : now;
    const updatedAt =
      typeof rec.updatedAt === "string" && !Number.isNaN(Date.parse(rec.updatedAt)) ? rec.updatedAt : ratedAt;

    const posterPath =
      typeof rec.posterPath === "string" && /^\/[A-Za-z0-9_.-]+\.(jpg|jpeg|png|webp)$/i.test(rec.posterPath)
        ? rec.posterPath
        : null;

    const genreIds = Array.isArray(rec.genreIds)
      ? rec.genreIds.filter((g): g is number => typeof g === "number" && Number.isInteger(g)).slice(0, 12)
      : undefined;

    const tmdbScore =
      typeof rec.tmdbScore === "number" && Number.isFinite(rec.tmdbScore) && rec.tmdbScore >= 0 && rec.tmdbScore <= 10
        ? Math.round(rec.tmdbScore * 10) / 10
        : null;

    let customScores: Record<string, number> | undefined;
    if (rec.customScores && typeof rec.customScores === "object" && !Array.isArray(rec.customScores)) {
      const clean: Record<string, number> = Object.create(null);
      for (const [k, v] of Object.entries(rec.customScores as Record<string, unknown>)) {
        if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
        if (/^[a-zA-Z0-9_-]{2,32}$/.test(k) && typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100) {
          clean[k] = v;
        }
      }
      if (Object.keys(clean).length > 0) customScores = clean;
    }

    out.push({
      tmdbId: rec.tmdbId,
      imdbId,
      title: rec.title.slice(0, 200),
      year,
      rating,
      ratedAt,
      updatedAt,
      posterPath,
      genreIds,
      tmdbScore,
      customScores,
    });
  }

  return out;
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
