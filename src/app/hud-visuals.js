/**
 * `<hud-visuals-app>` — Pure HTML/CSS/SVG Glitchy Data HUD visualizer (`#hud-visuals`).
 *
 * Subdivides the viewport into beat-morphing sharp rectangles per instrument,
 * hosting live trigger/param stream logs, real + fabricated telemetry,
 * per-instrument animated SVG doodads (including the Acid quacking duck),
 * and CSS `mix-blend-mode` architectural overlays.
 *
 * Zero React or Three.js dependencies — driven by the shared `VisualBus` +
 * `VisualSyncAdapter` + `MockPerformanceSimulator` pipeline.
 */

import { StoreKeys } from "../web-audio/global/store-keys.js";
import { VisualBus } from "../visuals/engine/visual-bus.js";
import { VisualSyncAdapter } from "../visuals/engine/sync-adapter.js";
import { MockPerformanceSimulator } from "../visuals/engine/mock-simulator.js";
import { createInstrumentDoodad } from "../visuals/hud/instrument-doodads.js";
import {
  HUD_PALETTES,
  LAYOUT_PRESETS,
  computeGridTemplate,
  formatMidiNote,
  makeFabricatedTelemetry,
} from "../visuals/hud/hud-layout.js";

const HUD_CSS_ID = "wam-hud-visuals-css";
const MAX_TILE_STREAM = 10;

function injectHudCSS() {
  if (typeof document === "undefined") return;
  if (document.getElementById(HUD_CSS_ID)) return;
  const s = document.createElement("style");
  s.id = HUD_CSS_ID;
  s.textContent = /* css */ `
    hud-visuals-app {
      display: block;
      position: relative;
      width: 100vw;
      height: 100vh;
      overflow: hidden;
      background: var(--hud-bg, #121315);
      color: var(--hud-text, #c2c7d0);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
      font-size: 11px;
      line-height: 1.25;
      -webkit-user-select: none;
      user-select: none;
    }
    hud-visuals-app *,
    hud-visuals-app *::before,
    hud-visuals-app *::after {
      box-sizing: border-box;
      border-radius: 0 !important;
    }
    .hud-root {
      position: relative;
      width: 100%;
      height: 100%;
      padding: 6px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      background:
        repeating-linear-gradient(
          0deg,
          transparent 0px,
          transparent 3px,
          rgba(255, 255, 255, 0.012) 3px,
          rgba(255, 255, 255, 0.012) 4px
        ),
        var(--hud-bg, #121315);
    }
    .hud-topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 4px 8px;
      background: var(--hud-surface, #181a1d);
      border: 1px solid var(--hud-border, #343840);
      min-height: 28px;
      z-index: 20;
    }
    .hud-brand {
      display: flex;
      align-items: center;
      gap: 10px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      font-size: 10px;
      color: var(--hud-text, #c2c7d0);
      white-space: nowrap;
      overflow: hidden;
    }
    .hud-clock-badge {
      padding: 1px 6px;
      border: 1px solid var(--hud-border, #343840);
      background: var(--hud-elevated, #202226);
      color: var(--hud-accent, #aeb4c0);
      font-variant-numeric: tabular-nums;
    }
    .hud-layout-tag {
      color: var(--hud-muted, #707682);
    }
    .hud-controls {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 4px;
    }
    .hud-root[data-controls-hidden="true"] .hud-controls-body {
      display: none;
    }
    .hud-btn,
    .hud-select,
    .hud-input {
      background: var(--hud-elevated, #202226);
      color: var(--hud-text, #c2c7d0);
      border: 1px solid var(--hud-border, #343840);
      font-family: inherit;
      font-size: 10px;
      letter-spacing: 0.05em;
      padding: 2px 7px;
      height: 21px;
      margin: 0;
      cursor: pointer;
    }
    .hud-btn[data-active="true"] {
      border-color: var(--hud-border-hot, #8d94a1);
      background: var(--hud-surface, #181a1d);
      color: var(--hud-accent, #aeb4c0);
    }
    .hud-btn:hover,
    .hud-select:hover {
      border-color: var(--hud-border-hot, #8d94a1);
    }
    .hud-sync-popover {
      position: absolute;
      top: 38px;
      right: 6px;
      z-index: 30;
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 8px;
      background: var(--hud-surface, #181a1d);
      border: 1px solid var(--hud-border-hot, #8d94a1);
    }
    .hud-sync-popover[hidden] {
      display: none;
    }
    .hud-grid {
      position: relative;
      flex: 1 1 auto;
      min-height: 0;
      display: grid;
      gap: 6px;
      grid-template-columns: repeat(3, 1fr);
      grid-auto-rows: minmax(0, 1fr);
      transition:
        grid-template-columns 0.48s cubic-bezier(0.22, 1, 0.36, 1),
        grid-template-rows 0.48s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .hud-tile {
      --hud-accent: var(--hud-palette-accent, #aeb4c0);
      --hud-inner-a: 1fr;
      --hud-inner-b: 1fr;
      position: relative;
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      background: var(--hud-surface, #181a1d);
      border: 1px solid var(--hud-border, #343840);
      overflow: hidden;
    }
    .hud-tile[data-hit="true"] {
      border-color: var(--hud-border-hot, #8d94a1);
    }
    .hud-tile[data-glitch="true"] {
      transform: translate(var(--hud-glitch-x, 0px), var(--hud-glitch-y, 0px));
    }
    .hud-tile-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 4px 7px;
      background: var(--hud-elevated, #202226);
      border-bottom: 1px solid var(--hud-border, #343840);
      font-size: 10px;
      letter-spacing: 0.06em;
      text-transform: uppercase;
    }
    .hud-tile-title {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .hud-led {
      width: 6px;
      height: 6px;
      background: var(--hud-muted, #707682);
      display: inline-block;
      flex: 0 0 auto;
    }
    .hud-tile[data-hit="true"] .hud-led {
      background: var(--hud-accent, #aeb4c0);
    }
    .hud-tile-flags {
      display: flex;
      align-items: center;
      gap: 6px;
      font-variant-numeric: tabular-nums;
      color: var(--hud-muted, #707682);
      white-space: nowrap;
    }
    .hud-acc-tag {
      padding: 0 4px;
      border: 1px solid var(--hud-border, #343840);
      opacity: 0.3;
    }
    .hud-acc-tag[data-active="true"] {
      opacity: 1;
      border-color: var(--hud-accent, #aeb4c0);
      color: var(--hud-accent, #aeb4c0);
    }
    .hud-tile-split {
      flex: 1 1 auto;
      min-height: 0;
      display: grid;
      grid-template-columns: var(--hud-inner-a, 1fr) var(--hud-inner-b, 1fr);
      border-bottom: 1px solid var(--hud-border, #343840);
    }
    .hud-tile-left {
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      border-right: 1px solid var(--hud-border, #343840);
    }
    .hud-tile-doodad {
      position: relative;
      flex: 1 1 58%;
      min-height: 62px;
      padding: 4px 6px;
      display: flex;
      align-items: center;
      justify-content: center;
      border-bottom: 1px solid var(--hud-border, #343840);
      color: var(--hud-text, #c2c7d0);
      overflow: hidden;
    }
    .hud-doodad-svg {
      width: 100%;
      height: 100%;
      max-height: 92px;
      display: block;
    }
    .hud-doodad-meta {
      position: absolute;
      left: 6px;
      bottom: 3px;
      font-size: 9px;
      letter-spacing: 0.05em;
      color: var(--hud-muted, #707682);
      pointer-events: none;
    }
    .hud-bitmatrix {
      position: absolute;
      top: 5px;
      right: 5px;
      display: grid;
      grid-template-columns: repeat(4, 3px);
      gap: 2px;
      pointer-events: none;
    }
    .hud-bit {
      width: 3px;
      height: 3px;
      background: var(--hud-border, #343840);
    }
    .hud-bit[data-on="true"] {
      background: var(--hud-accent, #aeb4c0);
    }
    .hud-tile-stats {
      flex: 0 0 auto;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 1px;
      background: var(--hud-border, #343840);
    }
    .hud-stat {
      background: var(--hud-surface, #181a1d);
      padding: 2px 5px;
      display: flex;
      justify-content: space-between;
      gap: 4px;
      font-size: 9px;
      font-variant-numeric: tabular-nums;
      min-width: 0;
    }
    .hud-stat-k {
      color: var(--hud-muted, #707682);
    }
    .hud-stat-v {
      color: var(--hud-text, #c2c7d0);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .hud-tile-stream {
      min-width: 0;
      min-height: 0;
      padding: 4px 6px;
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      gap: 2px;
      overflow: hidden;
      background: var(--hud-bg, #121315);
      font-size: 9.5px;
      font-variant-numeric: tabular-nums;
    }
    .hud-stream-line {
      display: flex;
      justify-content: space-between;
      gap: 6px;
      white-space: nowrap;
      overflow: hidden;
      color: var(--hud-muted, #707682);
    }
    .hud-stream-line:last-child {
      color: var(--hud-text, #c2c7d0);
    }
    .hud-stream-line[data-kind="PRM"] {
      color: var(--hud-accent, #aeb4c0);
    }
    .hud-tile-steps {
      height: 11px;
      display: grid;
      grid-template-columns: repeat(16, 1fr);
      gap: 2px;
      padding: 2px 4px;
      background: var(--hud-elevated, #202226);
    }
    .hud-step-cell {
      background: var(--hud-border, #343840);
      opacity: 0.45;
    }
    .hud-step-cell[data-active="true"] {
      background: var(--hud-accent, #aeb4c0);
      opacity: 1;
    }
    .hud-step-cell[data-recent="true"] {
      background: var(--hud-text, #c2c7d0);
      opacity: 0.72;
    }
    .hud-blend-layer {
      position: absolute;
      inset: 0;
      pointer-events: none;
      overflow: hidden;
      z-index: 10;
    }
    .hud-blend-layer[hidden] {
      display: none;
    }
    .hud-blend-rect {
      position: absolute;
      top: 0;
      left: 0;
      will-change: transform, width, height;
      transition: width 0.6s ease, height 0.6s ease;
    }
  `;
  (document.head ?? document.documentElement).appendChild(s);
}

const MORPH_MODES = Object.freeze(["bar", "2bar", "4bar", "beat", "off"]);

const BLEND_SPECS = Object.freeze([
  { mode: "difference", bg: "var(--hud-overlay-a, #c8ccd4)", border: "none", opacity: 0.85 },
  { mode: "exclusion", bg: "transparent", border: "1px solid var(--hud-overlay-a, #c8ccd4)", opacity: 0.75 },
  { mode: "difference", bg: "var(--hud-overlay-b, #8f96a3)", border: "none", opacity: 0.55 },
  { mode: "screen", bg: "transparent", border: "1px solid var(--hud-overlay-b, #8f96a3)", opacity: 0.35 },
  { mode: "exclusion", bg: "var(--hud-overlay-a, #c8ccd4)", border: "none", opacity: 0.3 },
  { mode: "difference", bg: "transparent", border: "2px solid var(--hud-overlay-a, #c8ccd4)", opacity: 0.65 },
]);

function isEmbeddedMode() {
  if (typeof location === "undefined") return false;
  try {
    return new URLSearchParams(location.search).get("embed") === "1" || location.hash.includes("embed");
  } catch {
    return false;
  }
}

export class HudVisualsApp extends HTMLElement {
  constructor() {
    super();
    this.bus = new VisualBus();
    this.sync = new VisualSyncAdapter(this.bus);
    this.sim = new MockPerformanceSimulator(this.bus, this.sync);
    this.autoSim = true;

    this._paletteId = "monolith";
    this._layoutIndex = 0;
    this._morphMode = "2bar";
    this._slowEnergy = 0;
    this._blendEnabled = true;
    this._controlsHidden = isEmbeddedMode();
    this._lastMorphStamp = "";
    this._rafId = null;
    this._lastFrameMs = 0;
    this._startMs = 0;

    this._tiles = new Map();
    this._blendRects = [];
    this._unsubs = [];
    this._storeListener = null;
    this._onKeyDown = null;
  }

  connectedCallback() {
    injectHudCSS();
    this.innerHTML = "";

    const root = document.createElement("div");
    root.className = "hud-root";
    if (this._controlsHidden) root.dataset.controlsHidden = "true";
    this._root = root;

    // ---- Top bar ----
    const topbar = document.createElement("header");
    topbar.className = "hud-topbar";

    const brand = document.createElement("div");
    brand.className = "hud-brand";
    brand.innerHTML = `<span>WAM // DATA_HUD</span>`;

    const clockBadge = document.createElement("span");
    clockBadge.className = "hud-clock-badge";
    clockBadge.textContent = "BAR 01 : B1 : S01 // 128 BPM";
    this._clockBadge = clockBadge;

    const layoutTag = document.createElement("span");
    layoutTag.className = "hud-layout-tag";
    layoutTag.textContent = `[${LAYOUT_PRESETS[0]}]`;
    this._layoutTag = layoutTag;

    brand.append(clockBadge, layoutTag);

    const controls = document.createElement("div");
    controls.className = "hud-controls";

    const controlsBody = document.createElement("div");
    controlsBody.className = "hud-controls hud-controls-body";

    const mkBtn = (label, { active = false, onClick } = {}) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "hud-btn";
      b.textContent = label;
      b.dataset.active = String(active);
      if (onClick) b.addEventListener("click", onClick);
      return b;
    };

    this._simBtn = mkBtn("SIM", {
      active: false,
      onClick: () => {
        this.sim.toggle();
        this._syncControlButtons();
      },
    });

    const morphSelect = document.createElement("select");
    morphSelect.className = "hud-select";
    morphSelect.setAttribute("data-hud-morph", "");
    morphSelect.title = "Beat morph cadence";
    for (const m of MORPH_MODES) {
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = `MORPH:${m.toUpperCase()}`;
      morphSelect.appendChild(opt);
    }
    morphSelect.value = this._morphMode;
    morphSelect.addEventListener("change", () => {
      this._morphMode = morphSelect.value;
    });

    const snapBtn = mkBtn("SNAP", {
      onClick: () => this.cycleLayout(),
    });
    snapBtn.setAttribute("data-hud-snap", "");

    this._blendBtn = mkBtn("BLEND", {
      active: this._blendEnabled,
      onClick: () => this.setBlendEnabled(!this._blendEnabled),
    });
    this._blendBtn.setAttribute("data-hud-blend", "");

    const palSelect = document.createElement("select");
    palSelect.className = "hud-select";
    palSelect.setAttribute("data-hud-palette", "");
    for (const pal of Object.values(HUD_PALETTES)) {
      const opt = document.createElement("option");
      opt.value = pal.id;
      opt.textContent = pal.label.toUpperCase();
      palSelect.appendChild(opt);
    }
    palSelect.value = this._paletteId;
    palSelect.addEventListener("change", () => this.setPalette(palSelect.value));
    this._palSelect = palSelect;

    this._syncBtn = mkBtn("SYNC:OFF", {
      active: false,
      onClick: () => {
        this._syncPopover.hidden = !this._syncPopover.hidden;
      },
    });
    this._syncBtn.setAttribute("data-hud-sync-toggle", "");

    const hideBtn = mkBtn("H", {
      onClick: () => {
        this._controlsHidden = !this._controlsHidden;
        root.dataset.controlsHidden = String(this._controlsHidden);
      },
    });
    hideBtn.title = "Toggle controls (shortcut: H)";

    controlsBody.append(this._simBtn, morphSelect, snapBtn, this._blendBtn, palSelect, this._syncBtn);
    controls.append(controlsBody, hideBtn);
    topbar.append(brand, controls);

    // ---- Sync Popover ----
    const syncPop = document.createElement("div");
    syncPop.className = "hud-sync-popover";
    syncPop.hidden = true;
    const transportSelect = document.createElement("select");
    transportSelect.className = "hud-select";
    transportSelect.setAttribute("data-hud-sync-transport", "");
    transportSelect.title = "Sync transport (BroadcastChannel vs WebSocket)";
    for (const [val, label] of [
      ["broadcast", "BC"],
      ["distributed", "WS"],
    ]) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      transportSelect.appendChild(opt);
    }
    transportSelect.value = this.sync.settings.transport || "distributed";
    const urlInput = document.createElement("input");
    urlInput.className = "hud-input";
    urlInput.size = 24;
    urlInput.value = this.sync.settings.url || "ws://localhost:3003/ws";
    const syncTransportVisibility = () => {
      urlInput.hidden = transportSelect.value === "broadcast";
    };
    syncTransportVisibility();
    transportSelect.addEventListener("change", syncTransportVisibility);
    const chInput = document.createElement("input");
    chInput.className = "hud-input";
    chInput.size = 10;
    chInput.value = this.sync.settings.channel || "wam";
    const connBtn = mkBtn("CONNECT", {
      onClick: () => {
        if (this.sync.status === "off" || this.sync.status === "local") {
          this.sync.connect({
            transport: transportSelect.value,
            url: urlInput.value.trim(),
            channel: chInput.value.trim() || "wam",
          });
        } else {
          this.sync.disconnect({ save: true });
        }
        syncPop.hidden = true;
        this._syncControlButtons();
      },
    });
    this._syncConnBtn = connBtn;
    syncPop.append(transportSelect, urlInput, chInput, connBtn);
    this._syncPopover = syncPop;

    // ---- Main subdivided grid ----
    const grid = document.createElement("main");
    grid.className = "hud-grid";
    this._grid = grid;

    // ---- Blend-mode overlay layer ----
    const blendLayer = document.createElement("div");
    blendLayer.className = "hud-blend-layer";
    this._blendLayer = blendLayer;
    this._blendRects = BLEND_SPECS.map((spec) => {
      const r = document.createElement("div");
      r.className = "hud-blend-rect";
      r.style.mixBlendMode = spec.mode;
      r.style.background = spec.bg;
      r.style.border = spec.border;
      r.style.opacity = String(spec.opacity);
      blendLayer.appendChild(r);
      return r;
    });

    root.append(topbar, syncPop, grid, blendLayer);
    this.appendChild(root);

    this.setPalette(this._paletteId);

    // Wire bus & sync listeners
    this._unsubs.push(this.bus.onStructureChange(() => this._rebuildTiles()));
    this._unsubs.push(this.sim.onChange(() => this._syncControlButtons()));
    this._unsubs.push(
      this.sync.onChange((adapter) => {
        this._syncControlButtons();
        const latest = adapter.messages[0];
        if (latest) {
          if ((latest.source === "ws" || latest.source === "bc") && this.sim.running) {
            this.sim.stop();
          }
          if (latest.key === StoreKeys.TRIGGER || latest.key === StoreKeys.PARAM_CHANGE) {
            this._appendTileStream(latest.key, latest.payload);
          }
        }
      }),
    );

    // Also inspect local window._store when mounted alongside in-page Playground
    if (globalThis._store?.addListener) {
      this._storeListener = {
        storeUpdated: (key, value) => {
          if (this.sync.status !== "off") return;
          if (key === StoreKeys.TRIGGER) {
            this.bus.pushTrigger(value);
            this._appendTileStream(key, value);
          } else if (key === StoreKeys.PARAM_CHANGE) {
            this.bus.pushParam(value);
            this._appendTileStream(key, value);
          } else if (key === StoreKeys.TRANSPORT_BEAT) {
            this.bus.pushBeat(value);
          } else if (key === StoreKeys.INSTRUMENTS_LIST) {
            if (Array.isArray(value) && value.length && this.sim.running) this.sim.stop();
            this.bus.setInstruments(value);
          } else if (key === StoreKeys.TRANSPORT_PLAYING) {
            this.bus.setPlaying(value);
          } else if (key === StoreKeys.TRANSPORT_BPM) {
            this.bus.setBpm(value);
          } else if (key === StoreKeys.SONG_NAME) {
            this.bus.setSongName(value);
          }
        },
      };
      globalThis._store.addListener(this._storeListener);
    }

    this._onKeyDown = (e) => {
      if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      if (e.key === "h" || e.key === "H") {
        this._controlsHidden = !this._controlsHidden;
        this._root.dataset.controlsHidden = String(this._controlsHidden);
      } else if (e.key === " ") {
        e.preventDefault();
        this.cycleLayout();
      }
    };
    window.addEventListener("keydown", this._onKeyDown);

    this.sync.start();
    const existingList = globalThis._store?.get?.(StoreKeys.INSTRUMENTS_LIST);
    if (Array.isArray(existingList) && existingList.length) {
      this.bus.setInstruments(existingList);
    } else if (this.autoSim && !this.sync.settings.enabled && !isEmbeddedMode() && !this.bus.slots.length) {
      this.sim.start();
    } else {
      this._rebuildTiles();
    }

    this._syncControlButtons();
    this._startMs = performance.now();
    this._lastFrameMs = this._startMs;
    const loop = (now) => {
      this._rafId = requestAnimationFrame(loop);
      const dt = Math.min(0.1, Math.max(0.001, (now - this._lastFrameMs) / 1000));
      this._lastFrameMs = now;
      this.tickFrame(dt, now);
    };
    this._rafId = requestAnimationFrame(loop);
  }

  disconnectedCallback() {
    if (this._rafId != null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (this._onKeyDown) {
      window.removeEventListener("keydown", this._onKeyDown);
      this._onKeyDown = null;
    }
    if (this._storeListener && globalThis._store?.removeListener) {
      globalThis._store.removeListener(this._storeListener);
      this._storeListener = null;
    }
    for (const off of this._unsubs) off();
    this._unsubs = [];
    this.sim.dispose();
    this.sync.dispose();
    this._tiles.clear();
  }

  setPalette(id) {
    const pal = HUD_PALETTES[id] || HUD_PALETTES.monolith;
    this._paletteId = pal.id;
    if (this._palSelect) this._palSelect.value = pal.id;
    this.style.setProperty("--hud-bg", pal.bg);
    this.style.setProperty("--hud-surface", pal.surface);
    this.style.setProperty("--hud-elevated", pal.elevated);
    this.style.setProperty("--hud-border", pal.border);
    this.style.setProperty("--hud-border-hot", pal.borderHot);
    this.style.setProperty("--hud-text", pal.text);
    this.style.setProperty("--hud-muted", pal.muted);
    this.style.setProperty("--hud-palette-accent", pal.accent);
    this.style.setProperty("--hud-overlay-a", pal.overlayA);
    this.style.setProperty("--hud-overlay-b", pal.overlayB);
    this._syncTileAccents();
  }

  setBlendEnabled(on) {
    this._blendEnabled = !!on;
    if (this._blendLayer) this._blendLayer.hidden = !this._blendEnabled;
    if (this._blendBtn) this._blendBtn.dataset.active = String(this._blendEnabled);
  }

  cycleLayout(step = 1) {
    this._layoutIndex = (this._layoutIndex + step + LAYOUT_PRESETS.length) % LAYOUT_PRESETS.length;
    if (this._layoutTag) this._layoutTag.textContent = `[${LAYOUT_PRESETS[this._layoutIndex]}]`;
    this._applyGridTemplate(0, 0);
  }

  /** Directly ingest one stream message into both bus & tile stream log (used by tests/embedders). */
  pushStreamEvent(key, payload) {
    if (key === StoreKeys.TRIGGER) {
      this.bus.pushTrigger(payload);
      this._appendTileStream(key, payload);
    } else if (key === StoreKeys.PARAM_CHANGE) {
      this.bus.pushParam(payload);
      this._appendTileStream(key, payload);
    } else if (key === StoreKeys.TRANSPORT_BEAT) {
      this.bus.pushBeat(payload);
    } else if (key === StoreKeys.INSTRUMENTS_LIST) {
      this.bus.setInstruments(payload);
    }
  }

  _syncControlButtons() {
    if (this._simBtn) {
      this._simBtn.dataset.active = String(this.sim.running);
      this._simBtn.textContent = this.sim.running ? "SIM:ON" : "SIM:OFF";
    }
    if (this._syncBtn) {
      const st = this.sync.status;
      const modeTag = st === "connected" ? (this.sync.settings.transport === "broadcast" ? "BC" : "WS") : st.toUpperCase();
      this._syncBtn.textContent = `SYNC:${modeTag}`;
      this._syncBtn.dataset.active = String(st === "connected" || st === "local");
    }
    if (this._syncConnBtn) {
      this._syncConnBtn.textContent =
        this.sync.status === "off" || this.sync.status === "local" ? "CONNECT" : "DISCONNECT";
    }
  }

  _syncTileAccents() {
    const pal = HUD_PALETTES[this._paletteId] || HUD_PALETTES.monolith;
    for (const entry of this._tiles.values()) {
      const color = pal.useTrackColors && entry.slot.color ? entry.slot.color : pal.accent;
      entry.el.style.setProperty("--hud-accent", color);
    }
  }

  _rebuildTiles() {
    if (!this._grid) return;
    this._grid.innerHTML = "";
    this._tiles.clear();

    const slots = this.bus.slots;
    if (!slots.length) {
      const empty = document.createElement("div");
      empty.className = "hud-tile";
      empty.innerHTML = `<div class="hud-tile-head"><span>CH.00 // AWAITING STREAM</span><span>IDLE</span></div>`;
      this._grid.appendChild(empty);
      return;
    }

    for (const slot of slots) {
      const key = slot.id ?? `slot:${slot.slot}`;
      const tile = document.createElement("section");
      tile.className = "hud-tile";
      tile.dataset.slotKey = String(key);
      tile.dataset.instrument = slot.instrument || "unknown";

      const head = document.createElement("div");
      head.className = "hud-tile-head";

      const title = document.createElement("div");
      title.className = "hud-tile-title";
      const led = document.createElement("span");
      led.className = "hud-led";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = `CH.${String(slot.slot ?? 1).padStart(2, "0")} // ${(slot.name || slot.instrument || "INST").toUpperCase()}`;
      title.append(led, nameSpan);

      const flags = document.createElement("div");
      flags.className = "hud-tile-flags";
      const posSpan = document.createElement("span");
      posSpan.textContent = "01:01";
      const velSpan = document.createElement("span");
      velSpan.textContent = "V.00";
      const accSpan = document.createElement("span");
      accSpan.className = "hud-acc-tag";
      accSpan.textContent = "ACC";
      flags.append(posSpan, velSpan, accSpan);
      head.append(title, flags);

      const split = document.createElement("div");
      split.className = "hud-tile-split";

      const left = document.createElement("div");
      left.className = "hud-tile-left";

      const doodadWrap = document.createElement("div");
      doodadWrap.className = "hud-tile-doodad";
      const doodad = createInstrumentDoodad(slot.instrument, slot.color);

      const bitmatrix = document.createElement("div");
      bitmatrix.className = "hud-bitmatrix";
      const bits = [];
      for (let b = 0; b < 16; b++) {
        const dot = document.createElement("span");
        dot.className = "hud-bit";
        bitmatrix.appendChild(dot);
        bits.push(dot);
      }

      const doodadMeta = document.createElement("div");
      doodadMeta.className = "hud-doodad-meta";
      doodadMeta.textContent = doodad.kind.toUpperCase();
      doodadWrap.append(doodad.el, bitmatrix, doodadMeta);

      const statsGrid = document.createElement("div");
      statsGrid.className = "hud-tile-stats";
      const statKeys = ["NOTE", "FLT", "IOI", "HITS", "CRC", "ENT", "PH_D", "BUS"];
      const statEls = {};
      for (const sk of statKeys) {
        const cell = document.createElement("div");
        cell.className = "hud-stat";
        const kEl = document.createElement("span");
        kEl.className = "hud-stat-k";
        kEl.textContent = sk;
        const vEl = document.createElement("span");
        vEl.className = "hud-stat-v";
        vEl.textContent = "--";
        cell.append(kEl, vEl);
        statsGrid.appendChild(cell);
        statEls[sk] = vEl;
      }

      left.append(doodadWrap, statsGrid);

      const streamBox = document.createElement("div");
      streamBox.className = "hud-tile-stream";

      split.append(left, streamBox);

      const stepsBar = document.createElement("div");
      stepsBar.className = "hud-tile-steps";
      const stepCells = [];
      for (let st = 0; st < 16; st++) {
        const c = document.createElement("span");
        c.className = "hud-step-cell";
        stepsBar.appendChild(c);
        stepCells.push(c);
      }

      tile.append(head, split, stepsBar);
      this._grid.appendChild(tile);

      this._tiles.set(key, {
        key,
        slot,
        el: tile,
        doodad,
        doodadMeta,
        bits,
        posSpan,
        velSpan,
        accSpan,
        statEls,
        streamBox,
        stepCells,
      });
    }

    this._syncTileAccents();
    this._applyGridTemplate(0, 0);
  }

  _appendTileStream(key, payload) {
    if (!payload || typeof payload !== "object") return;
    const slotKey = payload.id ?? `slot:${payload.slot ?? 0}`;
    const tileEntry = this._tiles.get(slotKey);
    if (!tileEntry) return;

    const line = document.createElement("div");
    line.className = "hud-stream-line";
    const kind = key === StoreKeys.PARAM_CHANGE ? "PRM" : "TRG";
    line.dataset.kind = kind;

    const bar = String(Number(payload.bar ?? this.bus.clock.bar ?? 0) + 1).padStart(2, "0");
    const step = String(Number(payload.step ?? this.bus.clock.step ?? 0) + 1).padStart(2, "0");
    let body = "";
    if (kind === "PRM") {
      const val = Number.isFinite(Number(payload.value))
        ? Number(payload.value).toFixed(2).replace(/\.00$/, "")
        : String(payload.value);
      body = `${payload.param}=${val}`;
    } else {
      const notePart = payload.note != null ? `n=${payload.note}` : "hit";
      const velPart = `v=${Number(payload.velocity ?? 0.8).toFixed(2)}`;
      const flag = payload.accent ? "!" : payload.open ? "o" : "";
      body = `${notePart} ${velPart}${flag ? " " + flag : ""}`;
    }

    const left = document.createElement("span");
    left.textContent = `${bar}:${step} ${kind}`;
    const right = document.createElement("span");
    right.textContent = body;
    line.append(left, right);

    tileEntry.streamBox.appendChild(line);
    while (tileEntry.streamBox.children.length > MAX_TILE_STREAM) {
      tileEntry.streamBox.firstElementChild.remove();
    }
  }

  _applyGridTemplate(beatPhase = 0, energy = 0) {
    if (!this._grid || !this._tiles.size) return;
    const tpl = computeGridTemplate(this._tiles.size, this._layoutIndex, beatPhase, energy);
    this._grid.style.gridTemplateColumns = tpl.columns;
    this._grid.style.gridTemplateRows = tpl.rows;
    if (this._layoutTag) this._layoutTag.textContent = `[${tpl.name}]`;
    let idx = 0;
    for (const entry of this._tiles.values()) {
      const sp = tpl.spans[idx++];
      if (sp) {
        entry.el.style.gridColumn = sp.colSpan > 1 ? `span ${sp.colSpan}` : "";
        entry.el.style.gridRow = sp.rowSpan > 1 ? `span ${sp.rowSpan}` : "";
      }
    }
  }

  /** Advance one visual frame — callable directly from tests or animation loop. */
  tickFrame(dt = 0.016, nowMs = performance.now()) {
    this.bus.tick(dt, nowMs);
    const clock = this.bus.clock;
    const elapsed = Math.max(0, (nowMs - this._startMs) / 1000);

    // Beat-synced morph cadence check
    let stamp = "";
    if (this._morphMode === "beat") stamp = `${clock.bar}:${clock.beat}`;
    else if (this._morphMode === "bar") stamp = `${clock.bar}`;
    else if (this._morphMode === "2bar") stamp = `${Math.floor(clock.bar / 2)}`;
    else if (this._morphMode === "4bar") stamp = `${Math.floor(clock.bar / 4)}`;

    if (stamp && stamp !== this._lastMorphStamp && this._morphMode !== "off") {
      if (this._lastMorphStamp !== "") {
        this._layoutIndex = (this._layoutIndex + 1) % LAYOUT_PRESETS.length;
      }
      this._lastMorphStamp = stamp;
    }

    if (this._clockBadge) {
      const bStr = String(clock.bar + 1).padStart(2, "0");
      const sStr = String(clock.step + 1).padStart(2, "0");
      this._clockBadge.textContent = `BAR ${bStr} : B${clock.beat + 1} : S${sStr} // ${Math.round(clock.bpm)} BPM`;
    }

    this._slowEnergy += (this.bus.pulses.any - this._slowEnergy) * Math.min(1, dt * 1.4);
    const gridDriftPhase = elapsed * 0.065;
    this._applyGridTemplate(gridDriftPhase, this._slowEnergy);

    for (const entry of this._tiles.values()) {
      const env = this.bus.getSignalForSlot(entry.key) || {};
      const energy = Number(env.energy ?? 0);
      const isHit = energy > 0.28;
      entry.el.dataset.hit = String(isHit);

      // Slow inner subdivision drift (multi-second breathing, not rapid beat strobing)
      const osc = Math.sin(elapsed * 0.3 + (entry.slot.slot ?? 1) * 1.1);
      const aW = Math.max(0.75, 1.04 + osc * 0.14 + this._slowEnergy * 0.08);
      const bW = Math.max(0.65, 0.96 - osc * 0.1);
      entry.el.style.setProperty("--hud-inner-a", `${aW.toFixed(3)}fr`);
      entry.el.style.setProperty("--hud-inner-b", `${bW.toFixed(3)}fr`);

      const glitch = (env.accentEnergy ?? 0) > 0.55;
      entry.el.dataset.glitch = String(glitch);
      if (glitch) {
        const gx = Math.round(Math.sin(elapsed * 90 + (entry.slot.slot ?? 1)) * 2);
        const gy = Math.round(Math.cos(elapsed * 77 + (entry.slot.slot ?? 1)) * 1);
        entry.el.style.setProperty("--hud-glitch-x", `${gx}px`);
        entry.el.style.setProperty("--hud-glitch-y", `${gy}px`);
      }

      entry.posSpan.textContent = `${String((env.bar ?? 0) + 1).padStart(2, "0")}:${String((env.step ?? 0) + 1).padStart(2, "0")}`;
      entry.velSpan.textContent = `V.${String(Math.round(Number(env.velocity ?? 0) * 99)).padStart(2, "0")}`;
      entry.accSpan.dataset.active = String((env.accentEnergy ?? 0) > 0.25);

      entry.doodad.update(env, clock, dt, elapsed);

      const cutoff = env.params?.cutoff ?? env.params?.filterFreq;
      if (typeof cutoff === "number" && Number.isFinite(cutoff)) {
        entry.doodadMeta.textContent = `${entry.doodad.kind.toUpperCase()} // CUT ${Math.round(cutoff)}HZ`;
      } else if (entry.doodad.kind === "cymbal") {
        entry.doodadMeta.textContent = env.open ? "CYMBAL // OPEN" : "CYMBAL // CLSD";
      } else {
        entry.doodadMeta.textContent = `${entry.doodad.kind.toUpperCase()} // ${entry.slot.instrument?.toUpperCase() || "SYS"}`;
      }

      // Autonomous 4x4 bitmask matrix
      const maskSeed = (entry.slot.slot ?? 1) * 19 + (env.hitCount ?? 0) * 7 + Math.floor(elapsed * 3);
      for (let b = 0; b < 16; b++) {
        entry.bits[b].dataset.on = String(((maskSeed >> (b % 8)) ^ b) % 3 === 0);
      }

      // Update real + fabricated stats cells
      const telem = makeFabricatedTelemetry(entry.key, env, clock, elapsed);
      const hitSteps = new Set((env.recentHits || []).map((h) => h.step));
      entry.statEls.NOTE.textContent = formatMidiNote(env.lastNote);
      entry.statEls.FLT.textContent =
        typeof cutoff === "number"
          ? `${Math.round(cutoff)}Hz`
          : env.paramNorm?.cutoff != null
            ? `${Math.round(env.paramNorm.cutoff * 100)}%`
            : `${Math.round(energy * 100)}%`;
      entry.statEls.IOI.textContent = telem.ioiMs;
      entry.statEls.HITS.textContent = String(telem.hits).padStart(3, "0");
      entry.statEls.CRC.textContent = telem.crc;
      entry.statEls.ENT.textContent = telem.entropy;
      entry.statEls.PH_D.textContent = telem.phaseDelta;
      entry.statEls.BUS.textContent = telem.busLoad;

      for (let st = 0; st < 16; st++) {
        const cell = entry.stepCells[st];
        cell.dataset.active = String(clock.step === st && isHit);
        cell.dataset.recent = String(hitSteps.has(st));
      }
    }

    // Update mix-blend-mode architectural overlay rectangles (slow architectural drift)
    if (this._blendEnabled && this._blendRects.length) {
      const downE = this.bus.pulses.downbeat;

      this._blendRects.forEach((rect, i) => {
        const phase = elapsed * (0.04 + i * 0.015) + i * 1.3 + Math.floor(clock.bar / 2) * 0.45;
        const wPct = i % 2 === 0 ? 10 + 18 * Math.abs(Math.sin(phase + this._slowEnergy * 0.25)) : 28 + this._slowEnergy * 18;
        const hPct = i % 3 === 0 ? 100 : 12 + 26 * Math.abs(Math.cos(phase * 0.8 + downE * 0.2));
        const xPct = (50 + 42 * Math.sin(phase * 0.7)) - wPct * 0.5;
        const yPct = i % 3 === 0 ? 0 : (50 + 38 * Math.cos(phase * 0.6)) - hPct * 0.5;

        rect.style.width = `${wPct.toFixed(1)}%`;
        rect.style.height = `${hPct.toFixed(1)}%`;
        rect.style.transform = `translate3d(${xPct.toFixed(1)}vw, ${yPct.toFixed(1)}vh, 0)`;
      });
    }
  }
}

if (!customElements.get("hud-visuals-app")) {
  customElements.define("hud-visuals-app", HudVisualsApp);
}
