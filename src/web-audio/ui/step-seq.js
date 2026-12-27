/**
 * <wam-step-seq> — configurable step sequencer UI component (16/32/64 steps;
 * longer patterns show one bar of 16 at a time with bar tabs + Follow).
 *
 * Features:
 *   • On/off toggle per step
 *   • Note select per step (options set via setNoteOptions)
 *   • Optional accent checkbox per step (enable with accent: true in init)
 *   • Optional probability slider per step (0–1; enable with probability: true in init)
 *   • Optional ratchet selector per step (1/2/3; enable with ratchet: true in init)
 *   • Optional conditions selector per step (off / X:Y bar-cycle gates; enable with conditions: true in init)
 *   • Pattern-level controls: bar density (playEvery), rotation (rotationOffset, rotationIntervalBars)
 *   • Active-step highlight (call setActiveStep(i) each tick)
 *   • Dispatches "step-change" CustomEvent when any step is edited
 *   • Dispatches "pattern-change" CustomEvent when pattern-level controls change
 *
 * Usage:
 *   const seq = document.createElement("wam-step-seq");
 *   container.appendChild(seq);
 *   seq.init({
 *     steps: [...],              // array of {active, note, accent?, probability?, ratchet?, conditions?}
 *     noteOptions: [[name, midi], ...],  // initial options for note selects
 *     accent: false,             // show accent checkboxes?
 *     probability: false,        // show probability sliders?
 *     ratchet: false,            // show ratchet selectors?
 *     conditions: false,         // show conditions selectors?
 *     color: "#0f0",             // CSS accent color (used as --seq-color var)
 *     stepClass: "acid-step",    // base CSS class for each step cell
 *   });
 *   seq.setActiveStep(stepIndex);
 *   seq.setNoteOptions([[name, midi], ...]);
 *   seq.steps;                   // returns current [{active, note, accent?, probability?, ratchet?, conditions?}] array
 *   seq.getPatternParams();      // returns {playEvery, rotationOffset, rotationIntervalBars}
 *   seq.setPatternParams({playEvery: 2, rotationOffset: 1});
 */
import { CONDITION_GROUPS, conditionLabel, normalizeCondition } from "../global/sequencer-conditions.js";
import { NOTE_NAMES } from "../global/scales.js";
import { injectStepSeqCSS } from "./step-seq-css.js";
import "./slider.js";
import { icon } from "./icons.js";

/** Steps per bar / editing page. */
const BAR_STEPS = 16;

/** Each of these reaches the grid before a menu can open, or before a drag-scrub reads its options. */
const MENU_FILL_EVENTS = ["pointerdown", "touchstart", "mousedown", "focusin", "keydown"];

/** Make `sel` hold one option (an untouched menu only has to show its value). */
function setOnlyOption(sel, value, label) {
  const opt = sel.options.length === 1 ? sel.options[0] : document.createElement("option");
  opt.value = String(value);
  opt.textContent = label;
  if (opt.parentNode !== sel || sel.children.length !== 1) sel.replaceChildren(opt);
  opt.selected = true;
  return opt;
}

function formatCustomNoteLabel(midi, noteOptions) {
  if (noteOptions.length > 0 && noteOptions.every(([lbl]) => /^[SC]\d+$/i.test(lbl))) {
    const prefix = noteOptions[0][0][0].toUpperCase() === "C" ? "C" : "S";
    return `${prefix}${Math.max(1, Math.round(midi) - 47)}`;
  }
  const rounded = Math.round(midi);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${name}${octave}*`;
}

function cleanLength(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 1 ? Math.min(16, n) : null;
}

function cleanLocks(locks) {
  if (!locks || typeof locks !== "object") return null;
  const out = {};
  for (const [k, v] of Object.entries(locks)) {
    if (v != null) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Snap a MIDI note to scale options while preserving extended octaves outside
 * the default `[minVal, maxVal]` range (clamped to `[12, 108]`).
 *
 * @param {number} prev
 * @param {number[]} vals
 * @returns {number}
 */
export function snapMidiToScaleOpts(prev, vals) {
  if (!vals?.length) return prev;
  if (!Number.isFinite(prev)) return vals[0];
  let minVal = vals[0];
  let maxVal = vals[0];
  for (let i = 1; i < vals.length; i++) {
    if (vals[i] < minVal) minVal = vals[i];
    if (vals[i] > maxVal) maxVal = vals[i];
  }
  if (prev >= minVal && prev <= maxVal) {
    return vals.reduce((a, b) => (Math.abs(b - prev) < Math.abs(a - prev) ? b : a), vals[0]);
  }
  const pcs = new Set(vals.map((m) => ((Math.round(m) % 12) + 12) % 12));
  const target = Math.max(12, Math.min(108, Math.round(prev)));
  let best = target;
  let bestDist = Infinity;
  for (let d = 0; d <= 12; d++) {
    const candidates = d === 0 ? [target] : [target - d, target + d];
    for (const m of candidates) {
      if (m < 12 || m > 108) continue;
      if (pcs.has(((m % 12) + 12) % 12)) {
        const dist = Math.abs(m - target);
        if (dist < bestDist) {
          bestDist = dist;
          best = m;
        }
      }
    }
    if (bestDist < Infinity) return best;
  }
  return vals.reduce((a, b) => (Math.abs(b - prev) < Math.abs(a - prev) ? b : a), vals[0]);
}

function cloneStepObj(s, { accent = false, probability = false, ratchet = false, conditions = false } = {}) {
  const out = {
    active: s.active,
    note: s.note,
    ...(accent ? { accent: s.accent ?? false } : {}),
    ...(probability ? { probability: s.probability ?? 1 } : {}),
    ...(ratchet ? { ratchet: s.ratchet ?? 1 } : {}),
    ...(conditions ? { conditions: normalizeCondition(s.conditions) } : {}),
  };
  const len = cleanLength(s.length);
  if (len) out.length = len;
  const locks = cleanLocks(s.locks);
  if (locks) out.locks = locks;
  return out;
}

export default class WebAudioStepSeq extends HTMLElement {
  static #injectCSS() {
    injectStepSeqCSS();
  }

  constructor() {
    super();
    this._steps = [];
    this._noteOptions = [];
    this._stepEls = [];
    this._onBtns = [];
    this._noteSelects = [];
    this._accentChks = [];
    this._probabilityInputs = [];
    this._ratchetSelects = [];
    this._conditionSelects = [];
    // Note / condition menus holding their full list; the rest hold only the current value.
    this._filledMenus = new WeakSet();
    const fill = (e) => this._fillMenu(e.target?.closest?.("select"));
    for (const type of MENU_FILL_EVENTS) this.addEventListener(type, fill, { capture: true, passive: true });
    this._hasAccent = false;
    this._hasProbability = false;
    this._hasRatchet = false;
    this._hasConditions = false;
    this._notesVisible = false;
    this._stepClass = "wass-step";
    this._initialized = false;
    // 32/64-step patterns show one bar of 16 at a time (see setBar / pageOffset).
    this._bar = 0;
    this._follow = false;
    this._playBar = -1;

    // Pattern-level parameters
    this._patternParams = {
      playEvery: 1,
      rotationOffset: 0,
      rotationIntervalBars: 1,
      swing: 0,
      jitter: 0,
      velVar: 0,
    };
  }

  connectedCallback() {
    WebAudioStepSeq.#injectCSS();
    this._ro = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width;
      // Most phones land in the 220-350px range once page/section padding is
      // subtracted — keep those at 8-per-row (2 rows) rather than dropping to
      // 4 (4 rows), which is what made steps feel bunched up. Compact mode
      // (data-compact) is what actually makes 8-wide legible at that width by
      // hiding the secondary per-step controls.
      const cols = w < 180 ? 4 : w < 650 ? 8 : 16;
      this.style.setProperty("--seq-cols", cols);
    });
    this._ro.observe(this);
  }

  disconnectedCallback() {
    this._ro?.disconnect();
  }

  /**
   * @param {object} options
   * @param {Array<{active: boolean, note: number, accent?: boolean, probability?: number, ratchet?: number, conditions?: string}>} options.steps
   * @param {Array<[string, number]>} [options.noteOptions]  [[name, midi], ...]
   * @param {boolean} [options.accent]   Show accent checkbox column
   * @param {boolean} [options.probability] Show probability slider column
   * @param {boolean} [options.ratchet] Show ratchet selector column
   * @param {boolean} [options.conditions] Show conditions selector column
   * @param {boolean} [options.patternControls] Show pattern-level controls (playEvery, rotation)
   * @param {string}  [options.color]    CSS color for the active/highlight state
   * @param {string}  [options.stepClass] Extra class applied to each step cell
   */
  init({
    steps,
    noteOptions = [],
    accent = false,
    probability = false,
    ratchet = false,
    conditions = false,
    patternControls = false,
    color,
    stepClass,
  } = {}) {
    WebAudioStepSeq.#injectCSS();
    const flags = { accent, probability, ratchet, conditions };
    this._steps = steps.map((s) => cloneStepObj(s, flags));
    this._hasAccent = accent;
    this._hasProbability = probability;
    this._hasRatchet = ratchet;
    this._hasConditions = conditions;
    this._patternControls = patternControls;
    if (color) this.style.setProperty("--seq-color", color);
    this._noteOptions = noteOptions;
    this._notesVisible = noteOptions.length > 0;
    if (this._notesVisible) {
      for (let i = 0; i < this._steps.length; i++) this._ensureStepNote(i);
    }
    if (stepClass) this._stepClass = stepClass;
    this._initialized = true;
    this._lastSnapshot = this._steps.map((s) => (s.locks ? { ...s, locks: { ...s.locks } } : { ...s }));
    this._render(noteOptions);
  }

  _render(noteOptions) {
    this.innerHTML = "";
    this._stepEls = [];
    this._onBtns = [];
    this._noteSelects = [];
    this._accentChks = [];
    this._probabilityInputs = [];
    this._ratchetSelects = [];
    this._conditionSelects = [];

    this._steps.forEach((step, i) => {
      const el = document.createElement("div");
      el.className = `wass-step ${this._stepClass}`;
      if (i % 4 === 0) el.setAttribute("data-beat", "");
      if (i > 0 && i % BAR_STEPS === 0) el.setAttribute("data-bar-start", "");

      // Step number
      const num = document.createElement("div");
      num.className = "wass-num";
      num.textContent = i + 1;
      el.appendChild(num);

      // On/off button
      const onBtn = document.createElement("button");
      onBtn.className = `wass-on${step.active ? " on" : ""}`;
      onBtn.innerHTML = icon("circle", { filled: !!step.active });
      onBtn.dataset.ic = step.active ? "1" : "0";
      onBtn.addEventListener("click", () => this.toggleStep(i));
      el.appendChild(onBtn);
      this._onBtns.push(onBtn);

      // Note select
      const noteSelect = document.createElement("select");
      noteSelect.className = "wass-note";
      if (!noteOptions.length) noteSelect.style.display = "none";
      this._syncNoteSelect(noteSelect, step, i);
      noteSelect.addEventListener("change", () => {
        this._steps[i].note = parseInt(noteSelect.value);
        this._dispatch(i);
      });
      el.appendChild(noteSelect);
      this._noteSelects.push(noteSelect);

      // Accent toggle switch (optional)
      if (this._hasAccent) {
        const accLabel = document.createElement("label");
        accLabel.className = "wam-check wam-check-compact wass-accent";
        accLabel.setAttribute("data-tooltip", "Accent — louder with stronger filter sweep");
        const accChk = document.createElement("input");
        accChk.type = "checkbox";
        accChk.checked = !!step.accent;
        accChk.addEventListener("change", () => {
          this._steps[i].accent = accChk.checked;
          this._dispatch(i);
        });
        const accText = document.createElement("span");
        accText.textContent = "Acc";
        accLabel.append(accChk, accText);
        el.appendChild(accLabel);
        this._accentChks.push(accChk);
      }

      // Probability slider (optional)
      if (this._hasProbability) {
        const probLabel = document.createElement("label");
        probLabel.className = "wass-probability";
        probLabel.title = "Fire probability (0–100%) — drag or click to type";
        const probInput = document.createElement("wam-slider");
        probInput.className = "wass-prob";
        probInput.setAttribute("size", "xs");
        probInput.setAttribute("param", "probability");
        probInput.setAttribute("label", "prob");
        probInput.setAttribute("min", "0");
        probInput.setAttribute("max", "100");
        probInput.setAttribute("step", "1");
        probInput.setAttribute("unit", "%");
        probInput.setAttribute("default", "100");
        probInput.setAttribute("data-no-undo", "");
        probInput.value = Math.round((step.probability ?? 1) * 100);
        probInput.addEventListener("slider-input", (e) => {
          this._steps[i].probability = e.detail.value / 100;
          this._dispatch(i);
        });
        probLabel.appendChild(probInput);
        el.appendChild(probLabel);
        this._probabilityInputs.push(probInput);
      }

      // Ratchet slider (optional)
      if (this._hasRatchet) {
        const ratchetLabel = document.createElement("label");
        ratchetLabel.className = "wass-ratchet";
        ratchetLabel.setAttribute("data-tooltip", "Ratchet — subdivide trigger into repeats (1×–3×)");
        const ratchetInput = document.createElement("wam-slider");
        ratchetInput.className = "wass-ratchet-slider";
        ratchetInput.setAttribute("size", "xs");
        ratchetInput.setAttribute("param", "ratchet");
        ratchetInput.setAttribute("label", "ratch");
        ratchetInput.setAttribute("min", "1");
        ratchetInput.setAttribute("max", "3");
        ratchetInput.setAttribute("step", "1");
        ratchetInput.setAttribute("unit", "x");
        ratchetInput.setAttribute("default", "1");
        ratchetInput.setAttribute("data-no-undo", "");
        ratchetInput.value = step.ratchet ?? 1;
        const commitRat = (val) => {
          const ratchet = Math.max(1, Math.min(3, Math.round(Number(val)) || 1));
          if (this._steps[i].ratchet === ratchet) return;
          this._steps[i].ratchet = ratchet;
          this._dispatch(i);
        };
        ratchetInput.addEventListener("slider-input", (e) => commitRat(e.detail.value));
        ratchetInput.addEventListener("change", () => commitRat(ratchetInput.value));
        ratchetLabel.appendChild(ratchetInput);
        el.appendChild(ratchetLabel);
        this._ratchetSelects.push(ratchetInput);
      }

      // Conditions selector (optional)
      if (this._hasConditions) {
        const condSelect = document.createElement("select");
        condSelect.className = "wass-conditions";
        condSelect.title = "Trig condition — fires on pass X of every Y bars (X:Y)";
        this._syncConditionSelect(condSelect, step);
        condSelect.addEventListener("change", () => {
          this._steps[i].conditions = condSelect.value;
          this._dispatch(i);
        });
        el.appendChild(condSelect);
        this._conditionSelects.push(condSelect);
      }

      this.appendChild(el);
      this._stepEls.push(el);
    });
    this._renderBars();

    // Pattern-level controls (optional)
    if (this._patternControls) {
      const controlsDiv = document.createElement("div");
      controlsDiv.className = "wass-pattern-controls";

      // Play every N bars
      const playEveryDiv = document.createElement("div");
      playEveryDiv.className = "wass-pattern-control";
      const playEveryInput = document.createElement("wam-slider");
      playEveryInput.setAttribute("size", "xs");
      playEveryInput.setAttribute("param", "playEvery");
      playEveryInput.setAttribute("label", "Play");
      playEveryInput.setAttribute("min", "1");
      playEveryInput.setAttribute("max", "16");
      playEveryInput.setAttribute("step", "1");
      playEveryInput.setAttribute("default", "1");
      playEveryInput.value = this._patternParams.playEvery;
      playEveryInput.addEventListener("slider-input", (e) => {
        this._patternParams.playEvery = Math.round(e.detail.value);
        this._dispatchPatternChange();
      });
      const playEveryOf = document.createElement("span");
      playEveryOf.textContent = "of N bars";
      playEveryDiv.append(playEveryInput, playEveryOf);
      controlsDiv.appendChild(playEveryDiv);

      // Rotation offset
      const rotationDiv = document.createElement("div");
      rotationDiv.className = "wass-pattern-control";
      const rotationInput = document.createElement("wam-slider");
      rotationInput.setAttribute("size", "xs");
      rotationInput.setAttribute("param", "rotationOffset");
      rotationInput.setAttribute("label", "Rotate");
      rotationInput.setAttribute("min", "0");
      rotationInput.setAttribute("max", "15");
      rotationInput.setAttribute("step", "1");
      rotationInput.setAttribute("default", "0");
      rotationInput.value = this._patternParams.rotationOffset;
      rotationInput.addEventListener("slider-input", (e) => {
        this._patternParams.rotationOffset = Math.round(e.detail.value);
        this._dispatchPatternChange();
      });
      const rotationSteps = document.createElement("span");
      rotationSteps.textContent = "steps every";
      const rotationIntervalInput = document.createElement("wam-slider");
      rotationIntervalInput.setAttribute("size", "xs");
      rotationIntervalInput.setAttribute("param", "rotationIntervalBars");
      rotationIntervalInput.setAttribute("label", "Every");
      rotationIntervalInput.setAttribute("min", "1");
      rotationIntervalInput.setAttribute("max", "16");
      rotationIntervalInput.setAttribute("step", "1");
      rotationIntervalInput.setAttribute("default", "1");
      rotationIntervalInput.value = this._patternParams.rotationIntervalBars;
      rotationIntervalInput.addEventListener("slider-input", (e) => {
        this._patternParams.rotationIntervalBars = Math.round(e.detail.value);
        this._dispatchPatternChange();
      });
      const rotationBars = document.createElement("span");
      rotationBars.textContent = "bars";
      rotationDiv.append(rotationInput, rotationSteps, rotationIntervalInput, rotationBars);
      controlsDiv.appendChild(rotationDiv);

      this.appendChild(controlsDiv);
    }
  }

  // ---- Bars (32/64-step patterns) ----

  /** Number of 16-step bars in the pattern. */
  get barCount() {
    return Math.max(1, Math.ceil(this._steps.length / BAR_STEPS));
  }

  /** The bar being shown/edited (0-based). */
  get bar() {
    return this._bar;
  }

  /** Index of the first step on the shown bar. Hardware maps its 16 buttons/pads from here. */
  get pageOffset() {
    return this._bar * BAR_STEPS;
  }

  /** When on, the shown bar follows the playhead. */
  get follow() {
    return this._follow;
  }
  set follow(v) {
    this._follow = !!v;
    this._followBtn?.toggleAttribute("data-active", this._follow);
    if (this._follow && this._playBar >= 0) this.setBar(this._playBar);
  }

  /** Show bar `b`; emits `step-page-change` { bar, offset } so hardware repaints. */
  setBar(b) {
    const next = Math.max(0, Math.min(this.barCount - 1, b | 0));
    if (next === this._bar) return;
    this._bar = next;
    this._applyBar();
    this.dispatchEvent(new CustomEvent("step-page-change", { bubbles: true, detail: { bar: next, offset: this.pageOffset } }));
  }

  _renderBars() {
    this._barsEl?.remove();
    this._barsEl = null;
    this._barBtns = [];
    this._followBtn = null;
    if (this._bar >= this.barCount) this._bar = this.barCount - 1;
    this._applyBar();
  }

  _applyBar() {
    // Render all 16-step rows stacked vertically in the grid (hardware barCount/bar paging stays intact).
    this._stepEls.forEach((el) => {
      el.hidden = false;
    });
    this._paintBars();
  }

  _paintBars() {
    if (!this._barBtns?.length) return;
    this._barBtns.forEach((btn, b) => {
      btn.toggleAttribute("data-active", b === this._bar);
      btn.toggleAttribute("data-playing", b === this._playBar);
      const from = b * BAR_STEPS;
      btn.toggleAttribute("data-has", this._steps.slice(from, from + BAR_STEPS).some((s) => s?.active));
    });
  }

  _dispatch(stepIndex) {
    this._paintBars();
    // `before` = the step as of the previous edit/load, so undo can restore it.
    const clone = (s) => (s ? (s.locks ? { ...s, locks: { ...s.locks } } : { ...s }) : null);
    const before = clone(this._lastSnapshot?.[stepIndex]);
    const current = clone(this._steps[stepIndex]);
    if (this._lastSnapshot && current) this._lastSnapshot[stepIndex] = clone(current);
    this.dispatchEvent(
      new CustomEvent("step-change", {
        bubbles: true,
        detail: { index: stepIndex, step: current, before },
      }),
    );
  }

  _dispatchPatternChange() {
    this.dispatchEvent(
      new CustomEvent("pattern-change", {
        bubbles: true,
        detail: { params: { ...this._patternParams } },
      }),
    );
  }

  // ---- Public API ----

  /** Returns a snapshot copy of all step data. */
  get steps() {
    return this._steps.map((s) => (s.locks ? { ...s, locks: { ...s.locks } } : { ...s }));
  }

  /** Replace all step data and re-render the UI. */
  set steps(newSteps) {
    if (!this._initialized) return;
    const oldLength = this._steps.length;
    const newLength = newSteps.length;

    const flags = {
      accent: this._hasAccent,
      probability: this._hasProbability,
      ratchet: this._hasRatchet,
      conditions: this._hasConditions,
    };
    this._steps = newSteps.map((s) => cloneStepObj(s, flags));
    if (this._notesVisible && this._noteOptions.length) {
      for (let i = 0; i < this._steps.length; i++) this._ensureStepNote(i);
    }

    if (oldLength !== newLength) {
      this._render(this._noteOptions);
    } else {
      this._steps.forEach((_step, i) => this._syncStepCell(i));
      this._paintBars();
    }
    this._lastSnapshot = this._steps.map((s) => (s.locks ? { ...s, locks: { ...s.locks } } : { ...s }));
    // Views over these steps (piano roll) follow along. Not "step-change": that one means a user edit.
    this.dispatchEvent(new CustomEvent("steps-replace"));
  }

  /**
   * Update note select options (e.g. when root/scale changes).
   * Snaps each step's note to the nearest available MIDI value.
   * @param {Array<[string, number]>} opts  [[name, midi], ...]
   */
  setNoteOptions(opts) {
    if (!opts || !opts.length) {
      // Hide note selects when no options (e.g. drum / non-melodic sampler mode)
      this._notesVisible = false;
      this._noteSelects.forEach((sel) => {
        sel.style.display = "none";
      });
      this.dispatchEvent(new CustomEvent("note-options-change", { bubbles: true, detail: { noteOptions: [], visible: false } }));
      return;
    }
    this._notesVisible = true;
    this._noteOptions = opts;
    const vals = opts.map(([, m]) => m);
    this._noteSelects.forEach((sel, i) => {
      sel.style.display = "";
      const parsed = parseInt(sel.value, 10);
      const stepNote = Number(this._steps[i]?.note);
      const prev = Number.isFinite(parsed) ? parsed : (Number.isFinite(stepNote) ? stepNote : 60);
      this._steps[i].note = snapMidiToScaleOpts(prev, vals);
      const inUse = this._filledMenus.delete(sel) && sel === document.activeElement;
      this._syncNoteSelect(sel, this._steps[i], i);
      if (inUse) this._fillMenu(sel);
    });
    this._lastSnapshot = this._steps.map((s) => (s.locks ? { ...s, locks: { ...s.locks } } : { ...s }));
    this.dispatchEvent(new CustomEvent("note-options-change", { bubbles: true, detail: { noteOptions: opts, visible: true } }));
  }

  /** Available `[label, midi]` note options for melodic tracks (empty for drum/perc). */
  get noteOptions() {
    return [...this._noteOptions];
  }

  /** Per-step feature flags configured on this sequencer. */
  get capabilities() {
    return {
      notes: this._notesVisible && this._noteOptions.length > 0,
      accent: this._hasAccent,
      probability: this._hasProbability,
      ratchet: this._hasRatchet,
      conditions: this._hasConditions,
    };
  }

  /**
   * Patch one step (`{ active?, note?, accent?, probability?, ratchet?, conditions? }`),
   * sync its DOM cell, and emit `step-change` so pattern storage & other views stay in sync.
   */
  updateStep(i, patch) {
    const step = this._steps[i];
    if (!step || !patch) return false;
    if ("active" in patch) step.active = !!patch.active;
    if ("note" in patch && Number.isFinite(patch.note)) step.note = patch.note;
    if (this._hasAccent && "accent" in patch) step.accent = !!patch.accent;
    if (this._hasProbability && "probability" in patch) {
      step.probability = Math.max(0, Math.min(1, Number(patch.probability)));
    }
    if (this._hasRatchet && "ratchet" in patch) step.ratchet = Number(patch.ratchet) || 1;
    if (this._hasConditions && "conditions" in patch) {
      step.conditions = normalizeCondition(patch.conditions);
    }
    if ("length" in patch) {
      const len = cleanLength(patch.length);
      if (len) step.length = len;
      else delete step.length;
    }
    if ("locks" in patch) {
      const locks = cleanLocks(patch.locks);
      if (locks) step.locks = locks;
      else delete step.locks;
    }
    if (step.active) this._ensureStepNote(i);
    this._syncStepCell(i);
    this._dispatch(i);
    return true;
  }

  /**
   * Toggle a step on/off programmatically (same as clicking it). Lets external
   * controllers (e.g. the Launch Control XL's 16 buttons) drive the pattern.
   * @param {number} i
   */
  toggleStep(i) {
    if (!this._steps[i]) return;
    this._steps[i].active = !this._steps[i].active;
    if (this._steps[i].active) this._ensureStepNote(i);
    this._syncStepCell(i);
    this._dispatch(i);
  }

  _fallbackNote(index) {
    if (!this._noteOptions.length) return undefined;
    const validSet = new Set(this._noteOptions.map(([, m]) => m));
    for (let j = index - 1; j >= 0; j--) {
      const n = Number(this._steps[j]?.note);
      if (Number.isFinite(n) && validSet.has(n)) return n;
    }
    for (let j = index + 1; j < this._steps.length; j++) {
      const n = Number(this._steps[j]?.note);
      if (Number.isFinite(n) && validSet.has(n)) return n;
    }
    return this._noteOptions[0][1];
  }

  _ensureStepNote(i) {
    if (!this._notesVisible || !this._noteOptions.length) return;
    const step = this._steps[i];
    if (!step) return;
    const n = Number(step.note);
    if (step.note == null || !Number.isFinite(n)) {
      step.note = this._fallbackNote(i);
    }
  }

  /**
   * Give a note / condition menu its full list, the first time it's touched or focused.
   * Building them all up front was a fifth of a big song's page elements.
   */
  _fillMenu(sel) {
    if (!sel || this._filledMenus.has(sel)) return;
    const i = this._noteSelects.indexOf(sel);
    if (i >= 0) {
      if (!this._notesVisible || !this._noteOptions.length) return;
      this._filledMenus.add(sel);
      sel.replaceChildren(...this._noteOptions.map(([name, midi]) => new Option(name, midi)));
      this._syncNoteSelect(sel, this._steps[i], i);
      return;
    }
    const c = this._conditionSelects.indexOf(sel);
    if (c < 0) return;
    this._filledMenus.add(sel);
    sel.replaceChildren();
    for (const group of CONDITION_GROUPS) {
      const parent = group.label
        ? sel.appendChild(Object.assign(document.createElement("optgroup"), { label: group.label }))
        : sel;
      for (const val of group.options) parent.appendChild(new Option(conditionLabel(val), val));
    }
    this._syncConditionSelect(sel, this._steps[c]);
  }

  _syncConditionSelect(sel, step) {
    const value = normalizeCondition(step.conditions);
    if (this._filledMenus.has(sel)) sel.value = value;
    else setOnlyOption(sel, value, conditionLabel(value));
  }

  _syncNoteSelect(sel, step, i) {
    if (!sel || !this._notesVisible || !this._noteOptions.length) return;
    this._ensureStepNote(i);
    if (!this._filledMenus.has(sel)) {
      const midi = Number(step.note);
      const known = this._noteOptions.find(([, m]) => m === midi);
      const opt = setOnlyOption(sel, step.note, known ? known[0] : formatCustomNoteLabel(midi, this._noteOptions));
      opt.toggleAttribute("data-custom-note", !known);
      return;
    }
    for (const prevCustom of sel.querySelectorAll("option[data-custom-note]")) {
      prevCustom.remove();
    }
    const midi = Number(step.note);
    if (Number.isFinite(midi) && !this._noteOptions.some(([, m]) => m === midi)) {
      const customOpt = document.createElement("option");
      customOpt.value = String(midi);
      customOpt.textContent = formatCustomNoteLabel(midi, this._noteOptions);
      customOpt.setAttribute("data-custom-note", "1");
      const nextBigger = [...sel.options].find((o) => Number(o.value) > midi);
      if (nextBigger) sel.insertBefore(customOpt, nextBigger);
      else sel.appendChild(customOpt);
    }
    sel.value = String(step.note);
  }

  /** Update one step cell's controls from its current data (no re-render). */
  _syncStepCell(i) {
    const step = this._steps[i];
    if (!step) return;
    const btn = this._onBtns[i];
    if (btn) {
      btn.className = `wass-on${step.active ? " on" : ""}`;
      const ic = step.active ? "1" : "0";
      if (btn.dataset.ic !== ic) {
        btn.dataset.ic = ic;
        btn.innerHTML = icon("circle", { filled: !!step.active });
      }
    }
    const sel = this._noteSelects[i];
    if (sel) this._syncNoteSelect(sel, step, i);
    const chk = this._accentChks[i];
    if (chk) chk.checked = !!step.accent;
    const probInput = this._probabilityInputs[i];
    if (probInput && !probInput.editing && !probInput.dragging) {
      probInput.value = Math.round((step.probability ?? 1) * 100);
    }
    const ratchetSel = this._ratchetSelects[i];
    if (ratchetSel && !ratchetSel.editing && !ratchetSel.dragging) {
      ratchetSel.value = step.ratchet ?? 1;
    }
    const condSel = this._conditionSelects[i];
    if (condSel) this._syncConditionSelect(condSel, step);
  }

  /**
   * Highlight the currently playing step; pass -1 to clear all.
   * @param {number} i
   */
  setActiveStep(i) {
    this.activeStep = i;
    this._stepEls.forEach((el, idx) => el.classList.toggle("wass-active", idx === i));
    const playBar = i >= 0 ? Math.floor(i / BAR_STEPS) : -1;
    if (playBar !== this._playBar) {
      this._playBar = playBar;
      if (this._follow && playBar >= 0) this.setBar(playBar);
      this._paintBars();
    }
    // Let external listeners (e.g. hardware LED playhead) follow the position.
    this.dispatchEvent(new CustomEvent("step-active", { bubbles: true, detail: { index: i } }));
  }

  /**
   * Get pattern-level parameters (playEvery, rotation, etc.)
   * @returns {object} {playEvery, rotationOffset, rotationIntervalBars}
   */
  getPatternParams() {
    return { ...this._patternParams };
  }

  /**
   * Set pattern-level parameters and update UI.
   * @param {object} params
   * @param {number} [params.playEvery] Play every N bars
   * @param {number} [params.rotationOffset] Rotate by N steps
   * @param {number} [params.rotationIntervalBars] Update rotation every M bars
   */
  setPatternParams(params) {
    if (params.playEvery != null) this._patternParams.playEvery = params.playEvery;
    if (params.rotationOffset != null) this._patternParams.rotationOffset = params.rotationOffset;
    if (params.rotationIntervalBars != null) this._patternParams.rotationIntervalBars = params.rotationIntervalBars;
    if (params.swing != null) this._patternParams.swing = params.swing;
    if (params.jitter != null) this._patternParams.jitter = params.jitter;
    if (params.velVar != null) this._patternParams.velVar = params.velVar;
  }

  /**
   * Compact display mode — hides the secondary per-step controls (note
   * select, accent, probability, ratchet, conditions) via CSS so each cell
   * shrinks to just the step number + on/off toggle. Doesn't touch step data.
   */
  get compact() {
    return this.hasAttribute("data-compact");
  }

  set compact(v) {
    this.toggleAttribute("data-compact", !!v);
  }

  /**
   * Physically rotate the step array left by N positions and update the UI.
   * Step 0 becomes step (length - n), etc. This makes the visual pattern
   * always reflect what's actually playing.
   * @param {number} n  Number of positions to rotate left
   */
  rotate(n) {
    if (!this._steps.length || n === 0) return;
    const len = this._steps.length;
    const offset = ((n % len) + len) % len; // normalize to positive
    this._steps = [...this._steps.slice(offset), ...this._steps.slice(0, offset)];
    // Update UI in place
    this._steps.forEach((_step, i) => this._syncStepCell(i));
    this.dispatchEvent(new CustomEvent("step-change", { bubbles: true, detail: { rotated: n } }));
  }
}

customElements.define("wam-step-seq", WebAudioStepSeq);
