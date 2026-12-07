/**
 * <wam-midi-monitor> — MIDI device inventory and live debug console for the MIDI drawer.
 *
 * Shows every Web MIDI input and output port (including dedicated Launchpad /
 * Launchkey / LCXL ports and unrecognized devices), driver ownership, open/connection
 * state, interactive debug actions (Connect/Rescan, Open All, Listen All raw sniffer,
 * per-port Open/Use/Ping, Test Signal injection), focused instrument, and event log.
 *
 * Reuses `<wam-midi-input-picker>`'s single `MIDIAccess` (never calls `requestMIDIAccess`).
 */
import { formatBinding } from "../input/input-bindings.js";
import {
  formatMidiBytes,
  formatMidiMessage,
  isDedicatedControllerPort,
  parseMidiMessage,
} from "./midi-input-picker.js";

const MAX_LINES = 24;

let _cssInjected = false;
function injectCSS() {
  if (_cssInjected || typeof document === "undefined") return;
  _cssInjected = true;
  const style = document.createElement("style");
  style.textContent = /*css*/ `
    wam-midi-monitor {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      font: 11.5px/1.35 ui-monospace, Menlo, Consolas, monospace;
      color: #c8c8e0;
    }
    wam-midi-monitor .wmm-section {
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
      padding: 0.5rem 0.6rem;
      border: 1px solid var(--wam-border-section, #26293d);
      border-radius: var(--wam-radius-section, 5px);
      background: var(--wam-bg-surface, #131522);
    }
    wam-midi-monitor .wmm-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
    }
    wam-midi-monitor .wmm-title {
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: #9b8dff;
    }
    wam-midi-monitor .wmm-status {
      font-size: 0.74rem;
      color: #b8b8d8;
    }
    wam-midi-monitor .wmm-status[data-error="true"] {
      color: #ff7a8a;
    }
    wam-midi-monitor .wmm-toolbar {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }
    wam-midi-monitor .wmm-btn {
      font: inherit;
      font-size: 0.7rem;
      line-height: 1.1;
      padding: 4px 7px;
      margin: 0;
      width: auto;
      border-radius: 4px;
      border: 1px solid var(--wam-border-ctrl, #343652);
      background: var(--wam-bg-elevated, #1a1d2e);
      color: #d6d6f0;
      cursor: pointer;
    }
    wam-midi-monitor .wmm-btn:hover {
      border-color: #6b6b9c;
      color: #fff;
    }
    wam-midi-monitor .wmm-btn[data-active="true"] {
      background: #233f2e;
      border-color: #5cd68d;
      color: #b9ffd3;
    }
    wam-midi-monitor .wmm-btn-sm {
      padding: 2px 5px;
      font-size: 0.66rem;
    }
    wam-midi-monitor .wmm-devices {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    wam-midi-monitor .wmm-port {
      display: flex;
      flex-direction: column;
      gap: 3px;
      padding: 4px 6px;
      border-radius: 4px;
      background: rgba(8, 10, 18, 0.55);
      border: 1px solid #22253a;
    }
    wam-midi-monitor .wmm-port-top {
      display: flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
    }
    wam-midi-monitor .wmm-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex: 0 0 7px;
      background: #32364a;
    }
    wam-midi-monitor .wmm-dot[data-hot="true"] {
      background: #6f6;
      box-shadow: 0 0 6px rgba(102, 255, 102, 0.9);
    }
    wam-midi-monitor .wmm-dir {
      font-size: 0.64rem;
      font-weight: 700;
      padding: 1px 4px;
      border-radius: 3px;
      background: #22263e;
      color: #9bb8ff;
      flex: 0 0 auto;
    }
    wam-midi-monitor .wmm-dir[data-dir="output"] {
      background: #2a2138;
      color: #dfb6ff;
    }
    wam-midi-monitor .wmm-port-name {
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: #eef;
      font-weight: 600;
    }
    wam-midi-monitor .wmm-port-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
    }
    wam-midi-monitor .wmm-badge {
      font-size: 0.64rem;
      padding: 1px 5px;
      border-radius: 3px;
      border: 1px solid #2d314a;
      background: #171a2b;
      color: #a6b0d0;
    }
    wam-midi-monitor .wmm-badge[data-owner="unclaimed"] {
      border-color: #5b4c24;
      color: #f3c868;
    }
    wam-midi-monitor .wmm-badge[data-owner="active"] {
      border-color: #325e46;
      color: #84f2b0;
    }
    wam-midi-monitor .wmm-badge[data-state="disconnected"],
    wam-midi-monitor .wmm-badge[data-state="error"] {
      border-color: #6b2935;
      color: #ff8e9e;
    }
    wam-midi-monitor .wmm-actions {
      margin-left: auto;
      display: inline-flex;
      gap: 4px;
      flex: 0 0 auto;
    }
    wam-midi-monitor .wmm-port-last {
      font-size: 0.68rem;
      color: #8fd3ff;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    wam-midi-monitor .wmm-port-err {
      font-size: 0.68rem;
      color: #ff8e9e;
      word-break: break-word;
    }
    wam-midi-monitor .wmm-hint {
      font-size: 0.68rem;
      color: #d6b66f;
      opacity: 0.9;
    }
    wam-midi-monitor .wmm-focus { color: #9b8dff; }
    wam-midi-monitor .wmm-focus b { color: #cfcff0; }
    wam-midi-monitor .wmm-log {
      display: flex;
      flex-direction: column;
      gap: 2px;
      max-height: 150px;
      overflow: auto;
    }
    wam-midi-monitor .wmm-line {
      display: flex;
      justify-content: space-between;
      gap: 0.75rem;
      opacity: 0.9;
    }
    wam-midi-monitor .wmm-line .wmm-src { color: #6cf; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    wam-midi-monitor .wmm-line .wmm-val { color: #8f8; flex: 0 0 auto; }
    wam-midi-monitor .wmm-empty { opacity: 0.55; }
  `;
  document.head.appendChild(style);
}

function samePort(a, b) {
  return !!a && !!b && (a === b || (a.id != null && a.id === b.id));
}

export default class WamMidiMonitor extends HTMLElement {
  constructor() {
    super();
    this._picker = null;
    this._drivers = {};
    this._lines = [];
    this._sniffing = false;
    this._portSniffers = new Map();
    this._portStats = new Map();
    this._dotTimers = new Map();
    this._boundPicker = null;
    this._boundAccess = null;
    this._docBound = false;

    this._onControlInput = (e) => this._appendControlInput(e.detail);
    this._onCommand = (e) => {
      const cmd = e.detail?.command;
      if (!cmd) return;
      const src = e.detail?.binding?.source || "sys";
      this._pushLine(`cmd:${src}`, cmd);
    };
    this._onMidiNote = (e) => {
      const d = e.detail;
      if (!d || d.note == null) return;
      this._pushLine(d.recorded ? "keys:rec" : "keys:live", `note ${d.note} vel ${Math.round((d.velocity ?? 1) * 127)}`);
    };
    this._onFocus = (e) => this._setFocus(e.detail?.controls);
    this._onDriversChanged = () => {
      this._syncAccessListener();
      if (this._sniffing) this._syncSniffers();
      this._renderDevices();
    };
    this._onAccessStateChange = () => {
      this._syncSniffers();
      this._renderDevices();
    };
  }

  /** Bind the shared `<wam-midi-input-picker>` and hardware drivers without requesting extra MIDIAccess. */
  configure({ picker = null, drivers = {} } = {}) {
    this._unbindPickerListeners();
    this._picker = picker ?? null;
    this._drivers = { ...(drivers || {}) };
    if (this.isConnected) {
      this._bindPickerListeners();
      this._syncAccessListener();
      if (this._sniffing) this._syncSniffers();
      this._renderDevices();
    }
    return this;
  }

  connectedCallback() {
    injectCSS();
    this.innerHTML = "";

    // 1. Device inventory + debug toolbar section
    const devSec = document.createElement("div");
    devSec.className = "wmm-section";

    const head = document.createElement("div");
    head.className = "wmm-head";
    const title = document.createElement("span");
    title.className = "wmm-title";
    title.textContent = "MIDI Devices & Debug";
    head.appendChild(title);

    this._statusEl = document.createElement("div");
    this._statusEl.className = "wmm-status";
    this._statusEl.setAttribute("data-wmm-status", "");

    const toolbar = document.createElement("div");
    toolbar.className = "wmm-toolbar";

    this._rescanBtn = this._mkBtn("Connect / Rescan", "data-wmm-rescan", () => this._handleRescan());
    this._openAllBtn = this._mkBtn("Open All", "data-wmm-open-all", () => this._handleOpenAll());
    this._sniffBtn = this._mkBtn("Listen All: OFF", "data-wmm-sniff", () => this.toggleSniffAll());
    this._testSignalBtn = this._mkBtn("Test Signal", "data-wmm-test-signal", () => this.sendTestSignal());
    this._clearBtn = this._mkBtn("Clear", "data-wmm-clear", () => this.clearDebug());
    toolbar.append(this._rescanBtn, this._openAllBtn, this._sniffBtn, this._testSignalBtn, this._clearBtn);

    this._devicesEl = document.createElement("div");
    this._devicesEl.className = "wmm-devices";
    this._devicesEl.setAttribute("data-wmm-devices", "");

    this._hintEl = document.createElement("div");
    this._hintEl.className = "wmm-hint";
    this._hintEl.hidden = true;

    devSec.append(head, this._statusEl, toolbar, this._devicesEl, this._hintEl);

    // 2. Focus + live signal log section
    const logSec = document.createElement("div");
    logSec.className = "wmm-section";

    const focusDiv = document.createElement("div");
    focusDiv.className = "wmm-focus";
    focusDiv.append("Focused: ");
    this._focusName = document.createElement("b");
    this._focusName.className = "wmm-focus-name";
    this._focusName.textContent = "—";
    focusDiv.appendChild(this._focusName);

    this._log = document.createElement("div");
    this._log.className = "wmm-log";
    this._renderLog();

    logSec.append(focusDiv, this._log);
    this.append(devSec, logSec);

    this._bindDocListeners();
    this._bindPickerListeners();
    this._syncAccessListener();
    this._renderDevices();
  }

  disconnectedCallback() {
    this._unbindDocListeners();
    this._unbindPickerListeners();
    this._detachAccessListener();
    this._detachAllSniffers();
    for (const timer of this._dotTimers.values()) clearTimeout(timer);
    this._dotTimers.clear();
  }

  _mkBtn(label, attr, onClick) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wmm-btn";
    btn.setAttribute(attr, "");
    btn.textContent = label;
    btn.addEventListener("click", onClick);
    return btn;
  }

  _bindDocListeners() {
    if (this._docBound) return;
    this._docBound = true;
    document.addEventListener("wam-control-input", this._onControlInput);
    document.addEventListener("wam-command", this._onCommand);
    document.addEventListener("wam-midi-note", this._onMidiNote);
    document.addEventListener("wam-instrument-focus-change", this._onFocus);
    document.addEventListener("wam-lcxl-connection", this._onDriversChanged);
    document.addEventListener("wam-launchpad-state", this._onDriversChanged);
    document.addEventListener("wam-launchkey-state", this._onDriversChanged);
  }

  _unbindDocListeners() {
    if (!this._docBound) return;
    this._docBound = false;
    document.removeEventListener("wam-control-input", this._onControlInput);
    document.removeEventListener("wam-command", this._onCommand);
    document.removeEventListener("wam-midi-note", this._onMidiNote);
    document.removeEventListener("wam-instrument-focus-change", this._onFocus);
    document.removeEventListener("wam-lcxl-connection", this._onDriversChanged);
    document.removeEventListener("wam-launchpad-state", this._onDriversChanged);
    document.removeEventListener("wam-launchkey-state", this._onDriversChanged);
  }

  _bindPickerListeners() {
    if (!this._picker || this._boundPicker === this._picker) return;
    this._boundPicker = this._picker;
    for (const ev of ["midi-access-ready", "midi-state-change", "midi-access-error", "midi-input-change"]) {
      this._picker.addEventListener(ev, this._onDriversChanged);
    }
  }

  _unbindPickerListeners() {
    if (!this._boundPicker) return;
    for (const ev of ["midi-access-ready", "midi-state-change", "midi-access-error", "midi-input-change"]) {
      this._boundPicker.removeEventListener(ev, this._onDriversChanged);
    }
    this._boundPicker = null;
  }

  _syncAccessListener() {
    const next = this._picker?.midiAccess ?? null;
    if (next === this._boundAccess) return;
    this._detachAccessListener();
    this._boundAccess = next;
    this._boundAccess?.addEventListener?.("statechange", this._onAccessStateChange);
  }

  _detachAccessListener() {
    if (!this._boundAccess) return;
    this._boundAccess.removeEventListener?.("statechange", this._onAccessStateChange);
    this._boundAccess = null;
  }

  async _handleRescan() {
    const picker = this._picker;
    const access = picker?.rescan ? await picker.rescan() : await picker?.requestAccess?.();
    this._drivers.ledFeedback?.rescanPorts?.();
    this._drivers.launchpadSequencer?.rescanPorts?.();
    this._drivers.launchkeyController?.rescanPorts?.();
    this._syncAccessListener();
    if (this._sniffing) await this._syncSniffers();
    this._renderDevices();
    if (access) {
      const ins = [...(access.inputs?.values?.() ?? [])].length;
      const outs = [...(access.outputs?.values?.() ?? [])].length;
      this._pushLine("debug:rescan", `${ins} in / ${outs} out`);
    } else if (picker?.lastError) {
      this._pushLine("debug:error", picker.lastError);
    }
  }

  async _handleOpenAll() {
    let access = this._picker?.midiAccess ?? null;
    if (!access && this._picker) {
      access = await (this._picker.rescan ? this._picker.rescan() : this._picker.requestAccess?.());
      this._syncAccessListener();
    }
    if (!access) {
      this._renderDevices();
      return;
    }
    const ports = [...(access.inputs?.values?.() ?? []), ...(access.outputs?.values?.() ?? [])].filter(
      (p) => p.state !== "disconnected",
    );
    await Promise.all(ports.map((p) => this._openPort(p)));
    this._renderDevices();
    this._pushLine("debug:open-all", `opened ${ports.length} ports`);
  }

  async toggleSniffAll(force) {
    this._sniffing = typeof force === "boolean" ? force : !this._sniffing;
    if (this._sniffBtn) {
      this._sniffBtn.dataset.active = String(this._sniffing);
      this._sniffBtn.textContent = this._sniffing ? "Listen All: ON" : "Listen All: OFF";
    }
    if (this._sniffing) {
      if (!this._picker?.midiAccess && this._picker) {
        await (this._picker.rescan ? this._picker.rescan() : this._picker.requestAccess?.());
        this._syncAccessListener();
      }
      await this._syncSniffers();
    } else {
      this._detachAllSniffers();
    }
    this._renderDevices();
  }

  sendTestSignal() {
    document.dispatchEvent(
      new CustomEvent("wam-midi-message", {
        detail: {
          type: "note",
          channel: 1,
          note: 60,
          velocity: 100,
          binding: { type: "note", channel: 1, note: 60 },
          inputName: "Debug Test",
          inputId: "__debug__",
        },
      }),
    );
  }

  clearDebug() {
    this._lines = [];
    for (const stat of this._portStats.values()) {
      stat.count = 0;
      stat.lastText = "";
      stat.error = null;
      stat.activeUntil = 0;
    }
    this._renderLog();
    this._renderDevices();
  }

  async _openPort(port, { attachListener = false } = {}) {
    if (!port) return;
    const stat = this._ensureStat(port.id);
    try {
      if (typeof port.open === "function") await port.open();
      stat.error = null;
      if (attachListener) this._attachPortSniffer(port);
    } catch (err) {
      stat.error = err?.message || String(err || "open failed");
      this._pushLine(`err:${port.name || port.id}`, stat.error);
    }
  }

  async _pingOutput(port) {
    if (!port) return;
    const stat = this._ensureStat(port.id);
    try {
      if (port.connection !== "open" && typeof port.open === "function") {
        await port.open();
      }
      port.send?.([0x90, 60, 0x40]);
      setTimeout(() => {
        try {
          port.send?.([0x80, 60, 0x00]);
        } catch {}
      }, 120);
      stat.error = null;
      stat.count += 1;
      stat.lastText = `#${stat.count} · ping ch1 note 60 [90 3c 40]`;
      this._flashPortDot(port.id);
      this._pushLine(`ping:${port.name || port.id}`, "ch1 note 60 vel 64");
    } catch (err) {
      stat.error = err?.message || String(err || "send failed");
      this._pushLine(`err:${port.name || port.id}`, stat.error);
    }
    this._renderDevices();
  }

  _ensureStat(portId) {
    const key = String(portId ?? "");
    let stat = this._portStats.get(key);
    if (!stat) {
      stat = { count: 0, lastText: "", error: null, activeUntil: 0 };
      this._portStats.set(key, stat);
    }
    return stat;
  }

  _attachPortSniffer(port) {
    if (!port || port.id == null) return;
    const key = String(port.id);
    const existing = this._portSniffers.get(key);
    if (existing && existing.port === port) return;
    if (existing) {
      existing.port.removeEventListener?.("midimessage", existing.handler);
      this._portSniffers.delete(key);
    }
    const handler = (ev) => this._handleSniffedMessage(port, ev?.data ?? ev);
    port.addEventListener?.("midimessage", handler);
    this._portSniffers.set(key, { port, handler });
  }

  async _syncSniffers() {
    const access = this._picker?.midiAccess;
    if (!access || !this._sniffing) return;
    const inputs = [...(access.inputs?.values?.() ?? [])].filter((p) => p.state !== "disconnected");
    const activeKeys = new Set(inputs.map((p) => String(p.id)));
    for (const [key, entry] of this._portSniffers.entries()) {
      if (!activeKeys.has(key)) {
        entry.port.removeEventListener?.("midimessage", entry.handler);
        this._portSniffers.delete(key);
      }
    }
    await Promise.all(inputs.map((p) => this._openPort(p, { attachListener: true })));
  }

  _detachAllSniffers() {
    for (const entry of this._portSniffers.values()) {
      entry.port.removeEventListener?.("midimessage", entry.handler);
    }
    this._portSniffers.clear();
  }

  _handleSniffedMessage(port, data) {
    const parsed = parseMidiMessage(data);
    const hex = formatMidiBytes(data);
    const desc = parsed ? formatMidiMessage(parsed) : "raw";
    const stat = this._ensureStat(port.id);
    stat.count += 1;
    stat.lastText = `#${stat.count} · ${desc}${hex ? ` [${hex}]` : ""}`;
    this._flashPortDot(port.id);
    this._pushLine(`raw:${port.name || port.id}`, `${desc}${hex ? ` [${hex}]` : ""}`);
    this._renderDevices();
  }

  _flashPortDot(portId) {
    const key = String(portId ?? "");
    const stat = this._ensureStat(key);
    stat.activeUntil = Date.now() + 180;
    const prev = this._dotTimers.get(key);
    if (prev) clearTimeout(prev);
    this._dotTimers.set(
      key,
      setTimeout(() => {
        this._dotTimers.delete(key);
        const dot = [...this._devicesEl.querySelectorAll("[data-wmm-port-id]")].find(
          (el) => el.getAttribute("data-wmm-port-id") === key,
        )?.querySelector("[data-wmm-dot]");
        if (dot) dot.dataset.hot = "false";
      }, 190),
    );
  }

  _ownersForPort(port, dir) {
    const owners = [];
    const { ledFeedback, launchpadSequencer, launchkeyController } = this._drivers;
    if (dir === "input") {
      if (samePort(this._picker?.selectedInput, port)) {
        owners.push({ label: "PICKER", kind: "active" });
      }
      if (launchpadSequencer?.boundPorts?.inputs?.some((p) => samePort(p, port))) {
        owners.push({ label: "LAUNCHPAD", kind: "active" });
      }
      if (samePort(launchkeyController?.boundPorts?.midiIn, port)) {
        owners.push({ label: "LK KEYS", kind: "active" });
      }
      if (samePort(launchkeyController?.boundPorts?.dawIn, port)) {
        owners.push({ label: "LK DAW", kind: "active" });
      }
    } else {
      if (samePort(ledFeedback?.output?.output, port)) {
        owners.push({ label: "LCXL LED", kind: "active" });
      }
      if (samePort(launchpadSequencer?.boundPorts?.output, port)) {
        owners.push({ label: "LAUNCHPAD", kind: "active" });
      }
      if (samePort(launchkeyController?.boundPorts?.dawOut, port)) {
        owners.push({ label: "LK DAW", kind: "active" });
      }
    }
    if (!owners.length) owners.push({ label: "UNCLAIMED", kind: "unclaimed" });
    return owners;
  }

  _renderDevices() {
    if (!this._statusEl || !this._devicesEl) return;

    const webMidiAvailable =
      typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function";
    const access = this._picker?.midiAccess ?? null;
    const lastError = this._picker?.lastError ?? null;

    if (!webMidiAvailable) {
      this._statusEl.textContent = "Web MIDI API unavailable in this browser";
      this._statusEl.dataset.error = "true";
      this._devicesEl.replaceChildren();
      this._hintEl.hidden = true;
      return;
    }

    if (lastError) {
      this._statusEl.textContent = `MIDI Error: ${lastError}`;
      this._statusEl.dataset.error = "true";
    } else if (!access) {
      this._statusEl.textContent = "Not connected — click Connect / Rescan";
      this._statusEl.dataset.error = "false";
    } else {
      const inputs = [...(access.inputs?.values?.() ?? [])];
      const outputs = [...(access.outputs?.values?.() ?? [])];
      const sysex = access.sysexEnabled === true ? "on" : access.sysexEnabled === false ? "off" : "?";
      this._statusEl.textContent = `Connected · ${inputs.length} in / ${outputs.length} out · SysEx: ${sysex}`;
      this._statusEl.dataset.error = "false";
    }

    if (!access) {
      this._devicesEl.replaceChildren();
      this._hintEl.hidden = true;
      return;
    }

    const inputs = [...(access.inputs?.values?.() ?? [])].map((port) => ({ port, dir: "input" }));
    const outputs = [...(access.outputs?.values?.() ?? [])].map((port) => ({ port, dir: "output" }));
    const allPorts = [...inputs, ...outputs];

    if (!allPorts.length) {
      const empty = document.createElement("div");
      empty.className = "wmm-empty";
      empty.textContent = "No MIDI ports reported by browser.";
      this._devicesEl.replaceChildren(empty);
      this._hintEl.hidden = true;
      return;
    }

    const frag = document.createDocumentFragment();
    let showLockHint = false;
    const now = Date.now();

    for (const { port, dir } of allPorts) {
      const row = document.createElement("div");
      row.className = "wmm-port";
      row.setAttribute("data-wmm-port-id", String(port.id ?? ""));
      row.setAttribute("data-wmm-dir", dir);

      const top = document.createElement("div");
      top.className = "wmm-port-top";

      const stat = this._portStats.get(String(port.id ?? ""));
      const dot = document.createElement("span");
      dot.className = "wmm-dot";
      dot.setAttribute("data-wmm-dot", "");
      dot.dataset.hot = String(!!stat && stat.activeUntil > now);

      const dirTag = document.createElement("span");
      dirTag.className = "wmm-dir";
      dirTag.dataset.dir = dir;
      dirTag.textContent = dir === "input" ? "IN" : "OUT";

      const nameEl = document.createElement("span");
      nameEl.className = "wmm-port-name";
      const displayName = port.name || String(port.id || "MIDI Port");
      nameEl.textContent = port.manufacturer ? `${displayName} (${port.manufacturer})` : displayName;
      nameEl.title = `id: ${port.id ?? "?"}${port.manufacturer ? ` · mfr: ${port.manufacturer}` : ""}`;

      const actions = document.createElement("div");
      actions.className = "wmm-actions";

      if (dir === "input") {
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "wmm-btn wmm-btn-sm";
        openBtn.setAttribute("data-wmm-port-open", "");
        openBtn.textContent = "Open";
        openBtn.addEventListener("click", async () => {
          await this._openPort(port, { attachListener: true });
          this._renderDevices();
        });
        actions.appendChild(openBtn);

        if (
          this._picker &&
          port.state !== "disconnected" &&
          !isDedicatedControllerPort(port) &&
          !samePort(this._picker.selectedInput, port)
        ) {
          const useBtn = document.createElement("button");
          useBtn.type = "button";
          useBtn.className = "wmm-btn wmm-btn-sm";
          useBtn.setAttribute("data-wmm-port-use", "");
          useBtn.textContent = "Use";
          useBtn.addEventListener("click", () => this._picker.selectInputById?.(port.id));
          actions.appendChild(useBtn);
        }
      } else if (port.state !== "disconnected") {
        const pingBtn = document.createElement("button");
        pingBtn.type = "button";
        pingBtn.className = "wmm-btn wmm-btn-sm";
        pingBtn.setAttribute("data-wmm-port-ping", "");
        pingBtn.textContent = "Ping";
        pingBtn.addEventListener("click", () => this._pingOutput(port));
        actions.appendChild(pingBtn);
      }

      top.append(dot, dirTag, nameEl, actions);

      const meta = document.createElement("div");
      meta.className = "wmm-port-meta";

      for (const own of this._ownersForPort(port, dir)) {
        const b = document.createElement("span");
        b.className = "wmm-badge";
        b.dataset.owner = own.kind;
        b.textContent = own.label;
        meta.appendChild(b);
      }

      const stBadge = document.createElement("span");
      stBadge.className = "wmm-badge";
      const stateStr = port.state || "connected";
      const connStr = port.connection || "unknown";
      stBadge.textContent = `${stateStr} · ${connStr}`;
      if (stateStr === "disconnected") stBadge.dataset.state = "disconnected";
      meta.appendChild(stBadge);

      if (stat?.error || connStr === "closed") showLockHint = true;

      row.append(top, meta);

      if (stat?.lastText) {
        const lastEl = document.createElement("div");
        lastEl.className = "wmm-port-last";
        lastEl.setAttribute("data-wmm-port-last", "");
        lastEl.textContent = stat.lastText;
        row.appendChild(lastEl);
      }

      if (stat?.error) {
        const errEl = document.createElement("div");
        errEl.className = "wmm-port-err";
        errEl.setAttribute("data-wmm-port-error", "");
        errEl.textContent = `Error: ${stat.error}`;
        row.appendChild(errEl);
      }

      frag.appendChild(row);
    }

    this._devicesEl.replaceChildren(frag);
    this._hintEl.textContent =
      "Closed or failing ports on Windows are often locked exclusively by another DAW/MIDI app or need a USB replug.";
    this._hintEl.hidden = !showLockHint;
  }

  _setFocus(controls) {
    if (!this._focusName) return;
    const title = controls?.querySelector?.(".wam-channel-title")?.textContent;
    this._focusName.textContent = title || controls?.tagName?.toLowerCase() || "—";
  }

  _appendControlInput(detail) {
    if (!detail?.binding) return;
    const label = formatBinding(detail.binding) || detail.binding.source || "?";
    const val = detail.kind === "trigger" ? (detail.pressed === false ? "release" : "press") : detail.value?.toFixed(2);
    this._pushLine(`${detail.binding.source}:${label}`, `${detail.kind} ${val ?? ""}`.trim());
  }

  _pushLine(src, val) {
    this._lines.unshift({ src: String(src || ""), val: String(val || "") });
    if (this._lines.length > MAX_LINES) this._lines.length = MAX_LINES;
    this._renderLog();
  }

  _renderLog() {
    if (!this._log) return;
    if (!this._lines.length) {
      const empty = document.createElement("div");
      empty.className = "wmm-empty";
      empty.textContent = "Move a control or toggle Listen All to see input…";
      this._log.replaceChildren(empty);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const l of this._lines) {
      const row = document.createElement("div");
      row.className = "wmm-line";
      const srcEl = document.createElement("span");
      srcEl.className = "wmm-src";
      srcEl.textContent = l.src;
      const valEl = document.createElement("span");
      valEl.className = "wmm-val";
      valEl.textContent = l.val;
      row.append(srcEl, valEl);
      frag.appendChild(row);
    }
    this._log.replaceChildren(frag);
  }
}

customElements.define("wam-midi-monitor", WamMidiMonitor);
