/**
 * `<wam-tracker>` — Interactive vertical Tracker pattern editor (Renoise / M8 style).
 *
 * Columns = sequenced tracks (with custom `trackName` + instrument type, M/S, A–D pattern tabs).
 * Rows = steps `00..15` (up to `63` for 32/64-step tracks), beat-grouped every 4 rows,
 * a divider per bar, with live playhead tracking.
 * Edits flow exclusively through Controls / WebAudioStepSeq public APIs (`updateStep`,
 * `selectPattern`, `toggleMute`, `toggleSolo`) so the step grid, Launchpad overview,
 * hardware map, Evolve, and song autosave stay 100% in sync.
 */
import { Events } from "../global/events.js";
import { NOTE_NAMES } from "../global/scales.js";
import { undoHistory } from "../global/undo-history.js";
import { recordAction } from "../global/undo-recorder.js";
import { injectTrackerCSS } from "./tracker-css.js";
import { PressGuard } from "./press-guard.js";
import { VisibilityGate } from "./visibility-gate.js";
import {
  captureTrackerSnapshot,
  copySelectionRect,
  handleTrackerKeyDown,
  isCellInRect,
  pasteClipboardRows,
  restoreTrackerSnapshot,
  selectionRect,
  snapNoteToTrack,
  transposeSelectionRect,
  transposeStepNote,
} from "./tracker-edit.js";
import { icon, iconLabel, setIcon } from "./icons.js";

const STEPS = 16;
const LOWER_PIANO = { z: 0, s: 1, x: 2, d: 3, c: 4, v: 5, g: 6, b: 7, h: 8, n: 9, j: 10, m: 11 };
const UPPER_PIANO = { q: 12, "2": 13, w: 14, "3": 15, e: 16, r: 17, "5": 18, t: 19, "6": 20, y: 21, "7": 22, u: 23 };

/** Format MIDI note `0..127` as 3-char tracker notation (`C-3`, `F#4`). */
export function formatTrackerNote(midi) {
  if (!Number.isFinite(midi)) return "---";
  const m = Math.max(0, Math.min(127, Math.round(midi)));
  const name = NOTE_NAMES[m % 12] ?? "C";
  const oct = Math.floor(m / 12) - 1;
  return name.length === 2 ? `${name}${oct}` : `${name}-${oct}`;
}

export class WamTracker extends HTMLElement {
  constructor() {
    super();
    this._getInstruments = () => [];
    this.cursorCol = 0;
    this.cursorRow = 0;
    this._selAnchor = null;
    this._clipboard = null;
    this._undoBtn = null;
    this._redoBtn = null;
    this.baseOctave = 3;
    this.editStep = 1;
    this.recordArmed = false;
    this.scaleSnap = true;
    this._raf = null;
    this._cellMap = new Map(); // "col:row" -> HTMLElement
    this._rowHeadEls = [];

    this._onAnyChange = () => this.requestRender();
    this._onUndoChange = () => this._updateUndoButtons();
    // STEP_ACTIVE fires once per instrument per step: paint at most once per frame, and only when visible.
    this._onStepActive = () => {
      if (!this._vis.visible || this._playheadRaf != null) return;
      const raf = globalThis.requestAnimationFrame ?? ((fn) => setTimeout(fn, 16));
      this._playheadRaf = raf(() => {
        this._playheadRaf = null;
        this._paintPlayheads();
      });
    };
    this._playheadRaf = null;
    // Skip DOM rebuilds while the tracker can't be seen; catch up when shown.
    this._vis = new VisibilityGate(this, () => this.render());
    this._onMidiNote = (e) => this._handleMidiNote(e.detail);
    // Re-render only when the Launchkey's own Rec / Scale toggles actually changed (its state event fires
    // every step; rebuilding the grid that often swallows taps on touch screens).
    this._lkSeen = null;
    this._guard = new PressGuard(this, () => this.requestRender());
    this._onLaunchkeyState = (e) => {
      if (!e.detail) return;
      const rec = !!e.detail.recordArmed;
      const snap = !!e.detail.scaleSnap;
      if (this._lkSeen && this._lkSeen.rec === rec && this._lkSeen.snap === snap) return;
      this._lkSeen = { rec, snap };
      this.recordArmed = rec;
      this.scaleSnap = snap;
      this.requestRender();
    };
  }

  setInstrumentsProvider(fn) {
    this._getInstruments = typeof fn === "function" ? fn : () => [];
    this.requestRender();
  }

  connectedCallback() {
    injectTrackerCSS();
    for (const ev of [
      Events.CONTROLS_CHANGE,
      Events.SOLO_CHANGE,
      Events.INSTRUMENT_FOCUS_CHANGE,
      Events.STEP_CHANGE,
      Events.PATTERN_LAUNCHED,
    ]) {
      document.addEventListener(ev, this._onAnyChange);
    }
    document.addEventListener(Events.STEP_ACTIVE, this._onStepActive);
    document.addEventListener(Events.MIDI_NOTE, this._onMidiNote);
    document.addEventListener(Events.LAUNCHKEY_STATE, this._onLaunchkeyState);
    document.addEventListener(Events.UNDO_CHANGE, this._onUndoChange);
    this._guard.connect();
    this._vis.connect();
    this.render();
  }

  disconnectedCallback() {
    this._vis.disconnect();
    this._guard.disconnect();
    for (const ev of [
      Events.CONTROLS_CHANGE,
      Events.SOLO_CHANGE,
      Events.INSTRUMENT_FOCUS_CHANGE,
      Events.STEP_CHANGE,
      Events.PATTERN_LAUNCHED,
    ]) {
      document.removeEventListener(ev, this._onAnyChange);
    }
    document.removeEventListener(Events.STEP_ACTIVE, this._onStepActive);
    document.removeEventListener(Events.MIDI_NOTE, this._onMidiNote);
    document.removeEventListener(Events.LAUNCHKEY_STATE, this._onLaunchkeyState);
    document.removeEventListener(Events.UNDO_CHANGE, this._onUndoChange);
  }

  /** Sequenced controls columns shown in the tracker. */
  tracks() {
    return this._getInstruments().filter((c) => !!c?.sequencer);
  }

  requestRender() {
    if (this._raf != null || this._guard.shouldDefer() || this._vis.defer()) return;
    const raf = globalThis.requestAnimationFrame ?? ((fn) => setTimeout(fn, 16));
    this._raf = raf(() => {
      this._raf = null;
      this.render();
    });
  }

  render() {
    const tracks = this.tracks();
    const hadFocus = this.contains(document.activeElement);
    if (this.cursorCol >= tracks.length) this.cursorCol = Math.max(0, tracks.length - 1);
    const rows = this._rowCount(tracks);
    if (this.cursorRow >= rows) this.cursorRow = rows - 1;

    this.replaceChildren();
    this._cellMap.clear();
    this._rowHeadEls = [];

    // ---- Top bar ----
    const bar = document.createElement("div");
    bar.className = "wam-trk-bar";

    const tools = document.createElement("div");
    tools.className = "wam-trk-tools";

    const title = document.createElement("span");
    title.className = "wam-trk-title";
    setIcon(title, "table-2", `Tracker (${tracks.length} track${tracks.length === 1 ? "" : "s"})`);
    tools.appendChild(title);

    // Octave selector
    const octWrap = document.createElement("label");
    octWrap.className = "wam-trk-ctl";
    octWrap.textContent = "Oct";
    const octSel = document.createElement("select");
    octSel.className = "wam-trk-select";
    for (const oct of [1, 2, 3, 4, 5]) {
      const opt = document.createElement("option");
      opt.value = String(oct);
      opt.textContent = String(oct);
      if (oct === this.baseOctave) opt.selected = true;
      octSel.appendChild(opt);
    }
    octSel.addEventListener("change", () => {
      this.baseOctave = parseInt(octSel.value, 10) || 3;
    });
    octWrap.appendChild(octSel);
    tools.appendChild(octWrap);

    // Edit step jump selector
    const stepWrap = document.createElement("label");
    stepWrap.className = "wam-trk-ctl";
    stepWrap.textContent = "Jump";
    const stepSel = document.createElement("select");
    stepSel.className = "wam-trk-select";
    for (const st of [0, 1, 2, 4]) {
      const opt = document.createElement("option");
      opt.value = String(st);
      opt.textContent = `+${st}`;
      if (st === this.editStep) opt.selected = true;
      stepSel.appendChild(opt);
    }
    stepSel.addEventListener("change", () => {
      this.editStep = parseInt(stepSel.value, 10) || 0;
    });
    stepWrap.appendChild(stepSel);
    tools.appendChild(stepWrap);

    // Rec arm + Scale snap + Undo/Redo
    const recBtn = document.createElement("button");
    recBtn.type = "button";
    recBtn.className = "wam-trk-btn";
    recBtn.setAttribute("data-rec", "");
    setIcon(recBtn, "circle", "Rec", { filled: true });
    recBtn.title = "Record incoming MIDI keyboard notes into tracker";
    recBtn.toggleAttribute("data-active", !!this.recordArmed);
    recBtn.addEventListener("click", () => {
      this.recordArmed = !this.recordArmed;
      recBtn.toggleAttribute("data-active", this.recordArmed);
    });
    tools.appendChild(recBtn);

    const undoBtn = document.createElement("button");
    undoBtn.type = "button";
    undoBtn.className = "wam-trk-btn";
    setIcon(undoBtn, "undo-2");
    undoBtn.title = "Undo tracker edit (Ctrl/Cmd+Z)";
    undoBtn.disabled = !undoHistory.canUndoFor(this);
    undoBtn.addEventListener("click", () => this.undo());
    this._undoBtn = undoBtn;

    const redoBtn = document.createElement("button");
    redoBtn.type = "button";
    redoBtn.className = "wam-trk-btn";
    setIcon(redoBtn, "redo-2");
    redoBtn.title = "Redo tracker edit (Ctrl/Cmd+Y)";
    redoBtn.disabled = !undoHistory.canRedoFor(this);
    redoBtn.addEventListener("click", () => this.redo());
    this._redoBtn = redoBtn;
    tools.append(undoBtn, redoBtn);

    const help = document.createElement("div");
    help.className = "wam-trk-help";
    help.innerHTML =
      `<kbd>Shift+Arrows</kbd> Select · <kbd>Ctrl+C/V</kbd> Copy/Paste · <kbd>Alt+↑↓</kbd> Transpose · <kbd>Ctrl+Z</kbd> Undo · <kbd>Z–M</kbd>/<kbd>Q–U</kbd> Note`;

    bar.append(tools, help);
    this.appendChild(bar);

    if (!tracks.length) {
      const empty = document.createElement("div");
      empty.className = "wam-trk-empty";
      empty.textContent = "Add a step-sequenced synth, drum, or sampler to edit in Tracker Mode.";
      this.appendChild(empty);
      return;
    }

    const scroll = document.createElement("div");
    scroll.className = "wam-trk-scroll";

    const grid = document.createElement("div");
    grid.className = "wam-trk-grid";
    grid.tabIndex = 0;
    grid.style.setProperty("--trk-cols", String(tracks.length));
    grid.addEventListener("keydown", (e) => this._handleKeyDown(e));
    this._gridEl = grid;

    // Header row
    const corner = document.createElement("div");
    corner.className = "wam-trk-corner";
    corner.textContent = "Stp";
    grid.appendChild(corner);

    tracks.forEach((ctrl, col) => {
      grid.appendChild(this._buildColumnHeader(ctrl, col));
    });

    // One row per step (16/32/64: the longest track); a divider marks each bar.
    const trackSteps = tracks.map((c) => c.sequencer?.steps ?? []);
    const trackCaps = tracks.map((c) => c.sequencer?.capabilities ?? {});

    for (let row = 0; row < rows; row++) {
      const beat = row % 4 === 0;
      const barStart = row > 0 && row % STEPS === 0;
      const rn = document.createElement("div");
      rn.className = "wam-trk-rownum";
      rn.textContent = String(row).padStart(2, "0");
      rn.toggleAttribute("data-beat", beat);
      rn.toggleAttribute("data-bar", barStart);
      grid.appendChild(rn);
      this._rowHeadEls.push(rn);

      tracks.forEach((ctrl, col) => {
        const cell = this._buildCell(ctrl, col, row, trackSteps[col][row], trackCaps[col], beat);
        cell.toggleAttribute("data-bar", barStart);
        // Past a shorter track's pattern end: nothing to edit there.
        cell.toggleAttribute("data-beyond", row >= trackSteps[col].length);
        grid.appendChild(cell);
        this._cellMap.set(`${col}:${row}`, cell);
      });
    }

    scroll.appendChild(grid);
    this.appendChild(scroll);
    this._paintPlayheads();
    if (hadFocus) grid.focus({ preventScroll: true });
  }

  _buildColumnHeader(ctrl, col) {
    const head = document.createElement("div");
    head.className = "wam-trk-colhead";
    head.dataset.col = String(col);
    head.style.setProperty("--c", ctrl.color || "#6366f1");
    head.toggleAttribute("data-focused", !!ctrl.focused);

    const top = document.createElement("div");
    top.className = "wam-trk-head-top";

    const name = document.createElement("span");
    name.className = "wam-trk-name";
    name.textContent = ctrl.trackTitle;
    name.title = "Click to focus track";
    name.addEventListener("click", () => {
      this.cursorCol = col;
      ctrl.dispatchEvent(new CustomEvent(Events.INSTRUMENT_FOCUS, { bubbles: true, detail: { controls: ctrl } }));
    });

    const ms = document.createElement("span");
    ms.className = "wam-trk-ms-group";
    const mBtn = document.createElement("button");
    mBtn.type = "button";
    mBtn.className = "wam-trk-mini-btn";
    mBtn.textContent = "M";
    mBtn.title = "Mute track";
    mBtn.toggleAttribute("data-muted", !!ctrl.muted);
    mBtn.addEventListener("click", () => ctrl.toggleMute?.());

    const sBtn = document.createElement("button");
    sBtn.type = "button";
    sBtn.className = "wam-trk-mini-btn";
    sBtn.textContent = "S";
    sBtn.title = "Solo track";
    sBtn.toggleAttribute("data-soloed", !!ctrl.soloed);
    sBtn.addEventListener("click", () => ctrl.toggleSolo?.());
    ms.append(mBtn, sBtn);

    top.append(name, ms);
    head.appendChild(top);

    if (ctrl.trackName) {
      const sub = document.createElement("div");
      sub.className = "wam-trk-type";
      sub.textContent = ctrl.instrumentTitle;
      head.appendChild(sub);
    }

    const pats = document.createElement("div");
    pats.className = "wam-trk-pats";
    const edited = ctrl.editedPattern;
    const playing = ctrl.playingPattern;
    for (const pName of ctrl.patternNames ?? []) {
      const pBtn = document.createElement("button");
      pBtn.type = "button";
      pBtn.className = "wam-trk-mini-btn";
      pBtn.dataset.pattern = pName;
      pBtn.textContent = pName;
      pBtn.title = `Edit pattern ${pName} (Shift-click to launch)`;
      pBtn.toggleAttribute("data-active", pName === edited);
      pBtn.toggleAttribute("data-playing", pName === playing);
      pBtn.addEventListener("click", (e) => {
        if (e.shiftKey) ctrl.launchPattern?.(pName);
        else ctrl.selectPattern?.(pName);
        this.render();
      });
      pats.appendChild(pBtn);
    }
    head.appendChild(pats);
    return head;
  }

  _buildCell(ctrl, col, row, step, caps, beat) {
    const cell = document.createElement("div");
    cell.className = "wam-trk-cell";
    cell.dataset.col = String(col);
    cell.dataset.row = String(row);
    cell.style.setProperty("--c", ctrl.color || "#6366f1");
    cell.toggleAttribute("data-beat", beat);
    cell.toggleAttribute("data-active", !!step?.active);
    cell.toggleAttribute("data-selected", isCellInRect(col, row, this._selAnchor ? this._rect() : null));
    cell.toggleAttribute("data-cursor", col === this.cursorCol && row === this.cursorRow);

    const noteSpan = document.createElement("span");
    noteSpan.className = "wam-trk-note";
    if (!step?.active) {
      noteSpan.textContent = caps.notes ? "---" : "···";
    } else if (caps.notes) {
      noteSpan.textContent = typeof ctrl.formatStepNote === "function"
        ? ctrl.formatStepNote(step.note)
        : formatTrackerNote(step.note);
    } else {
      noteSpan.textContent = step.accent ? "ACC" : "HIT";
    }
    cell.appendChild(noteSpan);

    const meta = document.createElement("span");
    meta.className = "wam-trk-meta";
    if (step?.active) {
      if (caps.accent && step.accent) {
        const acc = document.createElement("span");
        acc.className = "wam-trk-fx";
        acc.setAttribute("data-acc", "");
        acc.textContent = "!";
        acc.title = "Accent (click or press A to toggle)";
        acc.addEventListener("click", (e) => {
          e.stopPropagation();
          this.setCursor(col, row);
          this._withUndo("Toggle accent", () => ctrl.updateStep(row, { accent: !step.accent }));
        });
        meta.appendChild(acc);
      }
      if (caps.ratchet && (step.ratchet ?? 1) > 1) {
        const rat = document.createElement("span");
        rat.className = "wam-trk-fx";
        rat.setAttribute("data-rat", "");
        rat.textContent = `${step.ratchet}x`;
        rat.title = "Ratchet repeats (click or press R to cycle)";
        rat.addEventListener("click", (e) => {
          e.stopPropagation();
          this.setCursor(col, row);
          const next = ((step.ratchet ?? 1) % 3) + 1;
          this._withUndo("Cycle ratchet", () => ctrl.updateStep(row, { ratchet: next }));
        });
        meta.appendChild(rat);
      }
      if (caps.probability && (step.probability ?? 1) < 1) {
        const pr = document.createElement("span");
        pr.className = "wam-trk-fx";
        pr.setAttribute("data-prob", "");
        pr.textContent = `${Math.round(step.probability * 100)}%`;
        pr.title = "Step probability (click or press P to cycle)";
        pr.addEventListener("click", (e) => {
          e.stopPropagation();
          this.setCursor(col, row);
          this._withUndo("Cycle probability", () => this._cycleProb(ctrl, row, step));
        });
        meta.appendChild(pr);
      }
      if (caps.conditions && step.conditions && step.conditions !== "off") {
        const cd = document.createElement("span");
        cd.className = "wam-trk-fx";
        cd.textContent = step.conditions;
        meta.appendChild(cd);
      }
    }
    cell.appendChild(meta);

    cell.addEventListener("click", (e) => {
      if (e.shiftKey) {
        if (!this._selAnchor) this._selAnchor = { col: this.cursorCol, row: this.cursorRow };
        this.setCursor(col, row, { keepSelection: true });
      } else {
        this._selAnchor = null;
        this.setCursor(col, row);
        this._withUndo("Toggle step", () => ctrl.updateStep(row, { active: !step?.active }));
      }
      this._gridEl?.focus({ preventScroll: true });
    });

    return cell;
  }

  _rect() {
    return selectionRect(this._selAnchor, this.cursorCol, this.cursorRow);
  }

  _paintSelection() {
    const rect = this._selAnchor ? this._rect() : null;
    for (const [key, cell] of this._cellMap) {
      const [c, r] = key.split(":").map(Number);
      cell.toggleAttribute("data-selected", isCellInRect(c, r, rect));
    }
  }

  _updateUndoButtons() {
    if (this._undoBtn) this._undoBtn.disabled = !undoHistory.canUndoFor(this);
    if (this._redoBtn) this._redoBtn.disabled = !undoHistory.canRedoFor(this);
  }

  _withUndo(label, mutateFn) {
    const before = captureTrackerSnapshot(this.tracks());
    const prevSuspended = undoHistory.suspended;
    undoHistory.suspended = true;
    try {
      mutateFn();
    } finally {
      undoHistory.suspended = prevSuspended;
    }
    const after = captureTrackerSnapshot(this.tracks());
    recordAction({
      scope: this,
      label,
      display: label,
      beforeDisplay: "Before",
      undo: () => {
        restoreTrackerSnapshot(before);
        this.render();
      },
      redo: () => {
        restoreTrackerSnapshot(after);
        this.render();
      },
    });
    this._updateUndoButtons();
  }

  undo() {
    const ok = Boolean(undoHistory.undo({ scope: this }));
    this._updateUndoButtons();
    return ok;
  }

  redo() {
    const ok = Boolean(undoHistory.redo({ scope: this }));
    this._updateUndoButtons();
    return ok;
  }

  copySelection() {
    this._clipboard = copySelectionRect(this.tracks(), this._rect());
    return this._clipboard;
  }

  pasteClipboard() {
    if (!this._clipboard?.length) return false;
    this._withUndo("Tracker paste", () => {
      pasteClipboardRows(this.tracks(), this._clipboard, this.cursorCol, this.cursorRow, this._rowCount());
    });
    return true;
  }

  transposeSelection(dir) {
    this._withUndo("Tracker transpose", () => {
      transposeSelectionRect(this.tracks(), this._rect(), dir, !!this._selAnchor);
    });
  }

  _handleMidiNote(detail) {
    if (!detail?.note || detail.consumedByStepHold || detail.recordedLiveStep || !this.isConnected) return;
    if (this.closest("[hidden]")) return;
    const armed = !!(detail.recordArmed || this.recordArmed);
    const gridFocused = this.contains(document.activeElement);
    if (!armed && !gridFocused) return;
    const tracks = this.tracks();
    if (!tracks.length) return;
    let col = this.cursorCol;
    if (detail.controls) {
      const focusedIdx = tracks.indexOf(detail.controls);
      if (focusedIdx < 0) return;
      if (armed) col = focusedIdx;
      else if (this.cursorCol !== focusedIdx) return;
    }
    const ctrl = tracks[col];
    if (!ctrl) return;
    if (!armed && ctrl.sequencer?.capabilities?.notes === false) return;
    const playingStep = ctrl.sequencer?.activeStep ?? -1;
    const targetRow = armed && playingStep >= 0 ? playingStep : this.cursorRow;
    const note = snapNoteToTrack(ctrl, detail.rawNote ?? detail.note, detail.scaleSnap ?? this.scaleSnap);
    this._withUndo("Tracker MIDI note", () => {
      ctrl.updateStep(targetRow, {
        active: true,
        note,
        ...(ctrl.sequencer?.capabilities?.accent ? { accent: (detail.velocity ?? 0.8) >= 0.9 } : {}),
      });
    });
    if (!detail.playedLive && playingStep < 0 && typeof ctrl._instrument?.triggerSequenceStep === "function") {
      ctrl.playNote?.(note, { velocity: detail.velocity ?? 0.85, snapToScale: false });
    }
    if (!(armed && playingStep >= 0) && this.editStep > 0) {
      this.setCursor(col, targetRow + this.editStep);
    }
  }

  setCursor(col, row, { keepSelection = false } = {}) {
    const tracks = this.tracks();
    if (!tracks.length) return;
    const prev = this._cellMap.get(`${this.cursorCol}:${this.cursorRow}`);
    prev?.removeAttribute("data-cursor");
    if (!keepSelection) this._selAnchor = null;
    this.cursorCol = ((col % tracks.length) + tracks.length) % tracks.length;
    const rows = this._rowCount(tracks);
    this.cursorRow = ((row % rows) + rows) % rows;
    const next = this._cellMap.get(`${this.cursorCol}:${this.cursorRow}`);
    next?.setAttribute("data-cursor", "");
    this._paintSelection();
  }

  /** Rows shown: the longest track's pattern length (16/32/64). */
  _rowCount(tracks = this.tracks()) {
    let max = STEPS;
    for (const t of tracks) max = Math.max(max, t.sequencer?.steps?.length ?? 0);
    return max;
  }

  _paintPlayheads() {
    const tracks = this.tracks();
    let globalHead = -1;
    tracks.forEach((ctrl, col) => {
      const activeIdx = ctrl.sequencer?.activeStep ?? -1;
      if (activeIdx >= 0 && globalHead < 0) globalHead = activeIdx;
      for (let row = 0; row < this._rowHeadEls.length; row++) {
        const cell = this._cellMap.get(`${col}:${row}`);
        cell?.toggleAttribute("data-playing", row === activeIdx);
      }
    });
    this._rowHeadEls.forEach((el, row) => el.toggleAttribute("data-playhead", row === globalHead));
  }

  _cycleProb(ctrl, row, step) {
    const cycle = [1, 0.75, 0.5, 0.25];
    const cur = step?.probability ?? 1;
    const idx = cycle.findIndex((v) => Math.abs(v - cur) < 0.08);
    const next = cycle[(idx + 1) % cycle.length];
    ctrl.updateStep(row, { active: true, probability: next });
  }

  _transposeStep(ctrl, row, step, dir) {
    this._withUndo("Tracker transpose step", () => {
      ctrl.updateStep(row, { active: true, note: transposeStepNote(ctrl, step, dir) });
    });
  }

  _enterPianoNote(ctrl, row, semitoneOffset) {
    const midi = snapNoteToTrack(ctrl, (this.baseOctave + 1) * 12 + semitoneOffset, true);
    this._withUndo("Tracker enter note", () => {
      ctrl.updateStep(row, { active: true, note: midi });
    });
    if (this.editStep > 0) this.setCursor(this.cursorCol, this.cursorRow + this.editStep);
  }

  _handleKeyDown(e) {
    handleTrackerKeyDown(this, e, LOWER_PIANO, UPPER_PIANO);
  }
}

if (!customElements.get("wam-tracker")) {
  customElements.define("wam-tracker", WamTracker);
}
export default WamTracker;
