import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynthPoly from "../src/web-audio/instruments/synth-poly.js";
import { injectControlsCSS, injectThemeCSS } from "../src/web-audio/ui/controls-factory.js";

describe("Control height standardization & global CSS tokens (Option A)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("injectThemeCSS() prepends :where(:root) tokens cleanly and is idempotent", () => {
    const marker = document.createElement("style");
    marker.textContent = "/* later-host-style */";
    document.head.appendChild(marker);

    injectThemeCSS();
    injectThemeCSS();

    const styles = [...document.head.querySelectorAll("style#wam-theme-tokens")];
    expect(styles.length).toBe(1);
    const themeStyle = styles[0];
    expect(document.head.firstElementChild).toBe(themeStyle);

    const css = themeStyle.textContent;
    expect(css).toContain(":where(:root)");
    for (const token of [
      "--wam-font-size-label: 0.62em;",
      "--wam-font-size-select: 0.72rem;",
      "--wam-font-size-option: 0.75rem;",
      "--wam-font-size-tooltip: 0.68rem;",
      "--wam-section-title-h: 20px;",
      "--wam-label-h: 12px;",
      "--wam-label-gap: 4px;",
      "--wam-btn-h-xs: 20px;",
      "--wam-btn-h-sm: 24px;",
      "--wam-btn-h-md: 28px;",
      "--wam-btn-h-touch: 32px;",
      "--wam-ctrl-h-compact: 28px;",
      "--wam-slot-h-compact:",
      "--wam-ctrl-h-std: 44px;",
      "--wam-slot-h-std:",
      "--wam-ctrl-h-stack:",
      "--wam-pattern-tab-h: 20px;",
      "--wam-pattern-strip-gap: 2px;",
      "--wam-pattern-dot-h: 6px;",
      "--wam-bg-panel:",
      "--wam-border-section:",
      "--wam-text-muted:",
      "--wam-accent-default:",
      ":root [data-tooltip]:not(a, button, input)",
      ":root [data-tooltip]::before",
      "select option",
    ]) {
      expect(css).toContain(token);
    }
    marker.remove();
  });

  it("injectControlsCSS() binds 2-tier heights and horizontal .wam-enum-stack rows", () => {
    injectControlsCSS();
    expect(document.getElementById("wam-theme-tokens")).toBeTruthy();

    const ctrlCss = [...document.head.querySelectorAll("style")]
      .filter((s) => s.id !== "wam-theme-tokens")
      .map((s) => s.textContent)
      .join("\n");

    expect(ctrlCss).toMatch(/\.wam-section-controls\s*\{[^}]*--wam-ctrl-h:\s*var\(--wam-ctrl-h-std/);
    expect(ctrlCss).toMatch(
      /\.wam-pattern-row\s+\.wam-section-controls[\s\S]*?--wam-ctrl-h:\s*var\(--wam-ctrl-h-compact/,
    );
    expect(ctrlCss).toMatch(
      /\.wam-preset-section\s+\.wam-section-controls[\s\S]*?--wam-ctrl-h:\s*var\(--wam-ctrl-h-compact/,
    );
    expect(ctrlCss).toMatch(
      /\.wam-section-controls\s+\.wam-enum-stack\s*\{[^}]*--wam-ctrl-h:\s*var\(--wam-ctrl-h-stack/,
    );
    expect(ctrlCss).toMatch(
      /\.wam-section-controls\s+\.wam-enum-stack\s+\.wam-ctrl\s*\{[^}]*flex-direction:\s*row;[^}]*height:\s*var\(--wam-ctrl-h-stack/,
    );
    expect(ctrlCss).toMatch(/\.wam-section-controls\s*>\s*wam-slider\s*\{[^}]*flex:\s*1 1 110px/);
    expect(ctrlCss).toMatch(/\.wam-section-controls\s+\.wam-ctrl\s*>\s*wam-slider\s*\{[^}]*flex:\s*0 0 auto/);
  });

  it("styles.css uses compact tier height and pattern tokens without hardcoded 22px buttons", () => {
    const stylesPath = path.resolve(process.cwd(), "src/css/styles.css");
    const stylesCss = fs.readFileSync(stylesPath, "utf8");

    expect(stylesCss).toMatch(
      /\.wam-pattern-row\s+\.wam-action-btn\s*\{[^}]*height:\s*var\(--wam-ctrl-h-compact,\s*28px\)/,
    );
    expect(stylesCss).not.toMatch(/\.wam-pattern-row\s+\.wam-action-btn\s*\{[^}]*height:\s*22px/);
    expect(stylesCss).toContain("height: var(--wam-pattern-tab-h, 20px);");
    expect(stylesCss).toContain("gap: var(--wam-pattern-strip-gap, 2px);");
    expect(stylesCss).toContain("height: var(--wam-pattern-dot-h, 6px);");
  });

  it("mounts <wam-synth-poly-controls> cleanly with standardized sections and token styles", () => {
    const ctx = new AudioContext();
    const synth = new WebAudioSynthPoly(ctx);
    const ctrl = document.createElement("wam-synth-poly-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(synth, ctx, { title: "Poly Synth", color: "#7cf" });

    expect(document.getElementById("wam-theme-tokens")).toBeTruthy();
    const patternRow = ctrl.querySelector(".wam-pattern-row");
    expect(patternRow).toBeTruthy();

    const titles = [...patternRow.querySelectorAll(":scope > .wam-section > .wam-title")].map((el) =>
      el.textContent.trim(),
    );
    expect(titles).toEqual(["Playback", "Humanize", "Generate", "Patterns & Chain"]);
    expect(ctrl._seqPanel._stepsSectionEl.querySelector("[data-seq-speed]")).toBe(ctrl._seqPanel.speedSelect);

    expect(ctrl.querySelector(".wam-preset-section")).toBeTruthy();
    expect(ctrl.querySelectorAll(".wam-enum-stack").length).toBeGreaterThanOrEqual(2);
    expect(ctrl.querySelector("wam-fx-unit")).toBeTruthy();

    const allCss = [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("\n");
    expect(allCss).toMatch(
      /\.wam-ctrl-bar\s+\.wam-ctrl-bar-label\s*\{[^}]*height:\s*var\(--wam-ctrl-h-strip[^}]*min-width:\s*44px;/,
    );
    expect(allCss).toMatch(
      /wam-fx-unit\s+\.wam-fx-bar-label\s*\{[^}]*height:\s*var\(--wam-ctrl-h-strip[^}]*min-width:\s*44px;/,
    );
  });
});
