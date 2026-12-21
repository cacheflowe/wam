// Register the sibling control elements as a side effect so a bare
// `import "./slider.js"` still pulls in the full basic-control family.
import "./level-meter.js";
import "./knob.js";
import "./value-hud.js"; // live-value popup + undo (replaces the old <wam-param-display>)
import { FINE_DRAG_FACTOR, clamp01, roundToStep } from "./drag-control.js";
import { scaleToNormalized, scaleFromNormalized } from "../global/param-schema.js";
import { injectThemeCSS } from "./theme-css.js";
import { createDragSounds, playUiSound } from "./ui-sounds.js";
import { markUserGesture } from "../global/user-gesture.js";
import { applyModified } from "./modified-state.js";

const DRAG_THRESHOLD_PX = 4;
const DRAG_PIXELS = 240;

/**
 * WebAudioSlider (`<wam-slider>`) — compact draggable + click-to-type parameter control.
 *
 * Drag vertically or horizontally (holding `Shift` for 5× fine precision) to
 * adjust the value smoothly (linear or logarithmic), or click/tap without dragging
 * to type a replacement number (`Enter` / blur commits, `Escape` cancels,
 * double-click resets to `default`).
 *
 * Usage:
 *   <wam-slider label="Cutoff" param="cutoff"
 *     min="50" max="10000" step="1" value="600"></wam-slider>
 *
 * Logarithmic scale:
 *   <wam-slider label="LPF" param="lpFreq"
 *     min="80" max="20000" step="1" scale="log" value="20000"></wam-slider>
 *
 * Events:
 *   slider-input  { param: string, label: string, value: number }  — bubbles, user-only
 */
export default class WebAudioSlider extends HTMLElement {
  static #cssInjected = false;

  constructor() {
    super();
    this._built = false;
    this._valEl = null;
    this._labelEl = null;
    this._hintEl = null;
    this._input = null;
    this._fillEl = null;
    this._value = 0;
    this._editing = false;
    this._dragging = false;
    this._inputDirty = false;
    this._cancelDrag = null;
    this._dragSounds = null;
    this._valuesProp = null;
    this._valueLabelsProp = null;
  }

  static get observedAttributes() {
    return ["label", "param", "min", "max", "step", "value", "values", "value-labels", "color", "hint", "scale", "default", "unit", "size"];
  }

  get _defaultParam() {
    return "";
  }
  get _defaultLabel() {
    return "";
  }
  get _defaultMin() {
    return 0;
  }
  get _defaultMax() {
    return 1;
  }
  get _defaultStep() {
    return 0.01;
  }
  get _defaultValue() {
    return this._min;
  }

  get _min() {
    const n = parseFloat(this.getAttribute("min"));
    return Number.isFinite(n) ? n : this._defaultMin;
  }

  get _max() {
    const n = parseFloat(this.getAttribute("max"));
    return Number.isFinite(n) ? n : this._defaultMax;
  }

  get _step() {
    const n = parseFloat(this.getAttribute("step"));
    return Number.isFinite(n) && n > 0 ? n : this._defaultStep;
  }

  get _isLog() {
    return this.getAttribute("scale") === "log";
  }

  get _discreteValues() {
    if (Array.isArray(this._valuesProp) && this._valuesProp.length) return this._valuesProp;
    const raw = this.getAttribute("values");
    if (!raw) return null;
    const parsed = raw
      .split(",")
      .map((s) => parseFloat(s.trim()))
      .filter((n) => Number.isFinite(n));
    return parsed.length ? parsed : null;
  }

  get _valueLabels() {
    if (Array.isArray(this._valueLabelsProp) && this._valueLabelsProp.length) return this._valueLabelsProp;
    const raw = this.getAttribute("value-labels");
    if (!raw) return null;
    return raw.split(",").map((s) => s.trim());
  }

  get values() {
    return this._discreteValues;
  }
  set values(arr) {
    if (Array.isArray(arr) && arr.length) {
      const nums = arr.map((v) => Number(v)).filter((n) => Number.isFinite(n));
      this._valuesProp = nums.length ? nums : null;
      if (nums.length) this.setAttribute("values", nums.join(","));
      else this.removeAttribute("values");
    } else {
      this._valuesProp = null;
      this.removeAttribute("values");
    }
  }

  get valueLabels() {
    return this._valueLabels;
  }
  set valueLabels(arr) {
    if (Array.isArray(arr) && arr.length) {
      const strs = arr.map((s) => String(s));
      this._valueLabelsProp = strs;
      this.setAttribute("value-labels", strs.join(","));
    } else {
      this._valueLabelsProp = null;
      this.removeAttribute("value-labels");
    }
  }

  get min() {
    return this.getAttribute("min") ?? String(this._defaultMin);
  }
  set min(v) {
    this.setAttribute("min", String(v));
  }
  get max() {
    return this.getAttribute("max") ?? String(this._defaultMax);
  }
  set max(v) {
    this.setAttribute("max", String(v));
  }
  get step() {
    return this.getAttribute("step") ?? String(this._defaultStep);
  }
  set step(v) {
    this.setAttribute("step", String(v));
  }

  connectedCallback() {
    WebAudioSlider._injectCSS();
    if (!this._built) this._build();
  }

  disconnectedCallback() {
    this._cancelDrag?.();
    this._cancelDrag = null;
    this._dragSounds = null;
    this._dragging = false;
  }

  attributeChangedCallback(name, oldVal, val) {
    // Remember the value before the latest change so undo / the value HUD can show where a gesture started.
    if (name === "value") {
      const prev = parseFloat(oldVal);
      if (Number.isFinite(prev)) this.prevValue = prev;
    }
    if (!this._built) return;
    if (name === "value") {
      const num = parseFloat(val);
      if (Number.isFinite(num)) {
        this._value = this._clampAndStep(num);
        this._renderValue();
      }
    } else if (name === "label") {
      if (this._labelEl) {
        const text = val ?? this._defaultLabel;
        this._labelEl.textContent = text;
        this._labelEl.hidden = text === "";
      }
    } else if (name === "min" || name === "max" || name === "step" || name === "scale" || name === "values") {
      if (name === "values" && val == null) this._valuesProp = null;
      this._value = this._clampAndStep(this._value);
      this._renderValue();
    } else if (name === "value-labels") {
      if (val == null) this._valueLabelsProp = null;
      this._renderValue();
    } else if (name === "color") {
      if (val) this.style.setProperty("--slider-accent", val);
      else this.style.removeProperty("--slider-accent");
    } else if (name === "hint") {
      if (this._hintEl) {
        this._hintEl.textContent = val || "";
        this._hintEl.hidden = !val;
      }
    } else if (name === "unit") {
      this._renderValue();
    }
  }

  // ---- Value property (programmatic set = no event) ----

  get value() {
    if (!this._built) {
      const attr = parseFloat(this.getAttribute("value"));
      return Number.isFinite(attr) ? attr : this._defaultValue;
    }
    return this._value;
  }

  set value(v) {
    const num = typeof v === "number" ? v : parseFloat(v);
    if (!Number.isFinite(num)) return;
    const next = this._clampAndStep(num);
    if (next !== this._value) this.prevValue = this._value;
    this._value = next;
    this.setAttribute("value", String(next));
    if (this._built) this._renderValue();
  }

  get editing() {
    return this._editing;
  }

  get dragging() {
    return this._dragging;
  }

  /** Reset callback (instrument sliders: the loaded preset's value). Setting it re-checks the modified state. */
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
    applyModified(this, this._value, this.defaultValue, { min: this._min, max: this._max, step: this._step });
  }

  /** Reset value: `resolveDefault()` callback property, else the `default` attribute, else null. */
  get defaultValue() {
    const resolved = typeof this.resolveDefault === "function" ? this.resolveDefault() : undefined;
    if (Number.isFinite(resolved)) return resolved;
    const attr = parseFloat(this.getAttribute("default"));
    return Number.isFinite(attr) ? attr : null;
  }

  /** Jump to defaultValue and emit slider-input. Returns false if there's no default. */
  resetToDefault() {
    const def = this.defaultValue;
    if (def == null) return false;
    const next = this._clampAndStep(def);
    markUserGesture(this);
    this._applyUserValue(next, { emitIfUnchanged: true });
    return true;
  }

  _formatNumber(v) {
    if (!Number.isFinite(v)) return "";
    const step = this._step;
    if (step < 0.01) return v.toFixed(3);
    if (step < 1) {
      const s = String(step);
      const dot = s.indexOf(".");
      const decimals = dot >= 0 ? Math.min(3, s.length - dot - 1) : 2;
      return v.toFixed(decimals);
    }
    return String(Math.round(v));
  }

  /** Display text for a value, formatted consistently for the pill readout and Value HUD. */
  formatValue(v) {
    if (!Number.isFinite(v)) return "";
    if (typeof this.formatDisplay === "function") return String(this.formatDisplay(v));
    const list = this._discreteValues;
    const labels = list ? this._valueLabels : null;
    if (list && labels) {
      const idx = this._nearestDiscreteIndex(v, list);
      if (labels[idx] != null && labels[idx] !== "") return String(labels[idx]);
    }
    const unit = this.getAttribute("unit") || "";
    return `${this._formatNumber(v)}${unit}`;
  }

  _nearestDiscreteIndex(v, list = this._discreteValues) {
    if (!list?.length) return -1;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < list.length; i++) {
      const d = Math.abs(list[i] - v);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  _stepBy(dir, mult = 1) {
    const list = this._discreteValues;
    if (list) {
      const idx = this._nearestDiscreteIndex(this._value, list);
      const nextIdx = Math.max(0, Math.min(list.length - 1, idx + Math.sign(dir)));
      return list[nextIdx];
    }
    return this._clampAndStep(this._value + dir * this._step * mult);
  }

  _parseInputValue(raw) {
    const text = String(raw ?? "").trim();
    if (!text) return NaN;
    const list = this._discreteValues;
    const labels = list ? this._valueLabels : null;
    if (list && labels) {
      const lower = text.toLowerCase();
      const idx = labels.findIndex((lbl) => String(lbl).trim().toLowerCase() === lower);
      if (idx >= 0 && idx < list.length) return list[idx];
    }
    return parseFloat(text);
  }

  _clampAndStep(v) {
    const list = this._discreteValues;
    if (list) {
      return list[this._nearestDiscreteIndex(v, list)];
    }
    const min = this._min;
    const max = Math.max(min, this._max);
    const step = this._step;
    const clamped = Math.max(min, Math.min(max, v));
    const snapped = roundToStep(clamped, step, min);
    return Math.max(min, Math.min(max, snapped));
  }

  _normOf(v) {
    const list = this._discreteValues;
    if (list) {
      if (list.length <= 1) return 0;
      return clamp01(this._nearestDiscreteIndex(v, list) / (list.length - 1));
    }
    const min = this._min;
    const max = Math.max(min, this._max);
    if (max === min) return 0;
    return this._isLog
      ? clamp01(scaleToNormalized(v, min, max, "log"))
      : clamp01((v - min) / (max - min));
  }

  _valueFromNorm(norm) {
    const c = clamp01(norm);
    const list = this._discreteValues;
    if (list) {
      const idx = Math.min(list.length - 1, Math.round(c * (list.length - 1)));
      return list[idx];
    }
    const min = this._min;
    const max = Math.max(min, this._max);
    const raw = this._isLog ? scaleFromNormalized(c, min, max, "log") : min + c * (max - min);
    return this._clampAndStep(raw);
  }

  _renderValue() {
    this.refreshModified();
    const formatted = this.formatValue(this._value);
    const list = this._discreteValues;
    if (this._valEl) this._valEl.textContent = formatted;
    if (this._fillEl) {
      if (!list && !this._isLog && this._min < 0 && this._max > 0) {
        const zeroNorm = this._normOf(0);
        const valNorm = this._normOf(this._value);
        const left = Math.min(zeroNorm, valNorm) * 100;
        const width = Math.abs(valNorm - zeroNorm) * 100;
        this._fillEl.style.left = `${left.toFixed(1)}%`;
        this._fillEl.style.width = `${width.toFixed(1)}%`;
      } else {
        this._fillEl.style.left = "0%";
        this._fillEl.style.width = `${(this._normOf(this._value) * 100).toFixed(1)}%`;
      }
    }
    this.setAttribute("aria-valuenow", formatted);
    this.setAttribute("aria-valuemin", String(list ? list[0] : this._min));
    this.setAttribute("aria-valuemax", String(list ? list[list.length - 1] : this._max));
  }

  /**
   * Track LFO indicator (ui/controls/mods.js): `{ lo, hi, value }` shades the swept
   * range on the track and, while playing, a tick at the live value; null clears it.
   * The fill stays on the value you set.
   */
  setModulation(state) {
    if (!this._fillEl) return;
    if (!state) {
      this.removeAttribute("data-modulated");
      this._modBand?.remove();
      this._modTick?.remove();
      this._modBand = this._modTick = null;
      return;
    }
    this.setAttribute("data-modulated", "");
    if (!this._modBand) {
      this._modBand = document.createElement("span");
      this._modBand.className = "wam-mod-band";
      this._modTick = document.createElement("span");
      this._modTick.className = "wam-mod-tick";
      this.append(this._modBand, this._modTick); // on the slider: the 2px track clips its children
    }
    // Same inset as .wam-bpm-track (2px each side).
    const at = (f) => `calc(2px + (100% - 4px) * ${f.toFixed(4)})`;
    const a = this._normOf(Math.min(state.lo, state.hi));
    const b = this._normOf(Math.max(state.lo, state.hi));
    this._modBand.style.left = at(a);
    this._modBand.style.width = `calc((100% - 4px) * ${Math.max(0.005, b - a).toFixed(4)})`;
    const live = Number.isFinite(state.value);
    this._modTick.hidden = !live;
    if (live) this._modTick.style.left = at(this._normOf(state.value));
  }

  _emitInput(value) {
    const param = this.getAttribute("param") || this._defaultParam;
    const labelAttr = this.getAttribute("label");
    const label = labelAttr != null ? labelAttr : this._defaultLabel;
    this.dispatchEvent(
      new CustomEvent("slider-input", {
        bubbles: true,
        detail: { param, label, value },
      }),
    );
  }

  _applyUserValue(next, { emitIfUnchanged = false } = {}) {
    const clamped = this._clampAndStep(next);
    const changed = clamped !== this._value;
    if (!changed && !emitIfUnchanged) return false;
    if (changed) this.prevValue = this._value;
    this._value = clamped;
    this.setAttribute("value", String(clamped));
    if (this._built) this._renderValue();
    this._emitInput(clamped);
    return true;
  }

  beginEdit() {
    if (!this._built || this._editing) return;
    this._editing = true;
    this._inputDirty = false;
    this.setAttribute("data-editing", "");
    if (this._valEl) this._valEl.hidden = true;
    if (this._input) {
      this._input.hidden = false;
      this._input.value = this._formatNumber(this._value);
      this._input.focus?.();
      this._input.select?.();
    }
  }

  commitEdit() {
    if (!this._editing) return;
    const raw = this._input ? this._input.value : "";
    this._editing = false;
    this._inputDirty = false;
    this.removeAttribute("data-editing");
    if (this._input) {
      this._input.hidden = true;
      this._input.blur?.();
    }
    if (this._valEl) this._valEl.hidden = false;

    const parsed = this._parseInputValue(raw);
    if (Number.isFinite(parsed)) {
      const next = this._clampAndStep(parsed);
      if (next !== this._value) {
        markUserGesture(this);
        this._applyUserValue(next);
        playUiSound("select", { value: this._normOf(next) });
      }
    }
    this.dispatchEvent(
      new CustomEvent("slider-end", {
        detail: { param: this.getAttribute("param") || this._defaultParam, value: this._value },
      }),
    );
  }

  cancelEdit() {
    if (!this._editing) return;
    this._editing = false;
    this._inputDirty = false;
    this.removeAttribute("data-editing");
    if (this._input) {
      this._input.value = this._formatNumber(this._value);
      this._input.hidden = true;
      this._input.blur?.();
    }
    if (this._valEl) this._valEl.hidden = false;
  }

  // ---- Build ----

  _build() {
    this._built = true;
    this.innerHTML = "";

    const labelAttr = this.getAttribute("label");
    const label = labelAttr != null ? labelAttr : this._defaultLabel;
    const color = this.getAttribute("color");
    const hint = this.getAttribute("hint");
    if (color) this.style.setProperty("--slider-accent", color);

    const initAttr = parseFloat(this.getAttribute("value"));
    this._value = this._clampAndStep(Number.isFinite(initAttr) ? initAttr : this._defaultValue);
    this.setAttribute("value", String(this._value));

    if (!this.hasAttribute("tabindex")) this.setAttribute("tabindex", "0");
    if (!this.hasAttribute("role")) this.setAttribute("role", "spinbutton");
    if (!this.hasAttribute("aria-label")) {
      this.setAttribute("aria-label", label || this.getAttribute("param") || "Slider");
    }

    this._labelEl = document.createElement("span");
    this._labelEl.className = "wam-bpm-label wam-label-text";
    this._labelEl.textContent = label;
    this._labelEl.hidden = label === "";

    const tooltip = this.getAttribute("data-tooltip");
    if (tooltip) {
      this._labelEl.setAttribute("data-tooltip", tooltip);
      this.removeAttribute("data-tooltip");
    }

    this._hintEl = document.createElement("span");
    this._hintEl.className = "wam-hint";
    this._hintEl.textContent = hint || "";
    this._hintEl.hidden = !hint;

    this._valEl = document.createElement("span");
    this._valEl.className = "wam-bpm-val wam-val";

    this._input = document.createElement("input");
    this._input.type = "text";
    this._input.inputMode = "decimal";
    this._input.autocomplete = "off";
    this._input.spellcheck = false;
    this._input.className = "wam-bpm-input";
    this._input.setAttribute("data-no-undo", "");
    this._input.hidden = true;

    const track = document.createElement("span");
    track.className = "wam-bpm-track";
    track.setAttribute("aria-hidden", "true");
    this._fillEl = document.createElement("span");
    this._fillEl.className = "wam-bpm-fill";
    track.appendChild(this._fillEl);

    this.append(this._labelEl, this._hintEl, this._valEl, this._input, track);
    this._renderValue();

    // ---- Inline text editor events ----
    this._input.addEventListener("input", () => {
      this._inputDirty = true;
    });

    this._input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        this.commitEdit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.cancelEdit();
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const dir = e.key === "ArrowUp" ? 1 : -1;
        const list = this._discreteValues;
        let next;
        if (list) {
          const cur = this._parseInputValue(this._input.value);
          const idx = this._nearestDiscreteIndex(Number.isFinite(cur) ? cur : this._value, list);
          next = list[Math.max(0, Math.min(list.length - 1, idx + dir))];
        } else {
          const cur = parseFloat(this._input.value);
          const base = Number.isFinite(cur) ? cur : this._value;
          const delta = dir * this._step * (e.shiftKey ? 10 : 1);
          next = this._clampAndStep(base + delta);
        }
        this._input.value = this._formatNumber(next);
        this._input.select?.();
      }
    });

    this._input.addEventListener("blur", () => {
      if (this._editing) this.commitEdit();
    });

    // ---- Pointer drag vs click-to-edit ----
    this.addEventListener("pointerdown", (e) => {
      if (e.button > 0) return;
      if (this._editing && e.target === this._input) return;
      e.preventDefault();
      if (this._editing) this.commitEdit();

      this._cancelDrag?.();
      const pointerId = e.pointerId;
      try {
        if (pointerId != null) this.setPointerCapture?.(pointerId);
      } catch {}

      const startX = e.clientX ?? 0;
      const startY = e.clientY ?? 0;
      let lastX = startX;
      let lastY = startY;
      let moved = false;
      let curNorm = this._normOf(this._value);
      let done = false;

      const makeDragSounds = () => {
        const list = this._discreteValues;
        const min = list ? list[0] : this._min;
        const max = list ? list[list.length - 1] : Math.max(min, this._max);
        const step = this._step;
        const totalSteps = list ? list.length - 1 : (!this._isLog && step > 0 ? Math.round((max - min) / step) : Infinity);
        const discrete = !!list || (totalSteps >= 1 && totalSteps <= 24);
        const centerNorm = !list && !this._isLog && min < 0 && max > 0 ? (0 - min) / (max - min) : null;
        return createDragSounds({
          enabled: true,
          startNorm: curNorm,
          buckets: 12,
          discrete,
          startStepKey: this._value,
          centerNorm,
        });
      };

      const onMove = (ev) => {
        if (done) return;
        if (pointerId != null && ev.pointerId != null && ev.pointerId !== pointerId) return;
        const cx = ev.clientX ?? lastX;
        const cy = ev.clientY ?? lastY;

        if (!moved) {
          if (Math.hypot(cx - startX, cy - startY) < DRAG_THRESHOLD_PX) return;
          moved = true;
          this._dragging = true;
          this.setAttribute("data-dragging", "");
          this._dragSounds = makeDragSounds();
          lastX = cx;
          lastY = cy;
          return;
        }

        const dx = cx - lastX;
        const dy = lastY - cy; // up = positive
        lastX = cx;
        lastY = cy;
        const deltaPx = dy + dx * 0.5;
        if (deltaPx === 0) return;

        const scale = DRAG_PIXELS * (ev.shiftKey ? FINE_DRAG_FACTOR : 1);
        curNorm = clamp01(curNorm + deltaPx / scale);
        const next = this._valueFromNorm(curNorm);
        if (next !== this._value) {
          this._applyUserValue(next);
          this._dragSounds?.update(curNorm, next);
        }
      };

      const finish = (ev, cancelled = false) => {
        if (done) return;
        if (ev && pointerId != null && ev.pointerId != null && ev.pointerId !== pointerId) return;
        done = true;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        this._cancelDrag = null;
        this._dragSounds = null;
        this._dragging = false;
        this.removeAttribute("data-dragging");
        try {
          if (pointerId != null && this.hasPointerCapture?.(pointerId)) {
            this.releasePointerCapture?.(pointerId);
          }
        } catch {}

        if (!cancelled && !moved) {
          this.beginEdit();
        } else if (moved) {
          this.blur?.();
          this.dispatchEvent(
            new CustomEvent("slider-end", {
              detail: { param: this.getAttribute("param") || this._defaultParam, value: this._value },
            }),
          );
        }
      };

      const onUp = (ev) => finish(ev, false);
      const onCancel = (ev) => finish(ev, true);

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      this._cancelDrag = () => finish(null, true);
    });

    // ---- Double-click reset (default resolved at click time; see defaultValue) ----
    this.addEventListener("dblclick", () => {
      if (this._inputDirty || this.defaultValue == null) return;
      if (this._editing) this.cancelEdit();
      if (this.resetToDefault()) playUiSound("reset");
    });

    // ---- Wheel & host keyboard nudging ----
    this.addEventListener(
      "wheel",
      (e) => {
        if (this._editing) return;
        e.preventDefault();
        const dir = e.deltaY < 0 ? 1 : e.deltaY > 0 ? -1 : 0;
        if (!dir) return;
        const next = this._stepBy(dir, 1);
        if (next !== this._value) {
          markUserGesture(this);
          this._applyUserValue(next);
          playUiSound("select", { value: this._normOf(next) });
        }
      },
      { passive: false },
    );

    this.addEventListener("keydown", (e) => {
      if (this._editing || e.target !== this) return;
      if (e.key === "Enter") {
        e.preventDefault();
        this.beginEdit();
      } else if (e.key === "ArrowUp" || e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "ArrowLeft") {
        e.preventDefault();
        const dir = e.key === "ArrowUp" || e.key === "ArrowRight" ? 1 : -1;
        const mult = e.shiftKey ? 10 : 1;
        const next = this._stepBy(dir, mult);
        if (next !== this._value) {
          markUserGesture(this);
          this._applyUserValue(next);
          playUiSound("select", { value: this._normOf(next) });
        }
      }
    });
  }

  // ---- CSS (injected once, shared with <wam-bpm>) ----

  static _injectCSS() {
    injectThemeCSS();
    if (WebAudioSlider.#cssInjected) return;
    WebAudioSlider.#cssInjected = true;
    const s = document.createElement("style");
    s.textContent = /* css */ `
      wam-slider,
      wam-bpm {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        height: var(--wam-btn-h-sm, 24px);
        min-width: 80px;
        padding: 0 7px;
        box-sizing: border-box;
        border-radius: var(--wam-radius-ctrl, 4px);
        background: var(--wam-bg-well, #0a0a12);
        border: 1px solid var(--wam-border-ctrl, #33334c);
        font-family: var(--wam-font-mono, monospace);
        font-size: 0.72rem;
        line-height: 1;
        cursor: ns-resize;
        touch-action: none;
        user-select: none;
        -webkit-user-select: none;
        -webkit-touch-callout: none;
        overflow: visible;
      }
      wam-slider:hover,
      wam-slider[data-dragging],
      wam-bpm:hover,
      wam-bpm[data-dragging] {
        border-color: var(--slider-accent, var(--wam-accent-default, #7cf));
      }
      wam-slider[data-editing],
      wam-bpm[data-editing] {
        border-color: var(--slider-accent, var(--wam-accent-default, #7cf));
        cursor: text;
      }
      wam-slider:focus-visible,
      wam-bpm:focus-visible {
        outline: 1px solid var(--slider-accent, var(--wam-accent-default, #7cf));
        outline-offset: 1px;
      }
      wam-slider[size="xs"],
      wam-bpm[size="xs"] {
        height: var(--wam-btn-h-xs, 20px);
        min-width: 0;
        padding: 0 4px;
        gap: 3px;
        font-size: 0.62rem;
      }
      wam-slider[size="md"],
      wam-bpm[size="md"] {
        height: var(--wam-ctrl-h-compact, 28px);
      }
      wam-slider[size="std"],
      wam-bpm[size="std"] {
        height: var(--wam-ctrl-h-std, 44px);
      }
      wam-slider[size="xs"] .wam-bpm-val,
      wam-slider[size="xs"] input.wam-bpm-input,
      wam-slider[label=""] .wam-bpm-val,
      wam-slider[label=""] input.wam-bpm-input {
        min-width: 0;
        text-align: center;
      }
      .wam-bpm-label {
        font-size: var(--wam-font-size-label, 0.62em);
        color: var(--wam-text-muted, #7a7a9a);
        text-transform: uppercase;
        letter-spacing: 0.05em;
        white-space: nowrap;
        flex: 0 0 auto;
      }
      .wam-bpm-label[hidden] {
        display: none;
      }
      .wam-hint {
        font-size: 0.58em;
        color: var(--wam-text-muted, #666a88);
        opacity: 0.75;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        flex: 0 1 auto;
      }
      .wam-hint[hidden] {
        display: none;
      }
      /* Text is muted while at its default; the accent marks a tweaked value (see modified-state.js). */
      wam-slider[data-has-default]:not([data-modified]) .wam-bpm-val { color: var(--wam-text-muted, #7a7a9a); }
      wam-slider[data-modified] .wam-bpm-label { color: var(--slider-accent, var(--wam-accent-default, #0f0)); }
      .wam-bpm-val {
        color: var(--slider-accent, var(--wam-accent-default, #0f0));
        font-family: var(--wam-font-mono, monospace);
        font-variant-numeric: tabular-nums;
        font-weight: 600;
        min-width: 3ch;
        text-align: right;
        white-space: nowrap;
        flex: 1 1 auto;
      }
      wam-slider input.wam-bpm-input,
      wam-bpm input.wam-bpm-input {
        all: unset;
        box-sizing: border-box;
        width: 4ch;
        min-width: 3ch;
        flex: 1 1 auto;
        font-family: var(--wam-font-mono, monospace);
        font-variant-numeric: tabular-nums;
        font-size: inherit;
        font-weight: 600;
        line-height: 1;
        text-align: right;
        color: var(--wam-text-primary, #fff);
        background: transparent;
        user-select: text;
        -webkit-user-select: text;
        touch-action: auto;
      }
      wam-slider input.wam-bpm-input[hidden],
      wam-bpm input.wam-bpm-input[hidden] {
        display: none;
      }
      .wam-bpm-track {
        position: absolute;
        left: 2px;
        right: 2px;
        bottom: 1px;
        height: 2px;
        border-radius: 1px;
        background: rgba(255, 255, 255, 0.08);
        overflow: hidden;
        pointer-events: none;
      }
      wam-slider > .wam-mod-band { position: absolute; bottom: 4px; height: 2px; border-radius: 1px; background: var(--slider-accent, var(--wam-accent-default, #0f0)); opacity: .5; pointer-events: none; }
      wam-slider > .wam-mod-tick { position: absolute; bottom: 1px; height: 7px; width: 2px; margin-left: -1px; background: #fff; pointer-events: none; }
      wam-slider[data-modulated] .wam-label-text::after { content: " ~"; color: var(--slider-accent, var(--wam-accent-default, #0f0)); }
      .wam-bpm-fill {
        position: absolute;
        top: 0;
        bottom: 0;
        left: 0;
        width: 50%;
        background: var(--slider-accent, var(--wam-accent-default, #0f0));
        opacity: 0.75;
      }
    `;
    document.head.appendChild(s);
  }
}

if (!customElements.get("wam-slider")) {
  customElements.define("wam-slider", WebAudioSlider);
}
