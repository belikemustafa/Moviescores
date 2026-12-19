import type { Env } from "./types";

const SHARD_SIZE = 10_000;

export function shardKeyForImdbId(imdbId: string): string | null {
  const match = /^tt(\d{7,9})$/.exec(imdbId);
  if (!match || !match[1]) return null;
  const num = Number.parseInt(match[1], 10);
  return String(Math.floor(num / SHARD_SIZE));
}

export type ImdbShardEntry = [rating: number, votes: number];

/**
 * Looks up IMDb ratings from private sharded JSON files stored in ASSETS under /_imdb/<shard>.json.
 * Returns only matched IDs; missing shards degrade gracefully to empty results.
 */
export async function lookupImdbRatings(
  env: Env,
  imdbIds: string[]
): Promise<Record<string, ImdbShardEntry>> {
  const result: Record<string, ImdbShardEntry> = {};
  if (imdbIds.length === 0 || !env.ASSETS) return result;

  const byShard = new Map<string, string[]>();
  for (const id of imdbIds) {
    const shard = shardKeyForImdbId(id);
    if (!shard) continue;
    const list = byShard.get(shard) ?? [];
    list.push(id);
    byShard.set(shard, list);
  }

  await Promise.all(
    Array.from(byShard.entries()).map(async ([shard, ids]) => {
      try {
        const res = await env.ASSETS.fetch(
          new Request(`https://assets.internal/_imdb/${shard}.json`, { method: "GET" })
        );
        if (!res.ok) return;
        const data = (await res.json()) as Record<string, unknown>;
        for (const id of ids) {
          const entry = data[id];
          if (
            Array.isArray(entry) &&
            entry.length >= 2 &&
            typeof entry[0] === "number" &&
            typeof entry[1] === "number"
          ) {
            result[id] = [entry[0], entry[1]];
          }
        }
      } catch {
        // Missing or unreadable shard is non-fatal
      }
    })
  );

  return result;
}
