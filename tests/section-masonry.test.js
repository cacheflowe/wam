import { describe, expect, it, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynthPoly from "../src/web-audio/instruments/synth-poly.js";
import WebAudioSynthFM from "../src/web-audio/instruments/synth-fm.js";
import WebAudioPercSnare from "../src/web-audio/instruments/perc-snare.js";
import WebAudioLoopPlayer from "../src/web-audio/instruments/sample-looper.js";
import WebAudioSamplePlayer from "../src/web-audio/instruments/sample-player.js";
import { computeGridCols, computeSectionSpan, packSkyline } from "../src/web-audio/ui/controls/section-masonry.js";
import { createSection } from "../src/web-audio/ui/controls-factory.js";

describe("SectionMasonry (regular macro-grid skyline + dedicated FX row)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("computes regular macro-columns and uniform 1-col / 2-col spans", () => {
    expect(computeGridCols(800)).toBe(4);
    expect(computeGridCols(360)).toBe(2);
    expect(computeGridCols(260)).toBe(1);

    const mkKnobs = (n) => {
      const { el, controls } = createSection(`${n} knobs`);
      for (let i = 0; i < n; i++) {
        const k = document.createElement("wam-knob");
        controls.appendChild(k);
      }
      return el;
    };

    const two = mkKnobs(2);
    const four = mkKnobs(4);
    const eight = mkKnobs(8);

    // Desktop (4 cols): 1-row groups take 1 col; 6+ control groups take 2 cols
    expect(computeSectionSpan(two, 4)).toBe(1);
    expect(computeSectionSpan(four, 4)).toBe(1);
    expect(computeSectionSpan(eight, 4)).toBe(2);

    // Mobile (2 cols): 1–3 knob groups take 1 col, 4-knob ADSR takes 2 cols
    expect(computeSectionSpan(two, 2)).toBe(1);
    expect(computeSectionSpan(four, 2)).toBe(2);
  });

  it("tucks subsequent short sections into vertical valleys next to taller 2-row sections", () => {
    // 4 macro-columns total (200px each):
    // Item 0: span 1, height 130 (2-row block at col 0)
    // Item 1: span 1, height 62  (1-row block at col 1)
    // Item 2: span 2, height 62  (1-row block at cols 2..3)
    // Item 3: span 1, height 62  -> tucks at col 1, y = 74 (under Item 1, NOT below 130!)
    // Item 4: span 2, height 62  -> tucks at cols 2..3, y = 74 (under Item 2!)
    const spans = [1, 1, 2, 1, 2];
    const heights = [130, 62, 62, 62, 62];
    const { placements, totalHeight } = packSkyline(spans, heights, 4, 200, 6, {
      padX: 8,
      padTop: 6,
      padBottom: 8,
    });

    expect(placements[0]).toMatchObject({ col: 0, span: 1, y: 6 });
    expect(placements[1]).toMatchObject({ col: 1, span: 1, y: 6 });
    expect(placements[2]).toMatchObject({ col: 2, span: 2, y: 6 });
    expect(placements[3]).toMatchObject({ col: 1, span: 1, y: 74 });
    expect(placements[4]).toMatchObject({ col: 2, span: 2, y: 74 });
    // Total height fits cleanly within the 2-row height (~144px) rather than stacking to 206px+
    expect(totalHeight).toBeLessThan(155);
  });

  it("preserves left-to-right sequential order when heights only differ by a few pixels", () => {
    // Item 0 at col 0 is 68px tall, Item 1 at col 1 is 64px tall (4px difference < 14px band).
    // Item 2 (span 1) should still start at col 0 (leftmost) rather than jumping right to col 1.
    const { placements } = packSkyline([1, 1, 1], [68, 64, 64], 2, 200, 6);
    expect(placements[2].col).toBe(0);
    expect(placements[2].y).toBe(6 + 68 + 6);
  });

  it("packs live Poly Synth Ctrl and FX in separate horizontal bands with aligned widths", () => {
    const ctx = new AudioContext();
    const synth = new WebAudioSynthPoly(ctx);
    const ctrl = document.createElement("wam-synth-poly-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(synth, ctx, { color: "#0cf" });
    ctrl.setAllPanels(true);
    ctrl.collapsed = false;

    // Preset section uses 1 compact column on desktop and full-width on 2-col phones
    const presetSec = ctrl.querySelector(".wam-preset-section");
    expect(presetSec).toBeTruthy();
    expect(computeSectionSpan(presetSec, 4)).toBe(1);
    expect(computeSectionSpan(presetSec, 2)).toBe(2);

    // Preset actions are wrapped in a horizontal .wam-preset-actions row
    const actionsRow = ctrl.querySelector(".wam-preset-actions");
    expect(actionsRow).toBeTruthy();
    expect(actionsRow.parentElement.classList.contains("wam-ctrl")).toBe(true);

    // Sequencer, Humanize, Generate, and unified Patterns & Chain live together in .wam-pattern-row
    const patternRow = ctrl.querySelector(".wam-pattern-row");
    expect(patternRow).toBeTruthy();
    expect(patternRow.querySelectorAll(":scope > .wam-section").length).toBe(4);
    expect(ctrl._seqControls.querySelectorAll(":scope > .wam-section").length).toBe(1);

    // Steps section stays as a direct .wam-section child of _seqControls (top);
    // compact toggle lives in its header, not inside a controls row
    const stepsSec = ctrl._seqControls.querySelector(":scope > .wam-section");
    expect(stepsSec).toBe(ctrl._seqPanel._stepsSectionEl);
    expect(stepsSec.querySelector(":scope > .wam-title .wam-title-toggle")).toBe(ctrl._seqPanel.compactBtn);
    expect(stepsSec.querySelector(".wam-section-controls .wam-toggle-btn")).toBeNull();

    // Humanize knobs render a single label each (no outer .wam-ctrl wrapper)
    const humanizeSec = [...patternRow.querySelectorAll(":scope > .wam-section")].find(
      (s) => s.querySelector(".wam-title")?.textContent === "Humanize",
    );
    expect(humanizeSec).toBeTruthy();
    expect(humanizeSec.querySelectorAll(".wam-ctrl").length).toBe(0);
    expect(humanizeSec.querySelectorAll("wam-knob").length).toBe(3);

    // Patterns, Chain, and Actions are grouped into .wam-patterns-system with inline labels + tooltips
    const patSystem = patternRow.querySelector(".wam-patterns-system");
    expect(patSystem).toBeTruthy();
    expect(patSystem.querySelectorAll(".wam-ctrl > label[data-tooltip]").length).toBe(4);

    // Simulate a measured 820px wide container and per-section heights in jsdom
    const topControls = ctrl._topControls;
    Object.defineProperty(topControls, "clientWidth", { value: 820, configurable: true });
    for (const sec of topControls.querySelectorAll(".wam-section")) {
      const kCount = sec.querySelectorAll("wam-knob").length;
      Object.defineProperty(sec, "offsetHeight", {
        value: kCount >= 7 ? 128 : 64,
        configurable: true,
      });
    }

    // Main Ctrl sections start hidden behind the full-width .wam-ctrl-bar toggle bar, just like idle FX stages
    expect(topControls.querySelector(".wam-ctrl-bar")).toBeTruthy();
    const ctrlStages = [...topControls.querySelectorAll(".wam-section[data-ctrl-stage]")];
    expect(ctrlStages.length).toBeGreaterThan(0);
    expect(ctrlStages.every((s) => s.hidden)).toBe(true);

    // Idle FX stages start hidden behind the full-width .wam-fx-bar toggle bar; toggling them open lays them out below Ctrl
    expect(topControls.querySelector(".wam-fx-bar")).toBeTruthy();
    const fxStages = [...topControls.querySelectorAll(".wam-section[data-fx-stage]")];
    expect(fxStages.length).toBe(7);
    expect(fxStages.every((s) => s.hidden)).toBe(true);

    ctrl.setAllCtrlSectionsOpen(true);
    ctrl._fxUnit.setAllStagesOpen(true);
    ctrl._masonry.layout();
    expect(topControls.hasAttribute("data-masonry")).toBe(true);
    expect(topControls.hasAttribute("data-fx-divider")).toBe(true);
    expect(parseInt(topControls.style.height, 10)).toBeGreaterThan(200);

    const ctrlSecs = [...topControls.querySelectorAll(".wam-section:not([data-fx-section])")];
    const fxSecs = [...topControls.querySelectorAll(".wam-section[data-fx-section]")];
    expect(ctrlSecs.length).toBeGreaterThan(1); // .wam-ctrl-bar + Ctrl sections
    expect(fxSecs.length).toBe(8); // .wam-fx-bar + 7 FX stages

    // Dedicated FX band: every Ctrl bottom is strictly above every FX top
    const maxCtrlBottom = Math.max(...ctrlSecs.map((s) => parseInt(s.style.top, 10) + s.offsetHeight));
    const minFxTop = Math.min(...fxSecs.map((s) => parseInt(s.style.top, 10)));
    expect(minFxTop).toBeGreaterThan(maxCtrlBottom);

    const voiceSec = ctrlSecs.find((s) => s.querySelector(".wam-title")?.textContent?.startsWith("Voice"));
    expect(voiceSec).toBeTruthy();
    expect(voiceSec.style.position).toBe("absolute");
    expect(parseInt(voiceSec.style.width, 10)).toBeGreaterThan(180);
    expect(parseInt(voiceSec.style.width, 10)).toBeLessThan(240);

    // Hiding FX clears the FX band divider cleanly
    ctrl._applyTopSectionPart("fx", false);
    ctrl._masonry.layout();
    expect(topControls.hasAttribute("data-fx-divider")).toBe(false);
  });

  it("stacks multi-dropdown sections and Sidechain Source + Reduction vertically in .wam-enum-stack", () => {
    const ctx = new AudioContext();

    const polyCtrl = document.createElement("wam-synth-poly-controls");
    document.body.appendChild(polyCtrl);
    polyCtrl.bind(new WebAudioSynthPoly(ctx), ctx, { color: "#0cf" });
    const polySections = [...polyCtrl.querySelectorAll(".wam-section")];
    const polyFilter = polySections.find((s) => s.querySelector(".wam-title")?.textContent === "Filter & Drive");
    expect(polyFilter.querySelector(".wam-enum-stack")?.querySelectorAll("select").length).toBe(2);
    const polyLfo1 = polySections.find((s) => s.querySelector(".wam-title")?.textContent === "LFO 1");
    expect(polyLfo1.querySelector(".wam-enum-stack")?.querySelectorAll("select").length).toBe(3);
    const sidechain = polySections.find((s) => s.querySelector(".wam-title")?.textContent === "Sidechain");
    const scStack = sidechain.querySelector(".wam-enum-stack");
    expect(scStack).toBeTruthy();
    expect(scStack.querySelector("wam-instrument-source-picker")).toBeTruthy();
    expect(scStack.querySelector(".wam-gr-meter")).toBeTruthy();

    const fmCtrl = document.createElement("wam-synth-fm-controls");
    document.body.appendChild(fmCtrl);
    fmCtrl.bind(new WebAudioSynthFM(ctx), ctx, { color: "#0cf" });
    const fmOps = [...fmCtrl.querySelectorAll(".wam-section")].find(
      (s) => s.querySelector(".wam-title")?.textContent === "FM Operators",
    );
    expect(fmOps.querySelector(".wam-enum-stack")?.querySelectorAll("select").length).toBe(3);

    const snareCtrl = document.createElement("wam-perc-snare-controls");
    document.body.appendChild(snareCtrl);
    snareCtrl.bind(new WebAudioPercSnare(ctx), ctx, { color: "#f80" });
    const shellBody = [...snareCtrl.querySelectorAll(".wam-section")].find(
      (s) => s.querySelector(".wam-title")?.textContent === "Shell Body",
    );
    expect(shellBody.querySelector(".wam-enum-stack")?.querySelectorAll("select").length).toBe(2);

    const looperCtrl = document.createElement("wam-sample-looper-controls");
    document.body.appendChild(looperCtrl);
    looperCtrl.bind(new WebAudioLoopPlayer(ctx), ctx, {
      color: "#0af",
      files: [{ label: "Break", file: "audio/samples/breaks/funky-drummer-loop-8.wav" }],
    });
    const loopSec = [...looperCtrl.querySelectorAll(".wam-section")].find(
      (s) => s.querySelector(".wam-title")?.textContent === "Loop",
    );
    expect(loopSec.querySelector(".wam-enum-stack")?.querySelectorAll("select").length).toBe(3);

    const samplerCtrl = document.createElement("wam-sample-player-controls");
    document.body.appendChild(samplerCtrl);
    samplerCtrl.bind(new WebAudioSamplePlayer(ctx), ctx, {
      color: "#0f8",
      files: [{ label: "Kick", file: "audio/samples/kicks/B.DRUM_14.wav" }],
    });
    const sampleSec = [...samplerCtrl.querySelectorAll(".wam-section")].find(
      (s) => s.querySelector(".wam-title")?.textContent === "Sample",
    );
    expect(sampleSec.querySelector(".wam-enum-stack")?.querySelectorAll("select").length).toBe(3);
  });

  it("includes Loop Player Pitch / Time inside masonry layout without overlapping Loop", () => {
    const ctx = new AudioContext();
    const looper = new WebAudioLoopPlayer(ctx, { useTimeStretch: true });
    const looperCtrl = document.createElement("wam-sample-looper-controls");
    document.body.appendChild(looperCtrl);
    looperCtrl.bind(looper, ctx, {
      color: "#8fa",
      files: [{ label: "Break", file: "audio/samples/breaks/funky-drummer-loop-8.wav" }],
    });
    looperCtrl.setAllPanels(true);
    looperCtrl.setAllCtrlSectionsOpen(true);
    looperCtrl.collapsed = false;

    const trackedSections = looperCtrl._masonry._allSections();
    const titles = trackedSections.map((s) => s.querySelector(".wam-title")?.textContent);
    expect(looperCtrl._topControls.querySelector(".wam-ctrl-bar")).toBeTruthy();
    expect(titles).toContain("Loop");
    expect(titles).toContain("Chop");
    expect(titles).toContain("Mix");
    expect(titles).toContain("Pitch / Time");
    expect(trackedSections.filter((s) => s.hasAttribute("data-fx-stage")).length).toBe(7);
    expect(trackedSections.some((s) => s.hasAttribute("data-fx-bar"))).toBe(true);

    const topControls = looperCtrl._topControls;
    Object.defineProperty(topControls, "clientWidth", { value: 820, configurable: true });
    for (const sec of trackedSections) {
      Object.defineProperty(sec, "offsetHeight", {
        value: sec.querySelector(".wam-title")?.textContent === "Loop" ? 132 : 76,
        configurable: true,
      });
    }

    looperCtrl._masonry.layout();

    const ctrlSecs = trackedSections.filter((s) => !s.hasAttribute("data-fx-section"));
    const fxSecs = trackedSections.filter((s) => s.hasAttribute("data-fx-section") && !s.hidden);
    const rects = ctrlSecs.map((s) => ({
      title: s.querySelector(".wam-title")?.textContent,
      x: parseInt(s.style.left, 10),
      y: parseInt(s.style.top, 10),
      w: parseInt(s.style.width, 10),
      h: s.offsetHeight,
      pos: s.style.position,
    }));

    expect(rects.every((r) => r.pos === "absolute" && Number.isFinite(r.x) && Number.isFinite(r.y))).toBe(true);
    // Verify no two Ctrl sections (Loop, Chop, Mix, Pitch / Time) overlap
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const overlapsX = a.x < b.x + b.w && a.x + a.w > b.x;
        const overlapsY = a.y < b.y + b.h && a.y + a.h > b.y;
        expect(overlapsX && overlapsY).toBe(false);
      }
    }

    // FX band still starts cleanly below every Ctrl section
    const maxCtrlBottom = Math.max(...rects.map((r) => r.y + r.h));
    const minFxTop = Math.min(...fxSecs.map((s) => parseInt(s.style.top, 10)));
    expect(minFxTop).toBeGreaterThan(maxCtrlBottom);
  });
});
