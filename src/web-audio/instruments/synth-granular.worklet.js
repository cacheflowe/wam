/**
 * SynthGranularProcessor — Polyphonic stereo granular cloud AudioWorklet.
 *
 * Reads micro-grains (Hann / Triangle / Tukey / Exponential windows) from the
 * active stereo PCM buffer, with position spray, scan drift, freeze, octave
 * shimmer, reverse probability, stereo scatter, and gated vs drone modes.
 */

const TAU = Math.PI * 2;
const MAX_GRAINS = 48;
const MAX_VOICES = 6;

function wrap01(x) {
  const f = x - Math.floor(x);
  return f < 0 ? f + 1 : f;
}

function softLimit(x) {
  const a = x < 0 ? -x : x;
  if (a <= 0.8) return x;
  const y = 0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2);
  return x < 0 ? -y : y;
}

function evalWindow(shape, t) {
  if (t <= 0 || t >= 1) return 0;
  switch (shape) {
    case "triangle":
      return t < 0.5 ? t * 2 : (1 - t) * 2;
    case "tukey": {
      const edge = 0.25;
      if (t < edge) return 0.5 * (1 - Math.cos((Math.PI * t) / edge));
      if (t > 1 - edge) return 0.5 * (1 - Math.cos((Math.PI * (1 - t)) / edge));
      return 1;
    }
    case "exp": {
      const atk = 0.05;
      if (t < atk) return t / atk;
      return Math.exp(-5.5 * ((t - atk) / (1 - atk)));
    }
    case "hann":
    default:
      return 0.5 * (1 - Math.cos(TAU * t));
  }
}

function evalADSR(elapsedSamples, holdSamples, sr, atkSec, decSec, susLevel, relSec) {
  const atkS = Math.max(1, atkSec * sr);
  const decS = Math.max(1, decSec * sr);
  const relS = Math.max(1, relSec * sr);
  if (elapsedSamples < 0) return 0;
  if (elapsedSamples < holdSamples) {
    if (elapsedSamples < atkS) return elapsedSamples / atkS;
    const afterAtk = elapsedSamples - atkS;
    if (afterAtk < decS) return 1 + (susLevel - 1) * (afterAtk / decS);
    return susLevel;
  }
  let relStart;
  if (holdSamples < atkS) relStart = holdSamples / atkS;
  else if (holdSamples < atkS + decS) relStart = 1 + (susLevel - 1) * ((holdSamples - atkS) / decS);
  else relStart = susLevel;
  const relElapsed = elapsedSamples - holdSamples;
  if (relElapsed >= relS) return 0;
  return relStart * (1 - relElapsed / relS);
}

const BaseProcessor = typeof AudioWorkletProcessor !== "undefined" ? AudioWorkletProcessor : class {};

class SynthGranularProcessor extends BaseProcessor {
  constructor() {
    super();
    this._dead = false;
    this._queue = [];
    this._rngState = 0x9e3779b9;
    this._voiceSeq = 0;
    this._grainSeq = 0;

    // Fallback tiny silent-safe tone until buffer message arrives
    this._bufL = new Float32Array(1024);
    this._bufR = new Float32Array(1024);
    this._bufLen = 1024;
    this._bufRate = 44100;

    this._params = {
      playMode: "gated",
      position: 0.25,
      spray: 0.18,
      grainSize: 0.12,
      density: 14,
      windowShape: "hann",
      scanSpeed: 0.05,
      freeze: false,
      pitchSpread: 0.08,
      shimmer: 0.2,
      reverseChance: 0.15,
      stereoSpread: 0.65,
      rootMidi: 60,
      attack: 0.08,
      decay: 0.4,
      sustain: 0.85,
      release: 0.85,
    };

    this._voices = Array.from({ length: MAX_VOICES }, (_, id) => ({
      id,
      active: false,
      age: 0,
      isDrone: false,
      startSample: 0,
      holdSamples: 0,
      endSample: 0,
      notePitchRatio: 1,
      gainScale: 1,
      velocity: 0.85,
      scanPos: 0.25,
      spawnAccum: 0,
      envLevel: 0,
    }));

    this._grains = Array.from({ length: MAX_GRAINS }, () => ({
      active: false,
      age: 0,
      voiceId: 0,
      readPos: 0,
      stepInc: 1,
      elapsed: 0,
      totalSamples: 1,
      panL: 0.7071,
      panR: 0.7071,
      amp: 0.5,
      shape: "hann",
    }));

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.type === "destroy") {
        this._dead = true;
        this._queue.length = 0;
        for (const v of this._voices) v.active = false;
        for (const g of this._grains) g.active = false;
        return;
      }
      if (msg.type === "reset") {
        this._queue.length = 0;
        for (const v of this._voices) v.active = false;
        for (const g of this._grains) g.active = false;
        return;
      }
      if (msg.type === "buffer" && msg.left) {
        this._bufL = msg.left;
        this._bufR = msg.right || msg.left;
        this._bufLen = Math.max(1, this._bufL.length);
        this._bufRate = msg.sampleRate || 44100;
        return;
      }
      if (msg.type === "params" && msg.params) {
        Object.assign(this._params, msg.params);
        if (this._params.playMode !== "drone") {
          for (const v of this._voices) {
            if (v.active && v.isDrone) v.isDrone = false;
          }
        }
        return;
      }
      if (msg.type === "trigger" || msg.type === "noteOff") {
        this._queue.push(msg);
        if (this._queue.length > 128) this._queue.shift();
      }
    };
  }

  _rand() {
    let x = this._rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this._rngState = x >>> 0;
    return this._rngState / 4294967296;
  }

  _allocVoice(isDrone) {
    if (isDrone) {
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

  _allocGrain() {
    let oldest = this._grains[0];
    for (let i = 0; i < MAX_GRAINS; i++) {
      const g = this._grains[i];
      if (!g.active) return g;
      if (g.age < oldest.age) oldest = g;
    }
    return oldest;
  }

  _spawnGrain(v, effDensity) {
    if (this._bufLen <= 1) return;
    const p = this._params;
    const sr = sampleRate;
    const g = this._allocGrain();

    const grainSamples = Math.max(64, Math.min(Math.round(sr * 0.5), Math.round((p.grainSize ?? 0.12) * sr)));
    const jitter = (this._rand() - 0.5) * (p.spray ?? 0.15);
    const posNorm = wrap01(v.scanPos + jitter);
    const reverse = this._rand() < (p.reverseChance ?? 0);
    const pitchSemis =
      (this._rand() * 2 - 1) * (p.pitchSpread ?? 0) * 6 +
      (this._rand() < (p.shimmer ?? 0) ? 12 : 0);
    const rate = v.notePitchRatio * (this._bufRate / sr) * Math.pow(2, pitchSemis / 12);

    const pan = (this._rand() * 2 - 1) * (p.stereoSpread ?? 0.6);
    const angle = (pan + 1) * 0.25 * Math.PI;

    const densityNorm = 1 / Math.sqrt(Math.max(1, effDensity * (grainSamples / sr)));

    g.active = true;
    g.age = ++this._grainSeq;
    g.voiceId = v.id;
    g.readPos = posNorm * this._bufLen;
    g.stepInc = reverse ? -rate : rate;
    g.elapsed = 0;
    g.totalSamples = grainSamples;
    g.panL = Math.cos(angle);
    g.panR = Math.sin(angle);
    g.amp = densityNorm * v.gainScale * (0.35 + 0.65 * v.velocity) * 2.0;
    g.shape = p.windowShape || "hann";
  }

  _spawnVoice(msg, startSample) {
    if (msg.params) Object.assign(this._params, msg.params);
    const p = this._params;
    const isDrone = p.playMode === "drone";
    const isSustain = isDrone || !!msg.sustain || msg.holdSec == null || !Number.isFinite(msg.holdSec);
    const v = this._allocVoice(isDrone);
    const holdSec = isSustain ? 0.35 : Math.max(0.02, msg.holdSec);
    const relSec = Math.max(0.04, p.release ?? 0.85);
    const rootMidi = p.rootMidi ?? 60;
    const midi = msg.midi ?? rootMidi;

    v.active = true;
    v.age = ++this._voiceSeq;
    v.noteKey = msg.noteKey ?? msg.midi ?? rootMidi;
    v.isDrone = isDrone;
    v.startSample = startSample;
    v.holdSamples = isSustain ? Infinity : Math.max(1, Math.round(holdSec * sampleRate));
    v.endSample = isSustain ? Infinity : startSample + v.holdSamples + Math.round((relSec + 0.08) * sampleRate);
    v.notePitchRatio = Math.pow(2, (midi - rootMidi) / 12);
    v.gainScale = msg.gainScale ?? 1;
    v.velocity = Math.max(0.05, Math.min(1, msg.velocity ?? 0.85));
    v.scanPos = p.position ?? 0.25;
    v.spawnAccum = 0;
    v.envLevel = isDrone ? Math.max(v.envLevel, 0.2) : 0;

    // Trigger an immediate grain so attack is sample-accurate
    this._spawnGrain(v, Math.max(1, p.density ?? 14));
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
        const atSample = Math.max(blockStartSample, trigSample);
        if (msg.type === "noteOff") dueOffs.push({ msg, sample: atSample });
        else this._spawnVoice(msg, atSample);
      } else {
        remaining.push(msg);
      }
    }
    this._queue = remaining;
    for (const { msg, sample } of dueOffs) {
      const relSec = Math.max(0.04, this._params.release ?? 0.85);
      for (const v of this._voices) {
        if (!v.active || v.isDrone) continue;
        if (msg.noteKey == null || v.noteKey === msg.noteKey) {
          const relSample = Math.max(v.startSample + 1, sample);
          const nextHold = Math.min(v.holdSamples, relSample - v.startSample);
          v.holdSamples = nextHold;
          v.endSample = v.startSample + nextHold + Math.round((relSec + 0.08) * sr);
        }
      }
    }

    const p = this._params;
    let activeVoices = 0;
    for (let vi = 0; vi < MAX_VOICES; vi++) {
      if (this._voices[vi].active) activeVoices++;
    }

    if (activeVoices > 0) {
      const baseDensity = Math.max(1, p.density ?? 14);
      const effDensity = baseDensity / Math.sqrt(activeVoices);
      const spawnInterval = sr / effDensity;
      const scanStep = p.freeze ? 0 : (p.scanSpeed ?? 0) / sr;
      const atk = Math.max(0.005, p.attack ?? 0.08);
      const dec = Math.max(0.02, p.decay ?? 0.4);
      const sus = Math.max(0, Math.min(1, p.sustain ?? 0.85));
      const rel = Math.max(0.05, p.release ?? 0.85);

      for (let vi = 0; vi < MAX_VOICES; vi++) {
        const v = this._voices[vi];
        if (!v.active) continue;

        if (v.isDrone) {
          v.envLevel = Math.min(1, v.envLevel + blockSize / Math.max(1, atk * sr));
          if (p.freeze) {
            v.scanPos = p.position ?? 0.25;
          } else {
            v.scanPos = wrap01(v.scanPos + scanStep * blockSize);
          }
          v.spawnAccum += blockSize;
          while (v.spawnAccum >= spawnInterval) {
            v.spawnAccum -= spawnInterval;
            this._spawnGrain(v, effDensity);
          }
          continue;
        }

        const midSample = blockStartSample + (blockSize >> 1);
        const elapsed = midSample - v.startSample;
        if (elapsed >= 0) {
          if (midSample >= v.endSample) {
            v.active = false;
            continue;
          }
          v.envLevel = evalADSR(elapsed, v.holdSamples, sr, atk, dec, sus, rel);
          if (elapsed > v.holdSamples && v.envLevel <= 0.0005) {
            v.active = false;
            continue;
          }
          if (p.freeze) {
            v.scanPos = p.position ?? 0.25;
          } else {
            v.scanPos = wrap01(v.scanPos + scanStep * blockSize);
          }
          v.spawnAccum += blockSize;
          while (v.spawnAccum >= spawnInterval) {
            v.spawnAccum -= spawnInterval;
            this._spawnGrain(v, effDensity);
          }
        }
      }
    }

    // Render all active grains
    const bufL = this._bufL;
    const bufR = this._bufR;
    const len = this._bufLen;

    for (let gi = 0; gi < MAX_GRAINS; gi++) {
      const g = this._grains[gi];
      if (!g.active) continue;
      const v = this._voices[g.voiceId];
      const vEnv = v && v.active ? v.envLevel : 0;
      if (vEnv <= 0.0001 && !v?.active) {
        // Still allow grain window to finish gently if voice released mid-grain
      }
      const envScale = v && v.active ? Math.max(0.05, vEnv) : 0.15;

      for (let i = 0; i < blockSize; i++) {
        if (g.elapsed >= g.totalSamples) {
          g.active = false;
          break;
        }
        const t = g.elapsed / g.totalSamples;
        const w = evalWindow(g.shape, t);

        // Wrapped linear interpolation read
        let r = g.readPos % len;
        if (r < 0) r += len;
        const i0 = Math.floor(r);
        const i1 = i0 + 1 >= len ? 0 : i0 + 1;
        const frac = r - i0;
        const sL = bufL[i0] * (1 - frac) + bufL[i1] * frac;
        const sR = bufR[i0] * (1 - frac) + bufR[i1] * frac;

        const gain = w * g.amp * envScale;
        outL[i] += sL * gain * g.panL;
        if (outR) outR[i] += sR * gain * g.panR;

        g.readPos += g.stepInc;
        g.elapsed++;
      }
    }

    for (let i = 0; i < blockSize; i++) {
      outL[i] = softLimit(outL[i]);
      if (outR) outR[i] = softLimit(outR[i]);
    }
    return true;
  }
}

if (typeof registerProcessor === "function") {
  registerProcessor("wam-synth-granular", SynthGranularProcessor);
}
