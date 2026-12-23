/**
 * UI Component Library (`#ui-library`) — Interactive workbench and showcase for
 * all reusable WAM UI components, design tokens, themes, and multi-touch testing.
 *
 * Route: `#ui-library`
 */
import "../web-audio/ui/slider.js";
import "../web-audio/ui/filter-sweep.js";
import "../web-audio/ui/transport.js";
import "../web-audio/ui/step-seq.js";
import "../web-audio/ui/piano-roll.js";
import "../web-audio/ui/drawer.js";
import "../web-audio/ui/instrument-source-picker.js";
import "../web-audio/fx/fx-unit.js";
import { injectControlsCSS, createSection, createCtrl, enumStack } from "../web-audio/ui/controls-factory.js";
import { injectUiKitCSS } from "../web-audio/ui/ui-kit-css.js";
import { WAM_THEMES, applyTheme, getTheme, initTheme } from "../web-audio/ui/theme-css.js";
import { confirmPopover, alertPopover, promptPopover } from "../web-audio/ui/confirm-popover.js";
import { drawHighResWaveform, wireWaveformHandles } from "../web-audio/ui/waveform-trim.js";
import { installSelectTouchScrub } from "../web-audio/ui/drag-control.js";
import { getUiSoundsEnabled, setUiSoundsEnabled, playUiSound } from "../web-audio/ui/ui-sounds.js";
import { scaleNoteOptions } from "../web-audio/global/scales.js";
import { Events } from "../web-audio/global/events.js";
import { startUndoRecording } from "../web-audio/global/undo-recorder.js";
import { undoHistory } from "../web-audio/global/undo-history.js";
import { INSTRUMENTS, createInstrument, controlsOptions } from "../web-audio/instruments/registry.js";
import { icon, iconLabel, iconNames, setIcon } from "../web-audio/ui/icons.js";

const ACCENT_SWATCHES = Object.freeze([
  { id: "acid", label: "Acid", color: "#8f0" },
  { id: "poly", label: "Poly", color: "#7cf" },
  { id: "kick", label: "Kick", color: "#f66" },
  { id: "snare", label: "Snare", color: "#f80" },
  { id: "pad", label: "Pad", color: "#c8f" },
  { id: "neutral", label: "Neutral", color: "#e2e8f0" },
]);

const CATEGORIES = Object.freeze([
  { id: "all", label: "All" },
  { id: "tokens", label: "Tokens" },
  { id: "icons", label: "Icons" },
  { id: "controls", label: "Controls" },
  { id: "kit", label: "Kit & Overlays" },
  { id: "transport-fx", label: "Transport & FX" },
  { id: "sequencers", label: "Sequencers" },
  { id: "instrument", label: "Instrument" },
  { id: "multitouch", label: "Multi-Touch" },
]);

const TOKEN_SWATCHES = Object.freeze([
  "--wam-bg-app",
  "--wam-bg-panel",
  "--wam-bg-surface",
  "--wam-bg-section",
  "--wam-bg-elevated",
  "--wam-bg-input",
  "--wam-bg-well",
  "--wam-border-panel",
  "--wam-border-ctrl",
  "--wam-text-primary",
  "--wam-text-secondary",
  "--wam-text-muted",
  "--wam-ui-accent",
  "--wam-danger-text",
]);

function makeSyntheticWaveform(bins = 512) {
  const peaks = new Float32Array(bins);
  const rms = new Float32Array(bins);
  for (let i = 0; i < bins; i++) {
    const t = i / bins;
    const hit = Math.exp(-((t * 4) % 1) * 6.5);
    const mod = 0.25 + 0.75 * Math.abs(Math.sin(i * 0.19) * Math.cos(i * 0.043));
    const p = Math.min(1, 0.08 + hit * 0.72 + mod * 0.2);
    peaks[i] = p;
    rms[i] = p * 0.58;
  }
  return { peaks, rms };
}

function makeDemoSteps() {
  const notes = [29, 29, 41, 29, 32, 29, 36, 39, 29, 29, 44, 41, 36, 34, 32, 29];
  return notes.map((note, i) => ({
    active: i % 2 === 0 || i === 5 || i === 11 || i === 15,
    note,
    accent: i === 0 || i === 8 || i === 10,
    probability: i === 15 ? 0.75 : 1,
    ratchet: i === 10 ? 2 : 1,
    conditions: "off",
    length: i === 2 || i === 10 ? 2 : 1,
  }));
}

let _cssInjected = false;
function injectUiLibraryCSS() {
  if (_cssInjected || typeof document === "undefined") return;
  _cssInjected = true;
  const s = document.createElement("style");
  s.dataset.wamUiLibrary = "";
  s.textContent = /* css */ `
    ui-library {
      display: block;
      min-height: 100vh;
      background: var(--wam-bg-app, #0c0d14);
      color: var(--wam-text-primary, #e2e8f0);
      font-family: var(--wam-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
      text-align: left;
      padding-bottom: 48px;
      --slider-accent: #8f0;
      --fx-accent: #8f0;
      --seq-color: #8f0;
    }
    .uil-topbar {
      position: sticky;
      top: 0;
      z-index: 40;
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 8px 14px;
      background: color-mix(in srgb, var(--wam-bg-surface, #12121e) 94%, transparent);
      backdrop-filter: blur(8px);
      border-bottom: 1px solid var(--wam-border-panel, #28283e);
    }
    .uil-topbar-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .uil-title {
      font-size: 0.92rem;
      font-weight: 700;
      letter-spacing: 0.04em;
      margin: 0;
      color: var(--wam-text-primary, #fff);
    }
    .uil-spacer { flex: 1 1 auto; }
    .uil-tool-group {
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .uil-tool-label {
      font-size: 0.65rem;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--wam-text-muted, #8892b0);
    }
    .uil-swatches {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .uil-swatch {
      all: unset;
      width: 16px;
      height: 16px;
      border-radius: 999px;
      cursor: pointer;
      border: 2px solid transparent;
      box-sizing: border-box;
      transition: transform 0.1s, border-color 0.12s;
    }
    .uil-swatch:hover { transform: scale(1.12); }
    .uil-swatch[data-active] {
      border-color: var(--wam-text-primary, #fff);
      transform: scale(1.1);
    }
    .uil-filter-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
    }
    .uil-status-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      font-size: 0.68rem;
      color: var(--wam-text-secondary, #9aa3c2);
      padding: 4px 8px;
      border-radius: var(--wam-radius-ctrl, 4px);
      background: var(--wam-bg-well, #0a0a12);
      border: 1px solid var(--wam-border-panel, #24243a);
    }
    .uil-status-bar strong {
      color: var(--slider-accent, var(--wam-ui-accent, #8f0));
      font-weight: 600;
    }
    .uil-main {
      max-width: 1320px;
      margin: 0 auto;
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .uil-card {
      background: var(--wam-bg-panel, #14141e);
      border: 1px solid var(--wam-border-panel, #28283e);
      border-radius: var(--wam-radius-panel, 6px);
      padding: 10px 12px 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin: 0;
    }
    .uil-card[hidden] { display: none !important; }
    .uil-card-head {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      border-bottom: 1px solid var(--wam-border-divider, #222238);
      padding-bottom: 6px;
    }
    .uil-card-title {
      margin: 0;
      font-size: 0.82rem;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: var(--slider-accent, var(--wam-ui-accent, #7cf));
    }
    .uil-card-meta {
      font-size: 0.66rem;
      color: var(--wam-text-muted, #8892b0);
    }
    .uil-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 10px;
      align-items: start;
    }
    .uil-subbox {
      background: var(--wam-bg-surface, #11121a);
      border: 1px solid var(--wam-border-panel, #242436);
      border-radius: var(--wam-radius-section, 5px);
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .uil-subbox-title {
      font-size: 0.66rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.07em;
      color: var(--wam-text-secondary, #9aa3c2);
      margin: 0;
    }
    .uil-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
    }
    .uil-token-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
      gap: 6px;
    }
    .uil-token-chip {
      display: flex;
      align-items: center;
      gap: 7px;
      padding: 5px 7px;
      border-radius: var(--wam-radius-ctrl, 4px);
      background: var(--wam-bg-well, #0a0a12);
      border: 1px solid var(--wam-border-panel, #242436);
      font-size: 0.65rem;
    }
    .uil-token-dot {
      width: 16px;
      height: 16px;
      flex: none;
      border-radius: 3px;
      border: 1px solid rgba(255, 255, 255, 0.2);
    }
    .uil-tier-demo {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: flex-end;
    }
    .uil-tier-box {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 0 10px;
      border: 1px dashed var(--slider-accent, #7cf);
      border-radius: var(--wam-radius-ctrl, 4px);
      background: var(--wam-bg-well, #0a0a12);
      font-size: 0.66rem;
      color: var(--wam-text-secondary, #9aa3c2);
    }
    .uil-wave-wrap {
      position: relative;
      height: 76px;
      border-radius: var(--wam-radius-ctrl, 4px);
      border: 1px solid var(--wam-border-ctrl, #33334c);
      background: var(--wam-bg-well, #0a0a12);
      overflow: hidden;
      cursor: ew-resize;
      touch-action: none;
    }
    .uil-wave-canvas {
      display: block;
      width: 100%;
      height: 100%;
    }
    .uil-mt-pad-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 14px;
      align-items: center;
      padding: 10px;
      border-radius: var(--wam-radius-section, 5px);
      background: var(--wam-bg-well, #0a0a12);
      border: 1px dashed var(--wam-border-ctrl, #33334c);
    }
    .uil-mt-pad {
      min-width: 68px;
      height: 44px;
      touch-action: none;
    }
    .uil-mt-readout {
      font-size: 0.7rem;
      padding: 6px 8px;
      border-radius: var(--wam-radius-ctrl, 4px);
      background: var(--wam-bg-surface, #12121e);
      border: 1px solid var(--wam-border-panel, #242436);
      color: var(--wam-text-secondary, #9aa3c2);
      min-height: 28px;
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }
    .uil-mt-chip {
      padding: 2px 6px;
      border-radius: var(--wam-radius-pill, 999px);
      background: color-mix(in srgb, var(--slider-accent, #8f0) 18%, transparent);
      border: 1px solid var(--slider-accent, #8f0);
      color: var(--wam-text-primary, #fff);
      font-size: 0.65rem;
    }
    .uil-icon-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
      gap: 6px;
    }
    .uil-icon-tile {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 10px 6px;
      border-radius: var(--wam-radius-ctrl, 4px);
      background: var(--wam-bg-surface, #12121e);
      border: 1px solid var(--wam-border-panel, #242436);
      color: var(--wam-text-primary, #dbe2f4);
      font-size: 0.62rem;
      text-align: center;
    }
    .uil-icon-tile wam-icon {
      color: var(--slider-accent, #8f0);
    }
    .uil-icon-name {
      color: var(--wam-text-secondary, #9aa3c2);
      word-break: break-word;
    }
    .uil-icon-align-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
  `;
  document.head.appendChild(s);
}

export default class UiLibraryApp extends HTMLElement {
  constructor() {
    super();
    this._built = false;
    this._ctx = null;
    this._activeCategory = "all";
    this._activeAccent = ACCENT_SWATCHES[0].color;
    this._activePointers = new Map();
    this._cleanups = [];
    this._instCtrl = null;
    this._inst = null;
    this._wfDispose = null;
  }

  connectedCallback() {
    initTheme();
    injectControlsCSS();
    injectUiKitCSS();
    injectUiLibraryCSS();
    installSelectTouchScrub(document);

    if (!document.querySelector("wam-value-hud")) {
      document.body.appendChild(document.createElement("wam-value-hud"));
    }
    startUndoRecording(document);

    if (!this._ctx && typeof AudioContext === "function") {
      try {
        this._ctx = new AudioContext();
      } catch {
        this._ctx = null;
      }
    }

    if (!this._built) {
      this._build();
      this._built = true;
    }
    this._attachListeners();
  }

  disconnectedCallback() {
    for (const fn of this._cleanups) fn();
    this._cleanups = [];
    this._wfDispose?.();
    this._wfDispose = null;
    this._teardownInstrument();
    this._activePointers.clear();
  }

  _teardownInstrument() {
    if (this._instCtrl) {
      this._instCtrl.remove();
      this._instCtrl = null;
    }
    if (this._inst) {
      this._inst.destroy?.();
      this._inst = null;
    }
  }

  _on(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    this._cleanups.push(() => target.removeEventListener(type, fn, opts));
  }

  _build() {
    this.innerHTML = "";
    this.style.setProperty("--slider-accent", this._activeAccent);
    this.style.setProperty("--fx-accent", this._activeAccent);
    this.style.setProperty("--seq-color", this._activeAccent);

    // ---- Top bar ----
    const topbar = document.createElement("header");
    topbar.className = "uil-topbar";

    const row1 = document.createElement("div");
    row1.className = "uil-topbar-row";

    const backLink = document.createElement("a");
    backLink.href = "#";
    backLink.className = "wam-btn";
    setIcon(backLink, "arrow-left", "wam");

    const title = document.createElement("h1");
    title.className = "uil-title";
    title.textContent = "UI Component Library";

    const pgLink = document.createElement("a");
    pgLink.href = "#playground-app";
    pgLink.className = "wam-btn";
    pgLink.textContent = "Playground";

    const spacer = document.createElement("span");
    spacer.className = "uil-spacer";

    // Theme picker
    const themeWrap = document.createElement("div");
    themeWrap.className = "uil-tool-group";
    const themeLbl = document.createElement("span");
    themeLbl.className = "uil-tool-label";
    themeLbl.textContent = "Theme";
    this._themeSelect = document.createElement("select");
    this._themeSelect.className = "wam-select";
    this._themeSelect.dataset.uilTheme = "";
    for (const t of WAM_THEMES) {
      const opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = t.label;
      this._themeSelect.appendChild(opt);
    }
    this._themeSelect.value = getTheme();
    this._themeSelect.addEventListener("change", () => applyTheme(this._themeSelect.value));
    themeWrap.append(themeLbl, this._themeSelect);

    // Accent picker
    const swatchWrap = document.createElement("div");
    swatchWrap.className = "uil-tool-group";
    const swatchLbl = document.createElement("span");
    swatchLbl.className = "uil-tool-label";
    swatchLbl.textContent = "Accent";
    const swatchRow = document.createElement("div");
    swatchRow.className = "uil-swatches";
    this._swatchBtns = [];
    for (const s of ACCENT_SWATCHES) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "uil-swatch";
      b.style.background = s.color;
      b.title = `${s.label} (${s.color})`;
      b.dataset.accent = s.color;
      b.toggleAttribute("data-active", s.color === this._activeAccent);
      b.addEventListener("click", () => this.setAccent(s.color));
      swatchRow.appendChild(b);
      this._swatchBtns.push(b);
    }
    swatchWrap.append(swatchLbl, swatchRow);

    // UI Sounds toggle
    this._soundsBtn = document.createElement("button");
    this._soundsBtn.type = "button";
    this._soundsBtn.className = "wam-btn";
    this._soundsBtn.dataset.uilSounds = "";
    const syncSoundsBtn = () => {
      const on = getUiSoundsEnabled();
      this._soundsBtn.textContent = on ? "UI SFX: On" : "UI SFX: Off";
      this._soundsBtn.toggleAttribute("data-active", on);
    };
    syncSoundsBtn();
    this._soundsBtn.addEventListener("click", () => {
      setUiSoundsEnabled(!getUiSoundsEnabled());
      syncSoundsBtn();
    });

    // Global undo/redo
    this._undoBtn = document.createElement("button");
    this._undoBtn.type = "button";
    this._undoBtn.className = "wam-btn";
    setIcon(this._undoBtn, "undo-2");
    this._undoBtn.title = "Undo (Ctrl/Cmd+Z)";
    this._undoBtn.addEventListener("click", () => undoHistory.undo());

    this._redoBtn = document.createElement("button");
    this._redoBtn.type = "button";
    this._redoBtn.className = "wam-btn";
    setIcon(this._redoBtn, "redo-2");
    this._redoBtn.title = "Redo (Ctrl/Cmd+Shift+Z)";
    this._redoBtn.addEventListener("click", () => undoHistory.redo());

    row1.append(backLink, title, pgLink, spacer, themeWrap, swatchWrap, this._soundsBtn, this._undoBtn, this._redoBtn);

    // Filter pills + live event/pointer bar
    const row2 = document.createElement("div");
    row2.className = "uil-topbar-row";
    const filterBar = document.createElement("div");
    filterBar.className = "uil-filter-bar";
    this._filterBtns = [];
    for (const cat of CATEGORIES) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wam-btn";
      b.dataset.uilFilter = cat.id;
      b.textContent = cat.label;
      b.toggleAttribute("data-active", cat.id === this._activeCategory);
      b.addEventListener("click", () => this.setCategory(cat.id));
      filterBar.appendChild(b);
      this._filterBtns.push(b);
    }

    const statusBar = document.createElement("div");
    statusBar.className = "uil-status-bar";
    statusBar.style.marginLeft = "auto";
    this._eventLogEl = document.createElement("span");
    this._eventLogEl.innerHTML = 'Last event: <strong>none</strong>';
    this._ptrCountEl = document.createElement("span");
    this._ptrCountEl.innerHTML = 'Pointers: <strong>0</strong>';
    statusBar.append(this._eventLogEl, this._ptrCountEl);

    row2.append(filterBar, statusBar);
    topbar.append(row1, row2);
    this.appendChild(topbar);

    // ---- Main showcase container ----
    this._main = document.createElement("main");
    this._main.className = "uil-main";
    this.appendChild(this._main);

    this._cards = [];
    this._buildTokensSection();
    this._buildIconsSection();
    this._buildControlsSection();
    this._buildKitSection();
    this._buildTransportFxSection();
    this._buildSequencersSection();
    this._buildInstrumentSection();
    this._buildMultiTouchSection();
    this._syncUndoButtons();
  }

  _makeCard(id, titleText, metaText) {
    const card = document.createElement("section");
    card.className = "uil-card";
    card.dataset.uilSection = id;
    const head = document.createElement("div");
    head.className = "uil-card-head";
    const h2 = document.createElement("h2");
    h2.className = "uil-card-title";
    h2.textContent = titleText;
    const meta = document.createElement("span");
    meta.className = "uil-card-meta";
    meta.textContent = metaText;
    head.append(h2, meta);
    card.appendChild(head);
    this._main.appendChild(card);
    this._cards.push(card);
    return card;
  }

  _buildIconsSection() {
    const names = iconNames();
    const card = this._makeCard("icons", "SVG Icons (Lucide)", `${names.length} inline icons · stroke=currentColor`);

    const alignBox = this._makeSubbox("Button alignment check");
    const alignRow = document.createElement("div");
    alignRow.className = "uil-icon-align-row";
    for (const [cls, size, ic, lbl] of [
      ["wam-btn", "xs", "play", "Play (xs)"],
      ["wam-btn", "", "save", "Save (sm)"],
      ["wam-btn", "md", "dice-5", "Rand (md)"],
      ["wam-action-btn", "", "rotate-ccw", "Reset"],
      ["wam-action-btn", "", "undo-2", ""],
    ]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      if (size) b.dataset.size = size;
      setIcon(b, ic, lbl);
      if (!lbl) b.setAttribute("aria-label", ic);
      alignRow.appendChild(b);
    }
    alignBox.appendChild(alignRow);
    card.appendChild(alignBox);

    const gridBox = this._makeSubbox("Icon gallery");
    const grid = document.createElement("div");
    grid.className = "uil-icon-grid";
    for (const name of names) {
      const tile = document.createElement("div");
      tile.className = "uil-icon-tile";
      const el = document.createElement("wam-icon");
      el.setAttribute("name", name);
      el.setAttribute("size", "18px");
      const label = document.createElement("span");
      label.className = "uil-icon-name";
      label.textContent = name;
      tile.append(el, label);
      grid.appendChild(tile);
    }
    gridBox.appendChild(grid);
    card.appendChild(gridBox);
  }

  _makeSubbox(titleText) {
    const box = document.createElement("div");
    box.className = "uil-subbox";
    const h3 = document.createElement("h3");
    h3.className = "uil-subbox-title";
    h3.textContent = titleText;
    box.appendChild(h3);
    return box;
  }

  setAccent(color) {
    this._activeAccent = color;
    this.style.setProperty("--slider-accent", color);
    this.style.setProperty("--fx-accent", color);
    this.style.setProperty("--seq-color", color);
    for (const b of this._swatchBtns ?? []) {
      b.toggleAttribute("data-active", b.dataset.accent === color);
    }
    this._instCtrl?.style.setProperty("--slider-accent", color);
    this._instCtrl?.style.setProperty("--fx-accent", color);
    this._instCtrl?.style.setProperty("--seq-color", color);
    this._redrawWaveform?.();
  }

  setCategory(id) {
    this._activeCategory = id;
    for (const b of this._filterBtns ?? []) {
      b.toggleAttribute("data-active", b.dataset.uilFilter === id);
    }
    for (const card of this._cards ?? []) {
      card.hidden = id !== "all" && card.dataset.uilSection !== id;
    }
  }

  _logEvent(type, summary) {
    if (!this._eventLogEl) return;
    this._eventLogEl.innerHTML = "";
    const prefix = document.createTextNode("Last event: ");
    const strong = document.createElement("strong");
    strong.textContent = `${type}${summary ? ` (${summary})` : ""}`;
    this._eventLogEl.append(prefix, strong);
  }

  _syncUndoButtons() {
    if (this._undoBtn) this._undoBtn.disabled = !undoHistory.canUndo;
    if (this._redoBtn) this._redoBtn.disabled = !undoHistory.canRedo;
  }

  _attachListeners() {
    const resumeCtx = () => {
      if (this._ctx?.state === "suspended") this._ctx.resume().catch(() => {});
    };
    this._on(this, "pointerdown", resumeCtx, { capture: true });

    const logControl = (e) => {
      const d = e.detail ?? {};
      const valStr = typeof d.value === "number" ? String(Math.round(d.value * 1000) / 1000) : String(d.value ?? "");
      this._logEvent(e.type, `${d.param || d.label || ""}${valStr ? ` = ${valStr}` : ""}`);
    };
    this._on(this, Events.KNOB_INPUT, logControl);
    this._on(this, Events.SLIDER_INPUT, logControl);
    this._on(this, Events.STEP_CHANGE, (e) => {
      const idx = e.detail?.index;
      this._logEvent(e.type, idx != null ? `step ${idx + 1}` : "");
    });
    this._on(this, "source-change", (e) => {
      this._logEvent("source-change", `id=${e.detail?.instanceId ?? "none"}`);
    });

    this._on(document, Events.UNDO_CHANGE, () => this._syncUndoButtons());
    this._on(document, Events.THEME_CHANGE, (e) => {
      if (this._themeSelect && e.detail?.theme) this._themeSelect.value = e.detail.theme;
    });

    this._on(document, "keydown", (e) => {
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || e.target?.isContentEditable) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) undoHistory.redo();
        else undoHistory.undo();
      }
    });

    // Multi-touch active pointer tracking
    const describeTarget = (el) => {
      const ctrl = el?.closest?.("wam-knob, wam-slider, wam-bpm, button, select, input");
      if (!ctrl) return el?.tagName?.toLowerCase() || "element";
      const param = ctrl.getAttribute?.("param");
      const label = ctrl.getAttribute?.("label") || ctrl.textContent?.trim()?.slice(0, 14);
      return param ? `${ctrl.tagName.toLowerCase()}[${param}]` : label || ctrl.tagName.toLowerCase();
    };
    const updatePtrUi = () => {
      if (this._ptrCountEl) {
        this._ptrCountEl.innerHTML = "";
        this._ptrCountEl.append(
          document.createTextNode("Pointers: "),
          Object.assign(document.createElement("strong"), { textContent: String(this._activePointers.size) }),
        );
      }
      if (!this._mtReadout) return;
      this._mtReadout.innerHTML = "";
      if (this._activePointers.size === 0) {
        const span = document.createElement("span");
        span.textContent = "Touch or drag multiple controls at once to inspect active pointerId streams.";
        this._mtReadout.appendChild(span);
        return;
      }
      for (const p of this._activePointers.values()) {
        const chip = document.createElement("span");
        chip.className = "uil-mt-chip";
        chip.textContent = `#${p.id} ${p.type} → ${p.target} (${Math.round(p.x)}, ${Math.round(p.y)})`;
        this._mtReadout.appendChild(chip);
      }
    };

    this._on(this, "pointerdown", (e) => {
      const id = e.pointerId ?? 1;
      this._activePointers.set(id, {
        id,
        type: e.pointerType || "mouse",
        target: describeTarget(e.target),
        x: e.clientX ?? 0,
        y: e.clientY ?? 0,
      });
      updatePtrUi();
    });
    this._on(window, "pointermove", (e) => {
      const id = e.pointerId ?? 1;
      const entry = this._activePointers.get(id);
      if (!entry) return;
      entry.x = e.clientX ?? entry.x;
      entry.y = e.clientY ?? entry.y;
      updatePtrUi();
    });
    const clearPtr = (e) => {
      const id = e.pointerId ?? 1;
      if (this._activePointers.delete(id)) updatePtrUi();
    };
    this._on(window, "pointerup", clearPtr);
    this._on(window, "pointercancel", clearPtr);
    updatePtrUi();
  }

  // ---- 1. Tokens ----
  _buildTokensSection() {
    const card = this._makeCard("tokens", "Design Tokens & Height Grid", "ui/theme-css.js");

    const tokGrid = document.createElement("div");
    tokGrid.className = "uil-token-grid";
    for (const token of TOKEN_SWATCHES) {
      const chip = document.createElement("div");
      chip.className = "uil-token-chip";
      const dot = document.createElement("span");
      dot.className = "uil-token-dot";
      dot.style.background = `var(${token})`;
      const name = document.createElement("span");
      name.textContent = token;
      chip.append(dot, name);
      tokGrid.appendChild(chip);
    }

    const tierBox = this._makeSubbox("4px-Multiple Control Height Grid");
    const tierRow = document.createElement("div");
    tierRow.className = "uil-tier-demo";
    for (const [label, h] of [
      ["xs / Title (20px)", "var(--wam-btn-h-xs, 20px)"],
      ["Small / Strip (24px)", "var(--wam-btn-h-sm, 24px)"],
      ["Compact Body (28px)", "var(--wam-ctrl-h-compact, 28px)"],
      ["Compact Slot / Std Body (44px)", "var(--wam-slot-h-compact, 44px)"],
      ["Standard Slot (60px)", "var(--wam-slot-h-std, 60px)"],
    ]) {
      const b = document.createElement("div");
      b.className = "uil-tier-box";
      b.style.height = h;
      b.textContent = label;
      tierRow.appendChild(b);
    }
    tierBox.appendChild(tierRow);

    card.append(tokGrid, tierBox);
  }

  // ---- 2. Core Controls ----
  _buildControlsSection() {
    const card = this._makeCard(
      "controls",
      "Core Param Controls",
      "<wam-knob>, <wam-bpm>, <wam-slider>, <wam-filter-sweep>, controls-factory.js",
    );
    const grid = document.createElement("div");
    grid.className = "uil-grid";

    // Knobs
    const knobBox = this._makeSubbox("Rotary Knobs (<wam-knob>)");
    const stdRow = document.createElement("div");
    stdRow.className = "uil-row";
    const mkKnob = (attrs) => {
      const k = document.createElement("wam-knob");
      for (const [kAttr, vAttr] of Object.entries(attrs)) k.setAttribute(kAttr, String(vAttr));
      return k;
    };
    stdRow.append(
      mkKnob({ param: "cutoff", label: "Cutoff", min: 80, max: 18000, step: 1, scale: "log", value: 1400, default: 1400, "data-tooltip": "Logarithmic low-pass cutoff (double-click resets)." }),
      mkKnob({ param: "res", label: "Res", min: 0, max: 25, step: 0.1, value: 4.5, default: 2 }),
      mkKnob({ param: "pan", label: "Pan", min: -1, max: 1, step: 0.01, value: 0, default: 0 }),
      mkKnob({ param: "drive", label: "Drive", min: 0, max: 1, step: 0.01, value: 0.25, default: 0 }),
    );
    const xsRow = document.createElement("div");
    xsRow.className = "uil-row";
    xsRow.append(
      mkKnob({ param: "swing", label: "Swing", min: 0, max: 0.75, step: 0.01, value: 0.18, default: 0, size: "xs" }),
      mkKnob({ param: "jitter", label: "Jitter", min: 0, max: 20, step: 1, value: 3, default: 0, size: "xs" }),
      mkKnob({ param: "velVar", label: "Vel±", min: 0, max: 0.2, step: 0.01, value: 0.05, default: 0, size: "xs" }),
    );
    knobBox.append(stdRow, xsRow);

    // BPM + Filter Sweep
    const bpmBox = this._makeSubbox("BPM & Filter Sweep (<wam-bpm>, <wam-filter-sweep>)");
    const bpmRow = document.createElement("div");
    bpmRow.className = "uil-row";
    const mkBpm = (attrs) => {
      const b = document.createElement("wam-bpm");
      for (const [kAttr, vAttr] of Object.entries(attrs)) b.setAttribute(kAttr, String(vAttr));
      return b;
    };
    const sweep = document.createElement("wam-filter-sweep");
    sweep.setAttribute("param", "filterSweep");
    sweep.setAttribute("label", "Filter");
    sweep.setAttribute("value", "0");
    sweep.setAttribute("data-tooltip", "Bipolar DJ LP / open / HP filter sweep.");
    bpmRow.append(
      mkBpm({ param: "bpm", label: "BPM", min: 40, max: 200, step: 1, value: 128, default: 128, "data-tooltip": "Drag vertically or click to type." }),
      mkBpm({ param: "labBpm", label: "Lab", min: 60, max: 200, step: 1, value: 122, default: 122 }),
      mkBpm({ param: "halfBpm", label: "Half", min: 40, max: 200, step: 0.5, value: 128.5, default: 128 }),
      mkBpm({ param: "bareBpm", label: "", min: 40, max: 200, step: 1, value: 120 }),
      sweep,
    );
    bpmBox.appendChild(bpmRow);

    // Sliders
    const sliderBox = this._makeSubbox("Sliders (<wam-slider>)");
    const mkSlider = (attrs) => {
      const s = document.createElement("wam-slider");
      for (const [kAttr, vAttr] of Object.entries(attrs)) s.setAttribute(kAttr, String(vAttr));
      return s;
    };
    sliderBox.append(
      mkSlider({ param: "volume", label: "Volume", min: 0, max: 1, step: 0.01, value: 0.8, default: 0.8 }),
      mkSlider({ param: "slPan", label: "Pan", min: -1, max: 1, step: 0.01, value: 0, default: 0 }),
      mkSlider({ param: "slSlices", label: "Slices", values: "4,8,16,32", value: 16, default: 16 }),
      mkSlider({ param: "slCutoff", label: "Cutoff", min: 80, max: 18000, step: 1, scale: "log", value: 2200, hint: "log" }),
    );

    // Section controls & form atoms
    const formBox = this._makeSubbox("Section Controls (createSection / createCtrl / enumStack)");
    const { el: demoSec, controls: demoControls } = createSection("Oscillator");
    const titleEl = demoSec.querySelector(".wam-title");
    titleEl.classList.add("wam-title-row");
    const titleSpan = document.createElement("span");
    titleSpan.className = "wam-title-text";
    titleSpan.textContent = "Oscillator";
    titleEl.textContent = "";
    const randBtn = document.createElement("button");
    randBtn.type = "button";
    randBtn.className = "wam-section-rand-btn";
    setIcon(randBtn, "dice-5");
    randBtn.title = "Randomize section demo";
    randBtn.addEventListener("click", () => {
      playUiSound("tap");
      this._logEvent("section-rand", "Oscillator");
    });
    titleEl.append(titleSpan, randBtn);

    const waveCtrl = createCtrl("Wave", { tooltip: "Oscillator waveform." });
    const waveSel = document.createElement("select");
    waveSel.className = "wam-select";
    for (const w of ["Saw", "Square", "Triangle", "Sine"]) {
      const o = document.createElement("option");
      o.value = w.toLowerCase();
      o.textContent = w;
      waveSel.appendChild(o);
    }
    waveCtrl.appendChild(waveSel);

    const slopeCtrl = createCtrl("Slope");
    const slopeSel = document.createElement("select");
    slopeSel.className = "wam-select";
    for (const sl of ["12 dB", "24 dB"]) {
      const o = document.createElement("option");
      o.value = sl;
      o.textContent = sl;
      slopeSel.appendChild(o);
    }
    slopeCtrl.appendChild(slopeSel);

    const togCtrl = createCtrl("Sync");
    const togBtn = document.createElement("button");
    togBtn.type = "button";
    togBtn.className = "wam-toggle-btn";
    togBtn.textContent = "Off";
    togBtn.addEventListener("click", () => {
      const next = !togBtn.hasAttribute("data-active");
      togBtn.toggleAttribute("data-active", next);
      togBtn.textContent = next ? "On" : "Off";
    });
    togCtrl.appendChild(togBtn);

    const actCtrl = createCtrl("Action");
    const actBtn = document.createElement("button");
    actBtn.type = "button";
    actBtn.className = "wam-action-btn";
    setIcon(actBtn, "dice-5", "Rand");
    actBtn.addEventListener("click", () => this._logEvent("action", "Rand"));
    actCtrl.appendChild(actBtn);

    demoControls.append(enumStack(waveCtrl, slopeCtrl), togCtrl, actCtrl);
    formBox.appendChild(demoSec);

    grid.append(knobBox, bpmBox, sliderBox, formBox);
    card.appendChild(grid);
  }

  // ---- 3. UI Kit & Overlays ----
  _buildKitSection() {
    const card = this._makeCard(
      "kit",
      "Shared UI Kit & Overlays",
      "ui/ui-kit-css.js, confirm-popover.js, value-hud.js, drawer.js",
    );
    const grid = document.createElement("div");
    grid.className = "uil-grid";

    // Buttons & Inputs
    const btnBox = this._makeSubbox("Buttons, Segmented Toggle & Inputs");
    const btnRow = document.createElement("div");
    btnRow.className = "wam-row";
    const mkBtn = (label, { tone = null, variant = null, size = null, active = false, disabled = false } = {}) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wam-btn";
      b.textContent = label;
      if (tone) b.dataset.tone = tone;
      if (variant) b.dataset.variant = variant;
      if (size) b.dataset.size = size;
      if (active) b.setAttribute("data-active", "");
      if (disabled) b.disabled = true;
      return b;
    };
    const toggleBtn = mkBtn("Active Toggle", { active: true });
    toggleBtn.addEventListener("click", () => toggleBtn.toggleAttribute("data-active"));
    const pillBtn = mkBtn("Pill", { variant: "pill", active: true });
    pillBtn.addEventListener("click", () => pillBtn.toggleAttribute("data-open"));
    btnRow.append(
      mkBtn("xs", { size: "xs" }),
      mkBtn("Default"),
      mkBtn("md", { size: "md" }),
      toggleBtn,
      mkBtn("Accent", { tone: "accent" }),
      mkBtn("Instrument", { tone: "instrument" }),
      pillBtn,
      mkBtn("Danger", { tone: "danger" }),
      mkBtn("Ghost", { tone: "ghost" }),
      mkBtn("Disabled", { disabled: true }),
    );

    const checkRow = document.createElement("div");
    checkRow.className = "wam-row";
    const mkCheck = (text, checked = false) => {
      const lbl = document.createElement("label");
      lbl.className = "wam-check";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = checked;
      lbl.append(cb, text);
      return lbl;
    };
    checkRow.append(mkCheck("Auto-vary", true), mkCheck("Scale Snap", false));

    const seg = document.createElement("div");
    seg.className = "wam-seg";
    for (const [i, label] of ["Rack", "Tracker", "Split"].entries()) {
      const b = mkBtn(label, { active: i === 0 });
      b.addEventListener("click", () => {
        for (const sib of seg.children) sib.toggleAttribute("data-active", sib === b);
      });
      seg.appendChild(b);
    }

    const inputRow = document.createElement("div");
    inputRow.className = "wam-row";
    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = "wam-input wam-grow";
    inp.placeholder = "input.wam-input search / name…";
    inputRow.append(inp, seg);

    btnBox.append(btnRow, checkRow, inputRow);

    // Data List
    const listBox = this._makeSubbox("Kit Header & Data List (.wam-list)");
    const head = document.createElement("div");
    head.className = "wam-kit-head";
    const headTitle = document.createElement("h4");
    headTitle.className = "wam-kit-title";
    headTitle.textContent = "Library Items";
    const headCount = document.createElement("span");
    headCount.className = "wam-kit-count";
    headCount.textContent = "3";
    head.append(headTitle, headCount);

    const list = document.createElement("div");
    list.className = "wam-list";
    for (const [idx, item] of [
      { name: "Acidance", sub: "128 bpm · 6 tracks", meta: "2h ago", active: true },
      { name: "DnBiznass", sub: "172 bpm · 8 tracks", meta: "1d ago", active: false },
      { name: "Slow Roller", sub: "110 bpm · 5 tracks", meta: "3d ago", active: false },
    ].entries()) {
      const row = document.createElement("div");
      row.className = "wam-list-row";
      row.setAttribute("data-clickable", "");
      if (item.active) row.setAttribute("data-active", "");
      const main = document.createElement("div");
      main.className = "wam-list-main";
      const nm = document.createElement("div");
      nm.className = "wam-list-name";
      nm.textContent = item.name;
      const sub = document.createElement("div");
      sub.className = "wam-list-sub";
      sub.textContent = item.sub;
      main.append(nm, sub);
      const meta = document.createElement("span");
      meta.className = "wam-list-meta";
      meta.textContent = item.meta;
      row.append(main, meta);
      row.addEventListener("click", () => {
        for (const r of list.children) r.toggleAttribute("data-active", r === row);
        this._logEvent("list-select", `#${idx + 1} ${item.name}`);
      });
      list.appendChild(row);
    }
    listBox.append(head, list);

    // Overlays (Popovers, Value HUD, Drawer)
    const ovBox = this._makeSubbox("Popovers, Value HUD & Drawer");
    const ovRow = document.createElement("div");
    ovRow.className = "wam-row";
    const ovResult = document.createElement("div");
    ovResult.className = "uil-mt-readout";
    ovResult.textContent = "Overlay result will appear here.";

    const confirmBtn = mkBtn("Confirm Popover");
    confirmBtn.addEventListener("click", async () => {
      const ok = await confirmPopover("Apply component theme override?", {
        okLabel: "Apply",
        cancelLabel: "Cancel",
        anchor: confirmBtn,
      });
      ovResult.textContent = `confirmPopover() → ${ok}`;
    });

    const alertBtn = mkBtn("Alert Popover");
    alertBtn.addEventListener("click", async () => {
      await alertPopover("Non-blocking popover keeps Web Audio running.", { anchor: alertBtn });
      ovResult.textContent = "alertPopover() closed";
    });

    const promptBtn = mkBtn("Prompt Popover");
    promptBtn.addEventListener("click", async () => {
      const val = await promptPopover("Preset name:", {
        defaultValue: "Glass Lead",
        placeholder: "Enter name",
        anchor: promptBtn,
      });
      ovResult.textContent = `promptPopover() → ${val == null ? "cancelled" : JSON.stringify(val)}`;
    });

    const hudBtn = mkBtn("Trigger Value HUD", { tone: "accent" });
    hudBtn.addEventListener("click", () => {
      document.dispatchEvent(
        new CustomEvent(Events.VALUE_HUD, {
          detail: {
            key: "uil-demo",
            label: "UI Library · Demo Param",
            display: "1.42 kHz",
            startDisplay: "800 Hz",
            reset: () => {
              ovResult.textContent = "Value HUD Reset clicked!";
            },
          },
        }),
      );
    });

    this._drawer = document.createElement("wam-drawer");
    this.appendChild(this._drawer);
    const drawerContent = document.createElement("div");
    drawerContent.className = "uil-subbox";
    const drawerText = document.createElement("p");
    drawerText.style.margin = "0";
    drawerText.textContent = "Sample <wam-drawer> panel with backdrop + Escape dismissal.";
    drawerContent.appendChild(drawerText);
    this._drawer.addPanel("demo", drawerContent, "Demo Drawer", { tabLabel: "Demo" });

    const drawerBtn = mkBtn("Open Drawer");
    drawerBtn.addEventListener("click", () => this._drawer.open("demo"));

    ovRow.append(confirmBtn, alertBtn, promptBtn, hudBtn, drawerBtn);
    ovBox.append(ovRow, ovResult);

    grid.append(btnBox, listBox, ovBox);
    card.appendChild(grid);
  }

  // ---- 4. Transport, FX & Waveforms ----
  _buildTransportFxSection() {
    const card = this._makeCard(
      "transport-fx",
      "Transport, FX Unit, Source Picker & Waveform Trim",
      "transport.js, fx/fx-unit.js, instrument-source-picker.js, waveform-trim.js",
    );

    const transportBox = this._makeSubbox("<wam-transport>");
    const transport = document.createElement("wam-transport");
    transportBox.appendChild(transport);
    if (this._ctx) {
      transport.init(this._ctx, { bpm: 128, showScales: true, showRecorder: false, showFx: true, color: this._activeAccent });
    }

    const fxBox = this._makeSubbox("<wam-fx-unit> (EQ graph, Delay & Stage Pills)");
    const fxUnit = document.createElement("wam-fx-unit");
    fxBox.appendChild(fxUnit);
    if (this._ctx) {
      fxUnit.init(this._ctx, { bpm: 128, eqMid: 2.5, delayMix: 0.25 });
    }

    const bottomGrid = document.createElement("div");
    bottomGrid.className = "uil-grid";

    // Waveform Trim
    const wfBox = this._makeSubbox("Interactive Waveform Trim (waveform-trim.js)");
    const wfWrap = document.createElement("div");
    wfWrap.className = "uil-wave-wrap";
    const wfCanvas = document.createElement("canvas");
    wfCanvas.className = "uil-wave-canvas";
    wfWrap.appendChild(wfCanvas);

    const wfData = makeSyntheticWaveform(512);
    const wfState = {
      start: 0.08,
      end: 0.88,
      slicePoints: [0.28, 0.48, 0.68],
      hoverHandle: null,
      dragHandle: null,
    };
    const wfFooter = document.createElement("div");
    wfFooter.className = "wam-row";
    const wfReadout = document.createElement("span");
    wfReadout.className = "uil-card-meta";
    const resetTrimBtn = document.createElement("button");
    resetTrimBtn.type = "button";
    resetTrimBtn.className = "wam-btn";
    resetTrimBtn.style.marginLeft = "auto";
    setIcon(resetTrimBtn, "rotate-ccw", "Reset Trim");

    const redrawWf = () => {
      wfReadout.textContent = `Start ${(wfState.start * 100).toFixed(0)}% · End ${(wfState.end * 100).toFixed(0)}%`;
      drawHighResWaveform(wfCanvas, wfData, {
        color: this._activeAccent,
        start: wfState.start,
        end: wfState.end,
        slicePoints: wfState.slicePoints,
        hoverHandle: wfState.hoverHandle,
        dragHandle: wfState.dragHandle,
      });
    };
    this._redrawWaveform = redrawWf;
    resetTrimBtn.addEventListener("click", () => {
      wfState.start = 0;
      wfState.end = 1;
      wfState.slicePoints = [0.25, 0.5, 0.75];
      redrawWf();
    });
    wfFooter.append(wfReadout, resetTrimBtn);

    this._wfDispose = wireWaveformHandles(wfWrap, {
      getState: () => ({ ...wfState }),
      onChange: (next) => {
        if (next.start != null) wfState.start = next.start;
        if (next.end != null) wfState.end = next.end;
        if (next.slicePoints) wfState.slicePoints = next.slicePoints;
        wfState.dragHandle = next.dragHandle ?? null;
        redrawWf();
      },
      onReset: () => {
        wfState.start = 0;
        wfState.end = 1;
        wfState.slicePoints = [0.25, 0.5, 0.75];
        redrawWf();
      },
      onHoverChange: (h) => {
        wfState.hoverHandle = h;
        redrawWf();
      },
    }).dispose;
    redrawWf();
    wfBox.append(wfWrap, wfFooter);

    // Source Picker
    const pickerBox = this._makeSubbox("<wam-instrument-source-picker>");
    const pickerCtrl = createCtrl("Sidechain Source");
    const picker = document.createElement("wam-instrument-source-picker");
    pickerCtrl.appendChild(picker);
    const mockBus = new Map([
      [1, { label: "1. Kick", tapNode: null, ctrl: null }],
      [2, { label: "2. 808 Bass", tapNode: null, ctrl: null }],
      [3, { label: "3. Acid Synth", tapNode: null, ctrl: null }],
    ]);
    picker._updateOptions(mockBus);
    picker.value = 1;
    pickerBox.appendChild(pickerCtrl);

    bottomGrid.append(wfBox, pickerBox);
    card.append(transportBox, fxBox, bottomGrid);
  }

  // ---- 5. Sequencers ----
  _buildSequencersSection() {
    const card = this._makeCard("sequencers", "Step Sequencer & Piano Roll", "step-seq.js, piano-roll.js");

    const topRow = document.createElement("div");
    topRow.className = "wam-row";
    const compactBtn = document.createElement("button");
    compactBtn.type = "button";
    compactBtn.className = "wam-btn";
    compactBtn.textContent = "Compact Steps";

    const seq = document.createElement("wam-step-seq");
    const roll = document.createElement("wam-piano-roll");

    compactBtn.addEventListener("click", () => {
      const next = !seq.compact;
      seq.compact = next;
      compactBtn.toggleAttribute("data-active", next);
    });
    topRow.appendChild(compactBtn);

    const noteOptions = scaleNoteOptions(29, "Minor", 24, 60);
    seq.init({
      steps: makeDemoSteps(),
      noteOptions,
      accent: true,
      probability: true,
      ratchet: true,
      conditions: true,
      color: this._activeAccent,
    });
    roll.bind(seq, { color: this._activeAccent });

    seq.addEventListener(Events.STEP_CHANGE, () => roll.sync());

    card.append(topRow, seq, roll);
  }

  // ---- 6. Live Instrument Strip ----
  _buildInstrumentSection() {
    const card = this._makeCard(
      "instrument",
      "Live Instrument Controls Strip",
      "instruments/registry.js (*Controls)",
    );

    const pickerRow = document.createElement("div");
    pickerRow.className = "wam-row";
    const lbl = document.createElement("span");
    lbl.className = "uil-tool-label";
    lbl.textContent = "Instrument";
    const instSelect = document.createElement("select");
    instSelect.className = "wam-select";
    instSelect.dataset.uilInst = "";

    const defs = INSTRUMENTS.filter((d) => !d.hidden);
    for (const d of defs) {
      const opt = document.createElement("option");
      opt.value = d.id;
      opt.textContent = d.label;
      instSelect.appendChild(opt);
    }
    instSelect.value = defs.some((d) => d.id === "acid") ? "acid" : defs[0]?.id ?? "";
    pickerRow.append(lbl, instSelect);

    const slot = document.createElement("div");
    const mountInstrument = (id) => {
      this._teardownInstrument();
      slot.innerHTML = "";
      const def = defs.find((d) => d.id === id);
      if (!def || !this._ctx) return;
      const inst = createInstrument(id, this._ctx);
      const ctrl = document.createElement(def.controlsTag);
      slot.appendChild(ctrl);
      ctrl.bind(inst, this._ctx, {
        ...controlsOptions(def, { bpm: 128 }),
        color: this._activeAccent,
      });
      ctrl.collapsed = false;
      ctrl.setAllPanels?.(true);
      ctrl.setAllCtrlSectionsOpen?.(true);
      this._inst = inst;
      this._instCtrl = ctrl;
    };
    instSelect.addEventListener("change", () => mountInstrument(instSelect.value));
    mountInstrument(instSelect.value);

    card.append(pickerRow, slot);
  }

  // ---- 7. Multi-Touch Test Playground ----
  _buildMultiTouchSection() {
    const card = this._makeCard(
      "multitouch",
      "Multi-Touch Test Playground",
      "Simultaneous pointerId & touch-action verification",
    );

    this._mtReadout = document.createElement("div");
    this._mtReadout.className = "uil-mt-readout";
    this._mtReadout.dataset.uilMtStatus = "";

    const padGrid = document.createElement("div");
    padGrid.className = "uil-mt-pad-grid";
    for (const [param, label, min, max, step, value] of [
      ["mtCutoff", "Cutoff", 80, 18000, 1, 1800],
      ["mtRes", "Res", 0, 25, 0.1, 6],
      ["mtDecay", "Decay", 0.01, 2, 0.01, 0.45],
      ["mtDrive", "Drive", 0, 1, 0.01, 0.3],
    ]) {
      const k = document.createElement("wam-knob");
      k.setAttribute("param", param);
      k.setAttribute("label", label);
      k.setAttribute("min", String(min));
      k.setAttribute("max", String(max));
      k.setAttribute("step", String(step));
      k.setAttribute("value", String(value));
      padGrid.appendChild(k);
    }

    const bpm = document.createElement("wam-bpm");
    bpm.setAttribute("param", "mtBpm");
    bpm.setAttribute("label", "BPM");
    bpm.setAttribute("min", "40");
    bpm.setAttribute("max", "200");
    bpm.setAttribute("step", "1");
    bpm.setAttribute("value", "128");
    padGrid.appendChild(bpm);

    const slider = document.createElement("wam-slider");
    slider.setAttribute("param", "mtMix");
    slider.setAttribute("label", "Mix");
    slider.setAttribute("min", "0");
    slider.setAttribute("max", "1");
    slider.setAttribute("step", "0.01");
    slider.setAttribute("value", "0.65");
    padGrid.appendChild(slider);

    const slider2 = document.createElement("wam-slider");
    slider2.setAttribute("param", "mtTone");
    slider2.setAttribute("label", "Tone");
    slider2.setAttribute("min", "0");
    slider2.setAttribute("max", "1");
    slider2.setAttribute("step", "0.01");
    slider2.setAttribute("value", "0.45");
    padGrid.appendChild(slider2);

    const sel = document.createElement("select");
    sel.className = "wam-select";
    sel.setAttribute("aria-label", "Wave");
    for (const label of ["Sine", "Tri", "Saw", "Square", "Pulse"]) {
      sel.appendChild(new Option(label, label.toLowerCase()));
    }
    padGrid.appendChild(sel);

    for (let i = 1; i <= 4; i++) {
      const pad = document.createElement("button");
      pad.type = "button";
      pad.className = "wam-toggle-btn uil-mt-pad";
      pad.textContent = `Pad ${i}`;
      pad.addEventListener("pointerdown", () => {
        pad.toggleAttribute("data-active");
        playUiSound("press");
      });
      padGrid.appendChild(pad);
    }

    card.append(this._mtReadout, padGrid);
  }
}

if (!customElements.get("ui-library")) {
  customElements.define("ui-library", UiLibraryApp);
}
