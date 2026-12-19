import type { MovieDetailResponse } from "../../shared/types";
import { createStarControl } from "../components/stars";
import { getRecord, saveCustomSourceScore, saveMovieRating } from "../lib/db";
import { el, tmdbImageUrl, wireDialogLightDismiss } from "../lib/dom";
import { createSourceMark } from "../lib/icons";
import {
  buildLookupUrl,
  getActiveSources,
  maxForScale,
  resolveScoreForMovie,
  type ScoreSourceDef,
  type SourcePreferences,
} from "../lib/sources";

export interface MovieViewContext {
  movie: MovieDetailResponse;
  sourcePrefs: SourcePreferences;
  inCompare: boolean;
  onToggleCompare: (movie: MovieDetailResponse) => void;
  onOpenSourcesModal: () => void;
  onDataChanged: () => void;
}

function openMovieInfoDialog(movie: MovieDetailResponse): void {
  const titleId = `info-title-${movie.tmdbId}`;
  const closeBtn = el("button", { type: "button", class: "btn btn-sm btn-ghost", "aria-label": "Close" }, "Close");

  const body = el("div", { class: "dialog-body" });

  if (movie.tagline) {
    body.append(el("p", { class: "info-tagline" }, `“${movie.tagline}”`));
  }

  body.append(
    el(
      "p",
      { class: "info-overview" },
      movie.overview ?? "No overview available for this film."
    )
  );

  const dl = el("dl", { class: "info-dl" });
  const rows: Array<[string, string | null]> = [
    ["Released", movie.releaseDate],
    ["Runtime", movie.runtime ? `${movie.runtime} min` : null],
    ["Director", movie.director],
    ["Genres", movie.genres.length > 0 ? movie.genres.map((g) => g.name).join(", ") : null],
    ["Cast", movie.cast.length > 0 ? movie.cast.join(", ") : null],
    ["Original", movie.originalTitle],
    ["IMDb ID", movie.imdbId],
  ];

  for (const [label, val] of rows) {
    if (!val) continue;
    dl.append(el("dt", {}, label), el("dd", {}, val));
  }
  body.append(dl);

  const dialog = el(
    "dialog",
    { class: "app-dialog", "aria-labelledby": titleId },
    el("div", { class: "dialog-head" }, el("h2", { id: titleId, class: "dialog-title" }, movie.title), closeBtn),
    body
  );

  wireDialogLightDismiss(dialog);
  closeBtn.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());

  document.body.append(dialog);
  dialog.showModal();
}

function openCustomScoreDialog(
  source: ScoreSourceDef,
  movie: MovieDetailResponse,
  currentVal: number | undefined,
  onSave: (val: number | null) => void
): void {
  const titleId = `custom-score-${source.id}`;
  const max = maxForScale(source.scale);
  const step = source.scale === "5" || source.scale === "10" ? "0.1" : "1";

  const input = el("input", {
    type: "number",
    class: "text-input",
    min: "0",
    max: String(max),
    step,
    value: currentVal !== undefined ? String(currentVal) : "",
    placeholder: `0 – ${max}`,
    "aria-label": `${source.label} score`,
  }) as HTMLInputElement;

  const saveBtn = el("button", { type: "submit", class: "btn btn-solid" }, "Save");
  const clearBtn = el("button", { type: "button", class: "btn btn-ghost" }, "Clear");
  const closeBtn = el("button", { type: "button", class: "btn btn-sm btn-ghost" }, "Close");

  const lookupUrl = buildLookupUrl(source, movie);

  const form = el(
    "form",
    { class: "dialog-body" },
    el("label", { class: "filter-field" }, `Enter ${source.label} score (0–${max})`, input),
    lookupUrl
      ? el(
          "a",
          {
            href: lookupUrl,
            target: "_blank",
            rel: "noopener noreferrer",
            class: "text-action-btn",
          },
          `Look up on ${source.label} ↗`
        )
      : null,
    el("div", { class: "page-head" }, clearBtn, saveBtn)
  );

  const dialog = el(
    "dialog",
    { class: "app-dialog", "aria-labelledby": titleId },
    el("div", { class: "dialog-head" }, el("h2", { id: titleId, class: "dialog-title" }, source.label), closeBtn),
    form
  );

  wireDialogLightDismiss(dialog);
  closeBtn.addEventListener("click", () => dialog.close());
  clearBtn.addEventListener("click", () => {
    onSave(null);
    dialog.close();
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const trimmed = input.value.trim();
    if (!trimmed) {
      onSave(null);
      dialog.close();
      return;
    }
    const parsed = Number.parseFloat(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > max) return;
    onSave(parsed);
    dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove());

  document.body.append(dialog);
  dialog.showModal();
  input.focus();
}

export async function renderMovieView(
  container: HTMLElement,
  ctx: MovieViewContext
): Promise<void> {
  const { movie } = ctx;
  const saved = await getRecord(movie.tmdbId);

  // Refresh cached snapshot metadata silently if user already rated this movie
  if (saved) {
    void saveMovieRating(
      {
        tmdbId: movie.tmdbId,
        imdbId: movie.imdbId,
        title: movie.title,
        year: movie.year,
        posterPath: movie.posterPath,
        genreIds: movie.genres.map((g) => g.id),
        tmdbScore: movie.scores.tmdb?.value ?? null,
      },
      saved.rating
    );
  }

  container.textContent = "";

  // Soft atmospheric backdrop (native <img>, zero inline style attributes)
  const backdropUrl = tmdbImageUrl(movie.backdropPath, "w1280");
  if (backdropUrl) {
    const wash = el(
      "div",
      { class: "backdrop-wash", "aria-hidden": "true" },
      el("img", { src: backdropUrl, alt: "", class: "backdrop-img", decoding: "async" })
    );
    container.append(wash);
  }

  const page = el("div", { class: "container movie-page" });

  // Poster (clickable -> Movie Info dialog) + Title lockup
  const posterUrl = tmdbImageUrl(movie.posterPath, "w342");
  const posterBtn = el(
    "button",
    {
      type: "button",
      class: "poster-trigger",
      "aria-label": `Show info about ${movie.title}`,
      title: "Click for movie info",
    },
    posterUrl
      ? el("img", { src: posterUrl, alt: `${movie.title} poster`, fetchpriority: "high" })
      : el("div", { class: "poster-fallback" }, movie.title),
    el("span", { class: "poster-hint", "aria-hidden": "true" }, "Info")
  );
  posterBtn.addEventListener("click", () => openMovieInfoDialog(movie));

  const metaParts: string[] = [];
  if (movie.year) metaParts.push(String(movie.year));
  if (movie.director) metaParts.push(movie.director);

  const hero = el(
    "div",
    { class: "movie-hero" },
    posterBtn,
    el(
      "div",
      { class: "movie-title-col" },
      metaParts.length > 0 ? el("div", { class: "movie-meta" }, metaParts.join(" · ")) : null,
      el("h1", { class: "movie-title" }, movie.title)
    )
  );

  // Symmetric Hairline Score Grid
  const activeSources = getActiveSources(ctx.sourcePrefs);
  const scoreGrid = el("div", { class: "score-grid" });
  const customMap = saved?.customScores ?? {};

  for (const src of activeSources) {
    const resolved = resolveScoreForMovie(src, movie, customMap);
    const lookupUrl = buildLookupUrl(src, movie);

    const head = el(
      "div",
      { class: "score-cell-head" },
      el("span", { class: "score-brand" }, createSourceMark(src.id), el("span", { class: "score-label" }, src.label)),
      lookupUrl
        ? el(
            "a",
            {
              href: lookupUrl,
              target: "_blank",
              rel: "noopener noreferrer",
              class: "score-link",
              "aria-label": `Open ${src.label} for ${movie.title}`,
              title: `Open ${src.label}`,
            },
            "↗"
          )
        : null
    );

    const numSpan = el(
      "span",
      { class: resolved.text === "—" ? "score-num is-empty" : "score-num" },
      resolved.text
    );
    const unitSpan = resolved.unit ? el("span", { class: "score-unit" }, resolved.unit) : null;

    let valEl: HTMLElement;
    if (!src.core) {
      // Extra/custom sites (IGN, Amazon, etc.) can also be tapped to enter/edit a score
      const editBtn = el(
        "button",
        {
          type: "button",
          class: "score-edit-btn",
          title: `Set ${src.label} score`,
          "aria-label": `Set ${src.label} score`,
        },
        numSpan,
        unitSpan
      );
      editBtn.addEventListener("click", () => {
        openCustomScoreDialog(src, movie, customMap[src.id], async (nextVal) => {
          await saveCustomSourceScore(
            {
              tmdbId: movie.tmdbId,
              imdbId: movie.imdbId,
              title: movie.title,
              year: movie.year,
              posterPath: movie.posterPath,
              genreIds: movie.genres.map((g) => g.id),
              tmdbScore: movie.scores.tmdb?.value ?? null,
            },
            src.id,
            nextVal
          );
          ctx.onDataChanged();
          await renderMovieView(container, ctx);
        });
      });
      valEl = el("div", { class: "score-val-row" }, editBtn);
    } else {
      valEl = el("div", { class: "score-val-row" }, numSpan, unitSpan);
    }

    const bar = el("progress", {
      class: resolved.normalized > 0 ? "score-bar" : "score-bar is-muted",
      value: String(resolved.normalized),
      max: "100",
      "aria-label": `${src.label} score bar`,
    });

    scoreGrid.append(el("div", { class: "score-cell" }, head, valEl, bar));
  }

  const addSourcesBtn = el(
    "button",
    { type: "button", class: "text-action-btn" },
    "+ Add score sites"
  );
  addSourcesBtn.addEventListener("click", () => ctx.onOpenSourcesModal());

  const scoreSection = el(
    "section",
    { class: "score-section", "aria-label": "Movie scores" },
    scoreGrid,
    el("div", { class: "score-footer-row" }, addSourcesBtn)
  );

  // Personal Rating (0–5 step 0.5) + Compare Action Bar
  const stars = createStarControl({
    value: saved?.rating ?? null,
    onChange: async (nextRating) => {
      await saveMovieRating(
        {
          tmdbId: movie.tmdbId,
          imdbId: movie.imdbId,
          title: movie.title,
          year: movie.year,
          posterPath: movie.posterPath,
          genreIds: movie.genres.map((g) => g.id),
          tmdbScore: movie.scores.tmdb?.value ?? null,
        },
        nextRating
      );
      ctx.onDataChanged();
    },
  });

  const cmpBtn = el(
    "button",
    { type: "button", class: ctx.inCompare ? "btn btn-accent" : "btn btn-solid" },
    ctx.inCompare ? "In Compare" : "+ Compare"
  );
  cmpBtn.addEventListener("click", () => ctx.onToggleCompare(movie));

  const actionBar = el(
    "section",
    { class: "action-bar", "aria-label": "Your rating and compare" },
    el("div", { class: "rate-block" }, el("span", { class: "score-label" }, "Your Rating"), stars),
    cmpBtn
  );

  page.append(hero, scoreSection, actionBar);
  container.append(page);
}
