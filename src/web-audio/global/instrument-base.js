import { liveParams, lockableParams } from "./param-schema.js";

/** Time constant (s) for knob moves on live params: smooth, no zipper noise. */
export const LIVE_TC = 0.012;
import { defaultEnvelope, defaultFilter } from "./instrument-shapes.js";

/**
 * WebAudioInstrumentBase — shared foundation for all headless audio instruments.
 *
 * Provides the universal output-gain node, volume getter/setter, connect(),
 * applyPreset(), and MIDI-to-frequency conversion. Subclasses define
 * `static PRESETS`, implement `trigger()`, and add any extra audio nodes.
 *
 * Constructor pattern for subclasses with extra nodes:
 *   constructor(ctx, preset = "Default") {
 *     super(ctx, null);          // creates ctx + _out but skips preset
 *     this._filter = ctx.createBiquadFilter();
 *     this._filter.connect(this._out);
 *     this.applyPreset(preset);  // now safe — extra nodes exist
 *   }
 */
export default class WebAudioInstrumentBase extends EventTarget {
  constructor(ctx, preset) {
    super();
    this.ctx = ctx;
    this._out = ctx.createGain();
    this._baseVolume = 1;
    this._steps = [];
    if (preset) this.applyPreset(preset);
  }

  get steps() {
    return this._steps;
  }

  set steps(newSteps) {
    this._steps = newSteps;
    this.dispatchEvent(new CustomEvent("steps-changed", { detail: { steps: newSteps } }));
  }

  get input() {
    return this._out;
  }

  get volume() {
    return this._baseVolume;
  }
  set volume(v) {
    this._baseVolume = v;
    this._out.gain.value = v;
  }

  connect(node) {
    this._out.connect(node.input ?? node);
    return this;
  }

  /**
   * Called on every clock tick (before any step fires) with the 0–15 step
   * index. Override for per-tick state (e.g. acid's filter LFO position).
   */
  onTick(step) {}

  /** Release any persistent AudioWorklet / oscillator resources on track removal. */
  destroy() {
    try { this._out?.disconnect(); } catch {}
  }

  // ---- Live params & modulation ----
  //
  // A param can be modulated (track LFOs, live p-locks) when `_liveParam(param)`
  // returns its mod input: `{ target: AudioParam, map?: (value) => number }`.
  // Scheduling `map(value)` on `target` makes the param sound as if it were set
  // to `value` at that time, without changing the knob (the stored value).
  //   - `apply: "live"` params (PARAMS): a shared node, e.g. FM's filter. The
  //     setter goes through `_setLive()` so knob moves ramp too.
  //   - Per-voice params with a mod input, e.g. the Acid / Mono / Poly cutoff
  //     (a cents offset into every voice filter's detune): the knob and p-locks
  //     still apply when a note starts; modulation sweeps notes already sounding.

  /**
   * Override: the mod input for `param`, or null. `forKnob` is true when the
   * knob's own setter asks (not modulation), for nodes that are bypassed at rest.
   */
  // eslint-disable-next-line no-unused-vars
  _liveParam(param, forKnob = false) {
    return null;
  }

  /** True when `param` can be modulated while sound plays. */
  canModulate(param) {
    return !!this._liveParam(param, true); // ask without side effects
  }

  /**
   * Make `param` sound at `value` from `time`, approaching it with time
   * constant `tc` (setTargetAtTime), without changing its knob value. Only adds
   * events. Returns false when the param has no mod input.
   */
  scheduleParam(param, value, time, tc = LIVE_TC) {
    const live = this._liveParam(param);
    if (!live) return false;
    const t = Math.max(Number(time) || 0, this.ctx?.currentTime ?? 0);
    const v = live.map ? live.map(value) : value;
    if (!Number.isFinite(v)) return false;
    live.target.setTargetAtTime(v, t, tc);
    return true;
  }

  /**
   * Setter body for an `apply: "live"` param: store the knob value, then ramp
   * the sound there. Before the context runs (construction, offline render
   * setup) it jumps, so the first note doesn't hear a glide from the default.
   */
  _setLive(param, field, value) {
    this[field] = value;
    const live = this._liveParam(param, true);
    if (!live) return;
    const v = live.map ? live.map(value) : value;
    if (!Number.isFinite(v)) return;
    if (this.ctx?.state === "running") live.target.setTargetAtTime(v, this.ctx.currentTime, LIVE_TC);
    else live.target.value = v;
  }

  /** Params a p-lock schedules at the step's time instead of set-trigger-restore. */
  get _liveParamSet() {
    return (this.__liveParamSet ??= new Set(liveParams(this.constructor?.PARAMS).map((d) => d.param)));
  }

  /** True while a p-lock holds `param` at `time` (a track LFO leaves it alone). */
  isParamLocked(param, time) {
    return (this._liveLockUntil?.get(param) ?? -1) > time;
  }

  // ---- Musical context (public: set by Controls or a headless song player) ----

  /** Key/scale used by sequenced notes and chords. */
  setScale(rootMidi, scaleName) {
    if (rootMidi != null) this._rootMidi = rootMidi;
    if (scaleName) this._scaleName = scaleName;
  }

  get scaleName() {
    return this._scaleName ?? null;
  }

  /** Root (MIDI) of the current key — not to be confused with a sampler's own `rootMidi` pitch. */
  get scaleRoot() {
    return this._rootMidi ?? null;
  }

  /** Notes per sequenced chord for chord-capable instruments (1 = single notes). */
  get chordSize() {
    return this._chordSize ?? 1;
  }
  set chordSize(n) {
    this._chordSize = n;
  }

  /** Tempo for tempo-synced behavior (LFOs etc.). Subclasses may override with side effects. */
  get bpm() {
    return this._bpm ?? 120;
  }
  set bpm(v) {
    this._bpm = v;
  }

  /**
   * The envelope this instrument plays for a note of `duration` seconds (the
   * note event's duration), as polylines (see global/instrument-shapes.js).
   * Default: held for the whole duration, shaped by the attack / decay /
   * sustain / release (+ filter*) param roles. Override when trigger()
   * schedules something else (synth-acid.js).
   */
  describeEnvelope({ duration = 0.25 } = {}) {
    return defaultEnvelope(this, { hold: duration });
  }

  /** The filter as { type, freq, q, peakFreq } from the cutoff / resonance / filterType / envAmt roles; null without one. */
  describeFilter() {
    return defaultFilter(this);
  }

  /**
   * Apply a named preset from `this.constructor.PRESETS`.
   * Iterates all keys in the preset and sets `this[key] = val`.
   * Override in subclasses that need post-apply side-effects (e.g. BlipFX._rebake).
   */
  applyPreset(name) {
    const p = this.constructor.PRESETS?.[name];
    if (!p) return;
    for (const [key, val] of Object.entries(p)) {
      if (val != null) this[key] = val;
    }
  }

  /**
   * Convert MIDI note number to frequency in Hz.
   * @param {number} midi  MIDI note (e.g. 69 = A4 = 440 Hz)
   * @returns {number}
   */
  static _midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  /**
   * Trigger an audio event based on sequencer step data. Override in subclasses —
   * most implementations just call `this._triggerRatcheted(s, subTime, subStepDur, hit)`.
   * @param {number} index - The step's index in the pattern (0–15).
   * @param {Object} s - The step data { active, note, accent, probability, ratchet, conditions }.
   * @param {number} subTime - The scheduled audio time.
   * @param {number} subStepDur - The duration of the step in seconds.
   */
  triggerSequenceStep(index, s, subTime, subStepDur) {}

  /**
   * Shared ratchet-subdivision helper for triggerSequenceStep() implementations.
   * Calls `hit(time, dur, i)` once per ratchet subdivision (or once, unratcheted,
   * when `s.ratchet` is 1 or unset). `dur` is shortened to 90% of the subdivision
   * when ratcheted, so repeats don't run together; `i` is the subdivision index
   * (0-based), useful for one-shot articulation like an accent on the first hit only.
   * @param {Object} s - The step data (reads `s.ratchet`).
   * @param {number} subTime - The step's scheduled start time.
   * @param {number} subStepDur - The step's full duration.
   * @param {(time: number, dur: number, i: number) => void} hit - Called per subdivision.
   */
  _triggerRatcheted(s, subTime, subStepDur, hit) {
    // Instruments with a `gate` param (note length in steps) hold notes for
    // gate × the (sub)step; `s.length` scales sustained step length (1..16 steps).
    const gate = this.gate ?? 1;
    const stepLen = Math.max(1, Math.min(16, Math.round(Number(s.length) || 1)));
    const ratchet = s.ratchet ?? 1;
    if (s._velScale != null && s._velScale !== 1) {
      this._velScaled = true;
      this._out.gain.setValueAtTime(this._baseVolume * s._velScale, Math.max(0, subTime));
    } else if (this._velScaled) {
      this._velScaled = false;
      this._out.gain.setValueAtTime(this._baseVolume, Math.max(0, subTime));
    }

    const saved = [];
    if (s.locks && typeof s.locks === "object") {
      const allowed = (this._lockableParamSet ??= new Set(
        lockableParams(this.constructor?.PARAMS).map((d) => d.param),
      ));
      const live = this._liveParamSet;
      for (const [param, val] of Object.entries(s.locks)) {
        if (!allowed.has(param) || val == null) continue;
        if (live.has(param)) {
          // A shared node: setting and restoring the knob around the trigger
          // would cancel out before any sound plays. Schedule the locked value
          // for this step instead and the knob value when it ends.
          const end = subTime + subStepDur * (ratchet > 1 ? 1 : stepLen);
          this.scheduleParam(param, val, subTime, 0.003);
          this.scheduleParam(param, this[param], end, LIVE_TC);
          (this._liveLockUntil ??= new Map()).set(param, end);
          continue;
        }
        saved.push([param, this[param]]);
        this[param] = val;
      }
    }

    try {
      if (ratchet > 1) {
        const ratchetDuration = subStepDur / ratchet;
        for (let i = 0; i < ratchet; i++) {
          hit(subTime + i * ratchetDuration, ratchetDuration * 0.9 * gate, i);
        }
      } else {
        hit(subTime, subStepDur * stepLen * gate, 0);
      }
    } finally {
      for (let i = saved.length - 1; i >= 0; i--) {
        this[saved[i][0]] = saved[i][1];
      }
    }
  }
}
