import type { GenreItem, SearchResultItem } from "../../shared/types";
import { el, tmdbImageUrl } from "../lib/dom";

export interface FilterState {
  minImdb: number;
  minTmdb: number;
  minYear: string;
  genreId: string;
  sort: "relevance" | "imdb" | "tmdb" | "year";
}

export interface SearchViewContext {
  query: string;
  items: SearchResultItem[];
  genres: GenreItem[];
  filters: FilterState;
  compareIds: number[];
  loading: boolean;
  error: string | null;
  onFilterChange: (next: FilterState) => void;
  onSelectMovie: (tmdbId: number, title: string) => void;
  onToggleCompare: (tmdbId: number) => void;
}

export function renderSearchView(container: HTMLElement, ctx: SearchViewContext): void {
  container.textContent = "";

  const wrap = el("div", { class: "container page-wrap" });

  wrap.append(
    el(
      "div",
      { class: "page-head" },
      el("h1", { class: "page-title" }, ctx.query ? `“${ctx.query}”` : "Filter")
    )
  );

  // Filter Bar
  const imdbVal = el(
    "span",
    { class: "filter-value" },
    ctx.filters.minImdb > 0 ? `${ctx.filters.minImdb.toFixed(1)}+` : "Any"
  );
  const imdbInput = el("input", {
    type: "range",
    class: "range-input",
    min: "0",
    max: "9.5",
    step: "0.5",
    value: String(ctx.filters.minImdb),
    "aria-label": "Minimum IMDb score",
  }) as HTMLInputElement;
  imdbInput.addEventListener("input", () => {
    ctx.onFilterChange({ ...ctx.filters, minImdb: Number.parseFloat(imdbInput.value) });
  });

  const tmdbVal = el(
    "span",
    { class: "filter-value" },
    ctx.filters.minTmdb > 0 ? `${ctx.filters.minTmdb.toFixed(1)}+` : "Any"
  );
  const tmdbInput = el("input", {
    type: "range",
    class: "range-input",
    min: "0",
    max: "9.5",
    step: "0.5",
    value: String(ctx.filters.minTmdb),
    "aria-label": "Minimum TMDB score",
  }) as HTMLInputElement;
  tmdbInput.addEventListener("input", () => {
    ctx.onFilterChange({ ...ctx.filters, minTmdb: Number.parseFloat(tmdbInput.value) });
  });

  const yearInput = el("input", {
    type: "number",
    class: "text-input",
    min: "1900",
    max: "2030",
    placeholder: "Any",
    value: ctx.filters.minYear,
    "aria-label": "Minimum release year",
  }) as HTMLInputElement;
  yearInput.addEventListener("change", () => {
    ctx.onFilterChange({ ...ctx.filters, minYear: yearInput.value.trim() });
  });

  const genreSel = el("select", { class: "select-input", "aria-label": "Genre" }) as HTMLSelectElement;
  genreSel.append(el("option", { value: "" }, "All"));
  for (const g of ctx.genres) {
    const opt = el("option", { value: String(g.id), selected: ctx.filters.genreId === String(g.id) }, g.name);
    genreSel.append(opt);
  }
  genreSel.addEventListener("change", () => {
    ctx.onFilterChange({ ...ctx.filters, genreId: genreSel.value });
  });

  const sortSel = el("select", { class: "select-input", "aria-label": "Sort by" }) as HTMLSelectElement;
  const sorts: Array<[FilterState["sort"], string]> = [
    ["relevance", "Relevance"],
    ["imdb", "IMDb"],
    ["tmdb", "TMDB"],
    ["year", "Year"],
  ];
  for (const [val, label] of sorts) {
    sortSel.append(el("option", { value: val, selected: ctx.filters.sort === val }, label));
  }
  sortSel.addEventListener("change", () => {
    ctx.onFilterChange({ ...ctx.filters, sort: sortSel.value as FilterState["sort"] });
  });

  const filterBar = el(
    "div",
    { class: "filter-grid" },
    el("label", { class: "filter-field" }, el("div", { class: "filter-label-row" }, el("span", {}, "IMDb"), imdbVal), imdbInput),
    el("label", { class: "filter-field" }, el("div", { class: "filter-label-row" }, el("span", {}, "TMDB"), tmdbVal), tmdbInput),
    el("label", { class: "filter-field" }, el("span", {}, "From Year"), yearInput),
    el("label", { class: "filter-field" }, el("span", {}, "Genre"), genreSel),
    el("label", { class: "filter-field" }, el("span", {}, "Sort"), sortSel)
  );
  wrap.append(filterBar);

  if (ctx.error) {
    wrap.append(el("div", { class: "error-bar" }, ctx.error));
    container.append(wrap);
    return;
  }

  if (ctx.loading) {
    wrap.append(el("div", { class: "empty-state" }, "Loading films…"));
    container.append(wrap);
    return;
  }

  const minYearNum = ctx.filters.minYear ? Number.parseInt(ctx.filters.minYear, 10) : null;
  const genreNum = ctx.filters.genreId ? Number.parseInt(ctx.filters.genreId, 10) : null;

  const filtered = ctx.items
    .filter((m) => ctx.filters.minImdb === 0 || (m.imdbScore !== null && m.imdbScore >= ctx.filters.minImdb))
    .filter((m) => ctx.filters.minTmdb === 0 || (m.tmdbScore !== null && m.tmdbScore >= ctx.filters.minTmdb))
    .filter((m) => !minYearNum || (m.year !== null && m.year >= minYearNum))
    .filter((m) => !genreNum || m.genreIds.includes(genreNum));

  if (ctx.filters.sort !== "relevance") {
    filtered.sort((a, b) => {
      if (ctx.filters.sort === "imdb") return (b.imdbScore ?? -1) - (a.imdbScore ?? -1);
      if (ctx.filters.sort === "tmdb") return (b.tmdbScore ?? -1) - (a.tmdbScore ?? -1);
      return (b.year ?? -1) - (a.year ?? -1);
    });
  }

  const list = el("div", { class: "film-list" });
  list.append(
    el(
      "div",
      { class: "film-row-head", "aria-hidden": "true" },
      el("span", {}, ""),
      el("span", {}, "Film"),
      el("span", { class: "num-col" }, "IMDb"),
      el("span", { class: "num-col" }, "TMDB"),
      el("span", {}, "")
    )
  );

  if (filtered.length === 0) {
    list.append(el("div", { class: "empty-state" }, "No films match those filters."));
  } else {
    for (const m of filtered) {
      const thumbUrl = tmdbImageUrl(m.posterPath, "w185");
      const thumbBtn = el(
        "button",
        { type: "button", class: "film-thumb-btn", "aria-label": `Open ${m.title}` },
        thumbUrl ? el("img", { src: thumbUrl, alt: "", loading: "lazy" }) : null
      );
      thumbBtn.addEventListener("click", () => ctx.onSelectMovie(m.tmdbId, m.title));

      const titleBtn = el(
        "button",
        { type: "button", class: "film-title-btn" },
        el("div", { class: "film-title-text" }, m.title),
        el("div", { class: "film-year-text" }, m.year ? String(m.year) : "—")
      );
      titleBtn.addEventListener("click", () => ctx.onSelectMovie(m.tmdbId, m.title));

      const inCmp = ctx.compareIds.includes(m.tmdbId);
      const cmpBtn = el(
        "button",
        {
          type: "button",
          class: inCmp ? "btn btn-sm btn-accent" : "btn btn-sm",
          disabled: !inCmp && ctx.compareIds.length >= 4,
        },
        inCmp ? "Added" : "Compare"
      );
      cmpBtn.addEventListener("click", () => ctx.onToggleCompare(m.tmdbId));

      list.append(
        el(
          "div",
          { class: "film-row" },
          thumbBtn,
          titleBtn,
          el("div", { class: "num-col" }, m.imdbScore !== null ? m.imdbScore.toFixed(1) : "—"),
          el("div", { class: "num-col is-muted" }, m.tmdbScore !== null ? m.tmdbScore.toFixed(1) : "—"),
          cmpBtn
        )
      );
    }
  }

  wrap.append(list);
  container.append(wrap);
}
