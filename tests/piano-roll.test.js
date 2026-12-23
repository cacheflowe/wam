import { describe, it, expect, afterEach, vi } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";
import Kick808 from "../src/web-audio/instruments/perc-kick.js";
import WebAudioBreakSlicer from "../src/web-audio/instruments/sample-slicer.js";
import { undoHistory } from "../src/web-audio/global/undo-history.js";
import { flushGestures, startUndoRecording } from "../src/web-audio/global/undo-recorder.js";
import { FxChain, FX_LOCK_PARAMS } from "../src/web-audio/fx/fx-chain.js";
import WebAudioFxSaturator from "../src/web-audio/fx/fx-saturator.js";
import WebAudioFxReverb from "../src/web-audio/fx/fx-reverb.js";
import { SongPlayer } from "../src/web-audio/global/song-player.js";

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
    expect(ratSel.tagName.toLowerCase()).toBe("wam-slider");
    expect(ratSel.closest(".wam-ctrl")?.querySelector("label[data-tooltip]")).toBeTruthy();
    ratSel.value = "3";
    ratSel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(ctrl.sequencer.steps[3].ratchet).toBe(3);

    const lenSel = roll.querySelector('[data-pr-prop="length"]');
    expect(lenSel.tagName.toLowerCase()).toBe("wam-slider");
    expect(lenSel.closest(".wam-ctrl")?.querySelector("label[data-tooltip]")).toBeTruthy();

    const probInput = roll.querySelector('[data-pr-prop="probability"]');
    expect(probInput.tagName.toLowerCase()).toBe("wam-slider");
    expect(probInput.closest(".wam-ctrl")?.querySelector("label[data-tooltip]")).toBeTruthy();
    expect(roll.querySelectorAll('input[type="range"]')).toHaveLength(0);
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
    ctrl._seqPanel.addPattern({ select: false, recordUndo: false });
    ctrl.selectPattern("B");
    ctrl.sequencer.steps.forEach((_, s) => ctrl.updateStep(s, { active: false }));
    ctrl.updateStep(0, { active: true, note: highestMidi });
    ctrl.selectPattern("B");
    expect(scrollEl.scrollTop).toBe(0);

    // Switch back to Pattern A -> re-centers on low note automatically
    ctrl.selectPattern("A");
    expect(scrollEl.scrollTop).toBeGreaterThan(150);
  });

  it("supports per-step Note length (tail visualization, scaled ADSR duration, serialization & undo)", () => {
    const stopUndo = startUndoRecording(document);
    try {
      const ctx = new AudioContext();
      const mono = new WebAudioSynthMono(ctx);
      mono.gate = 1;
      const ctrl = document.createElement("wam-synth-mono-controls");
      document.body.appendChild(ctrl);
      ctrl.bind(mono, ctx, { title: "Mono", color: "#0cf" });

      const opts = ctrl.sequencer.noteOptions;
      const note = opts[4][1];
      ctrl.sequencer.steps.forEach((_, s) => ctrl.updateStep(s, { active: false }));
      ctrl.updateStep(2, { active: true, note, length: 1 });
      flushGestures();
      undoHistory.clear();

      ctrl.querySelector("[data-piano-roll-toggle]").click();
      const roll = ctrl.querySelector("wam-piano-roll");
      roll.selectStep(2);

      const lenSel = roll.querySelector('[data-pr-prop="length"]');
      expect(lenSel).toBeTruthy();
      expect(Number(lenSel.value)).toBe(1);

      // Set length to 4 steps -> steps 3, 4, 5 show [data-tail] bar on the same note row
      lenSel.value = "4";
      lenSel.dispatchEvent(new Event("change", { bubbles: true }));
      flushGestures();
      expect(ctrl.sequencer.steps[2].length).toBe(4);
      expect(ctrl._patterns.A.steps[2].length).toBe(4);
      expect(roll.querySelector(`.wam-pr-cell[data-pr-step="3"][data-pr-note="${note}"]`).hasAttribute("data-tail")).toBe(true);
      expect(roll.querySelector(`.wam-pr-cell[data-pr-step="5"][data-pr-note="${note}"]`).hasAttribute("data-tail")).toBe(true);
      expect(roll.querySelector(`.wam-pr-cell[data-pr-step="6"][data-pr-note="${note}"]`).hasAttribute("data-tail")).toBe(false);

      // Trigger duration scales by 4 * stepDur
      const trigSpy = vi.spyOn(mono, "trigger");
      mono.triggerSequenceStep(2, ctrl.sequencer.steps[2], 1.0, 0.125);
      expect(trigSpy).toHaveBeenCalledWith(note, 0.5, 0.8, 1.0);

      // Serialization round-trip preserves length
      const saved = ctrl.toJSON();
      expect(saved.patterns.A.steps[2].length).toBe(4);
      ctrl.updateStep(2, { length: 1 });
      expect(ctrl.sequencer.steps[2].length).toBeUndefined();
      ctrl.fromJSON(saved);
      expect(ctrl.sequencer.steps[2].length).toBe(4);

      // Scoped undo restores prior length when edited cleanly
      undoHistory.clear();
      ctrl.updateStep(2, { active: true, note, length: 2 });
      flushGestures();
      expect(ctrl.sequencer.steps[2].length).toBe(2);
      expect(undoHistory.undo()).toBeTruthy();
      expect(ctrl.sequencer.steps[2].length).toBe(4);
    } finally {
      stopUndo();
    }
  });

  it("supports per-step Parameter Locks (trigger-time override+restore, allowlist safety, UI chips & undo)", () => {
    const stopUndo = startUndoRecording(document);
    try {
      const ctx = new AudioContext();
      const mono = new WebAudioSynthMono(ctx);
      mono.detune = 0;
      mono.oscType = "sawtooth";
      mono.volume = 0.7;

      const ctrl = document.createElement("wam-synth-mono-controls");
      document.body.appendChild(ctrl);
      ctrl.bind(mono, ctx, { title: "Mono", color: "#0cf" });

      const note = ctrl.sequencer.noteOptions[3][1];
      ctrl.sequencer.steps.forEach((_, s) => ctrl.updateStep(s, { active: false }));
      ctrl.updateStep(0, { active: true, note });
      ctrl.updateStep(1, { active: true, note });
      flushGestures();
      undoHistory.clear();

      ctrl.querySelector("[data-piano-roll-toggle]").click();
      const roll = ctrl.querySelector("wam-piano-roll");
      roll.selectStep(0);

      // Unsafe/global params (volume, gate, pan) must not be offered as step locks
      const lockAdd = roll.querySelector("[data-pr-lock-add]");
      expect(lockAdd).toBeTruthy();
      const offered = [...lockAdd.options].map((o) => o.value).filter(Boolean);
      expect(offered).toContain("detune");
      expect(offered).toContain("oscType");
      expect(offered).not.toContain("volume");
      expect(offered).not.toContain("gate");

      // Add a lock via + Lock selector
      lockAdd.value = "detune";
      lockAdd.dispatchEvent(new Event("change", { bubbles: true }));
      flushGestures();
      expect(ctrl.sequencer.steps[0].locks).toEqual({ detune: 0 });
      expect(roll.querySelector('[data-pr-lock-chip="detune"]')).toBeTruthy();
      expect(roll.querySelector('[data-pr-lock-input="detune"]')?.tagName.toLowerCase()).toBe("wam-slider");
      expect(roll.querySelectorAll('input[type="range"]')).toHaveLength(0);
      const lockedCell = roll.querySelector(`.wam-pr-cell[data-pr-step="0"][data-pr-note="${note}"]`);
      expect(lockedCell.hasAttribute("data-locked")).toBe(true);
      expect(lockedCell.textContent).toContain("P");

      // Add enum lock directly and update values via updateStep
      ctrl.updateStep(0, { locks: { detune: 35, oscType: "square", volume: 0.1 } });
      flushGestures();

      const seenDuringTrigger = [];
      const origTrig = mono.trigger.bind(mono);
      vi.spyOn(mono, "trigger").mockImplementation((...args) => {
        seenDuringTrigger.push({ detune: mono.detune, oscType: mono.oscType, volume: mono.volume });
        return origTrig(...args);
      });

      // Step 0 uses locked detune/oscType (ignoring non-lockable volume), then restores baseline immediately!
      mono.triggerSequenceStep(0, ctrl.sequencer.steps[0], 1.0, 0.125);
      expect(seenDuringTrigger[0]).toEqual({ detune: 35, oscType: "square", volume: 0.7 });
      expect(mono.detune).toBe(0);
      expect(mono.oscType).toBe("sawtooth");

      // Next unlocked step 1 plays with baseline knob values
      mono.triggerSequenceStep(1, ctrl.sequencer.steps[1], 1.125, 0.125);
      expect(seenDuringTrigger[1]).toEqual({ detune: 0, oscType: "sawtooth", volume: 0.7 });

      // Removing lock chip cleanly clears that lock param and persists undo
      const rmDetune = roll.querySelector('[data-pr-lock-remove="detune"]');
      rmDetune.click();
      flushGestures();
      expect(ctrl.sequencer.steps[0].locks).toEqual({ oscType: "square", volume: 0.1 });
      expect(undoHistory.undo()).toBeTruthy();
      expect(ctrl.sequencer.steps[0].locks).toEqual({ detune: 35, oscType: "square", volume: 0.1 });

      // Clearing all locks drops the locks property and badge
      ctrl.updateStep(0, { locks: null });
      flushGestures();
      expect(ctrl.sequencer.steps[0].locks).toBeUndefined();
      expect(lockedCell.hasAttribute("data-locked")).toBe(false);
    } finally {
      stopUndo();
    }
  });

  it("supports separate Ctrl vs FX step locks in Piano Roll with safe AudioParam-only scheduling & SongPlayer parity", async () => {
    const stopUndo = startUndoRecording(document);
    try {
      const ctx = new AudioContext();
      const mono = new WebAudioSynthMono(ctx);
      mono.detune = 0;

      // Safety allowlist excludes expensive IR/graph-rebuild FX params and namespaces keys with fx:
      const fxKeys = FX_LOCK_PARAMS.map((d) => d.fxParam);
      expect(FX_LOCK_PARAMS.every((d) => d.param.startsWith("fx:"))).toBe(true);
      expect(fxKeys).toContain("filterQ");
      expect(fxKeys).toContain("delayMix");
      expect(fxKeys).toContain("reverbWet");
      expect(fxKeys).not.toContain("reverbDecay");
      expect(fxKeys).not.toContain("reverbDamping");
      expect(fxKeys).not.toContain("reverbWidth");
      expect(fxKeys).not.toContain("chorusVoices");
      expect(fxKeys).not.toContain("driveMode");
      expect(fxKeys).not.toContain("compSourceId");

      const fx = new FxChain(ctx, { delayMix: 0.1, filterSweep: 0, driveMix: 0, reverbWet: 0 });
      const ctrl = document.createElement("wam-synth-mono-controls");
      document.body.appendChild(ctrl);
      ctrl.bind(mono, ctx, { title: "Mono", color: "#0cf" });

      const note = ctrl.sequencer.noteOptions[2][1];
      ctrl.sequencer.steps.forEach((_, s) => ctrl.updateStep(s, { active: false }));
      ctrl.updateStep(0, { active: true, note, length: 2 });
      flushGestures();
      undoHistory.clear();

      // Opening via Controls auto-discovers ctrl._fxUnit.chain -> shows both Ctrl and FX dropdowns
      ctrl.querySelector("[data-piano-roll-toggle]").click();
      const roll = ctrl.querySelector("wam-piano-roll");
      expect(roll.querySelector('[data-pr-lock-add="ctrl"]')).toBeTruthy();
      expect(roll.querySelector('[data-pr-lock-add="fx"]')).toBeTruthy();

      // Re-binding explicitly with fxChain: null omits + FX Lock...
      roll.bind(ctrl.sequencer, { instrument: mono, fxChain: null, color: "#0cf" });
      expect(roll.querySelector('[data-pr-lock-add="fx"]')).toBeNull();

      // Bind with explicit FxChain -> renders separate + FX Lock... selector with <optgroup>s
      roll.bind(ctrl.sequencer, { instrument: mono, fxChain: fx, color: "#0cf" });
      roll.selectStep(0);

      const ctrlAdd = roll.querySelector('[data-pr-lock-add="ctrl"]');
      const fxAdd = roll.querySelector('[data-pr-lock-add="fx"]');
      expect(ctrlAdd).toBeTruthy();
      expect(fxAdd).toBeTruthy();
      expect(fxAdd.querySelectorAll("optgroup").length).toBeGreaterThanOrEqual(5);

      // Add a Ctrl lock AND an FX lock -> distinct CTRL and FX badges, seeded from live FX baseline
      ctrlAdd.value = "detune";
      ctrlAdd.dispatchEvent(new Event("change", { bubbles: true }));
      fxAdd.value = "fx:delayMix";
      fxAdd.dispatchEvent(new Event("change", { bubbles: true }));
      flushGestures();

      expect(ctrl.sequencer.steps[0].locks).toEqual({ detune: 0, "fx:delayMix": 0.1 });
      const ctrlChip = roll.querySelector('[data-pr-lock-chip="detune"]');
      const fxChip = roll.querySelector('[data-pr-lock-chip="fx:delayMix"]');
      expect(ctrlChip.dataset.kind).toBe("ctrl");
      expect(fxChip.dataset.kind).toBe("fx");
      expect(ctrlChip.querySelector(".wam-pr-lock-kind")?.textContent).toBe("CTRL");
      expect(fxChip.querySelector(".wam-pr-lock-kind")?.textContent).toBe("FX");
      expect(roll.querySelector(".wam-pr-locks-count")?.textContent).toBe("2");

      const cell0 = roll.querySelector(`.wam-pr-cell[data-pr-step="0"][data-pr-note="${note}"]`);
      expect(cell0.hasAttribute("data-locked")).toBe(true);
      expect(cell0.hasAttribute("data-has-fx-locks")).toBe(true);

      // Clear button clears all locks in one step + Undo restores both
      const clearBtn = roll.querySelector("[data-pr-locks-clear]");
      expect(clearBtn).toBeTruthy();
      clearBtn.click();
      flushGestures();
      expect(ctrl.sequencer.steps[0].locks).toBeUndefined();
      expect(undoHistory.undo()).toBeTruthy();
      expect(ctrl.sequencer.steps[0].locks).toEqual({ detune: 0, "fx:delayMix": 0.1 });

      // FxChain.applyStepLocks schedules AudioParam ramp at subTime, holds across length=2,
      // never mutates baseline toJSON(), and reverts cleanly once expired
      const wetSpy = vi.spyOn(fx.delay._wetGain.gain, "setTargetAtTime");
      fx.applyStepLocks({ active: true, length: 2, locks: { "fx:delayMix": 0.75, "fx:reverbDecay": 9 } }, 1.0, 0.125);
      expect(wetSpy).toHaveBeenCalledWith(0.75, 1.0, 0.008);
      expect(fx.toJSON().delayMix).toBeCloseTo(0.1, 4); // baseline untouched!
      expect(fx.reverb.decay).toBe(2.5); // unsafe param completely ignored!

      // Step 1 at t=1.125 is still inside length=2 hold window (expires at 1.25) -> no revert yet
      wetSpy.mockClear();
      fx.applyStepLocks(null, 1.125, 0.125);
      expect(wetSpy).not.toHaveBeenCalled();

      // Step 2 at t=1.25 reaches expiration -> smoothly reverts back to baseline 0.1
      fx.applyStepLocks(null, 1.25, 0.125);
      expect(wetSpy).toHaveBeenCalledWith(0.1, 1.25, 0.008);

      // clearStepLocks() immediately restores baseline on Stop
      fx.applyStepLocks({ active: true, length: 4, locks: { "fx:delayMix": 0.9 } }, 2.0, 0.125);
      wetSpy.mockClear();
      fx.clearStepLocks(2.1);
      expect(wetSpy).toHaveBeenCalledWith(0.1, 2.1, 0.015);

      // Safety checks: Saturator.scheduleAmount never rebuilds curve; Reverb.scheduleWet never disconnects on revert
      const sat = new WebAudioFxSaturator(ctx, { wet: 0, amount: 0.2 });
      const curveSpy = vi.spyOn(sat, "_rebuildCurve");
      sat.scheduleMix(0.8, 3.0);
      sat.scheduleAmount(0.95, 3.0);
      expect(curveSpy).not.toHaveBeenCalled();
      sat.scheduleMix(0, 3.2);
      expect(sat._wetConnected).toBe(true); // never hard-disconnects mid-playback!

      const rev = new WebAudioFxReverb(ctx, { wet: 0, decay: 2 });
      rev.scheduleWet(0.6, 4.0);
      expect(rev._wetConnected).toBe(true);
      const irSpy = vi.spyOn(rev, "_getOrBuildImpulse");
      rev.scheduleWet(0, 4.2);
      expect(rev._wetConnected).toBe(true);
      expect(irSpy).not.toHaveBeenCalled();

      // Headless SongPlayer triggers & reverts fx:* step locks during tick() and clears on stop()
      const song = {
        transport: { bpm: 120 },
        instruments: [
          {
            id: "mono",
            state: {
              params: { detune: 0 },
              fx: { delayMix: 0.15 },
              patterns: {
                A: {
                  steps: [
                    { active: true, note, locks: { "fx:delayMix": 0.85 } },
                    ...Array.from({ length: 15 }, () => ({ active: false, note })),
                  ],
                },
              },
              chain: [0],
            },
          },
        ],
      };
      const player = new SongPlayer(ctx);
      await player.load(song);
      const trFx = player.tracks[0].fx;
      const spWetSpy = vi.spyOn(trFx.delay._wetGain.gain, "setTargetAtTime");
      player.tick(0, 10.0);
      expect(spWetSpy).toHaveBeenCalledWith(0.85, 10.0, 0.008);
      spWetSpy.mockClear();
      player.tick(1, 10.125);
      expect(spWetSpy).toHaveBeenCalledWith(0.15, 10.125, 0.008);
      player.stop();
      expect(trFx._fxLockUntil.size).toBe(0);
    } finally {
      stopUndo();
    }
  });

  it("highlights the entire pitch row (sticky label + step cells) while hovering the piano roll", () => {
    const ctx = new AudioContext();
    const mono = new WebAudioSynthMono(ctx);
    const ctrl = document.createElement("wam-synth-mono-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(mono, ctx, {});
    ctrl.querySelector("[data-piano-roll-toggle]").click();

    const roll = ctrl._seqPanel.pianoRoll;
    const grid = roll.querySelector(".wam-pr-grid");
    const rowMidis = roll._rows.map(([, m]) => m);
    expect(rowMidis.length).toBeGreaterThanOrEqual(2);
    const [mA, mB] = rowMidis;

    const cellA = roll.querySelector(`.wam-pr-cell[data-pr-note="${mA}"][data-pr-step="4"]`);
    cellA.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));

    expect(roll.querySelector(`.wam-pr-row-lbl[data-pr-row-label="${mA}"]`).hasAttribute("data-row-hover")).toBe(true);
    const cellsA = [...roll.querySelectorAll(`.wam-pr-cell[data-pr-note="${mA}"]`)];
    expect(cellsA.every((c) => c.hasAttribute("data-row-hover"))).toBe(true);
    expect(roll.querySelector(`.wam-pr-row-lbl[data-pr-row-label="${mB}"]`).hasAttribute("data-row-hover")).toBe(false);

    // Moving to another row shifts the highlight cleanly
    const lblB = roll.querySelector(`.wam-pr-row-lbl[data-pr-row-label="${mB}"]`);
    lblB.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    expect(roll.querySelector(`.wam-pr-row-lbl[data-pr-row-label="${mA}"]`).hasAttribute("data-row-hover")).toBe(false);
    expect(lblB.hasAttribute("data-row-hover")).toBe(true);
    expect([...roll.querySelectorAll(`.wam-pr-cell[data-pr-note="${mB}"]`)].every((c) => c.hasAttribute("data-row-hover"))).toBe(true);

    // Leaving the grid clears all row hover highlights
    grid.dispatchEvent(new PointerEvent("pointerleave", { bubbles: false }));
    expect(roll.querySelectorAll("[data-row-hover]")).toHaveLength(0);
    expect(roll.querySelectorAll("[data-col-hover]")).toHaveLength(0);
  });

  it("draws note lengths by horizontal drag, shrinks back, coalesces Undo, and switches to paint on diagonal drag", () => {
    const stopUndo = startUndoRecording(document);
    try {
      const ctx = new AudioContext();
      const mono = new WebAudioSynthMono(ctx);
      const ctrl = document.createElement("wam-synth-mono-controls");
      document.body.appendChild(ctrl);
      ctrl.bind(mono, ctx, { title: "Mono", color: "#0cf" });
      ctrl.sequencer.steps.forEach((_, s) => ctrl.updateStep(s, { active: false }));
      flushGestures();
      undoHistory.clear();

      ctrl.querySelector("[data-piano-roll-toggle]").click();
      const roll = ctrl._seqPanel.pianoRoll;
      const [label, noteA] = roll._rows[4];
      const [, noteB] = roll._rows[6];
      const cell = (n, s) => roll.querySelector(`.wam-pr-cell[data-pr-note="${n}"][data-pr-step="${s}"]`);

      // Drag from step 2 -> step 5 on same row -> creates length 4 note
      cell(noteA, 2).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      cell(noteA, 3).dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, buttons: 1 }));
      cell(noteA, 5).dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, buttons: 1 }));
      expect(ctrl.sequencer.steps[2].active).toBe(true);
      expect(ctrl.sequencer.steps[2].length).toBe(4);
      expect(cell(noteA, 2).hasAttribute("data-has-tail")).toBe(true);
      expect(cell(noteA, 3).hasAttribute("data-tail")).toBe(true);
      expect(cell(noteA, 5).hasAttribute("data-tail-end")).toBe(true);
      expect(cell(noteA, 5).hasAttribute("data-note-end")).toBe(true);
      expect(roll.hasAttribute("data-resizing")).toBe(true);

      // Drag back to step 4 -> shrinks length to 3
      cell(noteA, 4).dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, buttons: 1 }));
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      flushGestures();
      expect(ctrl.sequencer.steps[2].length).toBe(3);
      expect(roll.hasAttribute("data-resizing")).toBe(false);
      expect(cell(noteA, 4).hasAttribute("data-tail-end")).toBe(true);
      expect(cell(noteA, 5).hasAttribute("data-tail")).toBe(false);

      // Single Undo reverts the entire drawn note back to inactive
      expect(undoHistory.undo()).toBeTruthy();
      expect(ctrl.sequencer.steps[2].active).toBe(false);

      // Diagonal drag on a fresh empty cell switches to melody painting (no tail)
      cell(noteA, 7).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      cell(noteB, 8).dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, buttons: 1 }));
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      expect(ctrl.sequencer.steps[7].active).toBe(true);
      expect(ctrl.sequencer.steps[7].note).toBe(noteA);
      expect(ctrl.sequencer.steps[7].length).toBeUndefined();
      expect(ctrl.sequencer.steps[8].active).toBe(true);
      expect(ctrl.sequencer.steps[8].note).toBe(noteB);
      expect(label).toBeTruthy();
    } finally {
      stopUndo();
    }
  });

  it("resizes existing notes via .wam-pr-resize handle and tail cells without toggling them off", () => {
    const stopUndo = startUndoRecording(document);
    try {
      const ctx = new AudioContext();
      const mono = new WebAudioSynthMono(ctx);
      const ctrl = document.createElement("wam-synth-mono-controls");
      document.body.appendChild(ctrl);
      ctrl.bind(mono, ctx, { title: "Mono", color: "#0cf" });
      ctrl.sequencer.steps.forEach((_, s) => ctrl.updateStep(s, { active: false }));
      const note = ctrl.sequencer.noteOptions[3][1];
      ctrl.updateStep(1, { active: true, note, length: 1 });
      flushGestures();
      undoHistory.clear();

      ctrl.querySelector("[data-piano-roll-toggle]").click();
      const roll = ctrl._seqPanel.pianoRoll;
      const cell = (s) => roll.querySelector(`.wam-pr-cell[data-pr-note="${note}"][data-pr-step="${s}"]`);

      // Grab resize handle on a 1-step note and drag to step 4 -> length 4 (still active!)
      cell(1).querySelector("[data-pr-resize]").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      cell(4).dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, buttons: 1 }));
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      flushGestures();
      expect(ctrl.sequencer.steps[1].active).toBe(true);
      expect(ctrl.sequencer.steps[1].length).toBe(4);
      expect(cell(4).dataset.prTailOwner).toBe("1");

      // Clicking a tail cell trims its owner directly to that step (length 2)
      cell(2).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      flushGestures();
      expect(ctrl.sequencer.steps[1].active).toBe(true);
      expect(ctrl.sequencer.steps[1].length).toBe(2);

      // Dragging the tail's resize handle extends back to length 5
      cell(2).querySelector("[data-pr-resize]").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      cell(5).dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, buttons: 1 }));
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      expect(ctrl.sequencer.steps[1].length).toBe(5);
    } finally {
      stopUndo();
    }
  });

  it("expands octaves, toggles chromatic mode, transposes with Undo, and preserves extended octaves across scale changes", () => {
    const stopUndo = startUndoRecording(document);
    try {
      const ctx = new AudioContext();
      const mono = new WebAudioSynthMono(ctx);
      const ctrl = document.createElement("wam-synth-mono-controls");
      document.body.appendChild(ctrl);
      ctrl.bind(mono, ctx, { title: "Mono", color: "#0cf" });
      ctrl.setScale(24, "Major"); // C Major
      ctrl.sequencer.steps.forEach((_, s) => ctrl.updateStep(s, { active: false }));
      ctrl.updateStep(0, { active: true, note: 36 }); // C2
      flushGestures();
      undoHistory.clear();

      ctrl.querySelector("[data-piano-roll-toggle]").click();
      const roll = ctrl._seqPanel.pianoRoll;
      const defaultRows = roll._rows.length;
      expect(roll.querySelector("[data-pr-oct-reset]").hidden).toBe(true);
      expect(roll.querySelectorAll('.wam-pr-row-lbl[data-octave-c]').length).toBeGreaterThan(0);

      // Expand down and up by one octave
      roll.querySelector("[data-pr-oct-down]").click();
      roll.querySelector("[data-pr-oct-up]").click();
      expect(roll._rows.length).toBeGreaterThan(defaultRows);
      expect(roll.querySelector("[data-pr-oct-reset]").hidden).toBe(false);
      expect(roll.querySelector('[data-pr-range-label]').textContent).toBe("C0\u2013C6");

      // Note selector includes extended octave notes (e.g., C0 = 12)
      const noteSel = roll.querySelector('[data-pr-prop="note"]');
      expect([...noteSel.options].some((o) => Number(o.value) === 12)).toBe(true);

      // Chromatic toggle adds dimmed off-scale rows
      const scaleCount = roll._rows.length;
      roll.querySelector("[data-pr-chromatic]").click();
      expect(roll._rows.length).toBeGreaterThan(scaleCount);
      expect(roll.querySelectorAll('.wam-pr-row-lbl[data-off-scale]').length).toBeGreaterThan(0);

      // Reset returns to default range
      roll.querySelector("[data-pr-oct-reset]").click();
      expect(roll._octDown).toBe(0);
      expect(roll._octUp).toBe(0);
      expect(roll.querySelector("[data-pr-oct-reset]").hidden).toBe(true);

      // Transpose +8va / -8va via toolbar is single-step undoable
      roll.querySelector('[data-pr-transpose="12"]').click();
      expect(ctrl.sequencer.steps[0].note).toBe(48);
      expect(undoHistory.undo()).toBeTruthy();
      expect(ctrl.sequencer.steps[0].note).toBe(36);

      // Extended octave in-scale note (e.g., 84 = C6) keeps its octave when scale changes to D Major
      ctrl.updateStep(0, { active: true, note: 84 });
      ctrl.setScale(26, "Major"); // D Major (C6 snaps to B5/C#6, staying above 72)
      const extendedNote = ctrl.sequencer.steps[0].note;
      expect(extendedNote).toBeGreaterThan(72);
    } finally {
      stopUndo();
    }
  });

  it("shows floating hover tooltips with note details, suppresses touch, highlights column header, and clears cleanly", () => {
    const ctx = new AudioContext();
    const acid = new WebAudioSynthAcid(ctx);
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(acid, ctx, { title: "Acid", color: "#4f8" });
    ctrl.sequencer.steps.forEach((_, s) => ctrl.updateStep(s, { active: false }));
    const note = ctrl.sequencer.noteOptions[3][1];
    ctrl.updateStep(1, {
      active: true,
      note,
      length: 3,
      accent: true,
      probability: 0.75,
      ratchet: 2,
      conditions: "1:2",
      locks: { unisonDetune: 35, "fx:delayMix": 0.6 },
    });

    ctrl.querySelector("[data-piano-roll-toggle]").click();
    const roll = ctrl._seqPanel.pianoRoll;
    const grid = roll.querySelector(".wam-pr-grid");
    const activeCell = roll.querySelector(`.wam-pr-cell[data-pr-note="${note}"][data-pr-step="1"]`);
    const tailCell = roll.querySelector(`.wam-pr-cell[data-pr-note="${note}"][data-pr-step="3"]`);
    const emptyCell = roll.querySelector(`.wam-pr-cell[data-pr-note="${note}"][data-pr-step="10"]`);
    const rowLbl = roll.querySelector(`.wam-pr-row-lbl[data-pr-row-label="${note}"]`);
    const stepHead = roll.querySelector('.wam-pr-step-head[data-pr-step-head="1"]');

    // Active note hover shows rich multi-line details + column header highlight
    activeCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    const tip = document.body.querySelector("[data-wam-float-tip]");
    expect(tip?.hidden).toBe(false);
    expect(tip.textContent).toContain("Steps 2\u20134 (3 steps)");
    expect(tip.textContent).toContain("Accent");
    expect(tip.textContent).toContain("Prob 75%");
    expect(tip.textContent).toContain("Ratchet 2\u00d7");
    expect(tip.textContent).toContain("Cond 1:2");
    expect(tip.textContent).toContain("Detune 35");
    expect(tip.textContent).toContain("FX Delay Mix 60%");
    expect(stepHead.hasAttribute("data-col-hover")).toBe(true);

    // Tail cell shows its owning note's tooltip
    tailCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toContain("Steps 2\u20134 (3 steps)");

    // Row label & step head show concise tooltips (no native title attributes)
    expect(rowLbl.hasAttribute("title")).toBe(false);
    expect(stepHead.hasAttribute("title")).toBe(false);
    rowLbl.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    expect(tip.textContent).toContain(`Audition ${rowLbl.textContent}`);
    stepHead.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    expect(tip.textContent).toBe("Step 2 \u00b7 Click to inspect");

    // Empty cell hides tooltip; touch suppresses tooltip
    emptyCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    expect(tip.hidden).toBe(true);
    activeCell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "touch" }));
    expect(tip.hidden).toBe(true);

    // Leaving grid clears hover & tooltip
    grid.dispatchEvent(new PointerEvent("pointerleave", { bubbles: false }));
    expect(roll.querySelectorAll("[data-col-hover]")).toHaveLength(0);
    expect(tip.hidden).toBe(true);

    // Toolbar controls above the grid use floating data-tip tooltips
    const toolbar = roll.querySelector(".wam-pr-toolbar");
    const toolbarTips = [
      ["[data-pr-oct-down]", "Show one octave lower"],
      ["[data-pr-oct-up]", "Show one octave higher"],
      ["[data-pr-chromatic]", "Show all 12 chromatic notes (off-scale rows dimmed)"],
      ['[data-pr-transpose="-12"]', "Transpose active notes down 1 octave"],
      ['[data-pr-transpose="12"]', "Transpose active notes up 1 octave"],
      ["[data-pr-range-label]", "Visible pitch range (C0\u2013C8)"],
    ];
    for (const [sel, expected] of toolbarTips) {
      const el = toolbar.querySelector(sel);
      expect(el.hasAttribute("data-tooltip")).toBe(false);
      el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
      expect(tip.hidden).toBe(false);
      expect(tip.textContent).toBe(expected);
    }
    toolbar.dispatchEvent(new PointerEvent("pointerleave", { bubbles: false }));
    expect(tip.hidden).toBe(true);
    const octDown = toolbar.querySelector("[data-pr-oct-down]");
    octDown.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "touch" }));
    expect(tip.hidden).toBe(true);
    octDown.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    expect(tip.hidden).toBe(false);
    octDown.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(tip.hidden).toBe(true);
  });

  it("supports piano-key drag auditioning and keyboard editing shortcuts", () => {
    const ctx = new AudioContext();
    const mono = new WebAudioSynthMono(ctx);
    const ctrl = document.createElement("wam-synth-mono-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(mono, ctx, { title: "Mono", color: "#0cf" });
    const auditionSpy = vi.spyOn(ctrl, "playNote");

    ctrl.sequencer.steps.forEach((_, s) => ctrl.updateStep(s, { active: false }));
    const midiA = ctrl.sequencer.noteOptions[3][1];
    ctrl.updateStep(2, { active: true, note: midiA, length: 1 });

    ctrl.querySelector("[data-piano-roll-toggle]").click();
    const roll = ctrl._seqPanel.pianoRoll;
    const idxA = roll._rows.findIndex(([, m]) => m === midiA);
    const midiHigher = roll._rows[idxA - 1][1];
    const lblA = roll.querySelector(`.wam-pr-row-lbl[data-pr-row-label="${midiA}"]`);
    const lblHigher = roll.querySelector(`.wam-pr-row-lbl[data-pr-row-label="${midiHigher}"]`);

    // Glissando audition across row labels
    lblA.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    lblHigher.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, buttons: 1 }));
    window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    expect(auditionSpy).toHaveBeenNthCalledWith(1, midiA, { velocity: 0.85, snapToScale: false });
    expect(auditionSpy).toHaveBeenNthCalledWith(2, midiHigher, { velocity: 0.85, snapToScale: false });

    // Keyboard shortcuts: select step, extend length, pitch up/down, delete
    roll.selectStep(1);
    roll.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(roll.selectedStep).toBe(2);

    roll.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }));
    expect(ctrl.sequencer.steps[2].length).toBe(2);

    roll.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true }));
    expect(ctrl.sequencer.steps[2].length).toBeUndefined();

    roll.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(ctrl.sequencer.steps[2].note).toBe(midiHigher);

    roll.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    expect(ctrl.sequencer.steps[2].active).toBe(false);
  });

  it("isolates Ctrl/FX lock slider events, preserves drag continuity in place, opts lock selects out of scrub, and toggles bool locks cleanly", () => {
    const ctx = new AudioContext();
    const mono = new WebAudioSynthMono(ctx);
    mono.detune = 0;
    const ctrl = document.createElement("wam-synth-mono-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(mono, ctx, { title: "Mono", color: "#0cf", fx: { delayMix: 0.1 } });
    const onSliderSpy = vi.spyOn(ctrl, "_onSliderInput");

    const note = ctrl.sequencer.noteOptions[2][1];
    ctrl.sequencer.steps.forEach((_, s) => ctrl.updateStep(s, { active: false }));
    ctrl.updateStep(0, { active: true, note });

    ctrl.querySelector("[data-piano-roll-toggle]").click();
    const roll = ctrl.querySelector("wam-piano-roll");
    roll.selectStep(0);

    const ctrlAdd = roll.querySelector('[data-pr-lock-add="ctrl"]');
    const fxAdd = roll.querySelector('[data-pr-lock-add="fx"]');
    expect(ctrlAdd.hasAttribute("data-no-scrub")).toBe(true);
    expect(fxAdd.hasAttribute("data-no-scrub")).toBe(true);

    ctrlAdd.value = "detune";
    ctrlAdd.dispatchEvent(new Event("change", { bubbles: true }));
    fxAdd.value = "fx:delayMix";
    fxAdd.dispatchEvent(new Event("change", { bubbles: true }));

    // Drag the Ctrl Lock slider across multiple moves without teardown or baseline leak
    const detuneSlider = roll.querySelector('[data-pr-lock-input="detune"]');
    const ptr = (type, opts) => new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...opts });
    detuneSlider.dispatchEvent(ptr("pointerdown", { clientX: 50, clientY: 100 }));
    window.dispatchEvent(ptr("pointermove", { clientX: 50, clientY: 94 })); // past drag threshold
    window.dispatchEvent(ptr("pointermove", { clientX: 50, clientY: 70 }));
    const afterFirst = ctrl.sequencer.steps[0].locks.detune;
    expect(detuneSlider.isConnected).toBe(true);
    expect(roll.querySelector('[data-pr-lock-input="detune"]')).toBe(detuneSlider);
    expect(afterFirst).toBeGreaterThan(0);

    window.dispatchEvent(ptr("pointermove", { clientX: 50, clientY: 40 }));
    const afterSecond = ctrl.sequencer.steps[0].locks.detune;
    expect(afterSecond).toBeGreaterThan(afterFirst);
    window.dispatchEvent(ptr("pointerup", { clientX: 50, clientY: 40 }));

    expect(mono.detune).toBe(0); // baseline untouched!
    expect(onSliderSpy).not.toHaveBeenCalled();

    // Drag the FX Lock slider across multiple moves without teardown or baseline leak
    const fxSlider = roll.querySelector('[data-pr-lock-input="fx:delayMix"]');
    fxSlider.dispatchEvent(ptr("pointerdown", { clientX: 50, clientY: 100 }));
    window.dispatchEvent(ptr("pointermove", { clientX: 50, clientY: 94 }));
    window.dispatchEvent(ptr("pointermove", { clientX: 50, clientY: 50 }));
    expect(fxSlider.isConnected).toBe(true);
    expect(roll.querySelector('[data-pr-lock-input="fx:delayMix"]')).toBe(fxSlider);
    expect(ctrl.sequencer.steps[0].locks["fx:delayMix"]).toBeGreaterThan(0.1);
    window.dispatchEvent(ptr("pointerup", { clientX: 50, clientY: 50 }));

    expect(ctrl._fxUnit.chain.delay.wet).toBeCloseTo(0.1, 4);
    expect(onSliderSpy).not.toHaveBeenCalled();

    // Bool lock toggles repeatedly in place without stale closure state
    const boolDef = WebAudioSynthMono.PARAMS.find((d) => d.type === "bool" && d.lockable !== false && !d.global);
    if (boolDef) {
      ctrl.updateStep(0, { locks: { ...ctrl.sequencer.steps[0].locks, [boolDef.param]: false } });
      const toggleBtn = roll.querySelector(`[data-pr-lock-input="${boolDef.param}"]`);
      expect(toggleBtn).toBeTruthy();
      toggleBtn.click();
      expect(ctrl.sequencer.steps[0].locks[boolDef.param]).toBe(true);
      expect(roll.querySelector(`[data-pr-lock-input="${boolDef.param}"]`)).toBe(toggleBtn);
      toggleBtn.click();
      expect(ctrl.sequencer.steps[0].locks[boolDef.param]).toBe(false);
    }
  });
});
