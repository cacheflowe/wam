/**
 * SequencerPanel — self-contained UI + pattern state component (step grid,
 * A–D pattern tabs, mini step-strips, chain bar, speed / density / rotate /
 * compact / rand controls).
 *
 * Composed by WebAudioControlsBase (as `this._seqPanel`) so the panel owns
 * its DOM and pattern state behind an explicit interface that other views
 * (like the upcoming tracker) can share without private reach-ins.
 */
import { createCtrl, createSection } from "../controls-factory.js";
import { Events } from "../../global/events.js";

const PATTERN_NAMES = ["A", "B", "C", "D"];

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
    this.chainBarEl = null;
    this.chainPills = [];
    this.speedSelect = null;
    this.densityInput = null;
    this.rotateInput = null;
    this.rotateIntervalInput = null;
    this.swingInput = null;
    this.jitterInput = null;
    this.velVarInput = null;
    this.randBtn = null;
    this.compactBtn = null;
    this._seqSectionEl = null;
    this._miniPlayheadPattern = null;
    this.evolveBtn = null;
    this.keepBtn = null;
    this.homeBtn = null;
    this._evolveChangeHandler = null;
  }

  /** Pattern names this panel currently holds (empty when unmounted). */
  get patternNames() {
    return this.patterns ? PATTERN_NAMES.filter((n) => this.patterns[n]) : [];
  }

  /** Does pattern `name` have at least one active step? */
  patternHasSteps(name) {
    return !!this.patterns?.[name]?.steps?.some((s) => s.active);
  }

  /** Name of the pattern tab currently selected for editing. */
  editedPatternName() {
    return Object.entries(this.patternTabs).find(([, t]) => t.hasAttribute("data-active"))?.[0] ?? "A";
  }

  /** Build the Sequencer section (Speed, Density, Rotate, Rot.Bars, optional Rand, Compact). */
  buildSection(seqControls, { onRandomize = null } = {}) {
    const { el, controls: seqCtrl } = createSection("Sequencer");

    const speedWrap = createCtrl("Speed", { tooltip: "Playback rate multiplier for this instrument." });
    this.speedSelect = document.createElement("select");
    this.speedSelect.className = "wam-select";
    [0.5, 1, 2].forEach((val) => {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = val === 0.5 ? "0.5x" : val === 1 ? "1x (Normal)" : "2x";
      if (val === 1) opt.selected = true;
      this.speedSelect.appendChild(opt);
    });
    this.speedSelect.addEventListener("change", () => {
      this.speedMultiplier = parseFloat(this.speedSelect.value);
      this._host._emitChange();
    });
    speedWrap.appendChild(this.speedSelect);
    seqCtrl.appendChild(speedWrap);

    const addNum = (label, tooltip, min, max, initial, paramKey, refKey) => {
      const wrap = createCtrl(label, { tooltip });
      const input = document.createElement("input");
      input.type = "number";
      input.min = String(min);
      input.max = String(max);
      input.value = String(initial);
      input.className = "wam-num-input";
      input.addEventListener("change", () => {
        this.seq?.setPatternParams({ [paramKey]: parseInt(input.value, 10) });
        this._host._emitChange();
      });
      wrap.appendChild(input);
      seqCtrl.appendChild(wrap);
      this[refKey] = input;
    };

    addNum("Density", "Play this pattern every N bars. 1 = every bar.", 1, 16, 1, "playEvery", "densityInput");
    addNum("Rotate", "Shift pattern left by N steps each rotation interval.", 0, 15, 0, "rotationOffset", "rotateInput");
    addNum("Rot.Bars", "Apply rotation every N bars.", 1, 16, 1, "rotationIntervalBars", "rotateIntervalInput");
    addNum("Swing%", "Delay off-beat 16th steps by 0–75% of a step (33 = triplet shuffle).", 0, 75, 0, "swing", "swingInput");
    addNum("Jitter", "Humanize timing by ±0–20 ms per hit.", 0, 20, 0, "jitter", "jitterInput");
    addNum("Vel±%", "Humanize hit velocity by ±0–20%.", 0, 20, 0, "velVar", "velVarInput");

    if (onRandomize) {
      const randWrap = createCtrl("Rand", { tooltip: "Randomize the step pattern." });
      const randBtn = document.createElement("button");
      randBtn.textContent = "⚄";
      randBtn.className = "wam-action-btn";
      this.randBtn = randBtn;
      randBtn.addEventListener("click", onRandomize);
      randWrap.appendChild(randBtn);
      seqCtrl.appendChild(randWrap);
    }

    const compactWrap = createCtrl("Compact", {
      tooltip: "Hide per-step note/probability/ratchet controls — fits more steps per row on small screens.",
    });
    const compactBtn = document.createElement("button");
    compactBtn.textContent = "Compact";
    compactBtn.className = "wam-toggle-btn";
    compactBtn.addEventListener("click", () => {
      if (!this.seq) return;
      this.seq.compact = !this.seq.compact;
      compactBtn.toggleAttribute("data-active", this.seq.compact);
      this._host._emitChange();
    });
    compactWrap.appendChild(compactBtn);
    seqCtrl.appendChild(compactWrap);
    this.compactBtn = compactBtn;

    // Evolve / Keep / Return — performance actions over the playing pattern.
    if (this._evolveChangeHandler) {
      this._host.removeEventListener(Events.EVOLVE_CHANGE, this._evolveChangeHandler);
      this._evolveChangeHandler = null;
    }
    const canEvolve = !!(this._host._instrument?.patternRole ?? this._host._instrument?.constructor.PATTERN_ROLE);
    if (canEvolve) {
      const evolveWrap = createCtrl("Evolve", { tooltip: "Evolve / Keep / Return the playing pattern." });
      const evolveRow = document.createElement("div");
      evolveRow.className = "wam-evolve-row";
      const evolveBtn = this._makeActionBtn();
      evolveBtn.textContent = "✨";
      evolveBtn.title = "Evolve the playing pattern";
      evolveBtn.addEventListener("click", () => this._host.evolveNow?.(0.5));
      const keepBtn = this._makeActionBtn();
      keepBtn.textContent = "✓";
      keepBtn.title = "Keep — adopt the current pattern as the new home";
      keepBtn.addEventListener("click", () => this._host.keepVariation?.());
      const homeBtn = this._makeActionBtn();
      homeBtn.textContent = "⌂";
      homeBtn.title = "Return home — snap back to the original pattern";
      homeBtn.addEventListener("click", () => this._host.returnHome?.());
      evolveRow.append(evolveBtn, keepBtn, homeBtn);
      evolveWrap.appendChild(evolveRow);
      seqCtrl.appendChild(evolveWrap);
      this.evolveBtn = evolveBtn;
      this.keepBtn = keepBtn;
      this.homeBtn = homeBtn;
      this._evolveChangeHandler = () => this._refreshEvolveButtons();
      this._host.addEventListener(Events.EVOLVE_CHANGE, this._evolveChangeHandler);
      this._refreshEvolveButtons();
    } else {
      this.evolveBtn = null;
      this.keepBtn = null;
      this.homeBtn = null;
    }

    this._seqSectionEl = el;
    seqControls?.appendChild(el);
    return { el, controls: seqCtrl };
  }

  /** Create and wire `<wam-step-seq>`, pattern tabs A–D, mini-strips, and chain bar. */
  mount(expanded, color, baseOpts = {}, onRandomize = null) {
    const instrument = this._host._instrument;
    this.seq = document.createElement("wam-step-seq");
    this.seq._instrument = instrument;
    if (!instrument.steps.length) {
      instrument.steps = baseOpts.steps ?? [];
    }
    const instrumentSteps = instrument.steps.map((s) => ({ ...s }));
    this.seq.init({ ...baseOpts, steps: instrumentSteps, onRandomize });
    // Compact display is a real-time layout preference, not serialized song data.
    this.seq.compact = true;
    this.compactBtn?.toggleAttribute("data-active", true);

    this.patterns = {
      A: { steps: instrumentSteps },
      B: { steps: instrumentSteps.map((s) => ({ ...s, active: false })) },
      C: { steps: instrumentSteps.map((s) => ({ ...s, active: false })) },
      D: { steps: instrumentSteps.map((s) => ({ ...s, active: false })) },
    };
    this.chain = [0];
    this.chainPosition = 0;
    this.playingPattern = "A";

    expanded.appendChild(this.seq);
    this._buildPatternSelector(expanded, color);
    this.refreshAllMiniStrips();

    this.seq.addEventListener(Events.STEP_CHANGE, () => {
      this.syncPatternEdit();
      this._host.__evolver?.userEdited(this.editedPatternName());
      this._host._emitChange();
    });
    this.seq.addEventListener(Events.PATTERN_CHANGE, () => {
      const activeName = this.editedPatternName();
      if (activeName) {
        this.playingPattern = activeName;
        this._host._emitChange();
      }
    });
    this._refreshEvolveButtons();
    return this.seq;
  }

  _buildPatternSelector(container, color) {
    const patternRow = document.createElement("div");
    patternRow.className = "wam-pattern-row";
    if (this._seqSectionEl && this._seqSectionEl.parentNode === container) {
      patternRow.appendChild(this._seqSectionEl);
    }

    // --- Pattern tabs ---
    const { el: tabsEl, controls: tabsGroup } = createSection("Patterns");
    tabsEl.querySelector(".wam-title").setAttribute("data-tooltip", "A/B/C/D — click to switch editing context");
    const tabs = document.createElement("div");
    tabs.className = "wam-pattern-tabs";
    this.patternTabs = {};
    this.miniStripDots = {};

    for (const name of PATTERN_NAMES) {
      const col = document.createElement("div");
      col.className = "wam-pattern-col";

      const tab = this._makeActionBtn();
      tab.className += " wam-pattern-tab";
      tab.textContent = name;
      tab.title = `${name} — click to edit`;
      this._stylePatternTab(tab, name === "A", false);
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
    tabsGroup.appendChild(tabs);
    patternRow.appendChild(tabsEl);

    // --- Chain bar ---
    const { el: chainEl, controls: chainGroup } = createSection("Chain");
    chainEl
      .querySelector(".wam-title")
      .setAttribute("data-tooltip", "Playback order — click pill to cycle, right-click to remove");
    this.chainBarEl = document.createElement("div");
    this.chainBarEl.className = "wam-chain-bar";
    this.chainPills = [];
    this.updateChainBar(color);
    chainGroup.appendChild(this.chainBarEl);
    patternRow.appendChild(chainEl);

    // --- Ops ---
    const { el: opsEl, controls: opsGroup } = createSection("Actions");
    opsEl.querySelector(".wam-title").setAttribute("data-tooltip", "⧉ copy to others  ✕ clear  ⇧ dup chain  ↺ reset");
    const opsCol = document.createElement("div");
    opsCol.className = "wam-pattern-ops";
    for (const [text, title, fn] of [
      ["\u25c9", "Copy to others", () => this.copyActivePattern()],
      ["\u2715", "Clear pattern", () => this.clearActivePattern()],
      ["\u21e7", "Duplicate chain", () => this.duplicateChain()],
      ["↺", "Reset to single pattern", () => this.resetChain()],
    ]) {
      const btn = this._makeActionBtn();
      btn.textContent = text;
      btn.title = title;
      btn.addEventListener("click", fn);
      opsCol.appendChild(btn);
    }
    opsGroup.appendChild(opsCol);
    patternRow.appendChild(opsEl);

    container.insertBefore(patternRow, this.seq);
  }

  _makeActionBtn() {
    const btn = document.createElement("button");
    btn.className = "wam-action-btn";
    return btn;
  }

  /** Sync Evolve/Keep/Return button disabled state from the evolver. */
  _refreshEvolveButtons() {
    if (!this.evolveBtn) return;
    const ev = this._host?.evolver;
    this.evolveBtn.disabled = !ev;
    this.keepBtn.disabled = !ev?.variation;
    this.homeBtn.disabled = !ev || (!ev.variation && !ev.isAway());
  }

  _stylePatternTab(tab, isActive, isPlaying) {
    tab.toggleAttribute("data-active", !!isActive);
    tab.toggleAttribute("data-playing", !!isPlaying);
  }

  refreshMiniStrip(name) {
    const dots = this.miniStripDots?.[name];
    const steps = this.patterns?.[name]?.steps;
    if (!dots || !steps) return;
    dots.forEach((dot, i) => dot.toggleAttribute("data-on", !!steps[i]?.active));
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
    dots.forEach((d, i) => d.toggleAttribute("data-current", i === index));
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
    this.playingPattern = PATTERN_NAMES[this.chain?.[0] ?? 0];
    this.clearPlayhead();
  }

  updateChainBar(color) {
    const chainBar = this.chainBarEl;
    if (!chainBar) return;
    chainBar.innerHTML = "";
    this.chainPills = [];

    this.chain.forEach((idx, pos) => {
      const pill = this._makeActionBtn();
      pill.className += " wam-chain-pill";
      const pillNum = document.createElement("span");
      pillNum.className = "wam-chain-num";
      pillNum.textContent = pos + 1;
      pill.appendChild(pillNum);
      pill.appendChild(document.createTextNode(PATTERN_NAMES[idx]));
      pill.title = `Bar ${pos + 1}: ${PATTERN_NAMES[idx]} (click to cycle, right-click to remove)`;
      pill.toggleAttribute("data-playing", pos === this.chainPosition);
      pill.addEventListener("click", (e) => {
        e.stopPropagation();
        this._cycleChainEntry(pos);
      });

      const removeEntry = () => {
        if (this.chain.length <= 1) return;
        this.chain.splice(pos, 1);
        if (this.chainPosition >= this.chain.length) this.chainPosition = this.chain.length - 1;
        this.updateChainBar(color);
        this._host._emitChange();
      };
      pill.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        removeEntry();
      });
      if (this.chain.length > 1) {
        const removeBtn = document.createElement("span");
        removeBtn.className = "wam-chain-remove";
        removeBtn.textContent = "×";
        removeBtn.title = "Remove from chain";
        removeBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          removeEntry();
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
    addBtn.addEventListener("click", () => {
      if (this.chain.length < 16) {
        this.chain.push(0);
        this.updateChainBar(color);
        this._host._emitChange();
      }
    });
    chainBar.appendChild(addBtn);
  }

  selectPattern(name) {
    Object.entries(this.patternTabs).forEach(([n, tab]) => {
      this._stylePatternTab(tab, n === name, this.playingPattern === n);
    });
    if (this.seq && this.patterns?.[name]) {
      this.seq.steps = this.patterns[name].steps;
      this._host._instrument.steps = this.patterns[name].steps.map((s) => ({ ...s }));
    }
  }

  syncPatternEdit() {
    for (const [name, tab] of Object.entries(this.patternTabs)) {
      if (!tab.hasAttribute("data-active")) continue;
      if (this.seq && this.patterns?.[name]) {
        const full = this._host._instrument?.steps ?? [];
        this.patterns[name].steps = this.seq.steps.map((s, i) => ({ ...(full[i] ?? {}), ...s }));
        this.refreshMiniStrip(name);
      }
      break;
    }
  }

  /** Write a pattern's steps from code (e.g. Evolve), keeping playback, grid, and mini-strip synced. */
  writePatternSteps(name, steps) {
    if (!this.patterns?.[name]) return;
    const copy = steps.map((s) => ({ ...s }));
    if (this.editedPatternName() === name) {
      this._host._instrument.steps = copy;
    }
    this.patterns[name].steps = copy.map((s) => ({ ...s }));
    this.refreshMiniStrip(name);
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

  _cycleChainEntry(pos) {
    this.chain[pos] = (this.chain[pos] + 1) % 4;
    this.updateChainBar(this._host._defaultColor?.() || "#0f0");
    this._host._emitChange();
  }

  copyActivePattern() {
    const activeName = this.editedPatternName();
    if (!activeName || !this.patterns) return;
    const sourceSteps = this.patterns[activeName].steps.slice();
    for (const name of PATTERN_NAMES) {
      if (name !== activeName) this.patterns[name].steps = sourceSteps.map((s) => ({ ...s }));
    }
    if (this.seq) this.seq.steps = sourceSteps;
    this.refreshAllMiniStrips();
    this._host._emitChange();
  }

  clearActivePattern() {
    const activeName = this.editedPatternName();
    if (!activeName || !this.patterns) return;
    this.patterns[activeName].steps = this.patterns[activeName].steps.map((s) => ({ ...s, active: false }));
    if (this.seq) this.seq.steps = this.patterns[activeName].steps;
    this._host._instrument.steps = this.patterns[activeName].steps.map((s) => ({ ...s }));
    this.refreshMiniStrip(activeName);
    this._host._emitChange();
  }

  duplicateChain() {
    if (this.chain.length * 2 > 16) return;
    this.chain = this.chain.concat([...this.chain]);
    this.updateChainBar(this._host._defaultColor?.() || "#0f0");
    this._host._emitChange();
  }

  resetChain() {
    this.chain = [0];
    this.chainPosition = 0;
    this.playingPattern = "A";
    const color = this._host._defaultColor?.() || "#0f0";
    this.updateChainBar(color);
    this.updateTabPlayingIndicators(color);
    this.selectPattern("A");
    this._host._emitChange();
  }

  updateTabPlayingIndicators() {
    Object.entries(this.patternTabs).forEach(([n, tab]) => {
      this._stylePatternTab(tab, tab.hasAttribute("data-active"), this.playingPattern === n);
    });
  }

  serialize(obj, evolver) {
    if (!this.seq) return;
    if (this.patterns) {
      obj.patterns = this.patterns;
      const v = evolver?.variation;
      if (v && this.patterns[v.name]) {
        obj.patterns = { ...this.patterns, [v.name]: { ...this.patterns[v.name], steps: evolver.savedSteps(v.name) } };
      }
      obj.chain = this.chain;
    } else {
      obj.steps = this.seq.steps ?? [];
    }
  }

  restore(obj) {
    if (!this.seq) return;
    const instrument = this._host._instrument;
    if (obj.patterns) {
      this.patterns = obj.patterns;
      this.chain = obj.chain ?? [0];
      const activeName = PATTERN_NAMES[this.chain[this.chainPosition] ?? 0];
      const color = this._host._defaultColor?.() || "#0f0";
      this.updateChainBar(color);
      Object.entries(this.patternTabs).forEach(([n, tab]) => {
        this._stylePatternTab(tab, n === activeName, this.playingPattern === n);
      });
      const activeSteps = this.patterns[activeName]?.steps ?? this.seq.steps;
      this.seq.steps = activeSteps;
      instrument.steps = activeSteps.map((s) => ({ ...s }));
      this.refreshAllMiniStrips();
    } else if (obj.steps) {
      if (this.patterns) {
        this.patterns.A.steps = obj.steps;
        this.chain = [0];
        this.seq.steps = obj.steps;
        instrument.steps = obj.steps.map((s) => ({ ...s }));
        this.refreshAllMiniStrips();
      } else {
        this.seq.steps = obj.steps;
        instrument.steps = obj.steps.map((s) => ({ ...s }));
      }
    }
  }
}
