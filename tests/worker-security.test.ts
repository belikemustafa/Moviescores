import { beforeEach, describe, expect, it } from "vitest";
import worker from "../worker/index";
import {
  checkRateLimit,
  resetRateLimiterForTests,
  validateImdbIdList,
  validatePage,
  validateQuery,
  validateTmdbId,
  validateTmdbIdList,
} from "../worker/security";
import type { Env } from "../worker/types";

function mockEnv(): Env {
  return {
    ASSETS: {
      fetch: async () => new Response("<html>ok</html>", { headers: { "Content-Type": "text/html" } }),
    } as unknown as Fetcher,
    TMDB_API_KEY: "test-secret-key",
  };
}

describe("Worker security hardening", () => {
  beforeEach(() => {
    resetRateLimiterForTests();
  });

  it("blocks direct public access to /_imdb/* shards with 404", async () => {
    const res = await worker.fetch(new Request("https://example.com/_imdb/11.json"), mockEnv());
    expect(res.status).toBe(404);
  });

  it("rejects non-GET/HEAD HTTP methods on /api/* with 405", async () => {
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      const res = await worker.fetch(
        new Request("https://example.com/api/suggest?q=dune", { method }),
        mockEnv()
      );
      expect(res.status).toBe(405);
    }
  });

  it("sets strict CSP (no unsafe-inline / unsafe-eval) and security headers on API and static responses", async () => {
    const apiRes = await worker.fetch(new Request("https://example.com/api/config"), mockEnv());
    const htmlRes = await worker.fetch(new Request("https://example.com/"), mockEnv());

    for (const res of [apiRes, htmlRes]) {
      const csp = res.headers.get("Content-Security-Policy") ?? "";
      expect(csp).toContain("default-src 'self'");
      expect(csp).not.toContain("unsafe-inline");
      expect(csp).not.toContain("unsafe-eval");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("X-Frame-Options")).toBe("DENY");
      expect(res.headers.get("Strict-Transport-Security")).toContain("max-age=");
      expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
  });

  it("never leaks API secrets in config or error responses", async () => {
    const env = mockEnv();
    env.MDBLIST_API_KEY = "super-secret-mdblist";
    const cfgRes = await worker.fetch(new Request("https://example.com/api/config"), env);
    const body = await cfgRes.text();
    expect(body).not.toContain("test-secret-key");
    expect(body).not.toContain("super-secret-mdblist");
  });

  it("validates query, page, TMDB IDs, and IMDb IDs strictly", () => {
    expect(validateQuery("")).toBeNull();
    expect(validateQuery("   ")).toBeNull();
    expect(validateQuery("a".repeat(101))).toBeNull();
    expect(validateQuery("  Dune\u0000  Part  Two ")).toBe("Dune Part Two");

    expect(validatePage("0")).toBe(1);
    expect(validatePage("51")).toBe(1);
    expect(validatePage("abc")).toBe(1);
    expect(validatePage("12")).toBe(12);

    expect(validateTmdbId("496243")).toBe(496243);
    expect(validateTmdbId("-1")).toBeNull();
    expect(validateTmdbId("12;DROP TABLE")).toBeNull();

    expect(validateTmdbIdList("1,2,3,4")).toEqual([1, 2, 3, 4]);
    expect(validateTmdbIdList("1,2,3,4,5")).toBeNull();
    expect(validateTmdbIdList("1,bad")).toBeNull();

    expect(validateImdbIdList("tt0111161,tt6751668")).toEqual(["tt0111161", "tt6751668"]);
    expect(validateImdbIdList("tt123")).toBeNull();
    expect(validateImdbIdList("invalid")).toBeNull();
  });

  it("enforces per-IP sliding-window rate limits", () => {
    const now = 1_000_000;
    expect(checkRateLimit("1.2.3.4", "heavy", 2, 60_000, now).allowed).toBe(true);
    expect(checkRateLimit("1.2.3.4", "heavy", 2, 60_000, now + 100).allowed).toBe(true);
    const blocked = checkRateLimit("1.2.3.4", "heavy", 2, 60_000, now + 200);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    // Different IP is unaffected
    expect(checkRateLimit("5.6.7.8", "heavy", 2, 60_000, now + 200).allowed).toBe(true);
  });
});
