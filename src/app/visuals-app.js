/**
 * Lazy Web Component shell for `#visuals-app`.
 * Keeps the main `wam` bundle 100% free of React / Three.js unless `#visuals-app` is visited.
 */
class VisualsAppElement extends HTMLElement {
  constructor() {
    super();
    this._unmount = null;
    this._mountToken = 0;
  }

  async connectedCallback() {
    this.style.cssText = "display:block;width:100vw;height:100vh;background:#050508;overflow:hidden;";
    const token = ++this._mountToken;
    const { mountVisualsApp } = await import("../visuals/mount.jsx");
    if (token !== this._mountToken || !this.isConnected) return;
    this._unmount = mountVisualsApp(this);
  }

  disconnectedCallback() {
    this._mountToken += 1;
    this._unmount?.();
    this._unmount = null;
  }
}

if (!customElements.get("visuals-app")) {
  customElements.define("visuals-app", VisualsAppElement);
}
