import { describe, it, expect } from "vitest";
import WebAudioFxWidth from "../src/web-audio/fx/fx-width.js";

describe("WebAudioFxWidth (Stereo Width & Mono Bass)", () => {
  it("initializes transparently (unity M/S matrix, 0 Haas, MonoBass off)", () => {
    const ctx = new AudioContext();
    const w = new WebAudioFxWidth(ctx);
    expect(w.width).toBe(1);
    expect(w.haasMs).toBe(0);
    expect(w.monoBass).toBe(0);
    expect(w.monoFreq).toBe(120);
    expect(w.matrixGains).toEqual({ ll: 1, lr: 0, rl: 0, rr: 1 });
  });

  it("computes Mid/Side gain matrix across width = 0 (mono), 1 (normal), 2 (wide)", () => {
    const ctx = new AudioContext();
    const w = new WebAudioFxWidth(ctx);

    w.width = 0;
    expect(w.matrixGains).toEqual({ ll: 0.5, lr: 0.5, rl: 0.5, rr: 0.5 });

    w.width = 2;
    expect(w.matrixGains).toEqual({ ll: 1.5, lr: -0.5, rl: -0.5, rr: 1.5 });

    w.width = 9; // clamped to 2
    expect(w.width).toBe(2);
    w.width = -4; // clamped to 0
    expect(w.width).toBe(0);
  });

  it("clamps Haas delay, MonoBass toggle, and crossover frequency smoothly", () => {
    const ctx = new AudioContext();
    const w = new WebAudioFxWidth(ctx, { haasMs: 30, monoBass: 1, monoFreq: 500 });
    expect(w.haasMs).toBe(18);
    expect(w._haasDelay.delayTime.value).toBeCloseTo(0.018, 5);
    expect(w.monoBass).toBe(1);
    expect(w._fullGain.gain.value).toBe(0);
    expect(w._highGain.gain.value).toBe(1);
    expect(w._lowGain.gain.value).toBe(1);
    expect(w.monoFreq).toBe(300);

    w.monoBass = 0;
    expect(w._fullGain.gain.value).toBe(1);
    expect(w._highGain.gain.value).toBe(0);
    expect(w._lowGain.gain.value).toBe(0);

    w.monoFreq = 20;
    expect(w.monoFreq).toBe(60);
    w.destroy();
  });
});
