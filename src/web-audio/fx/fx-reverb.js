/**
 * WebAudioFxReverb — ConvolverNode with a synthesized impulse response.
 *
 * The impulse response (reverb-impulse.js) is made the first time the reverb is
 * turned up, in a worker on live contexts (the wet sound starts a moment later)
 * and at once in offline renders. The dry signal always passes through at full
 * gain; the wet gain controls reverb amount.
 *
 * Wet signal chain:
 *   in → preDelay → convolver → hp → lp → wetGain → out
 *
 * Controls:
 *   wet        — reverb send level (0–1)
 *   decay      — tail length in seconds (rebuilds IR)
 *   preDelay   — ms before tail starts (0–80ms)
 *   hpFreq     — HP filter on wet path, cuts mud (20–800 Hz)
 *   lpFreq     — LP filter on wet path, simulates air damping (2k–20k Hz)
 *   damping    — high-frequency decay rate (0 = bright, 1 = dark/muffled)
 *   width      — stereo width (0 = mono, 1 = full stereo)
 *
 * Usage:
 *   const reverb = new WebAudioFxReverb(ctx, { decay: 3, wet: 0.4, damping: 0.5 });
 *   synth.connect(reverb);
 *   reverb.connect(ctx.destination);
 *   reverb.wet = 0.6; // update at any time
 */
import { PathOutput } from "./stage-bypass.js";
import { canUseImpulseWorker, synthesizeImpulseAsync } from "./reverb-impulse-client.js";
import { synthesizeImpulse } from "./reverb-impulse.js";

const irCacheByCtx = new WeakMap();
const MAX_IR_CACHE_PER_CTX = 24;

export default class WebAudioFxReverb {
  constructor(ctx, options = {}) {
    this.ctx = ctx;

    this._in = ctx.createGain();
    this._out = ctx.createGain();
    this._dry = ctx.createGain();
    this._wetGain = ctx.createGain();
    this._convolver = ctx.createConvolver();

    this._preDelay = ctx.createDelay(0.1);
    this._preDelayMs = options.preDelay ?? 0;
    this._preDelay.delayTime.value = this._preDelayMs / 1000;

    this._hp = ctx.createBiquadFilter();
    this._hp.type = "highpass";
    this._hpFreq = options.hpFreq ?? 80;
    this._hp.frequency.value = this._hpFreq;
    this._hp.Q.value = 0.5;

    this._lp = ctx.createBiquadFilter();
    this._lp.type = "lowpass";
    this._lpFreq = options.lpFreq ?? 8000;
    this._lp.frequency.value = this._lpFreq;
    this._lp.Q.value = 0.5;

    this._decay = Math.max(0.1, options.decay ?? 2.5);
    this._damping = Math.max(0, Math.min(1, options.damping ?? 0.5));
    this._width = Math.max(0, Math.min(1, options.width ?? 1));
    this._irDirty = true;

    // in → dry → out
    this._in.connect(this._dry);
    this._dry.connect(this._out);
    this._dry.gain.value = 1;

    // Input send: in → [wetGain] → preDelay → convolver → hp → lp → out
    // Keeping wetGain on the send side lets per-step reverb-throw locks ring out after closing.
    this._wetGain.connect(this._preDelay);
    this._preDelay.connect(this._convolver);
    this._convolver.connect(this._hp);
    this._hp.connect(this._lp);
    this._wetOut = new PathOutput(ctx, { from: [this._lp], to: this._out, tail: () => this._tailSeconds() });

    this._wetConnected = false;
    this._wetVal = 0;
    this.wet = options.wet ?? 0.3;
  }

  _impulseOptions() {
    return { sampleRate: this.ctx.sampleRate, decay: this._decay, damping: this._damping, width: this._width };
  }

  /** The current settings' key in the per-context impulse cache. */
  _impulseKey() {
    return `${this.ctx.sampleRate}|${this._decay.toFixed(2)}|${this._damping.toFixed(2)}|${this._width.toFixed(2)}`;
  }

  _cache() {
    let map = irCacheByCtx.get(this.ctx);
    if (!map) irCacheByCtx.set(this.ctx, (map = new Map()));
    return map;
  }

  /** Keep synthesized channels as an AudioBuffer other reverbs with these settings share. */
  _store(key, channels) {
    const map = this._cache();
    if (map.has(key)) return map.get(key);
    const buf = this.ctx.createBuffer(2, channels[0].length, this.ctx.sampleRate);
    channels.forEach((data, i) => buf.getChannelData(i).set(data));
    if (map.size >= MAX_IR_CACHE_PER_CTX) map.delete(map.keys().next().value);
    map.set(key, buf);
    return buf;
  }

  _useImpulse(key, buf) {
    if (key === this._impulseInUse) return; // setting a buffer costs main-thread time, even the same one
    this._convolver.buffer = buf;
    this._impulseInUse = key;
  }

  /**
   * Give the convolver the impulse for the current settings. Live contexts
   * synthesize a new one in a worker: until it arrives the wet path keeps the
   * old impulse, or stays silent. Offline renders can't wait, so they do it here.
   */
  _loadImpulse() {
    this._irDirty = false;
    const key = this._impulseKey();
    const cached = this._cache().get(key);
    if (cached) return this._useImpulse(key, cached);
    const offline = typeof this.ctx.startRendering === "function";
    if (offline || !canUseImpulseWorker()) {
      return this._useImpulse(key, this._store(key, synthesizeImpulse(this._impulseOptions())));
    }
    if (this._impulseQueued) return;
    this._impulseQueued = true;
    // After the current task, so a song load that sets wet, decay, damping… asks once.
    queueMicrotask(async () => {
      this._impulseQueued = false;
      const wanted = this._impulseKey();
      const channels = this._cache().has(wanted) ? null : await synthesizeImpulseAsync(this._impulseOptions());
      if (this._destroyed) return;
      const buf = channels ? this._store(wanted, channels) : this._cache().get(wanted);
      if (wanted === this._impulseKey()) this._useImpulse(wanted, buf); // else newer settings are on their way
    });
  }

  /** Rebuild the IR (called when decay, damping, or width change).
   *  Debounced to avoid blocking the main thread during knob drags, and skipped when dry. */
  _rebuild() {
    this._irDirty = true;
    clearTimeout(this._rebuildTimer);
    if (!this._wetConnected) return;
    this._rebuildTimer = setTimeout(() => {
      if (!this._wetConnected) return;
      this._loadImpulse();
    }, 120);
  }

  // ---- Properties ----

  get wet() {
    return this._wetVal;
  }
  set wet(v) {
    v = Math.max(0, Math.min(1, v));
    this._wetVal = v;
    // Connect/disconnect wet processing chain & synthesize/lookup IR lazily to save CPU/RAM
    if (v > 0 && !this._wetConnected) {
      if (this._irDirty) this._loadImpulse();
      this._in.connect(this._wetGain);
      this._wetOut.plug();
      this._wetConnected = true;
    } else if (v === 0 && this._wetConnected) {
      clearTimeout(this._rebuildTimer);
      try { this._in.disconnect(this._wetGain); } catch {}
      this._wetOut.release();
      this._wetConnected = false;
    }
    this._wetGain.gain.cancelScheduledValues?.(this.ctx.currentTime);
    this._wetOut.glide(this._wetGain.gain, v);
  }

  /** Decay tail length in seconds. Rebuilds the impulse response. */
  get decay() {
    return this._decay;
  }
  set decay(v) {
    this._decay = Math.max(0.1, v);
    this._rebuild();
  }

  /** Pre-delay in milliseconds (0–80). */
  get preDelay() {
    return this._preDelayMs;
  }
  set preDelay(ms) {
    this._preDelayMs = Math.max(0, Math.min(80, ms));
    this._wetOut.glide(this._preDelay.delayTime, this._preDelayMs / 1000);
  }

  /** High-pass frequency on wet path (Hz). */
  get hpFreq() {
    return this._hpFreq;
  }
  set hpFreq(hz) {
    this._hpFreq = hz;
    this._wetOut.glide(this._hp.frequency, hz);
  }

  /** Low-pass / damping frequency on wet path (Hz). */
  get lpFreq() {
    return this._lpFreq;
  }
  set lpFreq(hz) {
    this._lpFreq = hz;
    this._wetOut.glide(this._lp.frequency, hz);
  }

  /** HF damping amount (0 = bright, 1 = dark). Rebuilds the impulse response. */
  get damping() {
    return this._damping;
  }
  set damping(v) {
    this._damping = Math.max(0, Math.min(1, v));
    this._rebuild();
  }

  /** Stereo width (0 = mono, 1 = full stereo). Rebuilds the impulse response. */
  get width() {
    return this._width;
  }
  set width(v) {
    this._width = Math.max(0, Math.min(1, v));
    this._rebuild();
  }

  /** Schedule wet send lock (reuses cached IR, never rebakes or disconnects mid-playback). */
  scheduleWet(v, time, tc = 0.008) {
    const next = Math.max(0, Math.min(1, Number(v) || 0));
    const t = Math.max(this.ctx.currentTime, time ?? this.ctx.currentTime);
    if (next > 0.001 && !this._wetConnected) {
      if (this._irDirty) this._loadImpulse();
      this._in.connect(this._wetGain);
      this._wetOut.plug();
      this._wetConnected = true;
    }
    this._wetOut.glide(this._wetGain.gain, next, tc, t);
  }

  /** Entry point — upstream sources connect here. */
  get input() {
    return this._in;
  }

  _tailSeconds() {
    return this._decay + this._preDelayMs / 1000 + 0.25;
  }

  /** Seconds the wet path rings once its input is cut (0 while it's unplugged). */
  tailSeconds() {
    return this._wetOut.plugged ? this._tailSeconds() : 0;
  }

  connect(node) {
    this._out.connect(node.input ?? node);
    return this;
  }

  destroy() {
    this._destroyed = true;
    clearTimeout(this._rebuildTimer);
    this._wetOut.destroy();
    for (const n of [this._in, this._dry, this._preDelay, this._convolver, this._hp, this._lp, this._wetGain, this._out]) {
      try { n.disconnect(); } catch {}
    }
  }
}
