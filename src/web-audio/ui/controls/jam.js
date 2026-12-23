/**
 * Jam: the one-shot hit on the next step — its binding (keyboard / MIDI / any source), keys, trigger notification, and control-input interception for jam learn.
 *
 * Part of WebAudioControlsBase (ui/controls-base.js): these methods are
 * installed onto its prototype (see ./install.js), so they share the panel's
 * state (`this._seq`, `this._patterns`, …) and subclasses can override them
 * as usual. Moved verbatim from controls-base.js (architecture-refactor Phase 3).
 */
import { InputLearnMixin, INPUT_LEARN_GESTURES_ENABLED, isUnlearnableBinding } from "../input-learn.js";
import { bindingsEqual, formatBinding } from "../../input/input-bindings.js";
import { describeTrigger } from "../../global/note-event.js";
import { SkippedNotes } from "../../global/skipped-notes.js";
import { Events } from "../../global/events.js";
import { playUiSound } from "../ui-sounds.js";
import { getJamMode } from "../../global/jam-mode.js";

/**
 * Wire a jam-style button to fire `fn` the moment a finger / mouse / pen lands
 * on it. Each pointer fires on its own, so several jam buttons can be hit at
 * once (multi-touch). Pair with `touch-action: none` (see .wam-jam-btn CSS) so
 * a second finger never becomes a pinch-zoom (iOS ignores user-scalable=no).
 *
 * The press sound plays here too, and the delegated click sound is turned off:
 * a click arrives only when the finger lifts, and never for a multi-finger tap.
 * Keyboard activation (Enter / Space) still arrives as a click with detail 0.
 */
export function wireJamPress(btn, fn) {
  btn.dataset.uiSound = "off";
  const press = () => {
    fn();
    playUiSound("press");
  };
  btn.addEventListener("pointerdown", (e) => {
    if (e.button === 0) press();
  });
  btn.addEventListener("click", (e) => {
    if (e.detail === 0) press();
  });
  btn.addEventListener("contextmenu", (e) => e.preventDefault()); // long-press shouldn't open a menu
}

export class JamControls {
  /** Set the jam trigger binding (any source). */
  _setJamBinding(binding) {
    this._jamBinding = binding;
    this._updateJamLabel();
    this._emitChange();
  }
  /** Clear the jam binding (Escape while learning). */
  _clearJamBinding() {
    this._jamBinding = null;
    this._updateJamLabel();
    this._emitChange();
  }
  /** Update jam button text and tooltip to reflect the current binding. */
  _updateJamLabel() {
    if (!this._jamBtn) return;
    const label = formatBinding(this._jamBinding);
    if (label) {
      this._jamBtn.textContent = `Jam ${label}`;
      this._jamBtn.title = INPUT_LEARN_GESTURES_ENABLED
        ? `Trigger on next beat (right away while stopped) [${label}] - Hold + press a key or move a control to rebind`
        : `Trigger on next beat (right away while stopped) [${label}]`;
      return;
    }
    this._jamBtn.textContent = "Jam";
    this._jamBtn.title = INPUT_LEARN_GESTURES_ENABLED
      ? "Trigger on next beat (right away while stopped) - Hold + press a key or move a control to bind"
      : "Trigger on next beat (right away while stopped)";
  }
  /** Default keyboard shortcut for the jam button. Override per instrument. */
  _defaultJamKey() {
    return null;
  }
  /**
   * Guarantee a jam trigger exists when this instrument is activated for
   * hardware control. Uses the instrument's default key, else a caller-supplied
   * fallback (e.g. a digit based on slot). No-op if already bound.
   */
  ensureJamBinding(fallbackKey = null) {
    if (this._jamBinding) return;
    const key = this._defaultJamKey() || fallbackKey;
    if (key) this._setJamBinding({ source: "keyboard", key: String(key).toLowerCase() });
  }
  /**
   * Queue a jam trigger for the next sequencer step. While the global clock is
   * stopped there is no next step, so play it right away instead (audition an
   * instrument in isolation). With jam timing "now" (global/jam-mode.js) it
   * plays right away while the clock runs too. Panels without a clock
   * (standalone apps driving step() themselves) keep the queued behavior.
   */
  _queueJam() {
    if (this._ctx?.state === "suspended") this._ctx.resume();
    if (this.clock && this._ctx && (!this.clock.running || getJamMode() === "now")) {
      this._jamPending = false;
      const stepDur = 60 / (this._instrument?.bpm || 120) / 4; // one 16th
      this._triggerJam(this._ctx.currentTime + 0.01, stepDur);
      return;
    }
    this._jamPending = true;
  }
  /**
   * Fire the instrument's jam sound. Called from step() when _jamPending is true
   * and no sequencer step was active. Override in subclass.
   */
  _triggerJam(time, stepDurationSec) {}
  /**
   * Notify the UI that this instrument fired a note.
   * Dispatches a bubbling "wam-trigger" CustomEvent for visualization.
   * detail: { velocity, note } — `note` is the uniform note event from
   * global/note-event.js (notes, velocity, duration, accent, time) or null for
   * instruments that don't describe their triggers (e.g. the loop player).
   * NOTE: fires at *schedule* time (the lookahead runs ~100ms ahead of audio);
   * `note.time` is the AudioContext time the sound actually plays.
   */
  _notifyTrigger(velocity = 1, note = null) {
    this.dispatchEvent(
      new CustomEvent(Events.TRIGGER, { bubbles: true, detail: { velocity: Math.min(1, velocity), note } }),
    );
  }
  /**
   * Wrap the instrument's trigger/triggerDrum methods so _notifyTrigger fires
   * automatically on every note, keeping instrument code DRY. Nested calls
   * (e.g. sample-player's triggerDrum → trigger) notify only once.
   */
  _wrapTrigger(instrument) {
    const self = this;
    let depth = 0;
    this._skippedNotes = new SkippedNotes(instrument);
    for (const method of ["trigger", "triggerDrum"]) {
      const orig = instrument[method];
      if (typeof orig === "function") {
        instrument[method] = function (...args) {
          if (depth === 0) {
            const note = describeTrigger(instrument.constructor, method, args);
            if (self.audible && !self._silentTrigger) self._notifyTrigger(note?.velocity ?? 1, note);
            // Followers (808 Follow) hear every note, even while this track is
            // muted, scene-silent, or another is soloed. Non-bubbling: listeners attach here.
            if (note) self.dispatchEvent(new CustomEvent(Events.NOTE_OUT, { detail: note }));
            if (self._silentTrigger) return;
            if (self._channel?.skipsNotes?.(instrument)) {
              self._skippedNotes.add(method, args, self._ctx.currentTime, (a) => {
                depth++;
                try {
                  orig.apply(this, a);
                } finally {
                  depth--;
                }
              });
              return;
            }
          }
          depth++;
          try {
            return orig.apply(this, args);
          } finally {
            depth--;
          }
        };
      }
    }
  }
  /** Performance API: play this instrument's jam hit on the next step. */
  jam() {
    this._queueJam();
  }
  /**
   * Register a global keyboard shortcut that fires `fn` when `key` is pressed.
   * Automatically resumes a suspended AudioContext. Handlers are removed on disconnect
   * and re-registered on each bind() call.
   * @param {string}   key  e.g. "b", "v", " "
   * @param {function} fn
   */
  _bindJamKey(key, fn) {
    const k = key.toLowerCase();
    const handler = (e) => {
      if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() !== k) return;
      if (this._ctx?.state === "suspended") this._ctx.resume();
      fn(e);
    };
    document.addEventListener("keydown", handler);
    this._jamKeyHandlers.push(handler);
  }
  /**
   * Intercept "jam learn" mode first, then fall back to the standard
   * learn/apply path. Jam matching happens in _onInputExtra (post-apply).
   */
  _handleControlInput(detail) {
    if (!detail?.binding) return;
    if (this._jamLearning) {
      if (detail.pressed === false) return; // ignore releases while learning
      // Escape cancels rather than binding itself.
      if (detail.binding.source === "keyboard" && detail.binding.key === "escape") {
        this._clearJamBinding();
      } else {
        if (isUnlearnableBinding(detail.binding)) return;
        this._setJamBinding(detail.binding);
      }
      this._stopJamLearn?.();
      return;
    }
    InputLearnMixin._handleControlInput.call(this, detail);
  }
  _onInputExtra(detail) {
    if (detail.pressed === false) return;
    if (bindingsEqual(this._jamBinding, detail.binding)) this._queueJam();
  }
}
