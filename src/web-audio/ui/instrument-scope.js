/**
 * <wam-instrument-scope> — a visualization band for one instrument panel:
 * what the sound is doing and why. Views (scope-views/views.js):
 *   Scope  — the wave, held still by locking to the played note
 *   Wave   — a scrolling waveform, like looking at the sample
 *   Filter — live spectrum + the filter's response curve
 *   Env    — the envelope from the current settings, a dot per heard note
 *
 * Usage (WebAudioControlsBase mounts it when the Controls class sets
 * `static SCOPE`, true by default on WebAudioControlsBase):
 *   const scope = document.createElement("wam-instrument-scope");
 *   panel.prepend(scope);
 *   scope.bind(controls);   // reads controls._instrument / _ctx / _channel / _color
 *
 * Audio comes from a tap made only while the band is open: **Post** (default) after
 * the FX chain and before the fader (`channel.preFader`, what you hear at any
 * volume), or **Pre** on the dry instrument (`channel.input`). Notes come from the panel's NOTE_OUT events. It draws on
 * the shared frame loop only while open, connected, laid out and on screen.
 * Open / closed is the panel's Scope toggle (saved per track with the song, like
 * Ctrl / FX / Seq); closed hides the band. The chosen view is remembered per device
 * (localStorage).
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
    if (p && typeof p === "object") return { view: String(p.view ?? "scope"), tap: p.tap === "pre" ? "pre" : "post" };
  } catch {}
  return { view: "scope", tap: "post" };
}

function savePrefs(prefs) {
  try {
    globalThis.localStorage?.setItem?.(SCOPE_STORAGE_KEY, JSON.stringify(prefs));
  } catch {}
}

const CSS = /* css */ `
  wam-instrument-scope {
    display: block; margin: 8px 8px 0; box-sizing: border-box;
    border: 1px solid var(--wam-border-section, #2a2a2a);
    border-radius: var(--wam-radius-section, 5px);
    background: var(--wam-bg-section, rgba(255, 255, 255, 0.02));
  }
  wam-instrument-scope[data-closed] { display: none; }
  wam-instrument-scope .wam-scope-head {
    display: flex; align-items: center; gap: 6px; padding: 3px 6px;
  }
  wam-instrument-scope .wam-scope-title {
    font-size: 0.68rem; letter-spacing: 0.05em; text-transform: uppercase;
    color: var(--wam-text-muted, rgba(255, 255, 255, 0.5)); flex: 1 1 auto;
  }
  wam-instrument-scope .wam-scope-chips { display: inline-flex; }
  wam-instrument-scope .wam-scope-tap { margin-left: 4px; }
  wam-instrument-scope .wam-scope-chips button {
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
  wam-instrument-scope canvas { display: block; width: 100%; height: 96px; }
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
    this._an = null; // the analyser on the tapped node
    this._tapNode = null;
    this._time = null;
    this._freq = null;
    this._notes = [];
    this._memo = {};
    this._stopFrames = null;
    this._inViewport = true;
    this._built = false;
    const prefs = loadPrefs();
    this._open = true; // panels drive this through their Scope toggle (saved per track)
    this._viewId = prefs.view;
    this._tapPoint = prefs.tap;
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
    // A Controls class can name the views that make sense for it (static SCOPE_VIEWS = ["scope", "wave"]).
    const allow = this._ctrl?.constructor?.SCOPE_VIEWS;
    return SCOPE_VIEWS.filter((v) => this._ctrl?._instrument && (!allow || allow.includes(v.id)) && v.applies(this._source));
  }

  get view() {
    const vs = this.views;
    return vs.find((v) => v.id === this._viewId) ?? vs[0] ?? null;
  }

  set view(id) {
    this._viewId = id;
    savePrefs({ view: id, tap: this._tapPoint });
    this._renderChips();
  }

  /** Where the audio views listen: "post" (after FX, before the fader) or "pre" (dry). */
  get tap() {
    return this._tapPoint;
  }

  set tap(point) {
    this._tapPoint = point === "pre" ? "pre" : "post";
    savePrefs({ view: this._viewId, tap: this._tapPoint });
    this._releaseTap(); // re-tapped on the next frame
    this._memo = {};
    this._renderChips();
  }

  get open() {
    return this._open;
  }

  set open(on) {
    this._open = !!on;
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
    this._tapChips = document.createElement("span");
    this._tapChips.className = "wam-scope-chips wam-scope-tap";
    head.append(title, this._chips, this._tapChips);
    this._canvas = document.createElement("canvas");
    this.append(head, this._canvas);
    this._renderChips();
  }

  _renderChips() {
    if (!this._chips) return;
    this._tapChips.replaceChildren(
      ...[
        ["pre", "Pre", "Dry instrument, before the FX"],
        ["post", "Post", "After the FX, before the volume fader (what you hear)"],
      ].map(([id, label, title]) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.title = title;
        b.dataset.scopeTap = id;
        b.toggleAttribute("data-active", id === this._tapPoint);
        b.addEventListener("click", () => (this.tap = id));
        return b;
      }),
    );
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

  /** Analyser on the tap point (post-FX pre-fader, or the dry channel input), made on first use. */
  _tap() {
    if (this._an) return this._an;
    const ctx = this._ctrl?._ctx;
    const ch = this._ctrl?._channel;
    const node = this._tapPoint === "pre" ? ch?.input : (ch?.preFader ?? ch?.input);
    if (!ctx || !node) return null;
    const an = ctx.createAnalyser();
    an.fftSize = FFT_SIZE;
    an.smoothingTimeConstant = 0.75;
    node.connect(an);
    ch.hold?.(); // a muted track keeps drawing while its scope is open
    this._held = ch;
    this._an = an;
    this._tapNode = node;
    this._time = new Float32Array(an.fftSize);
    this._freq = new Float32Array(an.frequencyBinCount || an.fftSize / 2);
    return an;
  }

  _releaseTap() {
    if (!this._an) return;
    try {
      this._tapNode?.disconnect(this._an);
    } catch {}
    this._held?.release?.();
    this._held = null;
    this._an = null;
    this._tapNode = null;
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
      tap: self._tapPoint,
      /** The track volume to apply to the tapped audio (1 for the dry signal). Ignores mute, so a muted track still shows. */
      level: self._tapPoint === "pre" ? 1 : (ctrl?._channel?.volume ?? 1),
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
