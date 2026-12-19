import { describe, it, expect } from "vitest";
import {
  sliderDefs,
  toNormalized,
  fromNormalized,
  quantize,
  randRange,
  validateParams,
  VOLUME_DEF,
} from "../src/web-audio/global/param-schema.js";
import { randomizeInstrument, mutateInstrument, MUTATE_AMOUNTS } from "../src/web-audio/global/sound-design.js";
import WebAudioSynthAcid, { WebAudioSynthAcidControls } from "../src/web-audio/instruments/synth-acid.js";
import WebAudioSynthPoly, { WebAudioSynthPolyControls } from "../src/web-audio/instruments/synth-poly.js";
import WebAudioSynthMono, { WebAudioSynthMonoControls } from "../src/web-audio/instruments/synth-mono.js";
import WebAudioSynthPad, { WebAudioSynthPadControls } from "../src/web-audio/instruments/synth-pad.js";
import WebAudioPercKick, { WebAudioPercKickControls } from "../src/web-audio/instruments/perc-kick.js";
import WebAudioPercSnare, { WebAudioPercSnareControls } from "../src/web-audio/instruments/perc-snare.js";
import WebAudioPercHihat, { WebAudioPercHihatControls } from "../src/web-audio/instruments/perc-hihat.js";
import WebAudioSynthFM, { WebAudioSynthFMControls } from "../src/web-audio/instruments/synth-fm.js";
import WebAudioSynthModal, { WebAudioSynthModalControls } from "../src/web-audio/instruments/synth-modal.js";
import WebAudioSynthWestCoast, { WebAudioSynthWestCoastControls } from "../src/web-audio/instruments/synth-westcoast.js";
import WebAudioSynthNeuro, { WebAudioSynthNeuroControls } from "../src/web-audio/instruments/synth-neuro.js";
import WebAudioSynthGranular, { WebAudioSynthGranularControls } from "../src/web-audio/instruments/synth-granular.js";
import WebAudioSynth808, { WebAudioSynth808Controls } from "../src/web-audio/instruments/synth-808.js";
import WebAudioSynthBlipFX, { WebAudioSynthBlipFXControls } from "../src/web-audio/instruments/synth-blipfx.js";
import WebAudioSamplePlayer, { WebAudioSamplePlayerControls } from "../src/web-audio/instruments/sample-player.js";
import WebAudioSampleSlicer, { WebAudioSampleSlicerControls } from "../src/web-audio/instruments/sample-slicer.js";
import WebAudioVideoSlicer, { WebAudioVideoSlicerControls } from "../src/web-audio/instruments/video-slicer.js";
import WebAudioLoopPlayer, { WebAudioLoopPlayerControls } from "../src/web-audio/instruments/sample-looper.js";
import WebAudioVocoderFx from "../src/web-audio/fx/fx-vocoder.js";

// Instruments migrated to the schema: [name, Instrument, Controls]. Add each one as it moves over.
const MIGRATED = [
  ["WebAudioSynthAcid", WebAudioSynthAcid, WebAudioSynthAcidControls],
  ["WebAudioSynthPoly", WebAudioSynthPoly, WebAudioSynthPolyControls],
  ["WebAudioSynthMono", WebAudioSynthMono, WebAudioSynthMonoControls],
  ["WebAudioSynthPad", WebAudioSynthPad, WebAudioSynthPadControls],
  ["WebAudioPercKick", WebAudioPercKick, WebAudioPercKickControls],
  ["WebAudioPercSnare", WebAudioPercSnare, WebAudioPercSnareControls],
  ["WebAudioPercHihat", WebAudioPercHihat, WebAudioPercHihatControls],
  ["WebAudioSynthFM", WebAudioSynthFM, WebAudioSynthFMControls],
  ["WebAudioSynthModal", WebAudioSynthModal, WebAudioSynthModalControls],
  ["WebAudioSynthWestCoast", WebAudioSynthWestCoast, WebAudioSynthWestCoastControls],
  ["WebAudioSynthNeuro", WebAudioSynthNeuro, WebAudioSynthNeuroControls],
  ["WebAudioSynthGranular", WebAudioSynthGranular, WebAudioSynthGranularControls],
  ["WebAudioSynth808", WebAudioSynth808, WebAudioSynth808Controls],
  ["WebAudioSynthBlipFX", WebAudioSynthBlipFX, WebAudioSynthBlipFXControls],
  ["WebAudioSamplePlayer", WebAudioSamplePlayer, WebAudioSamplePlayerControls],
  ["WebAudioSampleSlicer", WebAudioSampleSlicer, WebAudioSampleSlicerControls],
  ["WebAudioVideoSlicer", WebAudioVideoSlicer, WebAudioVideoSlicerControls],
  ["WebAudioLoopPlayer", WebAudioLoopPlayer, WebAudioLoopPlayerControls],
  ["WebAudioVocoderFx", WebAudioVocoderFx, customElements.get("wam-vocoder-fx-controls")],
];

describe("param-schema helpers", () => {
  const lin = { param: "x", min: 0, max: 10, step: 0.5 };
  const log = { param: "f", min: 50, max: 5000, step: 1, scale: "log" };
  const zeroLog = { param: "g", min: 0, max: 2, step: 0.01, scale: "log" };

  it("normalizes linear and log params round-trip (including min === 0)", () => {
    expect(toNormalized(lin, 5)).toBe(0.5);
    expect(fromNormalized(lin, 0.5)).toBe(5);
    expect(toNormalized(log, 500)).toBeCloseTo(0.5);
    expect(fromNormalized(log, 0.5)).toBe(500);

    expect(toNormalized(zeroLog, 0)).toBe(0);
    expect(toNormalized(zeroLog, 2)).toBe(1);
    const mid = fromNormalized(zeroLog, 0.5);
    expect(mid).toBeCloseTo(0.25, 2); // ~12.3% of max, well below linear 1.0
    expect(toNormalized(zeroLog, mid)).toBeCloseTo(0.5, 1);
  });

  it("enables log scale on all synth portamento / glide params", () => {
    for (const [Cls, paramName] of [
      [WebAudioSynthAcid, "portamento"],
      [WebAudioSynthMono, "portamento"],
      [WebAudioSynthPoly, "glide"],
      [WebAudioSynthWestCoast, "glide"],
      [WebAudioSynth808, "glide"],
    ]) {
      const def = Cls.PARAMS.find((d) => d.param === paramName);
      expect(def?.scale, `${Cls.name}.${paramName}`).toBe("log");
    }
  });

  it("clamps and quantizes", () => {
    expect(quantize(lin, 3.3)).toBe(3.5);
    expect(quantize(lin, 99)).toBe(10);
    expect(quantize({ min: 0, max: 1, step: 0.1 }, 0.30000000000000004)).toBe(0.3);
    expect(toNormalized(lin, -5)).toBe(0);
  });

  it("randRange uses curated range, falls back to full range, honors rand:false", () => {
    expect(randRange({ ...lin, rand: { min: 2, max: 4 } })).toEqual({ min: 2, max: 4 });
    expect(randRange(lin)).toEqual({ min: 0, max: 10 });
    expect(randRange({ ...lin, rand: false })).toBeNull();
  });

  it("sliderDefs = volume + numeric params only", () => {
    const defs = sliderDefs([lin, { param: "w", type: "enum", options: ["a"] }, { param: "b", type: "bool" }]);
    expect(defs.map((d) => d.param)).toEqual([VOLUME_DEF.param, "x"]);
  });

  it("validateParams flags bad entries and allows min === 0 with log scale", () => {
    const problems = validateParams([
      { param: "a", min: 1, max: 0 },
      { param: "b", min: 0, max: 1, role: "nope" },
      { param: "c", min: 0, max: 1, rand: { min: -1, max: 1 } },
      { param: "d", type: "enum", options: ["x", "y"], rand: { weights: [1] } },
      { param: "e", min: -1, max: 1, scale: "log" },
      { param: "ok", min: 0, max: 2, scale: "log" },
    ]);
    expect(problems).toHaveLength(5);
  });
});

describe.each(MIGRATED)("%s schema", (name, Cls, Controls) => {
  it("Controls SLIDER_DEFS derive from PARAMS", () => {
    expect(Controls.SLIDER_DEFS).toEqual(sliderDefs(Cls.PARAMS));
  });

  it("randomize/mutate stay in rand ranges and never touch rand:false params", () => {
    const inst = new Cls(new AudioContext());
    const fixed = Object.fromEntries(Cls.PARAMS.filter((d) => d.rand === false).map((d) => [d.param, inst[d.param]]));
    for (let i = 0; i < 100; i++) {
      const v = i % 2 ? mutateInstrument(inst, MUTATE_AMOUNTS.wild) : randomizeInstrument(inst);
      for (const def of Cls.PARAMS) {
        if (def.rand === false) {
          expect(v[def.param], def.param).toEqual(fixed[def.param]);
          continue;
        }
        if ((def.type ?? "number") === "number") {
          // constrain() may pull a value tighter, never outside the param's own range.
          expect(v[def.param], def.param).toBeGreaterThanOrEqual(def.min);
          expect(v[def.param], def.param).toBeLessThanOrEqual(def.max);
        } else if (def.type === "enum") {
          expect(def.options, def.param).toContain(v[def.param]);
        }
      }
    }
  });

  it("is valid", () => {
    expect(validateParams(Cls.PARAMS, name)).toEqual([]);
  });

  it("covers every preset key, with values inside each param's range", () => {
    const names = new Set([...Cls.PARAMS.map((d) => d.param), "volume"]);
    for (const [presetName, preset] of Object.entries(Cls.PRESETS ?? {})) {
      for (const [key, value] of Object.entries(preset)) {
        expect(names.has(key), `${presetName}.${key} not in PARAMS`).toBe(true);
        const def = Cls.PARAMS.find((d) => d.param === key);
        if (def && (def.type ?? "number") === "number") {
          expect(value, `${presetName}.${key}`).toBeGreaterThanOrEqual(def.min);
          expect(value, `${presetName}.${key}`).toBeLessThanOrEqual(def.max);
        }
        if (def?.type === "enum") expect(def.options, `${presetName}.${key}`).toContain(value);
      }
    }
  });
});

