/**
 * PressGuard — keeps a view from rebuilding its DOM while a finger / mouse button is down inside it.
 *
 * Views like <wam-mixer> and <wam-tracker> re-render on every playhead / change event. If that replaces the
 * button under a finger between pointerdown and pointerup, the browser never fires `click` — on a phone that
 * reads as "I have to tap several times". `shouldDefer()` says "hold off"; `onRelease` re-runs the deferred
 * render once the pointer is up (after the click has been delivered).
 */
const STUCK_MS = 1500; // safety: never defer forever if a pointerup is somehow lost

export class PressGuard {
  constructor(host, onRelease) {
    this._host = host;
    this._onRelease = onRelease;
    this._pointers = new Set();
    this.pending = false;
    this._timer = null;
    this._down = (e) => {
      this._pointers.add(e?.pointerId ?? "mouse");
      clearTimeout(this._timer);
      this._timer = setTimeout(() => this._releaseAll(), STUCK_MS);
    };
    this._up = (e) => this._release(e);
  }

  get pressed() {
    return this._pointers.size > 0;
  }

  set pressed(v) {
    if (!v) this._pointers.clear();
    else this._pointers.add("mouse");
  }

  connect() {
    this._host.addEventListener("pointerdown", this._down, true);
    window.addEventListener("pointerup", this._up, true);
    window.addEventListener("pointercancel", this._up, true);
  }

  disconnect() {
    this._host.removeEventListener("pointerdown", this._down, true);
    window.removeEventListener("pointerup", this._up, true);
    window.removeEventListener("pointercancel", this._up, true);
    clearTimeout(this._timer);
    this._pointers.clear();
    this.pending = false;
  }

  /** True while any pointer is pressed (remembers that a render was wanted). */
  shouldDefer() {
    if (this._pointers.size === 0) return false;
    this.pending = true;
    return true;
  }

  _release(e) {
    if (this._pointers.size === 0) return;
    const id = e?.pointerId ?? "mouse";
    if (!this._pointers.delete(id)) return;
    if (this._pointers.size > 0) return;
    this._finishRelease();
  }

  _releaseAll() {
    if (this._pointers.size === 0) return;
    this._pointers.clear();
    this._finishRelease();
  }

  _finishRelease() {
    clearTimeout(this._timer);
    if (this.pending) {
      this.pending = false;
      this._onRelease();
    }
  }
}
