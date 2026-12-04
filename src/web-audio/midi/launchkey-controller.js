/**
 * LaunchkeyController — Novation Launchkey Mini [MK3] hardware & virtual driver.
 *
 * Uses the page's single MIDIAccess (`adoptAccess(access)` from <wam-midi-input-picker>)
 * alongside LCXL and Launchpad Mini MK3 without competing for the main picker dropdown.
 *
 * Division of labor:
 *   - 25 Keys: play focused instrument live + send `Events.MIDI_NOTE` to Tracker/Sequencer;
 *              while holding a step pad in STEPS mode, pressing a key sets that step's pitch.
 *   - 8 Knobs: shared/global bus (Master Vol, Master FX Filter/Delay/Reverb/Chorus,
 *              Evolve Energy/Drift, Focused Track Swing).
 *   - 16 Pads (3 modes cycled via Scene Launch / Mode button):
 *       * JAM (default): Jam pads following Launchpad's active instrument window.
 *       * STEPS: Active Sequence Editor for the focused instrument (tap = toggle step;
 *                hold step pad + press key = set exact step pitch & keep active).
 *       * GLOBAL: Shared perform/transport actions + focused preset/pattern/mute/solo.
 *   - Transport / Nav buttons: Play, Record Arm, Track ◀▶, Mode cycle, Mute.
 */
import {
  DAW_BUTTONS,
  PADS_TOP,
  PADS_BOTTOM,
  PALETTE,
  buttonLedMessage,
  dawModeMessage,
  padLedMessage,
  padModeMessage,
  parseLaunchkeyDawMessage,
  parseLaunchkeyMidiMessage,
  pickLaunchkeyPorts,
  potModeMessage,
} from "./launchkey-mini-mk3.js";
import { COMMANDS } from "./launch-control-xl.js";
import { dispatchCommand } from "../input/input-bindings.js";
import { Events } from "../global/events.js";
import { NOTE_NAMES } from "../global/scales.js";
import { recordValueChange } from "../global/undo-recorder.js";
import { markUserGesture } from "../global/user-gesture.js";

const hasRAF = typeof requestAnimationFrame === "function";
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const FLASH_MS = 110;

export const LK_MODES = Object.freeze({
  JAM: "jam",
  SLICES: "slices",
  STEPS: "steps",
  GLOBAL: "global",
});

const MODE_ORDER = [LK_MODES.JAM, LK_MODES.SLICES, LK_MODES.STEPS, LK_MODES.GLOBAL];
const STANDARD_MODE_ORDER = [LK_MODES.JAM, LK_MODES.STEPS, LK_MODES.GLOBAL];

export const LK_KNOBS = Object.freeze([
  { id: "masterVol", label: "Master" },
  { id: "filterSweep", label: "Filter" },
  { id: "delayMix", label: "Delay" },
  { id: "reverbWet", label: "Reverb" },
  { id: "chorusWet", label: "Chorus" },
  { id: "evolveEnergy", label: "Energy" },
  { id: "evolveDrift", label: "Drift" },
  { id: "focusedSwing", label: "Swing" },
]);

const GLOBAL_TOP_PADS = Object.freeze([
  { id: "play", label: "Play", led: (s) => (s.playing ? PALETTE.GREEN : PALETTE.GREEN_DIM), color: "#22c55e" },
  { id: "rec", label: "Rec", led: (s) => (s.recordArmed ? PALETTE.RED : PALETTE.RED_DIM), color: "#ef4444" },
  { id: "snap", label: "Snap", led: (s) => (s.scaleSnap ? PALETTE.CYAN : PALETTE.OFF), color: "#06b6d4" },
  { id: "view", label: "View", led: () => PALETTE.BLUE, color: "#3b82f6" },
  { id: "evolve", label: "Evolve", led: () => PALETTE.PURPLE, color: "#a855f7" },
  { id: "mutate", label: "Mutate", led: () => PALETTE.ORANGE, color: "#f97316" },
  { id: "randPat", label: "RandPat", led: () => PALETTE.YELLOW, color: "#eab308" },
  { id: "undoSound", label: "UndoSnd", led: (s) => (s.focused?.canUndoSound ? PALETTE.WHITE : PALETTE.OFF), color: "#e2e8f0" },
]);

const GLOBAL_BOTTOM_PADS = Object.freeze([
  { id: "prevPreset", label: "◀ Prs", led: () => PALETTE.CYAN, color: "#38bdf8" },
  { id: "nextPreset", label: "Prs ▶", led: () => PALETTE.CYAN, color: "#38bdf8" },
  { id: "patA", label: "Pat A", pat: "A", led: (s) => (s.playingPat === "A" ? PALETTE.GREEN : PALETTE.GREEN_DIM), color: "#22c55e" },
  { id: "patB", label: "Pat B", pat: "B", led: (s) => (s.playingPat === "B" ? PALETTE.GREEN : PALETTE.GREEN_DIM), color: "#22c55e" },
  { id: "patC", label: "Pat C", pat: "C", led: (s) => (s.playingPat === "C" ? PALETTE.GREEN : PALETTE.GREEN_DIM), color: "#22c55e" },
  { id: "patD", label: "Pat D", pat: "D", led: (s) => (s.playingPat === "D" ? PALETTE.GREEN : PALETTE.GREEN_DIM), color: "#22c55e" },
  { id: "mute", label: "Mute", led: (s) => (s.focused?.muted ? PALETTE.RED : PALETTE.RED_DIM), color: "#ef4444" },
  { id: "solo", label: "Solo", led: (s) => (s.focused?.soloed ? PALETTE.YELLOW : PALETTE.ORANGE), color: "#eab308" },
]);

const CONTROLLER_EVENTS = [
  Events.INSTRUMENT_FOCUS_CHANGE,
  Events.CONTROLS_CHANGE,
  Events.TRANSPORT_PLAY,
  Events.TRANSPORT_STOP,
  Events.TRANSPORT_CHANGE,
  Events.SOLO_CHANGE,
  Events.LAUNCHPAD_STATE,
  Events.STEP_CHANGE,
  Events.STEP_ACTIVE,
  Events.PATTERN_CHANGE,
  Events.PATTERN_LAUNCHED,
  Events.EVOLVE_CHANGE,
];

/** Format a MIDI note number (`0..127`) concisely (e.g. `C3`, `F#2`). */
export function midiToNoteLabel(midi) {
  if (!Number.isFinite(midi)) return "";
  const m = Math.max(0, Math.min(127, Math.round(midi)));
  return `${NOTE_NAMES[m % 12] ?? "C"}${Math.floor(m / 12) - 1}`;
}

export class LaunchkeyController {
  constructor(target = document) {
    this._target = target;
    this._access = null;
    this._midiIn = null;
    this._dawIn = null;
    this._dawOut = null;
    this._started = false;
    this._mode = LK_MODES.JAM;
    this._recordArmed = false;
    this._scaleSnap = true;
    this._octaveOffset = 0;
    this._lastNote = null;
    this._heldSteps = new Set();
    this._heldStepEdited = new Set();
    this._latchedStep = null;
    this._flashUntil = new Map();
    this._flashSlice = -1;
    this._flashSliceUntil = 0;
    this._flashTimer = null;
    this._frame = null;
    this._lastLeds = new Map();

    this._instruments = () => [];
    this._transport = () => null;
    this._conductor = () => null;
    this._getFocused = () => null;
    this._getWindow = () => ({ offset: 0, size: 4, tracks: null });
    this._onCycleView = null;

    this._onAnyChange = () => this.requestRefresh();
    this._onFocusChange = () => {
      this._latchedStep = null;
      this._heldSteps.clear();
      this._heldStepEdited.clear();
      if (this._mode === LK_MODES.SLICES && !(this._focusedCtrl()?.sliceCount > 0)) {
        this._mode = LK_MODES.JAM;
        this._lastLeds.clear();
      }
      this._emitState();
      this.requestRefresh();
    };
    this._onTrigger = (e) => {
      this._flashTrack(e.target);
      const focused = this._focusedCtrl();
      if (
        this._mode === LK_MODES.SLICES &&
        e.target === focused &&
        focused?.sliceCount > 0 &&
        Number.isFinite(e.detail?.note?.notes?.[0])
      ) {
        const slice = focused._instrument?.midiToSlice?.(e.detail.note.notes[0]);
        if (Number.isFinite(slice)) this._triggerSliceFlash(slice);
      }
    };
    this._onStateChange = () => this._bindPorts();
    this._onMidiMessage = (ev) => this._handleMidiPortMessage(ev.data);
    this._onDawMessage = (ev) => this._handleDawPortMessage(ev.data);
  }

  /** Connect app providers (instruments, transport, evolve conductor, focus, Launchpad window, view cycler). */
  setContext({ instruments, transport, conductor, getFocused, getWindow, onCycleView } = {}) {
    if (instruments) this._instruments = instruments;
    if (transport) this._transport = typeof transport === "function" ? transport : () => transport;
    if (conductor) this._conductor = typeof conductor === "function" ? conductor : () => conductor;
    if (getFocused) this._getFocused = getFocused;
    if (getWindow) this._getWindow = getWindow;
    if (onCycleView) this._onCycleView = onCycleView;
    this.requestRefresh();
  }

  get mode() {
    return this._mode;
  }

  setPadMode(mode) {
    if (!MODE_ORDER.includes(mode) || mode === this._mode) return this._mode;
    this._mode = mode;
    this._heldSteps.clear();
    this._heldStepEdited.clear();
    this._latchedStep = null;
    this._lastLeds.clear();
    this._emitState();
    this.requestRefresh();
    return this._mode;
  }

  cyclePadMode() {
    const order = this._focusedCtrl()?.sliceCount > 0 ? MODE_ORDER : STANDARD_MODE_ORDER;
    const idx = order.indexOf(this._mode);
    return this.setPadMode(order[(idx + 1) % order.length]);
  }

  get recordArmed() {
    return this._recordArmed;
  }

  setRecordArmed(on) {
    const next = !!on;
    if (this._recordArmed === next) return;
    this._recordArmed = next;
    this._emitState();
    this.requestRefresh();
  }

  toggleRecordArm() {
    this.setRecordArmed(!this._recordArmed);
    return this._recordArmed;
  }

  get scaleSnap() {
    return this._scaleSnap;
  }

  setScaleSnap(on) {
    const next = !!on;
    if (this._scaleSnap === next) return;
    this._scaleSnap = next;
    this._emitState();
    this.requestRefresh();
  }

  toggleScaleSnap() {
    this.setScaleSnap(!this._scaleSnap);
    return this._scaleSnap;
  }

  get octaveOffset() {
    return this._octaveOffset;
  }

  get baseMidi() {
    return 48 + this._octaveOffset * 12;
  }

  shiftOctave(delta) {
    const next = Math.max(-2, Math.min(2, this._octaveOffset + (Number(delta) || 0)));
    if (next === this._octaveOffset) return this._octaveOffset;
    this._octaveOffset = next;
    this._emitState();
    return this._octaveOffset;
  }

  get connected() {
    return !!(this._midiIn || this._dawIn || this._dawOut);
  }

  _focusedCtrl() {
    return this._getFocused?.() ?? this._instruments().find((c) => c?.focused) ?? this._instruments()[0] ?? null;
  }

  _windowInfo() {
    const all = this._instruments().filter(Boolean);
    const w = this._getWindow?.() ?? {};
    const wTracks = Array.isArray(w.tracks) ? w.tracks.filter(Boolean) : all;
    const rawOff = Math.max(0, Number(w.offset) || 0);
    const size = Math.max(1, Number(w.size) || 4);
    const winSlice = wTracks.slice(rawOff, rawOff + size);
    const winSet = new Set(winSlice);

    // Keep pads 1–16 pinned to instruments 1–16 until we have >16 instruments
    // AND focus or the Launchpad window moves past the 16th instrument.
    let offset = 0;
    if (all.length > 16) {
      const focused = this._focusedCtrl();
      const focusIdx = focused ? all.indexOf(focused) : -1;
      const lastWinTrack = winSlice.at(-1) ?? null;
      const winEndIdx = lastWinTrack ? all.indexOf(lastWinTrack) : rawOff + size - 1;
      const reachIdx = Math.max(focusIdx, winEndIdx);
      if (reachIdx >= 16) {
        offset = Math.min(all.length - 16, reachIdx - 15);
      }
    }
    return { all, offset, size, winSet };
  }

  _flashTrack(target) {
    const all = this._instruments();
    if (!target || !all.includes(target)) return;
    this._flashUntil.set(target, now() + FLASH_MS);
    this.requestRefresh();
    clearTimeout(this._flashTimer);
    this._flashTimer = setTimeout(() => this.requestRefresh(), FLASH_MS + 10);
  }

  _triggerSliceFlash(sliceIdx) {
    this._flashSlice = sliceIdx | 0;
    this._flashSliceUntil = now() + FLASH_MS;
    this.requestRefresh();
    clearTimeout(this._flashTimer);
    this._flashTimer = setTimeout(() => this.requestRefresh(), FLASH_MS + 10);
  }

  _readKnobState() {
    const transport = this._transport();
    const fxUnit = transport?._fxUnit ?? null;
    const reg = fxUnit?._learnRegistry ?? {};
    const conductor = this._conductor();
    const focused = this._focusedCtrl();

    const clamp01 = (n, def = 0) => Math.max(0, Math.min(1, Number.isFinite(Number(n)) ? Number(n) : def));
    const pct = (v) => `${Math.round(v * 100)}%`;

    const masterVal = clamp01(transport?.masterVolume, 0.8);
    const filterRaw = Math.max(-1, Math.min(1, Number(reg.filterSweep?.value) || 0));
    const filterNorm = (filterRaw + 1) / 2;
    const delayVal = clamp01(reg.delayMix?.value, 0);
    const revVal = clamp01(reg.reverbWet?.value, 0);
    const chorusVal = clamp01(reg.chorusWet?.value, 0);
    const energyVal = clamp01(conductor?.energy, 0.5);
    const driftVal = clamp01(conductor?.drift, 0);
    const swingNum = Math.max(
      0,
      Math.min(75, Number(focused?._seqPanel?.seq?.patternParams?.swing ?? focused?._seqPanel?.swingKnob?.value ?? 0) || 0),
    );

    const vals = [
      { value: masterVal, display: pct(masterVal) },
      { value: filterNorm, display: Math.abs(filterRaw) < 0.02 ? "Off" : `${filterRaw > 0 ? "+" : ""}${Math.round(filterRaw * 100)}%` },
      { value: delayVal, display: pct(delayVal) },
      { value: revVal, display: pct(revVal) },
      { value: chorusVal, display: pct(chorusVal) },
      { value: energyVal, display: pct(energyVal) },
      { value: driftVal, display: pct(driftVal) },
      { value: swingNum / 75, display: `${Math.round(swingNum)}%` },
    ];
    return LK_KNOBS.map((k, i) => ({ ...k, index: i, ...vals[i] }));
  }

  _buildPadStates(focused, playing, win) {
    const pads = [];
    if (this._mode === LK_MODES.JAM) {
      for (let i = 0; i < 16; i++) {
        const ctrl = win.all[win.offset + i] ?? null;
        const row = i < 8 ? 0 : 1;
        const col = i % 8;
        const flashing = ctrl ? (this._flashUntil.get(ctrl) ?? 0) > now() : false;
        pads.push({
          index: i,
          row,
          col,
          kind: "jam",
          label: ctrl ? ctrl.trackTitle : `${win.offset + i + 1}`,
          sublabel: ctrl ? (ctrl.muted ? "MUTE" : ctrl.soloed ? "SOLO" : ctrl === focused ? "FOCUS" : "") : "",
          color: ctrl?.color ?? null,
          active: !!ctrl && !ctrl.muted,
          focused: !!ctrl && ctrl === focused,
          muted: !!ctrl?.muted,
          soloed: !!ctrl?.soloed,
          playing: flashing,
          held: false,
          latched: false,
          inWindow: !!ctrl && win.winSet.has(ctrl),
          empty: !ctrl,
        });
      }
      return pads;
    }

    if (this._mode === LK_MODES.SLICES) {
      const sliceCount = focused?.sliceCount ?? 0;
      const flashingSlice = this._flashSliceUntil > now() ? this._flashSlice : -1;
      for (let i = 0; i < 16; i++) {
        const row = i < 8 ? 0 : 1;
        const col = i % 8;
        const available = sliceCount > 0 && i < sliceCount;
        pads.push({
          index: i,
          row,
          col,
          kind: "slice",
          label: `S${i + 1}`,
          sublabel: available ? midiToNoteLabel(48 + i) : "",
          color: focused?.color ?? "#4f8",
          active: available,
          focused: available && i % Math.max(1, Math.floor(sliceCount / 4)) === 0,
          muted: false,
          soloed: false,
          playing: available && flashingSlice === i,
          held: false,
          latched: false,
          inWindow: false,
          empty: !available,
        });
      }
      return pads;
    }

    if (this._mode === LK_MODES.STEPS) {
      const seq = focused?.sequencer ?? null;
      const steps = seq?.steps ?? [];
      const caps = seq?.capabilities ?? {};
      const playhead = seq?.activeStep ?? -1;
      for (let i = 0; i < 16; i++) {
        const step = steps[i] ?? null;
        const row = i < 8 ? 0 : 1;
        const col = i % 8;
        const active = !!step?.active;
        const held = this._heldSteps.has(i);
        const latched = this._latchedStep === i;
        const noteLbl = step && (caps.notes || Number.isFinite(step.note)) && active
          ? (seq?.noteOptions?.find(([, m]) => m === step.note)?.[0] ?? midiToNoteLabel(step.note))
          : "";
        pads.push({
          index: i,
          row,
          col,
          kind: "step",
          label: String(i + 1),
          sublabel: noteLbl,
          color: focused?.color ?? "#6366f1",
          active,
          focused: false,
          muted: false,
          soloed: false,
          playing: playhead === i,
          held,
          latched,
          inWindow: false,
          empty: !seq,
        });
      }
      return pads;
    }

    // GLOBAL perform mode
    const ctx = {
      playing,
      recordArmed: this._recordArmed,
      scaleSnap: this._scaleSnap,
      focused,
      playingPat: focused?.playingPattern ?? focused?.editedPattern ?? null,
    };
    const allDesc = [...GLOBAL_TOP_PADS, ...GLOBAL_BOTTOM_PADS];
    allDesc.forEach((d, i) => {
      const row = i < 8 ? 0 : 1;
      const col = i % 8;
      let active = false;
      if (d.id === "play") active = ctx.playing;
      else if (d.id === "rec") active = ctx.recordArmed;
      else if (d.id === "snap") active = ctx.scaleSnap;
      else if (d.id === "undoSound") active = !!focused?.canUndoSound;
      else if (d.pat) active = ctx.playingPat === d.pat;
      else if (d.id === "mute") active = !!focused?.muted;
      else if (d.id === "solo") active = !!focused?.soloed;
      else active = true;

      pads.push({
        index: i,
        row,
        col,
        kind: "global",
        action: d.id,
        label: d.label,
        sublabel: d.pat && focused?.patternHasSteps?.(d.pat) ? "•" : "",
        color: d.color,
        active,
        focused: false,
        muted: false,
        soloed: false,
        playing: false,
        held: false,
        latched: false,
        inWindow: false,
        empty: false,
      });
    });
    return pads;
  }

  get state() {
    const focused = this._focusedCtrl();
    const playing = !!this._transport()?.playing;
    const win = this._windowInfo();
    return {
      connected: this.connected,
      midiInName: this._midiIn?.name ?? null,
      dawInName: this._dawIn?.name ?? null,
      dawOutName: this._dawOut?.name ?? null,
      mode: this._mode,
      playing,
      recordArmed: this._recordArmed,
      scaleSnap: this._scaleSnap,
      octaveOffset: this._octaveOffset,
      baseMidi: this.baseMidi,
      windowOffset: win.offset,
      windowSize: win.size,
      trackCount: win.all.length,
      focusedTitle: focused?.trackTitle ?? null,
      focusedColor: focused?.color ?? null,
      focusedMuted: !!focused?.muted,
      focusedSoloed: !!focused?.soloed,
      focusedHasSeq: !!focused?.sequencer,
      focusedSliceCount: focused?.sliceCount ?? 0,
      heldSteps: [...this._heldSteps],
      latchedStep: this._latchedStep,
      lastNote: this._lastNote,
      knobs: this._readKnobState(),
      pads: this._buildPadStates(focused, playing, win),
    };
  }

  start() {
    if (this._started) return;
    this._started = true;
    for (const ev of CONTROLLER_EVENTS) {
      if (ev === Events.INSTRUMENT_FOCUS_CHANGE) this._target.addEventListener(ev, this._onFocusChange);
      else this._target.addEventListener(ev, this._onAnyChange);
    }
    this._target.addEventListener(Events.TRIGGER, this._onTrigger);
    if (this._access) this._bindPorts();
    this.requestRefresh();
  }

  stop() {
    if (!this._started) return;
    this._started = false;
    for (const ev of CONTROLLER_EVENTS) {
      if (ev === Events.INSTRUMENT_FOCUS_CHANGE) this._target.removeEventListener(ev, this._onFocusChange);
      else this._target.removeEventListener(ev, this._onAnyChange);
    }
    this._target.removeEventListener(Events.TRIGGER, this._onTrigger);
    clearTimeout(this._flashTimer);
    if (this._frame != null && hasRAF) cancelAnimationFrame(this._frame);
    this._frame = null;
    if (this._dawOut) {
      try {
        this._dawOut.send(dawModeMessage(false));
      } catch {}
    }
    this._unbindPorts();
  }

  /** Adopt the page's shared MIDIAccess instance without calling requestMIDIAccess(). */
  adoptAccess(access) {
    if (this._access && this._access !== access) {
      this._access.removeEventListener?.("statechange", this._onStateChange);
    }
    this._access = access;
    access?.addEventListener?.("statechange", this._onStateChange);
    if (this._started) this._bindPorts();
  }

  _bindPorts() {
    this._unbindPorts();
    if (!this._access) return;
    const inputs = this._access.inputs ? [...this._access.inputs.values()] : [];
    const outputs = this._access.outputs ? [...this._access.outputs.values()] : [];
    const { midiIn, dawIn, dawOut } = pickLaunchkeyPorts(inputs, outputs);

    this._midiIn = midiIn;
    this._dawIn = dawIn && dawIn !== midiIn ? dawIn : null;
    this._dawOut = dawOut;

    if (this._midiIn) this._attachPort(this._midiIn, this._onMidiMessage);
    if (this._dawIn) this._attachPort(this._dawIn, this._onDawMessage);

    if (this._dawOut) {
      this._dawOut.open?.()?.catch?.(() => {});
      this._dawOut.send(dawModeMessage(true));
      this._dawOut.send(padModeMessage(0x02));
      this._dawOut.send(potModeMessage(0x02));
    }

    this._lastLeds.clear();
    this._emitState();
    this.requestRefresh();
  }

  _attachPort(port, handler) {
    port.open?.()?.catch?.(() => {});
    if (typeof port.addEventListener === "function") port.addEventListener("midimessage", handler);
    else port.onmidimessage = handler;
  }

  _detachPort(port, handler) {
    if (!port) return;
    if (typeof port.removeEventListener === "function") port.removeEventListener("midimessage", handler);
    if (port.onmidimessage === handler) port.onmidimessage = null;
  }

  _unbindPorts() {
    this._detachPort(this._midiIn, this._onMidiMessage);
    this._detachPort(this._dawIn, this._onDawMessage);
    this._midiIn = null;
    this._dawIn = null;
    this._dawOut = null;
    this._lastLeds.clear();
  }

  // ---- Interactive API (shared by hardware MIDI + on-screen <wam-launchkey-map>) ----

  pressPad(row, col) {
    const r = row | 0;
    const c = col | 0;
    const idx = r * 8 + c;
    if (idx < 0 || idx >= 16) return;

    if (this._mode === LK_MODES.STEPS) {
      this._heldSteps.add(idx);
      this._emitState();
      this.requestRefresh();
      return;
    }

    if (this._mode === LK_MODES.SLICES) {
      const focused = this._focusedCtrl();
      const sliceCount = focused?.sliceCount ?? 0;
      if (sliceCount > 0 && idx < sliceCount && typeof focused.triggerSlice === "function") {
        focused.triggerSlice(idx, 0.92);
        this._triggerSliceFlash(idx);
        if (this._recordArmed) {
          const playingStep = focused.sequencer?.activeStep ?? -1;
          if (playingStep >= 0) {
            const note = typeof focused.sliceToMidi === "function" ? focused.sliceToMidi(idx) : 48 + idx;
            this._writeNoteSteps(focused, [playingStep], note, 0.92);
          }
        }
      }
      this._emitState();
      this.requestRefresh();
      return;
    }

    if (this._mode === LK_MODES.JAM) {
      const win = this._windowInfo();
      const ctrl = win.all[win.offset + idx];
      if (ctrl) this._focusAndJam(ctrl, { keepCollapsed: true });
      this._emitState();
      this.requestRefresh();
      return;
    }

    this._runGlobalPad(r, c);
  }

  releasePad(row, col) {
    const r = row | 0;
    const c = col | 0;
    const idx = r * 8 + c;
    if (idx < 0 || idx >= 16) return;

    if (this._mode === LK_MODES.STEPS) {
      const wasHeld = this._heldSteps.delete(idx);
      const wasEdited = this._heldStepEdited.delete(idx);
      if (wasHeld && !wasEdited) {
        this._focusedCtrl()?.sequencer?.toggleStep?.(idx);
      }
      this._emitState();
      this.requestRefresh();
    }
  }

  toggleLatchStep(stepIdx) {
    if (this._mode !== LK_MODES.STEPS) return null;
    const idx = stepIdx | 0;
    if (idx < 0 || idx >= 16) return null;
    this._latchedStep = this._latchedStep === idx ? null : idx;
    this._emitState();
    this.requestRefresh();
    return this._latchedStep;
  }

  clearLatchedStep() {
    if (this._latchedStep == null) return;
    this._latchedStep = null;
    this._emitState();
    this.requestRefresh();
  }

  setKnob(index, v) {
    this._applyGlobalKnob(index, v);
  }

  pressKey(midi, velocity = 0.85) {
    this._handleNoteInput(midi, velocity);
  }

  pressButton(id) {
    this._handleHardwareButton(id);
  }

  // ---- Incoming MIDI Parsers ----

  _handleMidiPortMessage(data) {
    const msg = parseLaunchkeyMidiMessage(data);
    if (!msg) {
      // Only forward non-note CC messages when DAW & MIDI share a single port;
      // never pass Note On/Off from the keyboard port into the DAW pad parser.
      if (!this._dawIn && data && (data[0] & 0xf0) === 0xb0) this._handleDawPortMessage(data);
      return;
    }
    if (msg.kind === "key" && msg.pressed) {
      this._handleNoteInput(msg.note, msg.velocity);
      return;
    }
    if (msg.kind === "drumPad") {
      const row = Math.floor(msg.index / 8);
      const col = msg.index % 8;
      if (msg.pressed) this.pressPad(row, col);
      else this.releasePad(row, col);
      return;
    }
    if (msg.kind === "knob") {
      this._applyGlobalKnob(msg.index, msg.value);
    }
  }

  _handleDawPortMessage(data) {
    const msg = parseLaunchkeyDawMessage(data);
    if (!msg) return;
    if (msg.kind === "pad") {
      if (msg.pressed) this.pressPad(msg.row, msg.col);
      else this.releasePad(msg.row, msg.col);
      return;
    }
    if (msg.kind === "knob") {
      this._applyGlobalKnob(msg.index, msg.value);
      return;
    }
    if (msg.kind === "button" && msg.pressed) {
      this._handleHardwareButton(msg.id);
    }
  }

  _writeNoteSteps(focused, stepIndices, note, velocity) {
    const hasAccent = !!focused.sequencer?.capabilities?.accent;
    const patch = {
      active: true,
      note,
      ...(hasAccent ? { accent: velocity >= 0.9 } : {}),
    };
    for (const stepIdx of stepIndices) {
      if (typeof focused.updateStep === "function") focused.updateStep(stepIdx, patch);
      else focused.sequencer?.updateStep?.(stepIdx, patch);
    }
  }

  _resolveNote(ctrl, rawNote) {
    let targetMidi = Number(rawNote);
    if (!Number.isFinite(targetMidi)) targetMidi = 60;
    if (ctrl?.sliceCount > 0 && typeof ctrl.resolveSliceMidi === "function") {
      return ctrl.resolveSliceMidi(targetMidi);
    }
    const opts = ctrl?.sequencer?.noteOptions ?? [];
    if (this._scaleSnap && opts.length > 0) {
      const midis = opts.map(([, m]) => m);
      targetMidi = midis.reduce((a, b) => (Math.abs(b - targetMidi) < Math.abs(a - targetMidi) ? b : a), midis[0]);
    }
    return targetMidi;
  }

  _auditionPitchedStep(ctrl, midi, velocity) {
    if (this._transport()?.playing) return;
    if (typeof ctrl?._instrument?.triggerSequenceStep === "function") {
      ctrl.playNote?.(midi, { velocity, snapToScale: false });
    }
  }

  /**
   * 25-key input strictly changes notes in a sequencer or tracker:
   *   1) Held/latched step pad in STEPS mode -> sets that step's pitch.
   *   2) Rec Armed while playing -> live-records pitch into the playing step.
   *   3) Visible <wam-tracker> -> sets pitch at the Tracker cursor / playing step.
   * Never fires transport commands, LCXL buttons, or stray jams when idle.
   */
  _handleNoteInput(rawNote, velocity = 0.85) {
    const focused = this._focusedCtrl();
    const playedNote = this._resolveNote(focused, rawNote);
    this._lastNote = playedNote;

    let consumedByStepHold = false;
    if (focused && this._mode === LK_MODES.STEPS && (this._heldSteps.size > 0 || this._latchedStep != null)) {
      const targets = this._heldSteps.size > 0 ? [...this._heldSteps] : [this._latchedStep];
      this._writeNoteSteps(focused, targets, playedNote, velocity);
      for (const stepIdx of targets) {
        if (this._heldSteps.has(stepIdx)) this._heldStepEdited.add(stepIdx);
      }
      this._auditionPitchedStep(focused, playedNote, velocity);
      consumedByStepHold = true;
    }

    let recordedLiveStep = false;
    if (focused && !consumedByStepHold && this._recordArmed) {
      const playingStep = focused.sequencer?.activeStep ?? -1;
      if (playingStep >= 0) {
        this._writeNoteSteps(focused, [playingStep], playedNote, velocity);
        recordedLiveStep = true;
      }
    }

    if (focused?.sliceCount > 0 && this._mode === LK_MODES.SLICES && !consumedByStepHold && typeof focused.triggerSlice === "function") {
      const sliceIdx = focused._instrument?.midiToSlice?.(playedNote) ?? 0;
      focused.triggerSlice(sliceIdx, velocity);
      this._triggerSliceFlash(sliceIdx);
    }

    this._target.dispatchEvent(
      new CustomEvent(Events.MIDI_NOTE, {
        detail: {
          note: playedNote,
          rawNote,
          velocity,
          pressed: true,
          controls: focused,
          recordArmed: this._recordArmed,
          scaleSnap: this._scaleSnap,
          consumedByStepHold,
          recordedLiveStep,
        },
      }),
    );
    this._emitState();
    this.requestRefresh();
  }

  _focusAndJam(ctrl, { keepCollapsed = true } = {}) {
    if (!ctrl) return;
    ctrl.dispatchEvent(new CustomEvent(Events.INSTRUMENT_FOCUS, { bubbles: true, detail: { controls: ctrl, keepCollapsed } }));
    ctrl.jam?.();
    this._flashTrack(ctrl);
  }

  _runGlobalPad(row, col) {
    const focused = this._focusedCtrl();
    const conductor = this._conductor();
    const desc = row === 0 ? GLOBAL_TOP_PADS[col] : GLOBAL_BOTTOM_PADS[col];
    if (!desc) return;

    switch (desc.id) {
      case "play":
        dispatchCommand(COMMANDS.PLAY_STOP, {}, this._target);
        break;
      case "rec":
        this.toggleRecordArm();
        return;
      case "snap":
        this.toggleScaleSnap();
        return;
      case "view":
        this._onCycleView?.();
        break;
      case "evolve":
        focused?.evolveNow?.(conductor?.energy ?? 0.5);
        break;
      case "mutate":
        focused?.mutate?.();
        break;
      case "randPat":
        focused?.randomizePattern?.();
        break;
      case "undoSound":
        focused?.undoSound?.();
        break;
      case "prevPreset":
        focused?.stepPreset?.(-1);
        break;
      case "nextPreset":
        focused?.stepPreset?.(1);
        break;
      case "patA":
      case "patB":
      case "patC":
      case "patD":
        focused?.launchPattern?.(desc.pat);
        break;
      case "mute":
        focused?.toggleMute?.();
        break;
      case "solo":
        focused?.toggleSolo?.();
        break;
    }
    this._emitState();
    this.requestRefresh();
  }

  _handleHardwareButton(id) {
    const focused = this._focusedCtrl();
    switch (id) {
      case "play":
        dispatchCommand(COMMANDS.PLAY_STOP, {}, this._target);
        break;
      case "record":
        this.toggleRecordArm();
        return;
      case "trackPrev":
        dispatchCommand(COMMANDS.PREV_INSTRUMENT, {}, this._target);
        break;
      case "trackNext":
        dispatchCommand(COMMANDS.NEXT_INSTRUMENT, {}, this._target);
        break;
      case "sceneLaunch":
        this.cyclePadMode();
        return;
      case "stopSoloMute":
        focused?.toggleMute?.();
        break;
    }
    this._emitState();
    this.requestRefresh();
  }

  _setFxKnob(fxUnit, param, value) {
    const el = fxUnit?._learnRegistry?.[param];
    if (!el) return;
    markUserGesture(el); // Launchkey knob: a person is turning it (so the value HUD / undo see it)
    el.value = value;
    el.dispatchEvent(new CustomEvent(Events.KNOB_INPUT, { bubbles: true, detail: { param, value } }));
  }

  /**
   * Map knobs 1–8 to global Master, Master FX, Evolve, and focused Track Swing.
   * Master / Energy / Drift / Swing aren't <wam-knob> elements, so they report to the value HUD + undo history
   * themselves (the FX knobs are covered by the generic knob-input recorder).
   */
  _applyGlobalKnob(index, v) {
    const val = Math.max(0, Math.min(1, Number(v) || 0));
    const transport = this._transport();
    const fxUnit = transport?._fxUnit ?? null;
    const conductor = this._conductor();
    const focused = this._focusedCtrl();
    const tracked = index === 0 || index >= 5;
    const before = tracked ? this._readKnobState()[index]?.value : null;

    switch (index) {
      case 0:
        transport?.setMasterVolume?.(Math.round(val * 100) / 100);
        break;
      case 1:
        this._setFxKnob(fxUnit, "filterSweep", Math.round((val * 2 - 1) * 100) / 100);
        break;
      case 2:
        this._setFxKnob(fxUnit, "delayMix", Math.round(val * 100) / 100);
        break;
      case 3:
        this._setFxKnob(fxUnit, "reverbWet", Math.round(val * 100) / 100);
        break;
      case 4:
        this._setFxKnob(fxUnit, "chorusWet", Math.round(val * 100) / 100);
        break;
      case 5:
        if (conductor) conductor.energy = val;
        break;
      case 6:
        if (conductor) conductor.drift = val;
        break;
      case 7:
        if (focused?._seqPanel?.seq) {
          const swing = Math.round(val * 75);
          focused._seqPanel.seq.setPatternParams({ swing });
          if (focused._seqPanel.swingKnob) focused._seqPanel.swingKnob.value = swing;
          focused._emitChange?.();
        }
        break;
    }
    if (tracked && before != null) {
      const after = this._readKnobState()[index]?.value;
      const title = index === 7 ? (focused?.trackTitle ?? null) : null;
      const base = LK_KNOBS[index].label;
      recordValueChange({
        key: `launchkey-knob:${index}${index === 7 ? `:${title}` : ""}`,
        label: title ? `${title} · ${base}` : `${base}`,
        before,
        after,
        format: (n) => (index === 7 ? `${Math.round(n * 75)}%` : `${Math.round(n * 100)}%`),
        apply: (n) => this._applyGlobalKnob(index, n),
      });
    }
    this.requestRefresh();
  }

  requestRefresh() {
    if (this._frame != null) return;
    const raf = hasRAF ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
    this._frame = raf(() => {
      this._frame = null;
      this.refresh();
    });
  }

  _padLedPaletteColors(focused, playing, win) {
    if (this._mode === LK_MODES.JAM) {
      return Array.from({ length: 16 }, (_, i) => {
        const ctrl = win.all[win.offset + i];
        if (!ctrl) return PALETTE.OFF;
        if (ctrl.muted) return PALETTE.RED_DIM;
        if ((this._flashUntil.get(ctrl) ?? 0) > now()) return PALETTE.WHITE;
        if (ctrl === focused) return PALETTE.CYAN;
        return win.winSet.has(ctrl) ? PALETTE.GREEN : PALETTE.GREEN_DIM;
      });
    }

    if (this._mode === LK_MODES.SLICES) {
      const sliceCount = focused?.sliceCount ?? 0;
      const flashingSlice = this._flashSliceUntil > now() ? this._flashSlice : -1;
      const beatStride = Math.max(1, Math.floor(sliceCount / 4));
      return Array.from({ length: 16 }, (_, i) => {
        if (!sliceCount || i >= sliceCount) return PALETTE.OFF;
        if (flashingSlice === i) return PALETTE.WHITE;
        return i % beatStride === 0 ? PALETTE.CYAN : PALETTE.GREEN;
      });
    }

    if (this._mode === LK_MODES.STEPS) {
      const seq = focused?.sequencer ?? null;
      const steps = seq?.steps ?? [];
      const playhead = seq?.activeStep ?? -1;
      return Array.from({ length: 16 }, (_, i) => {
        if (this._heldSteps.has(i) || this._latchedStep === i) return PALETTE.WHITE;
        if (playhead === i) return steps[i]?.active ? PALETTE.YELLOW : PALETTE.ORANGE;
        if (steps[i]?.active) return PALETTE.CYAN;
        return seq ? PALETTE.BLUE : PALETTE.OFF;
      });
    }

    const ctx = {
      playing,
      recordArmed: this._recordArmed,
      scaleSnap: this._scaleSnap,
      focused,
      playingPat: focused?.playingPattern ?? focused?.editedPattern ?? null,
    };
    return [...GLOBAL_TOP_PADS, ...GLOBAL_BOTTOM_PADS].map((d) => d.led(ctx));
  }

  refresh() {
    this._emitState();
    if (!this._dawOut) return;

    const focused = this._focusedCtrl();
    const playing = !!this._transport()?.playing;
    const win = this._windowInfo();
    const colors = this._padLedPaletteColors(focused, playing, win);
    const notes = [...PADS_TOP, ...PADS_BOTTOM];

    for (let i = 0; i < 16; i++) {
      const note = notes[i];
      const color = colors[i];
      if (this._lastLeds.get(note) === color) continue;
      this._lastLeds.set(note, color);
      this._dawOut.send(padLedMessage(note, color, 0));
    }

    const sceneColor =
      this._mode === LK_MODES.SLICES
        ? PALETTE.PURPLE
        : this._mode === LK_MODES.STEPS
          ? PALETTE.CYAN
          : this._mode === LK_MODES.GLOBAL
            ? PALETTE.ORANGE
            : PALETTE.GREEN;
    const btnPairs = [
      [DAW_BUTTONS.PLAY, playing ? PALETTE.GREEN : PALETTE.GREEN_DIM],
      [DAW_BUTTONS.RECORD, this._recordArmed ? PALETTE.RED : PALETTE.RED_DIM],
      [DAW_BUTTONS.SCENE_LAUNCH, sceneColor],
    ];
    for (const [cc, color] of btnPairs) {
      const key = `cc:${cc}`;
      if (this._lastLeds.get(key) === color) continue;
      this._lastLeds.set(key, color);
      this._dawOut.send(buttonLedMessage(cc, color, 0));
    }
  }

  _emitState() {
    this._target.dispatchEvent(new CustomEvent(Events.LAUNCHKEY_STATE, { detail: this.state }));
  }
}

export const launchkeyController = new LaunchkeyController();
