/**
 * WebAudioFxFilter — combined HP + LP with a single bipolar sweep control.
 *
 * Audio chain:  in → HPF → LPF → out
 *
 * sweep = 0   → both filters at bypass (HP: 20Hz, LP: 20kHz) — no effect
 * sweep < 0   → LP sweeps down: 0 → -1 maps 20kHz → 80Hz (log). HP stays at 20Hz.
 * sweep > 0   → HP sweeps up:   0 → +1 maps 20Hz → 8kHz  (log). LP stays at 20kHz.
 *
 * Inline (no dry/wet) — acts as a DJ-style sweep filter. At sweep 0 with
 * default resonance (and no step lock running) both filters are bypassed and
 * fed no signal, so an idle filter costs no audio-thread time (stage-bypass.js).
 */

import StageBypass, { IdleWatcher } from "./stage-bypass.js";

export const SWEEP_LP_MAX = 20000;
export const SWEEP_LP_MIN = 80;
export const SWEEP_HP_MIN = 20;
export const SWEEP_HP_MAX = 8000;

/** Map sweep position (-1..0) to LP cutoff frequency. */
export function sweepToLpFreq(v) {
  return SWEEP_LP_MAX * Math.pow(SWEEP_LP_MIN / SWEEP_LP_MAX, -Math.min(0, v));
}

/** Map sweep position (0..+1) to HP cutoff frequency. */
export function sweepToHpFreq(v) {
  return SWEEP_HP_MIN * Math.pow(SWEEP_HP_MAX / SWEEP_HP_MIN, Math.max(0, v));
}

export default class WebAudioFxFilter {
  constructor(ctx, options = {}) {
    this.ctx = ctx;
    this._sweep = Math.max(-1, Math.min(1, options.sweep ?? 0));
    this._q = options.q ?? 0.7;
    this._in = ctx.createGain();
    this._out = ctx.createGain();
    this._locked = new Set(); // "sweep" / "q" while a step lock holds them away from baseline

    this._hp = ctx.createBiquadFilter();
    this._hp.type = "highpass";
    this._hp.Q.value = options.q ?? 0.7;

    this._lp = ctx.createBiquadFilter();
    this._lp.type = "lowpass";
    this._lp.Q.value = options.q ?? 0.7;

    // in -> [bypass | hp -> lp] -> out
    this._hp.connect(this._lp);
    this._bypass = new StageBypass(ctx, {
      input: this._in,
      output: this._out,
      pathIn: this._hp,
      pathOut: this._lp,
      engaged: !this._isNeutral(),
    });
    this._idle = new IdleWatcher(ctx, { isNeutral: () => this._isNeutral(), release: () => this._bypass.release() });

    // Apply initial sweep (sets both filter frequencies)
    this.sweep = this._sweep;
  }

  /** Neutral = fully open (sweep 0) with no audible resonance peak at the 20 Hz / 20 kHz corners. */
  _isNeutral() {
    return Math.abs(this._sweep) < 1e-4 && this._q <= 0.75 && !this._locked?.size;
  }

  /** True while the filters are in the signal path. */
  get engaged() {
    return this._bypass.engaged;
  }

  _changed(engageNow, until = this.ctx.currentTime) {
    if (engageNow) this._bypass.engage();
    this._idle.busy(until);
  }

  get sweep() {
    return this._sweep;
  }
  set sweep(v) {
    this._sweep = Math.max(-1, Math.min(1, v));
    this._locked.delete("sweep");
    const t = this.ctx.currentTime;
    this._lp.frequency.setTargetAtTime(sweepToLpFreq(this._sweep), t, 0.02);
    this._hp.frequency.setTargetAtTime(sweepToHpFreq(this._sweep), t, 0.02);
    this._changed(!this._isNeutral());
  }

  // Direct setters kept for programmatic use / backwards-compat
  get lpFreq() {
    return this._lp.frequency.value;
  }
  set lpFreq(v) {
    this._bypass.engage(); // direct frequency control keeps the filter in circuit
    this._lp.frequency.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  get hpFreq() {
    return this._hp.frequency.value;
  }
  set hpFreq(v) {
    this._bypass.engage();
    this._hp.frequency.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  get q() {
    return this._q;
  }
  set q(v) {
    this._q = v;
    this._locked.delete("q");
    const t = this.ctx.currentTime;
    this._lp.Q.setTargetAtTime(v, t, 0.02);
    this._hp.Q.setTargetAtTime(v, t, 0.02);
    this._changed(!this._isNeutral());
  }

  /** Schedule a click-free sweep lock without mutating user baseline `this._sweep`. */
  scheduleSweep(v, time, tc = 0.008) {
    const s = Math.max(-1, Math.min(1, Number(v) || 0));
    const t = Math.max(this.ctx.currentTime, time ?? this.ctx.currentTime);
    this._lp.frequency.setTargetAtTime(sweepToLpFreq(s), t, tc);
    this._hp.frequency.setTargetAtTime(sweepToHpFreq(s), t, tc);
    if (Math.abs(s - this._sweep) >= 1e-4) this._locked.add("sweep");
    else this._locked.delete("sweep");
    this._changed(Math.abs(s) >= 1e-4, t + tc * 5);
  }

  /** Schedule a click-free resonance lock without mutating stored UI state. */
  scheduleQ(v, time, tc = 0.008) {
    const q = Math.max(0.5, Math.min(12, Number(v) || 0.7));
    const t = Math.max(this.ctx.currentTime, time ?? this.ctx.currentTime);
    this._lp.Q.setTargetAtTime(q, t, tc);
    this._hp.Q.setTargetAtTime(q, t, tc);
    if (Math.abs(q - this._q) >= 1e-3) this._locked.add("q");
    else this._locked.delete("q");
    this._changed(q > 0.75, t + tc * 5);
  }

  get input() {
    return this._in;
  }

  connect(node) {
    this._out.connect(node.input ?? node);
    return this;
  }

  destroy() {
    this._idle.destroy();
    this._bypass.destroy();
    for (const n of [this._in, this._hp, this._lp, this._out]) {
      try {
        n.disconnect();
      } catch {}
    }
  }
}
