/**
 * WebAudioFxDelay — dub-style feedback delay with BPM sync, feedback filter,
 * LFO modulation, and Ping-Pong stereo cross-feedback mode.
 *
 * Audio chain:
 *   in -> delayL -> panL (-pingPong) -> wetGain -> out
 *         delayL -> filterL -> feedbackL -> delayR -> panR (+pingPong) -> wetGain -> out
 *                                           delayR -> filterR -> feedbackR -> delayL (loop)
 *   in -> dry -> out
 *   LFO (0.3 Hz sine) -> lfoGain -> delayL.delayTime & delayR.delayTime
 *
 * Supports two modes:
 *   1. BPM-synced: set `interval` (beats) + `bpm` — delay time auto-computes smoothly
 *   2. Direct: set `delayTime` in seconds (for non-sequenced use)
 */
import { sweepToLpFreq, sweepToHpFreq } from "./fx-filter.js";
import { PathOutput } from "./stage-bypass.js";

export default class WebAudioFxDelay {
  static INTERVALS = [
    { label: "1/16", beats: 0.25 },
    { label: "1/8", beats: 0.5 },
    { label: "1/8·", beats: 0.75 },
    { label: "1/4", beats: 1 },
    { label: "1/4·", beats: 1.5 },
    { label: "1/2", beats: 2 },
  ];

  constructor(ctx, options = {}) {
    this.ctx = ctx;

    this._in = ctx.createGain();
    this._out = ctx.createGain();
    this._dry = ctx.createGain();
    this._wetGain = ctx.createGain();

    this._delay = ctx.createDelay(2.0);
    this._delayR = ctx.createDelay(2.0);

    this._filter = ctx.createBiquadFilter();
    this._filter.type = "lowpass";
    this._filter.frequency.value = options.filterFreq ?? 12000;
    this._filter.Q.value = 0.7;

    this._filterR = ctx.createBiquadFilter();
    this._filterR.type = "lowpass";
    this._filterR.frequency.value = options.filterFreq ?? 12000;
    this._filterR.Q.value = 0.7;

    this._feedback = ctx.createGain();
    this._feedbackR = ctx.createGain();

    this._panL = ctx.createStereoPanner();
    this._panR = ctx.createStereoPanner();

    this._bpm = options.bpm ?? 120;
    this._interval = options.interval ?? null; // null = direct delayTime mode
    this._filterSweep = 0;
    this._pingPong = Number(options.pingPong ?? 0) >= 0.5 ? 1 : 0;

    // Set initial delay time synchronously on both taps
    const initialDt = this._interval != null ? this._computeDelayTime() : (options.delayTime ?? 0.25);
    this._currentDelayTime = Math.max(0, Math.min(2, initialDt));
    this._delay.delayTime.value = this._currentDelayTime;
    this._delayR.delayTime.value = this._currentDelayTime;

    const fb = Math.min(0.95, Math.max(0, options.feedback ?? 0.3));
    this._feedbackVal = fb;
    this._feedback.gain.value = fb;
    this._feedbackR.gain.value = fb;

    this._panL.pan.value = this._pingPong ? -this._pingPong : 0;
    this._panR.pan.value = this._pingPong;

    // Apply initial filter state (sweep takes priority over filterFreq)
    if (options.filterSweep != null && options.filterSweep !== 0) {
      this.filterSweep = options.filterSweep;
    }

    // in -> dry -> out
    this._in.connect(this._dry);
    this._dry.connect(this._out);
    this._dry.gain.value = 1;

    // Input send: in → [wetGain] → delay → feedback loop → pan → out
    // Keeping wetGain on the send side lets per-step dub-throw locks ring out after closing.
    this._wetGain.connect(this._delay);

    // True ping-pong cross-feedback loop (mathematically identical to mono delay when pingPong === 0)
    this._delay.connect(this._panL);

    this._delay.connect(this._filter);
    this._filter.connect(this._feedback);
    this._feedback.connect(this._delayR);

    this._delayR.connect(this._panR);

    this._delayR.connect(this._filterR);
    this._filterR.connect(this._feedbackR);
    this._feedbackR.connect(this._delay);

    this._wetOut = new PathOutput(ctx, { from: [this._panL, this._panR], to: this._out, tail: () => this._tailSeconds() });
    this._wetConnected = false;
    this._wetVal = 0;
    this._lfo = null;
    this._lfoGain = ctx.createGain();
    this._modVal = options.modulation ?? 0;
    this._lfoGain.gain.value = this._modVal * 0.003;
    this._lfoGain.connect(this._delay.delayTime);
    this._lfoGain.connect(this._delayR.delayTime);

    this.wet = options.wet ?? 0.2;
  }

  /** Seconds the wet path rings once its input is cut (0 while it's unplugged). */
  tailSeconds() {
    return this._wetOut.plugged ? this._tailSeconds() : 0;
  }

  /** How long the echoes take to fade below -80 dB. */
  _tailSeconds() {
    const repeats = this._feedbackVal > 0 ? Math.log(1e-4) / Math.log(this._feedbackVal) : 0;
    return (Math.ceil(repeats) + 1) * this._currentDelayTime + 0.25;
  }

  _syncLfo() {
    const needLfo = this._wetConnected && this._modVal > 0;
    if (needLfo && !this._lfo) {
      const lfo = this.ctx.createOscillator();
      lfo.type = "sine";
      lfo.frequency.value = 0.3;
      lfo.connect(this._lfoGain);
      lfo.start();
      this._lfo = lfo;
    } else if (!needLfo && this._lfo) {
      try { this._lfo.stop(); } catch {}
      try { this._lfo.disconnect(); } catch {}
      this._lfo = null;
    }
  }

  _smoothDelayTime(dt) {
    const clamped = Math.max(0, Math.min(2, dt));
    this._currentDelayTime = clamped;
    this._wetOut.glide(this._delay.delayTime, clamped);
    this._wetOut.glide(this._delayR.delayTime, clamped);
  }

  // ---- BPM-synced mode ----

  _computeDelayTime() {
    return (60 / this._bpm) * (this._interval ?? 0.75);
  }

  get bpm() {
    return this._bpm;
  }
  set bpm(v) {
    this._bpm = v;
    if (this._interval != null) {
      this._smoothDelayTime(this._computeDelayTime());
    }
  }

  get interval() {
    return this._interval;
  }
  set interval(v) {
    this._interval = v;
    if (v != null) {
      this._smoothDelayTime(this._computeDelayTime());
    }
  }

  // ---- Core properties ----

  get wet() {
    return this._wetVal;
  }
  set wet(v) {
    v = Math.max(0, Math.min(1, v));
    this._wetVal = v;
    if (v > 0 && !this._wetConnected) {
      this._in.connect(this._wetGain);
      this._wetOut.plug();
      this._wetConnected = true;
    } else if (v === 0 && this._wetConnected) {
      try { this._in.disconnect(this._wetGain); } catch {}
      this._wetOut.release();
      this._wetConnected = false;
    }
    this._wetOut.glide(this._wetGain.gain, v);
    this._syncLfo();
  }

  get feedback() {
    return this._feedbackVal;
  }
  set feedback(v) {
    const clamped = Math.min(0.95, Math.max(0, v));
    this._feedbackVal = clamped;
    this._wetOut.glide(this._feedback.gain, clamped);
    this._wetOut.glide(this._feedbackR.gain, clamped);
  }

  get delayTime() {
    return this._currentDelayTime;
  }
  set delayTime(secs) {
    this._smoothDelayTime(secs);
  }

  get pingPong() {
    return this._pingPong;
  }
  set pingPong(v) {
    this._pingPong = Number(v) >= 0.5 ? 1 : 0;
    this._wetOut.glide(this._panL.pan, this._pingPong ? -this._pingPong : 0);
    this._wetOut.glide(this._panR.pan, this._pingPong);
  }

  // ---- Dub features ----

  get filterFreq() {
    return this._filter.frequency.value;
  }
  set filterFreq(v) {
    this._wetOut.glide(this._filter.frequency, v);
    this._wetOut.glide(this._filterR.frequency, v);
  }

  /** Bipolar sweep -1..+1 (LP<-0->HP). Negative = LP, positive = HP, 0 = bypass. */
  get filterSweep() {
    return this._filterSweep;
  }
  set filterSweep(v) {
    this._filterSweep = Math.max(-1, Math.min(1, v));
    if (Math.abs(this._filterSweep) < 0.005) {
      this._filter.type = "lowpass";
      this._filterR.type = "lowpass";
      this._wetOut.glide(this._filter.frequency, 20000);
      this._wetOut.glide(this._filterR.frequency, 20000);
    } else if (this._filterSweep < 0) {
      const f = sweepToLpFreq(this._filterSweep);
      this._filter.type = "lowpass";
      this._filterR.type = "lowpass";
      this._wetOut.glide(this._filter.frequency, f);
      this._wetOut.glide(this._filterR.frequency, f);
    } else {
      const f = sweepToHpFreq(this._filterSweep);
      this._filter.type = "highpass";
      this._filterR.type = "highpass";
      this._wetOut.glide(this._filter.frequency, f);
      this._wetOut.glide(this._filterR.frequency, f);
    }
  }

  /** Modulation depth 0–1 (scaled internally to seconds). */
  get modulation() {
    return this._modVal;
  }
  set modulation(v) {
    this._modVal = Math.max(0, Math.min(1, v));
    this._wetOut.glide(this._lfoGain.gain, this._modVal * 0.003);
    this._syncLfo();
  }

  /** Schedule wet send lock without mutating baseline or disconnecting active tails. */
  scheduleWet(v, time, tc = 0.008) {
    const next = Math.max(0, Math.min(1, Number(v) || 0));
    const t = Math.max(this.ctx.currentTime, time ?? this.ctx.currentTime);
    if (next > 0.001 && !this._wetConnected) {
      this._in.connect(this._wetGain);
      this._wetOut.plug();
      this._wetConnected = true;
      this._syncLfo();
    }
    this._wetOut.glide(this._wetGain.gain, next, tc, t);
  }

  /** Schedule feedback gain lock without mutating baseline `this._feedbackVal`. */
  scheduleFeedback(v, time, tc = 0.008) {
    const fb = Math.min(0.95, Math.max(0, Number(v) || 0));
    const t = Math.max(this.ctx.currentTime, time ?? this.ctx.currentTime);
    this._wetOut.glide(this._feedback.gain, fb, tc, t);
    this._wetOut.glide(this._feedbackR.gain, fb, tc, t);
  }

  // ---- Routing ----

  get input() {
    return this._in;
  }

  connect(node) {
    this._out.connect(node.input ?? node);
    return this;
  }

  destroy() {
    this._wetOut.destroy();
    if (this._lfo) {
      try { this._lfo.stop(); } catch {}
    }
    for (const n of [
      this._lfo,
      this._lfoGain,
      this._in,
      this._dry,
      this._delay,
      this._delayR,
      this._filter,
      this._filterR,
      this._feedback,
      this._feedbackR,
      this._panL,
      this._panR,
      this._wetGain,
      this._out,
    ]) {
      if (!n) continue;
      try { n.disconnect(); } catch {}
    }
    this._lfo = null;
  }
}
