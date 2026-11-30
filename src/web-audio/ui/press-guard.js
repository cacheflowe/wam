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
    this.pressed = false;
    this.pending = false;
    this._timer = null;
    this._down = () => {
      this.pressed = true;
      clearTimeout(this._timer);
      this._timer = setTimeout(() => this._release(), STUCK_MS);
    };
    this._up = () => this._release();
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
    this.pressed = false;
    this.pending = false;
  }

  /** True while pressed (remembers that a render was wanted). */
  shouldDefer() {
    if (!this.pressed) return false;
    this.pending = true;
    return true;
  }

  _release() {
    clearTimeout(this._timer);
    if (!this.pressed) return;
    this.pressed = false;
    if (this.pending) {
      this.pending = false;
      this._onRelease();
    }
  }
}
