/**
 * <wam-video-surface> — draws a Video Slicer's picture on a canvas.
 *
 * Owns no video state: bind it to an instrument with `surface.bind(videoSlicer)`
 * and it draws `instrument.currentFrame()` on the shared frame loop while it's
 * connected and on screen. So it can be moved anywhere in the DOM (re-parent
 * it; it keeps its binding) and several surfaces can show one instrument.
 *
 *   const surface = document.createElement("wam-video-surface");
 *   surface.bind(videoSlicer);
 *   panel.append(surface);
 *
 * The element takes the clip's aspect ratio; size it with CSS width.
 * Plan: docs/exec-plans/active/video-slicer.md
 */
import { addFrameClient } from "./frame-loop.js";

let cssInjected = false;
function injectCSS() {
  if (cssInjected || typeof document === "undefined") return;
  cssInjected = true;
  const style = document.createElement("style");
  style.id = "wam-video-surface-css";
  style.textContent = /* css */ `
    wam-video-surface {
      position: relative;
      display: block;
      width: 100%;
      aspect-ratio: 16 / 9;
      background: #000;
      border-radius: var(--wam-radius-ctrl, 4px);
      overflow: hidden;
    }
    wam-video-surface > canvas {
      display: block;
      width: 100%;
      height: 100%;
    }
    wam-video-surface > .wam-video-surface-msg {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0 1em;
      text-align: center;
      font-family: monospace;
      font-size: 0.7rem;
      color: #6b7280;
      pointer-events: none;
    }
    wam-video-surface > .wam-video-surface-bar {
      position: absolute;
      left: 0;
      bottom: 0;
      height: 3px;
      width: 100%;
      transform-origin: left;
      background: var(--slider-accent, #f6c);
      pointer-events: none;
    }
  `;
  document.head.appendChild(style);
}

export class WamVideoSurface extends HTMLElement {
  constructor() {
    super();
    this._instrument = null;
    this._canvas = null;
    this._msg = null;
    this._stop = null;
    this._lastImage = null;
    this._lastAlpha = 1;
    this._lastAspect = 0;
    this._visible = true;
    this._io = null;
    this._message = "";
    this._bar = null;
    this._progress = null;
  }

  connectedCallback() {
    injectCSS();
    if (!this._canvas) {
      this._canvas = document.createElement("canvas");
      this._msg = document.createElement("div");
      this._msg.className = "wam-video-surface-msg";
      this._bar = document.createElement("div");
      this._bar.className = "wam-video-surface-bar";
      this.append(this._canvas, this._msg, this._bar);
    }
    this._renderMessage();
    if (typeof IntersectionObserver === "function" && !this._io) {
      this._io = new IntersectionObserver((entries) => {
        this._visible = entries.some((e) => e.isIntersecting);
      });
      this._io.observe(this);
    }
    this._start();
  }

  disconnectedCallback() {
    this._stop?.();
    this._stop = null;
    this._io?.disconnect();
    this._io = null;
    this._lastImage = null;
    this._lastAlpha = 1;
  }

  /** Show an instrument's picture (anything with `currentFrame()`); null unbinds. */
  bind(instrument) {
    this._instrument = instrument ?? null;
    this._lastImage = null;
    this._lastAlpha = 1;
    this._renderMessage();
    if (this.isConnected) this._start();
    return this;
  }

  unbind() {
    return this.bind(null);
  }

  get instrument() {
    return this._instrument;
  }

  /** Text shown over the picture (loading, errors); "" clears it. */
  set message(text) {
    this._message = String(text ?? "");
    this._renderMessage();
  }
  get message() {
    return this._message;
  }

  /** Thin bar along the bottom (0..1) while something loads; null hides it. */
  set progress(value) {
    this._progress = value == null || !Number.isFinite(value) ? null : Math.min(1, Math.max(0, value));
    this._renderMessage();
  }
  get progress() {
    return this._progress;
  }

  _renderMessage() {
    if (!this._msg) return;
    const text = this._message || (this._instrument ? "" : "No video");
    this._msg.textContent = text;
    this._msg.hidden = !text;
    if (this._bar) {
      this._bar.hidden = this._progress == null;
      this._bar.style.transform = `scaleX(${this._progress ?? 0})`;
    }
  }

  _start() {
    if (this._stop || !this._instrument) return;
    this._stop = addFrameClient(() => this.draw());
  }

  /** Draw the current frame (called by the frame loop; public for tests). */
  draw() {
    if (!this._instrument) {
      this._stop?.();
      this._stop = null;
      return;
    }
    if (!this._visible || !this._canvas) return;
    const image = this._instrument.currentFrame?.() ?? null;
    const rawAlpha = typeof this._instrument.currentAlpha === "function" ? this._instrument.currentAlpha() : 1;
    const alpha = Math.round(Math.max(0, Math.min(1, rawAlpha)) * 255) / 255;
    if (image === this._lastImage && alpha === this._lastAlpha) return;
    this._lastImage = image;
    this._lastAlpha = alpha;
    const canvas = this._canvas;
    const g = canvas.getContext?.("2d");
    if (!g) return;
    if (!image || alpha <= 0) {
      g.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    const iw = image.width || 1;
    const ih = image.height || 1;
    if (canvas.width !== iw || canvas.height !== ih) {
      canvas.width = iw;
      canvas.height = ih;
    }
    const aspect = iw / ih;
    if (aspect !== this._lastAspect) {
      this._lastAspect = aspect;
      this.style.aspectRatio = `${iw} / ${ih}`;
    }
    if (alpha < 1) {
      g.clearRect(0, 0, iw, ih);
      g.globalAlpha = alpha;
      g.drawImage(image, 0, 0, iw, ih);
      g.globalAlpha = 1;
    } else {
      g.globalAlpha = 1;
      g.drawImage(image, 0, 0, iw, ih);
    }
  }
}

if (typeof customElements !== "undefined" && !customElements.get("wam-video-surface")) {
  customElements.define("wam-video-surface", WamVideoSurface);
}
