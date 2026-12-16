/**
 * SynthFMProcessor — 4-operator Phase-Modulation (PM) polyphonic FM synthesizer.
 *
 * Replaces linear AudioParam FM with true audio-rate Phase Modulation, 1-sample
 * DX7-style feedback, 4 operator algorithms (2op, stack, tine, dual), 7 band-friendly
 * operator waveforms, velocity-to-index scaling, harmonic ratio snapping, and
 * sample-accurate trigger scheduling.
 */

const TAU = Math.PI * 2;
const MAX_VOICES = 12;
const HARMONIC_RATIOS = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8];

function snapHarmonic(ratio) {
  let best = HARMONIC_RATIOS[0];
  let bestDist = Math.abs(ratio - best);
  for (let i = 1; i < HARMONIC_RATIOS.length; i++) {
    const d = Math.abs(ratio - HARMONIC_RATIOS[i]);
    if (d < bestDist) {
      bestDist = d;
      best = HARMONIC_RATIOS[i];
    }
  }
  return best;
}

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function softLimit(x) {
  const a = x < 0 ? -x : x;
  if (a <= 0.8) return x;
  const y = 0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2);
  return x < 0 ? -y : y;
}

function nyquistRollOff(freqHz, sr) {
  const lo = sr * 0.14;
  const hi = sr * 0.34;
  if (freqHz <= lo) return 1;
  if (freqHz >= hi) return 0;
  return 1 - (freqHz - lo) / (hi - lo);
}

function evalWave(type, phase) {
  const p = phase - Math.floor(phase);
  switch (type) {
    case "triangle":
      return p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
    case "sawtooth":
      return 2 * p - 1;
    case "square":
      return Math.tanh(8 * Math.sin(TAU * p));
    case "halfSine":
      return p < 0.5 ? Math.sin(TAU * p) * 1.4 - 0.45 : -0.45;
    case "absSine":
      return Math.abs(Math.sin(TAU * p)) * 1.5707963 - 1.0;
    case "pulseSine":
      return p < 0.5 ? Math.sin(2 * TAU * p) : 0;
    case "sine":
    default:
      return Math.sin(TAU * p);
  }
}

function evalLfo(shape, phase) {
  const p = phase - Math.floor(phase);
  switch (shape) {
    case "triangle":
      return p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
    case "sawtooth":
      return 2 * p - 1;
    case "square":
      return p < 0.5 ? 1 : -1;
    case "sine":
    default:
      return Math.sin(TAU * p);
  }
}

/**
 * Sample-accurate gated ADSR envelope evaluated at offset `elapsedSamples`
 * since voice start, with gate release at `holdSamples`.
 */
function evalADSR(elapsedSamples, holdSamples, sr, atkSec, decSec, susLevel, relSec) {
  const atkS = Math.max(1, atkSec * sr);
  const decS = Math.max(1, decSec * sr);
  const relS = Math.max(1, relSec * sr);

  if (elapsedSamples < 0) return 0;

  if (elapsedSamples < holdSamples) {
    if (elapsedSamples < atkS) {
      return elapsedSamples / atkS;
    }
    const afterAtk = elapsedSamples - atkS;
    if (afterAtk < decS) {
      return 1 + (susLevel - 1) * (afterAtk / decS);
    }
    return susLevel;
  }

  // Level reached at release point (analog gated behavior)
  let relStartLevel;
  if (holdSamples < atkS) {
    relStartLevel = holdSamples / atkS;
  } else if (holdSamples < atkS + decS) {
    relStartLevel = 1 + (susLevel - 1) * ((holdSamples - atkS) / decS);
  } else {
    relStartLevel = susLevel;
  }

  const relElapsed = elapsedSamples - holdSamples;
  if (relElapsed >= relS) return 0;
  return relStartLevel * (1 - relElapsed / relS);
}

const BaseProcessor = typeof AudioWorkletProcessor !== "undefined" ? AudioWorkletProcessor : class {};

class SynthFMProcessor extends BaseProcessor {
  constructor() {
    super();
    this._dead = false;
    this._queue = [];
    this._voices = Array.from({ length: MAX_VOICES }, () => ({
      active: false,
      noteKey: 0,
      startSample: 0,
      holdSamples: 0,
      endSample: 0,
      age: 0,
      p1: 0,
      p2: 0,
      p3: 0,
      p4: 0,
      pSub: 0,
      fb1: 0,
      fb2: 0,
      baseFreq: 440,
      midi: 60,
      detuneRatio: 1,
      panL: 0.7071,
      panR: 0.7071,
      gainScale: 1,
      velocity: 0.85,
      params: {},
    }));
    this._voiceSeq = 0;
    this._lfoPhase = 0;
    this._liveParams = {
      lfoInterval: 0,
      lfoShape: "sine",
      lfoDepth: 0,
      lfoDest: "filter",
      bpm: 120,
    };

    this.port.onmessage = (e) => {
      const msg = e.data;
      if (!msg) return;
      if (msg.type === "destroy") {
        this._dead = true;
        this._queue.length = 0;
        for (const v of this._voices) v.active = false;
        return;
      }
      if (msg.type === "params" && msg.params) {
        Object.assign(this._liveParams, msg.params);
        return;
      }
      if (msg.type === "trigger" || msg.type === "noteOff") {
        this._queue.push(msg);
        if (this._queue.length > 256) this._queue.shift();
      }
    };
  }

  _allocVoice(startSample) {
    let oldest = this._voices[0];
    for (let i = 0; i < MAX_VOICES; i++) {
      const v = this._voices[i];
      if (!v.active) return v;
      if (v.age < oldest.age) oldest = v;
    }
    oldest.active = false;
    oldest.startSample = startSample;
    return oldest;
  }

  _spawnVoice(msg, startSample) {
    const v = this._allocVoice(startSample);
    const p = msg.params || {};
    const sr = sampleRate;
    const isSustain = !!msg.sustain || msg.holdSec == null || !Number.isFinite(msg.holdSec);
    const holdSec = isSustain ? 0.25 : Math.max(0.02, msg.holdSec);
    const maxRel = Math.max(p.release ?? 0.35, p.modRelease ?? 0.25, p.op3Decay ?? 0.2);

    v.active = true;
    v.age = ++this._voiceSeq;
    v.noteKey = msg.noteKey ?? msg.midi ?? 0;
    v.startSample = startSample;
    v.holdSamples = isSustain ? Infinity : Math.max(1, Math.round(holdSec * sr));
    v.endSample = isSustain ? Infinity : startSample + v.holdSamples + Math.round((maxRel + 0.04) * sr);

    v.p1 = 0;
    v.p2 = 0;
    v.p3 = 0;
    v.p4 = 0;
    v.pSub = 0;
    v.fb1 = 0;
    v.fb2 = 0;

    v.midi = msg.midi ?? 60;
    v.baseFreq = midiToFreq(v.midi);
    const totalDetune = (p.detune ?? 0) + (msg.detune ?? 0);
    v.detuneRatio = Math.pow(2, totalDetune / 1200);

    const pan = Math.max(-1, Math.min(1, msg.pan ?? 0));
    const angle = (pan + 1) * 0.25 * Math.PI;
    v.panL = Math.cos(angle);
    v.panR = Math.sin(angle);

    v.gainScale = msg.gainScale ?? 1;
    v.velocity = Math.max(0.05, Math.min(1, msg.velocity ?? 0.85));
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

    // Drain due triggers into voice pool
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
      for (const v of this._voices) {
        if (!v.active) continue;
        if (msg.noteKey == null || v.noteKey === msg.noteKey) {
          const relSample = Math.max(v.startSample + 1, sample);
          const nextHold = Math.min(v.holdSamples, relSample - v.startSample);
          v.holdSamples = nextHold;
          const p = v.params || {};
          const maxRel = Math.max(p.release ?? 0.35, p.modRelease ?? 0.25, p.op3Decay ?? 0.2);
          v.endSample = v.startSample + nextHold + Math.round((maxRel + 0.04) * sr);
        }
      }
    }

    // LFO setup
    const live = this._liveParams;
    const lfoBeats = live.lfoInterval ?? 0;
    const bpm = live.bpm ?? 120;
    const lfoFreq = lfoBeats > 0 && bpm > 0 ? 1 / (lfoBeats * (60 / bpm)) : 0;
    const lfoInc = lfoFreq / sr;
    const lfoShape = live.lfoShape || "sine";
    const lfoDepth = live.lfoDepth ?? 0;
    const lfoDest = live.lfoDest || "filter";

    // Precompute block-level LFO if audio-rate isn't needed, or run per-sample inside voice loop
    // Run per-sample LFO phase across block
    let anyActive = false;
    for (let vi = 0; vi < MAX_VOICES; vi++) {
      if (this._voices[vi].active) {
        anyActive = true;
        break;
      }
    }
    if (!anyActive) {
      this._lfoPhase = (this._lfoPhase + lfoInc * blockSize) % 1;
      return true;
    }

    // Generate LFO buffer for the block once
    const lfoStartPhase = this._lfoPhase;

    for (let vi = 0; vi < MAX_VOICES; vi++) {
      const v = this._voices[vi];
      if (!v.active) continue;

      const p = v.params;
      const algo = p.algorithm || "2op";
      const carWave = p.carrierWaveform || "sine";
      const modWave = p.modWaveform || "sine";
      const carRatio = p.carrierRatio ?? 1;
      const rawModRatio = p.modRatio ?? 2;
      const modRatio = (p.ratioMode === "harmonic" ? snapHarmonic(rawModRatio) : rawModRatio) + (p.modFine ?? 0);
      const op3Ratio = p.op3Ratio ?? 1;
      const baseModIndex = p.modIndex ?? 2.5;
      const baseOp3Index = p.op3Index ?? 0;
      const velToMod = p.velToMod ?? 0;
      const velModScale = 1 - velToMod + velToMod * v.velocity;
      const kls = Math.max(0.38, Math.min(1, 1 - Math.max(0, (v.midi - 60) / 48) * 0.52));
      const drive = Math.max(0, p.drive ?? 0);
      const driveGain = 1 + drive * 2.4;
      const driveNorm = drive > 0.005 ? 1 / Math.tanh(driveGain) : 1;

      const subLevel = p.subLevel ?? 0;
      const atk = p.attack ?? 0.005;
      const dec = p.decay ?? 0.25;
      const sus = p.sustain ?? 0.4;
      const rel = p.release ?? 0.35;

      const mAtk = p.modAttack ?? 0.002;
      const mDec = p.modDecay ?? 0.25;
      const mSus = p.modSustain ?? 0.15;
      const mRel = p.modRelease ?? 0.25;

      const op3Dec = p.op3Decay ?? 0.2;
      const op3Sus = algo === "tine" ? 0 : mSus * 0.6;
      const op3Rel = algo === "tine" ? Math.max(rel, op3Dec) : mRel;

      const baseFreq = v.baseFreq * v.detuneRatio;
      const carFreq = baseFreq * carRatio;
      const modFreq = baseFreq * Math.max(0.05, modRatio);
      const op3EffRatio = algo === "stack" ? Math.min(8, op3Ratio) : op3Ratio;
      const op3Freq = baseFreq * op3EffRatio;
      const op4EffRatio = algo === "tine" ? 1 : Math.min(8, op3Ratio * 0.5 + 1);
      const op4Freq = baseFreq * op4EffRatio;

      const carNyq = carFreq < sr * 0.42 ? 1 : 0;
      const nyq2 = nyquistRollOff(modFreq, sr);
      const nyq3 = nyquistRollOff(op3Freq, sr);
      const nyq4 = nyquistRollOff(op4Freq, sr);
      const fbNyq = nyquistRollOff(algo === "stack" ? op4Freq : modFreq, sr);

      const fbParam = Math.max(0, p.feedback ?? 0);
      const fbRadians = (
        fbParam <= 100
          ? (fbParam / 100) * 0.72
          : 0.72 + Math.min(1, (fbParam - 100) / 900) * 0.78
      ) * fbNyq;
      const fbCycles = fbRadians / TAU;

      const baseCarInc = carFreq / sr;
      const baseModInc = modFreq / sr;
      const baseOp3Inc = op3Freq / sr;
      const baseOp4Inc = op4Freq / sr;
      const baseSubInc = (baseFreq * 0.5) / sr;

      const ampGain = v.gainScale * (0.4 + 0.6 * v.velocity);

      for (let i = 0; i < blockSize; i++) {
        const curSample = blockStartSample + i;
        if (curSample < v.startSample) continue;
        if (curSample >= v.endSample) {
          v.active = false;
          break;
        }

        const elapsed = curSample - v.startSample;
        const envCar = evalADSR(elapsed, v.holdSamples, sr, atk, dec, sus, rel);
        if (elapsed > v.holdSamples && envCar <= 0) {
          v.active = false;
          break;
        }

        const envMod = evalADSR(elapsed, v.holdSamples, sr, mAtk, mDec, mSus, mRel);
        const envOp3 = evalADSR(elapsed, v.holdSamples, sr, 0.001, op3Dec, op3Sus, op3Rel);

        let lfoVal = 0;
        if (lfoInc > 0 && lfoDepth > 0) {
          lfoVal = evalLfo(lfoShape, lfoStartPhase + i * lfoInc);
        }

        const pitchMul = lfoDest === "pitch" && lfoDepth > 0
          ? Math.pow(2, (lfoVal * (lfoDepth / 4000) * 0.5) / 12)
          : 1;

        const modLfoBoost = lfoDest === "modIndex" && lfoDepth > 0
          ? lfoVal * (lfoDepth / 4000) * 3.5
          : 0;

        const idx2 = Math.max(0, (baseModIndex + modLfoBoost) * velModScale * envMod * kls * nyq2);
        const idx3 = Math.max(0, baseOp3Index * velModScale * envOp3 * kls);
        const fb = 0.5 * (v.fb1 + v.fb2) * fbCycles;

        let sample = 0;
        if (algo === "stack") {
          // 4 -> 3 -> 2 -> 1
          const m4 = evalWave(modWave, v.p4 + fb);
          v.fb2 = v.fb1;
          v.fb1 = m4;
          const m3 = evalWave(modWave, v.p3 + m4 * (idx3 * 0.35 * nyq4 / TAU));
          const m2 = evalWave(modWave, v.p2 + m3 * (idx3 * 0.5 * nyq3 / TAU));
          sample = evalWave(carWave, v.p1 + m2 * (idx2 / TAU)) * envCar * carNyq;
        } else if (algo === "tine") {
          // Parallel body (2 -> 1) + glassy tine (4 -> 3)
          const m2 = evalWave(modWave, v.p2 + fb);
          v.fb2 = v.fb1;
          v.fb1 = m2;
          const body = evalWave(carWave, v.p1 + m2 * (idx2 / TAU)) * envCar * carNyq;
          const m4 = Math.sin(TAU * v.p4);
          const tineNyq = op3Freq < sr * 0.42 ? nyq3 : 0;
          const tine = Math.sin(TAU * (v.p3 + m4 * (idx3 * 0.35 / TAU))) * envOp3 * Math.min(1, baseOp3Index / 4) * tineNyq;
          sample = (body + tine * 0.28) * 0.85;
        } else if (algo === "dual") {
          // (2 + 3) -> 1
          const m2 = evalWave(modWave, v.p2 + fb);
          v.fb2 = v.fb1;
          v.fb1 = m2;
          const m3 = evalWave(modWave, v.p3);
          sample = evalWave(carWave, v.p1 + (m2 * idx2 + m3 * idx3 * nyq3) / TAU) * envCar * carNyq;
        } else {
          // Classic 2-op: 2(fb) -> 1
          const m2 = evalWave(modWave, v.p2 + fb);
          v.fb2 = v.fb1;
          v.fb1 = m2;
          sample = evalWave(carWave, v.p1 + m2 * (idx2 / TAU)) * envCar * carNyq;
        }

        if (subLevel > 0.005) {
          sample += Math.sin(TAU * v.pSub) * (subLevel * 0.55 * envCar);
        }

        if (drive > 0.005) {
          sample = Math.tanh(sample * driveGain) * driveNorm;
        }

        const out = sample * ampGain * 0.46;
        outL[i] += out * v.panL;
        if (outR) outR[i] += out * v.panR;

        v.p1 = (v.p1 + baseCarInc * pitchMul) % 1;
        v.p2 = (v.p2 + baseModInc * pitchMul) % 1;
        v.p3 = (v.p3 + baseOp3Inc * pitchMul) % 1;
        v.p4 = (v.p4 + baseOp4Inc * pitchMul) % 1;
        v.pSub = (v.pSub + baseSubInc * pitchMul) % 1;
      }
    }

    this._lfoPhase = (lfoStartPhase + lfoInc * blockSize) % 1;

    // Gentle safety clip on summed polyphonic output
    for (let i = 0; i < blockSize; i++) {
      outL[i] = softLimit(outL[i]);
      if (outR) outR[i] = softLimit(outR[i]);
    }
    return true;
  }
}

if (typeof registerProcessor === "function") {
  registerProcessor("wam-synth-fm", SynthFMProcessor);
}
