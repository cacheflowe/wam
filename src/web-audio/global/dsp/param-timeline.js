/**
 * ParamTimeline — an AudioParam that remembers what was scheduled on it, so you
 * can ask for its value at any (future) time and cut it short click-free.
 *
 *   const amp = trackParam(gainNode.gain);       // same scheduling methods as the param
 *   amp.setValueAtTime(1, t);
 *   amp.exponentialRampToValueAtTime(0.0001, t + 2);
 *   …
 *   amp.fadeOut(chokeTime, 0.006);               // choke: hold where it is, then fade
 *   amp.valueAt(someTime);                       // computed level at someTime
 *
 * Without a param (`new ParamTimeline(null, 0)`) it is a virtual timeline:
 * synths use one to remember glide pitch, so the next note glides from where
 * the pitch actually is (mid-glide or mid-sweep) instead of from its target.
 *
 * Why it exists. A voice is cut short at a lookahead-scheduled time t, and the
 * obvious `param.cancelScheduledValues(t); param.setValueAtTime(param.value, t)`
 * is wrong twice:
 *   - cancelScheduledValues(t) removes every event at or after t, *including the
 *     ramp in progress* (a ramp's event time is its end). Until t the param
 *     snaps back to the level before that ramp, so a fading note pops back up.
 *   - `param.value` is the level now, not at t.
 * holdAt() uses cancelAndHoldAtTime where the browser has it (not Firefox);
 * otherwise it cancels and re-adds the ramp ending at its exact value at t,
 * which keeps the same curve up to t.
 *
 * Supported automation: setValueAtTime, linearRampToValueAtTime,
 * exponentialRampToValueAtTime, cancelScheduledValues, and `.value` as the
 * value before the first event. Modulation connected into the param (LFOs) is
 * not included, matching what cancelAndHoldAtTime holds.
 */

/**
 * On holdAt(t), events more than this many seconds before t are dropped (one is
 * kept as an anchor), so long-lived timelines (a shared filter, glide pitch) stay small.
 */
const HISTORY = 2;

export class ParamTimeline {
  /**
   * @param {AudioParam|null} param  Param to drive, or null for a virtual timeline.
   * @param {number} [initial]       Value before the first event (defaults to param.value, else 0).
   */
  constructor(param = null, initial = param?.value ?? 0) {
    this.param = param;
    this._initial = initial;
    this._events = []; // { type: "set" | "linear" | "exp", v, t }, sorted by t (stable)
  }

  /** Intrinsic value before any event; setting it writes the param too. */
  get value() {
    return this._initial;
  }
  set value(v) {
    this._initial = v;
    if (this.param) this.param.value = v;
  }

  setValueAtTime(v, t) {
    this.param?.setValueAtTime(v, t);
    return this._add("set", v, t);
  }

  linearRampToValueAtTime(v, t) {
    this.param?.linearRampToValueAtTime(v, t);
    return this._add("linear", v, t);
  }

  exponentialRampToValueAtTime(v, t) {
    this.param?.exponentialRampToValueAtTime(v, t);
    return this._add("exp", v, t);
  }

  cancelScheduledValues(t) {
    this.param?.cancelScheduledValues(t);
    this._events = this._events.filter((e) => e.t < t);
    return this;
  }

  /** Forget everything scheduled and start from `initial`. */
  clear(initial = this._initial) {
    this._events = [];
    this._initial = initial;
    return this;
  }

  /** The scheduled value at time `t`, following Web Audio's automation rules. */
  valueAt(t) {
    return this._at(t).v;
  }

  /**
   * Freeze the param at its scheduled value at `t`: nothing after `t` remains,
   * and the curve before `t` is untouched. Returns the held value.
   */
  holdAt(t) {
    const { v, ramp } = this._at(t);
    const p = this.param;
    if (p) {
      if (typeof p.cancelAndHoldAtTime === "function") {
        p.cancelAndHoldAtTime(t);
      } else {
        p.cancelScheduledValues(t);
        // That just removed the ramp in progress (if any): re-add it ending at
        // its own value at t, so the curve up to t is the same.
        if (ramp === "linear") p.linearRampToValueAtTime(v, t);
        else if (ramp === "exp") p.exponentialRampToValueAtTime(v, t);
        else p.setValueAtTime(v, t);
      }
    }
    const ev = this._events.filter((e) => e.t < t);
    ev.push({ type: "set", v, t });
    // Keep one event at or before the horizon as the anchor for a later ramp.
    while (ev.length > 1 && ev[1].t <= t - HISTORY) ev.shift();
    this._events = ev;
    return v;
  }

  /**
   * Choke: hold at `t`, then fade to `to` over `fade` seconds.
   * @param {number} t
   * @param {number} fade
   * @param {{ to?: number, curve?: "linear" | "exponential" }} [o]
   */
  fadeOut(t, fade, { to = 0.0001, curve = "linear" } = {}) {
    this.holdAt(t);
    if (curve === "exponential") this.exponentialRampToValueAtTime(Math.max(1e-6, to), t + fade);
    else this.linearRampToValueAtTime(to, t + fade);
    return this;
  }

  _add(type, v, t) {
    const ev = this._events;
    let i = ev.length;
    while (i > 0 && ev[i - 1].t > t) i--;
    ev.splice(i, 0, { type, v, t });
    return this;
  }

  /** { v, ramp }: value at t, and the ramp type in progress at t (or null). */
  _at(t) {
    let v = this._initial;
    let vt = null;
    for (const e of this._events) {
      if (e.t > t) {
        if (e.type === "set" || vt === null) return { v, ramp: null };
        const f = (t - vt) / (e.t - vt);
        if (e.type === "linear") return { v: v + (e.v - v) * f, ramp: "linear" };
        // Exponential ramps need same-sign, non-zero ends; otherwise Web Audio holds.
        if (v === 0 || e.v === 0 || v > 0 !== e.v > 0) return { v, ramp: null };
        return { v: v * Math.pow(e.v / v, f), ramp: "exp" };
      }
      v = e.v;
      vt = e.t;
    }
    return { v, ramp: null };
  }
}

/** Wrap an AudioParam in a ParamTimeline (schedule through the wrapper). */
export function trackParam(param) {
  return new ParamTimeline(param);
}
