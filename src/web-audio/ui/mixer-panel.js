/**
 * `<wam-mixer>` — Compact multi-track Mixer view with draggable vertical
 * volume faders, horizontal pan bars, mute/solo toggles, a Master fader, and
 * proportional All-Tracks level trim ("bring all instrument levels up/down together").
 */
import { Events } from "../global/events.js";
import { injectMixerCSS } from "./mixer-css.js";
import { PressGuard } from "./press-guard.js";
import { VisibilityGate } from "./visibility-gate.js";
import { startRelativeDrag } from "./drag-control.js";
import "./slider.js";
import { createDragSounds, playUiSound } from "./ui-sounds.js";
import { setIcon } from "./icons.js";

/**
 * Pixels of pointer travel for the full 0..1 range of a mixer fader or pan bar.
 * The tracks are small (~96 px / 60 px), so drags are relative and slower than
 * the pointer: grabbing never jumps the value to the pointer, and Shift is 5× finer still.
 */
export const MIX_DRAG_PIXELS = 300;
import "./level-meter.js";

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
    this._activeDrags = 0;
    this._active = true;
    this._meterRaf = null;
    this._activeMeters = [];
    this._meterPool = new WeakMap();
    this._guard = new PressGuard(this, () => this.requestRender());
    this._onAnyChange = () => this.requestRender();
    // Skip DOM rebuilds + meter drawing while the mixer can't be seen; catch up when shown.
    this._vis = new VisibilityGate(this, () => this.render(), { onChange: () => this._syncMeterLoop() });
  }

  setInstrumentsProvider(fn) {
    this._getInstruments = typeof fn === "function" ? fn : () => [];
    this.requestRender();
  }

  setTransport(transportEl) {
    if (this._transport && this._transport !== transportEl) {
      this._transport._meter?.setPaused?.(false);
    }
    this._transport = transportEl;
    this.requestRender();
  }

  setActive(active) {
    this._active = !!active;
    if (this._active && this.isConnected && this._activeMeters.length === 0) {
      this.render();
    }
    this._syncMeterLoop();
  }

  connectedCallback() {
    injectMixerCSS();
    for (const ev of [Events.CONTROLS_CHANGE, Events.SOLO_CHANGE, Events.INSTRUMENT_FOCUS_CHANGE]) {
      document.addEventListener(ev, this._onAnyChange);
    }
    this._guard.connect();
    this._vis.connect();
    this.render();
  }

  disconnectedCallback() {
    this._vis.disconnect();
    this._stopMeterLoop();
    this._transport?._meter?.setPaused?.(false);
    this._guard.disconnect();
    for (const ev of [Events.CONTROLS_CHANGE, Events.SOLO_CHANGE, Events.INSTRUMENT_FOCUS_CHANGE]) {
      document.removeEventListener(ev, this._onAnyChange);
    }
  }

  get _dragging() {
    return this._activeDrags > 0;
  }

  /** Scale all instrument faders proportionally by `factor` (e.g. `0.9` or `1.1`). */
  scaleAll(factor) {
    scaleTrackVolumes(this._getInstruments(), factor);
    this.render();
  }

  requestRender() {
    if (this._dragging || this._raf != null || this._guard.shouldDefer() || this._vis.defer()) return;
    const raf = globalThis.requestAnimationFrame ?? ((fn) => setTimeout(fn, 16));
    this._raf = raf(() => {
      this._raf = null;
      if (!this._dragging) this.render();
    });
  }

  render() {
    const savedScroll = this.querySelector(".wam-mix-strips")?.scrollLeft ?? 0;
    const controls = this._getInstruments();
    this.replaceChildren();

    // ---- Header + All-Tracks Trim ----
    const head = document.createElement("div");
    head.className = "wam-mix-head";

    const title = document.createElement("span");
    title.className = "wam-mix-title";
    setIcon(title, "sliders-horizontal", `Mixer (${controls.length})`);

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
    const trimSlider = document.createElement("wam-slider");
    trimSlider.className = "wam-mix-trim-range";
    trimSlider.setAttribute("size", "xs");
    trimSlider.setAttribute("param", "trim");
    trimSlider.setAttribute("label", "×");
    trimSlider.setAttribute("min", "0.5");
    trimSlider.setAttribute("max", "1.5");
    trimSlider.setAttribute("step", "0.01");
    trimSlider.setAttribute("default", "1");
    trimSlider.setAttribute("data-no-undo", "");
    trimSlider.value = 1;
    trimSlider.title = "Drag or click to scale all track levels up or down together";
    let baseVols = null;
    trimSlider.addEventListener("pointerdown", () => {
      this._activeDrags++;
      baseVols = controls.map((c) => c?.volume ?? 0.25);
    });
    trimSlider.addEventListener("slider-input", (e) => {
      if (!baseVols) baseVols = controls.map((c) => c?.volume ?? 0.25);
      const ratio = Number(e.detail.value) || 1;
      controls.forEach((c, idx) => {
        if (!c?.setVolume) return;
        const next = Math.max(0, Math.min(1, baseVols[idx] * ratio));
        c.setVolume(Math.round(next * 100) / 100);
      });
      this._syncStripReadouts();
    });
    const finishTrim = () => {
      baseVols = null;
      trimSlider.value = 1;
      this._activeDrags = Math.max(0, this._activeDrags - 1);
      if (this._activeDrags === 0) this.render();
    };
    trimSlider.addEventListener("slider-end", finishTrim);
    trim.appendChild(trimSlider);

    head.append(title, trim);
    this.appendChild(head);

    // ---- Strips row ----
    const row = document.createElement("div");
    row.className = "wam-mix-strips";
    this._stripRefs = [];
    this._activeMeters = [];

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
    this.querySelector(".wam-mix-strips").scrollLeft = savedScroll;
    this._syncMeterLoop();
  }

  _getOrCreateMeter(analyser) {
    if (!analyser) return null;
    let meter = this._meterPool.get(analyser);
    if (!meter) {
      meter = document.createElement("wam-level-meter");
      meter.setSize(8, 82);
      meter.setAnalyser(analyser, { manual: true });
      this._meterPool.set(analyser, meter);
    } else {
      meter.setAnalyser(analyser, { manual: true });
    }
    this._activeMeters.push(meter);
    return meter;
  }

  _isMeterLoopActive() {
    return (
      this.isConnected &&
      this._active &&
      this._vis.visible &&
      !this.closest("[hidden]") &&
      this._activeMeters.length > 0
    );
  }

  _stopMeterLoop() {
    if (this._meterRaf != null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this._meterRaf);
    }
    this._meterRaf = null;
  }

  _syncMeterLoop() {
    const shouldRun = this._isMeterLoopActive();
    const transportAnalyser = this._transport?.meterAnalyser ?? this._transport?._meterAnalyser ?? null;
    const hasMasterMeter = !!transportAnalyser && this._activeMeters.some((m) => m._analyser === transportAnalyser);
    this._transport?._meter?.setPaused?.(shouldRun && hasMasterMeter);

    if (!shouldRun) {
      this._stopMeterLoop();
      return;
    }
    if (this._meterRaf != null || typeof requestAnimationFrame !== "function") return;
    const tick = () => {
      if (!this._isMeterLoopActive()) {
        this._meterRaf = null;
        this._transport?._meter?.setPaused?.(false);
        return;
      }
      for (const meter of this._activeMeters) {
        meter.draw();
      }
      this._meterRaf = requestAnimationFrame(tick);
    };
    this._meterRaf = requestAnimationFrame(tick);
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

    const faderRow = document.createElement("div");
    faderRow.className = "wam-mix-fader-row";
    faderRow.appendChild(trackEl);
    const meterEl = this._getOrCreateMeter(ctrl.meterAnalyser ?? ctrl._meterAnalyser);
    if (meterEl) faderRow.appendChild(meterEl);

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

    this._wireVerticalDrag(
      trackEl,
      (v) => {
        ctrl.setVolume?.(Math.round(v * 100) / 100);
        paintValues();
      },
      () => ctrl.volume ?? 0,
    );

    this._wireHorizontalPan(
      panTrack,
      (p) => {
        ctrl.setPan?.(Math.round(p * 100) / 100);
        paintValues();
      },
      () => ctrl.pan ?? 0,
    );
    panTrack.addEventListener("dblclick", () => {
      ctrl.setPan?.(0);
      paintValues();
      playUiSound("reset");
    });

    const btns = document.createElement("div");
    btns.className = "wam-mix-btns";
    const mBtn = document.createElement("button");
    mBtn.type = "button";
    mBtn.className = "wam-mix-ms";
    mBtn.textContent = "M";
    mBtn.title = ctrl.sceneSilent ? "Out for this scene — click to bring back in" : "Mute";
    mBtn.toggleAttribute("data-muted", !!ctrl.muted);
    mBtn.toggleAttribute("data-scene-silent", !!ctrl.sceneSilent);
    mBtn.addEventListener("click", () => {
      ctrl.toggleMute?.();
      mBtn.toggleAttribute("data-muted", !!ctrl.muted);
      mBtn.toggleAttribute("data-scene-silent", !!ctrl.sceneSilent);
      mBtn.title = ctrl.sceneSilent ? "Out for this scene — click to bring back in" : "Mute";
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
    strip.append(nameEl, subEl, faderRow, valEl, panTrack, btns);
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

    const faderRow = document.createElement("div");
    faderRow.className = "wam-mix-fader-row";
    faderRow.appendChild(trackEl);
    const masterMeterEl = this._getOrCreateMeter(transport.meterAnalyser ?? transport._meterAnalyser);
    if (masterMeterEl) faderRow.appendChild(masterMeterEl);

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

    this._wireVerticalDrag(
      trackEl,
      (v) => {
        transport.setMasterVolume?.(Math.round(v * 100) / 100);
        paint();
      },
      () => transport.masterVolume ?? 1,
    );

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

    strip.append(nameEl, subEl, faderRow, valEl, btns);
    return strip;
  }

  _syncStripReadouts() {
    for (const paint of this._stripRefs ?? []) paint();
  }

  _wireVerticalDrag(el, onVal, getVal = () => 0.5) {
    el.addEventListener("pointerdown", (e) => {
      if (e.button > 0) return;
      const pointerId = e.pointerId;
      const isTouch = e.pointerType === "touch" || e.pointerType === "pen";
      const dragSounds = createDragSounds({ enabled: true, startNorm: getVal(), buckets: 12 });
      const emitVal = (norm, ev) => {
        dragSounds.update(norm);
        onVal(norm, ev);
      };
      const begin = (fromEv) => {
        this._activeDrags++;
        startRelativeDrag(fromEv, {
          axis: "y",
          pixels: MIX_DRAG_PIXELS,
          startValue: getVal(),
          captureEl: el,
          onValue: emitVal,
          onEnd: () => {
            this._activeDrags = Math.max(0, this._activeDrags - 1);
            if (this._activeDrags === 0) this.render();
          },
        });
      };
      if (!isTouch) {
        e.preventDefault();
        begin(e);
        return;
      }

      // Touch waits for directional intent so a horizontal swipe still scrolls the mixer.
      const startX = e.clientX;
      const startY = e.clientY;
      const cleanup = () => {
        window.removeEventListener("pointermove", onIntent);
        window.removeEventListener("pointerup", onCancelOrUp);
        window.removeEventListener("pointercancel", onCancelOrUp);
      };
      const onCancelOrUp = (ev) => {
        if (pointerId != null && ev?.pointerId != null && ev.pointerId !== pointerId) return;
        cleanup();
      };
      const onIntent = (ev) => {
        if (pointerId != null && ev?.pointerId != null && ev.pointerId !== pointerId) return;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (Math.hypot(dx, dy) < 6) return;
        cleanup();
        if (Math.abs(dx) > Math.abs(dy)) return;
        ev.preventDefault?.();
        // Count the travel since touch-down, then drag relative from here.
        emitVal(Math.max(0, Math.min(1, getVal() + (startY - ev.clientY) / MIX_DRAG_PIXELS)), ev);
        begin(ev);
      };
      window.addEventListener("pointermove", onIntent);
      window.addEventListener("pointerup", onCancelOrUp);
      window.addEventListener("pointercancel", onCancelOrUp);
    });
  }

  _wireHorizontalPan(el, onPan, getPan = () => 0) {
    el.addEventListener("pointerdown", (e) => {
      if (e.button > 0) return;
      e.preventDefault();
      this._activeDrags++;
      const dragSounds = createDragSounds({
        enabled: true,
        startNorm: (getPan() + 1) / 2,
        buckets: 12,
        centerNorm: 0.5,
      });
      startRelativeDrag(e, {
        axis: "x",
        pixels: MIX_DRAG_PIXELS,
        startValue: (getPan() + 1) / 2,
        captureEl: el,
        onValue: (norm) => {
          dragSounds.update(norm);
          onPan(norm * 2 - 1);
        },
        onEnd: () => {
          this._activeDrags = Math.max(0, this._activeDrags - 1);
          if (this._activeDrags === 0) this.render();
        },
      });
    });
  }
}

if (!customElements.get("wam-mixer")) {
  customElements.define("wam-mixer", WamMixer);
}
export default WamMixer;
