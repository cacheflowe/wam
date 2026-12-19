/**
 * <wam-visual-sync-panel> — Shared Light-DOM Sync Observer & Stream Log panel
 * used by both 3D Stage (`#visuals-app` DebugHud) and Data HUD (`#hud-visuals-app`).
 *
 * Drives `VisualSyncAdapter` cleanly: persists transport switches immediately,
 * supports `AppStoreBroadcast` (BroadcastChannel) and `AppStoreDistributed`
 * (Oversite WebSocket), and renders filterable incoming stream telemetry.
 */
import { StoreKeys } from "../../web-audio/global/store-keys.js";
import { defaultSyncUrl } from "../../site/sync-url.js";
import { icon } from "../../web-audio/ui/icons.js";

const CSS = /* css */ `
  wam-visual-sync-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-family: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    line-height: 1.35;
    color: var(--hud-text, #dce1ec);
  }
  .wvsp-card {
    padding: 8px;
    border-radius: var(--wam-radius, 4px);
    background: var(--hud-surface, rgba(255, 255, 255, 0.03));
    border: 1px solid var(--hud-border, rgba(255, 255, 255, 0.1));
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .wvsp-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: nowrap;
  }
  .wvsp-between {
    justify-content: space-between;
  }
  .wvsp-title-wrap {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .wvsp-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex: none;
    background: #64748b;
  }
  .wvsp-dot[data-status="connected"],
  .wvsp-dot[data-status="direct"] {
    background: #22c55e;
    box-shadow: 0 0 6px #22c55e;
  }
  .wvsp-dot[data-status="local"] {
    background: #38bdf8;
  }
  .wvsp-dot[data-status="connecting"] {
    background: #f59e0b;
  }
  .wvsp-dot[data-status="sim"] {
    background: #a855f7;
  }
  .wvsp-title {
    color: var(--hud-muted, #94a3b8);
    text-transform: uppercase;
    font-size: 10px;
    letter-spacing: 0.04em;
    white-space: nowrap;
  }
  .wvsp-link {
    color: #93c5fd;
    text-decoration: none;
    font-size: 10px;
    white-space: nowrap;
  }
  .wvsp-link:hover {
    text-decoration: underline;
  }
  .wvsp-input,
  .wvsp-select {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    background: var(--hud-elevated, #0d0f17);
    color: var(--hud-text, #e2e8f0);
    border: 1px solid var(--hud-border, #2b3145);
    border-radius: var(--wam-radius, 3px);
    padding: 3px 6px;
    font-family: inherit;
    font-size: 11px;
    margin: 0;
    height: 26px;
  }
  .wvsp-btn {
    background: var(--hud-elevated, #161925);
    color: var(--hud-text, #e2e8f0);
    border: 1px solid var(--hud-border, #30374e);
    border-radius: var(--wam-radius, 3px);
    padding: 4px 8px;
    font-family: inherit;
    font-size: 11px;
    cursor: pointer;
    margin: 0;
    line-height: 1.2;
    height: auto;
    width: auto;
    white-space: nowrap;
  }
  .wvsp-btn:hover {
    border-color: var(--hud-border-hot, #64748b);
  }
  .wvsp-btn-sm {
    padding: 2px 6px;
    font-size: 10px;
    color: var(--hud-muted, #94a3b8);
    border-color: var(--hud-border, #262b3d);
  }
  .wvsp-btn-sm[data-active="true"] {
    border-color: var(--hud-border-hot, #f8fafc);
    color: var(--hud-text, #ffffff);
  }
  .wvsp-log {
    max-height: 260px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 10px;
  }
  .wvsp-empty {
    opacity: 0.55;
    padding: 12px 4px;
    text-align: center;
  }
  .wvsp-msg {
    display: flex;
    gap: 6px;
    padding: 3px 5px;
    border-radius: var(--wam-radius, 3px);
    background: rgba(255, 255, 255, 0.02);
    border-left: 2px solid #94a3b8;
  }
  .wvsp-msg-src {
    opacity: 0.45;
    flex-shrink: 0;
  }
  .wvsp-msg-key {
    color: var(--hud-text, #cbd5e1);
    flex-shrink: 0;
  }
  .wvsp-msg-sum {
    opacity: 0.85;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
`;

let cssInjected = false;

function formatStatusLabel(sync, sim) {
  if (!sync) return "OFF";
  if (sim?.running && sync.status === "off") return "SIM";
  if (sync.status === "connected") {
    return sync.settings?.transport === "broadcast" ? "CONNECTED · BC" : "CONNECTED · WS";
  }
  if (sync.status === "direct") return "DIRECT · IN-PAGE";
  if (sync.status === "local") return "LOCAL · BC";
  return String(sync.status || "off").toUpperCase();
}

export class WamVisualSyncPanel extends HTMLElement {
  constructor() {
    super();
    this._sync = null;
    this._bus = null;
    this._sim = null;
    this._showPlaygroundLink = true;
    this._filter = "all";
    this._unsubSync = null;
    this._unsubSim = null;
    this._built = false;
  }

  connectedCallback() {
    if (!cssInjected) {
      const style = document.createElement("style");
      style.textContent = CSS;
      document.head.appendChild(style);
      cssInjected = true;
    }
    if (!this._built) this._build();
    this._resubscribe();
    this.refresh();
  }

  disconnectedCallback() {
    this._unsubSync?.();
    this._unsubSync = null;
    this._unsubSim?.();
    this._unsubSim = null;
  }

  bind({ sync, bus = null, sim = null, showPlaygroundLink = true } = {}) {
    this._sync = sync || null;
    this._bus = bus || null;
    this._sim = sim || null;
    this._showPlaygroundLink = showPlaygroundLink;
    if (!this._built && this.isConnected) this._build();
    if (this._built) this._syncInputsFromSettings();
    this._resubscribe();
    if (this.isConnected) this.refresh();
  }

  _resubscribe() {
    this._unsubSync?.();
    this._unsubSync = null;
    this._unsubSim?.();
    this._unsubSim = null;
    if (!this.isConnected) return;
    if (this._sync?.onChange) {
      this._unsubSync = this._sync.onChange(() => this.refresh());
    }
    if (this._sim?.onChange) {
      this._unsubSim = this._sim.onChange(() => this.refresh());
    }
  }

  _build() {
    this._built = true;
    this.innerHTML = `
      <div class="wvsp-card">
        <div class="wvsp-row wvsp-between">
          <div class="wvsp-title-wrap">
            <span class="wvsp-dot" data-sync-dot></span>
            <span class="wvsp-title" data-sync-title>Sync Observer (off)</span>
          </div>
          <a href="#playground-app" class="wvsp-link" data-sync-pg-link>Playground ${icon("arrow-up-right")}</a>
        </div>
        <div class="wvsp-row">
          <select class="wvsp-select" style="flex:2" data-sync-transport aria-label="Sync Transport">
            <option value="broadcast">AppStoreBroadcast (BroadcastChannel)</option>
            <option value="distributed">AppStoreDistributed (WebSocket)</option>
          </select>
          <input class="wvsp-input" style="flex:1" data-sync-channel placeholder="wam" aria-label="Sync Channel" spellcheck="false" />
        </div>
        <div class="wvsp-row" data-sync-url-row>
          <input class="wvsp-input" style="flex:1" data-sync-url placeholder="${defaultSyncUrl()}" aria-label="Oversite WebSocket URL" spellcheck="false" />
        </div>
        <div class="wvsp-row">
          <button type="button" class="wvsp-btn" style="flex:1" data-sync-connect>Connect Observer</button>
          <button type="button" class="wvsp-btn" data-sync-disconnect>Disconnect</button>
          <button type="button" class="wvsp-btn" data-sync-snapshot title="Request instrument & transport snapshot">${icon("refresh-cw")}</button>
        </div>
      </div>

      <div class="wvsp-card">
        <div class="wvsp-row wvsp-between">
          <div class="wvsp-row" style="gap:4px;flex-wrap:wrap">
            <button type="button" class="wvsp-btn wvsp-btn-sm" data-filter="all" data-active="true">All</button>
            <button type="button" class="wvsp-btn wvsp-btn-sm" data-filter="trigger">Trigger</button>
            <button type="button" class="wvsp-btn wvsp-btn-sm" data-filter="beat">Beat</button>
            <button type="button" class="wvsp-btn wvsp-btn-sm" data-filter="instruments">Slots</button>
            <button type="button" class="wvsp-btn wvsp-btn-sm" data-filter="param">Param</button>
          </div>
          <div class="wvsp-row" style="gap:4px">
            <button type="button" class="wvsp-btn wvsp-btn-sm" data-sync-pause>Pause</button>
            <button type="button" class="wvsp-btn wvsp-btn-sm" data-sync-clear>Clear</button>
          </div>
        </div>
        <div class="wvsp-log" data-sync-log></div>
      </div>
    `;

    this._dotEl = this.querySelector("[data-sync-dot]");
    this._titleEl = this.querySelector("[data-sync-title]");
    this._pgLinkEl = this.querySelector("[data-sync-pg-link]");
    this._transportEl = this.querySelector("[data-sync-transport]");
    this._channelEl = this.querySelector("[data-sync-channel]");
    this._urlRowEl = this.querySelector("[data-sync-url-row]");
    this._urlEl = this.querySelector("[data-sync-url]");
    this._connBtn = this.querySelector("[data-sync-connect]");
    this._discBtn = this.querySelector("[data-sync-disconnect]");
    this._snapBtn = this.querySelector("[data-sync-snapshot]");
    this._pauseBtn = this.querySelector("[data-sync-pause]");
    this._clearBtn = this.querySelector("[data-sync-clear]");
    this._logEl = this.querySelector("[data-sync-log]");

    this._syncInputsFromSettings();

    this._transportEl.addEventListener("change", () => {
      const next = this._transportEl.value === "broadcast" ? "broadcast" : "distributed";
      this._urlRowEl.hidden = next === "broadcast";
      this._sync?.setTransport?.(next, { save: true, autoConnect: true });
      this.refresh();
    });

    this._connBtn.addEventListener("click", () => {
      if (!this._sync) return;
      const transport = this._transportEl.value === "broadcast" ? "broadcast" : "distributed";
      const channel = this._channelEl.value.trim() || "wam";
      const url = this._urlEl.value.trim() || defaultSyncUrl();
      this._sync.connect({ transport, url, channel }, { save: true });
      this.refresh();
    });

    this._discBtn.addEventListener("click", () => {
      this._sync?.disconnect?.({ save: true });
      this.refresh();
    });

    this._snapBtn.addEventListener("click", () => {
      this._sync?.requestSnapshot?.();
    });

    this._pauseBtn.addEventListener("click", () => {
      if (!this._sync) return;
      this._sync.setLogPaused(!this._sync.logPaused);
      this.refresh();
    });

    this._clearBtn.addEventListener("click", () => {
      this._sync?.clearMessages?.();
      this.refresh();
    });

    this.addEventListener("click", (e) => {
      const filterBtn = e.target.closest("[data-filter]");
      if (!filterBtn) return;
      this._filter = filterBtn.dataset.filter || "all";
      for (const b of this.querySelectorAll("[data-filter]")) {
        b.dataset.active = String(b.dataset.filter === this._filter);
      }
      this._renderLog();
    });
  }

  _syncInputsFromSettings() {
    if (!this._built || !this._sync) return;
    const s = this._sync.settings || {};
    const transport = s.transport === "broadcast" ? "broadcast" : "distributed";
    this._transportEl.value = transport;
    this._channelEl.value = s.channel || "wam";
    this._urlEl.value = s.url || defaultSyncUrl();
    this._urlRowEl.hidden = transport === "broadcast";
    this._pgLinkEl.hidden = !this._showPlaygroundLink;
  }

  refresh() {
    if (!this._built) return;
    const sync = this._sync;
    const simRunning = !!this._sim?.running;
    const st = sync?.status || "off";
    const statusDot = simRunning && st === "off" ? "sim" : st;

    this._dotEl.dataset.status = statusDot;
    this._titleEl.textContent = `Sync Observer (${formatStatusLabel(sync, this._sim)})`;
    this._pgLinkEl.hidden = !this._showPlaygroundLink;

    if (sync) {
      const s = sync.settings || {};
      const nextTransport = s.transport === "broadcast" ? "broadcast" : "distributed";
      if (this._transportEl.value !== nextTransport) {
        this._transportEl.value = nextTransport;
      }
      this._urlRowEl.hidden = this._transportEl.value === "broadcast";
      if (document.activeElement !== this._channelEl && s.channel && this._channelEl.value !== s.channel) {
        this._channelEl.value = s.channel;
      }
      if (document.activeElement !== this._urlEl && s.url && this._urlEl.value !== s.url) {
        this._urlEl.value = s.url;
      }
      this._pauseBtn.textContent = sync.logPaused ? "Resume" : "Pause";
    }

    if (this.closest("[hidden]")) return;
    this._renderLog();
  }

  _renderLog() {
    if (!this._logEl) return;
    const messages = this._sync?.messages || [];
    const filtered = messages.filter((m) => {
      if (this._filter === "all") return true;
      if (this._filter === "trigger") return m.key === StoreKeys.TRIGGER;
      if (this._filter === "beat") return m.key === StoreKeys.TRANSPORT_BEAT;
      if (this._filter === "instruments") return m.key === StoreKeys.INSTRUMENTS_LIST;
      if (this._filter === "param") return m.key === StoreKeys.PARAM_CHANGE;
      return true;
    });

    if (!filtered.length) {
      this._logEl.innerHTML = `<div class="wvsp-empty">No messages yet — choose BroadcastChannel or WebSocket, or run the Simulator [Space].</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const msg of filtered.slice(0, 60)) {
      const row = document.createElement("div");
      row.className = "wvsp-msg";
      row.style.borderLeftColor =
        msg.payload?.color || (msg.key === StoreKeys.TRANSPORT_BEAT ? "#64748b" : "#94a3b8");

      const src = document.createElement("span");
      src.className = "wvsp-msg-src";
      src.textContent = msg.source || "";

      const keyEl = document.createElement("span");
      keyEl.className = "wvsp-msg-key";
      keyEl.textContent = msg.key || "";

      const sumEl = document.createElement("span");
      sumEl.className = "wvsp-msg-sum";
      sumEl.textContent = msg.summary || "";

      row.append(src, keyEl, sumEl);
      frag.appendChild(row);
    }
    this._logEl.replaceChildren(frag);
  }
}

if (!customElements.get("wam-visual-sync-panel")) {
  customElements.define("wam-visual-sync-panel", WamVisualSyncPanel);
}
