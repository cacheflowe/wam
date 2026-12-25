/**
 * WebAudioWaveform — audio visualizer web component.
 *
 * Four display modes, cycled by clicking:
 *   - "history"     — scrolling waveform of the last few seconds (default), at a
 *                     fixed scale: height is the real volume. With
 *                     the `master` option it's drawn against the 0 dBFS ceiling,
 *                     colored where the limiter works, with an average level
 *   - "bars"        — responsive FFT EQ bar graph
 *   - "waveform"    — oscilloscope-style time-domain display
 *   - "spectrogram" — scrolling frequency waterfall
 *
 * Reads data from an AnalyserNode and draws to a canvas at ~60fps via
 * requestAnimationFrame. Resizes responsively via ResizeObserver.
 *
 * Usage:
 *   const vis = document.createElement("wam-waveform");
 *   parentEl.appendChild(vis);
 *   const analyser = ctx.createAnalyser();
 *   someNode.connect(analyser);
 *   vis.init(analyser, "#0f0");                          // scrolling waveform
 *   vis.init(analyser, "#0f0", { mode: "bars" });        // start as EQ bars
 *   vis.mode = "spectrogram";                            // toggle at runtime
 */
import { TRACK_FULL_SCALE, advanceRoll, drawRoll, levelVerdict, recentLevelDb, rollDue } from "./scope-views/rolling-wave.js";

/** Analyser window per mode; "history" needs enough to cover the time between reads. */
const FFT_SIZES = { spectrogram: 2048, history: 4096 };
const fftSizeFor = (mode) => FFT_SIZES[mode] ?? 512;
const HISTORY_S = 6;
const LEVEL_COLORS = { quiet: "#7fb2ff", good: "#8ef5a2", hot: "#ff8a8d" };
const LEVEL_TEXT = {
  quiet: "quiet: there's room to turn up",
  good: "healthy",
  hot: "hot: little dynamics left, ease off the volume or limiter drive",
};

export default class WebAudioWaveform extends HTMLElement {
  static #cssInjected = false;
  static _active = new Set();
  static _sharedRaf = null;
  static _frameCount = 0;
  static _io = null;

  static get activeCount() {
    return WebAudioWaveform._active.size;
  }

  static _getObserver() {
    if (!WebAudioWaveform._io && typeof IntersectionObserver === "function") {
      WebAudioWaveform._io = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            entry.target._inViewport = entry.isIntersecting;
          }
        },
        { threshold: 0 },
      );
    }
    return WebAudioWaveform._io;
  }

  static _register(wf) {
    WebAudioWaveform._active.add(wf);
    if (WebAudioWaveform._sharedRaf == null && typeof requestAnimationFrame === "function") {
      const tick = () => {
        if (WebAudioWaveform._active.size === 0) {
          WebAudioWaveform._sharedRaf = null;
          return;
        }
        WebAudioWaveform._sharedRaf = requestAnimationFrame(tick);
        WebAudioWaveform._tickAll();
      };
      WebAudioWaveform._sharedRaf = requestAnimationFrame(tick);
    }
  }

  static _unregister(wf) {
    WebAudioWaveform._active.delete(wf);
    if (WebAudioWaveform._active.size === 0 && WebAudioWaveform._sharedRaf != null) {
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(WebAudioWaveform._sharedRaf);
      WebAudioWaveform._sharedRaf = null;
    }
  }

  static _tickAll() {
    WebAudioWaveform._frameCount++;
    if (typeof document !== "undefined" && document.hidden) return;
    const probeSilent = WebAudioWaveform._frameCount % 6 === 0;
    for (const wf of WebAudioWaveform._active) {
      if (!wf.isConnected || !wf._inViewport || wf.closest?.("[hidden]")) continue;
      if (wf._silentFrames >= 30 && !probeSilent) continue;
      wf._draw();
    }
  }

  constructor() {
    super();
    this._analyser = null;
    this._data = null;     // time-domain buffer
    this._freqData = null; // frequency buffer
    this._canvas = null;
    this._ctx2d = null;
    this._color = "#00ff00";
    this._colorRGB = [0, 255, 0]; // parsed RGB for spectrogram pixel fills
    this._ro = null;
    this._mode = WebAudioWaveform.DEFAULT_MODE;
    this._inViewport = true;
    this._silentFrames = 0;
    this._idleDrawn = false;
    this._floatData = null;
    this._memo = {}; // scrolling history (scope-views/rolling-wave.js)
    this._master = null;
    this._storageKey = null;
  }

  get _raf() {
    return WebAudioWaveform._active.has(this) ? WebAudioWaveform._sharedRaf : null;
  }

  connectedCallback() {
    WebAudioWaveform._injectCSS();
    // Reconnect-safe (the element may be moved, e.g. transport → right column):
    // reuse the canvas and resume drawing if already initialized.
    if (!this._canvas) {
      this._canvas = document.createElement("canvas");
      this.appendChild(this._canvas);
    }
    if (!this._fixed) {
      this._ro = new ResizeObserver(() => this._onResize());
      this._ro.observe(this);
    }
    this._inViewport = true;
    this._silentFrames = 0;
    this._idleDrawn = false;
    WebAudioWaveform._getObserver()?.observe(this);
    this.addEventListener("click", this._onClick);
    if (this._analyser) this._startLoop();
  }

  disconnectedCallback() {
    this._ro?.disconnect();
    WebAudioWaveform._getObserver()?.unobserve(this);
    WebAudioWaveform._unregister(this);
    this.removeEventListener("click", this._onClick);
  }

  _onResize() {
    if (!this._canvas) return;
    this._fitCanvas();
    this._silentFrames = 0;
    this._idleDrawn = false;
  }

  /** Match the canvas to the element. History draws sharp on dense screens; the other modes use CSS pixels. */
  _fitCanvas() {
    if (!this._canvas || this._fixed) return;
    this._dpr = this._mode === "history" ? Math.min(2, globalThis.devicePixelRatio || 1) : 1;
    this._canvas.width = Math.round(this.clientWidth * this._dpr);
    this._canvas.height = Math.round(this.clientHeight * this._dpr);
  }

  /** In click order. */
  static MODES = ["history", "bars", "waveform", "spectrogram"];
  static DEFAULT_MODE = "history";

  static barCountForWidth(w) {
    return Number(w) >= 260 ? 64 : 32;
  }

  _onClick = () => {
    const modes = WebAudioWaveform.MODES;
    this.mode = modes[(modes.indexOf(this._mode) + 1) % modes.length];
    if (this._storageKey) {
      try {
        localStorage.setItem(this._storageKey, this._mode);
      } catch {}
    }
  };

  /** @param {"bars"|"waveform"|"history"|"spectrogram"} m */
  set mode(m) {
    if (m === this._mode) return;
    this._mode = m;
    this._silentFrames = 0;
    this._idleDrawn = false;
    if (this._master) this.title = "";
    if (this._analyser) this._allocBuffers();
    this._fitCanvas();
    // Clear canvas to avoid stale visuals
    if (this._ctx2d && this._canvas) {
      this._ctx2d.clearRect(0, 0, this._canvas.width, this._canvas.height);
    }
  }

  get mode() {
    return this._mode;
  }

  /**
   * @param {AnalyserNode} analyserNode
   * @param {string} [color="#00ff00"]
   * @param {object} [options]
   * @param {"history"|"bars"|"waveform"|"spectrogram"} [options.mode="history"]
   * @param {boolean} [options.fixed]   Fix canvas at a small resolution; CSS controls display size.
   *   When true the ResizeObserver is disconnected so canvas pixel dimensions never change.
   *   Keeps per-frame drawing work constant regardless of how CSS stretches the element.
   * @param {string}  [options.storageKey]  Remember the clicked mode in localStorage under this key.
   * @param {{ reduction?: () => number }} [options.master]  This is the master output: "history" shows
   *   it against the 0 dBFS ceiling. `reduction` = the limiter's current gain reduction in dB (≤ 0).
   * @param {number}  [options.fixedWidth=128]
   * @param {number}  [options.fixedHeight=36]
   */
  init(analyserNode, color = "#00ff00", options = {}) {
    this._analyser = analyserNode;
    this._color = color;
    this._colorRGB = WebAudioWaveform._parseColor(color);
    this._mode = options.mode ?? WebAudioWaveform.DEFAULT_MODE;
    this._master = options.master ?? null;
    this._storageKey = options.storageKey ?? null;
    if (this._storageKey) {
      try {
        const saved = localStorage.getItem(this._storageKey);
        if (WebAudioWaveform.MODES.includes(saved)) this._mode = saved;
      } catch {}
    }

    this._fixed = !!options.fixed;
    if (options.fixed && this._canvas) {
      this._dpr = 1;
      this._ro?.disconnect();
      this._canvas.width  = options.fixedWidth  ?? 128;
      this._canvas.height = options.fixedHeight ?? 36;
    }

    this._allocBuffers();
    this._fitCanvas();
    this._startLoop();
  }

  _allocBuffers() {
    const an = this._analyser;
    an.fftSize = fftSizeFor(this._mode);
    this._data = new Uint8Array(an.frequencyBinCount);
    this._freqData = new Uint8Array(an.frequencyBinCount);
    this._floatData = this._mode === "history" ? new Float32Array(an.fftSize) : null;
    this._memo = {};
  }

  _startLoop() {
    this._silentFrames = 0;
    this._idleDrawn = false;
    WebAudioWaveform._register(this);
    this._draw();
  }

  _draw() {
    if (this._mode === "spectrogram") this._drawSpectrogram();
    else if (this._mode === "bars") this._drawBars();
    else if (this._mode === "history") this._drawHistory();
    else this._drawWaveform();
  }

  _drawWaveform() {
    if (!this._analyser || !this._canvas) return;
    const w = this._canvas.width;
    const h = this._canvas.height;
    if (w === 0 || h === 0) return;

    this._analyser.getByteTimeDomainData(this._data);
    const len = this._data.length;
    let maxDev = 0;
    for (let i = 0; i < len; i++) {
      const d = Math.abs(this._data[i] - 128);
      if (d > maxDev) maxDev = d;
    }
    if (maxDev <= 1) {
      this._silentFrames++;
      if (this._idleDrawn) return;
      this._idleDrawn = true;
    } else {
      this._silentFrames = 0;
      this._idleDrawn = false;
    }

    const ctx = this._ctx2d ?? (this._ctx2d = this._canvas.getContext("2d"));
    ctx.clearRect(0, 0, w, h);
    ctx.beginPath();
    ctx.strokeStyle = this._color;
    ctx.lineWidth = 1.5;

    for (let i = 0; i < len; i++) {
      const x = (i / (len - 1)) * w;
      // positive audio = up on screen (oscilloscope convention)
      const y = h * 0.5 - (this._data[i] / 128 - 1) * (h * 0.45);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  /**
   * Scrolling waveform. Reads the analyser only when a new column is due (a
   * 130 px strip needs ~20 reads a second, not 60) and redraws only then.
   */
  _drawHistory() {
    const an = this._analyser;
    if (!an?.getFloatTimeDomainData || !this._canvas) return;
    const dpr = this._dpr || 1;
    const w = this._canvas.width / dpr;
    const h = this._canvas.height / dpr;
    if (w < 1 || h < 1) return;
    const at = { now: an.context?.currentTime ?? 0, sampleRate: an.context?.sampleRate ?? 48000, cols: Math.floor(w), windowS: HISTORY_S };
    const memo = this._memo;
    const buf = this._floatData;
    if (!rollDue(memo, buf.length, at)) return;
    an.getFloatTimeDomainData(buf);
    if (memo.roll) memo.roll.mark = this._master?.reduction?.() ?? 0;
    const before = memo.roll?.count;
    const roll = advanceRoll(memo, buf, at);
    if (roll.count === before) return;

    // Idle only once the last sound has scrolled out of view.
    const peak = roll.peak();
    if (peak < 1e-4) {
      this._silentFrames++;
      if (this._idleDrawn) return;
      this._idleDrawn = true;
    } else {
      this._silentFrames = 0;
      this._idleDrawn = false;
    }

    const g = this._ctx2d ?? (this._ctx2d = this._canvas.getContext("2d"));
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (!this._master) {
      drawRoll(g, roll, h, h / 2 / TRACK_FULL_SCALE, this._color);
    } else {
      const full = h / 2 - 1; // 0 dBFS sits 1px inside the edges
      g.fillStyle = "rgba(255,255,255,0.28)";
      g.fillRect(0, 0, w, 1);
      g.fillRect(0, h - 1, w, 1);
      drawRoll(g, roll, h, full, this._color, { master: true });
      this._drawLevel(g, roll, w, h);
    }
    g.setTransform(1, 0, 0, 1, 0, 0); // the other modes draw in canvas pixels
  }

  /** Average level of the last few seconds, colored by whether it's quiet, healthy or hot. */
  _drawLevel(g, roll, w, h) {
    const db = recentLevelDb(roll, 3 / HISTORY_S);
    if (db == null) {
      if (this.title) this.title = "";
      return;
    }
    const verdict = levelVerdict(db);
    const text = String(Math.round(db)).replace("-", "\u2212");
    g.font = "600 10px ui-monospace, monospace";
    g.textAlign = "right";
    g.textBaseline = "middle";
    const tw = g.measureText?.(text)?.width ?? text.length * 6;
    g.fillStyle = "rgba(0,0,0,0.65)";
    g.fillRect(w - tw - 5, h / 2 - 6, tw + 5, 12);
    g.fillStyle = LEVEL_COLORS[verdict];
    g.fillText(text, w - 2, h / 2 + 0.5);
    const title = `Master average ${text} dB (last 3 s): ${LEVEL_TEXT[verdict]}. The edges are the 0 dB ceiling; amber / red = the limiter is pulling peaks down (or clipping, if it's off).`;
    if (title !== this.title) this.title = title;
  }

  _drawSpectrogram() {
    if (!this._analyser || !this._canvas) return;
    const w = this._canvas.width;
    const h = this._canvas.height;
    if (w === 0 || h === 0) return;

    this._analyser.getByteFrequencyData(this._freqData);
    const len = this._freqData.length;
    let maxBin = 0;
    for (let i = 0; i < len; i++) {
      if (this._freqData[i] > maxBin) maxBin = this._freqData[i];
    }
    if (maxBin === 0) {
      this._silentFrames++;
      if (this._silentFrames > w) return;
    } else {
      this._silentFrames = 0;
      this._idleDrawn = false;
    }

    const ctx = this._ctx2d ?? (this._ctx2d = this._canvas.getContext("2d"));

    // Scroll existing content 1px to the left
    const existing = ctx.getImageData(1, 0, w - 1, h);
    ctx.putImageData(existing, 0, 0);

    // Draw new frequency column on the right edge
    const [r, g, b] = this._colorRGB;
    const col = ctx.createImageData(1, h);
    const pixels = col.data;

    for (let y = 0; y < h; y++) {
      // Map canvas row to frequency bin (bottom = low, top = high)
      const binIndex = Math.floor(((h - 1 - y) / (h - 1)) * (len - 1));
      const intensity = this._freqData[binIndex] / 255;
      const idx = y * 4;
      pixels[idx] = Math.round(r * intensity);
      pixels[idx + 1] = Math.round(g * intensity);
      pixels[idx + 2] = Math.round(b * intensity);
      pixels[idx + 3] = 255;
    }

    ctx.putImageData(col, w - 1, 0);
  }

  _drawBars() {
    if (!this._analyser || !this._canvas) return;
    const w = this._canvas.width;
    const h = this._canvas.height;
    if (w === 0 || h === 0) return;

    this._analyser.getByteFrequencyData(this._freqData);
    const len = this._freqData.length;
    let maxBin = 0;
    for (let i = 0; i < len; i++) {
      if (this._freqData[i] > maxBin) maxBin = this._freqData[i];
    }
    if (maxBin === 0) {
      this._silentFrames++;
      if (this._idleDrawn) return;
      this._idleDrawn = true;
      const ctx = this._ctx2d ?? (this._ctx2d = this._canvas.getContext("2d"));
      ctx.clearRect(0, 0, w, h);
      return;
    }
    this._silentFrames = 0;
    this._idleDrawn = false;

    const ctx = this._ctx2d ?? (this._ctx2d = this._canvas.getContext("2d"));
    ctx.clearRect(0, 0, w, h);

    // Fixed 32 or 64 frequency bins fitted flush edge-to-edge across the canvas
    const numBars = WebAudioWaveform.barCountForWidth(w);
    const slotW = w / numBars;
    const [r, g, b] = this._colorRGB;
    const useLog = len >= numBars * 2;
    const maxLogBin = Math.max(2, Math.floor(len * 0.65));

    for (let i = 0; i < numBars; i++) {
      let binStart;
      let binEnd;
      if (useLog) {
        binStart = Math.min(len - 1, Math.floor(Math.pow(maxLogBin + 1, i / numBars)) - 1);
        binEnd = Math.max(binStart + 1, Math.min(len, Math.floor(Math.pow(maxLogBin + 1, (i + 1) / numBars)) - 1));
      } else {
        binStart = Math.floor((i / numBars) * len);
        binEnd = Math.max(binStart + 1, Math.floor(((i + 1) / numBars) * len));
      }
      let sum = 0;
      const count = Math.max(1, binEnd - binStart);
      for (let j = binStart; j < binEnd; j++) sum += this._freqData[j];
      const intensity = sum / count / 255;

      const barH = intensity * h;
      const x0 = Math.round(i * slotW);
      const x1 = Math.round((i + 1) * slotW);
      const barWidth = Math.max(1, x1 - x0);
      // Brighter bars at higher intensity
      const bright = 0.3 + intensity * 0.7;
      ctx.fillStyle = `rgb(${Math.round(r * bright)},${Math.round(g * bright)},${Math.round(b * bright)})`;
      ctx.fillRect(x0, h - barH, barWidth, barH);
    }
  }

  /**
   * Parse a CSS hex color string to [r, g, b].
   * @param {string} hex  e.g. "#0f0", "#00ff00", "#9090ff"
   * @returns {number[]}
   */
  static _parseColor(hex) {
    let c = hex.replace("#", "");
    if (c.length === 3) c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
    return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
  }

  static _injectCSS() {
    if (WebAudioWaveform.#cssInjected) return;
    WebAudioWaveform.#cssInjected = true;
    const s = document.createElement("style");
    s.textContent = `
      wam-waveform { display: block; cursor: pointer; min-width: 0; overflow: hidden; }
      wam-waveform canvas { display: block; width: 100%; height: 100%; }
    `;
    document.head.appendChild(s);
  }
}

customElements.define("wam-waveform", WebAudioWaveform);
