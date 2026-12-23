/**
 * Track LFOs on every Controls panel: the MOD part (header toggle + section of
 * LFO cards), the targets a track offers, ASSIGN by clicking a knob, and the
 * modulation indicator on target knobs. The engine is headless:
 * global/track-lfo.js. Plan: docs/exec-plans/active/track-lfos.md.
 *
 * Phase 1 targets are smooth params only: channel Vol / Pan and the FX params in
 * FX_LOCK_PARAMS (the ones FxChain.scheduleParam can move while sound plays).
 * Playback calls `this._mods.tick(...)` every 1/16 step; resetSequencer (transport
 * play / stop) releases the targets back to their knobs.
 *
 * Installed onto WebAudioControlsBase (./install.js).
 */
import { TrackLfos, LFO_SHAPES, LFO_RATES, lfoWave } from "../../global/track-lfo.js";
import { FX_LOCK_PARAMS } from "../../fx/fx-chain.js";
import { addFrameClient } from "../frame-loop.js";
import { audibleTime } from "../../global/video-playhead.js";
import { setIcon } from "../icons.js";
import { isNumeric } from "../../global/param-schema.js";
import { Events } from "../../global/events.js";

let _cssInjected = false;
function injectModCSS() {
  if (_cssInjected || typeof document === "undefined") return;
  _cssInjected = true;
  const s = document.createElement("style");
  s.dataset.wamMods = "";
  s.textContent = `
    .wam-section-mod { border-top: 1px solid var(--wam-border-divider, #1d1d1d); padding: 6px 8px 8px; }
    .wam-section-mod[data-hidden] { display: none; }
    .wam-mod-list { display: flex; flex-wrap: wrap; gap: 6px; align-items: stretch; }
    .wam-mod-card { display: grid; grid-template-columns: auto 1fr auto; gap: 4px 6px; align-items: center;
      padding: 5px 6px; border: 1px solid var(--wam-border-subtle, #2a2a2a); border-radius: 6px; min-width: 15rem; max-width: 22rem; flex: 1 1 15rem; }
    .wam-mod-card[data-off] { opacity: .55; }
    .wam-mod-card canvas { width: 56px; height: 24px; grid-row: span 3; }
    .wam-mod-tools { display: flex; gap: 3px; grid-column: 2 / 4; flex-wrap: wrap; }
    .wam-mod-card select { margin: 0; height: 1.6rem; padding: 0 .3rem; font-size: .68rem; width: auto; min-width: 0; }
    .wam-mod-row { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; grid-column: 2 / 4; }
    .wam-mod-row wam-slider { flex: 1 1 5rem; min-width: 4.5rem; }
    .wam-mod-row input[type=number] { width: 4rem; height: 1.6rem; margin: 0; padding: 0 .3rem; font-size: .68rem; }
    .wam-mod-target { font-size: .68rem; opacity: .9; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; grid-column: 2 / 4; }
    .wam-mod-card [data-mod-assign][data-active] { background: var(--slider-accent, #0f0); color: #000; }
    .wam-mod-add {
      display: flex; align-items: center; justify-content: center; gap: .35em;
      width: 100%; height: 28px; min-height: 28px; margin: 0; padding: 0 10px;
      box-sizing: border-box; cursor: pointer; font: inherit; font-size: .72rem;
      color: var(--wam-text-secondary, #bcbce0); background: transparent;
      border: 1px dashed var(--wam-border-ctrl, #30304d);
      border-radius: var(--wam-radius-panel, 6px);
    }
    .wam-mod-list:not(:empty) + .wam-mod-add { margin-top: 6px; }
    .wam-mod-add:hover { border-color: var(--wam-border-ctrl-hover, #5b5b8f); color: #fff; }
    .wam-mod-add:focus, .wam-mod-add:focus-visible { outline: none; box-shadow: none; }
    @media (max-width: 640px) {
      .wam-mod-list { flex-direction: column; flex-wrap: nowrap; }
      .wam-mod-card { flex: 0 0 auto; width: 100%; min-width: 0; max-width: none; box-sizing: border-box; }
    }
    .wam-mod-hint { font-size: .66rem; opacity: .7; margin-top: 4px; min-height: 1em; }
    [data-mod-identify] { animation: wam-mod-identify .35s ease-in-out 4 alternate; border-radius: 6px; }
    @keyframes wam-mod-identify {
      from { outline: 2px solid transparent; outline-offset: 3px; box-shadow: none; }
      to { outline: 2px solid var(--slider-accent, #0f0); outline-offset: 3px; box-shadow: 0 0 14px var(--slider-accent, #0f0); }
    }
    @media (prefers-reduced-motion: reduce) {
      [data-mod-identify] { animation: none; outline: 2px solid var(--slider-accent, #0f0); outline-offset: 3px; }
    }
    .wam-panel[data-mod-assigning] [data-mod-assignable] { outline: 1px dashed var(--slider-accent, #0f0); outline-offset: 2px; cursor: crosshair; }
  `;
  document.head.appendChild(s);
}

const FX_TARGETS = FX_LOCK_PARAMS;

export class ModControls {
  /** The track's LFOs (TrackLfos), or null before bind. */
  get mods() {
    return this._mods ?? null;
  }

  /** Build the MOD toggle + section (bind, after Seq / Scope). */
  _initMods() {
    injectModCSS();
    this._mods = new TrackLfos({
      targets: () => this._modTargetMap(),
      onChange: () => {
        this._renderMods();
        if (!this._modsRestoring) this._emitChange();
      },
    });
    // Header toggle: after Scope (same order as the sections).
    const nav = this._seqBtn?.parentElement;
    const btn = document.createElement("button");
    btn.className = "wam-toggle-btn";
    btn.dataset.panel = "mod";
    btn.textContent = "Mod";
    btn.setAttribute("data-tooltip", "Show/hide the track's LFOs (modulate Vol, Pan, live instrument knobs like Cutoff, and FX knobs)");
    nav?.appendChild(btn);
    this._modBtn = btn;

    const section = document.createElement("div");
    section.className = "wam-section-mod";
    section.setAttribute("data-hidden", "");
    section.addEventListener("pointerdown", () => this._focusPreservingLayout());
    // The cards' own sliders must not reach the instrument's param handler.
    for (const type of ["slider-input", "knob-input"]) section.addEventListener(type, (e) => e.stopPropagation());
    (this._scopeSection ?? this._seqSection).after(section);
    this._modSection = section;
    this._modList = document.createElement("div");
    this._modList.className = "wam-mod-list";
    const add = document.createElement("button");
    add.type = "button";
    add.className = "wam-mod-add";
    add.setAttribute("data-mod-add", "");
    setIcon(add, "plus", "LFO");
    add.setAttribute("data-tooltip", "Add an LFO, then ASSIGN it to a knob");
    add.addEventListener("click", () => {
      const lfo = this._mods.add({});
      this._startModAssign(lfo.id);
    });
    this._modAddBtn = add;
    this._modHint = document.createElement("div");
    this._modHint.className = "wam-mod-hint";
    this._modHint.setAttribute("aria-live", "polite");
    section.append(this._modList, add, this._modHint);

    btn.addEventListener("click", () => {
      const opening = section.hasAttribute("data-hidden");
      this._setModOpen(opening);
      if (opening) this._focusPreservingLayout();
      else this.collapsed = !this.hasOpenSections;
      this._rememberPanels();
      this._emitChange();
    });
    // Notes restart LFOs set to retrigger.
    this._modNoteHandler = (e) => this._mods?.noteOn(e.detail?.time ?? this._ctx?.currentTime);
    this.addEventListener(Events.NOTE_OUT, this._modNoteHandler);
    this._renderMods();
  }

  get modOpen() {
    return !!this._modSection && !this._modSection.hasAttribute("data-hidden");
  }

  _setModOpen(open) {
    if (!this._modSection) return;
    this._modSection.toggleAttribute("data-hidden", !open);
    this._modBtn?.toggleAttribute("data-active", open);
    if (open) this.collapsed = false;
    this._syncModFrame();
  }

  /** Targets this track offers: key → { key, label, group, min, max, get, schedule, el }. */
  _modTargetMap() {
    if (this._modTargetCache) return this._modTargetCache;
    const map = new Map();
    const ch = this._channel;
    if (ch) {
      map.set("volume", {
        key: "volume", label: "Vol", group: "Channel", min: 0, max: 1,
        get: () => ch.volume,
        schedule: (v, t, tc) => ch.scheduleVolume(v, t, tc),
        el: () => this._sliders?.volume ?? null,
      });
      if (this._panSlider) {
        map.set("pan", {
          key: "pan", label: "Pan", group: "Channel", min: -1, max: 1,
          get: () => ch.pan,
          schedule: (v, t, tc) => ch.schedulePan(v, t, tc),
          el: () => this._panSlider,
        });
      }
    }
    // Instrument params that can move while sound plays (instrument._liveParam):
    // shared filters (FM, Pad, 808…) and the per-voice cutoff of Acid / Mono / Poly.
    const inst = this._instrument;
    const params = inst?.constructor?.PARAMS;
    if (typeof inst?.canModulate === "function" && Array.isArray(params)) {
      for (const def of params) {
        if (!def || !isNumeric(def) || map.has(def.param) || !inst.canModulate(def.param)) continue;
        map.set(def.param, {
          key: def.param, label: def.label ?? def.param, group: "Instrument", min: def.min, max: def.max, scale: def.scale,
          get: () => inst[def.param],
          // A step's p-lock on a live param wins while it holds.
          schedule: (v, t, tc) => {
            if (!inst.isParamLocked?.(def.param, t)) inst.scheduleParam(def.param, v, t, tc);
          },
          el: () => this._sliders?.[def.param] ?? null,
        });
      }
    }
    const chain = this._fxUnit?.chain;
    if (chain) {
      for (const def of FX_TARGETS) {
        map.set(def.param, {
          key: def.param, label: def.label, group: `FX: ${def.group}`, min: def.min, max: def.max, scale: def.scale,
          get: () => chain.get(def.fxParam),
          // A step's FX p-lock wins while it holds.
          schedule: (v, t, tc) => {
            if (!chain._fxLockUntil?.has(def.fxParam)) chain.scheduleParam(def.fxParam, v, t, tc);
          },
          el: () => this._fxUnit?._learnRegistry?.[def.fxParam] ?? null,
        });
      }
    }
    this._modTargetCache = map;
    return map;
  }

  // ---- Cards ----

  _renderMods() {
    if (!this._modList) return;
    const lfos = this._mods.list;
    this._modBtn && (this._modBtn.textContent = lfos.length ? `Mod ${lfos.length}` : "Mod");
    this._modList.replaceChildren(...lfos.map((l, i) => this._buildLfoCard(l, i)));
    this._applyModIndicators(true);
    this._syncModFrame();
  }

  _buildLfoCard(lfo, index) {
    const card = document.createElement("div");
    card.className = "wam-mod-card";
    card.dataset.modId = lfo.id;
    card.toggleAttribute("data-off", !lfo.on);
    const set = (patch) => this._mods.update(lfo.id, patch);

    const canvas = document.createElement("canvas");
    canvas.width = 112;
    canvas.height = 48;
    canvas.setAttribute("data-mod-preview", "");
    card._preview = canvas;

    const target = this._modTargetMap().get(lfo.target);
    const head = document.createElement("div");
    head.className = "wam-mod-target";
    head.setAttribute("data-mod-target", "");
    // "Cutoff" for the instrument's own knobs, "Channel Vol" / "Delay Mix" for the rest.
    const where = target && target.group !== "Instrument" ? `${target.group.replace(/^FX: /, "")} ` : "";
    head.textContent = `LFO ${index + 1} → ${target ? `${where}${target.label}` : "(not assigned)"}`;

    const tools = document.createElement("div");
    tools.className = "wam-mod-tools";
    const mkBtn = (icon, text, tip, attr, onClick) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wam-wave-btn";
      setIcon(b, icon, text);
      b.setAttribute("data-tooltip", tip);
      b.setAttribute(attr, "");
      b.addEventListener("click", onClick);
      return b;
    };
    const onBtn = mkBtn("circle-dot", lfo.on ? "ON" : "OFF", "Turn this LFO on / off", "data-mod-on", () => set({ on: !lfo.on }));
    onBtn.classList.toggle("wam-wave-active", lfo.on);
    const findBtn = mkBtn("eye", "", "Show the knob this LFO moves (opens its section and flashes it)", "data-mod-identify-btn", () => this._identifyModTarget(lfo.id));
    findBtn.setAttribute("aria-label", "Show target");
    findBtn.disabled = !target;
    const assignBtn = mkBtn("pin", "ASSIGN", "Click, then click the knob this LFO should move (any outlined knob). Esc cancels.", "data-mod-assign", () =>
      this._modAssigning === lfo.id ? this._endModAssign() : this._startModAssign(lfo.id),
    );
    assignBtn.toggleAttribute("data-active", this._modAssigning === lfo.id);
    const retrigBtn = mkBtn("rotate-ccw", "RETRIG", "Restart the wave on every note this track plays (off: it runs with the song)", "data-mod-retrig", () => set({ retrigger: !lfo.retrigger }));
    retrigBtn.classList.toggle("wam-wave-active", lfo.retrigger);
    const delBtn = mkBtn("x", "", "Remove this LFO (its knob goes back to where you set it)", "data-mod-remove", () => this._mods.remove(lfo.id));
    tools.append(onBtn, findBtn, assignBtn, retrigBtn, delBtn);

    const row = document.createElement("div");
    row.className = "wam-mod-row";
    const sel = (options, value, attr, tip, onChange) => {
      const s = document.createElement("select");
      for (const [v, label] of options) s.appendChild(new Option(label, v));
      s.value = value;
      s.setAttribute(attr, "");
      s.setAttribute("data-tooltip", tip);
      s.addEventListener("change", () => onChange(s.value));
      return s;
    };
    const shape = sel(LFO_SHAPES, lfo.shape, "data-mod-shape", "Wave shape", (v) => set({ shape: v }));
    const rate = sel([...LFO_RATES.map(([id]) => [id, id]), ["hz", "Hz (free)"]], lfo.rate, "data-mod-rate", "Rate: one cycle per note length / bars (follows the tempo), or free in Hz", (v) => set({ rate: v }));
    row.append(shape, rate);
    if (lfo.rate === "hz") {
      const hz = document.createElement("input");
      hz.type = "number";
      hz.min = "0.01";
      hz.max = "40";
      hz.step = "0.01";
      hz.value = String(lfo.hz);
      hz.setAttribute("data-mod-hz", "");
      hz.addEventListener("keydown", (e) => e.stopPropagation());
      hz.addEventListener("change", () => set({ hz: parseFloat(hz.value) }));
      row.append(hz);
    }
    const slider = (label, param, min, max, value, tip, onInput, fmt) => {
      const s = document.createElement("wam-slider");
      s.setAttribute("label", label);
      s.setAttribute("param", param);
      s.setAttribute("min", String(min));
      s.setAttribute("max", String(max));
      s.setAttribute("step", "0.01");
      s.setAttribute("default", String(value));
      s.setAttribute("size", "xs");
      s.setAttribute("data-tooltip", tip);
      if (fmt) s.formatDisplay = fmt;
      s.value = value;
      s.addEventListener("slider-input", (e) => onInput(e.detail.value));
      return s;
    };
    const pct = (v) => `${Math.round(v * 100)}%`;
    // Depth / phase change the model only (no re-render mid-drag).
    row.append(
      slider("Depth", "mod-depth", -1, 1, lfo.depth, "How far it moves the knob: a share of the knob's range (negative flips the wave)", (v) => {
        lfo.depth = v;
        this._applyModIndicators(true);
        this._emitChange();
      }, pct),
      slider("Offset", "mod-offset", -1, 1, lfo.offset ?? 0, "Where the wave sits: 0 swings above and below the knob, +100% only above it, −100% only below it", (v) => {
        lfo.offset = v;
        this._applyModIndicators(true);
        this._drawLfoPreview(canvas, lfo, null);
        this._emitChange();
      }, (v) => (Math.abs(v) < 0.005 ? "±0" : `${v > 0 ? "+" : "−"}${Math.round(Math.abs(v) * 100)}%`)),
      slider("Phase", "mod-phase", 0, 1, lfo.phase, "Where in its cycle the wave starts (on the song's bar grid)", (v) => {
        lfo.phase = v;
        this._emitChange();
      }, pct),
    );

    card.append(canvas, head, tools, row);
    this._drawLfoPreview(canvas, lfo, null);
    return card;
  }

  /** The wave over one cycle, and a dot where it is now (`beats`: song position, or null). */
  _drawLfoPreview(canvas, lfo, beats) {
    const g = canvas.getContext?.("2d");
    if (!g) return;
    const w = canvas.width;
    const h = canvas.height;
    g.clearRect(0, 0, w, h);
    g.strokeStyle = "rgba(255,255,255,.15)";
    g.beginPath();
    g.moveTo(0, h / 2);
    g.lineTo(w, h / 2);
    g.stroke();
    const color = this._color || "#0f0";
    g.strokeStyle = color;
    g.globalAlpha = lfo.on ? 1 : 0.4;
    g.lineWidth = 2;
    g.beginPath();
    // One cycle, sampled from the LFO itself (S&H / random show cycle 0).
    const cycleBeats = lfo.rate === "hz" ? null : (LFO_RATES.find(([id]) => id === lfo.rate)?.[1] ?? 1);
    for (let x = 0; x <= w; x += 2) {
      const f = x / w;
      const wave = cycleBeats ? lfoWave({ ...lfo, phase: lfo.phase }, f * cycleBeats) : lfoWave({ ...lfo, rate: "1/4" }, f);
      const y = h / 2 - wave * (h / 2 - 3);
      if (x === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    if (beats != null && cycleBeats) {
      const f = ((beats / cycleBeats) % 1 + 1) % 1;
      const wave = lfoWave(lfo, beats);
      g.fillStyle = "#fff";
      g.beginPath();
      g.arc(f * w, h / 2 - wave * (h / 2 - 3), 3.5, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
  }

  // ---- Identify: show the knob an LFO moves ----

  /**
   * Bring an LFO's target into view and flash it: opens the track, the Ctrl or
   * FX part and the section the knob lives in (leaving other sections as they
   * are), scrolls to it, and pulses an outline.
   */
  _identifyModTarget(id) {
    const lfo = this._mods?.get(id);
    const target = lfo?.target ? this._modTargetMap().get(lfo.target) : null;
    const el = target?.el?.();
    if (!el) {
      if (this._modHint) this._modHint.textContent = lfo?.target ? "That control isn't on screen for this instrument." : "Not assigned yet: click ASSIGN, then a knob.";
      return false;
    }
    this._focusPreservingLayout?.();
    this.collapsed = false;
    const ctrlSec = el.closest?.(".wam-section[data-ctrl-stage]");
    const fxSec = el.closest?.(".wam-section[data-fx-stage]");
    if (ctrlSec) {
      this._applyTopSectionPart("ctrl", true);
      this.setCtrlSectionOpen?.(ctrlSec.dataset.ctrlStage, true);
    } else if (fxSec) {
      this._applyTopSectionPart("fx", true);
      this._fxUnit?.setStageOpen?.(fxSec.dataset.fxStage, true);
      this._fxUnit?._syncStageIndicators?.();
    }
    this._masonry?.schedule?.();
    el.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    el.removeAttribute("data-mod-identify");
    void el.offsetWidth; // restart the animation on a second click
    el.setAttribute("data-mod-identify", "");
    clearTimeout(el._modIdentifyTimer);
    el._modIdentifyTimer = setTimeout(() => el.removeAttribute("data-mod-identify"), 1500);
    return true;
  }

  // ---- ASSIGN: click a knob ----

  _startModAssign(id) {
    this._endModAssign();
    this._modAssigning = id;
    this._setModOpen(true);
    this.setAttribute("data-mod-assigning", "");
    for (const [key, t] of this._modTargetMap()) {
      const el = t.el();
      if (el) {
        el.setAttribute("data-mod-assignable", "");
        el.dataset.modKey = key;
      }
    }
    this._modHint.textContent = "Click the knob this LFO should move: any outlined knob (Esc cancels).";
    this._modAssignHandler = (e) => {
      if (this._modSection.contains(e.target)) return;
      const el = e.target.closest?.("[data-mod-assignable]");
      e.preventDefault();
      e.stopPropagation();
      if (el) {
        this._mods.update(id, { target: el.dataset.modKey });
        this._modHint.textContent = "";
        this._endModAssign();
        this._renderMods();
      } else {
        const tried = e.target.closest?.("[param]");
        this._modHint.textContent = tried
          ? "That knob only applies when a note starts, so an LFO can't sweep it (try an outlined knob)."
          : "Click one of the outlined knobs (Esc cancels).";
      }
    };
    this._modKeyHandler = (e) => {
      if (e.key === "Escape") {
        this._endModAssign();
        this._modHint.textContent = "";
      }
    };
    this.addEventListener("pointerdown", this._modAssignHandler, true);
    document.addEventListener("keydown", this._modKeyHandler);
    this._renderModAssignState();
  }

  _endModAssign() {
    if (!this._modAssigning) return;
    this._modAssigning = null;
    this.removeAttribute("data-mod-assigning");
    for (const el of this.querySelectorAll("[data-mod-assignable]")) el.removeAttribute("data-mod-assignable");
    this.removeEventListener("pointerdown", this._modAssignHandler, true);
    document.removeEventListener("keydown", this._modKeyHandler);
    this._renderModAssignState();
  }

  _renderModAssignState() {
    for (const card of this._modList?.querySelectorAll(".wam-mod-card") ?? []) {
      card.querySelector("[data-mod-assign]")?.toggleAttribute("data-active", card.dataset.modId === this._modAssigning);
    }
  }

  // ---- Indicators on target knobs + live previews ----

  /** Show the sweep range / live value on modulated knobs; clear the rest. */
  _applyModIndicators(rangesOnly = false) {
    if (!this._mods) return;
    const targets = this._modTargetMap();
    const active = this._mods.activeByTarget();
    const now = rangesOnly ? null : audibleTime(this._ctx);
    const shown = new Set();
    for (const key of active.keys()) {
      const el = targets.get(key)?.el();
      if (!el?.setModulation) continue;
      const range = this._mods.rangeOf(key);
      const value = now != null && this._mods.running ? this._mods.valueAt(key, now) : null;
      el.setModulation({ ...range, value });
      shown.add(el);
    }
    for (const el of this._modShown ?? []) if (!shown.has(el)) el.setModulation?.(null);
    this._modShown = shown;
  }

  /** Run the frame client while there's something to animate. */
  _syncModFrame() {
    const want = !!this._mods?.list.length && this.isConnected;
    if (want && !this._modFrameStop) {
      this._modFrameStop = addFrameClient(() => this._modFrame());
    } else if (!want && this._modFrameStop) {
      this._modFrameStop();
      this._modFrameStop = null;
      this._applyModIndicators(true);
    }
  }

  _modFrame() {
    if (!this.isConnected) {
      this._modFrameStop?.();
      this._modFrameStop = null;
      return;
    }
    this._applyModIndicators(false);
    if (!this.modOpen) return;
    const cur = this.clock?.running ? this.clock.current : null;
    let beats = null;
    if (cur && cur.dur > 0) {
      const now = audibleTime(this._ctx);
      beats = (cur.tick + (now - cur.time) / cur.dur) / 4;
    }
    for (const card of this._modList.querySelectorAll(".wam-mod-card")) {
      const lfo = this._mods.get(card.dataset.modId);
      const at = beats != null && lfo?.retrigger ? this._mods._lfoBeats(lfo, audibleTime(this._ctx), beats) : beats;
      if (lfo && card._preview) this._drawLfoPreview(card._preview, lfo, at);
    }
  }

  /** Transport play / stop: modulated knobs go back to where they're set. */
  _releaseMods() {
    this._mods?.release();
    this._applyModIndicators(true);
  }

  _restoreMods(list, open) {
    if (!this._mods) return;
    this._modsRestoring = true;
    try {
      this._mods.fromJSON(list ?? []);
    } finally {
      this._modsRestoring = false;
    }
    if (open != null) this._setModOpen(!!open);
  }

  _teardownMods() {
    if (this._modNoteHandler) this.removeEventListener(Events.NOTE_OUT, this._modNoteHandler);
    this._modNoteHandler = null;
    this._endModAssign();
    this._mods?.release();
    this._modFrameStop?.();
    this._modFrameStop = null;
  }
}
