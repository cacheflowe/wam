/**
 * Pure geometry for <wam-instrument-scope> views (no DOM, no audio nodes), so
 * it can be tested on synthetic buffers.
 */

export const midiToHz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

/** Normalized autocorrelation of `buf` at integer `lag` over up to `win` samples (−1..1). */
export function correlationAt(buf, lag, win = 2048) {
  const n = Math.min(win, buf.length - lag);
  if (lag < 1 || n < 16) return -1;
  let xy = 0;
  let xx = 0;
  let yy = 0;
  for (let i = 0; i < n; i++) {
    const x = buf[i];
    const y = buf[i + lag];
    xy += x * y;
    xx += x * x;
    yy += y * y;
  }
  const d = Math.sqrt(xx * yy);
  return d > 1e-12 ? xy / d : -1;
}

/**
 * The waveform's period in samples, searched only near `expectedHz`'s period
 * and its octaves (2^k, k = −3…3) — the note we were told may be shifted by
 * the instrument (e.g. Acid's octave offset / jumps). Returns the shortest lag
 * within a hair of the best correlation (a multiple of the period correlates
 * as well), or null when nothing correlates above `minR` (chords, noise).
 */
export function findPeriod(buf, sampleRate, expectedHz, { minR = 0.8, octaves = 3, spread = 4, step = 0.006 } = {}) {
  if (!buf?.length || !(expectedHz > 0) || !(sampleRate > 0)) return null;
  const base = sampleRate / expectedHz;
  const found = [];
  for (let k = -octaves; k <= octaves; k++) {
    const center = base * Math.pow(2, k);
    if (center < 8 || center > buf.length / 2) continue;
    let best = { lag: 0, r: -1 };
    for (let j = -spread; j <= spread; j++) {
      const lag = Math.round(center * (1 + j * step));
      const r = correlationAt(buf, lag);
      if (r > best.r) best = { lag, r };
    }
    // A real period is a peak of the correlation. A short lag on a smooth wave
    // also scores high, but on the downward slope from lag 0: skip those.
    if (best.r > correlationAt(buf, best.lag - 1) && best.r >= correlationAt(buf, best.lag + 1)) found.push(best);
  }
  if (!found.length) return null;
  const top = Math.max(...found.map((f) => f.r));
  if (top < minR) return null;
  const pick = found.filter((f) => f.r >= top - 0.03).sort((a, b) => a.lag - b.lag)[0];
  return pick.lag;
}

/** First index in [from, to) where the signal crosses zero going up; `from` if none. */
export function risingZeroCrossing(buf, from = 0, to = buf.length - 1) {
  const end = Math.min(to, buf.length - 1);
  for (let i = Math.max(1, from); i < end; i++) {
    if (buf[i - 1] < 0 && buf[i] >= 0) return i;
  }
  return Math.max(0, from);
}

/** Peak absolute value of buf[from, from+len). */
export function peakAbs(buf, from = 0, len = buf.length) {
  let p = 0;
  const end = Math.min(buf.length, from + len);
  for (let i = from; i < end; i++) {
    const a = Math.abs(buf[i]);
    if (a > p) p = a;
  }
  return p;
}

/** `n` log-spaced frequencies from lo to hi Hz. */
export function logFreqGrid(n = 128, lo = 20, hi = 20000) {
  return Float32Array.from({ length: n }, (_, i) => lo * Math.pow(hi / lo, i / (n - 1)));
}

/** Analyser dB value at `hz`, linearly interpolated between FFT bins. */
export function binDbAt(freqData, hz, sampleRate, fftSize) {
  const pos = (hz * fftSize) / sampleRate;
  const i = Math.floor(pos);
  if (i >= freqData.length - 1) return freqData[freqData.length - 1];
  if (i < 0) return freqData[0];
  const f = pos - i;
  return freqData[i] * (1 - f) + freqData[i + 1] * f;
}

/** x position (0..1) of `hz` on a log axis from lo to hi. */
export const logX = (hz, lo = 20, hi = 20000) => Math.log(hz / lo) / Math.log(hi / lo);

/**
 * Seconds since each recent note was *heard*: `now` minus its scheduled time,
 * where `now` already accounts for output latency. Keeps notes still inside
 * [0, maxAge]; notes scheduled ahead (age < 0) aren't shown yet. Notes that
 * share a start time (a chord) count once. Newest last, at most `max`.
 */
export function noteAges(notes, now, maxAge, max = 4) {
  const out = [];
  const seen = new Set();
  for (const n of notes) {
    if (!Number.isFinite(n?.time)) continue;
    const age = now - n.time;
    if (age < 0 || age > maxAge) continue;
    const key = n.time.toFixed(4);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ age, note: n });
  }
  return out.slice(-max);
}

/**
 * A scrolling min / max history, one column per `perCol` samples, like a
 * sample editor's overview. Columns live in a ring; `column(i)` reads them
 * oldest (0) → newest (cols − 1). Feed it only the samples that are new since
 * the last call (`push`), or zeros for audio it never saw (`pushGap`).
 * Each column also keeps its mean square (`power`) and the value `mark` had
 * when it filled (`marks`: anything to remember per column, e.g. gain reduction).
 */
export class RollingPeaks {
  constructor(cols, perCol) {
    this.cols = Math.max(1, cols | 0);
    this.perCol = Math.max(1, perCol);
    this.min = new Float32Array(this.cols);
    this.max = new Float32Array(this.cols);
    this.power = new Float32Array(this.cols);
    this.marks = new Float32Array(this.cols);
    this.mark = 0;
    this.count = 0; // columns written so far (changes = something new to draw)
    this.head = 0; // next column to write
    this._n = 0; // samples in the column being filled
    this._lo = 0;
    this._hi = 0;
    this._sq = 0;
  }

  _sample(v) {
    if (this._n === 0) this._lo = this._hi = v;
    else if (v < this._lo) this._lo = v;
    else if (v > this._hi) this._hi = v;
    this._sq += v * v;
    if (++this._n >= this.perCol) {
      this.min[this.head] = this._lo;
      this.max[this.head] = this._hi;
      this.power[this.head] = this._sq / this._n;
      this.marks[this.head] = this.mark;
      this.count++;
      this._sq = 0;
      this.head = (this.head + 1) % this.cols;
      this._n = 0;
    }
  }

  /** Add buf[from, to). */
  push(buf, from = 0, to = buf.length) {
    for (let i = Math.max(0, from); i < to; i++) this._sample(buf[i]);
  }

  /** Add `n` samples of silence (audio that arrived while we weren't looking). */
  pushGap(n) {
    const total = Math.min(Math.max(0, n | 0), Math.ceil(this.perCol * (this.cols + 1)));
    for (let i = 0; i < total; i++) this._sample(0);
  }

  /** [min, max] of column i, oldest = 0. */
  column(i) {
    const k = (this.head + i) % this.cols;
    return [this.min[k], this.max[k]];
  }

  /** Largest absolute value in the history (for scaling). */
  peak() {
    let p = 0;
    for (let i = 0; i < this.cols; i++) p = Math.max(p, -this.min[i], this.max[i]);
    return p;
  }
}

/** Short frequency label: 950 → "950", 1234 → "1.2k". */
export function fmtHz(hz) {
  if (!Number.isFinite(hz)) return "";
  return hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 0 : 1)}k` : `${Math.round(hz)}`;
}
