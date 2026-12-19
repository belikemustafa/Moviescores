import { svgEl } from "./dom";

/**
 * Refined monochrome brand marks for core & optional movie score sites.
 */
export function createSourceMark(sourceId: string): SVGSVGElement {
  const base = {
    class: "source-mark",
    viewBox: "0 0 20 20",
    fill: "none",
    "aria-hidden": "true",
  };

  if (sourceId === "imdb") {
    return svgEl(
      "svg",
      base,
      svgEl("rect", { x: "1.5", y: "4", width: "17", height: "12", rx: "2.5", stroke: "currentColor", "stroke-width": "1.4" }),
      svgEl("path", { d: "M5 7.5v5M7.5 12.5v-5l1.8 3 1.8-3v5M13.5 7.5h1.5a1.5 1.5 0 010 3h-1.5m0-3v5h1.6a1.4 1.4 0 000-2.8", stroke: "currentColor", "stroke-width": "1.2", "stroke-linecap": "round", "stroke-linejoin": "round" })
    );
  }

  if (sourceId === "rtCritics") {
    return svgEl(
      "svg",
      base,
      svgEl("circle", { cx: "10", cy: "11.2", r: "5.8", stroke: "currentColor", "stroke-width": "1.4" }),
      svgEl("path", { d: "M10 5.4c.3-1.5 1.3-2.4 2.5-2.6M10 5.4C9 4 7.6 3.5 6.4 3.9M10 5.4v2", stroke: "currentColor", "stroke-width": "1.3", "stroke-linecap": "round" })
    );
  }

  if (sourceId === "rtAudience") {
    return svgEl(
      "svg",
      base,
      svgEl("path", { d: "M5 8.5h10l-1.2 8.2a1.2 1.2 0 01-1.2 1H7.4a1.2 1.2 0 01-1.2-1L5 8.5z", stroke: "currentColor", "stroke-width": "1.4", "stroke-linejoin": "round" }),
      svgEl("path", { d: "M6.5 8.5a2.2 2.2 0 013.5-2.6 2.2 2.2 0 013.5 2.6M8.5 8.5v9M11.5 8.5v9", stroke: "currentColor", "stroke-width": "1.25", "stroke-linecap": "round" })
    );
  }

  if (sourceId === "metacritic" || sourceId === "metacriticUser") {
    return svgEl(
      "svg",
      base,
      svgEl("rect", { x: "2.5", y: "2.5", width: "15", height: "15", rx: "3", stroke: "currentColor", "stroke-width": "1.4" }),
      svgEl("path", { d: "M6.2 13.5V6.8l3.8 4.4 3.8-4.4v6.7", stroke: "currentColor", "stroke-width": "1.45", "stroke-linecap": "round", "stroke-linejoin": "round" })
    );
  }

  if (sourceId === "letterboxd") {
    return svgEl(
      "svg",
      base,
      svgEl("circle", { cx: "5.5", cy: "10", r: "2.6", stroke: "currentColor", "stroke-width": "1.35" }),
      svgEl("circle", { cx: "10", cy: "10", r: "2.6", stroke: "currentColor", "stroke-width": "1.35" }),
      svgEl("circle", { cx: "14.5", cy: "10", r: "2.6", stroke: "currentColor", "stroke-width": "1.35" })
    );
  }

  if (sourceId === "tmdb") {
    return svgEl(
      "svg",
      base,
      svgEl("rect", { x: "2", y: "5", width: "16", height: "10", rx: "5", stroke: "currentColor", "stroke-width": "1.4" }),
      svgEl("circle", { cx: "7.5", cy: "10", r: "2", fill: "currentColor" }),
      svgEl("path", { d: "M11.5 10h3.2", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round" })
    );
  }

  return svgEl(
    "svg",
    base,
    svgEl("path", { d: "M10 3.2l2.1 4.3 4.7.7-3.4 3.3.8 4.7L10 13.9l-4.2 2.3.8-4.7-3.4-3.3 4.7-.7L10 3.2z", stroke: "currentColor", "stroke-width": "1.35", "stroke-linejoin": "round" })
  );
}
