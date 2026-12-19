# Score This

Minimalist, phone-friendly movie score aggregator built on Cloudflare Workers.

## Features

- **Type-ahead search** powered by TMDB's catalog.
- **6 aligned core scores**: IMDb, Rotten Tomatoes Critics, Rotten Tomatoes Audience, Metacritic, Letterboxd, and TMDB — plus toggleable & custom score sites (IGN, Amazon, Trakt, Roger Ebert, Metacritic User, MyAnimeList, Common Sense, or any site you add).
- **Click any poster** to view movie info (overview, tagline, director, cast, runtime, release date, genres) while keeping the score view clean.
- **Score filters & sorting** on search results and personal ratings.
- **Side-by-side comparison** for 2–4 films with normalized progress bars.
- **Personal ratings (0–5 in 0.5 steps)** stored locally in IndexedDB, with optional sync to your own Google Drive hidden `appDataFolder`.
- **Exports**: Letterboxd CSV, IMDb-format CSV, CircleRanks CSV, and lossless JSON backup/import.
- **Themes** in Settings at the bottom of the page: Noir, Paper, Slate, Sepia, and System.

## Security Architecture

- All API keys (`TMDB_API_KEY`, `MDBLIST_API_KEY`, optional `OMDB_API_KEY`) live exclusively as Cloudflare Worker secrets — never in this repo or client bundles.
- Strict CSP (`default-src 'self'`, zero `unsafe-inline` / `unsafe-eval`), HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and same-origin API routes.
- Zero server-side user database: personal ratings stay in the visitor's browser and optionally their own Google Drive (`drive.appdata` scope only).
- Private IMDb shard assets (`/_imdb/*`) are blocked from direct public HTTP access by the Worker.
- Strict input validation, fixed upstream API origins (no SSRF), CSV formula-injection neutralization, and per-IP rate limiting.

## Local Development

```bash
npm install
# Create .dev.vars (gitignored) with:
# TMDB_API_KEY=your_tmdb_key
# MDBLIST_API_KEY=your_mdblist_key
npm run dev:worker
```

In a second terminal:

```bash
npm run dev
```

## Deploying to Cloudflare

1. Create the D1 cache database and apply the migration:
   ```bash
   npx wrangler d1 create score-this-cache
   # Copy the returned database_id into wrangler.jsonc
   npx wrangler d1 migrations apply score-this-cache --remote
   ```
2. Set Worker secrets:
   ```bash
   npx wrangler secret put TMDB_API_KEY
   npx wrangler secret put MDBLIST_API_KEY
   # Optional:
   npx wrangler secret put GOOGLE_CLIENT_ID
   ```
3. Build IMDb shards and deploy:
   ```bash
   npm run imdb:sync
   npm run deploy
   ```

## Attributions

- This product uses the TMDB API but is not endorsed or certified by TMDB.
- IMDb ratings use IMDb's non-commercial datasets (`datasets.imdbws.com`).
- Critic & audience scores via MDBList and Wikidata.
