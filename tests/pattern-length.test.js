import { describe, it, expect, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import {
  cycleLength,
  normalizeLength,
  PatternTrack,
  patternLength,
  resizeSteps,
  trackPosition,
} from "../src/web-audio/global/pattern-track.js";
import { generatePattern, OPS, seededRng } from "../src/web-audio/global/pattern-gen.js";
import { SequencerHardware } from "../src/web-audio/midi/sequencer-hardware.js";
import { LED } from "../src/web-audio/midi/launch-control-xl.js";
import { undoHistory } from "../src/web-audio/global/undo-history.js";
import { startUndoRecording } from "../src/web-audio/global/undo-recorder.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";

const steps = (n, on = []) => Array.from({ length: n }, (_, i) => ({ active: on.includes(i), note: 48 + (i % 12) }));

describe("pattern length engine (16/32/64)", () => {
  it("cycle length is steps / speed", () => {
    expect([cycleLength(1, 32), cycleLength(2, 32), cycleLength(0.5, 32)]).toEqual([32, 16, 64]);
    expect([cycleLength(1, 64), cycleLength(2, 64)]).toEqual([64, 32]);
    expect(cycleLength(1)).toBe(16); // default unchanged
  });

  it("positions run through all 32 steps before the chain advances; rotation wraps at the length", () => {
    expect(trackPosition(20, { steps: 32 }).slots).toEqual([{ index: 20, sub: 0, of: 1 }]);
    expect(trackPosition(31, { steps: 32, chainLength: 2 }).chainIndex).toBe(0);
    expect(trackPosition(32, { steps: 32, chainLength: 2 }).chainIndex).toBe(1);
    expect(trackPosition(32 * 3, { steps: 32, rotationOffset: 12 }).rotation).toBe((3 * 12) % 32);
    expect(trackPosition(5, { steps: 64, speed: 2 }).slots.map((s) => s.index)).toEqual([10, 11]);
  });

  it("PatternTrack derives its length from the step arrays and plays steps past 16", () => {
    const track = new PatternTrack({ patterns: { A: { steps: steps(32, [20]) }, B: { steps: steps(32, [0]) } }, chain: [0, 1] });
    track.rng = () => 0;
    expect(track.steps).toBe(32);
    const at20 = track.tick(20, 0, 0.1);
    expect(at20.patternName).toBe("A");
    expect(at20.slots[0]).toMatchObject({ index: 20, fires: true });
    expect(track.tick(32, 0, 0.1).patternName).toBe("B");
  });

  it("resizeSteps repeats bars when growing and cuts when shrinking; lengths snap to 16/32/64", () => {
    const src = steps(16, [0, 4]);
    const grown = resizeSteps(src, 32);
    expect(grown).toHaveLength(32);
    expect(grown.filter((s) => s.active).length).toBe(4);
    expect(grown[16]).toEqual(src[0]);
    expect(grown[16]).not.toBe(src[0]); // copies
    expect(resizeSteps(grown, 16).map((s) => s.active)).toEqual(src.map((s) => s.active));
    expect([normalizeLength(8), normalizeLength(16), normalizeLength(33), normalizeLength(64)]).toEqual([16, 16, 32, 64]);
    expect(patternLength({ A: { steps: steps(16) }, B: { steps: steps(64) } })).toBe(64);
  });
});

describe("pattern generator and Evolve ops at 32/64 steps", () => {
  it("generatePattern fills the whole length as a phrase (bar 1 and 3 match; 2 and 4 may vary)", () => {
    const { steps: s, meta } = generatePattern("drums", { steps: 64, rng: seededRng(3) });
    expect(s).toHaveLength(64);
    expect(s.slice(32, 48).map((x) => x.active)).toEqual(s.slice(0, 16).map((x) => x.active));
    expect(meta.bars.split(" ")).toHaveLength(4);
    expect(meta.bars.startsWith("A")).toBe(true);
    expect(generatePattern("drums", { rng: seededRng(3) }).steps).toHaveLength(16);
  });

  it("ops use the real length (no corrupt steps past 16)", () => {
    const s = steps(32, [0, 31]);
    const rotated = OPS.rotate(s, 1);
    expect(rotated[0].active).toBe(true); // 31 wrapped to 0
    expect(rotated[1].active).toBe(true);
    expect(OPS.reverse(s)[31].active).toBe(true);
    expect(OPS.reverse(s).every((x) => typeof x.active === "boolean")).toBe(true);
    const filled = OPS.fill(steps(32), seededRng(1));
    expect(filled.slice(0, 28).some((x) => x.active)).toBe(false); // only the last beat of the pattern
    expect(filled.slice(28).some((x) => x.active)).toBe(true);
    const flipped = OPS.flip(steps(64), 20, seededRng(2));
    expect(flipped).toHaveLength(64);
    expect(flipped.every((x) => typeof x.active === "boolean")).toBe(true);
    expect(OPS.thicken(steps(32), 3)).toHaveLength(32);
  });
});

describe("sequencer panel length + step grid bars", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    undoHistory.clear();
  });

  function mono() {
    const ctx = new AudioContext();
    const inst = new WebAudioSynthMono(ctx);
    const ctrl = document.createElement("wam-synth-mono-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(inst, ctx, {});
    return { inst, ctrl, panel: ctrl._seqPanel, seq: ctrl._seqPanel.seq };
  }

  it("Length resizes every pattern, renders stacked 16-step rows without bar tabs, and is undoable", () => {
    startUndoRecording();
    const { panel, seq } = mono();
    panel.addPattern();
    const select = panel.lengthSelect;
    expect(select.value).toBe("16");
    expect(seq.querySelector(".wass-bars")).toBeNull();

    select.value = "32";
    select.dispatchEvent(new Event("change"));
    expect(Object.values(panel.patterns).every((p) => p.steps.length === 32)).toBe(true);
    expect(panel.patternLength).toBe(32);
    expect(seq.barCount).toBe(2);
    expect(seq.querySelector(".wass-bars")).toBeNull();
    expect(seq.querySelectorAll(".wass-bar")).toHaveLength(0);
    const cells = seq.querySelectorAll(".wass-step");
    expect(cells).toHaveLength(32);
    expect([...cells].every((c) => c.hidden === false)).toBe(true);
    expect(cells[0].hasAttribute("data-beat")).toBe(true);
    expect(cells[1].hasAttribute("data-beat")).toBe(false);
    expect(cells[4].hasAttribute("data-beat")).toBe(true);
    expect(cells[16].hasAttribute("data-beat")).toBe(true);
    expect(panel.rotateInput.max).toBe("31");

    undoHistory.undo();
    expect(panel.patternLength).toBe(16);
    expect(select.value).toBe("16");
  });

  it("bars page hardware state via setBar and emit step-page-change while keeping all 64 steps visible", () => {
    const { panel, seq } = mono();
    panel.setPatternLength(64);
    const pages = [];
    seq.addEventListener("step-page-change", (e) => pages.push(e.detail));
    seq.setBar(2);
    expect(seq.bar).toBe(2);
    expect(seq.pageOffset).toBe(32);
    expect(pages.at(-1)).toEqual({ bar: 2, offset: 32 });
    const cells = seq.querySelectorAll(".wass-step");
    expect(cells).toHaveLength(64);
    expect([...cells].every((c) => c.hidden === false)).toBe(true);

    seq.setActiveStep(50);
    expect(seq.bar).toBe(2); // Follow off: stays put
    seq.follow = true;
    expect(seq.bar).toBe(3);
    seq.setActiveStep(5);
    expect(seq.bar).toBe(0);
  });

  it("saves and restores the length; mixed lengths load padded to the longest", () => {
    const { panel, ctrl } = mono();
    panel.setPatternLength(32);
    const json = ctrl.toJSON();
    expect(json.patterns.A.steps).toHaveLength(32);

    const b = mono();
    b.ctrl.fromJSON(json);
    expect(b.panel.patternLength).toBe(32);
    expect(b.panel.lengthSelect.value).toBe("32");

    const c = mono();
    c.ctrl.fromJSON({ patterns: { A: { steps: steps(16, [1]) }, B: { steps: steps(32, [20]) } }, chain: [0, 1] });
    expect(c.panel.patterns.A.steps).toHaveLength(32);
    expect(c.panel.patterns.A.steps[17].active).toBe(true); // bar repeated
  });

  it("randomize fills the whole pattern", () => {
    const { panel, ctrl } = mono();
    panel.setPatternLength(64);
    ctrl.randomize();
    expect(panel.patterns[panel.editedPatternName()].steps).toHaveLength(64);
  });

  it("LCXL step buttons show and edit the bar shown in the grid", () => {
    const { panel, seq } = mono();
    panel.setPatternLength(32);
    const leds = new Map();
    const out = { queueControlLed: (id, color) => leds.set(id, color) };
    const hw = new SequencerHardware(out, document);
    for (let i = 0; i < 32; i++) seq.updateStep(i, { active: false });
    seq.updateStep(17, { active: true });
    hw.setSequencer(seq);
    expect(leds.get("focus2")).toBe(LED.OFF); // bar 1: step 2 is off
    seq.setBar(1);
    hw._paint();
    expect(hw.pageOffset).toBe(16);
    expect(leds.get("focus2")).toBe(LED.GREEN_LOW); // bar 2: step 18 (index 17) is on
    // A button press toggles pageOffset + button.
    hw._stepForBinding = () => 2;
    hw._handleInput({ kind: "trigger", binding: {}, pressed: true });
    expect(seq.steps[18].active).toBe(true);
    expect(seq.steps[2].active).toBe(false);
  });
});

describe("randomizer variety: bar variations and note lengths", () => {
  it("long patterns are not always a straight repeat of bar 1", () => {
    let varied = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const { steps: s } = generatePattern("kick", { steps: 32, rng: seededRng(seed) });
      if (JSON.stringify(s.slice(16)) !== JSON.stringify(s.slice(0, 16))) varied++;
    }
    expect(varied).toBeGreaterThan(10);
  });

  it("melodic roles get note lengths; legato holds to the next hit", () => {
    const styles = new Set();
    for (let seed = 1; seed <= 30; seed++) {
      const { steps: s, meta } = generatePattern("pad", { steps: 16, rng: seededRng(seed) });
      styles.add(meta.lengths);
      if (meta.lengths === "legato") {
        const on = s.flatMap((x, i) => (x.active ? [i] : []));
        on.forEach((i, n) => {
          const next = on[n + 1] ?? on[0] + 16;
          expect(s[i].length).toBe(Math.min(16, next - i));
        });
      }
    }
    expect(styles.has("legato")).toBe(true);
    const { meta: drum } = generatePattern("kick", { rng: seededRng(2) });
    expect(drum.lengths).toBeUndefined();
  });
});
