import { getStoredClientIdOverride, isDriveSignedIn, setStoredClientIdOverride, signOutGoogle } from "../lib/drive";
import { el, wireDialogLightDismiss } from "../lib/dom";
import {
  createCustomSource,
  OPTIONAL_PRESET_SOURCES,
  saveSourcePreferences,
  type ScoreScale,
  type SourcePreferences,
} from "../lib/sources";
import { applyTheme, getSavedTheme, THEMES, type ThemeId } from "../lib/theme";

export interface SettingsCallbacks {
  sourcePrefs: SourcePreferences;
  serverGoogleClientId: string | null;
  onThemeChange: (theme: ThemeId) => void;
  onSourcesChange: (next: SourcePreferences) => void;
  onTriggerDriveSync: () => Promise<void>;
}

export function openSourcesDialog(
  prefs: SourcePreferences,
  onSourcesChange: (next: SourcePreferences) => void
): void {
  const state: SourcePreferences = {
    enabledExtraIds: [...prefs.enabledExtraIds],
    customSources: [...prefs.customSources],
  };

  const titleId = "sources-dialog-title";
  const closeBtn = el("button", { type: "button", class: "btn btn-sm btn-ghost" }, "Done");
  const body = el("div", { class: "dialog-body" });

  function renderBody(): void {
    body.textContent = "";

    const presetList = el("div", { class: "toggle-list" });
    for (const src of OPTIONAL_PRESET_SOURCES) {
      const enabled = state.enabledExtraIds.includes(src.id);
      const toggleBtn = el(
        "button",
        { type: "button", class: enabled ? "btn btn-sm btn-accent" : "btn btn-sm" },
        enabled ? "Added" : "Add"
      );
      toggleBtn.addEventListener("click", () => {
        if (enabled) {
          state.enabledExtraIds = state.enabledExtraIds.filter((id) => id !== src.id);
        } else {
          state.enabledExtraIds = [...state.enabledExtraIds, src.id];
        }
        saveSourcePreferences(state);
        onSourcesChange({ ...state });
        renderBody();
      });

      presetList.append(
        el(
          "div",
          { class: "toggle-row" },
          el(
            "div",
            {},
            el("div", {}, src.label),
            el(
              "div",
              { class: "toggle-sub" },
              src.apiField ? "Auto-fetched when available · editable" : "Quick lookup link · tap score to save"
            )
          ),
          toggleBtn
        )
      );
    }

    for (const c of state.customSources) {
      const enabled = state.enabledExtraIds.includes(c.id);
      const rmBtn = el("button", { type: "button", class: "btn btn-sm btn-ghost" }, "Remove");
      rmBtn.addEventListener("click", () => {
        state.customSources = state.customSources.filter((x) => x.id !== c.id);
        state.enabledExtraIds = state.enabledExtraIds.filter((id) => id !== c.id);
        saveSourcePreferences(state);
        onSourcesChange({ ...state });
        renderBody();
      });
      const togBtn = el(
        "button",
        { type: "button", class: enabled ? "btn btn-sm btn-accent" : "btn btn-sm" },
        enabled ? "Shown" : "Hidden"
      );
      togBtn.addEventListener("click", () => {
        if (enabled) state.enabledExtraIds = state.enabledExtraIds.filter((id) => id !== c.id);
        else state.enabledExtraIds = [...state.enabledExtraIds, c.id];
        saveSourcePreferences(state);
        onSourcesChange({ ...state });
        renderBody();
      });

      presetList.append(
        el(
          "div",
          { class: "toggle-row" },
          el("div", {}, el("div", {}, c.label), el("div", { class: "toggle-sub" }, `Custom · /${c.scale === "percent" ? "%" : c.scale}`)),
          el("div", { class: "star-right" }, togBtn, rmBtn)
        )
      );
    }

    // Add custom site form
    const nameInput = el("input", {
      type: "text",
      class: "text-input",
      maxlength: "24",
      placeholder: "Site name (e.g. CinemaScore)",
      required: true,
    }) as HTMLInputElement;

    const scaleSel = el("select", { class: "select-input", "aria-label": "Score scale" }) as HTMLSelectElement;
    scaleSel.append(
      el("option", { value: "10" }, "/ 10"),
      el("option", { value: "5" }, "/ 5"),
      el("option", { value: "percent" }, "%"),
      el("option", { value: "100" }, "/ 100")
    );

    const urlInput = el("input", {
      type: "url",
      class: "text-input custom-form-full",
      placeholder: "Optional lookup URL (e.g. https://site.com/search?q={title})",
    }) as HTMLInputElement;

    const addBtn = el("button", { type: "submit", class: "btn btn-solid custom-form-full" }, "Add Custom Site");

    const form = el("form", { class: "custom-form" }, nameInput, scaleSel, urlInput, addBtn);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const created = createCustomSource(nameInput.value, scaleSel.value as ScoreScale, urlInput.value);
      if (!created) return;
      state.customSources = [...state.customSources, created];
      state.enabledExtraIds = [...state.enabledExtraIds, created.id];
      saveSourcePreferences(state);
      onSourcesChange({ ...state });
      renderBody();
    });

    body.append(
      el("div", { class: "section-kicker" }, "Additional Score Sites"),
      presetList,
      el("div", { class: "section-kicker" }, "Add Any Other Site"),
      form
    );
  }

  renderBody();

  const dialog = el(
    "dialog",
    { class: "app-dialog", "aria-labelledby": titleId },
    el("div", { class: "dialog-head" }, el("h2", { id: titleId, class: "dialog-title" }, "Score Sites"), closeBtn),
    body
  );

  wireDialogLightDismiss(dialog);
  closeBtn.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());

  document.body.append(dialog);
  dialog.showModal();
}

export function openSettingsDialog(cb: SettingsCallbacks): void {
  const titleId = "settings-dialog-title";
  const closeBtn = el("button", { type: "button", class: "btn btn-sm btn-ghost" }, "Done");
  const body = el("div", { class: "dialog-body" });

  let statusMsg = "";

  function renderBody(): void {
    body.textContent = "";
    const curTheme = getSavedTheme();

    // 1. Themes
    const themePills = el("div", { class: "theme-pills", role: "group", "aria-label": "Theme" });
    for (const t of THEMES) {
      const btn = el(
        "button",
        {
          type: "button",
          class: "theme-pill",
          "aria-pressed": curTheme === t.id ? "true" : "false",
        },
        el("span", { class: `swatch-dot swatch-${t.id}`, "aria-hidden": "true" }),
        t.label
      );
      btn.addEventListener("click", () => {
        applyTheme(t.id, true);
        cb.onThemeChange(t.id);
        renderBody();
      });
      themePills.append(btn);
    }

    // 2. Score Sites shortcut
    const manageSourcesBtn = el("button", { type: "button", class: "btn btn-sm" }, "Manage Sites");
    manageSourcesBtn.addEventListener("click", () => {
      dialog.close();
      openSourcesDialog(cb.sourcePrefs, cb.onSourcesChange);
    });

    // 3. Google Drive Sync & Client ID
    const clientIdInput = el("input", {
      type: "text",
      class: "text-input",
      placeholder: cb.serverGoogleClientId
        ? "Using site default Client ID"
        : "Paste Google OAuth Web Client ID",
      value: getStoredClientIdOverride() ?? "",
      "aria-label": "Google OAuth Client ID",
    }) as HTMLInputElement;

    const saveClientBtn = el("button", { type: "button", class: "btn btn-sm" }, "Save ID");
    saveClientBtn.addEventListener("click", () => {
      setStoredClientIdOverride(clientIdInput.value);
      statusMsg = clientIdInput.value.trim() ? "Saved Google Client ID." : "Cleared custom Client ID.";
      renderBody();
    });

    const syncBtn = el(
      "button",
      { type: "button", class: isDriveSignedIn() ? "btn btn-sm btn-accent" : "btn btn-sm btn-solid" },
      isDriveSignedIn() ? "Sync Now" : "Sign in with Google"
    );
    syncBtn.addEventListener("click", async () => {
      try {
        await cb.onTriggerDriveSync();
        statusMsg = "Synced with your Google Drive app folder.";
      } catch (err) {
        statusMsg = err instanceof Error ? err.message : "Google sync failed.";
      }
      renderBody();
    });

    const signOutBtn = isDriveSignedIn()
      ? el("button", { type: "button", class: "btn btn-sm btn-ghost" }, "Sign out")
      : null;
    signOutBtn?.addEventListener("click", () => {
      signOutGoogle();
      statusMsg = "Signed out of Google Drive.";
      renderBody();
    });

    const settingsList = el(
      "div",
      { class: "toggle-list" },
      el(
        "div",
        { class: "toggle-row" },
        el("div", {}, el("div", {}, "Theme")),
        themePills
      ),
      el(
        "div",
        { class: "toggle-row" },
        el(
          "div",
          {},
          el("div", {}, "Score Sites"),
          el("div", { class: "toggle-sub" }, "Add IGN, Amazon, Trakt, Roger Ebert, or custom sites")
        ),
        manageSourcesBtn
      ),
      el(
        "div",
        { class: "toggle-row" },
        el(
          "div",
          {},
          el("div", {}, "Google Drive Sync"),
          el("div", { class: "toggle-sub" }, "Stored in your private Drive app folder")
        ),
        el("div", { class: "star-right" }, syncBtn, signOutBtn)
      )
    );

    const driveAdvanced = el(
      "div",
      { class: "custom-form" },
      clientIdInput,
      saveClientBtn
    );

    const attributions = el(
      "div",
      { class: "toggle-sub" },
      "This product uses the TMDB API but is not endorsed or certified by TMDB. IMDb scores use IMDb's non-commercial dataset. Additional critic & audience scores via MDBList and Wikidata."
    );

    body.append(settingsList);
    if (statusMsg) body.append(el("div", { class: "notice-bar", role: "status" }, statusMsg));
    body.append(el("div", { class: "section-kicker" }, "Google OAuth Client ID (Optional Override)"), driveAdvanced, attributions);
  }

  renderBody();

  const dialog = el(
    "dialog",
    { class: "app-dialog", "aria-labelledby": titleId },
    el("div", { class: "dialog-head" }, el("h2", { id: titleId, class: "dialog-title" }, "Settings"), closeBtn),
    body
  );

  wireDialogLightDismiss(dialog);
  closeBtn.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());

  document.body.append(dialog);
  dialog.showModal();
}
