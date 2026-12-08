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
