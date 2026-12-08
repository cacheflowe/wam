/**
 * StageBypass — click-free "take this stage out of the signal path" switch.
 *
 *   input ─→ dry ──────────────────────→ output
 *         └→ pathIn … pathOut ─→ wet ──→ output     (pathIn only connected while engaged)
 *
 * While released, `input` is disconnected from `pathIn`, so the processing
 * nodes get no signal: Chrome stops rendering them once their tail ends, and
 * an always-on stage costs nothing when it's neutral. Switching crossfades
 * the two paths over `fade` seconds, so it's safe even when the path isn't an
 * exact identity at neutral (e.g. a 20 Hz HP + 20 kHz LP).
 *
 *   const bp = new StageBypass(ctx, { input, output, pathIn, pathOut, engaged: false });
 *   bp.engage();   // fade the processing path in
 *   bp.release();  // fade it out, then disconnect pathIn
 */
export default class StageBypass {
  constructor(ctx, { input, output, pathIn, pathOut, engaged = false, fade = 0.012 }) {
    this.ctx = ctx;
    this._input = input;
    this._pathIn = pathIn;
    this._fade = fade;
    this._dry = ctx.createGain();
    this._wet = ctx.createGain();
    input.connect(this._dry);
    this._dry.connect(output);
    pathOut.connect(this._wet);
    this._wet.connect(output);
    this._engaged = !!engaged;
    this._pathConnected = false;
    this._timer = null;
    this._dry.gain.value = this._engaged ? 0 : 1;
    this._wet.gain.value = this._engaged ? 1 : 0;
    if (this._engaged) this._connectPath();
  }

  get engaged() {
    return this._engaged;
  }

  /** True while the processing path receives signal (engaged or fading out). */
  get pathConnected() {
    return this._pathConnected;
  }

  _connectPath() {
    if (this._pathConnected) return;
    this._input.connect(this._pathIn);
    this._pathConnected = true;
  }

  _ramp(param, target) {
    const t = this.ctx.currentTime;
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
    param.linearRampToValueAtTime(target, t + this._fade);
  }

  engage() {
    clearTimeout(this._timer);
    this._timer = null;
    if (this._engaged) return;
    this._engaged = true;
    this._connectPath();
    this._ramp(this._wet.gain, 1);
    this._ramp(this._dry.gain, 0);
  }

  release() {
    if (!this._engaged) return;
    this._engaged = false;
    this._ramp(this._wet.gain, 0);
    this._ramp(this._dry.gain, 1);
    clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      this._timer = null;
      if (this._engaged || !this._pathConnected) return;
      try {
        this._input.disconnect(this._pathIn);
      } catch {}
      this._pathConnected = false;
    }, this._fade * 1000 + 60);
  }

  destroy() {
    clearTimeout(this._timer);
    for (const n of [this._dry, this._wet]) {
      try {
        n.disconnect();
      } catch {}
    }
  }
}

/**
 * Tracks when a stage can be released: neutral baseline AND no scheduled
 * automation (step locks / smoothing) still running. Calls `release` once the
 * context time passes the last scheduled point.
 */
export class IdleWatcher {
  constructor(ctx, { isNeutral, release, settle = 0.15 }) {
    this.ctx = ctx;
    this._isNeutral = isNeutral;
    this._release = release;
    this._settle = settle;
    this._busyUntil = 0;
    this._timer = null;
  }

  /** Note automation running until `time` (context seconds), then re-check. */
  busy(time = this.ctx.currentTime) {
    this._busyUntil = Math.max(this._busyUntil, time + this._settle);
    this.check();
  }

  check() {
    clearTimeout(this._timer);
    this._timer = null;
    if (!this._isNeutral()) return;
    const waitSec = this._busyUntil - this.ctx.currentTime;
    if (waitSec <= 0) {
      this._release();
      return;
    }
    this._timer = setTimeout(() => this.check(), Math.min(1000, waitSec * 1000 + 20));
  }

  destroy() {
    clearTimeout(this._timer);
  }
}
