import { describe, it, expect, afterEach } from "vitest";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import "../src/web-audio/instruments/registry.js";
import {
  PatternTrack,
  patternNameForIndex,
  patternIndexForName,
  sortPatternNames,
} from "../src/web-audio/global/pattern-track.js";
import { undoHistory } from "../src/web-audio/global/undo-history.js";

describe("Dynamic unlimited sequencer patterns (A..Z, AA..)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    undoHistory.clear();
  });

  it("maps bijective base-26 indices and pattern names cleanly past Z", () => {
    expect(patternNameForIndex(0)).toBe("A");
    expect(patternNameForIndex(3)).toBe("D");
    expect(patternNameForIndex(4)).toBe("E");
    expect(patternNameForIndex(25)).toBe("Z");
    expect(patternNameForIndex(26)).toBe("AA");
    expect(patternNameForIndex(27)).toBe("AB");

    for (let i = 0; i <= 30; i++) {
      const name = patternNameForIndex(i);
      expect(patternIndexForName(name)).toBe(i);
    }
    expect(patternIndexForName("invalid-1")).toBe(-1);
    expect(sortPatternNames(["AA", "E", "A", "Z", "B"])).toEqual(["A", "B", "E", "Z", "AA"]);
  });

  it("headless PatternTrack plays patterns beyond D (E, AA) and launches dynamically", () => {
    const mkSteps = (activeIdx) =>
      Array.from({ length: 16 }, (_, i) => ({ active: i === activeIdx, note: 36 }));
    const track = new PatternTrack({
      patterns: {
        A: { steps: mkSteps(0) },
        E: { steps: mkSteps(4) },
        AA: { steps: mkSteps(8) },
      },
      chain: [0, 4, 26],
    });

    expect(track.patternNames).toEqual(["A", "E", "AA"]);
    expect(track.patternAt(0)).toBe("A");
    expect(track.patternAt(16)).toBe("E");
    expect(track.patternAt(32)).toBe("AA");

    expect(track.tick(20, 2.5, 0.125).slots.filter((s) => s.fires).map((s) => s.index)).toEqual([4]);
    expect(track.tick(40, 5.0, 0.125).slots.filter((s) => s.fires).map((s) => s.index)).toEqual([8]);

    expect(track.launch("AA")).toBe(true);
    expect(track.queued).toBe("AA");
    expect(track.launch("NOPE")).toBe(false);
  });

  it("starts fresh tracks with only A, adds/removes patterns beyond D (with undo), prunes chain, and round-trips JSON", () => {
    const ctx = new AudioContext();
    const synth = new WebAudioSynthAcid(ctx);
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(synth, ctx, {});

    const panel = ctrl._seqPanel;
    expect(panel.patternNames).toEqual(["A"]);
    expect(ctrl.querySelectorAll(".wam-pattern-tab")).toHaveLength(1);
    expect(ctrl.querySelector("[data-pattern-remove]").disabled).toBe(true);

    // Clicking '+' dynamically adds B..F (6 patterns)
    const addBtn = ctrl.querySelector("[data-pattern-add]");
    expect(addBtn).toBeTruthy();
    for (let i = 0; i < 5; i++) addBtn.click();
    expect(panel.patternNames).toEqual(["A", "B", "C", "D", "E", "F"]);
    expect(ctrl.querySelectorAll(".wam-pattern-tab")).toHaveLength(6);
    expect(ctrl.querySelector("[data-pattern-remove]").disabled).toBe(false);

    // Edit F and put it in the chain
    panel.selectPattern("F");
    panel.seq.updateStep(3, { active: true, note: 48 });
    panel.syncPatternEdit();
    panel.addChainEntry(); // [0, 5]
    expect(panel.chain).toEqual([0, 5]);

    // Save JSON with 6 patterns and restore onto fresh instrument
    const saved = ctrl.toJSON();
    expect(Object.keys(saved.patterns)).toEqual(["A", "B", "C", "D", "E", "F"]);

    const ctrl2 = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl2);
    ctrl2.bind(new WebAudioSynthAcid(ctx), ctx, {});
    ctrl2.fromJSON(saved);
    expect(ctrl2._seqPanel.patternNames).toEqual(["A", "B", "C", "D", "E", "F"]);
    expect(ctrl2._seqPanel.patterns.F.steps[3].active).toBe(true);
    expect(ctrl2.querySelectorAll(".wam-pattern-tab")).toHaveLength(6);

    // Removing pattern F prunes index 5 from chain and is undoable
    undoHistory.clear();
    expect(panel.removePattern("F")).toBe(true);
    expect(panel.patternNames).toEqual(["A", "B", "C", "D", "E"]);
    expect(panel.chain).toEqual([0]);

    undoHistory.undo();
    expect(panel.patternNames).toEqual(["A", "B", "C", "D", "E", "F"]);
    expect(panel.chain).toEqual([0, 5]);
    expect(panel.patterns.F.steps[3].active).toBe(true);

    // Cannot remove the last remaining pattern
    for (const p of ["F", "E", "D", "C", "B"]) panel.removePattern(p);
    expect(panel.patternNames).toEqual(["A"]);
    expect(panel.removePattern("A")).toBe(false);
  });
});
