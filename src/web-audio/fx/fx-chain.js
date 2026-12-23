/**
 * FxChain — the per-channel effects chain, audio only (no DOM).
 *
 *   in -> eq -> wah -> filter -> drive -> punch -> phaser -> tremolo -> delay -> chorus -> reverb -> width -> compressor (sidechain duck) -> out
 *
 * Each stage handles its own dry/wet. Params are addressed by flat names
 * (`reverbWet`, `delayInterval`, `compThreshold`, …) via set()/get(), and the
 * whole chain round-trips through toJSON()/fromJSON() in the song format.
 *
 * <wam-fx-unit> is the UI for this chain; the headless song player uses it
 * directly (architecture-refactor Phase 1).
 *
 *   const fx = new FxChain(ctx, { bpm: 128, reverbWet: 0.15 });
 *   synth.connect(fx);
 *   fx.connect(ctx.destination);
 *   fx.set("delayMix", 0.3);
 *   fx.bpm = 140;
 */
import WebAudioFxEq from "./fx-eq.js";
import WebAudioFxWah from "./fx-wah.js";
import WebAudioFxPhaser from "./fx-phaser.js";
import WebAudioFxTremolo from "./fx-tremolo.js";
import WebAudioFxReverb from "./fx-reverb.js";
import WebAudioFxDelay from "./fx-delay.js";
import WebAudioFxChorus from "./fx-chorus.js";
import WebAudioFxFilter from "./fx-filter.js";
import WebAudioFxCompressor from "./fx-compressor.js";
import WebAudioFxSaturator from "./fx-saturator.js";
import WebAudioFxPunch from "./fx-punch.js";
import WebAudioFxWidth from "./fx-width.js";
import { MasterLimiter } from "./fx-limiter.js";
import StageBypass from "./stage-bypass.js";

const CHORUS_SHAPES = ["sine", "triangle"];
const TREMOLO_SHAPES = WebAudioFxTremolo.SHAPES;

const STAGE_SPECS = Object.freeze([
  Object.freeze({ id: "eq", prop: "eq" }),
  Object.freeze({ id: "wah", prop: "wah" }),
  Object.freeze({ id: "filter", prop: "filter" }),
  Object.freeze({ id: "drive", prop: "saturator" }),
  Object.freeze({ id: "punch", prop: "punch" }),
  Object.freeze({ id: "phaser", prop: "phaser" }),
  Object.freeze({ id: "tremolo", prop: "tremolo" }),
  Object.freeze({ id: "delay", prop: "delay" }),
  Object.freeze({ id: "chorus", prop: "chorus" }),
  Object.freeze({ id: "reverb", prop: "reverb" }),
  Object.freeze({ id: "width", prop: "width" }),
  Object.freeze({ id: "sidechain", prop: "compressor" }),
  Object.freeze({ id: "limiter", prop: "limiter" }),
]);

/** Ordered stage IDs matching the serial signal path in `FxChain`. */
export const FX_STAGE_IDS = Object.freeze(STAGE_SPECS.map((s) => s.id));

/** Canonical neutral/dry defaults for every serialized FX parameter. */
export const FX_DEFAULTS = Object.freeze({
  eqBypass: 0,
  eqLowGain: 0,
  eqLowFreq: 120,
  eqMidGain: 0,
  eqMidFreq: 1000,
  eqMidQ: 1,
  eqHighGain: 0,
  eqHighFreq: 6000,
  wahBypass: 0,
  wahWet: 0,
  wahBaseFreq: 320,
  wahSensitivity: 0.65,
  wahQ: 6,
  wahLfo: 0,
  wahRate: 1.5,
  phaserBypass: 0,
  phaserWet: 0,
  phaserRate: 0.4,
  phaserDepth: 0.7,
  phaserFeedback: 0.4,
  phaserCenter: 900,
  phaserSpread: 1,
  tremoloBypass: 0,
  tremoloDepth: 0,
  tremoloRate: 4,
  tremoloSync: 0,
  tremoloDiv: 3,
  tremoloShape: 0,
  tremoloSpread: 0,
  reverbBypass: 0,
  reverbWet: 0,
  reverbDecay: 2.5,
  reverbPreDelay: 0,
  reverbHpFreq: 80,
  reverbLpFreq: 8000,
  reverbDamping: 0.5,
  reverbWidth: 1,
  delayBypass: 0,
  delayInterval: 0.75,
  delayFeedback: 0.35,
  delayMix: 0,
  delayFilterSweep: 0,
  delayModulation: 0,
  delayPingPong: 0,
  chorusBypass: 0,
  chorusVoices: 3,
  chorusRate: 0.8,
  chorusDepth: 0.5,
  chorusDelay: 10,
  chorusFeedback: 0,
  chorusWet: 0,
  chorusSpread: 1,
  chorusShape: 0,
  filterBypass: 0,
  filterSweep: 0,
  filterQ: 0.7,
  driveBypass: 0,
  driveMix: 0,
  driveAmount: 0.35,
  driveTone: 12000,
  driveMode: 0,
  punchBypass: 0,
  punchMix: 0,
  punchThreshold: -18,
  punchRatio: 4,
  punchAttack: 15,
  punchRelease: 120,
  punchMakeup: 0,
  widthBypass: 0,
  widthAmount: 1,
  widthHaas: 0,
  widthMonoBass: 0,
  widthMonoFreq: 120,
  sidechainBypass: 0,
  compAmount: 0.7,
  compAttack: 10,
  compRelease: 200,
  compSync: 0,
  compReleaseBeats: 3,
  compThreshold: 0.1,
  limiterBypass: 0,
  limiterEnabled: 0,
  limiterDrive: 0,
  limiterThreshold: -1.5,
});

/** Namespace prefix for FX step locks in `step.locks` (avoids collisions like `filterQ`). */
export const FX_LOCK_PREFIX = "fx:";

/**
 * Curated allowlist of performance-safe FX parameters for per-step automation.
 * Strictly `AudioParam`-only (ramped via `setTargetAtTime`): excludes any parameter
 * that rebakes convolution IRs (`reverbDecay`, `reverbDamping`, `reverbWidth`),
 * rebuilds graphs (`chorusVoices`, `driveMode`), or mutates routing (`compSourceId`).
 */
export const FX_LOCK_PARAMS = Object.freeze([
  Object.freeze({ param: "fx:filterSweep", fxParam: "filterSweep", stage: "filter", group: "Filter", label: "Sweep", min: -1, max: 1, step: 0.01 }),
  Object.freeze({ param: "fx:filterQ", fxParam: "filterQ", stage: "filter", group: "Filter", label: "Filter Res", min: 0.5, max: 12, step: 0.1 }),
  Object.freeze({ param: "fx:driveMix", fxParam: "driveMix", stage: "drive", group: "Drive", label: "Drive Mix", min: 0, max: 1, step: 0.01, unit: "%" }),
  Object.freeze({ param: "fx:driveAmount", fxParam: "driveAmount", stage: "drive", group: "Drive", label: "Drive Amt", min: 0, max: 1, step: 0.01, unit: "%" }),
  Object.freeze({ param: "fx:delayMix", fxParam: "delayMix", stage: "delay", group: "Delay", label: "Delay Mix", min: 0, max: 1, step: 0.01, unit: "%" }),
  Object.freeze({ param: "fx:delayFeedback", fxParam: "delayFeedback", stage: "delay", group: "Delay", label: "Delay Fbk", min: 0, max: 0.95, step: 0.01, unit: "%" }),
  Object.freeze({ param: "fx:reverbWet", fxParam: "reverbWet", stage: "reverb", group: "Reverb", label: "Reverb Mix", min: 0, max: 1, step: 0.01, unit: "%" }),
  Object.freeze({ param: "fx:eqLowGain", fxParam: "eqLowGain", stage: "eq", group: "EQ", label: "EQ Low", min: -15, max: 15, step: 0.5, unit: "dB" }),
  Object.freeze({ param: "fx:eqMidGain", fxParam: "eqMidGain", stage: "eq", group: "EQ", label: "EQ Mid", min: -15, max: 15, step: 0.5, unit: "dB" }),
  Object.freeze({ param: "fx:eqHighGain", fxParam: "eqHighGain", stage: "eq", group: "EQ", label: "EQ High", min: -15, max: 15, step: 0.5, unit: "dB" }),
  Object.freeze({ param: "fx:phaserWet", fxParam: "phaserWet", stage: "phaser", group: "Mod & Space", label: "Phaser Mix", min: 0, max: 1, step: 0.01, unit: "%" }),
  Object.freeze({ param: "fx:tremoloDepth", fxParam: "tremoloDepth", stage: "tremolo", group: "Mod & Space", label: "Trem Depth", min: 0, max: 1, step: 0.01, unit: "%" }),
  Object.freeze({ param: "fx:wahWet", fxParam: "wahWet", stage: "wah", group: "Mod & Space", label: "Wah Mix", min: 0, max: 1, step: 0.01, unit: "%" }),
  Object.freeze({ param: "fx:widthAmount", fxParam: "widthAmount", stage: "width", group: "Mod & Space", label: "Width", min: 0, max: 2, step: 0.01, unit: "%" }),
]);

export const FX_LOCK_BY_KEY = new Map(FX_LOCK_PARAMS.map((d) => [d.param, d]));

export class FxChain {
  /** Tempo-sync release divisions, indexed by `compReleaseBeats`. `beats` = quarter-note beats. */
  static RELEASE_DIVISIONS = [
    { label: "1/1", beats: 4 },
    { label: "1/2", beats: 2 },
    { label: "1/4", beats: 1 },
    { label: "1/8", beats: 0.5 },
    { label: "1/8T", beats: 1 / 3 },
    { label: "1/16", beats: 0.25 },
  ];

  /**
   * @param {AudioContext} ctx
   * @param {object} [options]  initial params (same names as toJSON) + `bpm`
   */
  constructor(ctx, options = {}) {
    this.ctx = ctx;
    this._in = ctx.createGain();
    this._out = ctx.createGain();

    this.eq = new WebAudioFxEq(ctx, {
      lowGain: options.eqLowGain ?? 0,
      lowFreq: options.eqLowFreq ?? 120,
      midGain: options.eqMidGain ?? 0,
      midFreq: options.eqMidFreq ?? 1000,
      midQ: options.eqMidQ ?? 1,
      highGain: options.eqHighGain ?? 0,
      highFreq: options.eqHighFreq ?? 6000,
    });
    this.wah = new WebAudioFxWah(ctx, {
      wet: options.wahWet ?? 0,
      baseFreq: options.wahBaseFreq ?? 320,
      sensitivity: options.wahSensitivity ?? 0.65,
      q: options.wahQ ?? 6,
      lfoAmount: options.wahLfo ?? 0,
      rate: options.wahRate ?? 1.5,
    });
    this.filter = new WebAudioFxFilter(ctx, {
      sweep: options.filterSweep ?? 0,
      q: options.filterQ ?? 0.7,
    });
    this.phaser = new WebAudioFxPhaser(ctx, {
      wet: options.phaserWet ?? 0,
      rate: options.phaserRate ?? 0.4,
      depth: options.phaserDepth ?? 0.7,
      feedback: options.phaserFeedback ?? 0.4,
      center: options.phaserCenter ?? 900,
      spread: options.phaserSpread ?? 1,
    });
    this.tremolo = new WebAudioFxTremolo(ctx, {
      bpm: options.bpm ?? 120,
      depth: options.tremoloDepth ?? 0,
      rate: options.tremoloRate ?? 4,
      sync: options.tremoloSync ?? 0,
      div: options.tremoloDiv ?? 3,
      shape: options.tremoloShape ?? "sine",
      spread: options.tremoloSpread ?? 0,
    });
    this.delay = new WebAudioFxDelay(ctx, {
      interval: options.delayInterval ?? 0.75,
      bpm: options.bpm ?? 120,
      feedback: options.delayFeedback ?? 0.35,
      wet: options.delayMix ?? 0,
      filterSweep: options.delayFilterSweep ?? 0,
      modulation: 0,
      pingPong: options.delayPingPong ?? 0,
    });
    this.chorus = new WebAudioFxChorus(ctx, {
      voices: options.chorusVoices ?? 3,
      rate: options.chorusRate ?? 0.8,
      depth: options.chorusDepth ?? 0.5,
      delay: options.chorusDelay ?? 10,
      feedback: options.chorusFeedback ?? 0,
      wet: options.chorusWet ?? 0,
      spread: options.chorusSpread ?? 1,
      shape: options.chorusShape ?? "sine",
    });
    this.reverb = new WebAudioFxReverb(ctx, {
      decay: options.reverbDecay ?? 2.5,
      wet: options.reverbWet ?? 0,
      preDelay: options.reverbPreDelay ?? 0,
      hpFreq: options.reverbHpFreq ?? 80,
      lpFreq: options.reverbLpFreq ?? 8000,
      damping: options.reverbDamping ?? 0.5,
      width: options.reverbWidth ?? 1,
    });
    this.saturator = new WebAudioFxSaturator(ctx, {
      wet: options.driveMix ?? 0,
      amount: options.driveAmount ?? 0.35,
      tone: options.driveTone ?? 12000,
      mode: options.driveMode ?? 0,
    });
    this.punch = new WebAudioFxPunch(ctx, {
      mix: options.punchMix ?? 0,
      threshold: options.punchThreshold ?? -18,
      ratio: options.punchRatio ?? 4,
      attack: (options.punchAttack ?? 15) / 1000,
      release: (options.punchRelease ?? 120) / 1000,
      makeup: options.punchMakeup ?? 0,
    });
    this.width = new WebAudioFxWidth(ctx, {
      width: options.widthAmount ?? 1,
      haasMs: options.widthHaas ?? 0,
      monoBass: options.widthMonoBass ?? 0,
      monoFreq: options.widthMonoFreq ?? 120,
    });
    this.compressor = new WebAudioFxCompressor(ctx, {
      amount: options.compAmount ?? 0.7,
      attack: (options.compAttack ?? 10) / 1000,
      release: (options.compRelease ?? 200) / 1000,
      threshold: options.compThreshold ?? 0.1,
    });
    this.limiter = new MasterLimiter(ctx, {
      enabled: Number(options.limiterEnabled ?? 0) >= 0.5,
      drive: options.limiterDrive ?? 0,
      threshold: options.limiterThreshold ?? -1.5,
    });
    this._bpm = options.bpm ?? 120;
    this._compSync = (options.compSync ?? 0) >= 0.5;
    this._compReleaseBeats = options.compReleaseBeats ?? 3;
    this._compReleaseMs = options.compRelease ?? 200;
    this._fxLockUntil = new Map();
    /** Called before a param changes (Channel wakes a resting chain). */
    this.onEdit = null;

    this._stageSlots = STAGE_SPECS.map((spec, index) => {
      const stage = this[spec.prop];
      const bypassed = Number(options[`${spec.id}Bypass`] ?? 0) >= 0.5;
      let inNode = stage.input;
      let outNode = stage._out;
      let bp = null;
      let bpIn = null;
      let bpOut = null;
      if (bypassed) {
        bpIn = ctx.createGain();
        bpOut = ctx.createGain();
        bp = new StageBypass(ctx, {
          input: bpIn,
          output: bpOut,
          pathIn: stage.input,
          pathOut: stage._out,
          engaged: false,
        });
        inNode = bpIn;
        outNode = bpOut;
      }
      return {
        id: spec.id,
        index,
        stage,
        bypassed,
        inNode,
        outNode,
        bp,
        bpIn,
        bpOut,
      };
    });
    this._stageSlotById = new Map(this._stageSlots.map((slot) => [slot.id, slot]));

    let prev = this._in;
    for (const slot of this._stageSlots) {
      prev.connect(slot.inNode);
      prev = slot.outNode;
    }
    prev.connect(this._out);
    this._applyCompRelease();
  }

  // ---- Per-stage bypass ----

  isStageBypassed(id) {
    return !!this._stageSlotById.get(id)?.bypassed;
  }

  setStageBypassed(id, bypassed) {
    const slot = this._stageSlotById.get(id);
    if (!slot) return;
    const next = bypassed === true || Number(bypassed) >= 0.5;
    if (next === slot.bypassed) return;
    this.onEdit?.();
    slot.bypassed = next;
    if (!slot.bp) {
      const prevOut = slot.index === 0 ? this._in : this._stageSlots[slot.index - 1].outNode;
      const nextIn = slot.index === this._stageSlots.length - 1 ? this._out : this._stageSlots[slot.index + 1].inNode;
      try { prevOut.disconnect(slot.inNode); } catch {}
      try { slot.outNode.disconnect(nextIn); } catch {}
      const bpIn = this.ctx.createGain();
      const bpOut = this.ctx.createGain();
      const bp = new StageBypass(this.ctx, {
        input: bpIn,
        output: bpOut,
        pathIn: slot.stage.input,
        pathOut: slot.stage._out,
        engaged: true,
      });
      prevOut.connect(bpIn);
      bpOut.connect(nextIn);
      slot.inNode = bpIn;
      slot.outNode = bpOut;
      slot.bp = bp;
      slot.bpIn = bpIn;
      slot.bpOut = bpOut;
    }
    if (next) slot.bp.release();
    else slot.bp.engage();
  }

  // ---- Routing ----

  get input() {
    return this._in;
  }

  connect(node) {
    this._out.connect(node.input ?? node);
    return this;
  }

  disconnect() {
    this._out.disconnect();
  }

  /** Seconds until the echoes and reverb have faded once the input is cut. */
  tailSeconds() {
    const delayTail = this.isStageBypassed("delay") ? 0 : this.delay.tailSeconds();
    const reverbTail = this.isStageBypassed("reverb") ? 0 : this.reverb.tailSeconds();
    return 0.5 + delayTail + reverbTail;
  }

  /** A synced tremolo's pulse would come back off the beat if it paused: Channel doesn't unplug the chain then. */
  get keepsTime() {
    return !this.isStageBypassed("tremolo") && this.tremolo.depth > 0 && this.tremolo.sync >= 0.5;
  }

  /** Key the sidechain ducker from another channel's tap (null = off). */
  setSidechainSource(tapNode) {
    this.compressor.setSidechainSource(tapNode);
  }

  /** Live gain-reduction callback (0..1) for a meter. */
  set onReduction(fn) {
    this.compressor.onReduction = fn;
  }

  destroy() {
    this._fxLockUntil?.clear();
    for (const slot of this._stageSlots ?? []) {
      slot.bp?.destroy();
      try { slot.bpIn?.disconnect(); } catch {}
      try { slot.bpOut?.disconnect(); } catch {}
    }
    this.eq?.destroy();
    this.wah?.destroy();
    this.phaser?.destroy();
    this.tremolo?.destroy();
    this.delay?.destroy();
    this.chorus?.destroy();
    this.reverb?.destroy();
    this.compressor?.destroy();
    this.saturator?.destroy();
    this.punch?.destroy();
    this.width?.destroy();
    this.limiter?.destroy();
  }

  // ---- Tempo ----

  get bpm() {
    return this._bpm;
  }

  set bpm(v) {
    if (v !== this._bpm) this.onEdit?.();
    this._bpm = v;
    this.delay.bpm = v;
    this.tremolo.bpm = v;
    if (this._compSync) this._applyCompRelease();
  }

  /** Compressor release from either the free (ms) or tempo-synced setting. */
  _applyCompRelease() {
    if (this._compSync) {
      const divs = FxChain.RELEASE_DIVISIONS;
      const div = divs[this._compReleaseBeats] ?? divs[3];
      this.compressor.release = Math.max(0.01, div.beats * (60 / (this._bpm || 120)));
    } else {
      this.compressor.release = this._compReleaseMs / 1000;
    }
  }

  // ---- Params ----

  /** Set one param by its flat name. Unknown names are ignored. */
  set(param, value) {
    this.onEdit?.(); // the channel may have unplugged a muted track's chain
    if (typeof param === "string" && param.endsWith("Bypass")) {
      const stageId = param.slice(0, -6);
      if (this._stageSlotById.has(stageId)) {
        this.setStageBypassed(stageId, value);
        return;
      }
    }
    switch (param) {
      case "eqLowGain": this.eq.lowGain = value; break;
      case "eqLowFreq": this.eq.lowFreq = value; break;
      case "eqMidGain": this.eq.midGain = value; break;
      case "eqMidFreq": this.eq.midFreq = value; break;
      case "eqMidQ": this.eq.midQ = value; break;
      case "eqHighGain": this.eq.highGain = value; break;
      case "eqHighFreq": this.eq.highFreq = value; break;
      case "wahWet": this.wah.wet = value; break;
      case "wahBaseFreq": this.wah.baseFreq = value; break;
      case "wahSensitivity": this.wah.sensitivity = value; break;
      case "wahQ": this.wah.q = value; break;
      case "wahLfo": this.wah.lfoAmount = value; break;
      case "wahRate": this.wah.rate = value; break;
      case "phaserWet": this.phaser.wet = value; break;
      case "phaserRate": this.phaser.rate = value; break;
      case "phaserDepth": this.phaser.depth = value; break;
      case "phaserFeedback": this.phaser.feedback = value; break;
      case "phaserCenter": this.phaser.center = value; break;
      case "phaserSpread": this.phaser.spread = value; break;
      case "tremoloDepth": this.tremolo.depth = value; break;
      case "tremoloRate": this.tremolo.rate = value; break;
      case "tremoloSync": this.tremolo.sync = value; break;
      case "tremoloDiv": this.tremolo.div = value; break;
      case "tremoloShape": this.tremolo.shape = value; break;
      case "tremoloSpread": this.tremolo.spread = value; break;
      case "reverbWet": this.reverb.wet = value; break;
      case "reverbPreDelay": this.reverb.preDelay = value; break;
      case "reverbHpFreq": this.reverb.hpFreq = value; break;
      case "reverbLpFreq": this.reverb.lpFreq = value; break;
      case "reverbDecay": this.reverb.decay = value; break;
      case "reverbDamping": this.reverb.damping = value; break;
      case "reverbWidth": this.reverb.width = value; break;
      case "delayFeedback": this.delay.feedback = value; break;
      case "delayMix": this.delay.wet = value; break;
      case "delayFilterSweep": this.delay.filterSweep = value; break;
      case "delayInterval": this.delay.interval = value; break;
      case "delayModulation": this.delay.modulation = value; break;
      case "delayPingPong": this.delay.pingPong = value; break;
      case "chorusVoices": this.chorus.voices = Math.round(value); break;
      case "chorusRate": this.chorus.rate = value; break;
      case "chorusDepth": this.chorus.depth = value; break;
      case "chorusDelay": this.chorus.delay = value; break;
      case "chorusFeedback": this.chorus.feedback = value; break;
      case "chorusSpread": this.chorus.spread = value; break;
      case "chorusShape": this.chorus.shape = CHORUS_SHAPES[Math.round(value)] || "sine"; break;
      case "chorusWet": this.chorus.wet = value; break;
      case "filterSweep": this.filter.sweep = value; break;
      case "filterQ": this.filter.q = value; break;
      case "driveMix": this.saturator.wet = value; break;
      case "driveAmount": this.saturator.amount = value; break;
      case "driveTone": this.saturator.tone = value; break;
      case "driveMode": this.saturator.mode = value; break;
      case "punchMix": this.punch.mix = value; break;
      case "punchThreshold": this.punch.threshold = value; break;
      case "punchRatio": this.punch.ratio = value; break;
      case "punchAttack": this.punch.attack = value / 1000; break;
      case "punchRelease": this.punch.release = value / 1000; break;
      case "punchMakeup": this.punch.makeup = value; break;
      case "widthAmount": this.width.width = value; break;
      case "widthHaas": this.width.haasMs = value; break;
      case "widthMonoBass": this.width.monoBass = value; break;
      case "widthMonoFreq": this.width.monoFreq = value; break;
      case "compAmount": this.compressor.amount = value; break;
      case "compAttack": this.compressor.attack = value / 1000; break;
      case "compRelease": this._compReleaseMs = value; this._applyCompRelease(); break;
      case "compSync": this._compSync = value >= 0.5; this._applyCompRelease(); break;
      case "compReleaseBeats": this._compReleaseBeats = Math.round(value); this._applyCompRelease(); break;
      case "compThreshold": this.compressor.threshold = value; break;
      case "limiterEnabled": this.limiter.enabled = Number(value) >= 0.5; break;
      case "limiterDrive": this.limiter.drive = value; break;
      case "limiterThreshold": this.limiter.threshold = value; break;
    }
  }

  /** Zero-allocation read of current baseline value for an allowlisted FX lock param. */
  get(fxParam) {
    switch (fxParam) {
      case "filterSweep": return this.filter.sweep ?? 0;
      case "filterQ": return this.filter.q ?? 0.7;
      case "driveMix": return this.saturator.wet ?? 0;
      case "driveAmount": return this.saturator.amount ?? 0.35;
      case "delayMix": return this.delay.wet ?? 0;
      case "delayFeedback": return this.delay.feedback ?? 0.35;
      case "reverbWet": return this.reverb.wet ?? 0;
      case "eqLowGain": return this.eq.lowGain ?? 0;
      case "eqMidGain": return this.eq.midGain ?? 0;
      case "eqHighGain": return this.eq.highGain ?? 0;
      case "phaserWet": return this.phaser.wet ?? 0;
      case "tremoloDepth": return this.tremolo.depth ?? 0;
      case "wahWet": return this.wah.wet ?? 0;
      case "widthAmount": return this.width.width ?? 1;
      default: return undefined;
    }
  }

  /**
   * Schedule an AudioParam-only FX automation point at `time` without mutating
   * stored baseline state or triggering IR rebakes / graph rebuilds.
   */
  scheduleParam(fxParam, value, time = this.ctx.currentTime, tc = 0.008) {
    switch (fxParam) {
      case "filterSweep": this.filter.scheduleSweep(value, time, tc); return true;
      case "filterQ": this.filter.scheduleQ(value, time, tc); return true;
      case "driveMix": this.saturator.scheduleMix(value, time, tc); return true;
      case "driveAmount": this.saturator.scheduleAmount(value, time, tc); return true;
      case "delayMix": this.delay.scheduleWet(value, time, tc); return true;
      case "delayFeedback": this.delay.scheduleFeedback(value, time, tc); return true;
      case "reverbWet": this.reverb.scheduleWet(value, time, tc); return true;
      case "eqLowGain": this.eq.scheduleBandGain("low", value, time, tc); return true;
      case "eqMidGain": this.eq.scheduleBandGain("mid", value, time, tc); return true;
      case "eqHighGain": this.eq.scheduleBandGain("high", value, time, tc); return true;
      case "phaserWet": this.phaser.scheduleWet(value, time, tc); return true;
      case "tremoloDepth": this.tremolo.scheduleDepth(value, time, tc); return true;
      case "wahWet": this.wah.scheduleWet(value, time, tc); return true;
      case "widthAmount": this.width.scheduleWidth(value, time, tc); return true;
      default: return false;
    }
  }

  /**
   * Apply any safe `fx:*` locks on `step` at `time` (holding across `step.length * stepDur`),
   * and smoothly revert any previously active FX locks whose hold window has elapsed.
   */
  applyStepLocks(step, time = this.ctx.currentTime, stepDur = 0.125) {
    const hasLocks = step?.locks && typeof step.locks === "object";
    if (!hasLocks && this._fxLockUntil.size === 0) return;

    const applied = hasLocks ? new Set() : null;
    if (hasLocks) {
      const stepLen = Math.max(1, Math.min(16, Math.round(Number(step.length) || 1)));
      const expireAt = time + stepLen * (Number.isFinite(stepDur) && stepDur > 0 ? stepDur : 0.125);
      for (const [key, rawVal] of Object.entries(step.locks)) {
        const def = FX_LOCK_BY_KEY.get(key);
        if (!def) continue;
        const v = Number(rawVal);
        if (!Number.isFinite(v)) continue;
        if (this.scheduleParam(def.fxParam, v, time)) {
          this._fxLockUntil.set(def.fxParam, expireAt);
          applied.add(def.fxParam);
        }
      }
    }

    for (const [fxParam, until] of this._fxLockUntil.entries()) {
      if (applied?.has(fxParam)) continue;
      if (time >= until - 1e-4) {
        const base = this.get(fxParam);
        if (base != null) this.scheduleParam(fxParam, base, time);
        this._fxLockUntil.delete(fxParam);
      }
    }
  }

  /** Smoothly restore all currently active FX step locks back to their user baselines. */
  clearStepLocks(time = this.ctx.currentTime) {
    if (this._fxLockUntil.size === 0) return;
    for (const fxParam of this._fxLockUntil.keys()) {
      const base = this.get(fxParam);
      if (base != null) this.scheduleParam(fxParam, base, time, 0.015);
    }
    this._fxLockUntil.clear();
  }

  /** Full object with every flat FX param (including neutral defaults). */
  toFullJSON() {
    return {
      eqBypass: this.isStageBypassed("eq") ? 1 : 0,
      eqLowGain: this.eq.lowGain ?? 0,
      eqLowFreq: this.eq.lowFreq ?? 120,
      eqMidGain: this.eq.midGain ?? 0,
      eqMidFreq: this.eq.midFreq ?? 1000,
      eqMidQ: this.eq.midQ ?? 1,
      eqHighGain: this.eq.highGain ?? 0,
      eqHighFreq: this.eq.highFreq ?? 6000,
      wahBypass: this.isStageBypassed("wah") ? 1 : 0,
      wahWet: this.wah.wet ?? 0,
      wahBaseFreq: this.wah.baseFreq ?? 320,
      wahSensitivity: this.wah.sensitivity ?? 0.65,
      wahQ: this.wah.q ?? 6,
      wahLfo: this.wah.lfoAmount ?? 0,
      wahRate: this.wah.rate ?? 1.5,
      phaserBypass: this.isStageBypassed("phaser") ? 1 : 0,
      phaserWet: this.phaser.wet ?? 0,
      phaserRate: this.phaser.rate ?? 0.4,
      phaserDepth: this.phaser.depth ?? 0.7,
      phaserFeedback: this.phaser.feedback ?? 0.4,
      phaserCenter: this.phaser.center ?? 900,
      phaserSpread: this.phaser.spread ?? 1,
      tremoloBypass: this.isStageBypassed("tremolo") ? 1 : 0,
      tremoloDepth: this.tremolo.depth ?? 0,
      tremoloRate: this.tremolo.rate ?? 4,
      tremoloSync: this.tremolo.sync ?? 0,
      tremoloDiv: this.tremolo.div ?? 3,
      tremoloShape: this.tremolo.shape ?? 0,
      tremoloSpread: this.tremolo.spread ?? 0,
      reverbBypass: this.isStageBypassed("reverb") ? 1 : 0,
      reverbWet: this.reverb.wet ?? 0,
      reverbDecay: this.reverb.decay ?? 2.5,
      reverbPreDelay: this.reverb.preDelay ?? 0,
      reverbHpFreq: this.reverb.hpFreq ?? 80,
      reverbLpFreq: this.reverb.lpFreq ?? 8000,
      reverbDamping: this.reverb.damping ?? 0.5,
      reverbWidth: this.reverb.width ?? 1,
      delayBypass: this.isStageBypassed("delay") ? 1 : 0,
      delayInterval: this.delay.interval ?? 0.75,
      delayFeedback: this.delay.feedback ?? 0.35,
      delayMix: this.delay.wet ?? 0,
      delayFilterSweep: this.delay.filterSweep ?? 0,
      delayModulation: this.delay.modulation ?? 0,
      delayPingPong: this.delay.pingPong ?? 0,
      chorusBypass: this.isStageBypassed("chorus") ? 1 : 0,
      chorusVoices: this.chorus.voices ?? 3,
      chorusRate: this.chorus.rate ?? 0.8,
      chorusDepth: this.chorus.depth ?? 0.5,
      chorusDelay: this.chorus.delay ?? 10,
      chorusFeedback: this.chorus.feedback ?? 0,
      chorusWet: this.chorus.wet ?? 0,
      chorusSpread: this.chorus.spread ?? 1,
      chorusShape: CHORUS_SHAPES.indexOf(this.chorus.shape ?? "sine"),
      filterBypass: this.isStageBypassed("filter") ? 1 : 0,
      filterSweep: this.filter.sweep ?? 0,
      filterQ: this.filter.q ?? 0.7,
      driveBypass: this.isStageBypassed("drive") ? 1 : 0,
      driveMix: this.saturator.wet ?? 0,
      driveAmount: this.saturator.amount ?? 0.35,
      driveTone: this.saturator.tone ?? 12000,
      driveMode: this.saturator.mode ?? 0,
      punchBypass: this.isStageBypassed("punch") ? 1 : 0,
      punchMix: this.punch.mix ?? 0,
      punchThreshold: this.punch.threshold ?? -18,
      punchRatio: this.punch.ratio ?? 4,
      punchAttack: Math.round((this.punch.attack ?? 0.015) * 1000),
      punchRelease: Math.round((this.punch.release ?? 0.12) * 1000),
      punchMakeup: this.punch.makeup ?? 0,
      widthBypass: this.isStageBypassed("width") ? 1 : 0,
      widthAmount: this.width.width ?? 1,
      widthHaas: this.width.haasMs ?? 0,
      widthMonoBass: this.width.monoBass ?? 0,
      widthMonoFreq: this.width.monoFreq ?? 120,
      sidechainBypass: this.isStageBypassed("sidechain") ? 1 : 0,
      compAmount: this.compressor.amount ?? 0.7,
      compAttack: Math.round((this.compressor.attack ?? 0.01) * 1000),
      compRelease: this._compReleaseMs ?? 200,
      compSync: this._compSync ? 1 : 0,
      compReleaseBeats: this._compReleaseBeats ?? 3,
      compThreshold: this.compressor.threshold ?? 0.1,
      limiterBypass: this.isStageBypassed("limiter") ? 1 : 0,
      limiterEnabled: this.limiter.enabled ? 1 : 0,
      limiterDrive: this.limiter.drive ?? 0,
      limiterThreshold: this.limiter.threshold ?? -1.5,
    };
  }

  /** Sparse FX params — omits values equal to `FX_DEFAULTS` (pass `{ sparse: false }` for all keys). */
  toJSON({ sparse = true } = {}) {
    const full = this.toFullJSON();
    if (!sparse) return full;
    const out = {};
    for (const [k, v] of Object.entries(full)) {
      const def = FX_DEFAULTS[k];
      if (def === undefined || Math.abs(Number(v) - Number(def)) > 1e-6) {
        out[k] = v;
      }
    }
    return out;
  }

  /**
   * Normalize a saved `fx` object to current param names/values (legacy saves).
   * Returns { params, legacy } — `legacy` holds raw values with no current param.
   */
  static normalize(obj) {
    const params = { ...obj };
    const legacy = {};
    if (typeof params.chorusShape === "string") params.chorusShape = Math.max(0, CHORUS_SHAPES.indexOf(params.chorusShape));
    if (typeof params.tremoloShape === "string") params.tremoloShape = Math.max(0, TREMOLO_SHAPES.indexOf(params.tremoloShape));
    if (params.delayFilterSweep == null && params.delayFilterFreq != null) legacy.delayFilterFreq = params.delayFilterFreq;
    if (params.filterSweep == null) {
      if (params.lpFreq != null) legacy.lpFreq = params.lpFreq;
      if (params.hpFreq != null) legacy.hpFreq = params.hpFreq;
    }
    for (const k of ["delayFilterFreq", "lpFreq", "hpFreq", "compSourceId"]) delete params[k];
    return { params, legacy };
  }

  /** Apply legacy-only values (see normalize). */
  applyLegacy(legacy) {
    this.onEdit?.();
    if (legacy.delayFilterFreq != null) this.delay.filterFreq = legacy.delayFilterFreq;
    if (legacy.lpFreq != null) this.filter.lpFreq = legacy.lpFreq;
    if (legacy.hpFreq != null) this.filter.hpFreq = legacy.hpFreq;
  }

  /** Restore from the song format (headless — the UI version also moves knobs). */
  fromJSON(obj, { resetDefaults = true } = {}) {
    if (!obj) return;
    const { params, legacy } = FxChain.normalize(obj);
    if (resetDefaults) {
      const cur = this.toFullJSON();
      for (const [k, defVal] of Object.entries(FX_DEFAULTS)) {
        if (!(k in params) && cur[k] != null && Math.abs(Number(cur[k]) - Number(defVal)) > 1e-6) {
          this.set(k, defVal);
        }
      }
    }
    for (const [k, v] of Object.entries(params)) if (v != null) this.set(k, typeof v === "number" ? v : parseFloat(v));
    this.applyLegacy(legacy);
  }
}

export default FxChain;
