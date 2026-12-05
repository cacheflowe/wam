/**
 * WebAudioFxEq — zero-latency 3-band parametric equalizer (lowshelf -> peaking -> highshelf).
 *
 * Designed to sit first in FxChain for additive/subtractive tone shaping.
 * Transparent passthrough by default (all band gains at 0 dB).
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

    this._in.connect(this._low);
    this._low.connect(this._mid);
    this._mid.connect(this._high);
    this._high.connect(this._out);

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
  }

  _smooth(param, val) {
    param.setTargetAtTime(val, this.ctx.currentTime, 0.02);
  }

  get lowGain() { return this._lowGain; }
  set lowGain(v) {
    this._lowGain = clamp(v, -15, 15);
    this._smooth(this._low.gain, this._lowGain);
  }

  get lowFreq() { return this._lowFreq; }
  set lowFreq(v) {
    this._lowFreq = clamp(v, 40, 500);
    this._smooth(this._low.frequency, this._lowFreq);
  }

  get midGain() { return this._midGain; }
  set midGain(v) {
    this._midGain = clamp(v, -15, 15);
    this._smooth(this._mid.gain, this._midGain);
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
    this._smooth(this._high.gain, this._highGain);
  }

  get highFreq() { return this._highFreq; }
  set highFreq(v) {
    this._highFreq = clamp(v, 2000, 16000);
    this._smooth(this._high.frequency, this._highFreq);
  }

  get input() { return this._in; }

  connect(node) {
    this._out.connect(node.input ?? node);
    return this;
  }

  destroy() {
    for (const n of [this._in, this._low, this._mid, this._high, this._out]) {
      try { n.disconnect(); } catch {}
    }
  }
}

function clamp(v, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;
}
