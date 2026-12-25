import { describe, it, expect, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynth808 from "../src/web-audio/instruments/synth-808.js";
import { createRecordingContext } from "./helpers/recording-context.js";

describe("WebAudioSynth808 Drum / Bass musical mode", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("chokes previous voice and follows note gate duration in Bass mode", () => {
    const ctx = new AudioContext();
    const s808 = new WebAudioSynth808(ctx);
    const oscs = [];
    const origCreateOsc = ctx.createOscillator.bind(ctx);
    ctx.createOscillator = () => {
      const o = origCreateOsc();
      oscs.push(o);
      return o;
    };

    s808.mode = "bass";
    s808.decay = 2.0;

    // Sustained 4-step note (stepDurSec = 0.5)
    s808.trigger(36, 0.5, 1.0);
    const firstOsc = oscs.at(-1);
    const firstStopCalls = [];
    const origStop = firstOsc.stop.bind(firstOsc);
    firstOsc.stop = (t) => {
      firstStopCalls.push(t);
      return origStop(t);
    };

    // Second overlapping trigger at t=1.25 chokes first voice quickly (~8ms)
    s808.trigger(43, 0.5, 1.25);
    expect(firstStopCalls.at(-1)).toBeCloseTo(1.258, 3);
    expect(s808._activeVoice?.osc).toBe(oscs.at(-1));
  });

  describe("attack", () => {
    const setup = (params) => {
      const s808 = new WebAudioSynth808(createRecordingContext().ctx);
      Object.assign(s808, { mode: "bass", decay: 1, glide: 0, subOscMix: 0.5, click: 0, ...params });
      return s808;
    };

    it("fades the body and sub in over the attack, then holds until the gate ends", () => {
      const s808 = setup({ attack: 0.4 });
      s808.trigger(36, 1, 1); // gate ends 1.92
      const { amp, subAmp } = s808._activeVoice;
      expect(amp.valueAt(1)).toBe(0);
      expect(amp.valueAt(1.2)).toBeCloseTo(0.5, 5);
      expect(amp.valueAt(1.4)).toBeCloseTo(1, 5);
      expect(amp.valueAt(1.92)).toBeCloseTo(0.95, 5);
      expect(subAmp.valueAt(1.2)).toBeCloseTo(0.25, 5);
      expect(subAmp.valueAt(1.6)).toBeCloseTo(0.5, 5);
    });

    it("a note shorter than the attack releases from the level it reached", () => {
      const s808 = setup({ attack: 2 });
      s808.trigger(36, 1, 1);
      const { amp, end } = s808._activeVoice;
      expect(amp.valueAt(1.919)).toBeCloseTo(0.46, 2);
      expect(amp.valueAt(1.95)).toBeLessThan(0.46);
      expect(amp.valueAt(end)).toBeCloseTo(0.0001, 5);
    });

    it("held notes fade in too, and the click goes away as the attack grows", () => {
      const s808 = setup({ attack: 0.5, click: 1 });
      s808.noteOn(36, 1, 1);
      const { amp } = s808._activeVoice;
      expect(amp.valueAt(1.25)).toBeCloseTo(0.5, 5);
      expect(amp.valueAt(3)).toBeCloseTo(1, 5);
      expect(s808._clickLevel(0)).toBe(1);
      expect(s808._clickLevel(0.025)).toBeCloseTo(0.5, 5);
      expect(s808._clickLevel(0.5)).toBe(0);
    });
  });

  it("the level never jumps after the note starts (a jump clicks), in either mode, long or short", () => {
    for (const params of [
      { mode: "bass", attack: 0 },
      { mode: "bass", attack: 0.175 },
      { mode: "bass", attack: 2 }, // gate ends mid-attack
      { mode: "drum", attack: 0, punch: 0.6 },
      { mode: "drum", attack: 0.175, punch: 0.6 },
    ]) {
      const { ctx, log } = createRecordingContext();
      const s808 = new WebAudioSynth808(ctx);
      Object.assign(s808, { decay: 1.5, glide: 0, subOscMix: 0, click: 0, ...params });
      let amp;
      const start = s808._startLevel.bind(s808);
      s808._startLevel = (a, ...rest) => ((amp = a), start(a, ...rest));
      s808.trigger(36, 0.5, 1);
      for (let t = 1.0002; t < 3.2; t += 0.0002) {
        expect(Math.abs(amp.valueAt(t) - amp.valueAt(t - 0.0001)), `${JSON.stringify(params)} at ${t}`).toBeLessThan(0.003);
      }
      expect(log.length).toBeGreaterThan(0);
    }
  });

  it("a note that fades in gets a longer crossfade from the one before; an instant hit keeps the 6 ms cut", () => {
    const s808 = new WebAudioSynth808(createRecordingContext().ctx);
    Object.assign(s808, { mode: "bass", decay: 1.5, glide: 0, subOscMix: 0, click: 0, attack: 0.1 });
    s808.trigger(36, 1, 1);
    const first = s808._activeVoice.amp;
    s808.trigger(36, 1, 1.5);
    expect(first.valueAt(1.525)).toBeCloseTo(first.valueAt(1.5) / 2, 2);
    expect(first.valueAt(1.551)).toBeLessThan(0.001);
    expect(s808._chokeFade(0)).toBe(0.006);
    expect(s808._chokeFade(4)).toBe(0.08);
  });

  it("choking a note in its release keeps the decay curve up to the cut (no pop back to full level)", () => {
    const { ctx, log } = createRecordingContext();
    const s808 = new WebAudioSynth808(ctx);
    Object.assign(s808, { mode: "bass", decay: 2, glide: 0, subOscMix: 0, click: 0 });
    s808.trigger(36, 0.25, 1); // gate ends 1.23, releases to 0.0001 by 1.93
    const vca = s808._activeVoice.amp.param.__paramId;
    log.length = 0;
    s808.trigger(43, 0.25, 1.5); // lands mid-release
    const ops = log.filter((l) => l.startsWith(vca));
    expect(ops[0]).toBe(`${vca}.cancelScheduledValues(1.5)`);
    // Ramp re-added ending at the exact decayed level at 1.5, not a jump to `.value`.
    const m = ops[1].match(/exponentialRampToValueAtTime\(([\d.]+),1\.5\)/);
    expect(m).not.toBeNull();
    const expected = 0.95 * Math.pow(0.0001 / 0.95, (1.5 - 1.23) / 0.7);
    expect(Number(m[1])).toBeCloseTo(expected, 4);
    expect(ops[2]).toBe(`${vca}.linearRampToValueAtTime(0.0001,1.506)`);
  });

  it("uses cancelAndHoldAtTime when the browser has it", () => {
    const { ctx } = createRecordingContext();
    const s808 = new WebAudioSynth808(ctx);
    Object.assign(s808, { mode: "bass", subOscMix: 0, click: 0 });
    s808.trigger(36, 0.25, 1);
    const g = s808._activeVoice.amp.param;
    const held = [];
    g.cancelAndHoldAtTime = (t) => held.push(t);
    s808.trigger(43, 0.25, 1.1);
    expect(held).toEqual([1.1]);
  });

  it("glides from the ringing voice's actual pitch, not its target", () => {
    const { ctx, log } = createRecordingContext();
    const s808 = new WebAudioSynth808(ctx);
    Object.assign(s808, { mode: "bass", glide: 0.2, subOscMix: 0, click: 0, octaveJumpProb: 0, octaveOffset: 0 });
    const f = (m) => 440 * Math.pow(2, (m - 69) / 12);
    s808.trigger(36, 0.5, 1);
    s808.trigger(48, 0.5, 1.5); // glides 36 → 48 over 0.2s
    const freq = s808._activeVoice.osc.frequency.__paramId;
    log.length = 0;
    s808.trigger(36, 0.5, 1.6); // halfway through that glide
    const oldFreqOps = log.filter((l) => l.startsWith(`${freq}.`));
    const newFreq = s808._activeVoice.osc.frequency.__paramId;
    const set = log.find((l) => l.startsWith(`${newFreq}.setValueAtTime`));
    const startHz = Number(set.match(/\(([\d.]+),/)[1]);
    expect(startHz).toBeCloseTo(Math.sqrt(f(36) * f(48)), 2); // exponential midpoint, ~an octave below f(48)
    expect(oldFreqOps).toEqual([]); // old voice's pitch is left alone
  });

  it("supports extended C1-C4 note range and legacyDefault='drum' on saved songs", () => {
    expect(WebAudioSynth808.NOTE_RANGE).toEqual([24, 60]);
    const ctx = new AudioContext();
    const s808 = new WebAudioSynth808(ctx);
    const ctrl = document.createElement("wam-synth-808-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(s808, ctx, {});

    ctrl.setScale(29, "Minor");
    expect(ctrl._seq.noteOptions.some(([, m]) => m >= 53)).toBe(true);

    // Switch UI Mode -> Bass and serialize
    const modeSel = ctrl._selects.mode.el;
    modeSel.value = "bass";
    modeSel.dispatchEvent(new Event("change", { bubbles: true }));
    expect(s808.mode).toBe("bass");
    expect(ctrl.toJSON().params.mode).toBe("bass");

    // Legacy state without `mode` falls back to "drum"
    ctrl.fromJSON({ params: { decay: 1.1 } });
    expect(s808.mode).toBe("drum");
    expect(modeSel.value).toBe("drum");
  });
});
