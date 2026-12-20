/**
 * Canonical CustomEvent names dispatched across the WAM library and apps.
 *
 * Centralized like StoreKeys (global/store-keys.js) so emitters and listeners
 * share one spelling and typos fail loudly instead of silently.
 */
export const Events = Object.freeze({
  // Control / parameter changes
  KNOB_INPUT: "knob-input",
  SLIDER_INPUT: "slider-input",
  CONTROLS_CHANGE: "controls-change",
  CONTROLS_ERROR: "controls-error",

  // Sequencer / patterns / evolve
  STEP_CHANGE: "step-change",
  STEPS_CHANGED: "steps-changed",
  /** <wam-step-seq> had all its steps replaced in code (randomize, evolve, rotate, undo, pattern switch); not a user edit. */
  STEPS_REPLACE: "steps-replace",
  STEP_ACTIVE: "step-active",
  /** <wam-step-seq> shows another bar of a 32/64-step pattern ({ bar, offset }); hardware repaints. */
  STEP_PAGE_CHANGE: "step-page-change",
  PATTERN_CHANGE: "pattern-change",
  PATTERN_LAUNCHED: "pattern-launched",
  PATTERN_QUEUED: "pattern-queued",
  PATTERN_GENERATED: "pattern-generated",
  EVOLVE_CHANGE: "evolve-change",

  // Channel strip & transport
  SOLO_CHANGE: "solo-change",
  STRIP_COLLAPSE_TOGGLE: "strip-collapse-toggle",
  TRANSPORT_PLAY: "transport-play",
  TRANSPORT_STOP: "transport-stop",
  TRANSPORT_CHANGE: "transport-change",
  TRANSPORT_SCALE_CHANGE: "transport-scale-change",

  // Trigger / performance / focus / hardware / MIDI
  TRIGGER: "wam-trigger",
  /** Every note an instrument plays, even muted/not soloed (non-bubbling; for followers like the 808). */
  NOTE_OUT: "wam-note-out",
  CONTROL_INPUT: "wam-control-input",
  COMMAND: "wam-command",
  INSTRUMENT_FOCUS: "wam-instrument-focus",
  INSTRUMENT_FOCUS_CHANGE: "wam-instrument-focus-change",
  AUTOMAP_CHANGE: "wam-automap-change",
  HARDWARE_STATE: "wam-hardware-state",
  LAUNCHPAD_STATE: "wam-launchpad-state",
  LAUNCHKEY_STATE: "wam-launchkey-state",
  LCXL_CONNECTION: "wam-lcxl-connection",
  MIDI_MESSAGE: "wam-midi-message",
  MIDI_NOTE: "wam-midi-note",
  MIDI_ACCESS_READY: "midi-access-ready",
  MIDI_INPUT_CHANGE: "midi-input-change",

  // Value HUD (live value + start value + reset) and undo/redo history
  VALUE_HUD: "wam-value-hud",
  UNDO_CHANGE: "wam-undo-change",

  // App / UI widgets
  DRAWER_TOGGLE: "drawer-toggle",
  SOURCE_CHANGE: "source-change",
  INSTRUMENT_BUS_UPDATE: "instrument-bus-update",
  THEME_CHANGE: "wam-theme-change",
  UI_SOUNDS_CHANGE: "wam-ui-sounds-change",
  /** Jam timing preference changed (global/jam-mode.js). detail: { mode: "beat" | "now" }. On document. */
  JAM_MODE_CHANGE: "wam-jam-mode-change",
  /** The pattern clipboard (global/pattern-clipboard.js) got a new pattern. detail: { source }. On document. */
  PATTERN_CLIPBOARD: "wam-pattern-clipboard",
});
