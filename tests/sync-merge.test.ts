import { describe, expect, it } from "vitest";
import { isValidHalfStepRating, mergeRatingRecords, type RatingRecord } from "../src/lib/db";

describe("Ratings validation & sync merge", () => {
  it("validates 0–5 ratings in 0.5 increments only", () => {
    expect(isValidHalfStepRating(0)).toBe(true);
    expect(isValidHalfStepRating(0.5)).toBe(true);
    expect(isValidHalfStepRating(3.5)).toBe(true);
    expect(isValidHalfStepRating(5)).toBe(true);

    expect(isValidHalfStepRating(-0.5)).toBe(false);
    expect(isValidHalfStepRating(5.5)).toBe(false);
    expect(isValidHalfStepRating(2.3)).toBe(false);
    expect(isValidHalfStepRating(Number.NaN)).toBe(false);
  });

  it("merges local and remote ratings by latest updatedAt and respects tombstones", () => {
    const local: RatingRecord[] = [
      {
        tmdbId: 1,
        imdbId: "tt0000001",
        title: "Film A",
        year: 2020,
        rating: 4,
        ratedAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-02T00:00:00Z",
        posterPath: "/a.jpg",
      },
      {
        tmdbId: 2,
        imdbId: "tt0000002",
        title: "Film B",
        year: 2021,
        rating: 3.5,
        ratedAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    ];

    const remote: RatingRecord[] = [
      {
        tmdbId: 1,
        imdbId: "tt0000001",
        title: "Film A",
        year: 2020,
        rating: null, // Newer deletion tombstone must win
        ratedAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-05T00:00:00Z",
      },
      {
        tmdbId: 3,
        imdbId: "tt0000003",
        title: "Film C",
        year: 2022,
        rating: 5,
        ratedAt: "2026-01-03T00:00:00Z",
        updatedAt: "2026-01-03T00:00:00Z",
      },
    ];

    const merged = mergeRatingRecords(local, remote);
    const byId = new Map(merged.map((r) => [r.tmdbId, r]));

    expect(byId.get(1)?.rating).toBeNull();
    expect(byId.get(1)?.posterPath).toBe("/a.jpg"); // Preserved fallback metadata
    expect(byId.get(2)?.rating).toBe(3.5);
    expect(byId.get(3)?.rating).toBe(5);
  });
});
