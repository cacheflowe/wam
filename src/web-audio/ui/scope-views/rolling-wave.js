/**
 * The scrolling waveform, shared by <wam-instrument-scope>'s Wave view and
 * <wam-waveform>'s "history" mode. State lives in a caller-owned `memo` object;
 * RollingPeaks (scope-math.js) holds the columns.
 */
import { RollingPeaks } from "./scope-math.js";

/**
 * The level at the top and bottom edge of a track's scrolling waveform. Fixed, so
 * height always means volume and tracks compare by eye; not 1.0, because a track in
 * a mix peaks around 0.05-0.45 and would look flat.
 */
export const TRACK_FULL_SCALE = 0.5;

/** Limiter gain reduction (dB) where a master column turns amber / red. */
export const GR_WARN_DB = -1;
export const GR_HOT_DB = -4;
/** Master average level (dB RMS): below = quiet, above = hot. Rules of thumb for loud electronic music. */
export const LEVEL_QUIET_DB = -20;
export const LEVEL_HOT_DB = -9;
/** Columns quieter than this don't count toward the average (rests, gaps). */
const GATE_POWER = 1e-5; // -50 dB

const WARN_COLOR = "#f0b429";
const HOT_COLOR = "#ff4d4f";

/** Is there enough new audio for another column? Always true before the first one. */
export function rollDue(memo, bufferLength, { now, sampleRate, cols, windowS }) {
  if (!memo.roll || memo.roll.cols !== cols || memo.rollWindow !== windowS) return true;
  const fresh = (now - memo.rollT) * sampleRate;
  return fresh < 0 || fresh >= Math.min(memo.roll.perCol, bufferLength / 2);
}

/** Add the audio in `buf` that is new since the last call; (re)starts on a size or window change. */
export function advanceRoll(memo, buf, { now, sampleRate, cols, windowS }) {
  if (!memo.roll || memo.roll.cols !== cols || memo.rollWindow !== windowS) {
    memo.roll = new RollingPeaks(cols, (windowS * sampleRate) / cols);
    memo.rollWindow = windowS;
    memo.rollT = now;
  }
  const { roll } = memo;
  const fresh = Math.max(0, Math.round((now - memo.rollT) * sampleRate));
  memo.rollT = now;
  if (fresh > buf.length) roll.pushGap(fresh - buf.length); // a gap longer than the analyser window
  roll.push(buf, buf.length - Math.min(fresh, buf.length), buf.length);
  return roll;
}

function fillColumns(g, roll, mid, scale, pick, range) {
  g.beginPath();
  for (let i = 0; i < roll.cols; i++) {
    const k = (roll.head + i) % roll.cols;
    if (pick && !pick(k)) continue;
    const [lo, hi] = range(k);
    const top = mid - hi * scale;
    g.rect(i, top, 1, Math.max(1, mid - lo * scale - top));
  }
  g.fill();
}

/** 0 = clear of the ceiling, 1 = the limiter is catching peaks, 2 = squashed or clipping. */
export function columnHeat(roll, k) {
  const gr = roll.marks[k];
  if (gr <= GR_HOT_DB || roll.max[k] >= 1 || roll.min[k] <= -1) return 2;
  return gr <= GR_WARN_DB ? 1 : 0;
}

/**
 * Draw the columns, oldest at x = 0. `scale` = px per 1.0 of amplitude.
 * `master`: peaks dimmed behind the solid average (RMS) body, so a squashed mix
 * shows as a solid block; columns colored by how hard they hit the ceiling.
 */
export function drawRoll(g, roll, h, scale, color, { master = false } = {}) {
  const mid = h / 2;
  const peaks = (k) => [roll.min[k], roll.max[k]];
  if (!master) {
    g.fillStyle = color;
    fillColumns(g, roll, mid, scale, null, peaks);
    return;
  }
  const body = (k) => {
    const rms = Math.sqrt(roll.power[k]);
    return [-rms, rms];
  };
  const clipped = (k) => [Math.max(-1, roll.min[k]), Math.min(1, roll.max[k])];
  [color, WARN_COLOR, HOT_COLOR].forEach((c, heat) => {
    const pick = (k) => columnHeat(roll, k) === heat;
    g.fillStyle = c;
    g.globalAlpha = heat ? 0.8 : 0.5;
    fillColumns(g, roll, mid, scale, pick, clipped);
    g.globalAlpha = 1;
    fillColumns(g, roll, mid, scale, pick, body);
  });
}

/** Average level (dB RMS) over the newest `share` of the window, ignoring silence; null if all silent. */
export function recentLevelDb(roll, share = 1) {
  const n = Math.max(1, Math.round(roll.cols * share));
  let sum = 0;
  let count = 0;
  for (let i = roll.cols - n; i < roll.cols; i++) {
    const p = roll.power[(roll.head + i) % roll.cols];
    if (p < GATE_POWER) continue;
    sum += p;
    count++;
  }
  return count ? 10 * Math.log10(sum / count) : null;
}

export const levelVerdict = (db) => (db < LEVEL_QUIET_DB ? "quiet" : db > LEVEL_HOT_DB ? "hot" : "good");
