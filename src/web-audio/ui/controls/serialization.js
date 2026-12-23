/**
 * Serialization: toJSON / fromJSON (song format per instrument) and the subclass hooks around them.
 *
 * Part of WebAudioControlsBase (ui/controls-base.js): these methods are
 * installed onto its prototype (see ./install.js), so they share the panel's
 * state (`this._seq`, `this._patterns`, …) and subclasses can override them
 * as usual. Moved verbatim from controls-base.js (architecture-refactor Phase 3).
 */
import { migrateLegacyBinding } from "../../input/input-bindings.js";
import { Events } from "../../global/events.js";

export class SerializationControls {
  // ---- Serialization ----

  _emitChange() {
    this.dispatchEvent(new CustomEvent(Events.CONTROLS_CHANGE, { bubbles: true }));
  }
  toJSON() {
    if (!this._instrument) return null;
    const params = {};
    for (const def of this.constructor.SLIDER_DEFS || []) {
      params[def.param] = this._instrument[def.param];
    }
    // Every schema param is saved — enum / bool too (SLIDER_DEFS is numeric only).
    for (const def of this._instrument.constructor.PARAMS || []) {
      const val = this._instrument[def.param];
      if (val !== undefined) params[def.param] = val;
    }
    // Volume lives on controls._out, not on the instrument. Serialize it separately,
    // using getVolume() so a muted instrument doesn't save 0.
    params.volume = this._channel?.volume ?? 1;
    this._extraToJSON(params);
    const obj = {
      params,
      ...(this._trackName ? { trackName: this._trackName } : {}),
      fx: this._fxUnit?.toJSON(),
      muted: this._muteHandle?.isMuted() ?? false,
      soloed: this._soloHandle?.isSoloed() ?? false,
      pan: this._channel?.pan ?? 0,
      ...(this._jamBinding ? { jamBinding: this._jamBinding } : {}),
      ...(Object.keys(this._paramBindings ?? {}).length ? { midiParamBindings: { ...this._paramBindings } } : {}),
      speedMultiplier: this._seqPanel.speedMultiplier,
      ...(this.__evolver && !this.__evolver.enabled ? { evolveEnabled: false } : {}),
      // Last loaded preset: the dropdown shows it and knob reset (double-click) targets its values.
      ...(this._presetPanel.loadedName ? { preset: this._presetPanel.loadedName } : {}),
      patternParams: this._seqPanel.seq?.getPatternParams(),
      sections: this._panelState(),
      // Panels to bring back when this track is opened again (only once the user has chosen).
      ...(this._panelMemory ? { openPanels: { ...this._panelMemory } } : {}),
      ...(this._mods?.list.length ? { mods: this._mods.toJSON() } : {}),
    };
    this._serializeSequencer(obj);
    this._extendJSON(obj);
    return obj;
  }
  /** Remember the saved preset name (without applying it: the saved params win). */
  _restorePresetName(name) {
    const panel = this._presetPanel;
    panel.loadedName = name || null;
    const select = panel.select;
    if (name && select && [...select.options].some((o) => o.value === name)) select.value = name;
  }
  /** Add extra params to the params dict (e.g. oscType, lfoShape). */
  _extraToJSON(params) {}
  /** Add extra top-level fields to the JSON (e.g. chordSize). Override in subclass. */
  _extendJSON(obj) {}
  /** Serialize sequencer state (patterns + chain). */
  _serializeSequencer(obj) {
    this._seqPanel.serialize(obj, this.__evolver);
  }
  /** Restore sequencer state. */
  _restoreSequencer(obj) {
    this._seqPanel.restore(obj);
  }
  fromJSON(obj) {
    if (!obj || !this._instrument) return;
    obj = this._instrument.constructor.migrateState?.(obj) ?? obj; // older saves (e.g. acid's filter LFO)
    this.__evolver?.reset(); // a loaded state is a new original
    this._presetPanel.resetHistory();
    this.setTrackName?.(obj.trackName ?? "", { silent: true });
    if (obj.params) {
      // Preserve exact v1 sound on songs saved before newer params existed.
      for (const def of this._instrument.constructor.PARAMS || []) {
        if ("legacyDefault" in def && !(def.param in obj.params)) {
          this._restoreParam(def.param, def.legacyDefault);
        }
      }
      for (const [key, val] of Object.entries(obj.params)) {
        this._restoreParam(key, val);
      }
    }
    this._restorePresetName(obj.preset);
    this._restoreExtra(obj);
    this._restoreSequencer(obj);
    if (obj.evolveEnabled === false && this.evolver) this.evolver.enabled = false;
    if (obj.fx) this._fxUnit?.fromJSON(obj.fx);
    this._restoreMods?.(obj.mods, obj.sections?.mod); // track LFOs (controls/mods.js); none saved → none
    if (obj.muted != null) this._muteHandle?.setMuted(obj.muted);
    if (obj.soloed != null) {
      this._soloHandle?.setSoloed(obj.soloed);
      this.constructor._applySolo(); // static, inherited by every subclass
    }
    if (obj.pan != null && this._channel) {
      this._channel.pan = obj.pan;
      if (this._panSlider) this._panSlider.value = obj.pan;
    }
    // Jam: prefer the unified binding; fall back to legacy jamMidi / jamKey; clear if absent.
    if (obj.jamBinding) this._setJamBinding(obj.jamBinding);
    else if (obj.jamMidi) this._setJamBinding(migrateLegacyBinding(obj.jamMidi));
    else if (obj.jamKey) this._setJamBinding({ source: "keyboard", key: String(obj.jamKey).toLowerCase() });
    else if (this._jamBinding) this._setJamBinding(null);
    this._paramBindings = {};
    for (const [param, binding] of Object.entries(obj.midiParamBindings ?? {})) {
      this._paramBindings[param] = migrateLegacyBinding(binding);
    }
    this._updateBoundClasses();
    if (obj.speedMultiplier != null) {
      this._seqPanel.speedMultiplier = obj.speedMultiplier;
      if (this._seqPanel.speedSelect) this._seqPanel.speedSelect.value = obj.speedMultiplier;
    }
    if (obj.patternParams) {
      this._seqPanel.seq?.setPatternParams(obj.patternParams);
      if (this._seqPanel.densityInput && obj.patternParams.playEvery != null)
        this._seqPanel.densityInput.value = obj.patternParams.playEvery;
      if (this._seqPanel.rotateInput && obj.patternParams.rotationOffset != null)
        this._seqPanel.rotateInput.value = obj.patternParams.rotationOffset;
      if (this._seqPanel.rotateIntervalInput && obj.patternParams.rotationIntervalBars != null)
        this._seqPanel.rotateIntervalInput.value = obj.patternParams.rotationIntervalBars;
      if (this._seqPanel.swingKnob && obj.patternParams.swing != null)
        this._seqPanel.swingKnob.value = obj.patternParams.swing;
      if (this._seqPanel.jitterKnob && obj.patternParams.jitter != null)
        this._seqPanel.jitterKnob.value = obj.patternParams.jitter;
      if (this._seqPanel.velVarKnob && obj.patternParams.velVar != null)
        this._seqPanel.velVarKnob.value = obj.patternParams.velVar;
    }
    if (obj.sections) {
      // Backward compat: old saves only had a combined 'ctrl' flag (Ctrl+FX
      // travelled together) — fall back to it for whichever of ctrl/fx is missing.
      const ctrlVisible = obj.sections.ctrl ?? obj.sections.fx ?? false;
      const fxVisible = obj.sections.fx ?? obj.sections.ctrl ?? false;
      this._applyTopSectionPart("ctrl", ctrlVisible);
      this._applyTopSectionPart("fx", fxVisible);
      this._applyPanel(this._seqSection, this._seqBtn, obj.sections.seq ?? true);
      // Saves from before the Scope toggle showed the scope whenever Ctrl was open.
      if (this._scope) this._applyTopSectionPart("scope", obj.sections.scope ?? ctrlVisible);
      // Keep the strip's collapse state in step with what's showing, so a restored-open
      // track doesn't look open while still counted (and styled) as collapsed.
      this.collapsed = !this.hasOpenSections;
      // Songs from before `openPanels`: a track saved open reopens the same way.
      this._panelMemory = obj.openPanels ? { ...obj.openPanels } : this.hasOpenSections ? this._panelState() : null;
    }
  }
  /** Restore a single param. Override for special handling (e.g. oscType → wave buttons). */
  _restoreParam(key, val) {
    if (key === "volume") {
      if (this._channel) this._channel.volume = val;
      if (this._channelStripVolSlider) this._channelStripVolSlider.value = val;
      return;
    }
    // Registered select — set value + dispatch event
    const sel = this._selects[key];
    if (sel) {
      sel.el.value = val;
      sel.el.dispatchEvent(
        new CustomEvent("knob-input", {
          bubbles: true,
          detail: { param: key, value: sel.parse ? sel.parse(val) : val },
        }),
      );
      return;
    }
    // Registered toggle — dispatch event
    const tog = this._toggles[key];
    if (tog) {
      tog.el.dispatchEvent(
        new CustomEvent("knob-input", {
          bubbles: true,
          detail: { param: key, value: val },
        }),
      );
      return;
    }
    // Knob/slider — set value + dispatch event
    const knob = this._sliders[key];
    if (knob) {
      knob.value = val;
      knob.dispatchEvent(
        new CustomEvent("knob-input", {
          bubbles: true,
          detail: { param: key, value: val },
        }),
      );
    } else {
      // No UI control — direct write as fallback
      this._instrument[key] = val;
    }
  }
  /** Restore extra top-level fields (e.g. steps, chordSize). */
  _restoreExtra(obj) {}
}
