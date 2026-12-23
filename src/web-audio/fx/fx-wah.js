import { PathOutput } from "./stage-bypass.js";

/**
 * WebAudioFxWah — zero-worklet audio-rate envelope follower + LFO Auto-Wah.
 *
 * Envelope sidechain uses a full-wave WaveShaper rectifier (`|x|`) -> 18 Hz lowpass
 * smoother modulating a resonant bandpass filter's cutoff frequency.
 * Disconnected from `_in` when `wet === 0` for zero idle CPU and transparent bypass.
 */
function makeRectifierCurve() {
  const n = 257;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    curve[i] = Math.abs(i / 128 - 1);
  }
  return curve;
}

const RECTIFIER_CURVE = makeRectifierCurve();

export default class WebAudioFxWah {
  constructor(ctx, options = {}) {
    this.ctx = ctx;
    this._in = ctx.createGain();
    this._out = ctx.createGain();
    this._dry = ctx.createGain();
    this._wetIn = ctx.createGain();
    this._wahFilter = ctx.createBiquadFilter();
    this._wahFilter.type = "bandpass";
    this._makeupGain = ctx.createGain();
    this._makeupGain.gain.value = 2.2;
    this._wetGain = ctx.createGain();

    this._in.connect(this._dry);
    this._dry.connect(this._out);

    this._wetIn.connect(this._wahFilter);
    this._wahFilter.connect(this._makeupGain);
    this._makeupGain.connect(this._wetGain);
    this._wetOut = new PathOutput(ctx, { from: [this._wetGain], to: this._out });

    // Zero-worklet audio-rate envelope follower
    this._rectifier = ctx.createWaveShaper();
    this._rectifier.curve = RECTIFIER_CURVE;
    this._smoother = ctx.createBiquadFilter();
    this._smoother.type = "lowpass";
    this._smoother.frequency.value = 18;
    this._smoother.Q.value = 0.5;
    this._envDepth = ctx.createGain();

    this._wetIn.connect(this._rectifier);
    this._rectifier.connect(this._smoother);
    this._smoother.connect(this._envDepth);
    this._envDepth.connect(this._wahFilter.frequency);

    // Optional LFO sweep (lazily started only when wet > 0 and lfoAmount > 0)
    this._lfo = null;
    this._lfoDepth = ctx.createGain();
    this._lfoDepth.connect(this._wahFilter.frequency);

    this._wet = clamp(options.wet ?? 0, 0, 1);
    this._baseFreq = clamp(options.baseFreq ?? 320, 150, 1500);
    this._sensitivity = clamp(options.sensitivity ?? 0.65, 0, 1);
    this._q = clamp(options.q ?? 6, 1, 18);
    this._lfoAmount = clamp(options.lfoAmount ?? 0, 0, 1);
    this._rate = clamp(options.rate ?? 1.5, 0.1, 8);

    this._dry.gain.value = 1 - this._wet * 0.7;
    this._wetGain.gain.value = this._wet;
    this._wahFilter.frequency.value = this._baseFreq;
    this._wahFilter.Q.value = this._q;
    this._envDepth.gain.value = this._sensitivity * 3500;
    this._lfoDepth.gain.value = this._lfoAmount * 1200;

    this._wetConnected = false;
    this._syncWetConnection();
    this._syncLfo();
  }

  _smooth(param, val) {
    this._wetOut.glide(param, val);
  }

  _syncLfo() {
    const needLfo = this._wetConnected && this._lfoAmount > 0;
    if (needLfo && !this._lfo) {
      const lfo = this.ctx.createOscillator();
      lfo.type = "sine";
      lfo.frequency.value = this._rate;
      lfo.connect(this._lfoDepth);
      lfo.start();
      this._lfo = lfo;
    } else if (!needLfo && this._lfo) {
      try { this._lfo.stop(); } catch {}
      try { this._lfo.disconnect(); } catch {}
      this._lfo = null;
    }
  }

  _syncWetConnection() {
    if (this._wet > 0 && !this._wetConnected) {
      this._in.connect(this._wetIn);
      this._wetOut.plug();
      this._wetConnected = true;
    } else if (this._wet === 0 && this._wetConnected) {
      try { this._in.disconnect(this._wetIn); } catch {}
      this._wetOut.release();
      this._wetConnected = false;
    }
    this._syncLfo();
  }

  get wet() { return this._wet; }
  set wet(v) {
    this._wet = clamp(v, 0, 1);
    this._syncWetConnection();
    this._dry.gain.setTargetAtTime(1 - this._wet * 0.7, this.ctx.currentTime, 0.02); // always rendered
    this._smooth(this._wetGain.gain, this._wet);
  }

  get baseFreq() { return this._baseFreq; }
  set baseFreq(v) {
    this._baseFreq = clamp(v, 150, 1500);
    this._smooth(this._wahFilter.frequency, this._baseFreq);
  }

  get sensitivity() { return this._sensitivity; }
  set sensitivity(v) {
    this._sensitivity = clamp(v, 0, 1);
    this._smooth(this._envDepth.gain, this._sensitivity * 3500);
  }

  get q() { return this._q; }
  set q(v) {
    this._q = clamp(v, 1, 18);
    this._smooth(this._wahFilter.Q, this._q);
  }

  get lfoAmount() { return this._lfoAmount; }
  set lfoAmount(v) {
    this._lfoAmount = clamp(v, 0, 1);
    this._smooth(this._lfoDepth.gain, this._lfoAmount * 1200);
    this._syncLfo();
  }

  get rate() { return this._rate; }
  set rate(v) {
    this._rate = clamp(v, 0.1, 8);
    if (this._lfo) this._smooth(this._lfo.frequency, this._rate);
  }

  /** Schedule wet send lock without mutating baseline or disconnecting active path. */
  scheduleWet(v, time, tc = 0.008) {
    const next = clamp(v, 0, 1);
    const t = Math.max(this.ctx.currentTime, time ?? this.ctx.currentTime);
    if (next > 0.001 && !this._wetConnected) {
      this._in.connect(this._wetIn);
      this._wetOut.plug();
      this._wetConnected = true;
      this._syncLfo();
    }
    this._dry.gain.setTargetAtTime(1 - next * 0.7, t, tc);
    this._wetOut.glide(this._wetGain.gain, next, tc, t);
  }

  get input() { return this._in; }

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
      this._lfoDepth,
      this._in,
      this._dry,
      this._wetIn,
      this._rectifier,
      this._smoother,
      this._envDepth,
      this._wahFilter,
      this._makeupGain,
      this._wetGain,
      this._out,
    ]) {
      if (!n) continue;
      try { n.disconnect(); } catch {}
    }
    this._lfo = null;
  }
}

function clamp(v, min, max) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;
}
