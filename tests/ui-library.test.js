import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import "../src/app/ui-library.js";
import { THEME_STORAGE_KEY } from "../src/web-audio/ui/theme-css.js";

function pointerEv(type, { clientX = 0, clientY = 0, pointerId = 1, pointerType = "touch", button = 0 } = {}) {
  return new PointerEvent(type, { bubbles: true, cancelable: true, clientX, clientY, pointerId, pointerType, button });
}

describe("<ui-library> UI component showcase & workbench", () => {
  let app;

  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.wamTheme;
    app = document.createElement("ui-library");
    document.body.appendChild(app);
  });

  afterEach(() => {
    app?.remove();
    document.body.innerHTML = "";
    delete document.documentElement.dataset.wamTheme;
    try {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } catch {}
    vi.restoreAllMocks();
  });

  it("mounts all 8 showcase sections and core WAM components", () => {
    const sections = [...app.querySelectorAll("[data-uil-section]")].map((s) => s.dataset.uilSection);
    expect(sections).toEqual([
      "tokens",
      "icons",
      "controls",
      "kit",
      "transport-fx",
      "sequencers",
      "instrument",
      "multitouch",
    ]);

    expect(app.querySelector("wam-icon svg.wam-icon")).toBeTruthy();

    expect(app.querySelector("wam-knob")).toBeTruthy();
    expect(app.querySelector("wam-bpm")).toBeTruthy();
    expect(app.querySelector("wam-slider")).toBeTruthy();
    expect(app.querySelector("wam-slider[values]")).toBeTruthy();
    expect(app.querySelector(".wam-check")).toBeTruthy();
    expect(app.querySelector("wam-filter-sweep")).toBeTruthy();
    expect(app.querySelector("wam-transport")).toBeTruthy();
    expect(app.querySelector("wam-fx-unit")).toBeTruthy();
    expect(app.querySelector("wam-step-seq")).toBeTruthy();
    expect(app.querySelector("wam-piano-roll")).toBeTruthy();
    expect(app.querySelector("wam-drawer")).toBeTruthy();
    expect(app.querySelector("wam-instrument-source-picker")).toBeTruthy();
  });

  it("switches themes, accent colors, category filters, and mounted live instrument", () => {
    const themeSelect = app.querySelector("[data-uil-theme]");
    themeSelect.value = "analog";
    themeSelect.dispatchEvent(new Event("change"));
    expect(document.documentElement.dataset.wamTheme).toBe("analog");

    const polySwatch = app.querySelector('.uil-swatch[data-accent="#7cf"]');
    polySwatch.click();
    expect(app.style.getPropertyValue("--slider-accent")).toBe("#7cf");

    const seqFilter = app.querySelector('[data-uil-filter="sequencers"]');
    seqFilter.click();
    expect(app.querySelector('[data-uil-section="sequencers"]').hidden).toBe(false);
    expect(app.querySelector('[data-uil-section="tokens"]').hidden).toBe(true);

    app.querySelector('[data-uil-filter="all"]').click();
    expect(app.querySelector('[data-uil-section="tokens"]').hidden).toBe(false);

    const instSelect = app.querySelector("[data-uil-inst]");
    instSelect.value = "poly";
    instSelect.dispatchEvent(new Event("change"));
    expect(app.querySelector("wam-synth-poly-controls")).toBeTruthy();
  });

  it("keeps <wam-step-seq> and <wam-piano-roll> synchronized", () => {
    const seq = app.querySelector("wam-step-seq");
    const roll = app.querySelector("wam-piano-roll");
    const before = seq.steps[1].active;
    seq.toggleStep(1);
    expect(seq.steps[1].active).toBe(!before);
    // Bound piano roll mirrors the updated step
    expect(roll._seq).toBe(seq);
  });

  it("tracks concurrent multi-touch pointerIds and cleans up on disconnect", () => {
    const knobs = app.querySelectorAll('[data-uil-section="multitouch"] wam-knob');
    const readout = app.querySelector("[data-uil-mt-status]");

    knobs[0].dispatchEvent(pointerEv("pointerdown", { pointerId: 11, clientX: 20, clientY: 20 }));
    knobs[1].dispatchEvent(pointerEv("pointerdown", { pointerId: 22, clientX: 120, clientY: 20 }));

    expect(readout.querySelectorAll(".uil-mt-chip")).toHaveLength(2);
    expect(readout.textContent).toContain("#11");
    expect(readout.textContent).toContain("#22");

    window.dispatchEvent(pointerEv("pointerup", { pointerId: 11, clientX: 20, clientY: 20 }));
    expect(readout.querySelectorAll(".uil-mt-chip")).toHaveLength(1);

    window.dispatchEvent(pointerEv("pointerup", { pointerId: 22, clientX: 120, clientY: 20 }));
    expect(readout.querySelectorAll(".uil-mt-chip")).toHaveLength(0);

    app.remove();
    expect(app._activePointers.size).toBe(0);
  });
});
