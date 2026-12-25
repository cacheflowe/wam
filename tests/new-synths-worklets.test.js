import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

import WebAudioSynthFM, { WebAudioSynthFMControls } from "../src/web-audio/instruments/synth-fm.js";
import WebAudioSynthModal from "../src/web-audio/instruments/synth-modal.js";
import WebAudioSynthWestCoast from "../src/web-audio/instruments/synth-westcoast.js";
import WebAudioSynthNeuro from "../src/web-audio/instruments/synth-neuro.js";
import WebAudioSynthGranular from "../src/web-audio/instruments/synth-granular.js";
import WebAudioSynthMono from "../src/web-audio/instruments/synth-mono.js";
import WebAudioSynthPoly from "../src/web-audio/instruments/synth-poly.js";
import WebAudioSynthPad from "../src/web-audio/instruments/synth-pad.js";
import WebAudioSynthAcid from "../src/web-audio/instruments/synth-acid.js";
import WebAudioSynth808 from "../src/web-audio/instruments/synth-808.js";
import { instrumentDef } from "../src/web-audio/instruments/registry.js";
import { SongPlayer } from "../src/web-audio/global/song-player.js";

const SR = 44100;
const BLOCK = 128;

/**
 * Load an AudioWorkletProcessor script in an isolated VM context with
 * `AudioWorkletProcessor`, `registerProcessor`, `sampleRate`, and `currentTime`.
 */
function loadProcessor(relPath, processorName) {
  const fullPath = path.resolve(__dirname, "../src/web-audio/instruments", relPath);
  const code = fs.readFileSync(fullPath, "utf8");
  const registry = new Map();

  class FakeAudioWorkletProcessor {
    constructor() {
      this.port = {
        onmessage: null,
        postMessage() {},
      };
    }
  }

  const sandbox = {
    AudioWorkletProcessor: FakeAudioWorkletProcessor,
    registerProcessor: (name, cls) => registry.set(name, cls),
    sampleRate: SR,
    currentTime: 0,
    Math,
    Float32Array,
    Float64Array,
    Uint8Array,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Map,
    Set,
  };

  vm.runInNewContext(code, sandbox, { filename: fullPath });
  const Cls = registry.get(processorName);
  expect(Cls, `processor ${processorName} registered`).toBeTypeOf("function");

  const proc = new Cls();
  const renderBlocks = (numBlocks) => {
    const L = new Float32Array(numBlocks * BLOCK);
    const R = new Float32Array(numBlocks * BLOCK);
    let maxPeak = 0;
    let sumSq = 0;
    let lastAlive = true;

    for (let b = 0; b < numBlocks; b++) {
      const outL = new Float32Array(BLOCK);
      const outR = new Float32Array(BLOCK);
      lastAlive = proc.process([], [[outL, outR]], {});
      for (let i = 0; i < BLOCK; i++) {
        const l = outL[i];
        const r = outR[i];
        expect(Number.isFinite(l), `finite L sample at block ${b}`).toBe(true);
        expect(Number.isFinite(r), `finite R sample at block ${b}`).toBe(true);
        const abs = Math.max(Math.abs(l), Math.abs(r));
        if (abs > maxPeak) maxPeak = abs;
        sumSq += 0.5 * (l * l + r * r);
        L[b * BLOCK + i] = l;
        R[b * BLOCK + i] = r;
      }
      sandbox.currentTime += BLOCK / SR;
    }

    const tailStart = Math.max(0, L.length - BLOCK * 4);
    let tailPeak = 0;
    for (let i = tailStart; i < L.length; i++) {
      tailPeak = Math.max(tailPeak, Math.abs(L[i]), Math.abs(R[i]));
    }

    return {
      L,
      R,
      peak: maxPeak,
      rms: Math.sqrt(sumSq / Math.max(1, L.length)),
      tailPeak,
      alive: lastAlive,
      get time() {
        return sandbox.currentTime;
      },
    };
  };

  const send = (data) => proc.port.onmessage?.({ data });

  return { proc, send, renderBlocks, sandbox };
}

describe("AudioWorklet DSP processors", () => {
  describe("wam-synth-fm", () => {
    for (const algorithm of ["2op", "stack", "tine", "dual"]) {
      it(`renders finite, bounded audio and decays cleanly (${algorithm})`, () => {
        const { send, renderBlocks } = loadProcessor("synth-fm.worklet.js", "wam-synth-fm");
        send({
          type: "trigger",
          time: 0,
          midi: 60,
          holdSec: 0.12,
          velocity: 0.9,
          gainScale: 1,
          pan: 0,
          detune: 0,
          params: {
            algorithm,
            carrierRatio: 1,
            carrierWaveform: "sine",
            ratioMode: "harmonic",
            modRatio: 2,
            modFine: 0.005,
            modIndex: 3.2,
            modWaveform: "halfSine",
            op3Ratio: 7,
            op3Index: 2.5,
            op3Decay: 0.08,
            feedback: 28,
            subLevel: 0.2,
            modAttack: 0.002,
            modDecay: 0.12,
            modSustain: 0.15,
            modRelease: 0.12,
            attack: 0.002,
            decay: 0.15,
            sustain: 0.3,
            release: 0.12,
            velToMod: 0.4,
            detune: 0,
          },
        });

        const active = renderBlocks(80); // ~0.23s
        expect(active.peak).toBeGreaterThan(0.01);
        expect(active.peak).toBeLessThanOrEqual(2.5);
        expect(active.rms).toBeGreaterThan(0.005);

        const tail = renderBlocks(120); // ~0.35s later -> finished release
        expect(tail.tailPeak).toBeLessThan(0.002);

        send({ type: "destroy" });
        const afterDestroy = renderBlocks(1);
        expect(afterDestroy.alive).toBe(false);
      });
    }

    it("keeps 3-note upper-register unison chords clean without clipping or aliasing harshness", () => {
      const chord = [72, 75, 79];
      for (const presetName of ["E_Piano", "Soft_Keys", "Bell", "Pad", "Growl_Neuro"]) {
        const params = WebAudioSynthFM.PRESETS[presetName];
        const { send, renderBlocks } = loadProcessor("synth-fm.worklet.js", "wam-synth-fm");
        const noteScale = 1 / Math.sqrt(chord.length);
        const unison = !!params.unison;
        for (const midi of chord) {
          if (unison) {
            const spread = params.unisonSpread ?? 10;
            const panW = Math.min(0.85, 0.25 + (spread / 50) * 0.6);
            [-panW, 0, panW].forEach((pan, i) => {
              send({
                type: "trigger",
                time: 0,
                midi,
                holdSec: 0.35,
                velocity: 0.85,
                gainScale: noteScale / Math.sqrt(3),
                pan,
                detune: (i - 1) * spread,
                params,
              });
            });
          } else {
            send({
              type: "trigger",
              time: 0,
              midi,
              holdSec: 0.35,
              velocity: 0.85,
              gainScale: noteScale,
              pan: 0,
              detune: 0,
              params,
            });
          }
        }

        const rendered = renderBlocks(120);
        expect(rendered.peak, `${presetName} peak`).toBeLessThan(0.85);
        const crest = rendered.peak / Math.max(1e-6, rendered.rms);
        if (presetName !== "Growl_Neuro") {
          expect(crest, `${presetName} crest`).toBeGreaterThan(1.85);
        }
        if (presetName === "E_Piano" || presetName === "Soft_Keys" || presetName === "Pad") {
          let diffSq = 0;
          for (let i = 1; i < rendered.L.length; i++) {
            const d = rendered.L[i] - rendered.L[i - 1];
            diffSq += d * d;
          }
          const hfRatio = Math.sqrt(diffSq / rendered.L.length) / Math.max(1e-6, rendered.rms);
          expect(hfRatio, `${presetName} hfRatio`).toBeLessThan(0.35);
        }
      }
    });
  });

  describe("wam-synth-modal", () => {
    for (const model of ["string", "modal", "bowed"]) {
      it(`renders finite, bounded audio and decays cleanly (${model})`, () => {
        const { send, renderBlocks } = loadProcessor("synth-modal.worklet.js", "wam-synth-modal");
        send({
          type: "trigger",
          time: 0,
          midi: 57,
          holdSec: 0.16,
          velocity: 0.9,
          gainScale: 1,
          params: {
            model,
            exciter: model === "bowed" ? "bow" : model === "modal" ? "mallet" : "pluck",
            tuned: true,
            structure: 0.45,
            brightness: 0.72,
            damping: 0.35,
            position: 0.24,
            exciterTone: 4500,
            sympathetic: 0.3,
            attack: model === "bowed" ? 0.03 : 0.001,
            release: 0.15,
            stereoWidth: 0.5,
          },
        });

        const active = renderBlocks(90); // ~0.26s
        expect(active.peak).toBeGreaterThan(0.01);
        expect(active.peak).toBeLessThanOrEqual(2.5);

        const tail = renderBlocks(220); // ~0.64s later -> decayed
        expect(tail.tailPeak).toBeLessThan(0.02);

        send({ type: "destroy" });
        expect(renderBlocks(1).alive).toBe(false);
      });
    }

    function dftMag(buf, hz, start = 2048, len = 8192) {
      let re = 0;
      let im = 0;
      for (let i = 0; i < len; i++) {
        const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / len));
        const a = (2 * Math.PI * hz * i) / SR;
        re += buf[start + i] * w * Math.cos(a);
        im -= buf[start + i] * w * Math.sin(a);
      }
      return Math.hypot(re, im) / len;
    }

    function dominantHz(buf) {
      let bestHz = 150;
      let bestMag = 0;
      for (let hz = 150; hz <= 2200; hz += 2) {
        const m = dftMag(buf, hz);
        if (m > bestMag) {
          bestMag = m;
          bestHz = hz;
        }
      }
      let fineHz = bestHz;
      let fineMag = bestMag;
      for (let hz = bestHz - 3; hz <= bestHz + 3; hz += 0.25) {
        const m = dftMag(buf, hz);
        if (m > fineMag) {
          fineMag = m;
          fineHz = hz;
        }
      }
      return { hz: fineHz, mag: fineMag };
    }

    it("locks tuned=true string, modal, and bowed voices to concert pitch (±15c) with healthy fundamental", () => {
      const cases = [
        { model: "string", exciter: "pluck", brightness: 0.25, structure: 0.0 },
        { model: "string", exciter: "pluck", brightness: 0.85, structure: 0.75 },
        { model: "modal", exciter: "noise", brightness: 0.85, structure: 0.72 },
        { model: "bowed", exciter: "bow", brightness: 0.65, structure: 0.3 },
      ];
      for (const c of cases) {
        const { send, renderBlocks } = loadProcessor("synth-modal.worklet.js", "wam-synth-modal");
        send({
          type: "trigger",
          time: 0,
          midi: 69,
          holdSec: 0.4,
          velocity: 0.9,
          gainScale: 1,
          params: {
            model: c.model,
            exciter: c.exciter,
            tuned: true,
            structure: c.structure,
            brightness: c.brightness,
            damping: 1.5,
            position: 0.22,
            exciterTone: 6000,
            sympathetic: 0.2,
            attack: c.model === "bowed" ? 0.05 : 0.001,
            release: 0.4,
            stereoWidth: 0.3,
            drive: 0,
          },
        });
        const rendered = renderBlocks(128); // 16384 samples
        const peak = dominantHz(rendered.L);
        const cents = Math.abs(1200 * Math.log2(peak.hz / 440));
        expect(cents, `${c.model} (${c.brightness}/${c.structure}) peak ${peak.hz}Hz`).toBeLessThanOrEqual(15);
        expect(dftMag(rendered.L, 440), `${c.model} 440Hz mag`).toBeGreaterThan(c.model === "modal" ? 0.0025 : 0.01);
      }
    });

    it("modal tuned=false produces distinct inharmonic percussion partials compared to tuned=true", () => {
      const runModal = (tuned) => {
        const { send, renderBlocks } = loadProcessor("synth-modal.worklet.js", "wam-synth-modal");
        send({
          type: "trigger",
          time: 0,
          midi: 69,
          holdSec: 0.3,
          velocity: 0.9,
          gainScale: 1,
          params: {
            model: "modal",
            exciter: "noise",
            tuned,
            structure: 0.72,
            brightness: 0.9,
            damping: 1.8,
            position: 0.16,
            exciterTone: 9000,
            sympathetic: 0.3,
            attack: 0.001,
            release: 0.5,
            stereoWidth: 0.5,
            drive: 0,
          },
        });
        return renderBlocks(128).L;
      };
      const tunedBuf = runModal(true);
      const rawBuf = runModal(false);
      const tunedPeak = dominantHz(tunedBuf);
      const rawPeak = dominantHz(rawBuf);
      expect(Math.abs(1200 * Math.log2(tunedPeak.hz / 440))).toBeLessThanOrEqual(15);
      expect(rawPeak.hz).not.toBeCloseTo(440, 0);
    });
  });

  describe("wam-synth-westcoast", () => {
    for (const lpgMode of ["both", "lpf", "vca"]) {
      it(`renders finite, bounded audio and decays cleanly (lpgMode=${lpgMode})`, () => {
        const { send, renderBlocks } = loadProcessor("synth-westcoast.worklet.js", "wam-synth-westcoast");
        send({
          type: "trigger",
          time: 0,
          midi: 48,
          holdSec: 0.14,
          velocity: 0.95,
          gainScale: 1,
          pan: 0,
          params: {
            wave: "triangle",
            fold: 0.55,
            symmetry: 0.25,
            fmRatio: 2,
            fmIndex: 1.5,
            ringMod: 0.15,
            mono: false,
            lpgMode,
            lpgCutoff: 4800,
            lpgRes: 2.8,
            vactrolRing: 0.25,
            foldEnvAmt: 0.4,
            fmEnvAmt: 1.2,
            attack: 0.002,
            decay: 0.15,
            sustain: 0.25,
            release: 0.1,
            glide: 0,
            pitchEnvAmt: 7,
            pitchEnvDecay: 0.02,
          },
        });

        const active = renderBlocks(70); // ~0.20s
        expect(active.peak).toBeGreaterThan(0.01);
        expect(active.peak).toBeLessThanOrEqual(2.5);

        const tail = renderBlocks(320); // ~0.93s later -> vactrol tail decayed
        expect(tail.tailPeak).toBeLessThan(0.01);

        send({ type: "destroy" });
        expect(renderBlocks(1).alive).toBe(false);
      });
    }

    it("produces a clean sine wave at fold=0, drive=0 without unintended clipping", () => {
      const { send, renderBlocks } = loadProcessor("synth-westcoast.worklet.js", "wam-synth-westcoast");
      send({
        type: "trigger",
        time: 0,
        midi: 69,
        holdSec: 0.35,
        velocity: 0.9,
        gainScale: 1,
        pan: 0,
        params: {
          wave: "sine",
          fold: 0,
          symmetry: 0,
          fmRatio: 1,
          fmIndex: 0,
          ringMod: 0,
          mono: false,
          lpgMode: "vca",
          lpgCutoff: 12000,
          lpgRes: 1,
          vactrolRing: 0,
          foldEnvAmt: 0,
          fmEnvAmt: 0,
          attack: 0.002,
          decay: 0.3,
          sustain: 0.9,
          release: 0.2,
          glide: 0,
          pitchEnvAmt: 0,
          pitchEnvDecay: 0.02,
          drive: 0,
        },
      });
      const rendered = renderBlocks(128);
      const dft = (hz) => {
        let re = 0;
        let im = 0;
        const start = 2048;
        const len = 8192;
        for (let i = 0; i < len; i++) {
          const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / len));
          const a = (2 * Math.PI * hz * i) / SR;
          re += rendered.L[start + i] * w * Math.cos(a);
          im -= rendered.L[start + i] * w * Math.sin(a);
        }
        return Math.hypot(re, im) / len;
      };
      const f1 = dft(440);
      const f3 = dft(1320);
      expect(f1).toBeGreaterThan(0.05);
      expect(f3 / f1).toBeLessThan(0.05);
    });

    it("keeps Default and Folded_Bass presets within clean headroom without brickwall clipping", () => {
      for (const presetName of ["Default", "Folded_Bass"]) {
        const params = WebAudioSynthWestCoast.PRESETS[presetName];
        const { send, renderBlocks } = loadProcessor("synth-westcoast.worklet.js", "wam-synth-westcoast");
        send({
          type: "trigger",
          time: 0,
          midi: 48,
          holdSec: 0.3,
          velocity: 0.9,
          gainScale: 1,
          pan: 0,
          params,
        });
        const rendered = renderBlocks(120);
        expect(rendered.peak, `${presetName} peak`).toBeLessThan(0.85);
        expect(rendered.peak / Math.max(1e-6, rendered.rms), `${presetName} crest`).toBeGreaterThan(1.7);
        if (presetName === "Default") {
          expect(rendered.rms, `${presetName} rms`).toBeGreaterThan(0.12);
        }
      }
    });

    it("honors crisp Amp ADSR decay/sustain during a held gate when vactrolRing=0 and evolves timbre via Tone Env", () => {
      // 1. Amp ADSR: vactrolRing=0, sustain=0, decay=0.03 should decay near silence while gate is still held (holdSec=0.25)
      const { send: sendAmp, renderBlocks: renderAmp } = loadProcessor("synth-westcoast.worklet.js", "wam-synth-westcoast");
      sendAmp({
        type: "trigger",
        time: 0,
        midi: 60,
        holdSec: 0.25,
        velocity: 0.9,
        gainScale: 1,
        pan: 0,
        params: {
          wave: "sine", fold: 0, symmetry: 0, fmRatio: 1, fmIndex: 0, ringMod: 0,
          mono: false, lpgMode: "vca", lpgCutoff: 12000, lpgRes: 1, vactrolRing: 0,
          foldEnvAmt: 0, fmEnvAmt: 0,
          attack: 0.001, decay: 0.03, sustain: 0, release: 0.05,
          modAttack: 0.001, modDecay: 0.03, modSustain: 0, modRelease: 0.05,
          glide: 0, pitchEnvAmt: 0, pitchEnvDecay: 0.02, drive: 0,
        },
      });
      const head = renderAmp(12); // ~35ms -> peak near start
      expect(head.peak).toBeGreaterThan(0.1);
      const stillGated = renderAmp(65); // ~223ms total (< 250ms holdSec)
      expect(stillGated.tailPeak).toBeLessThan(0.01);

      // 2. Tone Env: sustained amp (sustain=0.9) with decaying fold (modDecay=0.03, modSustain=0, foldEnvAmt=0.8)
      // should start harmonically richer in attack and settle to clean sine in sustain
      const { send: sendTone, renderBlocks: renderTone } = loadProcessor("synth-westcoast.worklet.js", "wam-synth-westcoast");
      sendTone({
        type: "trigger",
        time: 0,
        midi: 69,
        holdSec: 0.4,
        velocity: 0.9,
        gainScale: 1,
        pan: 0,
        params: {
          wave: "sine", fold: 0, symmetry: 0, fmRatio: 1, fmIndex: 0, ringMod: 0,
          mono: false, lpgMode: "vca", lpgCutoff: 12000, lpgRes: 1, vactrolRing: 0,
          foldEnvAmt: 0.85, fmEnvAmt: 0,
          attack: 0.001, decay: 0.2, sustain: 0.9, release: 0.1,
          modAttack: 0.001, modDecay: 0.03, modSustain: 0, modRelease: 0.05,
          glide: 0, pitchEnvAmt: 0, pitchEnvDecay: 0.02, drive: 0,
        },
      });
      const early = renderTone(5); // first ~14.5ms (folded attack)
      renderTone(25);              // skip decay transition (~72ms)
      const late = renderTone(60); // settled sustain (~174ms)
      const hfEnergy = (arr) => {
        let sum = 0;
        let sq = 0;
        for (let i = 1; i < arr.length; i++) {
          const d = arr[i] - arr[i - 1];
          sum += d * d;
          sq += arr[i] * arr[i];
        }
        return Math.sqrt(sum / Math.max(1, sq));
      };
      expect(hfEnergy(early.L)).toBeGreaterThan(hfEnergy(late.L) * 1.8);
    });
  });

  describe("wam-synth-granular", () => {
    function makeTestBuffer(sr = SR) {
      const len = sr; // 1 second stereo harmonic tone
      const L = new Float32Array(len);
      const R = new Float32Array(len);
      for (let i = 0; i < len; i++) {
        const s = Math.sin((2 * Math.PI * 220 * i) / sr) * 0.6;
        L[i] = s;
        R[i] = s;
      }
      return { L, R, sr };
    }

    it("renders finite, bounded audio and decays cleanly in gated mode", () => {
      const { send, renderBlocks } = loadProcessor("synth-granular.worklet.js", "wam-synth-granular");
      const { L, R, sr } = makeTestBuffer();
      send({ type: "buffer", left: L, right: R, sampleRate: sr });
      send({
        type: "trigger",
        time: 0,
        midi: 60,
        holdSec: 0.16,
        velocity: 0.9,
        gainScale: 1,
        params: {
          playMode: "gated",
          position: 0.25,
          spray: 0.15,
          grainSize: 0.08,
          density: 18,
          windowShape: "hann",
          scanSpeed: 0.1,
          freeze: false,
          pitchSpread: 0.05,
          shimmer: 0.25,
          reverseChance: 0.2,
          stereoSpread: 0.6,
          rootMidi: 60,
          attack: 0.01,
          decay: 0.1,
          sustain: 0.8,
          release: 0.1,
        },
      });

      const active = renderBlocks(80);
      expect(active.peak).toBeGreaterThan(0.01);
      expect(active.peak).toBeLessThanOrEqual(2.5);

      const tail = renderBlocks(160);
      expect(tail.tailPeak).toBeLessThan(0.005);

      send({ type: "destroy" });
      expect(renderBlocks(1).alive).toBe(false);
    });

    it("sustains continuously in drone mode and silences on reset", () => {
      const { send, renderBlocks } = loadProcessor("synth-granular.worklet.js", "wam-synth-granular");
      const { L, R, sr } = makeTestBuffer();
      send({ type: "buffer", left: L, right: R, sampleRate: sr });
      send({
        type: "trigger",
        time: 0,
        midi: 60,
        holdSec: 0.1,
        velocity: 0.9,
        gainScale: 1,
        params: {
          playMode: "drone",
          position: 0.3,
          spray: 0.1,
          grainSize: 0.09,
          density: 20,
          windowShape: "tukey",
          scanSpeed: 0.05,
          freeze: false,
          pitchSpread: 0,
          shimmer: 0,
          reverseChance: 0,
          stereoSpread: 0.5,
          rootMidi: 60,
          attack: 0.02,
          decay: 0.2,
          sustain: 1,
          release: 0.2,
        },
      });

      const sustained = renderBlocks(180); // ~0.52s — far past 0.1s holdSec
      expect(sustained.tailPeak).toBeGreaterThan(0.01);
      expect(sustained.peak).toBeLessThanOrEqual(2.5);

      send({ type: "reset" });
      const afterReset = renderBlocks(4);
      expect(afterReset.tailPeak).toBe(0);

      send({ type: "destroy" });
      expect(renderBlocks(1).alive).toBe(false);
    });
  });
});

describe("Instrument integration & lifecycle destroy() wiring", () => {
  it("WebAudioSynthFM preserves classic voicing and round-trips 4-op modern params", () => {
    const ctx = new AudioContext();
    const fm = new WebAudioSynthFM(ctx, "E_Piano");
    expect(fm.voicing).toBe("modern");
    expect(fm.algorithm).toBe("tine");

    const ctrl = document.createElement("wam-synth-fm-controls");
    document.body.appendChild(ctrl);
    ctrl.bind(fm, ctx, {});

    ctrl._restoreParam("algorithm", "stack");
    ctrl._restoreParam("op3Ratio", 7);
    ctrl._restoreParam("op3Index", 3.4);
    ctrl._restoreParam("velToMod", 0.65);
    ctrl._restoreParam("lfoDest", "modIndex");

    const saved = ctrl.toJSON();
    expect(saved.params.algorithm).toBe("stack");
    expect(saved.params.op3Ratio).toBe(7);
    expect(saved.params.op3Index).toBe(3.4);
    expect(saved.params.velToMod).toBe(0.65);
    expect(saved.params.lfoDest).toBe("modIndex");

    const fm2 = new WebAudioSynthFM(ctx, "Default");
    const ctrl2 = document.createElement("wam-synth-fm-controls");
    document.body.appendChild(ctrl2);
    ctrl2.bind(fm2, ctx, {});
    ctrl2.fromJSON(saved);

    expect(fm2.algorithm).toBe("stack");
    expect(fm2.op3Ratio).toBe(7);
    expect(fm2.op3Index).toBe(3.4);
    expect(fm2.velToMod).toBe(0.65);
    expect(fm2.lfoDest).toBe("modIndex");

    const spy = vi.spyOn(fm, "destroy");
    ctrl.disconnect();
    expect(spy).toHaveBeenCalledTimes(1);
    ctrl2.disconnect();
    ctrl.remove();
    ctrl2.remove();
  });

  it("SongPlayer.dispose() calls instrument.destroy() on all loaded tracks", async () => {
    const ctx = new AudioContext();
    const player = new SongPlayer(ctx);
    const { tracks } = await player.load({
      transport: { bpm: 120, root: 29, scale: "Minor" },
      instruments: [
        { id: "fm", state: { params: { algorithm: "stack" }, patterns: { A: { steps: [] } } } },
        { id: "modal", state: { params: { model: "modal" }, patterns: { A: { steps: [] } } } },
        { id: "westcoast", state: { params: { fold: 0.6 }, patterns: { A: { steps: [] } } } },
        { id: "neuro", state: { params: { filterMode: "dual-notch" }, patterns: { A: { steps: [] } } } },
      ],
    });
    expect(tracks).toHaveLength(4);
    expect(tracks[1].instrument).toBeInstanceOf(WebAudioSynthModal);
    expect(tracks[2].instrument).toBeInstanceOf(WebAudioSynthWestCoast);
    expect(tracks[3].instrument).toBeInstanceOf(WebAudioSynthNeuro);

    const spies = tracks.map((tr) => vi.spyOn(tr.instrument, "destroy"));
    player.dispose();
    for (const s of spies) expect(s).toHaveBeenCalledTimes(1);
  });

  describe("wam-synth-neuro", () => {
    it("renders finite, clean audio across all 6 sources and 5 Z-Plane filter modes without clipping", () => {
      const sources = ["reese", "hoover", "square", "fm", "fold", "sync"];
      const filterModes = ["lp-notch", "dual-notch", "formant", "bp-comb", "phaser"];

      for (const source of sources) {
        const { send, renderBlocks } = loadProcessor("synth-neuro.worklet.js", "wam-synth-neuro");
        send({
          type: "trigger",
          time: 0,
          midi: 41,
          holdSec: 0.35,
          velocity: 0.85,
          gainScale: 1,
          pan: 0,
          params: { ...WebAudioSynthNeuro.PRESETS.Default, source },
        });
        const active = renderBlocks(100);
        expect(active.rms, `source=${source} rms`).toBeGreaterThan(0.05);
        expect(active.peak, `source=${source} peak`).toBeLessThan(0.95);
        const tail = renderBlocks(140);
        expect(tail.tailPeak, `source=${source} tail`).toBeLessThan(0.01);
        send({ type: "destroy" });
        expect(renderBlocks(1).alive).toBe(false);
      }

      for (const filterMode of filterModes) {
        const { send, renderBlocks } = loadProcessor("synth-neuro.worklet.js", "wam-synth-neuro");
        send({
          type: "trigger",
          time: 0,
          midi: 41,
          holdSec: 0.35,
          velocity: 0.85,
          gainScale: 1,
          pan: 0,
          params: { ...WebAudioSynthNeuro.PRESETS.Default, filterMode, resonance: 6.2 },
        });
        const active = renderBlocks(100);
        expect(active.rms, `filterMode=${filterMode} rms`).toBeGreaterThan(0.04);
        expect(active.peak, `filterMode=${filterMode} peak`).toBeLessThan(0.95);
      }
    }, 20000); // renders 11 variations: can pass the default 5 s while the other test files run

    it("keeps mono sub clean & centered when crossover carves out mids, and isolates sub=0 mid layers", () => {
      const { send: sendSub, renderBlocks: renderSub } = loadProcessor("synth-neuro.worklet.js", "wam-synth-neuro");
      sendSub({
        type: "trigger",
        time: 0,
        midi: 33, // A1 = 55 Hz
        holdSec: 0.3,
        velocity: 0.9,
        gainScale: 1,
        params: {
          ...WebAudioSynthNeuro.PRESETS.Default,
          subLevel: 0.9,
          crossover: 200,
          stereoWidth: 0.9,
          drive: 0.7,
        },
      });
      const withSub = renderSub(90);

      const { send: sendMid, renderBlocks: renderMid } = loadProcessor("synth-neuro.worklet.js", "wam-synth-neuro");
      sendMid({
        type: "trigger",
        time: 0,
        midi: 33,
        holdSec: 0.3,
        velocity: 0.9,
        gainScale: 1,
        params: {
          ...WebAudioSynthNeuro.PRESETS.Default,
          subLevel: 0,
          crossover: 200,
          stereoWidth: 0.9,
          drive: 0.7,
        },
      });
      const midOnly = renderMid(90);

      // Measuring 55Hz fundamental energy: full sub path must carry far more 55Hz energy than highpassed mid layer
      const goertzel = (buf, hz) => {
        const k = Math.round((4096 * hz) / SR);
        const w = (2 * Math.PI * k) / 4096;
        const c = 2 * Math.cos(w);
        let s1 = 0;
        let s2 = 0;
        for (let i = 0; i < 4096; i++) {
          const s0 = buf[2048 + i] + c * s1 - s2;
          s2 = s1;
          s1 = s0;
        }
        return Math.sqrt(s1 * s1 + s2 * s2 - s1 * s2 * c) / 4096;
      };
      const subFund = goertzel(withSub.L, 55);
      const midFund = goertzel(midOnly.L, 55);
      expect(subFund).toBeGreaterThan(0.08);
      expect(subFund).toBeGreaterThan(midFund * 5);
    });

    it("glides continuously in mono mode and passes exact notes via triggerSequenceStep", () => {
      const { send, renderBlocks } = loadProcessor("synth-neuro.worklet.js", "wam-synth-neuro");
      send({
        type: "trigger",
        time: 0,
        midi: 41,
        holdSec: 0.2,
        velocity: 0.9,
        params: { ...WebAudioSynthNeuro.PRESETS.Default, mono: true, glide: 0.08 },
      });
      renderBlocks(20);
      send({
        type: "trigger",
        time: 0.06,
        midi: 53,
        holdSec: 0.2,
        velocity: 0.9,
        params: { ...WebAudioSynthNeuro.PRESETS.Default, mono: true, glide: 0.08 },
      });
      const glided = renderBlocks(80);
      expect(glided.rms).toBeGreaterThan(0.05);
      expect(glided.peak).toBeLessThan(0.95);

      const ctx = new AudioContext();
      const neuro = new WebAudioSynthNeuro(ctx, "Default");
      const trigSpy = vi.spyOn(neuro, "trigger");
      neuro.triggerSequenceStep(0, { active: true, note: 36 }, 1.0, 0.25);
      expect(trigSpy).toHaveBeenCalledWith(36, 0.25, 0.78, 1.0);
      neuro.destroy();
    });

    it("supports Mid Swell (sub-first onset, delayed mid bloom), all M.Dest targets, and BPM LFO sync", () => {
      const rmsSlice = (buf, start, count) => {
        let sq = 0;
        for (let i = 0; i < count; i++) sq += buf[start + i] * buf[start + i];
        return Math.sqrt(sq / count);
      };

      // 1. Mid-only path (subLevel=0, midSwell=1, modAttack=0.26): mids start quiet and bloom 4x+ later
      const { send: sMid, renderBlocks: rMid } = loadProcessor("synth-neuro.worklet.js", "wam-synth-neuro");
      sMid({
        type: "trigger",
        time: 0,
        midi: 36,
        holdSec: 0.45,
        velocity: 0.9,
        params: {
          ...WebAudioSynthNeuro.PRESETS.Default,
          subLevel: 0,
          crossover: 120,
          midSwell: 1.0,
          modDest: "all",
          modEnvAmt: 0.9,
          modAttack: 0.26,
          modDecay: 0.4,
          modSustain: 0.85,
          attack: 0.002,
          cutoff: 900,
        },
      });
      const midRender = rMid(140);
      const earlyMidRms = rmsSlice(midRender.L, 256, 1536); // ~6–40ms
      const lateMidRms = rmsSlice(midRender.L, 10000, 3072); // ~227–296ms
      expect(earlyMidRms).toBeLessThan(0.03);
      expect(lateMidRms).toBeGreaterThan(earlyMidRms * 4);

      // 2. Full mix (subLevel=0.9, midSwell=1): mono Sub still hits at full weight immediately at onset
      const { send: sFull, renderBlocks: rFull } = loadProcessor("synth-neuro.worklet.js", "wam-synth-neuro");
      sFull({
        type: "trigger",
        time: 0,
        midi: 36,
        holdSec: 0.45,
        velocity: 0.9,
        params: {
          ...WebAudioSynthNeuro.PRESETS.Default,
          subLevel: 0.9,
          crossover: 140,
          midSwell: 1.0,
          modDest: "all",
          modEnvAmt: 0.9,
          modAttack: 0.26,
          modDecay: 0.4,
          modSustain: 0.85,
          attack: 0.002,
          cutoff: 900,
        },
      });
      const fullRender = rFull(140);
      const earlyFullRms = rmsSlice(fullRender.L, 256, 1536);
      expect(earlyFullRms).toBeGreaterThan(0.14);

      for (const modDest of ["zplane", "all", "grit", "lfo-rate", "lfo-depth"]) {
        const { send: s2, renderBlocks: r2 } = loadProcessor("synth-neuro.worklet.js", "wam-synth-neuro");
        s2({
          type: "trigger",
          time: 0,
          midi: 41,
          holdSec: 0.35,
          velocity: 0.85,
          params: {
            ...WebAudioSynthNeuro.PRESETS.Default,
            modDest,
            modEnvAmt: 0.85,
            modAttack: 0.08,
            modDecay: 0.3,
            lfoSync: 0.5,
            bpm: 140,
          },
        });
        const rendered = r2(100);
        expect(rendered.rms, `modDest=${modDest} rms`).toBeGreaterThan(0.05);
        expect(rendered.peak, `modDest=${modDest} peak`).toBeLessThan(0.95);
      }
    });

    it("holds sustained noteOn voices indefinitely across all 5 worklet synths and releases cleanly on noteOff", () => {
      const workletCases = [
        {
          file: "synth-neuro.worklet.js",
          name: "wam-synth-neuro",
          params: { ...WebAudioSynthNeuro.PRESETS.Default, sustain: 0.85, release: 0.08 },
        },
        {
          file: "synth-westcoast.worklet.js",
          name: "wam-synth-westcoast",
          params: { ...WebAudioSynthWestCoast.PRESETS.Default, sustain: 0.85, release: 0.08, vactrolRing: 0 },
        },
        {
          file: "synth-fm.worklet.js",
          name: "wam-synth-fm",
          params: { ...WebAudioSynthFM.PRESETS.Pad, sustain: 0.85, release: 0.08, modRelease: 0.08 },
        },
        {
          file: "synth-modal.worklet.js",
          name: "wam-synth-modal",
          params: { ...WebAudioSynthModal.PRESETS.Bowed_Cello, model: "bowed", release: 0.08 },
        },
        {
          file: "synth-granular.worklet.js",
          name: "wam-synth-granular",
          buffer: true,
          params: { ...WebAudioSynthGranular.PRESETS.Default, playMode: "gated", sustain: 0.85, release: 0.08 },
        },
      ];

      for (const c of workletCases) {
        const { send, renderBlocks, setTime } = (() => {
          const loaded = loadProcessor(c.file, c.name);
          let elapsedBlocks = 0;
          return {
            send: loaded.send,
            renderBlocks: (n) => {
              elapsedBlocks += n;
              return loaded.renderBlocks(n);
            },
            setTime: () => (elapsedBlocks * BLOCK) / SR,
          };
        })();

        if (c.buffer) {
          const len = SR;
          const L = new Float32Array(len);
          for (let i = 0; i < len; i++) L[i] = 0.5 * Math.sin((2 * Math.PI * 220 * i) / SR);
          send({ type: "buffer", left: L, right: L, sampleRate: SR });
        }

        send({
          type: "trigger",
          time: 0,
          midi: 48,
          noteKey: 48,
          holdSec: null,
          sustain: true,
          velocity: 0.9,
          gainScale: 1,
          params: c.params,
        });

        // Hold for ~0.75s (well beyond fixed 0.25s step duration)
        renderBlocks(200);
        const heldWindow = renderBlocks(60);
        expect(heldWindow.rms, `${c.name} held rms`).toBeGreaterThan(0.03);

        // Trigger noteOff and render past release tail
        send({ type: "noteOff", noteKey: 48, time: setTime() });
        const releaseTail = renderBlocks(160);
        expect(releaseTail.tailPeak, `${c.name} released tail`).toBeLessThan(0.01);
      }
    });

    it("supports noteOn and noteOff sustain lifecycle on all 5 Web Audio node synths", () => {
      const ctx = new AudioContext();
      const synths = [
        new WebAudioSynthMono(ctx, "Default"),
        new WebAudioSynthPoly(ctx, "Default"),
        new WebAudioSynthPad(ctx, "Default"),
        new WebAudioSynthAcid(ctx, "Default"),
        new WebAudioSynth808(ctx, "Default"),
      ];

      for (const inst of synths) {
        expect(typeof inst.noteOn).toBe("function");
        expect(typeof inst.noteOff).toBe("function");
        expect(() => inst.noteOn(48, 0.85, 0.1)).not.toThrow();
        expect(() => inst.noteOff(48, 0.9)).not.toThrow();
        expect(() => inst.noteOn(48, 0.85, 1.0)).not.toThrow();
        expect(() => inst.reset()).not.toThrow();
      }
    });
  });

  it("WebAudioSynthGranular constructs with a built-in stereo fallback buffer and triggers cleanly", () => {
    const ctx = new AudioContext();
    const gran = new WebAudioSynthGranular(ctx, "Default");
    expect(gran.activeBuffer).toBeTruthy();
    expect(gran.activeBuffer.numberOfChannels).toBe(2);
    expect(() => gran.trigger([60, 64, 67], 0.5, 0.9, 0.1)).not.toThrow();
    expect(() => gran.reset()).not.toThrow();
    expect(() => gran.destroy()).not.toThrow();
  });

  it("modal and westcoast triggerSequenceStep pass exact MIDI notes without octave shift, and granular setScale preserves sample rootMidi", () => {
    const ctx = new AudioContext();

    const modal = new WebAudioSynthModal(ctx, "Default");
    const modalTrig = vi.spyOn(modal, "trigger");
    modal.triggerSequenceStep(0, { active: true, note: 60 }, 1.0, 0.25);
    expect(modalTrig).toHaveBeenCalledWith(60, 0.25, 0.78, 1.0);
    modal.destroy();

    expect(instrumentDef("westcoast")?.label).toBe("Wavefolder");
    const wc = new WebAudioSynthWestCoast(ctx, "Default");
    const wcTrig = vi.spyOn(wc, "trigger");
    wc.triggerSequenceStep(0, { active: true, note: 48 }, 1.0, 0.25);
    expect(wcTrig).toHaveBeenCalledWith(48, 0.25, 0.78, 1.0);
    wc.destroy();

    const gran = new WebAudioSynthGranular(ctx, "Default");
    expect(gran.rootMidi).toBe(60);
    gran.setScale(29, "Minor");
    expect(gran.rootMidi).toBe(60);
    expect(gran.scaleRoot).toBe(29);
    gran.destroy();
  });
});
