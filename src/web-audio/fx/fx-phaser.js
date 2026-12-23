import { PathOutput } from "./stage-bypass.js";

/**
 * WebAudioFxPhaser — stereo 4-stage all-pass phaser with feedback and stereo LFO spread.
 *
 * Dry signal passes transparently when wet = 0 (wet branch disconnected from _in to save CPU).
 * When active, parallel Left/Right 4-stage all-pass chains sweep around staggered frequencies
 * with optional phase offset controlled by `spread`.
 */
const STAGE_RATIOS = [0.5, 0.85, 1.35, 2.1];

export default class WebAudioFxPhaser {
  constructor(ctx, options = {}) {
    this.ctx = ctx;
    this._in = ctx.createGain();
    this._out = ctx.createGain();
    this._dry = ctx.createGain();
    this._wetIn = ctx.createGain();
    this._wetGain = ctx.createGain();

    this._dry.gain.value = 1;
    this._in.connect(this._dry);
    this._dry.connect(this._out);

    this._panL = ctx.createStereoPanner();
    this._panR = ctx.createStereoPanner();
    this._fbL = ctx.createGain();
    this._fbR = ctx.createGain();

    this._stagesL = STAGE_RATIOS.map(() => {
      const f = ctx.createBiquadFilter();
      f.type = "allpass";
      f.Q.value = 0.7;
      return f;
    });
    this._stagesR = STAGE_RATIOS.map(() => {
      const f = ctx.createBiquadFilter();
      f.type = "allpass";
      f.Q.value = 0.7;
      return f;
    });

    this._wetIn.connect(this._stagesL[0]);
    this._wetIn.connect(this._stagesR[0]);
    for (let i = 0; i < 3; i++) {
      this._stagesL[i].connect(this._stagesL[i + 1]);
      this._stagesR[i].connect(this._stagesR[i + 1]);
    }
    this._stagesL[3].connect(this._panL);
    this._stagesR[3].connect(this._panR);
    this._stagesL[3].connect(this._fbL);
    this._fbL.connect(this._stagesL[0]);
    this._stagesR[3].connect(this._fbR);
    this._fbR.connect(this._stagesR[0]);

    this._panL.connect(this._wetGain);
    this._panR.connect(this._wetGain);
    this._wetOut = new PathOutput(ctx, { from: [this._wetGain], to: this._out });

    this._lfo = null;
    this._lfoGainL = ctx.createGain();
    this._lfoGainR = ctx.createGain();
    for (let i = 0; i < 4; i++) {
      this._lfoGainL.connect(this._stagesL[i].frequency);
      this._lfoGainR.connect(this._stagesR[i].frequency);
    }

    this._wet = clamp(options.wet ?? 0, 0, 1);
    this._rate = clamp(options.rate ?? 0.4, 0.05, 8);
    this._depth = clamp(options.depth ?? 0.7, 0, 1);
    this._feedback = clamp(options.feedback ?? 0.4, 0, 0.85);
    this._center = clamp(options.center ?? 900, 200, 4000);
    this._spread = clamp(options.spread ?? 1, 0, 1);

    this._wetGain.gain.value = this._wet;
    this._fbL.gain.value = this._feedback;
    this._fbR.gain.value = this._feedback;
    this._panL.pan.value = -this._spread;
    this._panR.pan.value = this._spread;
    this._applyFrequencies(true);

    this._wetConnected = false;
    this._syncWetConnection();
    this._syncLfo();
  }

  _smooth(param, val) {
    this._wetOut.glide(param, val);
  }

  _syncLfo() {
    if (this._wetConnected && !this._lfo) {
      const lfo = this.ctx.createOscillator();
      lfo.type = "sine";
      lfo.frequency.value = this._rate;
      lfo.connect(this._lfoGainL);
      lfo.connect(this._lfoGainR);
      lfo.start();
      this._lfo = lfo;
    } else if (!this._wetConnected && this._lfo) {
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

  _applyFrequencies(immediate = false) {
    const modSpan = this._depth * this._center * 0.45;
    const modL = modSpan;
    const modR = modSpan * (1 - 2 * this._spread);
    const set = (param, val) => {
      if (immediate) param.value = val;
      else this._smooth(param, val);
    };
    set(this._lfoGainL.gain, modL);
    set(this._lfoGainR.gain, modR);
    for (let i = 0; i < 4; i++) {
      const freq = clamp(this._center * STAGE_RATIOS[i], 60, 16000);
      set(this._stagesL[i].frequency, freq);
      set(this._stagesR[i].frequency, freq);
    }
  }

  get wet() { return this._wet; }
  set wet(v) {
    this._wet = clamp(v, 0, 1);
    this._syncWetConnection();
    this._smooth(this._wetGain.gain, this._wet);
  }

  get rate() { return this._rate; }
  set rate(v) {
    this._rate = clamp(v, 0.05, 8);
    if (this._lfo) this._smooth(this._lfo.frequency, this._rate);
  }

  get depth() { return this._depth; }
  set depth(v) {
    this._depth = clamp(v, 0, 1);
    this._applyFrequencies(false);
  }

  get feedback() { return this._feedback; }
  set feedback(v) {
    this._feedback = clamp(v, 0, 0.85);
    this._smooth(this._fbL.gain, this._feedback);
    this._smooth(this._fbR.gain, this._feedback);
  }

  get center() { return this._center; }
  set center(v) {
    this._center = clamp(v, 200, 4000);
    this._applyFrequencies(false);
  }

  get spread() { return this._spread; }
  set spread(v) {
    this._spread = clamp(v, 0, 1);
    this._smooth(this._panL.pan, -this._spread);
    this._smooth(this._panR.pan, this._spread);
    this._applyFrequencies(false);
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
    for (const n of [this._lfo, this._lfoGainL, this._lfoGainR, this._in, this._dry, this._wetIn, this._wetGain, this._fbL, this._fbR, this._panL, this._panR, this._out, ...this._stagesL, ...this._stagesR]) {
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
