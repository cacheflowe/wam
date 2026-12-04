/**
 * MirrorGate — Pure-JS musical gating state machine for MirrorEffect.
 *
 * Watches a VisualBus modulation rule (beat cycles like `every2Bars`, `every4Bars`,
 * `downbeat`, `beat` or instruments like `kick`, `snare`, `hihat`, `bass`, `pad`, `sampler`).
 * On a rising edge, triggers probabilistically (`chance`), picks an axis
 * (`horizontal`, `vertical`, `quad`, or `random`), and holds for `holdBeats`
 * musical beats (with a wall-clock BPM fallback when the clock is stopped).
 */

export const MIRROR_AXES = Object.freeze({
  off: 0,
  horizontal: 1,
  vertical: 2,
  quad: 3,
});

const RANDOM_AXIS_CHOICES = Object.freeze([
  MIRROR_AXES.horizontal,
  MIRROR_AXES.vertical,
  MIRROR_AXES.quad,
]);

export class MirrorGate {
  constructor() {
    this.axis = MIRROR_AXES.off;
    this.flip = 0;
    this.startedBeat = 0;
    this.untilBeat = 0;
    this.untilMs = 0;
    this.usingBeatClock = false;
    this._wasHigh = false;
    this._lastRule = null;
  }

  reset() {
    this.axis = MIRROR_AXES.off;
    this.flip = 0;
    this.startedBeat = 0;
    this.untilBeat = 0;
    this.untilMs = 0;
    this.usingBeatClock = false;
    this._wasHigh = false;
    this._lastRule = null;
  }

  /**
   * Advance the gate for one frame and return `{ axis, flip, active }`.
   * @param {import("../engine/visual-bus.js").VisualBus} bus
   * @param {object} [cfg]
   * @param {{ now?: number, rng?: () => number }} [opts]
   */
  update(bus, cfg = {}, { now = performance.now(), rng = Math.random } = {}) {
    if (!cfg?.enabled) {
      this.axis = MIRROR_AXES.off;
      this._wasHigh = false;
      return { axis: MIRROR_AXES.off, flip: 0, active: false };
    }

    const rule = cfg.rule || "every2Bars";
    const mode = cfg.mode || "random";
    const chance = Math.max(0, Math.min(1, cfg.base ?? 0.55));
    const holdBeats = Math.max(0.5, Number(cfg.amount) || 2);
    const threshold = 0.55;

    const clock = bus?.clock || {};
    const curBeat = (clock.totalBeat || 0) + (clock.beatPhase || 0);
    const playing = !!clock.playing;

    const level = typeof bus?.evalRule === "function" ? bus.evalRule(rule) : 0;
    const high = level >= threshold;
    if (this._lastRule !== rule) {
      this._wasHigh = false;
      this._lastRule = rule;
    }
    const risingEdge = high && !this._wasHigh;
    this._wasHigh = high;

    if (this.axis !== MIRROR_AXES.off) {
      const expired = this.usingBeatClock
        ? curBeat >= this.untilBeat || curBeat < this.startedBeat - 0.5 || (!playing && now >= this.untilMs)
        : now >= this.untilMs;
      if (expired) {
        this.axis = MIRROR_AXES.off;
      }
    }

    if (this.axis === MIRROR_AXES.off && risingEdge && chance > 0) {
      if (rng() <= chance) {
        this.axis =
          mode === "random"
            ? RANDOM_AXIS_CHOICES[Math.min(2, Math.floor(rng() * RANDOM_AXIS_CHOICES.length))]
            : (MIRROR_AXES[mode] ?? MIRROR_AXES.horizontal);
        this.flip = rng() < 0.5 ? 0 : 1;
        this.startedBeat = curBeat;
        this.untilBeat = curBeat + holdBeats;
        this.usingBeatClock = playing;
        this.untilMs = now + (holdBeats * 60000) / Math.max(40, clock.bpm || 128);
      }
    }

    if (this.axis !== MIRROR_AXES.off && mode !== "random") {
      this.axis = MIRROR_AXES[mode] ?? this.axis;
    }

    return {
      axis: this.axis,
      flip: this.flip,
      active: this.axis !== MIRROR_AXES.off,
    };
  }
}
