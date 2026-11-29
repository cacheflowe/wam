/**
 * `<wam-mixer>` — Compact multi-track Mixer view with draggable vertical
 * volume faders, horizontal pan bars, mute/solo toggles, a Master fader, and
 * proportional All-Tracks level trim ("bring all instrument levels up/down together").
 */
import { Events } from "../global/events.js";

let cssInjected = false;
function injectMixerCSS() {
  if (cssInjected || typeof document === "undefined") return;
  cssInjected = true;
  const style = document.createElement("style");
  style.id = "wam-mixer-css";
  style.textContent = /* css */ `
    wam-mixer {
      display: block;
      background: #12131c;
      border: 1px solid #26283a;
      border-radius: 7px;
      padding: 8px 10px;
      color: #d8d8ec;
      font-size: 0.7rem;
      user-select: none;
    }
    .wam-mix-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px 10px;
      margin-bottom: 8px;
      padding-bottom: 6px;
      border-bottom: 1px solid #222436;
    }
    .wam-mix-title {
      font-weight: 700;
      color: #fff;
      letter-spacing: 0.03em;
    }
    .wam-mix-trim {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
    }
    .wam-mix-trim-label {
      font-size: 0.65rem;
      color: #9898b8;
      margin-right: 2px;
    }
    .wam-mix-trim-btn {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      padding: 2px 6px;
      border-radius: 4px;
      border: 1px solid #343852;
      background: #1c1e2e;
      color: #d8d8f0;
      font-size: 0.64rem;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .wam-mix-trim-btn:hover {
      background: #282c42;
      border-color: #5b6390;
      color: #fff;
    }
    input.wam-mix-trim-range {
      width: 78px;
      height: 16px;
      margin: 0 2px;
      padding: 0;
      cursor: ew-resize;
    }
    .wam-mix-strips {
      display: flex;
      gap: 6px;
      overflow-x: auto;
      padding-bottom: 4px;
      align-items: stretch;
    }
    .wam-mix-strip {
      flex: 0 0 64px;
      min-width: 64px;
      background: #171925;
      border: 1px solid #26293d;
      border-top: 3px solid var(--c, #6366f1);
      border-radius: 5px;
      padding: 5px 4px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
    }
    .wam-mix-strip[data-focused] {
      border-color: color-mix(in srgb, var(--c, #6366f1) 55%, #26293d);
      border-top-color: var(--c, #6366f1);
      background: #1c1f30;
    }
    .wam-mix-strip[data-master] {
      margin-left: auto;
      border-top-color: #a5b4fc;
      background: #191b2b;
    }
    .wam-mix-name {
      width: 100%;
      text-align: center;
      font-size: 0.66rem;
      font-weight: 600;
      color: #f1f5f9;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
    }
    .wam-mix-sub {
      width: 100%;
      text-align: center;
      font-size: 0.55rem;
      color: #7c84a3;
      min-height: 0.7rem;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .wam-mix-fader-track {
      width: 18px;
      height: 82px;
      border-radius: 4px;
      background: #0d0e16;
      border: 1px solid #30344d;
      position: relative;
      overflow: hidden;
      cursor: ns-resize;
      touch-action: none;
    }
    .wam-mix-fader-track:hover { border-color: #5d6591; }
    .wam-mix-fader-fill {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      background: var(--c, #6366f1);
      opacity: 0.82;
      pointer-events: none;
    }
    .wam-mix-strip[data-muted] .wam-mix-fader-fill {
      background: #993b44;
      opacity: 0.45;
    }
    .wam-mix-val {
      font-size: 0.6rem;
      color: #a3acc9;
      font-variant-numeric: tabular-nums;
    }
    .wam-mix-pan-track {
      width: 52px;
      height: 10px;
      border-radius: 3px;
      background: #0d0e16;
      border: 1px solid #2d3147;
      position: relative;
      cursor: ew-resize;
      touch-action: none;
    }
    .wam-mix-pan-center {
      position: absolute;
      top: 1px;
      bottom: 1px;
      left: 50%;
      width: 1px;
      background: #3a3f5c;
      pointer-events: none;
    }
    .wam-mix-pan-thumb {
      position: absolute;
      top: 1px;
      bottom: 1px;
      width: 6px;
      margin-left: -3px;
      border-radius: 2px;
      background: var(--c, #6366f1);
      pointer-events: none;
    }
    .wam-mix-btns {
      display: flex;
      gap: 3px;
      width: 100%;
      justify-content: center;
    }
    .wam-mix-ms {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      min-width: 22px;
      height: 17px;
      text-align: center;
      font-size: 0.58rem;
      font-weight: 700;
      border-radius: 3px;
      border: 1px solid #32364f;
      background: #131521;
      color: #8f96b8;
    }
    .wam-mix-ms[data-muted] {
      background: #6b1d26;
      border-color: #d14352;
      color: #fff;
    }
    .wam-mix-ms[data-soloed] {
      background: #856404;
      border-color: #eab308;
      color: #fff;
    }
    .wam-mix-empty {
      padding: 8px 4px;
      color: #7c84a3;
      font-style: italic;
    }
  `;
  document.head.appendChild(style);
}

/** Scale an array of Controls channel volumes proportionally (`0..1` clamped). */
export function scaleTrackVolumes(controlsList, factor) {
  const f = Number(factor);
  if (!Number.isFinite(f) || f <= 0) return;
  for (const ctrl of controlsList) {
    if (!ctrl?.setVolume) continue;
    const cur = ctrl.volume ?? 0.25;
    const next = cur <= 0.001 && f > 1 ? 0.05 * f : cur * f;
    ctrl.setVolume(Math.round(Math.max(0, Math.min(1, next)) * 100) / 100);
  }
}

export class WamMixer extends HTMLElement {
  constructor() {
    super();
    this._getInstruments = () => [];
    this._transport = null;
    this._raf = null;
    this._dragging = false;
    this._onAnyChange = () => this.requestRender();
  }

  setInstrumentsProvider(fn) {
    this._getInstruments = typeof fn === "function" ? fn : () => [];
    this.requestRender();
  }

  setTransport(transportEl) {
    this._transport = transportEl;
    this.requestRender();
  }

  connectedCallback() {
    injectMixerCSS();
    for (const ev of [Events.CONTROLS_CHANGE, Events.SOLO_CHANGE, Events.INSTRUMENT_FOCUS_CHANGE]) {
      document.addEventListener(ev, this._onAnyChange);
    }
    this.render();
  }

  disconnectedCallback() {
    for (const ev of [Events.CONTROLS_CHANGE, Events.SOLO_CHANGE, Events.INSTRUMENT_FOCUS_CHANGE]) {
      document.removeEventListener(ev, this._onAnyChange);
    }
  }

  /** Scale all instrument faders proportionally by `factor` (e.g. `0.9` or `1.1`). */
  scaleAll(factor) {
    scaleTrackVolumes(this._getInstruments(), factor);
    this.render();
  }

  requestRender() {
    if (this._dragging || this._raf != null) return;
    const raf = globalThis.requestAnimationFrame ?? ((fn) => setTimeout(fn, 16));
    this._raf = raf(() => {
      this._raf = null;
      if (!this._dragging) this.render();
    });
  }

  render() {
    const controls = this._getInstruments();
    this.replaceChildren();

    // ---- Header + All-Tracks Trim ----
    const head = document.createElement("div");
    head.className = "wam-mix-head";

    const title = document.createElement("span");
    title.className = "wam-mix-title";
    title.textContent = `🎚 Mixer (${controls.length})`;

    const trim = document.createElement("div");
    trim.className = "wam-mix-trim";
    const trimLbl = document.createElement("span");
    trimLbl.className = "wam-mix-trim-label";
    trimLbl.textContent = "All Tracks:";
    trim.appendChild(trimLbl);

    for (const [label, factor, tip] of [
      ["−15%", 0.85, "Lower all track levels by 15%"],
      ["−5%", 0.95, "Lower all track levels by 5%"],
      ["+5%", 1.05, "Raise all track levels by 5%"],
      ["+15%", 1.15, "Raise all track levels by 15%"],
    ]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wam-mix-trim-btn";
      btn.dataset.trimFactor = String(factor);
      btn.textContent = label;
      btn.title = tip;
      btn.addEventListener("click", () => this.scaleAll(factor));
      trim.appendChild(btn);
    }

    // Spring-loaded proportional trim slider (0.5x..1.5x)
    const trimSlider = document.createElement("input");
    trimSlider.type = "range";
    trimSlider.className = "wam-mix-trim-range";
    trimSlider.min = "0.5";
    trimSlider.max = "1.5";
    trimSlider.step = "0.01";
    trimSlider.value = "1";
    trimSlider.title = "Drag to scale all track levels up or down together";
    let baseVols = null;
    trimSlider.addEventListener("pointerdown", () => {
      this._dragging = true;
      baseVols = controls.map((c) => c?.volume ?? 0.25);
    });
    trimSlider.addEventListener("input", () => {
      if (!baseVols) baseVols = controls.map((c) => c?.volume ?? 0.25);
      const ratio = parseFloat(trimSlider.value) || 1;
      controls.forEach((c, idx) => {
        if (!c?.setVolume) return;
        const next = Math.max(0, Math.min(1, baseVols[idx] * ratio));
        c.setVolume(Math.round(next * 100) / 100);
      });
      this._syncStripReadouts();
    });
    const finishTrim = () => {
      baseVols = null;
      trimSlider.value = "1";
      this._dragging = false;
      this.render();
    };
    trimSlider.addEventListener("change", finishTrim);
    trimSlider.addEventListener("pointerup", finishTrim);
    trim.appendChild(trimSlider);

    head.append(title, trim);
    this.appendChild(head);

    // ---- Strips row ----
    const row = document.createElement("div");
    row.className = "wam-mix-strips";
    this._stripRefs = [];

    if (!controls.length) {
      const empty = document.createElement("div");
      empty.className = "wam-mix-empty";
      empty.textContent = "Add instruments to mix.";
      row.appendChild(empty);
    }

    controls.forEach((ctrl, idx) => {
      row.appendChild(this._buildTrackStrip(ctrl, idx));
    });

    if (this._transport) {
      row.appendChild(this._buildMasterStrip(this._transport));
    }

    this.appendChild(row);
  }

  _buildTrackStrip(ctrl, idx) {
    const strip = document.createElement("div");
    strip.className = "wam-mix-strip";
    strip.dataset.slot = String(idx);
    strip.style.setProperty("--c", ctrl.color || "#6366f1");
    strip.toggleAttribute("data-focused", !!ctrl.focused);
    strip.toggleAttribute("data-muted", !!ctrl.muted);

    const nameEl = document.createElement("div");
    nameEl.className = "wam-mix-name";
    nameEl.textContent = ctrl.trackTitle || `Track ${idx + 1}`;
    nameEl.title = "Click to focus track";
    nameEl.addEventListener("click", () => {
      ctrl.dispatchEvent(new CustomEvent(Events.INSTRUMENT_FOCUS, { bubbles: true, detail: { controls: ctrl } }));
    });

    const subEl = document.createElement("div");
    subEl.className = "wam-mix-sub";
    subEl.textContent = ctrl.trackName ? ctrl.instrumentTitle : "";

    const trackEl = document.createElement("div");
    trackEl.className = "wam-mix-fader-track";
    trackEl.title = `${ctrl.trackTitle} volume — drag up/down`;
    const fillEl = document.createElement("div");
    fillEl.className = "wam-mix-fader-fill";
    trackEl.appendChild(fillEl);

    const valEl = document.createElement("div");
    valEl.className = "wam-mix-val";

    const panTrack = document.createElement("div");
    panTrack.className = "wam-mix-pan-track";
    panTrack.title = "Stereo pan — drag left/right (double-click to center)";
    const panCenter = document.createElement("span");
    panCenter.className = "wam-mix-pan-center";
    const panThumb = document.createElement("span");
    panThumb.className = "wam-mix-pan-thumb";
    panTrack.append(panCenter, panThumb);

    const paintValues = () => {
      const vol = ctrl.volume ?? 0;
      const pan = ctrl.pan ?? 0;
      fillEl.style.height = `${Math.round(vol * 100)}%`;
      valEl.textContent = `${Math.round(vol * 100)}%`;
      panThumb.style.left = `${Math.round(((pan + 1) / 2) * 100)}%`;
      strip.toggleAttribute("data-muted", !!ctrl.muted);
    };
    paintValues();
    this._stripRefs.push(paintValues);

    this._wireVerticalDrag(trackEl, (v) => {
      ctrl.setVolume?.(Math.round(v * 100) / 100);
      paintValues();
    });

    this._wireHorizontalPan(panTrack, (p) => {
      ctrl.setPan?.(Math.round(p * 100) / 100);
      paintValues();
    });
    panTrack.addEventListener("dblclick", () => {
      ctrl.setPan?.(0);
      paintValues();
    });

    const btns = document.createElement("div");
    btns.className = "wam-mix-btns";
    const mBtn = document.createElement("button");
    mBtn.type = "button";
    mBtn.className = "wam-mix-ms";
    mBtn.textContent = "M";
    mBtn.title = "Mute";
    mBtn.toggleAttribute("data-muted", !!ctrl.muted);
    mBtn.addEventListener("click", () => {
      ctrl.toggleMute?.();
      mBtn.toggleAttribute("data-muted", !!ctrl.muted);
      paintValues();
    });

    const sBtn = document.createElement("button");
    sBtn.type = "button";
    sBtn.className = "wam-mix-ms";
    sBtn.textContent = "S";
    sBtn.title = "Solo";
    sBtn.toggleAttribute("data-soloed", !!ctrl.soloed);
    sBtn.addEventListener("click", () => {
      ctrl.toggleSolo?.();
      this.render();
    });

    btns.append(mBtn, sBtn);
    strip.append(nameEl, subEl, trackEl, valEl, panTrack, btns);
    return strip;
  }

  _buildMasterStrip(transport) {
    const strip = document.createElement("div");
    strip.className = "wam-mix-strip";
    strip.setAttribute("data-master", "");
    strip.style.setProperty("--c", "#a5b4fc");

    const nameEl = document.createElement("div");
    nameEl.className = "wam-mix-name";
    nameEl.textContent = "Master";

    const subEl = document.createElement("div");
    subEl.className = "wam-mix-sub";
    subEl.textContent = "Bus";

    const trackEl = document.createElement("div");
    trackEl.className = "wam-mix-fader-track";
    trackEl.title = "Master volume — drag up/down";
    const fillEl = document.createElement("div");
    fillEl.className = "wam-mix-fader-fill";
    trackEl.appendChild(fillEl);

    const valEl = document.createElement("div");
    valEl.className = "wam-mix-val";

    const paint = () => {
      const v = transport.masterVolume ?? 1;
      const muted = !!transport._muteHandle?.isMuted?.();
      fillEl.style.height = `${Math.round(v * 100)}%`;
      valEl.textContent = `${Math.round(v * 100)}%`;
      strip.toggleAttribute("data-muted", muted);
    };
    paint();

    this._wireVerticalDrag(trackEl, (v) => {
      transport.setMasterVolume?.(Math.round(v * 100) / 100);
      paint();
    });

    const btns = document.createElement("div");
    btns.className = "wam-mix-btns";
    const mBtn = document.createElement("button");
    mBtn.type = "button";
    mBtn.className = "wam-mix-ms";
    mBtn.textContent = "M";
    mBtn.title = "Mute Master";
    mBtn.toggleAttribute("data-muted", !!transport._muteHandle?.isMuted?.());
    mBtn.addEventListener("click", () => {
      transport._muteHandle?.toggleMuted?.();
      mBtn.toggleAttribute("data-muted", !!transport._muteHandle?.isMuted?.());
      paint();
    });
    btns.appendChild(mBtn);

    strip.append(nameEl, subEl, trackEl, valEl, btns);
    return strip;
  }

  _syncStripReadouts() {
    for (const paint of this._stripRefs ?? []) paint();
  }

  _wireVerticalDrag(el, onVal) {
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this._dragging = true;
      const rect = el.getBoundingClientRect();
      const apply = (clientY) => {
        const h = Math.max(1, rect.height);
        onVal(Math.max(0, Math.min(1, 1 - (clientY - rect.top) / h)));
      };
      apply(e.clientY);
      const onMove = (ev) => apply(ev.clientY);
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        this._dragging = false;
        this.render();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
  }

  _wireHorizontalPan(el, onPan) {
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this._dragging = true;
      const rect = el.getBoundingClientRect();
      const apply = (clientX) => {
        const w = Math.max(1, rect.width);
        const norm = Math.max(0, Math.min(1, (clientX - rect.left) / w));
        onPan(norm * 2 - 1);
      };
      apply(e.clientX);
      const onMove = (ev) => apply(ev.clientX);
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        this._dragging = false;
        this.render();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
  }
}

if (!customElements.get("wam-mixer")) {
  customElements.define("wam-mixer", WamMixer);
}
export default WamMixer;
