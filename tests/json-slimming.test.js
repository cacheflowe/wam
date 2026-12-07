import { describe, it, expect, afterEach } from "vitest";
import "../src/web-audio/instruments/registry.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import { compactStep, expandStep } from "../src/web-audio/global/pattern-track.js";
import { FX_DEFAULTS, FxChain } from "../src/web-audio/fx/fx-chain.js";

describe("Backwards-compatible song JSON slimming (sparse steps & FX)", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("compactStep strips default step fields while preserving sparse locks, lengths, and overrides", () => {
    expect(compactStep({
      active: false,
      note: 36,
      accent: false,
      probability: 1,
      ratchet: 1,
      conditions: "off",
      length: 1,
    })).toEqual({ active: false, note: 36 });

    const rich = {
      active: true,
      note: 48,
      accent: true,
      probability: 0.5,
      ratchet: 3,
      conditions: "2:4",
      length: 4,
      locks: { cutoff: 1200, "fx:delayMix": 0.4 },
    };
    const compacted = compactStep(rich);
    expect(compacted).toEqual(rich);
    expect(expandStep(compactStep({ active: true, note: 36 }))).toEqual({
      active: true,
      note: 36,
      accent: false,
      probability: 1,
      ratchet: 1,
      conditions: "off",
    });
  });

  it("FxChain.toJSON() is sparse by default and fromJSON({}) resets modified stages without waking idle ones", () => {
    const ctx = new AudioContext();
    const fx = new FxChain(ctx);
    expect(fx.toJSON()).toEqual({});
    expect(Object.keys(fx.toFullJSON())).toEqual(Object.keys(FX_DEFAULTS));

    fx.set("delayMix", 0.35);
    expect(fx.toJSON()).toEqual({ delayMix: 0.35 });

    fx.fromJSON({});
    expect(fx.toJSON()).toEqual({});
    expect(fx.delay.wet).toBe(0);
    // Idle heavy FX stages were never allocated during sparse reset
    expect(fx.reverb._convolver.buffer).toBeNull();
    expect(fx.chorus._voices).toHaveLength(0);
  });

  it("<wam-fx-unit> omits default values in toJSON() and resets prior tweaked knobs when loading sparse FX", () => {
    const ctx = new AudioContext();
    const el = document.createElement("wam-fx-unit");
    document.body.appendChild(el);
    el.init(ctx, { bpm: 120 });

    expect(el.toJSON()).toEqual({});
    el.fromJSON({ reverbWet: 0.25, delayMix: 0.4 });
    expect(el.toJSON()).toEqual({ reverbWet: 0.25, delayMix: 0.4 });

    // Loading a sparse JSON with only driveMix resets reverbWet & delayMix back to 0 without waking unused stages
    el.fromJSON({ driveMix: 0.3 });
    expect(el.toJSON()).toEqual({ driveMix: 0.3 });
    expect(el.chain.reverb.wet).toBe(0);
    expect(el.chain.delay.wet).toBe(0);
    expect(el.chain.chorus._voices).toHaveLength(0);
  });

  it("serializes slimmed steps/FX/bindings in Controls JSON while still loading legacy verbose songs identically", () => {
    const ctx = new AudioContext();
    const synth = new WebAudioSynthAcid(ctx);
    const ctrl = document.createElement("wam-synth-acid-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(synth, ctx, {});

    // Fresh track saves 1 sparse pattern A, empty sparse fx {}, and omits empty MIDI bindings
    ctrl._jamBinding = null;
    const saved = ctrl.toJSON();
    expect(Object.keys(saved.patterns)).toEqual(["A"]);
    expect(saved.fx).toEqual({});
    expect("jamBinding" in saved).toBe(false);
    expect("midiParamBindings" in saved).toBe(false);
    for (const s of saved.patterns.A.steps) {
      expect("accent" in s && s.accent === false).toBe(false);
      expect("probability" in s && s.probability === 1).toBe(false);
      expect("ratchet" in s && s.ratchet === 1).toBe(false);
      expect("conditions" in s && s.conditions === "off").toBe(false);
    }

    // Legacy verbose state with A-D patterns, full FX defaults, and verbose steps loads cleanly
    const legacy = {
      params: saved.params,
      fx: { ...FX_DEFAULTS, reverbWet: 0.22 },
      patterns: {
        A: {
          steps: Array.from({ length: 16 }, (_, i) => ({
            active: i === 0,
            note: 40,
            accent: i === 0,
            probability: 1,
            ratchet: 1,
            conditions: "off",
          })),
        },
        B: { steps: Array.from({ length: 16 }, () => ({ active: false, note: 36, accent: false, probability: 1, ratchet: 1, conditions: "off" })) },
        C: { steps: Array.from({ length: 16 }, () => ({ active: false, note: 36, accent: false, probability: 1, ratchet: 1, conditions: "off" })) },
        D: { steps: Array.from({ length: 16 }, () => ({ active: false, note: 36, accent: false, probability: 1, ratchet: 1, conditions: "off" })) },
      },
      chain: [0],
    };

    ctrl.fromJSON(legacy);
    expect(ctrl._seqPanel.patternNames).toEqual(["A", "B", "C", "D"]);
    expect(ctrl._seqPanel.patterns.A.steps[0]).toMatchObject({ active: true, note: 40, accent: true });
    expect(ctrl.toJSON().fx).toEqual({ reverbWet: 0.22 });
  });
});
