// Granular: tempo-locked grains, in-key scatter, LFO inputs on the grain params, and presets that bring LFOs.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, it, expect, vi } from "vitest";
import "../src/web-audio/ui/waveform.js";
import "../src/web-audio/ui/level-meter.js";
import "../src/web-audio/ui/knob.js";
import "../src/web-audio/ui/slider.js";
import "../src/web-audio/fx/fx-unit.js";
import WebAudioSynthGranular, { GRAIN_MODS } from "../src/web-audio/instruments/synth-granular.js";
import { findParam } from "../src/web-audio/global/param-schema.js";
import { lfoTargets } from "../src/web-audio/global/lfo-targets.js";
import { TrackLfos, LFO_RATES, LFO_SHAPES } from "../src/web-audio/global/track-lfo.js";
import { WorkletVoiceHost } from "../src/web-audio/global/dsp/worklet-loader.js";

const SR = 44100;
const BLOCK = 128;

function loadProcessor() {
  const file = path.resolve(__dirname, "../src/web-audio/instruments/synth-granular.worklet.js");
  let Cls;
  const sandbox = {
    AudioWorkletProcessor: class { constructor() { this.port = {}; } },
    registerProcessor: (_n, c) => (Cls = c),
    sampleRate: SR, currentTime: 0, Math, Float32Array, Object, Number,
  };
  vm.runInNewContext(fs.readFileSync(file, "utf8"), sandbox);
  const proc = new Cls();
  const send = (data) => proc.port.onmessage({ data });
  const flat = new Float32Array(SR).fill(0.5);
  send({ type: "buffer", left: flat, right: flat, sampleRate: SR });
  const grains = [];
  const spawn = proc._spawnGrain.bind(proc);
  proc._spawnGrain = (v, d, delay = 0, layers = 1) => {
    spawn(v, d, delay, layers);
    const g = proc._grains.reduce((a, b) => (b.age > a.age ? b : a));
    const block = Math.round(sandbox.currentTime * SR);
    grains.push({ at: block + delay, semis: Math.round(12 * Math.log2(Math.abs(g.stepInc)) * 100) / 100, pos: g.readPos / SR, size: g.totalSamples / SR });
  };
  const render = (sec, mods = {}) => {
    const out = [];
    const p = Object.fromEntries(Object.entries(mods).map(([k, v]) => [`${k}Mod`, [v]]));
    for (let b = 0; b < (sec * SR) / BLOCK; b++) {
      const l = new Float32Array(BLOCK);
      proc.process([], [[l, new Float32Array(BLOCK)]], p);
      out.push(...l);
      sandbox.currentTime += BLOCK / SR;
    }
    return out;
  };
  return { Cls, proc, send, render, grains };
}

const BASE = { ...WebAudioSynthGranular.PRESETS.Default, spray: 0, freeze: true, pitchSpread: 0, shimmer: 0, reverseChance: 0, rootMidi: 60, bpm: 120 };
const note = (params, extra = {}) => ({ type: "trigger", time: 0, midi: 60, noteKey: 60, holdSec: 2, velocity: 0.8, gainScale: 1, params: { ...BASE, ...params }, ...extra });

describe("synced grains", () => {
  it.each([["1/8", 0.25], ["1/16", 0.125], ["1/8T", 1 / 6], ["1/32", 0.0625]])("%s: every grain lands on the grid, from the note's exact start", (grainSync, sec) => {
    const { send, render, grains } = loadProcessor();
    const start = 0.1037; // mid-block
    send(note({ grainSync }, { time: start }));
    render(1.9);
    expect(grains.length).toBeGreaterThan(5);
    grains.forEach((g, i) => expect(Math.abs(g.at - (start + i * sec) * SR)).toBeLessThanOrEqual(1.5));
  });

  it("stays on the grid when a note starts in the second half of a block", () => {
    const { send, render, grains } = loadProcessor();
    send(note({ grainSync: "1/16" }, { time: (BLOCK * 10 + 120) / SR }));
    render(1);
    grains.forEach((g, i) => expect(Math.abs(g.at - (BLOCK * 10 + 120 + i * 0.125 * SR))).toBeLessThanOrEqual(1.5));
  });

  it("is silent until the grain's exact sample", () => {
    const { send, render } = loadProcessor();
    send(note({ grainSync: "1/4", windowShape: "exp" }, { time: 1000 / SR }));
    const out = render(0.1);
    expect(out.findIndex((v) => Math.abs(v) > 1e-6)).toBeGreaterThanOrEqual(1000);
    expect(out.findIndex((v) => Math.abs(v) > 1e-6)).toBeLessThan(1010);
  });

  it("follows the tempo, and Density stacks grains on each hit", () => {
    const { send, render, grains } = loadProcessor();
    send(note({ grainSync: "1/8", bpm: 60, density: 30 }));
    render(0.9);
    expect(grains.map((g) => Math.round((g.at / SR) * 100) / 100)).toEqual([0, 0, 0, 0.5, 0.5, 0.5]);
  });
});

describe("scatter", () => {
  const semis = (params) => {
    const { send, render, grains } = loadProcessor();
    send(note({ density: 40, pitchSpread: 1, ...params }));
    render(1.9);
    return [...new Set(grains.map((g) => g.semis))].sort((a, b) => a - b);
  };
  it("Scale only plays notes in the key", () => {
    const cMinor = [0, 2, 3, 5, 7, 8, 10];
    const got = semis({ scatterMode: "scale", scale: cMinor });
    expect(got.length).toBeGreaterThan(5);
    for (const s of got) expect(cMinor).toContain((((s % 12) + 12) % 12));
  });
  it("Oct+5th only plays octaves and fifths", () => {
    for (const s of semis({ scatterMode: "fifths" })) expect([-12, -5, 7, 12]).toContain(s);
  });
  it("Free detunes; an amount of 0 leaves every mode on pitch", () => {
    expect(semis({ scatterMode: "free" }).some((s) => !Number.isInteger(s))).toBe(true);
    for (const scatterMode of ["free", "scale", "fifths"]) expect(semis({ scatterMode, pitchSpread: 0, scale: [0, 7] })).toEqual([0]);
  });
});

describe("grain modulation", () => {
  it("the worklet's inputs and ranges match PARAMS", () => {
    const { Cls, proc } = loadProcessor();
    expect([...Cls.parameterDescriptors].map((d) => d.name).sort()).toEqual(GRAIN_MODS.map((p) => `${p}Mod`).sort());
    for (const param of GRAIN_MODS) {
      const def = findParam(WebAudioSynthGranular.PARAMS, param);
      proc._params[param] = def.min;
      proc._mods[param] = 1; // full travel from the bottom is the top
      expect(proc._val(param), param).toBeCloseTo(def.max, 6);
    }
  });

  it("moves the position of a note already sounding, scanning or frozen", () => {
    for (const freeze of [true, false]) {
      const { send, render, grains } = loadProcessor();
      send(note({ freeze, scanSpeed: 0, position: 0.25 }));
      render(0.5);
      expect(grains.at(-1).pos).toBeCloseTo(0.25, 2);
      render(0.5, { position: 0.5 });
      expect(grains.at(-1).pos).toBeCloseTo(0.75, 2);
    }
  });

  it("an LFO target schedules an offset from the knob; the knob stays put", () => {
    const g = new WebAudioSynthGranular(new AudioContext());
    const targets = lfoTargets({ instrument: g });
    for (const p of [...GRAIN_MODS, "filterFreq", "filterQ"]) expect(targets.has(p), p).toBe(true);
    for (const p of ["attack", "release", "rootMidi"]) expect(targets.has(p), p).toBe(false);
    const param = { setTargetAtTime: vi.fn() };
    vi.spyOn(g._worklet, "param").mockReturnValue(param);
    g.position = 0.4;
    targets.get("position").schedule(0.9, 1, 0.01);
    expect(param.setTargetAtTime.mock.calls[0][0]).toBeCloseTo(0.5, 6);
    g.grainSize = 0.01;
    targets.get("grainSize").schedule(0.4, 1, 0.01); // log knob: its whole travel
    expect(param.setTargetAtTime.mock.calls[1][0]).toBeCloseTo(1, 6);
    expect(g.position).toBe(0.4);
  });

  it("keeps LFO points scheduled before the worklet has loaded", async () => {
    const ctx = new AudioContext();
    const set = vi.fn();
    vi.stubGlobal("AudioWorkletNode", class {
      constructor() { this.port = { postMessage() {} }; this.parameters = new Map([["xMod", { setTargetAtTime: set }]]); }
      connect() {}
      disconnect() {}
    });
    ctx.audioWorklet ??= {};
    ctx.audioWorklet.addModule = async () => {};
    const host = new WorkletVoiceHost(ctx, "x.js", "x");
    host.param("xMod").setTargetAtTime(0.5, 1, 0.1);
    expect(set).not.toHaveBeenCalled();
    await host.ready;
    expect(set).toHaveBeenCalledWith(0.5, 1, 0.1);
    vi.unstubAllGlobals();
  });

  it("tempo and key reach the grains", () => {
    const g = new WebAudioSynthGranular(new AudioContext());
    const post = vi.spyOn(g._worklet, "post");
    g.bpm = 90;
    expect(post.mock.calls.at(-1)[0].params.bpm).toBe(90);
    g.setScale(29, "Pent_Minor"); // F: F Ab Bb C Eb
    expect(post.mock.calls.at(-1)[0].params.scale).toEqual([5, 8, 10, 0, 3]);
  });
});

describe("presets with LFOs", () => {
  const make = () => {
    const g = new WebAudioSynthGranular(new AudioContext());
    const ctrl = document.createElement("wam-synth-granular-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(g, g.ctx, {});
    return ctrl;
  };
  const load = (ctrl, name) => {
    ctrl._presetPanel.select.value = name;
    ctrl._presetPanel.select.dispatchEvent(new Event("change"));
  };
  const targets = (ctrl) => ctrl.mods.list.map((l) => l.target);

  it("every built-in LFO is valid and points at a param that can move", () => {
    const g = new WebAudioSynthGranular(new AudioContext());
    const withMods = WebAudioSynthGranular.PRESET_DATA.presets.filter((p) => p.mods);
    expect(withMods.length).toBeGreaterThan(3);
    for (const p of withMods) {
      for (const m of p.mods) {
        expect(g.canModulate(m.target), `${p.name} ${m.target}`).toBe(true);
        expect(LFO_RATES.some(([id]) => id === m.rate), `${p.name} ${m.rate}`).toBe(true);
        expect(LFO_SHAPES.some(([id]) => id === m.shape), `${p.name} ${m.shape}`).toBe(true);
      }
    }
  });

  it("the next preset replaces them; your own LFOs stay, and win on a shared knob", () => {
    const ctrl = make();
    ctrl.mods.add({ target: "volume" });
    ctrl.mods.add({ target: "position", rate: "1/2" });
    load(ctrl, "Slow_Drift");
    expect(targets(ctrl)).toEqual(["volume", "position", "density", "filterFreq"]);
    expect(ctrl.mods.list[1].rate).toBe("1/2");
    load(ctrl, "Default");
    expect(targets(ctrl)).toEqual(["volume", "position"]);
    ctrl.remove();
  });

  it("undo and redo of a preset load bring its LFOs along", () => {
    const ctrl = make();
    load(ctrl, "Slow_Drift");
    ctrl._presetPanel.undo();
    expect(targets(ctrl)).toEqual([]);
    ctrl._presetPanel.redo();
    expect(targets(ctrl)).toEqual(["position", "density", "filterFreq"]);
    ctrl.remove();
  });

  it("a saved song keeps them, still tied to the preset", () => {
    const a = make();
    load(a, "Pulse_16");
    const state = JSON.parse(JSON.stringify(a.toJSON()));
    const b = make();
    b.fromJSON(state);
    expect(targets(b)).toEqual(targets(a));
    load(b, "Default");
    expect(targets(b)).toEqual([]);
    a.remove();
    b.remove();
  });

  it("saving a preset includes LFOs on the instrument's knobs only", () => {
    const ctrl = make();
    ctrl.mods.add({ target: "position", shape: "triangle", rate: "4 bars", depth: 0.3 });
    ctrl.mods.add({ target: "pan" });
    expect(ctrl.capturePresetMods()).toEqual([{ target: "position", shape: "triangle", rate: "4 bars", depth: 0.3 }]);
    ctrl.remove();
  });

  it("old saves, without the new settings, play free", () => {
    const ctrl = make();
    load(ctrl, "Pulse_16");
    const { grainSync, scatterMode, ...params } = ctrl.toJSON().params;
    expect(grainSync).toBe("1/16");
    ctrl.fromJSON({ params });
    expect([ctrl._instrument.grainSync, ctrl._instrument.scatterMode]).toEqual(["free", "free"]);
    ctrl.remove();
  });

  it("the preset flag survives normalizing", () => {
    const lfos = new TrackLfos();
    lfos.fromJSON([{ target: "x", preset: true }, { target: "y" }]);
    expect(lfos.toJSON().map((l) => l.preset)).toEqual([true, undefined]);
  });
});
