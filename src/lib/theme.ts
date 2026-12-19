export type ThemeId = "noir" | "paper" | "slate" | "sepia" | "system";

export interface ThemeOption {
  id: ThemeId;
  label: string;
  colorScheme: "dark" | "light" | "light dark";
}

export const THEMES: ThemeOption[] = [
  { id: "noir", label: "Noir", colorScheme: "dark" },
  { id: "paper", label: "Paper", colorScheme: "light" },
  { id: "slate", label: "Slate", colorScheme: "dark" },
  { id: "sepia", label: "Sepia", colorScheme: "dark" },
  { id: "system", label: "System", colorScheme: "light dark" },
];

const STORAGE_KEY = "scorethis:theme";

export function getSavedTheme(): ThemeId {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw && THEMES.some((t) => t.id === raw)) {
      return raw as ThemeId;
    }
  } catch {
    // Ignore storage access errors
  }
  return "noir";
}

export function applyTheme(theme: ThemeId, persist = true): void {
  const opt = THEMES.find((t) => t.id === theme) ?? THEMES[0]!;
  document.documentElement.setAttribute("data-theme", opt.id);
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute("content", opt.colorScheme);
  }
  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEY, opt.id);
    } catch {
      // Theme still applies even if storage is blocked
    }
  }
}

export function initThemeSync(onExternalChange?: (theme: ThemeId) => void): void {
  applyTheme(getSavedTheme(), false);
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEY) {
      const next = getSavedTheme();
      applyTheme(next, false);
      onExternalChange?.(next);
    }
  });
}
