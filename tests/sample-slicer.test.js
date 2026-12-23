import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import WebAudioSampleSlicer, {
  SLICER_BASE_MIDI,
  WebAudioSampleSlicerControls,
} from "../src/web-audio/instruments/sample-slicer.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import { generatePattern, seededRng } from "../src/web-audio/global/pattern-gen.js";
import { LaunchpadSequencer, MODES as LP_MODES } from "../src/web-audio/midi/launchpad-sequencer.js";
import { padNumber } from "../src/web-audio/midi/launchpad-mini-mk3.js";
import { LaunchkeyController, LK_MODES } from "../src/web-audio/midi/launchkey-controller.js";
import { DAW_BUTTONS, PADS_TOP } from "../src/web-audio/midi/launchkey-mini-mk3.js";
import { Clock } from "../src/web-audio/global/clock.js";
import "../src/web-audio/ui/sequencer-overview.js";
import "../src/web-audio/ui/launchkey-map.js";
import "../src/web-audio/ui/tracker-view.js";

const TINY_WAV_URI = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

function makeTwoSecCtx() {
  const ctx = new AudioContext();
  ctx.decodeAudioData = () => {
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    buf.duration = 2;
    return Promise.resolve(buf);
  };
  return ctx;
}

function spyBufferSources(ctx) {
  const created = [];
  const orig = ctx.createBufferSource.bind(ctx);
  vi.spyOn(ctx, "createBufferSource").mockImplementation(() => {
    const node = orig();
    const starts = [];
    const stops = [];
    const origStart = node.start.bind(node);
    const origStop = node.stop.bind(node);
    node.start = (...args) => {
      starts.push(args);
      return origStart(...args);
    };
    node.stop = (...args) => {
      stops.push(args);
      return origStop(...args);
    };
    created.push({ node, starts, stops });
    return node;
  });
  return created;
}

describe("WebAudioSampleSlicer (Break Slicer)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  describe("audio engine & bounded slicing", () => {
    let ctx;
    let slicer;
    let sources;

    beforeEach(async () => {
      ctx = makeTwoSecCtx();
      sources = spyBufferSources(ctx);
      slicer = new WebAudioSampleSlicer(ctx);
      await slicer.loadSample(TINY_WAV_URI, "Amen", "amen_loop_16.wav");
    });

    it("maps sequential MIDI notes 48..63 to slices 0..15 and wraps modulo slices", () => {
      expect(slicer.midiToSlice(SLICER_BASE_MIDI)).toBe(0);
      expect(slicer.midiToSlice(SLICER_BASE_MIDI + 1)).toBe(1);
      expect(slicer.midiToSlice(SLICER_BASE_MIDI + 15)).toBe(15);
      expect(slicer.midiToSlice(SLICER_BASE_MIDI + 16)).toBe(0);
      expect(slicer.midiToSlice(SLICER_BASE_MIDI - 1)).toBe(15);
      expect(slicer.sliceToMidi(3)).toBe(51);
    });

    it("plays bounded slice offsets (forward & reverse) and stops at the slice boundary", () => {
      // 2s buffer / 16 slices = 0.125s per slice; amen_loop_16 -> 4 bars -> originalBpm = 120
      expect(slicer.detectedBars).toBe(4);
      slicer.bars = 1; // 1 bar = 2s at 120 BPM -> playbackRate === 1
      expect(slicer.playbackRate).toBeCloseTo(1, 3);

      // Slice 4 (MIDI 52) forward: offset = 4 * 0.125 = 0.5s, stop at 1.0 + 0.125 + 0.005 = 1.13s
      slicer.trigger(52, null, 0.9, 1.0, { reverse: false });
      expect(sources).toHaveLength(1);
      expect(sources[0].starts[0][0]).toBeCloseTo(1.0, 5);
      expect(sources[0].starts[0][1]).toBeCloseTo(0.5, 5);
      expect(sources[0].stops[0][0]).toBeCloseTo(1.13, 5);

      // Gate = 0.5 halves slice length (0.0625s)
      slicer.gate = 0.5;
      slicer.trigger(48, null, 0.9, 2.0, { reverse: false });
      expect(sources[1].starts[0][1]).toBeCloseTo(0, 5);
      expect(sources[1].stops[0][0]).toBeCloseTo(2.0675, 5);

      // Reverse slice 0 maps to the end of reversed buffer ((16 - 1 - 0) * 0.125 = 1.875s)
      slicer.gate = 1.0;
      slicer.trigger(48, null, 0.9, 3.0, { reverse: true });
      expect(sources[2].starts[0][1]).toBeCloseTo(1.875, 5);
      expect(sources[2].node.buffer).toBe(slicer.activeEntry.reverseBuffer);
    });

    it("slice-trigger reports the forward-timeline offset and playback rate (video playhead)", () => {
      slicer.bars = 1;
      slicer.pitch = 12;
      const events = [];
      slicer.addEventListener("slice-trigger", (e) => events.push(e.detail));
      slicer.trigger(52, null, 0.9, 1.0, { reverse: false });
      slicer.trigger(48, null, 0.9, 2.0, { reverse: true });
      expect(events[0]).toMatchObject({ slice: 4, time: 1, reverse: false });
      expect(events[0].offset).toBeCloseTo(0.5, 5);
      expect(events[0].rate).toBeCloseTo(2, 3);
      // Reversed slice 0 plays from its end (0.125 s) back toward 0.
      expect(events[1].offset).toBeCloseTo(0.125, 5);
      expect(events[1].reverse).toBe(true);
    });

    it("chokes prior voices when choke=true and layers when choke=false", () => {
      slicer.bars = 1;
      slicer.choke = true;
      slicer.trigger(48, null, 0.9, 1.0);
      expect(sources[0].stops).toHaveLength(1);
      slicer.trigger(49, null, 0.9, 1.05);
      // Prior voice received an early choke stop at 1.05 + 0.006
      expect(sources[0].stops).toHaveLength(2);
      expect(sources[0].stops[1][0]).toBeCloseTo(1.056, 5);

      slicer.choke = false;
      const beforeStops = sources[1].stops.length;
      slicer.trigger(50, null, 0.9, 1.1);
      expect(sources[1].stops.length).toBe(beforeStops);
    });

    it("computes playbackRate from tempoSync, speedMultiplier, and semitone pitch and scales slice duration", () => {
      expect(slicer.speedMultiplier).toBe(1);

      slicer.bars = 1; // 2s buffer = 1 bar @ 120 BPM
      slicer.bpm = 180;
      slicer.tempoSync = true;
      slicer.pitch = 12; // +1 octave = 2x
      // (180 / 120) * 1 * 2 = 3.0
      expect(slicer.playbackRate).toBeCloseTo(3.0, 3);

      // speedMultiplier scales playbackRate on top of tempoSync & pitch
      slicer.speedMultiplier = 0.5;
      expect(slicer.playbackRate).toBeCloseTo(1.5, 3);
      slicer.speedMultiplier = 2;
      expect(slicer.playbackRate).toBeCloseTo(6.0, 3);
      slicer.pitch = 0;
      slicer.bpm = 120;
      slicer.speedMultiplier = 0.25;
      expect(slicer.playbackRate).toBeCloseTo(0.25, 3);
      slicer.speedMultiplier = 16;
      expect(slicer.playbackRate).toBeCloseTo(16.0, 3);

      // Works with tempoSync = false too
      slicer.tempoSync = false;
      slicer.pitch = 0;
      slicer.speedMultiplier = 1;
      expect(slicer.playbackRate).toBeCloseTo(1.0, 3);
      slicer.speedMultiplier = 2;
      expect(slicer.playbackRate).toBeCloseTo(2.0, 3);

      // trigger() passes scaled playbackRate and adjusts stop time (realDur = sliceBufDur / rate)
      // 2s buffer / 16 slices = 0.125s per slice
      slicer.gate = 1.0;
      slicer.speedMultiplier = 0.5;
      slicer.trigger(48, null, 0.9, 1.0, { reverse: false });
      expect(sources[0].node.playbackRate.value).toBeCloseTo(0.5, 5);
      expect(sources[0].stops[0][0]).toBeCloseTo(1.0 + 0.25 + 0.005, 5);

      slicer.speedMultiplier = 2;
      slicer.trigger(48, null, 0.9, 2.0, { reverse: false });
      expect(sources[1].node.playbackRate.value).toBeCloseTo(2.0, 5);
      expect(sources[1].stops[0][0]).toBeCloseTo(2.0 + 0.0625 + 0.005, 5);
    });

    it("triggerSequenceStep supports ratchets", () => {
      slicer.bars = 1;
      slicer.triggerSequenceStep(0, { active: true, note: 50, ratchet: 3 }, 1.0, 0.125);
      expect(sources).toHaveLength(3);
      expect(sources[0].starts[0][1]).toBeCloseTo(2 * 0.125, 5);
      expect(sources[1].starts[0][1]).toBeCloseTo(2 * 0.125, 5);
      expect(sources[2].starts[0][1]).toBeCloseTo(2 * 0.125, 5);
    });
  });

  describe("WebAudioSampleSlicerControls UI, pools, slice counts & serialization", () => {
    it("starts with a straight 1->16 pattern, ignores scale changes, and updates pads/options on slice count change", async () => {
      const ctx = makeTwoSecCtx();
      const slicer = new WebAudioSampleSlicer(ctx);
      const ctrl = document.createElement("wam-sample-slicer-controls");
      document.body.appendChild(ctrl);

      ctrl.bind(slicer, ctx, {
        title: "Break Slicer",
        color: "#4f8",
        pools: [
          { id: "breaks", label: "Breaks", files: [{ label: "Amen", file: TINY_WAV_URI }] },
          { id: "vocals", label: "Vocals", files: [{ label: "Vox", file: TINY_WAV_URI }] },
        ],
        initialPool: "breaks",
      });
      await slicer.ensureSampleLoaded(TINY_WAV_URI);

      // Default straight 1..16 pattern
      expect(slicer.steps.map((s) => s.note)).toEqual(
        Array.from({ length: 16 }, (_, i) => SLICER_BASE_MIDI + i),
      );
      expect(ctrl._seq.noteOptions).toHaveLength(16);
      expect(ctrl._seq.noteOptions[0]).toEqual(["S1", 48]);
      expect(ctrl._seq.noteOptions[15]).toEqual(["S16", 63]);

      // Changing song scale leaves slice noteOptions untouched
      ctrl.setScale(62, "Phrygian");
      expect(ctrl._seq.noteOptions[0]).toEqual(["S1", 48]);
      expect(ctrl._seq.noteOptions).toHaveLength(16);

      // Pool switching works
      ctrl._poolSelect.value = "vocals";
      ctrl._poolSelect.dispatchEvent(new Event("change"));
      expect(slicer.activePool).toBe("vocals");

      // Changing slices -> 8 rebuilds pads, updates jamSlotLabels, and normalizes out-of-range steps
      const slicesSlider = ctrl._sliders.slices;
      expect(slicesSlider.tagName).toBe("WAM-SLIDER");
      expect(slicesSlider.values).toEqual([4, 8, 16, 32]);
      slicesSlider.value = 8;
      slicesSlider.dispatchEvent(new CustomEvent("slider-input", { bubbles: true, detail: { param: "slices", value: 8 } }));
      expect(ctrl.sliceCount).toBe(8);
      expect(ctrl._seq.noteOptions).toHaveLength(8);
      expect(ctrl.querySelectorAll(".wam-slicer-pad")).toHaveLength(8);
      expect(ctrl.jamSlotLabels).toEqual(["S1", "S3", "S5", "S7"]);
      expect(slicer.steps[12].note).toBe(SLICER_BASE_MIDI + 4); // 60 wraps mod 8 -> slice 4 (52)

      // 4 strip jam buttons queue quarter slices
      const stripJamBtns = ctrl.querySelectorAll('.wam-strip-jam-group[data-jam-slots="4"] .wam-jam-btn');
      expect(stripJamBtns).toHaveLength(4);
      const jamSpy = vi.spyOn(ctrl, "jamSlot");
      stripJamBtns[2].dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      expect(jamSpy).toHaveBeenCalledWith(2);

      // Clicking a slice pad triggers that slice
      const trigSpy = vi.spyOn(ctrl, "triggerSlice");
      ctrl.querySelector('.wam-slicer-pad[data-slice="5"]').dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
      );
      expect(trigSpy).toHaveBeenCalledWith(5, 0.92);

      // Speed multiplier slider renders ×0.25..×16, updates numeric property, and round-trips independently of seq speedMultiplier
      const speedSlider = ctrl._sliders.speedMultiplier;
      expect(speedSlider.tagName).toBe("WAM-SLIDER");
      expect(speedSlider.valueLabels).toEqual([
        "×0.25", "×0.5", "×1", "×2", "×4", "×8", "×16",
      ]);
      speedSlider.value = 0.5;
      speedSlider.dispatchEvent(new CustomEvent("slider-input", { bubbles: true, detail: { param: "speedMultiplier", value: 0.5 } }));
      expect(slicer.speedMultiplier).toBe(0.5);

      ctrl.speedMultiplier = 2; // sequencer step speed (top-level), distinct from params.speedMultiplier

      // Embedded sample + JSON round-trip preserves pool, file, fileData, and params
      await ctrl.loadEmbeddedSample("custom-break.wav", TINY_WAV_URI);
      slicer.pitch = -3;
      const saved = ctrl.toJSON();
      expect(saved.file).toBe("custom-break.wav");
      expect(saved.fileData).toBe(TINY_WAV_URI);
      expect(saved.params.slices).toBe(8);
      expect(saved.params.pitch).toBe(-3);
      expect(saved.params.speedMultiplier).toBe(0.5);
      expect(saved.speedMultiplier).toBe(2);

      const slicer2 = new WebAudioSampleSlicer(ctx);
      const ctrl2 = document.createElement("wam-sample-slicer-controls");
      document.body.appendChild(ctrl2);
      ctrl2.bind(slicer2, ctx, {});
      ctrl2.fromJSON(saved);
      expect(slicer2.slices).toBe(8);
      expect(slicer2.pitch).toBe(-3);
      expect(slicer2.speedMultiplier).toBe(0.5);
      expect(ctrl2._sliders.speedMultiplier.value).toBe(0.5);
      expect(ctrl2.speedMultiplier).toBe(2);
      expect(ctrl2._seq.noteOptions).toHaveLength(8);
      expect(slicer2.getSampleDataUri("custom-break.wav")).toBe(TINY_WAV_URI);

      // Legacy state without params.speedMultiplier restores to legacyDefault 1
      const legacy = structuredClone(saved);
      delete legacy.params.speedMultiplier;
      ctrl2.fromJSON(legacy);
      expect(slicer2.speedMultiplier).toBe(1);
      expect(ctrl2._sliders.speedMultiplier.value).toBe(1);
    });

    it("spaces 1→N straight-fill steps to fit pattern length, bars, slices, and speedMultiplier", async () => {
      const ctx = makeTwoSecCtx();
      const slicer = new WebAudioSampleSlicer(ctx);
      await slicer.loadSample(TINY_WAV_URI, "Amen", "amen_loop_4.wav");
      const ctrl = document.createElement("wam-sample-slicer-controls");
      document.body.appendChild(ctrl);
      ctrl.bind(slicer, ctx, { title: "Break Slicer", color: "#4f8" });

      // 1 bar, 16 slices, speedMultiplier = 1 -> every step active S1..S16 (stride 1)
      slicer.bars = 1;
      slicer.slices = 16;
      slicer.speedMultiplier = 1;
      slicer.tempoSync = true;
      ctrl.resetStraightPattern();
      expect(slicer.steps).toHaveLength(16);
      expect(slicer.steps.every((s) => s.active)).toBe(true);
      expect(slicer.steps.map((s) => s.note)).toEqual(
        Array.from({ length: 16 }, (_, i) => SLICER_BASE_MIDI + i),
      );

      // 1 bar, 16 slices, half-time (0.5x) -> stride 2 on 16 steps (S1..S8 on even steps)
      slicer.speedMultiplier = 0.5;
      ctrl.resetStraightPattern();
      expect(slicer.steps.map((s) => s.active)).toEqual(
        Array.from({ length: 16 }, (_, i) => i % 2 === 0),
      );
      expect(slicer.steps.filter((s) => s.active).map((s) => s.note)).toEqual(
        Array.from({ length: 8 }, (_, i) => SLICER_BASE_MIDI + i),
      );

      // Across a 32-step pattern at 0.5x -> all 16 slices S1..S16 fit cleanly on even steps
      ctrl._seqPanel.setPatternLength(32);
      ctrl.resetStraightPattern();
      expect(slicer.steps).toHaveLength(32);
      expect(slicer.steps.filter((s) => s.active).map((s) => s.note)).toEqual(
        Array.from({ length: 16 }, (_, i) => SLICER_BASE_MIDI + i),
      );
      ctrl._seqPanel.setPatternLength(16);

      // 2-bar loop, 16 slices: 1x -> stride 2; 2x -> stride 1 (every step active S1..S16)
      slicer.bars = 2;
      slicer.speedMultiplier = 1;
      ctrl.resetStraightPattern();
      expect(slicer.steps.map((s) => s.active)).toEqual(
        Array.from({ length: 16 }, (_, i) => i % 2 === 0),
      );
      slicer.speedMultiplier = 2;
      ctrl.resetStraightPattern();
      expect(slicer.steps.every((s) => s.active)).toBe(true);
      expect(slicer.steps.map((s) => s.note)).toEqual(
        Array.from({ length: 16 }, (_, i) => SLICER_BASE_MIDI + i),
      );

      // 1-bar loop, 8 slices, 1x -> stride 2 (S1..S8 on even steps)
      slicer.bars = 1;
      slicer.slices = 8;
      slicer.speedMultiplier = 1;
      ctrl.resetStraightPattern();
      expect(slicer.steps.map((s) => s.active)).toEqual(
        Array.from({ length: 16 }, (_, i) => i % 2 === 0),
      );
      expect(slicer.steps.filter((s) => s.active).map((s) => s.note)).toEqual(
        Array.from({ length: 8 }, (_, i) => SLICER_BASE_MIDI + i),
      );

      // 1-bar loop, 16 slices, 2x -> stepsPerSlice=0.5 clamps to stride 1
      slicer.slices = 16;
      slicer.speedMultiplier = 2;
      ctrl.resetStraightPattern();
      expect(slicer.steps.every((s) => s.active)).toBe(true);

      // tempoSync = false: 2s buffer at 120 BPM (0.125s/step), 8 slices, 0.5x -> 0.5s/slice -> stride 4
      slicer.tempoSync = false;
      slicer.bpm = 120;
      slicer.slices = 8;
      slicer.speedMultiplier = 0.5;
      ctrl.resetStraightPattern();
      expect(slicer.steps.map((s) => s.active)).toEqual(
        Array.from({ length: 16 }, (_, i) => i % 4 === 0),
      );
      expect(slicer.steps.filter((s) => s.active).map((s) => s.note)).toEqual(
        [SLICER_BASE_MIDI, SLICER_BASE_MIDI + 1, SLICER_BASE_MIDI + 2, SLICER_BASE_MIDI + 3],
      );
    });
  });

  describe("breakbeat pattern generator", () => {
    it("generates chromatic slice notes inside [48, 48 + slices - 1] regardless of scale", () => {
      const { steps, meta } = generatePattern("slicer", {
        root: 61,
        scale: "Whole Tone",
        range: [48, 63],
        rng: seededRng(42),
      });
      expect(meta.role).toBe("slicer");
      expect(steps).toHaveLength(16);
      expect(steps[0].active).toBe(true);
      for (const s of steps) {
        expect(s.note).toBeGreaterThanOrEqual(48);
        expect(s.note).toBeLessThanOrEqual(63);
      }
    });
  });

  describe("Launchpad 2x2 subdivided jam pads & <wam-sequencer-overview>", () => {
    it("subdivides 2x2 jam pads for Slicer (max 4 buttons) while keeping single pad for other instruments", () => {
      const target = new EventTarget();
      const lp = new LaunchpadSequencer(target);

      const normal = Object.assign(new EventTarget(), {
        trackTitle: "Kick",
        color: "#ff0000",
        muted: false,
        soloed: false,
        focused: false,
        sequencer: { steps: Array.from({ length: 16 }, () => ({ active: false })), toggleStep() {} },
        jam: vi.fn(),
      });

      const slicerCtrl = Object.assign(new EventTarget(), {
        trackTitle: "Break Slicer",
        color: "#00ff88",
        muted: false,
        soloed: false,
        focused: true,
        jamSlotCount: 4,
        jamSlotLabels: ["S1", "S5", "S9", "S13"],
        sequencer: { steps: Array.from({ length: 16 }, () => ({ active: true })), toggleStep() {} },
        jam: vi.fn(),
        jamSlot: vi.fn(),
      });

      lp.setInstrumentsProvider(() => [normal, slicerCtrl]);
      lp.setMode(LP_MODES.JAM);
      const sent = [];
      lp.adoptAccess({
        inputs: new Map(),
        outputs: new Map([["out", { name: "Launchpad Mini MK3 LPMiniMK3 MIDI", state: "connected", open: () => Promise.resolve(), send: (b) => sent.push(b) }]]),
      });

      // Slot 1 (slicer) lives at rows 0..1, cols 2..3
      lp._handleMessage([0x90, padNumber(0, 2), 127]);
      lp._handleMessage([0x90, padNumber(1, 3), 127]);
      expect(slicerCtrl.jamSlot).toHaveBeenNthCalledWith(1, 0);
      expect(slicerCtrl.jamSlot).toHaveBeenNthCalledWith(2, 3);
      expect(lp.isFlashing(slicerCtrl, 3)).toBe(true);

      // Slot 0 (normal) still calls single jam()
      lp._handleMessage([0x90, padNumber(1, 1), 127]);
      expect(normal.jam).toHaveBeenCalledTimes(1);

      // On-screen <wam-sequencer-overview> renders 4 subpads for Slicer and single pad for Kick
      const overview = document.createElement("wam-sequencer-overview");
      overview.driver = lp;
      document.body.appendChild(overview);

      const pads = overview.querySelectorAll(".wam-so-pad");
      expect(pads).toHaveLength(2);
      expect(pads[0].querySelectorAll(".wam-so-subpad")).toHaveLength(0);
      const subpads = pads[1].querySelectorAll(".wam-so-subpad");
      expect(subpads).toHaveLength(4);
      expect([...subpads].map((el) => el.textContent)).toEqual(["S1", "S5", "S9", "S13"]);

      subpads[2].dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      expect(slicerCtrl.jamSlot).toHaveBeenLastCalledWith(2);
    });
  });

  describe("Launchkey Slices mode, chromatic keys & Tracker slice labels", () => {
    it("exposes 16 slice pads in SLICES mode, bypasses scaleSnap on keys, and renders S01..S16 in Tracker", async () => {
      const ctx = makeTwoSecCtx();
      const slicer = new WebAudioSampleSlicer(ctx);
      await slicer.loadSample(TINY_WAV_URI, "Amen", "amen.wav");

      const slicerCtrl = document.createElement("wam-sample-slicer-controls");
      document.body.appendChild(slicerCtrl);
      slicerCtrl.bind(slicer, ctx, { title: "Break Slicer", color: "#4f8" });

      const acid = new WebAudioSynthAcid(ctx);
      const acidCtrl = document.createElement("wam-synth-acid-controls");
      document.body.appendChild(acidCtrl);
      acidCtrl.bind(acid, ctx, { title: "Acid", color: "#8f0" });

      let focused = acidCtrl;
      const driver = new LaunchkeyController(document);
      driver.setContext({
        instruments: () => [slicerCtrl, acidCtrl],
        getFocused: () => focused,
      });
      driver.setScaleSnap(true);
      driver.start();

      // Non-slicer keeps 2-mode cycle (JAM -> STEPS -> JAM)
      expect(driver.mode).toBe(LK_MODES.JAM);
      driver.pressButton("sceneLaunch");
      expect(driver.mode).toBe(LK_MODES.STEPS);
      driver.pressButton("sceneLaunch");
      expect(driver.mode).toBe(LK_MODES.JAM);

      // Focus Slicer -> Scene Launch includes SLICES right after JAM
      focused = slicerCtrl;
      document.dispatchEvent(new CustomEvent("wam-instrument-focus-change", { detail: { controls: slicerCtrl } }));
      driver.pressButton("sceneLaunch");
      expect(driver.mode).toBe(LK_MODES.SLICES);
      expect(driver.state.pads[0].label).toBe("S1");
      expect(driver.state.pads[15].label).toBe("S16");

      // Tap pad 5 in SLICES mode while record-armed -> triggers slice 5 and records MIDI 53 to active step
      const trigSpy = vi.spyOn(slicerCtrl, "triggerSlice");
      slicerCtrl._seq.setActiveStep(2);
      driver.setRecordArmed(true);
      driver.pressPad(0, 5);
      expect(trigSpy).toHaveBeenCalledWith(5, 0.92);
      expect(slicerCtrl.sequencer.steps[2].note).toBe(53);

      // Chromatic key input bypasses scaleSnap and triggers slice directly
      driver.pressKey(49, 0.8); // C#3 -> slice 1 (49)
      expect(trigSpy).toHaveBeenLastCalledWith(1, 0.8);
      expect(driver.state.lastNote).toBe(49);

      // <wam-launchkey-map> shows Slices tab on Slicer and hides it on Acid
      const map = document.createElement("wam-launchkey-map");
      map.controller = driver;
      document.body.appendChild(map);
      expect(map.querySelector('[data-lk-mode="slices"]').hidden).toBe(false);

      focused = acidCtrl;
      document.dispatchEvent(new CustomEvent("wam-instrument-focus-change", { detail: { controls: acidCtrl } }));
      expect(driver.mode).toBe(LK_MODES.JAM); // auto-exited SLICES mode on non-slicer focus
      expect(map.querySelector('[data-lk-mode="slices"]').hidden).toBe(true);

      // <wam-tracker> shows S01..S16 for Slicer steps
      const tracker = document.createElement("wam-tracker");
      tracker.setInstrumentsProvider(() => [slicerCtrl]);
      document.body.appendChild(tracker);
      const cellNotes = [...tracker.querySelectorAll(".wam-trk-cell .wam-trk-note")].map((el) => el.textContent);
      expect(cellNotes[0]).toBe("S01");
      expect(cellNotes[15]).toBe("S16");
    });
  });
  describe("jam while the transport is stopped", () => {
    it("strip jam buttons and the main jam play the slice immediately (no next step to wait for)", async () => {
      const ctx = makeTwoSecCtx();
      const slicer = new WebAudioSampleSlicer(ctx);
      const ctrl = document.createElement("wam-sample-slicer-controls");
      document.body.appendChild(ctrl);
      ctrl.bind(slicer, ctx, {
        title: "Break Slicer",
        pools: [{ id: "breaks", label: "Breaks", files: [{ label: "Amen", file: TINY_WAV_URI }] }],
        initialPool: "breaks",
      });
      await slicer.ensureSampleLoaded(TINY_WAV_URI);
      ctrl.clock = new Clock(ctx); // stopped
      const spy = vi.spyOn(slicer, "triggerSlice");

      ctrl.jamSlot(2); // quarter slot 3 → slice 8 of 16
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][0]).toBe(8);
      expect(ctrl._jamPending).toBe(false);

      ctrl._queueJam(); // main strip jam → slice 0
      expect(spy).toHaveBeenCalledTimes(2);
      expect(spy.mock.calls[1][0]).toBe(0);
    });
  });

  describe("Fit Loop (fitLoop)", () => {
    it("syncs loopBars from pattern length and seq speed, overrides tempoSync/bars, and restores via fromJSON & SongPlayer", async () => {
      const ctx = makeTwoSecCtx();
      const slicer = new WebAudioSampleSlicer(ctx);
      const ctrl = document.createElement("wam-sample-slicer-controls");
      document.body.appendChild(ctrl);
      ctrl.bind(slicer, ctx, {
        title: "Break Slicer",
        pools: [{ id: "breaks", label: "Breaks", files: [{ label: "Amen", file: TINY_WAV_URI }] }],
        initialPool: "breaks",
      });
      await slicer.ensureSampleLoaded(TINY_WAV_URI);

      slicer.bpm = 120;
      slicer.bars = 4; // manual bars ignored when fitLoop is enabled
      slicer.tempoSync = false;
      slicer.slices = 8;
      ctrl._onSliderInput("fitLoop", true);

      // 16 steps @ 1x = 1 bar (2 s @ 120 BPM) -> 2 s buffer plays at rate 1
      expect(slicer.loopBars).toBe(1);
      expect(slicer.effectiveBars).toBe(1);
      expect(slicer.playbackRate).toBeCloseTo(1, 5);
      // 1->N with fitLoop=true & tempoSync=false uses loopBars (16 / 8 = stride 2)
      ctrl.resetStraightPattern();
      expect(ctrl.sequencer.steps.filter((s) => s.active).map((s) => s.note)).toEqual(
        Array.from({ length: 8 }, (_, i) => SLICER_BASE_MIDI + i),
      );
      expect(ctrl.sequencer.steps.map((s, i) => (s.active ? i : -1)).filter((i) => i >= 0)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);

      // 32 steps @ 2x = 1 bar; 64 steps @ 1x = 4 bars
      ctrl._seqPanel.setPatternLength(32);
      expect(slicer.loopBars).toBe(2);
      expect(slicer.playbackRate).toBeCloseTo(0.5, 5);
      ctrl.speedMultiplier = 2;
      expect(slicer.loopBars).toBe(1);
      expect(slicer.playbackRate).toBeCloseTo(1, 5);
      ctrl._seqPanel.setPatternLength(64);
      ctrl.speedMultiplier = 0.5;
      expect(slicer.loopBars).toBe(8);
      expect(slicer.playbackRate).toBeCloseTo(0.125, 5);

      // Dimmed Bars / Sync controls while Fit Loop is active
      expect(ctrl._barsCtrlEl.style.opacity).toBe("0.45");
      expect(ctrl._tempoSyncCtrlEl.style.opacity).toBe("0.45");

      // fromJSON restores loopBars AFTER sequencer length & speedMultiplier
      const saved = ctrl.toJSON();
      ctrl._seqPanel.setPatternLength(16);
      ctrl.speedMultiplier = 1;
      ctrl._onSliderInput("fitLoop", false);
      expect(ctrl._barsCtrlEl.style.opacity).toBe("");
      ctrl.fromJSON(saved);
      expect(slicer.fitLoop).toBe(true);
      expect(slicer.loopBars).toBe(8);
      expect(ctrl._barsCtrlEl.style.opacity).toBe("0.45");

      // Headless SongPlayer._buildTrack sets instrument.loopBars identically (sample instruments are still skipped by load())
      const { SongPlayer } = await import("../src/web-audio/global/song-player.js");
      const { instrumentDef } = await import("../src/web-audio/instruments/registry.js");
      const player = new SongPlayer(ctx);
      player.masterGain = ctx.createGain();
      const built = player._buildTrack(
        instrumentDef("slicer"),
        {
          params: { fitLoop: true, tempoSync: false },
          speedMultiplier: 0.5,
          patterns: { A: { steps: Array.from({ length: 32 }, () => ({ active: false })) } },
        },
        { bpm: 120 },
      );
      expect(built.instrument.loopBars).toBe(4);
    });
  });
});
