import type { GenreItem } from "../../shared/types";
import { createStarControl } from "../components/stars";
import { apiLookupImdbBulk } from "../lib/api";
import { getActiveRatings, getAllRecords, mergeRatingRecords, putRecordsBatch, saveMovieRating, type RatingRecord } from "../lib/db";
import { isDriveSignedIn } from "../lib/drive";
import { el, tmdbImageUrl } from "../lib/dom";
import {
  exportBackupJson,
  exportCircleRanksCsv,
  exportImdbCsv,
  exportLetterboxdCsv,
  parseBackupJson,
  triggerFileDownload,
} from "../lib/exports";

export interface RatingsViewContext {
  genres: GenreItem[];
  onSelectMovie: (tmdbId: number, title: string) => void;
  onTriggerDriveSync: () => Promise<void>;
  onDataChanged: () => void;
}

type RatingSort = "updated" | "mine" | "imdb" | "tmdb" | "year";

let sortState: RatingSort = "updated";
let minMineState = 0;
let genreFilterState = "";
let noticeText = "";

export async function renderRatingsView(
  container: HTMLElement,
  ctx: RatingsViewContext
): Promise<void> {
  const active = await getActiveRatings();
  const imdbIds = active.map((r) => r.imdbId).filter((x): x is string => x !== null);
  let liveImdb: Record<string, [number, number]> = {};
  if (imdbIds.length > 0) {
    try {
      liveImdb = await apiLookupImdbBulk(imdbIds);
    } catch {
      // Offline / non-fatal
    }
  }

  container.textContent = "";
  const wrap = el("div", { class: "container page-wrap" });

  const driveBtn = el(
    "button",
    { type: "button", class: isDriveSignedIn() ? "btn btn-sm btn-accent" : "btn btn-sm" },
    isDriveSignedIn() ? "Sync Drive Now" : "Google Drive Sync"
  );
  driveBtn.addEventListener("click", async () => {
    driveBtn.setAttribute("disabled", "true");
    try {
      await ctx.onTriggerDriveSync();
      noticeText = "Synced with your Google Drive.";
    } catch (err) {
      noticeText = err instanceof Error ? err.message : "Sync failed.";
    }
    await renderRatingsView(container, ctx);
  });

  wrap.append(
    el("div", { class: "page-head" }, el("h1", { class: "page-title" }, "Ratings"), driveBtn)
  );

  // Export & Import row
  const lbBtn = el("button", { type: "button", class: "btn btn-sm" }, "Letterboxd CSV");
  lbBtn.addEventListener("click", async () => {
    const all = await getAllRecords();
    const { csv, zeroCount } = exportLetterboxdCsv(all);
    triggerFileDownload("score-this-letterboxd.csv", csv, "text/csv;charset=utf-8");
    noticeText =
      zeroCount > 0
        ? `Exported Letterboxd CSV (${zeroCount} rating(s) of 0 exported blank — Letterboxd minimum is 0.5).`
        : "Exported Letterboxd CSV.";
    await renderRatingsView(container, ctx);
  });

  const imdbBtn = el("button", { type: "button", class: "btn btn-sm" }, "IMDb CSV");
  imdbBtn.addEventListener("click", async () => {
    const all = await getAllRecords();
    const csv = exportImdbCsv(all);
    triggerFileDownload("score-this-imdb.csv", csv, "text/csv;charset=utf-8");
    noticeText = "Exported IMDb-format CSV (1–10 scale; IMDb has no native import, compatible with third-party importers).";
    await renderRatingsView(container, ctx);
  });

  const crBtn = el("button", { type: "button", class: "btn btn-sm" }, "CircleRanks CSV");
  crBtn.addEventListener("click", async () => {
    const all = await getAllRecords();
    const csv = exportCircleRanksCsv(all);
    triggerFileDownload("score-this-circleranks.csv", csv, "text/csv;charset=utf-8");
    noticeText = "Exported CircleRanks CSV (0–10 scale with IMDb & TMDB IDs).";
    await renderRatingsView(container, ctx);
  });

  const jsonBtn = el("button", { type: "button", class: "btn btn-sm" }, "JSON Backup");
  jsonBtn.addEventListener("click", async () => {
    const all = await getAllRecords();
    triggerFileDownload("score-this-backup.json", exportBackupJson(all), "application/json;charset=utf-8");
    noticeText = "Exported lossless JSON backup.";
    await renderRatingsView(container, ctx);
  });

  const importInput = el("input", {
    type: "file",
    accept: ".json,application/json",
    class: "sr-only",
  }) as HTMLInputElement;
  importInput.addEventListener("change", async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const incoming = parseBackupJson(text);
      const local = await getAllRecords();
      const merged = mergeRatingRecords(local, incoming);
      await putRecordsBatch(merged);
      noticeText = `Imported ${incoming.length} record(s).`;
      ctx.onDataChanged();
    } catch (err) {
      noticeText = err instanceof Error ? err.message : "Import failed.";
    }
    await renderRatingsView(container, ctx);
  });

  const importBtn = el("button", { type: "button", class: "text-action-btn" }, "Import JSON backup");
  importBtn.addEventListener("click", () => importInput.click());

  wrap.append(
    el("div", { class: "export-grid" }, lbBtn, imdbBtn, crBtn, jsonBtn),
    el("div", { class: "score-footer-row" }, importInput, importBtn)
  );

  if (noticeText) {
    wrap.append(el("div", { class: "notice-bar", role: "status" }, noticeText));
  }

  // Filter/Sort bar for My Ratings
  if (active.length > 0) {
    const mineVal = el("span", { class: "filter-value" }, minMineState > 0 ? `${minMineState.toFixed(1)}+` : "Any");
    const mineRange = el("input", {
      type: "range",
      class: "range-input",
      min: "0",
      max: "5",
      step: "0.5",
      value: String(minMineState),
      "aria-label": "Minimum personal rating",
    }) as HTMLInputElement;
    mineRange.addEventListener("input", () => {
      minMineState = Number.parseFloat(mineRange.value);
      void renderRatingsView(container, ctx);
    });

    const gSel = el("select", { class: "select-input", "aria-label": "Genre" }) as HTMLSelectElement;
    gSel.append(el("option", { value: "" }, "All"));
    for (const g of ctx.genres) {
      gSel.append(el("option", { value: String(g.id), selected: genreFilterState === String(g.id) }, g.name));
    }
    gSel.addEventListener("change", () => {
      genreFilterState = gSel.value;
      void renderRatingsView(container, ctx);
    });

    const sSel = el("select", { class: "select-input", "aria-label": "Sort ratings" }) as HTMLSelectElement;
    const opts: Array<[RatingSort, string]> = [
      ["updated", "Recently Rated"],
      ["mine", "My Rating"],
      ["imdb", "IMDb"],
      ["tmdb", "TMDB"],
      ["year", "Year"],
    ];
    for (const [v, l] of opts) {
      sSel.append(el("option", { value: v, selected: sortState === v }, l));
    }
    sSel.addEventListener("change", () => {
      sortState = sSel.value as RatingSort;
      void renderRatingsView(container, ctx);
    });

    wrap.append(
      el(
        "div",
        { class: "filter-grid" },
        el("label", { class: "filter-field" }, el("div", { class: "filter-label-row" }, el("span", {}, "My Rating"), mineVal), mineRange),
        el("label", { class: "filter-field" }, el("span", {}, "Genre"), gSel),
        el("label", { class: "filter-field" }, el("span", {}, "Sort"), sSel)
      )
    );
  }

  const gNum = genreFilterState ? Number.parseInt(genreFilterState, 10) : null;
  const rows: RatingRecord[] = active
    .filter((r) => (r.rating ?? 0) >= minMineState)
    .filter((r) => !gNum || (r.genreIds ?? []).includes(gNum))
    .sort((a, b) => {
      if (sortState === "mine") return (b.rating ?? -1) - (a.rating ?? -1);
      if (sortState === "imdb") {
        const ai = a.imdbId && liveImdb[a.imdbId] ? liveImdb[a.imdbId]![0] : -1;
        const bi = b.imdbId && liveImdb[b.imdbId] ? liveImdb[b.imdbId]![0] : -1;
        return bi - ai;
      }
      if (sortState === "tmdb") return (b.tmdbScore ?? -1) - (a.tmdbScore ?? -1);
      if (sortState === "year") return (b.year ?? -1) - (a.year ?? -1);
      return b.updatedAt.localeCompare(a.updatedAt);
    });

  const list = el("div", { class: "film-list" });
  if (rows.length === 0) {
    list.append(
      el("div", { class: "empty-state" }, active.length === 0 ? "No rated films yet." : "No ratings match those filters.")
    );
  } else {
    for (const rec of rows) {
      const thumbUrl = tmdbImageUrl(rec.posterPath ?? null, "w185");
      const imdbVal = rec.imdbId && liveImdb[rec.imdbId] ? liveImdb[rec.imdbId]![0] : null;
      const meta = [rec.year ? String(rec.year) : null, imdbVal !== null ? `IMDb ${imdbVal.toFixed(1)}` : null]
        .filter(Boolean)
        .join(" · ");

      const filmBtn = el(
        "button",
        { type: "button", class: "rating-film-btn" },
        el(
          "span",
          { class: "film-thumb-btn" },
          thumbUrl ? el("img", { src: thumbUrl, alt: "", loading: "lazy" }) : null
        ),
        el(
          "span",
          { class: "film-title-btn" },
          el("div", { class: "film-title-text" }, rec.title),
          el("div", { class: "film-year-text" }, meta || "—")
        )
      );
      filmBtn.addEventListener("click", () => ctx.onSelectMovie(rec.tmdbId, rec.title));

      const stars = createStarControl({
        value: rec.rating,
        compact: true,
        onChange: async (next) => {
          await saveMovieRating(rec, next);
          ctx.onDataChanged();
          if (next === null) {
            await renderRatingsView(container, ctx);
          }
        },
      });

      list.append(el("div", { class: "rating-row" }, filmBtn, stars));
    }
  }

  wrap.append(list);
  container.append(wrap);
}
