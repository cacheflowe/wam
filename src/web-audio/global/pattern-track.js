/**
 * Pattern track — headless pattern playback (architecture-refactor Phase 1).
 *
 * Everything is DERIVED from the global clock tick (Interphase-style: one
 * clock, tracks compute their position from it) instead of accumulated in
 * per-track counters. That makes playback a pure function of
 * (tick, track data): seeking, restarting and reasoning about it are trivial,
 * and the old counter bugs (chain + density, rotation storms, Stop→Play
 * resuming mid-chain) can't happen.
 *
 * Units:
 *   tick    — global 16th-note clock tick since Play (16 per bar).
 *   steps   — pattern length: 16, 32 or 64 steps, the same for every pattern
 *             on a track (derived from the step arrays; see patternLength()).
 *   cycle   — one pass through the pattern. Its length in ticks is
 *             steps / speed: a 16-step pattern is 16 at 1×, 8 at 2×, 32 at 0.5×.
 *   played  — cycles that actually play (density `playEvery`: every Nth cycle).
 * Chain position, rotation and trig conditions all count PLAYED cycles.
 * Rotation is an index offset applied at read time — stored patterns never move.
 *
 * Scenes (global/scene-bank.js) add two bits of track state:
 *   origin  — the global tick the current scene launched this track's chain at.
 *             Positions are derived from (tick - origin), so a scene's chain,
 *             rotation and trig conditions start fresh. 0 = count from Play.
 *   silent  — the scene has this track sitting out: the pattern keeps its
 *             place but nothing new fires (ringing notes / FX tails finish).
 *
 * No DOM. Controls (and later the headless song player) call tick().
 */
import { meetsBarCondition } from "./sequencer-conditions.js";

/** Steps per bar, the default pattern length, and the size of one editing page. */
export const STEPS = 16;
/** Allowed pattern lengths (one per track, never mixed within a chain). */
export const PATTERN_LENGTHS = Object.freeze([16, 32, 64]);

/** Snap a step count to an allowed pattern length (legacy/odd arrays → 16). */
export function normalizeLength(n) {
  const v = Number(n) || 0;
  return v >= 64 ? 64 : v >= 32 ? 32 : 16;
}

/** A track's pattern length: the longest pattern's step count, snapped to 16/32/64. */
export function patternLength(patterns) {
  let max = 0;
  for (const pat of Object.values(patterns ?? {})) max = Math.max(max, pat?.steps?.length ?? 0);
  return normalizeLength(max);
}

/**
 * Resize steps to `length`: growing repeats the existing bars (so the pattern
 * sounds the same until you change it), shrinking drops the end.
 * @param {object[]} steps
 * @param {number} length
 * @param {(i:number) => object} [blank]  step for padding when there's nothing to repeat
 */
export function resizeSteps(steps, length, blank = () => ({ active: false })) {
  const src = steps ?? [];
  const clone = (s) => (s.locks ? { ...s, locks: { ...s.locks } } : { ...s });
  if (src.length >= length) return src.slice(0, length).map(clone);
  const period = src.length;
  return Array.from({ length }, (_, i) => (period ? clone(src[i % period]) : blank(i)));
}

/**
 * Strip default properties from a step object for compact JSON serialization.
 * Preserves full backwards compatibility with legacy verbose step objects.
 */
export function compactStep(step) {
  const out = { active: Boolean(step?.active) };
  if (step?.note != null) out.note = step.note;
  if (step?.accent === true) out.accent = true;
  if (step?.slide === true) out.slide = true;
  if (step?.probability != null && step.probability !== 1) out.probability = step.probability;
  if (step?.ratchet != null && step.ratchet !== 1) out.ratchet = step.ratchet;
  if (step?.conditions && step.conditions !== "off") out.conditions = step.conditions;
  if (step?.length != null && step.length > 1) out.length = step.length;
  if (step?.velocity != null && step.velocity !== 1) out.velocity = step.velocity;
  if (step?.locks && typeof step.locks === "object" && Object.keys(step.locks).length > 0) {
    out.locks = { ...step.locks };
  }
  return out;
}

/** Expand a compact step object back to full default step fields. */
export function expandStep(step) {
  return {
    active: Boolean(step?.active),
    ...(step?.note != null ? { note: step.note } : {}),
    ...(step?.slide === true ? { slide: true } : {}),
    accent: Boolean(step?.accent),
    probability: step?.probability ?? 1,
    ratchet: step?.ratchet ?? 1,
    conditions: step?.conditions ?? "off",
    ...(step?.length != null && step.length > 1 ? { length: step.length } : {}),
    ...(step?.velocity != null && step.velocity !== 1 ? { velocity: step.velocity } : {}),
    ...(step?.locks && typeof step.locks === "object" && Object.keys(step.locks).length > 0
      ? { locks: { ...step.locks } }
      : {}),
  };
}

/**
 * Bijective base-26 pattern name for 0-based index:
 * 0 → "A", 1 → "B", …, 25 → "Z", 26 → "AA", 27 → "AB", …
 */
export function patternNameForIndex(index) {
  let n = Math.floor(Number(index));
  if (!Number.isFinite(n) || n < 0) return "A";
  let out = "";
  while (n >= 0) {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

/**
 * 0-based index for a pattern name ("A" → 0, "Z" → 25, "AA" → 26).
 * Returns -1 for invalid/non-alphabetic names.
 */
export function patternIndexForName(name) {
  if (typeof name !== "string" || !/^[A-Za-z]+$/.test(name)) return -1;
  const up = name.toUpperCase();
  let val = 0;
  for (let i = 0; i < up.length; i++) {
    val = val * 26 + (up.charCodeAt(i) - 64);
  }
  return val - 1;
}

/** Sort pattern keys in canonical A..Z, AA..ZZ order (unknown names sorted last). */
export function sortPatternNames(names) {
  return [...(names ?? [])].sort((a, b) => {
    const ia = patternIndexForName(a);
    const ib = patternIndexForName(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return String(a).localeCompare(String(b));
  });
}

/** Ticks per pattern cycle: `steps / speed` (16 steps → 16 at 1×, 8 at 2×, 32 at 0.5×). */
export function cycleLength(speed = 1, steps = STEPS) {
  return speed === 2 ? steps / 2 : speed === 0.5 ? steps * 2 : steps;
}

/**
 * Where a track is at `tick`. Pure.
 * @param {number} tick
 * @param {{speed?:number, steps?:number, playEvery?:number, rotationOffset?:number, rotationIntervalBars?:number, chainLength?:number}} p
 * @returns {{
 *   cycle:number, cycleTick:number, cycleStart:boolean, played:boolean, playedCount:number,
 *   chainIndex:number, rotation:number,
 *   slots: Array<{index:number, sub:number, of:number}>   // pattern positions that sound on this tick
 * }}
 */
export function trackPosition(tick, { speed = 1, steps = STEPS, playEvery = 1, rotationOffset = 0, rotationIntervalBars = 1, chainLength = 1 } = {}) {
  const len = cycleLength(speed, steps);
  const cycle = Math.floor(tick / len);
  const cycleTick = tick - cycle * len;
  const every = Math.max(1, playEvery | 0);
  const played = cycle % every === 0;
  const playedCount = Math.floor(cycle / every); // played cycles before (and incl.) this one
  const chainIndex = chainLength > 0 ? playedCount % chainLength : 0;
  const interval = Math.max(1, rotationIntervalBars | 0);
  const rotation = (((Math.floor(playedCount / interval) * (rotationOffset | 0)) % steps) + steps) % steps;

  // Which pattern positions (0 … steps-1) sound on this tick.
  let slots = [];
  if (played) {
    if (speed === 2) slots = [{ index: cycleTick * 2, sub: 0, of: 2 }, { index: cycleTick * 2 + 1, sub: 1, of: 2 }];
    else if (speed === 0.5) slots = cycleTick % 2 === 0 ? [{ index: cycleTick / 2, sub: 0, of: 1 }] : [];
    else slots = [{ index: cycleTick, sub: 0, of: 1 }];
  }
  return { cycle, cycleTick, cycleStart: cycleTick === 0, played, playedCount, chainIndex, rotation, slots };
}

/** Source step for a playback position under rotation (rotation shifts the pattern LEFT). */
export function rotatedIndex(position, rotation, steps = STEPS) {
  return (position + rotation) % steps;
}

/**
 * Should this step fire? (active, probability, trig condition on played cycles)
 * @param {object} step
 * @param {number} playedCount
 * @param {() => number} [rng]
 */
export function stepFires(step, playedCount, rng = Math.random) {
  if (!step?.active) return false;
  if (!(rng() < (step.probability ?? 1))) return false;
  if (step.conditions && step.conditions !== "off" && !meetsBarCondition(step.conditions, playedCount)) return false;
  return true;
}

/**
 * Headless track: pattern data + playback rules. tick() returns what to play.
 *
 * Data is held by reference so a UI can keep editing the same arrays
 * (Controls owns them today; architecture-refactor Phase 3 moves ownership here).
 */
export class PatternTrack {
  /**
   * @param {object} [data]
   * @param {Object<string,{steps:object[]}>} [data.patterns]  A–D
   * @param {number[]} [data.chain]                           pattern indices (0=A)
   * @param {{playEvery?:number, rotationOffset?:number, rotationIntervalBars?:number}} [data.params]
   * @param {number} [data.speed]
   */
  constructor(data = {}) {
    this.patterns = data.patterns ?? { A: { steps: [] } };
    this.chain = data.chain ?? [0];
    this.params = data.params ?? {};
    this.speed = data.speed ?? 1;
    // Read Math.random at call time so spies (tests) and runtime patching apply.
    this.rng = () => Math.random();
    this._queued = null; // pattern index waiting for the next cycle start
    this._nextTick = 0;
    this.origin = 0; // global tick the current scene started this track (see header)
    this.silent = false; // scene says "sit out": no new triggers
  }

  /** Track-local tick: ticks since the current scene launched this track (never negative). */
  localTick(tick) {
    return Math.max(0, tick - this.origin);
  }

  /**
   * Apply a scene cell at global `tick` (the scene's launch tick).
   *   { chain:[…] } → play that chain from its top, counted from `tick`
   *   { silent:true } → stop triggering (the chain is kept for later)
   *   { hold:true } / missing → leave the track alone
   * The chain is replaced IN PLACE so a UI sharing the array sees it.
   * @returns {boolean} true when the chain was replaced
   */
  applySceneCell(cell, tick) {
    if (!cell || cell.hold) return false;
    if (cell.silent) {
      this.silent = true;
      return false;
    }
    this.silent = false;
    const valid = (cell.chain ?? []).filter((i) => this.patterns?.[patternNameForIndex(i)]);
    if (!valid.length) return false;
    this.chain.splice(0, this.chain.length, ...valid);
    this._queued = null;
    this.origin = tick;
    return true;
  }

  /** The chain, never empty. */
  get activeChain() {
    return this.chain.length ? this.chain : [0];
  }

  /** Steps per pattern (16/32/64), derived from the step arrays. */
  get steps() {
    return patternLength(this.patterns);
  }

  /** Ticks for one pass of the whole chain (density included). */
  get loopTicks() {
    return cycleLength(this.speed, this.steps) * Math.max(1, this.params?.playEvery | 0) * this.activeChain.length;
  }

  position(tick) {
    return trackPosition(this.localTick(tick), { ...this.params, speed: this.speed, steps: this.steps, chainLength: this.activeChain.length });
  }

  /** Sorted pattern names currently stored on this track. */
  get patternNames() {
    return sortPatternNames(Object.keys(this.patterns ?? {}));
  }

  _resolvePatternName(index) {
    const candidate = patternNameForIndex(index);
    if (this.patterns?.[candidate]) return candidate;
    return this.patternNames[0] ?? "A";
  }

  /** Name of the pattern sounding at `tick`. */
  patternAt(tick) {
    const pos = this.position(tick);
    return this._resolvePatternName(this.activeChain[pos.chainIndex]);
  }

  /** True when the next tick starts a new cycle (or playback hasn't advanced yet). */
  get atCycleBoundary() {
    return this.localTick(this._nextTick) % cycleLength(this.speed, this.steps) === 0;
  }

  /** Queue a pattern to loop alone (chain = [it]) from the next cycle start — immediately if on a boundary. */
  launch(name) {
    const idx = patternIndexForName(name);
    if (idx < 0 || !this.patterns?.[name]) return false;
    this._queued = idx;
    if (this.atCycleBoundary) this._applyQueued();
    return true;
  }

  get queued() {
    return this._queued != null ? patternNameForIndex(this._queued) : null;
  }

  /** Launching replaces the chain IN PLACE with the launched pattern, so a UI sharing the array sees it. */
  _applyQueued() {
    this.chain.splice(0, this.chain.length, this._queued);
    this._queued = null;
    this.silent = false; // a hand-launched pattern brings a scene-silenced track back in
  }

  /** Back to the top (Play). A pending launch applies immediately. The scene's silence is kept. */
  reset() {
    this._nextTick = 0;
    this.origin = 0;
    if (this._queued != null) this._applyQueued();
  }

  /**
   * Advance to `tick` and report what plays.
   * @param {number} tick       global tick since Play (made track-local via `origin`)
   * @param {number} time       AudioContext time of the tick
   * @param {number} stepDur    tick duration (s)
   * @returns {{ patternName:string, launched:string|null, position:object,
   *             slots: Array<{ position:number, index:number, step:object, time:number, dur:number, fires:boolean }> }}
   */
  tick(tick, time, stepDur) {
    let launched = null;
    const steps = this.steps;
    const len = cycleLength(this.speed, steps);
    if (this._queued != null && this.localTick(tick) % len === 0) {
      launched = this._resolvePatternName(this._queued);
      this._applyQueued();
    }
    const pos = trackPosition(this.localTick(tick), { ...this.params, speed: this.speed, steps, chainLength: this.activeChain.length });
    const chain = this.activeChain;
    const patternName = this._resolvePatternName(chain[pos.chainIndex]);
    const patSteps = this.patterns[patternName]?.steps ?? [];
    const swing = Math.max(0, Math.min(75, Number(this.params?.swing) || 0)) / 100;
    const jitterSec = Math.max(0, Math.min(20, Number(this.params?.jitter) || 0)) / 1000;
    const velVar = Math.max(0, Math.min(20, Number(this.params?.velVar) || 0)) / 100;
    const slots = pos.slots.map(({ index: position, sub, of }) => {
      const index = rotatedIndex(position, pos.rotation, steps);
      const rawStep = patSteps[index];
      const dur = stepDur / of;
      const stepWouldFire = stepFires(rawStep, pos.playedCount, this.rng);
      const fires = !this.silent && stepWouldFire;
      const silentFire = this.silent && stepWouldFire;
      let slotTime = time + sub * dur + (position % 2 === 1 ? swing * dur : 0);
      let step = rawStep;
      if (fires || silentFire) {
        if (jitterSec > 0) slotTime = Math.max(0, slotTime + (this.rng() * 2 - 1) * jitterSec);
        if (velVar > 0 && rawStep) {
          const velScale = Math.max(0.1, 1 + (this.rng() * 2 - 1) * velVar);
          step = { ...rawStep, _velScale: velScale };
        }
      }
      return { position, index, step, time: slotTime, dur, fires, silentFire };
    });
    this._nextTick = tick + 1;
    return { patternName, launched, position: pos, slots };
  }
}
