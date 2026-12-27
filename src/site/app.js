// Must run before any app creates an AudioContext: counts this page's contexts
// and announces them to other wam tabs (health monitor, global/perf-monitor.js).
import { installPageAudioTracker } from "../web-audio/global/perf-monitor.js";
installPageAudioTracker();
import PicoTheme from "./pico-theme.js";
import { syncManager } from "./sync-manager.js";
import { initTheme } from "../web-audio/ui/theme-css.js";
import { installButtonSounds } from "../web-audio/ui/ui-sounds.js";
import { installTouchButtonBlur } from "../web-audio/ui/touch-focus.js";

// Global shared-state store (window._store), created before any app/component
// mounts. Visual routes run their own Observer-only VisualSyncAdapter, so keep
// SyncManager local-only on those routes to avoid opening a duplicate Host store.
const initialRoute = document.location.hash.replace("%26", "&").substring(1).split("&")[0];
const isVisualRoute = initialRoute === "visuals-app" || initialRoute === "hud-visuals" || initialRoute === "hud-visuals-app";
syncManager.init(location.search, { localOnly: isVisualRoute });
window._syncManager = syncManager; // console access: _syncManager.settings, .status, .update({...})

// import apps
import "../app/playground.js";
import "../app/preset-lab.js";
import "../app/ui-library.js";
import "../app/generative-music.js";
import "../app/generative-music-plants.js";
import "../app/generative-ambient.js";
import "../app/launch-control-xl.js";
import "../app/visuals-app.js";
import "../app/hud-visuals.js";

class CustomApp extends HTMLElement {
  connectedCallback() {
    this.init();
    // _store.addListener(this);
  }

  storeUpdated(key, value) {
    // console.log(key, value);
  }

  init() {
    initTheme();
    installButtonSounds();
    installTouchButtonBlur();
    this.initServiceWorker();
    this.initHash();
    document.addEventListener("touchstart", function () {}, false); // enable pseudo styles for mobile
  }

  initServiceWorker() {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js");
    }
  }

  initHash() {
    // The Vocoder page moved into the Preset Lab: send its old links there.
    if (/^#vocoder-app\b/.test(document.location.hash)) history.replaceState(null, "", "#preset-lab&inst=vocoder");
    const hash = document.location.hash.replace("%26", "&");
    const parts = hash.substring(1).split("&");
    // Legacy playground share links were "#s=<state>" (no route) — send them to the playground.
    const rawId = parts[0].startsWith("s=") ? "playground-app" : parts[0];
    const demoId = rawId === "hud-visuals" ? "hud-visuals-app" : rawId;
    const isBare = parts.includes("bare");
    if (demoId) {
      if (isVisualRoute) document.querySelector("wam-value-hud")?.remove();
      document.body.appendChild(document.createElement(demoId));
    } else {
      this.loadIntroMarkup();
      this.applyTheme();
    }

    window.addEventListener("hashchange", () => location.reload());
  }

  applyTheme() {
    // Apply custom Pico theme with extra named color groups
    PicoTheme.apply(
      {
        primary: "#6366f1", // indigo
        secondary: "#475569", // slate
        contrast: "#0f172a", // near-black
        extras: {
          warm: "#f59e0b", // amber — for special buttons
          cool: "#06b6d4", // cyan — for input fields
          earth: "#65a30d", // lime — for compound/monitoring
        },
      },
      this,
    );
  }

  loadIntroMarkup() {
    let markup = /* html */ `
      <main class="container">
        <section>
          <header><h1>wam</h1></header>
          <div>
            <a href="#playground-app" role="button">Instrument Playground</a><br /><br />
            <a href="#visuals-app" role="button">3D Visuals (R3F Stage)</a><br /><br />
            <a href="#hud-visuals-app" role="button">Data HUD Visuals (HTML)</a><br /><br />
            <a href="#preset-lab" role="button">Preset Lab (Sound Curator)</a><br /><br />
            <a href="#ui-library" role="button">UI Component Library</a><br /><br />
            <a href="#generative-music" role="button">Generative Music</a><br /><br />
            <a href="#generative-music-plants" role="button">Plantasia</a><br /><br />
            <a href="#generative-ambient" role="button">Generative Ambient</a><br /><br />
            <a href="#preset-lab&inst=vocoder" role="button">Vocoder (in the Preset Lab)</a><br /><br />
            <a href="#launch-control-xl-app" role="button">Launch Control XL Tester</a>
          </div>
        </section>
      </main>
      <footer class="container">
        <small>Built by Cacheflowe</small>
      </footer>
    `;
    this.innerHTML = markup;
  }
}

customElements.define("custom-app", CustomApp);
