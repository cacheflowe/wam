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
 * SCENES — (Keys button toggles; only when the song has scenes) rows = scenes,
 * columns = tracks. Side buttons (and any pad) launch that row's scene; the
 * queued scene blinks, the current one is lit. ▲ / ▼ scroll scenes, ◀ / ▶ tracks.
 * Pads show each cell: bright = plays a chain, dim = hold, dark = silent.
 *
 * All modes: Session = play / stop · logo = focused instrument's color.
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
  pickLaunchpadUnits,
  parseLaunchpadMessage,
  hexToRgb127,
} from "./launchpad-mini-mk3.js";
import { COMMANDS } from "./launch-control-xl.js";
import { dispatchCommand } from "../input/input-bindings.js";

export const MODES = Object.freeze({ STEPS: "steps", JAM: "jam", SCENES: "scenes" });
/** SCENES: 8 scenes (rows) × 8 tracks (columns) per page. */
export const SCENE_PAGE = 8;
const BLINK_MS = 250;

/** STEPS: instruments visible at once on a single Launchpad (2 rows each). */
export const WINDOW_SIZE = 4;
/** STEPS (dual): instruments visible at once across 2 Launchpads (1 row each, 16 steps wide). */
export const DUAL_WINDOW_SIZE = 8;
/** Storage key for persisting L↔R Launchpad order swap. */
export const SWAP_STORAGE_KEY = "wam:launchpad-swap";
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
const SCENE_SILENT_LED = [64, 30, 0];
const SOLO_ON = [127, 100, 0];
const NAV_ON = [40, 40, 40];
const PLAY = [0, 60, 0];
const JAM_MODE_ON = [127, 50, 0];
const JAM_MODE_OFF = [20, 8, 0];
const SWAP_ON = [0, 32, 48];
const SCENES_MODE_ON = [0, 90, 90];
const SCENES_MODE_OFF = [0, 14, 14];
const SCENE_CURRENT = [0, 127, 20];
const SCENE_PENDING = [127, 80, 0];
const SCENE_IDLE = [18, 18, 40];
const SONG_HOLD = [127, 100, 0];
const SONG_READY = [0, 35, 10];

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
    this._sceneRow = 0; // SCENES: first visible scene
    this._sceneCol = 0; // SCENES: first visible track
    this._scenes = null; // provider, see setScenesProvider()
    this._prevMode = MODES.STEPS;
    this._blinkTimer = null;
    this._access = null;
    this._rawUnits = [];
    this._units = [];
    this._inputBindings = []; // [{ port, handler }]
    this._lastSentByOut = new Map(); // outputPort → Map(ledNumber → "r,g,b")
    this._swapped = this._loadSwapped();
    this._frame = null;
    this._playheads = new WeakMap(); // step-seq element → playing index (weak: a removed track must be freed)
    this._flashUntil = new WeakMap(); // ctrl → timestamp
    this._subFlashUntil = new WeakMap(); // ctrl → { sub, until }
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
    this._onStateChange = () => this._selectPorts();
    this._onPageHide = () => {
      for (const u of this._units) this._sendTo(u.output, programmerModeMessage(false));
    };
  }

  _loadSwapped() {
    try {
      return localStorage.getItem(SWAP_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  }

  _saveSwapped(on) {
    try {
      if (on) localStorage.setItem(SWAP_STORAGE_KEY, "1");
      else localStorage.removeItem(SWAP_STORAGE_KEY);
    } catch {}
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
    for (const ev of ["controls-change", "pattern-launched", "pattern-change", "solo-change", "step-page-change"]) t.addEventListener(ev, this._onChange);
    globalThis.addEventListener?.("pagehide", this._onPageHide);
    this.requestRefresh();
  }

  stop() {
    const t = this._target;
    t.removeEventListener("step-change", this._onStepChange);
    t.removeEventListener("step-active", this._onStepActive);
    t.removeEventListener("wam-instrument-focus-change", this._onFocusChange);
    t.removeEventListener("wam-trigger", this._onTrigger);
    for (const ev of ["controls-change", "pattern-launched", "pattern-change", "solo-change", "step-page-change"]) t.removeEventListener(ev, this._onChange);
    globalThis.removeEventListener?.("pagehide", this._onPageHide);
    for (const h of this._muteHolds.values()) clearTimeout(h.timer);
    this._muteHolds.clear();
    for (const u of this._units) this._sendTo(u.output, programmerModeMessage(false));
    this._detachInputs();
    this._access?.removeEventListener?.("statechange", this._onStateChange);
    this._access = null;
    this._rawUnits = [];
    this._units = [];
    this._lastSentByOut.clear();
    if (this._frame != null && hasRAF) cancelAnimationFrame(this._frame);
    this._frame = null;
    clearInterval(this._blinkTimer);
    this._blinkTimer = null;
    this._started = false;
  }

  /** Adopt the app's (sysex-enabled) MIDIAccess and auto-select the Launchpad(s). */
  adoptAccess(access) {
    if (!access || this._access === access) return;
    this._access = access;
    access.addEventListener?.("statechange", this._onStateChange);
    this._selectPorts();
  }

  /** Number of detected Launchpad Mini MK3 units (0, 1, or 2). */
  get unitCount() {
    return this._units.length;
  }

  /** True when 2 Launchpad Mini MK3 units are active in 16-step wide mode. */
  get dual() {
    return this._units.length >= 2;
  }

  /** True when Left and Right Launchpad assignments are swapped. */
  get swapped() {
    return this._swapped;
  }

  /** True while at least one Launchpad Mini MK3 output is selected. */
  get connected() {
    return this._units.some((u) => !!u.output);
  }

  /** Currently bound Launchpad input/output ports and per-unit assignments. */
  get boundPorts() {
    return {
      inputs: this._units.flatMap((u) => u.inputs),
      output: this._units[0]?.output ?? null,
      outputs: this._units.map((u) => u.output).filter(Boolean),
      units: this._units.map((u) => ({
        index: u.index,
        role: u.role,
        inputs: [...u.inputs],
        output: u.output,
      })),
    };
  }

  /** Set whether Left and Right Launchpads are swapped, persisted in localStorage. */
  setSwapped(on) {
    const next = !!on;
    if (next === this._swapped) return;
    this._swapped = next;
    this._saveSwapped(next);
    this._applyUnitOrder();
    this._lastSentByOut.clear();
    this._announce();
    this.requestRefresh();
  }

  /** Toggle Left ↔ Right physical Launchpad assignment. */
  swapUnits() {
    this.setSwapped(!this._swapped);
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

  /**
   * Scene launcher hook (the app owns the SceneBank).
   * `{ count(): number, state(i): { current, pending }, kind(i, ctrl): "chain"|"silent"|"hold", launch(i): void }`
   */
  setScenesProvider(p) {
    this._scenes = p;
    this.requestRefresh();
  }

  get sceneCount() {
    return this._scenes?.count?.() ?? 0;
  }

  /** Keys button: enter / leave the scene grid (needs at least one scene). */
  toggleScenes() {
    if (this._mode === MODES.SCENES) return this.setMode(this._prevMode);
    if (!this.sceneCount) return;
    this._prevMode = this._mode;
    this.setMode(MODES.SCENES);
  }

  /** Launch scene `i` (what a side button / pad does in SCENES mode). */
  launchScene(i) {
    if (i >= 0 && i < this.sceneCount) this._scenes.launch(i);
  }

  get songState() {
    return this._scenes?.song?.() ?? null;
  }

  /** User button in SCENES mode (or single-unit STEPS while song plays): start song / advance block. */
  songAction() {
    this._scenes?.songAction?.();
    this.requestRefresh();
  }

  _clampScene(n, count, size) {
    return Math.max(0, Math.min(Math.max(0, count - size), n | 0));
  }

  toggleMode() {
    if (this._mode === MODES.SCENES) return this.setMode(this._prevMode);
    this.setMode(this._mode === MODES.JAM ? MODES.STEPS : MODES.JAM);
  }

  /** First visible instrument in the current mode. */
  get offset() {
    if (this._mode === MODES.SCENES) return this._clampScene(this._sceneRow, this.sceneCount, SCENE_PAGE);
    return this._mode === MODES.JAM ? this._clampJam(this._jamOffset) : this._clampSteps(this._offset);
  }

  get _stepsWindowSize() {
    return this.dual ? DUAL_WINDOW_SIZE : WINDOW_SIZE;
  }

  get _jamPageSize() {
    return this.dual ? JAM_PAGE * 2 : JAM_PAGE;
  }

  /** Instruments visible at once in the current mode. */
  get windowSize() {
    if (this._mode === MODES.SCENES) return SCENE_PAGE;
    return this._mode === MODES.JAM ? this._jamPageSize : this._stepsWindowSize;
  }

  /** Snapshot for UIs: { mode, offset, size, count, connected, dual, unitCount, swapped }. */
  get state() {
    return {
      mode: this._mode,
      offset: this.offset,
      size: this.windowSize,
      count: this.instruments.length,
      connected: this.connected,
      dual: this.dual,
      unitCount: this.unitCount,
      swapped: this._swapped,
    };
  }

  setOffset(n) {
    if (this._mode === MODES.SCENES) {
      const next = this._clampScene(n, this.sceneCount, SCENE_PAGE);
      if (next === this._sceneRow) return;
      this._sceneRow = next;
    } else if (this._mode === MODES.JAM) {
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
    if (this._mode === MODES.SCENES) {
      const next = this._clampScene(this._sceneCol + pages * SCENE_PAGE, this.allInstruments.length, SCENE_PAGE);
      if (next !== this._sceneCol) {
        this._sceneCol = next;
        this.requestRefresh();
      }
      return;
    }
    this.setOffset(this.offset + pages * this.windowSize);
  }

  _clampSteps(n) {
    const max = Math.max(0, this.instruments.length - this._stepsWindowSize);
    return Math.max(0, Math.min(max, n | 0));
  }

  _clampJam(n) {
    const rows = Math.ceil(this.instruments.length / JAM_COLS);
    const maxRow = Math.max(0, rows - this._jamPageSize / JAM_COLS);
    const row = Math.max(0, Math.min(maxRow, Math.floor((n | 0) / JAM_COLS)));
    return row * JAM_COLS;
  }

  /** Scroll just enough to bring a focused instrument into the window (both modes). */
  _followFocus(ctrl) {
    const i = ctrl ? this.instruments.indexOf(ctrl) : -1;
    if (i < 0) return;
    const sw = this._stepsWindowSize;
    const off = this._clampSteps(this._offset);
    if (i < off) this._offset = i;
    else if (i >= off + sw) this._offset = i - sw + 1;
    const jp = this._jamPageSize;
    const jo = this._clampJam(this._jamOffset);
    if (i < jo) this._jamOffset = Math.floor(i / JAM_COLS) * JAM_COLS;
    else if (i >= jo + jp) this._jamOffset = (Math.floor(i / JAM_COLS) - jp / JAM_COLS + 1) * JAM_COLS;
    this.requestRefresh();
  }

  // ---- Actions (shared by hardware + on-screen panel) ----

  /** step is a pad position (0–15) on the bar the instrument's step grid shows (32/64-step patterns). */
  toggleStep(instrumentIndex, step) {
    const seq = this.instruments[instrumentIndex]?.sequencer;
    seq?.toggleStep((seq.pageOffset ?? 0) + step); // → step-change → repaint
  }

  /** step is an absolute pattern index (0–63): the on-screen step matrix shows every bar of a 32/64-step pattern. */
  toggleStepAt(instrumentIndex, step) {
    this.instruments[instrumentIndex]?.sequencer?.toggleStep(step);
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

  /** True when the instrument is silent (muted, scene-silent, or suppressed by someone else's solo). */
  isSilenced(ctrl, anySoloed = this.instruments.some((c) => c.soloed)) {
    return !!ctrl?.muted || !!ctrl?.sceneSilent || (anySoloed && !ctrl?.soloed);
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

  _handleMessage(data, unitIndex = 0) {
    const msg = parseLaunchpadMessage(data);
    if (!msg) return;
    const off = this.offset;
    const jam = this._mode === MODES.JAM;
    const dual = this.dual;

    if (this._mode === MODES.SCENES) {
      if (!msg.pressed) return;
      if (msg.kind === "pad" || msg.kind === "side") return this.launchScene(off + msg.row);
    }

    // Mute buttons need the release too (tap vs hold).
    if (msg.kind === "side" && !jam) {
      if (dual) {
        if (unitIndex === 1) return msg.pressed ? this.muteDown(off + msg.row) : this.muteUp(off + msg.row);
        if (!msg.pressed) return;
        return this.focus(off + msg.row); // Left unit side buttons = Focus
      }
      if (msg.row % 2 === 1) {
        const idx = off + Math.floor(msg.row / 2);
        return msg.pressed ? this.muteDown(idx) : this.muteUp(idx);
      }
    }
    if (!msg.pressed) return;

    if (msg.kind === "pad") {
      if (jam) {
        const instIdx =
          off +
          (dual ? unitIndex * JAM_PAGE : 0) +
          Math.floor(msg.row / 2) * JAM_COLS +
          Math.floor(msg.col / 2);
        const subIdx = (msg.row % 2) * 2 + (msg.col % 2);
        return this.jam(instIdx, subIdx);
      }
      if (dual) {
        return this.toggleStep(off + msg.row, unitIndex * STEPS_PER_ROW + msg.col);
      }
      const slot = Math.floor(msg.row / 2);
      const step = (msg.row % 2) * STEPS_PER_ROW + msg.col;
      return this.toggleStep(off + slot, step);
    }
    if (msg.kind === "side") {
      if (!jam && !dual) this.focus(off + Math.floor(msg.row / 2)); // upper row of a pair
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
        case TOP.KEYS: return this.toggleScenes();
        case TOP.USER:
          if (this._mode === MODES.SCENES) return this.songAction();
          if (dual) return this.swapUnits();
          if (this.songState?.playing) return this.songAction();
          return;
      }
    }
  }

  // ---- Ports ----

  _selectPorts() {
    const outs = [...(this._access?.outputs?.values?.() ?? [])].filter((p) => p.state !== "disconnected");
    const ins = [...(this._access?.inputs?.values?.() ?? [])].filter((p) => p.state !== "disconnected");
    const prevOuts = new Set(this._units.map((u) => u.output).filter(Boolean));
    const wasSig = `${this.connected}|${this._units.length}|${this._swapped}|${this._units.map((u) => `${u.role}:${u.output?.id ?? ""}`).join(",")}`;

    this._rawUnits = pickLaunchpadUnits(ins, outs).slice(0, 2);
    this._applyUnitOrder();

    for (const u of this._units) {
      if (u.output && !prevOuts.has(u.output)) {
        this._sendTo(u.output, programmerModeMessage(true));
      }
    }

    const nextSig = `${this.connected}|${this._units.length}|${this._swapped}|${this._units.map((u) => `${u.role}:${u.output?.id ?? ""}`).join(",")}`;
    if (nextSig !== wasSig) {
      this._lastSentByOut.clear();
      this._announce();
      this.requestRefresh();
    }
  }

  _applyUnitOrder() {
    this._detachInputs();
    const ordered =
      this._rawUnits.length >= 2 && this._swapped ? [this._rawUnits[1], this._rawUnits[0]] : [...this._rawUnits];
    const isDual = ordered.length >= 2;
    this._units = ordered.map((u, idx) => ({
      index: idx,
      role: isDual ? (idx === 0 ? "L" : "R") : "SINGLE",
      key: u.key,
      inputs: [...u.inputs],
      output: u.output ?? null,
    }));

    for (const u of this._units) {
      for (const p of u.inputs) {
        p.open?.()?.catch?.(() => {});
        const handler = (e) => this._handleMessage(e.data, u.index);
        p.addEventListener?.("midimessage", handler);
        this._inputBindings.push({ port: p, handler });
      }
    }
  }

  _detachInputs() {
    for (const { port, handler } of this._inputBindings) {
      port.removeEventListener?.("midimessage", handler);
    }
    this._inputBindings = [];
  }

  _sendTo(output, bytes) {
    if (!output) return false;
    try {
      output.send(bytes);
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
    if (!this.connected) return;
    for (const u of this._units) {
      if (!u.output) continue;
      let cache = this._lastSentByOut.get(u.output);
      if (!cache) {
        cache = new Map();
        this._lastSentByOut.set(u.output, cache);
      }
      const frame = this.frame(u.index);
      const changed = [];
      for (const [led, rgb] of frame) {
        const key = rgb.join(",");
        if (cache.get(led) === key) continue;
        cache.set(led, key);
        changed.push([led, rgb]);
      }
      for (let i = 0; i < changed.length; i += MAX_LEDS_PER_MESSAGE) {
        this._sendTo(u.output, rgbLedsMessage(changed.slice(i, i + MAX_LEDS_PER_MESSAGE)));
      }
    }
  }

  /** Every LED's color for the given unit (0 = Left/Single, 1 = Right): Map(ledNumber → [r,g,b]). Pure read. */
  frame(unitIndex = 0) {
    const leds = new Map();
    const list = this.instruments;
    const anySoloed = list.some((c) => c.soloed);
    if (this._mode === MODES.SCENES) return this._scenesFrame(leds);
    if (this._mode === MODES.JAM) this._jamFrame(leds, list, anySoloed, unitIndex);
    else if (this.dual) this._dualStepsFrame(leds, list, anySoloed, unitIndex);
    else this._stepsFrame(leds, list, anySoloed);

    const off = this.offset;
    const more = off + this.windowSize < list.length;
    leds.set(TOP.UP, off > 0 ? NAV_ON : OFF);
    leds.set(TOP.DOWN, more ? NAV_ON : OFF);
    leds.set(TOP.LEFT, off > 0 ? NAV_ON : OFF);
    leds.set(TOP.RIGHT, more ? NAV_ON : OFF);
    leds.set(TOP.SESSION, PLAY);
    leds.set(TOP.DRUMS, this._mode === MODES.JAM ? JAM_MODE_ON : JAM_MODE_OFF);
    leds.set(TOP.KEYS, this.sceneCount ? SCENES_MODE_OFF : OFF);
    const st = this.songState;
    if (!this.dual && st?.playing) {
      const blinkOn = Math.floor(now() / BLINK_MS) % 2 === 0;
      leds.set(TOP.USER, this._songUserLed(blinkOn));
      this._setBlink(!!st.advancing);
    } else {
      leds.set(TOP.USER, this.dual ? SWAP_ON : OFF);
      this._setBlink(false);
    }
    const focused = list.find((c) => c?.focused) ?? null;
    leds.set(LOGO, focused ? hexToRgb127(focused.color ?? "#0f0", 0.6) : OFF);
    return leds;
  }

  _songUserLed(blinkOn) {
    const st = this.songState;
    if (!st?.hasBlocks) return OFF;
    if (st.advancing) return blinkOn ? SCENE_PENDING : OFF;
    if (st.holding) return SONG_HOLD;
    if (st.playing || st.armed) return SCENE_CURRENT;
    return SONG_READY;
  }

  _scenesFrame(leds) {
    const tracks = this.allInstruments;
    const rowOff = this.offset;
    const colOff = this._clampScene(this._sceneCol, tracks.length, SCENE_PAGE);
    const blinkOn = Math.floor(now() / BLINK_MS) % 2 === 0;
    let anyPending = !!this.songState?.advancing;
    for (let r = 0; r < SCENE_PAGE; r++) {
      const idx = rowOff + r;
      const st = idx < this.sceneCount ? this._scenes.state(idx) : null;
      anyPending ||= !!st?.pending;
      for (let c = 0; c < SCENE_PAGE; c++) {
        const ctrl = tracks[colOff + c];
        let rgb = OFF;
        if (st && ctrl) {
          const kind = this._scenes.kind(idx, ctrl);
          const color = ctrl.color ?? "#0f0";
          const lvl = kind === "chain" ? (st.current ? 1 : 0.55) : kind === "hold" ? (st.current ? 0.22 : 0.1) : 0.03;
          rgb = hexToRgb127(color, lvl);
        }
        leds.set(padNumber(r, c), rgb);
      }
      leds.set(SIDE[r], !st ? OFF : st.pending ? (blinkOn ? SCENE_PENDING : OFF) : st.current ? SCENE_CURRENT : SCENE_IDLE);
    }
    this._setBlink(anyPending);
    const more = rowOff + SCENE_PAGE < this.sceneCount;
    const moreCols = colOff + SCENE_PAGE < tracks.length;
    leds.set(TOP.UP, rowOff > 0 ? NAV_ON : OFF);
    leds.set(TOP.DOWN, more ? NAV_ON : OFF);
    leds.set(TOP.LEFT, colOff > 0 ? NAV_ON : OFF);
    leds.set(TOP.RIGHT, moreCols ? NAV_ON : OFF);
    leds.set(TOP.SESSION, PLAY);
    leds.set(TOP.DRUMS, JAM_MODE_OFF);
    leds.set(TOP.KEYS, SCENES_MODE_ON);
    leds.set(TOP.USER, this._songUserLed(blinkOn));
    const focused = this.instruments.find((c) => c?.focused) ?? null;
    leds.set(LOGO, focused ? hexToRgb127(focused.color ?? "#0f0", 0.6) : OFF);
    return leds;
  }

  /** Repaint on a timer while a scene is queued so its side button blinks. */
  _setBlink(on) {
    if (on && !this._blinkTimer) this._blinkTimer = setInterval(() => this.requestRefresh(), BLINK_MS);
    else if (!on && this._blinkTimer) {
      clearInterval(this._blinkTimer);
      this._blinkTimer = null;
    }
  }

  _dualStepsFrame(leds, list, anySoloed, unitIndex = 0) {
    const off = this.offset;
    const stepBase = unitIndex * STEPS_PER_ROW;
    for (let row = 0; row < DUAL_WINDOW_SIZE; row++) {
      const ctrl = list[off + row];
      const steps = ctrl?.sequencer?.steps ?? [];
      const page = ctrl?.sequencer?.pageOffset ?? 0;
      const color = ctrl?.color ?? "#0f0";
      const silenced = this.isSilenced(ctrl, anySoloed);
      const head = this.playheadOf(ctrl);
      for (let col = 0; col < STEPS_PER_ROW; col++) {
        const i = page + stepBase + col;
        let rgb = OFF;
        if (ctrl && i < steps.length) {
          const active = !!steps[i]?.active;
          if (i === head) rgb = active ? WHITE : PLAYHEAD_EMPTY;
          else if (active) rgb = hexToRgb127(color, silenced ? SILENT_LEVEL : 1);
          else rgb = hexToRgb127(color, LANE_LEVEL);
        }
        leds.set(padNumber(row, col), rgb);
      }
      const side = SIDE[row];
      if (!ctrl) leds.set(side, OFF);
      else if (unitIndex === 0) leds.set(side, hexToRgb127(color, ctrl.focused ? 1 : 0.15));
      else leds.set(side, ctrl.soloed ? SOLO_ON : ctrl.muted ? MUTE_ON : ctrl.sceneSilent ? SCENE_SILENT_LED : MUTE_OFF);
    }
  }

  _stepsFrame(leds, list, anySoloed) {
    const off = this.offset;
    for (let slot = 0; slot < WINDOW_SIZE; slot++) {
      const ctrl = list[off + slot];
      const steps = ctrl?.sequencer?.steps ?? [];
      const page = ctrl?.sequencer?.pageOffset ?? 0;
      const color = ctrl?.color ?? "#0f0";
      const silenced = this.isSilenced(ctrl, anySoloed);
      const head = this.playheadOf(ctrl);
      for (let r = 0; r < 2; r++) {
        const row = slot * 2 + r;
        for (let col = 0; col < STEPS_PER_ROW; col++) {
          const i = page + r * STEPS_PER_ROW + col;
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
        else leds.set(side, ctrl.soloed ? SOLO_ON : ctrl.muted ? MUTE_ON : ctrl.sceneSilent ? SCENE_SILENT_LED : MUTE_OFF);
      }
    }
  }

  _jamFrame(leds, list, anySoloed, unitIndex = 0) {
    const off = this.offset + (this.dual ? unitIndex * JAM_PAGE : 0);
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
    const key = `${s.mode}|${s.offset}|${s.size}|${s.count}|${s.connected}|${s.dual}|${s.swapped}`;
    if (key === this._lastAnnounced) return;
    this._lastAnnounced = key;
    this._target.dispatchEvent(new CustomEvent("wam-launchpad-state", { detail: s }));
  }
}

/** Shared singleton for the app; tests construct their own. */
export const launchpadSequencer = new LaunchpadSequencer();
