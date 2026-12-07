/**
 * <wam-midi-monitor> — MIDI device inventory and live debug console for the MIDI drawer.
 *
 * Groups connected Web MIDI Inputs and Outputs into a clean scannable list,
 * lights each Input's live activity LED automatically whenever MIDI arrives (using
 * non-destructive `addEventListener("midimessage")` without forcing closed ports open),
 * displays driver ownership (including dual Launchpad `LP L` / `LP R`), and exposes
 * Connect/Rescan, Open All, Listen All (Raw Log), Test Signal, Open/Use, and Ping controls.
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
      gap: 0.55rem;
      font: 11.5px/1.35 ui-monospace, Menlo, Consolas, monospace;
      color: #c8c8e0;
    }
    wam-midi-monitor .wmm-section {
      display: flex;
      flex-direction: column;
      gap: 0.45rem;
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
      flex-wrap: wrap;
    }
    wam-midi-monitor .wmm-title {
      font-size: 0.7rem;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: #9b8dff;
    }
    wam-midi-monitor .wmm-status {
      font-size: 0.7rem;
      color: #9aa0c4;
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
      font-size: 0.68rem;
      line-height: 1.1;
      padding: 4px 7px;
      margin: 0;
      width: auto;
      border-radius: 4px;
      border: 1px solid var(--wam-border-ctrl, #30324c);
      background: var(--wam-bg-elevated, #1a1d2e);
      color: #d6d6f0;
      cursor: pointer;
    }
    wam-midi-monitor .wmm-btn:hover {
      border-color: #6b6b9c;
      color: #fff;
    }
    wam-midi-monitor .wmm-btn[data-active="true"] {
      background: #1f3c2c;
      border-color: #4ade80;
      color: #bbf7d0;
    }
    wam-midi-monitor .wmm-btn-sm {
      padding: 2px 6px;
      font-size: 0.64rem;
      background: transparent;
      border-color: #2c2f48;
      color: #a6add0;
    }
    wam-midi-monitor .wmm-btn-sm:hover {
      background: #1f2338;
      border-color: #5c6390;
      color: #fff;
    }
    wam-midi-monitor .wmm-devices {
      display: flex;
      flex-direction: column;
      gap: 0.45rem;
    }
    wam-midi-monitor .wmm-group {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    wam-midi-monitor .wmm-group-head {
      font-size: 0.64rem;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: #7d83a8;
      padding: 0 2px;
    }
    wam-midi-monitor .wmm-table {
      display: flex;
      flex-direction: column;
      border: 1px solid #22253a;
      border-radius: 4px;
      background: rgba(8, 10, 18, 0.55);
      overflow: hidden;
    }
    wam-midi-monitor .wmm-port {
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 4px 7px;
      border-top: 1px solid #1b1e30;
    }
    wam-midi-monitor .wmm-port:first-child {
      border-top: none;
    }
    wam-midi-monitor .wmm-port-top {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    wam-midi-monitor .wmm-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex: 0 0 8px;
      background: transparent;
      border: 1px solid #484d6c;
      transition: background 90ms ease, box-shadow 90ms ease, border-color 90ms ease;
    }
    wam-midi-monitor .wmm-dot[data-open="true"] {
      background: #234733;
      border-color: #3e7a58;
    }
    wam-midi-monitor .wmm-dot[data-state="disconnected"] {
      border-color: #6b2935;
      background: #2c1419;
    }
    wam-midi-monitor .wmm-dot[data-hot="true"] {
      background: #4ade80;
      border-color: #bbf7d0;
      box-shadow: 0 0 8px rgba(74, 222, 128, 0.95);
      transition: none;
    }
    wam-midi-monitor .wmm-port-name {
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: #e6e8f8;
      font-weight: 500;
    }
    wam-midi-monitor .wmm-badge {
      font-size: 0.62rem;
      line-height: 1.15;
      padding: 1px 5px;
      border-radius: 999px;
      border: 1px solid #2b3048;
      background: #171a2b;
      color: #9ba6c8;
      flex: 0 0 auto;
      white-space: nowrap;
    }
    wam-midi-monitor .wmm-badge[data-owner="active"] {
      border-color: #2f6c47;
      background: #13281d;
      color: #84f2b0;
    }
    wam-midi-monitor .wmm-badge[data-owner="dual"] {
      border-color: #464886;
      background: #1b1d3d;
      color: #c3c7ff;
    }
    wam-midi-monitor .wmm-badge[data-owner="unclaimed"] {
      border-color: transparent;
      background: transparent;
      color: #5c6282;
    }
    wam-midi-monitor .wmm-badge[data-state="closed"] {
      border-color: #4b4024;
      color: #d6b66f;
    }
    wam-midi-monitor .wmm-badge[data-state="disconnected"] {
      border-color: #6b2935;
      color: #ff8e9e;
    }
    wam-midi-monitor .wmm-actions {
      display: inline-flex;
      gap: 3px;
      flex: 0 0 auto;
    }
    wam-midi-monitor .wmm-port-last {
      padding-left: 14px;
      font-size: 0.66rem;
      color: #7cd4ff;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    wam-midi-monitor .wmm-port-err {
      padding-left: 14px;
      font-size: 0.66rem;
      color: #ff8e9e;
      word-break: break-word;
    }
    wam-midi-monitor .wmm-hint {
      font-size: 0.67rem;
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
    wam-midi-monitor .wmm-empty { opacity: 0.55; padding: 2px 4px; }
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
    this._loggedPorts = new Set(); // ports explicitly opened via per-port Open button
    this._activityListeners = new Map(); // portKey → { port, handler }
    this._rowEls = new Map(); // `${dir}:${portKey}` → { dot, lastEl }
    this._portStats = new Map(); // portKey → { count, lastText, error, activeUntil, lastRawMs }
    this._dotTimers = new Map(); // dotKey → timeoutId
    this._boundPicker = null;
    this._boundAccess = null;
    this._docBound = false;
    this._lastDeviceSig = "";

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
    this._onDocMidiMessage = (e) => {
      const d = e.detail;
      if (!d?.inputId) return;
      const key = String(d.inputId);
      const stat = this._portStats.get(key);
      if (stat && Date.now() - (stat.lastRawMs || 0) <= 5) {
        this._flashDot("input", key);
        return;
      }
      const desc = formatMidiMessage(d) || d.type || "midi";
      this._recordPortSignal("input", key, d.inputName || key, desc, "");
    };
    this._onFocus = (e) => this._setFocus(e.detail?.controls);
    this._onDriversChanged = () => {
      this._syncAccessListener();
      this._syncActivityListeners();
      this._renderDevices();
    };
    this._onAccessStateChange = () => {
      this._syncActivityListeners();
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
      this._syncActivityListeners();
      this._renderDevices();
    }
    return this;
  }

  connectedCallback() {
    injectCSS();
    this.innerHTML = "";

    const devSec = document.createElement("div");
    devSec.className = "wmm-section";

    const head = document.createElement("div");
    head.className = "wmm-head";
    const title = document.createElement("span");
    title.className = "wmm-title";
    title.textContent = "MIDI Devices";

    this._statusEl = document.createElement("span");
    this._statusEl.className = "wmm-status";
    this._statusEl.setAttribute("data-wmm-status", "");
    head.append(title, this._statusEl);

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

    devSec.append(head, toolbar, this._devicesEl, this._hintEl);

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
    this._syncActivityListeners();
    this._renderDevices();
  }

  disconnectedCallback() {
    this._unbindDocListeners();
    this._unbindPickerListeners();
    this._detachAccessListener();
    this._detachAllActivityListeners();
    this._loggedPorts.clear();
    this._rowEls.clear();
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
    document.addEventListener("wam-midi-message", this._onDocMidiMessage);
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
    document.removeEventListener("wam-midi-message", this._onDocMidiMessage);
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
    this._lastDeviceSig = "";
    const picker = this._picker;
    const access = picker?.rescan ? await picker.rescan() : await picker?.requestAccess?.();
    this._drivers.ledFeedback?.rescanPorts?.();
    this._drivers.launchpadSequencer?.rescanPorts?.();
    this._drivers.launchkeyController?.rescanPorts?.();
    this._syncAccessListener();
    this._syncActivityListeners();
    if (this._sniffing) await this._openAllInputs();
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
    this._lastDeviceSig = "";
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
    this._syncActivityListeners();
    this._renderDevices();
    this._pushLine("debug:open-all", `opened ${ports.length} ports`);
  }

  async _openAllInputs() {
    const access = this._picker?.midiAccess;
    if (!access) return;
    const inputs = [...(access.inputs?.values?.() ?? [])].filter((p) => p.state !== "disconnected");
    await Promise.all(inputs.map((p) => this._openPort(p)));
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
      this._syncActivityListeners();
      await this._openAllInputs();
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
    this._lastDeviceSig = "";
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

  async _openPort(port, { enableRawLog = false } = {}) {
    if (!port) return;
    this._lastDeviceSig = "";
    const key = String(port.id ?? "");
    const stat = this._ensureStat(key);
    if (enableRawLog) this._loggedPorts.add(key);
    try {
      if (typeof port.open === "function") await port.open();
      stat.error = null;
      this._syncActivityListeners();
    } catch (err) {
      stat.error = err?.message || String(err || "open failed");
      this._pushLine(`err:${port.name || port.id}`, stat.error);
    }
  }

  async _pingOutput(port) {
    if (!port) return;
    this._lastDeviceSig = "";
    const key = String(port.id ?? "");
    const stat = this._ensureStat(key);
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
      this._flashDot("output", key);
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
      stat = { count: 0, lastText: "", error: null, activeUntil: 0, lastRawMs: 0 };
      this._portStats.set(key, stat);
    }
    return stat;
  }

  /** Passively attach `addEventListener("midimessage")` to every connected input so IN dots always flash live. */
  _syncActivityListeners() {
    const access = this._picker?.midiAccess ?? null;
    if (!access) {
      this._detachAllActivityListeners();
      return;
    }
    const inputs = [...(access.inputs?.values?.() ?? [])].filter((p) => p.state !== "disconnected");
    const activeKeys = new Set(inputs.map((p) => String(p.id ?? "")));
    for (const [key, entry] of this._activityListeners.entries()) {
      const current = inputs.find((p) => String(p.id ?? "") === key);
      if (!activeKeys.has(key) || current !== entry.port) {
        entry.port.removeEventListener?.("midimessage", entry.handler);
        this._activityListeners.delete(key);
      }
    }
    for (const port of inputs) {
      const key = String(port.id ?? "");
      if (this._activityListeners.has(key)) continue;
      const handler = (ev) => this._handleInputActivity(port, ev?.data ?? ev);
      port.addEventListener?.("midimessage", handler);
      this._activityListeners.set(key, { port, handler });
    }
  }

  _detachAllActivityListeners() {
    for (const entry of this._activityListeners.values()) {
      entry.port.removeEventListener?.("midimessage", entry.handler);
    }
    this._activityListeners.clear();
  }

  _handleInputActivity(port, data) {
    const key = String(port.id ?? "");
    const parsed = parseMidiMessage(data);
    const hex = formatMidiBytes(data);
    const desc = parsed ? formatMidiMessage(parsed) : "raw";
    const stat = this._ensureStat(key);
    stat.lastRawMs = Date.now();
    this._recordPortSignal("input", key, port.name || key, desc, hex);
  }

  _recordPortSignal(dir, key, labelName, desc, hex) {
    const stat = this._ensureStat(key);
    stat.count += 1;
    stat.lastText = `#${stat.count} · ${desc}${hex ? ` [${hex}]` : ""}`;
    this._flashDot(dir, key);

    // Update row UI in-place without rebuilding DOM nodes or breaking clicks
    const rowRef = this._rowEls.get(`${dir}:${key}`);
    if (rowRef?.lastEl) {
      rowRef.lastEl.textContent = stat.lastText;
      rowRef.lastEl.hidden = false;
    }

    if (dir === "input" && (this._sniffing || this._loggedPorts.has(key))) {
      this._pushLine(`raw:${labelName}`, `${desc}${hex ? ` [${hex}]` : ""}`);
    }
  }

  _flashDot(dir, portId) {
    const key = String(portId ?? "");
    const stat = this._ensureStat(key);
    const dotKey = `${dir}:${key}`;
    stat.activeUntil = Date.now() + 220;

    const rowRef = this._rowEls.get(dotKey);
    if (rowRef?.dot) rowRef.dot.dataset.hot = "true";

    const prev = this._dotTimers.get(dotKey);
    if (prev) clearTimeout(prev);
    this._dotTimers.set(
      dotKey,
      setTimeout(() => {
        this._dotTimers.delete(dotKey);
        const cur = this._rowEls.get(dotKey);
        if (cur?.dot) cur.dot.dataset.hot = "false";
      }, 230),
    );
  }

  _ownersForPort(port, dir) {
    const owners = [];
    const { ledFeedback, launchpadSequencer, launchkeyController } = this._drivers;
    if (dir === "input") {
      if (samePort(this._picker?.selectedInput, port)) {
        owners.push({ label: "PICKER", kind: "active", title: "Selected in MIDI Input Picker" });
      }
      const lpUnits = launchpadSequencer?.boundPorts?.units ?? [];
      const lpUnit = lpUnits.find((u) => u.inputs?.some((p) => samePort(p, port)));
      if (lpUnit) {
        const isDual = lpUnits.length >= 2;
        owners.push({
          label: isDual ? `LP ${lpUnit.role}` : "LP",
          kind: isDual ? "dual" : "active",
          title:
            lpUnit.role === "L"
              ? "Launchpad Left (Steps 1–8 · Side = Focus)"
              : lpUnit.role === "R"
                ? "Launchpad Right (Steps 9–16 · Side = Mute/Solo)"
                : "Launchpad Mini MK3",
        });
      } else if (launchpadSequencer?.boundPorts?.inputs?.some((p) => samePort(p, port))) {
        owners.push({ label: "LP", kind: "active", title: "Launchpad Mini MK3" });
      }
      if (samePort(launchkeyController?.boundPorts?.midiIn, port)) {
        owners.push({ label: "LK KEYS", kind: "active", title: "Launchkey 25 Keys" });
      }
      if (samePort(launchkeyController?.boundPorts?.dawIn, port)) {
        owners.push({ label: "LK DAW", kind: "active", title: "Launchkey DAW Pads & Knobs" });
      }
    } else {
      if (samePort(ledFeedback?.output?.output, port)) {
        owners.push({ label: "LCXL LED", kind: "active", title: "Launch Control XL LEDs" });
      }
      const lpUnits = launchpadSequencer?.boundPorts?.units ?? [];
      const lpUnit = lpUnits.find((u) => samePort(u.output, port));
      if (lpUnit) {
        const isDual = lpUnits.length >= 2;
        owners.push({
          label: isDual ? `LP ${lpUnit.role}` : "LP",
          kind: isDual ? "dual" : "active",
          title:
            lpUnit.role === "L"
              ? "Launchpad Left Output (Steps 1–8)"
              : lpUnit.role === "R"
                ? "Launchpad Right Output (Steps 9–16)"
                : "Launchpad Mini MK3 Output",
        });
      } else if (samePort(launchpadSequencer?.boundPorts?.output, port)) {
        owners.push({ label: "LP", kind: "active", title: "Launchpad Mini MK3 Output" });
      }
      if (samePort(launchkeyController?.boundPorts?.dawOut, port)) {
        owners.push({ label: "LK DAW", kind: "active", title: "Launchkey DAW LEDs" });
      }
    }
    if (!owners.length) owners.push({ label: "—", kind: "unclaimed", title: "Unclaimed by any driver" });
    return owners;
  }

  _buildPortRow(port, dir, now) {
    const key = String(port.id ?? "");
    const row = document.createElement("div");
    row.className = "wmm-port";
    row.setAttribute("data-wmm-port-id", key);
    row.setAttribute("data-wmm-dir", dir);

    const top = document.createElement("div");
    top.className = "wmm-port-top";

    const stat = this._portStats.get(key);
    const stateStr = port.state || "connected";
    const connStr = port.connection || "unknown";

    const dot = document.createElement("span");
    dot.className = "wmm-dot";
    dot.setAttribute("data-wmm-dot", "");
    if (connStr === "open") dot.dataset.open = "true";
    if (stateStr === "disconnected") dot.dataset.state = "disconnected";
    dot.dataset.hot = String(!!stat && stat.activeUntil > now);
    dot.title = `${dir.toUpperCase()} · ${stateStr} · ${connStr}`;

    const nameEl = document.createElement("span");
    nameEl.className = "wmm-port-name";
    nameEl.textContent = port.name || String(port.id || "MIDI Port");
    nameEl.title = `${port.name || key}${port.manufacturer ? ` · ${port.manufacturer}` : ""} · ${stateStr}/${connStr} · id:${key}`;

    top.append(dot, nameEl);

    for (const own of this._ownersForPort(port, dir)) {
      const b = document.createElement("span");
      b.className = "wmm-badge";
      b.dataset.owner = own.kind;
      b.textContent = own.label;
      b.title = own.title;
      top.appendChild(b);
    }

    if (stateStr === "disconnected" || connStr === "closed") {
      const st = document.createElement("span");
      st.className = "wmm-badge";
      st.dataset.state = stateStr === "disconnected" ? "disconnected" : "closed";
      st.textContent = stateStr === "disconnected" ? "unplugged" : "closed";
      top.appendChild(st);
    }

    const actions = document.createElement("div");
    actions.className = "wmm-actions";
    if (dir === "input") {
      if (
        this._picker &&
        stateStr !== "disconnected" &&
        !isDedicatedControllerPort(port) &&
        !samePort(this._picker.selectedInput, port)
      ) {
        const useBtn = document.createElement("button");
        useBtn.type = "button";
        useBtn.className = "wmm-btn wmm-btn-sm";
        useBtn.setAttribute("data-wmm-port-use", "");
        useBtn.textContent = "Use";
        useBtn.title = "Route this input into WAM MIDI learn & synth play";
        useBtn.addEventListener("click", () => this._picker.selectInputById?.(port.id));
        actions.appendChild(useBtn);
      }
      if (stateStr !== "disconnected") {
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "wmm-btn wmm-btn-sm";
        openBtn.setAttribute("data-wmm-port-open", "");
        openBtn.textContent = connStr === "open" ? "Test" : "Open";
        openBtn.title = "Open port and log incoming packets from this device";
        openBtn.addEventListener("click", async () => {
          await this._openPort(port, { enableRawLog: true });
          this._renderDevices();
        });
        actions.appendChild(openBtn);
      }
    } else if (stateStr !== "disconnected") {
      const pingBtn = document.createElement("button");
      pingBtn.type = "button";
      pingBtn.className = "wmm-btn wmm-btn-sm";
      pingBtn.setAttribute("data-wmm-port-ping", "");
      pingBtn.textContent = "Ping";
      pingBtn.title = "Send a short Ch1 Note 60 ping to this output";
      pingBtn.addEventListener("click", () => this._pingOutput(port));
      actions.appendChild(pingBtn);
    }
    if (actions.childElementCount > 0) top.appendChild(actions);

    const lastEl = document.createElement("div");
    lastEl.className = "wmm-port-last";
    lastEl.setAttribute("data-wmm-port-last", "");
    lastEl.textContent = stat?.lastText || "";
    lastEl.hidden = !stat?.lastText;

    const errEl = document.createElement("div");
    errEl.className = "wmm-port-err";
    errEl.setAttribute("data-wmm-port-error", "");
    errEl.textContent = stat?.error ? `Error: ${stat.error}` : "";
    errEl.hidden = !stat?.error;

    row.append(top, lastEl, errEl);
    this._rowEls.set(`${dir}:${key}`, { dot, lastEl });

    return { row, needHint: !!stat?.error || connStr === "closed" };
  }

  _renderDevices() {
    if (!this._statusEl || !this._devicesEl) return;

    const webMidiAvailable =
      typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function";
    const access = this._picker?.midiAccess ?? null;
    const lastError = this._picker?.lastError ?? null;

    if (!webMidiAvailable) {
      this._lastDeviceSig = "noapi";
      this._rowEls.clear();
      this._statusEl.textContent = "Web MIDI unavailable";
      this._statusEl.dataset.error = "true";
      this._devicesEl.replaceChildren();
      this._hintEl.hidden = true;
      return;
    }

    if (lastError) {
      this._statusEl.textContent = `Error: ${lastError}`;
      this._statusEl.dataset.error = "true";
    } else if (!access) {
      this._statusEl.textContent = "Not connected";
      this._statusEl.dataset.error = "false";
    } else {
      const inputs = [...(access.inputs?.values?.() ?? [])];
      const outputs = [...(access.outputs?.values?.() ?? [])];
      const sysex = access.sysexEnabled === true ? "on" : access.sysexEnabled === false ? "off" : "?";
      this._statusEl.textContent = `${inputs.length} in / ${outputs.length} out · SysEx: ${sysex}`;
      this._statusEl.dataset.error = "false";
    }

    if (!access) {
      const sig = `noacc:${lastError || ""}`;
      if (sig === this._lastDeviceSig) return;
      this._lastDeviceSig = sig;
      this._rowEls.clear();
      this._devicesEl.replaceChildren();
      this._hintEl.hidden = true;
      return;
    }

    const inputs = [...(access.inputs?.values?.() ?? [])];
    const outputs = [...(access.outputs?.values?.() ?? [])];
    if (!inputs.length && !outputs.length) {
      if (this._lastDeviceSig === "empty") return;
      this._lastDeviceSig = "empty";
      this._rowEls.clear();
      const empty = document.createElement("div");
      empty.className = "wmm-empty";
      empty.textContent = "No MIDI ports reported by browser.";
      this._devicesEl.replaceChildren(empty);
      this._hintEl.hidden = true;
      return;
    }

    const portSig = (port, dir) => {
      const key = String(port.id ?? "");
      const stat = this._portStats.get(key);
      const owners = this._ownersForPort(port, dir).map((o) => `${o.label}:${o.kind}`).join(",");
      return `${dir}:${key}:${port.name || ""}:${port.state || ""}:${port.connection || ""}:${owners}:${stat?.error || ""}`;
    };
    const nextSig = `${lastError || ""}|${inputs.map((p) => portSig(p, "input")).join(";")}|${outputs.map((p) => portSig(p, "output")).join(";")}`;
    if (nextSig === this._lastDeviceSig) return;
    this._lastDeviceSig = nextSig;
    this._rowEls.clear();

    const frag = document.createDocumentFragment();
    let showLockHint = false;
    const now = Date.now();

    const addGroup = (label, ports, dir) => {
      if (!ports.length) return;
      const group = document.createElement("div");
      group.className = "wmm-group";

      const gh = document.createElement("div");
      gh.className = "wmm-group-head";
      gh.textContent = `${label} (${ports.length})`;

      const table = document.createElement("div");
      table.className = "wmm-table";
      for (const port of ports) {
        const built = this._buildPortRow(port, dir, now);
        if (built.needHint) showLockHint = true;
        table.appendChild(built.row);
      }
      group.append(gh, table);
      frag.appendChild(group);
    };

    addGroup("Inputs", inputs, "input");
    addGroup("Outputs", outputs, "output");

    this._devicesEl.replaceChildren(frag);
    this._hintEl.textContent =
      "Closed or failing ports on Windows are often held exclusively by another DAW/MIDI app or need a USB replug.";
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
