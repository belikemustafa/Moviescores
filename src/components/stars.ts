import { el, svgEl } from "../lib/dom";

const STAR_PATH =
  "M12 2.4l2.92 6.03 6.64.92-4.83 4.65 1.18 6.6L12 17.44 6.09 20.6l1.18-6.6L2.44 9.35l6.64-.92L12 2.4z";

let clipSeq = 0;

export interface StarControlOptions {
  value: number | null;
  compact?: boolean;
  onChange: (next: number | null) => void;
}

export function createStarControl(opts: StarControlOptions): HTMLElement {
  let current = opts.value;
  let hoverVal: number | null = null;

  const starsRow = el("div", {
    class: "stars-row",
    role: "slider",
    tabindex: "0",
    "aria-label": "Your rating from 0 to 5 in 0.5 increments",
    "aria-valuemin": "0",
    "aria-valuemax": "5",
    "aria-valuenow": current !== null ? String(current) : "0",
  });

  const readout = el("span", { class: "rating-readout" });

  function render(displayVal: number | null): void {
    starsRow.textContent = "";
    const effective = displayVal ?? 0;

    for (let i = 1; i <= 5; i++) {
      const btn = el("button", {
        type: "button",
        class: opts.compact ? "star-btn is-compact" : "star-btn",
        "aria-label": `Rate ${i} out of 5`,
      });

      const clipId = `st-half-${++clipSeq}`;
      const svg = svgEl(
        "svg",
        { viewBox: "0 0 24 24", "aria-hidden": "true" },
        svgEl(
          "defs",
          {},
          svgEl("clipPath", { id: clipId }, svgEl("rect", { x: "0", y: "0", width: "12", height: "24" }))
        ),
        svgEl("path", {
          d: STAR_PATH,
          fill: "none",
          stroke: "currentColor",
          "stroke-opacity": "0.3",
          "stroke-width": "1.4",
        })
      );

      if (displayVal !== null) {
        if (effective >= i) {
          svg.append(svgEl("path", { d: STAR_PATH, fill: "var(--accent)" }));
        } else if (effective >= i - 0.5) {
          svg.append(
            svgEl("path", { d: STAR_PATH, fill: "var(--accent)", "clip-path": `url(#${clipId})` })
          );
        }
      }

      btn.append(svg);

      btn.addEventListener("mousemove", (e) => {
        const rect = btn.getBoundingClientRect();
        const candidate = e.clientX - rect.left < rect.width / 2 ? i - 0.5 : i;
        if (hoverVal !== candidate) {
          hoverVal = candidate;
          render(hoverVal);
        }
      });

      btn.addEventListener("click", (e) => {
        const rect = btn.getBoundingClientRect();
        // Touch & pointer support: left half = i - 0.5, right half = i
        const isKeyboardClick = e.detail === 0;
        const picked = isKeyboardClick
          ? i
          : e.clientX - rect.left < rect.width / 2
            ? i - 0.5
            : i;
        current = picked;
        hoverVal = null;
        starsRow.setAttribute("aria-valuenow", String(current));
        render(current);
        opts.onChange(current);
      });

      starsRow.append(btn);
    }

    if (displayVal === null) {
      readout.textContent = "—";
      readout.className = "rating-readout is-empty";
    } else {
      readout.textContent = displayVal.toFixed(1);
      readout.className = "rating-readout";
    }
  }

  starsRow.addEventListener("mouseleave", () => {
    hoverVal = null;
    render(current);
  });

  starsRow.addEventListener("keydown", (e) => {
    const base = current ?? 0;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      current = Math.min(5, Math.round((base + 0.5) * 2) / 2);
      starsRow.setAttribute("aria-valuenow", String(current));
      render(current);
      opts.onChange(current);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      current = Math.max(0, Math.round((base - 0.5) * 2) / 2);
      starsRow.setAttribute("aria-valuenow", String(current));
      render(current);
      opts.onChange(current);
    } else if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      current = null;
      starsRow.setAttribute("aria-valuenow", "0");
      render(null);
      opts.onChange(null);
    }
  });

  render(current);

  const zeroBtn = el(
    "button",
    { type: "button", class: "btn btn-sm", title: "Rate 0.0" },
    "0"
  );
  zeroBtn.addEventListener("click", () => {
    current = 0;
    starsRow.setAttribute("aria-valuenow", "0");
    render(0);
    opts.onChange(0);
  });

  const clearBtn = el(
    "button",
    { type: "button", class: "btn btn-sm btn-ghost" },
    "Clear"
  );
  clearBtn.addEventListener("click", () => {
    current = null;
    starsRow.setAttribute("aria-valuenow", "0");
    render(null);
    opts.onChange(null);
  });

  return el("div", { class: "star-control" }, starsRow, el("div", { class: "star-right" }, readout, zeroBtn, clearBtn));
}
