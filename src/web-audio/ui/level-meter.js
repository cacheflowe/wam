/**
 * <wam-level-meter> — compact vertical VU meter driven by an AnalyserNode.
 *
 * Usage:
 *   const meter = document.createElement("wam-level-meter");
 *   container.appendChild(meter);
 *   meter.setAnalyser(ctx.createAnalyser());
 *
 * All auto-running meters share ONE requestAnimationFrame loop. A meter is
 * skipped while the tab is hidden, while it's off screen or display:none
 * (IntersectionObserver), and, once it has drawn an empty bar, while its
 * input stays silent (re-probed every few frames). Manual meters (the mixer
 * drives them with draw()) aren't in the loop.
 */
export default class WebAudioLevelMeter extends HTMLElement {
  static #cssInjected = false;
  static _active = new Set();
  static _raf = null;
  static _frame = 0;
  static _io = null;

  static get activeCount() {
    return WebAudioLevelMeter._active.size;
  }

  static _observer() {
    if (!WebAudioLevelMeter._io && typeof IntersectionObserver === "function") {
      WebAudioLevelMeter._io = new IntersectionObserver((entries) => {
        for (const e of entries) e.target._inViewport = e.isIntersecting;
      });
    }
    return WebAudioLevelMeter._io;
  }

  static _tickAll() {
    WebAudioLevelMeter._frame++;
    if (typeof document !== "undefined" && document.hidden) return;
    const probe = WebAudioLevelMeter._frame % 6 === 0;
    for (const m of WebAudioLevelMeter._active) {
      if (!m._inViewport) continue;
      if (m._idle && !probe) continue;
      m._draw();
    }
  }

  constructor() {
    super();
    this._analyser = null;
    this._buffer = null;
    this._rafId = null;
    this._canvas = null;
    this._ctx2d = null;
    this._grad = null;
    this._gradHeight = 0;
    this._width = 10;
    this._height = 36;
    this._manual = false;
    this._paused = false;
    this._peak = 0;
    this._peakHold = 0;
    this._inViewport = true;
    this._idle = false; // silent and already drawn empty
  }

  connectedCallback() {
    WebAudioLevelMeter.#injectCSS();
    const attrW = parseInt(this.getAttribute("width") ?? "", 10);
    const attrH = parseInt(this.getAttribute("height") ?? "", 10);
    if (Number.isFinite(attrW) && attrW > 0) this._width = attrW;
    if (Number.isFinite(attrH) && attrH > 0) this._height = attrH;
    if (!this._canvas) {
      this._canvas = document.createElement("canvas");
      this._canvas.width = this._width;
      this._canvas.height = this._height;
      this._ctx2d = this._canvas.getContext("2d");
      this.appendChild(this._canvas);
    }
    if (this._analyser && !this._manual && !this._paused) this._start();
  }

  disconnectedCallback() {
    this._stop();
  }

  setSize(width, height) {
    if (Number.isFinite(width) && width > 0) this._width = width;
    if (Number.isFinite(height) && height > 0) this._height = height;
    if (this._canvas) {
      this._canvas.width = this._width;
      this._canvas.height = this._height;
    }
    this._grad = null;
    this._gradHeight = 0;
  }

  setAnalyser(analyser, { manual = false } = {}) {
    this._analyser = analyser;
    this._buffer = analyser ? new Float32Array(analyser.fftSize) : null;
    this._manual = !!manual;
    if (!analyser || this._manual || this._paused) {
      this._stop();
    } else if (this.isConnected) {
      this._start();
    }
  }

  setPaused(paused) {
    this._paused = !!paused;
    if (this._paused) {
      this._stop();
    } else if (!this._manual && this.isConnected && this._analyser) {
      this._start();
    }
  }

  draw() {
    this._draw();
  }

  _start() {
    if (this._manual || this._paused) return;
    const C = WebAudioLevelMeter;
    if (C._active.has(this)) return;
    C._active.add(this);
    this._rafId = true; // legacy flag: "running"
    this._inViewport = true;
    this._idle = false;
    C._observer()?.observe(this);
    if (C._raf == null && typeof requestAnimationFrame === "function") {
      const tick = () => {
        if (C._active.size === 0) {
          C._raf = null;
          return;
        }
        C._raf = requestAnimationFrame(tick);
        C._tickAll();
      };
      C._raf = requestAnimationFrame(tick);
    }
    this._draw();
  }

  _stop() {
    const C = WebAudioLevelMeter;
    C._active.delete(this);
    C._io?.unobserve(this);
    this._rafId = null;
    if (C._active.size === 0 && C._raf != null) {
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(C._raf);
      C._raf = null;
    }
  }

  _draw() {
    if (!this._analyser || !this._canvas) return;
    this._analyser.getFloatTimeDomainData(this._buffer);

    let sum = 0;
    for (let i = 0; i < this._buffer.length; i++) sum += this._buffer[i] ** 2;
    const rms = Math.sqrt(sum / this._buffer.length);
    const level = Math.min(1, rms * 3.5);
    // Silent with the peak marker gone: the canvas already shows an empty bar.
    if (level < 1e-4 && this._peak <= 0.01) {
      if (this._idle) return;
      this._idle = true;
    } else {
      this._idle = false;
    }

    if (level > this._peak) {
      this._peak = level;
      this._peakHold = 50;
    } else if (this._peakHold > 0) {
      this._peakHold--;
    } else {
      this._peak = Math.max(0, this._peak - 0.008);
    }

    const ctx = this._ctx2d ?? (this._ctx2d = this._canvas.getContext("2d"));
    if (!ctx) return;
    const w = this._canvas.width;
    const h = this._canvas.height;

    ctx.fillStyle = "#0a0a0a";
    ctx.fillRect(0, 0, w, h);

    const barH = Math.round(level * h);
    if (barH > 0) {
      if (!this._grad || this._gradHeight !== h) {
        const grad = typeof ctx.createLinearGradient === "function" ? ctx.createLinearGradient(0, h, 0, 0) : null;
        if (grad && typeof grad.addColorStop === "function") {
          grad.addColorStop(0, "#0f0");
          grad.addColorStop(0.65, "#cf0");
          grad.addColorStop(0.85, "#f80");
          grad.addColorStop(1, "#f00");
          this._grad = grad;
        } else {
          this._grad = "#0f0";
        }
        this._gradHeight = h;
      }
      ctx.fillStyle = this._grad;
      ctx.fillRect(0, h - barH, w, barH);
    }

    if (this._peak > 0.01) {
      const py = Math.max(0, Math.round((1 - this._peak) * h));
      ctx.fillStyle = this._peak > 0.88 ? "#f44" : "#aaa";
      ctx.fillRect(0, py, w, 2);
    }
  }

  static #injectCSS() {
    if (WebAudioLevelMeter.#cssInjected) return;
    WebAudioLevelMeter.#cssInjected = true;
    const s = document.createElement("style");
    s.textContent = `
      wam-level-meter {
        display: flex;
        align-items: stretch;
        flex-shrink: 0;
      }
      wam-level-meter canvas {
        display: block;
        border-radius: 2px;
      }
    `;
    document.head.appendChild(s);
  }
}

customElements.define("wam-level-meter", WebAudioLevelMeter);
