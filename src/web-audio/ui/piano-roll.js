/**
 * `<wam-piano-roll>` — Alternate piano-roll / slice-lane sequencer grid over `<wam-step-seq>`.
 *
 * Operates directly on the paired `<wam-step-seq>` instance via `updateStep()` and
 * `noteOptions` / `capabilities`, so `<wam-step-seq>`, A–D pattern storage,
 * Launchpad/Launchkey, Tracker, and global Undo stay 100% in sync with zero extra state.
 *
 * Includes a range/mode/transpose toolbar (pitched mode), direct horizontal note-length
 * drawing and tail resizing, crosshair hover highlight, themed floating note tooltips,
 * piano-key drag auditioning, keyboard shortcuts, and a Selected-Step Properties Inspector.
 */
import { CONDITION_GROUPS, conditionLabel, normalizeCondition } from "../global/sequencer-conditions.js";
import { NOTE_NAMES } from "../global/scales.js";
import { lockableParams, isNumeric, optionLabel } from "../global/param-schema.js";
import { FX_LOCK_PARAMS, FX_LOCK_BY_KEY, FX_LOCK_PREFIX } from "../fx/fx-chain.js";
import { createCtrl } from "./controls-factory.js";
import { showFloatTip, hideFloatTip } from "./float-tip.js";
import "./slider.js";
import { injectPianoRollCSS } from "./piano-roll-css.js";

const MIN_MIDI = 12; // C0
const MAX_MIDI = 108; // C8

function midiLabel(midi) {
  const rounded = Math.round(midi);
  return `${NOTE_NAMES[((rounded % 12) + 12) % 12]}${Math.floor(rounded / 12) - 1}`;
}

function formatLockVal(def, val) {
  if (!isNumeric(def)) {
    const idx = def.options?.indexOf(val) ?? -1;
    return idx >= 0 ? optionLabel(def, idx) : String(val);
  }
  const n = Number(val);
  if (!Number.isFinite(n)) return String(val);
  if (def.fxParam === "filterSweep") {
    if (Math.abs(n) < 0.01) return "0";
    return n < 0 ? `LP ${Math.round(-n * 100)}%` : `HP ${Math.round(n * 100)}%`;
  }
  if (def.unit === "%") return `${Math.round(n * 100)}%`;
  if (def.unit === "dB") return `${n > 0 ? "+" : ""}${Number(n.toFixed(1))} dB`;
  return Math.abs(n) >= 100 ? String(Math.round(n)) : String(Number(n.toFixed(2)));
}

function isFxLockKey(param) {
  return typeof param === "string" && param.startsWith(FX_LOCK_PREFIX);
}

export default class WebAudioPianoRoll extends HTMLElement {
  constructor() {
    super();
    this._seq = null;
    this._instrument = null;
    this._fxChainSource = null;
    this._lockableDefs = [];
    this._onAudition = null;
    this._onTranspose = null;
    this._selectedStep = 0;
    this._activeStep = -1;
    this._builtKey = "";
    this._drag = null; // { kind: "draw" | "resize" | "paint" | "erase", startStep, startMidi, pointerId?, lastLen?, lastAuditionMidi? }
    this._auditioningKeys = false;
    this._auditionPointerId = null;
    this._cellMap = new Map(); // `${midi}:${step}` -> HTMLButtonElement
    this._rowEls = new Map(); // midi -> HTMLElement[] (row label + cells)
    this._tailOwner = new Map(); // `${midi}:${step}` -> ownerStep
    this._hoverMidi = null;
    this._hoverStep = null;
    this._stepHeads = [];
    this._propsEls = {};
    this._toolbarEls = {};
    this._lockChipsKey = "";
    this._lockChipControls = new Map();
    this._rows = [];
    this._rowLabelEls = [];
    this._scalePcs = new Set();
    this._effMin = MIN_MIDI;
    this._effMax = MAX_MIDI;
    this._octDown = 0;
    this._octUp = 0;
    this._chromatic = false;
    this._scrollEl = null;
    this._scrollRaf = null;
    this._isSliceMode = false;
    this._slicePrefix = "S";

    this._onPointerUp = (e) => {
      const pid = e?.pointerId;
      let cleared = false;
      if (this._drag && (this._drag.pointerId == null || pid == null || this._drag.pointerId === pid)) {
        this._drag = null;
        this.removeAttribute("data-resizing");
        cleared = true;
      }
      if (this._auditioningKeys && (this._auditionPointerId == null || pid == null || this._auditionPointerId === pid)) {
        this._auditioningKeys = false;
        this._auditionPointerId = null;
        cleared = true;
      }
      if (cleared || !e) hideFloatTip(this);
    };

    this._onKeyDown = (e) => {
      if (this.hidden || !this._seq) return;
      if (e.target?.closest?.("input, select, textarea, wam-slider, [contenteditable]")) return;
      const steps = this._seq.steps ?? [];
      if (!steps.length) return;
      const s = this._selectedStep;
      const cur = steps[s];

      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        const dir = e.key === "ArrowRight" ? 1 : -1;
        if (e.shiftKey) {
          if (!cur?.active) return;
          e.preventDefault();
          const maxLen = Math.max(1, Math.min(16, steps.length - s));
          const curLen = Math.max(1, Math.min(16, Math.round(Number(cur.length) || 1)));
          const nextLen = Math.max(1, Math.min(maxLen, curLen + dir));
          if (nextLen !== curLen) {
            this._seq.updateStep(s, { length: nextLen });
          }
          return;
        }
        e.preventDefault();
        this.selectStep(s + dir);
        return;
      }

      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        if (!cur?.active) return;
        const dir = e.key === "ArrowUp" ? -1 : 1;
        if (e.shiftKey && !this._isSliceMode) {
          e.preventDefault();
          const curNote = Number.isFinite(Number(cur.note)) ? Math.round(Number(cur.note)) : 60;
          const nextMidi = Math.max(MIN_MIDI, Math.min(MAX_MIDI, curNote + (e.key === "ArrowUp" ? 12 : -12)));
          if (nextMidi !== cur.note) {
            this._seq.updateStep(s, { active: true, note: nextMidi });
            this._onAudition?.(nextMidi);
            this.sync();
            if (!this._activeNotesInView()) this.scrollToActiveNotes();
          }
          return;
        }
        const idx = this._rows.findIndex(([, m]) => m === cur.note);
        if (idx < 0) return;
        const nextIdx = idx + dir;
        if (nextIdx < 0 || nextIdx >= this._rows.length) return;
        e.preventDefault();
        const nextMidi = this._rows[nextIdx][1];
        this._seq.updateStep(s, { active: true, note: nextMidi });
        this._onAudition?.(nextMidi);
        return;
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        if (!cur?.active) return;
        e.preventDefault();
        this._seq.updateStep(s, { active: false });
      }
    };
    this._stopControlBubble = (e) => e.stopPropagation();
  }

  connectedCallback() {
    injectPianoRollCSS();
    if (!this.hasAttribute("tabindex")) this.setAttribute("tabindex", "0");
    window.addEventListener("pointerup", this._onPointerUp);
    window.addEventListener("pointercancel", this._onPointerUp);
    this.addEventListener("keydown", this._onKeyDown);
    this.addEventListener("slider-input", this._stopControlBubble);
    this.addEventListener("knob-input", this._stopControlBubble);
    if (this._seq) this.sync();
  }

  disconnectedCallback() {
    window.removeEventListener("pointerup", this._onPointerUp);
    window.removeEventListener("pointercancel", this._onPointerUp);
    this.removeEventListener("keydown", this._onKeyDown);
    this.removeEventListener("slider-input", this._stopControlBubble);
    this.removeEventListener("knob-input", this._stopControlBubble);
    if (this._scrollRaf != null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this._scrollRaf);
      this._scrollRaf = null;
    }
    this._drag = null;
    this._auditioningKeys = false;
    this._auditionPointerId = null;
    this.removeAttribute("data-resizing");
    this._setHoverRow(null);
    this._setHoverCol(null);
    hideFloatTip(this);
  }

  _setHoverRow(midi) {
    const next = midi == null || !Number.isFinite(Number(midi)) ? null : Number(midi);
    if (next === this._hoverMidi) return;
    const prevEls = this._rowEls.get(this._hoverMidi);
    if (prevEls) {
      for (const el of prevEls) el.removeAttribute("data-row-hover");
    }
    this._hoverMidi = next;
    const nextEls = this._rowEls.get(next);
    if (nextEls) {
      for (const el of nextEls) el.setAttribute("data-row-hover", "");
    }
  }

  _setHoverCol(step) {
    const next = step == null || !Number.isFinite(Number(step)) ? null : Number(step);
    if (next === this._hoverStep) return;
    if (this._hoverStep != null && this._stepHeads[this._hoverStep]) {
      this._stepHeads[this._hoverStep].removeAttribute("data-col-hover");
    }
    this._hoverStep = next;
    if (next != null && this._stepHeads[next]) {
      this._stepHeads[next].setAttribute("data-col-hover", "");
    }
  }

  get selectedStep() {
    return this._selectedStep;
  }

  _getFxChain() {
    return typeof this._fxChainSource === "function" ? this._fxChainSource() : this._fxChainSource;
  }

  _lookupLockDef(param) {
    if (isFxLockKey(param)) return FX_LOCK_BY_KEY.get(param) ?? null;
    return this._lockableDefs.find((d) => d.param === param) ?? null;
  }

  _noteLabelForMidi(midi) {
    const found = this._rows.find(([, m]) => m === midi);
    if (found) return found[0];
    if (this._isSliceMode) return `${this._slicePrefix}${Math.max(1, Math.round(midi) - 47)}`;
    return midiLabel(midi);
  }

  _formatStepTooltip(stepIdx) {
    const steps = this._seq?.steps ?? [];
    const step = steps[stepIdx];
    if (!step) return "";
    const noteLbl = this._noteLabelForMidi(Number(step.note));
    const len = Math.max(1, Math.min(16, Math.round(Number(step.length) || 1)));
    const endStep = Math.min(steps.length - 1, stepIdx + len - 1);
    const spanText = len > 1
      ? `Steps ${stepIdx + 1}\u2013${endStep + 1} (${len} steps)`
      : `Step ${stepIdx + 1}`;
    const lines = [`${noteLbl} \u00b7 ${spanText}`];

    const mods = [];
    if (step.accent) mods.push("Accent");
    if (step.probability != null && step.probability < 1) {
      mods.push(`Prob ${Math.round(step.probability * 100)}%`);
    }
    if ((step.ratchet ?? 1) > 1) mods.push(`Ratchet ${step.ratchet}\u00d7`);
    const cond = normalizeCondition(step.conditions);
    if (cond && cond !== "off") mods.push(`Cond ${conditionLabel(cond)}`);
    if (mods.length) lines.push(mods.join(" \u00b7 "));

    if (step.locks && typeof step.locks === "object") {
      const entries = Object.entries(step.locks);
      if (entries.length) {
        const formatted = entries.slice(0, 4).map(([param, val]) => {
          const isFx = isFxLockKey(param);
          const def = this._lookupLockDef(param);
          const name = def?.label ?? def?.fxParam ?? param;
          const valStr = def ? formatLockVal(def, val) : String(val);
          return `${isFx ? "FX " : ""}${name} ${valStr}`;
        });
        if (entries.length > 4) formatted.push(`+${entries.length - 4} more`);
        lines.push(`Locks: ${formatted.join(", ")}`);
      }
    }
    return lines.join("\n");
  }

  _showStepTooltip(anchorEl, stepIdx) {
    const text = this._formatStepTooltip(stepIdx);
    if (text) showFloatTip(anchorEl, text, this);
  }

  _transposePattern(semitones) {
    const delta = Math.round(Number(semitones) || 0);
    if (!delta || !this._seq) return;
    if (this._onTranspose) {
      this._onTranspose(delta);
    } else {
      const steps = this._seq.steps ?? [];
      let changed = false;
      const next = steps.map((s) => {
        const copy = s.locks ? { ...s, locks: { ...s.locks } } : { ...s };
        if (copy.active && Number.isFinite(Number(copy.note))) {
          const clamped = Math.max(MIN_MIDI, Math.min(MAX_MIDI, Math.round(Number(copy.note)) + delta));
          if (clamped !== copy.note) {
            copy.note = clamped;
            changed = true;
          }
        }
        return copy;
      });
      if (changed) this._seq.steps = next;
    }
    this.sync();
    if (!this._activeNotesInView()) this.scrollToActiveNotes();
  }

  bind(seq, { color = null, instrument = null, fxChain = null, onAudition = null, onTranspose = null } = {}) {
    // Follow every code-side step replacement (randomize, evolve, rotate, undo…), batched to one sync
    // per task. Hidden: skip it; showing the roll syncs anyway.
    this._seq?.removeEventListener("steps-replace", this._onStepsReplace);
    this._onStepsReplace ??= () => {
      if (this._syncQueued) return;
      this._syncQueued = true;
      queueMicrotask(() => {
        this._syncQueued = false;
        if (!this.hidden) this.sync();
      });
    };
    seq.addEventListener("steps-replace", this._onStepsReplace);
    this._seq = seq;
    this._instrument = instrument;
    this._fxChainSource = fxChain;
    this._lockableDefs = lockableParams(instrument?.constructor?.PARAMS ?? []);
    this._onAudition = onAudition;
    this._onTranspose = onTranspose;
    if (color) this.style.setProperty("--seq-color", color);
    this._builtKey = "";
    this.sync();
  }

  selectStep(stepIdx) {
    const steps = this._seq?.steps ?? [];
    if (!steps.length) return;
    this._selectedStep = Math.max(0, Math.min(steps.length - 1, stepIdx | 0));
    this._paintSelectionAndPlayhead();
    this._syncPropsBar();
  }

  setActiveStep(stepIdx) {
    this._activeStep = stepIdx;
    for (let i = 0; i < this._stepHeads.length; i++) {
      this._stepHeads[i]?.toggleAttribute("data-playing", i === stepIdx);
    }
    for (const cell of this._cellMap.values()) {
      cell.toggleAttribute("data-playing", Number(cell.dataset.prStep) === stepIdx);
    }
  }

  sync() {
    if (!this._seq) return;
    injectPianoRollCSS();
    const opts = this._seq.noteOptions ?? [];
    const caps = this._seq.capabilities ?? {};
    const stepCount = this._seq.steps?.length || 16;
    if (this._selectedStep >= stepCount) this._selectedStep = 0;

    // Preserve ascending S1..S16 / C1..CN order for slicer lanes; reverse high-to-low for pitched notes.
    // Also surface any active out-of-scale / out-of-range MIDI notes so steps never vanish.
    const isSlice = opts.length > 0 && opts.every(([lbl]) => /^[SC]\d+$/i.test(lbl));
    this._isSliceMode = isSlice;
    this._slicePrefix = isSlice && opts[0][0][0].toUpperCase() === "C" ? "C" : "S";
    let rows;
    let scalePcs = new Set();

    if (isSlice) {
      const seenMidis = new Set(opts.map(([, m]) => m));
      const extras = [];
      for (const st of this._seq.steps ?? []) {
        const m = Number(st?.note);
        if (!st?.active || !Number.isFinite(m) || seenMidis.has(m)) continue;
        seenMidis.add(m);
        extras.push([`${this._slicePrefix}${Math.max(1, Math.round(m) - 47)}`, m]);
      }
      rows = extras.length
        ? [...opts, ...extras].sort((a, b) => a[1] - b[1])
        : [...opts];
      this._scalePcs = scalePcs;
    } else if (opts.length) {
      const optMidis = opts.map(([, m]) => m);
      const baseMin = Math.min(...optMidis);
      const baseMax = Math.max(...optMidis);
      scalePcs = new Set(optMidis.map((m) => ((Math.round(m) % 12) + 12) % 12));
      let effMin = Math.max(MIN_MIDI, baseMin - this._octDown * 12);
      let effMax = Math.min(MAX_MIDI, baseMax + this._octUp * 12);

      // Auto-expand octaves for active in-scale notes (or any note in chromatic mode).
      // Do NOT auto-expand for off-scale active notes in scale mode so they keep their `*` badge.
      for (const st of this._seq.steps ?? []) {
        const m = Number(st?.note);
        if (!st?.active || !Number.isFinite(m)) continue;
        const rounded = Math.round(m);
        const pc = ((rounded % 12) + 12) % 12;
        if (!this._chromatic && !scalePcs.has(pc)) continue;
        while (rounded < effMin && effMin > MIN_MIDI) effMin = Math.max(MIN_MIDI, effMin - 12);
        while (rounded > effMax && effMax < MAX_MIDI) effMax = Math.min(MAX_MIDI, effMax + 12);
      }

      this._scalePcs = scalePcs;
      this._effMin = effMin;
      this._effMax = effMax;

      const seenMidis = new Set();
      rows = [];
      for (let m = effMax; m >= effMin; m--) {
        const pc = ((m % 12) + 12) % 12;
        if (this._chromatic || scalePcs.has(pc)) {
          rows.push([midiLabel(m), m]);
          seenMidis.add(m);
        }
      }

      const extras = [];
      for (const st of this._seq.steps ?? []) {
        const m = Number(st?.note);
        if (!st?.active || !Number.isFinite(m) || seenMidis.has(m)) continue;
        seenMidis.add(m);
        extras.push([`${midiLabel(m)}*`, m]);
      }
      if (extras.length) {
        rows.push(...extras);
        rows.sort((a, b) => b[1] - a[1]);
      }
    } else {
      const seenMidis = new Set();
      const extras = [];
      for (const st of this._seq.steps ?? []) {
        const m = Number(st?.note);
        if (!st?.active || !Number.isFinite(m) || seenMidis.has(m)) continue;
        seenMidis.add(m);
        extras.push([`${midiLabel(m)}*`, m]);
      }
      rows = extras.sort((a, b) => b[1] - a[1]);
      this._scalePcs = scalePcs;
    }

    const sig = JSON.stringify({
      rows,
      stepCount,
      caps: [caps.accent, caps.probability, caps.ratchet, caps.conditions],
      lockCount: this._lockableDefs.length,
      hasFxChain: Boolean(this._getFxChain()),
      octDown: this._octDown,
      octUp: this._octUp,
      chromatic: this._chromatic,
    });
    if (sig !== this._builtKey) {
      this._builtKey = sig;
      this._rows = rows;
      this._buildGrid(rows, stepCount, caps);
    }
    this._updateToolbar();
    this._paintCells();
    this._paintSelectionAndPlayhead();
    this._syncPropsBar();
  }

  _buildToolbar() {
    const bar = document.createElement("div");
    bar.className = "wam-pr-toolbar";

    bar.addEventListener("pointerover", (e) => {
      if (e.pointerType === "touch") return;
      const el = e.target?.closest?.("[data-tip]");
      if (el && bar.contains(el)) showFloatTip(el, el.getAttribute("data-tip"), this);
      else hideFloatTip(this);
    });
    bar.addEventListener("pointerleave", () => hideFloatTip(this));
    bar.addEventListener("pointerdown", () => hideFloatTip(this));
    bar.addEventListener("focusin", (e) => {
      if (!e.target?.matches?.(":focus-visible")) return;
      const el = e.target.closest?.("[data-tip]");
      if (el && bar.contains(el)) showFloatTip(el, el.getAttribute("data-tip"), this);
    });
    bar.addEventListener("focusout", () => hideFloatTip(this));

    const rangeGroup = document.createElement("div");
    rangeGroup.className = "wam-pr-toolbar-group";

    const octDownBtn = document.createElement("button");
    octDownBtn.type = "button";
    octDownBtn.className = "wam-pr-toolbar-btn";
    octDownBtn.dataset.prOctDown = "";
    octDownBtn.setAttribute("data-tip", "Show one octave lower");
    octDownBtn.textContent = "-Oct";
    octDownBtn.addEventListener("click", () => {
      hideFloatTip(this);
      if (this._effMin <= MIN_MIDI) return;
      this._saveView();
      this._octDown += 1;
      this.sync();
    });

    const rangeLbl = document.createElement("span");
    rangeLbl.className = "wam-pr-range-lbl";
    rangeLbl.dataset.prRangeLabel = "";
    rangeLbl.setAttribute("data-tip", "Visible pitch range (C0\u2013C8)");

    const octUpBtn = document.createElement("button");
    octUpBtn.type = "button";
    octUpBtn.className = "wam-pr-toolbar-btn";
    octUpBtn.dataset.prOctUp = "";
    octUpBtn.setAttribute("data-tip", "Show one octave higher");
    octUpBtn.textContent = "+Oct";
    octUpBtn.addEventListener("click", () => {
      hideFloatTip(this);
      if (this._effMax >= MAX_MIDI) return;
      this._saveView();
      this._octUp += 1;
      this.sync();
    });

    const octResetBtn = document.createElement("button");
    octResetBtn.type = "button";
    octResetBtn.className = "wam-pr-toolbar-btn";
    octResetBtn.dataset.prOctReset = "";
    octResetBtn.setAttribute("data-tip", "Reset octave range to instrument default");
    octResetBtn.textContent = "Reset";
    octResetBtn.addEventListener("click", () => {
      hideFloatTip(this);
      this._octDown = 0;
      this._octUp = 0;
      this.sync();
      this.scrollToActiveNotes();
    });

    rangeGroup.append(octDownBtn, rangeLbl, octUpBtn, octResetBtn);

    const modeGroup = document.createElement("div");
    modeGroup.className = "wam-pr-toolbar-group";
    const chromBtn = document.createElement("button");
    chromBtn.type = "button";
    chromBtn.className = "wam-pr-toolbar-btn wam-toggle-btn";
    chromBtn.dataset.prChromatic = "";
    chromBtn.setAttribute("data-tip", "Show all 12 chromatic notes (off-scale rows dimmed)");
    chromBtn.textContent = "Chrom";
    chromBtn.addEventListener("click", () => {
      hideFloatTip(this);
      this._saveView();
      this._chromatic = !this._chromatic;
      this.sync();
    });
    modeGroup.appendChild(chromBtn);

    const transGroup = document.createElement("div");
    transGroup.className = "wam-pr-toolbar-group";
    const transDownBtn = document.createElement("button");
    transDownBtn.type = "button";
    transDownBtn.className = "wam-pr-toolbar-btn";
    transDownBtn.dataset.prTranspose = "-12";
    transDownBtn.setAttribute("data-tip", "Transpose active notes down 1 octave");
    transDownBtn.textContent = "-8va";
    transDownBtn.addEventListener("click", () => {
      hideFloatTip(this);
      this._transposePattern(-12);
    });

    const transUpBtn = document.createElement("button");
    transUpBtn.type = "button";
    transUpBtn.className = "wam-pr-toolbar-btn";
    transUpBtn.dataset.prTranspose = "12";
    transUpBtn.setAttribute("data-tip", "Transpose active notes up 1 octave");
    transUpBtn.textContent = "+8va";
    transUpBtn.addEventListener("click", () => {
      hideFloatTip(this);
      this._transposePattern(12);
    });
    transGroup.append(transDownBtn, transUpBtn);

    bar.append(rangeGroup, modeGroup, transGroup);
    this._toolbarEls = { octDownBtn, rangeLbl, octUpBtn, octResetBtn, chromBtn, transDownBtn, transUpBtn };
    return bar;
  }

  _updateToolbar() {
    const t = this._toolbarEls;
    if (!t.rangeLbl) return;
    t.rangeLbl.textContent = `${midiLabel(this._effMin)}\u2013${midiLabel(this._effMax)}`;
    t.octDownBtn.disabled = this._effMin <= MIN_MIDI;
    t.octUpBtn.disabled = this._effMax >= MAX_MIDI;
    t.octResetBtn.hidden = !(this._octDown > 0 || this._octUp > 0);
    t.chromBtn.toggleAttribute("data-active", this._chromatic);
  }

  _buildGrid(rows, stepCount, caps) {
    this.innerHTML = "";
    this._cellMap.clear();
    this._rowEls.clear();
    this._tailOwner.clear();
    this._hoverMidi = null;
    this._hoverStep = null;
    this._stepHeads = [];
    this._rowLabelEls = [];
    this._propsEls = {};
    this._toolbarEls = {};
    this._lockChipsKey = "";
    this._lockChipControls.clear();

    if (!this._isSliceMode) {
      this.appendChild(this._buildToolbar());
    }

    const scroll = document.createElement("div");
    scroll.className = "wam-pr-scroll";
    scroll.addEventListener("scroll", () => {
      this._saveView();
      hideFloatTip(this);
    }, { passive: true });
    this._scrollEl = scroll;

    const grid = document.createElement("div");
    grid.className = "wam-pr-grid";
    grid.style.gridTemplateColumns = `44px repeat(${stepCount}, minmax(26px, 1fr))`;
    grid.addEventListener("pointerover", (e) => {
      const target = e.target?.closest?.(".wam-pr-cell, .wam-pr-row-lbl, .wam-pr-step-head");
      const rawRow = target?.dataset?.prNote ?? target?.dataset?.prRowLabel;
      const rawCol = target?.dataset?.prStep ?? target?.dataset?.prStepHead;
      this._setHoverRow(rawRow != null ? Number(rawRow) : null);
      this._setHoverCol(rawCol != null ? Number(rawCol) : null);

      if (e.pointerType === "touch" || this._drag) return;
      if (!target) {
        hideFloatTip(this);
        return;
      }
      if (target.classList.contains("wam-pr-cell")) {
        if (target.hasAttribute("data-active")) {
          this._showStepTooltip(target, Number(target.dataset.prStep));
        } else if (target.dataset.prTailOwner != null) {
          this._showStepTooltip(target, Number(target.dataset.prTailOwner));
        } else {
          hideFloatTip(this);
        }
      } else if (target.classList.contains("wam-pr-row-lbl")) {
        showFloatTip(target, `Audition ${target.textContent}`, this);
      } else if (target.classList.contains("wam-pr-step-head")) {
        const idx = Number(target.dataset.prStepHead);
        showFloatTip(target, `Step ${idx + 1} \u00b7 Click to inspect`, this);
      } else {
        hideFloatTip(this);
      }
    });
    grid.addEventListener("pointerleave", () => {
      this._setHoverRow(null);
      this._setHoverCol(null);
      hideFloatTip(this);
    });

    const corner = document.createElement("div");
    corner.className = "wam-pr-corner";
    corner.textContent = this._isSliceMode ? (this._slicePrefix === "C" ? "Cue" : "Slice") : "Note";
    grid.appendChild(corner);

    for (let s = 0; s < stepCount; s++) {
      const sh = document.createElement("button");
      sh.type = "button";
      sh.className = "wam-pr-step-head";
      sh.dataset.prStepHead = String(s);
      sh.textContent = String(s + 1);
      if (s % 4 === 0) sh.toggleAttribute("data-beat", true);
      if (s > 0 && s % 16 === 0) sh.setAttribute("data-bar-start", "");
      sh.addEventListener("click", () => this.selectStep(s));
      grid.appendChild(sh);
      this._stepHeads.push(sh);
    }

    for (const [label, midi] of rows) {
      const sharp = !this._isSliceMode && label.includes("#");
      const isOctaveC = !this._isSliceMode && ((Math.round(midi) % 12) + 12) % 12 === 0;
      const isOffScale = !this._isSliceMode && this._scalePcs.size > 0 && !this._scalePcs.has(((Math.round(midi) % 12) + 12) % 12);

      const rLbl = document.createElement("button");
      rLbl.type = "button";
      rLbl.className = "wam-pr-row-lbl";
      rLbl.dataset.prRowLabel = String(midi);
      rLbl.textContent = label;
      if (sharp) rLbl.toggleAttribute("data-sharp", true);
      if (isOctaveC) rLbl.setAttribute("data-octave-c", "");
      if (isOffScale) rLbl.setAttribute("data-off-scale", "");
      rLbl.addEventListener("pointerdown", (e) => {
        if (e.button > 0) return;
        e.preventDefault();
        hideFloatTip(this);
        this._auditioningKeys = true;
        this._auditionPointerId = e.pointerId ?? null;
        this._onAudition?.(midi);
      });
      rLbl.addEventListener("pointerenter", (e) => {
        if (
          this._auditioningKeys &&
          (this._auditionPointerId == null || e.pointerId == null || e.pointerId === this._auditionPointerId) &&
          (e.buttons == null || (e.buttons & 1) !== 0)
        ) {
          this._onAudition?.(midi);
        }
      });
      rLbl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          this._onAudition?.(midi);
        }
      });
      rLbl.addEventListener("click", (e) => {
        if (e.detail === 0) this._onAudition?.(midi);
      });
      grid.appendChild(rLbl);
      this._rowLabelEls.push(rLbl);
      const rowBucket = [rLbl];
      this._rowEls.set(midi, rowBucket);

      for (let s = 0; s < stepCount; s++) {
        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = "wam-pr-cell";
        cell.dataset.prStep = String(s);
        cell.dataset.prNote = String(midi);
        if (sharp) cell.toggleAttribute("data-sharp", true);
        if (isOctaveC) cell.setAttribute("data-octave-c", "");
        if (isOffScale) cell.setAttribute("data-off-scale", "");
        if (s % 4 === 0) cell.toggleAttribute("data-beat", true);
        if (s > 0 && s % 16 === 0) cell.setAttribute("data-bar-start", "");

        const badge = document.createElement("span");
        badge.className = "wam-pr-badge";
        cell.appendChild(badge);

        const handle = document.createElement("span");
        handle.className = "wam-pr-resize";
        handle.setAttribute("data-pr-resize", "");
        cell.appendChild(handle);

        cell.addEventListener("pointerdown", (e) => {
          if (e.button === 2 || e.shiftKey) {
            e.preventDefault();
            hideFloatTip(this);
            this.selectStep(s);
            return;
          }
          if (e.button > 0) return;

          // Resize handle drag: grab right edge of 1-step or multi-step note/slice.
          if (e.target?.closest?.("[data-pr-resize]")) {
            e.preventDefault();
            e.stopPropagation();
            const ownerStep = cell.hasAttribute("data-active")
              ? s
              : Number(cell.dataset.prTailOwner);
            if (!Number.isFinite(ownerStep)) return;
            const owner = this._seq?.steps?.[ownerStep];
            const curLen = Math.max(1, Math.min(16, Math.round(Number(owner?.length) || 1)));
            this._selectedStep = ownerStep;
            this._drag = { kind: "resize", startStep: ownerStep, startMidi: midi, lastLen: curLen, pointerId: e.pointerId ?? null };
            this.setAttribute("data-resizing", "");
            this._paintSelectionAndPlayhead();
            this._syncPropsBar();
            if (e.pointerType !== "touch") this._showStepTooltip(cell, ownerStep);
            return;
          }

          e.preventDefault();
          const cur = this._seq?.steps?.[s];
          const sameNoteActive = !!(cur?.active && cur.note === midi);

          // Clicking/dragging a tail cell resizes its owning note without toggling it off.
          if (!sameNoteActive && cell.dataset.prTailOwner != null) {
            const ownerStep = Number(cell.dataset.prTailOwner);
            const owner = this._seq?.steps?.[ownerStep];
            const curLen = Math.max(1, Math.min(16, Math.round(Number(owner?.length) || 1)));
            const newLen = Math.max(1, Math.min(16, stepCount - ownerStep, s - ownerStep + 1));
            this._selectedStep = ownerStep;
            if (newLen !== curLen) {
              this._seq?.updateStep(ownerStep, { length: newLen });
            }
            this._drag = { kind: "resize", startStep: ownerStep, startMidi: midi, lastLen: newLen, pointerId: e.pointerId ?? null };
            this.setAttribute("data-resizing", "");
            this._paintSelectionAndPlayhead();
            this._syncPropsBar();
            if (e.pointerType !== "touch") this._showStepTooltip(cell, ownerStep);
            return;
          }

          hideFloatTip(this);
          this._selectedStep = s;
          if (sameNoteActive) {
            this._drag = { kind: "erase", startStep: s, startMidi: midi, pointerId: e.pointerId ?? null };
            this._seq?.updateStep(s, { active: false });
          } else {
            this._seq?.updateStep(s, { active: true, note: midi, length: 1 });
            this._onAudition?.(midi);
            this._drag = { kind: "draw", startStep: s, startMidi: midi, lastLen: 1, lastAuditionMidi: midi, pointerId: e.pointerId ?? null };
          }
          this._paintSelectionAndPlayhead();
          this._syncPropsBar();
        });

        cell.addEventListener("pointerenter", (e) => {
          const drag = this._drag;
          if (!drag) return;
          if (drag.pointerId != null && e.pointerId != null && e.pointerId !== drag.pointerId) return;
          if (e.buttons != null && (e.buttons & 1) === 0) {
            this._drag = null;
            this.removeAttribute("data-resizing");
            hideFloatTip(this);
            return;
          }

          if (drag.kind === "resize") {
            const newLen = Math.max(1, Math.min(16, stepCount - drag.startStep, s - drag.startStep + 1));
            if (newLen !== drag.lastLen) {
              drag.lastLen = newLen;
              this._seq?.updateStep(drag.startStep, { active: true, note: drag.startMidi, length: newLen });
            }
            if (e.pointerType !== "touch") this._showStepTooltip(cell, drag.startStep);
            return;
          }

          if (drag.kind === "draw") {
            if (drag.lastLen > 1 || (midi === drag.startMidi && s >= drag.startStep)) {
              const newLen = Math.max(1, Math.min(16, stepCount - drag.startStep, s - drag.startStep + 1));
              if (newLen !== drag.lastLen) {
                drag.lastLen = newLen;
                this.toggleAttribute("data-resizing", newLen > 1);
                this._seq?.updateStep(drag.startStep, { active: true, note: drag.startMidi, length: newLen });
              }
              if (newLen > 1 && e.pointerType !== "touch") {
                this._showStepTooltip(cell, drag.startStep);
              }
              return;
            }
            // Moved to another row or earlier step before stretching: switch to melody painting.
            drag.kind = "paint";
          }

          this._selectedStep = s;
          if (drag.kind === "paint") {
            const cur = this._seq?.steps?.[s];
            if (!cur?.active || cur.note !== midi) {
              this._seq?.updateStep(s, { active: true, note: midi });
              if (midi !== drag.lastAuditionMidi) {
                drag.lastAuditionMidi = midi;
                this._onAudition?.(midi);
              }
            }
          } else {
            this._seq?.updateStep(s, { active: false });
          }
          this._paintSelectionAndPlayhead();
          this._syncPropsBar();
        });

        cell.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          hideFloatTip(this);
          this.selectStep(s);
        });

        grid.appendChild(cell);
        this._cellMap.set(`${midi}:${s}`, cell);
        rowBucket.push(cell);
      }
    }

    scroll.appendChild(grid);
    this.appendChild(scroll);
    this.appendChild(this._buildPropsBar(caps));
    // A rebuild (scale change, out-of-scale row, song load) starts a fresh scroller: keep the view.
    const view = this._views?.get(this._viewKey ?? "");
    if (view) this._applyView(view);
  }

  // ---- Remembered view (per pattern, this session) ----

  /** Show the view last left on pattern `key`, else center on its notes (first visit). */
  restoreView(key = "") {
    this._viewKey = key;
    this._fitHeight();
    const view = this._views?.get(key);
    if (!view || !this._applyView(view)) return this.scrollToActiveNotes();
    // A remembered view only wins while every active note is still inside it;
    // notes may have changed since (generate, record, hardware), so never hide them.
    const check = () => {
      if (this._scrollEl?.clientHeight > 0 && !this._activeNotesInView()) this.scrollToActiveNotes();
    };
    if (this._scrollEl?.clientHeight > 0 || typeof requestAnimationFrame !== "function") check();
    else requestAnimationFrame(() => requestAnimationFrame(() => this.isConnected && !this.hidden && check()));
  }

  /**
   * Size the scroller to the pattern's note range (plus a margin of rows) so
   * every note shows without scrolling. Done on open / pattern switch only,
   * not per edit, so the grid doesn't jump while you draw.
   */
  _fitHeight() {
    const sc = this._scrollEl;
    if (!sc || !this._rows.length) return;
    const idxs = this._activeRowIdxs();
    const MARGIN = 3, MIN_ROWS = 8, MIN_PX = 160, MAX_PX = 520;
    const span = idxs.length ? Math.max(...idxs) - Math.min(...idxs) + 1 : 0;
    const rows = Math.min(this._rows.length, Math.max(MIN_ROWS, span + MARGIN * 2));
    const rowH = this._rowHeight(0) + 1; // +1 for the grid gap
    const headerH = this._rowTop(0) || 21;
    const px = Math.round(headerH + rows * rowH + 2);
    sc.style.maxHeight = `${Math.max(MIN_PX, Math.min(MAX_PX, px))}px`;
  }

  /** Row indexes of the active steps' notes (nearest row when off-scale). */
  _activeRowIdxs() {
    const out = [];
    for (const step of this._seq?.steps ?? []) {
      if (!step?.active || !Number.isFinite(step.note)) continue;
      let idx = this._rows.findIndex(([, m]) => m === step.note);
      if (idx < 0) {
        let best = Infinity;
        this._rows.forEach(([, m], r) => {
          const d = Math.abs(m - step.note);
          if (d < best) [best, idx] = [d, r];
        });
      }
      if (idx >= 0) out.push(idx);
    }
    return out;
  }

  /** True when every active note's row lies fully inside the scroll viewport. */
  _activeNotesInView() {
    const sc = this._scrollEl;
    const idxs = this._activeRowIdxs();
    if (!sc || !idxs.length) return true;
    const top = sc.scrollTop, bottom = top + sc.clientHeight;
    const lo = Math.min(...idxs), hi = Math.max(...idxs);
    // Header row(s) above the grid are sticky: rows hidden under row 0's top don't count as visible.
    const stickyH = this._rowTop(0);
    return this._rowTop(lo) >= top + stickyH && this._rowTop(hi) + this._rowHeight(hi) <= bottom;
  }

  _rowTop(i) {
    const el = this._rowLabelEls[i];
    return el?.offsetHeight > 0 ? el.offsetTop : (i + 1) * 21;
  }

  _rowHeight(i) {
    return this._rowLabelEls[i]?.offsetHeight || 21;
  }

  /**
   * Record the view as the top visible note (+ pixel offset into it) and the
   * horizontal scroll, so it survives rebuilds that add or remove rows.
   */
  _saveView() {
    const sc = this._scrollEl;
    if (!sc || this.hidden || !this._rows.length || sc.clientHeight === 0) return;
    const top = sc.scrollTop;
    let i = 0;
    while (i < this._rows.length - 1 && this._rowTop(i) + this._rowHeight(i) <= top) i++;
    (this._views ??= new Map()).set(this._viewKey ?? "", {
      midi: this._rows[i][1],
      offset: top - this._rowTop(i),
      left: sc.scrollLeft,
    });
  }

  _applyView(view) {
    const sc = this._scrollEl;
    if (!sc || !view || !this._rows.length) return false;
    let idx = this._rows.findIndex(([, m]) => m === view.midi);
    if (idx < 0) {
      let best = Infinity;
      this._rows.forEach(([, m], r) => {
        const d = Math.abs(m - view.midi);
        if (d < best) [best, idx] = [d, r];
      });
    }
    const apply = () => {
      sc.scrollTop = Math.max(0, Math.round(this._rowTop(idx) + view.offset));
      sc.scrollLeft = view.left;
    };
    apply();
    if (sc.clientHeight === 0 && typeof requestAnimationFrame === "function") {
      if (this._scrollRaf != null && typeof cancelAnimationFrame === "function") cancelAnimationFrame(this._scrollRaf);
      this._scrollRaf = requestAnimationFrame(() => {
        this._scrollRaf = null;
        if (this.isConnected && !this.hidden && this._scrollEl === sc) apply();
      });
    }
    return true;
  }

  /** Center `.wam-pr-scroll` vertically around active notes (or mid-range when empty). */
  scrollToActiveNotes() {
    if (!this._scrollEl || !this._rows.length) return;
    const activeIdxs = this._activeRowIdxs();

    let targetIdx;
    if (activeIdxs.length > 0) {
      targetIdx = Math.round((Math.min(...activeIdxs) + Math.max(...activeIdxs)) / 2);
    } else if (this._isSliceMode) {
      targetIdx = 0;
    } else {
      targetIdx = Math.floor(this._rows.length / 2);
    }

    const applyScroll = () => {
      if (!this._scrollEl) return;
      const rowEl = this._rowLabelEls[targetIdx];
      const rowCenterY = rowEl?.offsetHeight > 0
        ? rowEl.offsetTop + rowEl.offsetHeight / 2
        : (targetIdx + 1) * 21 + 10;
      const viewH = this._scrollEl.clientHeight || 290;
      this._scrollEl.scrollTop = Math.max(0, Math.round(rowCenterY - viewH / 2));
    };

    applyScroll();
    if (this._scrollEl.clientHeight === 0 && typeof requestAnimationFrame === "function") {
      if (this._scrollRaf != null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(this._scrollRaf);
      }
      this._scrollRaf = requestAnimationFrame(() => {
        this._scrollRaf = null;
        if (this.isConnected && !this.hidden) applyScroll();
      });
    }
  }

  _buildPropsBar(caps) {
    const bar = document.createElement("div");
    bar.className = "wam-pr-props";

    const tag = document.createElement("span");
    tag.className = "wam-pr-step-tag";
    tag.dataset.prSelectedLabel = "";
    bar.appendChild(tag);
    this._propsEls.tag = tag;

    // On/Off toggle
    const activeWrap = createCtrl("Step", { tooltip: "Enable or disable the selected step." });
    const activeBtn = document.createElement("button");
    activeBtn.type = "button";
    activeBtn.className = "wam-toggle-btn";
    activeBtn.dataset.prProp = "active";
    activeBtn.addEventListener("click", () => {
      const cur = this._seq?.steps?.[this._selectedStep];
      this._seq?.updateStep(this._selectedStep, { active: !cur?.active });
    });
    activeWrap.appendChild(activeBtn);
    bar.appendChild(activeWrap);
    this._propsEls.activeBtn = activeBtn;

    // Note / Slice selector (populated from visible rows so expanded octaves & chromatic notes appear)
    const noteLabel = this._isSliceMode ? (this._slicePrefix === "C" ? "Cue" : "Slice") : "Note";
    const noteWrap = createCtrl(noteLabel, {
      tooltip: this._isSliceMode
        ? (this._slicePrefix === "C" ? "Video cue triggered on this step." : "Break slice triggered on this step.")
        : "Musical pitch triggered on this step.",
    });
    const noteSel = document.createElement("select");
    noteSel.className = "wam-select";
    noteSel.dataset.prProp = "note";
    const noteList = this._isSliceMode ? this._rows : [...this._rows].reverse();
    for (const [label, midi] of noteList) {
      const opt = document.createElement("option");
      opt.value = String(midi);
      opt.textContent = label;
      noteSel.appendChild(opt);
    }
    noteSel.addEventListener("change", () => {
      const midi = parseInt(noteSel.value, 10);
      this._seq?.updateStep(this._selectedStep, { active: true, note: midi });
      this._onAudition?.(midi);
    });
    noteWrap.appendChild(noteSel);
    bar.appendChild(noteWrap);
    this._propsEls.noteSel = noteSel;

    // Step length / gate in steps (works for pitched notes and slicer/cue lanes)
    const lenWrap = createCtrl("Len", {
      tooltip: "Sustained note / slice length in steps (1\u201316).",
    });
    const lenSel = document.createElement("wam-slider");
    lenSel.className = "wam-pr-prop-slider";
    lenSel.setAttribute("size", "md");
    lenSel.setAttribute("data-pr-prop", "length");
    lenSel.setAttribute("param", "length");
    lenSel.setAttribute("label", "");
    lenSel.setAttribute("min", "1");
    lenSel.setAttribute("max", "16");
    lenSel.setAttribute("step", "1");
    lenSel.setAttribute("default", "1");
    lenSel.setAttribute("data-no-undo", "");
    lenSel.value = 1;
    const commitLen = (val) => {
      const length = Math.max(1, Math.min(16, Math.round(Number(val)) || 1));
      this._seq?.updateStep(this._selectedStep, { active: true, length });
    };
    lenSel.addEventListener("slider-input", (e) => commitLen(e.detail.value));
    lenSel.addEventListener("change", () => commitLen(lenSel.value));
    lenWrap.appendChild(lenSel);
    bar.appendChild(lenWrap);
    this._propsEls.lenSel = lenSel;

    if (caps.accent) {
      const accWrap = createCtrl("Accent", { tooltip: "Emphasize velocity/filter on the selected step." });
      const accBtn = document.createElement("button");
      accBtn.type = "button";
      accBtn.className = "wam-toggle-btn";
      accBtn.dataset.prProp = "accent";
      accBtn.textContent = "Acc";
      accBtn.addEventListener("click", () => {
        const cur = this._seq?.steps?.[this._selectedStep];
        this._seq?.updateStep(this._selectedStep, { accent: !cur?.accent });
      });
      accWrap.appendChild(accBtn);
      bar.appendChild(accWrap);
      this._propsEls.accBtn = accBtn;
    }

    if (caps.probability) {
      const probWrap = createCtrl("Prob", { tooltip: "Probability (0\u2013100%) that this step fires." });
      const probInput = document.createElement("wam-slider");
      probInput.className = "wam-pr-prob-slider";
      probInput.setAttribute("size", "md");
      probInput.setAttribute("data-pr-prop", "probability");
      probInput.setAttribute("param", "probability");
      probInput.setAttribute("label", "");
      probInput.setAttribute("min", "0");
      probInput.setAttribute("max", "100");
      probInput.setAttribute("step", "1");
      probInput.setAttribute("unit", "%");
      probInput.setAttribute("default", "100");
      probInput.setAttribute("data-no-undo", "");
      probInput.value = 100;
      const commitProb = (val) => {
        const num = Number(val);
        if (!Number.isFinite(num)) return;
        this._seq?.updateStep(this._selectedStep, { probability: num / 100 });
      };
      probInput.addEventListener("slider-input", (e) => commitProb(e.detail.value));
      probInput.addEventListener("change", () => commitProb(probInput.value));
      probWrap.appendChild(probInput);
      bar.appendChild(probWrap);
      this._propsEls.probInput = probInput;
    }

    if (caps.ratchet) {
      const ratWrap = createCtrl("Ratch", { tooltip: "Subdivide this step into 1\u00d7\u20133\u00d7 rapid repeats." });
      const ratSel = document.createElement("wam-slider");
      ratSel.className = "wam-pr-prop-slider";
      ratSel.setAttribute("size", "md");
      ratSel.setAttribute("data-pr-prop", "ratchet");
      ratSel.setAttribute("param", "ratchet");
      ratSel.setAttribute("label", "");
      ratSel.setAttribute("min", "1");
      ratSel.setAttribute("max", "3");
      ratSel.setAttribute("step", "1");
      ratSel.setAttribute("unit", "x");
      ratSel.setAttribute("default", "1");
      ratSel.setAttribute("data-no-undo", "");
      ratSel.value = 1;
      const commitRat = (val) => {
        const ratchet = Math.max(1, Math.min(3, Math.round(Number(val)) || 1));
        this._seq?.updateStep(this._selectedStep, { ratchet });
      };
      ratSel.addEventListener("slider-input", (e) => commitRat(e.detail.value));
      ratSel.addEventListener("change", () => commitRat(ratSel.value));
      ratWrap.appendChild(ratSel);
      bar.appendChild(ratWrap);
      this._propsEls.ratSel = ratSel;
    }

    if (caps.conditions) {
      const condWrap = createCtrl("Cond", { tooltip: "Trig condition \u2014 fires on pass X of every Y bars (X:Y)." });
      const condSel = document.createElement("select");
      condSel.className = "wam-select";
      condSel.dataset.prProp = "conditions";
      for (const group of CONDITION_GROUPS) {
        const parent = group.label
          ? condSel.appendChild(Object.assign(document.createElement("optgroup"), { label: group.label }))
          : condSel;
        for (const val of group.options) {
          const opt = document.createElement("option");
          opt.value = val;
          opt.textContent = conditionLabel(val);
          parent.appendChild(opt);
        }
      }
      condSel.addEventListener("change", () => {
        this._seq?.updateStep(this._selectedStep, { conditions: condSel.value });
      });
      condWrap.appendChild(condSel);
      bar.appendChild(condWrap);
      this._propsEls.condSel = condSel;
    }

    const hasCtrlLocks = this._lockableDefs.length > 0;
    const hasFxLocks = Boolean(this._getFxChain());
    if (hasCtrlLocks || hasFxLocks) {
      if (hasCtrlLocks) {
        const ctrlWrap = createCtrl("Ctrl Lock", {
          tooltip: "Lock an instrument control override onto the selected step.",
        });
        const ctrlAddSel = document.createElement("select");
        ctrlAddSel.className = "wam-select wam-pr-lock-add";
        ctrlAddSel.setAttribute("data-no-scrub", "");
        ctrlAddSel.dataset.prLockAdd = "ctrl";
        ctrlAddSel.dataset.kind = "ctrl";
        const placeholder = document.createElement("option");
        placeholder.value = "";
        placeholder.textContent = "+ Ctrl Lock\u2026";
        ctrlAddSel.appendChild(placeholder);
        for (const def of this._lockableDefs) {
          const opt = document.createElement("option");
          opt.value = def.param;
          opt.textContent = def.label ?? def.param;
          ctrlAddSel.appendChild(opt);
        }
        ctrlAddSel.addEventListener("change", () => {
          const param = ctrlAddSel.value;
          ctrlAddSel.value = "";
          if (!param) return;
          const def = this._lockableDefs.find((d) => d.param === param);
          if (!def) return;
          const cur = this._seq?.steps?.[this._selectedStep];
          let val = this._instrument?.[param];
          if (val == null) {
            val = isNumeric(def) ? (def.min + def.max) / 2 : (def.type === "enum" ? def.options?.[0] : false);
          }
          this._seq?.updateStep(this._selectedStep, {
            active: true,
            locks: { ...(cur?.locks ?? {}), [param]: val },
          });
        });
        ctrlWrap.appendChild(ctrlAddSel);
        bar.appendChild(ctrlWrap);
        this._propsEls.lockAddSel = ctrlAddSel;
      }

      if (hasFxLocks) {
        const fxWrap = createCtrl("FX Lock", {
          tooltip: "Lock a safe AudioParam FX automation onto the selected step.",
        });
        const fxAddSel = document.createElement("select");
        fxAddSel.className = "wam-select wam-pr-lock-add";
        fxAddSel.setAttribute("data-no-scrub", "");
        fxAddSel.dataset.prLockAdd = "fx";
        fxAddSel.dataset.kind = "fx";
        const placeholder = document.createElement("option");
        placeholder.value = "";
        placeholder.textContent = "+ FX Lock\u2026";
        fxAddSel.appendChild(placeholder);

        const groups = new Map();
        for (const def of FX_LOCK_PARAMS) {
          if (!groups.has(def.group)) {
            const og = document.createElement("optgroup");
            og.label = def.group;
            groups.set(def.group, og);
            fxAddSel.appendChild(og);
          }
          const opt = document.createElement("option");
          opt.value = def.param;
          opt.textContent = def.label ?? def.fxParam;
          groups.get(def.group).appendChild(opt);
        }

        fxAddSel.addEventListener("change", () => {
          const param = fxAddSel.value;
          fxAddSel.value = "";
          if (!param) return;
          const def = FX_LOCK_BY_KEY.get(param);
          if (!def) return;
          const cur = this._seq?.steps?.[this._selectedStep];
          const fx = this._getFxChain();
          let val = fx?.get?.(def.fxParam);
          if (val == null) val = (def.min + def.max) / 2;
          this._seq?.updateStep(this._selectedStep, {
            active: true,
            locks: { ...(cur?.locks ?? {}), [param]: val },
          });
        });
        fxWrap.appendChild(fxAddSel);
        bar.appendChild(fxWrap);
        this._propsEls.fxLockAddSel = fxAddSel;
      }

      const locksEl = document.createElement("div");
      locksEl.className = "wam-pr-locks";
      locksEl.dataset.prLocks = "";
      locksEl.hidden = true;
      bar.appendChild(locksEl);
      this._propsEls.locksEl = locksEl;
    }

    return bar;
  }

  _paintCells() {
    const steps = this._seq?.steps ?? [];
    this._tailOwner.clear();
    const tailEndCells = new Set();
    const noteEndCells = new Set();
    const hasTailCells = new Set();

    for (let s = 0; s < steps.length; s++) {
      const step = steps[s];
      if (!step?.active || !Number.isFinite(step.note)) continue;
      const len = Math.max(1, Math.min(16, Math.round(Number(step.length) || 1)));
      const end = Math.min(steps.length - 1, s + len - 1);
      if (len > 1 && end > s) {
        hasTailCells.add(`${step.note}:${s}`);
        for (let t = s + 1; t <= end; t++) {
          this._tailOwner.set(`${step.note}:${t}`, s);
        }
        tailEndCells.add(`${step.note}:${end}`);
        noteEndCells.add(`${step.note}:${end}`);
      } else {
        noteEndCells.add(`${step.note}:${s}`);
      }
    }

    for (const cell of this._cellMap.values()) {
      const s = Number(cell.dataset.prStep);
      const midi = Number(cell.dataset.prNote);
      const key = `${midi}:${s}`;
      const step = steps[s];
      const isActive = !!(step?.active && step.note === midi);
      const owner = !isActive ? this._tailOwner.get(key) : undefined;
      const isTail = owner !== undefined;
      const lockKeys = isActive && step.locks ? Object.keys(step.locks) : [];
      const hasLocks = lockKeys.length > 0;
      const hasFxLocks = hasLocks && lockKeys.some(isFxLockKey);

      cell.toggleAttribute("data-active", isActive);
      cell.toggleAttribute("data-has-tail", isActive && hasTailCells.has(key));
      cell.toggleAttribute("data-tail", isTail);
      cell.toggleAttribute("data-tail-end", isTail && tailEndCells.has(key));
      cell.toggleAttribute("data-note-end", noteEndCells.has(key));
      if (isTail) cell.dataset.prTailOwner = String(owner);
      else delete cell.dataset.prTailOwner;
      cell.toggleAttribute("data-locked", hasLocks);
      cell.toggleAttribute("data-has-fx-locks", hasFxLocks);
      cell.toggleAttribute("data-accent", isActive && !!step.accent);
      if (isActive && step.probability != null && step.probability < 1) {
        cell.style.setProperty("--pr-prob", String(Math.max(0.28, step.probability)));
      } else {
        cell.style.removeProperty("--pr-prob");
      }
      const badge = cell.firstElementChild;
      if (badge) {
        if (!isActive) {
          badge.textContent = "";
        } else {
          const parts = [];
          if (step.accent) parts.push("!");
          if ((step.ratchet ?? 1) > 1) parts.push(`${step.ratchet}x`);
          if (hasLocks) parts.push("P"); // parameter locks
          const cond = normalizeCondition(step.conditions);
          if (cond && cond !== "off") parts.push(conditionLabel(cond));
          badge.textContent = parts.join(" ");
        }
      }
    }
  }

  _paintSelectionAndPlayhead() {
    for (let i = 0; i < this._stepHeads.length; i++) {
      this._stepHeads[i]?.toggleAttribute("data-selected", i === this._selectedStep);
      this._stepHeads[i]?.toggleAttribute("data-playing", i === this._activeStep);
    }
    for (const cell of this._cellMap.values()) {
      const s = Number(cell.dataset.prStep);
      cell.toggleAttribute("data-selected-col", s === this._selectedStep);
      cell.toggleAttribute("data-playing", s === this._activeStep);
    }
  }

  _syncPropsBar() {
    const step = this._seq?.steps?.[this._selectedStep];
    const p = this._propsEls;
    if (p.tag) p.tag.textContent = `Step ${this._selectedStep + 1}`;
    if (!step) return;
    if (p.activeBtn) {
      p.activeBtn.toggleAttribute("data-active", !!step.active);
      p.activeBtn.textContent = step.active ? "On" : "Off";
    }
    if (p.noteSel) p.noteSel.value = String(step.note);
    if (p.lenSel && !p.lenSel.editing && !p.lenSel.dragging) p.lenSel.value = step.length ?? 1;
    if (p.accBtn) p.accBtn.toggleAttribute("data-active", !!step.accent);
    if (p.probInput && !p.probInput.editing && !p.probInput.dragging) {
      p.probInput.value = Math.round((step.probability ?? 1) * 100);
    }
    if (p.ratSel && !p.ratSel.editing && !p.ratSel.dragging) p.ratSel.value = step.ratchet ?? 1;
    if (p.condSel) p.condSel.value = normalizeCondition(step.conditions);
    const curLocks = step.locks && typeof step.locks === "object" ? step.locks : {};
    for (const sel of [p.lockAddSel, p.fxLockAddSel]) {
      if (!sel) continue;
      for (const opt of sel.options) {
        if (opt.value) opt.disabled = Object.prototype.hasOwnProperty.call(curLocks, opt.value);
      }
    }
    if (p.locksEl) this._syncLockChips(step);
  }

  _syncLockChips(step) {
    const locksEl = this._propsEls.locksEl;
    if (!locksEl) return;
    const locks = step?.locks && typeof step.locks === "object" ? step.locks : null;
    const resolved = locks
      ? Object.entries(locks)
          .map(([param, val]) => ({ param, val, isFx: isFxLockKey(param), def: this._lookupLockDef(param) }))
          .filter((item) => item.def)
      : [];
    if (!resolved.length) {
      this._lockChipsKey = "";
      this._lockChipControls.clear();
      locksEl.replaceChildren();
      locksEl.hidden = true;
      return;
    }
    resolved.sort((a, b) => Number(a.isFx) - Number(b.isFx));

    const chipsKey = `${this._selectedStep}:${resolved.map((r) => r.param).join(",")}`;
    if (chipsKey === this._lockChipsKey && locksEl.childElementCount > 0) {
      for (const { param, val, def } of resolved) {
        const ctrl = this._lockChipControls.get(param);
        if (!ctrl) continue;
        if (isNumeric(def)) {
          if (!ctrl.dragging && !ctrl.editing) ctrl.value = Number(val);
        } else if (def.type === "enum") {
          const next = String(val);
          if (ctrl.value !== next) ctrl.value = next;
        } else if (def.type === "bool") {
          ctrl.toggleAttribute("data-active", !!val);
          ctrl.textContent = val ? "On" : "Off";
          ctrl.dataset.val = val ? "1" : "0";
        }
      }
      return;
    }

    this._lockChipsKey = chipsKey;
    this._lockChipControls.clear();
    locksEl.hidden = false;
    locksEl.replaceChildren();

    const head = document.createElement("div");
    head.className = "wam-pr-locks-head";
    const title = document.createElement("span");
    title.className = "wam-pr-locks-title";
    title.textContent = `Step ${this._selectedStep + 1} Locks`;
    const count = document.createElement("span");
    count.className = "wam-pr-locks-count";
    count.textContent = String(resolved.length);
    title.appendChild(count);
    head.appendChild(title);

    if (resolved.length >= 2) {
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "wam-pr-locks-clear";
      clearBtn.dataset.prLocksClear = "";
      clearBtn.setAttribute("data-tooltip", "Clear all locks on selected step");
      clearBtn.textContent = "Clear";
      clearBtn.addEventListener("click", () => {
        this._seq?.updateStep(this._selectedStep, { locks: null });
      });
      head.appendChild(clearBtn);
    }
    locksEl.appendChild(head);

    const chipsWrap = document.createElement("div");
    chipsWrap.className = "wam-pr-locks-chips";
    locksEl.appendChild(chipsWrap);

    const commitLock = (param, val) => {
      const cur = this._seq?.steps?.[this._selectedStep];
      this._seq?.updateStep(this._selectedStep, {
        locks: { ...(cur?.locks ?? {}), [param]: val },
      });
    };
    const removeLock = (param) => {
      const cur = this._seq?.steps?.[this._selectedStep];
      const next = { ...(cur?.locks ?? {}) };
      delete next[param];
      this._seq?.updateStep(this._selectedStep, { locks: Object.keys(next).length ? next : null });
    };

    for (const { param, val, isFx, def } of resolved) {
      const chip = document.createElement("div");
      chip.className = "wam-pr-lock-chip";
      chip.dataset.prLockChip = param;
      chip.dataset.kind = isFx ? "fx" : "ctrl";

      const badge = document.createElement("span");
      badge.className = "wam-pr-lock-kind";
      badge.dataset.kind = isFx ? "fx" : "ctrl";
      badge.textContent = isFx ? "FX" : "CTRL";
      chip.appendChild(badge);

      const lbl = document.createElement("span");
      lbl.className = "wam-pr-lock-name";
      lbl.textContent = def.label ?? def.fxParam ?? param;
      chip.appendChild(lbl);

      if (isNumeric(def)) {
        const range = document.createElement("wam-slider");
        range.className = "wam-pr-lock-slider";
        range.setAttribute("size", "xs");
        range.setAttribute("param", param);
        range.setAttribute("label", "");
        range.setAttribute("min", String(def.min ?? 0));
        range.setAttribute("max", String(def.max ?? 1));
        range.setAttribute("step", String(def.step ?? 0.01));
        if (def.scale) range.setAttribute("scale", def.scale);
        range.setAttribute("data-no-undo", "");
        range.dataset.prLockInput = param;
        range.formatDisplay = (v) => formatLockVal(def, v);
        range.value = Number(val);
        range.addEventListener("slider-input", (e) => {
          e.stopPropagation();
          commitLock(param, e.detail.value);
        });
        this._lockChipControls.set(param, range);
        chip.appendChild(range);
      } else if (def.type === "enum") {
        const sel = document.createElement("select");
        sel.className = "wam-select";
        sel.dataset.prLockInput = param;
        (def.options ?? []).forEach((optVal, i) => {
          const opt = document.createElement("option");
          opt.value = String(optVal);
          opt.textContent = optionLabel(def, i);
          if (String(optVal) === String(val)) opt.selected = true;
          sel.appendChild(opt);
        });
        sel.addEventListener("change", () => {
          const matched = (def.options ?? []).find((o) => String(o) === sel.value);
          commitLock(param, matched !== undefined ? matched : sel.value);
        });
        this._lockChipControls.set(param, sel);
        chip.appendChild(sel);
      } else if (def.type === "bool") {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "wam-toggle-btn";
        btn.dataset.prLockInput = param;
        btn.dataset.val = val ? "1" : "0";
        btn.toggleAttribute("data-active", !!val);
        btn.textContent = val ? "On" : "Off";
        btn.addEventListener("click", () => {
          const curVal = !!this._seq?.steps?.[this._selectedStep]?.locks?.[param];
          commitLock(param, !curVal);
        });
        this._lockChipControls.set(param, btn);
        chip.appendChild(btn);
      }

      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "wam-pr-lock-rm";
      rm.dataset.prLockRemove = param;
      rm.setAttribute("data-tooltip", `Remove ${def.label ?? param} lock`);
      rm.textContent = "\u00d7";
      rm.addEventListener("click", () => removeLock(param));
      chip.appendChild(rm);

      chipsWrap.appendChild(chip);
    }
  }
}

customElements.define("wam-piano-roll", WebAudioPianoRoll);
