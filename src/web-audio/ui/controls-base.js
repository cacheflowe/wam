import "./slider.js";
import "./instrument-scope.js";
import { CHANNEL_STRIP_COLLAPSED_DEFAULT, createChannelStrip, createCtrl, createSection, enumStack, flashPanel, injectControlsCSS } from "./controls-factory.js";
import { Channel } from "../global/channel.js";
import { PatternTrack } from "../global/pattern-track.js";
import { applyInputLearnMixin, injectInputLearnCSS, INPUT_LEARN_GESTURES_ENABLED } from "./input-learn.js";
import { installMethods } from "./controls/install.js";
import { SequencerUI } from "./controls/sequencer-ui.js";
import { SequencerPanel } from "./controls/sequencer-panel.js";
import { Playback } from "./controls/playback.js";
import { EvolveControls } from "./controls/evolve.js";
import { JamControls, wireJamPress } from "./controls/jam.js";
import { PresetControls } from "./controls/presets.js";
import { PresetPanel } from "./controls/preset-panel.js";
import { SoundDesignControls } from "./controls/sound-design-ui.js";
import { SerializationControls } from "./controls/serialization.js";
import { ParamControls } from "./controls/param-controls.js";
import { ModControls } from "./controls/mods.js";
import { SectionMasonry } from "./controls/section-masonry.js";
import { isNumeric } from "../global/param-schema.js";
import { Events } from "../global/events.js";

/** Panels an instrument shows the first time it is opened (FX and MOD wait until asked for). */
const DEFAULT_PANELS = { ctrl: true, seq: true, scope: true, fx: false, mod: false };

/**
 * WebAudioControlsBase — shared foundation for all instrument control panels.
 *
 * Handles the universal boilerplate: CSS injection, channel strip (title/vol/pan/mute/solo/meter),
 * waveform visualizer, expanded panel, FX unit, audio routing, slider event delegation,
 * preset management, and serialization.
 *
 * Subclasses implement `_buildControls()` to add their unique parameter sections,
 * and override hooks as needed for special behavior.
 *
 * Lifecycle:
 *   bind(instrument, ctx, options)
 *     → channel strip + waveform
 *     → _buildControls(controls, expanded, mkSlider, ctx, options)   [subclass]
 *     → slider listener
 *     → _createFxUnit()
 *     → _setupRouting()
 */
export class WebAudioControlsBase extends HTMLElement {
  /** <wam-instrument-scope> band (ui/instrument-scope.js) on every instrument; set false to opt out. */
  static SCOPE = true;
  /** Scope view ids that make sense for this instrument (null = every view whose applies() is true). */
  static SCOPE_VIEWS = null;

  /** Shared registry of all live controls instances for solo coordination. */
  static _soloInstances = new Set();

  constructor() {
    super();
    this._instrument = null;
    this._ctx = null;
    this._sliders = {};
    this._fxUnit = null;
    this._out = null;
    this._pan = null;
    this._panSlider = null;
    this._muteHandle = null;
    this._soloHandle = null;
    this._channelStripVolSlider = null;
    this._jamPending = false;
    this._selects = {}; // param → { el, parse? } for registered <select> controls
    this._toggles = {}; // param → { el, activeClass, labels? } for registered toggle buttons
    // Section toggle buttons and their target sections
    this._ctrlBtn = null;
    this._seqBtn = null;
    this._fxBtn = null;
    this._scopeBtn = null;
    this._seqSection = null;
    this._scopeSection = null;
    this._seqControls = null;
    // Jam button and bound key
    this._jamBtn = null;
    this._jamBinding = null;
    this._jamLearning = false;
    this._stopJamLearn = null;
    this._initInputLearnState();
    this._jamKeyHandlers = [];
    // Composed sequencer & preset panels + headless PatternTrack
    this._seqPanel = new SequencerPanel(this);
    this._presetPanel = new PresetPanel(this);
    this._masonry = new SectionMasonry(this);
    this._ctrlStages = new Map(); // id → { el, btn }
    this._ctrlBar = null;
    this._ctrlAllBtn = null;
    this._seqStages = new Map(); // id → { el, btn }
    this._panelMemory = null; // panels the user left open (see _rememberPanels)
    this._seqBar = null;
    this._seqAllBtn = null;
    this._tick = 0; // fallback tick counter when no clock is attached (tests, standalone)
    /** Global Clock (global/clock.js). When set, pattern position comes from clock.current.tick. */
    this.clock = null;
    this._track = new PatternTrack();
    this._lastPlayedIndex = -1;
  }

  disconnectedCallback() {
    if (this._suppressDisconnect) return;
    this._masonry.disconnect();
    this._seqPanel?.disconnect();
    for (const h of this._jamKeyHandlers) document.removeEventListener("keydown", h);
    this._jamKeyHandlers = [];
    this._teardownInputLearn();
    this._teardownMods?.();
    WebAudioControlsBase._soloInstances.delete(this);
    WebAudioControlsBase._applySolo();
  }

  // ---- Identity (public: hardware surfaces and overviews read these) ----

  /** Accent color this panel was bound with. */
  get color() {
    return this._color ?? this._defaultColor();
  }

  /** Display title (custom `trackName` if set, else instrument type title). */
  get trackTitle() {
    return this._trackName || this._title || this._defaultTitle();
  }

  /** True while this panel is the focused (hardware-target) instrument. */
  get focused() {
    return this.classList.contains("wam-focused");
  }

  /** Enable/disable the channel-strip up/down reorder buttons. */
  setMoveBounds({ canUp = true, canDown = true } = {}) {
    if (this._moveUpBtn) this._moveUpBtn.disabled = !canUp;
    if (this._moveDownBtn) this._moveDownBtn.disabled = !canDown;
  }

  // ---- Override points for subclass identity ----
  _defaultColor() { return "#0f0"; }
  _defaultTitle() { return "Instrument"; }
  _fxTitle() { return "FX"; }

  /**
   * Re-evaluate solo state across all live controls instances.
   * If any instance is soloed, suppress all non-soloed (and non-muted) channels.
   * When no instance is soloed, restore everyone.
   */
  static _applySolo() {
    const instances = [...WebAudioControlsBase._soloInstances];
    const anySoloed = instances.some((c) => c._soloHandle?.isSoloed());
    for (const c of instances) {
      const soloed = c._soloHandle?.isSoloed();
      c._soloHandle?.applySoloSuppress(anySoloed && !soloed);
    }
  }

  // ---- Core bind ----

  bind(instrument, ctx, options = {}) {
    this._instrument = instrument;
    this._ctx = ctx;
    this._wrapTrigger(instrument);

    const color = options.color || this._defaultColor();
    this._color = color;
    this._title = options.title || this._defaultTitle();
    this.innerHTML = "";
    this._sliders = {};
    this._selects = {};
    this._toggles = {};
    this._ctrlStages = new Map();
    this._ctrlBar = null;
    this._ctrlAllBtn = null;
    this._seqStages = new Map();
    this._seqBar = null;
    this._seqAllBtn = null;
    this.classList.add("wam-panel");
    injectControlsCSS();
    injectInputLearnCSS();
    this.style.setProperty("--slider-accent", color);
    this.style.setProperty("--fx-accent", color);

    const { strip, waveform } = this._initChannelStrip(instrument, ctx, options);
    this._initSections();

    const mkSlider = this._makeSliderFactory(instrument);
    this._buildPresetSection(this._topControls, instrument, options);
    this._buildControls(this._topControls, this._seqControls, mkSlider, ctx, options);
    this._buildCtrlSectionBar(options);
    this._buildSeqSectionBar(options);
    this._attachSectionRandomizers(this._topControls);
    this._wireControlInput();

    this._fxUnit = this._createFxUnit(this._topControls, ctx, options);
    if (!this._fxUnit && this._fxBtn) this._fxBtn.style.display = "none";
    for (const [param, control] of Object.entries(this._fxUnit?._learnRegistry ?? {})) {
      this._wireInputLearn(control, param);
    }

    this._setupRouting(instrument, ctx, strip, waveform, color);
    if (this.constructor.SCOPE) this._mountScope();
    this._teardownMods?.();
    this._modTargetCache = null;
    this._initMods(); // MOD: track LFOs (controls/mods.js), after Seq / Scope
    this._wireSequencerSync();
    this._topControls.addEventListener("fx-layout-change", () => this._masonry.schedule());
    this._masonry.observe(this._topControls);
  }

  /**
   * Visualization band (`static SCOPE`, on by default; false opts out):
   * <wam-instrument-scope> in its own section after Seq, matching the header's
   * Ctrl / FX / Seq / Scope toggle order.
   */
  _mountScope() {
    this._scope ??= document.createElement("wam-instrument-scope");
    if (!this._scopeSection) {
      this._scopeSection = document.createElement("div");
      this._scopeSection.className = "wam-section-scope";
      this._scopeSection.addEventListener("pointerdown", () => this._focusPreservingLayout());
      this._seqSection.after(this._scopeSection);
    }
    this._scopeSection.appendChild(this._scope);
    this._scope.bind(this);
    // Starts with the rest of the panel: hidden until the track is opened.
    this._applyTopSectionPart("scope", !this._topSection.hasAttribute("data-hidden"));
  }

  _initChannelStrip(instrument, ctx, options) {
    const initialVol = options.initialVolume ?? instrument.volume;
    this._channel = new Channel(ctx, { volume: initialVol });
    this._trackName = String(options.trackName ?? "").trim().slice(0, 40);
    const strip = createChannelStrip(this, {
      title: options.title || this._defaultTitle(),
      channel: this._channel,
      initialVol,
      initialPan: 0,
      noCollapse: false,
      onRemove: options.onRemove ?? null,
      onMove: options.onMove ?? null,
      onCopyJson: options.onCopyJson ?? null,
      onRename: (name) => {
        this._trackName = name;
        this._emitChange();
      },
    });
    this._moveUpBtn = strip.moveUpBtn;
    this._moveDownBtn = strip.moveDownBtn;
    this._dragHandle = strip.dragHandle;
    this._setStripTrackName = strip.setTrackName;
    if (this._trackName) strip.setTrackName(this._trackName);
    this._stripEl = strip.strip;

    if (CHANNEL_STRIP_COLLAPSED_DEFAULT) this.setAttribute("data-collapsed", "");
    if (!this._collapseWired) {
      this._collapseWired = true;
      this.addEventListener(Events.STRIP_COLLAPSE_TOGGLE, (e) => {
        if (!this.hasAttribute("data-collapsed") && e.detail?.onWaveform) return;
        // Open but not focused (e.g. restored open from a song): a click activates it
        // instead of collapsing what looks like the current track.
        if (this.hasAttribute("data-collapsed") || !this.focused) {
          this.dispatchEvent(new CustomEvent(Events.INSTRUMENT_FOCUS, { bubbles: true, detail: { controls: this } }));
          // The app's focus handler has usually opened it already.
          if (this.collapsed) this.openPanels();
          if (!this.classList.contains("wam-focused")) this.scrollIntoView({ behavior: "smooth", block: "start" });
        } else {
          this.closePanels();
        }
      });
    }

    this._muteHandle = {
      isMuted: strip.isMuted,
      setMuted: strip.setMuted,
      toggleMuted: strip.toggleMuted,
      setPreMuteVolume: strip.setPreMuteVolume,
      setVolume: strip.setVolume,
      getVolume: strip.getVolume,
    };
    this._soloHandle = {
      isSoloed: strip.isSoloed,
      setSoloed: strip.setSoloed,
      applySoloSuppress: strip.applySoloSuppress,
    };
    WebAudioControlsBase._soloInstances.add(this);
    this.addEventListener(Events.SOLO_CHANGE, () => WebAudioControlsBase._applySolo());
    this._channelStripVolSlider = strip.volSlider;
    this._sliders["volume"] = strip.volSlider;
    this._panSlider = strip.panSlider;
    this._wireInputLearn(strip.volSlider, "volume");
    if (strip.panSlider) {
      this._sliders["pan"] = strip.panSlider;
      this._wireInputLearn(strip.panSlider, "pan");
    }

    for (const h of this._jamKeyHandlers) document.removeEventListener("keydown", h);
    this._jamKeyHandlers = [];

    const mkToggle = (label, tooltip, panel) => {
      const btn = document.createElement("button");
      btn.className = "wam-toggle-btn";
      btn.textContent = label;
      btn.dataset.panel = panel;
      btn.setAttribute("data-tooltip", tooltip);
      return btn;
    };
    // Same order as the panel: Ctrl sections, FX, Seq; then the scope band.
    this._ctrlBtn = mkToggle("Ctrl", "Show/hide instrument parameters", "ctrl");
    this._fxBtn = mkToggle("FX", "Show/hide effects chain", "fx");
    this._seqBtn = mkToggle("Seq", "Show/hide step sequencer", "seq");
    const scopeBtn = mkToggle("Scope", "Show/hide the instrument scope", "scope");
    if (this.constructor.SCOPE) {
      this._scopeBtn = scopeBtn;
    } else {
      // Invisible placeholder: keeps the toggle columns lined up down the rack.
      this._scopeBtn = null;
      scopeBtn.dataset.placeholder = "";
      scopeBtn.disabled = true;
      scopeBtn.tabIndex = -1;
      scopeBtn.setAttribute("aria-hidden", "true");
      scopeBtn.removeAttribute("data-tooltip");
    }
    strip.navGroup.append(this._ctrlBtn, this._fxBtn, this._seqBtn, scopeBtn);

    const waveform = document.createElement("wam-waveform");
    strip.vizGroup.appendChild(waveform);
    this._buildStripActions(strip.jamGroup, options);
    this._buildTriggerLed(strip.jamGroup);
    this._attachInputLearn();
    return { strip, waveform };
  }

  /**
   * Small LED beside the jam button(s) that flashes on every note this track
   * plays (Events.TRIGGER), so activity reads even with the panel collapsed.
   * The flash is delayed to the note's audio time (triggers fire at schedule time).
   */
  _buildTriggerLed(group) {
    if (!group.children.length) return; // no jam buttons (e.g. vocoder): keep the slot empty
    const led = document.createElement("span");
    led.className = "wam-trigger-led";
    led.setAttribute("aria-hidden", "true");
    group.appendChild(led);
    this._triggerLed = led;
    if (this._triggerLedWired) return;
    this._triggerLedWired = true;
    this.addEventListener(Events.TRIGGER, (e) => {
      if (e.target !== this) return;
      const now = this._ctx?.currentTime;
      const at = e.detail?.note?.time;
      const delayMs = Number.isFinite(at) && Number.isFinite(now) ? Math.max(0, (at - now) * 1000) : 0;
      const vel = e.detail?.velocity ?? 1;
      setTimeout(() => {
        const el = this._triggerLed;
        if (!el?.isConnected) return;
        el.style.setProperty("--led-level", String(0.45 + 0.55 * vel));
        el.classList.remove("wam-trigger-led-on");
        void el.offsetWidth; // restart the fade
        el.classList.add("wam-trigger-led-on");
      }, delayMs);
    });
  }

  _initSections() {
    this._topSection = document.createElement("div");
    this._topSection.className = "wam-section-top";
    this._topSection.setAttribute("data-hide-ctrl", "");
    this._topSection.setAttribute("data-hide-fx", "");
    this._topSection.setAttribute("data-hidden", "");
    this.appendChild(this._topSection);

    this._topControls = document.createElement("div");
    this._topControls.className = "wam-controls";
    this._topSection.appendChild(this._topControls);

    this._seqSection = document.createElement("div");
    this._seqSection.className = "wam-section-seq";
    this._seqSection.setAttribute("data-hidden", "");
    this.appendChild(this._seqSection);

    this._seqControls = document.createElement("div");
    this._seqControls.className = "wam-controls";
    this._seqSection.appendChild(this._seqControls);

    const syncCollapsed = () => {
      this.collapsed = this._topSection.hasAttribute("data-hidden") && this._seqSection.hasAttribute("data-hidden") && !this._scope?.open && !this.modOpen;
    };
    const focusIfOpening = () => this._focusPreservingLayout();
    this._topSection.addEventListener("pointerdown", () => focusIfOpening());
    this._seqSection.addEventListener("pointerdown", () => focusIfOpening());
    this._seqBtn.addEventListener("click", () => {
      const nowHidden = this._seqSection.hasAttribute("data-hidden");
      this._seqSection.toggleAttribute("data-hidden", !nowHidden);
      this._seqBtn.toggleAttribute("data-active", nowHidden);
      if (nowHidden) {
        focusIfOpening();
        flashPanel(this._seqSection);
      }
      syncCollapsed();
      this._rememberPanels();
      this._emitChange();
    });
    this._ctrlBtn.addEventListener("click", () => {
      const opening = this._topSection.hasAttribute("data-hide-ctrl");
      this._applyTopSectionPart("ctrl", opening);
      if (opening) {
        focusIfOpening();
        if (this._ctrlBar) {
          flashPanel(this._ctrlBar);
          for (const { el } of this._ctrlStages.values()) {
            if (!el.hidden) flashPanel(el);
          }
        } else {
          flashPanel(this._topSection);
        }
      }
      syncCollapsed();
      this._rememberPanels();
      this._emitChange();
    });
    this._fxBtn.addEventListener("click", () => {
      const opening = this._topSection.hasAttribute("data-hide-fx");
      this._applyTopSectionPart("fx", opening);
      if (opening) {
        focusIfOpening();
        const fxBar = this._fxUnit?.querySelector?.("[data-fx-bar]");
        if (fxBar) {
          flashPanel(fxBar);
          for (const { el } of this._fxUnit?._stages?.values() ?? []) {
            if (!el.hidden) flashPanel(el);
          }
        } else {
          flashPanel(this._fxUnit ?? this._topSection);
        }
      }
      syncCollapsed();
      this._rememberPanels();
      this._emitChange();
    });
    this._scopeBtn?.addEventListener("click", () => {
      if (!this._scope) return;
      const opening = !this._scope.open;
      this._applyTopSectionPart("scope", opening);
      if (opening) {
        focusIfOpening();
        flashPanel(this._scopeSection);
      }
      syncCollapsed();
      this._rememberPanels();
      this._emitChange();
    });
  }

  _focusPreservingLayout() {
    if (this.focused) return;
    this.dispatchEvent(new CustomEvent(Events.INSTRUMENT_FOCUS, { bubbles: true, detail: { controls: this, preserveLayout: true } }));
  }

  _buildCtrlSectionBar(options = {}) {
    if (!this._topControls) return;
    const sections = [
      ...this._topControls.querySelectorAll(".wam-section:not([data-fx-section]):not([data-ctrl-bar])"),
    ];
    if (sections.length === 0) return;

    const { el: bar, controls: barCtrl } = createSection("Ctrl");
    bar.classList.add("wam-ctrl-bar");
    bar.setAttribute("data-ctrl-bar", "");
    const titleEl = bar.querySelector(".wam-title");
    if (titleEl) titleEl.remove();
    barCtrl.classList.add("wam-ctrl-bar-controls");

    const labelEl = document.createElement("span");
    labelEl.className = "wam-ctrl-bar-label";
    labelEl.textContent = "Ctrl";
    barCtrl.appendChild(labelEl);

    const usedIds = new Set();
    for (const sec of sections) {
      const title = sec.querySelector(".wam-title-text")?.textContent?.trim() || sec.querySelector(".wam-title")?.textContent?.trim() || "Section";
      const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section";
      let id = base;
      let n = 2;
      while (usedIds.has(id)) id = `${base}-${n++}`;
      usedIds.add(id);

      sec.dataset.ctrlStage = id;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wam-ctrl-pill";
      btn.dataset.ctrlStage = id;
      btn.textContent = title;
      btn.setAttribute("data-tooltip", `Show or hide ${title} controls`);
      btn.addEventListener("click", () => this.setCtrlSectionOpen(id, !this.isCtrlSectionOpen(id), { flash: true }));
      barCtrl.appendChild(btn);
      this._ctrlStages.set(id, { el: sec, btn });
    }

    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "wam-ctrl-pill wam-ctrl-pill-all";
    allBtn.setAttribute("data-ctrl-all", "");
    allBtn.textContent = "All";
    allBtn.setAttribute("data-tooltip", "Show or hide all instrument control sections");
    allBtn.addEventListener("click", () => {
      const allOpen = [...this._ctrlStages.values()].every((s) => !s.el.hidden);
      this.setAllCtrlSectionsOpen(!allOpen, { flash: true });
    });
    barCtrl.appendChild(allBtn);

    this._ctrlBar = bar;
    this._ctrlAllBtn = allBtn;
    this._topControls.prepend(bar);

    // Default: hide main Ctrl sections under tabs until opened (except in curation/Preset Lab mode)
    this.setAllCtrlSectionsOpen(!!options.curationMode);
  }

  isCtrlSectionOpen(id) {
    const entry = this._ctrlStages?.get(id);
    return Boolean(entry && !entry.el.hidden);
  }

  _syncCtrlAllBtn() {
    if (!this._ctrlAllBtn || !this._ctrlStages?.size) return;
    const allOpen = [...this._ctrlStages.values()].every((s) => !s.el.hidden);
    this._ctrlAllBtn.toggleAttribute("data-open", allOpen);
  }

  setCtrlSectionOpen(id, open, { flash = false } = {}) {
    const entry = this._ctrlStages?.get(id);
    if (!entry) return;
    const wasHidden = entry.el.hidden;
    entry.el.hidden = !open;
    entry.btn.toggleAttribute("data-open", !!open);
    this._syncCtrlAllBtn();
    this._masonry.schedule();
    if (flash && open && wasHidden) flashPanel(entry.el);
  }

  setAllCtrlSectionsOpen(open, { flash = false } = {}) {
    if (!this._ctrlStages) return;
    for (const { el, btn } of this._ctrlStages.values()) {
      const wasHidden = el.hidden;
      el.hidden = !open;
      btn.toggleAttribute("data-open", !!open);
      if (flash && open && wasHidden) flashPanel(el);
    }
    this._syncCtrlAllBtn();
    this._masonry.schedule();
  }

  _buildSeqSectionBar(options = {}) {
    if (!this._seqControls) return;
    const sections = [...this._seqControls.querySelectorAll(".wam-section:not([data-seq-bar])")];
    if (sections.length === 0) return;

    const { el: bar, controls: barCtrl } = createSection("Seq");
    bar.classList.add("wam-ctrl-bar");
    bar.setAttribute("data-seq-bar", "");
    const titleEl = bar.querySelector(".wam-title");
    if (titleEl) titleEl.remove();
    barCtrl.classList.add("wam-ctrl-bar-controls");

    const labelEl = document.createElement("span");
    labelEl.className = "wam-ctrl-bar-label";
    labelEl.textContent = "Seq";
    barCtrl.appendChild(labelEl);

    const usedIds = new Set();
    for (const sec of sections) {
      const title = sec.querySelector(".wam-title-text")?.textContent?.trim() || sec.querySelector(".wam-title")?.textContent?.trim() || "Section";
      const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section";
      let id = base;
      let n = 2;
      while (usedIds.has(id)) id = `${base}-${n++}`;
      usedIds.add(id);

      sec.dataset.seqStage = id;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wam-ctrl-pill";
      btn.dataset.seqStage = id;
      btn.textContent = title;
      btn.setAttribute("data-tooltip", `Show or hide ${title} controls`);
      btn.addEventListener("click", () => this.setSeqSectionOpen(id, !this.isSeqSectionOpen(id), { flash: true }));
      barCtrl.appendChild(btn);
      this._seqStages.set(id, { el: sec, btn });
    }

    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "wam-ctrl-pill wam-ctrl-pill-all";
    allBtn.setAttribute("data-seq-all", "");
    allBtn.textContent = "All";
    allBtn.setAttribute("data-tooltip", "Show or hide all sequence sections");
    allBtn.addEventListener("click", () => {
      const allOpen = [...this._seqStages.values()].every((s) => !s.el.hidden);
      this.setAllSeqSectionsOpen(!allOpen, { flash: true });
    });
    barCtrl.appendChild(allBtn);
    this._seqBar = bar;
    this._seqAllBtn = allBtn;

    const first = this._seqControls.firstElementChild;
    if (first) this._seqControls.insertBefore(bar, first);
    else this._seqControls.appendChild(bar);

    // Default: Steps open, the others closed. (Steps is last in the group; panels
    // without one open their first section.)
    const openId = this._seqStages.has("steps") ? "steps" : [...this._seqStages.keys()][0];
    for (const [id] of this._seqStages) {
      this.setSeqSectionOpen(id, id === openId);
    }
  }

  isSeqSectionOpen(id) {
    const entry = this._seqStages?.get(id);
    return Boolean(entry && !entry.el.hidden);
  }

  _syncSeqAllBtn() {
    if (!this._seqAllBtn || !this._seqStages?.size) return;
    const allOpen = [...this._seqStages.values()].every((s) => !s.el.hidden);
    this._seqAllBtn.toggleAttribute("data-open", allOpen);
  }

  setSeqSectionOpen(id, open, { flash = false } = {}) {
    const entry = this._seqStages?.get(id);
    if (!entry) return;
    const wasHidden = entry.el.hidden;
    entry.el.hidden = !open;
    entry.btn.toggleAttribute("data-open", !!open);
    this._syncSeqAllBtn();
    this._masonry.schedule();
    if (flash && open && wasHidden) flashPanel(entry.el);
  }

  setAllSeqSectionsOpen(open, { flash = false } = {}) {
    if (!this._seqStages) return;
    for (const { el, btn } of this._seqStages.values()) {
      const wasHidden = el.hidden;
      el.hidden = !open;
      btn.toggleAttribute("data-open", !!open);
      if (flash && open && wasHidden) flashPanel(el);
    }
    this._syncSeqAllBtn();
    this._masonry.schedule();
  }
  _makeSliderFactory(instrument) {
    return (defOrParam, overrides = null) => {
      let def = defOrParam;
      if (typeof defOrParam === "string") {
        const found =
          (this.constructor.SLIDER_DEFS || []).find((d) => d.param === defOrParam) ?? this._schemaParam(defOrParam);
        if (!found) throw new Error(`[WAM] mkSlider: no SLIDER_DEFS or PARAMS entry for "${defOrParam}"`);
        def = overrides ? { ...found, ...overrides } : found;
      }
      return isNumeric(def) ? this._makeNumericControl(def, instrument) : this._makeParamControl(def);
    };
  }

  _wireControlInput() {
    const seqParamMap = { seqSwing: "swing", seqJitter: "jitter", seqVelVar: "velVar" };
    const handleInput = (e) => {
      if (!this._instrument) return;
      const { param, value } = e.detail;
      if (seqParamMap[param]) {
        e.stopPropagation();
        this._seqPanel?.setHumanizeParam(seqParamMap[param], value);
      } else if (param === "volume") {
        this._channel.volume = value;
        e.stopPropagation();
      } else if (param === "pan") {
        this._channel.pan = value;
        e.stopPropagation();
      } else {
        this._onSliderInput(param, value);
      }
      this._emitChange();
    };
    this.addEventListener(Events.KNOB_INPUT, handleInput);
    this.addEventListener(Events.SLIDER_INPUT, handleInput);
  }

  _wireSequencerSync() {
    const seq = this._seqPanel.seq;
    if (!seq) return;
    seq.addEventListener(Events.STEP_CHANGE, (e) => {
      if (e.detail.rotated) return;
      const { index, step } = e.detail;
      if (index !== undefined && step) {
        const newSteps = [...this._instrument.steps];
        const nextStep = { ...(newSteps[index] ?? {}), ...step };
        if (!("length" in step)) delete nextStep.length;
        if (!("locks" in step)) delete nextStep.locks;
        else if (step.locks) nextStep.locks = { ...step.locks };
        newSteps[index] = nextStep;
        this._instrument.steps = newSteps;
      }
    });
    this._instrument.addEventListener(Events.STEPS_CHANGED, (e) => {
      seq.steps = e.detail.steps;
      this._seqPanel.syncPatternEdit();
    });
  }

  // ---- Subclass hooks ----

  /**
   * Build the instrument-specific controls (sections, sequencer, action buttons).
   * Called during bind() after the expanded panel is created.
   * @param {HTMLElement} controls  The .wam-controls div inside the expanded panel
   * @param {HTMLElement} expanded  The .wam-expanded div (for appending sequencer etc.)
   * @param {function} mkSlider     Factory: mkSlider({ param, label, min, max, step, scale? }) → HTMLElement
   * @param {AudioContext} ctx
   * @param {object} options        The full options passed to bind()
   */
  _buildControls(controls, expanded, mkSlider, ctx, options) {
    // Override in subclass
  }

  /**
   * Inject buttons into the always-visible channel strip.
   * Default: single quantized jam trigger. Override in subclass (e.g. loop player).
   *
   * Key-learn: hold the jam button and press any key to bind it as the jam shortcut.
   */
  _buildStripActions(strip, options = {}) {
    const btn = document.createElement("button");
    btn.className = "wam-jam-btn";
    btn.dataset.uiSound = "off"; // jamming plays the instrument; no UI click on top
    // Fire on press, not click (multi-touch, no lift delay) — see wireJamPress.
    wireJamPress(btn, () => this._queueJam());
    strip.appendChild(btn);
    this._jamBtn = btn;

    // Single jam binding from any source. Default: the instrument's jam key,
    // expressed as a keyboard binding so it flows through the same input path.
    const key = options.jamKey ?? this._defaultJamKey();
    this._jamBinding = options.jamMidi ?? (key ? { source: "keyboard", key: String(key).toLowerCase() } : null);
    this._updateJamLabel();

    // Learn: hold the button, then press any key / move any control. The actual
    // binding is captured in _handleControlInput (which sees every source);
    // here we just toggle the learning flag + visual.
    const stopLearn = () => {
      if (!this._jamLearning) return;
      this._jamLearning = false;
      btn.classList.remove("wam-jam-learning");
    };
    this._stopJamLearn = stopLearn;

    if (INPUT_LEARN_GESTURES_ENABLED) {
      btn.addEventListener("pointerdown", () => {
        this._jamLearning = true;
        btn.classList.add("wam-jam-learning");
      });
      btn.addEventListener("pointerup", stopLearn);
      btn.addEventListener("pointercancel", stopLearn);
      btn.addEventListener("pointerleave", stopLearn);
    }
  }

  get _learnRegistry() {
    // FX controls share the host's MIDI learn and auto-map bindings. Their
    // bubbled knob-input events are applied by the FX unit's chain listener.
    const fx = {};
    for (const control of this._fxUnit?.querySelectorAll?.("wam-knob[param], wam-filter-sweep[param]") ?? []) {
      const param = control.getAttribute("param");
      if (param) fx[param] = control;
    }
    const humanizeKnobs = this._seqPanel?._humanizeKnobs ?? {};
    const humanizeParamKeys = { swing: "seqSwing", jitter: "seqJitter", velVar: "seqVelVar" };
    const humanize = {};
    for (const [key, knob] of Object.entries(humanizeKnobs)) {
      humanize[humanizeParamKeys[key] ?? key] = knob;
    }
    return { ...this._sliders, ...fx, ...humanize };
  }

  /** Handle a non-pan slider value change. Default: set on instrument. */
  _onSliderInput(param, value) {
    this._instrument[param] = value;
    // Sync registered select value
    const sel = this._selects[param];
    if (sel) sel.el.value = value;
    // Sync registered toggle state
    this._setToggleState(param, !!value);
  }

  /** Sync non-slider controls after preset change (wave buttons, selects, etc.). */
  _syncExtraControls() {}

  /**
   * Register a <select> element for a given param.
   * Wires up change → knob-input dispatch automatically.
   * @param {string} param  The instrument property name
   * @param {HTMLSelectElement} el  The <select> element
   * @param {{ parse?: function }} [opts]  Optional value parser (e.g. parseFloat)
   */
  _registerSelect(param, el, { parse } = {}) {
    this._selects[param] = { el, parse };
    this._trackChoiceDefault(param);
    el.dataset.wamParam = param; // undo-recorder skips these: KNOB_INPUT already records them
    el.addEventListener("change", () => {
      const raw = el.value;
      const value = parse ? parse(raw) : raw;
      el.dispatchEvent(
        new CustomEvent("knob-input", {
          bubbles: true,
          detail: { param, value },
        }),
      );
    });
  }

  /**
   * Register a toggle button for a given param.
   * Wires up click → knob-input dispatch automatically.
   * @param {string} param  The instrument property name
   * @param {HTMLElement} el  The toggle button element
   * @param {string|null} [activeClass]  CSS class toggled on active state (default: "wam-wave-active");
   *   null → the `data-active` attribute (the .wam-toggle-btn style)
   * @param {{ labels?: [string, string] }} [opts]  labels: [on, off] button text
   */
  _registerToggle(param, el, activeClass = "wam-wave-active", { labels = null } = {}) {
    this._toggles[param] = { el, activeClass, labels };
    this._trackChoiceDefault(param);
    el.addEventListener("click", () => {
      const newVal = !this._instrument[param];
      el.dispatchEvent(
        new CustomEvent("knob-input", {
          bubbles: true,
          detail: { param, value: newVal },
        }),
      );
    });
  }

  // ---- Modified indicator for selects / toggles (see ui/modified-state.js) ----

  /** Remember a select/toggle's starting value and keep its modified mark current. */
  _trackChoiceDefault(param) {
    (this._initialValues ??= {})[param] ??= this._instrument?.[param];
    if (!this._choiceModifiedWired) {
      this._choiceModifiedWired = true;
      // Handlers set the instrument synchronously during dispatch; re-check once they're done.
      this.addEventListener("knob-input", () => this._scheduleChoiceRefresh());
    }
    this._scheduleChoiceRefresh();
  }

  _scheduleChoiceRefresh() {
    if (this._choiceRefreshQueued) return;
    this._choiceRefreshQueued = true;
    queueMicrotask(() => {
      this._choiceRefreshQueued = false;
      this._refreshChoiceModified();
    });
  }

  /** Reset baseline for a select/toggle: the loaded preset's value, else its starting value. */
  _choiceDefault(param) {
    const preset = this._presetPanel?.presetValue?.(param);
    return preset !== undefined ? preset : this._initialValues?.[param];
  }

  /**
   * Mark each registered select / toggle (and its .wam-ctrl wrapper, whose label
   * lights up) with `data-modified` when the instrument's value differs from its default.
   */
  _refreshChoiceModified() {
    if (!this._instrument) return;
    const mark = (param, el, isBool) => {
      const def = this._choiceDefault(param);
      const has = def !== undefined && def !== null;
      const cur = this._instrument[param];
      const modified = has && (isBool ? !!cur !== !!def : String(cur) !== String(def));
      for (const node of [el, el.closest?.(".wam-ctrl")]) {
        if (!node) continue;
        node.toggleAttribute("data-has-default", has);
        node.toggleAttribute("data-modified", modified);
      }
    };
    for (const [param, { el }] of Object.entries(this._selects ?? {})) mark(param, el, false);
    for (const [param, { el }] of Object.entries(this._toggles ?? {})) mark(param, el, true);
  }

  // ---- FX unit ----

  /** Create and return the FX unit element. Override to return null (808). */
  _createFxUnit(fxSection, ctx, options) {
    const fxUnit = document.createElement("wam-fx-unit");
    fxSection.appendChild(fxUnit);
    fxUnit.init(ctx, {
      title: this._fxTitle(),
      bpm: options.fx?.bpm ?? 120,
      ...options.fx,
    });
    return fxUnit;
  }

  // ---- Audio routing ----

  /** Wire instrument → FX → _preFader → _out → _pan, plus waveform + meter analysers. */
  _setupRouting(instrument, ctx, strip, waveform, color) {
    const ch = this._channel;
    ch.setFx(this._fxUnit?.chain ?? null);
    // Muted for a while: LFOs and step locks let go (their FX get unplugged); on wake, pick up what's playing.
    ch.onRest = (resting) => {
      if (!resting) return this._skippedNotes.resume(ctx.currentTime);
      this._fxUnit?.chain?.clearStepLocks?.();
      this._releaseMods?.();
    };
    ch.attach(instrument);
    // Aliases kept for existing readers (bus taps, analysis bus, connect()).
    this._preFader = ch.preFader; // post-FX, pre-volume/mute — bus sends tap here
    this._out = ch.post; // post-fader (meters / waveform)
    this._pan = ch.panner;

    const analyser = ctx.createAnalyser();
    this._analyser = analyser;
    const meterAnalyser = ctx.createAnalyser();
    meterAnalyser.fftSize = 256;
    ch.post.connect(meterAnalyser);
    this._meterAnalyser = meterAnalyser;
    strip.meter?.setAnalyser(meterAnalyser);
    waveform.init(analyser, color, { fixed: true });
    this._loadChip = null;
    this._stripWave = waveform;
    this._stripVizGroup = strip.vizGroup;
    ch.post.connect(analyser);
    this._syncStripWave();
  }

  /** AnalyserNode tapping post-fader track output for mixer level meters & analysis bus. */
  get meterAnalyser() {
    return this._meterAnalyser ?? null;
  }

  /** Post-FX, pre-volume tap point. Connect bus sends here so muting doesn't kill the tap. */
  get preFaderOutput() {
    return this._preFader;
  }

  /** A bus tap (post-FX, pre-volume) that keeps this track running while something listens to it, muted or not. */
  createTap() {
    return this._channel.createTap();
  }

  /** Show/hide one section and sync its toggle button's active state. */
  _applyPanel(section, btn, visible) {
    if (!section || !btn) return;
    section.toggleAttribute("data-hidden", !visible);
    btn.toggleAttribute("data-active", visible);
  }

  /**
   * Show/hide one part of the panel (the Ctrl sections or the FX unit in the
   * shared top row, or the scope band in its own section after Seq) and sync
   * its toggle button. data-hidden on the top row is derived: the row
   * (border/padding) only fully collapses once Ctrl and FX are both hidden.
   * @param {"ctrl"|"fx"|"scope"} kind
   * @param {boolean} visible
   */
  _applyTopSectionPart(kind, visible) {
    if (!this._topSection) return;
    if (kind === "scope") {
      if (!this._scope) return;
      this._scope.open = visible;
      this._scopeSection?.toggleAttribute("data-hidden", !visible);
      this._scopeBtn?.toggleAttribute("data-active", visible);
      return;
    }
    const attr = kind === "ctrl" ? "data-hide-ctrl" : "data-hide-fx";
    const btn = kind === "ctrl" ? this._ctrlBtn : this._fxBtn;
    this._topSection.toggleAttribute(attr, !visible);
    btn?.toggleAttribute("data-active", visible);
    const allHidden = this._topSection.hasAttribute("data-hide-ctrl") && this._topSection.hasAttribute("data-hide-fx");
    this._topSection.toggleAttribute("data-hidden", allHidden);
    this._masonry.schedule();
  }

  /**
   * Show or hide all sections (Ctrl + FX + scope row, Seq) at once. Opening a
   * track goes through openPanels(), which brings back the ones you had open.
   */
  setAllPanels(visible) {
    this._applyTopSectionPart("ctrl", visible);
    this._applyTopSectionPart("fx", visible);
    this._applyTopSectionPart("scope", visible);
    this._applyPanel(this._seqSection, this._seqBtn, visible);
    // MOD follows the panel too; expanding opens it only when the track has LFOs.
    this._setModOpen?.(visible && (this._mods?.list.length ?? 0) > 0);
  }

  /** Which panels are showing right now. */
  _panelState() {
    return {
      ctrl: !this._topSection?.hasAttribute("data-hide-ctrl"),
      fx: !this._topSection?.hasAttribute("data-hide-fx"),
      seq: !this._seqSection?.hasAttribute("data-hidden"),
      ...(this._scope ? { scope: !!this._scope.open } : {}),
      ...(this._modSection ? { mod: this.modOpen } : {}),
    };
  }

  /**
   * Remember the panels as the user just left them, for the next openPanels().
   * Called from the header toggles only, so views opened by hardware (LCXL page
   * reveal) or by another track taking focus don't count. Closing the last panel
   * by hand forgets: the next open starts from DEFAULT_PANELS again.
   */
  _rememberPanels() {
    this._panelMemory = this.hasOpenSections ? this._panelState() : null;
  }

  /** Open the track: the panels it had open last time, or DEFAULT_PANELS the first time. */
  openPanels() {
    const want = this._panelMemory ?? DEFAULT_PANELS;
    this._applyTopSectionPart("ctrl", !!want.ctrl);
    this._applyTopSectionPart("fx", !!want.fx);
    this._applyTopSectionPart("scope", !!want.scope);
    this._applyPanel(this._seqSection, this._seqBtn, !!want.seq);
    this._setModOpen?.(!!want.mod);
    this.collapsed = false;
  }

  /** Close the track; openPanels() brings the same panels back. */
  closePanels() {
    this.setAllPanels(false);
    this.collapsed = true;
  }

  /**
   * Reveal only the Ctrl / FX sections containing `params` (e.g. the active LCXL auto-map page).
   * Switches between the Ctrl and FX halves of the top panel and toggles individual section pills
   * without altering Seq visibility.
   */
  revealMappedControls(params, { scope = "auto" } = {}) {
    if (!params) return false;
    const ctrlIds = new Set();
    const fxIds = new Set();
    const resolveCtrlEl = (param) =>
      this._sliders?.[param] ?? this._selects?.[param]?.el ?? this._toggles?.[param]?.el ?? null;
    const resolveFxEl = (param) => this._fxUnit?._learnRegistry?.[param] ?? null;

    for (const param of params) {
      let el = null;
      if (scope === "ctrl") {
        el = resolveCtrlEl(param);
      } else if (scope === "fx") {
        el = resolveFxEl(param);
      } else {
        el = resolveCtrlEl(param) ?? resolveFxEl(param) ?? this._learnRegistry?.[param] ?? null;
      }
      const sec = el?.closest?.(".wam-section[data-ctrl-stage], .wam-section[data-fx-stage]");
      if (!sec) continue;
      if (sec.dataset.ctrlStage && scope !== "fx") ctrlIds.add(sec.dataset.ctrlStage);
      if (sec.dataset.fxStage && scope !== "ctrl") fxIds.add(sec.dataset.fxStage);
    }
    if (!ctrlIds.size && !fxIds.size) return false;

    const showCtrl = ctrlIds.size > 0;
    const showFx = fxIds.size > 0;
    this._applyTopSectionPart("ctrl", showCtrl);
    this._applyTopSectionPart("fx", showFx);
    this.collapsed = false;

    if (showCtrl && this._ctrlStages?.size) {
      for (const id of this._ctrlStages.keys()) {
        this.setCtrlSectionOpen(id, ctrlIds.has(id));
      }
    }
    if (showFx && this._fxUnit?._stages?.size) {
      for (const id of this._fxUnit._stages.keys()) {
        this._fxUnit.setStageOpen(id, fxIds.has(id));
      }
      this._fxUnit._syncStageIndicators();
    }
    this._masonry?.schedule?.();
    return true;
  }

  /**
   * Channel-strip collapse state. Setting it keeps the collapse layer
   * (`data-collapsed`) in sync with focus-driven expansion, so the strip click
   * and the app's focus handler never disagree about whether a panel is open.
   */
  /** True when any of Ctrl / FX / Seq / Scope / Mod is showing. */
  get hasOpenSections() {
    const top = this._topSection;
    return !!(
      (top && (!top.hasAttribute("data-hide-ctrl") || !top.hasAttribute("data-hide-fx"))) ||
      (this._seqSection && !this._seqSection.hasAttribute("data-hidden")) ||
      this._scope?.open ||
      this.modOpen
    );
  }

  get collapsed() {
    return this.hasAttribute("data-collapsed");
  }

  set collapsed(v) {
    this.toggleAttribute("data-collapsed", !!v);
    this._syncStripWave();
  }

  /**
   * The header waveform only exists while the track is open: a collapsed track
   * has no canvas to draw and no analyser to feed (its Trigger LED still blinks).
   */
  _syncStripWave() {
    if (!this._stripWave) return;
    const show = !this.collapsed;
    if (show === (this._stripWave.parentNode === this._stripVizGroup)) return;
    if (show) {
      this._channel.post.connect(this._analyser);
      this._stripVizGroup.appendChild(this._stripWave);
    } else {
      this._stripWave.remove();
      try { this._channel.post.disconnect(this._analyser); } catch {}
    }
  }

  /**
   * Show this track's share of the song's audio load in its header (Health panel
   * open), in the waveform's place. Null removes it.
   * @param {{ rel: number, share: number, heavy: boolean, title: string }|null} load  `rel`: 0–1 of the heaviest track
   */
  setLoadShare(load) {
    if (!load) {
      this._loadChip?.remove();
      this._loadChip = null;
      return;
    }
    if (!this._loadChip) {
      this._loadChip = document.createElement("span");
      this._loadChip.className = "wam-strip-load";
      this._loadChip.setAttribute("role", "img");
      this._stripVizGroup?.prepend(this._loadChip);
    }
    const chip = this._loadChip;
    chip.style.setProperty("--load", String(load.rel));
    chip.toggleAttribute("data-heavy", !!load.heavy);
    chip.textContent = `${Math.round(load.share * 100)}%`;
    chip.title = load.title;
    chip.setAttribute("aria-label", load.title);
  }

  connect(node) {
    (this._pan ?? this._out)?.connect(node.input ?? node);
    return this;
  }

  /** Forward the host track's bus id to the FX sidechain picker so it can't sidechain off itself. */
  setSidechainHostId(id) {
    this._fxUnit?.setSidechainHostId?.(id);
  }

  /**
   * Permanent teardown when the track is removed. Everything that could keep the
   * track's audio graph rendering, or reachable from page-wide objects, lets go
   * here: a removed track that lingers still costs audio-thread time.
   */
  disconnect() {
    this._presetPanel?.destroy();
    this._seqPanel?.disconnect();
    this._instrument?.destroy?.();
    this._fxUnit?.destroy?.();
    this._channel?.destroy();
    for (const n of [this._pan, this._out, this._analyser, this._meterAnalyser]) {
      try { n?.disconnect(); } catch {}
    }
  }
}

// Feature methods live in ./controls/*.js (Phase 3 split); install them onto
// the base prototype. Subclasses still override any of them normally.
// Before the input-learn mixin: it only fills in methods the class lacks, and
// JamControls overrides _handleControlInput / _onInputExtra.
installMethods(WebAudioControlsBase, [SequencerUI, Playback, EvolveControls, JamControls, PresetControls, SoundDesignControls, SerializationControls, ParamControls, ModControls]);
applyInputLearnMixin(WebAudioControlsBase);

// Re-export UI helpers for subclass use
export { createSection, createCtrl, enumStack, wireJamPress };
