import { describe, it, expect, vi } from "vitest";
import { disconnectOnEnded, disconnectWhenAllEnded } from "../src/web-audio/global/dsp/voice-cleanup.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";

const fakeSource = () => {
  const listeners = [];
  return {
    addEventListener: (type, fn) => type === "ended" && listeners.push(fn),
    end: () => listeners.forEach((fn) => fn()),
  };
};
const fakeNode = () => ({ disconnect: vi.fn() });

describe("voice cleanup (disconnect finished fire-and-forget voices)", () => {
  it("disconnects the voice tail when its source ends, not before", () => {
    const src = fakeSource();
    const amp = fakeNode();
    disconnectOnEnded(src, amp, null);
    expect(amp.disconnect).not.toHaveBeenCalled();
    src.end();
    expect(amp.disconnect).toHaveBeenCalledTimes(1);
  });

  it("falls back to onended (keeping an existing handler) for sources without addEventListener", () => {
    const prev = vi.fn();
    const src = { onended: prev };
    const amp = fakeNode();
    disconnectOnEnded(src, amp);
    src.onended();
    expect(prev).toHaveBeenCalled();
    expect(amp.disconnect).toHaveBeenCalled();
  });

  it("waits for every source with disconnectWhenAllEnded", () => {
    const a = fakeSource();
    const b = fakeSource();
    const amp = fakeNode();
    disconnectWhenAllEnded([a, b], amp);
    a.end();
    expect(amp.disconnect).not.toHaveBeenCalled();
    b.end();
    expect(amp.disconnect).toHaveBeenCalledTimes(1);
  });

  it("Mono synth unhooks each note's amp from the instrument output when the note ends", () => {
    const ctx = new AudioContext();
    const oscs = [];
    const create = ctx.createOscillator.bind(ctx);
    ctx.createOscillator = () => {
      const o = create();
      const ended = [];
      o.addEventListener = (type, fn) => type === "ended" && ended.push(fn);
      o.end = () => ended.forEach((fn) => fn());
      oscs.push(o);
      return o;
    };
    const gains = [];
    const createGain = ctx.createGain.bind(ctx);
    ctx.createGain = () => {
      const g = createGain();
      g.disconnect = vi.fn();
      gains.push(g);
      return g;
    };
    const mono = new WebAudioSynthMono(ctx);
    gains.length = 0;
    oscs.length = 0;
    mono.trigger(36, 0.1, 1, 0.5);
    const amp = gains.find((g) => g.disconnect && gains.indexOf(g) === 1); // mixer, then amp
    expect(amp.disconnect).not.toHaveBeenCalled();
    oscs[0].end();
    expect(amp.disconnect).toHaveBeenCalled();
  });
});
