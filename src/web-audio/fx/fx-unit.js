/**
 * WebAudioFxUnit — reusable effects web component (reverb + delay + chorus + filter).
 *
 * UI for an FxChain (fx-chain.js — the audio). Composed from standalone FX classes:
 *   - WebAudioFxReverb     (convolution reverb with wet/dry)
 *   - WebAudioFxDelay      (dub-style delay with BPM sync, feedback filter, LFO)
 *   - WebAudioFxChorus     (multi-voice chorus with stereo spread)
 *   - WebAudioFxFilter     (combined HP + LP with shared Q)
 *   - WebAudioFxCompressor (sidechain ducking compressor — off until a source is picked)
 *
 * Audio chain (serial):
 *   in → filter → delay → chorus → reverb → compressor → out
 * Each stage handles its own dry/wet internally.
 *
 * Usage:
 *   const fx = document.createElement("wam-fx-unit");
 *   parentEl.appendChild(fx);
 *   fx.init(ctx, { bpm: 128, reverbWet: 0.15, delayInterval: 0.75 });
 *   synth.connect(fx);
 *   fx.connect(ctx.destination);
 *   fx.bpm = 140; // live BPM update
 */

import "../ui/slider.js";
import "../ui/filter-sweep.js";
import { injectThemeCSS } from "../ui/theme-css.js";
import "../ui/instrument-source-picker.js";
import { FxChain, FX_DEFAULTS, FX_STAGE_IDS } from "./fx-chain.js";
import { undoHistory } from "../global/undo-history.js";
import { recordAction } from "../global/undo-recorder.js";
import { injectControlsCSS, createSection, createCtrl, enumStack, flashPanel } from "../ui/controls-factory.js";

const EQ_MIN_HZ = 20;
const EQ_MAX_HZ = 20000;
const EQ_GRAPH_FREQS = Float32Array.from({ length: 96 }, (_, i) => {
  const t = i / 95;
  return EQ_MIN_HZ * Math.pow(EQ_MAX_HZ / EQ_MIN_HZ, t);
});

const STAGE_DEFAULTS = {
  eq: {
    eqBypass: 0,
    eqLowGain: 0,
    eqLowFreq: 120,
    eqMidGain: 0,
    eqMidFreq: 1000,
    eqMidQ: 1,
    eqHighGain: 0,
    eqHighFreq: 6000,
  },
  wah: {
    wahBypass: 0,
    wahWet: 0,
    wahBaseFreq: 320,
    wahSensitivity: 0.65,
    wahQ: 6,
    wahLfo: 0,
    wahRate: 1.5,
  },
  phaser: {
    phaserBypass: 0,
    phaserWet: 0,
    phaserRate: 0.4,
    phaserDepth: 0.7,
    phaserFeedback: 0.4,
    phaserCenter: 900,
    phaserSpread: 1,
  },
  tremolo: {
    tremoloBypass: 0,
    tremoloDepth: 0,
    tremoloRate: 4,
    tremoloSync: 0,
    tremoloDiv: 3,
    tremoloShape: 0,
    tremoloSpread: 0,
  },
  reverb: {
    reverbBypass: 0,
    reverbWet: 0,
    reverbDecay: 2.5,
    reverbPreDelay: 0,
    reverbHpFreq: 80,
    reverbLpFreq: 8000,
    reverbDamping: 0.5,
    reverbWidth: 1,
  },
  delay: {
    delayBypass: 0,
    delayInterval: 0.75,
    delayFeedback: 0.35,
    delayMix: 0,
    delayFilterSweep: 0,
    delayModulation: 0,
    delayPingPong: 0,
  },
  chorus: {
    chorusBypass: 0,
    chorusVoices: 3,
    chorusRate: 0.8,
    chorusDepth: 0.5,
    chorusDelay: 10,
    chorusFeedback: 0,
    chorusWet: 0,
    chorusSpread: 1,
    chorusShape: 0,
  },
  filter: {
    filterBypass: 0,
    filterSweep: 0,
    filterQ: 0.7,
  },
  drive: {
    driveBypass: 0,
    driveMix: 0,
    driveAmount: 0.35,
    driveTone: 12000,
    driveMode: 0,
  },
  punch: {
    punchBypass: 0,
    punchMix: 0,
    punchThreshold: -18,
    punchRatio: 4,
    punchAttack: 15,
    punchRelease: 120,
    punchMakeup: 0,
  },
  width: {
    widthBypass: 0,
    widthAmount: 1,
    widthHaas: 0,
    widthMonoBass: 0,
    widthMonoFreq: 120,
  },
  sidechain: {
    sidechainBypass: 0,
    compAmount: 0.7,
    compAttack: 10,
    compRelease: 200,
    compSync: 0,
    compReleaseBeats: 3,
    compThreshold: 0.1,
    compSourceId: null,
  },
  limiter: {
    limiterBypass: 0,
    limiterEnabled: 0,
    limiterThreshold: -1.5,
    limiterDrive: 0,
  },
};

const NEUTRAL_FX = Object.assign({}, ...Object.values(STAGE_DEFAULTS));

export default class WebAudioFxUnit extends HTMLElement {
  static #cssInjected = false;

  /** Tempo-sync release divisions (see FxChain). */
  static RELEASE_DIVISIONS = FxChain.RELEASE_DIVISIONS;

  constructor() {
    super();
    this._ctx = null;
    /** @type {FxChain|null} the audio; this element is its UI */
    this.chain = null;
    this._sidechainPicker = null;
    this._stages = new Map(); // id → { el, btn, label, resetBtn }
    this._allowedStages = null;
    this._fxBar = null;
    this._fxAllBtn = null;
    this._eqCanvas = null;
    this._eqDrawCount = 0;
  }

  // Stage accessors (the UI code below reads these).
  get _eq() { return this.chain?.eq ?? null; }
  get _wah() { return this.chain?.wah ?? null; }
  get _phaser() { return this.chain?.phaser ?? null; }
  get _tremolo() { return this.chain?.tremolo ?? null; }
  get _reverb() { return this.chain?.reverb ?? null; }
  get _delay() { return this.chain?.delay ?? null; }
  get _chorus() { return this.chain?.chorus ?? null; }
  get _filter() { return this.chain?.filter ?? null; }
  get _compressor() { return this.chain?.compressor ?? null; }
  get _saturator() { return this.chain?.saturator ?? null; }
  get _punch() { return this.chain?.punch ?? null; }
  get _width() { return this.chain?.width ?? null; }
  get _limiter() { return this.chain?.limiter ?? null; }

  /** Controls exposed to the host's shared MIDI learn / auto-map layer. */
  get _learnRegistry() {
    const controls = {};
    for (const el of this.querySelectorAll("wam-knob[param], wam-filter-sweep[param]")) {
      controls[el.getAttribute("param")] = el;
    }
    return controls;
  }

  /**
   * @param {AudioContext} ctx
   * @param {object} [options]
   * @param {string}  [options.title="FX"]
   * @param {number}  [options.bpm=120]
   * @param {number}  [options.reverbDecay=2.5]
   * @param {number}  [options.reverbWet=0]
   * @param {number}  [options.reverbPreDelay=0]    ms (0–80)
   * @param {number}  [options.reverbHpFreq=80]     Hz
   * @param {number}  [options.reverbLpFreq=8000]   Hz
   * @param {number}  [options.delayInterval=0.75]   beat multiplier
   * @param {number}  [options.delayFeedback=0.35]
   * @param {number}  [options.delayMix=0]
   * @param {number}  [options.delayFilterSweep=0]    Bipolar -1..+1 (LP←0→HP) for feedback filter
   * @param {number}  [options.chorusVoices=3]
   * @param {number}  [options.chorusRate=0.8]
   * @param {number}  [options.chorusDepth=0.5]
   * @param {number}  [options.chorusDelay=10]
   * @param {number}  [options.chorusFeedback=0]
   * @param {number}  [options.chorusWet=0]
   * @param {number}  [options.chorusSpread=1]
   * @param {number}  [options.chorusShape='sine']
   * @param {number}  [options.filterSweep=0]  Bipolar sweep -1..+1 (LP←0→HP)
   * @param {number}  [options.filterQ=0.7]
   * @param {number}  [options.compAmount=0.7]     Sidechain duck depth (0–1)
   * @param {number}  [options.compAttack=10]      Sidechain attack (ms)
   * @param {number}  [options.compRelease=200]    Sidechain release (ms, used when Sync off)
   * @param {number}  [options.compSync=0]         Tempo-sync release (0/1)
   * @param {number}  [options.compReleaseBeats=3] Synced release division index (see RELEASE_DIVISIONS)
   * @param {number}  [options.compThreshold=0.1]  Key level (0–1) at which ducking begins
   */
  init(ctx, options = {}) {
    this._ctx = ctx;
    this._allowedStages = Array.isArray(options.stages) ? new Set(options.stages) : null;
    this.chain = new FxChain(ctx, options);

    // ---- UI ----
    WebAudioFxUnit._injectCSS();
    this._buildUI(options);
  }

  // ---- Properties ----

  set bpm(v) {
    if (this.chain) this.chain.bpm = v;
  }

  // ---- Routing ----

  get input() {
    return this.chain?.input ?? null;
  }

  connect(node) {
    this.chain.connect(node);
    return this;
  }

  /** Hide a bus instance from the sidechain source picker (the host track, to avoid self-feedback). */
  setSidechainHostId(id) {
    if (this._sidechainPicker) this._sidechainPicker.excludeId = id;
  }

  /** Tear down internal nodes. Called when the host channel is removed. */
  destroy() {
    this.chain?.destroy();
  }

  // ---- Serialization ----

  toJSON() {
    if (!this.chain) return null;
    const out = this.chain.toJSON();
    const src = this._sidechainPicker?.value;
    if (src) out.compSourceId = src;
    return out;
  }

  fromJSON(saved, { syncVisibility = true, resetDefaults = true } = {}) {
    if (!saved || !this.chain) return;
    // Legacy names/values → current (see FxChain.normalize); raw legacy values go straight to the chain.
    const { params: obj, legacy } = FxChain.normalize(saved);
    obj.compSourceId = saved.compSourceId;
    if (resetDefaults) {
      // Only reset omitted keys that currently differ from NEUTRAL_FX so idle lazy stages stay unallocated.
      const cur = this.chain.toFullJSON();
      for (const [k, defVal] of Object.entries(NEUTRAL_FX)) {
        if (k === "compSourceId") continue;
        if (!(k in obj) && cur[k] != null && Math.abs(Number(cur[k]) - Number(defVal)) > 1e-6) {
          obj[k] = defVal;
        }
      }
      if (!("compSourceId" in saved) && this._sidechainPicker?.value) {
        obj.compSourceId = null;
      }
    }
    this.chain.applyLegacy(legacy);

    /** Set a knob/toggle value and dispatch its event so handleFxInput applies the change. */
    const restore = (param, value, selector) => {
      if (value == null) return;
      const numVal = typeof value === "number" ? value : parseFloat(value);
      const s = this.querySelector(selector || `wam-knob[param="${param}"]`);
      if (s) {
        s.value = value;
        s.dispatchEvent(
          new CustomEvent("knob-input", {
            bubbles: true,
            detail: { param, value: numVal },
          }),
        );
      } else if (Number.isFinite(numVal)) {
        this.chain.set(param, numVal);
      }
    };

    // EQ
    restore("eqLowGain", obj.eqLowGain);
    restore("eqLowFreq", obj.eqLowFreq);
    restore("eqMidGain", obj.eqMidGain);
    restore("eqMidFreq", obj.eqMidFreq);
    restore("eqMidQ", obj.eqMidQ);
    restore("eqHighGain", obj.eqHighGain);
    restore("eqHighFreq", obj.eqHighFreq);

    // Auto-Wah
    restore("wahWet", obj.wahWet);
    restore("wahBaseFreq", obj.wahBaseFreq);
    restore("wahSensitivity", obj.wahSensitivity);
    restore("wahQ", obj.wahQ);
    restore("wahLfo", obj.wahLfo);
    restore("wahRate", obj.wahRate);

    // Phaser
    restore("phaserWet", obj.phaserWet);
    restore("phaserRate", obj.phaserRate);
    restore("phaserDepth", obj.phaserDepth);
    restore("phaserFeedback", obj.phaserFeedback);
    restore("phaserCenter", obj.phaserCenter);
    restore("phaserSpread", obj.phaserSpread);

    // Tremolo
    restore("tremoloDepth", obj.tremoloDepth);
    restore("tremoloRate", obj.tremoloRate);
    restore("tremoloSync", obj.tremoloSync);
    restore("tremoloDiv", obj.tremoloDiv);
    restore("tremoloShape", obj.tremoloShape);
    restore("tremoloSpread", obj.tremoloSpread);

    // Reverb
    restore("reverbWet", obj.reverbWet);
    restore("reverbPreDelay", obj.reverbPreDelay);
    restore("reverbHpFreq", obj.reverbHpFreq);
    restore("reverbLpFreq", obj.reverbLpFreq);
    restore("reverbDecay", obj.reverbDecay);
    restore("reverbDamping", obj.reverbDamping);
    restore("reverbWidth", obj.reverbWidth);

    // Delay
    restore("delayInterval", obj.delayInterval);
    restore("delayFeedback", obj.delayFeedback);
    restore("delayMix", obj.delayMix);
    restore("delayModulation", obj.delayModulation);
    restore("delayFilterSweep", obj.delayFilterSweep, 'wam-filter-sweep[param="delayFilterSweep"]');
    restore("delayPingPong", obj.delayPingPong, '[param="delayPingPong"]');

    // Chorus
    restore("chorusVoices", obj.chorusVoices);
    restore("chorusRate", obj.chorusRate);
    restore("chorusDepth", obj.chorusDepth);
    restore("chorusDelay", obj.chorusDelay);
    restore("chorusFeedback", obj.chorusFeedback);
    restore("chorusWet", obj.chorusWet);
    restore("chorusSpread", obj.chorusSpread);
    restore("chorusShape", obj.chorusShape);

    // Filter
    restore("filterSweep", obj.filterSweep, "wam-filter-sweep");
    restore("filterQ", obj.filterQ);

    // Drive
    restore("driveMix", obj.driveMix);
    restore("driveAmount", obj.driveAmount);
    restore("driveTone", obj.driveTone);
    restore("driveMode", obj.driveMode);

    // Punch
    restore("punchMix", obj.punchMix);
    restore("punchThreshold", obj.punchThreshold);
    restore("punchRatio", obj.punchRatio);
    restore("punchAttack", obj.punchAttack);
    restore("punchRelease", obj.punchRelease);
    restore("punchMakeup", obj.punchMakeup);

    // Width
    restore("widthAmount", obj.widthAmount);
    restore("widthHaas", obj.widthHaas);
    restore("widthMonoBass", obj.widthMonoBass);
    restore("widthMonoFreq", obj.widthMonoFreq);

    // Sidechain compressor
    restore("compAmount", obj.compAmount);
    restore("compAttack", obj.compAttack);
    restore("compRelease", obj.compRelease);
    restore("compSync", obj.compSync);
    restore("compReleaseBeats", obj.compReleaseBeats);
    restore("compThreshold", obj.compThreshold);
    restore("limiterEnabled", obj.limiterEnabled, '[param="limiterEnabled"]');
    restore("limiterThreshold", obj.limiterThreshold);
    restore("limiterDrive", obj.limiterDrive);
    if ((resetDefaults || "compSourceId" in saved) && !obj.compSourceId) {
      if (this._sidechainPicker) this._sidechainPicker.value = "";
      this._compressor?.setSidechainSource(null);
    }
    for (const id of FX_STAGE_IDS) {
      const bypassVal = obj[`${id}Bypass`];
      if (bypassVal != null) this.chain.setStageBypassed(id, bypassVal);
    }
    if (syncVisibility) {
      this._syncStagesToEngaged();
    } else {
      this._syncStageIndicators();
    }
    if (obj.compSourceId != null && obj.compSourceId !== "") {
      const applySidechainSource = () => {
        if (!this._sidechainPicker) return false;
        this._sidechainPicker.value = obj.compSourceId;
        const tap = this._sidechainPicker.tapNode;
        if (tap) {
          this._compressor?.setSidechainSource(tap);
          if (syncVisibility) this.setStageOpen("sidechain", true);
          this._syncStageIndicators();
          this.dispatchEvent(new CustomEvent("fx-layout-change", { bubbles: true }));
          return true;
        }
        return false;
      };
      if (!applySidechainSource()) {
        // Defer: the instrument bus may not be populated yet on load.
        setTimeout(() => applySidechainSource(), 0);
      }
    }
  }

  /** True when FX stage `id` is bypassed (settings preserved, audio routed around it). */
  isStageBypassed(id) {
    return !!this.chain?.isStageBypassed(id);
  }

  /** Bypass or re-enable a single FX stage (preserving all knobs; optionally recording undo). */
  setStageBypassed(id, bypassed, { recordUndo = false, emit = true } = {}) {
    if (!this.chain) return;
    const prev = this.isStageBypassed(id);
    const next = bypassed === true || Number(bypassed) >= 0.5;
    if (next === prev && recordUndo) return;
    const apply = (val) => {
      this.chain?.setStageBypassed(id, val);
      if (id === "sidechain" && val && this._grFill) this._grFill.style.width = "0%";
      this._syncStageIndicators();
      if (emit) this.dispatchEvent(new CustomEvent("controls-change", { bubbles: true }));
    };
    apply(next);
    const entry = this._stages.get(id);
    if (recordUndo && entry) {
      recordAction({
        label: `Bypass ${entry.label}`,
        display: next ? "Bypassed" : "Active",
        beforeDisplay: next ? "Active" : "Bypassed",
        undo: () => apply(prev),
        redo: () => apply(next),
        valid: () => this.isConnected,
      });
    }
  }

  /** True when the FX stage currently has a non-neutral / active setting (ignoring bypass). */
  _hasStageActivity(id) {
    switch (id) {
      case "eq":
        return (
          Math.abs(this._eq?.lowGain ?? 0) > 0.05 ||
          Math.abs(this._eq?.midGain ?? 0) > 0.05 ||
          Math.abs(this._eq?.highGain ?? 0) > 0.05
        );
      case "wah":
        return (this._wah?.wet ?? 0) > 0.001;
      case "filter":
        return Math.abs(this._filter?.sweep ?? 0) > 0.005;
      case "phaser":
        return (this._phaser?.wet ?? 0) > 0.001;
      case "tremolo":
        return (this._tremolo?.depth ?? 0) > 0.001;
      case "delay":
        return (this._delay?.wet ?? 0) > 0.001;
      case "chorus":
        return (this._chorus?.wet ?? 0) > 0.001;
      case "reverb":
        return (this._reverb?.wet ?? 0) > 0.001;
      case "drive":
        return (this._saturator?.wet ?? 0) > 0.001;
      case "punch":
        return (this._punch?.mix ?? 0) > 0.001;
      case "width":
        return (
          Math.abs((this._width?.width ?? 1) - 1) > 0.01 ||
          (this._width?.haasMs ?? 0) > 0.1 ||
          (this._width?.monoBass ?? 0) >= 0.5
        );
      case "sidechain":
        return !!this._sidechainPicker?.value;
      case "limiter":
        return !!this._limiter?.enabled;
      default:
        return false;
    }
  }

  /** True when the FX stage currently has a non-bypassed / active setting. */
  isStageEngaged(id) {
    return !this.isStageBypassed(id) && this._hasStageActivity(id);
  }

  isStageOpen(id) {
    const entry = this._stages.get(id);
    return !!entry && !entry.el.hidden;
  }

  setStageOpen(id, open, { flash = false } = {}) {
    const entry = this._stages.get(id);
    if (!entry) return;
    const isOpen = !!open;
    const wasHidden = entry.el.hidden;
    entry.el.hidden = !isOpen;
    entry.btn.toggleAttribute("data-open", isOpen);
    entry.btn.setAttribute("aria-expanded", String(isOpen));
    this._syncFxAllBtn();
    if (id === "eq" && isOpen) this._drawEqGraph();
    if (flash && isOpen && wasHidden) flashPanel(entry.el);
  }

  _syncFxAllBtn() {
    if (!this._fxAllBtn || !this._stages.size) return;
    const allOpen = [...this._stages.values()].every((s) => !s.el.hidden);
    this._fxAllBtn.toggleAttribute("data-open", allOpen);
    this._fxAllBtn.setAttribute("aria-expanded", String(allOpen));
  }

  setAllStagesOpen(open, { flash = false } = {}) {
    for (const id of this._stages.keys()) {
      this.setStageOpen(id, open, { flash });
    }
    this._syncStageIndicators();
    this.dispatchEvent(new CustomEvent("fx-layout-change", { bubbles: true }));
  }

  /** True when any parameter in FX stage `id` differs from its neutral default. */
  isStageDirty(id) {
    const defaults = STAGE_DEFAULTS[id];
    const current = this.toJSON();
    if (!defaults || !current) return false;
    for (const [key, def] of Object.entries(defaults)) {
      if (key === "compSourceId") {
        if (Boolean(current[key]) !== Boolean(def)) return true;
      } else if (Math.abs(Number(current[key] ?? def) - Number(def)) > 1e-4) {
        return true;
      }
    }
    return false;
  }

  /** Reset a single FX stage back to neutral/dry defaults (optionally recording an undo entry). */
  resetStage(id, { recordUndo = false } = {}) {
    const defaults = STAGE_DEFAULTS[id];
    const entry = this._stages.get(id);
    if (!this.chain || !defaults || !entry) return;
    if (recordUndo && !this.isStageDirty(id)) return;
    const current = this.toJSON() || {};
    const beforeStage = {};
    for (const key of Object.keys(defaults)) {
      beforeStage[key] = key in current ? current[key] : defaults[key];
    }
    const applyPatch = (patch) => {
      const prev = undoHistory.suspended;
      undoHistory.suspended = true;
      try {
        this.fromJSON(patch, { syncVisibility: false, resetDefaults: false });
      } finally {
        undoHistory.suspended = prev;
      }
    };
    applyPatch(defaults);
    if (recordUndo) {
      recordAction({
        label: `Reset ${entry.label}`,
        display: "Dry",
        beforeDisplay: `Previous ${entry.label}`,
        undo: () => applyPatch(beforeStage),
        redo: () => this.resetStage(id, { recordUndo: false }),
      });
    }
  }

  /** Reset all FX stages back to neutral/dry defaults (optionally recording an undo entry). */
  resetFx({ recordUndo = false } = {}) {
    if (!this.chain) return;
    const anyDirty = [...this._stages.keys()].some((id) => this.isStageDirty(id));
    if (recordUndo && !anyDirty) return;
    const before = this.chain.toFullJSON();
    const src = this._sidechainPicker?.value;
    if (src) before.compSourceId = src;
    const applyDry = () => {
      const prev = undoHistory.suspended;
      undoHistory.suspended = true;
      try {
        this.fromJSON(NEUTRAL_FX);
      } finally {
        undoHistory.suspended = prev;
      }
    };
    applyDry();
    if (recordUndo) {
      recordAction({
        label: "Reset FX",
        display: "Dry",
        beforeDisplay: "Previous FX",
        undo: () => {
          const prev = undoHistory.suspended;
          undoHistory.suspended = true;
          try {
            this.fromJSON(before);
          } finally {
            undoHistory.suspended = prev;
          }
        },
        redo: () => this.resetFx({ recordUndo: false }),
      });
    }
  }

  _syncStageIndicators() {
    for (const [id, entry] of this._stages) {
      const bypassed = this.isStageBypassed(id);
      const engaged = this.isStageEngaged(id);
      entry.btn.toggleAttribute("data-engaged", engaged);
      entry.btn.toggleAttribute("data-bypassed", bypassed);
      entry.btn.toggleAttribute("data-open", !entry.el.hidden);
      entry.btn.setAttribute("aria-expanded", String(!entry.el.hidden));
      entry.el.toggleAttribute("data-bypassed", bypassed);
      if (entry.bypassBtn) {
        entry.bypassBtn.toggleAttribute("data-active", bypassed);
        entry.bypassBtn.setAttribute("aria-pressed", String(bypassed));
      }
      if (entry.resetBtn) entry.resetBtn.disabled = !this.isStageDirty(id);
    }
    this._syncFxAllBtn();
  }

  _syncStagesToEngaged() {
    for (const id of this._stages.keys()) {
      this.setStageOpen(id, this.isStageEngaged(id));
    }
    this._syncStageIndicators();
    this.dispatchEvent(new CustomEvent("fx-layout-change", { bubbles: true }));
  }

  // ---- UI ----

  _buildUI(options) {
    this.innerHTML = "";
    this._stages.clear();
    injectControlsCSS();

    const bar = document.createElement("div");
    bar.className = "wam-section wam-fx-bar";
    bar.setAttribute("data-fx-section", "");
    bar.setAttribute("data-fx-bar", "");
    const barCtrls = document.createElement("div");
    barCtrls.className = "wam-section-controls wam-fx-bar-controls";
    const barLbl = document.createElement("span");
    barLbl.className = "wam-fx-bar-label";
    barLbl.textContent = "FX";
    barCtrls.appendChild(barLbl);
    bar.appendChild(barCtrls);
    this._fxBar = bar;
    this.appendChild(bar);

    const mkFxSection = (id, label) => {
      const allowed = !this._allowedStages || this._allowedStages.has(id);
      const { el, controls } = createSection(label);
      el.setAttribute("data-fx-section", "");
      el.setAttribute("data-fx-stage", id);
      const titleRow = el.querySelector(".wam-title");
      let bypassBtn = null;
      let resetBtn = null;
      if (titleRow) {
        titleRow.textContent = "";
        titleRow.classList.add("wam-title-row");
        const titleText = document.createElement("span");
        titleText.className = "wam-title-text";
        titleText.textContent = label;
        const actionsWrap = document.createElement("div");
        actionsWrap.className = "wam-fx-stage-actions";
        bypassBtn = document.createElement("button");
        bypassBtn.type = "button";
        bypassBtn.className = "wam-toggle-btn wam-title-toggle wam-fx-stage-bypass";
        bypassBtn.setAttribute("data-fx-bypass", id);
        bypassBtn.setAttribute("aria-pressed", "false");
        bypassBtn.textContent = "Bypass";
        bypassBtn.title = `Bypass ${label} (preserves settings; undoable)`;
        bypassBtn.addEventListener("click", () =>
          this.setStageBypassed(id, !this.isStageBypassed(id), { recordUndo: true }),
        );
        resetBtn = document.createElement("button");
        resetBtn.type = "button";
        resetBtn.className = "wam-toggle-btn wam-title-toggle wam-fx-stage-reset";
        resetBtn.setAttribute("data-fx-reset", id);
        resetBtn.textContent = "Reset";
        resetBtn.title = `Reset ${label} to default (undoable)`;
        resetBtn.disabled = true;
        resetBtn.addEventListener("click", () => this.resetStage(id, { recordUndo: true }));
        actionsWrap.append(bypassBtn, resetBtn);
        titleRow.append(titleText, actionsWrap);
      }
      if (allowed) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "wam-fx-pill";
        btn.dataset.fxStage = id;
        btn.textContent = label;
        btn.title = `Show / hide ${label} FX controls`;
        btn.addEventListener("click", () => {
          this.setStageOpen(id, !this.isStageOpen(id), { flash: true });
          this.dispatchEvent(new CustomEvent("fx-layout-change", { bubbles: true }));
        });
        barCtrls.appendChild(btn);
        this._stages.set(id, { el, btn, label, bypassBtn, resetBtn });
      }
      return { el, controls, allowed };
    };
    const mountStage = (el, allowed) => {
      if (allowed) this.appendChild(el);
    };
    // ---- 3-Band EQ ----
    const { el: eqEl, controls: eqCtrl, allowed: eqAllowed } = mkFxSection("eq", "EQ");
    if (eqAllowed) {
      const eqCanvas = document.createElement("canvas");
      eqCanvas.className = "wam-eq-graph";
      eqCanvas.setAttribute("data-eq-graph", "");
      eqCanvas.width = 140;
      eqCanvas.height = 54;
      eqCanvas.setAttribute("aria-label", "EQ frequency response curve");
      this._eqCanvas = eqCanvas;
      eqCtrl.appendChild(eqCanvas);
    } else {
      this._eqCanvas = null;
    }
    eqCtrl.appendChild(
      this._addSlider("eqLowGain", "Low dB", -15, 15, 0.5, options.eqLowGain ?? 0, {
        tooltip: "Low shelf gain in dB (-15 to +15 dB).",
      }),
    );
    eqCtrl.appendChild(
      this._addSlider("eqLowFreq", "Low Hz", 40, 500, 1, options.eqLowFreq ?? 120, {
        scale: "log",
        tooltip: "Low shelf corner frequency in Hz.",
      }),
    );
    eqCtrl.appendChild(
      this._addSlider("eqMidGain", "Mid dB", -15, 15, 0.5, options.eqMidGain ?? 0, {
        tooltip: "Mid peaking band gain in dB (-15 to +15 dB).",
      }),
    );
    eqCtrl.appendChild(
      this._addSlider("eqMidFreq", "Mid Hz", 250, 5000, 1, options.eqMidFreq ?? 1000, {
        scale: "log",
        tooltip: "Mid peaking center frequency in Hz.",
      }),
    );
    eqCtrl.appendChild(
      this._addSlider("eqMidQ", "Mid Q", 0.3, 8, 0.1, options.eqMidQ ?? 1, {
        tooltip: "Mid band resonance / bandwidth Q.",
      }),
    );
    eqCtrl.appendChild(
      this._addSlider("eqHighGain", "High dB", -15, 15, 0.5, options.eqHighGain ?? 0, {
        tooltip: "High shelf gain in dB (-15 to +15 dB).",
      }),
    );
    eqCtrl.appendChild(
      this._addSlider("eqHighFreq", "High Hz", 2000, 16000, 10, options.eqHighFreq ?? 6000, {
        scale: "log",
        tooltip: "High shelf corner frequency in Hz.",
      }),
    );
    mountStage(eqEl, eqAllowed);

    // ---- Auto-Wah ----
    const { el: wahEl, controls: wahCtrl, allowed: wahAllowed } = mkFxSection("wah", "Auto-Wah");
    wahCtrl.appendChild(
      this._addSlider("wahWet", "Wet", 0, 1, 0.01, options.wahWet ?? 0, {
        tooltip: "Auto-Wah mix. 0 = dry bypass, 1 = full envelope + LFO swept bandpass.",
      }),
    );
    wahCtrl.appendChild(
      this._addSlider("wahBaseFreq", "Freq", 150, 1500, 1, options.wahBaseFreq ?? 320, {
        scale: "log",
        tooltip: "Base cutoff frequency in Hz.",
      }),
    );
    wahCtrl.appendChild(
      this._addSlider("wahSensitivity", "Env Sens", 0, 1, 0.01, options.wahSensitivity ?? 0.65, {
        tooltip: "Envelope follower sensitivity — how much input dynamics sweep the filter.",
      }),
    );
    wahCtrl.appendChild(
      this._addSlider("wahQ", "Reso Q", 1, 18, 0.1, options.wahQ ?? 6, {
        tooltip: "Bandpass filter resonance Q.",
      }),
    );
    wahCtrl.appendChild(
      this._addSlider("wahLfo", "LFO Amt", 0, 1, 0.01, options.wahLfo ?? 0, {
        tooltip: "Optional LFO modulation depth blended with the envelope follower.",
      }),
    );
    wahCtrl.appendChild(
      this._addSlider("wahRate", "LFO Rate", 0.1, 8, 0.05, options.wahRate ?? 1.5, {
        scale: "log",
        tooltip: "Auto-Wah LFO rate in Hz.",
      }),
    );
    mountStage(wahEl, wahAllowed);

    // ---- Filter ----
    const { el: filtEl, controls: filtCtrl, allowed: filtAllowed } = mkFxSection("filter", "Filter");
    const sweep = document.createElement("wam-filter-sweep");
    sweep.setAttribute("param", "filterSweep");
    sweep.setAttribute("label", "Sweep");
    sweep.setAttribute(
      "data-tooltip",
      "Combined HP+LP filter sweep. Left = cut lows, right = cut highs, center = bypass.",
    );
    sweep.value = options.filterSweep ?? 0;
    filtCtrl.appendChild(sweep);
    filtCtrl.appendChild(
      this._addSlider("filterQ", "Q", 0.5, 15, 0.1, options.filterQ ?? 0.7, {
        tooltip: "Filter resonance. Higher values add a peak at the cutoff, creating a sharper, more nasal tone.",
      }),
    );
    mountStage(filtEl, filtAllowed);

    // ---- Drive ----
    const { el: drvEl, controls: drvCtrl, allowed: drvAllowed } = mkFxSection("drive", "Drive");
    drvCtrl.appendChild(
      this._addSlider("driveMix", "Mix", 0, 1, 0.01, options.driveMix ?? 0, {
        tooltip: "Parallel mix of the saturation stage. 0 = dry, 1 = full waveshaping.",
      }),
    );
    drvCtrl.appendChild(
      this._addSlider("driveAmount", "Drive", 0, 1, 0.01, options.driveAmount ?? 0.35, {
        tooltip: "Pre-drive gain amount. Higher = more harmonic distortion (with auto makeup gain).",
      }),
    );
    drvCtrl.appendChild(
      this._addSlider("driveTone", "Tone", 1200, 16000, 10, options.driveTone ?? 12000, {
        scale: "log",
        tooltip: "Low-pass cutoff after the shaper. Lower = darker drive.",
      }),
    );
    drvCtrl.appendChild(
      this._addSlider("driveMode", "Mode", 0, 2, 1, options.driveMode ?? 0, {
        tooltip: "Saturation mode: 0 = Tape, 1 = Tube, 2 = Clip.",
      }),
    );
    mountStage(drvEl, drvAllowed);

    // ---- Punch ----
    const { el: punchEl, controls: punchCtrl, allowed: punchAllowed } = mkFxSection("punch", "Punch");
    punchCtrl.appendChild(
      this._addSlider("punchMix", "Mix", 0, 1, 0.01, options.punchMix ?? 0, {
        tooltip: "Parallel compressor mix. 0 = dry, 1 = full dynamics stage.",
      }),
    );
    punchCtrl.appendChild(
      this._addSlider("punchThreshold", "Thresh", -48, 0, 1, options.punchThreshold ?? -18, {
        tooltip: "Compressor threshold in dB. More aggressive = lower.",
      }),
    );
    punchCtrl.appendChild(
      this._addSlider("punchRatio", "Ratio", 1, 20, 0.5, options.punchRatio ?? 4, {
        tooltip: "Compression ratio. 1 = no compression, 4 = snap, 10+ = smash.",
      }),
    );
    punchCtrl.appendChild(
      this._addSlider("punchAttack", "Attack", 1, 100, 1, options.punchAttack ?? 15, {
        tooltip: "Attack in ms. 15-30 ms lets transients snap before clamping.",
      }),
    );
    punchCtrl.appendChild(
      this._addSlider("punchRelease", "Release", 20, 600, 5, options.punchRelease ?? 120, {
        tooltip: "Recovery time in ms after peaks drop.",
      }),
    );
    punchCtrl.appendChild(
      this._addSlider("punchMakeup", "Makeup", 0, 18, 0.5, options.punchMakeup ?? 0, {
        tooltip: "Post-compressor gain boost in dB.",
      }),
    );
    mountStage(punchEl, punchAllowed);

    // ---- Phaser ----
    const { el: phaserEl, controls: phaserCtrl, allowed: phaserAllowed } = mkFxSection("phaser", "Phaser");
    phaserCtrl.appendChild(
      this._addSlider("phaserWet", "Wet", 0, 1, 0.01, options.phaserWet ?? 0, {
        tooltip: "Phaser wet mix. 0 = dry bypass.",
      }),
    );
    phaserCtrl.appendChild(
      this._addSlider("phaserRate", "Rate", 0.05, 8, 0.01, options.phaserRate ?? 0.4, {
        scale: "log",
        tooltip: "Phaser LFO sweep rate in Hz.",
      }),
    );
    phaserCtrl.appendChild(
      this._addSlider("phaserDepth", "Depth", 0, 1, 0.01, options.phaserDepth ?? 0.7, {
        tooltip: "All-pass frequency sweep depth.",
      }),
    );
    phaserCtrl.appendChild(
      this._addSlider("phaserFeedback", "Feedbk", 0, 0.85, 0.01, options.phaserFeedback ?? 0.4, {
        tooltip: "Resonant phaser feedback (0 to 0.85).",
      }),
    );
    phaserCtrl.appendChild(
      this._addSlider("phaserCenter", "Center", 200, 4000, 1, options.phaserCenter ?? 900, {
        scale: "log",
        tooltip: "Center notch frequency in Hz.",
      }),
    );
    phaserCtrl.appendChild(
      this._addSlider("phaserSpread", "Spread", 0, 1, 0.01, options.phaserSpread ?? 1, {
        tooltip: "Stereo L/R phase offset and panning spread.",
      }),
    );
    mountStage(phaserEl, phaserAllowed);

    // ---- Tremolo / Auto-Pan ----
    const { el: tremEl, controls: tremCtrl, allowed: tremAllowed } = mkFxSection("tremolo", "Tremolo");
    tremCtrl.appendChild(
      this._addSlider("tremoloDepth", "Depth", 0, 1, 0.01, options.tremoloDepth ?? 0, {
        tooltip: "Amplitude modulation / auto-pan depth. 0 = bypassed.",
      }),
    );
    tremCtrl.appendChild(
      this._addSlider("tremoloRate", "Rate", 0.2, 20, 0.05, options.tremoloRate ?? 4, {
        scale: "log",
        tooltip: "Free tremolo LFO rate in Hz (when Sync is off).",
      }),
    );
    tremCtrl.appendChild(
      this._addSlider("tremoloSync", "Sync", 0, 1, 1, options.tremoloSync ?? 0, {
        tooltip: "Tempo-sync rate to BPM divisions (0 = free Hz, 1 = synced).",
      }),
    );
    tremCtrl.appendChild(
      this._addSlider("tremoloDiv", "Div", 0, 5, 1, options.tremoloDiv ?? 3, {
        tooltip: "Beat division when Sync is on: 0=1/1, 1=1/2, 2=1/4, 3=1/8, 4=1/8T, 5=1/16.",
      }),
    );
    tremCtrl.appendChild(
      this._addSlider("tremoloShape", "Shape", 0, 2, 1, options.tremoloShape ?? 0, {
        tooltip: "LFO waveform: 0 = sine, 1 = triangle, 2 = square chopper.",
      }),
    );
    tremCtrl.appendChild(
      this._addSlider("tremoloSpread", "Pan/Sprd", 0, 1, 0.01, options.tremoloSpread ?? 0, {
        tooltip: "Morphs between mono amplitude tremolo (0) and stereo auto-pan (1).",
      }),
    );
    mountStage(tremEl, tremAllowed);

    // ---- Delay ----
    const { el: delEl, controls: delCtrl, allowed: delAllowed } = mkFxSection("delay", "Delay");
    delCtrl.appendChild(
      this._addSlider("delayMix", "Mix", 0, 1, 0.01, options.delayMix ?? 0, {
        tooltip: "Delay wet/dry mix. 0 = dry only, 1 = delay only.",
      }),
    );
    delCtrl.appendChild(
      this._addSlider("delayInterval", "Interval", 0.25, 2, 0.25, options.delayInterval ?? 0.75, {
        tooltip: "Delay time as a rhythmic fraction. Syncs to the current BPM.",
      }),
    );
    delCtrl.appendChild(
      this._addSlider("delayFeedback", "Feedbk", 0, 0.9, 0.01, options.delayFeedback ?? 0.35, {
        tooltip: "How much of the delay output feeds back into the input. High values = long, cascading repeats.",
      }),
    );
    const delayFilterSweep = document.createElement("wam-filter-sweep");
    delayFilterSweep.setAttribute("param", "delayFilterSweep");
    delayFilterSweep.setAttribute("label", "Dub Filt");
    delayFilterSweep.setAttribute(
      "data-tooltip",
      "Filter applied to the delay feedback path. Creates dub-style filtered echoes.",
    );
    delayFilterSweep.value = options.delayFilterSweep ?? 0;
    delCtrl.appendChild(delayFilterSweep);
    delCtrl.appendChild(
      this._addSlider("delayModulation", "Mod", 0, 1, 0.01, 0, {
        tooltip: "LFO modulation depth on the delay time. Adds a chorus-like pitch wobble to the echoes.",
      }),
    );
    delCtrl.appendChild(
      this._addToggle("delayPingPong", "Ping Pong", options.delayPingPong ?? 0, {
        tooltip: "Alternate delay repeats left and right in stereo.",
      }),
    );
    mountStage(delEl, delAllowed);

    // ---- Chorus ----
    const { el: chorEl, controls: chorCtrl, allowed: chorAllowed } = mkFxSection("chorus", "Chorus");
    chorCtrl.appendChild(
      this._addSlider("chorusWet", "Wet", 0, 1, 0.01, options.chorusWet ?? 0, {
        tooltip: "Chorus wet/dry mix. 0 = dry, 1 = full chorus effect.",
      }),
    );
    chorCtrl.appendChild(
      this._addSlider("chorusVoices", "Voices", 1, 6, 1, options.chorusVoices ?? 3, {
        tooltip: "Number of chorus voices. More voices = thicker, denser modulation.",
      }),
    );
    const CHORUS_SHAPES = ["sine", "triangle"];
    const shapeIdx = CHORUS_SHAPES.indexOf(options.chorusShape ?? "sine");
    chorCtrl.appendChild(
      this._addSlider("chorusShape", "Shape", 0, 1, 1, Math.max(0, shapeIdx), {
        tooltip: "LFO waveform. 0 = sine (smooth sweep), 1 = triangle (slightly sharper).",
      }),
    );
    chorCtrl.appendChild(
      this._addSlider("chorusRate", "Rate", 0.05, 10, 0.01, options.chorusRate ?? 0.8, {
        scale: "log",
        tooltip: "LFO speed in Hz. Slow = gentle shimmer, fast = vibrato-like wobble.",
      }),
    );
    chorCtrl.appendChild(
      this._addSlider("chorusDepth", "Depth", 0, 1, 0.01, options.chorusDepth ?? 0.5, {
        tooltip: "Amount of pitch modulation per voice. Higher = more pronounced detuning.",
      }),
    );
    chorCtrl.appendChild(
      this._addSlider("chorusDelay", "Delay", 1, 50, 0.1, options.chorusDelay ?? 10, {
        tooltip: "Base delay offset per voice in ms. Longer = more spacious, wider stereo image.",
      }),
    );
    chorCtrl.appendChild(
      this._addSlider("chorusFeedback", "Feedbk", 0, 0.9, 0.01, options.chorusFeedback ?? 0, {
        tooltip: "Feedback within chorus voices. Higher values add resonance and metallic coloring.",
      }),
    );
    chorCtrl.appendChild(
      this._addSlider("chorusSpread", "Spread", 0, 1, 0.01, options.chorusSpread ?? 1, {
        tooltip: "Stereo spread of chorus voices. 0 = mono, 1 = full stereo width.",
      }),
    );
    mountStage(chorEl, chorAllowed);

    // ---- Reverb ----
    const { el: revEl, controls: revCtrl, allowed: revAllowed } = mkFxSection("reverb", "Reverb");
    revCtrl.appendChild(
      this._addSlider("reverbWet", "Wet", 0, 1, 0.01, options.reverbWet ?? 0, {
        tooltip: "Reverb wet/dry mix. 0 = dry, 1 = reverb only.",
      }),
    );
    revCtrl.appendChild(
      this._addSlider("reverbDecay", "Decay", 0.1, 8, 0.1, options.reverbDecay ?? 2.5, {
        tooltip: "Reverb tail length in seconds. Longer = larger room.",
      }),
    );
    revCtrl.appendChild(
      this._addSlider("reverbDamping", "Damping", 0, 1, 0.01, options.reverbDamping ?? 0.5, {
        tooltip: "High-frequency decay rate in the tail. Higher = darker, warmer room. Lower = bright, shimmery.",
      }),
    );
    revCtrl.appendChild(
      this._addSlider("reverbWidth", "Width", 0, 1, 0.01, options.reverbWidth ?? 1, {
        tooltip: "Stereo width of the reverb. 0 = mono, 1 = full stereo spread.",
      }),
    );
    revCtrl.appendChild(
      this._addSlider("reverbPreDelay", "Pre-dly", 0, 80, 1, options.reverbPreDelay ?? 0, {
        tooltip: "Pre-delay before the reverb tail in ms. Adds space between the source and its reflections.",
      }),
    );
    revCtrl.appendChild(
      this._addSlider("reverbHpFreq", "HP", 20, 800, 1, options.reverbHpFreq ?? 80, {
        scale: "log",
        tooltip: "High-pass filter on the reverb output. Cuts muddy low frequencies from the tail.",
      }),
    );
    revCtrl.appendChild(
      this._addSlider("reverbLpFreq", "LP", 2000, 20000, 1, options.reverbLpFreq ?? 8000, {
        scale: "log",
        tooltip: "Low-pass filter on the reverb output. Lower = darker, warmer tail.",
      }),
    );
    mountStage(revEl, revAllowed);

    // ---- Stereo Width ----
    const { el: widthEl, controls: widthCtrl, allowed: widthAllowed } = mkFxSection("width", "Width");
    widthCtrl.appendChild(
      this._addSlider("widthAmount", "Width", 0, 2, 0.01, options.widthAmount ?? 1, {
        tooltip: "Stereo spread (0 = mono, 1 = normal, 2 = ultra-wide Mid/Side).",
      }),
    );
    widthCtrl.appendChild(
      this._addSlider("widthHaas", "Haas", 0, 18, 0.5, options.widthHaas ?? 0, {
        tooltip: "Right-channel micro-delay in ms (adds instant width to mono sources).",
      }),
    );
    widthCtrl.appendChild(
      this._addSlider("widthMonoBass", "MonoBass", 0, 1, 1, options.widthMonoBass ?? 0, {
        tooltip: "1 sums sub bass below Crossover to mono so kicks and subs stay centered.",
      }),
    );
    widthCtrl.appendChild(
      this._addSlider("widthMonoFreq", "BassHz", 60, 300, 5, options.widthMonoFreq ?? 120, {
        scale: "log",
        tooltip: "Crossover frequency in Hz below which bass is summed to mono.",
      }),
    );
    mountStage(widthEl, widthAllowed);

    // ---- Sidechain compressor ----
    const { el: scEl, controls: scCtrl, allowed: scAllowed } = mkFxSection("sidechain", "Sidechain");
    if (scAllowed) {
      const srcWrap = createCtrl("Source", {
        tooltip: "Track whose level ducks this channel. Off until a source is selected — pick a kick for a classic pump.",
      });
      this._sidechainPicker = document.createElement("wam-instrument-source-picker");
      srcWrap.appendChild(this._sidechainPicker);
      // Live gain-reduction meter
      const grWrap = createCtrl("Reduction", {
        tooltip: "Live gain reduction — how much this channel is currently ducking.",
      });
      this._grMeter = document.createElement("div");
      this._grMeter.className = "wam-gr-meter";
      this._grFill = document.createElement("div");
      this._grFill.className = "wam-gr-fill";
      this._grMeter.appendChild(this._grFill);
      grWrap.appendChild(this._grMeter);
      scCtrl.appendChild(enumStack(srcWrap, grWrap));
      scCtrl.appendChild(
        this._addSlider("compAmount", "Amount", 0, 1, 0.01, options.compAmount ?? 0.7, {
          tooltip: "How much the volume ducks. 0 = no effect, 1 = full duck to silence.",
        }),
      );
      scCtrl.appendChild(
        this._addSlider("compAttack", "Attack", 1, 200, 1, options.compAttack ?? 10, {
          scale: "log",
          tooltip: "How fast the duck engages, in ms. Short = snappy pump.",
        }),
      );
      scCtrl.appendChild(
        this._addSlider("compRelease", "Release", 10, 1500, 1, options.compRelease ?? 200, {
          scale: "log",
          tooltip: "How fast the volume returns, in ms. Used when Sync is off. Longer = smoother pump.",
        }),
      );
      scCtrl.appendChild(
        this._addSlider("compSync", "Sync", 0, 1, 1, options.compSync ?? 0, {
          tooltip: "Tempo-sync the release. 0 = free (Release ms), 1 = locked to the Div beat division.",
        }),
      );
      scCtrl.appendChild(
        this._addSlider("compReleaseBeats", "Div", 0, 5, 1, options.compReleaseBeats ?? 3, {
          tooltip: "Release as a beat division when Sync is on: 0=1/1, 1=1/2, 2=1/4, 3=1/8, 4=1/8T, 5=1/16.",
        }),
      );
      scCtrl.appendChild(
        this._addSlider("compThreshold", "Thresh", 0, 1, 0.01, options.compThreshold ?? 0.1, {
          tooltip: "Source level at which ducking begins. Lower = ducks on quieter hits.",
        }),
      );

      mountStage(scEl, true);

      this._compressor.onReduction = (gr) => {
        if (this._grFill) {
          this._grFill.style.width = this.isStageBypassed("sidechain") ? "0%" : `${Math.min(100, gr * 100)}%`;
        }
      };
      this._sidechainPicker.addEventListener("source-change", (e) => {
        this._compressor?.setSidechainSource(e.detail.tapNode);
        this._syncStageIndicators();
      });
    } else {
      this._sidechainPicker = null;
      this._grMeter = null;
      this._grFill = null;
    }

    // ---- Limiter (safety / level normalization) ----
    const { el: limEl, controls: limCtrl, allowed: limAllowed } = mkFxSection("limiter", "Limit");
    limCtrl.appendChild(
      this._addToggle("limiterEnabled", "Limit", options.limiterEnabled ?? 0, {
        tooltip: "Safety brickwall limiter (~-0.1 dBFS ceiling) — prevents clipping and normalizes hot or quiet tracks.",
      }),
    );
    limCtrl.appendChild(
      this._addSlider("limiterThreshold", "Thresh dB", -24, 0, 0.5, options.limiterThreshold ?? -1.5, {
        tooltip: "Brickwall threshold in dB (-24 to 0 dB) — lower to tame spiky peaks without boosting volume.",
      }),
    );
    limCtrl.appendChild(
      this._addSlider("limiterDrive", "Gain dB", 0, 12, 0.5, options.limiterDrive ?? 0, {
        tooltip: "Clean input boost (0–12 dB) into the limiter ceiling for level normalization.",
      }),
    );
    mountStage(limEl, limAllowed);

    // Delegated listener for all knobs, sliders, and toggles -> the chain
    const handleFxInput = (e) => {
      const { param, value } = e.detail;
      const numVal = typeof value === "boolean" ? (value ? 1 : 0) : value;
      if (e.target?.classList?.contains("wam-toggle-btn")) e.target.value = numVal;
      this.chain?.set(param, numVal);
      if (param?.startsWith("eq")) this._drawEqGraph();
      this._syncStageIndicators();
    };
    this.addEventListener("knob-input", handleFxInput);
    this.addEventListener("slider-input", handleFxInput);

    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "wam-fx-pill wam-fx-pill-all";
    allBtn.setAttribute("data-fx-all", "");
    allBtn.textContent = "All";
    allBtn.title = "Show or hide all FX stages";
    allBtn.addEventListener("click", () => {
      const allOpen = [...this._stages.values()].every((s) => !s.el.hidden);
      this.setAllStagesOpen(!allOpen, { flash: true });
    });
    barCtrls.appendChild(allBtn);
    this._fxAllBtn = allBtn;

    // Default: show only stages that already have active/engaged settings
    this._syncStagesToEngaged();
  }

  _addToggle(param, label, value, opts = {}) {
    const wrap = createCtrl(label, opts.tooltip ? { tooltip: opts.tooltip } : {});
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wam-toggle-btn";
    btn.setAttribute("param", param);
    btn.dataset.wamParam = param;
    // Modified indicator: off the neutral FX value → data-modified on the button + its .wam-ctrl (label lights).
    const def = opts.default ?? FX_DEFAULTS[param];
    const syncVisual = (on) => {
      btn.toggleAttribute("data-active", !!on);
      btn.setAttribute("aria-pressed", String(!!on));
      btn.textContent = on ? "On" : "Off";
      if (def === undefined) return;
      const modified = !!on !== Number(def) >= 0.5;
      for (const node of [btn, wrap]) {
        node.toggleAttribute("data-has-default", true);
        node.toggleAttribute("data-modified", modified);
      }
    };
    Object.defineProperty(btn, "value", {
      configurable: true,
      get() { return btn.hasAttribute("data-active") ? 1 : 0; },
      set(v) { syncVisual(v === true || Number(v) >= 0.5); },
    });
    btn.value = value;
    btn.addEventListener("click", () => {
      const next = !btn.hasAttribute("data-active");
      syncVisual(next);
      btn.dispatchEvent(new CustomEvent("knob-input", { bubbles: true, detail: { param, value: next } }));
    });
    wrap.appendChild(btn);
    return wrap;
  }

  _addSlider(param, label, min, max, step, value, opts = {}) {
    const slider = document.createElement("wam-knob");
    slider.setAttribute("param", param);
    slider.setAttribute("label", label);
    slider.setAttribute("min", min);
    slider.setAttribute("max", max);
    slider.setAttribute("step", step);
    if (opts.scale) slider.setAttribute("scale", opts.scale);
    if (opts.tooltip) slider.setAttribute("data-tooltip", opts.tooltip);
    // Double-click reset → the neutral FX value (same as "Reset FX"), else the starting value.
    slider.setAttribute("default", opts.default ?? FX_DEFAULTS[param] ?? value);
    slider.value = value;
    return slider;
  }

  /** Draw the combined 3-band EQ response curve onto `this._eqCanvas` (only while EQ is visible). */
  _drawEqGraph() {
    const canvas = this._eqCanvas;
    const eq = this._eq;
    if (!canvas || !eq || !this.isStageOpen("eq")) return;
    const ctx2d = canvas.getContext?.("2d");
    if (!ctx2d) return;

    const w = canvas.width;
    const h = canvas.height;
    const padX = 4;
    const padY = 5;
    const plotW = w - padX * 2;
    const plotH = h - padY * 2;
    const maxDb = 18;
    const midY = padY + plotH / 2;
    const xOfHz = (hz) => {
      const t = Math.log(Math.max(EQ_MIN_HZ, Math.min(EQ_MAX_HZ, hz)) / EQ_MIN_HZ) / Math.log(EQ_MAX_HZ / EQ_MIN_HZ);
      return padX + t * plotW;
    };
    const yOfDb = (db) => midY - (Math.max(-maxDb, Math.min(maxDb, db)) / maxDb) * (plotH / 2);

    const accent = (typeof getComputedStyle === "function" && getComputedStyle(this).getPropertyValue("--fx-accent").trim()) || "#4f8";

    ctx2d.clearRect(0, 0, w, h);
    ctx2d.fillStyle = "#0e1017";
    ctx2d.fillRect(0, 0, w, h);

    // Subtle gridlines: 100 Hz, 1 kHz, 10 kHz + 0 dB center line
    ctx2d.strokeStyle = "#1f2433";
    ctx2d.lineWidth = 1;
    for (const [hz, label] of [[100, "100"], [1000, "1k"], [10000, "10k"]]) {
      const x = Math.round(xOfHz(hz)) + 0.5;
      ctx2d.beginPath();
      ctx2d.moveTo(x, padY);
      ctx2d.lineTo(x, h - padY);
      ctx2d.stroke();
      ctx2d.fillStyle = "#566078";
      ctx2d.font = "8px monospace";
      ctx2d.fillText(label, x + 2, h - 3);
    }
    ctx2d.strokeStyle = "#2b3245";
    ctx2d.beginPath();
    ctx2d.moveTo(padX, Math.round(midY) + 0.5);
    ctx2d.lineTo(w - padX, Math.round(midY) + 0.5);
    ctx2d.stroke();

    const dbs = eq.getFrequencyResponseDb(EQ_GRAPH_FREQS);

    // Fill area between curve and 0 dB baseline
    ctx2d.save();
    ctx2d.beginPath();
    ctx2d.moveTo(xOfHz(EQ_GRAPH_FREQS[0]), midY);
    for (let i = 0; i < EQ_GRAPH_FREQS.length; i++) {
      ctx2d.lineTo(xOfHz(EQ_GRAPH_FREQS[i]), yOfDb(dbs[i]));
    }
    ctx2d.lineTo(xOfHz(EQ_GRAPH_FREQS[EQ_GRAPH_FREQS.length - 1]), midY);
    ctx2d.closePath();
    ctx2d.globalAlpha = 0.18;
    ctx2d.fillStyle = accent;
    ctx2d.fill();
    ctx2d.restore();

    // Stroke response curve
    ctx2d.beginPath();
    for (let i = 0; i < EQ_GRAPH_FREQS.length; i++) {
      const x = xOfHz(EQ_GRAPH_FREQS[i]);
      const y = yOfDb(dbs[i]);
      if (i === 0) ctx2d.moveTo(x, y);
      else ctx2d.lineTo(x, y);
    }
    ctx2d.strokeStyle = accent;
    ctx2d.lineWidth = 1.75;
    ctx2d.stroke();

    // Band center dots (low, mid, high)
    const bands = [
      [eq.lowFreq, eq.lowGain],
      [eq.midFreq, eq.midGain],
      [eq.highFreq, eq.highGain],
    ];
    ctx2d.fillStyle = accent;
    for (const [hz, db] of bands) {
      ctx2d.beginPath();
      ctx2d.arc(xOfHz(hz), yOfDb(db), 2.5, 0, Math.PI * 2);
      ctx2d.fill();
    }

    this._eqDrawCount += 1;
  }

  // ---- CSS (injected once per page) ----

  static _injectCSS() {
    injectThemeCSS();
    if (WebAudioFxUnit.#cssInjected) return;
    WebAudioFxUnit.#cssInjected = true;
    const style = document.createElement("style");
    style.textContent = `
      wam-fx-unit {
        display: contents; /* let child .wam-sections flow into the parent grid */
        --slider-accent: var(--fx-accent, var(--wam-accent-default, #0f0));
      }
      wam-fx-unit .wam-section[hidden] {
        display: none !important;
      }
      wam-fx-unit .wam-fx-bar {
        flex: 1 1 100%;
        width: 100%;
        padding: 4px 7px;
      }
      wam-fx-unit .wam-fx-bar-controls {
        align-items: center;
        gap: var(--wam-ctrl-gap-y, 4px) var(--wam-ctrl-gap-x, 6px);
      }
      wam-fx-unit .wam-fx-bar-label {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        height: var(--wam-ctrl-h-strip, 24px);
        min-height: var(--wam-ctrl-h-strip, 24px);
        min-width: 44px;
        padding: 0 8px;
        margin-right: 2px;
        box-sizing: border-box;
        border-radius: var(--wam-radius-ctrl, 3px);
        font-family: var(--wam-font-mono, monospace);
        font-size: var(--wam-font-size-title, 0.7em);
        font-weight: 700;
        line-height: 1;
        text-transform: uppercase;
        letter-spacing: 0.08em;
        background: var(--fx-accent, var(--wam-accent-default, #0f0));
        color: var(--wam-accent-contrast, #000);
        border: 1px solid var(--fx-accent, var(--wam-accent-default, #0f0));
        flex: 0 0 auto;
      }
      wam-fx-unit .wam-fx-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: var(--wam-ctrl-h-strip, 24px);
        min-height: var(--wam-ctrl-h-strip, 24px);
        margin: 0;
        padding: 0 8px;
        font-family: var(--wam-font-mono, monospace);
        font-size: 0.74em;
        line-height: 1;
        box-sizing: border-box;
        border-radius: var(--wam-radius-ctrl, 3px);
        border: 1px solid var(--wam-border-ctrl, #333);
        background: var(--wam-bg-pill, #14161e);
        color: var(--wam-text-pill, #7c8499);
        cursor: pointer;
        white-space: nowrap;
        touch-action: manipulation;
        box-shadow: none;
      }
      wam-fx-unit .wam-fx-pill::before {
        content: "";
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: #383e4e;
        flex: 0 0 auto;
      }
      wam-fx-unit .wam-fx-pill[data-engaged]::before {
        background: var(--fx-accent, var(--wam-accent-default, #0f0));
        box-shadow: 0 0 4px var(--fx-accent, var(--wam-accent-default, #0f0));
      }
      @media (hover: hover) {
        wam-fx-unit .wam-fx-pill:hover {
          border-color: var(--wam-border-ctrl-hover, #556);
          color: var(--wam-text-pill-hover, #cfd6e8);
        }
      }
      wam-fx-unit .wam-fx-pill[data-open] {
        border-color: var(--fx-accent, var(--wam-accent-default, #0f0));
        color: var(--fx-accent, var(--wam-accent-default, #0f0));
        background: color-mix(in srgb, var(--fx-accent, var(--wam-accent-default, #0f0)) 14%, var(--wam-bg-panel, #111));
      }
      wam-fx-unit .wam-fx-pill[data-bypassed]::before {
        background: transparent;
        border: 1.5px solid #e59a24;
        box-sizing: border-box;
      }
      wam-fx-unit .wam-fx-pill-all::before {
        display: none;
      }
      wam-fx-unit .wam-fx-pill-all:not([data-open]) {
        border-style: dashed;
      }
      wam-fx-unit .wam-fx-stage-actions {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        margin-left: auto;
      }
      wam-fx-unit .wam-fx-stage-bypass[data-active] {
        background: color-mix(in srgb, #e59a24 22%, transparent);
        color: #f5b942;
        border-color: #e59a24;
      }
      @media (hover: hover) {
        wam-fx-unit .wam-fx-stage-bypass[data-active]:hover {
          background: color-mix(in srgb, #e59a24 32%, transparent);
        }
      }
      wam-fx-unit .wam-section[data-fx-stage][data-bypassed] {
        border-style: dashed;
      }
      wam-fx-unit .wam-section[data-fx-stage][data-bypassed] > .wam-section-controls {
        opacity: 0.45;
      }
      wam-fx-unit .wam-fx-stage-reset:disabled {
        opacity: 0.3;
        cursor: default;
        pointer-events: none;
      }
      @media (pointer: coarse), (max-width: 640px) {
        wam-fx-unit .wam-fx-bar-label {
          height: var(--wam-ctrl-h-compact, 28px);
          min-height: var(--wam-ctrl-h-compact, 28px);
        }
        wam-fx-unit .wam-fx-pill {
          height: var(--wam-btn-h-touch, 32px);
          min-height: var(--wam-btn-h-touch, 32px);
          padding: 0 9px;
          font-size: 0.76em;
        }
      }
      /* FX sections are narrow (~3 inner columns), so the shared "span 4" wide
         control overflows. Make wide controls fill the section's row instead. */
      wam-fx-unit .wam-ctrl-wide {
        grid-column: 1 / -1;
        min-width: 0;
      }
      wam-fx-unit .wam-eq-graph {
        flex: 0 0 140px;
        width: 140px;
        height: var(--wam-slot-h-std, 60px);
        align-self: flex-start;
        display: block;
        border-radius: 4px;
        background: var(--wam-bg-well, #0e1017);
        border: 1px solid var(--wam-border-section-fx, #262a38);
      }
      wam-fx-unit wam-instrument-source-picker {
        display: block;
        width: 100%;
      }
      wam-fx-unit wam-instrument-source-picker .wam-select {
        width: 100%;
        max-width: 132px;
      }
      wam-fx-unit .wam-enum-stack wam-instrument-source-picker .wam-select {
        max-width: none;
      }
      wam-fx-unit .wam-gr-meter {
        position: relative;
        width: 100%;
        height: 14px;
        margin-top: 2px;
        background: var(--wam-bg-meter, #222);
        border: 1px solid var(--wam-border-ctrl, #333);
        border-radius: var(--wam-radius-ctrl, 3px);
        overflow: hidden;
      }
      wam-fx-unit .wam-enum-stack .wam-gr-meter {
        margin-top: 0;
      }
      wam-fx-unit .wam-gr-fill {
        position: absolute;
        inset: 0 auto 0 0;
        width: 0%;
        max-width: 100%;
        background: var(--fx-accent, var(--wam-accent-default, #0f0));
        transition: width 60ms linear;
      }
    `;
    document.head.appendChild(style);
  }
}

customElements.define("wam-fx-unit", WebAudioFxUnit);
