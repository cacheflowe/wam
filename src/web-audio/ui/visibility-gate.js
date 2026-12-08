/**
 * VisibilityGate — lets a view skip work while it can't be seen, and catch up
 * when it can.
 *
 * Views like <wam-mixer> and <wam-tracker> stay connected while hidden (a
 * closed dock, a [hidden] slot, scrolled off screen) and still hear every
 * controls-change / step-active event. Rebuilding their DOM then is wasted
 * main-thread time. The gate watches the host with an IntersectionObserver
 * (display:none and off-screen both read as not intersecting):
 *
 *   this._vis = new VisibilityGate(this, () => this.render()); // onShow runs only if work was deferred
 *   connectedCallback()    { this._vis.connect(); }
 *   disconnectedCallback() { this._vis.disconnect(); }
 *   requestRender()        { if (this._vis.defer()) return; … }
 *
 * Without IntersectionObserver (tests / old browsers) the view counts as always visible.
 */
export class VisibilityGate {
  constructor(host, onShow, { onChange } = {}) {
    this._host = host;
    this._onShow = onShow;
    this._onChange = onChange;
    this.visible = true;
    this.pending = false;
    this._io = null;
  }

  connect() {
    if (this._io || typeof IntersectionObserver !== "function") return;
    this._io = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      const was = this.visible;
      this.visible = !!entry?.isIntersecting;
      if (this.visible === was) return;
      this._onChange?.(this.visible);
      if (this.visible && this.pending) {
        this.pending = false;
        this._onShow?.();
      }
    });
    this._io.observe(this._host);
  }

  disconnect() {
    this._io?.disconnect();
    this._io = null;
    this.visible = true;
  }

  /** True when hidden: the caller should skip its work (remembered for onShow). */
  defer() {
    if (this.visible) return false;
    this.pending = true;
    return true;
  }
}
