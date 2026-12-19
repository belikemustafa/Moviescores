#!/usr/bin/env node
/**
 * Downloads IMDb non-commercial datasets (title.basics.tsv.gz & title.ratings.tsv.gz)
 * and shards movie ratings into compact JSON files under public/_imdb/.
 *
 * Non-commercial use only per IMDb dataset license.
 * Direct HTTP access to /_imdb/* is blocked by the Cloudflare Worker.
 */
import { createWriteStream } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createGunzip } from "node:zlib";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import path from "node:path";

const BASICS_URL = "https://datasets.imdbws.com/title.basics.tsv.gz";
const RATINGS_URL = "https://datasets.imdbws.com/title.ratings.tsv.gz";
const SHARD_SIZE = 10_000;
const OUT_DIR = path.resolve(process.cwd(), "public/_imdb");

async function streamGzipLines(url, onLine) {
  const res = await fetch(url, { headers: { "User-Agent": "ScoreThis-IMDb-Sync/1.0" } });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download ${url}: HTTP ${res.status}`);
  }
  const gunzip = createGunzip();
  const nodeStream = Readable.fromWeb(res.body).pipe(gunzip);
  const rl = createInterface({ input: nodeStream, crlfDelay: Infinity });
  let header = true;
  for await (const line of rl) {
    if (header) {
      header = false;
      continue;
    }
    onLine(line);
  }
}

export function shardKeyForImdbId(tconst) {
  const m = /^tt(\d{1,10})$/.exec(tconst);
  if (!m) return null;
  const num = Number.parseInt(m[1], 10);
  return String(Math.floor(num / SHARD_SIZE));
}

async function main() {
  console.log("Downloading IMDb title.basics.tsv.gz (filtering movies)...");
  const movieIds = new Set();
  await streamGzipLines(BASICS_URL, (line) => {
    const tab1 = line.indexOf("\t");
    if (tab1 === -1) return;
    const tab2 = line.indexOf("\t", tab1 + 1);
    if (tab2 === -1) return;
    const titleType = line.slice(tab1 + 1, tab2);
    if (titleType === "movie" || titleType === "tvMovie") {
      movieIds.add(line.slice(0, tab1));
    }
  });
  console.log(`Found ${movieIds.size.toLocaleString()} movie titles.`);

  console.log("Downloading IMDb title.ratings.tsv.gz...");
  /** @type {Map<string, Record<string, [number, number]>>} */
  const shards = new Map();
  let kept = 0;

  await streamGzipLines(RATINGS_URL, (line) => {
    const parts = line.split("\t");
    if (parts.length < 3) return;
    const [tconst, ratingStr, votesStr] = parts;
    if (!movieIds.has(tconst)) return;
    const rating = Number.parseFloat(ratingStr);
    const votes = Number.parseInt(votesStr, 10);
    if (!Number.isFinite(rating) || !Number.isFinite(votes)) return;
    const shard = shardKeyForImdbId(tconst);
    if (!shard) return;
    let bucket = shards.get(shard);
    if (!bucket) {
      bucket = Object.create(null);
      shards.set(shard, bucket);
    }
    bucket[tconst] = [rating, votes];
    kept++;
  });

  await rm(OUT_DIR, { recursive: true, force: true });
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(path.join(OUT_DIR, ".gitkeep"), "");

  let written = 0;
  for (const [shard, bucket] of shards.entries()) {
    await writeFile(path.join(OUT_DIR, `${shard}.json`), JSON.stringify(bucket));
    written++;
  }

  console.log(`Wrote ${kept.toLocaleString()} movie ratings across ${written} shards into ${OUT_DIR}.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
