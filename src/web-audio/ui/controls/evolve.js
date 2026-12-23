/**
 * Evolve (global/evolver.js) wiring: the panel's TrackEvolver adapter and the Evolve / Keep / Return performance actions.
 *
 * Part of WebAudioControlsBase (ui/controls-base.js): these methods are
 * installed onto its prototype (see ./install.js), so they share the panel's
 * state (`this._seq`, `this._patterns`, …) and subclasses can override them
 * as usual. Moved verbatim from controls-base.js (architecture-refactor Phase 3).
 */
import { TrackEvolver } from "../../global/evolver.js";
import { generatePattern, notePool } from "../../global/pattern-gen.js";
import { Events } from "../../global/events.js";
import { recordAction } from "../../global/undo-recorder.js";

const snapshotEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export class EvolveControls {
  // ---- Evolve (global/evolver.js) ----

  /** Name of the pattern tab being edited. */
  _editedPatternName() {
    return this._seqPanel.editedPatternName();
  }
  /** This panel's evolver (null for instruments without patterns or a pattern role). */
  get evolver() {
    const role = this._instrument?.patternRole ?? this._instrument?.constructor.PATTERN_ROLE;
    if (!this._seqPanel.patterns || !role) return null;
    return (this.__evolver ??= new TrackEvolver(this._evolveAdapter()));
  }
  _evolveAdapter() {
    const inst = this._instrument;
    const Cls = inst.constructor;
    const getRole = () => inst.patternRole ?? Cls.PATTERN_ROLE;
    const getRange = () => inst.noteRange ?? Cls.NOTE_RANGE ?? [24, 60];
    return {
      get role() {
        return getRole();
      },
      get: (name) => (this._seqPanel.patterns?.[name]?.steps ?? []).map((s) => ({ ...s })),
      set: (name, steps) => this._writePatternSteps(name, steps),
      playing: (tick) => {
        this._syncTrack();
        return tick != null ? this._track.patternAt(tick) : (this._seqPanel.playingPattern ?? "A");
      },
      notes: () => notePool(this._rootMidi ?? 36, this._scaleName ?? "Minor", getRange()),
      regenerate: () =>
        generatePattern(getRole(), {
          root: this._rootMidi ?? 36,
          scale: this._scaleName ?? "Minor",
          range: getRange(),
          accent: !!Cls.PATTERN_ACCENTS,
          steps: this._seqPanel?.patternLength ?? 16,
          ...this._seqPanel?.randomOptions,
        }).steps,
      onChange: (kind, info) => {
        if (kind === "home") this._emitChange(); // permanent changes autosave; temporary ones don't need to
        this.dispatchEvent(new CustomEvent(Events.EVOLVE_CHANGE, { bubbles: true, detail: { kind, ...info } }));
      },
    };
  }
  /** Write a pattern's steps from code (Evolve): playback, grid and mini strip stay in sync. */
  _writePatternSteps(name, steps) {
    this._seqPanel.writePatternSteps(name, steps);
  }
  /** Snapshot of a pattern's steps plus its evolver state (home / temporary variation). */
  _evolveSnapshot(name) {
    const ev = this.evolver;
    return {
      steps: (this._seqPanel.patterns?.[name]?.steps ?? []).map((s) => ({ ...s })),
      home: ev ? ev.home(name).map((s) => ({ ...s })) : null,
      variation: ev?.variation?.name === name ? { ...ev.variation } : null,
    };
  }
  /** Restore an `_evolveSnapshot` state (called by undo / redo). */
  _restoreEvolveState(name, state) {
    const ev = this.evolver;
    if (!ev) return;
    if (state.variation) ev.variation = { ...state.variation };
    else if (ev.variation?.name === name) ev.variation = null;
    this._seqPanel.setPatternSteps(name, state.steps);
    if (this._seqPanel.editedPatternName() !== name) this._seqPanel.selectPattern(name);
    ev.setHome(name, state.home);
    this._seqPanel._refreshEvolveButtons();
    this._emitChange();
  }
  /** Record a evolve-family action with the global undo history. No-op when nothing changed. */
  _recordEvolveAction(name, before, after, label, display) {
    if (snapshotEqual(before, after)) return;
    const epoch = this._seqPanel?._restoreEpoch ?? 0;
    const prefix = this.trackTitle ? `${this.trackTitle} · ` : "";
    recordAction({
      scope: this._seqPanel,
      label: `${prefix}${label}`,
      display,
      beforeDisplay: "Previous pattern",
      undo: () => this._restoreEvolveState(name, before),
      redo: () => this._restoreEvolveState(name, after),
      valid: () => !!(this.evolver && this._seqPanel?.patterns?.[name] && this._seqPanel._restoreEpoch === epoch),
    });
  }
  /** Performance API: one permanent evolution step of the playing pattern. */
 evolveNow(energy = 0.5) {
    const ev = this.evolver;
    if (!ev) return null;
    const name = this._editedPatternName();
    if (!name) return null;
    const before = this._evolveSnapshot(name);
    const op = ev.evolve({ name, energy });
    if (op == null) return null;
    const after = this._evolveSnapshot(name);
    this._recordEvolveAction(name, before, after, `Evolve: ${op}`, `Evolved: ${op}`);
    return op;
  }
  /** Performance API: adopt the playing variation as the new home. */
  keepVariation() {
    const ev = this.evolver;
    if (!ev) return;
    const name = this._editedPatternName();
    if (!name) return;
    const before = this._evolveSnapshot(name);
    ev.keep({ name });
    const after = this._evolveSnapshot(name);
    this._recordEvolveAction(name, before, after, "Keep", "Kept");
  }
  /** Performance API: snap the pattern home back to the original. */
  returnHome() {
    const ev = this.evolver;
    if (!ev) return;
    const name = this._editedPatternName();
    if (!name) return;
    const before = this._evolveSnapshot(name);
    ev.returnHome({ name });
    const after = this._evolveSnapshot(name);
    this._recordEvolveAction(name, before, after, "Return home", "Returned home");
  }
}
