import { PathOutput } from "./stage-bypass.js";

/**
 * WebAudioFxSaturator — warm harmonic saturation (Tape / Tube / Clip).
 *
 * Pre-drive gain, auto makeup compensation, post-shaper tone lowpass,
 * parallel mix blending. Transparent (dry pass-through, zero oversampling CPU)
 * when mix is 0.
 *
 * Usage:
 *   const sat = new WebAudioFxSaturator(ctx, { amount: 0.35, mode: 0, tone: 12000, wet: 0 });
 *   synth.connect(sat);
 *   sat.connect(ctx.destination);
 *   sat.amount = 0.6;
 */
export default class WebAudioFxSaturator {
  static MODES = Object.freeze(["tape", "tube", "clip"]);

  constructor(ctx, options = {}) {
    this.ctx = ctx;

    this._in = ctx.createGain();
    this._dry = ctx.createGain();
    this._preGain = ctx.createGain();
    this._shaper = ctx.createWaveShaper();
    this._shaper.oversample = "4x";
    this._tone = ctx.createBiquadFilter();
    this._tone.type = "lowpass";
    this._compGain = ctx.createGain();
    this._wetGain = ctx.createGain();
    this._out = ctx.createGain();

    // in → dry → out
    // in → preGain → shaper → toneLpf → compGain → wetGain → out (lazy)
    this._in.connect(this._dry);
    this._dry.connect(this._out);
    this._preGain.connect(this._shaper);
    this._shaper.connect(this._tone);
    this._tone.connect(this._compGain);
    this._compGain.connect(this._wetGain);
    this._wetOut = new PathOutput(ctx, { from: [this._wetGain], to: this._out });

    this._dry.gain.value = 1;
    this._wetConnected = false;

    this._amount = 0.35;
    this._toneHz = 12000;
    this._wet = 0;
    this._modeIdx = 0;

    this.amount = options.amount ?? 0.35;
    this.mode = options.mode ?? 0;
    this.tone = options.tone ?? 12000;
    this.wet = options.wet ?? 0;
    this._rebuildCurve();
  }

  _buildCurve(amount, modeIdx) {
    const n = 1024;
    const curve = new Float32Array(n);
    const k = 1 + amount * 5;
    const mode = WebAudioFxSaturator.MODES[modeIdx] ?? "tape";
    if (mode === "tape") {
      const denom = Math.tanh(k);
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / n - 1;
        curve[i] = Math.tanh(x * k) / denom;
      }
    } else if (mode === "tube") {
      const bias = 0.12 * amount;
      let maxAbs = 0;
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / n - 1;
        const v = Math.tanh((x + bias) * k) - Math.tanh(bias * k);
        curve[i] = v;
        if (Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
      }
      if (maxAbs > 0) for (let i = 0; i < n; i++) curve[i] /= maxAbs;
    } else {
      // clip
      const gain = 1 + amount * 6;
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / n - 1;
        curve[i] = Math.max(-1, Math.min(1, x * gain));
      }
    }
    for (let i = 0; i < n; i++) curve[i] = Math.max(-1, Math.min(1, curve[i]));
    return curve;
  }

  _rebuildCurve() {
    this._shaper.curve = this._buildCurve(this._amount, this._modeIdx);
  }

  get amount() {
    return this._amount;
  }

  set amount(v) {
    this._amount = Math.max(0, Math.min(1, v));
    // Auto-compensation: pre-gain = 1 + amount * 3; comp = 1 / sqrt(preGain)
    const preGain = 1 + this._amount * 3;
    const comp = 1 / Math.sqrt(preGain);
    this._wetOut.glide(this._preGain.gain, preGain);
    this._wetOut.glide(this._compGain.gain, comp);
    clearTimeout(this._curveTimer);
    this._curveTimer = setTimeout(() => this._rebuildCurve(), 60);
  }

  get mode() {
    return this._modeIdx;
  }

  set mode(v) {
    const idx = typeof v === "string" ? WebAudioFxSaturator.MODES.indexOf(v) : Math.round(v);
    this._modeIdx = Math.max(0, Math.min(WebAudioFxSaturator.MODES.length - 1, idx < 0 ? 0 : idx));
    clearTimeout(this._curveTimer);
    this._curveTimer = setTimeout(() => this._rebuildCurve(), 60);
  }

  get tone() {
    return this._toneHz;
  }

  set tone(v) {
    this._toneHz = Math.max(1200, Math.min(16000, v));
    this._wetOut.glide(this._tone.frequency, this._toneHz);
  }

  get wet() {
    return this._wet;
  }

  set wet(v) {
    const next = Math.max(0, Math.min(1, v));
    this._wet = next;
    if (next > 0.001 && !this._wetConnected) {
      this._in.connect(this._preGain);
      this._wetOut.plug();
      this._wetConnected = true;
    } else if (next <= 0.001 && this._wetConnected) {
      this._in.disconnect(this._preGain);
      this._wetOut.release();
      this._wetConnected = false;
    }
    this._wetOut.glide(this._wetGain.gain, next);
  }

  /** Schedule parallel wet gain lock safely without disconnecting wet path on revert. */
  scheduleMix(v, time, tc = 0.008) {
    const next = Math.max(0, Math.min(1, Number(v) || 0));
    const t = Math.max(this.ctx.currentTime, time ?? this.ctx.currentTime);
    if (next > 0.001 && !this._wetConnected) {
      this._in.connect(this._preGain);
      this._wetOut.plug();
      this._wetConnected = true;
    }
    this._wetOut.glide(this._wetGain.gain, next, tc, t);
  }

  /** Schedule drive pre/makeup gain lock only (zero waveshaper LUT rebuilds or timeouts). */
  scheduleAmount(v, time, tc = 0.008) {
    const a = Math.max(0, Math.min(1, Number(v) || 0));
    const t = Math.max(this.ctx.currentTime, time ?? this.ctx.currentTime);
    const preGain = 1 + a * 3;
    const comp = 1 / Math.sqrt(preGain);
    this._wetOut.glide(this._preGain.gain, preGain, tc, t);
    this._wetOut.glide(this._compGain.gain, comp, tc, t);
  }

  get input() {
    return this._in;
  }

  connect(node) {
    this._out.connect(node.input ?? node);
    return this;
  }

  destroy() {
    clearTimeout(this._curveTimer);
    this._wetOut.destroy();
    try { this._in.disconnect(); } catch { /* noop */ }
    try { this._out.disconnect(); } catch { /* noop */ }
  }
}
