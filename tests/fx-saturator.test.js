import { describe, it, expect } from "vitest";
import WebAudioFxSaturator from "../src/web-audio/fx/fx-saturator.js";

describe("WebAudioFxSaturator", () => {
  it("builds finite curves for all three modes", () => {
    const sat = new WebAudioFxSaturator(new AudioContext(), { amount: 0.6 });
    for (let mode = 0; mode < 3; mode++) {
      sat.mode = mode;
      sat._rebuildCurve();
      const curve = sat._shaper.curve;
      expect(curve.length).toBe(1024);
      for (let i = 0; i < curve.length; i++) {
        expect(Number.isFinite(curve[i])).toBe(true);
        expect(Math.abs(curve[i])).toBeLessThanOrEqual(1);
      }
    }
  });

  it("disconnects the wet path when wet is 0 (lazy connect)", () => {
    const sat = new WebAudioFxSaturator(new AudioContext(), { wet: 0 });
    expect(sat._wetConnected).toBe(false);
    sat.wet = 0.5;
    expect(sat._wetConnected).toBe(true);
    sat.wet = 0;
    expect(sat._wetConnected).toBe(false);
  });

  it("auto-compensates pre-drive with 1/sqrt(preGain)", () => {
    const sat = new WebAudioFxSaturator(new AudioContext(), { amount: 0.5, wet: 0 });
    const preGain = 1 + 0.5 * 3;
    expect(sat._preGain.gain.value).toBeCloseTo(preGain);
    expect(sat._compGain.gain.value).toBeCloseTo(1 / Math.sqrt(preGain));
  });
});
