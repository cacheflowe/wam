/**
 * AutoArranger — a randomized song from the current loops.
 *
 * Every phrase (N bars on the global bar grid) it picks which tracks play next,
 * so a set of loops comes and goes like a song: drums mostly stay, everything
 * else moves more freely. Headless (no DOM): the app asks `plan(tracks)` once
 * per phrase and applies the result as "sit out" (`PatternTrack.silent`), so
 * tails ring and mute / solo / volume stay the user's.
 *
 * Musical guard rails:
 *   - per-role "stay in" weights (kick ~0.9 … fx ~0.35), shifted by `density`
 *     and, with `energyCurve`, a slow random walk;
 *   - min dwell: a track stays in or out for at least MIN_DWELL phrases;
 *   - a few flips per boundary (more on 16-bar boundaries);
 *   - the kick only drops in a rare, short breakdown that takes the other
 *     drums with it, and everything comes back together (the "drop");
 *   - floor (≥ 2 tracks in) and ceiling (≥ 1 out, so the full mix is saved
 *     for drops) when there are more than 3 tracks.
 *
 * Seeded: `reset()` (Play / turning Auto on) restarts the same sequence for
 * the same seed and track list.
 */
import { STEPS } from "./pattern-track.js";

export const AUTO_ARRANGE_BARS = Object.freeze([2, 4, 8, 16]);
export const DEFAULT_AUTO_BARS = 4;
export const MIN_DWELL = 2; // phrases
export const BIG_BOUNDARY_BARS = 16;
export const BREAKDOWN_CHANCE = 0.15; // per big boundary
const FLIP_GAIN = 0.7;

/** Chance a track with this role is playing in a given phrase (before density / energy). */
export const ROLE_WEIGHTS = Object.freeze({
  kick: 0.9,
  snare: 0.75,
  hat: 0.75,
  slicer: 0.75,
  bass: 0.65,
  keys: 0.5,
  lead: 0.5,
  pad: 0.5,
  fx: 0.35,
});
const DEFAULT_WEIGHT = 0.5;

/** "kick" | "drum" | "other" — kick anchors breakdowns, drums follow it. */
export function roleGroup(role) {
  if (role === "kick") return "kick";
  if (role === "snare" || role === "hat" || role === "slicer") return "drum";
  return "other";
}

/** Small deterministic PRNG (0..1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const newSeed = () => (Math.random() * 0x7fffffff) | 0 || 1;
const DEFAULTS = Object.freeze({ on: false, bars: DEFAULT_AUTO_BARS, density: 0.5, energyCurve: false });

export class AutoArranger extends EventTarget {
  /**
   * Dispatches "change" (settings) with detail { key, value }.
   * @param {object} [o]
   * @param {number} [o.seed]
   */
  constructor({ seed } = {}) {
    super();
    this._s = { ...DEFAULTS, seed: seed ?? newSeed() };
    /** Every track stays in until the first phrase boundary at or after this tick (0 = off). Not saved. */
    this.introTicks = 0;
    this.reset();
  }

  /** Auto on / off. */
  get on() { return this._s.on; }
  set on(v) { this._set("on", !!v); }
  /** Phrase length in bars (2 / 4 / 8 / 16). */
  get bars() { return this._s.bars; }
  set bars(v) {
    const n = Math.round(Number(v));
    this._set("bars", AUTO_ARRANGE_BARS.includes(n) ? n : DEFAULT_AUTO_BARS);
  }
  /** 0..1 — fewer (low) or more (high) tracks playing. */
  get density() { return this._s.density; }
  set density(v) { this._set("density", clamp(Number(v) || 0, 0, 1)); }
  /** Slow random walk over the density: builds, peaks and breakdowns. */
  get energyCurve() { return this._s.energyCurve; }
  set energyCurve(v) { this._set("energyCurve", !!v); }
  get seed() { return this._s.seed; }
  set seed(v) { this._set("seed", (Number(v) | 0) || 1); }
  /** Current energy (0..1); stays 0.5 unless `energyCurve` is on. */
  get energy() { return this._energy; }
  /** Index of the phrase now playing (0 = from Play / turning on). */
  get phrase() { return this._phrase; }

  _set(k, v) {
    if (this._s[k] === v) return;
    this._s[k] = v;
    this.dispatchEvent(new CustomEvent("change", { detail: { key: k, value: v } }));
  }

  /** New random seed (and restart from it). */
  reroll() {
    this.seed = newSeed();
    this.reset();
    return this.seed;
  }

  /** Restart the sequence: phrase 0, every track counts as fresh, rng from the seed. */
  reset() {
    this._rng = mulberry32(this._s.seed);
    this._tracks = new Map(); // id -> { in, dwell }
    this._phrase = 0;
    this._energy = 0.5;
    this._breakdown = null; // { ids: Set, left }
  }

  get phraseTicks() {
    return this._s.bars * STEPS;
  }
  /** True when `tick` starts a new phrase (not the very first one). */
  isBoundary(tick) {
    return this._s.on && tick > 0 && tick >= this.introTicks && tick % this.phraseTicks === 0;
  }
  /** True on the first tick of a phrase's last bar: time to plan the next phrase (and show what's coming). */
  isPreview(tick) {
    return this._s.on && this.isBoundary(tick + STEPS);
  }

  /**
   * Decide the next phrase. Mutates the arranger state (dwell, breakdown, energy,
   * phrase count), so call it once per phrase.
   * @param {{ id: string, role?: string, in: boolean, muted?: boolean }[]} tracks
   *   `in` = actually playing now (not silent). Muted tracks are left alone and not counted.
   * @returns {Map<string, boolean>} id -> playing in the next phrase (muted tracks omitted)
   */
  plan(tracks) {
    const rng = this._rng;
    const phrase = this._phrase + 1;
    const fresh = this._phrase === 0;

    // 1. Sync with reality: new tracks, removed tracks, hand changes (a launched pattern brings a track back in).
    const seen = new Set();
    for (const t of tracks) {
      seen.add(t.id);
      const st = this._tracks.get(t.id);
      if (!st) this._tracks.set(t.id, { in: !!t.in, dwell: fresh ? MIN_DWELL : 0 });
      else if (st.in !== !!t.in) {
        st.in = !!t.in;
        st.dwell = 0;
      }
    }
    for (const id of [...this._tracks.keys()]) if (!seen.has(id)) this._tracks.delete(id);

    const pool = tracks.filter((t) => !t.muted);
    const next = new Map(pool.map((t) => [t.id, this._tracks.get(t.id).in]));
    const changed = new Set();
    const set = (id, v) => {
      if (next.get(id) === v) return;
      next.set(id, v);
      changed.add(id);
    };

    // 2. Energy / density bias.
    if (this._s.energyCurve) {
      this._energy = clamp(this._energy + (rng() - 0.5) * 0.35 + (0.5 - this._energy) * 0.15, 0, 1);
    }
    const bias = this._s.density - 0.5 + (this._s.energyCurve ? (this._energy - 0.5) * 0.8 : 0);
    const weight = (t) => clamp((ROLE_WEIGHTS[t.role] ?? DEFAULT_WEIGHT) + bias * 0.6, 0.05, 0.98);
    const bigEvery = Math.max(1, Math.round(BIG_BOUNDARY_BARS / this._s.bars));
    const big = phrase % bigEvery === 0;

    // 3. Breakdown: the kick takes the drums out for 1-2 phrases, then everything drops back in.
    let drop = false;
    const drums = pool.filter((t) => roleGroup(t.role) !== "other");
    const kicks = pool.filter((t) => roleGroup(t.role) === "kick");
    if (this._breakdown) {
      if (--this._breakdown.left <= 0) {
        for (const t of drums) if (this._breakdown.ids.has(t.id)) set(t.id, true);
        this._breakdown = null;
        drop = true;
      }
    } else if (big && kicks.some((t) => next.get(t.id)) && pool.length - drums.length > 0) {
      const chance = BREAKDOWN_CHANCE * (this._s.energyCurve ? 1.6 - this._energy * 1.2 : 1);
      if (rng() < chance) {
        const ids = new Set();
        for (const t of drums) if (next.get(t.id)) (ids.add(t.id), set(t.id, false));
        this._breakdown = { ids, left: rng() < 0.5 ? 1 : 2 };
      }
    }

    // 4. Independent flips: every track but the kick, past its dwell, a few per boundary.
    if (!this._breakdown && !drop) {
      const maxFlips = big ? 2 : 1;
      let flips = 0;
      const cands = pool.filter((t) => roleGroup(t.role) !== "kick" && this._tracks.get(t.id).dwell >= MIN_DWELL);
      for (let i = cands.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [cands[i], cands[j]] = [cands[j], cands[i]];
      }
      for (const t of cands) {
        if (flips >= maxFlips) break;
        const p = weight(t);
        const isIn = next.get(t.id);
        if (rng() < (isIn ? 1 - p : p) * FLIP_GAIN) {
          set(t.id, !isIn);
          flips++;
        }
      }
      // A kick that is out (hand change, or added while out) comes back.
      for (const t of kicks) if (!next.get(t.id)) set(t.id, true);
    }

    // 5. Floor: never fewer than 2 playing. During a breakdown, bring back non-drum tracks first.
    const floor = Math.min(2, pool.length);
    const inCount = () => pool.filter((t) => next.get(t.id)).length;
    if (inCount() < floor) {
      const rank = (t) => (this._breakdown && roleGroup(t.role) !== "other" ? 1 : 0);
      const outs = pool
        .filter((t) => !next.get(t.id))
        .sort((a, b) => rank(a) - rank(b) || weight(b) - weight(a));
      for (const t of outs) {
        if (inCount() >= floor) break;
        set(t.id, true);
      }
    }

    // 6. Ceiling: with > 3 tracks keep at least one out, except on the drop.
    if (pool.length > 3 && !drop && inCount() === pool.length) {
      const outCand = pool
        .filter((t) => roleGroup(t.role) !== "kick" && !changed.has(t.id))
        .sort((a, b) => (this._tracks.get(b.id).dwell >= MIN_DWELL) - (this._tracks.get(a.id).dwell >= MIN_DWELL) || weight(a) - weight(b));
      if (outCand[0]) set(outCand[0].id, false);
    }

    // 7. Commit.
    for (const t of pool) {
      const st = this._tracks.get(t.id);
      if (changed.has(t.id)) {
        st.in = next.get(t.id);
        st.dwell = 0;
      } else st.dwell++;
    }
    this._phrase = phrase;
    return next;
  }

  /** Settings for song JSON; null when everything is default (seed alone isn't worth saving). */
  toJSON() {
    const o = {};
    for (const k of Object.keys(DEFAULTS)) if (this._s[k] !== DEFAULTS[k]) o[k] = this._s[k];
    if (!Object.keys(o).length) return null;
    o.seed = this._s.seed;
    return o;
  }

  /** Load settings (missing keys go back to defaults; a missing seed gets a new one). */
  fromJSON(o) {
    const src = o && typeof o === "object" ? o : {};
    this.on = src.on ?? DEFAULTS.on;
    this.bars = src.bars ?? DEFAULTS.bars;
    this.density = src.density ?? DEFAULTS.density;
    this.energyCurve = src.energyCurve ?? DEFAULTS.energyCurve;
    this.seed = src.seed ?? newSeed();
    this.reset();
  }
}
