import { describe, expect, it, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioPercSnare from "../src/web-audio/instruments/perc-snare.js";

function mount() {
  const ctx = new AudioContext();
  const inst = new WebAudioPercSnare(ctx);
  const ctrl = document.createElement("wam-perc-snare-controls");
  document.body.appendChild(ctrl);
  ctrl.bind(inst, ctx, {});
  return ctrl;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Seq section toggles", () => {
  it("builds a pill bar inside the seq container with one pill per sub-section plus All", () => {
    const ctrl = mount();
    const bar = ctrl.querySelector("[data-seq-bar]");
    expect(bar).toBeTruthy();
    const pills = bar.querySelectorAll("button[data-seq-stage]");
    const sections = ctrl.querySelectorAll(".wam-section-seq .wam-section:not([data-seq-bar])");
    expect(pills.length).toBe(sections.length);
    expect(pills.length).toBeGreaterThanOrEqual(2);
    // Steps is the last item, so the other controls sit above the grid.
    expect(pills[pills.length - 1].textContent).toBe("Steps");
    expect(pills[pills.length - 1].dataset.seqStage).toBe("steps");
    expect(sections[sections.length - 1].querySelector("wam-step-seq")).toBeTruthy();
    expect(bar.querySelector("[data-seq-all]")).toBeTruthy();
  });

  it("opens only Steps by default; others are hidden", () => {
    const ctrl = mount();
    const sections = [...ctrl.querySelectorAll(".wam-section-seq .wam-section:not([data-seq-bar])")];
    const open = sections.filter((s) => !s.hidden);
    expect(open.length).toBe(1);
    expect(open[0].dataset.seqStage).toBe("steps");
  });

  it("clicking a pill toggles that section and its pill state", () => {
    const ctrl = mount();
    const bar = ctrl.querySelector("[data-seq-bar]");
    const pills = [...bar.querySelectorAll("button[data-seq-stage]")];
    const target = pills[0]; // Steps (last) is the default-open one
    const id = target.getAttribute("data-seq-stage");
    const sec = ctrl.querySelector(`.wam-section-seq .wam-section:not([data-seq-bar])[data-seq-stage="${id}"]`);

    expect(sec.hidden).toBe(true);
    target.click();
    expect(sec.hidden).toBe(false);
    expect(target.hasAttribute("data-open")).toBe(true);

    target.click();
    expect(sec.hidden).toBe(true);
    expect(target.hasAttribute("data-open")).toBe(false);
  });

  it("All button opens everything, then closes everything", () => {
    const ctrl = mount();
    const sections = [...ctrl.querySelectorAll(".wam-section-seq .wam-section:not([data-seq-bar])")];

    ctrl.querySelector("[data-seq-all]").click();
    expect(sections.every((s) => !s.hidden)).toBe(true);

    ctrl.querySelector("[data-seq-all]").click();
    expect(sections.every((s) => s.hidden)).toBe(true);
  });

  it("standardizes [data-seq-bar] as a .wam-section card and aligns .wam-section-seq > .wam-controls spacing", () => {
    const ctrl = mount();
    const bar = ctrl.querySelector("[data-seq-bar]");
    expect(bar.classList.contains("wam-section")).toBe(true);
    expect(bar.classList.contains("wam-ctrl-bar")).toBe(true);

    const stylesText = [...document.head.querySelectorAll("style")].map((s) => s.textContent).join("\n");
    expect(stylesText).toMatch(/\.wam-section-seq > \.wam-controls\s*\{[^}]*gap:\s*6px;[^}]*padding:\s*6px 8px 8px;/s);
  });
});
