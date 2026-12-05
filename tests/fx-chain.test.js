import { describe, it, expect, vi } from "vitest";
import { FxChain } from "../src/web-audio/fx/fx-chain.js";
import "../src/web-audio/fx/fx-unit.js";

const SAMPLE_FX = {
  eqLowGain: 3.5, eqLowFreq: 140, eqMidGain: -4.5, eqMidFreq: 1200, eqMidQ: 1.8, eqHighGain: 2.5, eqHighFreq: 7500,
  wahWet: 0.45, wahBaseFreq: 420, wahSensitivity: 0.7, wahQ: 8, wahLfo: 0.25, wahRate: 2.2,
  phaserWet: 0.35, phaserRate: 0.8, phaserDepth: 0.65, phaserFeedback: 0.55, phaserCenter: 1100, phaserSpread: 0.8,
  tremoloDepth: 0.5, tremoloRate: 6, tremoloSync: 1, tremoloDiv: 2, tremoloShape: 2, tremoloSpread: 0.75,
  reverbWet: 0.3, reverbDecay: 4, reverbPreDelay: 20, reverbHpFreq: 120, reverbLpFreq: 6000, reverbDamping: 0.4, reverbWidth: 0.8,
  delayInterval: 0.5, delayFeedback: 0.5, delayMix: 0.25, delayFilterSweep: -0.3, delayModulation: 0.2, delayPingPong: 1,
  chorusVoices: 4, chorusRate: 1.5, chorusDepth: 0.6, chorusDelay: 12, chorusFeedback: 0.1, chorusWet: 0.4, chorusSpread: 0.7, chorusShape: 1,
  filterSweep: 0.2, filterQ: 2,
  punchMix: 0.4, punchThreshold: -20, punchRatio: 6, punchAttack: 12, punchRelease: 150, punchMakeup: 6,
  driveMix: 0.4, driveAmount: 0.6, driveTone: 5500, driveMode: 1,
  widthAmount: 1.5, widthHaas: 6, widthMonoBass: 1, widthMonoFreq: 140,
  compAmount: 0.5, compAttack: 20, compRelease: 300, compSync: 1, compReleaseBeats: 2, compThreshold: 0.3,
};

describe("FxChain (headless)", () => {
  it("round-trips every param through set()/toJSON()", () => {
    const fx = new FxChain(new AudioContext());
    fx.fromJSON(SAMPLE_FX);
    const out = fx.toJSON();
    for (const [k, v] of Object.entries(SAMPLE_FX)) expect(out[k], k).toBeCloseTo(v, 5);
  });

  it("constructor options seed the params; defaults otherwise", () => {
    const fx = new FxChain(new AudioContext(), { bpm: 128, reverbWet: 0.15, delayInterval: 0.75 });
    expect(fx.toJSON()).toMatchObject({ reverbWet: 0.15, delayInterval: 0.75, delayMix: 0, filterQ: 0.7, compReleaseBeats: 3 });
    expect(fx.bpm).toBe(128);
  });

  it("tempo-synced compressor release follows bpm", () => {
    const fx = new FxChain(new AudioContext(), { bpm: 120, compSync: 1, compReleaseBeats: 2 }); // 1/4 = 1 beat
    expect(fx.compressor.release).toBeCloseTo(0.5);
    fx.bpm = 60;
    expect(fx.compressor.release).toBeCloseTo(1);
    fx.set("compSync", 0);
    expect(fx.compressor.release).toBeCloseTo(0.2); // free release (200 ms default)
  });

  it("normalizes legacy saves (including string chorusShape & tremoloShape)", () => {
    const { params, legacy } = FxChain.normalize({
      chorusShape: "triangle",
      tremoloShape: "square",
      lpFreq: 3000,
      delayFilterFreq: 900,
      compSourceId: "x",
    });
    expect(params).toEqual({ chorusShape: 1, tremoloShape: 2 });
    expect(legacy).toEqual({ lpFreq: 3000, delayFilterFreq: 900 });
  });

  it("clamps EQ gains/frequencies and keeps transparent 0 dB defaults", () => {
    const fx = new FxChain(new AudioContext());
    expect(fx.eq.lowGain).toBe(0);
    expect(fx.eq.midGain).toBe(0);
    expect(fx.eq.highGain).toBe(0);

    fx.set("eqLowGain", 40);
    fx.set("eqMidGain", -40);
    expect(fx.eq.lowGain).toBe(15);
    expect(fx.eq.midGain).toBe(-15);
  });

  it("supports Ping-Pong delay panning and click-free BPM/interval updates", () => {
    const fx = new FxChain(new AudioContext(), { bpm: 120, delayInterval: 0.5, delayMix: 0.4 });
    expect(fx.delay.pingPong).toBe(0);
    expect(fx.delay._panL.pan.value).toBe(0);
    expect(fx.delay._panR.pan.value).toBe(0);

    fx.set("delayPingPong", 1);
    expect(fx.delay.pingPong).toBe(1);
    expect(fx.delay._panL.pan.value).toBe(-1);
    expect(fx.delay._panR.pan.value).toBe(1);

    const spyL = vi.spyOn(fx.delay._delay.delayTime, "setTargetAtTime");
    const spyR = vi.spyOn(fx.delay._delayR.delayTime, "setTargetAtTime");
    fx.bpm = 60;
    expect(spyL).toHaveBeenCalledWith(0.5, 0, 0.02);
    expect(spyR).toHaveBeenCalledWith(0.5, 0, 0.02);
    expect(fx.delay.delayTime).toBeCloseTo(0.5, 4);
  });

  it("clamps phaser feedback <= 0.85, syncs tremolo LFO to BPM, and tears down oscillators in destroy()", () => {
    const fx = new FxChain(new AudioContext(), { bpm: 120, tremoloSync: 1, tremoloDiv: 2 }); // 1/4 = 1 beat -> 2 Hz
    expect(fx.tremolo._lfo.frequency.value).toBeCloseTo(2, 4);
    fx.bpm = 60;
    expect(fx.tremolo._lfo.frequency.value).toBeCloseTo(1, 4);

    fx.set("phaserFeedback", 0.99);
    expect(fx.phaser.feedback).toBeCloseTo(0.85, 5);

    expect(fx.wah.wet).toBe(0);
    fx.set("wahWet", 0.6);
    expect(fx.wah._wetConnected).toBe(true);

    const stopPhaser = vi.spyOn(fx.phaser._lfo, "stop");
    const stopTremolo = vi.spyOn(fx.tremolo._lfo, "stop");
    const stopWah = vi.spyOn(fx.wah._lfo, "stop");
    const stopDelay = vi.spyOn(fx.delay._lfo, "stop");
    fx.destroy();
    expect(stopPhaser).toHaveBeenCalledTimes(1);
    expect(stopTremolo).toHaveBeenCalledTimes(1);
    expect(stopWah).toHaveBeenCalledTimes(1);
    expect(stopDelay).toHaveBeenCalledTimes(1);
  });
});

describe("<wam-fx-unit> is the UI for an FxChain", () => {
  const mount = (opts = {}) => {
    const el = document.createElement("wam-fx-unit");
    document.body.appendChild(el);
    el.init(new AudioContext(), { bpm: 120, ...opts });
    return el;
  };

  it("fromJSON moves the knobs AND the chain; toJSON reports the chain (+ sidechain source)", () => {
    const el = mount();
    el.fromJSON(SAMPLE_FX);
    const out = el.toJSON();
    for (const [k, v] of Object.entries(SAMPLE_FX)) expect(out[k], k).toBeCloseTo(v, 5);
    expect(out).toHaveProperty("compSourceId");
    expect(Number(el.querySelector('wam-knob[param="reverbWet"]').value)).toBeCloseTo(0.3);
  });

  it("knob input drives the chain", () => {
    const el = mount();
    const knob = el.querySelector('wam-knob[param="delayMix"]');
    knob.dispatchEvent(new CustomEvent("knob-input", { bubbles: true, detail: { param: "delayMix", value: 0.6 } }));
    expect(el.chain.toJSON().delayMix).toBeCloseTo(0.6);
  });

  it("legacy chorusShape string restores through the UI and Ping Pong toggle clicks cleanly", () => {
    const el = mount();
    el.fromJSON({ chorusShape: "triangle", delayPingPong: 1 });
    expect(el.toJSON().chorusShape).toBe(1);
    const ppBtn = el.querySelector('button[param="delayPingPong"]');
    expect(ppBtn).toBeTruthy();
    expect(ppBtn.hasAttribute("data-active")).toBe(true);
    expect(ppBtn.textContent).toBe("On");

    ppBtn.click();
    expect(ppBtn.hasAttribute("data-active")).toBe(false);
    expect(ppBtn.textContent).toBe("Off");
    expect(el.toJSON().delayPingPong).toBe(0);
  });
});
