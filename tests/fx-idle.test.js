import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FxChain } from "../src/web-audio/fx/fx-chain.js";

/** Context whose nodes record what they're connected to (whole-node links only). */
function graphContext() {
  const ctx = new AudioContext();
  for (const make of Object.getOwnPropertyNames(AudioContext.prototype).filter((k) => /^create(?!Buffer$)/.test(k))) {
    const orig = ctx[make].bind(ctx);
    ctx[make] = (...args) => {
      const node = orig(...args);
      node.links = new Set();
      node.connect = (to) => (node.links.add(to), to);
      node.disconnect = (to) => void (to ? node.links.delete(to) : node.links.clear());
      return node;
    };
  }
  return ctx;
}
const wetPaths = (fx) => ({
  wahWet: [fx.wah._wetGain, fx.wah._out],
  driveMix: [fx.saturator._wetGain, fx.saturator._out],
  punchMix: [fx.punch._wetGain, fx.punch._out],
  phaserWet: [fx.phaser._wetGain, fx.phaser._out],
  delayMix: [fx.delay._panL, fx.delay._out],
  chorusWet: [fx.chorus._wetBus, fx.chorus._out],
  reverbWet: [fx.reverb._lp, fx.reverb._out],
  limiterEnabled: [fx.limiter._ceiling, fx.limiter.output],
});

describe("switched-off effects are unplugged from the output", () => {
  let ctx, fx;
  /** Let audio time and timers run together. */
  const run = (seconds) => {
    for (let t = 0; t < seconds; t += 0.05) {
      ctx.currentTime += 0.05;
      vi.advanceTimersByTime(50);
    }
  };
  beforeEach(() => {
    vi.useFakeTimers();
    ctx = graphContext();
    fx = new FxChain(ctx, { bpm: 120 });
  });
  afterEach(() => {
    fx.destroy();
    vi.useRealTimers();
  });

  it("starts unplugged, plugs in when switched on, and unplugs after its tail", () => {
    for (const [param, [from, to]] of Object.entries(wetPaths(fx))) {
      expect(from.links.has(to), `${param} at start`).toBe(false);
      fx.set(param, 1);
      expect(from.links.has(to), `${param} on`).toBe(true);
      fx.set(param, 0);
      run(20);
      expect(from.links.has(to), `${param} off`).toBe(false);
    }
    expect(fx.width._merger.links.size).toBe(0);
    fx.set("widthAmount", 1.5);
    expect(fx.width._merger.links.size).toBe(1);
  });

  it("lets reverb and echoes ring out first, and keeps the path if it's switched on again", () => {
    const { reverbWet, delayMix } = wetPaths(fx);
    const plugged = ([from, to]) => from.links.has(to);
    fx.fromJSON({ reverbWet: 0.5, reverbDecay: 3, delayMix: 0.5, delayFeedback: 0.5, delayInterval: 1 });
    fx.set("reverbWet", 0);
    fx.set("delayMix", 0);
    run(2.5);
    expect([plugged(reverbWet), plugged(delayMix)]).toEqual([true, true]);
    run(1);
    expect([plugged(reverbWet), plugged(delayMix)]).toEqual([false, true]); // 0.5 s echoes, 14 repeats to -80 dB
    fx.set("delayMix", 0.4);
    run(20);
    expect(plugged(delayMix)).toBe(true);
  });

  it("a step lock plugs the effect in before it's due", () => {
    fx.scheduleParam("phaserWet", 0.6, 1);
    const [from, to] = wetPaths(fx).phaserWet;
    expect(from.links.has(to)).toBe(true);
  });

  it("sets params directly while unplugged (Chrome skips ramps there), smoothly while playing", () => {
    const { gain } = fx.saturator._preGain;
    const ramp = vi.spyOn(gain, "setTargetAtTime");
    fx.set("driveAmount", 0.9);
    fx.scheduleParam("driveAmount", 0.5, 1);
    expect(ramp).not.toHaveBeenCalled();
    expect(gain.value).toBeCloseTo(2.5);
    fx.set("driveMix", 0.5);
    fx.set("driveAmount", 0.9);
    expect(ramp).toHaveBeenCalledTimes(1);
  });

  it("saves params from stored values, not from nodes that may be unplugged", () => {
    fx.fromJSON({ reverbPreDelay: 30, reverbHpFreq: 200, reverbLpFreq: 3000, chorusFeedback: 0.4 });
    for (const p of [fx.reverb._preDelay.delayTime, fx.reverb._hp.frequency, fx.reverb._lp.frequency, fx.chorus._feedbackGain.gain]) p.value = 0;
    expect(fx.toJSON()).toMatchObject({ reverbPreDelay: 30, reverbHpFreq: 200, reverbLpFreq: 3000, chorusFeedback: 0.4 });
  });

  it("allocates zero StageBypass wrappers until a stage is bypassed, then unplugs it at both ends", () => {
    expect(fx._stageSlots.every((s) => s.bp === null)).toBe(true);

    fx.fromJSON({ eqLowGain: 4, wahWet: 0.5, reverbWet: 0.4 });
    fx.setStageBypassed("eq", true);
    fx.setStageBypassed("wah", true);
    fx.setStageBypassed("reverb", true);

    const eqSlot = fx._stageSlotById.get("eq");
    const wahSlot = fx._stageSlotById.get("wah");
    const revSlot = fx._stageSlotById.get("reverb");
    expect(eqSlot.bp).toBeTruthy();
    expect(wahSlot.bp).toBeTruthy();
    expect(revSlot.bp).toBeTruthy();

    run(0.2);
    for (const slot of [eqSlot, wahSlot, revSlot]) {
      expect(slot.bpIn.links.has(slot.stage.input), `${slot.id} input unplugged`).toBe(false);
      expect(slot.bp._wet.links.has(slot.bpOut), `${slot.id} output unplugged`).toBe(false);
      expect(slot.bp.pathConnected, `${slot.id} pathConnected`).toBe(false);
    }

    // Re-enabling reconnects the stage at both ends
    fx.setStageBypassed("eq", false);
    fx.setStageBypassed("wah", false);
    fx.setStageBypassed("reverb", false);
    for (const slot of [eqSlot, wahSlot, revSlot]) {
      expect(slot.bpIn.links.has(slot.stage.input), `${slot.id} input reconnected`).toBe(true);
      expect(slot.bp._wet.links.has(slot.bpOut), `${slot.id} output reconnected`).toBe(true);
      expect(slot.bp.pathConnected, `${slot.id} pathConnected`).toBe(true);
    }
  });
});
