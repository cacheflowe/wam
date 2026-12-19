/**
 * `<wam-scene-grid>` — scene launcher: rows = scenes, columns = tracks.
 *
 * Each cell shows what a track does when the scene launches: a chain (`A`,
 * `A B`), `—` silent (sits out; tails ring), or `=` hold (keep playing). A dot
 * marks a sound snapshot (params / FX reset at launch).
 *
 *   ▶ row button      launch at the quantize boundary (Shift = next bar)
 *   click a cell      cycle hold → each pattern → silent  (Shift = reverse)
 *   right-click cell  capture that one track's current state into the cell
 *   Capture           new scene from what every track is doing right now
 *
 * Owns no state: the host passes the headless SceneBank (global/scene-bank.js)
 * and callbacks. Light DOM, styles injected once.
 */
import { Events } from "../global/events.js";
import { SCENE_QUANTIZE_BARS, SCENE_LENGTH_BARS, cellKind } from "../global/scene-bank.js";
import { patternIndexForName, patternNameForIndex } from "../global/pattern-track.js";
import { injectThemeCSS } from "./theme-css.js";
import { injectUiKitCSS } from "./ui-kit-css.js";
import { injectControlsCSS } from "./controls-css.js";
import { promptPopover } from "./confirm-popover.js";
import { icon, iconLabel } from "./icons.js";

/** Palette cycling across scenes so blocks & rows share a visual identity. */
export const SCENE_COLORS = Object.freeze([
  "#38c996",
  "#4da3ff",
  "#f28b50",
  "#c07cff",
  "#e8c547",
  "#ff6b8b",
  "#56d6e6",
  "#9ad952",
]);
const sceneColor = (index) => SCENE_COLORS[((index % SCENE_COLORS.length) + SCENE_COLORS.length) % SCENE_COLORS.length];

let cssInjected = false;
function injectSceneGridCSS() {
  injectThemeCSS();
  injectUiKitCSS();
  injectControlsCSS();
  if (cssInjected || typeof document === "undefined") return;
  cssInjected = true;
  const style = document.createElement("style");
  style.id = "wam-scene-grid-css";
  style.textContent = /* css */ `
    wam-scene-grid {
      display: block;
      background: var(--wam-bg-surface, #12131c);
      border: 1px solid var(--wam-border-panel, #26283a);
      border-radius: var(--wam-radius-panel, 7px);
      padding: 8px 10px;
      color: var(--wam-text-primary, #d8d8ec);
      font-size: 0.72rem;
      user-select: none;
      -webkit-user-select: none;
      margin-bottom: 8px;
    }
    .wam-scn-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 6px; }
    .wam-scn-title { font-weight: 600; letter-spacing: .04em; text-transform: uppercase; font-size: .68rem; opacity: .85; margin-right: auto; }
    .wam-scn-ctl { display: inline-flex; align-items: center; gap: 4px; }
    .wam-scn-ctl-lbl { font-size: .64rem; color: var(--wam-text-secondary, #9aa3c2); }
    .wam-scn-head .wam-btn { height: 22px; min-height: 22px; padding: 0 7px; font-size: .68rem; }
    .wam-scn-head select.wam-select {
      height: 22px; min-height: 22px; min-width: 0; font-size: .68rem; padding: 0 6px; margin: 0;
      border-radius: var(--wam-radius-ctrl, 4px);
    }
    .wam-scn-row-btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 3px;
      font: inherit; font-size: .7rem; margin: 0; width: auto;
      padding: 2px 7px; height: 22px; line-height: 1;
      background: var(--wam-bg-elevated, #1a1b2a); color: var(--wam-text-primary, #dbe2f4);
      border: 1px solid var(--wam-border-ctrl, #333650); border-radius: var(--wam-radius-ctrl, 4px);
      cursor: pointer;
    }
    .wam-scn-row-btn:hover { border-color: var(--wam-border-ctrl-hover, #555a80); color: #fff; }
    .wam-scn-help { font-size: .63rem; color: var(--wam-text-secondary, #9aa3c2); opacity: .72; margin: 0 0 5px; }
    wam-scene-grid [data-tooltip] { cursor: help; border-bottom: 0; text-decoration: none; }
    wam-scene-grid button[data-tooltip] { cursor: pointer; }
    wam-scene-grid [data-tooltip]::before {
      white-space: normal; max-width: 220px; width: max-content;
      text-align: left; line-height: 1.3; font-size: var(--wam-font-size-tooltip, 0.68rem); z-index: 40;
    }
    .wam-scn-rec[data-active] { border-color: #ef4444 !important; background: #5b181f !important; color: #fecaca !important; }
    .wam-scn-scroll { overflow-x: auto; max-width: 100%; }
    .wam-scn-table { border-collapse: separate; border-spacing: 2px; min-width: 100%; }
    .wam-scn-table th {
      font-weight: 500; font-size: .66rem; text-align: center; padding: 2px 4px;
      white-space: nowrap; max-width: 7em; overflow: hidden; text-overflow: ellipsis;
      border-bottom: 2px solid var(--trk, #555);
    }
    .wam-scn-table th.wam-scn-namecol { text-align: left; border-bottom-color: transparent; }
    .wam-scn-table th:first-child,
    .wam-scn-table td:first-child {
      position: sticky; left: 0; z-index: 2;
      background: var(--wam-bg-surface, #12131c);
    }
    .wam-scn-name { position: relative; display: flex; align-items: center; gap: 4px; white-space: nowrap; }
    .wam-scn-grip { cursor: grab; opacity: .4; font-size: .7rem; padding: 0 2px; }
    tr[draggable="true"]:hover .wam-scn-grip { opacity: .85; }
    .wam-scn-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--scn, #38c996); flex: none; }
    .wam-scn-name-text { min-width: 5em; max-width: 10em; overflow: hidden; text-overflow: ellipsis; cursor: text; }
    .wam-scn-left { font-family: var(--wam-font-mono, monospace); font-size: .63rem; color: var(--wam-accent-default, #3c6); flex: none; }
    tr[data-holding] .wam-scn-left { color: #e8c547; }
    .wam-scn-prog {
      position: absolute; left: 0; bottom: -2px; height: 2px; width: 0%;
      background: var(--scn, #3c6); pointer-events: none; border-radius: 1px;
    }
    tr[data-playing] td:first-child { box-shadow: inset 3px 0 0 var(--wam-accent-default, #3c6); }
    tr[data-playing] .wam-scn-name-text { color: var(--wam-accent-default, #3c6); font-weight: 600; }
    tr[data-drop="before"] td { box-shadow: inset 0 2px 0 var(--wam-accent-default, #3c6); }
    tr[data-drop="after"] td { box-shadow: inset 0 -2px 0 var(--wam-accent-default, #3c6); }
    .wam-scn-hold[data-active] {
      opacity: 1 !important; border-color: #e8c547 !important; color: #e8c547 !important;
      background: rgba(232, 197, 71, 0.14);
    }
    .wam-scn-bars.wam-select {
      font: inherit; font-size: .66rem; height: 20px; min-height: 20px; padding: 0 4px; width: auto; min-width: 0; margin: 0;
      border-radius: var(--wam-radius-ctrl, 3px);
    }
    .wam-scn-launch { width: 26px; padding: 0 !important; }
    tr[data-current] .wam-scn-launch { background: var(--wam-accent-default, #3c6); color: var(--wam-accent-contrast, #000); border-color: transparent; }
    tr[data-pending] .wam-scn-launch { animation: wam-scn-blink .5s steps(2, start) infinite; border-color: var(--wam-accent-default, #3c6); }
    @keyframes wam-scn-blink { to { visibility: hidden; } }
    tr[data-current] .wam-scn-name-text { color: var(--wam-accent-default, #3c6); }
    .wam-scn-cell {
      position: relative; min-width: 2.6em; height: 22px; padding: 0 5px; text-align: center;
      font-family: var(--wam-font-mono, monospace); cursor: pointer; white-space: nowrap;
      background: var(--wam-bg-well, #0c0d14); border-radius: 3px;
      border-left: 3px solid var(--trk, #555);
    }
    .wam-scn-cell:hover { background: var(--wam-bg-hover, #222536); }
    .wam-scn-cell[data-kind="hold"] { opacity: .45; border-left-color: transparent; }
    .wam-scn-cell[data-kind="silent"] { opacity: .6; border-left-style: dashed; }
    .wam-scn-cell[data-snap]::after {
      content: ""; position: absolute; top: 3px; right: 3px; width: 4px; height: 4px; border-radius: 50%;
      background: var(--trk, #aaa); opacity: .8;
    }
    .wam-scn-status { font-size: .68rem; color: var(--wam-accent-default, #3c6); }
    .wam-scn-meter {
      display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 6px;
      border-radius: var(--wam-radius-ctrl, 4px); background: var(--wam-bg-well, #0c0d14);
      border: 1px solid var(--wam-border-ctrl, #333650);
      font-family: var(--wam-font-mono, monospace); font-variant-numeric: tabular-nums; font-size: .68rem;
    }
    .wam-scn-meter[data-imminent] { border-color: #e8c547; }
    .wam-scn-pos { min-width: 2.8em; text-align: right; opacity: .6; }
    .wam-scn-meter[data-playing] .wam-scn-pos { opacity: 1; }
    .wam-scn-pips { display: inline-flex; gap: 2px; align-items: center; }
    .wam-scn-pip { width: 7px; height: 7px; border-radius: 2px; background: rgba(255,255,255,.12); }
    .wam-scn-pips[data-many] .wam-scn-pip { width: 5px; }
    .wam-scn-pip[data-past] { background: color-mix(in srgb, var(--wam-accent-default, #3c6) 45%, transparent); }
    .wam-scn-pip[data-now] { background: var(--wam-accent-default, #3c6); }
    .wam-scn-pip[data-now][data-last] { background: #e8c547; }
    .wam-scn-exit { border-color: #e8a040 !important; color: #e8a040 !important; }
    .wam-scn-edit-toggle { display: none; }
    .wam-scn-edit-toggle[data-active] { border-color: var(--wam-accent-default, #3c6) !important; color: var(--wam-accent-default, #3c6); }
    .wam-arr-next[data-holding] { border-color: #e8c547 !important; color: #e8c547; }
    .wam-arr-next[data-advancing] { animation: wam-scn-blink .5s steps(2, start) infinite; border-color: var(--wam-accent-default, #3c6) !important; }
    .wam-scn-tools { white-space: nowrap; }
    .wam-scn-tools .wam-scn-row-btn { padding: 0 5px; opacity: .6; }
    .wam-scn-tools .wam-scn-row-btn:hover { opacity: 1; }
    .wam-scn-empty { opacity: .6; padding: 6px 2px; }
    [data-scene-silent] wam-step-seq { opacity: .45; }
    /* "Out for this scene": amber dashed Mute button (a real mute would cut the tails). */
    [data-scene-silent] .wam-mute-btn:not(.wam-muted) {
      border: 1px dashed #e8a040;
      color: #e8a040;
      background: rgba(232, 160, 64, 0.14);
    }
    @media (pointer: coarse), (max-width: 640px) {
      .wam-scn-grip { display: none; }
    }
    @media (max-width: 640px) {
      wam-scene-grid { padding: 6px; }
      .wam-scn-head { gap: 4px; margin-bottom: 4px; }
      .wam-scn-head .wam-btn, .wam-scn-head select.wam-select, .wam-scn-row-btn { height: 26px; min-height: 26px; padding: 0 6px; }
      .wam-scn-lbl, .wam-scn-help, .wam-scn-ctl-lbl { display: none; }
      .wam-scn-edit-toggle { display: inline-flex; align-items: center; justify-content: center; }
      .wam-scn-edit-only { display: none; }
      wam-scene-grid[data-editing] .wam-scn-edit-only { display: inline-block; }
      .wam-scn-table th { max-width: 4.5em; font-size: .62rem; padding: 2px 3px; }
      .wam-scn-name-text { min-width: 3.2em; max-width: 5.5em; }
      .wam-scn-launch { width: 24px; height: 26px; }
      .wam-scn-cell { min-width: 2em; height: 26px; padding: 0 3px; }
      .wam-scn-bars.wam-select { height: 24px; min-height: 24px; }
      .wam-scn-meter { height: 26px; padding: 0 5px; gap: 4px; }
      .wam-scn-pip { width: 5px; height: 6px; }
    }
  `;
  document.head.appendChild(style);
}

const btn = (text, title, onClick, cls = "wam-scn-row-btn") => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  // "icon:<name> optional text" renders a Lucide SVG (+ text); anything else is plain text.
  const m = /^icon:([a-z0-9-]+)(?: (.*))?$/.exec(text);
  if (m) b.innerHTML = iconLabel(m[1], m[2] ?? "");
  else b.textContent = text;
  if (title) b.title = title;
  b.addEventListener("click", onClick);
  return b;
};

const tipBtn = (text, tip, onClick, cls = "wam-btn", tone = null) => {
  const b = btn(text, null, onClick, cls);
  if (tip) b.setAttribute("data-tooltip", tip);
  if (tone) b.dataset.tone = tone;
  return b;
};

const lblBtn = (iconName, label, tip, onClick, cls = "wam-btn", tone = null, iconOpts) => {
  const b = tipBtn("", tip, onClick, cls, tone);
  const s = document.createElement("span");
  s.className = "wam-scn-lbl";
  s.textContent = label;
  b.insertAdjacentHTML("beforeend", icon(iconName, iconOpts));
  b.append(s);
  return b;
};

/** Text for a cell. */
export function cellLabel(cell) {
  const kind = cellKind(cell);
  if (kind === "silent") return "—";
  if (kind === "hold") return "=";
  return cell.chain.map((i) => patternNameForIndex(i)).join(" ");
}

/**
 * Next cell when cycling: hold → each pattern (alone) → silent → hold.
 * Keeps the cell's sound snapshot.
 * @param {object|undefined} cell
 * @param {string[]} patternNames  the track's patterns, in order
 * @param {1|-1} dir
 */
export function cycleCell(cell, patternNames, dir = 1) {
  const states = [{ hold: true }, ...patternNames.map((n) => ({ chain: [patternIndexForName(n)] })), { silent: true }];
  const kind = cellKind(cell);
  let i = 0;
  if (kind === "silent") i = states.length - 1;
  else if (kind === "chain") {
    const name = patternNameForIndex(cell.chain[0]);
    // Multi-pattern chains step to their first pattern's slot.
    i = Math.max(1, 1 + patternNames.indexOf(name));
    if (cell.chain.length > 1 && dir === 1) i -= 1;
  }
  const next = states[(i + dir + states.length) % states.length];
  const out = { ...next };
  if (cell?.params) out.params = cell.params;
  if (cell?.fx) out.fx = cell.fx;
  return out;
}

export class WamSceneGrid extends HTMLElement {
  constructor() {
    super();
    this._bank = null;
    this._getTracks = () => [];
    this._actions = {};
    this._raf = null;
    this._off = null;
    this._editing = false;
    this._drag = null;
    this._bars = null;
    this._clockPos = null;
    this._songState = { songLeft: null, songProgress: null, songHolding: false, songAdvancing: false };
    this._onAnyChange = () => this.requestRender();
  }

  /**
   * @param {object} o
   * @param {import("../global/scene-bank.js").SceneBank} o.bank
   * @param {() => Array<{id:number, title:string, color:string, patternNames:string[], sceneSilent?:boolean}>} o.getTracks
   * @param {(id:string, opts:{bars?:number}) => void} o.launch
   * @param {() => void} o.capture             new scene from the current state
   * @param {(trackId:number) => object} o.captureTrack  current cell for one track
   * @param {(id:string) => void} [o.recapture]  overwrite a scene with the current state
   * @param {() => void} [o.exit]               leave scene / song mode and un-silence all tracks
   * @param {{ start:(fromIndex:number) => void, stop:() => void, next:(opts?:{bars?:number}) => void, record:() => void }} [o.song]  arrangement transport
   */
  configure({ bank, getTracks, launch, capture, captureTrack, recapture, exit, song }) {
    injectSceneGridCSS(); // the scene-silent styles on instrument panels apply even while the grid is hidden
    this._off?.();
    this._bank = bank;
    this._getTracks = getTracks ?? (() => []);
    this._actions = { launch, capture, captureTrack, recapture, exit, song };
    this._off = bank?.onChange(() => this.requestRender()) ?? null;
    this.requestRender();
  }

  connectedCallback() {
    injectSceneGridCSS();
    document.addEventListener(Events.CONTROLS_CHANGE, this._onAnyChange);
    this.render();
  }

  disconnectedCallback() {
    document.removeEventListener(Events.CONTROLS_CHANGE, this._onAnyChange);
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
  }

  /** Queued-launch countdown + song progress. Updates in place, no re-render. */
  setStatus({ bars = null, songLeft, songProgress, songHolding, songAdvancing } = {}) {
    this._bars = bars;
    const st = this._songState;
    if (songLeft !== undefined) st.songLeft = songLeft;
    if (songProgress !== undefined) st.songProgress = songProgress;
    if (songHolding !== undefined) st.songHolding = !!songHolding;
    if (songAdvancing !== undefined) st.songAdvancing = !!songAdvancing;

    if (this._statusEl) this._statusEl.textContent = bars == null ? "" : `launching in ${bars} bar${bars === 1 ? "" : "s"}`;
    const nextBtn = this.querySelector(".wam-arr-next");
    if (nextBtn) {
      nextBtn.toggleAttribute("data-holding", st.songHolding);
      nextBtn.toggleAttribute("data-advancing", st.songAdvancing);
    }
    for (const el of this.querySelectorAll("[data-song-left]")) {
      const playing = !!el.closest("[data-playing]");
      if (!playing) {
        el.textContent = "";
        continue;
      }
      if (st.songAdvancing) el.textContent = st.songLeft != null ? `NEXT (${st.songLeft}b)` : "NEXT";
      else if (st.songHolding) el.textContent = "HOLD";
      else el.textContent = st.songLeft != null ? `${st.songLeft}b` : "";
    }
    for (const el of this.querySelectorAll(".wam-scn-prog")) {
      const playing = !!el.closest("[data-playing]");
      const pct = playing && st.songProgress != null && !st.songHolding ? Math.round(st.songProgress * 100) : 0;
      el.style.width = `${pct}%`;
    }
    this._paintClock();
  }

  /** Live Measure.Beat + quantize phrase pips (pass `{ bar, beat }` while playing, or `null` when stopped). */
  setClock(pos) {
    this._clockPos = pos ? { bar: pos.bar, beat: pos.beat } : null;
    this._paintClock();
  }

  _paintClock() {
    if (!this._meterEl) return;
    if (!this._clockPos) {
      this._posEl.textContent = "1.1";
      this._meterEl.removeAttribute("data-playing");
      this._meterEl.removeAttribute("data-imminent");
      for (const p of this._pipEls) {
        p.removeAttribute("data-past");
        p.removeAttribute("data-now");
        p.removeAttribute("data-last");
      }
      return;
    }
    const { bar, beat } = this._clockPos;
    this._posEl.textContent = `${bar + 1}.${beat + 1}`;
    this._meterEl.toggleAttribute("data-playing", true);
    const q = this._bank?.quantizeBars ?? 4;
    const total = q === 1 ? 4 : q;
    const active = q === 1 ? beat : bar % q;
    const onLast = active === total - 1;
    const queued = !!(this._bank?.pending || this._songState?.songAdvancing);
    this._meterEl.toggleAttribute("data-imminent", queued && onLast);
    this._pipEls.forEach((p, i) => {
      p.toggleAttribute("data-past", i < active);
      p.toggleAttribute("data-now", i === active);
      p.toggleAttribute("data-last", onLast && i === active);
    });
  }

  requestRender() {
    if (!this.isConnected || this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = null;
      this.render();
    });
  }

  render() {
    const bank = this._bank;
    if (!bank) return;
    const tracks = this._getTracks();
    this.toggleAttribute("data-editing", this._editing);
    const frag = document.createDocumentFragment();

    // Header
    const head = document.createElement("div");
    head.className = "wam-scn-head";
    const title = document.createElement("span");
    title.className = "wam-scn-title";
    title.textContent = "Scenes";
    title.setAttribute(
      "data-tooltip",
      "Scenes snapshot every track's pattern chain, silence, and sound. Use Free mode to loop any row, or Song mode to play down the list.",
    );
    if (bank.scenes.length) {
      const count = document.createElement("span");
      count.className = "wam-kit-count";
      count.textContent = ` · ${bank.totalBars} bars`;
      title.appendChild(count);
    }

    const mkCtl = (label, tip, controlEl) => {
      const wrap = document.createElement("span");
      wrap.className = "wam-scn-ctl";
      const lbl = document.createElement("span");
      lbl.className = "wam-scn-ctl-lbl";
      lbl.textContent = label;
      if (tip) lbl.setAttribute("data-tooltip", tip);
      wrap.append(lbl, controlEl);
      return wrap;
    };

    const quant = document.createElement("select");
    quant.className = "wam-select";
    quant.dataset.noScrub = "";
    quant.title = "Launch quantize: scenes switch on this bar boundary (Shift-click the play button for the next bar)";
    for (const b of SCENE_QUANTIZE_BARS) {
      const o = document.createElement("option");
      o.value = String(b);
      o.textContent = b === 1 ? "1 bar" : `${b} bars`;
      quant.appendChild(o);
    }
    quant.value = String(bank.quantizeBars);
    quant.addEventListener("change", () => bank.setQuantize(Number(quant.value)));
    const editToggle = tipBtn("icon:pencil", "Show or hide scene and block edit buttons on small screens", () => {
      this._editing = !this._editing;
      this.render();
    }, "wam-btn wam-scn-edit-toggle");
    editToggle.toggleAttribute("data-active", this._editing);

    const meter = document.createElement("span");
    meter.className = "wam-scn-meter";
    meter.title = "Measure.Beat + phrase progress toward the next launch boundary";
    const posEl = document.createElement("span");
    posEl.className = "wam-scn-pos";
    posEl.textContent = "1.1";
    const pipsEl = document.createElement("span");
    pipsEl.className = "wam-scn-pips";
    const pipCount = bank.quantizeBars === 1 ? 4 : bank.quantizeBars;
    pipsEl.toggleAttribute("data-many", pipCount >= 8);
    const pipEls = Array.from({ length: pipCount }, () => {
      const p = document.createElement("span");
      p.className = "wam-scn-pip";
      pipsEl.appendChild(p);
      return p;
    });
    meter.append(posEl, pipsEl);
    this._meterEl = meter;
    this._posEl = posEl;
    this._pipEls = pipEls;

    const song = this._actions.song ?? {};
    const modeSeg = document.createElement("span");
    modeSeg.className = "wam-seg";
    const freeBtn = tipBtn("Free", "Free mode: launching a scene loops it until you cue another.", () => song.stop?.());
    freeBtn.toggleAttribute("data-active", !bank.song);
    const songBtn = tipBtn("Song", "Song mode: plays down the scene list in order (pausing on Hold rows until Next).", () => song.start?.(0));
    songBtn.toggleAttribute("data-active", !!bank.song);
    modeSeg.append(freeBtn, songBtn);

    const recBtn = lblBtn(
      "circle-dot",
      " Rec",
      "Record: perform scene launches live; stopping turns your run into the scene list (undoable).",
      () => song.record?.(),
      "wam-btn wam-scn-rec",
    );
    recBtn.toggleAttribute("data-active", !!bank.recording);

    head.append(
      title,
      lblBtn("circle", " Capture", "New scene from what every track is playing now (patterns + sound)", () => this._actions.capture?.(), "wam-btn", "accent", { filled: true }),
      modeSeg,
    );
    if (bank.song) {
      const nextBtn = lblBtn(
        "skip-forward",
        " Next",
        "Advance to the next scene on quantize boundary (Shift: next bar)",
        (e) => song.next?.(e.shiftKey ? { bars: 1 } : {}),
        "wam-btn wam-arr-next",
      );
      nextBtn.disabled = bank.song.index < 0;
      const loopBtn = lblBtn("repeat", " Loop", "Loop back to the first scene at the end (off: last scene keeps playing)", () => bank.setSongLoop(!bank.songLoop));
      loopBtn.toggleAttribute("data-active", !!bank.songLoop);
      head.append(nextBtn, loopBtn);
    }
    head.append(
      recBtn,
      mkCtl("Quantize", "Launch quantize: queued scenes and Next cues wait for this bar boundary (Shift-click the play button or Next for next bar).", quant),
      mkCtl("Bar", "Current Measure.Beat and phrase progress pips toward the next launch boundary (amber = final bar before trigger).", meter),
      editToggle,
    );
    this._paintClock();
    const inSceneMode = !!(bank.currentId || bank.pending || bank.song || tracks.some((t) => t.sceneSilent));
    if (inSceneMode) {
      head.append(lblBtn("square", " Free Jam", "Exit scene / song mode and un-silence all tracks", () => this._actions.exit?.(), "wam-btn wam-scn-exit"));
    }
    if (bank.pending) {
      this._statusEl = document.createElement("span");
      this._statusEl.className = "wam-scn-status";
      head.append(this._statusEl, tipBtn("icon:x Cancel", "Cancel the queued scene launch", () => bank.cancelPending(), "wam-btn", "danger"));
      this.setStatus({ bars: this._bars });
    } else {
      this._statusEl = null;
    }
    frag.appendChild(head);

    if (!bank.scenes.length) {
      const empty = document.createElement("div");
      empty.className = "wam-scn-empty";
      empty.textContent = bank.recording
        ? "Recording… capture or launch scenes; press Record again or Stop to keep them."
        : "No scenes yet. Jam a section, then press Capture. Launch scenes with the play button in Free mode or switch to Song mode.";
      frag.appendChild(empty);
      this.replaceChildren(frag);
      return;
    }

    const help = document.createElement("p");
    help.className = "wam-scn-help";
    help.textContent =
      "Click cell: cycle · Right-click: capture track · — silent (tails ring) · = hold · • sound snap · Hold button = wait for Next in Song · Drag rows to reorder";
    frag.appendChild(help);

    const scroll = document.createElement("div");
    scroll.className = "wam-scn-scroll";
    const table = document.createElement("table");
    table.className = "wam-scn-table";
    const hr = document.createElement("tr");
    const nameTh = document.createElement("th");
    nameTh.className = "wam-scn-namecol";
    hr.appendChild(nameTh);
    for (const t of tracks) {
      const th = document.createElement("th");
      th.textContent = t.title;
      th.title = t.title;
      th.style.setProperty("--trk", t.color);
      hr.appendChild(th);
    }
    const toolsTh = document.createElement("th");
    toolsTh.textContent = "Bars / Row";
    toolsTh.title = "Scene length in song mode (bars), insert at playhead, recapture, reorder, delete";
    hr.appendChild(toolsTh);
    const thead = document.createElement("thead");
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    bank.scenes.forEach((scene, row) => {
      const tr = document.createElement("tr");
      tr.style.setProperty("--scn", sceneColor(row));
      tr.draggable = true;
      tr.addEventListener("dragstart", (e) => {
        this._drag = { sceneId: scene.id };
        e.dataTransfer?.setData("text/wam-scene", scene.id);
      });
      tr.addEventListener("dragover", (e) => {
        const d = this._readDrag(e);
        if (!d || d.sceneId === scene.id) return;
        e.preventDefault();
        const rect = tr.getBoundingClientRect();
        const side = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
        for (const other of tbody.querySelectorAll("[data-drop]")) {
          if (other !== tr) other.removeAttribute("data-drop");
        }
        tr.dataset.drop = side;
      });
      tr.addEventListener("dragleave", () => tr.removeAttribute("data-drop"));
      tr.addEventListener("drop", (e) => {
        const d = this._readDrag(e);
        const side = tr.dataset.drop === "after" ? "after" : "before";
        this._clearDrag();
        if (!d || d.sceneId === scene.id) return;
        e.preventDefault();
        bank.moveTo(d.sceneId, side === "after" ? row + 1 : row);
      });
      tr.addEventListener("dragend", () => this._clearDrag());
      tr.toggleAttribute("data-current", bank.currentId === scene.id);
      tr.toggleAttribute("data-pending", bank.pending?.id === scene.id);
      tr.toggleAttribute("data-playing", bank.song?.index === row);
      tr.toggleAttribute("data-holding", !!scene.hold);

      const nameTd = document.createElement("td");
      const nameWrap = document.createElement("div");
      nameWrap.className = "wam-scn-name";
      const grip = document.createElement("span");
      grip.className = "wam-scn-grip";
      grip.innerHTML = icon("grip-vertical");
      grip.title = "Drag to reorder";
      const dot = document.createElement("span");
      dot.className = "wam-scn-dot";
      const launchBtn = btn("icon:play", "Launch at the next quantize boundary (Shift: next bar)", (e) =>
        this._actions.launch?.(scene.id, e.shiftKey ? { bars: 1 } : {}),
      );
      launchBtn.classList.add("wam-scn-launch");
      const nameText = document.createElement("span");
      nameText.className = "wam-scn-name-text";
      nameText.textContent = `${row + 1} ${scene.name}`;
      nameText.title = "Double-click to rename";
      nameText.addEventListener("dblclick", async () => {
        const next = await promptPopover("Scene name", scene.name, { confirmLabel: "Rename", anchor: nameText });
        if (next && next.trim()) bank.rename(scene.id, next.trim());
      });
      const left = document.createElement("span");
      left.className = "wam-scn-left";
      left.dataset.songLeft = "";
      const prog = document.createElement("div");
      prog.className = "wam-scn-prog";
      nameWrap.append(grip, dot, launchBtn, nameText, left, prog);
      nameTd.appendChild(nameWrap);
      tr.appendChild(nameTd);

      for (const t of tracks) {
        const cell = scene.cells[t.id];
        const td = document.createElement("td");
        td.className = "wam-scn-cell";
        td.style.setProperty("--trk", t.color);
        td.dataset.kind = cellKind(cell);
        td.toggleAttribute("data-snap", !!(cell?.params || cell?.fx));
        td.textContent = cellLabel(cell);
        td.title = `${t.title}: ${{ hold: "hold (keep playing)", silent: "silent (sits out)", chain: `plays ${cellLabel(cell)}` }[td.dataset.kind]}` +
          `${cell?.params || cell?.fx ? " · sound resets at launch" : ""}\nClick: cycle · Shift-click: reverse · Right-click: capture this track now`;
        td.addEventListener("click", (e) => bank.setCell(scene.id, t.id, cycleCell(cell, t.patternNames, e.shiftKey ? -1 : 1)));
        td.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          const now = this._actions.captureTrack?.(t.id);
          if (now) bank.setCell(scene.id, t.id, now);
        });
        tr.appendChild(td);
      }

      const lenSel = document.createElement("select");
      lenSel.className = "wam-select wam-scn-bars";
      lenSel.dataset.noScrub = "";
      lenSel.title = "Scene length in song mode (bars)";
      const choices = SCENE_LENGTH_BARS.includes(scene.bars) ? SCENE_LENGTH_BARS : [...SCENE_LENGTH_BARS, scene.bars].sort((a, b) => a - b);
      for (const b of choices) {
        const o = document.createElement("option");
        o.value = String(b);
        o.textContent = `${b}b`;
        lenSel.appendChild(o);
      }
      lenSel.value = String(scene.bars);
      lenSel.addEventListener("change", () => bank.setSceneBars(scene.id, Number(lenSel.value)));

      const holdBtn = btn("icon:infinity", "Hold in Song mode: wait for Next before advancing", () => bank.setSceneHold(scene.id, !scene.hold), "wam-scn-row-btn wam-scn-hold");
      holdBtn.toggleAttribute("data-active", !!scene.hold);

      const tools = document.createElement("td");
      tools.className = "wam-scn-tools";
      tools.append(
        lenSel,
        holdBtn,
        btn("icon:copy", "Duplicate scene row below", () => bank.duplicate(scene.id)),
        btn("icon:circle", "Overwrite this scene with what's playing now", () => this._actions.recapture?.(scene.id), "wam-scn-row-btn wam-scn-edit-only"),
        btn("icon:arrow-up", "Move up", () => bank.move(scene.id, -1), "wam-scn-row-btn wam-scn-edit-only"),
        btn("icon:arrow-down", "Move down", () => bank.move(scene.id, 1), "wam-scn-row-btn wam-scn-edit-only"),
        btn("icon:x", "Delete scene", () => bank.remove(scene.id), "wam-scn-row-btn wam-scn-edit-only"),
      );
      tr.appendChild(tools);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    scroll.appendChild(table);
    frag.appendChild(scroll);
    this.replaceChildren(frag);
    this.setStatus({ bars: this._bars });
  }

  _clearDrag() {
    this._drag = null;
    for (const el of this.querySelectorAll("[data-drop]")) el.removeAttribute("data-drop");
  }

  _readDrag(e) {
    if (this._drag) return this._drag;
    const sceneId = e.dataTransfer?.getData("text/wam-scene");
    return sceneId ? { sceneId } : null;
  }
}

if (!customElements.get("wam-scene-grid")) customElements.define("wam-scene-grid", WamSceneGrid);
