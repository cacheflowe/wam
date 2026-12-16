/**
 * SynthModalProcessor — Physical Modeling Resonator AudioWorklet.
 *
 * Three acoustic resonator models inspired by Karplus-Strong & Mutable Rings:
 *   - "string": Extended waveguide with phase-delay-compensated tuning,
 *               pick-position comb, dispersion allpass, and sympathetic octave tap.
 *   - "modal":  12-mode coupled resonant filter bank morphing across harmonic,
 *               membrane/tabla, plate/marimba, and bell/glass geometries.
 *   - "bowed":  Continuous pitch-coupled stick-slip bow waveguide with breath noise.
 *
 * Supports `tuned` ("Tone Lock"): locks partials/stiffness to concert pitch
 * with strong fundamental for melodic synth play, or leaves raw acoustic/inharmonic
 * ratios for percussive textures.
 */

const TAU = Math.PI * 2;
const MAX_VOICES = 8;
const DELAY_BUF_SIZE = 4096;
const NUM_MODES = 12;

const MODE_TABLES = [
  // 0.00: Harmonic / Wood / String
  [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  // 0.33: Membrane / Tabla / Hand drum
  [1, 1.593, 2.136, 2.295, 2.653, 2.917, 3.155, 3.501, 3.6, 3.652, 4.06, 4.154],
  // 0.66: Marimba / Metal bar / Plate
  [1, 2.756, 3.93, 5.404, 6.81, 8.933, 10.2, 13.34, 15.1, 17.8, 20.4, 23.1],
  // 1.00: Bell / Singing glass bowl
  [1, 1.504, 2.008, 2.41, 2.99, 3.52, 4.18, 4.86, 5.61, 6.42, 7.31, 8.24],
];

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function softLimit(x) {
  const a = x < 0 ? -x : x;
  if (a <= 0.8) return x;
  const y = 0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2);
  return x < 0 ? -y : y;
}

function interpModeRatio(structure, k) {
  const s = Math.max(0, Math.min(1, structure)) * (MODE_TABLES.length - 1);
  const idx = Math.min(MODE_TABLES.length - 2, Math.floor(s));
  const frac = s - idx;
  return MODE_TABLES[idx][k] * (1 - frac) + MODE_TABLES[idx + 1][k] * frac;
}

const BaseProcessor = typeof AudioWorkletProcessor !== "undefined" ? AudioWorkletProcessor : class {};

class SynthModalProcessor extends BaseProcessor {
  constructor() {
    super();
    this._dead = false;
    this._queue = [];
    this._rngState = 0x13579bdf;
    this._voiceSeq = 0;

    this._voices = Array.from({ length: MAX_VOICES }, () => ({
      active: false,
      age: 0,
      startSample: 0,
      holdSamples: 0,
      endSample: 0,
      baseFreq: 220,
      velocity: 0.85,
      gainScale: 1,
      params: {},
      // Waveguide state (string & bowed)
      delay: new Float32Array(DELAY_BUF_SIZE),
      symDelay: new Float32Array(DELAY_BUF_SIZE),
      combBuf: new Float32Array(DELAY_BUF_SIZE),
      wIdx: 0,
      symIdx: 0,
      combIdx: 0,
      lpState: 0,
      apInPrev: 0,
      apOutPrev: 0,
      excLp: 0,
      excRemain: 0,
      excTotal: 1,
      bowPhase: 0,
      dcX1: 0,
      dcY1: 0,
      // Modal filter bank state (12 modes)
      mY1: new Float64Array(NUM_MODES),
      mY2: new Float64Array(NUM_MODES),
      mA1: new Float64Array(NUM_MODES),
      mA2: new Float64Array(NUM_MODES),
      mGain: new Float64Array(NUM_MODES),
      mPanL: new Float32Array(NUM_MODES),
      mPanR: new Float32Array(NUM_MODES),
      mActive: new Uint8Array(NUM_MODES),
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
    return (this._rngState / 2147483648) - 1;
  }

  _allocVoice() {
    let oldest = this._voices[0];
    for (let i = 0; i < MAX_VOICES; i++) {
      const v = this._voices[i];
      if (!v.active) return v;
      if (v.age < oldest.age) oldest = v;
    }
    return oldest;
  }

  _spawnVoice(msg, startSample) {
    const v = this._allocVoice();
    const p = msg.params || {};
    const sr = sampleRate;
    const model = p.model || "string";
    const exciter = p.exciter || "pluck";
    const tuned = !!p.tuned;
    const baseFreq = Math.max(20, Math.min(sr * 0.4, midiToFreq(msg.midi ?? 60)));
    const isSustain = !!msg.sustain || msg.holdSec == null || !Number.isFinite(msg.holdSec);
    const holdSec = isSustain ? 0.3 : Math.max(0.02, msg.holdSec);
    const damping = Math.max(0.05, p.damping ?? 1.2);
    const release = Math.max(0.02, p.release ?? 0.5);
    const tailSec = model === "bowed" ? release + 0.25 : Math.min(6.5, Math.max(damping, release) * 1.15 + 0.15);

    v.active = true;
    v.age = ++this._voiceSeq;
    v.noteKey = msg.noteKey ?? msg.midi ?? 0;
    v.startSample = startSample;
    v.holdSamples = isSustain ? Infinity : Math.max(1, Math.round(holdSec * sr));
    v.endSample = isSustain ? Infinity : startSample + v.holdSamples + Math.round(tailSec * sr);
    v.baseFreq = baseFreq;
    v.velocity = Math.max(0.05, Math.min(1, msg.velocity ?? 0.85));
    v.gainScale = msg.gainScale ?? 1;
    v.params = p;

    v.delay.fill(0);
    v.symDelay.fill(0);
    v.combBuf.fill(0);
    v.wIdx = 0;
    v.symIdx = 0;
    v.combIdx = 0;
    v.lpState = 0;
    v.apInPrev = 0;
    v.apOutPrev = 0;
    v.excLp = 0;
    v.bowPhase = 0;
    v.dcX1 = 0;
    v.dcY1 = 0;

    const period = sr / baseFreq;
    if (exciter === "mallet") {
      v.excTotal = Math.max(24, Math.min(Math.round(0.012 * sr), Math.round(period * 0.65)));
    } else if (exciter === "noise") {
      v.excTotal = Math.max(32, Math.min(Math.round(0.04 * sr), Math.round(period * 1.8)));
    } else if (exciter === "bow") {
      v.excTotal = Math.max(32, Math.round(0.01 * sr));
    } else {
      v.excTotal = Math.max(16, Math.min(Math.round(0.02 * sr), Math.round(period * 1.05)));
    }
    v.excRemain = v.excTotal;

    // Precompute 12-mode resonator coefficients when using modal model
    v.mY1.fill(0);
    v.mY2.fill(0);
    if (model === "modal") {
      const structure = p.structure ?? 0.25;
      const brightness = p.brightness ?? 0.65;
      const position = p.position ?? 0.22;
      const stereoWidth = p.stereoWidth ?? 0.45;
      const sympathetic = p.sympathetic ?? 0.2;

      for (let k = 0; k < NUM_MODES; k++) {
        const ratio = tuned
          ? k + 1 + (k >= 3 ? (k % 2 === 0 ? 1 : -1) * structure * 0.002 : 0)
          : interpModeRatio(structure, k);
        const freq = baseFreq * ratio;
        if (freq >= sr * 0.44 || freq < 18) {
          v.mActive[k] = 0;
          continue;
        }
        v.mActive[k] = 1;
        const omega = (TAU * freq) / sr;
        const modeTau = tuned
          ? (k === 0 ? damping : damping / (1 + k * (1.15 - brightness * 0.72)))
          : damping / (1 + k * (1.35 - brightness * 1.12));
        const r = Math.min(0.99992, Math.exp(-1 / (Math.max(0.008, modeTau) * sr)));
        v.mA1[k] = 2 * r * Math.cos(omega);
        v.mA2[k] = -(r * r);

        const posShape = Math.abs(Math.sin(Math.PI * (k + 1) * position));
        const fundFloor = tuned ? (k === 0 ? 1.0 : 0) : (k === 0 ? 0.35 : 0);
        const brightTilt = Math.pow(0.45 + 0.55 * brightness, k * 0.42);
        const symAmt = tuned ? sympathetic * 0.2 : sympathetic * 0.45;
        const symBoost = sympathetic > 0 && (k === 1 || k === 2 || k === 4 || k === 7) ? 1 + symAmt : 1;
        const modeAmp = Math.max(fundFloor, posShape) * brightTilt * symBoost;
        const dampNorm = 0.045 + 0.085 * Math.sqrt(Math.max(1e-5, 1 - r * r));
        const modeWeight = tuned
          ? (k === 0 ? 3.2 : 1.15 / (1 + k * (0.95 - brightness * 0.45)))
          : (k === 0 ? 2.6 : 1.6);
        v.mGain[k] = modeAmp * Math.sin(omega) * dampNorm * modeWeight;

        const pan = (k % 2 === 0 ? -1 : 1) * stereoWidth * 0.72;
        const angle = (pan + 1) * 0.25 * Math.PI;
        v.mPanL[k] = Math.cos(angle);
        v.mPanR[k] = Math.sin(angle);
      }
    }
  }

  _nextExciter(v, exciter, excLpCoef, combOffset, isAttackPeriod, bypassComb, tuned) {
    if (v.excRemain <= 0 && !isAttackPeriod) return 0;

    let raw = 0;
    if (v.excRemain > 0) {
      const progress = 1 - v.excRemain / v.excTotal;
      v.excRemain--;
      const fundPulse = Math.sin(TAU * progress) * (tuned ? 0.65 : 0.35);
      if (exciter === "mallet") {
        const thump = Math.sin(Math.PI * progress);
        raw = thump * 0.72 + fundPulse * 0.45 + this._rand() * 0.2 * (1 - progress);
      } else if (exciter === "noise") {
        raw = this._rand() * (1 - progress * 0.45) + (tuned ? fundPulse * 0.3 : 0);
      } else if (exciter === "bow") {
        raw = this._rand() * 0.35;
      } else {
        // Pluck: fundamental displacement + crisp pick burst
        raw = fundPulse + this._rand() * (1 - progress * 0.35) * 0.75;
      }
    }

    // 1-pole exciter tone filter
    v.excLp += excLpCoef * (raw - v.excLp);

    if (bypassComb) return v.excLp;

    // Pick-position comb filter (softened so fundamental isn't hollowed out)
    const cb = v.combBuf;
    cb[v.combIdx] = v.excLp;
    const readIdx = (v.combIdx - combOffset + DELAY_BUF_SIZE) % DELAY_BUF_SIZE;
    const combMix = tuned ? 0.25 : 0.42;
    const combed = v.excLp - cb[readIdx] * combMix;
    v.combIdx = (v.combIdx + 1) % DELAY_BUF_SIZE;
    return combed;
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
      for (const v of this._voices) {
        if (!v.active) continue;
        if (msg.noteKey == null || v.noteKey === msg.noteKey) {
          const relSample = Math.max(v.startSample + 1, sample);
          const nextHold = Math.min(v.holdSamples, relSample - v.startSample);
          v.holdSamples = nextHold;
          const p = v.params || {};
          const damping = Math.max(0.05, p.damping ?? 1.2);
          const release = Math.max(0.02, p.release ?? 0.5);
          const tailSec = p.model === "bowed" ? release + 0.25 : Math.min(6.5, Math.max(damping, release) * 1.15 + 0.15);
          v.endSample = v.startSample + nextHold + Math.round(tailSec * sr);
        }
      }
    }

    for (let vi = 0; vi < MAX_VOICES; vi++) {
      const v = this._voices[vi];
      if (!v.active) continue;

      const p = v.params;
      const model = p.model || "string";
      const exciter = p.exciter || "pluck";
      const tuned = !!p.tuned;
      const structure = p.structure ?? 0.25;
      const brightness = p.brightness ?? 0.65;
      const damping = Math.max(0.05, p.damping ?? 1.2);
      const position = p.position ?? 0.22;
      const exciterTone = Math.max(200, Math.min(sr * 0.45, p.exciterTone ?? 4200));
      const sympathetic = p.sympathetic ?? 0.2;
      const stereoWidth = p.stereoWidth ?? 0.45;
      const attack = Math.max(0.001, p.attack ?? 0.002);
      const release = Math.max(0.02, p.release ?? 0.5);
      const drive = Math.max(0, p.drive ?? 0);
      const driveGain = 1 + drive * 2.6;
      const driveNorm = drive > 0.005 ? 1 / Math.tanh(driveGain) : 1;

      const excLpCoef = 1 - Math.exp((-TAU * exciterTone) / sr);
      const dampLpCoef = 0.14 + brightness * 0.85;
      const apCoeff = model === "string"
        ? structure * (tuned ? 0.16 : 0.52)
        : structure * (tuned ? 0.12 : 0.25);

      // Exact phase-delay compensation for the 1-pole loop LP + 1st-order allpass
      const omega = (TAU * v.baseFreq) / sr;
      const oneMinusA = 1 - dampLpCoef;
      const tauLp = omega > 1e-5
        ? Math.atan2(oneMinusA * Math.sin(omega), 1 - oneMinusA * Math.cos(omega)) / omega
        : 0;
      const tauAp = omega > 1e-5
        ? (Math.atan2(Math.sin(omega), apCoeff + Math.cos(omega)) -
           Math.atan2(apCoeff * Math.sin(omega), 1 + apCoeff * Math.cos(omega))) / omega
        : 0;
      const rawPeriod = Math.max(4, Math.min(DELAY_BUF_SIZE - 4, sr / v.baseFreq - tauLp - tauAp));
      const combOffset = Math.max(1, Math.min(DELAY_BUF_SIZE - 2, Math.round(rawPeriod * position)));
      const symPeriod = Math.max(2, Math.min(DELAY_BUF_SIZE - 4, sr / (v.baseFreq * 2) - 0.5));
      const stereoTapDelta = Math.max(0, Math.min(48, Math.round(rawPeriod * 0.014 * stereoWidth)));

      const atkSamples = Math.max(1, attack * sr);
      const relSamples = Math.max(1, release * sr);
      const voiceAmp = v.gainScale * (0.35 + 0.65 * v.velocity);

      if (model === "modal") {
        // ---- 12-Mode Resonator Bank ----
        const mY1 = v.mY1;
        const mY2 = v.mY2;
        const mA1 = v.mA1;
        const mA2 = v.mA2;
        const mGain = v.mGain;
        const mPanL = v.mPanL;
        const mPanR = v.mPanR;
        const mActive = v.mActive;

        for (let i = 0; i < blockSize; i++) {
          const curSample = blockStartSample + i;
          if (curSample < v.startSample) continue;
          if (curSample >= v.endSample) {
            v.active = false;
            break;
          }

          const elapsed = curSample - v.startSample;
          const exc = this._nextExciter(v, exciter, excLpCoef, combOffset, false, true, tuned);

          let releaseScale = 1;
          if (elapsed > v.holdSamples) {
            const relElapsed = elapsed - v.holdSamples;
            if (relElapsed >= relSamples) {
              v.active = false;
              break;
            }
            releaseScale = Math.min(1, (relSamples - relElapsed) / Math.min(relSamples, 0.08 * sr));
          }
          const atkEnv = elapsed < atkSamples ? elapsed / atkSamples : 1;

          let sumL = 0;
          let sumR = 0;
          for (let k = 0; k < NUM_MODES; k++) {
            if (!mActive[k]) continue;
            const y0 = mGain[k] * exc + mA1[k] * mY1[k] + mA2[k] * mY2[k];
            mY2[k] = mY1[k];
            mY1[k] = y0;
            sumL += y0 * mPanL[k];
            sumR += y0 * mPanR[k];
          }

          const env = atkEnv * releaseScale * voiceAmp * 0.16;
          let sL = sumL * env;
          let sR = sumR * env;
          if (drive > 0.005) {
            sL = Math.tanh(sL * driveGain) * driveNorm;
            sR = Math.tanh(sR * driveGain) * driveNorm;
          }
          outL[i] += sL;
          if (outR) outR[i] += sR;
        }
      } else {
        // ---- Waveguide ("string" or "bowed") ----
        const delay = v.delay;
        const symDelay = v.symDelay;
        const isBowed = model === "bowed";
        const holdLoopGain = Math.min(0.9996, Math.pow(0.001, rawPeriod / (damping * sr)));
        const bowLoopG = Math.min(0.96, 0.86 + brightness * 0.095);
        const relLoopGain = Math.min(0.9996, Math.pow(0.001, rawPeriod / (Math.max(0.04, Math.min(damping, release * 1.4)) * sr)));
        const bowInc = v.baseFreq / sr;

        for (let i = 0; i < blockSize; i++) {
          const curSample = blockStartSample + i;
          if (curSample < v.startSample) continue;
          if (curSample >= v.endSample) {
            v.active = false;
            break;
          }

          const elapsed = curSample - v.startSample;
          const gated = elapsed < v.holdSamples;
          const atkEnv = elapsed < atkSamples ? elapsed / atkSamples : 1;

          let relEnv = 1;
          if (!gated) {
            const relElapsed = elapsed - v.holdSamples;
            if (relElapsed >= relSamples) {
              v.active = false;
              break;
            }
            relEnv = 1 - relElapsed / relSamples;
          }

          // Fractional delay read (linear interpolation)
          const rPos = v.wIdx - rawPeriod;
          const idx0 = (Math.floor(rPos) + DELAY_BUF_SIZE * 2) % DELAY_BUF_SIZE;
          const idx1 = (idx0 + 1) % DELAY_BUF_SIZE;
          const frac = rPos - Math.floor(rPos);
          const delayed = delay[idx0] * (1 - frac) + delay[idx1] * frac;

          // Stereo right tap slightly offset for organic width
          const rPosR = (idx0 - stereoTapDelta + DELAY_BUF_SIZE) % DELAY_BUF_SIZE;
          const delayedR = stereoTapDelta > 0 ? delay[rPosR] : delayed;

          // Loop 1-pole brightness LP + dispersion allpass
          v.lpState += dampLpCoef * (delayed - v.lpState);
          const apOut = apCoeff * (v.lpState - v.apOutPrev) + v.apInPrev;
          v.apInPrev = v.lpState;
          v.apOutPrev = apOut;

          let exc = 0;
          if (isBowed) {
            const bowPressure = gated ? atkEnv : relEnv;
            const bowHarm =
              Math.sin(TAU * v.bowPhase) +
              (0.4 + structure * 0.35) * 0.45 * Math.sin(2 * TAU * v.bowPhase) +
              (0.18 + structure * 0.3) * 0.22 * Math.sin(3 * TAU * v.bowPhase);
            const rosin = this._rand() * (exciter === "noise" ? 0.04 : 0.015);
            exc =
              (bowHarm * (tuned ? 0.095 : 0.115) + rosin) * bowPressure * v.velocity +
              this._nextExciter(v, exciter, excLpCoef, combOffset, false, false, tuned) * 0.15;
            v.bowPhase = (v.bowPhase + bowInc) % 1;
          } else {
            exc = this._nextExciter(v, exciter, excLpCoef, combOffset, false, false, tuned);
          }

          // Sympathetic octave waveguide
          let symSample = 0;
          if (sympathetic > 0.01) {
            const sPos = v.symIdx - symPeriod;
            const s0 = (Math.floor(sPos) + DELAY_BUF_SIZE * 2) % DELAY_BUF_SIZE;
            const s1 = (s0 + 1) % DELAY_BUF_SIZE;
            const sFrac = sPos - Math.floor(sPos);
            const sDel = symDelay[s0] * (1 - sFrac) + symDelay[s1] * sFrac;
            symDelay[v.symIdx] = Math.tanh(apOut * 0.35 + sDel * 0.992);
            v.symIdx = (v.symIdx + 1) % DELAY_BUF_SIZE;
            symSample = sDel * sympathetic * 0.22;
          }

          const loopG = gated ? (isBowed ? bowLoopG : holdLoopGain) : relLoopGain;
          const nextSample = Math.tanh(exc + apOut * loopG);
          delay[v.wIdx] = nextSample;
          v.wIdx = (v.wIdx + 1) % DELAY_BUF_SIZE;

          // DC blocker so bowed friction or asymmetric plucks stay centered
          const rawOutL = nextSample + symSample;
          const dcOutL = rawOutL - v.dcX1 + 0.995 * v.dcY1;
          v.dcX1 = rawOutL;
          v.dcY1 = dcOutL;

          const rawOutR = delayedR + symSample * 0.9;
          const gain = voiceAmp * (isBowed ? 0.65 : atkEnv * (gated ? 1 : relEnv)) * 0.95;
          let sL = dcOutL * gain;
          let sR = (stereoTapDelta > 0 ? rawOutR : dcOutL) * gain;
          if (drive > 0.005) {
            sL = Math.tanh(sL * driveGain) * driveNorm;
            sR = Math.tanh(sR * driveGain) * driveNorm;
          }
          outL[i] += sL;
          if (outR) outR[i] += sR;
        }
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
  registerProcessor("wam-synth-modal", SynthModalProcessor);
}
