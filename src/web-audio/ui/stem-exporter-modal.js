/**
 * <wam-stem-exporter> — Offline multi-stem WAV exporter modal.
 *
 * Uses wam's shared UI kit (`ui-kit-css.js`), control styles (`controls-css.js`),
 * and theme tokens (`--wam-*`) so every button, segmented toggle, select (with
 * drag-scrub), toggle-pill checkbox, and list row matches the rest of the app
 * across all themes and touch viewports.
 *
 * Launches from Playground's Record drawer to render each layer (Post-FX,
 * Post-Fader/Pan, skipping Master FX) plus an optional Full Mix (Master FX &
 * Limiter) across the full Scenes arrangement or an N-bar loop at 16/24/32-bit
 * and 44.1/48/88.2/96 kHz. Writes straight to a validated output folder via the
 * File System Access API (with individual-download fallback).
 */
import {
  STEM_BAR_OPTIONS,
  STEM_TAIL_OPTIONS,
  canPickExportDirectory,
  computeStemPlan,
  exportStems,
  pickExportDirectory,
  validateExportDirectory,
} from "../global/stem-exporter.js";
import {
  WAV_BIT_DEPTHS,
  formatBytes,
  probeSupportedSampleRates,
} from "../global/wav-encode.js";
import { injectControlsCSS } from "./controls-css.js";
import { injectUiKitCSS } from "./ui-kit-css.js";
import { setIcon } from "./icons.js";

function fmtDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function fmtRate(hz) {
  const khz = hz / 1000;
  return Number.isInteger(khz) ? `${khz} kHz` : `${khz.toFixed(1)} kHz`;
}

let _cssInjected = false;
function injectCSS() {
  injectControlsCSS();
  injectUiKitCSS();
  if (_cssInjected || typeof document === "undefined") return;
  _cssInjected = true;
  const style = document.createElement("style");
  style.dataset.wamStemExporter = "";
  style.textContent = /* css */ `
    wam-stem-exporter {
      position: fixed;
      inset: 0;
      z-index: 1210;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      background: rgba(0, 0, 0, 0.58);
      backdrop-filter: blur(6px);
      color: var(--wam-text-primary, #dbe2f4);
      font-family: var(--wam-font-mono, monospace);
      font-size: 0.78rem;
      line-height: 1.35;
    }
    wam-stem-exporter[hidden] {
      display: none !important;
    }
    wam-stem-exporter .wse-card {
      width: 100%;
      max-width: 720px;
      max-height: calc(100vh - 32px);
      display: flex;
      flex-direction: column;
      background: var(--wam-bg-surface, #12131c);
      border: 1px solid var(--wam-border-panel, #222);
      border-radius: var(--wam-radius-panel, 6px);
      box-shadow: 0 18px 48px rgba(0, 0, 0, 0.65);
      overflow: hidden;
    }
    wam-stem-exporter .wse-head {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 12px;
      background: var(--wam-bg-elevated, #1a1b2a);
      border-bottom: 1px solid var(--wam-border-divider, #1d1d1d);
      flex: 0 0 auto;
    }
    wam-stem-exporter .wse-title {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 0.76rem;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--wam-ui-accent, #818cf8);
    }
    wam-stem-exporter .wse-song-badge {
      padding: 2px 7px;
      border-radius: var(--wam-radius-pill, 999px);
      background: var(--wam-bg-well, #0d0d0d);
      border: 1px solid var(--wam-border-ctrl, #333);
      color: var(--wam-text-secondary, #9aa3c2);
      font-size: 0.68rem;
      max-width: 260px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    wam-stem-exporter .wse-spacer {
      margin-left: auto;
    }
    wam-stem-exporter .wse-body {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    wam-stem-exporter .wse-section {
      display: flex;
      flex-direction: column;
      gap: 7px;
      padding: var(--wam-section-pad-y, 5px) var(--wam-section-pad-x, 7px) 8px;
      background: var(--wam-bg-section, rgba(255, 255, 255, 0.02));
      border: 1px solid var(--wam-border-section, #2a2a2a);
      border-radius: var(--wam-radius-section, 5px);
    }
    wam-stem-exporter .wse-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
      gap: 8px 10px;
      align-items: end;
    }
    wam-stem-exporter .wse-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
    }
    wam-stem-exporter .wse-field[hidden] {
      display: none;
    }
    wam-stem-exporter .wse-label {
      font-size: var(--wam-font-size-label, 0.62em);
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--wam-text-secondary, #9aa3c2);
    }
    wam-stem-exporter .wam-select {
      width: 100%;
      max-width: none;
    }
    wam-stem-exporter .wse-dir-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 12px;
    }
    wam-stem-exporter .wse-dir-status {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      min-height: var(--wam-btn-h-sm, 24px);
      padding: 0 8px;
      border-radius: var(--wam-radius-ctrl, 3px);
      font-size: 0.7rem;
      border: 1px solid var(--wam-border-ctrl, #333);
      background: var(--wam-bg-well, #0d0d0d);
      color: var(--wam-text-secondary, #9aa3c2);
    }
    wam-stem-exporter .wse-dir-status[data-state="warn"] {
      border-color: color-mix(in srgb, #e59a24 55%, var(--wam-border-ctrl, #333));
      background: color-mix(in srgb, #e59a24 14%, var(--wam-bg-well, #0d0d0d));
      color: #f5b942;
    }
    wam-stem-exporter .wse-dir-status[data-state="ok"] {
      border-color: color-mix(in srgb, #4f8 50%, var(--wam-border-ctrl, #333));
      background: color-mix(in srgb, #4f8 12%, var(--wam-bg-well, #0d0d0d));
      color: #86efac;
    }
    wam-stem-exporter .wse-dir-status[data-state="error"] {
      border-color: var(--wam-danger-border, #6f2f2f);
      background: color-mix(in srgb, var(--wam-danger-text, #e66) 14%, var(--wam-bg-well, #0d0d0d));
      color: var(--wam-danger-text, #e66);
    }
    wam-stem-exporter .wam-list.wse-stem-list {
      max-height: 260px;
    }
    wam-stem-exporter .wse-stem-row {
      margin: 0;
      user-select: none;
      -webkit-user-select: none;
    }
    wam-stem-exporter .wse-stem-row[data-disabled="true"] {
      opacity: 0.52;
      cursor: default;
    }
    wam-stem-exporter .wse-stem-row[data-state="rendering"] {
      background: color-mix(in srgb, var(--wam-ui-accent, #818cf8) 14%, transparent);
    }
    wam-stem-exporter .wse-stem-row[data-state="done"] {
      background: color-mix(in srgb, #4f8 10%, transparent);
    }
    wam-stem-exporter .wse-swatch {
      width: 4px;
      height: 18px;
      border-radius: 2px;
      flex: 0 0 auto;
    }
    wam-stem-exporter .wse-stem-title-row {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    wam-stem-exporter .wse-tags {
      display: inline-flex;
      gap: 4px;
      flex-wrap: nowrap;
      flex: 0 0 auto;
    }
    wam-stem-exporter .wse-tag {
      padding: 1px 5px;
      border-radius: var(--wam-radius-ctrl, 3px);
      font-size: 0.58rem;
      line-height: 1.25;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      background: var(--wam-bg-pill, #14161e);
      color: var(--wam-text-secondary, #9aa3c2);
      border: 1px solid var(--wam-border-ctrl, #333);
    }
    wam-stem-exporter .wse-row-status {
      display: inline-flex;
      align-items: center;
      justify-content: flex-end;
      gap: 4px;
      min-width: 78px;
      font-size: 0.66rem;
      font-variant-numeric: tabular-nums;
      color: var(--wam-text-secondary, #9aa3c2);
      white-space: nowrap;
    }
    wam-stem-exporter .wse-row-status[data-ok="true"] {
      color: #86efac;
    }
    wam-stem-exporter .wse-foot {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px 12px;
      background: var(--wam-bg-elevated, #1a1b2a);
      border-top: 1px solid var(--wam-border-divider, #1d1d1d);
      flex: 0 0 auto;
    }
    wam-stem-exporter .wse-progress-track {
      width: 100%;
      height: 6px;
      background: var(--wam-bg-well, #0d0d0d);
      border: 1px solid var(--wam-border-ctrl, #333);
      border-radius: var(--wam-radius-ctrl, 3px);
      overflow: hidden;
    }
    wam-stem-exporter .wse-progress-fill {
      width: 0%;
      height: 100%;
      background: var(--wam-ui-accent, #818cf8);
      transition: width 80ms linear;
    }
    wam-stem-exporter .wse-foot-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    wam-stem-exporter .wse-summary {
      font-size: 0.72rem;
      color: var(--wam-text-secondary, #9aa3c2);
      font-variant-numeric: tabular-nums;
    }
    wam-stem-exporter .wse-status {
      font-size: 0.7rem;
      color: var(--wam-text-secondary, #9aa3c2);
    }
    wam-stem-exporter .wse-status[data-error="true"] {
      color: var(--wam-danger-text, #e66);
    }
    wam-stem-exporter .wse-status[data-ok="true"] {
      color: #86efac;
    }
  `;
  document.head.appendChild(style);
}

export default class WamStemExporterModal extends HTMLElement {
  constructor() {
    super();
    this._hooks = {};
    this._built = false;
    this._song = null;
    this._sources = [];
    this._plan = null;
    this._selectedKeys = new Set();
    this._rowStatus = new Map();

    this._mode = "auto";
    this._bars = 4;
    this._tailSec = "auto";
    this._sampleRate = 48000;
    this._bitDepth = 24;
    this._useSubfolder = true;
    this._useDownloads = false;
    this._dirHandle = null;
    this._dirState = { ok: false, name: "", error: null, state: "warn" };

    this._rendering = false;
    this._abortCtrl = null;
    this._onKeyDown = (e) => {
      if (e.key === "Escape" && !this.hidden && !this._rendering) this.close();
    };
  }

  configure(hooks = {}) {
    this._hooks = { ...hooks };
    return this;
  }

  connectedCallback() {
    injectCSS();
    this.hidden = true;
    document.addEventListener("keydown", this._onKeyDown);
  }

  disconnectedCallback() {
    document.removeEventListener("keydown", this._onKeyDown);
    this._abortCtrl?.abort();
  }

  open() {
    if (!this._built) this._build();
    this._song = this._hooks.getSong?.() ?? { transport: { bpm: 128 }, instruments: [] };
    this._sources = this._hooks.getSources?.() ?? [];
    this._rowStatus.clear();

    const hasScenes = Array.isArray(this._song?.scenes?.list) && this._song.scenes.list.length > 0;
    this._mode = hasScenes ? "arrangement" : "loop";

    const supportedRates = probeSupportedSampleRates();
    if (!supportedRates.includes(this._sampleRate)) {
      this._sampleRate = supportedRates.includes(48000) ? 48000 : supportedRates[0];
    }
    this._populateSampleRates(supportedRates);

    this._useDownloads = !canPickExportDirectory();
    if (this._dlFallbackCb) {
      this._dlFallbackCb.checked = this._useDownloads;
    }

    this._songBadge.textContent = this._hooks.getSongName?.() || this._song?.songName || "Untitled Song";
    this._recomputePlan({ resetSelection: true });
    this._syncDirUI();
    this._setStatus("Ready to render offline WAV stems.");
    this._setProgress(0);
    this.hidden = false;
  }

  close() {
    if (this._rendering) {
      this._abortCtrl?.abort();
      return;
    }
    this.hidden = true;
  }

  _build() {
    this._built = true;
    this.innerHTML = "";

    const card = document.createElement("div");
    card.className = "wse-card";

    // Header
    const head = document.createElement("div");
    head.className = "wse-head";
    const title = document.createElement("span");
    title.className = "wse-title";
    setIcon(title, "layout-list", "Export Stems (WAV)");
    this._songBadge = document.createElement("span");
    this._songBadge.className = "wse-song-badge";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "wam-btn wse-spacer";
    closeBtn.dataset.tone = "ghost";
    closeBtn.dataset.size = "xs";
    closeBtn.setAttribute("data-stem-close", "");
    setIcon(closeBtn, "x", "Close");
    closeBtn.addEventListener("click", () => this.close());
    head.append(title, this._songBadge, closeBtn);

    // Body
    const body = document.createElement("div");
    body.className = "wse-body";

    // 1. Settings section
    const settingsSec = document.createElement("div");
    settingsSec.className = "wse-section";
    const settingsHead = document.createElement("div");
    settingsHead.className = "wam-kit-head";
    const settingsTitle = document.createElement("span");
    settingsTitle.className = "wam-kit-title";
    settingsTitle.textContent = "Format & Range";
    settingsHead.append(settingsTitle);

    const grid = document.createElement("div");
    grid.className = "wse-grid";

    // Range field
    const rangeField = document.createElement("div");
    rangeField.className = "wse-field";
    const rangeLbl = document.createElement("span");
    rangeLbl.className = "wse-label";
    rangeLbl.textContent = "Range";
    const rangeSeg = document.createElement("div");
    rangeSeg.className = "wam-seg";
    this._arrBtn = document.createElement("button");
    this._arrBtn.type = "button";
    this._arrBtn.className = "wam-btn";
    this._arrBtn.setAttribute("data-stem-mode", "arrangement");
    this._arrBtn.textContent = "Arrangement";
    this._arrBtn.addEventListener("click", () => {
      this._mode = "arrangement";
      this._recomputePlan();
    });
    this._loopBtn = document.createElement("button");
    this._loopBtn.type = "button";
    this._loopBtn.className = "wam-btn";
    this._loopBtn.setAttribute("data-stem-mode", "loop");
    this._loopBtn.textContent = "Loop";
    this._loopBtn.addEventListener("click", () => {
      this._mode = "loop";
      this._recomputePlan();
    });
    rangeSeg.append(this._arrBtn, this._loopBtn);
    rangeField.append(rangeLbl, rangeSeg);

    // Loop bars field
    this._barsField = document.createElement("div");
    this._barsField.className = "wse-field";
    const barsLbl = document.createElement("span");
    barsLbl.className = "wse-label";
    barsLbl.textContent = "Loop Bars";
    this._barsSel = document.createElement("select");
    this._barsSel.className = "wam-select";
    this._barsSel.setAttribute("data-stem-bars", "");
    for (const b of STEM_BAR_OPTIONS) {
      const opt = document.createElement("option");
      opt.value = String(b);
      opt.textContent = `${b} bars`;
      if (b === this._bars) opt.selected = true;
      this._barsSel.appendChild(opt);
    }
    this._barsSel.addEventListener("change", () => {
      this._bars = Number(this._barsSel.value) || 4;
      this._recomputePlan();
    });
    this._barsField.append(barsLbl, this._barsSel);

    // Tail field
    const tailField = document.createElement("div");
    tailField.className = "wse-field";
    const tailLbl = document.createElement("span");
    tailLbl.className = "wse-label";
    tailLbl.textContent = "FX Tail";
    this._tailSel = document.createElement("select");
    this._tailSel.className = "wam-select";
    this._tailSel.setAttribute("data-stem-tail", "");
    for (const t of STEM_TAIL_OPTIONS) {
      const opt = document.createElement("option");
      opt.value = String(t);
      opt.textContent = t === "auto" ? "Auto" : `${t} s`;
      if (t === this._tailSec) opt.selected = true;
      this._tailSel.appendChild(opt);
    }
    this._tailSel.addEventListener("change", () => {
      const v = this._tailSel.value;
      this._tailSec = v === "auto" ? "auto" : Number(v);
      this._recomputePlan();
    });
    tailField.append(tailLbl, this._tailSel);

    // Sample rate field
    const rateField = document.createElement("div");
    rateField.className = "wse-field";
    const rateLbl = document.createElement("span");
    rateLbl.className = "wse-label";
    rateLbl.textContent = "Sample Rate";
    this._rateSel = document.createElement("select");
    this._rateSel.className = "wam-select";
    this._rateSel.setAttribute("data-stem-rate", "");
    this._rateSel.addEventListener("change", () => {
      this._sampleRate = Number(this._rateSel.value) || 48000;
      this._recomputePlan();
    });
    rateField.append(rateLbl, this._rateSel);

    // Bit depth field
    const bitsField = document.createElement("div");
    bitsField.className = "wse-field";
    const bitsLbl = document.createElement("span");
    bitsLbl.className = "wse-label";
    bitsLbl.textContent = "Bit Depth";
    this._bitsSel = document.createElement("select");
    this._bitsSel.className = "wam-select";
    this._bitsSel.setAttribute("data-stem-bits", "");
    for (const bits of WAV_BIT_DEPTHS) {
      const opt = document.createElement("option");
      opt.value = String(bits);
      opt.textContent = bits === 32 ? "32-bit Float" : `${bits}-bit PCM`;
      if (bits === this._bitDepth) opt.selected = true;
      this._bitsSel.appendChild(opt);
    }
    this._bitsSel.addEventListener("change", () => {
      this._bitDepth = Number(this._bitsSel.value) || 24;
      this._recomputePlan();
    });
    bitsField.append(bitsLbl, this._bitsSel);

    grid.append(rangeField, this._barsField, tailField, rateField, bitsField);
    const note = document.createElement("p");
    note.className = "wam-kit-hint";
    note.textContent = "Stems render Post-FX & Post-Fader/Pan (skipping Master FX). Full Mix includes Master FX & Limiter.";
    settingsSec.append(settingsHead, grid, note);

    // 2. Destination section
    const dirSec = document.createElement("div");
    dirSec.className = "wse-section";
    const dirHead = document.createElement("div");
    dirHead.className = "wam-kit-head";
    const dirTitle = document.createElement("span");
    dirTitle.className = "wam-kit-title";
    dirTitle.textContent = "Output Destination";
    dirHead.append(dirTitle);

    this._dirRow = document.createElement("div");
    this._dirRow.className = "wse-dir-row";
    this._pickDirBtn = document.createElement("button");
    this._pickDirBtn.type = "button";
    this._pickDirBtn.className = "wam-btn";
    this._pickDirBtn.setAttribute("data-stem-pick-dir", "");
    setIcon(this._pickDirBtn, "folder-open", "Choose Folder…");
    this._pickDirBtn.addEventListener("click", () => this._handlePickDir());
    this._dirStatusEl = document.createElement("span");
    this._dirStatusEl.className = "wse-dir-status";
    this._dirStatusEl.setAttribute("data-stem-dir-status", "");
    this._dirRow.append(this._pickDirBtn, this._dirStatusEl);

    const dirOpts = document.createElement("div");
    dirOpts.className = "wse-dir-row";
    this._subfolderWrap = document.createElement("label");
    this._subfolderWrap.className = "wam-check";
    this._subfolderCb = document.createElement("input");
    this._subfolderCb.type = "checkbox";
    this._subfolderCb.checked = this._useSubfolder;
    this._subfolderCb.setAttribute("data-stem-subfolder", "");
    this._subfolderCb.addEventListener("change", () => {
      this._useSubfolder = this._subfolderCb.checked;
    });
    this._subfolderLbl = document.createElement("span");
    this._subfolderWrap.append(this._subfolderCb, this._subfolderLbl);

    this._dlFallbackWrap = document.createElement("label");
    this._dlFallbackWrap.className = "wam-check";
    this._dlFallbackCb = document.createElement("input");
    this._dlFallbackCb.type = "checkbox";
    this._dlFallbackCb.checked = this._useDownloads;
    this._dlFallbackCb.setAttribute("data-stem-download-fallback", "");
    this._dlFallbackCb.addEventListener("change", () => {
      this._useDownloads = this._dlFallbackCb.checked;
      this._syncDirUI();
      this._syncRunState();
    });
    const dlFallbackLbl = document.createElement("span");
    dlFallbackLbl.textContent = "Download individually instead";
    this._dlFallbackWrap.append(this._dlFallbackCb, dlFallbackLbl);

    this._unsupportedDirNote = document.createElement("p");
    this._unsupportedDirNote.className = "wam-kit-hint";
    this._unsupportedDirNote.textContent =
      "Folder picker is unavailable in this browser — stems will download as individual WAV files.";

    dirOpts.append(this._subfolderWrap, this._dlFallbackWrap);
    dirSec.append(dirHead, this._dirRow, dirOpts, this._unsupportedDirNote);

    // 3. Stems checklist
    const listSec = document.createElement("div");
    listSec.className = "wse-section";
    const listHead = document.createElement("div");
    listHead.className = "wam-kit-head";
    const listTitle = document.createElement("span");
    listTitle.className = "wam-kit-title";
    listTitle.textContent = "Stems";
    this._listCountLbl = document.createElement("span");
    this._listCountLbl.className = "wam-kit-count";
    const selectSeg = document.createElement("div");
    selectSeg.className = "wam-seg";
    const mkSelBtn = (lbl, fn) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wam-btn";
      b.dataset.size = "xs";
      b.textContent = lbl;
      b.addEventListener("click", fn);
      return b;
    };
    selectSeg.append(
      mkSelBtn("All", () => this._selectPreset("all")),
      mkSelBtn("Audible", () => this._selectPreset("audible")),
      mkSelBtn("None", () => this._selectPreset("none")),
    );
    listHead.append(listTitle, this._listCountLbl, selectSeg);

    this._stemListEl = document.createElement("div");
    this._stemListEl.className = "wam-list wse-stem-list";
    listSec.append(listHead, this._stemListEl);

    body.append(settingsSec, dirSec, listSec);

    // Footer
    const foot = document.createElement("div");
    foot.className = "wse-foot";
    const progTrack = document.createElement("div");
    progTrack.className = "wse-progress-track";
    this._progressFill = document.createElement("div");
    this._progressFill.className = "wse-progress-fill";
    progTrack.appendChild(this._progressFill);

    const footRow = document.createElement("div");
    footRow.className = "wse-foot-row";
    this._summaryEl = document.createElement("span");
    this._summaryEl.className = "wse-summary";
    this._cancelBtn = document.createElement("button");
    this._cancelBtn.type = "button";
    this._cancelBtn.className = "wam-btn wse-spacer";
    this._cancelBtn.textContent = "Close";
    this._cancelBtn.addEventListener("click", () => this.close());
    this._runBtn = document.createElement("button");
    this._runBtn.type = "button";
    this._runBtn.className = "wam-btn";
    this._runBtn.dataset.tone = "accent";
    this._runBtn.dataset.size = "md";
    this._runBtn.setAttribute("data-stem-run", "");
    this._runBtn.addEventListener("click", () => this._startExport());
    footRow.append(this._summaryEl, this._cancelBtn, this._runBtn);

    this._statusEl = document.createElement("div");
    this._statusEl.className = "wse-status";
    foot.append(progTrack, footRow, this._statusEl);

    card.append(head, body, foot);
    this.appendChild(card);
  }

  _populateSampleRates(rates) {
    if (!this._rateSel) return;
    this._rateSel.innerHTML = "";
    for (const r of rates) {
      const opt = document.createElement("option");
      opt.value = String(r);
      opt.textContent = fmtRate(r);
      if (r === this._sampleRate) opt.selected = true;
      this._rateSel.appendChild(opt);
    }
  }

  _recomputePlan({ resetSelection = false } = {}) {
    this._plan = computeStemPlan(this._song, {
      sources: this._sources,
      mode: this._mode,
      bars: this._bars,
      tailSec: this._tailSec,
      sampleRate: this._sampleRate,
      bitDepth: this._bitDepth,
      includeMaster: true,
    });

    if (resetSelection) {
      this._selectedKeys.clear();
      for (const s of this._plan.stems) {
        if (s.defaultSelected) this._selectedKeys.add(s.key);
      }
    } else {
      const valid = new Set(this._plan.stems.filter((s) => s.supported).map((s) => s.key));
      for (const k of [...this._selectedKeys]) {
        if (!valid.has(k)) this._selectedKeys.delete(k);
      }
    }

    const p = this._plan;
    this._arrBtn.disabled = !p.hasScenes;
    this._arrBtn.title = p.hasScenes
      ? `Render all ${p.sceneCount} scenes (${p.arrangementBars} bars)`
      : "No scenes in this song — add scenes in the Scenes panel to render an arrangement";
    this._arrBtn.textContent = p.hasScenes
      ? `Arrangement (${p.arrangementBars} bars · ${p.sceneCount} scenes)`
      : "Arrangement (no scenes)";
    // `.wam-btn[data-active]` matches attribute presence, not value.
    this._arrBtn.toggleAttribute("data-active", p.mode === "arrangement");
    this._loopBtn.toggleAttribute("data-active", p.mode === "loop");
    this._barsField.hidden = p.mode === "arrangement";
    this._subfolderLbl.textContent = `Create subfolder "${p.subfolder}/"`;

    this._renderStemList();
    this._syncRunState();
  }

  _selectPreset(kind) {
    if (!this._plan || this._rendering) return;
    this._selectedKeys.clear();
    for (const s of this._plan.stems) {
      if (!s.supported) continue;
      if (kind === "all") this._selectedKeys.add(s.key);
      else if (kind === "audible" && !s.muted) this._selectedKeys.add(s.key);
    }
    this._renderStemList();
    this._syncRunState();
  }

  _renderStemList() {
    if (!this._stemListEl || !this._plan) return;
    this._stemListEl.innerHTML = "";
    const selectedSupported = this._plan.stems.filter((s) => s.supported && this._selectedKeys.has(s.key));
    this._listCountLbl.textContent = `${selectedSupported.length}/${this._plan.stems.length} selected`;

    for (const s of this._plan.stems) {
      const row = document.createElement("label");
      row.className = "wam-list-row wse-stem-row";
      row.dataset.stemKey = s.key;
      row.setAttribute("data-disabled", String(!s.supported));
      if (s.supported && !this._rendering) row.setAttribute("data-clickable", "");

      const st = this._rowStatus.get(s.key);
      if (st?.state) row.setAttribute("data-state", st.state);

      const checkWrap = document.createElement("span");
      checkWrap.className = "wam-check wam-check-compact";
      checkWrap.style.setProperty("--slider-accent", s.color);
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = s.supported && this._selectedKeys.has(s.key);
      cb.disabled = !s.supported || this._rendering;
      cb.addEventListener("change", () => {
        if (cb.checked) this._selectedKeys.add(s.key);
        else this._selectedKeys.delete(s.key);
        this._syncRunState();
        const count = this._plan.stems.filter((item) => item.supported && this._selectedKeys.has(item.key)).length;
        this._listCountLbl.textContent = `${count}/${this._plan.stems.length} selected`;
      });
      checkWrap.appendChild(cb);

      const swatch = document.createElement("span");
      swatch.className = "wse-swatch";
      swatch.style.background = s.color;

      const main = document.createElement("div");
      main.className = "wam-list-main";
      const titleRow = document.createElement("div");
      titleRow.className = "wse-stem-title-row";
      const name = document.createElement("span");
      name.className = "wam-list-name";
      name.textContent = s.label;
      if (s.skipReason) name.title = s.skipReason;
      titleRow.appendChild(name);

      if (s.tags.length) {
        const tags = document.createElement("span");
        tags.className = "wse-tags";
        for (const t of s.tags) {
          const badge = document.createElement("span");
          badge.className = "wse-tag";
          badge.textContent = t;
          tags.appendChild(badge);
        }
        titleRow.appendChild(tags);
      }

      const file = document.createElement("span");
      file.className = "wam-list-sub";
      file.textContent = s.filename;
      file.title = s.filename;
      main.append(titleRow, file);

      const status = document.createElement("span");
      status.className = "wam-list-meta wse-row-status";
      if (!s.supported) {
        status.textContent = "Unavailable";
      } else if (st?.text) {
        if (st.ok) {
          status.setAttribute("data-ok", "true");
          setIcon(status, "check", st.text);
        } else {
          status.textContent = st.text;
        }
      } else {
        status.textContent = "Ready";
      }

      row.append(checkWrap, swatch, main, status);
      this._stemListEl.appendChild(row);
    }
  }

  async _handlePickDir() {
    if (this._rendering) return;
    const res = await pickExportDirectory();
    if (res.cancelled) return;
    if (res.ok && res.handle) {
      this._dirHandle = res.handle;
      this._dirState = { ok: true, name: res.name, error: null, state: "ok" };
    } else {
      this._dirHandle = null;
      this._dirState = { ok: false, name: res.name, error: res.error || "Folder permission denied.", state: "error" };
    }
    this._syncDirUI();
    this._syncRunState();
  }

  _syncDirUI() {
    const supported = canPickExportDirectory();
    this._dirRow.hidden = !supported || this._useDownloads;
    this._subfolderWrap.hidden = !supported || this._useDownloads;
    this._dlFallbackWrap.hidden = !supported;
    this._unsupportedDirNote.hidden = supported;

    if (supported && !this._useDownloads) {
      if (this._dirHandle && this._dirState.ok) {
        this._dirStatusEl.setAttribute("data-state", "ok");
        setIcon(this._dirStatusEl, "check", `${this._dirState.name} (writable)`);
      } else if (this._dirState.error) {
        this._dirStatusEl.setAttribute("data-state", "error");
        setIcon(this._dirStatusEl, "triangle-alert", this._dirState.error);
      } else {
        this._dirStatusEl.setAttribute("data-state", "warn");
        setIcon(this._dirStatusEl, "triangle-alert", "Pick an output folder to export");
      }
    }
  }

  _syncRunState() {
    if (!this._plan) return;
    const count = this._plan.stems.filter((s) => s.supported && this._selectedKeys.has(s.key)).length;
    const totalBytes = count * this._plan.bytesPerStem;
    const tailStr = this._plan.tailSec > 0 ? ` + ${this._plan.tailSec}s tail` : "";
    this._summaryEl.textContent =
      `${fmtDuration(this._plan.bodySec)}${tailStr} · ${count} WAV${count === 1 ? "" : "s"} · ~${formatBytes(totalBytes)}`;

    const needDir = canPickExportDirectory() && !this._useDownloads;
    const dirReady = !needDir || (!!this._dirHandle && this._dirState.ok);
    this._runBtn.disabled = this._rendering || count === 0 || !dirReady;
    this._cancelBtn.textContent = this._rendering ? "Cancel Export" : "Close";
    if (this._rendering) this._cancelBtn.dataset.tone = "danger";
    else delete this._cancelBtn.dataset.tone;

    if (this._rendering) {
      setIcon(this._runBtn, "loader", "Rendering…");
    } else if (this._useDownloads) {
      setIcon(this._runBtn, "download", `Export ${count} WAV${count === 1 ? "" : "s"}`);
    } else {
      setIcon(this._runBtn, "folder-open", `Export ${count} WAV${count === 1 ? "" : "s"}`);
    }
  }

  _setProgress(pct) {
    if (this._progressFill) this._progressFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  }

  _setStatus(text, { error = false, ok = false } = {}) {
    if (!this._statusEl) return;
    this._statusEl.textContent = text;
    this._statusEl.toggleAttribute("data-error", error);
    this._statusEl.toggleAttribute("data-ok", ok);
  }

  async _startExport() {
    if (this._rendering || !this._plan) return;
    const needDir = canPickExportDirectory() && !this._useDownloads;
    if (needDir) {
      const check = await validateExportDirectory(this._dirHandle, { request: true });
      if (!check.ok) {
        this._dirState = { ok: false, name: check.name, error: check.error, state: "error" };
        this._syncDirUI();
        this._syncRunState();
        this._setStatus(check.error || "Please pick a writable output folder.", { error: true });
        return;
      }
    }

    this._rendering = true;
    this._abortCtrl = new AbortController();
    this._rowStatus.clear();
    this._renderStemList();
    this._syncRunState();
    this._setProgress(0);

    try {
      const res = await exportStems(this._song, {
        plan: this._plan,
        selectedKeys: this._selectedKeys,
        sources: this._sources,
        dirHandle: this._useDownloads ? null : this._dirHandle,
        subfolder: this._useDownloads || !this._useSubfolder ? null : this._plan.subfolder,
        useDownloads: this._useDownloads,
        signal: this._abortCtrl.signal,
        onProgress: ({ index, total, stem, phase, percent }) => {
          this._setProgress(percent);
          if (phase === "rendering") {
            this._rowStatus.set(stem.key, { state: "rendering", text: "Rendering…", ok: false });
            this._setStatus(`Rendering ${index + 1}/${total}: ${stem.label}…`);
            this._renderStemList();
          }
        },
        onStemResult: ({ key, bytes }) => {
          this._rowStatus.set(key, { state: "done", text: formatBytes(bytes), ok: true });
          this._renderStemList();
        },
      });

      if (res.cancelled) {
        this._setStatus(`Cancelled after ${res.written.length} file${res.written.length === 1 ? "" : "s"}.`);
      } else {
        const dest = res.subfolder
          ? `${res.folderName}/${res.subfolder}`
          : res.folderName || "downloads";
        this._setStatus(
          `Exported ${res.written.length} WAV${res.written.length === 1 ? "" : "s"} (${formatBytes(res.totalBytes)}) to ${dest}.`,
          { ok: true },
        );
      }
    } catch (err) {
      this._setStatus(`Export failed: ${String(err?.message ?? err)}`, { error: true });
    } finally {
      this._rendering = false;
      this._abortCtrl = null;
      this._renderStemList();
      this._syncRunState();
    }
  }
}

if (typeof customElements !== "undefined" && !customElements.get("wam-stem-exporter")) {
  customElements.define("wam-stem-exporter", WamStemExporterModal);
}
