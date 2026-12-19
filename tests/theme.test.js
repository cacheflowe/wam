import { describe, it, expect, afterEach } from "vitest";
import { Events } from "../src/web-audio/global/events.js";
import {
  THEME_STORAGE_KEY,
  WAM_THEMES,
  applyTheme,
  getTheme,
  initTheme,
  injectThemeCSS,
} from "../src/web-audio/ui/theme-css.js";
import "../src/web-audio/ui/mixer-panel.js";
import "../src/web-audio/ui/tracker-view.js";
import "../src/web-audio/ui/step-seq.js";
import "../src/web-audio/ui/drawer.js";
import "../src/web-audio/ui/value-hud.js";
import "../src/web-audio/ui/piano-roll.js";
import "../src/app/playground.js";

describe("Global theming & theme switcher (theme-css.js)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    delete document.documentElement.dataset.wamTheme;
    try { localStorage.removeItem(THEME_STORAGE_KEY); } catch {}
  });

  it("exposes 6 built-in theme presets and injects base + theme override CSS blocks", () => {
    injectThemeCSS();
    const ids = WAM_THEMES.map((t) => t.id);
    expect(ids).toEqual(["obsidian", "slate", "analog", "terminal", "contrast", "monolith"]);

    const style = document.getElementById("wam-theme-tokens");
    expect(style).toBeTruthy();
    expect(style.textContent).toContain(":where(:root)");
    expect(style.textContent).toContain("--wam-bg-app:");
    expect(style.textContent).toContain("--wam-select-scrub-icon:");
    for (const id of ["slate", "analog", "terminal", "contrast", "monolith"]) {
      expect(style.textContent).toContain(`[data-wam-theme="${id}"]`);
    }

    const monolithBlock = style.textContent.slice(style.textContent.indexOf('[data-wam-theme="monolith"]'));
    expect(monolithBlock).toContain("--wam-radius-panel: 0px;");
    expect(monolithBlock).toContain("--wam-radius-section: 0px;");
    expect(monolithBlock).toContain("--wam-radius-ctrl: 0px;");
    expect(monolithBlock).toContain("--wam-radius-pill: 0px;");
    expect(monolithBlock).toContain("--wam-text-primary: #c4c8d0;");
    expect(monolithBlock).not.toContain("--wam-text-primary: #ffffff;");
    for (const sel of [".wam-midi-frame", ".wam-hw-btn", ".wam-so-pad", ".wam-lk-pad", ".wam-vh-card"]) {
      expect(monolithBlock).toContain(sel);
    }
  });

  it("applyTheme & initTheme update dataset.wamTheme, persist to localStorage, and fire THEME_CHANGE", () => {
    const events = [];
    const onTheme = (e) => events.push(e.detail.theme);
    document.addEventListener(Events.THEME_CHANGE, onTheme);

    try {
      expect(applyTheme("analog")).toBe("analog");
      expect(document.documentElement.dataset.wamTheme).toBe("analog");
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("analog");
      expect(events).toEqual(["analog"]);

      // Invalid id safely falls back to obsidian
      expect(applyTheme("nonexistent-theme")).toBe("obsidian");
      expect(document.documentElement.dataset.wamTheme).toBe("obsidian");
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("obsidian");

      // initTheme() restores persisted selection from localStorage
      delete document.documentElement.dataset.wamTheme;
      localStorage.setItem(THEME_STORAGE_KEY, "terminal");
      expect(initTheme()).toBe("terminal");
      expect(document.documentElement.dataset.wamTheme).toBe("terminal");
    } finally {
      document.removeEventListener(Events.THEME_CHANGE, onTheme);
    }
  });

  it("standalone panels inject CSS using --wam-* tokens while keeping track accents", () => {
    const mixer = document.createElement("wam-mixer");
    const tracker = document.createElement("wam-tracker");
    const seq = document.createElement("wam-step-seq");
    const drawer = document.createElement("wam-drawer");
    const hud = document.createElement("wam-value-hud");
    const roll = document.createElement("wam-piano-roll");
    document.body.append(mixer, tracker, seq, drawer, hud, roll);

    const css = [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("\n");
    expect(css).toContain("var(--wam-bg-surface");
    expect(css).toContain("var(--wam-bg-elevated");
    expect(css).toContain("var(--wam-bg-overlay");
    expect(css).toContain("var(--wam-border-panel");
    expect(css).toContain("var(--seq-color");
  });

  it("<playground-app> mounts [data-theme-select] switcher in the Setup group and styles Share like other launchers", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "slate");
    const pg = document.createElement("playground-app");
    document.body.appendChild(pg);

    const toolbar = pg.querySelector(".wam-topbar-tools");
    const songsBtn = toolbar?.querySelector('[data-drawer-launcher="songs"]');
    const sel = toolbar?.querySelector("[data-theme-select]");
    expect(sel).toBeTruthy();
    // Launchers are grouped: Songs under "song", the theme switcher under "setup".
    expect(songsBtn?.parentElement?.dataset.toolGroup).toBe("song");
    expect(sel.parentElement?.dataset.toolGroup).toBe("setup");
    expect([...sel.options].map((o) => o.value)).toEqual(WAM_THEMES.map((t) => t.id));
    expect(sel.value).toBe("slate");
    expect(getTheme()).toBe("slate");

    // Share button uses standard .wam-launcher styling without .wam-launcher-primary
    const shareBtn = [...toolbar.querySelectorAll("button.wam-launcher")].find((b) => b.textContent.includes("Share"));
    expect(shareBtn).toBeTruthy();
    expect(shareBtn.classList.contains("wam-launcher-primary")).toBe(false);

    // User switches theme in UI -> updates <html data-wam-theme> & localStorage
    sel.value = "contrast";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(document.documentElement.dataset.wamTheme).toBe("contrast");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("contrast");

    // Programmatic applyTheme() keeps selector in sync
    applyTheme("analog");
    expect(sel.value).toBe("analog");

    sel.value = "monolith";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(document.documentElement.dataset.wamTheme).toBe("monolith");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("monolith");
  });
});
