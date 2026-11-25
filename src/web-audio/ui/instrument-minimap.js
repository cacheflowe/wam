/**
 * <wam-instrument-minimap> — a vertical map of the instrument list that fills the
 * viewport height (entries share it equally; scrolls only past ~22px each), meant
 * to sit (sticky) to the right of the instrument panels.
 *
 *   ▌● acid        ← focused (highlighted)
 *   ▌  kick    ┐
 *   ▌● hat     │   ← bracket = panels currently on screen
 *   ▌  pad     ┘
 *   ▌  fm   M
 *
 * Each entry: track color, name, an activity dot that blinks when the
 * instrument plays, M / S badges for mute / solo. Click to jump: focuses the
 * instrument (the playground expands + scrolls to it); clicking the
 * already-focused one just scrolls back to it.
 *
 * Usage:
 *   el.items = () => [{ ctrl, row }]   // panel + its row element, in list order
 *   el.refresh()                       // after adding / removing / reordering
 */

const CSS = /* css */ `
  /* Fills the viewport height; entries share it equally (each a full-width
     colored block), scrolling only when they'd get shorter than min-height. */
  wam-instrument-minimap {
    display: flex; flex-direction: column; position: sticky; top: 12px; align-self: flex-start; flex: none;
    width: 120px; height: calc(100vh - 24px); height: calc(100dvh - 24px);
    font-size: 0.7rem; line-height: 1.2; color: #c8c8e0;
  }
  @media (max-width: 900px) { wam-instrument-minimap { display: none; } }
  .wam-mm-title { flex: none; opacity: .55; text-transform: uppercase; letter-spacing: .05em; font-size: .62rem; margin: 0 0 4px 6px; }
  .wam-mm-list { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 2px; overflow-y: auto; }
  .wam-mm-item {
    all: unset; box-sizing: border-box; width: 100%; cursor: pointer;
    flex: 1 1 0; min-height: 22px;
    display: flex; align-items: center; gap: 5px; padding: 3px 6px 3px 6px;
    border-left: 4px solid var(--c); border-radius: 0 4px 4px 0; position: relative;
    background: color-mix(in srgb, var(--c) 7%, transparent);
  }
  .wam-mm-item:hover { background: color-mix(in srgb, var(--c) 16%, transparent); }
  /* On screen: just a bar on the right edge (background tints are for hover / focus only). */
  .wam-mm-item[data-in-view]::after {
    content: ""; position: absolute; right: 0; top: 3px; bottom: 3px; width: 2px; border-radius: 1px; background: #8a8aa8;
  }
  .wam-mm-item[data-focused] { background: color-mix(in srgb, var(--c) 22%, transparent); color: #fff; font-weight: 600; }
  .wam-mm-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: #2a2a38; transition: background 120ms; }
  .wam-mm-item[data-hit] .wam-mm-dot { background: var(--c); transition: none; }
  .wam-mm-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wam-mm-item[data-muted] .wam-mm-name { opacity: .45; text-decoration: line-through; }
  .wam-mm-badge { flex: none; font-size: .58rem; padding: 0 3px; border-radius: 2px; }
  .wam-mm-badge[data-kind="m"] { background: #a22; color: #fff; }
  .wam-mm-badge[data-kind="s"] { background: #c90; color: #111; }
`;

let cssInjected = false;
const HIT_MS = 90;
/** A row counts as "on screen" once this many px of it (or half of a shorter row) are visible. */
const MIN_VISIBLE_PX = 48;

/**
 * Is a row meaningfully visible in the viewport? Pure (takes rects) for testing.
 * @param {{ top: number, bottom: number, height: number }} rect
 * @param {number} viewportHeight
 */
export function rowInView(rect, viewportHeight) {
  if (!rect || rect.height <= 0) return false;
  const visible = Math.min(rect.bottom, viewportHeight) - Math.max(rect.top, 0);
  return visible >= Math.min(MIN_VISIBLE_PX, rect.height / 2);
}

export class WamInstrumentMinimap extends HTMLElement {
  constructor() {
    super();
    this.items = () => [];
    this._entries = []; // [{ ctrl, row, el, badge }]
    this._hitTimers = new Map();
    this._ro = null;
    this._viewFrame = 0;
    this._onChange = () => this.requestRefresh();
    this._onTrigger = (e) => this._hit(e.target);
    // "On screen" is recomputed from row positions (not accumulated observer
    // state), so it always matches what's visible after any scroll / resize /
    // panel collapse.
    this._onViewChange = () => this._scheduleViewUpdate();
  }

  connectedCallback() {
    if (!cssInjected) {
      const style = document.createElement("style");
      style.textContent = CSS;
      document.head.appendChild(style);
      cssInjected = true;
    }
    if (!this._built) {
      this._built = true;
      this.innerHTML = `<div class="wam-mm-title">Instruments</div><div class="wam-mm-list"></div>`;
      this._listEl = this.querySelector(".wam-mm-list");
      this.addEventListener("click", (e) => this._handleClick(e));
    }
    for (const ev of ["wam-instrument-focus-change", "controls-change", "solo-change"]) document.addEventListener(ev, this._onChange);
    document.addEventListener("wam-trigger", this._onTrigger);
    // Capture: catches scrolling of the page and of any inner scroll container.
    document.addEventListener("scroll", this._onViewChange, { capture: true, passive: true });
    window.addEventListener("resize", this._onViewChange);
    // Rows change height when panels collapse / expand without any scroll.
    this._ro = typeof ResizeObserver === "function" ? new ResizeObserver(this._onViewChange) : null;
    for (const e of this._entries) if (e.row) this._ro?.observe(e.row);
    this.refresh();
  }

  disconnectedCallback() {
    for (const ev of ["wam-instrument-focus-change", "controls-change", "solo-change"]) document.removeEventListener(ev, this._onChange);
    document.removeEventListener("wam-trigger", this._onTrigger);
    document.removeEventListener("scroll", this._onViewChange, { capture: true });
    window.removeEventListener("resize", this._onViewChange);
    this._ro?.disconnect();
    this._ro = null;
    cancelAnimationFrame(this._viewFrame);
    this._viewFrame = 0;
  }

  requestRefresh() {
    if (this._pending) return;
    this._pending = true;
    queueMicrotask(() => {
      this._pending = false;
      this.refresh();
    });
  }

  /** Re-read the item list (rebuilds if it changed) and update highlights. */
  refresh() {
    if (!this._built) return;
    const items = (this.items?.() ?? []).filter((it) => it?.ctrl);
    const same = items.length === this._entries.length && items.every((it, i) => it.ctrl === this._entries[i].ctrl && it.row === this._entries[i].row);
    if (!same) this._rebuild(items);
    for (const e of this._entries) {
      e.el.toggleAttribute("data-focused", !!e.ctrl.focused);
      e.el.toggleAttribute("data-muted", !!e.ctrl.muted);
      const kind = e.ctrl.soloed ? "s" : e.ctrl.muted ? "m" : null;
      e.badge.hidden = !kind;
      if (kind) {
        e.badge.dataset.kind = kind;
        e.badge.textContent = kind.toUpperCase();
      }
    }
    // Keep the focused entry visible inside the map itself.
    const focused = this._entries.find((e) => e.ctrl.focused);
    if (focused && focused !== this._lastFocused) focused.el.scrollIntoView?.({ block: "nearest" });
    this._lastFocused = focused;
    this.updateInView();
  }

  _scheduleViewUpdate() {
    if (this._viewFrame) return;
    this._viewFrame = requestAnimationFrame(() => {
      this._viewFrame = 0;
      this.updateInView();
    });
  }

  /** Mark the entries whose panels are currently on screen (the bar on their right edge). */
  updateInView() {
    const vh = window.innerHeight || document.documentElement.clientHeight || 0;
    for (const e of this._entries) {
      const on = !!e.row?.isConnected && rowInView(e.row.getBoundingClientRect(), vh);
      e.el.toggleAttribute("data-in-view", on);
    }
  }

  _rebuild(items) {
    this._ro?.disconnect();
    this._listEl.innerHTML = "";
    this._entries = items.map(({ ctrl, row }, i) => {
      const el = document.createElement("button");
      el.className = "wam-mm-item";
      el.dataset.index = i;
      el.style.setProperty("--c", ctrl.color ?? "#0f0");
      const name = ctrl.trackTitle ?? `Instrument ${i + 1}`;
      el.title = `Jump to ${name}`;
      el.innerHTML = `<i class="wam-mm-dot"></i><span class="wam-mm-name"></span><span class="wam-mm-badge" hidden></span>`;
      el.querySelector(".wam-mm-name").textContent = name;
      this._listEl.appendChild(el);
      if (row) this._ro?.observe(row);
      return { ctrl, row, el, badge: el.querySelector(".wam-mm-badge") };
    });
  }

  _handleClick(e) {
    const el = e.target.closest(".wam-mm-item");
    if (!el) return;
    const entry = this._entries[Number(el.dataset.index)];
    if (!entry) return;
    if (entry.ctrl.focused) {
      entry.row?.scrollIntoView?.({ block: "start", behavior: "smooth" });
      return;
    }
    entry.ctrl.dispatchEvent(new CustomEvent("wam-instrument-focus", { bubbles: true, detail: { controls: entry.ctrl } }));
  }

  _hit(ctrl) {
    const entry = this._entries.find((e) => e.ctrl === ctrl);
    if (!entry) return;
    entry.el.setAttribute("data-hit", "");
    clearTimeout(this._hitTimers.get(entry));
    this._hitTimers.set(
      entry,
      setTimeout(() => entry.el.removeAttribute("data-hit"), HIT_MS),
    );
  }
}

customElements.define("wam-instrument-minimap", WamInstrumentMinimap);
