import "./styles/tokens.css";
import "./styles/app.css";

import type { GenreItem, MovieDetailResponse, SearchResultItem, SuggestItem } from "../shared/types";
import {
  apiGetCompareMovies,
  apiGetConfig,
  apiGetGenres,
  apiGetMovie,
  apiSearch,
  apiSuggest,
} from "./lib/api";
import { getActiveRatings } from "./lib/db";
import {
  getStoredClientIdOverride,
  isDriveSignedIn,
  signInWithGoogle,
  syncWithGoogleDrive,
} from "./lib/drive";
import { el, svgEl, tmdbImageUrl } from "./lib/dom";
import { loadSourcePreferences, type SourcePreferences } from "./lib/sources";
import { applyTheme, getSavedTheme, initThemeSync, THEMES, type ThemeId } from "./lib/theme";
import { renderCompareView } from "./views/compare";
import { renderMovieView } from "./views/movie";
import { renderRatingsView } from "./views/ratings";
import { renderSearchView, type FilterState } from "./views/search";
import { openSettingsDialog, openSourcesDialog } from "./views/settings";

type Route =
  | { kind: "home" }
  | { kind: "search"; query: string }
  | { kind: "movie"; tmdbId: number }
  | { kind: "compare"; ids: number[] }
  | { kind: "ratings" };

const COMPARE_STORAGE_KEY = "scorethis:compare";

function loadCompareIds(): number[] {
  try {
    const raw = localStorage.getItem(COMPARE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n > 0)
      .slice(0, 4);
  } catch {
    return [];
  }
}

function saveCompareIds(ids: number[]): void {
  try {
    localStorage.setItem(COMPARE_STORAGE_KEY, JSON.stringify(ids.slice(0, 4)));
  } catch {
    // Non-fatal
  }
}

function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}

function parseRoute(pathname: string, search: string): Route {
  const params = new URLSearchParams(search);
  const movieMatch = /^\/movie\/(\d{1,9})(?:-|$)/.exec(pathname);
  if (movieMatch && movieMatch[1]) {
    return { kind: "movie", tmdbId: Number.parseInt(movieMatch[1], 10) };
  }
  if (pathname === "/search") {
    return { kind: "search", query: (params.get("q") ?? "").trim() };
  }
  if (pathname === "/compare") {
    const rawIds = (params.get("ids") ?? "")
      .split(",")
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isInteger(n) && n > 0)
      .slice(0, 4);
    return { kind: "compare", ids: rawIds };
  }
  if (pathname === "/ratings") {
    return { kind: "ratings" };
  }
  return { kind: "home" };
}

class ScoreThisApp {
  private route: Route = parseRoute(location.pathname, location.search);
  private compareIds: number[] = loadCompareIds();
  private sourcePrefs: SourcePreferences = loadSourcePreferences();
  private genres: GenreItem[] = [];
  private popularItems: SearchResultItem[] = [];
  private searchItems: SearchResultItem[] = [];
  private searchLoadedQuery: string | null = null;
  private filterState: FilterState = {
    minImdb: 0,
    minTmdb: 0,
    minYear: "",
    genreId: "",
    sort: "relevance",
  };
  private serverGoogleClientId: string | null = null;
  private ratingsCount = 0;
  private activeMovie: MovieDetailResponse | null = null;
  private syncTimer: number | null = null;
  private routeAbort: AbortController | null = null;

  // Shell DOM refs
  private mainEl!: HTMLElement;
  private compareTrayEl!: HTMLElement;
  private compareTrayLabelEl!: HTMLElement;
  private footerThemePillsEl!: HTMLElement;
  private searchInputEl!: HTMLInputElement;
  private suggestBoxEl!: HTMLElement;
  private desktopNavBtns = new Map<string, HTMLButtonElement>();
  private mobileNavBtns = new Map<string, HTMLButtonElement>();
  private compareCountEls: HTMLElement[] = [];
  private ratingsCountEls: HTMLElement[] = [];

  async init(): Promise<void> {
    initThemeSync(() => this.renderFooterThemePills());
    this.mountShell();

    window.addEventListener("popstate", () => {
      this.route = parseRoute(location.pathname, location.search);
      void this.renderRoute();
    });

    window.addEventListener("focus", () => {
      if (isDriveSignedIn()) {
        void syncWithGoogleDrive().then(() => this.refreshRatingsCount()).catch(() => {});
      }
    });

    // Bootstrap public config, genres, and local count in parallel
    await Promise.all([
      apiGetConfig()
        .then((cfg) => {
          this.serverGoogleClientId = cfg.googleClientId;
        })
        .catch(() => {}),
      apiGetGenres()
        .then((g) => {
          this.genres = g;
        })
        .catch(() => {}),
      this.refreshRatingsCount(),
    ]);

    await this.renderRoute();
  }

  private async refreshRatingsCount(): Promise<void> {
    try {
      const active = await getActiveRatings();
      this.ratingsCount = active.length;
    } catch {
      this.ratingsCount = 0;
    }
    this.updateCounters();
  }

  private scheduleDriveSync(): void {
    if (!isDriveSignedIn()) return;
    if (this.syncTimer !== null) window.clearTimeout(this.syncTimer);
    this.syncTimer = window.setTimeout(() => {
      void syncWithGoogleDrive().catch(() => {});
    }, 5000);
  }

  private async triggerDriveSync(): Promise<void> {
    const clientId = getStoredClientIdOverride() ?? this.serverGoogleClientId;
    if (!isDriveSignedIn()) {
      if (!clientId) {
        throw new Error("Add a Google OAuth Client ID in Settings first.");
      }
      await signInWithGoogle(clientId);
    }
    await syncWithGoogleDrive();
    await this.refreshRatingsCount();
  }

  private navigate(path: string): void {
    if (location.pathname + location.search !== path) {
      history.pushState(null, "", path);
    }
    this.route = parseRoute(location.pathname, location.search);
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    void this.renderRoute();
  }

  private openMovie(tmdbId: number, title?: string): void {
    const slug = title ? `-${slugify(title)}` : "";
    this.navigate(`/movie/${tmdbId}${slug}`);
  }

  private toggleCompare(tmdbId: number): void {
    const idx = this.compareIds.indexOf(tmdbId);
    if (idx >= 0) {
      this.compareIds.splice(idx, 1);
    } else if (this.compareIds.length < 4) {
      this.compareIds.push(tmdbId);
    }
    saveCompareIds(this.compareIds);
    this.updateCounters();
  }

  private updateCounters(): void {
    for (const node of this.compareCountEls) {
      node.textContent = String(this.compareIds.length);
    }
    for (const node of this.ratingsCountEls) {
      node.textContent = String(this.ratingsCount);
    }

    const showTray = this.compareIds.length > 0 && this.route.kind !== "compare";
    this.compareTrayEl.classList.toggle("is-visible", showTray);
    this.compareTrayLabelEl.textContent = `${this.compareIds.length}/4 films selected`;
  }

  private updateNavHighlight(): void {
    const activeKey =
      this.route.kind === "home" || this.route.kind === "movie" ? "home" : this.route.kind;
    for (const [key, btn] of this.desktopNavBtns) {
      if (key === activeKey) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    }
    for (const [key, btn] of this.mobileNavBtns) {
      if (key === activeKey) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    }
  }

  private mountShell(): void {
    const root = document.getElementById("app")!;
    root.textContent = "";

    const brandBtn = el(
      "button",
      { type: "button", class: "brand-btn" },
      el("span", { class: "brand-dot", "aria-hidden": "true" }),
      "Score This"
    );
    brandBtn.addEventListener("click", () => this.navigate("/"));

    // Type-ahead Search Combobox
    const searchIcon = svgEl(
      "svg",
      { class: "search-icon", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.75", "aria-hidden": "true" },
      svgEl("circle", { cx: "11", cy: "11", r: "7.5" }),
      svgEl("path", { d: "M20 20l-3.6-3.6", "stroke-linecap": "round" })
    );

    this.searchInputEl = el("input", {
      type: "search",
      class: "search-input",
      placeholder: "Search any film…",
      autocomplete: "off",
      role: "combobox",
      "aria-autocomplete": "list",
      "aria-expanded": "false",
      "aria-controls": "suggest-listbox",
      "aria-label": "Search films",
    }) as HTMLInputElement;

    this.suggestBoxEl = el("div", {
      id: "suggest-listbox",
      class: "suggest-dropdown",
      role: "listbox",
      hidden: true,
    });

    this.wireSearchCombobox();

    const searchWrap = el(
      "div",
      { class: "search-wrap" },
      el("div", { class: "search-box" }, searchIcon, this.searchInputEl, el("kbd", { class: "search-kbd", "aria-hidden": "true" }, "/")),
      this.suggestBoxEl
    );

    // Desktop Nav
    const makeDesktopBtn = (key: string, label: string, countRef?: "compare" | "ratings", onClick?: () => void) => {
      const countEl = countRef ? el("span", { class: "nav-count" }, "0") : null;
      if (countEl && countRef === "compare") this.compareCountEls.push(countEl);
      if (countEl && countRef === "ratings") this.ratingsCountEls.push(countEl);
      const btn = el("button", { type: "button", class: "nav-btn" }, label, countEl);
      if (onClick) btn.addEventListener("click", onClick);
      this.desktopNavBtns.set(key, btn);
      return btn;
    };

    const desktopNav = el(
      "nav",
      { class: "desktop-nav", "aria-label": "Primary" },
      makeDesktopBtn("search", "Filter", undefined, () => this.navigate("/search")),
      makeDesktopBtn("compare", "Compare", "compare", () =>
        this.navigate(this.compareIds.length > 0 ? `/compare?ids=${this.compareIds.join(",")}` : "/compare")
      ),
      makeDesktopBtn("ratings", "Ratings", "ratings", () => this.navigate("/ratings"))
    );

    const header = el(
      "header",
      { class: "site-header" },
      el("div", { class: "container header-inner" }, brandBtn, searchWrap, desktopNav)
    );

    this.mainEl = el("main", { class: "app-main" });

    // Desktop Compare Tray
    this.compareTrayLabelEl = el("span", { class: "font-mono" }, "");
    const trayOpenBtn = el("button", { type: "button", class: "btn btn-sm btn-solid" }, "Compare");
    trayOpenBtn.addEventListener("click", () => this.navigate(`/compare?ids=${this.compareIds.join(",")}`));
    const trayClearBtn = el("button", { type: "button", class: "btn btn-sm btn-ghost" }, "Clear");
    trayClearBtn.addEventListener("click", () => {
      this.compareIds = [];
      saveCompareIds([]);
      this.updateCounters();
      void this.renderRoute();
    });
    this.compareTrayEl = el(
      "div",
      { class: "compare-tray", role: "region", "aria-label": "Selected films to compare" },
      this.compareTrayLabelEl,
      trayOpenBtn,
      trayClearBtn
    );

    // Bottom Footer with Themes & Settings
    this.footerThemePillsEl = el("div", { class: "theme-pills", role: "group", "aria-label": "Theme" });
    this.renderFooterThemePills();

    const sourcesFootBtn = el("button", { type: "button", class: "text-action-btn" }, "Score Sites");
    sourcesFootBtn.addEventListener("click", () => this.openSources());

    const settingsFootBtn = el("button", { type: "button", class: "btn btn-sm" }, "Settings");
    settingsFootBtn.addEventListener("click", () => this.openSettings());

    const footer = el(
      "footer",
      { class: "site-footer" },
      el(
        "div",
        { class: "container footer-inner" },
        el("span", {}, "Score This · TMDB · IMDb · MDBList"),
        el("div", { class: "footer-controls" }, this.footerThemePillsEl, sourcesFootBtn, settingsFootBtn)
      )
    );

    // Phone Bottom Tab Bar
    const makeMobBtn = (
      key: string,
      label: string,
      iconPath: string,
      countRef: "compare" | "ratings" | null,
      onClick: () => void
    ) => {
      const svg = svgEl(
        "svg",
        { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.6", "aria-hidden": "true" },
        svgEl("path", { d: iconPath, "stroke-linecap": "round", "stroke-linejoin": "round" })
      );
      const countEl = countRef ? el("span", { class: "font-mono" }, "0") : null;
      if (countEl && countRef === "compare") this.compareCountEls.push(countEl);
      if (countEl && countRef === "ratings") this.ratingsCountEls.push(countEl);
      const labelNode = countEl
        ? el("span", {}, `${label} (`, countEl, ")")
        : el("span", {}, label);
      const btn = el("button", { type: "button", class: "mob-nav-btn" }, svg, labelNode);
      btn.addEventListener("click", onClick);
      this.mobileNavBtns.set(key, btn);
      return btn;
    };

    const mobileNav = el(
      "nav",
      { class: "mobile-nav", "aria-label": "Mobile navigation" },
      el(
        "div",
        { class: "mobile-nav-grid" },
        makeMobBtn("home", "Home", "M3 10.5L12 3l9 7.5V20a1 1 0 01-1 1h-5.5v-6.5h-5V21H4a1 1 0 01-1-1v-9.5z", null, () =>
          this.navigate("/")
        ),
        makeMobBtn("search", "Filter", "M4 6h16M7 12h10M10 18h4", null, () => this.navigate("/search")),
        makeMobBtn("compare", "Compare", "M9 4v16M15 4v16M4 12h16", "compare", () =>
          this.navigate(this.compareIds.length > 0 ? `/compare?ids=${this.compareIds.join(",")}` : "/compare")
        ),
        makeMobBtn("ratings", "Ratings", "M12 3l2.8 5.8 6.4.9-4.6 4.5 1.1 6.3L12 17.5 6.3 20.5l1.1-6.3-4.6-4.5 6.4-.9L12 3z", "ratings", () =>
          this.navigate("/ratings")
        )
      )
    );

    const shell = el("div", { class: "app-shell" }, header, this.mainEl, footer, this.compareTrayEl, mobileNav);
    root.append(shell);
  }

  private renderFooterThemePills(): void {
    if (!this.footerThemePillsEl) return;
    const current = getSavedTheme();
    this.footerThemePillsEl.textContent = "";
    for (const t of THEMES) {
      const btn = el(
        "button",
        {
          type: "button",
          class: "theme-pill",
          "aria-pressed": current === t.id ? "true" : "false",
        },
        el("span", { class: `swatch-dot swatch-${t.id}`, "aria-hidden": "true" }),
        t.label
      );
      btn.addEventListener("click", () => {
        applyTheme(t.id, true);
        this.renderFooterThemePills();
      });
      this.footerThemePillsEl.append(btn);
    }
  }

  private openSources(): void {
    openSourcesDialog(this.sourcePrefs, (next) => {
      this.sourcePrefs = next;
      void this.renderRoute();
    });
  }

  private openSettings(): void {
    openSettingsDialog({
      sourcePrefs: this.sourcePrefs,
      serverGoogleClientId: this.serverGoogleClientId,
      onThemeChange: (_t: ThemeId) => this.renderFooterThemePills(),
      onSourcesChange: (next) => {
        this.sourcePrefs = next;
        void this.renderRoute();
      },
      onTriggerDriveSync: () => this.triggerDriveSync(),
    });
  }

  private wireSearchCombobox(): void {
    let debounceTimer: number | null = null;
    let suggestAbort: AbortController | null = null;
    let suggestions: SuggestItem[] = [];
    let highlighted = -1;

    const closeDropdown = () => {
      this.suggestBoxEl.hidden = true;
      this.searchInputEl.setAttribute("aria-expanded", "false");
      highlighted = -1;
    };

    const renderDropdown = (q: string) => {
      this.suggestBoxEl.textContent = "";
      if (suggestions.length === 0) {
        this.suggestBoxEl.append(el("div", { class: "suggest-empty" }, "No matching films"));
      } else {
        suggestions.forEach((item, idx) => {
          const thumbUrl = tmdbImageUrl(item.posterPath, "w185");
          const row = el(
            "button",
            {
              type: "button",
              class: "suggest-item",
              role: "option",
              "aria-selected": idx === highlighted ? "true" : "false",
            },
            el("span", { class: "suggest-thumb" }, thumbUrl ? el("img", { src: thumbUrl, alt: "" }) : null),
            el("span", { class: "suggest-title" }, item.title),
            el("span", { class: "suggest-year" }, item.year ? String(item.year) : "")
          );
          row.addEventListener("click", () => {
            closeDropdown();
            this.searchInputEl.value = "";
            this.openMovie(item.tmdbId, item.title);
          });
          this.suggestBoxEl.append(row);
        });
      }

      const seeAll = el("button", { type: "button", class: "suggest-see-all" }, `Filter all results for “${q}” →`);
      seeAll.addEventListener("click", () => {
        closeDropdown();
        this.navigate(`/search?q=${encodeURIComponent(q)}`);
      });
      this.suggestBoxEl.append(seeAll);
      this.suggestBoxEl.hidden = false;
      this.searchInputEl.setAttribute("aria-expanded", "true");
    };

    this.searchInputEl.addEventListener("input", () => {
      const q = this.searchInputEl.value.trim();
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      if (q.length < 2) {
        suggestAbort?.abort();
        closeDropdown();
        return;
      }
      debounceTimer = window.setTimeout(async () => {
        suggestAbort?.abort();
        suggestAbort = new AbortController();
        try {
          suggestions = await apiSuggest(q, suggestAbort.signal);
          highlighted = -1;
          renderDropdown(q);
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") return;
          closeDropdown();
        }
      }, 200);
    });

    this.searchInputEl.addEventListener("keydown", (e) => {
      const q = this.searchInputEl.value.trim();
      if (e.key === "ArrowDown" && !this.suggestBoxEl.hidden && suggestions.length > 0) {
        e.preventDefault();
        highlighted = (highlighted + 1) % suggestions.length;
        renderDropdown(q);
      } else if (e.key === "ArrowUp" && !this.suggestBoxEl.hidden && suggestions.length > 0) {
        e.preventDefault();
        highlighted = highlighted <= 0 ? suggestions.length - 1 : highlighted - 1;
        renderDropdown(q);
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (highlighted >= 0 && suggestions[highlighted]) {
          const picked = suggestions[highlighted]!;
          closeDropdown();
          this.searchInputEl.value = "";
          this.openMovie(picked.tmdbId, picked.title);
        } else if (q.length > 0) {
          closeDropdown();
          this.searchInputEl.blur();
          this.navigate(`/search?q=${encodeURIComponent(q)}`);
        }
      } else if (e.key === "Escape") {
        closeDropdown();
      }
    });

    document.addEventListener("click", (e) => {
      const target = e.target as Node;
      if (!this.suggestBoxEl.contains(target) && target !== this.searchInputEl) {
        closeDropdown();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (
        e.key === "/" &&
        document.activeElement !== this.searchInputEl &&
        !(document.activeElement instanceof HTMLInputElement) &&
        !(document.activeElement instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        this.searchInputEl.focus();
      }
    });
  }

  private async renderHomeView(signal: AbortSignal): Promise<void> {
    this.mainEl.textContent = "";
    const wrap = el("div", { class: "container home-wrap" });

    const spotlightSlot = el("section", { "aria-label": "Featured film" });
    const gridSection = el("section", { "aria-label": "Popular films" });
    const filterAllBtn = el("button", { type: "button", class: "text-action-btn" }, "Filter & sort all →");
    filterAllBtn.addEventListener("click", () => this.navigate("/search"));

    gridSection.append(
      el("div", { class: "poster-strip-header" }, el("h2", { class: "section-kicker" }, "Popular Now"), filterAllBtn)
    );

    const grid = el("div", { class: "poster-grid" });
    gridSection.append(grid);
    wrap.append(spotlightSlot, gridSection);
    this.mainEl.append(wrap);

    if (this.popularItems.length === 0) {
      try {
        const res = await apiSearch("", 1, signal);
        this.popularItems = res.results;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        grid.replaceWith(el("div", { class: "error-bar" }, "Start typing above to search any film."));
        return;
      }
    }

    // Cinematic Spotlight Hero from top film with backdrop
    const heroFilm = this.popularItems.find((m) => m.backdropPath) ?? this.popularItems[0];
    if (heroFilm) {
      const bgUrl = tmdbImageUrl(heroFilm.backdropPath, "w1280");
      const posterUrl = tmdbImageUrl(heroFilm.posterPath, "w342");
      const heroScore = heroFilm.imdbScore ?? heroFilm.tmdbScore;
      const openBtn = el("button", { type: "button", class: "btn btn-solid spotlight-cta" }, "View All Scores");
      openBtn.addEventListener("click", () => this.openMovie(heroFilm.tmdbId, heroFilm.title));

      const spotlight = el(
        "div",
        { class: "spotlight-card" },
        bgUrl ? el("img", { src: bgUrl, alt: "", class: "spotlight-bg", fetchpriority: "high" }) : null,
        el("div", { class: "spotlight-scrim", "aria-hidden": "true" }),
        el(
          "div",
          { class: "spotlight-content" },
          el(
            "div",
            { class: "spotlight-poster" },
            posterUrl
              ? el("img", { src: posterUrl, alt: heroFilm.title })
              : el("div", { class: "poster-fallback" }, heroFilm.title)
          ),
          el(
            "div",
            { class: "spotlight-meta" },
            el("span", { class: "spotlight-kicker" }, "Spotlight"),
            el("h1", { class: "spotlight-title" }, heroFilm.title),
            el(
              "div",
              { class: "spotlight-sub" },
              heroFilm.year ? el("span", {}, String(heroFilm.year)) : null,
              heroScore !== null ? el("span", {}, `IMDb ${heroScore.toFixed(1)}`) : null
            )
          ),
          openBtn
        )
      );
      spotlightSlot.append(spotlight);
    }

    const shelfItems = heroFilm
      ? this.popularItems.filter((m) => m.tmdbId !== heroFilm.tmdbId).slice(0, 8)
      : this.popularItems.slice(0, 8);

    for (const m of shelfItems) {
      const posterUrl = tmdbImageUrl(m.posterPath, "w342");
      const score = m.imdbScore ?? m.tmdbScore;
      const card = el(
        "button",
        { type: "button", class: "poster-card" },
        el(
          "div",
          { class: "poster-card-frame" },
          posterUrl
            ? el("img", { src: posterUrl, alt: m.title, loading: "lazy" })
            : el("div", { class: "poster-fallback" }, m.title),
          score !== null ? el("span", { class: "poster-score-tag" }, score.toFixed(1)) : null
        ),
        el("div", { class: "poster-card-title" }, m.title),
        el("div", { class: "poster-card-meta" }, el("span", {}, m.year ? String(m.year) : "—"))
      );
      card.addEventListener("click", () => this.openMovie(m.tmdbId, m.title));
      grid.append(card);
    }
  }

  private async renderRoute(): Promise<void> {
    this.routeAbort?.abort();
    this.routeAbort = new AbortController();
    const { signal } = this.routeAbort;

    this.updateNavHighlight();
    this.updateCounters();

    if (this.route.kind === "home") {
      document.title = "Score This";
      await this.renderHomeView(signal);
      return;
    }

    if (this.route.kind === "movie") {
      const id = this.route.tmdbId;
      this.mainEl.textContent = "";
      this.mainEl.append(el("div", { class: "container empty-state" }, "Loading film…"));
      try {
        const movie =
          this.activeMovie && this.activeMovie.tmdbId === id
            ? this.activeMovie
            : await apiGetMovie(id, signal);
        this.activeMovie = movie;
        document.title = `${movie.title} — Score This`;
        await renderMovieView(this.mainEl, {
          movie,
          sourcePrefs: this.sourcePrefs,
          inCompare: this.compareIds.includes(movie.tmdbId),
          onToggleCompare: (m) => {
            this.toggleCompare(m.tmdbId);
            void this.renderRoute();
          },
          onOpenSourcesModal: () => this.openSources(),
          onDataChanged: () => {
            void this.refreshRatingsCount();
            this.scheduleDriveSync();
          },
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        this.mainEl.textContent = "";
        this.mainEl.append(
          el("div", { class: "container page-wrap" }, el("div", { class: "error-bar" }, err instanceof Error ? err.message : "Could not load film."))
        );
      }
      return;
    }

    if (this.route.kind === "search") {
      const query = this.route.query;
      document.title = query ? `${query} — Score This` : "Filter — Score This";

      const draw = (loading: boolean, error: string | null) => {
        renderSearchView(this.mainEl, {
          query,
          items: this.searchItems,
          genres: this.genres,
          filters: this.filterState,
          compareIds: this.compareIds,
          loading,
          error,
          onFilterChange: (next) => {
            this.filterState = next;
            draw(false, null);
          },
          onSelectMovie: (id, title) => this.openMovie(id, title),
          onToggleCompare: (id) => {
            this.toggleCompare(id);
            draw(false, null);
          },
        });
      };

      if (this.searchLoadedQuery !== query) {
        draw(true, null);
        try {
          const res = await apiSearch(query, 1, signal);
          this.searchItems = res.results;
          this.searchLoadedQuery = query;
          draw(false, null);
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") return;
          draw(false, err instanceof Error ? err.message : "Search failed.");
        }
      } else {
        draw(false, null);
      }
      return;
    }

    if (this.route.kind === "compare") {
      document.title = "Compare — Score This";
      const ids = this.route.ids.length > 0 ? this.route.ids : this.compareIds;
      if (this.route.ids.length > 0) {
        this.compareIds = [...this.route.ids];
        saveCompareIds(this.compareIds);
        this.updateCounters();
      }
      if (ids.length === 0) {
        await renderCompareView(this.mainEl, {
          movies: [],
          sourcePrefs: this.sourcePrefs,
          loading: false,
          error: null,
          onSelectMovie: (id, title) => this.openMovie(id, title),
          onRemoveCompare: () => {},
          onClearAll: () => {},
        });
        return;
      }

      await renderCompareView(this.mainEl, {
        movies: [],
        sourcePrefs: this.sourcePrefs,
        loading: true,
        error: null,
        onSelectMovie: (id, title) => this.openMovie(id, title),
        onRemoveCompare: () => {},
        onClearAll: () => {},
      });

      try {
        const movies = await apiGetCompareMovies(ids, signal);
        await renderCompareView(this.mainEl, {
          movies,
          sourcePrefs: this.sourcePrefs,
          loading: false,
          error: null,
          onSelectMovie: (id, title) => this.openMovie(id, title),
          onRemoveCompare: (id) => {
            this.toggleCompare(id);
            const next = this.compareIds;
            this.navigate(next.length > 0 ? `/compare?ids=${next.join(",")}` : "/compare");
          },
          onClearAll: () => {
            this.compareIds = [];
            saveCompareIds([]);
            this.updateCounters();
            this.navigate("/compare");
          },
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        await renderCompareView(this.mainEl, {
          movies: [],
          sourcePrefs: this.sourcePrefs,
          loading: false,
          error: err instanceof Error ? err.message : "Could not load comparison.",
          onSelectMovie: (id, title) => this.openMovie(id, title),
          onRemoveCompare: () => {},
          onClearAll: () => {},
        });
      }
      return;
    }

    if (this.route.kind === "ratings") {
      document.title = "Ratings — Score This";
      await renderRatingsView(this.mainEl, {
        genres: this.genres,
        onSelectMovie: (id, title) => this.openMovie(id, title),
        onTriggerDriveSync: () => this.triggerDriveSync(),
        onDataChanged: () => {
          void this.refreshRatingsCount();
          this.scheduleDriveSync();
        },
      });
    }
  }
}

new ScoreThisApp().init();
