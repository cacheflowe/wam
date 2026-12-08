import { describe, it, expect } from "vitest";
import { ParamTimeline, trackParam } from "../src/web-audio/global/dsp/param-timeline.js";
import { createRecordingContext } from "./helpers/recording-context.js";
import WebAudioPercHihat from "../src/web-audio/instruments/perc-hihat.js";
import WebAudioSamplePlayer from "../src/web-audio/instruments/sample-player.js";
import WebAudioSampleSlicer from "../src/web-audio/instruments/sample-slicer.js";
import WebAudioSynthPad from "../src/web-audio/instruments/synth-pad.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";
import WebAudioSynthPoly from "../src/web-audio/instruments/synth-poly.js";

const opsOf = (log, id) => log.filter((l) => l.startsWith(`${id}.`)).map((l) => l.slice(id.length + 1));
const num = (s, i = 0) => Number(s.match(/\(([^)]*)\)/)[1].split(",")[i]);

describe("ParamTimeline", () => {
  it("evaluates set / linear / exponential automation like Web Audio", () => {
    const tl = new ParamTimeline(null, 5);
    expect(tl.valueAt(0)).toBe(5); // before any event: initial value
    tl.setValueAtTime(1, 1).linearRampToValueAtTime(3, 2).exponentialRampToValueAtTime(0.03, 4);
    expect(tl.valueAt(0.5)).toBe(5);
    expect(tl.valueAt(1)).toBe(1);
    expect(tl.valueAt(1.5)).toBeCloseTo(2);
    expect(tl.valueAt(3)).toBeCloseTo(0.3); // geometric midpoint of 3 → 0.03
    expect(tl.valueAt(10)).toBeCloseTo(0.03);
  });

  it("keeps events in time order regardless of call order", () => {
    const tl = new ParamTimeline(null, 0);
    tl.linearRampToValueAtTime(10, 2);
    tl.setValueAtTime(0, 1);
    expect(tl.valueAt(1.5)).toBeCloseTo(5);
  });

  it("holdAt without cancelAndHoldAtTime re-adds the in-progress ramp ending at its value at t", () => {
    const { ctx, log } = createRecordingContext();
    const g = ctx.createGain();
    const amp = trackParam(g.gain);
    amp.setValueAtTime(1, 1).exponentialRampToValueAtTime(0.01, 3);
    log.length = 0;
    const held = amp.holdAt(2);
    expect(held).toBeCloseTo(0.1);
    const ops = opsOf(log, g.gain.__paramId);
    expect(ops[0]).toBe("cancelScheduledValues(2)");
    expect(ops[1]).toMatch(/^exponentialRampToValueAtTime\(0\.1,2\)$/);
    expect(amp.valueAt(5)).toBeCloseTo(0.1);
  });

  it("holdAt re-adds a linear ramp as linear, and uses setValueAtTime when nothing is ramping", () => {
    const { ctx, log } = createRecordingContext();
    const g = ctx.createGain();
    const p = trackParam(g.gain);
    p.setValueAtTime(0, 1).linearRampToValueAtTime(1, 2);
    log.length = 0;
    p.holdAt(1.25);
    expect(opsOf(log, g.gain.__paramId)[1]).toBe("linearRampToValueAtTime(0.25,1.25)");
    log.length = 0;
    p.holdAt(3); // nothing ramping any more: plain set
    expect(opsOf(log, g.gain.__paramId)[1]).toBe("setValueAtTime(0.25,3)");
  });

  it("uses cancelAndHoldAtTime when the param has it, and fadeOut ramps from there", () => {
    const calls = [];
    const param = {
      value: 1,
      setValueAtTime: (v, t) => calls.push(["set", v, t]),
      exponentialRampToValueAtTime: (v, t) => calls.push(["exp", v, t]),
      linearRampToValueAtTime: (v, t) => calls.push(["lin", v, t]),
      cancelScheduledValues: (t) => calls.push(["cancel", t]),
      cancelAndHoldAtTime: (t) => calls.push(["hold", t]),
    };
    const p = trackParam(param);
    p.setValueAtTime(1, 0).exponentialRampToValueAtTime(0.001, 1);
    calls.length = 0;
    p.fadeOut(0.5, 0.005);
    expect(calls).toEqual([["hold", 0.5], ["lin", 0.0001, 0.505]]);
  });

  it("long-lived timelines stay small: holdAt drops old history but keeps an anchor", () => {
    const tl = new ParamTimeline(null, 0);
    for (let i = 0; i < 50; i++) {
      tl.holdAt(i);
      tl.linearRampToValueAtTime(i + 1, i + 0.5);
    }
    expect(tl._events.length).toBeLessThan(10);
    expect(tl.valueAt(49.25)).toBeCloseTo(tl.valueAt(49) + (50 - tl.valueAt(49)) / 2);
  });

  it("long envelopes keep their start: a 3s ramp is evaluated correctly throughout", () => {
    const tl = new ParamTimeline(null, 0);
    tl.setValueAtTime(1, 1).exponentialRampToValueAtTime(0.001, 4);
    expect(tl.valueAt(2.5)).toBeCloseTo(Math.sqrt(0.001), 5);
  });
});

describe("instrument chokes use the tracked level at the choke time", () => {
  it("hi-hat (default path): a closed hat chokes a ringing open hat from its decayed level", () => {
    const { ctx, log } = createRecordingContext();
    const hat = new WebAudioPercHihat(ctx);
    Object.assign(hat, { attack: 0, drive: 0, metalBank: "808", spread: 0, openDecay: 1 });
    hat.trigger(1, 1, true);
    const id = hat._activeVoice.env.param.__paramId;
    log.length = 0;
    hat.trigger(1, 1.5, false);
    const ops = opsOf(log, id);
    expect(ops[0]).toBe("cancelScheduledValues(1.5)");
    expect(ops[1]).toMatch(/^exponentialRampToValueAtTime\(/);
    expect(num(ops[1])).toBeCloseTo(Math.sqrt(0.001), 4); // halfway down a 1 → 0.001 exp decay
    expect(ops[2]).toBe("exponentialRampToValueAtTime(0.001,1.505)");
  });

  it("sample player (envelope + choke): a release in progress is held, not snapped to sustain", () => {
    const { ctx, log } = createRecordingContext();
    const sp = new WebAudioSamplePlayer(ctx);
    const buffer = ctx.createBuffer(1, 44100 * 4, 44100);
    sp._samples.set("k", { buffer, reverseBuffer: buffer });
    sp._activeSampleKey = "k";
    Object.assign(sp, { choke: true, useEnvelope: true, attack: 0.01, decay: 0.1, sustain: 0.5, release: 1, reverseChance: 0 });
    sp.trigger(60, 0.2, 1, 1);
    const id = sp._activeVoices[0].env.param.__paramId;
    log.length = 0;
    sp.trigger(60, 0.2, 1, 1.7); // mid-release (release runs 1.2 → 2.2)
    const ops = opsOf(log, id);
    expect(ops[0]).toBe("cancelScheduledValues(1.7)");
    expect(ops[1]).toMatch(/^exponentialRampToValueAtTime\(/);
    const sustain = 0.5 * (sp.boost ?? 1);
    expect(num(ops[1])).toBeCloseTo(sustain * Math.pow(0.001 / sustain, 0.5), 4);
  });

  it("sample slicer (choke): voices carry a tracked envelope that fadeOut uses", () => {
    const { ctx, log } = createRecordingContext();
    const sl = new WebAudioSampleSlicer(ctx);
    const buffer = ctx.createBuffer(1, 44100 * 2, 44100);
    Object.defineProperty(sl, "loaded", { value: true });
    Object.defineProperty(sl, "activeEntry", { value: { buffer, reverseBuffer: buffer } });
    sl.choke = true;
    sl.trigger(48, 0.5, 1, 1);
    const id = sl._activeVoices[0].env.param.__paramId;
    log.length = 0;
    sl.trigger(49, 0.5, 1, 1.0005); // during the attack ramp
    const ops = opsOf(log, id);
    expect(ops[0]).toBe("cancelScheduledValues(1.0005)");
    expect(ops[1]).toMatch(/^linearRampToValueAtTime\(.*,1\.0005\)$/);
  });
});

describe("pad filter retrigger and mono/poly glide", () => {
  it("pad: a new chord holds the shared cutoff mid-sweep, then ramps into the new sweep", () => {
    const { ctx, log } = createRecordingContext();
    const pad = new WebAudioSynthPad(ctx, "Warm");
    pad.trigger(48, 1, 0.8, 1);
    const id = pad._filter.frequency.__paramId;
    log.length = 0;
    pad.trigger(55, 1, 0.8, 1.1); // inside the first chord's filter attack
    const ops = opsOf(log, id);
    expect(ops[0]).toBe("cancelScheduledValues(1.1)");
    expect(ops[1]).toMatch(/^linearRampToValueAtTime\(.*,1\.1\)$/); // held on the attack ramp, no snap back
    expect(ops[2]).toMatch(/^linearRampToValueAtTime\(.*,1\.105\)$/);
    expect(pad.filterFreq).toBe(4800); // the Cutoff setting, not the swept value
  });

  it("mono: portamento starts from the pitch mid-glide, not the last target", () => {
    const { ctx } = createRecordingContext();
    const mono = new WebAudioSynthMono(ctx);
    mono.portamento = 0.2;
    mono.octaveJumpProb = 0;
    mono.octaveOffset = 0;
    const f = (m) => 440 * Math.pow(2, (m - 69) / 12);
    mono.trigger(48, 0.5, 1, 1);
    mono.trigger(60, 0.5, 1, 1.5); // glides 48 → 60
    mono.trigger(48, 0.5, 1, 1.6); // halfway (linear glide)
    expect(mono._pitch.valueAt(1.6)).toBeCloseTo((f(48) + f(60)) / 2, 3);
    mono.reset();
    expect(mono._pitch.valueAt(2)).toBe(0);
  });

  it("poly: glide follows the first chord note's actual pitch", () => {
    const { ctx } = createRecordingContext();
    const poly = new WebAudioSynthPoly(ctx);
    Object.assign(poly, { glide: 0.2, octaveJumpProb: 0, octaveOffset: 0 });
    const f = (m) => 440 * Math.pow(2, (m - 69) / 12);
    poly.trigger([48], 0.5, 1, 1);
    poly.trigger([60], 0.5, 1, 1.5);
    expect(poly._pitch.holdAt(1.6)).toBeCloseTo((f(48) + f(60)) / 2, 3);
  });
});
