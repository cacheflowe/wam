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
        generatePattern(getRole(), { root: this._rootMidi ?? 36, scale: this._scaleName ?? "Minor", range: getRange(), accent: !!Cls.PATTERN_ACCENTS }).steps,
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
  /** Performance API: one permanent evolution step of the playing pattern. */
  evolveNow(energy = 0.5) {
    return this.evolver?.evolve({ energy });
  }
  /** Performance API: adopt the playing variation as the new home. */
  keepVariation() {
    this.evolver?.keep();
  }
  /** Performance API: snap the pattern home back to the original. */
  returnHome() {
    this.evolver?.returnHome();
  }
}
