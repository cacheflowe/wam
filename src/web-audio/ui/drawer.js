/**
 * <wam-drawer> — a single shared slide-out panel for app tools.
 *
 * One drawer hosts many tool panels; only one is open at a time. Every tool
 * launches, appears, and hides the same way: slide-in from the right, dim
 * backdrop, and dismiss via the close button, the backdrop, or Escape.
 *
 * Panels are registered once and kept mounted (toggled with `hidden`), so a
 * tool's state survives open/close without re-running connect/disconnect.
 *
 * Usage:
 *   const drawer = document.createElement("wam-drawer");
 *   document.body.appendChild(drawer);
 *   drawer.addPanel("songs", libraryEl, "Songs");
 *   drawer.toggle("songs");          // open (or close if already showing songs)
 *
 * Events (bubbling): `drawer-toggle` { id, open } whenever the open panel changes
 * — launcher buttons listen to reflect active state.
 */
import { injectThemeCSS } from "./theme-css.js";
import { setIcon } from "./icons.js";

let _cssInjected = false;

function injectDrawerCSS() {
  injectThemeCSS();
  if (_cssInjected || typeof document === "undefined") return;
  _cssInjected = true;
  const style = document.createElement("style");
  style.textContent = /*css*/ `
    wam-drawer {
      position: fixed; inset: 0; z-index: 1000;
      pointer-events: none;
    }
    wam-drawer .wam-drawer-backdrop {
      position: absolute; inset: 0;
      background: rgba(0, 0, 0, 0.5);
      opacity: 0; transition: opacity 0.2s ease;
      pointer-events: none;
    }
    wam-drawer[data-open] { pointer-events: auto; }
    wam-drawer[data-open] .wam-drawer-backdrop { opacity: 1; pointer-events: auto; }
    wam-drawer .wam-drawer-panel {
      position: absolute; top: 0; right: 0; height: 100%;
      width: min(460px, 92vw);
      background: var(--wam-bg-surface, #12121c); border-left: 1px solid var(--wam-border-panel, #2a2a3a);
      transform: translateX(100%); transition: transform 0.22s ease;
      display: flex; flex-direction: column;
    }
    wam-drawer[data-open] .wam-drawer-panel { transform: translateX(0); }
    wam-drawer .wam-drawer-header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 0.75rem 1rem; border-bottom: 1px solid var(--wam-border-divider, #2a2a3a); flex: 0 0 auto;
    }
    wam-drawer .wam-drawer-title {
      font: 600 0.95rem/1 system-ui, sans-serif; color: var(--wam-text-primary, #cfcff0); margin: 0;
    }
    wam-drawer .wam-drawer-close {
      background: none; border: none; color: var(--wam-text-secondary, #9a9ac0); cursor: pointer;
      font-size: 1.3rem; line-height: 1; padding: 0 0.3rem;
    }
    wam-drawer .wam-drawer-close:hover { color: #fff; }
    wam-drawer .wam-drawer-tabs { display: none; }
    wam-drawer[tabs] .wam-drawer-tabs {
      display: flex; flex-wrap: wrap; gap: 4px;
      padding: 0.45rem 0.75rem; border-bottom: 1px solid var(--wam-border-divider, #222236);
      background: var(--wam-bg-well, #10101a); flex: 0 0 auto;
    }
    wam-drawer .wam-drawer-tab-btn {
      background: var(--wam-bg-elevated, #1a1a2e); border: 1px solid var(--wam-border-ctrl, #3a3a5a); color: var(--wam-text-primary, #cfcff0);
      padding: 0.25rem 0.55rem; border-radius: 4px; cursor: pointer;
      font-size: 0.72rem; line-height: 1.2; margin: 0; width: auto;
    }
    wam-drawer .wam-drawer-tab-btn[data-active] {
      background: var(--wam-ui-accent-bg, #2a2060); border-color: var(--wam-ui-accent-border, #9b8dff); color: #fff; font-weight: 600;
    }
    wam-drawer .wam-drawer-body {
      flex: 1 1 auto; overflow: auto; scrollbar-gutter: stable; padding: 1rem;
    }
    wam-drawer[inline]:not([data-open]) { display: none; }
    wam-drawer[inline][data-open] {
      position: static; inset: auto; z-index: auto; display: block; margin-top: 6px;
    }
    wam-drawer[inline] .wam-drawer-backdrop { display: none; }
    wam-drawer[inline] .wam-drawer-panel {
      position: static; width: 100%; height: auto; max-height: 55vh;
      transform: none; border: 1px solid var(--wam-border-panel, #30304d); border-radius: 8px;
      box-shadow: var(--wam-shadow-panel, 0 4px 16px rgba(0, 0, 0, 0.35));
    }
    wam-drawer[inline][data-fit] .wam-drawer-panel { max-height: none; }
    wam-drawer[inline][data-fit] .wam-drawer-body { overflow: visible; }
    wam-drawer[inline] .wam-drawer-header { padding: 0.45rem 0.7rem; }
    wam-drawer[inline] .wam-drawer-body { padding: 0.7rem; }
    @media (prefers-reduced-motion: reduce) {
      wam-drawer .wam-drawer-panel, wam-drawer .wam-drawer-backdrop { transition: none; }
    }
  `;
  document.head.appendChild(style);
}

export default class WamDrawer extends HTMLElement {
  connectedCallback() {
    injectDrawerCSS();
    if (!this._titles) this._titles = new Map();
    if (!this._tabs) this._tabs = new Map();
    if (this._openId === undefined) this._openId = null;
    if (!this._onKey) {
      this._onKey = (e) => {
        if (e.key === "Escape" && this.hasAttribute("data-open")) this.close();
      };
    }
    document.addEventListener("keydown", this._onKey);
    if (this._built) return;
    this._built = true;

    this.innerHTML = `
      <div class="wam-drawer-backdrop"></div>
      <aside class="wam-drawer-panel" role="dialog" aria-modal="true">
        <div class="wam-drawer-header">
          <h2 class="wam-drawer-title"></h2>
          <button class="wam-drawer-close" aria-label="Close">×</button>
        </div>
        <div class="wam-drawer-tabs"></div>
        <div class="wam-drawer-body"></div>
      </aside>
    `;
    this._titleEl = this.querySelector(".wam-drawer-title");
    this._tabsEl = this.querySelector(".wam-drawer-tabs");
    this._body = this.querySelector(".wam-drawer-body");
    this.querySelector(".wam-drawer-backdrop").addEventListener("click", () => this.close());
    this.querySelector(".wam-drawer-close").addEventListener("click", () => this.close());
  }

  disconnectedCallback() {
    if (this._onKey) document.removeEventListener("keydown", this._onKey);
  }

  /**
   * Register a tool panel. Kept mounted; shown/hidden on open/close.
   * `fit: true` — when inline (side column), the panel takes its natural height
   * instead of a 55vh scroll box; use it for panels that scroll their own lists,
   * so there's never a scrollbar inside a scrollbar.
   * `tab: false` — no tab button: the panel opens only from code (e.g. the media editor).
   */
  addPanel(id, element, title, { tabLabel = null, tabIcon = null, fit = false, tab = true } = {}) {
    this._titles.set(id, title ?? id);
    this._fit ??= new Set();
    if (fit) this._fit.add(id);
    element.dataset.drawerPanel = id;
    element.hidden = true;
    this._body.appendChild(element);
    if (this._tabsEl && tab) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wam-drawer-tab-btn";
      btn.dataset.drawerTab = id;
      if (tabIcon) setIcon(btn, tabIcon, tabLabel ?? title ?? id);
      else btn.textContent = tabLabel ?? title ?? id;
      btn.addEventListener("click", () => this.open(id));
      this._tabsEl.appendChild(btn);
      this._tabs.set(id, btn);
    }
    return this;
  }

  /** Change a panel's title (shown while it's open). */
  setTitle(id, title) {
    if (!this._titles.has(id)) return;
    this._titles.set(id, title);
    if (this._openId === id) this._titleEl.textContent = title;
  }

  get openId() {
    return this.hasAttribute("data-open") ? this._openId : null;
  }

  open(id) {
    if (!this._titles.has(id)) return;
    this._openId = id;
    for (const panel of this._body.children) {
      panel.hidden = panel.dataset.drawerPanel !== id;
    }
    for (const [tabId, btn] of this._tabs) {
      btn.toggleAttribute("data-active", tabId === id);
    }
    this._titleEl.textContent = this._titles.get(id);
    this.toggleAttribute("data-fit", !!this._fit?.has(id));
    this.setAttribute("data-open", "");
    this._emit(id, true);
  }

  close() {
    if (!this.hasAttribute("data-open")) return;
    const wasOpen = this._openId;
    this.removeAttribute("data-open");
    this._openId = null;
    for (const btn of this._tabs.values()) {
      btn.removeAttribute("data-active");
    }
    this._emit(wasOpen, false);
  }

  /** Open `id`, or close if it's already the open panel. */
  toggle(id) {
    if (this.openId === id) this.close();
    else this.open(id);
  }

  _emit(id, open) {
    this.dispatchEvent(new CustomEvent("drawer-toggle", { bubbles: true, detail: { id, open } }));
  }
}

customElements.define("wam-drawer", WamDrawer);
