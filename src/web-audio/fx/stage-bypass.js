/**
 * Move an AudioParam to `value`: smoothly while its node is being rendered,
 * at once while it isn't. Chrome doesn't process a ramp on an unplugged node, so
 * it would start from an old value when the node is plugged in again.
 */
function glide(ctx, param, value, live, tc, time = ctx.currentTime) {
  if (live) {
    param.setTargetAtTime(value, time, tc);
  } else {
    param.cancelScheduledValues(0);
    param.value = value;
  }
}

/**
 * StageBypass — click-free "take this stage out of the signal path" switch.
 *
 *   input ─→ dry ──────────────────────→ output
 *         └→ pathIn … pathOut ─→ wet ──→ output     (pathIn only connected while engaged)
 *
 * While released, the path is unplugged at both ends, so the browser doesn't
 * render it at all and a neutral stage costs nothing. (Cutting only its input
 * isn't enough: Chrome keeps running nodes that lead to the output.) Switching crossfades
 * the two paths over `fade` seconds, so it's safe even when the path isn't an
 * exact identity at neutral (e.g. a 20 Hz HP + 20 kHz LP).
 *
 *   const bp = new StageBypass(ctx, { input, output, pathIn, pathOut, engaged: false });
 *   bp.engage();   // fade the processing path in
 *   bp.release();  // fade it out, then unplug it
 */
export default class StageBypass {
  constructor(ctx, { input, output, pathIn, pathOut, engaged = false, fade = 0.012 }) {
    this.ctx = ctx;
    this._input = input;
    this._output = output;
    this._pathIn = pathIn;
    this._fade = fade;
    this._dry = ctx.createGain();
    this._wet = ctx.createGain();
    input.connect(this._dry);
    this._dry.connect(output);
    pathOut.connect(this._wet);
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

  /** Set a param of the path, optionally at a later `time` (see `glide`). Call after `engage()`. */
  glide(param, value, tc = 0.02, time) {
    glide(this.ctx, param, value, this._pathConnected, tc, time);
  }

  _connectPath() {
    if (this._pathConnected) return;
    this._input.connect(this._pathIn);
    this._wet.connect(this._output);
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
      try {
        this._wet.disconnect(this._output);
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
 * Plugs an effect's wet path into its output only while it can be heard. For
 * stages with their own dry/wet mix, where the dry path always stays connected.
 *
 * Starts unplugged. `plug()` when signal is sent in; `release()` when it's cut:
 * the path is unplugged once `tail()` seconds of audio have passed, so echoes
 * and reverb ring out first.
 *
 * While unplugged, set the path's params through `glide()` (after `plug()` when
 * switching on). Unplugged nodes also report stale `AudioParam.value`s, so getters
 * must return stored values.
 */
export class PathOutput {
  /**
   * @param {AudioContext} ctx
   * @param {{ from: AudioNode[], to: AudioNode, tail?: () => number }} o
   */
  constructor(ctx, { from, to, tail = () => 0.25 }) {
    this.ctx = ctx;
    this._from = from;
    this._to = to;
    this._tail = tail;
    this._timer = null;
    this.plugged = false;
  }

  plug() {
    clearTimeout(this._timer);
    this._timer = null;
    if (this.plugged) return;
    for (const n of this._from) n.connect(this._to);
    this.plugged = true;
  }

  /** Set a param of the wet path, optionally at a later `time` (see `glide` above). */
  glide(param, value, tc = 0.02, time) {
    glide(this.ctx, param, value, this.plugged, tc, time);
  }

  release() {
    if (!this.plugged || this._timer != null) return;
    this._waitFrom(this.ctx.currentTime);
  }

  // Audio time, not wall time: a suspended context keeps its tail for later.
  _waitFrom(start) {
    const left = start + this._tail() - this.ctx.currentTime;
    if (left <= 0) {
      this._timer = null;
      this._unplug();
      return;
    }
    this._timer = setTimeout(() => this._waitFrom(start), Math.min(1000, left * 1000 + 20));
  }

  _unplug() {
    for (const n of this._from) {
      try {
        n.disconnect(this._to);
      } catch {}
    }
    this.plugged = false;
  }

  destroy() {
    clearTimeout(this._timer);
    this._timer = null;
    if (this.plugged) this._unplug();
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
