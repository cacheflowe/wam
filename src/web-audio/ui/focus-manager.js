/**
 * Tracks which instrument panel is "focused" for hardware control.
 *
 * Instrument panels dispatch `wam-instrument-focus` (on pointerdown). This
 * manager keeps a single focused panel, marks it with a `.wam-focused` outline,
 * and re-broadcasts `wam-instrument-focus-change` so features like the
 * sequencer-button mapping know which instrument the hardware should drive.
 *
 * Generic UI concern — no MIDI knowledge here.
 */
import { Events } from "../global/events.js";
let _cssInjected = false;

function injectFocusCSS() {
  if (_cssInjected || typeof document === "undefined") return;
  _cssInjected = true;
  const style = document.createElement("style");
  style.textContent = `
    .wam-panel.wam-focused {
      outline: 2px solid var(--slider-accent, #6f6);
      outline-offset: 3px;
      border-radius: 8px;
    }
  `;
  document.head.appendChild(style);
}

export class FocusManager {
  constructor(target = document) {
    this._target = target;
    this._focused = null;
    this._started = false;
    this._onFocus = (e) => {
      const { controls, ...extra } = e.detail ?? {};
      this.focus(controls ?? null, extra);
    };
  }

  start() {
    if (this._started) return;
    this._started = true;
    injectFocusCSS();
    this._target.addEventListener(Events.INSTRUMENT_FOCUS, this._onFocus);
  }

  stop() {
    this._target.removeEventListener(Events.INSTRUMENT_FOCUS, this._onFocus);
    this._started = false;
  }

  get focused() {
    return this._focused;
  }

  /**
   * @param {HTMLElement|null} controls
   * @param {object} [extra]  Extra fields forwarded verbatim on the rebroadcast
   *   event's detail (e.g. { keepCollapsed: true } for newly-added instruments).
   */
  focus(controls, extra = {}) {
    // Re-focusing the focused panel still re-broadcasts a full focus (it may be
    // collapsed, e.g. after a Launchpad focus), so a click always fully activates it.
    if (controls === this._focused && (extra.preserveLayout || extra.keepCollapsed || !controls)) return;
    this._focused?.classList.remove("wam-focused");
    this._focused = controls || null;
    this._focused?.classList.add("wam-focused");
    this._target.dispatchEvent(
      new CustomEvent(Events.INSTRUMENT_FOCUS_CHANGE, { detail: { controls: this._focused, ...extra } }),
    );
  }
}

/** Shared singleton; call start() once (e.g. from the playground). */
export const focusManager = new FocusManager();
