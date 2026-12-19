/**
 * `<wam-value-hud>` — the little popup at the top of the screen.
 *
 * Shows whatever is being changed right now (any knob / fader / sequencer step, from the screen, an LCXL, a
 * Launchkey or a Launchpad): its name, the LIVE value, the value it STARTED at ("was …") and a ↺ Reset button
 * that jumps back to it. ↶ / ↷ undo and redo the last change; Ctrl/Cmd+Z (Shift+Z / Y to redo) works anywhere
 * except text fields and the Tracker grid (which has its own history).
 *
 * Fed by `Events.VALUE_HUD` (see global/undo-recorder.js) and `Events.UNDO_CHANGE` (global/undo-history.js).
 * Updates its nodes in place and acts on pointerdown, so a re-render never swallows a tap.
 */
import { Events } from "../global/events.js";
import { undoHistory } from "../global/undo-history.js";
import { startUndoRecording } from "../global/undo-recorder.js";
import { injectThemeCSS } from "./theme-css.js";
import { setIcon } from "./icons.js";

const HIDE_MS = 3000;
const TUCKED_STORAGE_KEY = "wam-value-hud-tucked";

const CSS = /* css */ `
  wam-value-hud {
    position: fixed; top: env(safe-area-inset-top, 0px); left: 50%; transform: translateX(-50%);
    z-index: 2000; display: block; pointer-events: none; max-width: calc(100vw - 16px);
    user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
  }
  wam-value-hud[hidden] { display: none; }
  wam-value-hud .wam-vh-shell {
    display: flex; flex-direction: column; align-items: center; pointer-events: none;
  }
  wam-value-hud .wam-vh-drawer {
    display: grid; grid-template-rows: 0fr; opacity: 0; transform: translateY(-6px);
    transition: grid-template-rows 180ms ease, opacity 160ms ease, transform 180ms ease;
    pointer-events: none; max-width: 100%;
  }
  wam-value-hud[data-active] .wam-vh-drawer {
    grid-template-rows: 1fr; opacity: 1; transform: translateY(0); pointer-events: auto;
  }
  wam-value-hud .wam-vh-drawer-inner {
    overflow: hidden;
  }
  wam-value-hud .wam-vh-card {
    pointer-events: auto; display: flex; align-items: center; gap: 10px; flex-wrap: nowrap; justify-content: space-between;
    margin-top: 6px; min-width: 240px; max-width: calc(100vw - 16px); box-sizing: border-box;
    background: var(--wam-bg-overlay, rgba(24, 24, 40, 0.96)); color: var(--wam-text-primary, #fff); border: 1px solid var(--wam-border-active, #4a4a7a); border-radius: var(--wam-radius-panel, 10px);
    padding: 6px 10px; box-shadow: var(--wam-shadow-overlay, 0 6px 24px rgba(0, 0, 0, 0.45)); font-size: 0.8rem;
  }
  wam-value-hud .wam-vh-info {
    display: flex; flex-direction: column; align-items: flex-start; gap: 2px; flex: 1 1 auto; min-width: 0; overflow: hidden;
  }
  wam-value-hud .wam-vh-nums {
    display: flex; align-items: baseline; gap: 8px; white-space: nowrap; max-width: 100%; overflow: hidden;
  }
  wam-value-hud .wam-vh-nub {
    pointer-events: auto; display: inline-flex; align-items: center; gap: 3px; padding: 2px 6px 3px;
    background: var(--wam-bg-overlay, rgba(20, 20, 34, 0.92)); border: 1px solid var(--wam-border-ctrl, #3a3a5c); border-top: none;
    border-radius: 0 0 var(--wam-radius-panel, 10px) var(--wam-radius-panel, 10px); box-shadow: 0 3px 12px rgba(0, 0, 0, 0.35);
    transition: opacity 140ms ease;
  }
  wam-value-hud[data-active] .wam-vh-nub {
    border-color: var(--wam-border-active, #4a4a7a);
  }
  wam-value-hud .wam-vh-label {
    color: var(--wam-text-secondary, #b8b8d8); line-height: 1.2;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%;
  }
  wam-value-hud .wam-vh-value { font-size: 1.15rem; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.15; flex: 0 0 auto; }
  wam-value-hud .wam-vh-was {
    color: var(--wam-text-muted, #9a9ab8); font-size: 0.78rem; font-variant-numeric: tabular-nums; line-height: 1.15;
    overflow: hidden; text-overflow: ellipsis;
  }
  wam-value-hud .wam-vh-note { width: 100%; text-align: center; color: var(--wam-ui-accent, #8fd); font-size: 0.72rem; }
  wam-value-hud .wam-vh-btn {
    all: unset; box-sizing: border-box; cursor: pointer; touch-action: manipulation; flex: 0 0 auto; white-space: nowrap;
    min-width: 36px; min-height: 32px; padding: 0 8px; border-radius: var(--wam-radius-ctrl, 6px); text-align: center; line-height: 32px;
    background: var(--wam-bg-elevated, #2a2a44); border: 1px solid var(--wam-border-ctrl, #44446a); color: var(--wam-text-primary, #fff); font-size: 0.85rem;
  }
  wam-value-hud .wam-vh-btn.wam-vh-nub-btn {
    min-width: 28px; min-height: 22px; line-height: 22px; padding: 0 6px; font-size: 0.78rem; border-radius: var(--wam-radius-ctrl, 5px);
  }
  wam-value-hud .wam-vh-btn:hover,
  wam-value-hud .wam-vh-icon-btn:hover { border-color: var(--wam-border-ctrl-hover, #88a); }
  wam-value-hud .wam-vh-btn[disabled] { opacity: 0.3; cursor: default; }
  wam-value-hud .wam-vh-btn[hidden] { display: none; }
  wam-value-hud .wam-vh-icon-btn {
    all: unset; box-sizing: border-box; cursor: pointer; touch-action: manipulation; flex: 0 0 auto;
    display: inline-flex; align-items: center; justify-content: center;
    border-radius: var(--wam-radius-ctrl, 5px); border: 1px solid var(--wam-border-ctrl, #44446a);
    background: transparent; color: var(--wam-text-secondary, #b8b8d8);
  }
  wam-value-hud .wam-vh-dismiss-btn { width: 26px; height: 28px; font-size: 0.78rem; line-height: 1; }
  wam-value-hud .wam-vh-tuck-btn { min-width: 22px; height: 22px; padding: 0 5px; font-size: 0.7rem; line-height: 1; }
  wam-value-hud[data-tucked] .wam-vh-drawer { display: none; }
  wam-value-hud[data-tucked] .wam-vh-nub .wam-vh-btn { display: none; }
  wam-value-hud[data-tucked] .wam-vh-nub { padding: 0 6px; opacity: 0.55; }
  wam-value-hud[data-tucked] .wam-vh-nub:hover { opacity: 1; }
  wam-value-hud[data-tucked] .wam-vh-tuck-btn { border: none; height: 14px; min-width: 28px; font-size: 0.65rem; }
  @media (pointer: coarse), (max-width: 640px) {
    wam-value-hud { width: calc(100vw - 12px); max-width: 560px; }
    wam-value-hud .wam-vh-shell,
    wam-value-hud .wam-vh-drawer,
    wam-value-hud .wam-vh-drawer-inner { width: 100%; }
    wam-value-hud .wam-vh-card { width: 100%; max-width: 100%; box-sizing: border-box; gap: 8px; padding: 6px 10px; }
    wam-value-hud .wam-vh-label { font-size: 0.75rem; }
    wam-value-hud .wam-vh-value { font-size: 1rem; }
    wam-value-hud .wam-vh-was { font-size: 0.72rem; }
    wam-value-hud .wam-vh-btn { min-width: 36px; min-height: 32px; line-height: 32px; padding: 0 8px; font-size: 0.78rem; }
    wam-value-hud .wam-vh-btn.wam-vh-nub-btn { min-width: 34px; min-height: 28px; line-height: 28px; padding: 0 7px; font-size: 0.8rem; }
    wam-value-hud .wam-vh-dismiss-btn { width: 30px; height: 32px; font-size: 0.82rem; }
    wam-value-hud .wam-vh-tuck-btn { min-width: 28px; height: 28px; font-size: 0.78rem; }
    wam-value-hud .wam-vh-note { width: 100%; font-size: 0.68rem; }
  }
  @media (prefers-reduced-motion: reduce) {
    wam-value-hud .wam-vh-drawer,
    wam-value-hud .wam-vh-nub { transition: none; }
  }
`;

let cssInjected = false;

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

const isTextTarget = (t) => {
  if (!t || typeof t.closest !== "function") return false;
  if (t.closest('textarea, [contenteditable="true"], [contenteditable=""], .wam-trk-grid')) return true;
  const input = t.closest("input");
  if (input) {
    const type = (input.getAttribute("type") || input.type || "text").toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
};

export class WamValueHud extends HTMLElement {
  constructor() {
    super();
    this._built = false;
    this._timer = null;
    this._session = null; // { key, startDisplay, reset }
    this._hover = false;
    this._tucked = false;
    this._swipeStartY = null;
    this._onHud = (e) => this.show(e.detail);
    this._onUndo = (e) => this._onUndoChange(e.detail);
    this._onKey = (e) => this._handleKey(e);
  }

  get tucked() {
    return this._tucked;
  }

  set tucked(v) {
    this.setTucked(v);
  }

  setTucked(tucked, { persist = true } = {}) {
    const next = Boolean(tucked);
    this._tucked = next;
    this.toggleAttribute("data-tucked", next);
    if (next) this.dismiss();
    if (this._tuckBtn) {
      setIcon(this._tuckBtn, next ? "chevron-down" : "chevron-up");
      this._tuckBtn.title = next ? "Show Undo & Value HUD" : "Hide Undo & Value HUD";
      this._tuckBtn.setAttribute("aria-expanded", String(!next));
    }
    if (persist) {
      try {
        if (next) localStorage.setItem(TUCKED_STORAGE_KEY, "1");
        else localStorage.removeItem(TUCKED_STORAGE_KEY);
      } catch {
        // ignore storage restrictions
      }
    }
  }

  dismiss() {
    clearTimeout(this._timer);
    this.removeAttribute("data-active");
    this._session = null;
  }

  connectedCallback() {
    injectThemeCSS();
    if (!cssInjected) {
      cssInjected = true;
      const style = document.createElement("style");
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    this._build();
    let storedTucked = false;
    try {
      storedTucked = localStorage.getItem(TUCKED_STORAGE_KEY) === "1";
    } catch {
      storedTucked = false;
    }
    this.setTucked(storedTucked, { persist: false });
    this.hidden = false;
    this.removeAttribute("data-active");
    document.addEventListener(Events.VALUE_HUD, this._onHud);
    document.addEventListener(Events.UNDO_CHANGE, this._onUndo);
    document.addEventListener("keydown", this._onKey);
    this._syncButtons();
  }

  disconnectedCallback() {
    document.removeEventListener(Events.VALUE_HUD, this._onHud);
    document.removeEventListener(Events.UNDO_CHANGE, this._onUndo);
    document.removeEventListener("keydown", this._onKey);
    clearTimeout(this._timer);
  }

  _build() {
    if (this._built) return;
    this._built = true;
    const shell = document.createElement("div");
    shell.className = "wam-vh-shell";

    const drawer = document.createElement("div");
    drawer.className = "wam-vh-drawer";
    const drawerInner = document.createElement("div");
    drawerInner.className = "wam-vh-drawer-inner";

    const card = document.createElement("div");
    card.className = "wam-vh-card";
    card.setAttribute("role", "status");
    const info = document.createElement("div");
    info.className = "wam-vh-info";
    const nums = document.createElement("div");
    nums.className = "wam-vh-nums";
    this._labelEl = Object.assign(document.createElement("span"), { className: "wam-vh-label" });
    this._valueEl = Object.assign(document.createElement("span"), { className: "wam-vh-value" });
    this._wasEl = Object.assign(document.createElement("span"), { className: "wam-vh-was" });
    this._resetBtn = this._btn("Reset", "Jump back to the value it started at", () => this._session?.reset?.(), "", "rotate-ccw");
    this._dismissBtn = this._iconBtn("", "Dismiss value popup", () => this.dismiss(), "wam-vh-dismiss-btn", "x");
    this._dismissBtn.setAttribute("data-vh-dismiss", "");
    this._noteEl = Object.assign(document.createElement("span"), { className: "wam-vh-note" });
    this._noteEl.hidden = true;
    nums.append(this._valueEl, this._wasEl);
    info.append(this._labelEl, nums);
    card.append(info, this._resetBtn, this._dismissBtn, this._noteEl);
    drawerInner.appendChild(card);
    drawer.appendChild(drawerInner);

    const nub = document.createElement("div");
    nub.className = "wam-vh-nub";
    this._undoBtn = this._btn("", "Undo (Ctrl/Cmd+Z)", () => undoHistory.undo(), "wam-vh-nub-btn", "undo-2");
    this._redoBtn = this._btn("", "Redo (Ctrl/Cmd+Shift+Z)", () => undoHistory.redo(), "wam-vh-nub-btn", "redo-2");
    this._tuckBtn = this._iconBtn("", "Hide Undo & Value HUD", () => this.setTucked(!this._tucked), "wam-vh-tuck-btn", "chevron-up");
    this._tuckBtn.setAttribute("data-vh-tuck", "");
    nub.append(this._undoBtn, this._redoBtn, this._tuckBtn);

    shell.append(drawer, nub);
    shell.addEventListener("pointerenter", () => (this._hover = true));
    shell.addEventListener("pointerleave", () => {
      this._hover = false;
      if (this.hasAttribute("data-active")) this._armHide();
    });
    shell.addEventListener("pointerdown", (e) => {
      if (e.button > 0) return;
      this._swipeStartY = e.clientY;
    });
    shell.addEventListener("pointerup", (e) => {
      if (this._swipeStartY == null) return;
      const dy = e.clientY - this._swipeStartY;
      this._swipeStartY = null;
      if (dy < -18) {
        if (this.hasAttribute("data-active")) this.dismiss();
        else if (!this._tucked) this.setTucked(true);
      }
    });
    shell.addEventListener("pointercancel", () => {
      this._swipeStartY = null;
    });
    this.appendChild(shell);
  }

  _iconBtn(text, title, fn, extraClass = "", iconName = "") {
    const b = document.createElement("button");
    b.type = "button";
    b.className = extraClass ? `wam-vh-icon-btn ${extraClass}` : "wam-vh-icon-btn";
    if (iconName) setIcon(b, iconName, text);
    else b.textContent = text;
    b.title = title;
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      fn();
    });
    b.addEventListener("click", (e) => {
      if (e.detail === 0) fn();
    });
    return b;
  }

  _btn(text, title, fn, extraClass = "", iconName = "") {
    const b = document.createElement("button");
    b.type = "button";
    b.className = extraClass ? `wam-vh-btn ${extraClass}` : "wam-vh-btn";
    if (iconName) setIcon(b, iconName, text);
    else b.textContent = text;
    b.title = title;
    // pointerdown (not click): taps register even if the page repaints while the finger is down.
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      fn();
      if (this.hasAttribute("data-active")) this._armHide();
    });
    b.addEventListener("click", (e) => {
      if (e.detail === 0) fn(); // keyboard activation
    });
    return b;
  }

  /** Show a live value. `detail`: { key, label, display, startDisplay, reset }. */
  show(detail) {
    if (!detail || !this._built || this._tucked) return;
    const active = this.hasAttribute("data-active");
    // The first change in a burst defines the "was" value + reset target; later ones keep it while the HUD is up.
    if (!this._session || this._session.key !== detail.key || !active) {
      this._session = { key: detail.key, startDisplay: detail.startDisplay, reset: detail.reset };
    }
    const s = this._session;
    this._labelEl.textContent = detail.label ?? "";
    this._valueEl.textContent = detail.display ?? "";
    const changed = s.startDisplay != null && s.startDisplay !== detail.display;
    this._wasEl.textContent = changed ? `was ${s.startDisplay}` : "";
    this._wasEl.hidden = !changed;
    this._resetBtn.hidden = !(changed && typeof s.reset === "function");
    this._noteEl.textContent = detail.note ?? "";
    this._noteEl.hidden = !detail.note;
    this._reveal();
  }

  _onUndoChange(d) {
    this._syncButtons(d);
    if (!d?.action || !this._built || this._tucked) return;
    this._session = null;
    setIcon(this._labelEl, d.action === "undo" ? "undo-2" : "redo-2", d.action === "undo" ? "Undid" : "Redid");
    this._valueEl.textContent = d.label ?? "";
    this._wasEl.hidden = true;
    this._resetBtn.hidden = true;
    this._noteEl.hidden = true;
    this._reveal();
  }

  _syncButtons(d = null) {
    if (!this._built) return;
    const canUndo = !!(d ? d.canUndo : undoHistory.canUndo);
    const canRedo = !!(d ? d.canRedo : undoHistory.canRedo);
    const nextUndo = d && "nextUndo" in d ? d.nextUndo : undoHistory.nextUndoLabel;
    const nextRedo = d && "nextRedo" in d ? d.nextRedo : undoHistory.nextRedoLabel;
    this._undoBtn.disabled = !canUndo;
    this._redoBtn.disabled = !canRedo;
    this._undoBtn.title = nextUndo ? `Undo: ${nextUndo} (Ctrl/Cmd+Z)` : "Undo (Ctrl/Cmd+Z)";
    this._redoBtn.title = nextRedo ? `Redo: ${nextRedo} (Ctrl/Cmd+Shift+Z)` : "Redo (Ctrl/Cmd+Shift+Z)";
  }

  _reveal() {
    this.hidden = false;
    this.setAttribute("data-active", "");
    this._syncButtons();
    this._armHide();
  }

  _armHide() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => {
      if (this._hover) return this._armHide();
      this.removeAttribute("data-active");
      this._session = null;
    }, HIDE_MS);
  }

  _handleKey(e) {
    if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey || isTextTarget(e.target)) return;
    const k = (e.key || "").toLowerCase();
    if (k === "z" || k === "\x1a") {
      e.preventDefault();
      if (e.shiftKey) undoHistory.redo();
      else undoHistory.undo();
    } else if (k === "y" || k === "\x19") {
      e.preventDefault();
      undoHistory.redo();
    }
  }

  /**
   * Mount the singleton HUD and start the undo / gesture recorders. Importing this module (directly or via
   * knob.js / slider.js / controls-factory.js) is enough; safe to call again.
   * Standalone visualizer routes (`#visuals-app`, `#hud-visuals`, `#hud-visuals-app`) do not mount it.
   */
  static isVisualsRoute() {
    if (document.querySelector("playground-app")) return false;
    if (document.querySelector("visuals-app, hud-visuals-app")) return true;
    try {
      const route = (location.hash || "").replace("%26", "&").substring(1).split("&")[0];
      return route === "visuals-app" || route === "hud-visuals" || route === "hud-visuals-app";
    } catch {
      return false;
    }
  }

  static ensure() {
    if (WamValueHud.isVisualsRoute()) {
      WamValueHud.#instance?.remove();
      WamValueHud.#instance = null;
      return null;
    }
    startUndoRecording(document);
    const host = document.querySelector("playground-app") ?? document.body;
    if (!WamValueHud.#instance?.isConnected) {
      WamValueHud.#instance = document.createElement("wam-value-hud");
    }
    if (WamValueHud.#instance.parentElement !== host) host.appendChild(WamValueHud.#instance);
    return WamValueHud.#instance;
  }

  static #instance = null;
}

customElements.define("wam-value-hud", WamValueHud);

// Auto-mount on import (deferred until the DOM is ready), like the readout overlay this replaced.
if (document.body) WamValueHud.ensure();
else document.addEventListener("DOMContentLoaded", () => WamValueHud.ensure());

export default WamValueHud;
