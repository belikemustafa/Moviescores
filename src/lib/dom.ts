/**
 * Safe DOM element helpers — never uses innerHTML on untrusted content.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | boolean | null | undefined>,
  ...children: Array<Node | string | null | undefined>
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (v === true) {
        node.setAttribute(k, "");
      } else {
        node.setAttribute(k, v);
      }
    }
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(typeof child === "string" ? document.createTextNode(child) : child);
  }
  return node;
}

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string>,
  ...children: Array<SVGElement | null | undefined>
): SVGElementTagNameMap[K] {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
  }
  for (const child of children) {
    if (child) node.append(child);
  }
  return node;
}

/**
 * Enables native light-dismiss (`closedby="any"`) plus the mandatory Safari fallback
 * per Modern Web Guidance.
 */
export function wireDialogLightDismiss(dialog: HTMLDialogElement): void {
  dialog.setAttribute("closedby", "any");
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) {
        dialog.close();
      }
    });
  }
}

export function tmdbImageUrl(path: string | null, size: "w185" | "w342" | "w500" | "w1280"): string | null {
  if (!path || !/^\/[A-Za-z0-9_.-]+\.(jpg|jpeg|png|webp)$/i.test(path)) return null;
  return `https://image.tmdb.org/t/p/${size}${path}`;
}

export function sanitizeExternalUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.toString();
  } catch {
    return null;
  }
}
