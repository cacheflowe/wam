// Live params (apply: "live"), the shared mod path (instrument._liveParam /
// scheduleParam), p-locks on live params, per-voice cutoff mod (VoiceMod), and
// track LFOs reaching instrument params (log-scale depth, retrigger on note).
import { describe, it, expect, vi, afterEach } from "vitest";
import { createRecordingContext } from "./helpers/recording-context.js";
import "../src/web-audio/ui/step-seq.js";
import "../src/web-audio/ui/waveform.js";
import "../src/web-audio/ui/level-meter.js";
import "../src/web-audio/ui/knob.js";
import "../src/web-audio/ui/slider.js";
import "../src/web-audio/fx/fx-unit.js";
import { liveParams, validateParams } from "../src/web-audio/global/param-schema.js";
import { LIVE_TC } from "../src/web-audio/global/instrument-base.js";
import { TrackLfos, modulatedValue, SUBSTEPS } from "../src/web-audio/global/track-lfo.js";
import WebAudioSynthFM from "../src/web-audio/instruments/synth-fm.js";
import WebAudioSynthGranular from "../src/web-audio/instruments/synth-granular.js";
import WebAudioSynth808 from "../src/web-audio/instruments/synth-808.js";
import WebAudioSynthBlipFX from "../src/web-audio/instruments/synth-blipfx.js";
import WebAudioSynthPad from "../src/web-audio/instruments/synth-pad.js";
import WebAudioPercKick from "../src/web-audio/instruments/perc-kick.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";
import WebAudioSynthPoly from "../src/web-audio/instruments/synth-poly.js";

const names = (Cls) => liveParams(Cls.PARAMS).map((d) => d.param);

describe("live params: the audit, pinned", () => {
  it("only shared-node params are apply: live, and every one has a mod input", () => {
    expect(names(WebAudioSynthFM)).toEqual(["filterFreq", "filterQ"]);
    expect(names(WebAudioSynthGranular)).toEqual(["filterFreq", "filterQ"]);
    expect(names(WebAudioSynth808)).toEqual(["tone"]);
    expect(names(WebAudioSynthBlipFX).sort()).toEqual(["hpfFreq", "lpfFreq", "lpfResonance"]);
    expect(names(WebAudioSynthPad)).toEqual(["filterFreq", "filterQ"]);
    expect(names(WebAudioPercKick).sort()).toEqual(["scoop", "tone"]);
    const ctx = new AudioContext();
    for (const Cls of [WebAudioSynthFM, WebAudioSynthGranular, WebAudioSynth808, WebAudioSynthBlipFX, WebAudioSynthPad, WebAudioPercKick]) {
      const inst = new Cls(ctx);
      expect(validateParams(Cls.PARAMS)).toEqual([]);
      for (const p of names(Cls)) expect(inst.canModulate(p), `${Cls.name}.${p}`).toBe(true);
    }
  });

  it("per-voice synths: cutoff has a mod input, note-time params don't", () => {
    const ctx = new AudioContext();
    expect(new WebAudioSynthAcid(ctx).canModulate("cutoff")).toBe(true);
    expect(new WebAudioSynthAcid(ctx).canModulate("resonance")).toBe(false);
    expect(new WebAudioSynthMono(ctx).canModulate("filterFreq")).toBe(true);
    expect(new WebAudioSynthPoly(ctx).canModulate("filterFreq")).toBe(true);
    expect(new WebAudioSynthPoly(ctx).canModulate("attack")).toBe(false);
    expect(names(WebAudioSynthAcid)).toEqual([]); // knob + p-locks still apply at note start
  });

  it("validateParams rejects an unknown apply", () => {
    expect(validateParams([{ param: "x", label: "X", min: 0, max: 1, apply: "sometimes" }])).toHaveLength(1);
  });
});

describe("knob setters and scheduleParam", () => {
  it("a live knob ramps (no zipper) and keeps its own value", () => {
    const { ctx, log } = createRecordingContext();
    const fm = new WebAudioSynthFM(ctx);
    log.length = 0;
    fm.filterFreq = 1234;
    expect(log).toContain(`biquad#${idOf(log, "biquad")}.frequency.setTargetAtTime(1234,0,${LIVE_TC})`);
    expect(fm.filterFreq).toBe(1234);
    // Modulation moves the sound, not the knob.
    expect(fm.scheduleParam("filterFreq", 500, 2)).toBe(true);
    expect(fm.filterFreq).toBe(1234);
    expect(fm.scheduleParam("attack", 0.5, 2)).toBe(false);
  });

  it("before the context runs, a knob jumps (no glide from the default on the first note)", () => {
    const { ctx, log } = createRecordingContext();
    ctx.state = "suspended";
    const fm = new WebAudioSynthFM(ctx);
    log.length = 0;
    fm.filterFreq = 4321;
    expect(log.some((l) => l.endsWith(".frequency.value=4321"))).toBe(true);
  });

  it("Pad: the knob lives on detune, so heard cutoff = knob and the envelope keeps its own param", () => {
    const ctx = new AudioContext();
    const pad = new WebAudioSynthPad(ctx);
    pad.filterFreq = 2400;
    const f = pad._filter;
    expect(f.frequency.value * 2 ** (f.detune.value / 1200)).toBeCloseTo(2400, 3);
  });

  it("Kick: listing targets doesn't reroute; modulating switches the filter in", () => {
    const ctx = new AudioContext();
    const kick = new WebAudioPercKick(ctx);
    kick.tone = 16000; // bypassed at rest
    const sync = vi.spyOn(kick, "_syncRouting");
    expect(kick.canModulate("tone")).toBe(true);
    expect(sync).not.toHaveBeenCalled();
    kick.scheduleParam("tone", 3000, 1);
    expect(kick._modTone).toBe(true);
    expect(sync).toHaveBeenCalled();
  });
});

describe("p-locks on live params", () => {
  function lockedStep(Cls, param, value, knob) {
    const { ctx, log } = createRecordingContext();
    const inst = new Cls(ctx);
    inst[param] = knob;
    log.length = 0;
    inst._triggerRatcheted({ locks: { [param]: value } }, 1, 0.125, () => {});
    return { inst, log };
  }

  it("schedule the locked value for the step and the knob after it (set + restore used to cancel out)", () => {
    const { inst, log } = lockedStep(WebAudioSynthFM, "filterFreq", 2000, 800);
    expect(log.some((l) => l.endsWith(".frequency.setTargetAtTime(2000,1,0.003)"))).toBe(true);
    expect(log.some((l) => l.endsWith(`.frequency.setTargetAtTime(800,1.125,${LIVE_TC})`))).toBe(true);
    expect(inst.filterFreq).toBe(800);
    expect(inst.isParamLocked("filterFreq", 1.1)).toBe(true);
    expect(inst.isParamLocked("filterFreq", 1.2)).toBe(false);
  });

  it("Pad: a locked note keeps its filter envelope", () => {
    const ctx = new AudioContext();
    const pad = new WebAudioSynthPad(ctx);
    pad.filterFreq = 500;
    pad.filterEnvAmt = 2;
    pad.filterAttack = 0.2;
    pad.velToFilter = 0;
    pad._triggerRatcheted({ locks: { filterFreq: 2000 } }, 1, 0.125, (t, dur) => pad.trigger(60, dur, 1, t));
    // The envelope peak (2 octaves over the 1000 Hz reference; detune adds the knob) is still scheduled.
    expect(pad._cutoff.valueAt(1.2)).toBeCloseTo(4000, 0);
    expect(pad.filterFreq).toBe(500);
  });
});

describe("per-voice cutoff mod (VoiceMod)", () => {
  it("each voice filter gets the shared mod in its detune, and lets go when the voice ends", () => {
    const { ctx, log } = createRecordingContext();
    const acid = new WebAudioSynthAcid(ctx);
    log.length = 0;
    acid.trigger(48, 0.25, false, 1);
    expect(log.some((l) => /^const#\d+\.connect\(biquad#\d+\.detune\)$/.test(l))).toBe(true);
    const mono = new WebAudioSynthMono(ctx);
    log.length = 0;
    const h = mono.noteOn(60, 1, 1);
    expect(log.some((l) => /^const#\d+\.connect\(biquad#\d+\.detune\)$/.test(l))).toBe(true);
    expect(h ?? true).toBeTruthy();
  });

  it("modulation is cents from the knob, so the knob still sets where it rests", () => {
    const { ctx, log } = createRecordingContext();
    const poly = new WebAudioSynthPoly(ctx);
    poly.filterFreq = 1000;
    log.length = 0;
    poly.scheduleParam("filterFreq", 2000, 3, 0.01);
    expect(log).toContain(`const#${idOf(log, "const")}.offset.setTargetAtTime(1200,3,0.01)`);
  });
});

describe("track LFOs on instrument params", () => {
  it("depth follows the knob's scale: a log cutoff swings in octaves", () => {
    const t = { min: 20, max: 20000, scale: "log" };
    const base = Math.sqrt(20 * 20000); // the middle of the knob
    const up = modulatedValue(base, [{ wave: 1, depth: 0.5 }], t);
    const down = modulatedValue(base, [{ wave: -1, depth: 0.5 }], t);
    expect(up / base).toBeCloseTo(base / down, 6); // symmetric in ratio
    expect(modulatedValue(0.5, [{ wave: 1, depth: 0.5 }], { min: 0, max: 1 })).toBeCloseTo(0.75); // linear unchanged
  });

  it("retrigger restarts the wave at each note; free-running ones don't move", () => {
    const pts = { a: [], b: [] };
    const mk = (k) => ({ key: k, min: 0, max: 1, get: () => 0.5, schedule: (v, t) => pts[k].push({ v, t }) });
    const lfos = new TrackLfos({ targets: () => new Map([["a", mk("a")], ["b", mk("b")]]) });
    lfos.add({ shape: "sawUp", rate: "1/4", depth: 1, target: "a", retrigger: true });
    lfos.add({ shape: "sawUp", rate: "1/4", depth: 1, target: "b" });
    lfos.tick(2, 10, 0.125); // beat 0.5: saw at 0
    const bBefore = pts.b.length;
    pts.a.length = 0;
    lfos.noteOn(10.0625); // halfway through the step
    expect(pts.b.length).toBe(bBefore);
    expect(pts.a[0]).toMatchObject({ t: 10.0625 });
    expect(pts.a[0].v).toBeCloseTo(0); // saw restarts at its bottom (wave −1 → 0.5 − 0.5)
    expect(pts.a.every((p) => p.t >= 10.0625)).toBe(true);
    expect(pts.a.length).toBe(SUBSTEPS / 2);
    // Next step: still counted from the note.
    pts.a.length = 0;
    lfos.tick(3, 10.125, 0.125);
    expect(pts.a[0].v).toBeCloseTo(modulatedValue(0.5, [{ wave: 2 * ((0.0625 / 0.5) % 1) - 1, depth: 1 }], { min: 0, max: 1 }));
    lfos.release();
    expect(lfos._notes).toEqual([]);
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  function mount(Cls, tag) {
    const ctx = new AudioContext();
    const ctrl = document.createElement(tag);
    document.body.appendChild(ctrl);
    ctrl.bind(new Cls(ctx), ctx, {});
    return ctrl;
  }

  it("Acid's Cutoff is an LFO target (its knob is assignable); Resonance isn't", () => {
    const ctrl = mount(WebAudioSynthAcid, "wam-synth-acid-controls");
    const map = ctrl._modTargetMap();
    expect(map.get("cutoff")).toMatchObject({ group: "Instrument", scale: "log" });
    expect(map.get("cutoff").el()).toBe(ctrl._sliders.cutoff);
    expect(map.has("resonance")).toBe(false);
    const spy = vi.spyOn(ctrl._instrument, "scheduleParam");
    ctrl.mods.add({ target: "cutoff", depth: 0.3 });
    ctrl.step(0, 1, 0.125);
    expect(spy.mock.calls.filter(([p]) => p === "cutoff").length).toBe(SUBSTEPS);
  });

  it("a live p-lock wins over the LFO while it holds", () => {
    const ctrl = mount(WebAudioSynthFM, "wam-synth-fm-controls");
    const inst = ctrl._instrument;
    const spy = vi.spyOn(inst, "scheduleParam");
    ctrl.mods.add({ target: "filterFreq", depth: 0.3 });
    (inst._liveLockUntil ??= new Map()).set("filterFreq", 99);
    ctrl.step(0, 1, 0.125);
    expect(spy.mock.calls.filter(([p]) => p === "filterFreq").length).toBe(0);
  });

  it("RETRIG toggles on the card, saves, and notes from the track reach the LFOs", () => {
    const ctrl = mount(WebAudioSynthAcid, "wam-synth-acid-controls");
    const lfo = ctrl.mods.add({ target: "cutoff" });
    ctrl.querySelector("[data-mod-retrig]").click();
    expect(ctrl.mods.get(lfo.id).retrigger).toBe(true);
    expect(ctrl.toJSON().mods[0].retrigger).toBe(true);
    const noteOn = vi.spyOn(ctrl.mods, "noteOn");
    ctrl._instrument.trigger(48, 0.25, false, 2);
    expect(noteOn).toHaveBeenCalledWith(2);
  });
});

/** The id number of the only (or last) node of `type` named in the log. */
function idOf(log, type) {
  const ids = log.flatMap((l) => [...l.matchAll(new RegExp(`${type}#(\\d+)`, "g"))].map((m) => m[1]));
  return ids[ids.length - 1];
}
