/**
 * SynthNeuroProcessor — Frequency-Split Neurofunk & Reese Bass AudioWorklet.
 *
 * Inspired by Virus Recordings (Ed Rush & Optical, Cause4Concern) studio architecture:
 *   1. Clean Mono Sub Path (bypasses all mid/top distortion & stereo width)
 *   2. 6 Oscillator Sources: reese, hoover, square, fm, fold, sync
 *   3. True Crossover HPF carving subs cleanly out of the mid/top path
 *   4. Stereo Z-Plane Sandwich: Filter A → Mid-Stage Drive (4 modes) → Filter B
 *      - lp-notch, dual-notch, formant, bp-comb, phaser
 *   5. Independent Amp Env + Morph Env ADSRs, Pitch Env, and syncable/free LFO
 */

const TAU = Math.PI * 2;
const MAX_VOICES = 6;
const COMB_BUF_SIZE = 2048;

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

function softLimit(x) {
  const a = x < 0 ? -x : x;
  if (a <= 0.8) return x;
  const y = 0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2);
  return x < 0 ? -y : y;
}

/** 2nd-order PolyBLEP anti-aliasing correction for saw & pulse discontinuities. */
function polyBlep(t, dt) {
  if (dt <= 0 || dt >= 0.5) return 0;
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

function blepSaw(phase, dt) {
  const p = phase - Math.floor(phase);
  return 2 * p - 1 - polyBlep(p, dt);
}

function blepPulse(phase, dt, pw) {
  const p = phase - Math.floor(phase);
  let y = p < pw ? 1 : -1;
  y += polyBlep(p, dt);
  y -= polyBlep((p - pw + 1) % 1, dt);
  return y;
}

/** Smoothly step a 1-channel Cytomic SVF; returns { lp, bp, hp, notch }. */
function stepSvf(state, idx1, idx2, x, g, k, a1, a2, a3) {
  const v3 = x - state[idx2];
  const v1 = a1 * state[idx1] + a2 * v3;
  const v2 = state[idx2] + a2 * state[idx1] + a3 * v3;
  state[idx1] = 2 * v1 - state[idx1];
  state[idx2] = 2 * v2 - state[idx2];
  return {
    lp: v2,
    bp: v1 * Math.max(0.32, Math.min(1, k)),
    hp: x - k * v1 - v2,
    notch: x - k * v1,
  };
}

function svfCoefs(freqHz, q, sr) {
  const f = clamp(freqHz, 20, sr * 0.42);
  const g = Math.tan((Math.PI * f) / sr);
  const k = 1 / Math.max(0.5, q);
  const a1 = 1 / (1 + g * (g + k));
  const a2 = g * a1;
  const a3 = g * a2;
  return { g, k, a1, a2, a3 };
}

function evalLfo(shape, phase, shVal) {
  const p = phase - Math.floor(phase);
  switch (shape) {
    case "triangle":
      return p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
    case "saw":
      return 1 - 2 * p;
    case "ramp":
      return 2 * p - 1;
    case "sh":
      return shVal;
    default:
      return Math.sin(TAU * p);
  }
}

function applyDrive(x, mode, drive) {
  if (drive <= 0.004) return x;
  if (mode === "tube") {
    const g = 1 + drive * 4.0;
    return Math.tanh(x * g) / Math.tanh(g);
  }
  if (mode === "fuzz") {
    const g = 1 + drive * 5.2;
    const hard = clamp(x * g, -0.95, 0.95);
    const soft = Math.tanh(x * g * 1.45);
    return (soft * 0.65 + hard * 0.35) / Math.tanh(g * 0.95);
  }
  if (mode === "fold") {
    const g = 1 + drive * 3.1;
    const folded = Math.sin(x * g);
    const body = Math.tanh(x * (1 + drive * 1.6));
    return folded * 0.65 + body * 0.45;
  }
  // "mackie": warm asymmetric console overdrive (adds strong 2nd harmonic snarl)
  const g = 1 + drive * 4.5;
  const bias = 0.22 * drive;
  const norm = 1 / Math.tanh(g);
  return (Math.tanh((x + bias) * g) - Math.tanh(bias * g)) * norm;
}

const VOWELS = [
  [300, 870],   // "oo/uh"
  [450, 1050],  // "aw"
  [730, 1180],  // "ah"
  [620, 1950],  // "eh"
  [320, 2300],  // "ee"
];

const BaseProcessor = typeof AudioWorkletProcessor !== "undefined" ? AudioWorkletProcessor : class {};

class SynthNeuroProcessor extends BaseProcessor {
  constructor() {
    super();
    this._dead = false;
    this._queue = [];
    this._voiceSeq = 0;
    this._lfoPhase = 0;
    this._shPrevPhase = 0;
    this._shVal = 0;
    this._rngState = 0x243f6a88;
    this._monoFreq = 0;

    this._liveParams = {
      source: "reese",
      detune: 24,
      grit: 0.35,
      subLevel: 0.72,
      crossover: 110,
      stereoWidth: 0.55,
      mono: true,
      filterMode: "lp-notch",
      cutoff: 900,
      morph: 0.45,
      resonance: 3.5,
      modEnvAmt: 0.5,
      driveMode: "mackie",
      drive: 0.45,
      modDest: "zplane",
      midSwell: 0,
      modAttack: 0.015,
      modDecay: 0.38,
      modSustain: 0.25,
      modRelease: 0.25,
      attack: 0.005,
      decay: 0.25,
      sustain: 0.85,
      release: 0.18,
      lfoSync: 0,
      bpm: 120,
      lfoDest: "morph",
      lfoShape: "sine",
      lfoRate: 1.8,
      lfoDepth: 0.35,
      glide: 0.045,
      pitchEnvAmt: 0,
      pitchEnvDecay: 0.03,
    };

    this._voices = Array.from({ length: MAX_VOICES }, () => ({
      active: false,
      age: 0,
      noteKey: 0,
      startSample: 0,
      holdSamples: 0,
      curFreq: 55,
      targetFreq: 55,
      velocity: 0.85,
      gainScale: 1,
      panL: 0.7071,
      panR: 0.7071,
      subPhase: 0,
      p0: 0,
      p1: 0,
      p2: 0,
      syncPhase: 0,
      fmFb: 0,
      ampEnv: 0,
      ampStage: 0,
      modEnv: 0,
      modStage: 0,
      pitchEnv: 0,
      lfoPhase: 0,
      shPrevPhase: 0,
      shVal: 0,
      // Stereo filter state array: [hpL1, hpL2, hpR1, hpR2, fAL1, fAL2, fAR1, fAR2, fBL1, fBL2, fBR1, fBR2]
      svf: new Float32Array(12),
      // 4-stage allpass phaser states (L & R) + feedback
      apL: new Float32Array(4),
      apR: new Float32Array(4),
      phFbL: 0,
      phFbR: 0,
      // Stereo comb buffers
      combL: new Float32Array(COMB_BUF_SIZE),
      combR: new Float32Array(COMB_BUF_SIZE),
      combIdx: 0,
      combLpL: 0,
      combLpR: 0,
      params: {},
    }));

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.type === "destroy") {
        this._dead = true;
        this._queue.length = 0;
        for (const v of this._voices) v.active = false;
        return;
      }
      if (msg.type === "reset") {
        this._queue.length = 0;
        this._monoFreq = 0;
        for (const v of this._voices) v.active = false;
        return;
      }
      if (msg.type === "params" && msg.params) {
        Object.assign(this._liveParams, msg.params);
        for (const v of this._voices) {
          if (v.active) Object.assign(v.params, msg.params);
        }
        return;
      }
      if (msg.type === "trigger" || msg.type === "noteOff") {
        this._queue.push(msg);
        if (this._queue.length > 128) this._queue.shift();
      }
    };
  }

  _randBipolar() {
    let x = this._rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this._rngState = x >>> 0;
    return (this._rngState / 0xffffffff) * 2 - 1;
  }

  _allocVoice(isMono) {
    if (isMono) {
      for (let i = 1; i < MAX_VOICES; i++) this._voices[i].active = false;
      return this._voices[0];
    }
    let oldest = this._voices[0];
    for (let i = 0; i < MAX_VOICES; i++) {
      const v = this._voices[i];
      if (!v.active) return v;
      if (v.age < oldest.age) oldest = v;
    }
    return oldest;
  }

  _spawnVoice(msg, startSample) {
    const p = { ...this._liveParams, ...(msg.params || {}) };
    const isMono = p.mono !== false;
    const v = this._allocVoice(isMono);
    const freq = clamp(midiToFreq(msg.midi ?? 41), 18, sampleRate * 0.38);
    const isSustain = !!msg.sustain || msg.holdSec == null || !Number.isFinite(msg.holdSec);
    const holdSec = isSustain ? 0.25 : Math.max(0.02, msg.holdSec);
    const wasActive = isMono && v.active && this._monoFreq > 0;
    const isOverlapping = wasActive && startSample < v.startSample + v.holdSamples;

    v.active = true;
    v.age = ++this._voiceSeq;
    v.noteKey = msg.noteKey ?? msg.midi ?? 0;
    v.startSample = startSample;
    v.holdSamples = isSustain ? Infinity : Math.max(1, Math.round(holdSec * sampleRate));
    v.targetFreq = freq;

    if (isOverlapping && (p.glide ?? 0) > 0.002) {
      // True overlapping mono glide: keep pitch/osc/filter continuous and re-bloom Morph Env smoothly
      v.curFreq = this._monoFreq;
      v.ampStage = 0;
      v.modEnv = v.modEnv * 0.35;
      v.modStage = 0;
    } else if (wasActive) {
      // Fresh mono note: keep oscillator/filter memory subtle against clicks, give Morph Env a full sweep
      v.curFreq = freq;
      v.ampStage = 0;
      v.modEnv = 0;
      v.modStage = 0;
    } else {
      v.curFreq = freq;
      v.subPhase = 0;
      v.p0 = 0;
      v.p1 = 0.31;
      v.p2 = 0.67;
      v.syncPhase = 0;
      v.fmFb = 0;
      v.ampEnv = 0;
      v.ampStage = 0;
      v.modEnv = 0;
      v.modStage = 0;
      v.lfoPhase = this._lfoPhase;
      v.shPrevPhase = this._lfoPhase;
      v.shVal = this._shVal;
      v.svf.fill(0);
      v.apL.fill(0);
      v.apR.fill(0);
      v.phFbL = 0;
      v.phFbR = 0;
      v.combL.fill(0);
      v.combR.fill(0);
      v.combIdx = 0;
      v.combLpL = 0;
      v.combLpR = 0;
    }
    if (isMono) this._monoFreq = freq;

    v.pitchEnv = 1;
    v.velocity = clamp(msg.velocity ?? 0.85, 0.05, 1);
    v.gainScale = msg.gainScale ?? 1;

    const pan = isMono ? 0 : clamp(msg.pan ?? 0, -0.5, 0.5);
    const angle = (pan + 1) * 0.25 * Math.PI;
    v.panL = Math.cos(angle);
    v.panR = Math.sin(angle);
    v.params = p;
  }

  process(_inputs, outputs) {
    if (this._dead) return false;
    const output = outputs[0];
    if (!output || !output[0]) return true;
    const outL = output[0];
    const outR = output.length > 1 ? output[1] : null;
    const blockSize = outL.length;
    outL.fill(0);
    if (outR) outR.fill(0);

    const sr = sampleRate;
    const blockStartSample = Math.round(currentTime * sr);
    const blockEndSample = blockStartSample + blockSize;

    const remaining = [];
    const dueOffs = [];
    for (let i = 0; i < this._queue.length; i++) {
      const msg = this._queue[i];
      const trigSample = Math.round((msg.time ?? currentTime) * sr);
      if (trigSample < blockEndSample) {
        if (msg.type === "noteOff") dueOffs.push({ msg, sample: Math.max(blockStartSample, trigSample) });
        else this._spawnVoice(msg, Math.max(blockStartSample, trigSample));
      } else {
        remaining.push(msg);
      }
    }
    this._queue = remaining;
    for (const { msg, sample } of dueOffs) {
      for (const v of this._voices) {
        if (!v.active) continue;
        if (msg.noteKey == null || v.noteKey === msg.noteKey) {
          const relSample = Math.max(v.startSample + 1, sample);
          v.holdSamples = Math.min(v.holdSamples, relSample - v.startSample);
        }
      }
    }

    const lp = this._liveParams;
    const bpm = clamp(lp.bpm ?? 120, 40, 240);
    const lfoSync = lp.lfoSync ?? 0;
    const baseLfoRate = lfoSync > 0 ? (bpm / 60) / lfoSync : clamp(lp.lfoRate ?? 1.8, 0.05, 24);
    const lfoInc = baseLfoRate / sr;
    const lfoStartPhase = this._lfoPhase;

    // Update Sample & Hold once per LFO cycle wrap
    const nextPhase = lfoStartPhase + lfoInc * blockSize;
    if (Math.floor(nextPhase) > Math.floor(this._shPrevPhase)) {
      this._shVal = this._randBipolar();
    }
    this._shPrevPhase = nextPhase;

    for (let vi = 0; vi < MAX_VOICES; vi++) {
      const v = this._voices[vi];
      if (!v.active) continue;

      const p = v.params;
      const source = p.source || "reese";
      const detuneCents = clamp(p.detune ?? 24, 0, 60);
      const baseGrit = clamp(p.grit ?? 0.35, 0, 1);
      const subLevel = clamp(p.subLevel ?? 0.72, 0, 1);
      const crossover = clamp(p.crossover ?? 110, 40, 300);
      const width = clamp(p.stereoWidth ?? 0.55, 0, 1);

      const filterMode = p.filterMode || "lp-notch";
      const baseCutoff = clamp(p.cutoff ?? 900, 60, 14000);
      const baseMorph = clamp(p.morph ?? 0.45, 0, 1);
      const res = clamp(p.resonance ?? 3.5, 0.5, 12);
      const modEnvAmt = clamp(p.modEnvAmt ?? 0.5, -1, 1);
      const modDest = p.modDest || lp.modDest || "zplane";
      const midSwell = clamp(p.midSwell ?? lp.midSwell ?? 0, 0, 1);
      const driveMode = p.driveMode || "mackie";
      const drive = clamp(p.drive ?? 0.45, 0, 1);

      const atkStep = 1 / Math.max(1, clamp(p.attack ?? 0.005, 0.001, 2) * sr);
      const decCoef = 1 - Math.exp(-3.2 / Math.max(1, clamp(p.decay ?? 0.25, 0.01, 4) * sr));
      const sustain = clamp(p.sustain ?? 0.85, 0, 1);
      const relCoef = 1 - Math.exp(-3.8 / Math.max(1, clamp(p.release ?? 0.18, 0.015, 4) * sr));

      const modAtkStep = 1 / Math.max(1, clamp(p.modAttack ?? 0.015, 0.001, 4) * sr);
      const modDecCoef = 1 - Math.exp(-3.2 / Math.max(1, clamp(p.modDecay ?? 0.38, 0.01, 4) * sr));
      const modSus = clamp(p.modSustain ?? 0.25, 0, 1);
      const modRelCoef = 1 - Math.exp(-3.8 / Math.max(1, clamp(p.modRelease ?? 0.25, 0.015, 4) * sr));

      const glideCoef = p.glide > 0.001 ? 1 - Math.exp(-1 / (p.glide * sr * 0.45)) : 1;
      const pitchEnvAmt = clamp(p.pitchEnvAmt ?? 0, -24, 24);
      const pitchEnvMul = Math.exp(-1 / Math.max(1, clamp(p.pitchEnvDecay ?? 0.03, 0.005, 0.5) * sr));

      const baseLfoDepth = clamp(p.lfoDepth ?? lp.lfoDepth ?? 0, 0, 1);
      const lfoDest = p.lfoDest || lp.lfoDest || "morph";
      const lfoShape = p.lfoShape || lp.lfoShape || "sine";
      const vLfoSync = p.lfoSync ?? lp.lfoSync ?? 0;
      const vBpm = clamp(p.bpm ?? lp.bpm ?? 120, 40, 240);
      const vBaseLfoHz = vLfoSync > 0 ? (vBpm / 60) / vLfoSync : clamp(p.lfoRate ?? lp.lfoRate ?? 1.8, 0.05, 24);

      const voiceAmp = v.gainScale * (0.4 + 0.6 * v.velocity);
      const detuneRatio = Math.pow(2, detuneCents / 1200);
      const invDetuneRatio = 1 / detuneRatio;

      const xoverOn = crossover > 42;
      const xoverCoefs = xoverOn ? svfCoefs(crossover, 0.7071, sr) : null;
      const wingPan = 0.5 + width * 0.46;
      const wingOpp = 1 - wingPan;
      const stereoFilterDelta = 1 + width * 0.055;

      for (let i = 0; i < blockSize; i++) {
        const curSample = blockStartSample + i;
        if (curSample < v.startSample) continue;

        const elapsed = curSample - v.startSample;
        const gated = elapsed < v.holdSamples;

        // True 4-stage Amp ADSR
        if (gated) {
          if (v.ampStage === 0) {
            v.ampEnv += atkStep;
            if (v.ampEnv >= 1) {
              v.ampEnv = 1;
              v.ampStage = 1;
            }
          } else if (v.ampStage === 1) {
            v.ampEnv += decCoef * (sustain - v.ampEnv);
            if (Math.abs(v.ampEnv - sustain) < 0.002) {
              v.ampEnv = sustain;
              v.ampStage = 2;
            }
          } else {
            v.ampEnv = sustain;
          }
        } else {
          v.ampStage = 3;
          v.ampEnv += relCoef * (0 - v.ampEnv);
          if (v.ampEnv < 0.0004) {
            v.active = false;
            break;
          }
        }
        const ampEnv = clamp(v.ampEnv, 0, 1);

        // True 4-stage Morph ADSR
        if (gated) {
          if (v.modStage === 0) {
            v.modEnv += modAtkStep;
            if (v.modEnv >= 1) {
              v.modEnv = 1;
              v.modStage = 1;
            }
          } else if (v.modStage === 1) {
            v.modEnv += modDecCoef * (modSus - v.modEnv);
            if (Math.abs(v.modEnv - modSus) < 0.002) {
              v.modEnv = modSus;
              v.modStage = 2;
            }
          } else {
            v.modEnv = modSus;
          }
        } else {
          v.modStage = 3;
          v.modEnv += modRelCoef * (0 - v.modEnv);
        }
        const modEnv = clamp(v.modEnv, 0, 1);

        // Pitch glide + pitch env + Morph-modulated LFO
        if (v.curFreq !== v.targetFreq) {
          v.curFreq += glideCoef * (v.targetFreq - v.curFreq);
        }
        const effLfoHz = modDest === "lfo-rate"
          ? clamp(vBaseLfoHz * Math.pow(2, modEnv * modEnvAmt * 3.0), 0.05, 28)
          : vBaseLfoHz;
        v.lfoPhase += effLfoHz / sr;
        if (Math.floor(v.lfoPhase) > Math.floor(v.shPrevPhase)) {
          v.shVal = this._randBipolar();
        }
        v.shPrevPhase = v.lfoPhase;

        let effLfoDepth = baseLfoDepth;
        if (modDest === "lfo-depth") {
          effLfoDepth = modEnvAmt >= 0
            ? clamp(baseLfoDepth * (1 - modEnvAmt + modEnvAmt * modEnv), 0, 1)
            : clamp(baseLfoDepth * (1 + modEnvAmt * modEnv), 0, 1);
        }

        const lfoVal = effLfoDepth > 0.001 ? evalLfo(lfoShape, v.lfoPhase, v.shVal) * effLfoDepth : 0;
        const pEnvOffset = pitchEnvAmt !== 0 ? pitchEnvAmt * v.pitchEnv : 0;
        const lfoPitch = lfoDest === "pitch" ? lfoVal * 1.5 : 0;
        v.pitchEnv *= pitchEnvMul;

        const instFreq = clamp(v.curFreq * Math.pow(2, (pEnvOffset + lfoPitch) / 12), 18, sr * 0.4);
        const dt = instFreq / sr;
        const gritMod = (modDest === "all" || modDest === "grit")
          ? modEnv * modEnvAmt * (modDest === "grit" ? 0.9 : 0.8)
          : 0;
        const grit = clamp(baseGrit + gritMod + (lfoDest === "grit" ? lfoVal * 0.4 : 0), 0, 1);
        const driveMod = (modDest === "all" || modDest === "grit") ? modEnv * modEnvAmt * 0.7 : 0;
        const effDrive = clamp(drive + driveMod, 0, 1);

        // 1. Clean Mono Sub Path (bypasses crossover, drive, and filter coloring)
        let subOut = 0;
        if (subLevel > 0.002) {
          v.subPhase = (v.subPhase + dt) % 1;
          const s1 = Math.sin(TAU * v.subPhase);
          const s2 = Math.sin(2 * TAU * v.subPhase);
          subOut = (s1 + 0.07 * s2) * subLevel * ampEnv * 0.5;
        }

        // 2. Oscillator Core (stereo mid/top source)
        let oscL = 0;
        let oscR = 0;
        const dt0 = dt * invDetuneRatio;
        const dt1 = dt;
        const dt2 = dt * detuneRatio;

        v.p0 = (v.p0 + dt0) % 1;
        v.p1 = (v.p1 + dt1) % 1;
        v.p2 = (v.p2 + dt2) % 1;

        if (source === "reese") {
          const sL = blepSaw(v.p0, dt0);
          const sC = blepSaw(v.p1, dt1);
          const sR = blepSaw(v.p2, dt2);
          const gAdd = grit > 0.02 ? Math.sin(TAU * v.p1 + 1.5 * Math.sin(2 * TAU * v.p1)) * grit * 0.32 : 0;
          oscL = sC * 0.45 + sL * wingPan * 0.45 + sR * wingOpp * 0.45 + gAdd;
          oscR = sC * 0.45 + sR * wingPan * 0.45 + sL * wingOpp * 0.45 + gAdd;
        } else if (source === "hoover") {
          const pwm = 0.5 + 0.34 * Math.sin(TAU * ((v.p0 - v.p2 + 1) % 1) + grit * 2.5);
          const pA = blepPulse(v.p0, dt0, pwm);
          const pB = blepSaw(v.p1, dt1);
          const pC = blepPulse(v.p2, dt2, 1 - pwm * 0.7);
          const subSaw = blepSaw((v.p1 * 2) % 1, Math.min(0.45, dt1 * 2)) * grit * 0.35;
          oscL = (pB * 0.42 + pA * wingPan * 0.42 + pC * wingOpp * 0.42 + subSaw) * 0.85;
          oscR = (pB * 0.42 + pC * wingPan * 0.42 + pA * wingOpp * 0.42 + subSaw) * 0.85;
        } else if (source === "square") {
          const pw = 0.5 - grit * 0.34;
          const qL = blepPulse(v.p0, dt0, pw);
          const qR = blepPulse(v.p2, dt2, pw);
          const tri = 1 - 4 * Math.abs((v.p1 % 1) - 0.5);
          oscL = qL * wingPan * 0.55 + qR * wingOpp * 0.55 + tri * 0.25;
          oscR = qR * wingPan * 0.55 + qL * wingOpp * 0.55 + tri * 0.25;
        } else if (source === "fm") {
          const modRatio = Math.max(1, Math.round(1 + grit * 3));
          const modPhase = (v.p1 * modRatio) % 1;
          const mod = Math.sin(TAU * modPhase + v.fmFb * 0.45);
          v.fmFb = mod;
          const idx = (0.8 + grit * 3.8) / TAU;
          const cL = Math.sin(TAU * (v.p0 + mod * idx));
          const cR = Math.sin(TAU * (v.p2 + mod * idx));
          oscL = cL * wingPan * 0.7 + cR * wingOpp * 0.7;
          oscR = cR * wingPan * 0.7 + cL * wingOpp * 0.7;
        } else if (source === "fold") {
          const fGain = 1 + grit * 4.2;
          const rawL = Math.sin(TAU * v.p0) * 0.65 + (1 - 4 * Math.abs((v.p1 % 1) - 0.5)) * 0.35;
          const rawR = Math.sin(TAU * v.p2) * 0.65 + (1 - 4 * Math.abs((v.p1 % 1) - 0.5)) * 0.35;
          oscL = Math.sin(rawL * fGain) * 0.82;
          oscR = Math.sin(rawR * fGain) * 0.82;
        } else {
          // "sync": hard-synced slave oscillator + detuned saw body
          const prevMaster = v.p1 - dt1;
          if (prevMaster < 0 || v.p1 < prevMaster) v.syncPhase = 0;
          const syncDt = Math.min(0.45, dt1 * (1.2 + grit * 5.2));
          v.syncPhase = (v.syncPhase + syncDt) % 1;
          const synced = blepSaw(v.syncPhase, syncDt);
          const compL = blepSaw(v.p0, dt0);
          const compR = blepSaw(v.p2, dt2);
          oscL = synced * 0.55 + compL * 0.35 * wingPan + compR * 0.35 * wingOpp;
          oscR = synced * 0.55 + compR * 0.35 * wingPan + compL * 0.35 * wingOpp;
        }

        // 3. Crossover HPF (carves clean headroom for built-in sub or external 808 Follow)
        let midL = oscL;
        let midR = oscR;
        if (xoverOn) {
          midL = stepSvf(v.svf, 0, 1, oscL, xoverCoefs.g, xoverCoefs.k, xoverCoefs.a1, xoverCoefs.a2, xoverCoefs.a3).hp;
          midR = stepSvf(v.svf, 2, 3, oscR, xoverCoefs.g, xoverCoefs.k, xoverCoefs.a1, xoverCoefs.a2, xoverCoefs.a3).hp;
        }

        // 4. Z-Plane Dual Filter + Mid-Stage Drive Sandwich (Filter A → Drive → Filter B)
        let cutEnvOct = 0;
        let morphEnvAdd = 0;
        if (modDest === "zplane") {
          cutEnvOct = modEnv * modEnvAmt * 3.2;
          morphEnvAdd = modEnv * modEnvAmt * 0.9;
        } else if (modDest === "all") {
          cutEnvOct = modEnv * modEnvAmt * 3.0;
          morphEnvAdd = modEnv * modEnvAmt * 0.85;
        } else if (modDest === "lfo-rate") {
          cutEnvOct = modEnv * modEnvAmt * 0.8;
          morphEnvAdd = modEnv * modEnvAmt * 0.45;
        }
        const cutLfoOct = lfoDest === "cutoff" ? lfoVal * 1.8 : 0;
        const effCut = clamp(baseCutoff * Math.pow(2, cutEnvOct + cutLfoOct), 65, 13500);
        const effMorph = clamp(baseMorph + morphEnvAdd + (lfoDest === "morph" ? lfoVal * 0.5 : 0), 0, 1);

        let outMidL = midL;
        let outMidR = midR;

        if (filterMode === "dual-notch") {
          const n1Hz = clamp(effCut * (0.28 + effMorph * 2.4), 90, 9000);
          const n2Hz = clamp(effCut * (2.6 - effMorph * 2.1), 110, 11000);
          const cA = svfCoefs(n1Hz, res, sr);
          const cAL = stepSvf(v.svf, 4, 5, midL, cA.g, cA.k, cA.a1, cA.a2, cA.a3).notch;
          const cA2 = svfCoefs(n1Hz * stereoFilterDelta, res, sr);
          const cAR = stepSvf(v.svf, 6, 7, midR, cA2.g, cA2.k, cA2.a1, cA2.a2, cA2.a3).notch;

          const dL = applyDrive(cAL, driveMode, effDrive);
          const dR = applyDrive(cAR, driveMode, effDrive);

          const cB = svfCoefs(n2Hz, res, sr);
          const cBL = stepSvf(v.svf, 8, 9, dL, cB.g, cB.k, cB.a1, cB.a2, cB.a3);
          const cB2 = svfCoefs(n2Hz / stereoFilterDelta, res, sr);
          const cBR = stepSvf(v.svf, 10, 11, dR, cB2.g, cB2.k, cB2.a1, cB2.a2, cB2.a3);
          outMidL = cBL.notch * 0.8 + cBL.lp * 0.22;
          outMidR = cBR.notch * 0.8 + cBR.lp * 0.22;
        } else if (filterMode === "formant") {
          const vPos = effMorph * (VOWELS.length - 1);
          const vIdx = Math.min(VOWELS.length - 2, Math.floor(vPos));
          const vFrac = vPos - vIdx;
          const cutScale = clamp(effCut / 1000, 0.55, 1.85);
          const f1 = (VOWELS[vIdx][0] * (1 - vFrac) + VOWELS[vIdx + 1][0] * vFrac) * cutScale;
          const f2 = (VOWELS[vIdx][1] * (1 - vFrac) + VOWELS[vIdx + 1][1] * vFrac) * cutScale;

          const fmtQ = clamp(2.4 + res * 0.65, 2, 10);
          const cA = svfCoefs(f1, fmtQ, sr);
          const bpA_L = stepSvf(v.svf, 4, 5, midL, cA.g, cA.k, cA.a1, cA.a2, cA.a3).bp;
          const cA2 = svfCoefs(f1 * stereoFilterDelta, fmtQ, sr);
          const bpA_R = stepSvf(v.svf, 6, 7, midR, cA2.g, cA2.k, cA2.a1, cA2.a2, cA2.a3).bp;

          const dL = applyDrive(midL * 0.45 + bpA_L * 1.15, driveMode, effDrive);
          const dR = applyDrive(midR * 0.45 + bpA_R * 1.15, driveMode, effDrive);

          const cB = svfCoefs(f2, fmtQ, sr);
          const bpB_L = stepSvf(v.svf, 8, 9, dL, cB.g, cB.k, cB.a1, cB.a2, cB.a3).bp;
          const cB2 = svfCoefs(f2 / stereoFilterDelta, fmtQ, sr);
          const bpB_R = stepSvf(v.svf, 10, 11, dR, cB2.g, cB2.k, cB2.a1, cB2.a2, cB2.a3).bp;

          outMidL = bpB_L * 0.85 + dL * 0.35;
          outMidR = bpB_R * 0.85 + dR * 0.35;
        } else if (filterMode === "bp-comb") {
          const bpQ = clamp(0.8 + res * 0.35, 0.7, 5);
          const cA = svfCoefs(effCut, bpQ, sr);
          const sA_L = stepSvf(v.svf, 4, 5, midL, cA.g, cA.k, cA.a1, cA.a2, cA.a3);
          const cA2 = svfCoefs(effCut * stereoFilterDelta, bpQ, sr);
          const sA_R = stepSvf(v.svf, 6, 7, midR, cA2.g, cA2.k, cA2.a1, cA2.a2, cA2.a3);

          const dL = applyDrive(sA_L.bp * 0.72 + sA_L.lp * 0.42, driveMode, effDrive);
          const dR = applyDrive(sA_R.bp * 0.72 + sA_R.lp * 0.42, driveMode, effDrive);

          const delaySec = 0.0012 + effMorph * 0.012;
          const delSamplesL = clamp(delaySec * sr, 4, COMB_BUF_SIZE - 4);
          const delSamplesR = clamp(delaySec * stereoFilterDelta * sr, 4, COMB_BUF_SIZE - 4);

          const readComb = (buf, dSamp) => {
            const pos = v.combIdx - dSamp;
            const i0 = (Math.floor(pos) + COMB_BUF_SIZE * 2) % COMB_BUF_SIZE;
            const i1 = (i0 + 1) % COMB_BUF_SIZE;
            const frac = pos - Math.floor(pos);
            return buf[i0] * (1 - frac) + buf[i1] * frac;
          };

          const delL = readComb(v.combL, delSamplesL);
          const delR = readComb(v.combR, delSamplesR);
          const fb = clamp((res - 0.5) / 14, 0.12, 0.76);
          v.combLpL += 0.55 * (delL - v.combLpL);
          v.combLpR += 0.55 * (delR - v.combLpR);
          v.combL[v.combIdx] = Math.tanh(dL + v.combLpL * fb);
          v.combR[v.combIdx] = Math.tanh(dR + v.combLpR * fb);
          v.combIdx = (v.combIdx + 1) % COMB_BUF_SIZE;

          const norm = 1 / (1 + fb * 0.65);
          outMidL = (dL * 0.55 + delL * 0.7) * norm;
          outMidR = (dR * 0.55 + delR * 0.7) * norm;
        } else if (filterMode === "phaser") {
          const phFreq = clamp(180 * Math.pow(18, effMorph), 80, sr * 0.35);
          const tL = Math.tan((Math.PI * phFreq) / sr);
          const cL = (tL - 1) / (tL + 1);
          const tR = Math.tan((Math.PI * phFreq * stereoFilterDelta) / sr);
          const cR = (tR - 1) / (tR + 1);
          const phFb = clamp((res - 0.5) / 14, 0.1, 0.7);

          let xL = midL + Math.tanh(v.phFbL) * phFb;
          let xR = midR + Math.tanh(v.phFbR) * phFb;
          for (let s = 0; s < 4; s++) {
            const yL = cL * xL + v.apL[s];
            v.apL[s] = xL - cL * yL;
            xL = yL;
            const yR = cR * xR + v.apR[s];
            v.apR[s] = xR - cR * yR;
            xR = yR;
          }
          v.phFbL = xL;
          v.phFbR = xR;
          const phL = (midL + xL) * 0.55;
          const phR = (midR + xR) * 0.55;

          const dL = applyDrive(phL, driveMode, effDrive);
          const dR = applyDrive(phR, driveMode, effDrive);

          const cB = svfCoefs(effCut, clamp(res * 0.5, 0.7, 5), sr);
          outMidL = stepSvf(v.svf, 8, 9, dL, cB.g, cB.k, cB.a1, cB.a2, cB.a3).lp;
          const cB2 = svfCoefs(effCut / stereoFilterDelta, clamp(res * 0.5, 0.7, 5), sr);
          outMidR = stepSvf(v.svf, 10, 11, dR, cB2.g, cB2.k, cB2.a1, cB2.a2, cB2.a3).lp;
        } else {
          // "lp-notch" (signature C4C / E-mu Z-Plane sweep)
          const notchHz = clamp(effCut * (0.4 + effMorph * 2.8), 80, 11000);
          const lpHz = clamp(effCut * (1.75 - effMorph * 0.85), 80, 13000);

          const cA = svfCoefs(notchHz, res, sr);
          const nL = stepSvf(v.svf, 4, 5, midL, cA.g, cA.k, cA.a1, cA.a2, cA.a3).notch;
          const cA2 = svfCoefs(notchHz * stereoFilterDelta, res, sr);
          const nR = stepSvf(v.svf, 6, 7, midR, cA2.g, cA2.k, cA2.a1, cA2.a2, cA2.a3).notch;

          const dL = applyDrive(nL, driveMode, effDrive);
          const dR = applyDrive(nR, driveMode, effDrive);

          const cB = svfCoefs(lpHz, clamp(0.75 + res * 0.45, 0.7, 5.5), sr);
          outMidL = stepSvf(v.svf, 8, 9, dL, cB.g, cB.k, cB.a1, cB.a2, cB.a3).lp;
          const cB2 = svfCoefs(lpHz / stereoFilterDelta, clamp(0.75 + res * 0.45, 0.7, 5.5), sr);
          outMidR = stepSvf(v.svf, 10, 11, dR, cB2.g, cB2.k, cB2.a1, cB2.a2, cB2.a3).lp;
        }

        const midEnvScale = (1 - midSwell) + midSwell * modEnv;
        const midGain = ampEnv * midEnvScale * voiceAmp * 0.5;
        const sL = outMidL * midGain * v.panL + subOut * voiceAmp * 0.7071;
        const sR = outMidR * midGain * v.panR + subOut * voiceAmp * 0.7071;
        outL[i] += sL;
        if (outR) outR[i] += sR;
      }
    }

    this._lfoPhase = (lfoStartPhase + lfoInc * blockSize) % 1;

    for (let i = 0; i < blockSize; i++) {
      outL[i] = softLimit(outL[i]);
      if (outR) outR[i] = softLimit(outR[i]);
    }
    return true;
  }
}

if (typeof registerProcessor === "function") {
  registerProcessor("wam-synth-neuro", SynthNeuroProcessor);
}
