import { PathOutput } from "./stage-bypass.js";

/**
 * WebAudioFxPunch - parallel compressor ("punch") stage.
 *
 * Self-contained dynamics stage: dry/wet parallel blending around a
 * DynamicsCompressorNode with a fixed knee, makeup gain in dB, and
 * attack/release in seconds. Transparent (dry pass-through, zero compressor
 * CPU) when mix is 0.
 *
 * Usage:
 * const punch = new WebAudioFxPunch(ctx, { mix: 0.4, threshold: -18, ratio: 4, attack: 0.015, release: 0.12, makeup: 0 });
 * synth.connect(punch);
 * punch.connect(ctx.destination);
 */
export default class WebAudioFxPunch {
  constructor(ctx, options = {}) {
    this.ctx = ctx;
    this._in = ctx.createGain();
    this._dry = ctx.createGain();
    this._comp = ctx.createDynamicsCompressor();
    this._comp.knee.value = 6;
    this._makeup = ctx.createGain();
    this._wetGain = ctx.createGain();
    this._out = ctx.createGain();

    this._in.connect(this._dry);
    this._dry.connect(this._out);
    this._comp.connect(this._makeup);
    this._makeup.connect(this._wetGain);
    this._wetOut = new PathOutput(ctx, { from: [this._wetGain], to: this._out });

    this._dry.gain.value = 1;
    this._wetConnected = false;

    this.threshold = options.threshold ?? -18;
    this.ratio = options.ratio ?? 4;
    this.attack = options.attack ?? 0.015;
    this.release = options.release ?? 0.12;
    this.makeup = options.makeup ?? 0;
    this.mix = options.mix ?? 0;
  }

  _setParam(param, value, min, max) {
    const v = Math.max(min, Math.min(max, value));
    this._wetOut.glide(param, v);
    return v;
  }

  get threshold() { return this._threshold; }
  set threshold(v) {
    this._threshold = this._setParam(this._comp.threshold, v, -48, 0);
  }

  get ratio() { return this._ratio; }
  set ratio(v) {
    this._ratio = this._setParam(this._comp.ratio, v, 1, 20);
  }

  get attack() { return this._attack; }
  set attack(v) {
    this._attack = this._setParam(this._comp.attack, v, 0.001, 0.1);
  }

  get release() { return this._release; }
  set release(v) {
    this._release = this._setParam(this._comp.release, v, 0.02, 0.6);
  }

  get makeup() { return this._makeupDb; }
  set makeup(v) {
    this._makeupDb = Math.max(0, Math.min(18, v));
    const gain = Math.pow(10, this._makeupDb / 20);
    this._wetOut.glide(this._makeup.gain, gain);
  }

  get mix() { return this._mix; }
  set mix(v) {
    const next = Math.max(0, Math.min(1, v));
    this._mix = next;
    this._dry.gain.setTargetAtTime(1 - next, this.ctx.currentTime, 0.02);
    if (next > 0.001 && !this._wetConnected) {
      this._in.connect(this._comp);
      this._wetOut.plug();
      this._wetConnected = true;
    } else if (next <= 0.001 && this._wetConnected) {
      this._in.disconnect(this._comp);
      this._wetOut.release();
      this._wetConnected = false;
    }
    this._wetOut.glide(this._wetGain.gain, next);
  }

  /** Live gain-reduction amount (0..1). */
  get reduction() {
    return this._comp.reduction ?? 0;
  }

  get input() {
    return this._in;
  }

  connect(node) {
    this._out.connect(node.input ?? node);
    return this;
  }

  destroy() {
    this._wetOut.destroy();
    try { this._in.disconnect(); } catch { /* noop */ }
    try { this._out.disconnect(); } catch { /* noop */ }
  }
}
