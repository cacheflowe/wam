/**
 * LaunchpadSequencer — the playground's instruments on a Launchpad Mini MK3.
 *
 * Two modes (Drums button toggles):
 *
 * STEPS — every instrument's 16-step pattern. The 8×8 grid shows a window of 4
 * instruments, 2 rows each (steps 1–8 upper row, 9–16 lower):
 *   pad          toggle that step on the instrument's step grid (the pattern
 *                its panel is editing)
 *   side, upper  focus the instrument
 *   side, lower  tap = mute / unmute · hold = solo while held (momentary;
 *                holding an already-soloed instrument un-solos it)
 *   ▲ / ▼        scroll one instrument     ◀ / ▶  scroll a page (4)
 *
 * JAM — a 2×2 pad per instrument, 4 × 4 instruments per page: tap to play its
 * jam hit (immediately while stopped, on the next step while playing). Pads
 * flash whenever the instrument plays. ▲ / ▼ scroll one row (4), ◀ / ▶ a page (16).
 *
 * Both modes: Session = play / stop · logo = focused instrument's color.
 * Focusing an instrument anywhere scrolls the window to it. While any
 * instrument is soloed, the silent ones are dimmed.
 *
 * The window/mode is shared with the on-screen <wam-sequencer-overview>
 * (`subscribe()` + `wam-launchpad-state` events), so the screen mirrors the
 * device and works with no Launchpad connected.
 *
 * LED output follows the LCXL reliability rule (docs/RELIABILITY.md): changes
 * are diffed and sent at most once per animation frame as one multi-LED sysex.
 * Uses the app's single MIDIAccess (adoptAccess).
 */
import {
  TOP,
  LOGO,
  SIDE,
  padNumber,
  programmerModeMessage,
  rgbLedsMessage,
  MAX_LEDS_PER_MESSAGE,
  isLaunchpadMiniPort,
  pickLaunchpadPort,
  parseLaunchpadMessage,
  hexToRgb127,
} from "./launchpad-mini-mk3.js";
import { COMMANDS } from "./launch-control-xl.js";
import { dispatchCommand } from "../input/input-bindings.js";

export const MODES = Object.freeze({ STEPS: "steps", JAM: "jam" });

/** STEPS: instruments visible at once (2 rows each). */
export const WINDOW_SIZE = 4;
/** JAM: 2×2 pads per instrument → 4 columns × 4 rows. */
export const JAM_COLS = 4;
export const JAM_PAGE = 16;
/** Hold a mute button this long (ms) to solo instead. */
export const HOLD_MS = 350;
/** How long a jam pad stays bright after its instrument plays (ms). */
const FLASH_MS = 110;
const STEPS_PER_ROW = 8;

const OFF = [0, 0, 0];
const WHITE = [127, 127, 127];
const PLAYHEAD_EMPTY = [26, 26, 26];
const MUTE_ON = [127, 0, 0];
const MUTE_OFF = [8, 8, 8];
const SOLO_ON = [127, 100, 0];
const NAV_ON = [40, 40, 40];
const PLAY = [0, 60, 0];
const JAM_MODE_ON = [127, 50, 0];
const JAM_MODE_OFF = [20, 8, 0];

const LANE_LEVEL = 0.07; // STEPS: inactive step, faint lane in the instrument color
const SILENT_LEVEL = 0.3; // active step / jam pad of a muted (or solo-suppressed) instrument
const JAM_LEVEL = 0.35; // JAM: idle pad

const hasRAF = typeof requestAnimationFrame === "function";
const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export class LaunchpadSequencer {
  constructor(target = document) {
    this._target = target;
    this._instruments = () => [];
    this._mode = MODES.STEPS;
    this._offset = 0; // STEPS window start (instrument index)
    this._jamOffset = 0; // JAM page start (multiple of JAM_COLS)
    this._access = null;
    this._inputs = [];
    this._output = null;
    this._lastSent = new Map(); // led number → "r,g,b"
    this._frame = null;
    this._playheads = new Map(); // step-seq element → playing index
    this._flashUntil = new Map(); // ctrl → timestamp
    this._subFlashUntil = new Map(); // ctrl → { sub, until }
    this._muteHolds = new Map(); // ctrl → { timer, soloedByHold, held }
    this._started = false;

    this._onStepChange = () => this.requestRefresh();
    this._onStepActive = (e) => {
      this._playheads.set(e.target, e.detail?.index ?? -1);
      this.requestRefresh();
    };
    this._onFocusChange = (e) => {
      this._followFocus(e.detail?.controls ?? null);
      this.requestRefresh();
    };
    this._onTrigger = (e) => this._flash(e.target);
    this._onChange = () => this.requestRefresh();
    this._onMidi = (e) => this._handleMessage(e.data);
    this._onStateChange = () => this._selectPorts();
    this._onPageHide = () => this._send(programmerModeMessage(false));
  }

  // ---- Lifecycle ----

  start() {
    if (this._started) return;
    this._started = true;
    const t = this._target;
    t.addEventListener("step-change", this._onStepChange);
    t.addEventListener("step-active", this._onStepActive);
    t.addEventListener("wam-instrument-focus-change", this._onFocusChange);
    t.addEventListener("wam-trigger", this._onTrigger);
    for (const ev of ["controls-change", "pattern-launched", "pattern-change", "solo-change"]) t.addEventListener(ev, this._onChange);
    globalThis.addEventListener?.("pagehide", this._onPageHide);
    this.requestRefresh();
  }

  stop() {
    const t = this._target;
    t.removeEventListener("step-change", this._onStepChange);
    t.removeEventListener("step-active", this._onStepActive);
    t.removeEventListener("wam-instrument-focus-change", this._onFocusChange);
    t.removeEventListener("wam-trigger", this._onTrigger);
    for (const ev of ["controls-change", "pattern-launched", "pattern-change", "solo-change"]) t.removeEventListener(ev, this._onChange);
    globalThis.removeEventListener?.("pagehide", this._onPageHide);
    for (const h of this._muteHolds.values()) clearTimeout(h.timer);
    this._muteHolds.clear();
    this._send(programmerModeMessage(false));
    this._detachInputs();
    this._access?.removeEventListener?.("statechange", this._onStateChange);
    this._access = null;
    this._output = null;
    if (this._frame != null && hasRAF) cancelAnimationFrame(this._frame);
    this._frame = null;
    this._started = false;
  }

  /** Adopt the app's (sysex-enabled) MIDIAccess and auto-select the Launchpad. */
  adoptAccess(access) {
    if (!access || this._access === access) return;
    this._access = access;
    access.addEventListener?.("statechange", this._onStateChange);
    this._selectPorts();
  }

  /** True while a Launchpad Mini MK3 output is selected. */
  get connected() {
    return !!this._output;
  }

  /** Currently bound Launchpad input/output ports. */
  get boundPorts() {
    return { inputs: [...this._inputs], output: this._output };
  }

  /** Re-scan ports on the adopted MIDIAccess. */
  rescanPorts() {
    if (this._access) this._selectPorts();
  }

  // ---- Instruments, mode, window ----

  /** Provide the ordered instrument Controls list (same order as the panels). */
  setInstrumentsProvider(fn) {
    this._instruments = fn ?? (() => []);
    this.requestRefresh();
  }

  /** Instruments that have a step sequencer (loop players / vocoder are skipped), in panel order. */
  get instruments() {
    return this._instruments().filter((c) => c?.sequencer);
  }

  /** Every bound instrument in panel order, including non-sequenced tracks (loop player, vocoder). */
  get allInstruments() {
    return this._instruments().filter(Boolean);
  }

  get mode() {
    return this._mode;
  }

  setMode(mode) {
    if (!Object.values(MODES).includes(mode) || mode === this._mode) return;
    this._mode = mode;
    this.requestRefresh();
  }

  toggleMode() {
    this.setMode(this._mode === MODES.JAM ? MODES.STEPS : MODES.JAM);
  }

  /** First visible instrument in the current mode. */
  get offset() {
    return this._mode === MODES.JAM ? this._clampJam(this._jamOffset) : this._clampSteps(this._offset);
  }

  /** Instruments visible at once in the current mode. */
  get windowSize() {
    return this._mode === MODES.JAM ? JAM_PAGE : WINDOW_SIZE;
  }

  /** Snapshot for UIs: { mode, offset, size, count, connected }. */
  get state() {
    return { mode: this._mode, offset: this.offset, size: this.windowSize, count: this.instruments.length, connected: this.connected };
  }

  setOffset(n) {
    if (this._mode === MODES.JAM) {
      const next = this._clampJam(n);
      if (next === this._jamOffset) return;
      this._jamOffset = next;
    } else {
      const next = this._clampSteps(n);
      if (next === this._offset) return;
      this._offset = next;
    }
    this.requestRefresh();
  }

  /** Scroll by `rows`: one instrument (STEPS) or one row of 4 pads (JAM). */
  scroll(rows) {
    this.setOffset(this.offset + rows * (this._mode === MODES.JAM ? JAM_COLS : 1));
  }

  /** Scroll by whole pages. */
  page(pages) {
    this.setOffset(this.offset + pages * this.windowSize);
  }

  _clampSteps(n) {
    const max = Math.max(0, this.instruments.length - WINDOW_SIZE);
    return Math.max(0, Math.min(max, n | 0));
  }

  _clampJam(n) {
    const rows = Math.ceil(this.instruments.length / JAM_COLS);
    const maxRow = Math.max(0, rows - JAM_PAGE / JAM_COLS);
    const row = Math.max(0, Math.min(maxRow, Math.floor((n | 0) / JAM_COLS)));
    return row * JAM_COLS;
  }

  /** Scroll just enough to bring a focused instrument into the window (both modes). */
  _followFocus(ctrl) {
    const i = ctrl ? this.instruments.indexOf(ctrl) : -1;
    if (i < 0) return;
    const off = this._clampSteps(this._offset);
    if (i < off) this._offset = i;
    else if (i >= off + WINDOW_SIZE) this._offset = i - WINDOW_SIZE + 1;
    const jo = this._clampJam(this._jamOffset);
    if (i < jo) this._jamOffset = Math.floor(i / JAM_COLS) * JAM_COLS;
    else if (i >= jo + JAM_PAGE) this._jamOffset = (Math.floor(i / JAM_COLS) - JAM_PAGE / JAM_COLS + 1) * JAM_COLS;
    this.requestRefresh();
  }

  // ---- Actions (shared by hardware + on-screen panel) ----

  toggleStep(instrumentIndex, step) {
    this.instruments[instrumentIndex]?.sequencer?.toggleStep(step); // → step-change → repaint
  }

  focus(instrumentIndex) {
    const ctrl = this.instruments[instrumentIndex];
    ctrl?.dispatchEvent(new CustomEvent("wam-instrument-focus", { bubbles: true, detail: { controls: ctrl, keepCollapsed: true } }));
  }

  toggleMute(instrumentIndex) {
    this.instruments[instrumentIndex]?.toggleMute?.();
    this.requestRefresh();
  }

  /** Play an instrument's jam hit (JAM pads, on-screen jam grid). */
  jam(instrumentIndex, subIndex = null) {
    const ctrl = this.instruments[instrumentIndex];
    if (!ctrl) return;
    if (subIndex != null && (ctrl.jamSlotCount ?? 1) > 1 && typeof ctrl.jamSlot === "function") {
      ctrl.jamSlot(subIndex);
      this._flash(ctrl, subIndex);
      return;
    }
    ctrl.jam?.();
    this._flash(ctrl); // instant feedback even when the hit is queued for the next step
  }

  /**
   * Mute button pressed: tap (released before HOLD_MS) toggles mute; holding
   * solos the instrument until release. Holding an instrument that is already
   * soloed un-solos it (and release leaves it that way), so a latched solo set
   * on screen can be cleared from the device.
   */
  muteDown(instrumentIndex) {
    const ctrl = this.instruments[instrumentIndex];
    if (!ctrl || this._muteHolds.has(ctrl)) return;
    const hold = { held: false, soloedByHold: false, timer: null };
    hold.timer = setTimeout(() => {
      hold.held = true;
      if (ctrl.soloed) ctrl.setSoloed?.(false);
      else {
        ctrl.setSoloed?.(true);
        hold.soloedByHold = true;
      }
      this.requestRefresh();
    }, HOLD_MS);
    this._muteHolds.set(ctrl, hold);
  }

  muteUp(instrumentIndex) {
    const ctrl = this.instruments[instrumentIndex];
    const hold = ctrl && this._muteHolds.get(ctrl);
    if (!hold) return;
    this._muteHolds.delete(ctrl);
    clearTimeout(hold.timer);
    if (!hold.held) ctrl.toggleMute?.();
    else if (hold.soloedByHold) ctrl.setSoloed?.(false);
    this.requestRefresh();
  }

  /** Playing step of an instrument's sequencer (-1 when stopped / unknown). */
  playheadOf(ctrl) {
    const seq = ctrl?.sequencer;
    return seq ? (this._playheads.get(seq) ?? -1) : -1;
  }

  /** True while an instrument's jam pad (or specific 2×2 sub-pad) should be lit bright. */
  isFlashing(ctrl, subIndex = null) {
    const t = now();
    const whole = (this._flashUntil.get(ctrl) ?? 0) > t;
    const sub = this._subFlashUntil.get(ctrl);
    const subActive = !!sub && sub.until > t;
    if (subIndex == null) return whole || subActive;
    return whole || (subActive && sub.sub === subIndex);
  }

  /** True when the instrument is audible-in-principle (not muted, not suppressed by someone else's solo). */
  isSilenced(ctrl, anySoloed = this.instruments.some((c) => c.soloed)) {
    return !!ctrl?.muted || (anySoloed && !ctrl?.soloed);
  }

  _flash(ctrl, subIndex = null) {
    if (!ctrl || !this._instruments().includes(ctrl)) return;
    const until = now() + FLASH_MS;
    if (subIndex != null) this._subFlashUntil.set(ctrl, { sub: subIndex, until });
    else this._flashUntil.set(ctrl, until);
    this.requestRefresh();
    // Repaint once more when the flash ends.
    clearTimeout(this._flashTimer);
    this._flashTimer = setTimeout(() => this.requestRefresh(), FLASH_MS + 10);
  }

  // ---- Input ----

  _handleMessage(data) {
    const msg = parseLaunchpadMessage(data);
    if (!msg) return;
    const off = this.offset;
    const jam = this._mode === MODES.JAM;

    // Mute buttons need the release too (tap vs hold).
    if (msg.kind === "side" && !jam && msg.row % 2 === 1) {
      const idx = off + Math.floor(msg.row / 2);
      return msg.pressed ? this.muteDown(idx) : this.muteUp(idx);
    }
    if (!msg.pressed) return;

    if (msg.kind === "pad") {
      if (jam) {
        const instIdx = off + Math.floor(msg.row / 2) * JAM_COLS + Math.floor(msg.col / 2);
        const subIdx = (msg.row % 2) * 2 + (msg.col % 2);
        return this.jam(instIdx, subIdx);
      }
      const slot = Math.floor(msg.row / 2);
      const step = (msg.row % 2) * STEPS_PER_ROW + msg.col;
      return this.toggleStep(off + slot, step);
    }
    if (msg.kind === "side") {
      if (!jam) this.focus(off + Math.floor(msg.row / 2)); // upper row of a pair
      return;
    }
    if (msg.kind === "top") {
      switch (msg.number) {
        case TOP.UP: return this.scroll(-1);
        case TOP.DOWN: return this.scroll(1);
        case TOP.LEFT: return this.page(-1);
        case TOP.RIGHT: return this.page(1);
        case TOP.SESSION: return dispatchCommand(COMMANDS.PLAY_STOP);
        case TOP.DRUMS: return this.toggleMode();
      }
    }
  }

  // ---- Ports ----

  _selectPorts() {
    const outs = [...(this._access?.outputs?.values?.() ?? [])].filter((p) => p.state !== "disconnected");
    const ins = [...(this._access?.inputs?.values?.() ?? [])].filter((p) => p.state !== "disconnected" && isLaunchpadMiniPort(p));
    const out = pickLaunchpadPort(outs);
    const wasConnected = this.connected;

    // Listen on every Launchpad input: which interface carries programmer-mode
    // presses varies by platform, and a press only ever arrives on one.
    const same = ins.length === this._inputs.length && ins.every((p) => this._inputs.includes(p));
    if (!same) {
      this._detachInputs();
      for (const p of ins) {
        p.open?.()?.catch?.(() => {});
        p.addEventListener?.("midimessage", this._onMidi);
      }
      this._inputs = ins;
    }

    if (out !== this._output) {
      this._output = out ?? null;
      this._lastSent.clear();
      if (this._output) {
        this._send(programmerModeMessage(true));
        this.requestRefresh();
      }
    }
    if (wasConnected !== this.connected) this._announce();
  }

  _detachInputs() {
    for (const p of this._inputs) p.removeEventListener?.("midimessage", this._onMidi);
    this._inputs = [];
  }

  _send(bytes) {
    if (!this._output) return false;
    try {
      this._output.send(bytes);
      return true;
    } catch {
      return false;
    }
  }

  // ---- Output ----

  /** Repaint (LEDs + on-screen mirrors) on the next frame. */
  requestRefresh() {
    if (this._frame != null) return;
    if (!hasRAF) return this.refresh();
    this._frame = requestAnimationFrame(() => {
      this._frame = null;
      this.refresh();
    });
  }

  /**
   * Call `fn()` on every refresh (once per frame at most, after any change to
   * steps, playheads, focus, mutes/solos, mode or the window). For on-screen mirrors.
   * @returns {() => void} unsubscribe
   */
  subscribe(fn) {
    this._subs ??= new Set();
    this._subs.add(fn);
    return () => this._subs.delete(fn);
  }

  refresh() {
    this._announce();
    for (const fn of this._subs ?? []) {
      try {
        fn();
      } catch (err) {
        console.error(err);
      }
    }
    if (!this._output) return;
    const frame = this.frame();
    const changed = [];
    for (const [led, rgb] of frame) {
      const key = rgb.join(",");
      if (this._lastSent.get(led) === key) continue;
      this._lastSent.set(led, key);
      changed.push([led, rgb]);
    }
    for (let i = 0; i < changed.length; i += MAX_LEDS_PER_MESSAGE) {
      this._send(rgbLedsMessage(changed.slice(i, i + MAX_LEDS_PER_MESSAGE)));
    }
  }

  /** Every LED's color for the current state: Map(ledNumber → [r,g,b]). Pure read. */
  frame() {
    const leds = new Map();
    const list = this.instruments;
    const anySoloed = list.some((c) => c.soloed);
    if (this._mode === MODES.JAM) this._jamFrame(leds, list, anySoloed);
    else this._stepsFrame(leds, list, anySoloed);

    const off = this.offset;
    const more = off + this.windowSize < list.length;
    leds.set(TOP.UP, off > 0 ? NAV_ON : OFF);
    leds.set(TOP.DOWN, more ? NAV_ON : OFF);
    leds.set(TOP.LEFT, off > 0 ? NAV_ON : OFF);
    leds.set(TOP.RIGHT, more ? NAV_ON : OFF);
    leds.set(TOP.SESSION, PLAY);
    leds.set(TOP.DRUMS, this._mode === MODES.JAM ? JAM_MODE_ON : JAM_MODE_OFF);
    for (const n of [TOP.KEYS, TOP.USER]) leds.set(n, OFF);
    const focused = list.find((c) => c?.focused) ?? null;
    leds.set(LOGO, focused ? hexToRgb127(focused.color ?? "#0f0", 0.6) : OFF);
    return leds;
  }

  _stepsFrame(leds, list, anySoloed) {
    const off = this.offset;
    for (let slot = 0; slot < WINDOW_SIZE; slot++) {
      const ctrl = list[off + slot];
      const steps = ctrl?.sequencer?.steps ?? [];
      const color = ctrl?.color ?? "#0f0";
      const silenced = this.isSilenced(ctrl, anySoloed);
      const head = this.playheadOf(ctrl);
      for (let r = 0; r < 2; r++) {
        const row = slot * 2 + r;
        for (let col = 0; col < STEPS_PER_ROW; col++) {
          const i = r * STEPS_PER_ROW + col;
          let rgb = OFF;
          if (ctrl && i < steps.length) {
            const active = !!steps[i]?.active;
            if (i === head) rgb = active ? WHITE : PLAYHEAD_EMPTY;
            else if (active) rgb = hexToRgb127(color, silenced ? SILENT_LEVEL : 1);
            else rgb = hexToRgb127(color, LANE_LEVEL);
          }
          leds.set(padNumber(row, col), rgb);
        }
        // Side buttons: upper = focus (bright when focused), lower = mute / solo.
        const side = SIDE[row];
        if (!ctrl) leds.set(side, OFF);
        else if (r === 0) leds.set(side, hexToRgb127(color, ctrl.focused ? 1 : 0.15));
        else leds.set(side, ctrl.soloed ? SOLO_ON : ctrl.muted ? MUTE_ON : MUTE_OFF);
      }
    }
  }

  _jamFrame(leds, list, anySoloed) {
    const off = this.offset;
    const quadLevels = [1.0, 0.72, 0.85, 0.58];
    for (let i = 0; i < JAM_PAGE; i++) {
      const ctrl = list[off + i];
      const r0 = Math.floor(i / JAM_COLS) * 2;
      const c0 = (i % JAM_COLS) * 2;
      const subdivided = ctrl && (ctrl.jamSlotCount ?? 1) > 1;
      if (subdivided) {
        const color = ctrl.color ?? "#0f0";
        const silenced = this.isSilenced(ctrl, anySoloed);
        const baseLevel = silenced ? SILENT_LEVEL * JAM_LEVEL : (ctrl.focused ? JAM_LEVEL * 1.6 : JAM_LEVEL);
        const sub = this._subFlashUntil.get(ctrl);
        const subActive = !!sub && sub.until > now();
        const wholeFlash = (this._flashUntil.get(ctrl) ?? 0) > now();
        for (const [dr, dc] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
          const subIdx = dr * 2 + dc;
          let rgb;
          if (subActive && sub.sub === subIdx) rgb = WHITE;
          else if (wholeFlash) rgb = hexToRgb127(color, 1);
          else rgb = hexToRgb127(color, Math.min(1, baseLevel * quadLevels[subIdx]));
          leds.set(padNumber(r0 + dr, c0 + dc), rgb);
        }
        continue;
      }
      let rgb = OFF;
      if (ctrl) {
        const color = ctrl.color ?? "#0f0";
        if (this.isFlashing(ctrl)) rgb = hexToRgb127(color, 1);
        else if (this.isSilenced(ctrl, anySoloed)) rgb = hexToRgb127(color, SILENT_LEVEL * JAM_LEVEL);
        else rgb = hexToRgb127(color, ctrl.focused ? JAM_LEVEL * 1.6 : JAM_LEVEL);
      }
      for (const [dr, dc] of [[0, 0], [0, 1], [1, 0], [1, 1]]) leds.set(padNumber(r0 + dr, c0 + dc), rgb);
    }
    for (const side of SIDE) leds.set(side, OFF);
  }

  /** Tell UIs about the window (deduped). */
  _announce() {
    const s = this.state;
    const key = `${s.mode}|${s.offset}|${s.count}|${s.connected}`;
    if (key === this._lastAnnounced) return;
    this._lastAnnounced = key;
    this._target.dispatchEvent(new CustomEvent("wam-launchpad-state", { detail: s }));
  }
}

/** Shared singleton for the app; tests construct their own. */
export const launchpadSequencer = new LaunchpadSequencer();
