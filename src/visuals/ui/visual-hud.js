/**
 * <wam-visual-hud> — Shared collapsible floating pill + debug/settings drawer
 * Web Component for both 3D Stage (`#visuals-app`) and Data HUD (`#hud-visuals-app`).
 *
 * Hosts:
 * - Collapsed status pill (live connection state, Bar:Beat:Step clock, `[D]` hint)
 * - Expanded monochrome glass `<aside>` with header (song name, clock, fullscreen, close)
 * - Tab bar: built-in `Stream` (<wam-visual-sync-panel>), custom visualizer `extraTabs`, and built-in `Sim`
 * - Built-in Offline Groove Simulator controls + Manual Trigger Pads (`DEFAULT_SIM_SLOTS`)
 * - Hotkeys footer
 */
import "./visual-sync-panel.js";
import "../../web-audio/ui/bpm.js";
import { DEFAULT_SIM_SLOTS } from "../engine/mock-simulator.js";
import { icon, iconLabel, setIcon } from "../../web-audio/ui/icons.js";

const CSS = /* css */ `
  wam-visual-hud {
    font-family: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    line-height: 1.35;
    color: var(--hud-text, #dce1ec);
  }
  .vhud-pill {
    position: fixed;
    top: 10px;
    right: 10px;
    z-index: 40;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 10px;
    border-radius: var(--wam-radius, 4px);
    background: var(--hud-surface, rgba(10, 11, 16, 0.85));
    border: 1px solid var(--hud-border, rgba(255, 255, 255, 0.14));
    color: var(--hud-text, #d4d8e4);
    font-family: inherit;
    font-size: 11px;
    cursor: pointer;
    backdrop-filter: blur(6px);
    margin: 0;
  }
  .vhud-pill:hover {
    border-color: var(--hud-border-hot, rgba(255, 255, 255, 0.35));
  }
  .vhud-pill[hidden],
  .vhud-panel[hidden],
  .vhud-tab-panel[hidden] {
    display: none;
  }
  .vhud-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex: none;
    background: #64748b;
  }
  .vhud-dot[data-status="connected"],
  .vhud-dot[data-status="direct"] {
    background: #22c55e;
    box-shadow: 0 0 6px #22c55e;
  }
  .vhud-dot[data-status="local"] {
    background: #38bdf8;
  }
  .vhud-dot[data-status="connecting"] {
    background: #f59e0b;
  }
  .vhud-dot[data-status="sim"] {
    background: #a855f7;
  }
  .vhud-panel {
    position: fixed;
    top: 10px;
    right: 10px;
    bottom: 10px;
    width: min(390px, calc(100vw - 20px));
    z-index: 50;
    display: flex;
    flex-direction: column;
    background: rgba(9, 10, 15, 0.92);
    border: 1px solid var(--hud-border-hot, rgba(255, 255, 255, 0.18));
    border-radius: var(--wam-radius, 6px);
    color: var(--hud-text, #dce1ec);
    font-family: inherit;
    font-size: 11px;
    line-height: 1.35;
    backdrop-filter: blur(10px);
    overflow: hidden;
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
  }
  .vhud-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--hud-border, rgba(255, 255, 255, 0.1));
    background: rgba(255, 255, 255, 0.03);
  }
  .vhud-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .vhud-song {
    opacity: 0.6;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .vhud-clock {
    color: var(--hud-muted, #94a3b8);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .vhud-tabs {
    display: flex;
    border-bottom: 1px solid var(--hud-border, rgba(255, 255, 255, 0.1));
    background: rgba(255, 255, 255, 0.02);
  }
  .vhud-tab-btn {
    flex: 1;
    border: none;
    border-radius: 0;
    border-bottom: 2px solid transparent;
    padding: 7px 4px;
    background: transparent;
    color: var(--hud-muted, #94a3b8);
    font-family: inherit;
    font-size: 11px;
    cursor: pointer;
    margin: 0;
  }
  .vhud-tab-btn[data-active="true"] {
    border-bottom-color: var(--hud-text, #f8fafc);
    background: rgba(255, 255, 255, 0.06);
    color: #ffffff;
  }
  .vhud-body {
    flex: 1;
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .vhud-tab-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .vhud-card {
    padding: 8px;
    border-radius: var(--wam-radius, 4px);
    background: rgba(255, 255, 255, 0.025);
    border: 1px solid var(--hud-border, rgba(255, 255, 255, 0.08));
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .vhud-card-label {
    color: var(--hud-muted, #94a3b8);
    text-transform: uppercase;
    font-size: 10px;
    letter-spacing: 0.04em;
  }
  .vhud-btn {
    background: #161925;
    color: #e2e8f0;
    border: 1px solid #30374e;
    border-radius: var(--wam-radius, 3px);
    padding: 4px 8px;
    font-family: inherit;
    font-size: 11px;
    cursor: pointer;
    margin: 0;
    line-height: 1.2;
    height: auto;
    width: auto;
  }
  .vhud-btn:hover {
    border-color: var(--hud-border-hot, #8d94a1);
  }
  .vhud-select,
  .vhud-input {
    background: #0d0f17;
    color: #e2e8f0;
    border: 1px solid #2b3145;
    border-radius: var(--wam-radius, 3px);
    padding: 3px 6px;
    font-family: inherit;
    font-size: 11px;
    margin: 0;
    height: 26px;
    box-sizing: border-box;
  }
  .vhud-pads {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  }
  .vhud-pad-btn {
    padding: 10px 6px;
    color: #f8fafc;
  }
  .vhud-footer {
    padding: 6px 10px;
    border-top: 1px solid var(--hud-border, rgba(255, 255, 255, 0.08));
    font-size: 10px;
    color: var(--hud-muted, #64748b);
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
`;

let cssInjected = false;

function formatPillTag(sync, sim) {
  if (sim?.running && (!sync || sync.status === "off")) return "SIM";
  if (!sync) return "OFF";
  if (sync.status === "connected") {
    return sync.settings?.transport === "broadcast" ? "BC" : "WS";
  }
  if (sync.status === "direct") return "DIRECT";
  if (sync.status === "local") return "LOCAL";
  return String(sync.status || "off").toUpperCase();
}

export class WamVisualHud extends HTMLElement {
  constructor() {
    super();
    this._config = {
      title: "WAM // VISUALS",
      bus: null,
      sync: null,
      sim: null,
      visible: false,
      defaultTab: "stream",
      extraTabs: [],
      hotkeysLeft: "D / H HUD · Space Sim",
      hotkeysRight: "F Fullscreen",
      showPlaygroundLink: true,
      onToggleVisible: null,
      onToggleFullscreen: null,
    };
    this._visible = false;
    this._activeTab = "stream";
    this._built = false;
    this._tabSig = "";
    this._tabPanels = new Map();
    this._pollId = null;
    this._unsubs = [];
  }

  connectedCallback() {
    if (!cssInjected) {
      const style = document.createElement("style");
      style.textContent = CSS;
      document.head.appendChild(style);
      cssInjected = true;
    }
    if (!this._built) this._build();
    this._applyConfigToDom();
    this._syncSubscriptions();
    this._syncPollTimer();
    this.refresh();
  }

  disconnectedCallback() {
    this._clearPollTimer();
    this._clearSubscriptions();
  }

  configure(opts = {}) {
    Object.assign(this._config, opts);
    if ("visible" in opts) {
      this._visible = Boolean(opts.visible);
    }
    if (opts.defaultTab && !this._tabPanels.has(this._activeTab)) {
      this._activeTab = opts.defaultTab;
    }
    if (this._built) {
      this._applyConfigToDom();
      this._syncSubscriptions();
      this._syncPollTimer();
      this.refresh();
    }
  }

  get visible() {
    return this._visible;
  }

  set visible(val) {
    const next = Boolean(val);
    if (this._visible === next) return;
    this._visible = next;
    this._syncVisibility();
    this._syncPollTimer();
    this.refresh();
  }

  toggle() {
    if (typeof this._config.onToggleVisible === "function") {
      this._config.onToggleVisible(!this._visible);
    } else {
      this.visible = !this._visible;
    }
  }

  setTab(tabId) {
    if (!this._tabPanels.has(tabId)) return;
    this._activeTab = tabId;
    if (!this._built) return;
    for (const [id, panel] of this._tabPanels) {
      panel.hidden = id !== tabId;
    }
    for (const btn of this._tabsEl.querySelectorAll("[data-vhud-tab]")) {
      btn.dataset.active = String(btn.dataset.vhudTab === tabId);
    }
    if (tabId === "stream") {
      this._syncPanelEl?.refresh();
    }
  }

  getTabContainer(tabId) {
    return this._tabPanels.get(tabId) ?? null;
  }

  _build() {
    this._built = true;
    this.innerHTML = `
      <button type="button" class="vhud-pill" data-vhud-pill data-hud-sync-toggle title="Show Visuals &amp; Sync Controls [D / H]">
        <span class="vhud-dot" data-vhud-pill-dot></span>
        <span data-vhud-pill-status>OFF</span>
        <span class="vhud-clock" data-vhud-pill-clock>1:1:01</span>
        <span style="opacity:0.5">[D]</span>
      </button>

      <aside class="vhud-panel" data-vhud-panel hidden>
        <div class="vhud-header">
          <div class="vhud-row">
            <span class="vhud-dot" data-vhud-head-dot></span>
            <strong style="letter-spacing:0.06em" data-vhud-title>WAM // VISUALS</strong>
            <span class="vhud-song" data-vhud-song hidden></span>
          </div>
          <div class="vhud-row">
            <span class="vhud-clock" data-vhud-head-clock>1:1:01 · 128 BPM</span>
            <button type="button" class="vhud-btn" data-vhud-fullscreen title="Toggle Fullscreen [F]">${icon("maximize")}</button>
            <button type="button" class="vhud-btn" data-vhud-close title="Hide HUD [D / H]">${icon("x")}</button>
          </div>
        </div>
        <div class="vhud-tabs" data-vhud-tabs></div>
        <div class="vhud-body" data-vhud-body></div>
        <div class="vhud-footer">
          <span data-vhud-hk-left></span>
          <span data-vhud-hk-right></span>
        </div>
      </aside>
    `;

    this._pillEl = this.querySelector("[data-vhud-pill]");
    this._pillDotEl = this.querySelector("[data-vhud-pill-dot]");
    this._pillStatusEl = this.querySelector("[data-vhud-pill-status]");
    this._pillClockEl = this.querySelector("[data-vhud-pill-clock]");
    this._panelEl = this.querySelector("[data-vhud-panel]");
    this._headDotEl = this.querySelector("[data-vhud-head-dot]");
    this._titleEl = this.querySelector("[data-vhud-title]");
    this._songEl = this.querySelector("[data-vhud-song]");
    this._headClockEl = this.querySelector("[data-vhud-head-clock]");
    this._fsBtn = this.querySelector("[data-vhud-fullscreen]");
    this._closeBtn = this.querySelector("[data-vhud-close]");
    this._tabsEl = this.querySelector("[data-vhud-tabs]");
    this._bodyEl = this.querySelector("[data-vhud-body]");
    this._hkLeftEl = this.querySelector("[data-vhud-hk-left]");
    this._hkRightEl = this.querySelector("[data-vhud-hk-right]");

    this._pillEl.addEventListener("click", () => this.toggle());
    this._closeBtn.addEventListener("click", () => {
      if (typeof this._config.onToggleVisible === "function") {
        this._config.onToggleVisible(false);
      } else {
        this.visible = false;
      }
    });
    this._fsBtn.addEventListener("click", () => {
      if (typeof this._config.onToggleFullscreen === "function") {
        this._config.onToggleFullscreen();
      } else if (!document.fullscreenElement) {
        this.closest("hud-visuals-app, visuals-app, body")?.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });

    this._syncPanelEl = document.createElement("wam-visual-sync-panel");
    this._simSectionEl = this._buildSimSection();
  }

  _buildSimSection() {
    const wrap = document.createElement("div");
    wrap.className = "vhud-tab-panel";
    wrap.innerHTML = `
      <div class="vhud-card">
        <span class="vhud-card-label">Offline Groove Simulator [Space]</span>
        <button type="button" class="vhud-btn" data-vhud-sim-toggle>${iconLabel("play", "Start Techno Groove")}</button>
        <div class="vhud-row" style="justify-content:space-between">
          <wam-bpm param="bpm" label="BPM" min="70" max="175" step="1" value="128" data-vhud-sim-bpm style="width:100%"></wam-bpm>
        </div>
      </div>
      <div class="vhud-card">
        <span class="vhud-card-label">Manual Trigger Pads</span>
        <div class="vhud-pads" data-vhud-sim-pads></div>
      </div>
    `;
    this._simToggleBtn = wrap.querySelector("[data-vhud-sim-toggle]");
    this._simBpmInput = wrap.querySelector("[data-vhud-sim-bpm]");
    const padsEl = wrap.querySelector("[data-vhud-sim-pads]");

    for (const slot of DEFAULT_SIM_SLOTS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "vhud-btn vhud-pad-btn";
      btn.style.borderColor = slot.color;
      btn.dataset.simPad = slot.instrument;
      btn.textContent = slot.name;
      btn.addEventListener("click", () => this._config.sim?.triggerManual(slot.instrument));
      padsEl.appendChild(btn);
    }

    this._simToggleBtn.addEventListener("click", () => this._config.sim?.toggle());
    this._simBpmInput.addEventListener("slider-input", (e) => {
      this._config.sim?.setBpm(Number(e.detail.value));
    });
    return wrap;
  }

  _applyConfigToDom() {
    if (!this._built) return;
    const cfg = this._config;
    this._titleEl.textContent = cfg.title || "WAM // VISUALS";
    this._hkLeftEl.textContent = cfg.hotkeysLeft || "";
    this._hkRightEl.textContent = cfg.hotkeysRight || "";
    this._fsBtn.hidden = cfg.onToggleFullscreen === false;

    this._syncPanelEl.bind({
      sync: cfg.sync,
      bus: cfg.bus,
      sim: cfg.sim,
      showPlaygroundLink: cfg.showPlaygroundLink !== false,
    });

    const extraTabs = Array.isArray(cfg.extraTabs) ? cfg.extraTabs : [];
    const tabs = [{ id: "stream", label: "Stream" }, ...extraTabs, { id: "sim", label: "Sim" }];
    const sig = tabs.map((t) => `${t.id}:${t.label}`).join("|");

    if (sig !== this._tabSig) {
      this._tabSig = sig;
      this._tabsEl.innerHTML = "";
      this._bodyEl.innerHTML = "";
      this._tabPanels.clear();

      for (const tab of tabs) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "vhud-tab-btn";
        btn.dataset.vhudTab = tab.id;
        btn.textContent = tab.label;
        btn.addEventListener("click", () => this.setTab(tab.id));
        this._tabsEl.appendChild(btn);

        let panel;
        if (tab.id === "stream") {
          panel = document.createElement("div");
          panel.className = "vhud-tab-panel";
          panel.appendChild(this._syncPanelEl);
        } else if (tab.id === "sim") {
          panel = this._simSectionEl;
        } else {
          panel = document.createElement("div");
          panel.className = "vhud-tab-panel";
          if (tab.content instanceof HTMLElement) {
            panel.appendChild(tab.content);
          }
        }
        panel.dataset.tabPanel = tab.id;
        this._bodyEl.appendChild(panel);
        this._tabPanels.set(tab.id, panel);
      }

      if (!this._tabPanels.has(this._activeTab)) {
        this._activeTab = this._tabPanels.has(cfg.defaultTab) ? cfg.defaultTab : "stream";
      }
    } else {
      for (const tab of extraTabs) {
        if (tab.content instanceof HTMLElement) {
          const host = this._tabPanels.get(tab.id);
          if (host && tab.content.parentElement !== host) {
            host.replaceChildren(tab.content);
          }
        }
      }
    }

    this.setTab(this._activeTab);
    this._syncVisibility();
  }

  _syncVisibility() {
    if (!this._built) return;
    this._pillEl.hidden = this._visible;
    this._panelEl.hidden = !this._visible;
    if (this._visible && this._activeTab === "stream") {
      this._syncPanelEl?.refresh();
    }
  }

  _syncSubscriptions() {
    this._clearSubscriptions();
    if (!this.isConnected) return;
    const { sync, sim, bus } = this._config;
    if (sync?.onChange) this._unsubs.push(sync.onChange(() => this.refresh()));
    if (sim?.onChange) this._unsubs.push(sim.onChange(() => this.refresh()));
    if (bus?.onStructureChange) this._unsubs.push(bus.onStructureChange(() => this.refresh()));
  }

  _clearSubscriptions() {
    for (const off of this._unsubs) {
      try {
        off();
      } catch {}
    }
    this._unsubs = [];
  }

  _syncPollTimer() {
    this._clearPollTimer();
    if (this.isConnected && this._visible) {
      this._pollId = setInterval(() => this.refresh(), 65);
    }
  }

  _clearPollTimer() {
    if (this._pollId != null) {
      clearInterval(this._pollId);
      this._pollId = null;
    }
  }

  refresh() {
    if (!this._built) return;
    const { bus, sync, sim } = this._config;
    const st = sync?.status || "off";
    const simRunning = !!sim?.running;
    const dotStatus = simRunning && st === "off" ? "sim" : st;

    const clock = bus?.clock || { bar: 0, beat: 0, step: 0, bpm: 128 };
    const stepPos = `${clock.bar + 1}:${clock.beat + 1}:${String(clock.step + 1).padStart(2, "0")}`;
    const bpmText = `${Math.round(Number(clock.bpm || 128) * 10) / 10} BPM`;

    this._pillDotEl.dataset.status = dotStatus;
    this._pillStatusEl.textContent = formatPillTag(sync, sim);
    this._pillClockEl.textContent = stepPos;

    if (!this._visible) return;

    this._headDotEl.dataset.status = dotStatus;
    this._headClockEl.textContent = `${stepPos} · ${bpmText}`;

    const songName = bus?.songName;
    this._songEl.hidden = !songName;
    if (songName) this._songEl.textContent = `· ${songName}`;

    if (sim) {
      setIcon(this._simToggleBtn, simRunning ? "square" : "play", simRunning ? "Stop Simulator" : "Start Techno Groove");
      this._simToggleBtn.style.borderColor = simRunning ? "#22c55e" : "#475569";
      if (!this._simBpmInput.editing && !this._simBpmInput.dragging) {
        this._simBpmInput.value = sim.bpm;
      }
    }

    if (this._activeTab === "stream") {
      this._syncPanelEl?.refresh();
    }
  }
}

if (!customElements.get("wam-visual-hud")) {
  customElements.define("wam-visual-hud", WamVisualHud);
}
