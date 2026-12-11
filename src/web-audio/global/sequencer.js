/**
 * WebAudioSequencer — lookahead step sequencer for precise Web Audio scheduling.
 *
 * Uses the Chris Wilson technique: a setInterval fires every ~25ms and
 * pre-schedules any steps that fall within the next 100ms lookahead window.
 * This decouples JS timer jitter from audio precision — notes are always
 * scheduled as Web Audio events, never driven by setTimeout directly.
 *
 * BPM and steps are mutable at any time; changes take effect on the next tick.
 *
 * Usage:
 *   const seq = new WebAudioSequencer(ctx, { bpm: 120, steps: 16, subdivision: 16 });
 *   seq.onStep((step, time) => {
 *     // `step` is 0–(steps-1); `time` is the precise AudioContext timestamp
 *     if (kickPattern[step]) kick.trigger(1, time);
 *   });
 *   seq.start();
 *   seq.bpm = 140; // tempo changes take effect immediately
 *   seq.stop();
 */
export default class WebAudioSequencer {
  /**
   * @param {AudioContext} ctx
   * @param {object} [options]
   * @param {number} [options.bpm=120]
   * @param {number} [options.steps=16]       Total steps per loop
   * @param {number} [options.subdivision=16] Steps per beat (16 = 16th notes, 8 = 8th notes)
   */
  constructor(ctx, options = {}) {
    this.ctx = ctx;
    this.bpm = options.bpm ?? 120;
    this.steps = options.steps ?? 16;
    this.subdivision = options.subdivision ?? 16;

    this._callbacks = [];
    this._currentStep = 0;
    this._nextNoteTime = 0;
    this._lookaheadMs = 25; // setInterval period
    this._scheduleAheadSec = 0.1; // how far ahead to schedule
    // While the page is hidden (backgrounded tab, phone locked) browsers slow
    // timers to ~1/s, which would starve a 0.1 s window. Schedule further ahead
    // then; knob changes lag up to this long, but nobody is looking.
    this._hiddenScheduleAheadSec = 1.5;
    this._timerId = null;
    this._lastTickWall = 0;
    this.resetStats();
  }

  /**
   * Scheduler health counters, read (and windowed via resetStats) by the perf
   * monitor (global/perf-monitor.js). Cheap: a few compares per timer tick.
   *   ticks      timer callbacks       steps     steps scheduled
   *   late       steps scheduled with `time` already in the past (audible glitch)
   *   minLeadMs  smallest (time − ctx.currentTime) when a step was scheduled
   *   maxGapMs   longest wall-clock gap between timer callbacks (main-thread stall)
   *   maxWorkMs  longest time spent inside the step callbacks for one step
   *   workMs     total time spent in step callbacks
   */
  resetStats() {
    this.stats = { ticks: 0, steps: 0, late: 0, minLeadMs: Infinity, maxGapMs: 0, maxWorkMs: 0, workMs: 0 };
  }

  /** Duration of one step in seconds (reads live bpm/subdivision). */
  stepDurationSec() {
    return (60 / this.bpm) * (4 / this.subdivision);
  }

  _tick() {
    const s = this.stats;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (this._lastTickWall) s.maxGapMs = Math.max(s.maxGapMs, now - this._lastTickWall);
    this._lastTickWall = now;
    s.ticks++;
    const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    const ahead = hidden ? this._hiddenScheduleAheadSec : this._scheduleAheadSec;
    while (this._nextNoteTime < this.ctx.currentTime + ahead) {
      const step = this._currentStep;
      const time = this._nextNoteTime;
      const leadMs = (time - this.ctx.currentTime) * 1000;
      if (leadMs < s.minLeadMs) s.minLeadMs = leadMs;
      if (leadMs < 0) s.late++;
      const t0 = typeof performance !== "undefined" ? performance.now() : 0;
      this._callbacks.forEach((cb) => cb(step, time));
      const work = (typeof performance !== "undefined" ? performance.now() : 0) - t0;
      s.workMs += work;
      if (work > s.maxWorkMs) s.maxWorkMs = work;
      s.steps++;
      this._nextNoteTime += this.stepDurationSec();
      this._currentStep = (this._currentStep + 1) % this.steps;
    }
  }

  /** Register a step callback. Multiple callbacks are all called each step. */
  onStep(cb) {
    this._callbacks.push(cb);
    return this;
  }

  start() {
    if (this._timerId) this.stop();
    this._currentStep = 0;
    this._nextNoteTime = this.ctx.currentTime + 0.05;
    this._timerId = setInterval(() => this._tick(), this._lookaheadMs);
    // Top up the window the moment the page hides, before timers get throttled.
    if (typeof document !== "undefined" && !this._onVisibility) {
      this._onVisibility = () => this._timerId && this._tick();
      document.addEventListener("visibilitychange", this._onVisibility);
    }
    return this;
  }

  stop() {
    clearInterval(this._timerId);
    this._timerId = null;
    if (this._onVisibility) {
      document.removeEventListener("visibilitychange", this._onVisibility);
      this._onVisibility = null;
    }
    this._lastTickWall = 0;
    return this;
  }

  get running() {
    return this._timerId !== null;
  }
}
