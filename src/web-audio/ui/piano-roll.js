/**
 * `<wam-piano-roll>` — Alternate piano-roll / slice-lane sequencer grid over `<wam-step-seq>`.
 *
 * Operates directly on the paired `<wam-step-seq>` instance via `updateStep()` and
 * `noteOptions` / `capabilities`, so `<wam-step-seq>`, A–D pattern storage,
 * Launchpad/Launchkey, Tracker, and global Undo stay 100% in sync with zero extra state.
 *
 * Includes a Selected-Step Properties Inspector bar underneath for editing per-step
 * active state, note/slice, accent, probability, ratchet, and trig condition.
 */
import { CONDITION_GROUPS, conditionLabel, normalizeCondition } from "../global/sequencer-conditions.js";
import { injectPianoRollCSS } from "./piano-roll-css.js";

export default class WebAudioPianoRoll extends HTMLElement {
  constructor() {
    super();
    this._seq = null;
    this._onAudition = null;
    this._selectedStep = 0;
    this._activeStep = -1;
    this._builtKey = "";
    this._painting = false;
    this._paintActive = true;
    this._cellMap = new Map(); // `${midi}:${step}` -> HTMLButtonElement
    this._stepHeads = [];
    this._propsEls = {};
    this._rows = [];
    this._rowLabelEls = [];
    this._scrollEl = null;
    this._scrollRaf = null;
    this._isSliceMode = false;

    this._onPointerUp = () => {
      this._painting = false;
    };
  }

  connectedCallback() {
    injectPianoRollCSS();
    window.addEventListener("pointerup", this._onPointerUp);
    window.addEventListener("pointercancel", this._onPointerUp);
    if (this._seq) this.sync();
  }

  disconnectedCallback() {
    window.removeEventListener("pointerup", this._onPointerUp);
    window.removeEventListener("pointercancel", this._onPointerUp);
    if (this._scrollRaf != null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this._scrollRaf);
      this._scrollRaf = null;
    }
    this._painting = false;
  }

  get selectedStep() {
    return this._selectedStep;
  }

  bind(seq, { color = null, onAudition = null } = {}) {
    this._seq = seq;
    this._onAudition = onAudition;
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

    // Preserve ascending S1..S16 order for Break Slicer slice lanes; reverse high-to-low for pitched notes
    const isSlice = opts.length > 0 && opts.every(([lbl]) => /^S\d+$/i.test(lbl));
    this._isSliceMode = isSlice;
    const rows = isSlice ? [...opts] : [...opts].reverse();

    const sig = JSON.stringify({
      rows,
      stepCount,
      caps: [caps.accent, caps.probability, caps.ratchet, caps.conditions],
    });
    if (sig !== this._builtKey) {
      this._builtKey = sig;
      this._rows = rows;
      this._buildGrid(rows, stepCount, caps);
    }
    this._paintCells();
    this._paintSelectionAndPlayhead();
    this._syncPropsBar();
  }

  _buildGrid(rows, stepCount, caps) {
    this.innerHTML = "";
    this._cellMap.clear();
    this._stepHeads = [];
    this._rowLabelEls = [];
    this._propsEls = {};

    const scroll = document.createElement("div");
    scroll.className = "wam-pr-scroll";
    this._scrollEl = scroll;

    const grid = document.createElement("div");
    grid.className = "wam-pr-grid";
    grid.style.gridTemplateColumns = `44px repeat(${stepCount}, minmax(22px, 1fr))`;

    const corner = document.createElement("div");
    corner.className = "wam-pr-corner";
    corner.textContent = this._isSliceMode ? "Slice" : "Note";
    grid.appendChild(corner);

    for (let s = 0; s < stepCount; s++) {
      const sh = document.createElement("button");
      sh.type = "button";
      sh.className = "wam-pr-step-head";
      sh.dataset.prStepHead = String(s);
      sh.textContent = String(s + 1);
      sh.title = `Select Step ${s + 1} in properties inspector`;
      if (s % 4 === 0) sh.toggleAttribute("data-beat", true);
      sh.addEventListener("click", () => this.selectStep(s));
      grid.appendChild(sh);
      this._stepHeads.push(sh);
    }

    for (const [label, midi] of rows) {
      const sharp = !this._isSliceMode && label.includes("#");
      const rLbl = document.createElement("button");
      rLbl.type = "button";
      rLbl.className = "wam-pr-row-lbl";
      rLbl.dataset.prRowLabel = String(midi);
      rLbl.textContent = label;
      rLbl.title = `Audition ${label}`;
      if (sharp) rLbl.toggleAttribute("data-sharp", true);
      rLbl.addEventListener("click", () => this._onAudition?.(midi));
      grid.appendChild(rLbl);
      this._rowLabelEls.push(rLbl);

      for (let s = 0; s < stepCount; s++) {
        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = "wam-pr-cell";
        cell.dataset.prStep = String(s);
        cell.dataset.prNote = String(midi);
        if (sharp) cell.toggleAttribute("data-sharp", true);
        if (s % 4 === 0) cell.toggleAttribute("data-beat", true);

        const badge = document.createElement("span");
        badge.className = "wam-pr-badge";
        cell.appendChild(badge);

        cell.addEventListener("pointerdown", (e) => {
          if (e.button === 2 || e.shiftKey) {
            e.preventDefault();
            this.selectStep(s);
            return;
          }
          if (e.button > 0) return;
          e.preventDefault();
          this._selectedStep = s;
          const cur = this._seq?.steps?.[s];
          const sameNoteActive = !!(cur?.active && cur.note === midi);
          if (sameNoteActive) {
            this._paintActive = false;
            this._seq?.updateStep(s, { active: false });
          } else {
            this._paintActive = true;
            this._seq?.updateStep(s, { active: true, note: midi });
            this._onAudition?.(midi);
          }
          this._painting = true;
          this._paintSelectionAndPlayhead();
          this._syncPropsBar();
        });

        cell.addEventListener("pointerenter", (e) => {
          if (!this._painting || (e.buttons != null && (e.buttons & 1) === 0)) return;
          this._selectedStep = s;
          if (this._paintActive) {
            const cur = this._seq?.steps?.[s];
            if (!cur?.active || cur.note !== midi) {
              this._seq?.updateStep(s, { active: true, note: midi });
            }
          } else {
            this._seq?.updateStep(s, { active: false });
          }
          this._paintSelectionAndPlayhead();
          this._syncPropsBar();
        });

        cell.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          this.selectStep(s);
        });

        grid.appendChild(cell);
        this._cellMap.set(`${midi}:${s}`, cell);
      }
    }

    scroll.appendChild(grid);
    this.appendChild(scroll);
    this.appendChild(this._buildPropsBar(caps));
  }

  /** Center `.wam-pr-scroll` vertically around active notes (or mid-range when empty). */
  scrollToActiveNotes() {
    if (!this._scrollEl || !this._rows.length) return;
    const steps = this._seq?.steps ?? [];
    const activeIdxs = [];
    for (const step of steps) {
      if (!step?.active || !Number.isFinite(step.note)) continue;
      let idx = this._rows.findIndex(([, m]) => m === step.note);
      if (idx < 0) {
        let bestDist = Infinity;
        for (let r = 0; r < this._rows.length; r++) {
          const d = Math.abs(this._rows[r][1] - step.note);
          if (d < bestDist) {
            bestDist = d;
            idx = r;
          }
        }
      }
      if (idx >= 0) activeIdxs.push(idx);
    }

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
    const activeBtn = document.createElement("button");
    activeBtn.type = "button";
    activeBtn.className = "wam-toggle-btn";
    activeBtn.dataset.prProp = "active";
    activeBtn.title = "Enable / disable selected step";
    activeBtn.addEventListener("click", () => {
      const cur = this._seq?.steps?.[this._selectedStep];
      this._seq?.updateStep(this._selectedStep, { active: !cur?.active });
    });
    bar.appendChild(activeBtn);
    this._propsEls.activeBtn = activeBtn;

    // Note / Slice selector
    const noteWrap = document.createElement("label");
    noteWrap.className = "wam-pr-prop";
    noteWrap.textContent = this._isSliceMode ? "Slice" : "Note";
    const noteSel = document.createElement("select");
    noteSel.className = "wam-select";
    noteSel.dataset.prProp = "note";
    for (const [label, midi] of this._seq?.noteOptions ?? []) {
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

    if (caps.accent) {
      const accBtn = document.createElement("button");
      accBtn.type = "button";
      accBtn.className = "wam-toggle-btn";
      accBtn.dataset.prProp = "accent";
      accBtn.textContent = "Acc";
      accBtn.title = "Accent selected step";
      accBtn.addEventListener("click", () => {
        const cur = this._seq?.steps?.[this._selectedStep];
        this._seq?.updateStep(this._selectedStep, { accent: !cur?.accent });
      });
      bar.appendChild(accBtn);
      this._propsEls.accBtn = accBtn;
    }

    if (caps.probability) {
      const probWrap = document.createElement("label");
      probWrap.className = "wam-pr-prop";
      probWrap.textContent = "Prob";
      const probInput = document.createElement("input");
      probInput.type = "range";
      probInput.className = "wam-pr-prob-range";
      probInput.dataset.prProp = "probability";
      probInput.min = "0";
      probInput.max = "100";
      probInput.step = "5";
      const probVal = document.createElement("span");
      probVal.className = "wam-pr-prob-val";
      probInput.addEventListener("input", () => {
        probVal.textContent = `${probInput.value}%`;
      });
      probInput.addEventListener("change", () => {
        this._seq?.updateStep(this._selectedStep, { probability: parseInt(probInput.value, 10) / 100 });
      });
      probWrap.append(probInput, probVal);
      bar.appendChild(probWrap);
      this._propsEls.probInput = probInput;
      this._propsEls.probVal = probVal;
    }

    if (caps.ratchet) {
      const ratWrap = document.createElement("label");
      ratWrap.className = "wam-pr-prop";
      ratWrap.textContent = "Ratch";
      const ratSel = document.createElement("select");
      ratSel.className = "wam-select";
      ratSel.dataset.prProp = "ratchet";
      for (const r of [1, 2, 3]) {
        const opt = document.createElement("option");
        opt.value = String(r);
        opt.textContent = `${r}x`;
        ratSel.appendChild(opt);
      }
      ratSel.addEventListener("change", () => {
        this._seq?.updateStep(this._selectedStep, { ratchet: parseInt(ratSel.value, 10) });
      });
      ratWrap.appendChild(ratSel);
      bar.appendChild(ratWrap);
      this._propsEls.ratSel = ratSel;
    }

    if (caps.conditions) {
      const condWrap = document.createElement("label");
      condWrap.className = "wam-pr-prop";
      condWrap.textContent = "Cond";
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

    return bar;
  }

  _paintCells() {
    const steps = this._seq?.steps ?? [];
    for (const cell of this._cellMap.values()) {
      const s = Number(cell.dataset.prStep);
      const midi = Number(cell.dataset.prNote);
      const step = steps[s];
      const isActive = !!(step?.active && step.note === midi);
      cell.toggleAttribute("data-active", isActive);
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
    if (p.accBtn) p.accBtn.toggleAttribute("data-active", !!step.accent);
    if (p.probInput && p.probVal) {
      const pct = Math.round((step.probability ?? 1) * 100);
      p.probInput.value = String(pct);
      p.probVal.textContent = `${pct}%`;
    }
    if (p.ratSel) p.ratSel.value = String(step.ratchet ?? 1);
    if (p.condSel) p.condSel.value = normalizeCondition(step.conditions);
  }
}

customElements.define("wam-piano-roll", WebAudioPianoRoll);
