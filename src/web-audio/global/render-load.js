/**
 * RenderLoad — how much of its time budget the audio thread is using.
 *
 * 1.0 is the ceiling: the browser needs as long to compute a stretch of audio
 * as that audio lasts, and the output starts to crackle. Browsers don't expose
 * this to pages (only DevTools → WebAudio shows it), so it's measured.
 *
 * How: the browser asks for audio one device buffer at a time (often ~10 ms)
 * and renders the 128-frame blocks for it back to back, then waits for the
 * next request. A worklet notes when each block starts. The gap between two
 * blocks of the same buffer is pure compute time; the gap before a new buffer
 * also holds the wait. So: load = mean compute gap / how long a block lasts.
 *
 *   const load = new RenderLoad(ctx);
 *   load.latest; // { load, peak } | null (not measured yet / can't be measured)
 *   load.continuous = true; // measure all the time (default: 1 s in every 10)
 *   load.destroy();
 *
 * The probe itself costs a few percent of the budget, so it normally only takes
 * a sample now and then; the health panel turns on `continuous` while it's open.
 *
 * null when the device buffer holds a single block (no back-to-back gaps to
 * time) or when the timings don't fit any known buffer size. Evenly spaced
 * blocks could mean either "one block per buffer" or "at the ceiling", so that
 * reads as the ceiling only once an earlier second has shown the buffer size.
 */
import { loadWorkletModule } from "./dsp/worklet-loader.js";

const BLOCK = 128;
/** Device buffer sizes to try when the reported one doesn't fit (largest first). */
const BUFFER_SIZES = [4096, 2048, 1024, 960, 882, 512, 480, 441, 384, 256];
/** Share of the long gaps that must land on buffer starts for a fit to count. */
const MIN_FIT = 0.8;
/** With less than this share of time in long gaps there's hardly any waiting: at the ceiling. */
const MIN_WAIT_SHARE = 0.25;
/** Peak = the busiest stretch of about this long. */
const PEAK_WINDOW_S = 0.1;

/** Pause between samples unless `continuous`. */
const REST_MS = 9000;

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** Is each block the first of a new device buffer? `phase` = frames the buffers are offset by. */
function bufferStarts(n, startFrame, bufferFrames, phase) {
  const out = new Uint8Array(n);
  const at = (i) => Math.floor((startFrame + i * BLOCK - phase) / bufferFrames);
  for (let i = 0; i < n; i++) out[i] = at(i) !== at(i - 1) ? 1 : 0;
  return out;
}

function fitBuffer(gaps, startFrame, bufferFrames, isLong) {
  const step = Math.max(gcd(bufferFrames, BLOCK), Math.ceil(bufferFrames / 64));
  let best = null;
  for (let phase = 0; phase < bufferFrames; phase += step) {
    const starts = bufferStarts(gaps.length, startFrame, bufferFrames, phase);
    let hit = 0;
    let all = 0;
    let sum = 0;
    for (let i = 0; i < gaps.length; i++) {
      if (starts[i]) sum += gaps[i];
      if (!isLong[i]) continue;
      all += gaps[i];
      if (starts[i]) hit += gaps[i];
    }
    if (!best || sum > best.sum) best = { starts, sum, fit: all > 0 ? hit / all : 1 };
  }
  return best;
}

/**
 * Pure: estimate the load from the time (ms) between consecutive block starts.
 * @param {ArrayLike<number>} gaps
 * @param {{ sampleRate: number, startFrame?: number, bufferFrames?: number, knownFrames?: number }} o
 *   bufferFrames = what the browser reports (a hint); knownFrames = the size an earlier estimate found
 * @returns {{ load: number, peak: number, bufferFrames: number } | null}
 */
export function estimateRenderLoad(gaps, { sampleRate, startFrame = 0, bufferFrames = 0, knownFrames = 0 }) {
  const n = gaps?.length ?? 0;
  if (n < 32 || !(sampleRate > 0)) return null;
  const blockMs = (BLOCK / sampleRate) * 1000;
  // A gap clearly longer than one block of audio has waiting in it.
  const isLong = Uint8Array.from(gaps, (g) => (g > blockMs * 1.5 + 1 ? 1 : 0));
  const reported = Math.round(bufferFrames);
  let fit = null;
  let total = 0;
  let waiting = 0;
  for (let i = 0; i < n; i++) {
    total += gaps[i];
    if (isLong[i]) waiting += gaps[i];
  }
  const nearCeiling = waiting < total * MIN_WAIT_SHARE; // too few waits left to fit against
  if (nearCeiling && !knownFrames) return null;
  const sizes = nearCeiling ? [knownFrames] : [...new Set([knownFrames, reported, ...BUFFER_SIZES])].filter((s) => s > BLOCK);
  for (const size of sizes) {
    const f = fitBuffer(gaps, startFrame, size, isLong);
    if (nearCeiling || f.fit >= MIN_FIT) {
      fit = { ...f, size };
      break;
    }
  }
  if (!fit) return null;

  let sum = 0;
  let count = 0;
  let peak = 0;
  let winSum = 0;
  let winCount = 0;
  const win = Math.max(8, Math.round((PEAK_WINDOW_S * 1000) / blockMs));
  for (let i = 0; i < n; i++) {
    if (!fit.starts[i]) {
      sum += gaps[i];
      count++;
      winSum += gaps[i];
      winCount++;
    }
    if ((i + 1) % win === 0) {
      if (winCount) peak = Math.max(peak, winSum / winCount);
      winSum = winCount = 0;
    }
  }
  if (!count) return null;
  const load = sum / count / blockMs;
  return { load, peak: Math.max(load, peak / blockMs), bufferFrames: fit.size };
}

export class RenderLoad {
  constructor(ctx) {
    this._ctx = ctx;
    this._node = null;
    this._latest = null;
    this._bufferFrames = 0; // found by the first good estimate
    this._at = 0;
    this._destroyed = false;
    this._continuous = false;
    this._connected = false;
    this._timer = null;
    this.ready = this._init();
  }

  async _init() {
    const ctx = this._ctx;
    if (!ctx?.audioWorklet?.addModule || typeof AudioWorkletNode === "undefined") return;
    try {
      await loadWorkletModule(ctx, new URL("./render-load.worklet.js", import.meta.url).href);
      if (this._destroyed) return;
      const node = new AudioWorkletNode(ctx, "wam-render-load", { numberOfInputs: 0, numberOfOutputs: 1 });
      node.port.onmessage = (e) => this._onGaps(e.data);
      this._node = node;
      this._resume();
    } catch (err) {
      console.warn("[render-load] probe unavailable:", err);
    }
  }

  /** Connected (silently) = the browser runs the probe; disconnected = it costs nothing. */
  _resume() {
    clearTimeout(this._timer);
    this._timer = null;
    if (!this._node || this._connected) return;
    this._node.connect(this._ctx.destination);
    this._connected = true;
  }

  _rest() {
    if (!this._connected) return;
    this._node.disconnect();
    this._connected = false;
    this._timer = setTimeout(() => this._resume(), REST_MS);
  }

  get continuous() {
    return this._continuous;
  }

  set continuous(on) {
    this._continuous = !!on;
    if (this._continuous) this._resume();
  }

  _onGaps({ gaps, startFrame }) {
    const { sampleRate, baseLatency } = this._ctx;
    this._latest = estimateRenderLoad(gaps, {
      sampleRate,
      startFrame,
      bufferFrames: (baseLatency || 0) * sampleRate,
      knownFrames: this._bufferFrames,
    });
    if (this._latest) this._bufferFrames = this._latest.bufferFrames;
    this._at = performance.now();
    if (!this._continuous) this._rest();
  }

  /** The latest { load, peak }, or null when unknown or out of date (suspended). */
  get latest() {
    const maxAge = this._continuous ? 3000 : REST_MS + 3000;
    return this._latest && performance.now() - this._at < maxAge ? this._latest : null;
  }

  destroy() {
    this._destroyed = true;
    clearTimeout(this._timer);
    this._latest = null;
    if (!this._node) return;
    this._node.port.onmessage = null;
    this._node.port.postMessage({ type: "destroy" });
    try {
      this._node.disconnect();
    } catch {}
    this._node = null;
  }
}
