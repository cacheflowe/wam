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
import { SCENE_QUANTIZE_BARS, cellKind } from "../global/scene-bank.js";
import { patternIndexForName, patternNameForIndex } from "../global/pattern-track.js";
import { injectThemeCSS } from "./theme-css.js";

let cssInjected = false;
function injectSceneGridCSS() {
  injectThemeCSS();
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
    .wam-scn-title { font-weight: 600; letter-spacing: .04em; text-transform: uppercase; font-size: .68rem; opacity: .8; margin-right: auto; }
    .wam-scn-head button, .wam-scn-head select, .wam-scn-row-btn {
      font: inherit; font-size: .7rem; margin: 0; width: auto;
      padding: 2px 8px; height: 22px; line-height: 1;
      background: var(--wam-bg-pill, #1d1f2c); color: inherit;
      border: 1px solid var(--wam-border-ctrl, #333650); border-radius: var(--wam-radius-ctrl, 4px);
      cursor: pointer;
    }
    .wam-scn-head select { padding: 0 4px; }
    .wam-scn-head button:hover, .wam-scn-row-btn:hover { border-color: var(--wam-border-ctrl-hover, #555a80); }
    .wam-scn-scroll { overflow-x: auto; max-width: 100%; }
    .wam-scn-table { border-collapse: separate; border-spacing: 2px; min-width: 100%; }
    .wam-scn-table th {
      font-weight: 500; font-size: .66rem; text-align: center; padding: 2px 4px;
      white-space: nowrap; max-width: 7em; overflow: hidden; text-overflow: ellipsis;
      border-bottom: 2px solid var(--trk, #555);
    }
    .wam-scn-table th.wam-scn-namecol { text-align: left; border-bottom-color: transparent; }
    .wam-scn-name { display: flex; align-items: center; gap: 4px; white-space: nowrap; }
    .wam-scn-name-text { min-width: 5em; max-width: 10em; overflow: hidden; text-overflow: ellipsis; cursor: text; }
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
    .wam-scn-tools { white-space: nowrap; }
    .wam-scn-tools .wam-scn-row-btn { padding: 0 5px; opacity: .6; }
    .wam-scn-tools .wam-scn-row-btn:hover { opacity: 1; }
    .wam-scn-empty { opacity: .6; padding: 6px 2px; }
    [data-scene-silent] wam-step-seq { opacity: .45; }
    /* "Out for this scene": dashed Mute outline (a real mute would cut the tails). */
    [data-scene-silent] .wam-mute-btn:not(.wam-muted) { outline: 1px dashed currentColor; outline-offset: -3px; }
  `;
  document.head.appendChild(style);
}

const btn = (text, title, onClick, cls = "wam-scn-row-btn") => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.textContent = text;
  b.title = title;
  b.addEventListener("click", onClick);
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
    this._onAnyChange = () => this.requestRender();
  }

  /**
   * @param {object} o
   * @param {import("../global/scene-bank.js").SceneBank} o.bank
   * @param {() => Array<{id:number, title:string, color:string, patternNames:string[]}>} o.getTracks
   * @param {(id:string, opts:{bars?:number}) => void} o.launch
   * @param {() => void} o.capture             new scene from the current state
   * @param {(trackId:number) => object} o.captureTrack  current cell for one track
   * @param {(id:string) => void} [o.recapture]  overwrite a scene with the current state
   */
  configure({ bank, getTracks, launch, capture, captureTrack, recapture }) {
    injectSceneGridCSS(); // the scene-silent styles on instrument panels apply even while the grid is hidden
    this._off?.();
    this._bank = bank;
    this._getTracks = getTracks ?? (() => []);
    this._actions = { launch, capture, captureTrack, recapture };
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
    const frag = document.createDocumentFragment();

    // Header
    const head = document.createElement("div");
    head.className = "wam-scn-head";
    const title = document.createElement("span");
    title.className = "wam-scn-title";
    title.textContent = "Scenes";
    const quant = document.createElement("select");
    quant.title = "Launch quantize: scenes switch on this bar boundary (Shift-click ▶ for the next bar)";
    for (const b of SCENE_QUANTIZE_BARS) {
      const o = document.createElement("option");
      o.value = String(b);
      o.textContent = b === 1 ? "1 bar" : `${b} bars`;
      quant.appendChild(o);
    }
    quant.value = String(bank.quantizeBars);
    quant.addEventListener("change", () => bank.setQuantize(Number(quant.value)));
    head.append(
      title,
      btn("● Capture", "New scene from what every track is playing now (patterns + sound)", () => this._actions.capture?.(), ""),
      quant,
    );
    if (bank.pending) head.append(btn("✕ Cancel", "Cancel the queued scene launch", () => bank.cancelPending(), ""));
    frag.appendChild(head);

    if (!bank.scenes.length) {
      const empty = document.createElement("div");
      empty.className = "wam-scn-empty";
      empty.textContent = "No scenes yet. Jam a section, then ● Capture it. Launch scenes with ▶; they switch on the bar boundary.";
      frag.appendChild(empty);
      this.replaceChildren(frag);
      return;
    }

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
    hr.appendChild(document.createElement("th"));
    const thead = document.createElement("thead");
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    bank.scenes.forEach((scene, row) => {
      const tr = document.createElement("tr");
      tr.toggleAttribute("data-current", bank.currentId === scene.id);
      tr.toggleAttribute("data-pending", bank.pending?.id === scene.id);

      const nameTd = document.createElement("td");
      const nameWrap = document.createElement("div");
      nameWrap.className = "wam-scn-name";
      const launchBtn = btn("▶", "Launch at the next quantize boundary (Shift: next bar)", (e) =>
        this._actions.launch?.(scene.id, e.shiftKey ? { bars: 1 } : {}),
      );
      launchBtn.classList.add("wam-scn-launch");
      const nameText = document.createElement("span");
      nameText.className = "wam-scn-name-text";
      nameText.textContent = `${row + 1} ${scene.name}`;
      nameText.title = "Double-click to rename";
      nameText.addEventListener("dblclick", () => {
        const next = prompt("Scene name", scene.name);
        if (next) bank.rename(scene.id, next.trim());
      });
      nameWrap.append(launchBtn, nameText);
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

      const tools = document.createElement("td");
      tools.className = "wam-scn-tools";
      tools.append(
        btn("●", "Overwrite this scene with what's playing now", () => this._actions.recapture?.(scene.id)),
        btn("↑", "Move up", () => bank.move(scene.id, -1)),
        btn("↓", "Move down", () => bank.move(scene.id, 1)),
        btn("✕", "Delete scene", () => bank.remove(scene.id)),
      );
      tr.appendChild(tools);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    scroll.appendChild(table);
    frag.appendChild(scroll);
    this.replaceChildren(frag);
  }
}

if (!customElements.get("wam-scene-grid")) customElements.define("wam-scene-grid", WamSceneGrid);
