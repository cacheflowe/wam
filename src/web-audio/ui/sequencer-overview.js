/**
 * <wam-sequencer-overview> — mirrors the Launchpad Mini MK3
 * (midi/launchpad-sequencer.js) on screen, and works without one.
 *
 * Shares the normalized MIDI panel anatomy from `ui/midi-head.js`:
 *   Row 1 (`.wam-midi-head`): Title + `[Steps | Jam]` tabs + `● Connected` / `Virtual` pill
 *   Row 2 (`.wam-midi-sub`):  Mode & Launchpad window summary + `▲` / `▼` scroll chips
 *   Row 3 (`.wam-midi-frame`): <wam-step-matrix window> (Steps), <wam-jam-pads window> (Jam)
 *                              or the scene launcher (Scenes)
 *
 * The step matrix and jam pads are standalone components shared with the
 * playground's Pads / Grid sheets; this element only adds the Launchpad chrome.
 *
 * Usage: el.driver = launchpadSequencer;
 */
import { MODES } from "../midi/launchpad-sequencer.js";
import { padNumber, SIDE } from "../midi/launchpad-mini-mk3.js";
import { MIDI_HEAD_CSS, MIDI_FOCUS_EVENT, setMidiStatus } from "./midi-head.js";
import { icon, iconLabel } from "./icons.js";
import { injectThemeCSS } from "./theme-css.js";
import "./step-matrix.js";
import "./jam-pads.js";

const CSS = /* css */ `
  wam-sequencer-overview { display: block; font-size: 0.68rem; line-height: 1.2; color: var(--wam-text-primary, #c8c8e0); }
  @container wam-midi (min-width: 600px) {
    .wam-so-row { grid-template-columns: 120px 1fr 34px; padding: 5px 6px; gap: 8px; }
    .wam-so-cell { height: 26px; }
    .wam-so-mute { font-size: 0.8rem; padding: 4px 0; }
    .wam-so-pad { font-size: 0.85rem; padding: 8px 10px; }
    .wam-so-subpad { font-size: 0.74rem; }
    .wam-so-scenes { max-width: min(72vh, 100%) !important; margin: 0 auto; gap: 6px !important; }
  }
  @container wam-midi (min-width: 900px) {
    .wam-so-row { grid-template-columns: 148px 1fr 40px; padding: 6px 8px; }
    .wam-so-cell { height: 34px; }
    .wam-so-mute { font-size: 0.88rem; }
    .wam-so-pad { font-size: 0.94rem; }
  }
`;

let cssInjected = false;

export class WamSequencerOverview extends HTMLElement {
  constructor() {
    super();
    this._driver = null;
    this._unsub = null;
    this._builtMode = null;
  }

  set driver(d) {
    if (d === this._driver) return;
    this._unsub?.();
    this._driver = d;
    if (this._matrix) this._matrix.driver = this._jam.driver = d;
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
          <button type="button" class="wam-midi-chip wam-midi-focus-btn" data-midi-focus="launchpad" title="Expand Launchpad Mini MK3 to full-screen focus mode">${icon("maximize")}</button>
        </span>
      </div>
      <div class="wam-midi-sub">
        <span class="wam-midi-info"></span>
      </div>
      <div class="wam-so-body wam-midi-frame">
        <wam-step-matrix window></wam-step-matrix>
        <wam-jam-pads window hidden></wam-jam-pads>
        <div class="wam-so-scenes-host" hidden></div>
      </div>`;
    this._body = this.querySelector(".wam-so-body");
    this._status = this.querySelector(".wam-midi-status");
    this._info = this.querySelector(".wam-midi-info");
    this._songBtn = this.querySelector("[data-lp-song]");
    this._swapBtn = this.querySelector("[data-lp-swap]");
    this._up = this.querySelector('[data-nav="-1"]');
    this._down = this.querySelector('[data-nav="1"]');
    this._tabs = [...this.querySelectorAll("[data-mode]")];
    this._pageBtns = [...this.querySelectorAll("[data-page]")];
    this._matrix = this.querySelector("wam-step-matrix");
    this._jam = this.querySelector("wam-jam-pads");
    this._scenesHost = this.querySelector(".wam-so-scenes-host");
    this._matrix.driver = this._jam.driver = this._driver;
    // pointerdown, not click: fires on touch contact (jam pads must feel instant)
    // and survives the frequent playhead repaints.
    this.addEventListener("pointerdown", (e) => this._handlePress(e));
  }

  _handlePress(e) {
    if (e.button > 0) return;
    const focusBtn = e.target.closest("[data-midi-focus]");
    if (focusBtn && this.contains(focusBtn)) {
      e.preventDefault();
      this.dispatchEvent(new CustomEvent(MIDI_FOCUS_EVENT, { bubbles: true, detail: { controller: "launchpad", el: this } }));
      return;
    }
    const d = this._driver;
    if (!d) return;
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
  }

  _showMode(mode) {
    this._builtMode = mode;
    this._matrix.hidden = mode !== MODES.STEPS;
    this._jam.hidden = mode !== MODES.JAM;
    this._scenesHost.hidden = mode !== MODES.SCENES;
    this._scenesHost.innerHTML = "";
    this._scenePads = [];
    if (mode === MODES.SCENES) this._buildScenes();
    // Children skip renders while hidden; paint the newly shown one now.
    if (mode === MODES.STEPS) this._matrix.render();
    if (mode === MODES.JAM) this._jam.render();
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
    this._scenesHost.appendChild(grid);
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

  render() {
    if (!this._built) return;
    const d = this._driver;
    const seqList = d?.instruments ?? [];
    const { mode = MODES.STEPS, offset = 0, size = 4, connected = false, dual = false, swapped = false } = d?.state ?? {};
    if (mode !== this._builtMode) this._showMode(mode);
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
  }
}

customElements.define("wam-sequencer-overview", WamSequencerOverview);
