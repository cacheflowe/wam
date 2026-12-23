/**
 * Pattern playback (step() delegates to the headless PatternTrack) and the performance API used by hardware / commands: launch patterns, volume, mute, randomize pattern.
 *
 * Part of WebAudioControlsBase (ui/controls-base.js): these methods are
 * installed onto its prototype (see ./install.js), so they share the panel's
 * state (`this._seq`, `this._patterns`, …) and subclasses can override them
 * as usual. Moved verbatim from controls-base.js (architecture-refactor Phase 3).
 */
import { describePattern, generateExtrasForSteps, generateNotesForSteps, generatePattern, generateRhythmForSteps } from "../../global/pattern-gen.js";
import { patternNameForIndex } from "../../global/pattern-track.js";
import { meetsBarCondition } from "../../global/sequencer-conditions.js";
import { Events } from "../../global/events.js";
import { markUserGesture } from "../../global/user-gesture.js";
import { recordAction } from "../../global/undo-recorder.js";
import { perfMonitor } from "../../global/perf-monitor.js";

export class Playback {
  /** Update playing indicator on pattern tabs. */
  // ---- Performance API (hardware / commands). Public, stable surface so the
  // MIDI layer never reaches into private state. ----

  /** Pattern names this instrument supports (empty if it has no multi-pattern sequencer). */
  get patternNames() {
    return this._seqPanel.patternNames;
  }
  /** Name of the pattern currently playing. */
  get playingPattern() {
    return this._seqPanel.patterns ? this._seqPanel.playingPattern : null;
  }
  /** Name of a pattern waiting for the next bar, or null. */
  get queuedPattern() {
    return this._track.queued;
  }
  /** Does a pattern have any active steps? */
  patternHasSteps(name) {
    return this._seqPanel.patternHasSteps(name);
  }
  /** True when this panel has a sequencer and a pattern-generation role. */
  get canRandomizePattern() {
    return !!(this._seqPanel.seq && (this._instrument?.patternRole ?? this._instrument?.constructor.PATTERN_ROLE));
  }
  /**
   * Launch a pattern: it loops alone (chain = [it]) starting at the next bar
   * boundary — immediately if we're already on one (or stopped). The editor
   * follows, so step buttons edit what you hear.
   */
  launchPattern(name) {
    if (!this._seqPanel.patterns?.[name]) return;
    this._syncTrack();
    this._track.launch(name);
    if (this._track.queued == null) this._onPatternLaunched(name);
    else this.dispatchEvent(new CustomEvent(Events.PATTERN_QUEUED, { bubbles: true, detail: { name } }));
  }
  /** UI follow-up once the track has switched to a launched pattern (chain already = [it]). */
  _onPatternLaunched(name) {
    this._seqPanel.onPatternLaunched(name);
    this.toggleAttribute("data-scene-silent", !!this._track?.silent);
  }
  /** Randomize the step pattern (performance API). */
  randomizePattern() {
    if (this._seq) this.randomize();
  }
  /**
   * New step pattern from the instrument's PATTERN_ROLE recipe
   * (global/pattern-gen.js) in the current key. Subclasses with their own
   * idea of "randomize" (BlipFX sound, sampler) override this.
   * @param {object} [opts]  forwarded to generatePattern (e.g. { rhythm: "euclid" })
   */
  randomize(opts = {}) {
    const Cls = this._instrument?.constructor;
    const role = this._instrument?.patternRole ?? Cls?.PATTERN_ROLE;
    if (!role || !this._seq) return null;
    const { steps, meta } = generatePattern(role, {
      root: this._rootMidi ?? 36,
      scale: this._scaleName ?? "Minor",
      range: this._instrument?.noteRange ?? Cls?.NOTE_RANGE ?? [24, 60],
      accent: !!Cls?.PATTERN_ACCENTS,
      steps: this._seqPanel?.patternLength ?? 16, // fill the whole 16/32/64-step pattern
      ...this._seqPanel?.randomOptions, // the Generate section's Style / Hits / Notes / … menus
      ...opts,
    });
    return this._applyGeneratedPattern(steps, meta, {
      btn: this._seqPanel?.randBtn ?? this._seqRandBtn,
      titlePrefix: "New pattern",
      actionLabel: "Randomize",
      actionVerb: "Rand",
      display: "Randomized",
      beforeDisplay: "Previous pattern",
    });
  }
  /**
   * Randomize only step pitches on the edited pattern while preserving active steps, accents, and trig settings.
   * Returns null for unpitched roles.
   */
  randomizeNotes(opts = {}) {
    return this._rerollLayer(generateNotesForSteps, opts, {
      btn: this._seqPanel?.randNotesBtn,
      titlePrefix: "New notes (keep steps)",
      actionLabel: "Randomize notes",
      actionVerb: "Rand Notes",
      display: "Notes randomized",
      beforeDisplay: "Previous notes",
    });
  }
  /** New rhythm for the edited pattern; its notes, accents and trig settings move onto the new hits in order. */
  randomizeRhythm(opts = {}) {
    return this._rerollLayer(generateRhythmForSteps, opts, {
      btn: this._seqPanel?.randRhythmBtn,
      titlePrefix: "New rhythm (keep the notes)",
      actionLabel: "Randomize rhythm",
      actionVerb: "Rand Rhythm",
      display: "Rhythm randomized",
      beforeDisplay: "Previous rhythm",
    });
  }
  /** New ghosts and trig conditions for the edited pattern; hits, notes and ratchets stay. */
  randomizeExtras(opts = {}) {
    return this._rerollLayer(generateExtrasForSteps, opts, {
      btn: this._seqPanel?.randExtrasBtn,
      titlePrefix: "New extras (keep steps and notes)",
      actionLabel: "Randomize extras",
      actionVerb: "Rand Extras",
      display: "Extras randomized",
      beforeDisplay: "Previous extras",
    });
  }
  /** Re-roll one layer of the edited pattern with `generate(role, steps, options)`. */
  _rerollLayer(generate, opts, labels) {
    const Cls = this._instrument?.constructor;
    const role = this._instrument?.patternRole ?? Cls?.PATTERN_ROLE;
    const name = this._editedPatternName();
    const currentSteps = (name && this._seqPanel?.patterns?.[name]?.steps) || this._seq?.steps;
    if (!role || !this._seq || !currentSteps?.length) return null;
    const result = generate(role, currentSteps, {
      root: this._rootMidi ?? 36,
      scale: this._scaleName ?? "Minor",
      range: this._instrument?.noteRange ?? Cls?.NOTE_RANGE ?? [24, 60],
      accent: !!Cls?.PATTERN_ACCENTS,
      ...this._seqPanel?.randomOptions,
      ...opts,
    });
    if (!result) return null;
    return this._applyGeneratedPattern(result.steps, result.meta, labels);
  }
  _applyGeneratedPattern(steps, meta, { btn, titlePrefix, actionLabel, actionVerb, display, beforeDisplay }) {
    this._lastPatternMeta = meta;
    const name = this._editedPatternName();
    const desc = describePattern(meta);
    if (btn) btn.title = desc ? `${titlePrefix}. Last: ${desc}` : titlePrefix;
    if (this._seqPanel?.patterns && name && this._seqPanel.patterns[name]) {
      const before = this._evolveSnapshot(name);
      const epoch = this._seqPanel._restoreEpoch;
      const prefix = this.trackTitle ? `${this.trackTitle} · ` : "";
      this._seqPanel.setPatternSteps(name, steps);
      this.evolver?.userEdited(name);
      const after = this._evolveSnapshot(name);
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        recordAction({
          scope: this._seqPanel,
          label: `${prefix}${actionVerb} Pat ${name}` || actionLabel,
          display,
          beforeDisplay,
          undo: () => this._restoreEvolveState(name, before),
          redo: () => this._restoreEvolveState(name, after),
          valid: () => !!(this.evolver && this._seqPanel?.patterns?.[name] && this._seqPanel._restoreEpoch === epoch),
        });
      }
      this.dispatchEvent(new CustomEvent(Events.PATTERN_GENERATED, { bubbles: true, detail: { meta } }));
      this._emitChange();
      return meta;
    }
    this._instrument.steps = steps;
    this.evolver?.userEdited(name);
    this.dispatchEvent(new CustomEvent(Events.PATTERN_GENERATED, { bubbles: true, detail: { meta } }));
    this._emitChange();
    return meta;
  }
  /** Channel-strip volume (pre-mute), 0..1. */
  get volume() {
    return this._channel?.volume ?? 1;
  }
  /** Set channel-strip volume through the control event path (respects mute). */
  setVolume(v) {
    const clamped = Math.max(0, Math.min(1, Number(v) || 0));
    const slider = this._sliders.volume;
    if (!slider) {
      if (this._channel) this._channel.volume = clamped;
      this._emitChange();
      return;
    }
    slider.value = clamped;
    markUserGesture(slider); // on-screen faders / hardware faders / trim: a person is moving this
    slider.dispatchEvent(new CustomEvent(Events.KNOB_INPUT, { bubbles: true, detail: { param: "volume", value: clamped } }));
  }
  /** Channel-strip stereo pan, -1..1. */
  get pan() {
    return this._channel?.pan ?? 0;
  }
  /** Set channel-strip pan through the control event path. */
  setPan(v) {
    const clamped = Math.max(-1, Math.min(1, Number(v) || 0));
    const slider = this._sliders.pan;
    if (!slider) {
      if (this._channel) this._channel.pan = clamped;
      this._emitChange();
      return;
    }
    slider.value = clamped;
    markUserGesture(slider);
    slider.dispatchEvent(new CustomEvent(Events.KNOB_INPUT, { bubbles: true, detail: { param: "pan", value: clamped } }));
  }
  get muted() {
    return !!this._muteHandle?.isMuted();
  }
  toggleMute() {
    if (this.sceneSilent) {
      this.clearSceneSilent();
      if (this.muted) this._muteHandle?.setMuted(false);
      return;
    }
    this._muteHandle?.toggleMuted?.();
  }
  get soloed() {
    return !!this._soloHandle?.isSoloed();
  }
  /** True when this channel is currently audible (not muted, not solo-suppressed, volume > 0). */
  get audible() {
    if (this._muteHandle?.isMuted?.()) return false;
    if (this._channel) return this._channel.audible;
    return true;
  }
  /** True when this instrument has at least one active step in its playable patterns (or is a continuous/step-less instrument). */
  get hasActivePattern() {
    const sp = this._seqPanel;
    if (!sp?.seq) return true;
    if (sp.patterns) {
      const names = new Set();
      if (Array.isArray(sp.chain) && sp.chain.length > 0) {
        for (const idx of sp.chain) names.add(patternNameForIndex(idx));
      } else {
        names.add("A");
      }
      if (sp.playingPattern) names.add(sp.playingPattern);
      for (const name of names) {
        if (sp.patternHasSteps(name)) return true;
      }
      return false;
    }
    return Boolean(sp.seq.steps?.some((s) => s.active));
  }
  /** Solo on/off, same path as the strip's Solo button (re-applies solo across all panels, saves). */
  setSoloed(on) {
    on = !!on;
    if (!this._soloHandle || this.soloed === on) return;
    this._soloHandle.setSoloed(on);
    this.dispatchEvent(new CustomEvent(Events.SOLO_CHANGE, { bubbles: true, detail: { soloed: on } }));
    this._emitChange();
  }
  toggleSolo() {
    this.setSoloed(!this.soloed);
  }
  /**
   * Audition a specific MIDI pitch (with optional scale snap) through the
   * instrument's trigger path. Falls back to `_triggerJam()` on non-pitched
   * instruments like the Loop Player. Returns the played MIDI note number.
   */
  playNote(midi, { velocity = 0.85, durationSec = 0.28, snapToScale = false, hold = false } = {}) {
    if (this._ctx?.state === "suspended") this._ctx.resume();
    let targetMidi = Number(midi);
    if (!Number.isFinite(targetMidi)) targetMidi = 60;
    const opts = this._seqPanel?.seq?.noteOptions ?? [];
    if (snapToScale && opts.length > 0) {
      const midis = opts.map(([, m]) => m);
      targetMidi = midis.reduce((a, b) => (Math.abs(b - targetMidi) < Math.abs(a - targetMidi) ? b : a), midis[0]);
    }
    const when = (this._ctx?.currentTime ?? 0) + 0.005;
    if (hold && typeof this._instrument?.noteOn === "function") {
      this._instrument.noteOn(targetMidi, velocity, when);
    } else if (typeof this._instrument?.triggerSequenceStep === "function") {
      const idx = this._lastPlayedIndex >= 0 ? this._lastPlayedIndex : 0;
      this._instrument.triggerSequenceStep(
        idx,
        { active: true, note: targetMidi, accent: velocity >= 0.9, velocity, ratchet: 1 },
        when,
        durationSec,
      );
    } else if (typeof this._triggerJam === "function") {
      this._triggerJam(when, durationSec);
    }
    return targetMidi;
  }

  /** Trigger a sustained note until `noteOff(midi)` (falls back to playNote on non-gated instruments). */
  noteOn(midi, opts = {}) {
    return this.playNote(midi, { ...opts, hold: true });
  }

  /** Release a held note (or all held notes when `midi` is null). */
  noteOff(midi = null) {
    const when = (this._ctx?.currentTime ?? 0) + 0.005;
    this._instrument?.noteOff?.(midi, when);
    return this;
  }
  // ---- Scenes (global/scene-bank.js) ----

  /** True while the current scene has this track sitting out. */
  get sceneSilent() {
    return !!this._track?.silent;
  }

  /** Ticks for one pass of this track's pattern chain (0 = no sequencer). */
  get loopTicks() {
    return this._track?.loopTicks ?? 0;
  }
  /** Bring a scene-silenced track back in (live override or leaving scene mode). */
  clearSceneSilent() {
    if (!this._track?.silent) return false;
    this._track.silent = false;
    this.toggleAttribute("data-scene-silent", false);
    this._emitChange();
    return true;
  }
  /**
   * Set scene-silent state (used by undo and Auto-arrange).
   * `quiet` skips the change event: Auto-arrange's per-phrase in / out isn't a song edit.
   */
  setSceneSilent(on, { quiet = false } = {}) {
    if (!this._track) return;
    this._track.silent = !!on;
    this.toggleAttribute("data-scene-silent", this._track.silent);
    if (!quiet) this._emitChange();
  }
  /** Sound snapshot for a scene: instrument params (no volume) + insert FX (no sidechain source). */
  _sceneSound() {
    const json = this.toJSON?.();
    if (!json) return {};
    const { volume: _v, ...params } = json.params ?? {};
    const { compSourceId: _c, ...fx } = json.fx ?? {};
    return { params, ...(Object.keys(fx).length ? { fx } : {}) };
  }
  /**
   * Scene cell for what this track is doing right now (Capture): its chain (or
   * silent) plus a sound snapshot. A muted track captures as silent (muting is
   * how you take a track out of a section). Tracks without a sequencer hold their pattern.
   */
  captureSceneCell() {
    const sp = this._seqPanel;
    const sound = this._sceneSound();
    if (!sp?.seq) return { hold: true, ...sound };
    if (this._track?.silent || this.muted) return { silent: true, ...sound };
    const chain = Array.isArray(sp.chain) && sp.chain.length ? [...sp.chain] : [0];
    return { chain, ...sound };
  }
  /**
   * Apply a scene cell at global clock `tick` (the scene's launch tick): chain /
   * silent / hold through the headless track, then reset the sound to the
   * cell's snapshot. Only values that differ are re-applied (no reloads, no
   * redundant knob events).
   *
   * Mute follows the scene the way params do: a cell that plays unmutes the
   * track (you mute to take a track out of a section, then Capture). A silent
   * cell does NOT mute — that would cut its tails; it stops new triggers and the
   * Mute button shows the "out for this scene" state instead. Hold cells, solo,
   * volume and pan are left alone.
   */
  applySceneCell(cell, tick) {
    if (!cell) return;
    const sp = this._seqPanel;
    if (sp?.seq) {
      this._syncTrack();
      const replaced = this._track.applySceneCell(cell, tick);
      if (replaced) this._onPatternLaunched(patternNameForIndex(this._track.chain[0]));
      this.toggleAttribute("data-scene-silent", this._track.silent);
      if (cell.chain?.length && this.muted) {
        this._muteHandle?.setMuted(false);
        this._emitChange();
      }
    }
    if (cell.params || cell.fx) {
      // Older cells: same param conversion as songs (a cell carries no LFOs, so only params apply).
      cell = this._instrument?.constructor.migrateState?.(cell) ?? cell;
      const now = this._sceneSound();
      for (const [key, val] of Object.entries(cell.params ?? {})) {
        if (key === "volume" || JSON.stringify(now.params?.[key]) === JSON.stringify(val)) continue;
        this._restoreParam(key, val);
      }
      if (cell.fx && this._fxUnit && JSON.stringify(now.fx ?? {}) !== JSON.stringify(cell.fx)) {
        const compSourceId = this._fxUnit.toJSON?.()?.compSourceId ?? null;
        this._fxUnit.fromJSON({ ...cell.fx, compSourceId }, { syncVisibility: false });
      }
    }
  }
  /** Point the headless track at this panel's live pattern data (shared references). */
  _syncTrack() {
    this._seqPanel.syncTrack(this._track);
  }
  /**
   * Base sequencer step handler. Called on each global tick.
   * Playback rules (speed, density, chain, rotation, probability, conditions)
   * live in the headless PatternTrack (global/pattern-track.js), which derives
   * everything from this panel's tick count since Play. This method applies the
   * result: trigger the instrument, follow the chain in the UI, play queued jams.
   * Ratchets and gate are applied by the instrument (_triggerRatcheted).
   *
   * @param {boolean} [isManual]  Bypass playback and fire this exact step
   *   immediately (e.g. a UI preview click).
   */
  step(index, time, stepDurationSec, isManual = false) {
    if (!this._instrument || !this._seqPanel.seq) return;
    // Attribute the voices this step creates to this track (health panel breakdown).
    perfMonitor.withOwner(this.trackTitle, () => this._stepInner(index, time, stepDurationSec, isManual));
  }

  _stepInner(index, time, stepDurationSec, isManual) {

    // Manual trigger: bypass playback, fire immediately.
    if (isManual) {
      this._seqPanel.seq.setActiveStep(index);
      const s = this._instrument.steps[index];
      if (s) {
        if (!this._channel?.resting) this._fxUnit?.chain?.applyStepLocks?.(s, time, stepDurationSec);
        this._instrument.triggerSequenceStep(index, s, time, stepDurationSec);
      }
      return;
    }

    // Hook for instrument-specific per-tick processing (e.g. slice playback)
    this._onStepTick?.(index, time, stepDurationSec);

    this._syncTrack();
    const tick = this.clock?.current ? this.clock.current.tick : this._tick;
    this._tick++;
    if (!this._channel?.resting) this._mods?.tick(tick, time, stepDurationSec); // track LFOs (controls/mods.js)
    const result = this._track.tick(tick, time, stepDurationSec);
    if (result.launched) this._onPatternLaunched(result.launched);

    // Follow the chain in the UI when the sounding pattern changes.
    if (result.position.played && result.position.chainIndex !== this._seqPanel.chainPosition) {
      this._seqPanel.followChain(result.position.chainIndex, result.patternName);
    }

    let stepFired = false;
    for (const slot of result.slots) {
      this._seqPanel.setPlayhead(result.patternName, slot.index);
      this._lastPlayedIndex = slot.index;
      if (this._runStepSlot(slot, result)) stepFired = true;
    }

    if (this._jamPending && !stepFired) this._triggerJam(time, stepDurationSec);
    this._jamPending = false;
  }
  /** Execute one PatternTrack slot; returns true if the instrument fired. */
  _runStepSlot(slot, _result) {
    if (!this._channel?.resting) this._fxUnit?.chain?.applyStepLocks?.(slot.fires ? slot.step : null, slot.time, slot.dur);
    if (!slot.fires) {
      if (slot.silentFire) {
        this._silentTrigger = true;
        try {
          this._instrument.triggerSequenceStep(slot.index, slot.step, slot.time, slot.dur);
        } finally {
          this._silentTrigger = false;
        }
      }
      return false;
    }
    this._instrument.triggerSequenceStep(slot.index, slot.step, slot.time, slot.dur);
    return true;
  }
  /**
   * Highlight the step that's playing (accounts for rotation). Pass -1 to clear.
   * @param {number} [index]  ignored except -1 (the playground passes the global step)
   */
  setActiveStep(index) {
    if (index === -1) return this._seq?.setActiveStep(-1);
    this._seq?.setActiveStep(this._lastPlayedIndex ?? -1);
  }
  /**
   * Whether a step's bar-cycle condition ("X:Y" trig condition) fires on the
   * given global bar index. Shared by every instrument's step() loop.
   */
  _meetsCondition(condition, barIndex) {
    return meetsBarCondition(condition, barIndex);
  }
  // ---- Routing ----

  set bpm(v) {
    if (this._fxUnit) this._fxUnit.bpm = v;
  }
  get speedMultiplier() {
    return this._seqPanel.speedMultiplier;
  }
  set speedMultiplier(v) {
    this._seqPanel.speedMultiplier = v;
  }
  /** Reset sequencer playhead to the beginning. Call on transport stop/play. */
  resetSequencer() {
    this._tick = 0;
    this._lastPlayedIndex = -1;
    this._fxUnit?.chain?.clearStepLocks?.();
    this._releaseMods?.();
    this._seqPanel.reset(this._track);
  }
}
