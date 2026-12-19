/**
 * <wam-sequencer-overview> — mirrors the Launchpad Mini MK3
 * (midi/launchpad-sequencer.js) on screen, and works without one.
 *
 * Shares the normalized MIDI panel anatomy from `ui/midi-head.js`:
 *   Row 1 (`.wam-midi-head`): Title + `[Steps | Jam]` tabs + `● Connected` / `Virtual` pill
 *   Row 2 (`.wam-midi-sub`):  Mode & Launchpad window summary + `▲` / `▼` scroll chips
 *   Row 3 (`.wam-midi-frame`): Multi-track step rows or Jam pad grid
 *
 * Usage: el.driver = launchpadSequencer;
 */
import { MODES } from "../midi/launchpad-sequencer.js";
import { padNumber, SIDE } from "../midi/launchpad-mini-mk3.js";
import { MIDI_HEAD_CSS, setMidiStatus } from "./midi-head.js";
import { icon, iconLabel } from "./icons.js";
import { injectThemeCSS } from "./theme-css.js";

const CSS = /* css */ `
  wam-sequencer-overview { display: block; font-size: 0.68rem; line-height: 1.2; color: var(--wam-text-primary, #c8c8e0); }
  .wam-so-empty { opacity: .6; padding: 2px 4px; }

  /* Steps */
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
  .wam-so-steps { display: grid; grid-template-columns: repeat(8, 1fr) 4px repeat(8, 1fr); gap: 2px; }
  .wam-so-cell { height: 12px; border-radius: var(--wam-radius-ctrl, 2px); cursor: pointer;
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

  /* Jam */
  .wam-so-jam { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; }
  .wam-so-pad { aspect-ratio: 1.6; border-radius: var(--wam-radius-ctrl, 4px); cursor: pointer; display: flex; align-items: flex-end;
    padding: 3px 5px; box-sizing: border-box; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
    color: #fff; font-size: .62rem; border: 1px solid color-mix(in srgb, var(--c) 60%, #333344);
    background: color-mix(in srgb, var(--c) 28%, #1d1d27); transition: background 60ms, border-color 60ms;
    user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: manipulation; }
  .wam-so-pad:hover { border-color: #778; }
  .wam-so-pad[data-flash] { background: var(--c); color: #111; transition: none; }
  .wam-so-pad[data-focused] { border-color: #fff; }
  .wam-so-pad[data-silenced] { opacity: .35; }
  .wam-so-pad[data-off-page] { filter: saturate(.5); opacity: .55; }
  .wam-so-pad[data-off-page][data-silenced] { opacity: .2; }
  .wam-so-pad-quad { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: auto 1fr 1fr; gap: 2px;
    padding: 3px; align-items: stretch; }
  .wam-so-pad-title { grid-column: 1 / -1; font-size: .56rem; line-height: 1.1; overflow: hidden;
    white-space: nowrap; text-overflow: ellipsis; opacity: .9; }
  .wam-so-subpad { border-radius: var(--wam-radius-ctrl, 2px); display: flex; align-items: center; justify-content: center;
    font-size: .56rem; font-family: monospace; color: #e2e8f0;
    background: color-mix(in srgb, var(--c) 18%, #14141d); border: 1px solid color-mix(in srgb, var(--c) 45%, #2a2a3a);
    transition: background 60ms, color 60ms; }
  .wam-so-subpad:hover { border-color: #fff; }
  .wam-so-subpad[data-flash] { background: var(--c); color: #111; font-weight: 700; transition: none; }
`;

let cssInjected = false;

export class WamSequencerOverview extends HTMLElement {
  constructor() {
    super();
    this._driver = null;
    this._unsub = null;
    this._rows = [];
    this._list = [];
    this._builtMode = null;
    this._muteHeld = null; // instrument index whose M is being held
  }

  set driver(d) {
    if (d === this._driver) return;
    this._unsub?.();
    this._driver = d;
    if (this.isConnected) this._subscribe();
  }

  get driver() {
    return this._driver;
  }

  connectedCallback() {
    injectThemeCSS();
    if (!cssInjected) {
      const style = document.createElement("style");
      style.textContent = MIDI_HEAD_CSS + CSS;
      document.head.appendChild(style);
      cssInjected = true;
    }
    if (!this._built) this._build();
    this._subscribe();
  }

  disconnectedCallback() {
    this._unsub?.();
    this._unsub = null;
    this._releaseMute();
  }

  _subscribe() {
    this._unsub?.();
    this._unsub = this._driver?.subscribe(() => this.render()) ?? null;
    this.render();
  }

  _build() {
    this._built = true;
    this.innerHTML = `
      <div class="wam-midi-head">
        <span class="wam-midi-head-title">Launchpad Mini MK3</span>
        <span class="wam-midi-status"></span>
      </div>
      <div class="wam-midi-toolbar">
        <span class="wam-midi-tabs">
          <button type="button" class="wam-midi-tab" data-mode="${MODES.STEPS}" title="Step sequences">Steps</button>
          <button type="button" class="wam-midi-tab" data-mode="${MODES.JAM}" title="Jam pads: tap to play each instrument (Launchpad: Drums button)">Jam</button>
          <button type="button" class="wam-midi-tab" data-mode="${MODES.SCENES}" data-scenes-tab title="Scene launcher: rows = scenes, columns = tracks (Launchpad: Keys button). Needs at least one scene.">Scenes</button>
        </span>
        <span class="wam-midi-actions">
          <button type="button" class="wam-midi-chip" data-lp-song hidden title="Launchpad User: start song / advance to next block">${iconLabel("skip-forward", "Next")}</button>
          <button type="button" class="wam-midi-chip" data-lp-swap hidden title="Swap Left (steps 1–8) and Right (steps 9–16) Launchpads">Swap L${icon("arrow-left-right")}R</button>
          <span class="wam-midi-group">
            <button type="button" class="wam-midi-chip" data-page="-1" hidden title="Scroll tracks left (Launchpad left arrow)">${icon("chevron-left")}</button>
            <button type="button" class="wam-midi-chip" data-page="1" hidden title="Scroll tracks right (Launchpad right arrow)">${icon("chevron-right")}</button>
            <button type="button" class="wam-midi-chip" data-nav="-1" title="Scroll the Launchpad window up (Launchpad up arrow)">${icon("chevron-up")}</button>
            <button type="button" class="wam-midi-chip" data-nav="1" title="Scroll the Launchpad window down (Launchpad down arrow)">${icon("chevron-down")}</button>
          </span>
        </span>
      </div>
      <div class="wam-midi-sub">
        <span class="wam-midi-info"></span>
      </div>
      <div class="wam-so-body wam-midi-frame"></div>`;
    this._body = this.querySelector(".wam-so-body");
    this._status = this.querySelector(".wam-midi-status");
    this._info = this.querySelector(".wam-midi-info");
    this._songBtn = this.querySelector("[data-lp-song]");
    this._swapBtn = this.querySelector("[data-lp-swap]");
    this._up = this.querySelector('[data-nav="-1"]');
    this._down = this.querySelector('[data-nav="1"]');
    this._tabs = [...this.querySelectorAll("[data-mode]")];
    this._pageBtns = [...this.querySelectorAll("[data-page]")];
    // pointerdown, not click: fires on touch contact (jam pads must feel instant)
    // and survives the frequent playhead repaints.
    this.addEventListener("pointerdown", (e) => this._handlePress(e));
    for (const ev of ["pointerup", "pointercancel"]) document.addEventListener(ev, () => this._releaseMute());
    this.addEventListener("contextmenu", (e) => {
      if (e.target.closest(".wam-so-mute, .wam-so-pad")) e.preventDefault();
    });
  }

  _handlePress(e) {
    const d = this._driver;
    if (!d || e.button > 0) return;
    const swapBtn = e.target.closest("[data-lp-swap]");
    if (swapBtn) {
      d.swapUnits?.();
      return;
    }
    const songBtn = e.target.closest("[data-lp-song]");
    if (songBtn) {
      d.songAction?.();
      return;
    }
    const nav = e.target.closest("[data-nav]");
    if (nav) {
      if (!nav.disabled) d.scroll(Number(nav.dataset.nav));
      return;
    }
    const pg = e.target.closest("[data-page]");
    if (pg) return d.page(Number(pg.dataset.page));
    const tab = e.target.closest("[data-mode]");
    if (tab) return tab.dataset.mode === MODES.SCENES ? (d.mode === MODES.SCENES ? undefined : d.toggleScenes()) : d.setMode(tab.dataset.mode);
    const scn = e.target.closest("[data-scene-row]");
    if (scn) return d.launchScene(Number(scn.dataset.sceneRow));
    const sub = e.target.closest(".wam-so-subpad");
    if (sub) {
      const pad = sub.closest(".wam-so-pad");
      const r = pad ? this._rows[Number(pad.dataset.index)] : null;
      if (!r) return;
      const subIdx = Number(sub.dataset.sub);
      if (r.seqIdx >= 0) return d.jam(r.seqIdx, subIdx);
      if (typeof r.ctrl.jamSlot === "function") return r.ctrl.jamSlot(subIdx);
      return this._focusCtrl(r.ctrl);
    }
    const pad = e.target.closest(".wam-so-pad");
    if (pad) {
      const r = this._rows[Number(pad.dataset.index)];
      if (!r) return;
      if (r.seqIdx >= 0) return d.jam(r.seqIdx);
      if (r.ctrl.jam) return r.ctrl.jam();
      return this._focusCtrl(r.ctrl);
    }
    const rowEl = e.target.closest(".wam-so-row");
    if (!rowEl) return;
    const r = this._rows[Number(rowEl.dataset.index)];
    if (!r) return;
    const cell = e.target.closest("[data-step]");
    if (cell && r.seqIdx >= 0) return d.toggleStep(r.seqIdx, Number(cell.dataset.step));
    if (e.target.closest(".wam-so-mute")) {
      if (r.seqIdx >= 0) {
        this._muteHeld = r.seqIdx;
        return d.muteDown(r.seqIdx); // tap = mute, hold = solo (released in _releaseMute)
      }
      r.ctrl.toggleMute?.();
      return d.requestRefresh?.();
    }
    if (e.target.closest(".wam-so-name, .wam-so-noseq")) return this._focusCtrl(r.ctrl);
  }

  _focusCtrl(ctrl) {
    if (!ctrl) return;
    if (ctrl.focused && !ctrl.collapsed) {
      ctrl.scrollIntoView?.({ block: "start", behavior: "smooth" });
      return;
    }
    ctrl.dispatchEvent(new CustomEvent("wam-instrument-focus", { bubbles: true, detail: { controls: ctrl } }));
  }

  _releaseMute() {
    if (this._muteHeld == null) return;
    const idx = this._muteHeld;
    this._muteHeld = null;
    this._driver?.muteUp(idx);
  }

  _rebuild(list, seqList, mode) {
    this._list = list;
    this._builtMode = mode;
    this._body.innerHTML = "";
    this._rows = [];
    if (!list.length) {
      this._body.innerHTML = `<div class="wam-so-empty">Add an instrument to see its sequence here.</div>`;
      return;
    }
    if (mode === MODES.JAM) return this._buildJam(list, seqList);
    if (mode === MODES.SCENES) return this._buildScenes();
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
      const cells = [];
      let mid;
      if (seqIdx >= 0) {
        const steps = document.createElement("div");
        steps.className = "wam-so-steps";
        for (let i = 0; i < 16; i++) {
          if (i === 8) {
            const gap = document.createElement("span");
            gap.className = "wam-so-gap";
            steps.appendChild(gap);
          }
          const c = document.createElement("span");
          c.className = "wam-so-cell";
          c.dataset.step = i;
          c.title = `Step ${i + 1}`;
          steps.appendChild(c);
          cells.push(c);
        }
        mid = steps;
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
      this._body.appendChild(row);
      return { ctrl, seqIdx, row, cells, mute };
    });
  }

  /** 8×8 scene pads + side column, painted from the driver's own LED frame so the screen matches the device. */
  _buildScenes() {
    const grid = document.createElement("div");
    grid.className = "wam-so-scenes";
    grid.style.cssText = "display:grid;grid-template-columns:repeat(8,1fr) 1.4em;gap:3px;max-width:26em";
    this._scenePads = [];
    this._sceneSides = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = document.createElement("div");
        p.dataset.sceneRow = r;
        p.style.cssText = "aspect-ratio:1;border-radius:3px;cursor:pointer;background:#000";
        grid.appendChild(p);
        this._scenePads.push(p);
      }
      const s = document.createElement("div");
      s.dataset.sceneRow = r;
      s.title = "Launch this scene";
      s.style.cssText = "border-radius:50%;cursor:pointer;align-self:center;aspect-ratio:1;background:#000";
      grid.appendChild(s);
      this._sceneSides.push(s);
    }
    this._body.appendChild(grid);
  }

  _paintScenes(d) {
    if (!this._scenePads?.length) return;
    const f = d.frame(0);
    const css = (rgb) => (rgb ? `rgb(${rgb.map((v) => Math.min(255, v * 2)).join(",")})` : "#000");
    this._scenePads.forEach((p, i) => {
      p.style.background = css(f.get(padNumber(Math.floor(i / 8), i % 8)));
      p.dataset.sceneRow = d.offset + Math.floor(i / 8);
    });
    this._sceneSides.forEach((s, r) => {
      s.style.background = css(f.get(SIDE[r]));
      s.dataset.sceneRow = d.offset + r;
    });
  }

  _buildJam(list, seqList) {
    const grid = document.createElement("div");
    grid.className = "wam-so-jam";
    this._rows = list.map((ctrl, index) => {
      const seqIdx = seqList.indexOf(ctrl);
      const pad = document.createElement("div");
      pad.className = "wam-so-pad";
      pad.dataset.index = index;
      pad.style.setProperty("--c", ctrl.color ?? "#0f0");
      if ((ctrl.jamSlotCount ?? 1) > 1 && typeof ctrl.jamSlot === "function") {
        pad.classList.add("wam-so-pad-quad");
        const title = document.createElement("span");
        title.className = "wam-so-pad-title";
        title.textContent = ctrl.trackTitle ?? `Slot ${index + 1}`;
        pad.appendChild(title);
        const labels = ctrl.jamSlotLabels ?? ["1", "2", "3", "4"];
        const subpads = Array.from({ length: 4 }, (_, s) => {
          const sp = document.createElement("span");
          sp.className = "wam-so-subpad";
          sp.dataset.sub = String(s);
          sp.textContent = labels[s] ?? String(s + 1);
          sp.title = `Jam ${title.textContent} · ${sp.textContent}`;
          pad.appendChild(sp);
          return sp;
        });
        grid.appendChild(pad);
        return { ctrl, seqIdx, pad, subpads };
      }
      pad.textContent = ctrl.trackTitle ?? `Slot ${index + 1}`;
      pad.title = seqIdx >= 0 || ctrl.jam ? `Jam ${pad.textContent}` : `Jump to ${pad.textContent}`;
      grid.appendChild(pad);
      return { ctrl, seqIdx, pad };
    });
    this._body.appendChild(grid);
  }

  render() {
    if (!this._built) return;
    const d = this._driver;
    const seqList = d?.instruments ?? [];
    const list = d?.allInstruments ?? seqList;
    const { mode = MODES.STEPS, offset = 0, size = 4, connected = false, dual = false, swapped = false } = d?.state ?? {};
    if (mode !== this._builtMode || list.length !== this._list.length || list.some((c, i) => c !== this._list[i])) {
      this._rebuild(list, seqList, mode);
    }
    const last = Math.min(seqList.length, offset + size) - 1;

    setMidiStatus(this._status, connected, dual ? "Connected ×2" : undefined);
    if (this._swapBtn) {
      this._swapBtn.hidden = !dual;
      this._swapBtn.toggleAttribute("data-active", swapped);
      this._swapBtn.toggleAttribute("data-on", swapped);
    }
    const scenesMode = mode === MODES.SCENES;
    if (this._songBtn) {
      const st = d?.songState;
      const showSong = (scenesMode && st?.hasBlocks) || (!dual && st?.playing);
      this._songBtn.hidden = !showSong;
      this._songBtn.innerHTML = st?.advancing
        ? iconLabel("skip-forward", "Next…")
        : st?.holding
          ? iconLabel("skip-forward", "Next (hold)")
          : st?.playing
            ? iconLabel("skip-forward", "Next")
            : iconLabel("play", "Song");
      this._songBtn.toggleAttribute("data-active", !!(st?.playing || st?.armed));
      this._songBtn.toggleAttribute("data-on", !!(st?.playing || st?.armed));
    }
    for (const b of this._pageBtns) b.hidden = !scenesMode;
    const sceneTab = this._tabs.find((t) => t.dataset.mode === MODES.SCENES);
    if (sceneTab) sceneTab.hidden = !scenesMode && !(d?.sceneCount > 0);
    if (scenesMode) {
      for (const t of this._tabs) {
        const active = t.dataset.mode === mode;
        t.toggleAttribute("data-active", active);
        t.toggleAttribute("data-on", active);
      }
      const n = d.sceneCount;
      this._up.disabled = offset <= 0;
      this._down.disabled = offset + size >= n;
      if (this._info) this._info.innerHTML = `Scenes · <b>${offset + 1}–${Math.max(offset + 1, Math.min(n, offset + size))}</b> of ${n} · click a pad or side dot to launch`;
      this._paintScenes(d);
      return;
    }
    this._up.disabled = offset <= 0;
    this._down.disabled = offset + size >= seqList.length;
    for (const t of this._tabs) {
      const active = t.dataset.mode === mode;
      t.toggleAttribute("data-active", active);
      t.toggleAttribute("data-on", active);
    }

    if (this._info) {
      if (mode === MODES.JAM) {
        this._info.textContent = dual
          ? "2× Launchpad Jam · Tap pads to trigger (up to 32 tracks)"
          : "Jam pads · Tap to trigger (instant stopped, next step playing)";
      } else if (seqList.length > 0) {
        const prefix = dual ? "2× Launchpad (1–8 | 9–16)" : "Steps";
        this._info.innerHTML = `${prefix} · Window <b>${offset + 1}–${Math.max(offset + 1, last + 1)}</b> of ${seqList.length} · Hold M = solo`;
      } else {
        this._info.textContent = "Steps · Click a track name to focus";
      }
    }

    const anySoloed = list.some((c) => c.soloed);
    for (const r of this._rows) {
      const inWin = r.seqIdx >= 0 && r.seqIdx >= offset && r.seqIdx <= last;
      const silenced = d?.isSilenced ? d.isSilenced(r.ctrl, anySoloed) : !!(r.ctrl.muted || (anySoloed && !r.ctrl.soloed));
      const flashing = !!d?.isFlashing?.(r.ctrl);
      if (r.pad) {
        r.pad.toggleAttribute("data-flash", r.subpads ? false : flashing);
        r.pad.toggleAttribute("data-focused", !!r.ctrl.focused);
        r.pad.toggleAttribute("data-silenced", silenced);
        r.pad.toggleAttribute("data-off-page", !inWin && !!connected);
        if (r.subpads) {
          const labels = r.ctrl.jamSlotLabels ?? ["1", "2", "3", "4"];
          r.subpads.forEach((sp, s) => {
            sp.textContent = labels[s] ?? String(s + 1);
            sp.toggleAttribute("data-flash", !!d?.isFlashing?.(r.ctrl, s));
          });
        }
        continue;
      }
      r.row.toggleAttribute("data-win", inWin);
      r.row.toggleAttribute("data-win-first", inWin && r.seqIdx === offset);
      r.row.toggleAttribute("data-win-last", inWin && r.seqIdx === last);
      r.row.toggleAttribute("data-focused", !!r.ctrl.focused);
      r.row.toggleAttribute("data-flash", flashing);
      r.row.toggleAttribute("data-muted", !!r.ctrl.muted);
      r.row.toggleAttribute("data-scene-silent", !!r.ctrl.sceneSilent);
      r.row.toggleAttribute("data-soloed", !!r.ctrl.soloed);
      r.row.toggleAttribute("data-silenced", silenced);
      r.mute.textContent = r.ctrl.soloed ? "S" : "M";
      if (r.seqIdx >= 0) {
        const steps = r.ctrl.sequencer?.steps ?? [];
        const page = r.ctrl.sequencer?.pageOffset ?? 0; // the bar shown in the step grid
        const head = d?.playheadOf(r.ctrl) ?? -1;
        r.cells.forEach((c, s) => {
          const i = page + s;
          c.toggleAttribute("data-on", !!steps[i]?.active);
          c.toggleAttribute("data-head", i === head);
          c.style.visibility = i < steps.length ? "" : "hidden";
        });
      }
    }
  }
}

customElements.define("wam-sequencer-overview", WamSequencerOverview);
