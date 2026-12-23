import "./slider.js";
import "./bpm.js";
import "./waveform.js";
import "./recorder.js";
import "./midi-input-picker.js";
import "../fx/fx-unit.js";
import { injectControlsCSS, createChannelStrip, createCtrl } from "../ui/controls-factory.js";
import { injectInputLearnCSS, applyInputLearnMixin } from "./input-learn.js";
import { migrateLegacyBinding } from "../input/input-bindings.js";
import { NOTE_NAMES, SCALES } from "../global/scales.js";
import { StoreKeys } from "../global/store-keys.js";
import { icon, iconLabel, setIcon } from "./icons.js";

let _transportCssInjected = false;
function injectTransportCSS() {
  if (_transportCssInjected || typeof document === "undefined") return;
  _transportCssInjected = true;
  const style = document.createElement("style");
  style.textContent = `
    .wam-transport-tools-row {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      flex-wrap: wrap;
    }
    .wam-transport-tools-row > wam-recorder {
      flex: 1 1 360px;
    }
    .wam-transport-midi-controls {
      flex: 0 1 280px;
    }

    /* ---- Master transport deck: compact two-row layout on all viewports ----
       row 1: [Play] [waveform] [BPM 128]
       row 2: [Key][Scale]  [vol slider] [FX]          */
    wam-transport.wam-panel {
      background: var(--wam-bg-surface, #12121e);
      border: 1px solid var(--wam-border-panel, #2c2c44);
      border-radius: 8px;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.28);
    }
    wam-transport .wam-channel-strip {
      position: static; flex-wrap: wrap; gap: 5px 7px; padding: 5px 8px;
      border-bottom: none; background: transparent; align-items: center;
    }
    /* Line break between the rows: a full-width flex item ordered between them. */
    wam-transport .wam-channel-strip::before { content: ""; order: 1; flex: 0 0 100%; height: 0; }
    wam-transport .wam-strip-name-group { display: none; }
    wam-transport .wam-strip-jam-group { order: -1; }
    wam-transport .wam-strip-viz-group {
      order: 0; flex: 1 1 70px; min-width: 56px; max-width: 140px; height: var(--wam-btn-h-sm, 24px); box-sizing: border-box;
      display: flex; align-items: center;
      background: var(--wam-bg-well, #0a0a12); border: 1px solid var(--wam-border-panel, #222236); border-radius: var(--wam-radius-ctrl, 4px); padding: 1px 4px;
    }
    wam-transport .wam-strip-viz-group wam-waveform { flex: 1; height: 100%; }
    wam-transport .wam-strip-bpm-group { order: 0; flex: 0 1 auto; min-width: 82px; }
    wam-transport .wam-strip-scale-group,
    wam-transport .wam-strip-mix-group,
    wam-transport .wam-strip-nav-group { order: 2; min-width: 0; gap: 5px; }
    wam-transport .wam-strip-mix-group { flex: 0 0 auto; margin-left: auto; align-items: center; }
    wam-transport .wam-strip-nav-group { margin-left: 0; align-items: center; }
    wam-transport .wam-play-btn {
      height: 24px; min-height: 24px; padding: 0 10px; margin: 0;
      font-weight: 600; border-radius: var(--wam-radius-ctrl, 4px);
    }
    wam-transport .wam-play-btn.wam-playing {
      background: #193824; border-color: #3cb54f; color: #8ef5a2;
    }
    wam-transport .wam-transport-pos {
      font-family: var(--wam-font-mono, monospace);
      font-variant-numeric: tabular-nums;
      font-size: 0.72rem;
      min-width: 3.1em;
      text-align: center;
      padding: 0 5px;
      height: 24px;
      line-height: 24px;
      border-radius: var(--wam-radius-ctrl, 4px);
      background: var(--wam-bg-well, #0a0a12);
      border: 1px solid var(--wam-border-panel, #222236);
      color: var(--wam-text-secondary, #8f96b8);
    }
    wam-transport .wam-transport-pos[data-playing] { color: var(--wam-text-primary, #d8d8f0); }
    wam-transport .wam-transport-pos[data-downbeat] { color: #8ef5a2; border-color: #3cb54f; }
    /* Labeled controls: label inline before the control. */
    wam-transport .wam-ctrl { display: flex; flex-direction: row; align-items: center; gap: 3px; min-width: 0; }
    wam-transport .wam-ctrl > label { margin: 0; font-size: 0.58rem; color: #7a7a9a; line-height: 1; }
    wam-transport .wam-strip-nav-group .wam-ctrl > label { display: none; }
    wam-transport .wam-select {
      margin: 0; height: 21px; min-height: 21px; padding: 0 18px 0 4px; font-size: var(--wam-font-size-select, 0.72rem);
      background-color: var(--wam-bg-input, #181828); border-color: var(--wam-border-ctrl, #33334c); color: var(--wam-text-primary, #d8d8f0);
    }
    wam-transport .wam-strip-scale-group .wam-select { max-width: 120px; }
    /* BPM control: compact draggable + click-to-type pill. */
    wam-transport wam-bpm { width: 100%; height: 24px; }
    /* Volume slider: compact draggable + click-to-type pill. */
    wam-transport .wam-strip-mix-group wam-slider {
      height: var(--wam-btn-h-sm, 24px); min-width: 74px;
    }
    /* Volume knob: small dial with label + value beside it. */
    wam-transport wam-knob {
      display: grid; grid-template-columns: auto auto; grid-template-rows: auto auto;
      column-gap: 4px; align-items: center; min-width: 0;
    }
    wam-transport wam-knob .wam-knob-svg { grid-column: 1; grid-row: 1 / 3; width: 22px; height: 22px; }
    wam-transport wam-knob .wam-knob-label { grid-column: 2; grid-row: 1; text-align: left; line-height: 1; margin: 0; font-size: 0.56rem; }
    wam-transport wam-knob .wam-knob-value {
      grid-column: 2; grid-row: 2; text-align: left; line-height: 1; font-size: 0.62rem; font-variant-numeric: tabular-nums;
    }
    wam-transport .wam-toggle-btn {
      margin: 0; height: var(--wam-ctrl-h-strip, 24px); min-height: var(--wam-ctrl-h-strip, 24px); padding: 0 7px; font-size: 0.68rem; border-radius: var(--wam-radius-ctrl, 4px);
    }
    wam-transport .wam-section-fx { border-top: 1px solid var(--wam-border-divider, #24243a); }
  `;
  document.head.appendChild(style);
}

/**
 * WebAudioTransportControls — master transport panel as a Web Component.
 *
 * Owns the master audio chain (masterGain → FX → analyser → destination),
 * the play/stop + BPM controls, and optional key/scale selects.
 * Shares visual conventions with instrument controls panels (.wam-* classes,
 * channel strip, waveform, collapsible sections, FX unit).
 *
 * Usage:
 *   transport.init(ctx, { bpm: 128, seq, color: "#fff" });
 *   transport.connect(ctx.destination);
 *   transport.registerInstrument(acidControls);
 *   acidControls.connect(transport.masterGain);
 *
 * State:
 *   transport.toJSON()     → { bpm, masterVolume, muted, root, scale, fx }
 *   transport.fromJSON(obj)
 *
 * Events:
 *   transport-play        bubbles on play
 *   transport-stop        bubbles on stop
 *   transport-scale-change  bubbles with { root, scale } on key/scale change
 *   controls-change       bubbles on any parameter change (matches instrument convention)
 */
export class WebAudioTransportControls extends HTMLElement {
  /** Master-bus FX stages exposed in Transport UI (full FxChain remains active for song compatibility). */
  static MASTER_FX_STAGES = ["eq", "filter", "delay", "reverb", "limiter"];

  constructor() {
    super();
    this._ctx = null;
    this._seq = null;
    this._masterGain = null;
    this._fxUnit = null;
    this._fxBtn = null;
    this._fxSection = null;
    this._out = null;
    this._volSlider = null;
    this._bpmSlider = null;
    this._rootSelect = null;
    this._scaleSelect = null;
    this._playBtn = null;
    this._meter = null;
    this._muteHandle = null;
    this._instruments = [];
    this._playing = false;
    this._keyHandler = null;
    this._recorderEl = null;
    this._midiControls = {};
    this._initInputLearnState();
  }

  connectedCallback() {
    // Re-attach after a move (the playground moves the transport between the
    // top bar and the right column); init() attaches the first time.
    if (this._ctx) this._attachInputLearn();
  }

  disconnectedCallback() {
    this._teardownInputLearn();
  }

  /**
   * @param {AudioContext} ctx
   * @param {object}  [options]
   * @param {number}  [options.bpm=128]
   * @param {object}  [options.seq]          WebAudioSequencer instance
   * @param {string}  [options.title]        Panel label (default "Transport")
   * @param {string}  [options.color]        Accent color (default "#fff")
   * @param {boolean} [options.showScales]   Show key/scale section (default true)
   * @param {boolean} [options.showRecorder] Show inline recorder row below strip (default true)
   * @param {object}  [options.fx]           Passed to wam-fx-unit init
   */
  init(ctx, options = {}) {
    this._ctx = ctx;
    this._seq = options.seq ?? null;
    const bpm = options.bpm ?? 128;
    const color = options.color ?? "#fff";
    const title = options.title ?? "Transport";
    const showScales = options.showScales !== false;
    const showRecorder = options.showRecorder !== false;

    this.innerHTML = "";
    this.classList.add("wam-panel");
    injectControlsCSS();
    injectInputLearnCSS();
    injectTransportCSS();
    this.style.setProperty("--slider-accent", color);
    this.style.setProperty("--fx-accent", color);
    this._midiControls = {};

    // Master gain — instruments connect here
    this._masterGain = ctx.createGain();

    // Channel strip (no pan — master bus is always center)
    const strip = createChannelStrip(this, {
      title,
      getOutGain: () => this._masterGain,
      initialVol: 1,
      pan: false,
      noCollapse: true,
      showMuteSolo: false,
      showMeter: false,
    });
    this._muteHandle = {
      isMuted: strip.isMuted,
      setMuted: strip.setMuted,
      setPreMuteVolume: strip.setPreMuteVolume,
      setVolume: strip.setVolume,
      getVolume: strip.getVolume,
    };
    this._volSlider = strip.volSlider;
    this._midiControls.volume = this._volSlider;
    this._wireInputLearn(this._volSlider, "volume");
    this._meter = strip.meter;

    const handleVolInput = (e) => {
      if (e.detail.param === "volume") {
        this._muteHandle.setVolume(e.detail.value); // independent of mute (derived gain)
        this._emitChange();
        e.stopPropagation();
      }
    };
    this.addEventListener("knob-input", handleVolInput);
    this.addEventListener("slider-input", handleVolInput);

    // ---- Play/Stop button → jam group ----
    this._playBtn = document.createElement("button");
    this._playBtn.className = "wam-play-btn";
    setIcon(this._playBtn, "play", "Play");
    this._playBtn.title = "Play / stop [Space]";
    this._playBtn.addEventListener("click", () => (this._playing ? this._stop() : this._play()));
    strip.jamGroup.appendChild(this._playBtn);
    this._posEl = document.createElement("span");
    this._posEl.className = "wam-transport-pos";
    this._posEl.textContent = "1.1";
    this._posEl.title = "Measure . Beat";
    strip.jamGroup.appendChild(this._posEl);

    this._recorderEl = document.createElement("wam-recorder");
    // ---- Recorder → optional row below the strip ----
    if (showRecorder) {
      const toolsRow = document.createElement("div");
      toolsRow.className = "wam-transport-tools-row";
      toolsRow.appendChild(this._recorderEl);
      this.appendChild(toolsRow);
    }

    // MIDI input device selection is owned by the app (e.g. the playground's
    // MIDI drawer), not the transport. The transport keeps only its own
    // BPM/volume param-learn, which works off the global input adapter.

    // ---- BPM → dedicated strip group (inserted before mix group) ----
    const bpmGroup = document.createElement("div");
    bpmGroup.className = "wam-strip-bpm-group";
    this._bpmSlider = document.createElement("wam-bpm");
    this._bpmSlider.setAttribute("param", "bpm");
    this._bpmSlider.setAttribute("label", "BPM");
    this._bpmSlider.setAttribute("min", "40");
    this._bpmSlider.setAttribute("max", "200");
    this._bpmSlider.setAttribute("step", "1");
    this._bpmSlider.setAttribute("data-tooltip", "Sequencer tempo in BPM. Drag to adjust, or click to type.");
    this._bpmSlider.value = bpm;
    this._bpmSlider.addEventListener("slider-input", (e) => {
      this._setBpm(e.detail.value);
      this._emitChange();
    });
    bpmGroup.appendChild(this._bpmSlider);
    strip.strip.insertBefore(bpmGroup, strip.mixGroup);
    this._midiControls.bpm = this._bpmSlider;
    this._wireInputLearn(this._bpmSlider, "bpm");

    // ---- Key/Scale → dedicated strip group (inserted before mix group) ----
    if (showScales) {
      this._rootSelect = document.createElement("select");
      this._rootSelect.className = "wam-select";
      for (let midi = 24; midi <= 35; midi++) {
        const opt = document.createElement("option");
        opt.value = midi;
        opt.textContent = NOTE_NAMES[midi % 12];
        if (midi === 29) opt.selected = true;
        this._rootSelect.appendChild(opt);
      }

      this._scaleSelect = document.createElement("select");
      this._scaleSelect.className = "wam-select";
      for (const name of Object.keys(SCALES)) {
        const opt = document.createElement("option");
        opt.value = name;
        opt.textContent = name;
        this._scaleSelect.appendChild(opt);
      }

      const onScaleChange = () => {
        this._broadcastScale();
        this._emitChange();
      };
      this._rootSelect.addEventListener("change", onScaleChange);
      this._scaleSelect.addEventListener("change", onScaleChange);

      const scaleGroup = document.createElement("div");
      scaleGroup.className = "wam-strip-scale-group";
      const keyCtrl = createCtrl("Key", {
        tooltip: "Root note for the global scale. All note instruments transpose to this key.",
      });
      keyCtrl.appendChild(this._rootSelect);
      const scaleCtrl = createCtrl("Scale", {
        tooltip: "Scale mode applied to all note instruments. Steps are quantized to this scale.",
      });
      scaleCtrl.appendChild(this._scaleSelect);
      scaleGroup.appendChild(keyCtrl);
      scaleGroup.appendChild(scaleCtrl);
      strip.strip.insertBefore(scaleGroup, strip.mixGroup);
    }

    // ---- Waveform → viz group ----
    const waveform = document.createElement("wam-waveform");
    strip.vizGroup.appendChild(waveform);

    // ---- FX toggle + share slot → nav group ----
    this._fxBtn = document.createElement("button");
    this._fxBtn.className = "wam-toggle-btn";
    this._fxBtn.textContent = "FX";
    this._fxBtn.title = "Show/hide master effects chain."; // the label (with its tooltip) is hidden when compact
    const fxWrap = createCtrl("Effects", { tooltip: "Show/hide master effects chain." });
    fxWrap.appendChild(this._fxBtn);
    // Rightmost control: open the tooltip leftward so it stays on screen.
    fxWrap.querySelector("[data-tooltip]")?.setAttribute("data-placement", "left");
    strip.navGroup.appendChild(fxWrap);

    this._shareSlot = document.createElement("span");
    strip.navGroup.appendChild(this._shareSlot);

    // ---- Collapsible FX section ----
    this._fxSection = document.createElement("div");
    this._fxSection.className = "wam-section-fx";
    this._fxSection.setAttribute("data-hidden", "");
    this.appendChild(this._fxSection);

    this._fxBtn.addEventListener("click", () => {
      const nowHidden = this._fxSection.hasAttribute("data-hidden");
      this._fxSection.toggleAttribute("data-hidden", !nowHidden);
      this._fxBtn.toggleAttribute("data-active", nowHidden);
      this._emitChange();
    });

    // FX unit
    this._fxUnit = document.createElement("wam-fx-unit");
    this._fxSection.appendChild(this._fxUnit);

    // Spacebar play/stop is handled by the global input/command layer
    // (keyboard " " → "play-stop" command); the playground owns that binding.
    this._attachInputLearn();

    // Audio routing
    this._setupRouting(ctx, waveform, color, bpm, options.fx ?? {});
  }

  _setupRouting(ctx, waveform, color, bpm, fxOptions) {
    this._fxUnit.init(ctx, {
      title: "Master FX",
      bpm,
      stages: WebAudioTransportControls.MASTER_FX_STAGES,
      limiterEnabled: 1,
      limiterDrive: 0,
      ...fxOptions,
    });
    this._masterGain.connect(this._fxUnit.input);
    this._limiter = this._fxUnit.chain.limiter;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    this._fxUnit.connect(analyser);
    this._out = analyser;

    const meterAnalyser = ctx.createAnalyser();
    meterAnalyser.fftSize = 256;
    this._fxUnit.connect(meterAnalyser);
    this._meterAnalyser = meterAnalyser;
    this._meter?.setAnalyser(meterAnalyser);

    waveform.init(analyser, color, {
      storageKey: "wam_master_viz",
      master: {
        reduction: () =>
          this._limiter?.enabled && !this._fxUnit?.chain?.isStageBypassed("limiter") ? this._limiter.reduction : 0,
      },
    });

    // Recorder — taps the post-FX output
    this._recorderEl.init(ctx);
    this._recorderEl.connectFrom(this._fxUnit);
    this._recorderEl.seq = this._seq;
  }

  // ---- Routing ----

  get masterGain() {
    return this._masterGain;
  }

  /** Master analyser node (post-FX, pre-destination). */
  get masterAnalyser() {
    return this._out;
  }

  /** Master post-FX AudioNode (before destination) for loop PCM taps. */
  get masterOutputNode() {
    return this._fxUnit?.output ?? this._fxUnit ?? this._out ?? null;
  }

  /** Post-limiter AnalyserNode for Master VU meters (transport & mixer). */
  get meterAnalyser() {
    return this._meterAnalyser ?? null;
  }

  /** Slot element where apps can append a share/export button. */
  get shareSlot() {
    return this._shareSlot;
  }

  /** Master safety limiter on/off (lives in Master FX Limit stage). */
  get limiterEnabled() {
    return this._limiter?.enabled ?? true;
  }

  set limiterEnabled(v) {
    const on = !!v;
    if (this._limiter) this._limiter.enabled = on;
    const btn = this._fxUnit?.querySelector?.('[param="limiterEnabled"]');
    if (btn) btn.value = on ? 1 : 0;
    this._fxUnit?._syncStageIndicators?.();
  }

  /** Master limiter input drive / gain boost in dB (0..12). */
  get limiterDrive() {
    return this._limiter?.drive ?? 0;
  }

  set limiterDrive(v) {
    const db = Math.max(0, Math.min(12, Number.isFinite(v) ? v : 0));
    if (this._limiter) this._limiter.drive = db;
    const knob = this._fxUnit?.querySelector?.('wam-knob[param="limiterDrive"]');
    if (knob && Number(knob.value) !== db) knob.value = db;
    this._fxUnit?._syncStageIndicators?.();
  }

  /** The recorder element for external access. */
  get recorder() {
    return this._recorderEl;
  }

  connect(node) {
    this._out?.connect(node.input ?? node);
    return this;
  }

  // ---- Instrument registration (BPM + scale broadcast) ----

  registerInstrument(controls) {
    if (!this._instruments.includes(controls)) this._instruments.push(controls);
    return this;
  }

  unregisterInstrument(controls) {
    this._instruments = this._instruments.filter((c) => c !== controls);
    return this;
  }

  // ---- BPM ----

  get bpm() {
    return this._bpmSlider ? parseFloat(this._bpmSlider.value) : 128;
  }
  set bpm(v) {
    this._setBpm(v);
  }

  _setBpm(v) {
    if (this._bpmSlider) this._bpmSlider.value = v;
    if (this._seq) this._seq.bpm = v;
    if (this._fxUnit) this._fxUnit.bpm = v;
    for (const c of this._instruments) if (c.bpm !== undefined) c.bpm = v;
    window._store?.set(StoreKeys.TRANSPORT_BPM, this.bpm);
  }

  // ---- Key / Scale ----

  setScale(root, scale) {
    if (this._rootSelect) this._rootSelect.value = root;
    if (this._scaleSelect) this._scaleSelect.value = scale;
    this._broadcastScale();
  }

  _broadcastScale() {
    if (!this._rootSelect || !this._scaleSelect) return;
    const root = parseInt(this._rootSelect.value);
    const scale = this._scaleSelect.value;
    for (const c of this._instruments) c.setScale?.(root, scale);
    this.dispatchEvent(
      new CustomEvent("transport-scale-change", {
        bubbles: true,
        detail: { root, scale },
      }),
    );
  }

  get _learnRegistry() {
    return this._midiControls;
  }

  // ---- Play / Stop ----

  get playing() {
    return this._playing;
  }

  play() {
    this._play();
  }
  stop() {
    this._stop();
  }
  broadcastScale() {
    this._broadcastScale();
  }

  /** Apply current root & scale to a single newly-added controls panel without O(N) re-broadcast. */
  applyScaleTo(ctrl) {
    if (!ctrl || !this._rootSelect || !this._scaleSelect) return;
    ctrl.setScale?.(parseInt(this._rootSelect.value, 10), this._scaleSelect.value);
  }

  /** Update the Measure.Beat readout (pass `{ bar, beat }` while playing, or `null` when stopped). */
  setPosition(pos) {
    if (!this._posEl) return;
    if (!pos) {
      this._posEl.textContent = "1.1";
      this._posEl.removeAttribute("data-playing");
      this._posEl.removeAttribute("data-downbeat");
      return;
    }
    this._posEl.textContent = `${pos.bar + 1}.${pos.beat + 1}`;
    this._posEl.toggleAttribute("data-playing", true);
    this._posEl.toggleAttribute("data-downbeat", pos.beat === 0);
  }

  _play() {
    this._playing = true;
    if (this._playBtn) {
      setIcon(this._playBtn, "square", "Stop");
      this._playBtn.classList.add("wam-playing");
    }
    if (this._seq) this._seq.start();
    window._store?.set(StoreKeys.TRANSPORT_PLAYING, true);
    this.dispatchEvent(new CustomEvent("transport-play", { bubbles: true }));
  }

  _stop() {
    this._playing = false;
    if (this._playBtn) {
      setIcon(this._playBtn, "play", "Play");
      this._playBtn.classList.remove("wam-playing");
    }
    if (this._seq) this._seq.stop();
    this.setPosition(null);
    window._store?.set(StoreKeys.TRANSPORT_PLAYING, false);
    this.dispatchEvent(new CustomEvent("transport-stop", { bubbles: true }));
  }

  // ---- Serialization ----

  _emitChange() {
    this.dispatchEvent(new CustomEvent("controls-change", { bubbles: true }));
  }

  get masterVolume() {
    return this._muteHandle?.getVolume() ?? 1;
  }

  setMasterVolume(v) {
    const clamped = Math.max(0, Math.min(1, Number(v) || 0));
    this._muteHandle?.setVolume(clamped);
    if (this._volSlider) this._volSlider.value = clamped;
    window._store?.set(StoreKeys.TRANSPORT_VOLUME, clamped);
    this._emitChange();
  }

  toJSON() {
    return {
      bpm: this.bpm,
      masterVolume: this._muteHandle?.getVolume() ?? 1,
      limiter: this.limiterEnabled,
      limiterDrive: this.limiterDrive,
      muted: this._muteHandle?.isMuted() ?? false,
      root: this._rootSelect ? parseInt(this._rootSelect.value) : null,
      scale: this._scaleSelect?.value ?? null,
      midiParamBindings: { ...this._paramBindings },
      fx: this._fxUnit?.toJSON(),
      fxVisible: !this._fxSection?.hasAttribute("data-hidden"),
    };
  }

  fromJSON(obj) {
    if (!obj) return;
    if (obj.bpm != null) this._setBpm(obj.bpm);
    if (obj.masterVolume != null) {
      this._muteHandle?.setVolume(obj.masterVolume);
      if (this._volSlider) this._volSlider.value = obj.masterVolume;
    }
    if (obj.muted != null) this._muteHandle?.setMuted(obj.muted);
    if (obj.root != null && this._rootSelect) this._rootSelect.value = obj.root;
    if (obj.scale != null && this._scaleSelect) this._scaleSelect.value = obj.scale;
    this._paramBindings = {};
    for (const [param, binding] of Object.entries(obj.midiParamBindings ?? {})) {
      this._paramBindings[param] = migrateLegacyBinding(binding);
    }
    this._updateBoundClasses();
    if (obj.root != null || obj.scale != null) this._broadcastScale();
    if (obj.fx) this._fxUnit?.fromJSON(obj.fx);
    // Legacy save fallback when limiter settings were stored directly on transport instead of fx
    if (obj.fx?.limiterEnabled == null && obj.limiter != null) this.limiterEnabled = obj.limiter;
    if (obj.fx?.limiterDrive == null) this.limiterDrive = obj.limiterDrive ?? 0;
    if (obj.fxVisible != null && this._fxSection && this._fxBtn) {
      this._fxSection.toggleAttribute("data-hidden", !obj.fxVisible);
      this._fxBtn.toggleAttribute("data-active", obj.fxVisible);
    }
  }
}

applyInputLearnMixin(WebAudioTransportControls);

customElements.define("wam-transport", WebAudioTransportControls);
