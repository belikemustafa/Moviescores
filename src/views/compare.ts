import type { MovieDetailResponse } from "../../shared/types";
import { getAllRecords } from "../lib/db";
import { el, tmdbImageUrl } from "../lib/dom";
import { getActiveSources, resolveScoreForMovie, type SourcePreferences } from "../lib/sources";

export interface CompareViewContext {
  movies: MovieDetailResponse[];
  sourcePrefs: SourcePreferences;
  loading: boolean;
  error: string | null;
  onSelectMovie: (tmdbId: number, title: string) => void;
  onRemoveCompare: (tmdbId: number) => void;
  onClearAll: () => void;
}

export async function renderCompareView(
  container: HTMLElement,
  ctx: CompareViewContext
): Promise<void> {
  const allRecords = await getAllRecords();
  const recordById = new Map(allRecords.map((r) => [r.tmdbId, r]));

  container.textContent = "";
  const wrap = el("div", { class: "container page-wrap" });

  const clearBtn =
    ctx.movies.length > 0
      ? el("button", { type: "button", class: "btn btn-sm btn-ghost" }, "Clear all")
      : null;
  clearBtn?.addEventListener("click", () => ctx.onClearAll());

  wrap.append(
    el("div", { class: "page-head" }, el("h1", { class: "page-title" }, "Compare"), clearBtn)
  );

  if (ctx.error) {
    wrap.append(el("div", { class: "error-bar" }, ctx.error));
    container.append(wrap);
    return;
  }

  if (ctx.loading) {
    wrap.append(el("div", { class: "empty-state" }, "Loading comparison…"));
    container.append(wrap);
    return;
  }

  if (ctx.movies.length === 0) {
    wrap.append(
      el("div", { class: "empty-state" }, "Add 2 to 4 films from Search or any film page to compare their scores.")
    );
    container.append(wrap);
    return;
  }

  const captionId = "compare-table-caption";
  const headRow = el("tr", {}, el("th", { scope: "col" }, "Source"));

  for (const m of ctx.movies) {
    const posterUrl = tmdbImageUrl(m.posterPath, "w185");
    const titleBtn = el("button", { type: "button", class: "compare-movie-btn" }, m.title);
    titleBtn.addEventListener("click", () => ctx.onSelectMovie(m.tmdbId, m.title));

    const rmBtn = el(
      "button",
      { type: "button", class: "compare-remove-btn", "aria-label": `Remove ${m.title}` },
      "×"
    );
    rmBtn.addEventListener("click", () => ctx.onRemoveCompare(m.tmdbId));

    headRow.append(
      el(
        "th",
        { scope: "col" },
        el(
          "div",
          { class: "compare-film-head" },
          el("div", { class: "compare-poster" }, posterUrl ? el("img", { src: posterUrl, alt: "" }) : null),
          el(
            "div",
            { class: "compare-head-meta" },
            el("div", { class: "compare-head-row" }, titleBtn, rmBtn),
            el("div", { class: "film-year-text" }, m.year ? String(m.year) : "—")
          )
        )
      )
    );
  }

  const tbody = el("tbody");
  const activeSources = getActiveSources(ctx.sourcePrefs);

  for (const src of activeSources) {
    const vals = ctx.movies.map((m) =>
      resolveScoreForMovie(src, m, recordById.get(m.tmdbId)?.customScores)
    );
    const maxNorm = Math.max(...vals.map((v) => v.normalized));
    const tr = el("tr", {}, el("th", { scope: "row" }, src.label));

    for (const v of vals) {
      const isTop = v.normalized > 0 && v.normalized === maxNorm && ctx.movies.length > 1;
      tr.append(
        el(
          "td",
          {},
          el("div", { class: isTop ? "compare-val is-top" : "compare-val" }, v.text),
          el("progress", {
            class: isTop ? "score-bar" : "score-bar is-muted",
            value: String(v.normalized),
            max: "100",
            "aria-label": `${src.label} normalized score`,
          })
        )
      );
    }
    tbody.append(tr);
  }

  // Personal Rating row
  const myVals = ctx.movies.map((m) => {
    const r = recordById.get(m.tmdbId)?.rating ?? null;
    return r === null
      ? { text: "—", normalized: 0 }
      : { text: `${r.toFixed(1)}`, normalized: Math.round(r * 20) };
  });
  const myMax = Math.max(...myVals.map((v) => v.normalized));
  const myRow = el("tr", {}, el("th", { scope: "row" }, "Yours"));
  for (const v of myVals) {
    const isTop = v.normalized > 0 && v.normalized === myMax && ctx.movies.length > 1;
    myRow.append(
      el(
        "td",
        {},
        el("div", { class: isTop ? "compare-val is-top" : "compare-val" }, v.text),
        el("progress", {
          class: isTop ? "score-bar" : "score-bar is-muted",
          value: String(v.normalized),
          max: "100",
          "aria-label": "Your rating normalized score",
        })
      )
    );
  }
  tbody.append(myRow);

  const table = el(
    "table",
    { class: "compare-table" },
    el("caption", { id: captionId, class: "sr-only" }, "Side-by-side film score comparison"),
    el("thead", {}, headRow),
    tbody
  );

  // Focusable accessible region per Modern Web Guidance responsive-table
  const region = el(
    "div",
    { class: "table-wrapper", tabindex: "0", role: "region", "aria-labelledby": captionId },
    table
  );

  wrap.append(region);
  container.append(wrap);
}
