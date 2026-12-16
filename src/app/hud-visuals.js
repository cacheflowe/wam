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
import { VisualSyncAdapter, summarizeMessage } from "../visuals/engine/sync-adapter.js";
import { MockPerformanceSimulator } from "../visuals/engine/mock-simulator.js";
import { createInstrumentDoodad } from "../visuals/hud/instrument-doodads.js";
import "../visuals/ui/visual-hud.js";
import {
  HUD_PALETTES,
  LAYOUT_PRESETS,
  computeGridTemplate,
  formatMidiNote,
  makeFabricatedTelemetry,
} from "../visuals/hud/hud-layout.js";

const HUD_CSS_ID = "wam-hud-visuals-css";
const MAX_TILE_STREAM = 40;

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
    .hud-layout-tag {
      color: var(--hud-text, #c2c7d0);
      font-variant-numeric: tabular-nums;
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
      container-type: size;
      container-name: hud-tile;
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
      gap: clamp(6px, 1.5cqmin, 16px);
      padding: clamp(4px, 1.2cqh, 14px) clamp(7px, 1.8cqw, 20px);
      background: var(--hud-elevated, #202226);
      border-bottom: 1px solid var(--hud-border, #343840);
      font-size: clamp(10px, 2.4cqmin, 24px);
      letter-spacing: 0.06em;
      text-transform: uppercase;
    }
    .hud-tile-title {
      display: flex;
      align-items: center;
      gap: clamp(6px, 1.5cqmin, 16px);
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .hud-led {
      width: clamp(6px, 1.5cqmin, 16px);
      height: clamp(6px, 1.5cqmin, 16px);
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
      gap: clamp(6px, 1.4cqmin, 14px);
      font-variant-numeric: tabular-nums;
      color: var(--hud-muted, #707682);
      white-space: nowrap;
    }
    .hud-acc-tag {
      padding: 0 clamp(4px, 0.9cqw, 10px);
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
      min-height: 48px;
      padding: clamp(4px, 1.5cqh, 18px) clamp(6px, 1.8cqw, 20px);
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
      max-width: 92%;
      max-height: 86%;
      display: block;
    }
    .hud-doodad-meta {
      position: absolute;
      left: clamp(6px, 1.5cqw, 16px);
      bottom: clamp(3px, 1cqh, 10px);
      font-size: clamp(9px, 2cqmin, 19px);
      letter-spacing: 0.05em;
      color: var(--hud-muted, #707682);
      pointer-events: none;
    }
    .hud-bitmatrix {
      position: absolute;
      top: clamp(5px, 1.4cqh, 14px);
      right: clamp(5px, 1.4cqw, 14px);
      display: grid;
      grid-template-columns: repeat(4, clamp(3px, 0.85cqmin, 8px));
      gap: clamp(2px, 0.5cqmin, 5px);
      pointer-events: none;
    }
    .hud-bit {
      width: clamp(3px, 0.85cqmin, 8px);
      height: clamp(3px, 0.85cqmin, 8px);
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
      padding: clamp(2px, 0.9cqh, 10px) clamp(5px, 1.3cqw, 14px);
      display: flex;
      justify-content: space-between;
      gap: 4px;
      font-size: clamp(9px, 2cqmin, 19px);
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
      padding: clamp(4px, 1.4cqh, 16px) clamp(6px, 1.8cqw, 20px);
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      gap: clamp(2px, 0.7cqh, 8px);
      overflow: hidden;
      background: var(--hud-bg, #121315);
      font-size: clamp(9.5px, 2.1cqmin, 20px);
      font-variant-numeric: tabular-nums;
    }
    .hud-stream-line {
      flex: 0 0 auto;
      line-height: 1.35;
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
      flex: 0 0 auto;
      min-height: 30px;
      height: clamp(32px, 18cqh, 110px);
      display: grid;
      grid-template-columns: repeat(16, minmax(0, 1fr));
      gap: clamp(3px, 0.6cqw, 8px);
      padding: clamp(4px, 1cqh, 12px) clamp(6px, 1.2cqw, 16px);
      background: var(--hud-elevated, #202226);
      border-top: 1px solid var(--hud-border, #343840);
    }
    .hud-step-cell {
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding-bottom: clamp(2px, 0.6cqh, 8px);
      font-size: clamp(8.5px, 1.9cqmin, 20px);
      line-height: 1;
      font-variant-numeric: tabular-nums;
      background: var(--hud-bg, #121315);
      border: 1px solid var(--hud-border, #343840);
      color: var(--hud-muted, #707682);
      opacity: 0.7;
      user-select: none;
    }
    @container hud-tile (min-width: 680px) {
      .hud-tile-stats {
        grid-template-columns: repeat(4, minmax(0, 1fr));
      }
    }
    @container hud-tile (max-width: 340px) and (min-height: 320px) {
      .hud-tile-split {
        grid-template-columns: 1fr;
        grid-template-rows: 1.25fr 0.75fr;
      }
      .hud-tile-left {
        border-right: none;
        border-bottom: 1px solid var(--hud-border, #343840);
      }
    }
    @container hud-tile (max-width: 320px) {
      .hud-tile-steps {
        grid-template-columns: repeat(8, minmax(0, 1fr));
        height: clamp(48px, 24cqh, 96px);
      }
    }
    @container hud-tile (max-height: 185px) {
      .hud-tile-doodad {
        min-height: 32px;
      }
      .hud-tile-steps {
        min-height: 24px;
        height: clamp(24px, 18cqh, 36px);
      }
    }
    @container hud-tile (max-height: 165px) {
      .hud-tile-stats {
        display: none;
      }
    }
    .hud-step-cell[data-beat-start="true"] {
      border-left-color: var(--hud-border-hot, #8d94a1);
    }
    .hud-step-cell[data-recent="true"] {
      background: var(--hud-surface, #181a1d);
      border-color: var(--hud-text, #c2c7d0);
      color: var(--hud-text, #c2c7d0);
      opacity: 0.9;
    }
    .hud-step-cell[data-playhead="true"] {
      box-shadow: inset 0 2px 0 var(--hud-text, #c2c7d0);
      opacity: 1;
    }
    .hud-step-cell[data-active="true"] {
      background: var(--hud-accent, #aeb4c0);
      border-color: var(--hud-accent, #aeb4c0);
      color: var(--hud-bg, #121315);
      font-weight: 700;
      opacity: 1;
    }
    .hud-step-cell[data-pulse="true"] {
      box-shadow: 0 0 10px var(--hud-accent, #aeb4c0);
      filter: brightness(1.18);
    }
    .hud-stream-tile-body {
      flex: 1 1 auto;
      min-height: 0;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      gap: clamp(2px, 0.7cqh, 6px);
      padding: clamp(4px, 1.4cqh, 14px) clamp(6px, 1.6cqw, 18px);
      background: var(--hud-bg, #121315);
      font-size: clamp(9.5px, 2cqmin, 19px);
      font-variant-numeric: tabular-nums;
    }
    .hud-glog-row {
      flex: 0 0 auto;
      line-height: 1.35;
      display: flex;
      align-items: baseline;
      gap: clamp(5px, 1.2cqw, 12px);
      padding: clamp(1px, 0.4cqh, 4px) clamp(4px, 0.9cqw, 10px);
      border-left: 2px solid var(--hud-border-hot, #8d94a1);
      background: rgba(255, 255, 255, 0.018);
      white-space: nowrap;
      overflow: hidden;
    }
    .hud-glog-seq {
      color: var(--hud-muted, #707682);
      flex: 0 0 auto;
    }
    .hud-glog-src {
      padding: 0 clamp(3px, 0.7cqw, 6px);
      border: 1px solid var(--hud-border, #343840);
      color: var(--hud-accent, #aeb4c0);
      font-size: 0.85em;
      text-transform: uppercase;
      flex: 0 0 auto;
    }
    .hud-glog-key {
      color: var(--hud-text, #c2c7d0);
      flex: 0 0 auto;
    }
    .hud-glog-sum {
      color: var(--hud-muted, #707682);
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }
    .hud-glog-row:last-child .hud-glog-sum {
      color: var(--hud-text, #c2c7d0);
    }
    .hud-stream-tile-foot {
      flex: 0 0 auto;
      min-height: 28px;
      height: clamp(28px, 14cqh, 64px);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: clamp(4px, 1cqh, 10px) clamp(7px, 1.6cqw, 18px);
      background: var(--hud-elevated, #202226);
      border-top: 1px solid var(--hud-border, #343840);
      font-size: clamp(9px, 1.9cqmin, 17px);
      font-variant-numeric: tabular-nums;
      color: var(--hud-muted, #707682);
    }
    .hud-glog-spark {
      display: flex;
      align-items: flex-end;
      gap: 2px;
      height: 70%;
      flex: 1 1 auto;
      max-width: 140px;
    }
    .hud-glog-bar {
      flex: 1 1 0;
      min-height: 2px;
      height: 18%;
      background: var(--hud-border, #343840);
      transition: height 0.45s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .hud-glog-bar[data-hot="true"] {
      background: var(--hud-accent, #aeb4c0);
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

export function readHudUrlOptions(search = typeof location !== "undefined" ? location.search : "") {
  try {
    const p = new URLSearchParams(search || "");
    const rawBars = Number(p.get("loopBars"));
    const palette = p.get("palette");
    const morph = p.get("morph");
    return {
      exportMode: p.get("export") === "1",
      loopBars: Number.isFinite(rawBars) && rawBars > 0 ? Math.round(rawBars) : 0,
      palette: palette && HUD_PALETTES[palette] ? palette : null,
      morph: morph && MORPH_MODES.includes(morph) ? morph : null,
    };
  } catch {
    return { exportMode: false, loopBars: 0, palette: null, morph: null };
  }
}

export class HudVisualsApp extends HTMLElement {
  constructor() {
    super();
    this.bus = new VisualBus();
    this.sync = new VisualSyncAdapter(this.bus);
    this.sim = new MockPerformanceSimulator(this.bus, this.sync);
    this.autoSim = true;

    this._paletteId = "chroma";
    this._layoutIndex = 0;
    this._morphMode = "2bar";
    this._exportMode = false;
    this._loopBars = 0;
    this._slowEnergy = 0;
    this._blendEnabled = false;
    this._hideInactive = true;
    this._streamTileMode = "auto";
    this._lastMorphStamp = "";
    this._rafId = null;
    this._lastFrameMs = 0;
    this._startMs = 0;

    this._tiles = new Map();
    this._streamTile = null;
    this._directStreamLog = [];
    this._directLogSeq = 0;
    this._lastRenderedMsgId = -1;
    this._lastSlotSig = null;
    this._sparkBuckets = Array.from({ length: 16 }, () => ({ pct: 16, hot: false }));
    this._sparkPeak = 0;
    this._sparkHot = false;
    this._lastSparkSampleMs = 0;
    this._blendRects = [];
    this._unsubs = [];
    this._storeListener = null;
    this._onKeyDown = null;
    this._resizeObserver = null;
    this._onResize = null;
  }

  connectedCallback() {
    const urlOpts = readHudUrlOptions();
    if (urlOpts.exportMode) this._exportMode = true;
    if (urlOpts.loopBars > 0) this._loopBars = urlOpts.loopBars;
    if (urlOpts.palette) this._paletteId = urlOpts.palette;
    if (urlOpts.morph) this._morphMode = urlOpts.morph;

    injectHudCSS();
    this.innerHTML = "";

    const root = document.createElement("div");
    root.className = "hud-root";
    this._root = root;

    // ---- Main subdivided grid (full viewport, no permanent chrome header) ----
    const grid = document.createElement("main");
    grid.className = "hud-grid";
    this._grid = grid;

    // ---- Blend-mode overlay layer (off by default) ----
    const blendLayer = document.createElement("div");
    blendLayer.className = "hud-blend-layer";
    blendLayer.hidden = !this._blendEnabled;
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

    // ---- Shared collapsible <wam-visual-hud> drawer + floating status pill ----
    const hudSettingsEl = this._buildHudSettingsTab();
    const visualHud = document.createElement("wam-visual-hud");
    visualHud.configure({
      title: "WAM // DATA_HUD",
      bus: this.bus,
      sync: this.sync,
      sim: this.sim,
      visible: false,
      extraTabs: [{ id: "hud", label: "HUD", content: hudSettingsEl }],
      hotkeysLeft: "Space Snap · D / H HUD",
      hotkeysRight: "F Fullscreen",
      onToggleFullscreen: () => this._toggleFullscreen(),
    });
    this._visualHud = visualHud;
    if (this._exportMode) visualHud.hidden = true;

    root.append(grid, blendLayer, visualHud);
    this.appendChild(root);

    this.setPalette(this._paletteId);

    // Wire bus & sync listeners
    this._unsubs.push(this.bus.onStructureChange(() => this._rebuildTiles()));
    this._unsubs.push(
      this.sync.onChange((adapter) => {
        const latest = adapter.messages[0];
        if (latest) {
          if ((latest.source === "ws" || latest.source === "bc" || latest.source === "direct") && this.sim.running) {
            this.sim.stop({ preserveClock: true });
          }
          if (latest.key === StoreKeys.TRIGGER || latest.key === StoreKeys.PARAM_CHANGE) {
            this._appendTileStream(latest.key, latest.payload);
          }
        }
        this._renderGlobalStreamTile();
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
      if (e.key === "d" || e.key === "D" || e.key === "h" || e.key === "H") {
        this._visualHud?.toggle();
      } else if (e.key === "f" || e.key === "F") {
        this._toggleFullscreen();
      } else if (e.key === " ") {
        e.preventDefault();
        this.cycleLayout();
      }
    };
    window.addEventListener("keydown", this._onKeyDown);

    this._onResize = () => this._applyGridTemplate(0, this._slowEnergy);
    window.addEventListener("resize", this._onResize);
    if (typeof ResizeObserver !== "undefined") {
      this._resizeObserver = new ResizeObserver(() => this._onResize?.());
      this._resizeObserver.observe(this);
    }

    this.sync.start();
    const existingList = globalThis._store?.get?.(StoreKeys.INSTRUMENTS_LIST);
    if (Array.isArray(existingList) && existingList.length) {
      this.bus.setInstruments(existingList);
    } else if (this.autoSim && !this.sync.settings.enabled && !isEmbeddedMode() && !this.bus.slots.length) {
      this.sim.start();
    } else {
      this._rebuildTiles();
    }

    this._visualHud?.refresh();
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
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    if (this._onResize) {
      window.removeEventListener("resize", this._onResize);
      this._onResize = null;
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

  _buildHudSettingsTab() {
    const wrap = document.createElement("div");
    wrap.className = "vhud-tab-panel";

    const layoutCard = document.createElement("div");
    layoutCard.className = "vhud-card";
    const layoutLbl = document.createElement("span");
    layoutLbl.className = "vhud-card-label";
    layoutLbl.textContent = "Layout & Beat Morph";

    const snapRow = document.createElement("div");
    snapRow.className = "vhud-row";
    snapRow.style.justifyContent = "space-between";
    const layoutTag = document.createElement("span");
    layoutTag.className = "hud-layout-tag";
    layoutTag.textContent = `[${LAYOUT_PRESETS[0]}]`;
    this._layoutTag = layoutTag;

    const snapBtn = document.createElement("button");
    snapBtn.type = "button";
    snapBtn.className = "vhud-btn";
    snapBtn.setAttribute("data-hud-snap", "");
    snapBtn.textContent = "Snap Layout [Space]";
    snapBtn.addEventListener("click", () => this.cycleLayout());
    snapRow.append(layoutTag, snapBtn);

    const morphRow = document.createElement("div");
    morphRow.className = "vhud-row";
    morphRow.style.justifyContent = "space-between";
    const morphLbl = document.createElement("span");
    morphLbl.textContent = "Morph Cadence";
    morphLbl.style.opacity = "0.75";
    const morphSelect = document.createElement("select");
    morphSelect.className = "vhud-select";
    morphSelect.style.width = "140px";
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
    morphRow.append(morphLbl, morphSelect);

    const streamRow = document.createElement("div");
    streamRow.className = "vhud-row";
    streamRow.style.justifyContent = "space-between";
    const streamLbl = document.createElement("span");
    streamLbl.textContent = "Stream Log Tile";
    streamLbl.style.opacity = "0.75";
    const streamModeSelect = document.createElement("select");
    streamModeSelect.className = "vhud-select";
    streamModeSelect.style.width = "155px";
    streamModeSelect.setAttribute("data-hud-stream-mode", "");
    for (const [val, label] of [
      ["auto", "AUTO (FILL VOIDS)"],
      ["always", "ALWAYS SHOW"],
      ["off", "OFF"],
    ]) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      streamModeSelect.appendChild(opt);
    }
    streamModeSelect.value = this._streamTileMode;
    streamModeSelect.addEventListener("change", () => this.setStreamTileMode(streamModeSelect.value));
    this._streamModeSelect = streamModeSelect;
    streamRow.append(streamLbl, streamModeSelect);

    layoutCard.append(layoutLbl, snapRow, morphRow, streamRow);

    const lookCard = document.createElement("div");
    lookCard.className = "vhud-card";
    const lookLbl = document.createElement("span");
    lookLbl.className = "vhud-card-label";
    lookLbl.textContent = "Appearance";

    const palRow = document.createElement("div");
    palRow.className = "vhud-row";
    palRow.style.justifyContent = "space-between";
    const palLbl = document.createElement("span");
    palLbl.textContent = "Color Palette";
    palLbl.style.opacity = "0.75";
    const palSelect = document.createElement("select");
    palSelect.className = "vhud-select";
    palSelect.style.width = "155px";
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
    palRow.append(palLbl, palSelect);

    const blendBtn = document.createElement("button");
    blendBtn.type = "button";
    blendBtn.className = "vhud-btn";
    blendBtn.setAttribute("data-hud-blend", "");
    blendBtn.dataset.active = String(this._blendEnabled);
    blendBtn.textContent = this._blendEnabled ? "Blend Overlays: ON" : "Blend Overlays: OFF";
    blendBtn.addEventListener("click", () => this.setBlendEnabled(!this._blendEnabled));
    this._blendBtn = blendBtn;

    const hideInactiveBtn = document.createElement("button");
    hideInactiveBtn.type = "button";
    hideInactiveBtn.className = "vhud-btn";
    hideInactiveBtn.setAttribute("data-hud-hide-inactive", "");
    hideInactiveBtn.dataset.active = String(this._hideInactive);
    hideInactiveBtn.textContent = this._hideInactive ? "Hide Muted / Empty: ON" : "Hide Muted / Empty: OFF";
    hideInactiveBtn.addEventListener("click", () => this.setHideInactive(!this._hideInactive));
    this._hideInactiveBtn = hideInactiveBtn;

    lookCard.append(lookLbl, palRow, blendBtn, hideInactiveBtn);
    wrap.append(layoutCard, lookCard);
    return wrap;
  }

  setHideInactive(on) {
    this._hideInactive = !!on;
    if (this._hideInactiveBtn) {
      this._hideInactiveBtn.dataset.active = String(this._hideInactive);
      this._hideInactiveBtn.textContent = this._hideInactive
        ? "Hide Muted / Empty: ON"
        : "Hide Muted / Empty: OFF";
    }
    this._rebuildTiles();
  }

  _visibleSlots() {
    if (!this._hideInactive) return this.bus.slots;
    return this.bus.slots.filter((s) => s.active !== false && s.audible !== false && s.hasPattern !== false);
  }

  setStreamTileMode(mode) {
    this._streamTileMode = mode === "always" || mode === "off" ? mode : "auto";
    if (this._streamModeSelect) this._streamModeSelect.value = this._streamTileMode;
    this._applyGridTemplate(0, 0);
  }

  _createGlobalStreamTile() {
    const el = document.createElement("section");
    el.className = "hud-tile hud-stream-tile";
    el.setAttribute("data-hud-stream-tile", "");

    const head = document.createElement("div");
    head.className = "hud-tile-head";
    const title = document.createElement("div");
    title.className = "hud-tile-title";
    const led = document.createElement("span");
    led.className = "hud-led";
    const titleSpan = document.createElement("span");
    titleSpan.textContent = "SYS.00 // SYNC_STREAM";
    title.append(led, titleSpan);

    const flags = document.createElement("div");
    flags.className = "hud-tile-flags";
    const statusTag = document.createElement("span");
    statusTag.textContent = "OFF";
    const pktTag = document.createElement("span");
    pktTag.textContent = "PKT 0000";
    flags.append(statusTag, pktTag);
    head.append(title, flags);

    const body = document.createElement("div");
    body.className = "hud-stream-tile-body";

    const foot = document.createElement("div");
    foot.className = "hud-stream-tile-foot";
    const activeLabel = document.createElement("span");
    activeLabel.textContent = "ACTIVE 0/0";
    const spark = document.createElement("div");
    spark.className = "hud-glog-spark";
    const bars = [];
    for (let i = 0; i < 16; i++) {
      const bar = document.createElement("span");
      bar.className = "hud-glog-bar";
      spark.appendChild(bar);
      bars.push(bar);
    }
    const chLabel = document.createElement("span");
    chLabel.textContent = "CH wam";
    foot.append(activeLabel, spark, chLabel);

    el.append(head, body, foot);
    return { el, body, statusTag, pktTag, activeLabel, chLabel, bars };
  }

  _renderGlobalStreamTile(force = false) {
    const stTile = this._streamTile;
    if (!stTile || !stTile.el.isConnected) return;

    const msgs = this.sync.messages.length ? this.sync.messages : this._directStreamLog;
    const latestId = msgs[0]?.id ?? -1;

    const status = this.sim.running && this.sync.status === "off"
      ? "SIM"
      : this.sync.status === "connected"
        ? (this.sync.settings.transport === "broadcast" ? "BC" : "WS")
        : String(this.sync.status || "off").toUpperCase();
    stTile.statusTag.textContent = status;
    stTile.pktTag.textContent = `PKT ${String(Math.max(0, msgs[0]?.id ?? msgs.length)).padStart(4, "0")}`;
    stTile.activeLabel.textContent = `ACTIVE ${this._tiles.size}/${this.bus.slots.length}`;
    stTile.chLabel.textContent = `CH ${this.sync.settings.channel || "wam"}`;
    stTile.el.dataset.hit = String(msgs[0] ? Date.now() - msgs[0].ts < 140 : false);

    const prevRenderedId = this._lastRenderedMsgId;
    if (!force && latestId === prevRenderedId && stTile.body.children.length > 0) {
      this._sampleStreamSpark(false, Date.now());
      return;
    }
    this._lastRenderedMsgId = latestId;

    for (const msg of msgs) {
      if (prevRenderedId >= 0 && (msg.id ?? -1) <= prevRenderedId) break;
      const vel = Number(msg.payload?.velocity ?? (msg.key === StoreKeys.TRANSPORT_BEAT ? 0.45 : 0.7));
      this._sparkPeak = Math.max(this._sparkPeak, Math.min(1, Number.isFinite(vel) ? vel : 0.5));
      if (msg.key === StoreKeys.TRIGGER || msg.key === StoreKeys.PARAM_CHANGE) {
        this._sparkHot = true;
      }
      if (prevRenderedId < 0) break;
    }

    const recent = msgs.slice(0, 48).reverse();
    if (!recent.length) {
      stTile.body.innerHTML = `<div class="hud-glog-row"><span class="hud-glog-sum">AWAITING STREAM MESSAGES...</span></div>`;
    } else {
      const frag = document.createDocumentFragment();
      for (const msg of recent) {
        const row = document.createElement("div");
        row.className = "hud-glog-row";
        row.style.borderLeftColor =
          msg.payload?.color || (msg.key === StoreKeys.TRANSPORT_BEAT ? "var(--hud-muted, #707682)" : "var(--hud-accent, #aeb4c0)");

        const seq = document.createElement("span");
        seq.className = "hud-glog-seq";
        seq.textContent = `#${String(msg.id ?? 0).padStart(4, "0")}`;

        const src = document.createElement("span");
        src.className = "hud-glog-src";
        src.textContent = msg.source || "sys";

        const keyEl = document.createElement("span");
        keyEl.className = "hud-glog-key";
        keyEl.textContent = msg.key || "";

        const sumEl = document.createElement("span");
        sumEl.className = "hud-glog-sum";
        sumEl.textContent = msg.summary || "";

        row.append(seq, src, keyEl, sumEl);
        frag.appendChild(row);
      }
      stTile.body.replaceChildren(frag);
    }

    this._sampleStreamSpark(force, Date.now());
  }

  _paintSparkBars(stTile) {
    if (!stTile?.bars?.length) return;
    const barCount = stTile.bars.length;
    const offset = Math.max(0, this._sparkBuckets.length - barCount);
    for (let i = 0; i < barCount; i++) {
      const bucket = this._sparkBuckets[offset + i];
      const bar = stTile.bars[i];
      bar.style.height = `${bucket ? bucket.pct : 16}%`;
      bar.dataset.hot = String(Boolean(bucket?.hot));
    }
  }

  _sampleStreamSpark(force = false, nowMs = Date.now()) {
    const stTile = this._streamTile;
    if (!stTile || !stTile.el.isConnected) return;
    const elapsed = nowMs - this._lastSparkSampleMs;
    if (this._lastSparkSampleMs === 0 || elapsed >= 320) {
      const pct = this._sparkPeak > 0
        ? Math.max(20, Math.min(100, Math.round(this._sparkPeak * 100)))
        : 16;
      this._sparkBuckets.shift();
      this._sparkBuckets.push({ pct, hot: this._sparkHot });
      this._sparkPeak = 0;
      this._sparkHot = false;
      this._lastSparkSampleMs = nowMs;
      this._paintSparkBars(stTile);
      return;
    }
    if (force) {
      this._paintSparkBars(stTile);
    }
  }

  _toggleFullscreen() {
    if (!document.fullscreenElement) {
      this.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  setPalette(id) {
    const pal = HUD_PALETTES[id] || HUD_PALETTES.chroma;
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
    if (this._blendBtn) {
      this._blendBtn.dataset.active = String(this._blendEnabled);
      this._blendBtn.textContent = this._blendEnabled ? "Blend Overlays: ON" : "Blend Overlays: OFF";
    }
  }

  cycleLayout(step = 1) {
    this._layoutIndex = (this._layoutIndex + step + LAYOUT_PRESETS.length) % LAYOUT_PRESETS.length;
    if (this._layoutTag) this._layoutTag.textContent = `[${LAYOUT_PRESETS[this._layoutIndex]}]`;
    this._applyGridTemplate(0, 0);
  }

  /** Directly ingest one stream message into both bus & tile stream log (used by tests/embedders). */
  pushStreamEvent(key, payload) {
    this._directLogSeq += 1;
    this._directStreamLog.unshift({
      id: this._directLogSeq,
      ts: Date.now(),
      source: "bus",
      key,
      summary: summarizeMessage(key, payload),
      payload,
    });
    if (this._directStreamLog.length > 48) this._directStreamLog.length = 48;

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
    this._renderGlobalStreamTile();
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
    const allSlots = this.bus.slots;
    const slots = this._visibleSlots();
    const stateTag = allSlots.length > 0 ? "some" : "empty";
    const nextSig = `${stateTag}|${slots
      .map((s) => `${s.id ?? `slot:${s.slot}`}:${s.slot}:${s.instrument}:${s.name}:${s.color}`)
      .join("|")}`;
    if (nextSig === this._lastSlotSig && this._grid.children.length > 0 && (slots.length === 0 || this._tiles.size === slots.length)) {
      return;
    }
    this._lastSlotSig = nextSig;
    this._grid.innerHTML = "";
    this._tiles.clear();
    if (!slots.length) {
      this._streamTile = null;
      this._grid.style.gridTemplateColumns = "1fr";
      this._grid.style.gridTemplateRows = "1fr";
      const empty = document.createElement("div");
      empty.className = "hud-tile";
      empty.innerHTML =
        allSlots.length > 0
          ? `<div class="hud-tile-head"><span>CH.00 // ALL TRACKS MUTED OR EMPTY</span><span>STANDBY</span></div>`
          : `<div class="hud-tile-head"><span>CH.00 // AWAITING STREAM</span><span>IDLE</span></div>`;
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
        c.textContent = String(st + 1).padStart(2, "0");
        if (st % 4 === 0) c.dataset.beatStart = "true";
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

    this._streamTile = this._createGlobalStreamTile();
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

  _viewportAspect() {
    const w = this._grid?.clientWidth || this.clientWidth || window.innerWidth || 1280;
    const h = this._grid?.clientHeight || this.clientHeight || window.innerHeight || 720;
    return w > 0 && h > 0 ? w / h : 16 / 9;
  }

  _applyGridTemplate(beatPhase = 0, energy = 0) {
    if (!this._grid || !this._tiles.size) return;
    const n = this._tiles.size;
    const stTile = this._streamTile;
    const forceShow = this._streamTileMode === "always" && !!stTile;
    const tpl = computeGridTemplate(forceShow ? n + 1 : n, this._layoutIndex, beatPhase, energy, {
      aspect: this._viewportAspect(),
    });
    const showStream =
      !!stTile &&
      this._streamTileMode !== "off" &&
      (forceShow || (this._streamTileMode === "auto" && tpl.emptyCells > 0));

    this._grid.style.gridTemplateColumns = tpl.columns;
    this._grid.style.gridTemplateRows = tpl.rows;
    if (this._layoutTag) this._layoutTag.textContent = `[${tpl.name}]`;
    let idx = 0;
    for (const entry of this._tiles.values()) {
      const sp = tpl.spans[idx];
      if (sp) {
        const isLastWithVoid = !showStream && tpl.emptyCells > 0 && idx === n - 1;
        const effectiveColSpan = sp.colSpan + (isLastWithVoid ? tpl.emptyCells : 0);
        entry.el.style.gridColumn = effectiveColSpan > 1 ? `span ${effectiveColSpan}` : "";
        entry.el.style.gridRow = sp.rowSpan > 1 ? `span ${sp.rowSpan}` : "";
      }
      idx++;
    }

    if (!stTile) return;
    if (showStream) {
      const wasConnected = stTile.el.isConnected;
      if (!wasConnected) this._grid.appendChild(stTile.el);
      const baseSpan = forceShow ? tpl.spans[n]?.colSpan || 1 : 0;
      const totalSpan = baseSpan + tpl.emptyCells;
      stTile.el.style.gridColumn = totalSpan > 1 ? `span ${totalSpan}` : "";
      stTile.el.style.gridRow = "";
      if (!wasConnected) this._renderGlobalStreamTile(true);
    } else if (stTile.el.isConnected) {
      stTile.el.remove();
    }
  }

  /** Advance one visual frame — callable directly from tests or animation loop. */
  tickFrame(dt = 0.016, nowMs = performance.now()) {
    this.bus.tick(dt, nowMs);
    const clock = this.bus.clock;
    const elapsed = Math.max(0, (nowMs - this._startMs) / 1000);

    const loopBars = this._loopBars > 0 ? this._loopBars : 0;
    const wrappedBar = loopBars > 0 ? (((clock.bar % loopBars) + loopBars) % loopBars) : 0;
    const loopPhase = loopBars > 0 ? (wrappedBar + (clock.barPhase ?? 0)) / loopBars : null;

    if (loopBars > 0) {
      if (this._morphMode !== "off") {
        const stepBars =
          this._morphMode === "beat" ? 0.25 : this._morphMode === "bar" ? 1 : this._morphMode === "2bar" ? 2 : 4;
        const posInLoop = wrappedBar + (clock.beat ?? 0) * 0.25;
        this._layoutIndex = Math.floor(posInLoop / stepBars) % LAYOUT_PRESETS.length;
      }
    } else {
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
    }

    this._slowEnergy += (this.bus.pulses.any - this._slowEnergy) * Math.min(1, dt * 1.4);
    const gridDriftPhase = loopPhase != null ? loopPhase : elapsed * 0.065;
    this._applyGridTemplate(gridDriftPhase, this._slowEnergy);

    for (const entry of this._tiles.values()) {
      const env = this.bus.getSignalForSlot(entry.key) || {};
      const energy = Number(env.energy ?? 0);
      const isHit = energy > 0.28;
      entry.el.dataset.hit = String(isHit);

      // Slow inner subdivision drift (multi-second breathing or loop-locked wave)
      const osc = loopPhase != null
        ? Math.sin(loopPhase * Math.PI * 2 + (entry.slot.slot ?? 1) * 1.1)
        : Math.sin(elapsed * 0.3 + (entry.slot.slot ?? 1) * 1.1);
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

      const latchedStep =
        (env.hitCount ?? 0) > 0 && typeof env.step === "number" ? ((env.step % 16) + 16) % 16 : -1;
      for (let st = 0; st < 16; st++) {
        const cell = entry.stepCells[st];
        cell.dataset.recent = String(hitSteps.has(st));
        cell.dataset.playhead = String(Boolean(clock.playing) && clock.step === st);
        cell.dataset.active = String(st === latchedStep);
        cell.dataset.pulse = String(st === latchedStep && isHit);
      }
    }

    if (this._streamTile?.el.isConnected) {
      const nowWall = Date.now();
      const msgs = this.sync.messages.length ? this.sync.messages : this._directStreamLog;
      const latest = msgs[0];
      this._streamTile.el.dataset.hit = String(latest ? nowWall - latest.ts < 140 : false);
      this._sampleStreamSpark(false, nowWall);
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
