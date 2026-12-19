import StageBypass, { IdleWatcher } from "./stage-bypass.js";

/**
 * WebAudioFxEq — zero-latency 3-band parametric equalizer (lowshelf -> peaking -> highshelf).
 *
 * Designed to sit first in FxChain for additive/subtractive tone shaping.
 * Transparent passthrough by default (all band gains at 0 dB). While every band
 * is at 0 dB (and no step lock is running) the filters are bypassed and fed no
 * signal, so an idle EQ costs no audio-thread time (stage-bypass.js).
 */
export default class WebAudioFxEq {
  constructor(ctx, options = {}) {
    this.ctx = ctx;
    this._in = ctx.createGain();
    this._out = ctx.createGain();

    this._low = ctx.createBiquadFilter();
    this._low.type = "lowshelf";

    this._mid = ctx.createBiquadFilter();
    this._mid.type = "peaking";

    this._high = ctx.createBiquadFilter();
    this._high.type = "highshelf";

    this._low.connect(this._mid);
    this._mid.connect(this._high);

    this._lowGain = clamp(options.lowGain ?? 0, -15, 15);
    this._lowFreq = clamp(options.lowFreq ?? 120, 40, 500);
    this._midGain = clamp(options.midGain ?? 0, -15, 15);
    this._midFreq = clamp(options.midFreq ?? 1000, 250, 5000);
    this._midQ = clamp(options.midQ ?? 1, 0.3, 8);
    this._highGain = clamp(options.highGain ?? 0, -15, 15);
    this._highFreq = clamp(options.highFreq ?? 6000, 2000, 16000);

    this._low.gain.value = this._lowGain;
    this._low.frequency.value = this._lowFreq;
    this._mid.gain.value = this._midGain;
    this._mid.frequency.value = this._midFreq;
    this._mid.Q.value = this._midQ;
    this._high.gain.value = this._highGain;
    this._high.frequency.value = this._highFreq;

    this._locked = new Set(); // bands a step lock holds away from their baseline
    // in -> [bypass | low -> mid -> high] -> out
    this._bypass = new StageBypass(ctx, {
      input: this._in,
      output: this._out,
      pathIn: this._low,
      pathOut: this._high,
      engaged: !this._isNeutral(),
    });
    this._idle = new IdleWatcher(ctx, { isNeutral: () => this._isNeutral(), release: () => this._bypass.release() });
  }

  /** Neutral = every band at 0 dB and no step lock currently holding a band away from its baseline. */
  _isNeutral() {
    return (
      Math.abs(this._lowGain) < 1e-3 &&
      Math.abs(this._midGain) < 1e-3 &&
      Math.abs(this._highGain) < 1e-3 &&
      !this._locked?.size
    );
  }

  /** True while the filters are in the signal path. */
  get engaged() {
    return this._bypass.engaged;
  }

  _smooth(param, val) {
    param.setTargetAtTime(val, this.ctx.currentTime, 0.02);
  }

  get lowGain() { return this._lowGain; }
  set lowGain(v) {
    this._lowGain = clamp(v, -15, 15);
    this._locked.delete("low"); // the new baseline overrides any lock
    if (!this._isNeutral()) this._bypass.engage();
    this._smooth(this._low.gain, this._lowGain);
    this._idle.busy();
  }

  get lowFreq() { return this._lowFreq; }
  set lowFreq(v) {
    this._lowFreq = clamp(v, 40, 500);
    this._smooth(this._low.frequency, this._lowFreq);
  }

  get midGain() { return this._midGain; }
  set midGain(v) {
    this._midGain = clamp(v, -15, 15);
    this._locked.delete("mid"); // the new baseline overrides any lock
    if (!this._isNeutral()) this._bypass.engage();
    this._smooth(this._mid.gain, this._midGain);
    this._idle.busy();
  }

  get midFreq() { return this._midFreq; }
  set midFreq(v) {
    this._midFreq = clamp(v, 250, 5000);
    this._smooth(this._mid.frequency, this._midFreq);
  }

  get midQ() { return this._midQ; }
  set midQ(v) {
    this._midQ = clamp(v, 0.3, 8);
    this._smooth(this._mid.Q, this._midQ);
  }

  get highGain() { return this._highGain; }
  set highGain(v) {
    this._highGain = clamp(v, -15, 15);
    this._locked.delete("high"); // the new baseline overrides any lock
    if (!this._isNeutral()) this._bypass.engage();
    this._smooth(this._high.gain, this._highGain);
    this._idle.busy();
  }

  get highFreq() { return this._highFreq; }
  set highFreq(v) {
    this._highFreq = clamp(v, 2000, 16000);
    this._smooth(this._high.frequency, this._highFreq);
  }

  /** Schedule an EQ band gain lock (`"low" | "mid" | "high"`) without mutating baseline. */
  scheduleBandGain(band, v, time, tc = 0.008) {
    const gainDb = clamp(v, -15, 15);
    const t = Math.max(this.ctx.currentTime, time ?? this.ctx.currentTime);
    const node = band === "low" ? this._low : band === "mid" ? this._mid : band === "high" ? this._high : null;
    if (!node) return;
    if (Math.abs(gainDb - this[`_${band}Gain`]) >= 1e-3) this._locked.add(band);
    else this._locked.delete(band);
    if (Math.abs(gainDb) >= 1e-3) this._bypass.engage();
    node.gain.setTargetAtTime(gainDb, t, tc);
    this._idle.busy(t + tc * 5);
  }

  get input() { return this._in; }

  connect(node) {
    this._out.connect(node.input ?? node);
    return this;
  }

  getFrequencyResponseDb(freqs) {
    return computeEqResponseDb(freqs, {
      lowGain: this._lowGain,
      lowFreq: this._lowFreq,
      midGain: this._midGain,
      midFreq: this._midFreq,
      midQ: this._midQ,
      highGain: this._highGain,
      highFreq: this._highFreq,
      sampleRate: this.ctx?.sampleRate || 44100,
    });
  }

  destroy() {
    this._idle.destroy();
    this._bypass.destroy();
    for (const n of [this._in, this._low, this._mid, this._high, this._out]) {
      try { n.disconnect(); } catch {}
    }
  }
}

function biquadCoeffs(type, freq, q, gainDb, sampleRate) {
  if (Math.abs(gainDb) < 1e-4) return null;
  const nyquist = sampleRate * 0.5;
  const f = Math.max(10, Math.min(nyquist * 0.98, freq));
  const w0 = (2 * Math.PI * f) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const A = Math.pow(10, gainDb / 40);
  if (type === "peaking") {
    const alpha = sin / (2 * Math.max(0.1, q));
    return [1 + alpha * A, -2 * cos, 1 - alpha * A, 1 + alpha / A, -2 * cos, 1 - alpha / A];
  }
  const alpha = sin / Math.SQRT2;
  const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
  if (type === "lowshelf") {
    return [
      A * ((A + 1) - (A - 1) * cos + twoSqrtAAlpha),
      2 * A * ((A - 1) - (A + 1) * cos),
      A * ((A + 1) - (A - 1) * cos - twoSqrtAAlpha),
      (A + 1) + (A - 1) * cos + twoSqrtAAlpha,
      -2 * ((A - 1) + (A + 1) * cos),
      (A + 1) + (A - 1) * cos - twoSqrtAAlpha,
    ];
  }
  return [
    A * ((A + 1) + (A - 1) * cos + twoSqrtAAlpha),
    -2 * A * ((A - 1) + (A + 1) * cos),
    A * ((A + 1) + (A - 1) * cos - twoSqrtAAlpha),
    (A + 1) - (A - 1) * cos + twoSqrtAAlpha,
    2 * ((A - 1) - (A + 1) * cos),
    (A + 1) - (A - 1) * cos - twoSqrtAAlpha,
  ];
}

function magSquaredAt(c, cos1, sin1, cos2, sin2) {
  if (!c) return 1;
  const [b0, b1, b2, a0, a1, a2] = c;
  const nr = b0 + b1 * cos1 + b2 * cos2;
  const ni = -(b1 * sin1 + b2 * sin2);
  const dr = a0 + a1 * cos1 + a2 * cos2;
  const di = -(a1 * sin1 + a2 * sin2);
  const denom = dr * dr + di * di;
  return denom > 1e-18 ? (nr * nr + ni * ni) / denom : 1;
}

/** Combined 3-band EQ magnitude response in dB for an array of Hz frequencies. */
export function computeEqResponseDb(
  freqs,
  { lowGain = 0, lowFreq = 120, midGain = 0, midFreq = 1000, midQ = 1, highGain = 0, highFreq = 6000, sampleRate = 44100 } = {},
) {
  const sr = sampleRate || 44100;
  const lowC = biquadCoeffs("lowshelf", lowFreq, 1, lowGain, sr);
  const midC = biquadCoeffs("peaking", midFreq, midQ, midGain, sr);
  const highC = biquadCoeffs("highshelf", highFreq, 1, highGain, sr);
  const out = new Float32Array(freqs.length);
  for (let i = 0; i < freqs.length; i++) {
    const w = (2 * Math.PI * freqs[i]) / sr;
    const cos1 = Math.cos(w);
    const sin1 = Math.sin(w);
    const cos2 = 2 * cos1 * cos1 - 1;
    const sin2 = 2 * sin1 * cos1;
    const magSq = magSquaredAt(lowC, cos1, sin1, cos2, sin2)
      * magSquaredAt(midC, cos1, sin1, cos2, sin2)
      * magSquaredAt(highC, cos1, sin1, cos2, sin2);
    out[i] = 10 * Math.log10(Math.max(1e-12, magSq));
  }
  return out;
}

/**
 * Coefficients [b0, b1, b2, a0, a1, a2] of a BiquadFilterNode-equivalent
 * lowpass / highpass / bandpass / notch, per the Web Audio spec. Note: for
 * lowpass / highpass the spec reads `Q` in dB (alpha = sin(w0) / (2·10^(Q/20))),
 * for bandpass / notch as a plain ratio — so the curve matches what is heard.
 */
export function filterCoeffs(type, freq, q, sampleRate = 44100) {
  const nyquist = sampleRate * 0.5;
  const f = Math.max(10, Math.min(nyquist * 0.98, freq));
  const w0 = (2 * Math.PI * f) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  if (type === "lowpass" || type === "highpass") {
    const alpha = sin / (2 * Math.pow(10, (Number(q) || 0) / 20));
    const b = type === "lowpass" ? (1 - cos) / 2 : (1 + cos) / 2;
    const b1 = type === "lowpass" ? 1 - cos : -(1 + cos);
    return [b, b1, b, 1 + alpha, -2 * cos, 1 - alpha];
  }
  const alpha = sin / (2 * Math.max(1e-4, Number(q) || 1e-4));
  if (type === "bandpass") return [alpha, 0, -alpha, 1 + alpha, -2 * cos, 1 - alpha];
  if (type === "notch") return [1, -2 * cos, 1, 1 + alpha, -2 * cos, 1 - alpha];
  return null; // unknown type → flat
}

/** Magnitude response in dB of one filter (see filterCoeffs) at each Hz in `freqs`. */
export function biquadResponseDb(type, freq, q, freqs, sampleRate = 44100) {
  const sr = sampleRate || 44100;
  const c = filterCoeffs(type, freq, q, sr);
  const out = new Float32Array(freqs.length);
  for (let i = 0; i < freqs.length; i++) {
    const w = (2 * Math.PI * freqs[i]) / sr;
    const cos1 = Math.cos(w);
    const sin1 = Math.sin(w);
    const magSq = magSquaredAt(c, cos1, sin1, 2 * cos1 * cos1 - 1, 2 * sin1 * cos1);
    out[i] = 10 * Math.log10(Math.max(1e-12, magSq));
  }
  return out;
}

function clamp(v, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;
}
