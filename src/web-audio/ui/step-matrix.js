/**
 * <wam-step-matrix> — every track's step sequence at once, one row per track.
 *
 * 32/64-step patterns show every bar, stacked as 16-step lines inside the
 * track's row. When the pattern has more than one bar, the bar the instrument's
 * own step grid (and the Launchpad) is showing is marked with `data-page-bar`.
 *
 * Used inside <wam-sequencer-overview> (Launchpad panel, with the `window`
 * attribute to outline the rows the hardware shows) and on its own in the
 * playground's Grid sheet.
 *
 * Usage: el.driver = launchpadSequencer;
 */
import { focusCtrl, silencedOf, injectOnce, blockContextMenu } from "./track-surface.js";
import { injectThemeCSS } from "./theme-css.js";

const BAR = 16;

export const STEP_MATRIX_CSS = /* css */ `
  wam-step-matrix { display: block; font-size: 0.68rem; line-height: 1.2; color: var(--wam-text-primary, #c8c8e0); }
  .wam-so-empty { opacity: .6; padding: 2px 4px; }
  .wam-so-row { display: grid; grid-template-columns: 92px 1fr 22px; align-items: center; gap: 6px;
    padding: 2px 4px; border-left: 2px solid transparent; border-right: 2px solid transparent; }
  .wam-so-row[data-win] { border-color: #8a8aa8; background: #ffffff06; }
  .wam-so-row[data-win-first] { border-top: 2px solid #8a8aa8; border-radius: var(--wam-radius-ctrl, 4px) var(--wam-radius-ctrl, 4px) 0 0; }
  .wam-so-row[data-win-last] { border-bottom: 2px solid #8a8aa8; border-radius: 0 0 var(--wam-radius-ctrl, 4px) var(--wam-radius-ctrl, 4px); }
  .wam-so-row[data-win-first][data-win-last] { border-radius: var(--wam-radius-ctrl, 4px); }
  .wam-so-name { display: flex; align-items: center; gap: 4px; min-width: 0; cursor: pointer;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .wam-so-name::before { content: ""; flex: none; width: 7px; height: 7px; border-radius: var(--wam-radius-ctrl, 2px);
    background: color-mix(in srgb, var(--c) 45%, #222); transition: background 80ms; }
  .wam-so-row[data-flash] .wam-so-name::before,
  .wam-so-row[data-focused] .wam-so-name::before { background: var(--c); }
  .wam-so-row[data-focused] .wam-so-name { color: #fff; font-weight: 600; }
  .wam-so-noseq { font-size: .6rem; opacity: .45; font-style: italic; padding: 0 4px; }
  .wam-so-bars { display: flex; flex-direction: column; gap: 2px; }
  .wam-so-steps { display: grid; grid-template-columns: repeat(8, 1fr) 4px repeat(8, 1fr); gap: 2px;
    border-left: 2px solid transparent; padding-left: 2px; }
  .wam-so-bars[data-multi] .wam-so-steps[data-page-bar] { border-left-color: var(--c); }
  .wam-so-cell { height: 12px; border-radius: var(--wam-radius-ctrl, 2px); cursor: pointer; touch-action: manipulation;
    background: color-mix(in srgb, var(--c) 14%, var(--wam-bg-well, #15151e)); }
  .wam-so-cell:nth-child(4n+1) { box-shadow: inset 1px 0 0 #ffffff14; }
  .wam-so-cell[data-on] { background: var(--c); }
  .wam-so-cell[data-head] { outline: 1px solid #fff; outline-offset: -1px; }
  .wam-so-cell[data-on][data-head] { background: #fff; }
  .wam-so-row[data-silenced] .wam-so-cell[data-on] { opacity: .35; }
  .wam-so-gap { pointer-events: none; }
  .wam-so-mute { font-size: .62rem; text-align: center; cursor: pointer; border-radius: var(--wam-radius-ctrl, 3px);
    border: 1px solid var(--wam-border-ctrl, #333345); opacity: .6; user-select: none; -webkit-user-select: none;
    -webkit-touch-callout: none; touch-action: manipulation; }
  .wam-so-row[data-muted] .wam-so-mute { background: #a22; border-color: #c44; color: #fff; opacity: 1; }
  .wam-so-row[data-scene-silent]:not([data-muted]) .wam-so-mute { border-style: dashed; border-color: #e8a040; color: #e8a040; opacity: 1; }
  .wam-so-row[data-soloed] .wam-so-mute { background: #c90; border-color: #e6b800; color: #111; opacity: 1; }
  /* Touch: bigger targets, narrower name column. */
  @media (pointer: coarse) {
    .wam-so-row { grid-template-columns: 64px 1fr 30px; padding: 4px 2px; }
    .wam-so-cell { height: 22px; }
    .wam-so-mute { align-self: stretch; display: flex; align-items: center; justify-content: center; font-size: .75rem; }
    .wam-so-cell { touch-action: manipulation; }
  }
`;

export class WamStepMatrix extends HTMLElement {
  constructor() {
    super();
    this._driver = null;
    this._unsub = null;
    this._rows = [];
    this._list = [];
    this._muteHeld = new Map();
    this._releaseMute = this._releaseMute.bind(this);
  }

  set driver(d) {
    if (d === this._driver) return;
    this._unsub?.();
    this._unsub = null;
    this._driver = d;
    if (this.isConnected) this._subscribe();
  }

  get driver() {
    return this._driver;
  }

  connectedCallback() {
    injectThemeCSS();
    injectOnce("wam-step-matrix-css", STEP_MATRIX_CSS);
    if (!this._built) {
      this._built = true;
      this.addEventListener("pointerdown", (e) => this._handlePress(e));
      blockContextMenu(this, ".wam-so-mute, .wam-so-cell");
    }
    for (const ev of ["pointerup", "pointercancel"]) document.addEventListener(ev, this._releaseMute);
    this._subscribe();
  }

  disconnectedCallback() {
    this._unsub?.();
    this._unsub = null;
    for (const ev of ["pointerup", "pointercancel"]) document.removeEventListener(ev, this._releaseMute);
    this._releaseMute();
  }

  _subscribe() {
    this._unsub?.();
    this._unsub = this._driver?.subscribe(() => this.render()) ?? null;
    this.render();
  }

  _handlePress(e) {
    const d = this._driver;
    if (!d || e.button > 0) return;
    const rowEl = e.target.closest(".wam-so-row");
    if (!rowEl) return;
    const r = this._rows[Number(rowEl.dataset.index)];
    if (!r) return;
    const cell = e.target.closest("[data-step]");
    if (cell && r.seqIdx >= 0) return d.toggleStepAt(r.seqIdx, Number(cell.dataset.step));
    if (e.target.closest(".wam-so-mute")) {
      if (r.seqIdx >= 0) {
        const pid = e.pointerId ?? "mouse";
        this._muteHeld.set(pid, r.seqIdx);
        return d.muteDown(r.seqIdx); // tap = mute, hold = solo (released in _releaseMute)
      }
      r.ctrl.toggleMute?.();
      return d.requestRefresh?.();
    }
    if (e.target.closest(".wam-so-name, .wam-so-noseq")) return focusCtrl(r.ctrl);
  }

  _releaseMute(e) {
    if (this._muteHeld.size === 0) return;
    if (e) {
      const pid = e.pointerId ?? "mouse";
      if (!this._muteHeld.has(pid)) return;
      const idx = this._muteHeld.get(pid);
      this._muteHeld.delete(pid);
      this._driver?.muteUp(idx);
      return;
    }
    for (const idx of this._muteHeld.values()) this._driver?.muteUp(idx);
    this._muteHeld.clear();
  }

  _buildBars(r) {
    const len = r.ctrl.sequencer?.steps?.length ?? BAR;
    const bars = Math.max(1, Math.ceil(len / BAR));
    r.len = len;
    r.bars.innerHTML = "";
    r.bars.toggleAttribute("data-multi", bars > 1);
    r.cells = [];
    r.lines = [];
    for (let b = 0; b < bars; b++) {
      const line = document.createElement("div");
      line.className = "wam-so-steps";
      line.dataset.bar = b;
      for (let s = 0; s < BAR; s++) {
        if (s === 8) {
          const gap = document.createElement("span");
          gap.className = "wam-so-gap";
          line.appendChild(gap);
        }
        const i = b * BAR + s;
        const c = document.createElement("span");
        c.className = "wam-so-cell";
        c.dataset.step = i;
        c.title = bars > 1 ? `Bar ${b + 1} · step ${s + 1}` : `Step ${s + 1}`;
        line.appendChild(c);
        r.cells.push(c);
      }
      r.bars.appendChild(line);
      r.lines.push(line);
    }
  }

  _rebuild(list, seqList) {
    this._list = list;
    this.innerHTML = "";
    this._rows = [];
    if (!list.length) {
      this.innerHTML = `<div class="wam-so-empty">Add an instrument to see its sequence here.</div>`;
      return;
    }
    this._rows = list.map((ctrl, index) => {
      const seqIdx = seqList.indexOf(ctrl);
      const row = document.createElement("div");
      row.className = "wam-so-row";
      row.dataset.index = index;
      row.style.setProperty("--c", ctrl.color ?? "#0f0");
      const name = document.createElement("span");
      name.className = "wam-so-name";
      name.textContent = ctrl.trackTitle ?? `Slot ${index + 1}`;
      name.title = `Jump to ${name.textContent}`;
      const r = { ctrl, seqIdx, row, cells: [], lines: [], len: 0, bars: null };
      let mid;
      if (seqIdx >= 0) {
        mid = r.bars = document.createElement("div");
        mid.className = "wam-so-bars";
        this._buildBars(r);
      } else {
        mid = document.createElement("span");
        mid.className = "wam-so-noseq";
        mid.textContent = "audio / loop — click to open";
      }
      const mute = document.createElement("span");
      mute.className = "wam-so-mute";
      mute.textContent = "M";
      mute.title = seqIdx >= 0 ? "Tap: mute · Hold: solo while held" : "Tap: mute";
      row.append(name, mid, mute);
      this.appendChild(row);
      r.mute = mute;
      return r;
    });
  }

  render() {
    if (!this.isConnected || this.hidden) return;
    const d = this._driver;
    const seqList = d?.instruments ?? [];
    const list = d?.allInstruments ?? seqList;
    if (list.length !== this._list.length || list.some((c, i) => c !== this._list[i]) || (!list.length && !this.firstChild)) {
      this._rebuild(list, seqList);
    }
    const { offset = 0, size = 4 } = d?.state ?? {};
    const showWin = this.hasAttribute("window");
    const last = Math.min(seqList.length, offset + size) - 1;
    const anySoloed = list.some((c) => c.soloed);
    for (const r of this._rows) {
      const inWin = showWin && r.seqIdx >= 0 && r.seqIdx >= offset && r.seqIdx <= last;
      r.row.toggleAttribute("data-win", inWin);
      r.row.toggleAttribute("data-win-first", inWin && r.seqIdx === offset);
      r.row.toggleAttribute("data-win-last", inWin && r.seqIdx === last);
      r.row.toggleAttribute("data-focused", !!r.ctrl.focused);
      r.row.toggleAttribute("data-flash", !!d?.isFlashing?.(r.ctrl));
      r.row.toggleAttribute("data-muted", !!r.ctrl.muted);
      r.row.toggleAttribute("data-scene-silent", !!r.ctrl.sceneSilent);
      r.row.toggleAttribute("data-soloed", !!r.ctrl.soloed);
      r.row.toggleAttribute("data-silenced", silencedOf(d, r.ctrl, anySoloed));
      r.mute.textContent = r.ctrl.soloed ? "S" : "M";
      if (r.seqIdx < 0) continue;
      const steps = r.ctrl.sequencer?.steps ?? [];
      if (Math.max(1, Math.ceil(steps.length / BAR)) !== r.lines.length) this._buildBars(r);
      const pageBar = Math.floor((r.ctrl.sequencer?.pageOffset ?? 0) / BAR);
      r.lines.forEach((line, b) => line.toggleAttribute("data-page-bar", b === pageBar));
      const head = d?.playheadOf(r.ctrl) ?? -1;
      r.cells.forEach((c, i) => {
        c.toggleAttribute("data-on", !!steps[i]?.active);
        c.toggleAttribute("data-head", i === head);
        c.style.visibility = i < steps.length || !steps.length ? "" : "hidden";
      });
    }
  }
}

if (!customElements.get("wam-step-matrix")) customElements.define("wam-step-matrix", WamStepMatrix);
