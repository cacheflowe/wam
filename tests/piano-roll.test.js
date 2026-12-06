import { describe, it, expect, afterEach, vi } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import Kick808 from "../src/web-audio/instruments/perc-kick.js";
import WebAudioBreakSlicer from "../src/web-audio/instruments/sample-slicer.js";
import { undoHistory } from "../src/web-audio/global/undo-history.js";
import { flushGestures } from "../src/web-audio/global/undo-recorder.js";

describe("<wam-piano-roll> alternate sequencer view + properties bar", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    undoHistory.clear();
    vi.restoreAllMocks();
  });

  it("shows Roll toggle only on instruments with notes/slices and stays hidden on unpitched drums", () => {
    const ctx = new AudioContext();
    const acidCtrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(acidCtrl);
    acidCtrl.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Acid", color: "#4f8" });
    expect(acidCtrl.querySelector("[data-piano-roll-toggle]").hidden).toBe(false);
    expect(acidCtrl.querySelector("wam-piano-roll")).toBeNull(); // lazy mount!

    const kickCtrl = document.createElement("wam-perc-kick-controls");
    document.body.appendChild(kickCtrl);
    kickCtrl.bind(new Kick808(ctx), ctx, { title: "Kick", color: "#f60" });
    expect(kickCtrl.querySelector("[data-piano-roll-toggle]").hidden).toBe(true);
  });

  it("toggles notes, updates selected-step properties underneath, and syncs with <wam-step-seq> & Undo", () => {
    const ctx = new AudioContext();
    const acid = new WebAudioSynthAcid(ctx);
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(acid, ctx, { title: "Acid", color: "#4f8" });
    const auditionSpy = vi.spyOn(ctrl, "playNote");

    const rollBtn = ctrl.querySelector("[data-piano-roll-toggle]");
    rollBtn.click();
    const roll = ctrl.querySelector("wam-piano-roll");
    expect(roll).toBeTruthy();
    expect(roll.hidden).toBe(false);
    expect(ctrl.sequencer.hidden).toBe(true);

    // Pick two valid scale notes from noteOptions
    const opts = ctrl.sequencer.noteOptions;
    const lowMidi = opts[0][1];
    const highMidi = opts[opts.length - 1][1];
    ctrl.updateStep(3, { active: false, note: lowMidi, accent: false, ratchet: 1, probability: 1 });

    // Click empty cell on step 3, highMidi -> activates step 3 with highMidi and auditions
    const highCell = roll.querySelector(`.wam-pr-cell[data-pr-step="3"][data-pr-note="${highMidi}"]`);
    highCell.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    expect(ctrl.sequencer.steps[3].active).toBe(true);
    expect(ctrl.sequencer.steps[3].note).toBe(highMidi);
    expect(ctrl._patterns.A.steps[3].note).toBe(highMidi);
    expect(roll.selectedStep).toBe(3);
    expect(auditionSpy).toHaveBeenCalledWith(highMidi, { velocity: 0.85, snapToScale: false });

    // Properties inspector bar edits accent, ratchet, probability, and condition on Step 3
    expect(roll.querySelector("[data-pr-selected-label]").textContent).toBe("Step 4");
    roll.querySelector('[data-pr-prop="accent"]').click();
    expect(ctrl.sequencer.steps[3].accent).toBe(true);
    expect(highCell.hasAttribute("data-accent")).toBe(true);

    const ratSel = roll.querySelector('[data-pr-prop="ratchet"]');
    ratSel.value = "3";
    ratSel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(ctrl.sequencer.steps[3].ratchet).toBe(3);

    const probInput = roll.querySelector('[data-pr-prop="probability"]');
    probInput.value = "50";
    probInput.dispatchEvent(new Event("change", { bubbles: true }));
    expect(ctrl.sequencer.steps[3].probability).toBeCloseTo(0.5, 2);

    flushGestures();
    const condSel = roll.querySelector('[data-pr-prop="conditions"]');
    condSel.value = "1:2";
    condSel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(ctrl.sequencer.steps[3].conditions).toBe("1:2");

    // Global undo reverts only the condition edit back through step-seq & reflects in roll
    expect(undoHistory.undo()).toBeTruthy();
    expect(ctrl.sequencer.steps[3].conditions).toBe("off");
    expect(ctrl.sequencer.steps[3].active).toBe(true);
    expect(ctrl.sequencer.steps[3].note).toBe(highMidi);

    // Clicking the already-active cell toggles step 3 off; toggling Roll off restores step-seq view
    highCell.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    expect(ctrl.sequencer.steps[3].active).toBe(false);

    rollBtn.click();
    expect(roll.hidden).toBe(true);
    expect(ctrl.sequencer.hidden).toBe(false);
  });

  it("renders Break Slicer S1..S16 lanes top-to-bottom for breakbeat programming", () => {
    const ctx = new AudioContext();
    const slicer = new WebAudioBreakSlicer(ctx, { files: [] });
    const ctrl = document.createElement("wam-sample-slicer-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(slicer, ctx, { title: "Slicer", color: "#38bdf8", files: [] });

    ctrl.querySelector("[data-piano-roll-toggle]").click();
    const roll = ctrl.querySelector("wam-piano-roll");
    const rowLabels = [...roll.querySelectorAll("[data-pr-row-label]")].map((el) => el.textContent);
    expect(rowLabels[0]).toBe("S1");
    expect(rowLabels.at(-1)).toBe("S16");

    // Program slice S5 (MIDI 52) on step 2
    const s5Cell = roll.querySelector('.wam-pr-cell[data-pr-step="2"][data-pr-note="52"]');
    s5Cell.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    expect(ctrl.sequencer.steps[2].active).toBe(true);
    expect(ctrl.sequencer.steps[2].note).toBe(52);
  });

  it("auto-scrolls vertically to center active notes when opening Roll or switching patterns", () => {
    const ctx = new AudioContext();
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(new WebAudioSynthAcid(ctx), ctx, { title: "Acid", color: "#4f8" });

    const opts = ctrl.sequencer.noteOptions;
    const lowestMidi = opts[0][1]; // last row in descending piano roll
    const highestMidi = opts[opts.length - 1][1]; // top row

    // Pattern A: only bottom-octave note active -> scrollTop > 0 centered near bottom row
    ctrl.sequencer.steps.forEach((_, s) => ctrl.updateStep(s, { active: false }));
    ctrl.updateStep(0, { active: true, note: lowestMidi });

    ctrl.querySelector("[data-piano-roll-toggle]").click();
    const roll = ctrl.querySelector("wam-piano-roll");
    const scrollEl = roll.querySelector(".wam-pr-scroll");
    expect(scrollEl.scrollTop).toBeGreaterThan(150);

    // Switch to Pattern B with top-octave note -> scrollTop moves back toward top
    ctrl.selectPattern("B");
    ctrl.sequencer.steps.forEach((_, s) => ctrl.updateStep(s, { active: false }));
    ctrl.updateStep(0, { active: true, note: highestMidi });
    ctrl.selectPattern("B");
    expect(scrollEl.scrollTop).toBe(0);

    // Switch back to Pattern A -> re-centers on low note automatically
    ctrl.selectPattern("A");
    expect(scrollEl.scrollTop).toBeGreaterThan(150);
  });
});
