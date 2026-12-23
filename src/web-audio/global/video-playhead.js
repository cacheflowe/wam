/**
 * Video playhead — which source time of a clip to show "now", worked out from
 * the slicer's `slice-trigger` events, so the picture follows the sound.
 *
 * Each event says when a piece starts on the audio clock (`time`), where in the
 * clip it starts (`offset`, seconds on the clip's forward timeline), how fast it
 * plays (`rate`), for how long (`duration`, audio seconds) and whether it plays
 * backwards (`reverse`: from `offset` toward the clip's start).
 *
 *  - Forward:  offset + (now − time) · rate
 *  - Reversed: offset − (now − time) · rate
 *  - After a piece ends, its last position holds until the next piece starts.
 *  - The newest piece that has started wins (matches Choke; overlapping
 *    un-choked pieces show the latest one).
 *
 * Pure: no DOM, no AudioContext. Feed it the audible time (`audibleTime(ctx)`).
 * Plan: docs/exec-plans/active/video-slicer.md
 */
export class VideoPlayhead {
  constructor() {
    this._pieces = []; // sorted by start time
  }

  /** Add a piece from a `slice-trigger` detail: { time, offset, rate, duration, reverse, release }. */
  push({ time, offset, rate = 1, duration = Infinity, reverse = false, release = 0 } = {}) {
    if (!Number.isFinite(time) || !Number.isFinite(offset)) return;
    const piece = {
      time,
      offset,
      rate: Number.isFinite(rate) && rate > 0 ? rate : 1,
      duration: Number.isFinite(duration) && duration >= 0 ? duration : Infinity,
      reverse: !!reverse,
      release: Number.isFinite(release) && release > 0 ? release : 0,
    };
    // Insert after every piece starting at or before this one (ties: the later push wins).
    let i = this._pieces.length;
    while (i > 0 && this._pieces[i - 1].time > time) i--;
    this._pieces.splice(i, 0, piece);
  }

  /** Stop playback immediately at `now`: clamp the active piece and drop future scheduled hits. */
  stopAt(now) {
    this._pieces = this._pieces.filter((p) => p.time <= now);
    const p = this.pieceAt(now);
    if (!p) return;
    p.duration = Math.max(0, Math.min(p.duration, now - p.time));
    p.release = 0;
  }

  /** Forget every piece (a new clip, or a stop that should blank to the poster). */
  reset() {
    this._pieces = [];
  }

  /** The piece showing at `now` (the newest one started), or null before any. */
  pieceAt(now) {
    let current = null;
    let drop = 0;
    for (let i = 0; i < this._pieces.length; i++) {
      if (this._pieces[i].time > now) break;
      if (current) drop = i; // pieces older than the current one can never show again
      current = this._pieces[i];
    }
    if (drop > 0) this._pieces.splice(0, drop);
    return current;
  }

  /** Playback state at audio-clock time `now`: `{ position, ended, alpha }`, or null before the first piece. */
  stateAt(now) {
    const p = this.pieceAt(now);
    if (!p) return null;
    const elapsed = Math.max(0, now - p.time);
    const ended = Number.isFinite(p.duration) && elapsed >= p.duration;
    const clamped = Math.min(elapsed, p.duration);
    const position = p.reverse ? Math.max(0, p.offset - clamped * p.rate) : p.offset + clamped * p.rate;
    let alpha = 1;
    if (ended) {
      alpha = 0;
    } else if (p.release > 0 && Number.isFinite(p.duration)) {
      const fadeStart = Math.max(0, p.duration - p.release);
      if (elapsed > fadeStart) {
        alpha = Math.max(0, Math.min(1, (p.duration - elapsed) / Math.max(1e-6, p.duration - fadeStart)));
      }
    }
    return { position, ended, alpha };
  }

  /** Source time (seconds) to show at audio-clock time `now`, or null before the first piece. */
  positionAt(now) {
    return this.stateAt(now)?.position ?? null;
  }
}

/**
 * The audio-clock time of the sound reaching the speakers right now: what the
 * picture should match. Uses `getOutputTimestamp()` when the browser has it
 * (accounts for output latency and the render-quantum steps of `currentTime`).
 */
export function audibleTime(ctx, perfNow = typeof performance !== "undefined" ? performance.now() : 0) {
  if (!ctx) return 0;
  const ts = typeof ctx.getOutputTimestamp === "function" ? ctx.getOutputTimestamp() : null;
  if (ts && Number.isFinite(ts.contextTime) && ts.contextTime > 0 && Number.isFinite(ts.performanceTime) && ts.performanceTime > 0) {
    return ts.contextTime + Math.max(0, perfNow - ts.performanceTime) / 1000;
  }
  return Math.max(0, (ctx.currentTime ?? 0) - (ctx.outputLatency ?? ctx.baseLatency ?? 0));
}

/**
 * Normalized piece boundaries for cue mode: each cue plays to the next, the
 * last one to `end`. Cues (seconds) outside [0, end) are dropped, duplicates
 * merged. No cues → one piece from 0 to `end`.
 * @param {number[]} cues     cue times, seconds
 * @param {number} duration   clip length, seconds
 * @param {number} end        normalized trim end (0..1]
 * @returns {number[]} n + 1 ascending normalized points
 */
export function cuePiecePoints(cues, duration, end = 1, minGap = 0.005) {
  const dur = Number(duration) > 0 ? Number(duration) : 0;
  const e = Math.min(1, Math.max(minGap, Number(end) || 1));
  if (!dur) return [0, e];
  const norms = sanitizeCues(cues, dur)
    .map((c) => c / dur)
    .filter((n) => n < e - minGap);
  const pts = [];
  for (const n of norms) {
    if (!pts.length || n - pts[pts.length - 1] >= minGap) pts.push(n);
  }
  if (!pts.length) pts.push(0);
  pts.push(e);
  return pts;
}

/** Cue times (seconds) cleaned: finite, inside [0, duration), sorted, deduped to the millisecond. */
export function sanitizeCues(cues, duration = Infinity) {
  if (!Array.isArray(cues)) return [];
  const out = [];
  for (const c of [...cues].map(Number).filter((c) => Number.isFinite(c) && c >= 0 && c < duration).sort((a, b) => a - b)) {
    const r = Math.round(c * 1000) / 1000;
    if (!out.length || r - out[out.length - 1] >= 0.001) out.push(r);
  }
  return out;
}
