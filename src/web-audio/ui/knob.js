import { FINE_DRAG_FACTOR, clamp01, roundToStep, startRelativeDrag } from "./drag-control.js";
import { scaleToNormalized, scaleFromNormalized } from "../global/param-schema.js";
import { injectThemeCSS } from "./theme-css.js";
import { createDragSounds, playUiSound } from "./ui-sounds.js";
import { applyModified } from "./modified-state.js";

/**
 * <wam-knob> — compact rotary knob control for audio parameters.
 *
 * SVG-based, flat/minimal design. 270° arc from lower-left (135°) to
 * lower-right (405°). Drag vertically or horizontally to adjust — no
 * atan() center-point calculation, just linear delta mapping.
 *
 * API mirrors <wam-slider>:
 *   <wam-knob label="Cutoff" param="cutoff"
 *     min="50" max="10000" step="1" value="600"></wam-knob>
 *
 * Logarithmic scale:
 *   <wam-knob label="LPF" param="lpFreq"
 *     min="80" max="20000" step="1" scale="log" value="20000"></wam-knob>
 *
 * Events:
 *   knob-input  { param: string, value: number }  — bubbles, user-only
 */
export default class WebAudioKnob extends HTMLElement {
  static _svgTemplate = null;

  static _getSvgTemplate() {
    if (WebAudioKnob._svgTemplate) return WebAudioKnob._svgTemplate;
    const svgSize = 40;
    const cx = svgSize / 2;
    const cy = svgSize / 2;
    const r = 16;
    const strokeWidth = 3;

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${svgSize} ${svgSize}`);
    svg.setAttribute("class", "wam-knob-svg");

    const track = document.createElementNS("http://www.w3.org/2000/svg", "path");
    track.setAttribute("class", "wam-knob-track");
    track.setAttribute("d", WebAudioKnob.prototype._describeArc(cx, cy, r, WebAudioKnob.ARC_START, WebAudioKnob.ARC_END));
    track.setAttribute("fill", "none");
    track.setAttribute("stroke-width", strokeWidth);
    track.setAttribute("stroke-linecap", "round");
    svg.appendChild(track);

    const arc = document.createElementNS("http://www.w3.org/2000/svg", "path");
    arc.setAttribute("class", "wam-knob-fill");
    arc.setAttribute("fill", "none");
    arc.setAttribute("stroke-width", strokeWidth);
    arc.setAttribute("stroke-linecap", "round");
    svg.appendChild(arc);

    const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    dot.setAttribute("class", "wam-knob-dot");
    dot.setAttribute("r", "2.5");
    svg.appendChild(dot);

    WebAudioKnob._svgTemplate = svg;
    return svg;
  }

  static #cssInjected = false;

  // Arc geometry constants
  static ARC_START = 135; // degrees, lower-left
  static ARC_END = 405; // degrees, lower-right (135 + 270)
  static ARC_RANGE = 270; // degrees total sweep
  static DRAG_PIXELS = 200; // pixels of drag for full range

  constructor() {
    super();
    this._built = false;
    this._svgArc = null;
    this._svgDot = null;
    this._valEl = null;
    this._cancelDrag = null;

    // Log scale state
    this._isLog = false;
    this._logMin = 0;
    this._logMax = 1;
  }

  connectedCallback() {
    WebAudioKnob._injectCSS();
    if (!this._built) this._build();
  }

  disconnectedCallback() {
    this._cancelDrag?.();
    this._cancelDrag = null;
  }

  // ---- Observed attributes ----

  static get observedAttributes() {
    return ["label", "param", "min", "max", "step", "value", "color", "scale", "size", "default"];
  }

  attributeChangedCallback(name, _old, val) {
    // Remember the value before the latest change so undo / the value HUD can show where a gesture started.
    if (name === "value") {
      const prev = parseFloat(_old);
      if (Number.isFinite(prev)) this.prevValue = prev;
    }
    if (!this._built) return;
    if (name === "value") {
      const parsed = parseFloat(val);
      const num = Number.isFinite(parsed) ? parsed : (Number.isFinite(this._logMin) ? this._logMin : 0);
      this._setDisplayValue(num);
      this._renderArc(this._valueToNorm(num));
    } else if (name === "label") {
      const lbl = this.querySelector(".wam-knob-label-text");
      if (lbl) lbl.textContent = val;
    } else if (name === "default") {
      this.refreshModified();
    } else if (name === "color") {
      this.style.setProperty("--slider-accent", val);
    } else if (name === "size") {
      if (val) this.setAttribute("data-size", val);
      else this.removeAttribute("data-size");
    } else if (name === "min" || name === "max" || name === "scale") {
      this._isLog = this.getAttribute("scale") === "log";
      const parsedMin = parseFloat(this.getAttribute("min") || "0");
      const parsedMax = parseFloat(this.getAttribute("max") || "1");
      this._logMin = Number.isFinite(parsedMin) ? parsedMin : 0;
      this._logMax = Number.isFinite(parsedMax) ? parsedMax : 1;
      const parsedVal = parseFloat(this.getAttribute("value") || "");
      const num = Number.isFinite(parsedVal) ? parsedVal : this._logMin;
      this._renderArc(this._valueToNorm(num));
    }
  }

  // ---- Value property ----

  get value() {
    return this._isLog
      ? this._fromSlider(this._valueToNorm(parseFloat(this.getAttribute("value") || 0)))
      : parseFloat(this.getAttribute("value") || 0);
  }

  set value(v) {
    const raw = typeof v === "number" ? v : parseFloat(v);
    const num = Number.isFinite(raw) ? raw : (Number.isFinite(this._logMin) ? this._logMin : 0);
    this.setAttribute("value", num);
    if (!this._built) return;
    this._setDisplayValue(num);
    this._renderArc(this._valueToNorm(num));
  }

  // ---- Build ----

  _build() {
    this._built = true;
    this.innerHTML = "";

    const label = this.getAttribute("label") || "";
    const param = this.getAttribute("param") || "";
    const min = parseFloat(this.getAttribute("min") || "0");
    const max = parseFloat(this.getAttribute("max") || "1");
    const step = parseFloat(this.getAttribute("step") || "0.01");
    const value = parseFloat(this.getAttribute("value") || min);
    const color = this.getAttribute("color");
    const size = this.getAttribute("size"); // "sm" | "lg" | null
    this._isLog = this.getAttribute("scale") === "log";
    this._logMin = min;
    this._logMax = max;

    if (color) this.style.setProperty("--slider-accent", color);
    if (size) this.setAttribute("data-size", size);

    // Label
    const labelEl = document.createElement("label");
    labelEl.className = "wam-knob-label";
    const labelText = document.createElement("span");
    labelText.className = "wam-knob-label-text";
    labelText.textContent = label;
    const tooltip = this.getAttribute("data-tooltip");
    if (tooltip) {
      labelText.setAttribute("data-tooltip", tooltip);
      this.removeAttribute("data-tooltip");
    }
    labelEl.appendChild(labelText);
    this.appendChild(labelEl);

    // Clone prebuilt SVG template so creating dozens of knobs skips repeated SVG DOM/arc math
    const svg = WebAudioKnob._getSvgTemplate().cloneNode(true);
    this._svgArc = svg.children[1];
    this._svgDot = svg.children[2];

    // Dial wrapper holds SVG + readout (lets `size="xs"` overlay the readout inside the dial)
    const dial = document.createElement("div");
    dial.className = "wam-knob-dial";
    dial.appendChild(svg);

    // Value display
    this._valEl = document.createElement("span");
    this._valEl.className = "wam-knob-value";
    dial.appendChild(this._valEl);
    this.appendChild(dial);

    // Initial render
    const norm = this._valueToNorm(value);
    this._renderArc(norm);
    this._setDisplayValue(value);

    // Hardware mirror knobs delegate drag/scroll to their outer controller wrapper.
    if (this.hasAttribute("data-midi-mirror")) return;

    // ---- Interaction ----

    svg.addEventListener("pointerdown", (e) => {
      if (e.button > 0) return;
      e.preventDefault();
      this._cancelDrag?.();
      // Touch double-tap = reset (mobile browsers don't fire dblclick reliably).
      if (e.pointerType && e.pointerType !== "mouse" && this._isDoubleTap(e) && this.resetToDefault()) {
        playUiSound("reset");
        return;
      }

      const curMin = parseFloat(this.getAttribute("min") || "0");
      const curMax = parseFloat(this.getAttribute("max") || "1");
      const curStep = parseFloat(this.getAttribute("step") || "0.01");
      const curParam = this.getAttribute("param") || "";
      const curLabel = this.getAttribute("label") || "";
      const rawCur = parseFloat(this.getAttribute("value"));
      const startVal = Number.isFinite(rawCur) ? rawCur : curMin;
      let lastEmitted = startVal;
      const startNorm = this._valueToNorm(startVal);
      const totalSteps = !this._isLog && curStep > 0 ? Math.round((curMax - curMin) / curStep) : Infinity;
      const discrete = totalSteps >= 1 && totalSteps <= 24;
      const centerNorm = !this._isLog && curMin < 0 && curMax > 0 ? (0 - curMin) / (curMax - curMin) : null;
      const dragSounds = createDragSounds({
        enabled: true,
        startNorm,
        buckets: 12,
        discrete,
        startStepKey: startVal,
        centerNorm,
      });

      try {
        svg.setPointerCapture?.(e.pointerId);
      } catch {}
      this.classList.add("wam-knob-active");

      this._cancelDrag = startRelativeDrag(e, {
        startValue: startNorm,
        pixels: WebAudioKnob.DRAG_PIXELS,
        axis: "both",
        onValue: (norm) => {
          const raw = this._isLog ? this._fromSlider(norm) : curMin + norm * (curMax - curMin);
          const next = Math.max(curMin, Math.min(curMax, this._snapToStep(raw, curStep, curMin)));
          if (next === lastEmitted) return;
          lastEmitted = next;
          const nextNorm = this._valueToNorm(next);
          dragSounds.update(nextNorm, next);
          this.setAttribute("value", next);
          this._setDisplayValue(next);
          this._renderArc(nextNorm);
          this.dispatchEvent(
            new CustomEvent("knob-input", {
              bubbles: true,
              detail: { param: curParam, label: curLabel, value: next },
            }),
          );
        },
        onEnd: () => {
          this.classList.remove("wam-knob-active");
          try {
            if (svg.hasPointerCapture?.(e.pointerId)) svg.releasePointerCapture(e.pointerId);
          } catch {}
          this._cancelDrag = null;
        },
      });
    });

    // Double-click reset (the default is resolved at click time; see defaultValue)
    svg.addEventListener("dblclick", () => {
      if (this.resetToDefault()) playUiSound("reset");
    });

    // Mouse wheel (supports Shift for fine adjustment)
    svg.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const curMin = parseFloat(this.getAttribute("min") || "0");
        const curMax = parseFloat(this.getAttribute("max") || "1");
        const curStep = parseFloat(this.getAttribute("step") || "0.01");
        const curParam = this.getAttribute("param") || "";
        const curLabel = this.getAttribute("label") || "";
        const rawCur = parseFloat(this.getAttribute("value"));
        const currentVal = Number.isFinite(rawCur) ? rawCur : curMin;
        const dir = e.deltaY > 0 ? -1 : 1;
        const fine = e.shiftKey ? FINE_DRAG_FACTOR : 1;
        let stepped;
        if (this._isLog) {
          const nextNorm = clamp01(this._valueToNorm(currentVal) + dir / (100 * fine));
          stepped = this._snapToStep(this._fromSlider(nextNorm), curStep, curMin);
        } else {
          const rawDelta = (curMax - curMin) / (100 * fine);
          const mag = Math.max(curStep, rawDelta);
          stepped = this._snapToStep(currentVal + dir * mag, curStep, curMin);
        }
        stepped = Math.max(curMin, Math.min(curMax, stepped));
        this.value = stepped;
        if (stepped !== currentVal) {
          playUiSound("notch", { value: this._valueToNorm(stepped) });
        }
        this.dispatchEvent(
          new CustomEvent("knob-input", {
            bubbles: true,
            detail: { param: curParam, label: curLabel, value: stepped },
          }),
        );
      },
      { passive: false },
    );
  }

  // ---- Reset to default ----

  /**
   * Value for double-click / double-tap reset, or null for none: the
   * `resolveDefault()` callback property if set (instrument knobs use it for the
   * loaded preset's value), else the `default` attribute.
   */
  /** Reset callback (instrument knobs: the loaded preset's value). Setting it re-checks the modified state. */
  get resolveDefault() {
    return this._resolveDefault;
  }

  set resolveDefault(fn) {
    this._resolveDefault = fn;
    this.refreshModified();
  }

  /** Toggle `data-modified` (value ≠ defaultValue) — see modified-state.js. */
  refreshModified() {
    if (!this._built) return;
    applyModified(this, this.value, this.defaultValue, {
      min: parseFloat(this.getAttribute("min") || "0"),
      max: parseFloat(this.getAttribute("max") || "1"),
      step: parseFloat(this.getAttribute("step") || "0"),
    });
  }

  get defaultValue() {
    const resolved = typeof this.resolveDefault === "function" ? this.resolveDefault() : undefined;
    if (Number.isFinite(resolved)) return resolved;
    const attr = parseFloat(this.getAttribute("default"));
    return Number.isFinite(attr) ? attr : null;
  }

  /** Jump to defaultValue and emit knob-input (same path as a drag). Returns false if there's no default. */
  resetToDefault() {
    const def = this.defaultValue;
    if (def == null || this.hasAttribute("data-midi-mirror")) return false;
    const min = parseFloat(this.getAttribute("min") || "0");
    const max = parseFloat(this.getAttribute("max") || "1");
    const value = Math.max(min, Math.min(max, def));
    this.value = value;
    this.dispatchEvent(
      new CustomEvent("knob-input", {
        bubbles: true,
        detail: { param: this.getAttribute("param") || "", label: this.getAttribute("label") || "", value },
      }),
    );
    return true;
  }

  /** Second touch press within 320ms / 24px of the last one. */
  _isDoubleTap(e) {
    const last = this._lastTap;
    this._lastTap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
    if (!last || e.timeStamp - last.t > 320 || Math.hypot(e.clientX - last.x, e.clientY - last.y) > 24) return false;
    this._lastTap = null;
    return true;
  }

  // ---- Value mapping ----

  _valueToNorm(value) {
    if (!Number.isFinite(value)) return 0;
    if (this._isLog) {
      const logNorm = this._toSlider(value);
      return Number.isFinite(logNorm) ? clamp01(logNorm) : 0;
    }
    const min = parseFloat(this.getAttribute("min") || "0");
    const max = parseFloat(this.getAttribute("max") || "1");
    if (!Number.isFinite(min) || !Number.isFinite(max) || max === min) return 0;
    const raw = (value - min) / (max - min);
    return Number.isFinite(raw) ? clamp01(raw) : 0;
  }

  _snapToStep(value, step, min) {
    return roundToStep(value, step, min);
  }

  // Log scale helpers (shared curve with param-schema)
  _toSlider(realValue) {
    return scaleToNormalized(realValue, this._logMin, this._logMax, "log");
  }

  _fromSlider(position) {
    const step = parseFloat(this.getAttribute("step") || "1");
    return this._snapToStep(scaleFromNormalized(position, this._logMin, this._logMax, "log"), step, this._logMin);
  }

  // ---- SVG arc rendering ----

  _renderArc(norm) {
    if (!this._svgArc || !this._svgDot) return;
    this.refreshModified();
    const n = Number.isFinite(norm) ? clamp01(norm) : 0;
    const svgSize = 40;
    const cx = svgSize / 2;
    const cy = svgSize / 2;
    const r = 16;

    const endAngle = WebAudioKnob.ARC_START + n * WebAudioKnob.ARC_RANGE;

    // Value arc — only draw if there's meaningful fill
    if (n > 0.005) {
      this._svgArc.setAttribute("d", this._describeArc(cx, cy, r, WebAudioKnob.ARC_START, endAngle));
      this._svgArc.style.display = "";
    } else {
      this._svgArc.style.display = "none";
    }

    // Position dot
    const dotAngle = endAngle;
    const rad = (dotAngle * Math.PI) / 180;
    const dotCx = cx + r * Math.cos(rad);
    const dotCy = cy + r * Math.sin(rad);
    this._svgDot.setAttribute("cx", Number.isFinite(dotCx) ? dotCx : cx);
    this._svgDot.setAttribute("cy", Number.isFinite(dotCy) ? dotCy : cy);
  }

  /**
   * Track LFO indicator (ui/controls/mods.js): `{ lo, hi, value }` draws the swept
   * range as an outer arc and, while playing, a dot at the live value; null clears it.
   * The knob's own arc stays on the value you set.
   */
  setModulation(state) {
    const svg = this._svgArc?.ownerSVGElement;
    if (!svg) return;
    if (!state) {
      this.removeAttribute("data-modulated");
      if (this._modArc) this._modArc.style.display = "none";
      if (this._modDot) this._modDot.style.display = "none";
      return;
    }
    this.setAttribute("data-modulated", "");
    const NS = "http://www.w3.org/2000/svg";
    if (!this._modArc) {
      this._modArc = document.createElementNS(NS, "path");
      this._modArc.setAttribute("class", "wam-knob-mod");
      this._modArc.setAttribute("fill", "none");
      this._modArc.setAttribute("stroke-width", "2");
      this._modArc.setAttribute("stroke-linecap", "round");
      this._modDot = document.createElementNS(NS, "circle");
      this._modDot.setAttribute("class", "wam-knob-moddot");
      this._modDot.setAttribute("r", "2");
      svg.append(this._modArc, this._modDot);
    }
    const r = 19;
    const c = 20;
    const angle = (v) => WebAudioKnob.ARC_START + clamp01(this._valueToNorm(v)) * WebAudioKnob.ARC_RANGE;
    const a0 = angle(Math.min(state.lo, state.hi));
    const a1 = Math.max(a0 + 0.5, angle(Math.max(state.lo, state.hi)));
    this._modArc.setAttribute("d", this._describeArc(c, c, r, a0, a1));
    this._modArc.style.display = "";
    if (Number.isFinite(state.value)) {
      const rad = (angle(state.value) * Math.PI) / 180;
      this._modDot.setAttribute("cx", String(c + r * Math.cos(rad)));
      this._modDot.setAttribute("cy", String(c + r * Math.sin(rad)));
      this._modDot.style.display = "";
    } else {
      this._modDot.style.display = "none";
    }
  }

  _describeArc(cx, cy, r, startAngle, endAngle) {
    const startRad = (startAngle * Math.PI) / 180;
    const endRad = (endAngle * Math.PI) / 180;
    const x1 = cx + r * Math.cos(startRad);
    const y1 = cy + r * Math.sin(startRad);
    const x2 = cx + r * Math.cos(endRad);
    const y2 = cy + r * Math.sin(endRad);
    const largeArc = endAngle - startAngle > 180 ? 1 : 0;
    return `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2}`;
  }

  // ---- Display formatting ----

  /** Display text for a value, formatted exactly like the knob's own readout (used by the value HUD). */
  formatValue(v) {
    const step = parseFloat(this.getAttribute("step") || "0.01");
    if (!Number.isFinite(v)) return "";
    if (step < 0.01) return v.toFixed(3);
    if (step < 1) return v.toFixed(2);
    return String(Math.round(v));
  }

  _setDisplayValue(v) {
    if (!this._valEl) return;
    this._valEl.textContent = this.formatValue(v);
  }

  // ---- CSS (injected once) ----

  static _injectCSS() {
    injectThemeCSS();
    if (WebAudioKnob.#cssInjected) return;
    WebAudioKnob.#cssInjected = true;
    const s = document.createElement("style");
    s.textContent = /* css */ `
      wam-knob {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: var(--wam-label-gap, 2px);
        min-width: 48px;
        font-family: var(--wam-font-mono, monospace);
        user-select: none;
        cursor: grab;
      }
      wam-knob.wam-knob-active {
        cursor: grabbing;
      }
      .wam-knob-dial {
        display: contents;
      }
      wam-knob[data-size="xs"] { min-width: 32px; gap: var(--wam-label-gap, 2px); }
      wam-knob[data-size="xs"] .wam-knob-label {
        font-size: var(--wam-font-size-label, 0.62em);
        line-height: 1;
        margin: 0;
      }
      wam-knob[data-size="xs"] .wam-knob-dial {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: var(--wam-knob-svg-xs, 28px);
        height: var(--wam-knob-svg-xs, 28px);
      }
      wam-knob[data-size="xs"] .wam-knob-svg {
        width: var(--wam-knob-svg-xs, 28px);
        height: var(--wam-knob-svg-xs, 28px);
        display: block;
      }
      wam-knob[data-size="xs"] .wam-knob-value {
        position: absolute;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: var(--wam-font-size-xs-val, 0.56em);
        line-height: 1;
        pointer-events: none;
      }
      wam-knob[data-midi-mirror] { min-width: 0; pointer-events: none; gap: 0; cursor: inherit; }
      wam-knob[data-midi-mirror] .wam-knob-label,
      wam-knob[data-midi-mirror] .wam-knob-value { display: none; }
      wam-knob[data-size="sm"] { min-width: 36px; }
      wam-knob[data-size="sm"] .wam-knob-svg { width: 32px; height: 32px; }
      wam-knob[data-size="lg"] { min-width: 64px; }
      wam-knob[data-size="lg"] .wam-knob-svg { width: 56px; height: 56px; }
      .wam-knob-label {
        font-size: var(--wam-font-size-label, 0.62em);
        color: var(--wam-text-muted, #555);
        text-transform: uppercase;
        letter-spacing: 0.05em;
        text-align: center;
        white-space: nowrap;
      }
      .wam-knob-label-text[data-tooltip] {
        cursor: help;
        border-bottom: 0;
      }
      .wam-knob-label-text[data-tooltip]::before {
        white-space: normal;
        min-width: 130px;
        max-width: 240px;
        font-family: var(--wam-font-mono, monospace);
        text-align: left;
        overflow: visible;
      }
      .wam-knob-svg {
        width: 40px;
        height: 40px;
        touch-action: none;
      }
      .wam-knob-track {
        stroke: var(--wam-knob-track, #222);
      }
      .wam-knob-fill {
        stroke: var(--slider-accent, var(--wam-accent-default, #0f0));
      }
      .wam-knob-dot {
        fill: var(--slider-accent, var(--wam-accent-default, #0f0));
      }
      .wam-knob-svg { overflow: visible; }
      .wam-knob-mod { stroke: var(--slider-accent, var(--wam-accent-default, #0f0)); opacity: .45; }
      .wam-knob-moddot { fill: #fff; }
      wam-knob[data-modulated] .wam-knob-label-text::after { content: " ~"; color: var(--slider-accent, var(--wam-accent-default, #0f0)); }
      /* Text is muted while at its default; the accent marks a tweaked value (see modified-state.js). */
      wam-knob[data-has-default]:not([data-modified]) .wam-knob-value { color: var(--wam-text-muted, #555); }
      wam-knob[data-modified] .wam-knob-label { color: var(--slider-accent, var(--wam-accent-default, #0f0)); }
      .wam-knob-value {
        font-size: var(--wam-font-size-val, 0.65em);
        color: var(--slider-accent, var(--wam-accent-default, #0f0));
        font-family: var(--wam-font-mono, monospace);
        text-align: center;
      }
    `;
    document.head.appendChild(s);
  }
}

customElements.define("wam-knob", WebAudioKnob);
