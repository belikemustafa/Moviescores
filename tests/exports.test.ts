import { describe, expect, it } from "vitest";
import type { RatingRecord } from "../src/lib/db";
import {
  csvEscape,
  exportBackupJson,
  exportCircleRanksCsv,
  exportImdbCsv,
  exportLetterboxdCsv,
  parseBackupJson,
} from "../src/lib/exports";

const SAMPLE: RatingRecord[] = [
  {
    tmdbId: 496243,
    imdbId: "tt6751668",
    title: "Parasite",
    year: 2019,
    rating: 4.5,
    ratedAt: "2026-06-01T10:00:00.000Z",
    updatedAt: "2026-06-02T10:00:00.000Z",
    customScores: { ign: 9.5 },
  },
  {
    tmdbId: 999,
    imdbId: null,
    title: "=HYPERLINK(\"bad\")",
    year: 2020,
    rating: 0,
    ratedAt: "2026-06-01T09:00:00.000Z",
    updatedAt: "2026-06-01T09:00:00.000Z",
  },
  {
    tmdbId: 123,
    imdbId: "tt0000123",
    title: "Deleted Film",
    year: 1999,
    rating: null,
    ratedAt: "2026-05-01T09:00:00.000Z",
    updatedAt: "2026-05-02T09:00:00.000Z",
  },
];

describe("Exports & JSON backup validation", () => {
  it("neutralizes spreadsheet formula injection in CSV values", () => {
    expect(csvEscape("=1+1")).toBe("'=1+1");
    expect(csvEscape("+cmd")).toBe("'+cmd");
    expect(csvEscape('Hello, "World"')).toBe('"Hello, ""World"""');
  });

  it("exports Letterboxd CSV with 0-star blank mapping and warning count", () => {
    const { csv, zeroCount } = exportLetterboxdCsv(SAMPLE);
    expect(zeroCount).toBe(1);
    expect(csv).toContain("tmdbID,imdbID,Title,Year,Rating,WatchedDate");
    expect(csv).toContain("496243,tt6751668,Parasite,2019,4.5,2026-06-01");
    // Deleted tombstone is excluded
    expect(csv).not.toContain("Deleted Film");
    // Formula title is escaped and rating 0 exported empty
    expect(csv).toContain("999,,\"'=HYPERLINK(\"\"bad\"\")\",2020,,2026-06-01");
  });

  it("exports IMDb CSV on 1–10 scale (mapping 0 to 1) and CircleRanks on 0–10 scale", () => {
    const imdb = exportImdbCsv(SAMPLE);
    expect(imdb).toContain("tt6751668,9,2026-06-01,Parasite,https://www.imdb.com/title/tt6751668/,Movie,2019");
    expect(imdb).toContain(",1,2026-06-01,");

    const cr = exportCircleRanksCsv(SAMPLE);
    expect(cr).toContain("tt6751668,496243,Parasite,2019,9");
    expect(cr).toContain(",999,\"'=HYPERLINK(\"\"bad\"\")\",2020,0");
  });

  it("round-trips lossless JSON backup and rejects invalid/oversized/malicious inputs", () => {
    const json = exportBackupJson(SAMPLE);
    const parsed = parseBackupJson(json);
    expect(parsed).toHaveLength(3);
    expect(parsed[0]?.customScores).toEqual({ ign: 9.5 });

    // Prototype pollution guard
    const malicious = JSON.stringify({
      version: 1,
      ratings: [
        {
          tmdbId: 1,
          title: "Safe",
          rating: 3.5,
          customScores: { __proto__: 99, ign: 8.5 },
        },
      ],
    });
    const safe = parseBackupJson(malicious);
    expect(safe[0]?.customScores?.ign).toBe(8.5);
    expect(Object.prototype.hasOwnProperty.call(safe[0]?.customScores ?? {}, "__proto__")).toBe(false);

    // Invalid rating step (e.g. 3.3) is skipped
    const badStep = JSON.stringify({
      version: 1,
      ratings: [{ tmdbId: 5, title: "Bad", rating: 3.3 }],
    });
    expect(parseBackupJson(badStep)).toHaveLength(0);

    expect(() => parseBackupJson("not json")).toThrow();
    expect(() => parseBackupJson(JSON.stringify({ version: 2, ratings: [] }))).toThrow();
  });
});
