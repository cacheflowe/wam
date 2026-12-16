/**
 * SynthWestCoastProcessor — Buchla/West Coast Complex Oscillator + 2x Wavefolder + Vactrol LPG.
 *
 * Signal flow per voice:
 *   Mod Osc ──(Through-Zero PM + Ring Mod)──▶ Principal Osc (Sine / Tri + Pitch Env)
 *     ──▶ 2x Oversampled Multi-Stage Wavefolder (Fold + Symmetry + DC Blocker)
 *     ──▶ Vactrol Low-Pass Gate (Cytomic SVF + dual-time-constant photoresistor decay)
 */

const TAU = Math.PI * 2;
const MAX_VOICES = 6;

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function softLimit(x) {
  const a = x < 0 ? -x : x;
  if (a <= 0.8) return x;
  const y = 0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2);
  return x < 0 ? -y : y;
}

function evalOsc(wave, phase) {
  const p = phase - Math.floor(phase);
  if (wave === "triangle") {
    return p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
  }
  return Math.sin(TAU * p);
}

function evalLfo(phase) {
  return Math.sin(TAU * (phase - Math.floor(phase)));
}

const BaseProcessor = typeof AudioWorkletProcessor !== "undefined" ? AudioWorkletProcessor : class {};

class SynthWestCoastProcessor extends BaseProcessor {
  constructor() {
    super();
    this._dead = false;
    this._queue = [];
    this._voiceSeq = 0;
    this._lfoPhase = 0;
    this._monoFreq = 0;

    this._liveParams = {
      lfoInterval: 0,
      lfoDepth: 0,
      lfoDest: "fold",
      bpm: 120,
    };

    this._voices = Array.from({ length: MAX_VOICES }, () => ({
      active: false,
      age: 0,
      noteKey: 0,
      startSample: 0,
      holdSamples: 0,
      pCar: 0,
      pMod: 0,
      curFreq: 220,
      targetFreq: 220,
      velocity: 0.85,
      gainScale: 1,
      panL: 0.7071,
      panR: 0.7071,
      fastEnv: 0,
      slowEnv: 0,
      modEnv: 0,
      pitchEnv: 0,
      dcX1: 0,
      dcY1: 0,
      svfIc1: 0,
      svfIc2: 0,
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
      if (msg.type === "params" && msg.params) {
        Object.assign(this._liveParams, msg.params);
        return;
      }
      if (msg.type === "trigger" || msg.type === "noteOff") {
        this._queue.push(msg);
        if (this._queue.length > 128) this._queue.shift();
      }
    };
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
    const p = msg.params || {};
    const isMono = !!p.mono;
    const v = this._allocVoice(isMono);
    const freq = Math.max(20, Math.min(sampleRate * 0.4, midiToFreq(msg.midi ?? 60)));
    const isSustain = !!msg.sustain || msg.holdSec == null || !Number.isFinite(msg.holdSec);
    const holdSec = isSustain ? 0.25 : Math.max(0.02, msg.holdSec);
    const wasActive = isMono && v.active && this._monoFreq > 0;

    v.active = true;
    v.age = ++this._voiceSeq;
    v.noteKey = msg.noteKey ?? msg.midi ?? 0;
    v.startSample = startSample;
    v.holdSamples = isSustain ? Infinity : Math.max(1, Math.round(holdSec * sampleRate));
    v.targetFreq = freq;
    if (wasActive && (p.glide ?? 0) > 0.001) {
      v.curFreq = this._monoFreq;
    } else {
      v.curFreq = freq;
      v.pCar = 0;
      v.pMod = 0;
      v.dcX1 = 0;
      v.dcY1 = 0;
      v.svfIc1 = 0;
      v.svfIc2 = 0;
      v.fastEnv = 0;
      v.slowEnv = 0;
      v.modEnv = 0;
    }
    if (isMono) this._monoFreq = freq;

    v.pitchEnv = 1;
    v.velocity = Math.max(0.05, Math.min(1, msg.velocity ?? 0.85));
    v.gainScale = msg.gainScale ?? 1;

    const pan = isMono ? 0 : Math.max(-0.5, Math.min(0.5, msg.pan ?? 0));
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

    const live = this._liveParams;
    const lfoBeats = live.lfoInterval ?? 0;
    const bpm = live.bpm ?? 120;
    const lfoFreq = lfoBeats > 0 && bpm > 0 ? 1 / (lfoBeats * (60 / bpm)) : 0;
    const lfoInc = lfoFreq / sr;
    const lfoDepth = live.lfoDepth ?? 0;
    const lfoDest = live.lfoDest || "fold";
    const lfoStartPhase = this._lfoPhase;

    for (let vi = 0; vi < MAX_VOICES; vi++) {
      const v = this._voices[vi];
      if (!v.active) continue;

      const p = v.params;
      const wave = p.wave || "sine";
      const baseFold = p.fold ?? 0.35;
      const baseSym = p.symmetry ?? 0;
      const fmRatio = p.fmRatio ?? 1;
      const baseFmIndex = p.fmIndex ?? 0;
      const ringMod = p.ringMod ?? 0;

      const lpgMode = p.lpgMode || "both";
      const lpgCutoff = p.lpgCutoff ?? 4500;
      const lpgRes = Math.max(0.5, Math.min(10, p.lpgRes ?? 1.6));
      const vactrolRing = p.vactrolRing ?? 0.35;
      const foldEnvAmt = p.foldEnvAmt ?? 0.4;
      const fmEnvAmt = p.fmEnvAmt ?? 0;
      const drive = Math.max(0, p.drive ?? 0);
      const driveGain = 1 + drive * 2.6;
      const driveNorm = drive > 0.005 ? 1 / Math.tanh(driveGain) : 1;
      const svfInGain = 1 / Math.sqrt(Math.max(1, lpgRes * 0.55));

      const atk = Math.max(0.001, p.attack ?? 0.004);
      const dec = Math.max(0.01, p.decay ?? 0.35);
      const sus = Math.max(0, Math.min(1, p.sustain ?? 0.25));
      const rel = Math.max(0.015, p.release ?? 0.4);
      const mAtk = Math.max(0.001, p.modAttack ?? atk);
      const mDec = Math.max(0.01, p.modDecay ?? dec);
      const mSus = Math.max(0, Math.min(1, p.modSustain ?? sus));
      const mRel = Math.max(0.015, p.modRelease ?? rel);
      const glide = p.glide ?? 0;
      const pitchEnvAmt = p.pitchEnvAmt ?? 0;
      const pitchEnvDecay = Math.max(0.005, p.pitchEnvDecay ?? 0.03);

      const atkSamples = Math.max(1, atk * sr);
      const decCoef = Math.exp(-3.5 / (dec * sr));
      const relCoef = Math.exp(-4.6 / (rel * sr));
      const mAtkSamples = Math.max(1, mAtk * sr);
      const mDecCoef = Math.exp(-3.5 / (mDec * sr));
      const mRelCoef = Math.exp(-4.6 / (mRel * sr));
      // Vactrol photoresistor sluggish tail (adds organic ring-out after release when Ring > 0)
      const slowRelSec = Math.max(rel, 0.08) * (1 + vactrolRing * 3.5);
      const slowCoef = Math.exp(-3.5 / (slowRelSec * sr));
      const glideCoef = glide > 0.001 ? Math.exp(-1 / (glide * sr)) : 0;
      const pitchEnvCoef = Math.exp(-1 / (pitchEnvDecay * sr));
      const svfK = 1 / lpgRes;

      const voiceAmp = v.gainScale * (0.35 + 0.65 * v.velocity);

      for (let i = 0; i < blockSize; i++) {
        const curSample = blockStartSample + i;
        if (curSample < v.startSample) continue;

        const elapsed = curSample - v.startSample;
        const gated = elapsed < v.holdSamples;

        // Exponential portamento & pitch transient
        if (glideCoef > 0) {
          v.curFreq = v.targetFreq + glideCoef * (v.curFreq - v.targetFreq);
          if (p.mono) this._monoFreq = v.curFreq;
        }
        v.pitchEnv *= pitchEnvCoef;
        const instFreq = Math.max(20, Math.min(sr * 0.4, v.curFreq * Math.pow(2, (pitchEnvAmt * v.pitchEnv) / 12)));

        // Crisp Amp Env + Vactrol release ring + dedicated Tone (Mod) Env
        if (gated) {
          if (elapsed < atkSamples) {
            v.fastEnv = Math.max(v.fastEnv, (elapsed + 1) / atkSamples);
          } else {
            v.fastEnv = sus + decCoef * (v.fastEnv - sus);
          }
          // Keep slowEnv tracking fastEnv during gate so vactrolRing never overrides Decay/Sustain
          v.slowEnv = v.fastEnv;

          if (elapsed < mAtkSamples) {
            v.modEnv = Math.max(v.modEnv, (elapsed + 1) / mAtkSamples);
          } else {
            v.modEnv = mSus + mDecCoef * (v.modEnv - mSus);
          }
        } else {
          v.fastEnv *= relCoef;
          v.slowEnv = vactrolRing > 0.001 ? v.slowEnv * slowCoef : v.fastEnv;
          v.modEnv *= mRelCoef;
          if (v.fastEnv < 0.00035 && v.slowEnv < 0.00035 && v.modEnv < 0.00035) {
            v.active = false;
            break;
          }
        }

        const lpgEnv = vactrolRing > 0.001 ? Math.max(v.fastEnv, v.slowEnv * vactrolRing) : v.fastEnv;
        const toneEnv = v.modEnv;
        const lfoVal = lfoInc > 0 && lfoDepth > 0 ? evalLfo(lfoStartPhase + i * lfoInc) * lfoDepth : 0;

        const effFold = Math.max(0, Math.min(1.5, baseFold + foldEnvAmt * toneEnv + (lfoDest === "fold" ? lfoVal * 0.45 : 0)));
        const effSym = Math.max(-1, Math.min(1, baseSym + (lfoDest === "symmetry" ? lfoVal * 0.5 : 0)));
        const effFm = Math.max(0, baseFmIndex + fmEnvAmt * toneEnv + (lfoDest === "fm" ? lfoVal * 2.5 : 0));

        const carHalfInc = (instFreq / sr) * 0.5;
        const modHalfInc = ((instFreq * fmRatio) / sr) * 0.5;
        const foldDrive = 1 + effFold * 3.1;
        const symBias = effSym * 0.55;
        const blend = Math.min(1, effFold * 4 + Math.abs(effSym) * 2.5);

        // 2x oversampled complex oscillator + clean Buchla wavefolder
        let foldSum = 0;
        for (let os = 0; os < 2; os++) {
          v.pCar = (v.pCar + carHalfInc) % 1;
          v.pMod = (v.pMod + modHalfInc) % 1;
          const m = Math.sin(TAU * v.pMod);
          const car = evalOsc(wave, v.pCar + (effFm / TAU) * m);
          const sig = ringMod > 0 ? car * (1 - ringMod * 0.5) + car * m * ringMod : car;

          if (blend > 0) {
            const x = sig * foldDrive + symBias;
            const rawFold = Math.sin(x * 1.25);
            foldSum += (1 - blend) * sig + blend * rawFold;
          } else {
            foldSum += sig;
          }
        }
        const folded = foldSum * 0.5;

        // 1-pole DC blocker removes asymmetric wavefold DC offset
        const dcOut = folded - v.dcX1 + 0.995 * v.dcY1;
        v.dcX1 = folded;
        v.dcY1 = dcOut;

        // Vactrol Low-Pass Gate (Cytomic SVF with resonance headroom scaling)
        let gatedSig = dcOut;
        if (lpgMode !== "vca") {
          const svfIn = dcOut * svfInGain;
          const lfoCut = lfoDest === "lpg" ? lfoVal * 3500 : 0;
          const cutEnv = lpgMode === "lpf" ? toneEnv : lpgEnv * (0.35 + 0.65 * toneEnv);
          const fc = Math.max(55, Math.min(sr * 0.42, 55 + (lpgCutoff - 55) * Math.pow(cutEnv, 1.35) + lfoCut));
          const g = Math.tan((Math.PI * fc) / sr);
          const a1 = 1 / (1 + g * (g + svfK));
          const a2 = g * a1;
          const a3 = g * a2;
          const v3 = svfIn - v.svfIc2;
          const v1 = a1 * v.svfIc1 + a2 * v3;
          const v2 = v.svfIc2 + a2 * v.svfIc1 + a3 * v3;
          v.svfIc1 = 2 * v1 - v.svfIc1;
          v.svfIc2 = 2 * v2 - v.svfIc2;
          gatedSig = v2;
        }

        if (drive > 0.005) {
          gatedSig = Math.tanh(gatedSig * driveGain) * driveNorm;
        }

        const vcaEnv = lpgMode === "lpf" ? v.fastEnv : lpgEnv;
        const out = gatedSig * vcaEnv * voiceAmp * 1.08;
        outL[i] += out * v.panL;
        if (outR) outR[i] += out * v.panR;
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
  registerProcessor("wam-synth-westcoast", SynthWestCoastProcessor);
}
