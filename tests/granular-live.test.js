// Granular listening to another track: the ring buffer in the worklet, what plays the grains, links, headless playback.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, it, expect, afterEach, vi } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynthGranular from "../src/web-audio/instruments/synth-granular.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";
import { SongPlayer } from "../src/web-audio/global/song-player.js";
import { collectTrackDependencies } from "../src/web-audio/global/stem-exporter.js";

const SR = 48000;
const BLOCK = 128;

/** The processor, listening. `feed(t)` gives the input sample at time t. */
function live(params = {}) {
  let Cls;
  const sandbox = {
    AudioWorkletProcessor: class { constructor() { this.port = { sent: [], postMessage(m) { this.sent.push(m); } }; } },
    registerProcessor: (_n, c) => (Cls = c),
    sampleRate: SR, currentTime: 0, Math, Float32Array, Object, Number,
  };
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, "../src/web-audio/instruments/synth-granular.worklet.js"), "utf8"), sandbox);
  const proc = new Cls();
  const send = (data) => proc.port.onmessage({ data });
  const base = {
    ...WebAudioSynthGranular.PRESETS.Default, position: 0.25, spray: 0, scanSpeed: 0, freeze: true, pitchSpread: 0, shimmer: 0,
    reverseChance: 0, rootMidi: 60, bpm: 120, liveBeats: 4, hold: false, attack: 0.005, ...params,
  };
  send({ type: "params", params: base });
  send({ type: "live", on: true, left: new Float32Array(SR * 12), right: new Float32Array(SR * 12) });
  const { hold: _hold, ...noteParams } = base;
  const drone = (midi = 60) => send({ type: "trigger", drone: true, time: sandbox.currentTime, midi, noteKey: "live", holdSec: null, sustain: true, velocity: 0.85, gainScale: 1, params: noteParams });
  let n = 0;
  const run = (sec, feed) => {
    const out = [];
    for (let b = 0; b < Math.round((sec * SR) / BLOCK); b++) {
      const inp = new Float32Array(BLOCK);
      for (let i = 0; i < BLOCK; i++) inp[i] = feed(n++ / SR);
      const l = new Float32Array(BLOCK);
      proc.process([[inp]], [[l, new Float32Array(BLOCK)]], {});
      out.push(...l);
      sandbox.currentTime = n / SR;
    }
    return out;
  };
  return { proc, send, run, drone, base };
}
const peak = (a) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
const jump = (a) => a.reduce((m, x, i) => (i ? Math.max(m, Math.abs(x - a[i - 1])) : 0), 0);

describe("the live ring buffer", () => {
  it("plays what the source played, Position back in time", () => {
    const { run, drone } = live({ position: 0.5, grainSize: 0.02 }); // half of 1 bar at 120 = 1 s back
    run(3, () => 0.0002); // the source is heard, near silent
    drone();
    const click = run(2, (t) => (t >= 3.5 && t < 3.52 ? 0.8 : 0.0002));
    const loud = click.map((x, i) => [Math.abs(x), i / SR + 3]).filter(([x]) => x > 0.05).map(([, t]) => t);
    expect(Math.min(...loud)).toBeGreaterThan(4.47);
    expect(Math.max(...loud)).toBeLessThan(4.57);
  });

  it("is silent until the source is heard, then starts without waiting for a full window", () => {
    const { run, drone } = live();
    drone();
    expect(peak(run(1, () => 0))).toBe(0);
    expect(peak(run(0.5, (t) => 0.5 * Math.sin(t * 1000)))).toBeGreaterThan(0.05);
  });

  it.each([["unpitched", 60], ["two octaves up", 84], ["an octave down", 48]])("no clicks at Position 0, %s", (_n, midi) => {
    const { run, drone } = live({ position: 0, spray: 0.02, stereoSpread: 0 });
    const tone = (t) => 0.5 * Math.sin(2 * Math.PI * 100 * t);
    run(2, tone);
    drone(midi);
    run(0.1, tone);
    const out = run(2, tone);
    expect(peak(out)).toBeGreaterThan(0.05);
    // the steepest slope a 100 Hz tone can have at this level and pitch, with room for overlap
    const slope = 2 * Math.PI * 100 * 2 ** ((midi - 60) / 12) / SR;
    expect(jump(out)).toBeLessThan(slope * peak(out) * 3 + 0.002);
  });

  it("Hold keeps the moment while the source moves on, and releasing it goes back to live", () => {
    const { proc, send, run, drone, base } = live({ position: 0.1 });
    const tone = (t) => 0.5 * Math.sin(2 * Math.PI * 200 * t);
    run(2.5, tone);
    drone();
    send({ type: "params", params: { ...base, hold: true } });
    run(0.05, tone);
    const at = proc._written;
    const held = run(4, () => 0.0002);
    expect(proc._written).toBe(at);
    expect(peak(held.slice(-SR))).toBeGreaterThan(0.05); // still the tone, seconds later
    send({ type: "params", params: { ...base, hold: false } });
    run(2.5, () => 0.0002);
    expect(peak(run(1, () => 0.0002))).toBeLessThan(0.01);
  });

  it("Hold already on when the song starts: records one full window first", () => {
    const { proc, run } = live({ hold: true });
    run(1, () => 0);
    run(1, () => 0.3);
    expect(proc._held).toBe(false);
    run(1.1, () => 0.3); // a bar is 2 s
    expect(proc._held).toBe(true);
  });

  it("draws the newest audio first, and lets the memory go when it stops listening", () => {
    const { proc, send, run } = live();
    run(1, () => 0.1);
    run(0.25, () => 0.7);
    send({ type: "peaks" });
    const { peaks } = proc.port.sent.at(-1);
    expect(peaks[0]).toBeCloseTo(0.7);
    expect(peaks[40]).toBeCloseTo(0.1);
    expect(peaks[95]).toBe(0);
    send({ type: "live", on: false });
    run(0.6, () => 0);
    expect(proc._ringL).toBe(null);
  });

  it("droneOff lets the steady cloud ring out", () => {
    const { send, run, drone } = live({ release: 0.1 });
    const tone = (t) => 0.5 * Math.sin(2 * Math.PI * 200 * t);
    run(2, tone);
    drone();
    expect(peak(run(1, tone))).toBeGreaterThan(0.05);
    send({ type: "droneOff" });
    run(1, tone);
    expect(peak(run(1, tone))).toBe(0);
  });
});

function setup() {
  const ctx = new AudioContext();
  const mk = (tag, Cls, id) => {
    const inst = new Cls(ctx);
    const ctrl = document.createElement(tag);
    document.body.appendChild(ctrl);
    ctrl.bind(inst, ctx, {});
    ctrl.setSidechainHostId?.(id);
    return { inst, ctrl };
  };
  const lead = mk("wam-synth-mono-controls", WebAudioSynthMono, 1);
  const a = mk("wam-synth-granular-controls", WebAudioSynthGranular, 2);
  const b = mk("wam-synth-granular-controls", WebAudioSynthGranular, 3);
  const bus = new Map([[1, lead, "Lead"], [2, a, "Gran A"], [3, b, "Gran B"]].map(([id, t, label]) => [id, { label, tapNode: t.ctrl.createTap(), ctrl: t.ctrl }]));
  const announce = () => document.dispatchEvent(new CustomEvent("instrument-bus-update", { detail: { bus } }));
  announce();
  const pick = (t, id) => {
    const sel = t.ctrl.querySelector(".wam-gran-source select");
    sel.value = id == null ? "" : String(id);
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const played = [];
  const orig = a.inst.trigger.bind(a.inst);
  a.inst.trigger = (...args) => (played.push(args), orig(...args));
  return { ctx, lead, a, b, bus, announce, pick, played };
}
const slot = { fires: true, index: 0, step: { active: true, note: 60 }, time: 4, dur: 0.1 };

describe("Listen to another track", () => {
  afterEach(() => { document.body.innerHTML = ""; });

  it("plays on the source's notes at the source's pitch; our own pattern stays silent", () => {
    const { lead, a, pick, played } = setup();
    pick(a, 1);
    expect(a.ctrl.hasAttribute("data-live")).toBe(true);
    lead.inst.trigger(67, 0.5, 1, 2);
    expect(played).toHaveLength(1);
    expect(played[0][0]).toBe(a.inst.rootMidi); // unshifted
    expect(played[0].slice(1, 2)).toEqual([0.5]);
    expect(played[0][3]).toBe(2);
    expect(a.ctrl._runStepSlot(slot, {})).toBe(false);
  });

  it("notes don't carry Hold: one scheduled just before you press it can't undo it", () => {
    const { a } = setup();
    const post = vi.spyOn(a.inst._worklet, "post");
    a.inst.trigger(60, 0.2, 0.8, 1);
    expect("hold" in post.mock.calls[0][0].params).toBe(false);
    a.inst.hold = true;
    expect(post.mock.calls.at(-1)[0].params.hold).toBe(true);
  });

  it("My pattern plays our steps instead; Always on holds one cloud until Stop", () => {
    const { lead, a, pick, played } = setup();
    pick(a, 1);
    a.inst.livePlay = "pattern";
    lead.inst.trigger(67, 0.5, 1, 2);
    expect(played).toHaveLength(0);
    expect(a.ctrl._runStepSlot(slot, {})).toBe(true);

    a.inst.livePlay = "always";
    const post = vi.spyOn(a.inst._worklet, "post");
    const drones = () => post.mock.calls.filter(([m]) => m.drone).length;
    a.ctrl._onStepTick(0, 1);
    a.ctrl._onStepTick(1, 1.1);
    expect(drones()).toBe(1);
    a.ctrl.setSceneSilent(true);
    a.ctrl._onStepTick(2, 1.2);
    expect(post.mock.calls.at(-1)[0].type).toBe("droneOff");
    a.ctrl.setSceneSilent(false);
    a.ctrl._onStepTick(3, 1.3);
    expect(drones()).toBe(2);
    a.ctrl.resetSequencer();
    expect(post.mock.calls.at(-1)[0].type).toBe("droneOff");
  });

  it("keeps a muted source running, and lets it go again", () => {
    const { lead, a, pick } = setup();
    pick(a, 1);
    expect(lead.ctrl._channel._holds).toBe(1);
    pick(a, null);
    expect(lead.ctrl._channel._holds).toBe(0);
    expect(a.inst.isLive).toBe(false);
    expect(a.ctrl._runStepSlot(slot, {})).toBe(true);
  });

  it("refuses a loop of Granulars listening to each other", () => {
    const { a, b, pick } = setup();
    pick(a, 3);
    const sel = b.ctrl.querySelector(".wam-gran-source select");
    sel.dispatchEvent(new Event("pointerdown"));
    expect([...sel.options].map((o) => [o.textContent, o.disabled])).toEqual([["Sample", false], ["Lead", false], ["Gran A (listens to this)", true]]);
    b.ctrl.restoreLinks({ liveSourceId: 2 }); // a hand-edited song
    expect(b.inst.isLive).toBe(false);
    expect(a.inst.isLive).toBe(true);
  });

  it("goes back to the sample when the source track is removed", () => {
    const { a, bus, announce, pick } = setup();
    pick(a, 1);
    bus.delete(1);
    announce();
    expect(a.inst.isLive).toBe(false);
    expect("liveSourceId" in a.ctrl.toJSON()).toBe(false);
  });

  it("playground: the link survives a song load into a session with tracks (ids remapped)", async () => {
    await import("../src/app/playground.js");
    const app = document.createElement("playground-app");
    document.body.appendChild(app);
    app._initAudio?.();
    const song = {
      transport: { bpm: 120, root: 29, scale: "Minor" },
      instruments: [
        { id: "mono", instanceId: 40, state: {} },
        { id: "granular", instanceId: 41, state: { liveSourceId: 40, livePlay: "always", liveBeats: 8 } },
      ],
    };
    await app._applyState(song, { save: false, recordUndo: false });
    await app._applyState(song, { save: false, recordUndo: false });
    const [mono, gran] = app._instruments;
    expect(gran.instrument.isLive).toBe(true);
    const saved = gran.ctrl.toJSON();
    expect(saved).toMatchObject({ liveSourceId: mono.instanceId, livePlay: "always", liveBeats: 8 });
  });
});

describe("headless", () => {
  const steps = Array.from({ length: 16 }, (_, i) => ({ active: i % 4 === 0, note: 64, probability: 1, ratchet: 1, conditions: "off" }));
  const song = (extra = {}, srcExtra = {}) => ({
    transport: { bpm: 120, root: 29, scale: "Minor" },
    instruments: [
      { id: "mono", instanceId: 7, state: { patterns: { A: { steps } }, ...srcExtra } },
      { id: "granular", instanceId: 9, state: { patterns: { A: { steps: steps.map((s) => ({ ...s, active: true })) } }, liveSourceId: 7, ...extra } },
    ],
  });
  async function play(extra) {
    const player = new SongPlayer(new AudioContext());
    await player.load(song(extra), { sources: [null, new WebAudioSynthGranular(new AudioContext())] });
    const gran = player.tracks[1];
    const trigger = vi.spyOn(gran.instrument, "trigger");
    const post = vi.spyOn(gran.instrument._worklet, "post");
    for (let i = 0; i < 16; i++) player.tick(i, i * 0.125);
    return { player, gran, trigger, drones: post.mock.calls.filter(([m]) => m.drone).length };
  }

  it("SongPlayer: follow plays 4 source notes, pattern plays 16 of its own, always holds one", async () => {
    const follow = await play();
    expect(follow.gran.instrument.isLive).toBe(true);
    expect(follow.trigger).toHaveBeenCalledTimes(4);
    expect(follow.trigger.mock.calls[0][0]).toBe(60);
    expect((await play({ livePlay: "pattern" })).trigger).toHaveBeenCalledTimes(16);
    const always = await play({ livePlay: "always" });
    expect(always.trigger).toHaveBeenCalledTimes(0);
    expect(always.drones).toBe(1);
  });

  it("a stem of the Granular brings its source along", () => {
    expect([...collectTrackDependencies(song().instruments, 1)].sort()).toEqual([0, 1]);
    expect([...collectTrackDependencies(song().instruments, 0)]).toEqual([0]);
  });
});
