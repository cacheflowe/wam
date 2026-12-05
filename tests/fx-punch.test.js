import { describe, it, expect } from "vitest";
import WebAudioFxPunch from "../src/web-audio/fx/fx-punch.js";
import { FxChain } from "../src/web-audio/fx/fx-chain.js";

describe("WebAudioFxPunch", () => {
  it("defaults to transparent: mix 0, dry gain 1, no wet connection", () => {
    const punch = new WebAudioFxPunch(new AudioContext());
    expect(punch.mix).toBe(0);
    expect(punch._dry.gain.value).toBeCloseTo(1, 5);
    expect(punch._wetConnected).toBe(false);
  });

  it("clamps threshold to [-48, 0] and ratio to [1, 20]", () => {
    const punch = new WebAudioFxPunch(new AudioContext());
    punch.threshold = -100;
    expect(punch.threshold).toBe(-48);
    punch.threshold = 5;
    expect(punch.threshold).toBe(0);
    punch.ratio = 0.5;
    expect(punch.ratio).toBe(1);
    punch.ratio = 50;
    expect(punch.ratio).toBe(20);
  });

  it("converts makeup dB to linear gain", () => {
    const punch = new WebAudioFxPunch(new AudioContext());
    punch.makeup = 6;
    const expected = Math.pow(10, 6 / 20);
    expect(punch._makeup.gain.value).toBeCloseTo(expected, 2);
    punch.makeup = 18;
    expect(punch.makeup).toBe(18);
    punch.makeup = 25;
    expect(punch.makeup).toBe(18);
  });

  it("clamps attack/release to [0.001, 0.1] s and [0.02, 0.6] s", () => {
    const punch = new WebAudioFxPunch(new AudioContext());
    punch.attack = 0.001;
    expect(punch.attack).toBeCloseTo(0.001, 5);
    punch.attack = 1;
    expect(punch.attack).toBeCloseTo(0.1, 5);
    punch.release = 0.001;
    expect(punch.release).toBeCloseTo(0.02, 5);
    punch.release = 2;
    expect(punch.release).toBeCloseTo(0.6, 5);
  });

  it("lazy-connects the compressor only when mix > 0", () => {
    const punch = new WebAudioFxPunch(new AudioContext());
    expect(punch._wetConnected).toBe(false);
    punch.mix = 0.5;
    expect(punch._wetConnected).toBe(true);
    punch.mix = 0;
    expect(punch._wetConnected).toBe(false);
  });
});

describe("FxChain punch round-trip", () => {
  it("round-trips punch* params through set()/toJSON()", () => {
    const chain = new FxChain(new AudioContext());
    chain.fromJSON({ punchMix: 0.5, punchThreshold: -20, punchRatio: 8, punchAttack: 25, punchRelease: 300, punchMakeup: 6 });
    const out = chain.toJSON();
    expect(out.punchMix).toBeCloseTo(0.5, 5);
    expect(out.punchThreshold).toBeCloseTo(-20, 5);
    expect(out.punchRatio).toBeCloseTo(8, 5);
    expect(out.punchAttack).toBeCloseTo(25, 0);
    expect(out.punchRelease).toBeCloseTo(300, 0);
    expect(out.punchMakeup).toBeCloseTo(6, 5);
  });
});
