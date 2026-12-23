import { PathOutput } from "./stage-bypass.js";

/**
 * WebAudioFxWidth — stereo width (Mid/Side), Haas micro-delay, and optional mono-bass crossover.
 *
 * Graph:
 *   _in ─→ _fullGain ───────────────────────────────→ _bandIn  (active when monoBass < 0.5)
 *       ├─→ _hpFilter → _highGain ──────────────────→ _bandIn  (active when monoBass >= 0.5)
 *       └─→ _lpFilter → _lowSplitter → _lowMonoSum ─→ _lowMerger → _lowGain → _out
 *
 *   _bandIn → _splitter(2)
 *     ch 0 (L) ─────────────────────────→ _ll / _rl ─→ _merger(2) → _out
 *     ch 1 (R) → _haasDelay (0..18 ms) ─→ _lr / _rr ─→ _merger(2) → _out
 *
 * At defaults (width = 1, haasMs = 0, monoBass = 0), L_out = L and R_out = R with unity gain.
 */
export default class WebAudioFxWidth {
  constructor(ctx, options = {}) {
    this.ctx = ctx;
    this._in = ctx.createGain();
    this._bandIn = ctx.createGain();
    this._out = ctx.createGain();

    this._bypass = ctx.createGain();
    this._bypass.gain.value = 1;
    this._bypass.connect(this._out);
    this._bypassConnected = false;
    this._activeConnected = false;

    // Crossover paths (full-band bypass vs HP+LP mono-bass split) — connected only when non-neutral
    this._fullGain = ctx.createGain();
    this._hpFilter = ctx.createBiquadFilter();
    this._hpFilter.type = "highpass";
    this._hpFilter.Q.value = 0.707;
    this._highGain = ctx.createGain();

    this._lpFilter = ctx.createBiquadFilter();
    this._lpFilter.type = "lowpass";
    this._lpFilter.Q.value = 0.707;
    this._lowSplitter = ctx.createChannelSplitter(2);
    this._lowMonoSum = ctx.createGain();
    this._lowMonoSum.gain.value = 0.5;
    this._lowMerger = ctx.createChannelMerger(2);
    this._lowGain = ctx.createGain();

    this._fullGain.connect(this._bandIn);

    this._hpFilter.connect(this._highGain);
    this._highGain.connect(this._bandIn);

    this._lpFilter.connect(this._lowSplitter);
    this._lowSplitter.connect(this._lowMonoSum, 0);
    this._lowSplitter.connect(this._lowMonoSum, 1);
    this._lowMonoSum.connect(this._lowMerger, 0, 0);
    this._lowMonoSum.connect(this._lowMerger, 0, 1);
    this._lowMerger.connect(this._lowGain);

    // Haas micro-delay + Mid/Side gain matrix
    this._splitter = ctx.createChannelSplitter(2);
    this._haasDelay = ctx.createDelay(0.05);
    this._ll = ctx.createGain();
    this._lr = ctx.createGain();
    this._rl = ctx.createGain();
    this._rr = ctx.createGain();
    this._merger = ctx.createChannelMerger(2);

    this._bandIn.connect(this._splitter);
    this._splitter.connect(this._ll, 0);
    this._splitter.connect(this._rl, 0);
    this._splitter.connect(this._haasDelay, 1);
    this._haasDelay.connect(this._lr);
    this._haasDelay.connect(this._rr);

    this._ll.connect(this._merger, 0, 0);
    this._lr.connect(this._merger, 0, 0);
    this._rl.connect(this._merger, 0, 1);
    this._rr.connect(this._merger, 0, 1);
    this._activeOut = new PathOutput(ctx, { from: [this._merger, this._lowGain], to: this._out });

    this._width = 1;
    this._haasMs = 0;
    this._monoBass = 0;
    this._monoFreq = 120;

    this.width = options.width ?? 1;
    this.haasMs = options.haasMs ?? 0;
    this.monoFreq = options.monoFreq ?? 120;
    this.monoBass = options.monoBass ?? 0;
    this._syncBypass();
  }

  _syncBypass() {
    const neutral = Math.abs(this._width - 1) <= 0.001 && this._haasMs <= 0.01 && this._monoBass < 0.5;
    if (neutral) {
      if (!this._bypassConnected) {
        this._in.connect(this._bypass);
        this._bypassConnected = true;
      }
      if (this._activeConnected) {
        try { this._in.disconnect(this._fullGain); } catch {}
        try { this._in.disconnect(this._hpFilter); } catch {}
        try { this._in.disconnect(this._lpFilter); } catch {}
        this._activeOut.release();
        this._activeConnected = false;
      }
    } else {
      if (!this._activeConnected) {
        this._in.connect(this._fullGain);
        this._in.connect(this._hpFilter);
        this._in.connect(this._lpFilter);
        this._activeOut.plug();
        this._activeConnected = true;
      }
      if (this._bypassConnected) {
        try { this._in.disconnect(this._bypass); } catch {}
        this._bypassConnected = false;
      }
    }
  }

  _smooth(param, val) {
    if (!param) return;
    this._activeOut.glide(param, val);
  }

  get width() {
    return this._width;
  }
  set width(v) {
    const w = Math.max(0, Math.min(2, Number.isFinite(v) ? v : 1));
    this._width = w;
    const same = (1 + w) / 2;
    const cross = (1 - w) / 2;
    this._syncBypass();
    this._smooth(this._ll.gain, same);
    this._smooth(this._rr.gain, same);
    this._smooth(this._lr.gain, cross);
    this._smooth(this._rl.gain, cross);
  }

  /** Exposed for unit inspection / diagnostics. */
  get matrixGains() {
    return {
      ll: this._ll.gain.value,
      lr: this._lr.gain.value,
      rl: this._rl.gain.value,
      rr: this._rr.gain.value,
    };
  }

  get haasMs() {
    return this._haasMs;
  }
  set haasMs(v) {
    const ms = Math.max(0, Math.min(18, Number.isFinite(v) ? v : 0));
    this._haasMs = ms;
    this._syncBypass();
    this._smooth(this._haasDelay.delayTime, ms / 1000);
  }

  get monoBass() {
    return this._monoBass;
  }
  set monoBass(v) {
    const active = (Number.isFinite(v) ? v : 0) >= 0.5 ? 1 : 0;
    this._monoBass = active;
    this._syncBypass();
    this._smooth(this._fullGain.gain, active ? 0 : 1);
    this._smooth(this._highGain.gain, active ? 1 : 0);
    this._smooth(this._lowGain.gain, active ? 1 : 0);
  }

  get monoFreq() {
    return this._monoFreq;
  }
  set monoFreq(v) {
    const hz = Math.max(60, Math.min(300, Number.isFinite(v) ? v : 120));
    this._monoFreq = hz;
    this._smooth(this._hpFilter.frequency, hz);
    this._smooth(this._lpFilter.frequency, hz);
  }

  /** Schedule stereo width lock via matrix gains without disconnecting active matrix. */
  scheduleWidth(v, time, tc = 0.008) {
    const w = Math.max(0, Math.min(2, Number.isFinite(v) ? v : 1));
    const t = Math.max(this.ctx.currentTime, time ?? this.ctx.currentTime);
    if (Math.abs(w - 1) > 0.001 && !this._activeConnected) {
      this._in.connect(this._fullGain);
      this._in.connect(this._hpFilter);
      this._in.connect(this._lpFilter);
      this._activeOut.plug();
      this._activeConnected = true;
      if (this._bypassConnected) {
        try { this._in.disconnect(this._bypass); } catch {}
        this._bypassConnected = false;
      }
    }
    const same = (1 + w) / 2;
    const cross = (1 - w) / 2;
    this._activeOut.glide(this._ll.gain, same, tc, t);
    this._activeOut.glide(this._rr.gain, same, tc, t);
    this._activeOut.glide(this._lr.gain, cross, tc, t);
    this._activeOut.glide(this._rl.gain, cross, tc, t);
  }

  get input() {
    return this._in;
  }

  connect(node) {
    this._out.connect(node.input ?? node);
    return this;
  }

  disconnect() {
    this._out.disconnect();
  }

  destroy() {
    this._activeOut.destroy();
    try { this._in.disconnect(); } catch { /* noop */ }
    try { this._out.disconnect(); } catch { /* noop */ }
  }
}
