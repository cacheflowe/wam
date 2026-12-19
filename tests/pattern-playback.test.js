// Characterization tests for pattern playback (architecture-refactor Phase 0).
//
// Driven only through the song format (fromJSON) + step()/resetSequencer(),
// so they survived moving playback into the headless PatternTrack unchanged
// (Phase 1). The former KNOWN BUG / QUESTION tests now state the fixed /
// decided behavior and say what it was before.

import { describe, it, expect, vi, afterEach } from "vitest";
import { mountTrack, trackState, steps } from "./helpers/track-harness.js";
import { getJamMode, setJamMode, JAM_MODE_STORAGE_KEY, _resetJamModeForTests } from "../src/web-audio/global/jam-mode.js";
import { Events } from "../src/web-audio/global/events.js";
import WebAudioSynthBlipFX, { WebAudioSynthBlipFXControls } from "../src/web-audio/instruments/synth-blipfx.js";

const BAR = 16;

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("pattern playback — basics", () => {
  it("loops a single pattern every bar", () => {
    const t = mountTrack(trackState({ patterns: { A: [0, 4, 8, 12] } })).run(2 * BAR);
    expect(t.byBar(2)).toEqual([[0, 4, 8, 12], [0, 4, 8, 12]]);
  });

  it("fires at the tick's scheduled time with the step duration", () => {
    const t = mountTrack(trackState({ patterns: { A: [4] } })).run(BAR);
    expect(t.fired).toEqual([{ tick: 4, bar: 0, index: 4, time: 0.5, dur: 0.125 }]);
  });

  it("chain plays patterns in order and wraps", () => {
    const t = mountTrack(trackState({ patterns: { A: [0], B: [8] }, chain: [0, 1] })).run(4 * BAR);
    expect(t.byBar(4)).toEqual([[0], [8], [0], [8]]);
  });

  it("resetSequencer restarts the pattern at step 0", () => {
    const t = mountTrack(trackState({ patterns: { A: [0, 8] } })).run(4);
    t.ctrl.resetSequencer();
    t.fired.length = 0;
    t.run(BAR);
    expect(t.fired.map((f) => f.index)).toEqual([0, 8]);
  });

  it("Stop → Play mid-chain restarts the chain from pattern 1 (decided 2026-11-16; was: resumed on the current pattern)", () => {
    const t = mountTrack(trackState({ patterns: { A: [0], B: [8] }, chain: [0, 1] })).run(BAR + 4); // now in B
    t.ctrl.resetSequencer();
    t.fired.length = 0;
    t.run(BAR);
    expect(t.fired.map((f) => f.index)).toEqual([0]);
  });
});

describe("pattern playback — density (playEvery)", () => {
  it("plays every Nth bar and is silent in between", () => {
    const t = mountTrack(trackState({ patterns: { A: [0, 8] }, playEvery: 2 })).run(4 * BAR);
    expect(t.byBar(4)).toEqual([[0, 8], [], [0, 8], []]);
  });

  it("with density, the chain advances every played bar (fixed; was A A B B)", () => {
    const t = mountTrack(trackState({ patterns: { A: [0], B: [8] }, chain: [0, 1], playEvery: 2 })).run(8 * BAR);
    expect(t.byBar(8)).toEqual([[0], [], [8], [], [0], [], [8], []]);
  });
});

describe("pattern playback — rotation", () => {
  it("shifts the pattern left by N steps each bar (where hits land)", () => {
    const t = mountTrack(trackState({ patterns: { A: [0] }, rotationOffset: 1 })).run(4 * BAR);
    expect(t.positionsByBar(4)).toEqual([[0], [15], [14], [13]]);
  });

  it("respects the rotation interval (bars)", () => {
    const t = mountTrack(trackState({ patterns: { A: [0] }, rotationOffset: 1, rotationIntervalBars: 2 })).run(5 * BAR);
    expect(t.positionsByBar(5)).toEqual([[0], [0], [15], [15], [14]]);
  });

  it("with density, rotates once per played bar", () => {
    const t = mountTrack(trackState({ patterns: { A: [0] }, rotationOffset: 1, playEvery: 2 })).run(6 * BAR);
    expect(t.positionsByBar(6)).toEqual([[0], [], [15], [], [14], []]);
  });

  it("rotation is applied at read time — the stored pattern never moves and no step-change storm (fixed; was 67 rotate() calls / 8 bars)", () => {
    const t = mountTrack(trackState({ patterns: { A: [0] }, rotationOffset: 3, playEvery: 2 }));
    let rotations = 0;
    let stepChanges = 0;
    const orig = t.ctrl._seq.rotate.bind(t.ctrl._seq);
    t.ctrl._seq.rotate = (n) => {
      rotations++;
      return orig(n);
    };
    t.ctrl._seq.addEventListener("step-change", () => stepChanges++);
    t.run(8 * BAR);
    expect(rotations).toBe(0);
    expect(stepChanges).toBe(0);
    expect(t.ctrl.toJSON().patterns.A.steps.findIndex((s) => s.active)).toBe(0);
  });
});

describe("pattern playback — speed multiplier", () => {
  it("2x plays the 16-step pattern twice per bar", () => {
    const t = mountTrack(trackState({ patterns: { A: [0] }, speed: 2 })).run(2 * BAR);
    expect(t.fired.map((f) => [f.tick, f.index])).toEqual([[0, 0], [8, 0], [16, 0], [24, 0]]);
  });

  it("2x splits each tick into two sub-steps (second at +half a step)", () => {
    const t = mountTrack(trackState({ patterns: { A: [1] }, speed: 2 })).run(1);
    expect(t.fired).toEqual([{ tick: 0, bar: 0, index: 1, time: 0.0625, dur: 0.0625 }]);
  });

  it("0.5x plays one step every other tick (pattern spans 2 bars)", () => {
    const t = mountTrack(trackState({ patterns: { A: [0, 1] }, speed: 0.5 })).run(4 * BAR);
    expect(t.fired.map((f) => [f.tick, f.index])).toEqual([[0, 0], [2, 1], [32, 0], [34, 1]]);
  });
});

describe("pattern playback — per-step options", () => {
  it("probability: fires when Math.random() < probability", () => {
    const seq = [0.1, 0.9, 0.1, 0.9];
    let k = 0;
    vi.spyOn(Math, "random").mockImplementation(() => seq[k++ % seq.length]);
    const t = mountTrack(trackState({ patterns: { A: steps([0], { 0: { probability: 0.5 } }) } })).run(4 * BAR);
    expect(t.byBar(4)).toEqual([[0], [], [0], []]);
  });

  it("trig condition 1:2 fires on the first of every two bars", () => {
    const t = mountTrack(trackState({ patterns: { A: steps([0], { 0: { conditions: "1:2" } }) } })).run(4 * BAR);
    expect(t.byBar(4)).toEqual([[0], [], [0], []]);
  });

  it("trig conditions count pattern cycles at 0.5x (1:2 → real bars 0 and 4)", () => {
    const t = mountTrack(trackState({ patterns: { A: steps([0], { 0: { conditions: "1:2" } }) }, speed: 0.5 })).run(8 * BAR);
    expect(t.fired.map((f) => f.bar)).toEqual([0, 4]);
  });

  it("trig conditions count played cycles: with density 2, 1:2 fires on every other played bar (decided 2026-11-16; was every played bar)", () => {
    const t = mountTrack(trackState({ patterns: { A: steps([0], { 0: { conditions: "1:2" } }) }, playEvery: 2 })).run(8 * BAR);
    expect(t.byBar(8)).toEqual([[0], [], [], [], [0], [], [], []]);
  });

  it("ratchet N triggers the instrument N times within the step, evenly spaced", () => {
    const t = mountTrack(trackState({ patterns: { A: steps([0], { 0: { ratchet: 3 } }) } })).run(BAR);
    expect(t.fired).toHaveLength(1);
    const times = t.hits.map((h) => h.args[1]); // kick.trigger(velocity, atTime)
    expect(times).toHaveLength(3);
    expect(times[0]).toBeCloseTo(0);
    expect(times[1]).toBeCloseTo(0.125 / 3);
    expect(times[2]).toBeCloseTo((2 * 0.125) / 3);
  });
});

describe("pattern playback — jam + launch", () => {
  it("a queued jam plays only on a tick where no step fired", () => {
    const t = mountTrack(trackState({ patterns: { A: [0] } }));
    t.ctrl._queueJam();
    t.run(1); // step 0 fires → jam swallowed
    t.ctrl._queueJam();
    t.run(1); // step 1 empty → jam plays
    expect(t.jams.map((j) => j.tick)).toEqual([1]);
  });

  it("jam plays immediately while the clock is stopped (audition in isolation)", () => {
    const t = mountTrack(trackState({ patterns: { A: [0] } }));
    t.ctrl.clock = { running: false, current: null };
    t.ctrl._queueJam();
    expect(t.jams).toHaveLength(1);
    expect(t.ctrl._jamPending).toBe(false);
  });

  it("jam button fires on press (touch-friendly), not again on the click that follows", () => {
    const t = mountTrack(trackState({ patterns: { A: [0] } }));
    t.ctrl.clock = { running: false, current: null };
    const btn = t.ctrl.querySelector(".wam-jam-btn");
    // jsdom has no PointerEvent; the handler only reads `button`.
    btn.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(t.jams).toHaveLength(1);
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); // pointer click after the press
    expect(t.jams).toHaveLength(1);
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 })); // keyboard Enter/Space
    expect(t.jams).toHaveLength(2);
    btn.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 2 })); // right button ignored
    expect(t.jams).toHaveLength(2);
  });

  it("jam button is multi-touch ready: every finger fires, no delegated click sound", () => {
    const t = mountTrack(trackState({ patterns: { A: [0] } }));
    t.ctrl.clock = { running: false, current: null };
    const btn = t.ctrl.querySelector(".wam-jam-btn");
    // Two fingers down with no lift in between: two hits (no click ever comes for a multi-finger tap).
    btn.dispatchEvent(Object.assign(new MouseEvent("pointerdown", { bubbles: true, button: 0 }), { pointerId: 2 }));
    btn.dispatchEvent(Object.assign(new MouseEvent("pointerdown", { bubbles: true, button: 0 }), { pointerId: 3 }));
    expect(t.jams).toHaveLength(2);
    // The press sound plays on contact (wireJamPress), so the late click-time sound is off.
    expect(btn.dataset.uiSound).toBe("off");
  });

  it("jam still waits for the next free step while the clock runs", () => {
    const t = mountTrack(trackState({ patterns: { A: [0] } }));
    t.ctrl.clock = { running: true, current: null };
    t.ctrl._queueJam();
    expect(t.jams).toHaveLength(0);
    expect(t.ctrl._jamPending).toBe(true);
  });

  describe("jam timing 'now'", () => {
    afterEach(() => {
      setJamMode("beat", { persist: false });
      _resetJamModeForTests();
      localStorage.removeItem(JAM_MODE_STORAGE_KEY);
    });

    it("plays right away while the clock runs, and doesn't play again on the next step", () => {
      const t = mountTrack(trackState({ patterns: { A: [0] } }));
      t.ctrl.clock = { running: true, current: null };
      setJamMode("now");
      t.ctrl._queueJam();
      expect(t.jams).toHaveLength(1);
      expect(t.ctrl._jamPending).toBe(false);
      t.run(2); // step 1 is empty: a queued jam would have played here
      expect(t.jams).toHaveLength(1);
    });

    it("persists, falls back to 'beat' for junk, and broadcasts the change", () => {
      const seen = [];
      const on = (e) => seen.push(e.detail.mode);
      document.addEventListener(Events.JAM_MODE_CHANGE, on);
      setJamMode("now");
      expect(localStorage.getItem(JAM_MODE_STORAGE_KEY)).toBe("now");
      _resetJamModeForTests();
      expect(getJamMode()).toBe("now"); // read back from storage
      setJamMode("sideways");
      expect(getJamMode()).toBe("beat");
      document.removeEventListener(Events.JAM_MODE_CHANGE, on);
      expect(seen).toEqual(["now", "beat"]);
    });
  });

  it("launchPattern mid-bar queues until the next bar, then loops alone", () => {
    const t = mountTrack(trackState({ patterns: { A: [0], B: [4] }, chain: [0, 1] })).run(6);
    t.ctrl.launchPattern("B");
    expect(t.ctrl.queuedPattern).toBe("B");
    t.run(BAR - 6 + 2 * BAR);
    expect(t.byBar(3)).toEqual([[0], [4], [4]]);
    expect(t.ctrl.queuedPattern).toBeNull();
    expect(t.ctrl.playingPattern).toBe("B");
  });

  it("launchPattern on a bar boundary switches immediately", () => {
    const t = mountTrack(trackState({ patterns: { A: [0], B: [4] } }));
    t.ctrl.launchPattern("B");
    expect(t.ctrl.queuedPattern).toBeNull();
    t.run(BAR);
    expect(t.byBar(1)).toEqual([[4]]);
  });
});

describe("pattern playback — BlipFX", () => {
  it("unlocked (Rand/Trig ON): fires by chance, randomizes sound, and paints/erases the trail", () => {
    const t = mountTrack(
      { ...trackState({ patterns: { A: [] } }), params: { chance: 0.5, locked: false } },
      { Instrument: WebAudioSynthBlipFX, Controls: WebAudioSynthBlipFXControls },
    );
    const randSpy = vi.spyOn(t.inst, "randomize");
    // Step 0: 0.1 < 0.5 (fires); Step 1: 0.9 >= 0.5 (skips); Step 2: 0.2 < 0.5 (fires); rest: 0.9
    const rolls = { 0: 0.1, 1: 0.9, 2: 0.2 };
    vi.spyOn(Math, "random").mockImplementation(() => rolls[t.tick] ?? 0.9);

    t.run(BAR);
    expect(t.byBar(1)).toEqual([[0, 2]]);
    expect(t.hits.map((h) => h.args[0])).toEqual([0, 0.25]);
    expect(randSpy).toHaveBeenCalledTimes(2);
    expect(t.ctrl._seq.steps[0].active).toBe(true);
    expect(t.ctrl._seq.steps[1].active).toBe(false);
    expect(t.ctrl._seq.steps[2].active).toBe(true);
    expect(t.ctrl.toJSON().patterns.A.steps[0].active).toBe(true);
    expect(t.ctrl.toJSON().patterns.A.steps[2].active).toBe(true);

    // Second bar with all misses erases the previous trail
    vi.spyOn(Math, "random").mockReturnValue(0.9);
    t.run(BAR);
    expect(t.byBar(2)[1]).toEqual([]);
    expect(t.ctrl._seq.steps[0].active).toBe(false);
    expect(t.ctrl._seq.steps[2].active).toBe(false);
  });

  it("unlocked respects speed, density, setActiveStep, and resetSequencer", () => {
    const t = mountTrack(
      { ...trackState({ patterns: { A: [] }, playEvery: 2, speed: 2 }), params: { chance: 1, locked: false } },
      { Instrument: WebAudioSynthBlipFX, Controls: WebAudioSynthBlipFXControls },
    );
    t.run(1); // tick 0 at 2x fires slots 0 and 1
    expect(t.fired.map((f) => [f.index, f.time, f.dur])).toEqual([
      [0, 0, 0.0625],
      [1, 0.0625, 0.0625],
    ]);
    t.ctrl.setActiveStep(0);
    expect(t.ctrl._seq.activeStep).toBe(1);
    t.ctrl.setActiveStep(-1);
    expect(t.ctrl._seq.activeStep).toBe(-1);

    // Remaining 7 ticks complete bar 0 (16 steps total), then bar 1 (density 2) is silent
    t.run(BAR - 1);
    expect(t.fired).toHaveLength(16);
    t.ctrl.resetSequencer();
    expect(t.ctrl._seq.activeStep).toBe(-1);
  });

  it("locked (Rand/Trig OFF): plays the grid pattern as-is without randomizing sound", () => {
    const t = mountTrack(
      {
        ...trackState({ patterns: { A: steps([1, 5], { 1: { ratchet: 2 } }), B: [8] }, chain: [0, 1] }),
        params: { chance: 0, locked: true },
      },
      { Instrument: WebAudioSynthBlipFX, Controls: WebAudioSynthBlipFXControls },
    );
    const randSpy = vi.spyOn(t.inst, "randomize");
    t.run(2 * BAR);
    expect(t.byBar(2)).toEqual([[1, 5], [8]]);
    // Step 1 ratchets 2x -> 2 trigger hits, plus step 5 -> 1, plus step 8 -> 1
    expect(t.hits).toHaveLength(4);
    expect(randSpy).not.toHaveBeenCalled();
  });

  it("preset mode (default): plays sequenced steps with fixed preset sound and Jam does not randomize", () => {
    const t = mountTrack(
      {
        ...trackState({ patterns: { A: [0, 4] } }),
        params: { mode: "preset", chance: 0 },
      },
      { Instrument: WebAudioSynthBlipFX, Controls: WebAudioSynthBlipFXControls },
    );
    const randSpy = vi.spyOn(t.inst, "randomize");
    t.run(BAR);
    expect(t.byBar(1)).toEqual([[0, 4]]);
    expect(t.hits).toHaveLength(2);
    expect(randSpy).not.toHaveBeenCalled();

    t.ctrl._triggerJam(1.0, 0.125);
    expect(randSpy).not.toHaveBeenCalled();
    expect(t.ctrl._sliders.chance.style.opacity).toBe("0.45");

    // Sequencer Generate section exposes the pattern Randomize button (RECIPES.fx)
    const randBtn = t.ctrl._seqPanel.randBtn;
    expect(randBtn).toBeTruthy();
    t.ctrl._seqPanel.setPatternSteps("A", t.ctrl.toJSON().patterns.A.steps.map((s) => ({ ...s, active: false })));
    randBtn.click();
    expect(t.ctrl.toJSON().patterns.A.steps.some((s) => s.active)).toBe(true);
  });

  it("randSound mode: plays sequencer steps and randomizes sound on each hit and Jam", () => {
    const t = mountTrack(
      {
        ...trackState({ patterns: { A: steps([1, 5], { 1: { ratchet: 2 } }) } }),
        params: { mode: "randSound", chance: 0 },
      },
      { Instrument: WebAudioSynthBlipFX, Controls: WebAudioSynthBlipFXControls },
    );
    const randSpy = vi.spyOn(t.inst, "randomize");
    t.run(BAR);
    expect(t.byBar(1)).toEqual([[1, 5]]);
    expect(t.hits).toHaveLength(3); // 2 from ratchet + 1 from step 5
    expect(randSpy).toHaveBeenCalledTimes(2); // once per active step slot
    expect(t.ctrl._seq.steps[1].active).toBe(true);
    expect(t.ctrl._seq.steps[5].active).toBe(true);

    t.ctrl._triggerJam(1.0, 0.125);
    expect(randSpy).toHaveBeenCalledTimes(3);
  });

  it("chance mode: triggers randomly by chance and paints trail without randomizing sound", () => {
    const t = mountTrack(
      { ...trackState({ patterns: { A: [] } }), params: { mode: "chance", chance: 0.5 } },
      { Instrument: WebAudioSynthBlipFX, Controls: WebAudioSynthBlipFXControls },
    );
    const randSpy = vi.spyOn(t.inst, "randomize");
    const rolls = { 0: 0.1, 1: 0.9, 3: 0.2 };
    vi.spyOn(Math, "random").mockImplementation(() => rolls[t.tick] ?? 0.9);

    t.run(BAR);
    expect(t.byBar(1)).toEqual([[0, 3]]);
    expect(randSpy).not.toHaveBeenCalled();
    expect(t.ctrl._seq.steps[0].active).toBe(true);
    expect(t.ctrl._seq.steps[3].active).toBe(true);
    expect(t.ctrl._sliders.chance.style.opacity).toBe("1");

    t.ctrl._triggerJam(1.0, 0.125);
    expect(randSpy).not.toHaveBeenCalled();
  });

  it("chaos mode: triggers randomly by chance, paints trail, and randomizes sound on each hit", () => {
    const t = mountTrack(
      { ...trackState({ patterns: { A: [] } }), params: { mode: "chaos", chance: 0.5 } },
      { Instrument: WebAudioSynthBlipFX, Controls: WebAudioSynthBlipFXControls },
    );
    const randSpy = vi.spyOn(t.inst, "randomize");
    const rolls = { 2: 0.1, 6: 0.2 };
    vi.spyOn(Math, "random").mockImplementation(() => rolls[t.tick] ?? 0.9);

    t.run(BAR);
    expect(t.byBar(1)).toEqual([[2, 6]]);
    expect(randSpy).toHaveBeenCalledTimes(2);
    expect(t.ctrl._seq.steps[2].active).toBe(true);
    expect(t.ctrl._seq.steps[6].active).toBe(true);
  });
});
