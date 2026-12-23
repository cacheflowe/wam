import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Channel, REST_AFTER, holdTap, releaseTap } from "../src/web-audio/global/channel.js";
import { FxChain } from "../src/web-audio/fx/fx-chain.js";
import { SkippedNotes } from "../src/web-audio/global/skipped-notes.js";
import WebAudioSynthPad, { WebAudioSynthPadControls } from "../src/web-audio/instruments/synth-pad.js";
import WebAudioLoopPlayer from "../src/web-audio/instruments/sample-looper.js";
import WebAudioFxCompressor from "../src/web-audio/fx/fx-compressor.js";
import { mountTrack, trackState } from "./helpers/track-harness.js";

/** A context whose clock follows the fake timers. */
function clockCtx() {
  const ctx = new AudioContext();
  const t0 = Date.now();
  Object.defineProperty(ctx, "currentTime", { configurable: true, get: () => (Date.now() - t0) / 1000 });
  return ctx;
}
/** Records what a node is connected to. */
function wires(node) {
  const to = new Set();
  node.connect = (n) => (to.add(n), n);
  node.disconnect = (n) => (n ? to.delete(n) : to.clear());
  return to;
}
const seconds = (s) => vi.advanceTimersByTime(s * 1000 + 50);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("a muted channel rests", () => {
  const make = (tail = 3) => {
    const ch = new Channel(clockCtx());
    const fx = { input: {}, connect() {}, disconnect() {}, tailSeconds: () => tail };
    const input = wires(ch.input);
    const out = wires(fx);
    ch.setFx(fx);
    return { ch, fx, input, out };
  };

  it("after a while: input past the FX, FX unplugged once they've rung out, all back on unmute", () => {
    const { ch, fx, input, out } = make();
    const onRest = (ch.onRest = vi.fn());
    ch.muted = true;
    seconds(REST_AFTER - 1);
    expect(ch.resting).toBe(false);
    seconds(1);
    expect(ch.resting).toBe(true);
    expect([...input]).toEqual([ch.preFader]); // the instrument keeps running, silently
    expect([...out]).toEqual([ch.preFader]); // still ringing out
    seconds(3);
    expect(out.size).toBe(0);
    ch.muted = false;
    expect([...input]).toEqual([fx.input]);
    expect([...out]).toEqual([ch.preFader]);
    expect(onRest.mock.calls).toEqual([[true], [false]]);
  });

  it("unmuting while the FX ring out, quick mutes, and removal leave nothing pending", () => {
    const { ch, fx, input, out } = make();
    ch.muted = true;
    seconds(REST_AFTER + 1);
    ch.muted = false;
    seconds(30);
    expect([...input]).toEqual([fx.input]);
    expect([...out]).toEqual([ch.preFader]);
    for (let i = 0; i < 10; i++) {
      ch.muted = !ch.muted;
      seconds(1);
    }
    expect(ch.resting).toBe(false);
    ch.muted = true;
    ch.destroy();
    seconds(30);
    expect(ch.resting).toBe(false);
  });

  it("rests for another track's solo too, and only wakes when nothing silences it", () => {
    const { ch } = make();
    ch.soloSuppressed = true;
    seconds(REST_AFTER);
    expect(ch.resting).toBe(true);
    ch.muted = true;
    ch.soloSuppressed = false;
    expect(ch.resting).toBe(true);
    ch.muted = false;
    expect(ch.resting).toBe(false);
  });

  it("a sidechain source stays awake while used, and wakes when picked", () => {
    const { ch } = make();
    const tap = ch.createTap();
    ch.muted = true;
    seconds(REST_AFTER);
    expect(ch.resting).toBe(true);
    const comp = new WebAudioFxCompressor(new AudioContext());
    comp.setSidechainSource(tap);
    expect(ch.resting).toBe(false);
    comp.setSidechainSource(tap); // same again
    seconds(REST_AFTER * 3);
    expect(ch.resting).toBe(false);
    comp.destroy();
    seconds(REST_AFTER);
    expect(ch.resting).toBe(true);
    holdTap(tap);
    expect(ch.resting).toBe(false);
    releaseTap(tap);
    holdTap({}); // someone else's node
  });

  it("an FX edit wakes it for a while; step automation doesn't", () => {
    const ctx = clockCtx();
    const fx = new FxChain(ctx, {});
    const ch = new Channel(ctx, { fx });
    ch.muted = true;
    seconds(REST_AFTER);
    fx.scheduleParam("delayMix", 0.4, 0);
    expect(ch.resting).toBe(true);
    fx.set("reverbWet", 0.4);
    expect(ch.resting).toBe(false);
    seconds(REST_AFTER);
    expect(ch.resting).toBe(true);
  });

  it("keeps the FX running for a tempo-synced tremolo (its pulse must not shift)", () => {
    const { ch, fx, input, out } = make();
    fx.keepsTime = true;
    ch.muted = true;
    seconds(REST_AFTER + 10);
    expect(ch.resting).toBe(true);
    expect([...input]).toEqual([fx.input]);
    expect([...out]).toEqual([ch.preFader]);
    ch.muted = false;
    expect([...input]).toEqual([fx.input]);
    const chain = new FxChain(new AudioContext(), { tremoloDepth: 0.5 });
    expect(chain.keepsTime).toBe(false);
    chain.set("tremoloSync", 1);
    expect(chain.keepsTime).toBe(true);
  });

  it("waits for reverb and echoes, and offline renders never rest", () => {
    const fx = new FxChain(new AudioContext(), {});
    expect(fx.tailSeconds()).toBeLessThan(1);
    fx.set("reverbDecay", 6);
    fx.set("reverbWet", 0.5);
    expect(fx.tailSeconds()).toBeGreaterThan(6);
    const offline = clockCtx();
    offline.startRendering = () => {};
    const ch = new Channel(offline);
    ch.muted = true;
    seconds(60);
    expect(ch.resting).toBe(false);
  });
});

describe("notes while resting", () => {
  const mount = () => {
    const spy = vi.spyOn(WebAudioSynthPad.prototype, "trigger").mockImplementation(() => {});
    const t = mountTrack(trackState({ patterns: { A: [0, 4] } }), { Instrument: WebAudioSynthPad, Controls: WebAudioSynthPadControls });
    return { ...t, spy };
  };

  it("are skipped, but followers still hear them; unmuting plays again", () => {
    const { ctrl, inst, spy } = mount();
    Object.defineProperty(ctrl._channel, "resting", { configurable: true, value: true });
    const heard = vi.fn();
    ctrl.addEventListener("wam-note-out", heard);
    inst.trigger([60], 0.5, 0.8, 1);
    expect(spy).not.toHaveBeenCalled();
    expect(heard).toHaveBeenCalledTimes(1);
    Object.defineProperty(ctrl._channel, "resting", { configurable: true, value: false });
    inst.trigger([60], 0.5, 0.8, 2);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("loops and samples aren't skipped", () => {
    const ch = new Channel(new AudioContext());
    Object.defineProperty(ch, "resting", { value: true });
    expect(ch.skipsNotes(new WebAudioLoopPlayer(new AudioContext()))).toBe(false);
    expect(ch.skipsNotes({ constructor: WebAudioSynthPad })).toBe(true);
  });

  it("resume: held notes restart for the time left, notes just ahead play as planned, the rest wait", () => {
    const held = { constructor: { TRIGGER_ARGS: { trigger: ["notes", "duration", "velocity", "time"] }, PARAMS: [{ param: "sus", role: "sustain" }] }, sus: 0.8 };
    const run = (inst) => {
      const s = new SkippedNotes(inst);
      const play = vi.fn();
      s.add("trigger", [40, 0.1, 1, 1], 0.9, play); // over
      s.add("trigger", [[60, 64], 8, 0.7, 2], 1.9, play); // held until 10
      s.add("trigger", [62, 0.1, 1, 5.05], 4.95, play); // scheduled, not started
      s.resume(5);
      s.resume(5); // once
      return play.mock.calls.map(([a]) => a);
    };
    expect(run(held)).toEqual([[[60, 64], 5, 0.7, 5], [62, 0.1, 1, 5.05]]);
    expect(run({ ...held, sus: 0 })).toEqual([[62, 0.1, 1, 5.05]]); // a pluck
  });
});
