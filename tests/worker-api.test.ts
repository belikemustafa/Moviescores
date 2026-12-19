import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMemoryCacheForTests } from "../worker/cache";
import worker from "../worker/index";
import { resetRateLimiterForTests } from "../worker/security";
import type { Env, MovieDetailResponse } from "../worker/types";

function makeEnv(shards: Record<string, Record<string, [number, number]>> = {}): Env {
  return {
    ASSETS: {
      fetch: async (req: Request) => {
        const u = new URL(req.url);
        const match = /^\/_imdb\/(\d+)\.json$/.exec(u.pathname);
        if (match && match[1] && shards[match[1]]) {
          return new Response(JSON.stringify(shards[match[1]]), {
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response("Not found", { status: 404 });
      },
    } as unknown as Fetcher,
    TMDB_API_KEY: "tmdb-test",
    MDBLIST_API_KEY: "mdblist-test",
  };
}

describe("Worker API aggregation & fallbacks", () => {
  beforeEach(() => {
    clearMemoryCacheForTests();
    resetRateLimiterForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("aggregates IMDb shard, MDBList (RT Critics, RT Audience, Metacritic, Letterboxd), and TMDB scores", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("https://api.themoviedb.org/3/movie/496243")) {
        return new Response(
          JSON.stringify({
            id: 496243,
            title: "Parasite",
            release_date: "2019-05-30",
            runtime: 132,
            tagline: "Act like you own the place.",
            overview: "All unemployed, Ki-taek's family...",
            poster_path: "/7IiTTgloJzvGI1TAYymCfbfl3vT.jpg",
            backdrop_path: "/ApiBzeaa95TNYliSbQ8pJv4Fje7.jpg",
            vote_average: 8.51,
            vote_count: 18000,
            genres: [{ id: 18, name: "Drama" }],
            external_ids: { imdb_id: "tt6751668" },
            credits: {
              crew: [{ job: "Director", name: "Bong Joon-ho" }],
              cast: [{ name: "Song Kang-ho" }],
            },
          })
        );
      }
      if (url.startsWith("https://api.mdblist.com/tmdb/movie/496243")) {
        return new Response(
          JSON.stringify({
            ratings: [
              { source: "tomatoes", value: 99, score: 99 },
              { source: "popcorn", value: 90, score: 90 },
              { source: "metacritic", value: 96, score: 96 },
              { source: "letterboxd", value: 4.56, score: 91 },
              { source: "trakt", value: 88, score: 88 },
            ],
          })
        );
      }
      if (url.startsWith("https://query.wikidata.org/sparql")) {
        return new Response(
          JSON.stringify({
            results: {
              bindings: [
                {
                  score: { value: "9.5/10" },
                  by: { value: "http://www.wikidata.org/entity/Q207708" },
                },
              ],
            },
          })
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const env = makeEnv({ "675": { tt6751668: [8.5, 1000000] } });
    const res = await worker.fetch(new Request("https://example.com/api/movie/496243"), env);
    expect(res.status).toBe(200);

    const data = (await res.json()) as MovieDetailResponse;
    expect(data.title).toBe("Parasite");
    expect(data.director).toBe("Bong Joon-ho");
    expect(data.scores.imdb?.value).toBe(8.5);
    expect(data.scores.imdb?.source).toBe("imdb_dataset");
    expect(data.scores.rtCritics?.value).toBe(99);
    expect(data.scores.rtAudience?.value).toBe(90);
    expect(data.scores.metacritic?.value).toBe(96);
    expect(data.scores.letterboxd?.value).toBe(4.56);
    expect(data.scores.tmdb?.value).toBe(8.5);
    expect(data.scores.trakt?.value).toBe(88);
    expect(data.scores.ign?.value).toBe(9.5);
    expect(fetchMock).toHaveBeenCalled();
  });

  it("falls back to Wikidata when MDBList hits its daily rate limit (HTTP 429)", async () => {
    let mdblistCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("https://api.themoviedb.org/3/movie/278")) {
        return new Response(
          JSON.stringify({
            id: 278,
            title: "The Shawshank Redemption",
            release_date: "1994-09-23",
            vote_average: 8.7,
            vote_count: 27000,
            external_ids: { imdb_id: "tt0111161" },
          })
        );
      }
      if (url.startsWith("https://api.mdblist.com/tmdb/movie/")) {
        mdblistCalls++;
        return new Response("Rate limit exceeded", { status: 429 });
      }
      if (url.startsWith("https://query.wikidata.org/sparql")) {
        return new Response(
          JSON.stringify({
            results: {
              bindings: [
                {
                  score: { value: "89%" },
                  by: { value: "http://www.wikidata.org/entity/Q105584" },
                },
                {
                  score: { value: "82/100" },
                  by: { value: "http://www.wikidata.org/entity/Q150248" },
                },
              ],
            },
          })
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const env = makeEnv({ "11": { tt0111161: [9.3, 3000000] } });
    const res1 = await worker.fetch(new Request("https://example.com/api/movie/278"), env);
    expect(res1.status).toBe(200);
    const data = (await res1.json()) as MovieDetailResponse;
    expect(data.scores.rtCritics?.value).toBe(89);
    expect(data.scores.rtCritics?.source).toBe("wikidata");
    expect(data.scores.metacritic?.value).toBe(82);
    expect(mdblistCalls).toBe(1);
  });

  it("serves bulk IMDb ratings locally via /api/imdb without upstream calls", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const env = makeEnv({
      "11": { tt0111161: [9.3, 3000000] },
      "675": { tt6751668: [8.5, 1000000] },
    });
    const res = await worker.fetch(
      new Request("https://example.com/api/imdb?ids=tt0111161,tt6751668"),
      env
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { scores: Record<string, [number, number]> };
    expect(json.scores.tt0111161).toEqual([9.3, 3000000]);
    expect(json.scores.tt6751668).toEqual([8.5, 1000000]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("fetches all 6 core scores with ZERO MDBList/OMDb keys via IMDb shards + Wikidata slugs + direct structured JSON", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.startsWith("https://api.themoviedb.org/3/movie/496243")) {
        return new Response(
          JSON.stringify({
            id: 496243,
            title: "Parasite",
            release_date: "2019-05-30",
            vote_average: 8.5,
            vote_count: 18000,
            external_ids: { imdb_id: "tt6751668" },
          })
        );
      }
      if (url.startsWith("https://query.wikidata.org/sparql")) {
        return new Response(
          JSON.stringify({
            results: {
              bindings: [
                {
                  rtId: { value: "m/parasite_2019" },
                  mcId: { value: "movie/parasite" },
                  lbId: { value: "parasite-2019" },
                },
              ],
            },
          })
        );
      }
      if (url === "https://www.rottentomatoes.com/m/parasite_2019") {
        return new Response(
          `<html><script id="media-scorecard-json" type="application/json">{"criticsScore":{"scorePercent":"99%"},"audienceScore":{"scorePercent":"90%"}}</script></html>`
        );
      }
      if (url === "https://letterboxd.com/film/parasite-2019/") {
        return new Response(
          `<html><script type="application/ld+json">/* <![CDATA[ */{"aggregateRating":{"ratingValue":4.51,"bestRating":5}}/* ]]> */</script></html>`
        );
      }
      if (url === "https://www.metacritic.com/movie/parasite/") {
        return new Response(
          `<html><script type="application/ld+json">{"aggregateRating":{"ratingValue":97,"bestRating":100}}</script></html>`
        );
      }
      return new Response("Not found", { status: 404 });
    });

    const env = makeEnv({ "675": { tt6751668: [8.5, 1000000] } });
    env.MDBLIST_API_KEY = undefined;
    env.OMDB_API_KEY = undefined;

    const res = await worker.fetch(new Request("https://example.com/api/movie/496243"), env);
    expect(res.status).toBe(200);
    const data = (await res.json()) as MovieDetailResponse;
    expect(data.scores.imdb?.value).toBe(8.5);
    expect(data.scores.rtCritics?.value).toBe(99);
    expect(data.scores.rtAudience?.value).toBe(90);
    expect(data.scores.metacritic?.value).toBe(97);
    expect(data.scores.letterboxd?.value).toBe(4.51);
    expect(data.scores.tmdb?.value).toBe(8.5);
  });
});
