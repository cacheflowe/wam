/**
 * SequencerPanel — self-contained UI + pattern state component (step grid,
 * pattern tabs (A, B, … AA), Length (16/32/64), mini step-strips, chain bar, speed / density / rotate /
 * compact / rand controls).
 *
 * Composed by WebAudioControlsBase (as `this._seqPanel`) so the panel owns
 * its DOM and pattern state behind an explicit interface that other views
 * (like the upcoming tracker) can share without private reach-ins.
 */
import { createCtrl, createSection } from "../controls-factory.js";
import "../slider.js";
import "../piano-roll.js";
import { snapMidiToScaleOpts } from "../step-seq.js";
import { Events } from "../../global/events.js";
import { EXTRAS_LABELS, HITS_RANGES, LENGTH_LABELS, NOTE_LABELS, randomChoices, RHYTHM_LABELS, roleHasNotes, SLICE_LABELS } from "../../global/pattern-gen.js";
import { adaptSteps, copyPattern, getClip, noteKind } from "../../global/pattern-clipboard.js";
import {
  compactStep,
  normalizeLength,
  patternIndexForName,
  patternLength,
  patternNameForIndex,
  PATTERN_LENGTHS,
  resizeSteps,
  sortPatternNames,
  STEPS,
} from "../../global/pattern-track.js";
import { undoHistory } from "../../global/undo-history.js";
import { flushGestures, recordAction } from "../../global/undo-recorder.js";
import { setIcon } from "../icons.js";

const MAX_CHAIN_LENGTH = 64;

/** Values each randomize menu accepts (anything else in a saved song is dropped). */
const RANDOM_OPTIONS = {
  rhythm: new Set(Object.keys(RHYTHM_LABELS)),
  hits: new Set(Object.keys(HITS_RANGES)),
  scheme: new Set([...Object.keys(NOTE_LABELS), ...Object.keys(SLICE_LABELS)]),
  lengths: new Set(Object.keys(LENGTH_LABELS)),
  extras: new Set(Object.keys(EXTRAS_LABELS)),
};

export class SequencerPanel {
  constructor(host) {
    this._host = host;
    this.seq = null;
    this.patterns = null;
    this.chain = [0];
    this.chainPosition = 0;
    this.playingPattern = "A";
    this.speedMultiplier = 1;
    this.patternTabs = {};
    this.miniStripDots = {};
    this._patternTabsWrap = null;
    this._removePatternBtn = null;
    this.chainBarEl = null;
    this.chainPills = [];
    this.speedSelect = null;
    this.densityInput = null;
    this.rotateInput = null;
    this.rotateIntervalInput = null;
    this.swingKnob = null;
    this.jitterKnob = null;
    this.velVarKnob = null;
    this.seqUndoBtn = null;
    this.seqRedoBtn = null;
    this.randBtn = null;
    this.randNotesBtn = null;
    this.shiftLeftBtn = null;
    this.shiftRightBtn = null;
    this.compactBtn = null;
    this.pianoRollBtn = null;
    this.pianoRoll = null;
    this._pianoRollActive = false;
    this._stepsSectionEl = null;
    this._seqSectionEl = null;
    this._humanizeSectionEl = null;
    this._generateSectionEl = null;
    this._miniPlayheadPattern = null;
    this._restoreEpoch = 0;
    this.evolveBtn = null;
    this.randRhythmBtn = null;
    this.randExtrasBtn = null;
    this._randomOptions = {}; // pinned randomize choices (see setRandomOption)
    this._randSelects = {};
    this._undoChangeHandler = null;
    this._evolveChangeHandler = null;
  }

  disconnect() {
    if (this._undoChangeHandler) {
      document.removeEventListener(Events.UNDO_CHANGE, this._undoChangeHandler);
      this._undoChangeHandler = null;
    }
    if (this._onClipboard) {
      document.removeEventListener(Events.PATTERN_CLIPBOARD, this._onClipboard);
      this._onClipboard = null;
    }
    if (this._evolveChangeHandler) {
      this._host.removeEventListener(Events.EVOLVE_CHANGE, this._evolveChangeHandler);
      this._evolveChangeHandler = null;
    }
  }

  /** Pattern names this panel currently holds (sorted A..Z, AA.., empty when unmounted). */
  get patternNames() {
    return this.patterns ? sortPatternNames(Object.keys(this.patterns).filter((n) => this.patterns[n])) : [];
  }

  /** Does pattern `name` have at least one active step? */
  patternHasSteps(name) {
    return !!this.patterns?.[name]?.steps?.some((s) => s.active);
  }

  /** Name of the pattern tab currently selected for editing. */
  editedPatternName() {
    return Object.entries(this.patternTabs).find(([, t]) => t.hasAttribute("data-active"))?.[0] ?? this.patternNames[0] ?? "A";
  }

  /** Build the Sequencer section (Speed, Density, Rotate, Rot.Bars). */
  buildSection(seqControls, { onRandomize = null } = {}) {
    // Steps section: collapsible wrapper for the step grid; the Compact header toggle
    // lives here next to the steps interface. Built before the pill bar reads sections.
    const { el: stepsEl } = createSection("Steps");
    stepsEl.querySelector(".wam-section-controls")?.remove();
    const stepsTitleRow = stepsEl.querySelector(".wam-title");
    stepsTitleRow.textContent = "";
    stepsTitleRow.classList.add("wam-title-row");
    const stepsTitleText = document.createElement("span");
    stepsTitleText.className = "wam-title-text";
    stepsTitleText.textContent = "Steps";
    const compactBtn = document.createElement("button");
    compactBtn.type = "button";
    compactBtn.textContent = "Compact";
    compactBtn.className = "wam-toggle-btn wam-title-toggle";
    compactBtn.setAttribute("data-tooltip", "Hide per-step note/probability/ratchet controls — fits more steps per row on small screens.");
    compactBtn.addEventListener("click", () => {
      if (!this.seq) return;
      this.seq.compact = !this.seq.compact;
      compactBtn.toggleAttribute("data-active", this.seq.compact);
      this._host._emitChange();
    });

    const pianoRollBtn = document.createElement("button");
    pianoRollBtn.type = "button";
    pianoRollBtn.textContent = "Roll";
    pianoRollBtn.className = "wam-toggle-btn wam-title-toggle";
    pianoRollBtn.setAttribute("data-piano-roll-toggle", "");
    pianoRollBtn.setAttribute("data-tooltip", "Toggle Piano Roll / Slice Lane sequencer view");
    pianoRollBtn.hidden = true;
    pianoRollBtn.addEventListener("click", () => this.setPianoRollOpen(!this._pianoRollActive));

    // Sequencer speed multiplier: sits beside pattern length in the Steps header.
    this.speedSelect = document.createElement("select");
    this.speedSelect.className = "wam-select wam-seq-speed";
    this.speedSelect.setAttribute("data-seq-speed", "");
    this.speedSelect.setAttribute("aria-label", "Speed");
    this.speedSelect.title = "Playback rate multiplier for this instrument (0.5x half-time, 1x normal, 2x double-time)";
    [0.5, 1, 2].forEach((val) => {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = val === 0.5 ? "0.5x" : val === 1 ? "1x" : "2x";
      if (val === 1) opt.selected = true;
      this.speedSelect.appendChild(opt);
    });
    this.speedSelect.addEventListener("change", () => {
      this.speedMultiplier = parseFloat(this.speedSelect.value);
      this._host._emitChange();
    });

    // Pattern length: one length for every pattern on this track.
    const lengthSelect = document.createElement("select");
    lengthSelect.className = "wam-select wam-seq-length";
    lengthSelect.setAttribute("data-seq-length", "");
    lengthSelect.setAttribute("data-no-undo", ""); // setPatternLength records its own undo step
    lengthSelect.title = "Pattern length (all patterns on this track). Longer: repeats the existing bars. Shorter: drops the end. Undoable.";
    for (const n of PATTERN_LENGTHS) {
      const opt = document.createElement("option");
      opt.value = String(n);
      opt.textContent = `${n} steps`;
      lengthSelect.appendChild(opt);
    }
    lengthSelect.addEventListener("change", () => {
      this.setPatternLength(parseInt(lengthSelect.value, 10));
      this._syncLengthUI();
    });
    this.lengthSelect = lengthSelect;

    const toggleGroup = document.createElement("div");
    toggleGroup.className = "wam-evolve-row";
    toggleGroup.append(this.speedSelect, lengthSelect, compactBtn, pianoRollBtn);
    stepsTitleRow.append(stepsTitleText, toggleGroup);
    this.compactBtn = compactBtn;
    this.pianoRollBtn = pianoRollBtn;
    this._stepsSectionEl = stepsEl;

    const { el, controls: seqCtrl } = createSection("Playback");

    const addNum = (label, tooltip, min, max, initial, paramKey, refKey) => {
      const wrap = createCtrl(label, { tooltip });
      const input = document.createElement("wam-slider");
      input.setAttribute("size", "md");
      input.setAttribute("param", paramKey);
      input.setAttribute("label", "");
      input.setAttribute("min", String(min));
      input.setAttribute("max", String(max));
      input.setAttribute("step", "1");
      input.setAttribute("default", String(initial));
      input.value = initial;
      input.className = "wam-num-slider";
      const commit = (val) => {
        const n = Math.round(Number(val));
        if (!Number.isFinite(n)) return;
        this.seq?.setPatternParams({ [paramKey]: n });
        this._host._emitChange();
      };
      input.addEventListener("slider-input", (e) => commit(e.detail.value));
      input.addEventListener("change", () => commit(input.value));
      wrap.appendChild(input);
      seqCtrl.appendChild(wrap);
      this[refKey] = input;
    };

    addNum("Density", "Play this pattern every N bars. 1 = every bar.", 1, 16, 1, "playEvery", "densityInput");
    addNum("Rotate", "Shift pattern left by N steps each rotation interval.", 0, 15, 0, "rotationOffset", "rotateInput");
    addNum("Rot.Bars", "Apply rotation every N bars.", 1, 16, 1, "rotationIntervalBars", "rotateIntervalInput");

    // --- Humanize sliders (Swing / Jitter / Vel±) ---
    const { el: humanizeEl, controls: humanizeCtrls } = createSection("Humanize");
    const humanizeSpec = [
      ["seqSwing", "swing", "Swing", "Delay off-beat 16th steps by 0–75% of a step (33 = triplet shuffle).", 0, 75, 1, "%", "swingKnob"],
      ["seqJitter", "jitter", "Jitter", "Humanize timing by ±0–20 ms per hit.", 0, 20, 1, "ms", "jitterKnob"],
      ["seqVelVar", "velVar", "Vel±", "Humanize hit velocity by ±0–20%.", 0, 20, 1, "%", "velVarKnob"],
    ];
    for (const [param, paramKey, label, tooltip, min, max, step, unit, refKey] of humanizeSpec) {
      const wrap = createCtrl(label, { tooltip });
      const slider = document.createElement("wam-slider");
      slider.className = "wam-num-slider";
      slider.setAttribute("size", "md");
      slider.setAttribute("param", param);
      slider.setAttribute("label", "");
      slider.setAttribute("min", String(min));
      slider.setAttribute("max", String(max));
      slider.setAttribute("step", String(step));
      slider.setAttribute("unit", unit);
      slider.setAttribute("default", "0");
      slider.value = 0;
      const onHumanize = (e) => {
        const v = Math.round(e?.detail?.value ?? Number(slider.value) ?? 0);
        if (!Number.isFinite(v)) return;
        this.setHumanizeParam(paramKey, v);
        this._host._emitChange();
      };
      slider.addEventListener("slider-input", onHumanize);
      slider.addEventListener("knob-input", onHumanize);
      slider.addEventListener("input", onHumanize);
      slider.addEventListener("change", onHumanize);
      wrap.appendChild(slider);
      humanizeCtrls.appendChild(wrap);
      (this._humanizeKnobs ??= {})[paramKey] = slider;
      this[refKey] = slider;
      this[refKey.replace(/Knob$/, "Input")] = slider;
    }
    this._humanizeSectionEl = humanizeEl;
    seqControls?.appendChild(humanizeEl);

    // --- Generate section — Rand / Evolve / Keep / Return / Undo+Redo ---
    this.disconnect();
    this._undoChangeHandler = () => this._syncUndoButtons();
    document.addEventListener(Events.UNDO_CHANGE, this._undoChangeHandler);

    const canEvolve = !!(this._host._instrument?.patternRole ?? this._host._instrument?.constructor.PATTERN_ROLE);
    if (onRandomize || canEvolve) {
      const { el: genEl, controls: genCtrls } = createSection("Generate");
      if (onRandomize) {
        // display: contents, so its controls lay out as part of the section.
        this._randEl = document.createElement("div");
        this._randEl.className = "wam-rand-controls";
        this._onRandomize = onRandomize;
        genCtrls.appendChild(this._randEl);
        this._randRole = undefined;
        this.syncRandomizeUI();
      } else {
        this._randEl = this.randBtn = this.randNotesBtn = this.randRhythmBtn = this.randExtrasBtn = null;
      }
      if (canEvolve) {
        const evolveWrap = createCtrl("Evolve", {
          tooltip: "Mutate the currently selected pattern tab (undoable)",
        });
        const evolveBtn = this._makeActionBtn();
        setIcon(evolveBtn, "sparkles");
        evolveBtn.title = "Evolve the selected pattern (undoable)";
        evolveBtn.addEventListener("click", () => this._host.evolveNow?.(0.5));
        evolveWrap.appendChild(evolveBtn);
        genCtrls.appendChild(evolveWrap);
        this.evolveBtn = evolveBtn;
        this._evolveChangeHandler = () => this._refreshEvolveButtons();
        this._host.addEventListener(Events.EVOLVE_CHANGE, this._evolveChangeHandler);
        this._refreshEvolveButtons();
      } else {
        this.evolveBtn = null;
      }
      genCtrls.appendChild(this._buildShiftControls());
      genCtrls.appendChild(this._buildUndoControls());
      this._generateSectionEl = genEl;
      seqControls?.appendChild(genEl);
    } else {
      this.randBtn = null;
      this.randNotesBtn = null;
      this.evolveBtn = null;
      this.shiftLeftBtn = null;
      this.shiftRightBtn = null;
      this.seqUndoBtn = null;
      this.seqRedoBtn = null;
      this._generateSectionEl = null;
    }

    this._seqSectionEl = el;
    seqControls?.appendChild(el);
    seqControls?.appendChild(stepsEl);
    return { el, controls: seqCtrl };
  }

  get _role() {
    const inst = this._host._instrument;
    return inst?.patternRole ?? inst?.constructor.PATTERN_ROLE;
  }

  /**
   * (Re)build the Randomize buttons and menus for the instrument's current role.
   * Cheap when the role hasn't changed; the Sampler calls it when it switches
   * between drum and melodic.
   */
  syncRandomizeUI() {
    if (!this._randEl) return;
    const role = this._role;
    if (role === this._randRole) return;
    this._randRole = role;
    this._randEl.textContent = "";
    this._randSelects = {};

    const button = (icon, title, onClick) => {
      const btn = this._makeActionBtn();
      setIcon(btn, icon);
      btn.title = title;
      btn.addEventListener("click", onClick);
      return btn;
    };
    const host = this._host;
    const hasNotes = roleHasNotes(role) && typeof host.randomizeNotes === "function";
    const wrap = createCtrl("Rand", {
      tooltip: `New pattern  ·  New rhythm${hasNotes ? " (keeps the notes)  ·  New notes (keeps the rhythm)" : ""}  ·  New extras: ghosts and conditions`,
    });
    const row = document.createElement("div");
    row.className = "wam-evolve-row";
    this.randBtn = button("dice-5", "Randomize the step pattern", (e) => this._onRandomize(e));
    row.append(this.randBtn);
    this.randRhythmBtn = this.randNotesBtn = this.randExtrasBtn = null;
    if (role) {
      this.randRhythmBtn = button("grid-3x3", "Randomize rhythm only (keep the notes)", () => host.randomizeRhythm());
      row.append(this.randRhythmBtn);
      if (hasNotes) {
        this.randNotesBtn = button("music", "Randomize notes only (keep active steps)", () => host.randomizeNotes());
        row.append(this.randNotesBtn);
      }
      this.randExtrasBtn = button("zap", "Randomize extras only: ghosts and conditions (keep steps and notes)", () => host.randomizeExtras());
      row.append(this.randExtrasBtn);
    }
    wrap.appendChild(row);
    this._randEl.appendChild(wrap);
    if (!role) return;

    const { suited, others, notes, lengths } = randomChoices(role);
    const menu = (key, label, tooltip, groups) => {
      const ctrl = createCtrl(label, { tooltip });
      const select = document.createElement("select");
      select.className = "wam-select";
      select.setAttribute("data-rand-option", key);
      select.setAttribute("data-no-undo", ""); // only steers the next Rand
      select.setAttribute("aria-label", `Randomize: ${label}`);
      select.append(new Option("Auto", ""));
      for (const [groupLabel, entries] of groups) {
        if (!entries.length) continue;
        let into = select;
        if (groupLabel) {
          into = document.createElement("optgroup");
          into.label = groupLabel;
          select.append(into);
        }
        for (const [id, text] of entries) into.append(new Option(text, id));
      }
      select.addEventListener("change", () => {
        this.setRandomOption(key, select.value);
        host._emitChange();
      });
      ctrl.appendChild(select);
      this._randEl.appendChild(ctrl);
      this._randSelects[key] = select;
    };
    menu("rhythm", "Style", "Rhythm the dice draw from. Auto picks one that suits the instrument.", [["Suits this instrument", suited], ["More", others]]);
    menu("hits", "Hits", "Hits per 16 steps", [[null, Object.entries(HITS_RANGES).map(([id, [min, max]]) => [id, `${id[0].toUpperCase()}${id.slice(1)} (${min}–${max})`])]]);
    if (notes.length) {
      if (role === "slicer") menu("scheme", "Slices", "Order the slices play in", [[null, notes]]);
      else menu("scheme", "Notes", "How the melody moves", [[null, notes]]);
    }
    if (lengths.length) menu("lengths", "Lengths", "Note lengths", [[null, lengths]]);
    menu("extras", "Extras", "How many ghosts and conditions", [[null, Object.entries(EXTRAS_LABELS)]]);
    this._syncRandomSelects();
  }

  /** Randomize menus: only the ones set by the user, as generatePattern options. */
  get randomOptions() {
    return { ...this._randomOptions };
  }

  /** Pin a randomize choice (`rhythm`, `hits`, `scheme`, `lengths`, `extras`); empty = Auto. */
  setRandomOption(key, value) {
    if (!RANDOM_OPTIONS[key]) return;
    if (value && RANDOM_OPTIONS[key].has(value)) this._randomOptions[key] = value;
    else delete this._randomOptions[key];
    this._syncRandomSelects();
  }

  _syncRandomSelects() {
    // A choice this role doesn't offer (Sampler switched to drums) reads as Auto and is ignored.
    for (const [key, select] of Object.entries(this._randSelects ?? {})) {
      const v = this._randomOptions[key] ?? "";
      select.value = [...select.options].some((o) => o.value === v) ? v : "";
    }
  }

  /** Build Left / Right pattern-shift control pair. */
  _buildShiftControls() {
    const shiftWrap = createCtrl("Shift", {
      tooltip: "Shift active pattern left  ·  Shift active pattern right (undoable)",
    });
    const row = document.createElement("div");
    row.className = "wam-evolve-row";
    const shiftLeftBtn = this._makeActionBtn();
    setIcon(shiftLeftBtn, "arrow-left");
    shiftLeftBtn.title = "Shift pattern steps left";
    shiftLeftBtn.addEventListener("click", () => this.shiftActivePattern(-1));
    const shiftRightBtn = this._makeActionBtn();
    setIcon(shiftRightBtn, "arrow-right");
    shiftRightBtn.title = "Shift pattern steps right";
    shiftRightBtn.addEventListener("click", () => this.shiftActivePattern(1));
    row.append(shiftLeftBtn, shiftRightBtn);
    shiftWrap.appendChild(row);
    this.shiftLeftBtn = shiftLeftBtn;
    this.shiftRightBtn = shiftRightBtn;
    return shiftWrap;
  }

  /** Build scoped Undo / Redo control pair for this sequencer. */
  _buildUndoControls() {
    const undoWrap = createCtrl("Undo", {
      tooltip: "Undo / Redo this sequencer's edits (steps, clear, copy, chain, rand, evolve)",
    });
    const row = document.createElement("div");
    row.className = "wam-evolve-row";
    const undoBtn = this._makeActionBtn();
    setIcon(undoBtn, "undo-2");
    undoBtn.addEventListener("click", () => undoHistory.undo({ scope: this }));
    const redoBtn = this._makeActionBtn();
    setIcon(redoBtn, "redo-2");
    redoBtn.addEventListener("click", () => undoHistory.redo({ scope: this }));
    row.append(undoBtn, redoBtn);
    undoWrap.appendChild(row);
    this.seqUndoBtn = undoBtn;
    this.seqRedoBtn = redoBtn;
    this._syncUndoButtons();
    return undoWrap;
  }

  /** Sync scoped Undo / Redo button disabled state and tooltips from `undoHistory`. */
  _syncUndoButtons() {
    if (this.seqUndoBtn) {
      const can = undoHistory.canUndoFor(this);
      const next = can ? undoHistory.nextUndoLabelFor(this) : null;
      this.seqUndoBtn.disabled = !can;
      this.seqUndoBtn.title = next ? `Undo: ${next}` : "Nothing to undo in this sequencer";
    }
    if (this.seqRedoBtn) {
      const can = undoHistory.canRedoFor(this);
      const next = can ? undoHistory.nextRedoLabelFor(this) : null;
      this.seqRedoBtn.disabled = !can;
      this.seqRedoBtn.title = next ? `Redo: ${next}` : "Nothing to redo in this sequencer";
    }
  }

  /** Create and wire `<wam-step-seq>`, pattern tabs, mini-strips, and chain bar. */
  mount(expanded, color, baseOpts = {}, onRandomize = null) {
    const instrument = this._host._instrument;
    this.seq = document.createElement("wam-step-seq");
    this.seq._instrument = instrument;
    this.seq._seqPanel = this;
    if (!instrument.steps.length) {
      instrument.steps = baseOpts.steps ?? [];
    }
    const instrumentSteps = instrument.steps.map((s) => ({ ...s }));
    this.seq.init({ ...baseOpts, steps: instrumentSteps });
    // Compact display is a real-time layout preference, not serialized song data.
    this.seq.compact = true;

    // Tracks start with a single pattern A; additional patterns (B, C, ..., AA..) are created on demand.
    this.patterns = {
      A: { steps: instrumentSteps },
    };
    this.chain = [0];
    this.chainPosition = 0;
    this.playingPattern = "A";

    this._stepsSectionEl.appendChild(this.seq);
    this.compactBtn?.toggleAttribute("data-active", true);
    this._syncPianoRollAvailability();
    this._buildPatternSelector(expanded, color);
    this.refreshAllMiniStrips();
    this._syncLengthUI();

    this.seq.addEventListener(Events.STEP_CHANGE, () => {
      this.syncPatternEdit();
      this.pianoRoll?.sync();
      this._host.__evolver?.userEdited(this.editedPatternName());
      this._host._emitChange();
    });
    this.seq.addEventListener(Events.STEP_ACTIVE, (e) => {
      this.pianoRoll?.setActiveStep(e.detail?.index ?? -1);
    });
    this.seq.addEventListener("note-options-change", (e) => {
      const opts = e.detail?.noteOptions;
      const isSlice = Array.isArray(opts) && opts.length > 0 && opts.every(([lbl]) => /^[SC]\d+$/i.test(lbl));
      if (!isSlice && e.detail?.visible && opts?.length) {
        this.syncPatternEdit();
        if (this._host._instrument) {
          this._host._instrument.steps = this._cloneSteps(this.seq.steps);
        }
        const vals = opts.map(([, m]) => m);
        const edited = this.editedPatternName();
        for (const name of this.patternNames) {
          const steps = this.patterns?.[name]?.steps;
          if (!steps || name === edited) continue;
          for (const s of steps) {
            const cur = Number(s.note);
            const prev = s.note != null && Number.isFinite(cur) ? cur : vals[0];
            s.note = snapMidiToScaleOpts(prev, vals);
          }
        }
      }
      this._syncPianoRollAvailability();
      if (this._pianoRollActive) this.pianoRoll?.sync();
    });
    this.seq.addEventListener(Events.PATTERN_CHANGE, () => {
      this._host._emitChange();
    });
    this._refreshEvolveButtons();
    return this.seq;
  }

  _syncPianoRollAvailability() {
    const canRoll = Boolean(this.seq?.capabilities?.notes);
    if (this.pianoRollBtn) this.pianoRollBtn.hidden = !canRoll;
    if (!canRoll && this._pianoRollActive) {
      this.setPianoRollOpen(false);
    }
  }

  /** Toggle between `<wam-step-seq>` grid and `<wam-piano-roll>` over the exact same steps. */
  setPianoRollOpen(open) {
    if (!this.seq || !this._stepsSectionEl) return;
    const canRoll = Boolean(this.seq.capabilities?.notes);
    const next = !!open && canRoll;
    this._pianoRollActive = next;
    this.pianoRollBtn?.toggleAttribute("data-active", next);
    if (this.compactBtn) this.compactBtn.hidden = next;

    if (next) {
      if (!this.pianoRoll) {
        const roll = document.createElement("wam-piano-roll");
        this._stepsSectionEl.appendChild(roll);
        roll.bind(this.seq, {
          color: this._host?._color || this._host?._defaultColor?.() || "#4f8",
          instrument: this._host?._instrument ?? null,
          fxChain: () => this._host?._fxUnit?.chain ?? null,
          onAudition: (midi) => this._host?.playNote?.(midi, { velocity: 0.85, snapToScale: false }),
          onTranspose: (semitones) => this.transposeActivePattern(semitones),
        });
        this.pianoRoll = roll;
      } else {
        this.pianoRoll.sync();
      }
      this.pianoRoll.hidden = false;
      this.seq.hidden = true;
      // Back where you left this pattern; centered on its notes the first time.
      this.pianoRoll.restoreView(this.editedPatternName());
    } else {
      if (this.pianoRoll) this.pianoRoll.hidden = true;
      this.seq.hidden = false;
    }
  }

  _buildPatternSelector(container, color) {
    const patternRow = document.createElement("div");
    patternRow.className = "wam-pattern-row";
    for (const sec of [this._seqSectionEl, this._humanizeSectionEl, this._generateSectionEl]) {
      if (sec && sec.parentNode === container) patternRow.appendChild(sec);
    }

    // --- Unified Patterns & Chain system ---
    const { el: patSystemEl, controls: patSystemCtrls } = createSection("Patterns & Chain");
    patSystemEl.classList.add("wam-patterns-system");

    const patternsWrap = createCtrl("Patterns", {
      tooltip: "Click pattern to edit · + creates a new pattern · dot shows which pattern is playing.",
    });
    const tabs = document.createElement("div");
    tabs.className = "wam-pattern-tabs";
    this._patternTabsWrap = tabs;
    patternsWrap.appendChild(tabs);
    patSystemCtrls.appendChild(patternsWrap);

    const chainWrap = createCtrl("Chain", {
      tooltip: "Bar playback order — click pill to cycle patterns (Shift reverses), × or right-click to remove, + to append.",
    });
    chainWrap.classList.add("wam-subgroup-sep");
    this.chainBarEl = document.createElement("div");
    this.chainBarEl.className = "wam-chain-bar";
    this.chainPills = [];
    this.updateChainBar(color);
    chainWrap.appendChild(this.chainBarEl);
    patSystemCtrls.appendChild(chainWrap);

    const patOpsWrap = createCtrl("Pattern", {
      tooltip: "Copy active pattern (to next empty or new slot) · Copy to / paste from the clipboard (any track) · Clear steps · Remove pattern",
    });
    patOpsWrap.classList.add("wam-subgroup-sep");
    const patOpsCol = document.createElement("div");
    patOpsCol.className = "wam-pattern-ops";
    for (const [iconName, title, extraClass, attr, fn] of [
      ["copy", "Copy active pattern to next empty tab or new pattern — undoable", null, null, () => this.copyActivePattern()],
      ["clipboard", "Copy this pattern to the clipboard — paste it on any track", null, "data-pattern-clip-copy", () => this.copyToClipboard()],
      ["clipboard-paste", "", null, "data-pattern-clip-paste", () => this.pasteFromClipboard()],
      ["x", "Clear active pattern — undoable", "wam-action-btn-danger", null, () => this.clearActivePattern()],
      ["minus", "Remove active pattern (when > 1 pattern exists) — undoable", "wam-action-btn-danger", "data-pattern-remove", () => this.removePattern()],
    ]) {
      const btn = this._makeActionBtn();
      setIcon(btn, iconName);
      btn.title = title;
      if (extraClass) btn.classList.add(extraClass);
      if (attr) btn.setAttribute(attr, "");
      if (attr === "data-pattern-remove") this._removePatternBtn = btn;
      if (attr === "data-pattern-clip-paste") this._pasteBtn = btn;
      btn.addEventListener("click", fn);
      patOpsCol.appendChild(btn);
    }
    this._syncPasteBtn();
    // Every track's Paste button follows the shared clipboard.
    this._onClipboard = () => this._syncPasteBtn();
    document.addEventListener(Events.PATTERN_CLIPBOARD, this._onClipboard);
    this._renderPatternTabs();
    patOpsWrap.appendChild(patOpsCol);
    patSystemCtrls.appendChild(patOpsWrap);

    const chainOpsWrap = createCtrl("Chain Ops", {
      tooltip: "Duplicate chain length  ·  Reset chain to single pattern A",
    });
    const chainOpsCol = document.createElement("div");
    chainOpsCol.className = "wam-pattern-ops";
    for (const [iconName, title, fn] of [
      ["copy-plus", "Duplicate chain", () => this.duplicateChain()],
      ["rotate-ccw", "Reset to single pattern", () => this.resetChain()],
    ]) {
      const btn = this._makeActionBtn();
      setIcon(btn, iconName);
      btn.title = title;
      btn.addEventListener("click", fn);
      chainOpsCol.appendChild(btn);
    }
    chainOpsWrap.appendChild(chainOpsCol);
    patSystemCtrls.appendChild(chainOpsWrap);

    if (!this._generateSectionEl) {
      const fallbackShift = this._buildShiftControls();
      fallbackShift.classList.add("wam-subgroup-sep");
      patSystemCtrls.appendChild(fallbackShift);
      patSystemCtrls.appendChild(this._buildUndoControls());
    }

    patternRow.appendChild(patSystemEl);

    // Steps goes last in the group, with every other control above the grid.
    this._stepsSectionEl.before(patternRow);
  }

  _nextPatternName() {
    let idx = 0;
    while (this.patterns?.[patternNameForIndex(idx)]) idx++;
    return patternNameForIndex(idx);
  }

  _renderPatternTabs() {
    const tabs = this._patternTabsWrap;
    if (!tabs) return;
    const prevEdited = Object.entries(this.patternTabs).find(([, t]) => t.hasAttribute("data-active"))?.[0] ?? null;
    const names = this.patternNames;
    const activeName = prevEdited && this.patterns?.[prevEdited] ? prevEdited : (names[0] ?? "A");

    tabs.innerHTML = "";
    this.patternTabs = {};
    this.miniStripDots = {};

    for (const name of names) {
      const col = document.createElement("div");
      col.className = "wam-pattern-col";

      const tab = this._makeActionBtn();
      tab.className += " wam-pattern-tab";
      tab.textContent = name;
      tab.title = `${name} — click to edit`;
      this._stylePatternTab(tab, name === activeName, this.playingPattern === name);
      tab.addEventListener("click", () => this.selectPattern(name));
      col.appendChild(tab);
      this.patternTabs[name] = tab;

      const miniStrip = document.createElement("div");
      miniStrip.className = "wam-mini-strip";
      const dots = [];
      for (let i = 0; i < 16; i++) {
        const dot = document.createElement("span");
        dot.className = "wam-mini-dot";
        miniStrip.appendChild(dot);
        dots.push(dot);
      }
      col.appendChild(miniStrip);
      this.miniStripDots[name] = dots;
      tabs.appendChild(col);
    }

    const addBtn = this._makeActionBtn();
    addBtn.className += " wam-pattern-add-btn";
    addBtn.textContent = "+";
    addBtn.title = "Add new empty pattern — undoable";
    addBtn.setAttribute("data-pattern-add", "");
    addBtn.addEventListener("click", () => this.addPattern());
    tabs.appendChild(addBtn);

    if (this._removePatternBtn) {
      this._removePatternBtn.disabled = names.length <= 1;
    }
  }

  _makeActionBtn() {
    const btn = document.createElement("button");
    btn.className = "wam-action-btn";
    return btn;
  }

  /** Sync Evolve button disabled state from the evolver. */
  _refreshEvolveButtons() {
    if (!this.evolveBtn) return;
    this.evolveBtn.disabled = !this._host?.evolver;
  }

  _stylePatternTab(tab, isActive, isPlaying) {
    tab.toggleAttribute("data-active", !!isActive);
    tab.toggleAttribute("data-playing", !!isPlaying);
  }

  /** Steps per mini-strip dot: the strip is always 16 dots, so 32/64-step patterns group 2/4 steps per dot. */
  get _miniGroup() {
    return Math.max(1, this.patternLength / STEPS);
  }

  refreshMiniStrip(name) {
    const dots = this.miniStripDots?.[name];
    const steps = this.patterns?.[name]?.steps;
    if (!dots || !steps) return;
    const g = this._miniGroup;
    dots.forEach((dot, i) => dot.toggleAttribute("data-on", steps.slice(i * g, i * g + g).some((s) => s?.active)));
  }

  refreshAllMiniStrips() {
    Object.keys(this.patternTabs).forEach((name) => this.refreshMiniStrip(name));
  }

  setPlayhead(name, index) {
    if (this._miniPlayheadPattern && this._miniPlayheadPattern !== name) {
      this.miniStripDots?.[this._miniPlayheadPattern]?.forEach((d) => d.removeAttribute("data-current"));
    }
    const dots = this.miniStripDots?.[name];
    if (!dots) return;
    const dot = index >= 0 ? Math.floor(index / this._miniGroup) : -1;
    dots.forEach((d, i) => d.toggleAttribute("data-current", i === dot));
    this._miniPlayheadPattern = name;
  }

  clearPlayhead() {
    if (!this._miniPlayheadPattern) return;
    this.miniStripDots?.[this._miniPlayheadPattern]?.forEach((d) => d.removeAttribute("data-current"));
    this._miniPlayheadPattern = null;
  }

  /** Update chain UI when PatternTrack moves to a new entry. */
  followChain(chainIndex, patternName) {
    this.chainPosition = chainIndex;
    this.playingPattern = patternName;
    const color = this._host._defaultColor?.() || "#0f0";
    this.updateChainBar(color);
    this.updateTabPlayingIndicators(color);
  }

  /** UI follow-up once PatternTrack activates a launched pattern. */
  onPatternLaunched(name) {
    this.chainPosition = 0;
    this.playingPattern = name;
    const color = this._host._defaultColor?.() || "#0f0";
    this.updateChainBar(color);
    Object.entries(this.patternTabs).forEach(([n, tab]) => tab.toggleAttribute("data-active", n === name));
    this.selectPattern(name);
    this._host.dispatchEvent(new CustomEvent(Events.PATTERN_LAUNCHED, { bubbles: true, detail: { name } }));
    this._host._emitChange();
  }

  /** Point a headless PatternTrack at this panel's live pattern data. */
  syncTrack(track) {
    track.patterns = this.patterns ?? { A: { steps: this._host._instrument?.steps ?? [] } };
    track.chain = this.chain ?? [0];
    track.params = this.seq?.getPatternParams() ?? {};
    track.speed = this.speedMultiplier ?? 1;
  }

  /** Reset playhead and chain position on transport stop/play. */
  reset(track) {
    this.syncTrack(track);
    const pending = track.queued;
    track.reset();
    if (pending) this.onPatternLaunched(pending);
    this.chainPosition = 0;
    const firstName = patternNameForIndex(this.chain?.[0] ?? 0);
    this.playingPattern = this.patterns?.[firstName] ? firstName : (this.patternNames[0] ?? "A");
    this.clearPlayhead();
  }

  updateChainBar(color) {
    const chainBar = this.chainBarEl;
    if (!chainBar) return;
    chainBar.innerHTML = "";
    this.chainPills = [];

    this.chain.forEach((idx, pos) => {
      const pName = patternNameForIndex(idx);
      const pill = this._makeActionBtn();
      pill.className += " wam-chain-pill";
      const pillNum = document.createElement("span");
      pillNum.className = "wam-chain-num";
      pillNum.textContent = pos + 1;
      pill.appendChild(pillNum);
      pill.appendChild(document.createTextNode(pName));
      pill.title = `Bar ${pos + 1}: ${pName} (click to cycle, Shift-click reverse, right-click to remove)`;
      pill.toggleAttribute("data-playing", pos === this.chainPosition);
      pill.addEventListener("click", (e) => {
        e.stopPropagation();
        this._cycleChainEntry(pos, e.shiftKey ? -1 : 1);
      });

      pill.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        this.removeChainEntry(pos);
      });
      if (this.chain.length > 1) {
        const removeBtn = document.createElement("span");
        removeBtn.className = "wam-chain-remove";
        removeBtn.textContent = "×";
        removeBtn.title = "Remove from chain";
        removeBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.removeChainEntry(pos);
        });
        pill.appendChild(removeBtn);
      }
      chainBar.appendChild(pill);
      this.chainPills.push(pill);
    });

    const addBtn = this._makeActionBtn();
    addBtn.className += " wam-chain-add-btn";
    addBtn.textContent = "+";
    addBtn.title = "Add chain entry";
    addBtn.addEventListener("click", () => this.addChainEntry());
    chainBar.appendChild(addBtn);
  }

  selectPattern(name) {
    if (!undoHistory.suspended) flushGestures();
    Object.entries(this.patternTabs).forEach(([n, tab]) => {
      this._stylePatternTab(tab, n === name, this.playingPattern === n);
    });
    if (this.seq && this.patterns?.[name]) {
      this.seq.steps = this.patterns[name].steps;
      this._host._instrument.steps = this._cloneSteps(this.patterns[name].steps);
      if (this.pianoRoll) {
        this.pianoRoll.sync();
        if (this._pianoRollActive) this.pianoRoll.restoreView(name);
      }
    }
    this._refreshEvolveButtons();
  }

  syncPatternEdit() {
    for (const [name, tab] of Object.entries(this.patternTabs)) {
      if (!tab.hasAttribute("data-active")) continue;
      if (this.seq && this.patterns?.[name]) {
        const full = this._host._instrument?.steps ?? [];
        this.patterns[name].steps = this.seq.steps.map((s, i) => {
          const merged = { ...(full[i] ?? {}), ...s };
          if (!("length" in s)) delete merged.length;
          if (!("locks" in s)) delete merged.locks;
          else if (s.locks) merged.locks = { ...s.locks };
          return merged;
        });
        this.refreshMiniStrip(name);
      }
      break;
    }
  }

  /** Write a pattern's steps from code (e.g. Evolve), keeping playback, grid, and mini-strip synced. */
  writePatternSteps(name, steps) {
    if (!this.patterns?.[name]) return;
    const copy = this._cloneSteps(steps);
    if (this.editedPatternName() === name) {
      this._host._instrument.steps = this._cloneSteps(copy);
    }
    this.patterns[name].steps = copy;
    this.refreshMiniStrip(name);
  }

  /** Set a Humanize knob value (swing/jitter/velVar) and sync the knob DOM. */
  setHumanizeParam(paramKey, value) {
    this.seq?.setPatternParams({ [paramKey]: value });
    const knob = (this._humanizeKnobs ?? {})[paramKey];
    if (knob) knob.value = value;
  }

  /** Set a pattern's steps from an undo/redo record and keep grid + strip + instrument in sync. */
  setPatternSteps(name, steps) {
    this.writePatternSteps(name, steps);
    if (this.editedPatternName() === name) this.seq.steps = this._cloneSteps(steps);
  }

  /** Paint or erase a live trail step without triggering autosave (used by BlipFX). */
  setTrailStep(patternName, stepIndex, active) {
    const patStep = this.patterns?.[patternName]?.steps?.[stepIndex];
    const changed = patStep ? patStep.active !== active : false;
    if (patStep) patStep.active = active;
    if (this.editedPatternName() === patternName) {
      const seqStep = this.seq?._steps?.[stepIndex];
      if (seqStep && seqStep.active !== active) {
        seqStep.active = active;
        this.seq._syncStepCell(stepIndex);
      }
      const instStep = this._host._instrument?.steps?.[stepIndex];
      if (instStep) instStep.active = active;
    }
    if (changed) this.refreshMiniStrip(patternName);
  }

  _trackPrefix() {
    const title = this._host?.trackTitle;
    return title ? `${title} · ` : "";
  }

  _cloneSteps(steps) {
    return (steps ?? []).map((s) => (s.locks ? { ...s, locks: { ...s.locks } } : { ...s }));
  }

  _snapshotPattern(name) {
    const ev = this._host?.__evolver ?? null;
    return {
      steps: this._cloneSteps(this.patterns?.[name]?.steps),
      home: ev ? this._cloneSteps(ev.home(name)) : null,
      variation: ev?.variation?.name === name ? { ...ev.variation } : null,
    };
  }

  _restorePatternState(name, snap, { emit = true } = {}) {
    if (!this.patterns?.[name] || !snap) return;
    this.patterns[name].steps = this._cloneSteps(snap.steps);
    if (this.editedPatternName() !== name) {
      this.selectPattern(name);
    } else {
      if (this.seq) this.seq.steps = this._cloneSteps(snap.steps);
      if (this._host?._instrument) this._host._instrument.steps = this._cloneSteps(snap.steps);
    }
    const ev = this._host?.__evolver ?? null;
    if (ev && snap.home) {
      if (snap.variation) ev.variation = { ...snap.variation };
      else if (ev.variation?.name === name) ev.variation = null;
      ev.setHome(name, snap.home);
    }
    this.refreshMiniStrip(name);
    this.pianoRoll?.sync();
    this._refreshEvolveButtons();
    if (emit) this._host?._emitChange?.();
  }

  _snapshotChain() {
    return {
      chain: [...this.chain],
      chainPosition: this.chainPosition,
      playingPattern: this.playingPattern,
      edited: this.editedPatternName(),
    };
  }

  _restoreChainState(snap, { restoreEdited = false } = {}) {
    if (!snap) return;
    this.chain = [...snap.chain];
    this.chainPosition = Math.max(0, Math.min(snap.chainPosition ?? 0, Math.max(0, this.chain.length - 1)));
    this.playingPattern = snap.playingPattern;
    const color = this._host._defaultColor?.() || "#0f0";
    this.updateChainBar(color);
    this.updateTabPlayingIndicators(color);
    if (restoreEdited && snap.edited && this.editedPatternName() !== snap.edited) {
      this.selectPattern(snap.edited);
    }
    this._host?._emitChange?.();
  }

  _snapshotAllPatterns() {
    const ev = this._host?.__evolver ?? null;
    const patterns = {};
    for (const [name, pat] of Object.entries(this.patterns ?? {})) {
      if (pat) patterns[name] = { ...pat, steps: this._cloneSteps(pat.steps) };
    }
    const homes = {};
    if (ev) {
      for (const name of Object.keys(patterns)) {
        const h = ev.home(name);
        if (h) homes[name] = this._cloneSteps(h);
      }
    }
    return {
      patterns,
      homes,
      variation: ev?.variation ? { ...ev.variation } : null,
      chain: [...(this.chain ?? [0])],
      chainPosition: this.chainPosition,
      playingPattern: this.playingPattern,
      edited: this.editedPatternName(),
    };
  }

  _restoreAllPatterns(snap) {
    if (!snap?.patterns) return;
    const nextPatterns = {};
    for (const [name, pat] of Object.entries(snap.patterns)) {
      if (pat) nextPatterns[name] = { ...pat, steps: this._cloneSteps(pat.steps) };
    }
    this.patterns = nextPatterns;
    this.chain = [...(snap.chain ?? [0])];
    this.chainPosition = Math.max(0, Math.min(snap.chainPosition ?? 0, Math.max(0, this.chain.length - 1)));
    this.playingPattern = nextPatterns[snap.playingPattern] ? snap.playingPattern : (this.patternNames[0] ?? "A");
    this._renderPatternTabs();
    const color = this._host._defaultColor?.() || "#0f0";
    this.updateChainBar(color);
    const target = nextPatterns[snap.edited] ? snap.edited : (this.patternNames[0] ?? "A");
    this.selectPattern(target);
    const ev = this._host?.__evolver ?? null;
    if (ev && snap.homes) {
      ev.variation = snap.variation ? { ...snap.variation } : null;
      for (const [name, h] of Object.entries(snap.homes)) {
        if (nextPatterns[name]) ev.setHome(name, h);
      }
    }
    this.refreshAllMiniStrips();
    this.pianoRoll?.sync();
    this._refreshEvolveButtons();
    this._syncLengthUI();
    this._host?._emitChange?.();
  }

  /** This track's pattern length (16/32/64): every pattern shares it. */
  get patternLength() {
    return patternLength(this.patterns ?? { A: { steps: this.seq?.steps ?? [] } });
  }

  /**
   * Resize every pattern (and Evolve homes) to `length` (16/32/64). Growing
   * repeats the existing bars so it sounds the same; shrinking drops the end.
   * Undoable.
   */
  setPatternLength(length, { recordUndo = true } = {}) {
    if (!this.patterns) return false;
    const len = normalizeLength(length);
    const uniform = Object.values(this.patterns).every((p) => (p?.steps?.length ?? 0) === len);
    if (uniform) return false;
    const epoch = this._restoreEpoch;
    const before = this._snapshotAllPatterns();
    const next = this._snapshotAllPatterns();
    for (const pat of Object.values(next.patterns)) pat.steps = resizeSteps(pat.steps, len);
    for (const name of Object.keys(next.homes)) next.homes[name] = resizeSteps(next.homes[name], len);
    this._restoreAllPatterns(next);
    if (recordUndo) {
      const after = this._snapshotAllPatterns();
      const oldLen = before.patterns[before.edited]?.steps?.length ?? STEPS;
      recordAction({
        scope: this,
        label: `${this._trackPrefix()}Length ${len}`,
        display: `${len} steps`,
        beforeDisplay: `${oldLen} steps`,
        undo: () => this._restoreAllPatterns(before),
        redo: () => this._restoreAllPatterns(after),
        valid: () => !!(this.seq?.isConnected && this._restoreEpoch === epoch),
      });
    }
    return true;
  }

  /** Reflect the pattern length in the Length select and Rotate's range. */
  _syncLengthUI() {
    const len = this.patternLength;
    if (this.lengthSelect) this.lengthSelect.value = String(len);
    if (this.rotateInput) this.rotateInput.max = String(len - 1);
  }

  addPattern({ select = true, steps = null, recordUndo = true } = {}) {
    if (!this.patterns) return null;
    const before = recordUndo ? this._snapshotAllPatterns() : null;
    const epoch = this._restoreEpoch;
    const name = this._nextPatternName();
    const baseSteps = steps
      ? this._cloneSteps(steps)
      : (this.patterns[this.editedPatternName()]?.steps ?? this.patterns[this.patternNames[0]]?.steps ?? this.seq?.steps ?? []).map((s) =>
          s.locks ? { ...s, active: false, locks: { ...s.locks } } : { ...s, active: false },
        );
    this.patterns[name] = { steps: baseSteps };
    this._renderPatternTabs();
    if (select) this.selectPattern(name);
    this.refreshAllMiniStrips();
    this._host?._emitChange?.();
    if (recordUndo && before) {
      const after = this._snapshotAllPatterns();
      recordAction({
        scope: this,
        label: `${this._trackPrefix()}Add Pat ${name}`,
        display: `+ Pattern ${name}`,
        beforeDisplay: `${Object.keys(before.patterns).length} patterns`,
        undo: () => this._restoreAllPatterns(before),
        redo: () => this._restoreAllPatterns(after),
        valid: () => !!(this.seq?.isConnected && this._restoreEpoch === epoch),
      });
    }
    return name;
  }

  removePattern(name = this.editedPatternName()) {
    const names = this.patternNames;
    if (names.length <= 1 || !this.patterns?.[name]) return false;
    const before = this._snapshotAllPatterns();
    const epoch = this._restoreEpoch;
    const rmPos = names.indexOf(name);
    const rmIdx = patternIndexForName(name);
    delete this.patterns[name];

    const remaining = this.patternNames;
    const fallbackName = remaining[Math.min(rmPos, remaining.length - 1)] ?? remaining[0] ?? "A";
    const fallbackIdx = Math.max(0, patternIndexForName(fallbackName));
    const prunedChain = (this.chain ?? [0]).filter((idx) => idx !== rmIdx);
    this.chain = prunedChain.length ? prunedChain : [fallbackIdx];
    this.chainPosition = Math.min(this.chainPosition, Math.max(0, this.chain.length - 1));
    if (this.playingPattern === name || !this.patterns[this.playingPattern]) {
      const playingCand = patternNameForIndex(this.chain[this.chainPosition] ?? fallbackIdx);
      this.playingPattern = this.patterns[playingCand] ? playingCand : fallbackName;
    }

    this._renderPatternTabs();
    this.updateChainBar(this._host._defaultColor?.() || "#0f0");
    this.selectPattern(fallbackName);
    this.refreshAllMiniStrips();
    this._host?._emitChange?.();

    const after = this._snapshotAllPatterns();
    recordAction({
      scope: this,
      label: `${this._trackPrefix()}Remove Pat ${name}`,
      display: `− Pattern ${name}`,
      beforeDisplay: `Had ${name}`,
      undo: () => this._restoreAllPatterns(before),
      redo: () => this._restoreAllPatterns(after),
      valid: () => !!(this.seq?.isConnected && this._restoreEpoch === epoch),
    });
    return true;
  }

  _formatChain(chain) {
    const seq = chain.map((i) => patternNameForIndex(i)).join("·");
    return `${seq} (${chain.length} bar${chain.length === 1 ? "" : "s"})`;
  }

  _recordChainAction(before, after, label, display, beforeDisplay, { restoreEdited = false } = {}) {
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const epoch = this._restoreEpoch;
    recordAction({
      scope: this,
      label: `${this._trackPrefix()}${label}`,
      display,
      beforeDisplay,
      undo: () => this._restoreChainState(before, { restoreEdited }),
      redo: () => this._restoreChainState(after, { restoreEdited }),
      valid: () => !!(this.seq?.isConnected && this.chainBarEl?.isConnected && this._restoreEpoch === epoch),
    });
  }

  _cycleChainEntry(pos, dir = 1) {
    if (pos < 0 || pos >= this.chain.length) return;
    const indices = this.patternNames.map(patternIndexForName).filter((i) => i >= 0);
    if (indices.length <= 1) return;
    const before = this._snapshotChain();
    const curVal = this.chain[pos];
    const prevName = patternNameForIndex(curVal);
    const curSlot = indices.indexOf(curVal);
    const nextSlot = curSlot < 0 ? 0 : (((curSlot + dir) % indices.length) + indices.length) % indices.length;
    this.chain[pos] = indices[nextSlot];
    const nextName = patternNameForIndex(this.chain[pos]);
    this.updateChainBar(this._host._defaultColor?.() || "#0f0");
    this._host._emitChange();
    const after = this._snapshotChain();
    this._recordChainAction(before, after, `Chain Bar ${pos + 1}`, `Bar ${pos + 1}: ${nextName}`, `Bar ${pos + 1}: ${prevName}`);
  }

  addChainEntry() {
    if (this.chain.length >= MAX_CHAIN_LENGTH) return;
    const before = this._snapshotChain();
    const editedIdx = patternIndexForName(this.editedPatternName());
    this.chain.push(editedIdx >= 0 ? editedIdx : 0);
    this.updateChainBar(this._host._defaultColor?.() || "#0f0");
    this._host._emitChange();
    const after = this._snapshotChain();
    this._recordChainAction(before, after, "Chain +1", this._formatChain(after.chain), this._formatChain(before.chain));
  }

  removeChainEntry(pos) {
    if (this.chain.length <= 1 || pos < 0 || pos >= this.chain.length) return;
    const before = this._snapshotChain();
    this.chain.splice(pos, 1);
    if (this.chainPosition >= this.chain.length) this.chainPosition = this.chain.length - 1;
    this.updateChainBar(this._host._defaultColor?.() || "#0f0");
    this._host._emitChange();
    const after = this._snapshotChain();
    this._recordChainAction(before, after, `Chain Remove ${pos + 1}`, this._formatChain(after.chain), this._formatChain(before.chain));
  }

  copyActivePattern() {
    const activeName = this.editedPatternName();
    if (!activeName || !this.patterns?.[activeName]) return null;
    return this._writeToFreeSlot(this.patterns[activeName].steps, {
      label: `Copy Pat ${activeName}`,
      display: (t) => `Copied ${activeName} → ${t}`,
    });
  }

  /** Copy the edited pattern to the app-wide pattern clipboard (paste on any track). */
  copyToClipboard() {
    const name = this.editedPatternName();
    const steps = name ? this.patterns?.[name]?.steps : null;
    if (!steps?.length) return null;
    const title = this._host?.trackTitle || this._host?.constructor?.name || "Track";
    const clip = copyPattern(steps, { kind: noteKind(this.seq?.noteOptions), source: `${title} · ${name}` });
    this._syncPasteBtn();
    document.dispatchEvent(new CustomEvent(Events.PATTERN_CLIPBOARD, { detail: { source: clip.source } }));
    return clip;
  }

  /**
   * Paste the clipboard pattern, fitted to this instrument (octave-folded
   * notes, rhythm only on drums, resized to this pattern length): into the
   * edited pattern when it's empty, else the next empty / new pattern. Undoable.
   */
  pasteFromClipboard() {
    const clip = getClip();
    if (!clip || !this.seq) return null;
    const steps = adaptSteps(clip, {
      noteOptions: this.seq.noteOptions,
      root: this._host?._rootMidi ?? 36,
      length: this.patternLength ?? clip.steps.length,
      caps: this.seq.capabilities ?? {},
    });
    return this._writeToFreeSlot(steps, {
      label: `Paste ${clip.source}`,
      display: (t) => `Pasted ${clip.source} → ${t}`,
      preferEdited: true,
    });
  }

  _syncPasteBtn() {
    const btn = this._pasteBtn;
    if (!btn) return;
    const clip = getClip();
    btn.disabled = !clip;
    btn.title = clip
      ? `Paste ${clip.source} here (into this pattern if empty, else a new one; fitted to this instrument) — undoable`
      : "Paste a pattern copied from any track (copy one first)";
  }

  /**
   * Write `steps` into the next empty pattern after the edited one (or the
   * edited one itself when `preferEdited` and it's empty), else a new pattern.
   * Undoable. Returns the target pattern name, or null when nothing changed.
   */
  _writeToFreeSlot(steps, { label, display, preferEdited = false }) {
    const activeName = this.editedPatternName();
    const names = this.patternNames;
    const activePos = Math.max(0, names.indexOf(activeName));
    let targetName = null;
    for (let offset = preferEdited ? 0 : 1; offset < names.length; offset++) {
      const candidate = names[(activePos + offset) % names.length];
      if (this.patterns[candidate] && !this.patternHasSteps(candidate)) {
        targetName = candidate;
        break;
      }
    }

    const epoch = this._restoreEpoch;
    if (!targetName) {
      const beforeAll = this._snapshotAllPatterns();
      targetName = this._nextPatternName();
      this.patterns[targetName] = { steps: this._cloneSteps(steps) };
      this._renderPatternTabs();
      this._host.__evolver?.userEdited(targetName);
      this.refreshAllMiniStrips();
      this._refreshEvolveButtons();
      this._host._emitChange();
      const afterAll = this._snapshotAllPatterns();
      recordAction({
        scope: this,
        label: `${this._trackPrefix()}${label} → ${targetName}`,
        display: display(targetName),
        beforeDisplay: `No ${targetName}`,
        undo: () => this._restoreAllPatterns(beforeAll),
        redo: () => this._restoreAllPatterns(afterAll),
        valid: () => !!(this.seq?.isConnected && this._restoreEpoch === epoch),
      });
      return targetName;
    }

    const before = this._snapshotPattern(targetName);
    if (targetName === activeName) this.setPatternSteps(targetName, this._cloneSteps(steps));
    else this.patterns[targetName].steps = this._cloneSteps(steps);
    this._host.__evolver?.userEdited(targetName);
    this.refreshMiniStrip(targetName);
    this._refreshEvolveButtons();
    this._host._emitChange();
    const after = this._snapshotPattern(targetName);
    if (JSON.stringify(before) === JSON.stringify(after)) return null;
    recordAction({
      scope: this,
      label: `${this._trackPrefix()}${label} → ${targetName}`,
      display: display(targetName),
      beforeDisplay: `Pat ${targetName} empty`,
      undo: () => this._restorePatternState(targetName, before),
      redo: () => this._restorePatternState(targetName, after),
      valid: () => !!(this.seq?.isConnected && this.patterns?.[targetName] && this._restoreEpoch === epoch),
    });
    return targetName;
  }

  shiftActivePattern(delta = 1) {
    const activeName = this.editedPatternName();
    const steps = activeName ? this.patterns?.[activeName]?.steps : null;
    if (!steps?.length) return;
    const n = steps.length;
    const shift = ((delta % n) + n) % n;
    if (shift === 0) return;
    const rotated = steps.map((_, i) => {
      const s = steps[(i - shift + n) % n];
      return s.locks ? { ...s, locks: { ...s.locks } } : { ...s };
    });
    const before = this._snapshotPattern(activeName);
    if (JSON.stringify(before.steps) === JSON.stringify(rotated)) return;
    const epoch = this._restoreEpoch;
    this.patterns[activeName].steps = rotated;
    if (this.seq) this.seq.steps = this._cloneSteps(rotated);
    this._host._instrument.steps = this._cloneSteps(rotated);
    this._host.__evolver?.userEdited(activeName);
    this.refreshMiniStrip(activeName);
    this._refreshEvolveButtons();
    this._host._emitChange();
    const after = this._snapshotPattern(activeName);
    recordAction({
      scope: this,
      label: `${this._trackPrefix()}Shift Pat ${activeName} ${delta < 0 ? "\u2190" : "\u2192"}`,
      display: delta < 0 ? "Shifted \u2190" : "Shifted \u2192",
      beforeDisplay: "Previous order",
      undo: () => this._restorePatternState(activeName, before),
      redo: () => this._restorePatternState(activeName, after),
      valid: () => !!(this.seq?.isConnected && this.patterns?.[activeName] && this._restoreEpoch === epoch),
    });
  }

  transposeActivePattern(semitones = 0) {
    const activeName = this.editedPatternName();
    const steps = activeName ? this.patterns?.[activeName]?.steps : null;
    const delta = Math.round(Number(semitones) || 0);
    if (!steps?.length || delta === 0) return;
    let changed = false;
    const nextSteps = steps.map((s) => {
      const copy = s.locks ? { ...s, locks: { ...s.locks } } : { ...s };
      if (copy.active && Number.isFinite(Number(copy.note))) {
        const clamped = Math.max(12, Math.min(108, Math.round(Number(copy.note)) + delta));
        if (clamped !== copy.note) {
          copy.note = clamped;
          changed = true;
        }
      }
      return copy;
    });
    if (!changed) return;
    const before = this._snapshotPattern(activeName);
    const epoch = this._restoreEpoch;
    this.patterns[activeName].steps = nextSteps;
    if (this.seq) this.seq.steps = this._cloneSteps(nextSteps);
    this._host._instrument.steps = this._cloneSteps(nextSteps);
    this._host.__evolver?.userEdited(activeName);
    this.refreshMiniStrip(activeName);
    this._refreshEvolveButtons();
    this._host._emitChange();
    const after = this._snapshotPattern(activeName);
    const dirLabel = delta > 0 ? `+${delta} st` : `${delta} st`;
    recordAction({
      scope: this,
      label: `${this._trackPrefix()}Transpose Pat ${activeName} ${dirLabel}`,
      display: dirLabel,
      beforeDisplay: "Previous pitch",
      undo: () => this._restorePatternState(activeName, before),
      redo: () => this._restorePatternState(activeName, after),
      valid: () => !!(this.seq?.isConnected && this.patterns?.[activeName] && this._restoreEpoch === epoch),
    });
  }

  clearActivePattern() {
    const activeName = this.editedPatternName();
    if (!activeName || !this.patterns?.[activeName]) return;
    const activeCount = this.patterns[activeName].steps.filter((s) => s.active).length;
    if (activeCount === 0) return;
    const before = this._snapshotPattern(activeName);
    const epoch = this._restoreEpoch;
    this.patterns[activeName].steps = this.patterns[activeName].steps.map((s) =>
      s.locks ? { ...s, active: false, locks: { ...s.locks } } : { ...s, active: false },
    );
    if (this.seq) this.seq.steps = this.patterns[activeName].steps;
    this._host._instrument.steps = this._cloneSteps(this.patterns[activeName].steps);
    this._host.__evolver?.userEdited(activeName);
    this.refreshMiniStrip(activeName);
    this._refreshEvolveButtons();
    this._host._emitChange();
    const after = this._snapshotPattern(activeName);
    recordAction({
      scope: this,
      label: `${this._trackPrefix()}Clear Pat ${activeName}`,
      display: "Cleared",
      beforeDisplay: `${activeCount} step${activeCount === 1 ? "" : "s"}`,
      undo: () => this._restorePatternState(activeName, before),
      redo: () => this._restorePatternState(activeName, after),
      valid: () => !!(this.seq?.isConnected && this.patterns?.[activeName] && this._restoreEpoch === epoch),
    });
  }

  duplicateChain() {
    if (this.chain.length * 2 > MAX_CHAIN_LENGTH) return;
    const before = this._snapshotChain();
    this.chain = this.chain.concat([...this.chain]);
    this.updateChainBar(this._host._defaultColor?.() || "#0f0");
    this._host._emitChange();
    const after = this._snapshotChain();
    this._recordChainAction(before, after, "Dup Chain", this._formatChain(after.chain), this._formatChain(before.chain));
  }

  resetChain() {
    const firstName = this.patternNames[0] ?? "A";
    const firstIdx = Math.max(0, patternIndexForName(firstName));
    const before = this._snapshotChain();
    this.chain = [firstIdx];
    this.chainPosition = 0;
    this.playingPattern = firstName;
    const color = this._host._defaultColor?.() || "#0f0";
    this.updateChainBar(color);
    this.updateTabPlayingIndicators(color);
    this.selectPattern(firstName);
    this._host._emitChange();
    const after = this._snapshotChain();
    this._recordChainAction(before, after, "Reset Chain", this._formatChain(after.chain), this._formatChain(before.chain), { restoreEdited: true });
  }

  updateTabPlayingIndicators() {
    Object.entries(this.patternTabs).forEach(([n, tab]) => {
      this._stylePatternTab(tab, tab.hasAttribute("data-active"), this.playingPattern === n);
    });
  }

  serialize(obj, evolver) {
    if (!this.seq) return;
    if (Object.keys(this._randomOptions).length) obj.randomize = this.randomOptions;
    if (this.patterns) {
      const cloned = {};
      for (const [k, pat] of Object.entries(this.patterns)) {
        cloned[k] = pat ? { ...pat, steps: (pat.steps ?? []).map(compactStep) } : pat;
      }
      const v = evolver?.variation;
      if (v && cloned[v.name]) {
        cloned[v.name] = { ...cloned[v.name], steps: (evolver.savedSteps(v.name) ?? []).map(compactStep) };
      }
      obj.patterns = cloned;
      obj.chain = [...this.chain];
    } else {
      obj.steps = (this.seq.steps ?? []).map(compactStep);
    }
  }

  restore(obj) {
    if (!this.seq) return;
    this._randomOptions = {};
    for (const [key, value] of Object.entries(obj.randomize ?? {})) this.setRandomOption(key, value);
    this._syncRandomSelects();
    const instrument = this._host._instrument;
    if (obj.patterns) {
      this._restoreEpoch++;
      const nextPatterns = {};
      for (const [k, pat] of Object.entries(obj.patterns)) {
        nextPatterns[k] = pat ? { ...pat, steps: this._cloneSteps(pat.steps) } : pat;
      }
      if (Object.keys(nextPatterns).length === 0) {
        nextPatterns.A = { steps: this._cloneSteps(this.seq.steps) };
      }
      // One length per track: pad any shorter pattern to the longest (repeating its bars).
      const len = patternLength(nextPatterns);
      for (const pat of Object.values(nextPatterns)) {
        if (pat?.steps && pat.steps.length !== len) pat.steps = resizeSteps(pat.steps, len);
      }
      this.patterns = nextPatterns;
      const validNames = this.patternNames;
      const fallbackIdx = Math.max(0, patternIndexForName(validNames[0] ?? "A"));
      this.chain = (obj.chain?.length ? obj.chain : [fallbackIdx]).map((idx) =>
        this.patterns[patternNameForIndex(idx)] ? idx : fallbackIdx,
      );
      this.chainPosition = Math.max(0, Math.min(this.chainPosition, this.chain.length - 1));
      const candidateName = patternNameForIndex(this.chain[this.chainPosition] ?? fallbackIdx);
      const activeName = this.patterns[candidateName] ? candidateName : (validNames[0] ?? "A");
      if (!this.patterns[this.playingPattern]) this.playingPattern = activeName;
      this._renderPatternTabs();
      const color = this._host._defaultColor?.() || "#0f0";
      this.updateChainBar(color);
      Object.entries(this.patternTabs).forEach(([n, tab]) => {
        this._stylePatternTab(tab, n === activeName, this.playingPattern === n);
      });
      const activeSteps = this.patterns[activeName]?.steps ?? this.seq.steps;
      this.seq.steps = activeSteps;
      instrument.steps = this._cloneSteps(activeSteps);
      this.refreshAllMiniStrips();
      this.pianoRoll?.sync();
    } else if (obj.steps) {
      this._restoreEpoch++;
      if (this.patterns) {
        this.patterns = { A: { steps: this._cloneSteps(obj.steps) } };
        this.chain = [0];
        this.chainPosition = 0;
        this.playingPattern = "A";
        this._renderPatternTabs();
        this.updateChainBar(this._host._defaultColor?.() || "#0f0");
        this.seq.steps = this.patterns.A.steps;
        instrument.steps = this._cloneSteps(obj.steps);
        this.refreshAllMiniStrips();
        this.pianoRoll?.sync();
      } else {
        this.seq.steps = obj.steps;
        instrument.steps = this._cloneSteps(obj.steps);
        this.pianoRoll?.sync();
      }
    }
    this._syncLengthUI();
  }
}
