/**
 * <wam-instrument-scope> — a visualization band for one instrument panel:
 * what the sound is doing and why. Views (scope-views/views.js):
 *   Scope  — the wave, held still by locking to the played note
 *   Filter — live spectrum + the filter's response curve
 *   Env    — the envelope from the current settings, a dot per heard note
 *
 * Usage (WebAudioControlsBase mounts it when the Controls class sets
 * `static SCOPE = true`):
 *   const scope = document.createElement("wam-instrument-scope");
 *   panel.prepend(scope);
 *   scope.bind(controls);   // reads controls._instrument / _ctx / _channel / _color
 *
 * Audio comes from a dry tap (`channel.input`, before the FX), made only while
 * the band is open. Notes come from the panel's NOTE_OUT events. It draws on
 * the shared frame loop only while open, connected, laid out and on screen.
 * Open / closed and the chosen view are remembered per device (localStorage).
 */
import { Events } from "../global/events.js";
import { addFrameClient } from "./frame-loop.js";
import { SCOPE_VIEWS } from "./scope-views/views.js";

export const SCOPE_STORAGE_KEY = "wam_instrument_scope";
const FFT_SIZE = 4096;
const NOTE_MEMORY = 16;
const MAX_DPR = 2;

function loadPrefs() {
  try {
    const p = JSON.parse(globalThis.localStorage?.getItem?.(SCOPE_STORAGE_KEY) ?? "null");
    if (p && typeof p === "object") return { open: p.open !== false, view: String(p.view ?? "scope") };
  } catch {}
  return { open: true, view: "scope" };
}

function savePrefs(prefs) {
  try {
    globalThis.localStorage?.setItem?.(SCOPE_STORAGE_KEY, JSON.stringify(prefs));
  } catch {}
}

const CSS = /* css */ `
  wam-instrument-scope {
    display: block; margin: 6px 8px 0; box-sizing: border-box;
    border: 1px solid var(--wam-border-section, #2a2a2a);
    border-radius: var(--wam-radius-section, 5px);
    background: var(--wam-bg-section, rgba(255, 255, 255, 0.02));
  }
  .wam-section-top[data-hide-ctrl] > wam-instrument-scope { display: none; }
  wam-instrument-scope .wam-scope-head {
    display: flex; align-items: center; gap: 6px; padding: 3px 6px;
  }
  wam-instrument-scope .wam-scope-title {
    font-size: 0.68rem; letter-spacing: 0.05em; text-transform: uppercase;
    color: var(--wam-text-muted, rgba(255, 255, 255, 0.5)); flex: 1 1 auto;
  }
  wam-instrument-scope .wam-scope-chips { display: inline-flex; }
  wam-instrument-scope .wam-scope-chips button,
  wam-instrument-scope .wam-scope-toggle {
    all: unset; box-sizing: border-box; cursor: pointer; touch-action: manipulation;
    height: var(--wam-btn-h-xs, 20px); padding: 0 7px; font-size: 0.66rem; line-height: 18px;
    border: 1px solid var(--wam-border-ctrl, #333); color: var(--wam-text-pill, #7c8499);
    background: var(--wam-bg-pill, #14161e);
  }
  wam-instrument-scope .wam-scope-chips button + button { margin-left: -1px; }
  wam-instrument-scope .wam-scope-chips button:first-child { border-radius: var(--wam-radius-ctrl, 4px) 0 0 var(--wam-radius-ctrl, 4px); }
  wam-instrument-scope .wam-scope-chips button:last-child { border-radius: 0 var(--wam-radius-ctrl, 4px) var(--wam-radius-ctrl, 4px) 0; }
  wam-instrument-scope .wam-scope-chips button[data-active] {
    color: var(--slider-accent, var(--wam-accent-default, #0f0));
    border-color: var(--slider-accent, var(--wam-accent-default, #0f0));
    position: relative; z-index: 1;
  }
  wam-instrument-scope .wam-scope-toggle { border-radius: var(--wam-radius-ctrl, 4px); }
  wam-instrument-scope[data-closed] .wam-scope-chips { display: none; }
  wam-instrument-scope canvas { display: block; width: 100%; height: 96px; }
  wam-instrument-scope[data-closed] canvas { display: none; }
  @media (max-width: 600px) { wam-instrument-scope canvas { height: 72px; } }
`;

export default class WebAudioInstrumentScope extends HTMLElement {
  static #cssInjected = false;

  static _injectCSS() {
    if (WebAudioInstrumentScope.#cssInjected || typeof document === "undefined") return;
    WebAudioInstrumentScope.#cssInjected = true;
    const style = document.createElement("style");
    style.id = "wam-instrument-scope-css";
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  static _io = null;
  static _observer() {
    if (!WebAudioInstrumentScope._io && typeof IntersectionObserver === "function") {
      WebAudioInstrumentScope._io = new IntersectionObserver((entries) => {
        for (const e of entries) e.target._inViewport = e.isIntersecting;
      });
    }
    return WebAudioInstrumentScope._io;
  }

  constructor() {
    super();
    this._ctrl = null;
    this._dry = null;
    this._time = null;
    this._freq = null;
    this._notes = [];
    this._memo = {};
    this._stopFrames = null;
    this._inViewport = true;
    this._built = false;
    const prefs = loadPrefs();
    this._open = prefs.open;
    this._viewId = prefs.view;
  }

  connectedCallback() {
    WebAudioInstrumentScope._injectCSS();
    if (!this._built) this._build();
    WebAudioInstrumentScope._observer()?.observe(this);
    this._sync();
  }

  disconnectedCallback() {
    WebAudioInstrumentScope._observer()?.unobserve(this);
    this._ro?.disconnect();
    this._ro = null;
    this._stop();
    this._releaseTap();
  }

  /** Attach to a bound Controls panel. */
  bind(ctrl) {
    if (this._ctrl === ctrl) return;
    this._ctrl?.removeEventListener(Events.NOTE_OUT, this._onNote);
    this._releaseTap();
    this._ctrl = ctrl;
    this._notes = [];
    this._memo = {};
    ctrl?.addEventListener(Events.NOTE_OUT, this._onNote);
    if (this._built) this._renderChips();
    this._sync();
  }

  get views() {
    return SCOPE_VIEWS.filter((v) => this._ctrl?._instrument && v.applies(this._source));
  }

  get view() {
    const vs = this.views;
    return vs.find((v) => v.id === this._viewId) ?? vs[0] ?? null;
  }

  set view(id) {
    this._viewId = id;
    savePrefs({ open: this._open, view: id });
    this._renderChips();
  }

  get open() {
    return this._open;
  }

  set open(on) {
    this._open = !!on;
    savePrefs({ open: this._open, view: this._viewId });
    this._sync();
  }

  /** True while registered on the frame loop (tests / perf). */
  get running() {
    return this._stopFrames != null;
  }

  // ---- internals ----

  _onNote = (e) => {
    const n = e.detail;
    if (!n) return;
    this._notes.push(n);
    if (this._notes.length > NOTE_MEMORY) this._notes.shift();
  };

  _build() {
    this._built = true;
    const head = document.createElement("div");
    head.className = "wam-scope-head";
    const title = document.createElement("span");
    title.className = "wam-scope-title";
    title.textContent = "Scope";
    this._chips = document.createElement("span");
    this._chips.className = "wam-scope-chips";
    this._toggle = document.createElement("button");
    this._toggle.type = "button";
    this._toggle.className = "wam-scope-toggle";
    this._toggle.addEventListener("click", () => (this.open = !this.open));
    head.append(title, this._chips, this._toggle);
    this._canvas = document.createElement("canvas");
    this.append(head, this._canvas);
    this._renderChips();
  }

  _renderChips() {
    if (!this._chips) return;
    const current = this.view;
    this._chips.replaceChildren(
      ...this.views.map((v) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = v.label;
        b.title = v.title;
        b.dataset.scopeView = v.id;
        b.toggleAttribute("data-active", v === current);
        b.addEventListener("click", () => (this.view = v.id));
        return b;
      }),
    );
  }

  _sync() {
    if (!this._built) return;
    this.toggleAttribute("data-closed", !this._open);
    this._toggle.textContent = this._open ? "▾" : "▸";
    this._toggle.title = this._open ? "Hide the scope" : "Show the scope";
    if (this._open && this.isConnected && this._ctrl?._instrument) this._start();
    else {
      this._stop();
      this._releaseTap();
    }
  }

  _start() {
    if (this._stopFrames) return;
    if (!this._ro && typeof ResizeObserver === "function") {
      this._ro = new ResizeObserver(() => this._fit());
      this._ro.observe(this._canvas);
    }
    this._fit();
    this._stopFrames = addFrameClient(this._frame);
  }

  _stop() {
    this._stopFrames?.();
    this._stopFrames = null;
  }

  /** Dry (pre-FX) analyser on the channel input, made on first use. */
  _tap() {
    if (this._dry) return this._dry;
    const ctx = this._ctrl?._ctx;
    const input = this._ctrl?._channel?.input;
    if (!ctx || !input) return null;
    const an = ctx.createAnalyser();
    an.fftSize = FFT_SIZE;
    an.smoothingTimeConstant = 0.75;
    input.connect(an);
    this._dry = an;
    this._time = new Float32Array(an.fftSize);
    this._freq = new Float32Array(an.frequencyBinCount || an.fftSize / 2);
    return an;
  }

  _releaseTap() {
    if (!this._dry) return;
    try {
      this._ctrl?._channel?.input?.disconnect(this._dry);
    } catch {}
    this._dry = null;
  }

  _fit() {
    const c = this._canvas;
    if (!c) return;
    const dpr = Math.min(MAX_DPR, globalThis.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(c.clientWidth * dpr));
    const h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    this._dpr = dpr;
  }

  /** What views read. Getters so each frame pulls only what its view uses. */
  get _source() {
    const self = this;
    const ctrl = this._ctrl;
    const ctx = ctrl?._ctx;
    return {
      instrument: ctrl?._instrument ?? null,
      ctx,
      color: ctrl?._color || "#0f0",
      fftSize: FFT_SIZE,
      notes: self._notes,
      /** Per-scope scratch space views may keep between frames (e.g. the last non-silent wave). */
      memo: self._memo,
      get lastNote() {
        return self._notes[self._notes.length - 1] ?? null;
      },
      /** AudioContext time the listener hears now (scheduled time minus output latency). */
      now: () => (ctx?.currentTime ?? 0) - (ctx?.outputLatency || ctx?.baseLatency || 0),
      timeData: () => {
        const an = self._tap();
        if (!an?.getFloatTimeDomainData) return null;
        an.getFloatTimeDomainData(self._time);
        return self._time;
      },
      freqData: () => {
        const an = self._tap();
        if (!an?.getFloatFrequencyData) return null;
        an.getFloatFrequencyData(self._freq);
        return self._freq;
      },
    };
  }

  _visible() {
    return this.isConnected && this._open && this._inViewport && this._canvas?.offsetParent !== null && !this.closest("[hidden]");
  }

  _frame = () => {
    if (!this._visible()) return;
    const view = this.view;
    const c = this._canvas;
    const g = c?.getContext?.("2d");
    if (!view || !g) return;
    const dpr = this._dpr || 1;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, c.width / dpr, c.height / dpr);
    view.draw(g, this._source, c.width / dpr, c.height / dpr);
  };
}

if (!customElements.get("wam-instrument-scope")) customElements.define("wam-instrument-scope", WebAudioInstrumentScope);
