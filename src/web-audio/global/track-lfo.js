/**
 * Track LFOs (headless): any number of LFOs on a track, each moving one smooth
 * target (a param that can change while sound plays: channel volume / pan, the
 * safe FX params). Phase 1 of docs/exec-plans/active/track-lfos.md.
 *
 *   const lfos = new TrackLfos({ targets: () => targetMap });   // key → target
 *   lfos.add({ shape: "sine", rate: "1/4", depth: 0.5, target: "fx:filterSweep" });
 *   lfos.tick(tick, time, stepDur);   // from the track's clock step, every 1/16
 *   lfos.release();                   // transport stop: targets back to their knobs
 *
 * A target is { key, label, group, min, max, scale?, get(), schedule(value, time, tc) }:
 * `get()` is the knob (base) value, `schedule` sets the param at an audio time
 * through the param's own mapping (FxChain.scheduleParam, Channel.scheduleVolume…).
 *
 * The LFO's position comes from song position (ticks → beats), not the wall
 * clock, so a song plays the same every time (offline render, seeking later).
 * Each 1/16 step schedules SUBSTEPS values ahead, smoothed; several LFOs on one
 * target add up, clamped to its range. Depth is a share of the target's knob
 * travel, along its scale (log knobs like cutoff sweep in octaves):
 * norm(value) = norm(base) + wave × depth / 2 (wave −1…1, norm 0..1).
 */

import { scaleFromNormalized, scaleToNormalized } from "./param-schema.js";

export const LFO_SHAPES = Object.freeze([
  ["sine", "Sine"],
  ["triangle", "Triangle"],
  ["sawUp", "Saw up"],
  ["sawDown", "Saw down"],
  ["square", "Square"],
  ["sh", "S&H"],
  ["smooth", "Random"],
]);

/** Synced rates: beats per cycle (a beat = a quarter note). "hz" = free rate. */
export const LFO_RATES = Object.freeze([
  ["1/32", 0.125],
  ["1/16T", 1 / 6],
  ["1/16", 0.25],
  ["1/8T", 1 / 3],
  ["1/8", 0.5],
  ["1/8D", 0.75],
  ["1/4T", 2 / 3],
  ["1/4", 1],
  ["1/4D", 1.5],
  ["1/2", 2],
  ["1 bar", 4],
  ["2 bars", 8],
  ["4 bars", 16],
  ["8 bars", 32],
  ["16 bars", 64],
]);
const RATE_BEATS = new Map(LFO_RATES);
const SHAPE_IDS = new Set(LFO_SHAPES.map(([id]) => id));

/** Values scheduled per 1/16 step (smooth enough for 1/32 rates at fast tempos). */
export const SUBSTEPS = 8;
const STEPS_PER_BEAT = 4;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Deterministic noise in −1…1 for (seed, n). */
export function noise(seed, n) {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(n | 0, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return (h / 0xffffffff) * 2 - 1;
}

/** Wave value (−1…1) of `shape` at `cycles` (cycle count + phase, any real). */
export function waveAt(shape, cycles, seed = 1) {
  const n = Math.floor(cycles);
  const p = cycles - n; // 0…1
  switch (shape) {
    case "triangle":
      return p < 0.5 ? p * 4 - 1 : 3 - p * 4;
    case "sawUp":
      return p * 2 - 1;
    case "sawDown":
      return 1 - p * 2;
    case "square":
      return p < 0.5 ? 1 : -1;
    case "sh":
      return noise(seed, n);
    case "smooth": {
      const a = noise(seed, n);
      const b = noise(seed, n + 1);
      const k = (1 - Math.cos(p * Math.PI)) / 2;
      return a + (b - a) * k;
    }
    case "sine":
    default:
      return Math.sin(p * Math.PI * 2);
  }
}

let _nextId = 1;
const newId = () => `lfo${Date.now().toString(36)}${(_nextId++).toString(36)}`;

/** A clean LFO definition from saved / partial data. */
export function normalizeLfo(o = {}) {
  const rate = o.rate === "hz" || RATE_BEATS.has(o.rate) ? o.rate : "1/4";
  const hz = Number(o.hz);
  const depth = Number(o.depth);
  const phase = Number(o.phase);
  const offset = Number(o.offset);
  return {
    id: typeof o.id === "string" && o.id ? o.id : newId(),
    on: o.on !== false,
    shape: SHAPE_IDS.has(o.shape) ? o.shape : "sine",
    rate,
    hz: Number.isFinite(hz) ? clamp(hz, 0.01, 40) : 1,
    depth: Number.isFinite(depth) ? clamp(depth, -1, 1) : 0.5,
    phase: Number.isFinite(phase) ? ((phase % 1) + 1) % 1 : 0,
    retrigger: o.retrigger === true,
    offset: Number.isFinite(offset) ? clamp(offset, -1, 1) : 0,
    target: typeof o.target === "string" && o.target ? o.target : null,
    ...(o.preset === true ? { preset: true } : {}), // came with a sound preset: the next preset replaces it
    seed: Number.isInteger(o.seed) ? o.seed : (Math.random() * 0x7fffffff) | 0,
  };
}

/**
 * Offset a wave (−1…1) up or down: 0 swings both ways around the knob, +1 only
 * above it (0…1), −1 only below (−1…0). The peak stays at ±1, so depth still
 * says how far from the knob it can go.
 */
export function biasWave(wave, offset = 0) {
  const o = clamp(Number(offset) || 0, -1, 1);
  return wave * (1 - Math.abs(o) / 2) + o / 2;
}

/** The lowest and highest an offset wave reaches: [lo, hi] within −1…1. */
export function biasRange(offset = 0) {
  return [biasWave(-1, offset), biasWave(1, offset)];
}

/** Wave (−1…1) of an LFO at song position `beats`, at `bpm` (free rates turn beats into seconds), after its offset. */
export function lfoWave(lfo, beats, bpm = 120) {
  const cycles = lfo.rate === "hz" ? (beats * 60) / (bpm > 0 ? bpm : 120) * lfo.hz : beats / (RATE_BEATS.get(lfo.rate) ?? 1);
  return biasWave(waveAt(lfo.shape, cycles + lfo.phase, lfo.seed), lfo.offset);
}

/** base + Σ wave × depth × half-range, clamped to the target. */
export function modulatedValue(base, contributions, target) {
  let n = toNorm(base, target);
  for (const { wave, depth } of contributions) n += wave * depth * 0.5;
  return fromNorm(n, target);
}

/** A target value → 0..1 along its knob's scale (`target.scale`: "log" or linear). */
const toNorm = (v, t) => scaleToNormalized(Number(v), t.min, t.max, t.scale);
const fromNorm = (n, t) => scaleFromNormalized(clamp(n, 0, 1), t.min, t.max, t.scale);

export class TrackLfos {
  /**
   * @param {{ targets: () => Map<string, object>, onChange?: () => void }} opts
   */
  constructor({ targets, onChange } = {}) {
    this._targets = targets ?? (() => new Map());
    this._onChange = onChange ?? null;
    this.list = [];
    this._trace = new Map(); // target key → [{ t, v }] recently scheduled (for the UI)
    this._until = new Map(); // target key → last scheduled time
    this._notes = []; // recent note starts [{ time, beats }], by time (retrigger)
    this._step = null; // the step last ticked { tick, time, dur }
    this.running = false;
  }

  get targets() {
    return this._targets();
  }

  get(id) {
    return this.list.find((l) => l.id === id) ?? null;
  }

  add(patch = {}) {
    const lfo = normalizeLfo(patch);
    this.list.push(lfo);
    this._changed();
    return lfo;
  }

  /** Change an LFO; a changed target (or turning it off) puts the old target back. */
  update(id, patch) {
    const lfo = this.get(id);
    if (!lfo) return null;
    const oldTarget = lfo.target;
    const wasOn = lfo.on;
    Object.assign(lfo, normalizeLfo({ ...lfo, ...patch, id }));
    if (oldTarget && (oldTarget !== lfo.target || (wasOn && !lfo.on))) this._releaseTarget(oldTarget);
    this._changed();
    return lfo;
  }

  remove(id) {
    const i = this.list.findIndex((l) => l.id === id);
    if (i < 0) return;
    const [lfo] = this.list.splice(i, 1);
    if (lfo.target) this._releaseTarget(lfo.target);
    this._changed();
  }

  toJSON() {
    return this.list.map(({ id, on, shape, rate, hz, depth, phase, target, seed, retrigger, offset, preset }) => ({
      id, on, shape, rate, hz, depth, phase, target, seed, ...(retrigger ? { retrigger } : {}), ...(offset ? { offset } : {}), ...(preset ? { preset } : {}),
    }));
  }

  fromJSON(arr) {
    this.release();
    this.list = Array.isArray(arr) ? arr.map((o) => normalizeLfo(o)) : [];
    this._changed();
  }

  /** LFOs that are on and assigned to a target this track has, grouped by target key. */
  activeByTarget() {
    const targets = this.targets;
    const out = new Map();
    for (const lfo of this.list) {
      if (!lfo.on || !lfo.target || !lfo.depth || !targets.has(lfo.target)) continue;
      if (!out.has(lfo.target)) out.set(lfo.target, []);
      out.get(lfo.target).push(lfo);
    }
    return out;
  }

  /**
   * Schedule one 1/16 step of every active LFO: `tick` = song position in 1/16s,
   * `time` = its audio time, `dur` = its length in seconds.
   */
  tick(tick, time, dur) {
    const groups = this.activeByTarget();
    if (!groups.size || !(dur > 0)) return;
    this.running = true;
    this._step = { tick, time, dur };
    this._scheduleStep(groups, time);
  }

  /**
   * A note started on this track at audio `time` (null → now). LFOs with
   * `retrigger` restart their cycle there: the rest of the current step is
   * planned again from the note (the step was scheduled before its notes fired).
   */
  noteOn(time) {
    const step = this._step;
    if (!step) return;
    const t = Number.isFinite(time) ? time : step.time;
    const beats = (step.tick + (t - step.time) / step.dur) / STEPS_PER_BEAT;
    this._notes.push({ time: t, beats });
    this._notes.sort((a, b) => a.time - b.time); // a jam note "now" can land before scheduled ones
    if (this._notes.length > 32) this._notes.splice(0, this._notes.length - 32);
    const groups = new Map();
    for (const [key, lfos] of this.activeByTarget()) {
      if (lfos.some((l) => l.retrigger)) groups.set(key, lfos);
    }
    if (groups.size && t < step.time + step.dur) this._scheduleStep(groups, t);
  }

  /** Schedule the current step's points at or after `from` for each target in `groups`. */
  _scheduleStep(groups, from) {
    const { tick, time, dur } = this._step;
    const targets = this.targets;
    const bpm = 60 / (dur * STEPS_PER_BEAT);
    const sub = dur / SUBSTEPS;
    for (const [key, lfos] of groups) {
      const target = targets.get(key);
      const base = Number(target.get());
      if (!Number.isFinite(base)) continue;
      let trace = this._trace.get(key) ?? [];
      if (from > time) trace = trace.filter((p) => p.t < from); // replanning: drop what's replaced
      for (let k = 0; k < SUBSTEPS; k++) {
        const t = Math.max(from, time + k * sub);
        if (k < SUBSTEPS - 1 && time + (k + 1) * sub <= from) continue; // wholly before the note
        const beats = (tick + (t - time) / dur) / STEPS_PER_BEAT;
        const v = modulatedValue(base, lfos.map((l) => ({ wave: lfoWave(l, this._lfoBeats(l, t, beats), bpm), depth: l.depth })), target);
        target.schedule(v, t, sub * 0.6);
        trace.push({ t, v });
      }
      // Keep about a second of trace.
      while (trace.length > SUBSTEPS * 2 && trace[0].t < time - 1) trace.shift();
      this._trace.set(key, trace);
      this._until.set(key, time + dur);
    }
  }

  /** Song position for `lfo` at audio time `t`: beats since the last note when it retriggers. */
  _lfoBeats(lfo, t, beats) {
    if (!lfo.retrigger) return beats;
    for (let i = this._notes.length - 1; i >= 0; i--) {
      const n = this._notes[i];
      if (n.time <= t + 1e-6) return Math.max(0, beats - n.beats);
    }
    return beats;
  }

  /** The value a target is at at audio time `now` (null before anything was scheduled). */
  valueAt(key, now) {
    const trace = this._trace.get(key);
    if (!trace?.length) return null;
    let v = null;
    for (const p of trace) {
      if (p.t > now) break;
      v = p.v;
    }
    return v;
  }

  /** The range a target sweeps: { lo, hi } around its base (null when nothing moves it). */
  rangeOf(key) {
    const target = this.targets.get(key);
    const lfos = this.activeByTarget().get(key);
    if (!target || !lfos) return null;
    const base = Number(target.get());
    // Each LFO reaches wave × depth for wave in its offset range (a negative depth flips it).
    let down = 0;
    let up = 0;
    for (const l of lfos) {
      const [a, b] = biasRange(l.offset).map((w) => w * l.depth * 0.5);
      down += Math.min(a, b);
      up += Math.max(a, b);
    }
    const n = toNorm(base, target);
    return { lo: fromNorm(n + down, target), hi: fromNorm(n + up, target), base };
  }

  /** Put every modulated target back on its knob value (transport stop, unbind). */
  release() {
    for (const key of [...this._until.keys()]) this._releaseTarget(key);
    this.running = false;
    this._notes = [];
    this._step = null;
  }

  _releaseTarget(key) {
    const target = this.targets.get(key);
    const until = this._until.get(key);
    this._until.delete(key);
    this._trace.delete(key);
    if (!target || until == null) return;
    // After the last scheduled point (those can't be taken back): ease to the knob value.
    target.schedule(Number(target.get()), until, 0.02);
  }

  _changed() {
    this._onChange?.();
  }
}
