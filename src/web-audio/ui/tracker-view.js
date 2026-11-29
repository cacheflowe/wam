/**
 * `<wam-tracker>` — Interactive vertical Tracker pattern editor (Renoise / M8 style).
 *
 * Columns = sequenced tracks (with custom `trackName` + instrument type, M/S, A–D pattern tabs).
 * Rows = steps `00..15`, beat-grouped every 4 rows, with live playhead tracking.
 * Edits flow exclusively through Controls / WebAudioStepSeq public APIs (`updateStep`,
 * `selectPattern`, `toggleMute`, `toggleSolo`) so the step grid, Launchpad overview,
 * hardware map, Evolve, and song autosave stay 100% in sync.
 */
import { Events } from "../global/events.js";
import { NOTE_NAMES } from "../global/scales.js";
import { injectTrackerCSS } from "./tracker-css.js";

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
    this.baseOctave = 3;
    this.editStep = 1;
    this._raf = null;
    this._cellMap = new Map(); // "col:row" -> HTMLElement
    this._rowHeadEls = [];

    this._onAnyChange = () => this.requestRender();
    this._onStepActive = () => this._paintPlayheads();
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
    this.render();
  }

  disconnectedCallback() {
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
  }

  /** Sequenced controls columns shown in the tracker. */
  tracks() {
    return this._getInstruments().filter((c) => !!c?.sequencer);
  }

  requestRender() {
    if (this._raf != null) return;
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
    if (this.cursorRow >= STEPS) this.cursorRow = STEPS - 1;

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
    title.textContent = `▦ Tracker (${tracks.length} track${tracks.length === 1 ? "" : "s"})`;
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

    const help = document.createElement("div");
    help.className = "wam-trk-help";
    help.innerHTML =
      `<kbd>↑↓←→</kbd> Move · <kbd>Enter</kbd> Toggle · <kbd>Z–M</kbd>/<kbd>Q–U</kbd> Note · <kbd>[</kbd><kbd>]</kbd> Pitch · <kbd>A</kbd> Acc · <kbd>R</kbd> Ratchet · <kbd>P</kbd> Prob · <kbd>Del</kbd> Clear`;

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

    // 16 step rows
    const trackSteps = tracks.map((c) => c.sequencer?.steps ?? []);
    const trackCaps = tracks.map((c) => c.sequencer?.capabilities ?? {});

    for (let row = 0; row < STEPS; row++) {
      const beat = row % 4 === 0;
      const rn = document.createElement("div");
      rn.className = "wam-trk-rownum";
      rn.textContent = String(row).padStart(2, "0");
      rn.toggleAttribute("data-beat", beat);
      grid.appendChild(rn);
      this._rowHeadEls.push(rn);

      tracks.forEach((ctrl, col) => {
        const cell = this._buildCell(ctrl, col, row, trackSteps[col][row], trackCaps[col], beat);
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
    cell.toggleAttribute("data-cursor", col === this.cursorCol && row === this.cursorRow);

    const noteSpan = document.createElement("span");
    noteSpan.className = "wam-trk-note";
    if (!step?.active) {
      noteSpan.textContent = caps.notes ? "---" : "···";
    } else if (caps.notes) {
      noteSpan.textContent = formatTrackerNote(step.note);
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
          ctrl.updateStep(row, { accent: !step.accent });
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
          ctrl.updateStep(row, { ratchet: next });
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
          this._cycleProb(ctrl, row, step);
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
      this.setCursor(col, row);
      this._gridEl?.focus({ preventScroll: true });
      if (!e.shiftKey) {
        ctrl.updateStep(row, { active: !step?.active });
      }
    });

    return cell;
  }

  setCursor(col, row) {
    const tracks = this.tracks();
    if (!tracks.length) return;
    const prev = this._cellMap.get(`${this.cursorCol}:${this.cursorRow}`);
    prev?.removeAttribute("data-cursor");
    this.cursorCol = ((col % tracks.length) + tracks.length) % tracks.length;
    this.cursorRow = ((row % STEPS) + STEPS) % STEPS;
    const next = this._cellMap.get(`${this.cursorCol}:${this.cursorRow}`);
    next?.setAttribute("data-cursor", "");
  }

  _paintPlayheads() {
    const tracks = this.tracks();
    let globalHead = -1;
    tracks.forEach((ctrl, col) => {
      const activeIdx = ctrl.sequencer?.activeStep ?? -1;
      if (activeIdx >= 0 && globalHead < 0) globalHead = activeIdx;
      for (let row = 0; row < STEPS; row++) {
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
    const opts = ctrl.sequencer?.noteOptions ?? [];
    if (opts.length > 0) {
      const midis = opts.map(([, m]) => m);
      const cur = step?.note ?? midis[0];
      let idx = midis.findIndex((m) => m === cur);
      if (idx < 0) {
        idx = midis.reduce((best, m, i) => (Math.abs(m - cur) < Math.abs(midis[best] - cur) ? i : best), 0);
      }
      const nextIdx = Math.max(0, Math.min(midis.length - 1, idx + dir));
      ctrl.updateStep(row, { active: true, note: midis[nextIdx] });
    } else {
      const cur = step?.note ?? 60;
      ctrl.updateStep(row, { active: true, note: Math.max(0, Math.min(127, cur + dir)) });
    }
  }

  _enterPianoNote(ctrl, row, semitoneOffset) {
    const targetMidi = (this.baseOctave + 1) * 12 + semitoneOffset;
    const opts = ctrl.sequencer?.noteOptions ?? [];
    let midi = targetMidi;
    if (opts.length > 0) {
      const midis = opts.map(([, m]) => m);
      midi = midis.reduce((a, b) => (Math.abs(b - targetMidi) < Math.abs(a - targetMidi) ? b : a), midis[0]);
    }
    ctrl.updateStep(row, { active: true, note: midi });
    if (this.editStep > 0) this.setCursor(this.cursorCol, this.cursorRow + this.editStep);
  }

  _handleKeyDown(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tracks = this.tracks();
    if (!tracks.length) return;
    const ctrl = tracks[this.cursorCol];
    const step = ctrl?.sequencer?.steps?.[this.cursorRow];
    const caps = ctrl?.sequencer?.capabilities ?? {};
    const key = e.key.toLowerCase();

    // Let Space pass through to global Play/Stop command
    if (e.key === " ") return;

    if (e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      this.setCursor(this.cursorCol, this.cursorRow - 1);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      this.setCursor(this.cursorCol, this.cursorRow + 1);
      return;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      e.stopPropagation();
      this.setCursor(this.cursorCol - 1, this.cursorRow);
      return;
    }
    if (e.key === "ArrowRight" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      this.setCursor(this.cursorCol + (e.shiftKey ? -1 : 1), this.cursorRow);
      return;
    }
    if (e.key === "Enter" || e.key === ".") {
      e.preventDefault();
      e.stopPropagation();
      ctrl.updateStep(this.cursorRow, { active: !step?.active });
      if (this.editStep > 0) this.setCursor(this.cursorCol, this.cursorRow + this.editStep);
      return;
    }
    if (e.key === "Backspace" || e.key === "Delete") {
      e.preventDefault();
      e.stopPropagation();
      ctrl.updateStep(this.cursorRow, { active: false });
      if (this.editStep > 0) this.setCursor(this.cursorCol, this.cursorRow + this.editStep);
      return;
    }
    if (e.key === "[" || e.key === "]") {
      e.preventDefault();
      e.stopPropagation();
      this._transposeStep(ctrl, this.cursorRow, step, e.key === "]" ? 1 : -1);
      return;
    }
    if (key === "a" && caps.accent) {
      e.preventDefault();
      e.stopPropagation();
      ctrl.updateStep(this.cursorRow, { active: true, accent: !step?.accent });
      return;
    }
    if (key === "r" && caps.ratchet) {
      e.preventDefault();
      e.stopPropagation();
      const next = ((step?.ratchet ?? 1) % 3) + 1;
      ctrl.updateStep(this.cursorRow, { active: true, ratchet: next });
      return;
    }
    if (key === "p" && caps.probability) {
      e.preventDefault();
      e.stopPropagation();
      this._cycleProb(ctrl, this.cursorRow, step);
      return;
    }
    if (caps.notes && (key in LOWER_PIANO || key in UPPER_PIANO)) {
      e.preventDefault();
      e.stopPropagation();
      const semi = key in LOWER_PIANO ? LOWER_PIANO[key] : UPPER_PIANO[key];
      this._enterPianoNote(ctrl, this.cursorRow, semi);
    }
  }
}

if (!customElements.get("wam-tracker")) {
  customElements.define("wam-tracker", WamTracker);
}
export default WamTracker;
