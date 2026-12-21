import "../ui/slider.js";
import "../ui/step-seq.js";
import { buildChordFromScale, scaleNotesInRange, scaleNoteOptions } from "../global/scales.js";
import WebAudioInstrumentBase from "../global/instrument-base.js";
import { WebAudioControlsBase, createSection, createCtrl, enumStack } from "../ui/controls-base.js";
import { applyADSR } from "../global/dsp/envelope.js";
import { makeSoftClipCurve } from "../global/dsp/distortion.js";
import { WorkletVoiceHost } from "../global/dsp/worklet-loader.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/synth-fm.json" with { type: "json" };
import { presetMap } from "../global/presets.js";

/**
 * WebAudioSynthFM — Polyphonic 4-operator Phase-Modulation (PM) FM synthesizer.
 *
 * Modern mode (`voicing: "modern"`) runs a sample-accurate AudioWorklet core
 * (`synth-fm.worklet.js`) with:
 *   - True audio-rate Phase Modulation (PM) + 1-sample DX-style feedback
 *   - 4 operator algorithms (`2op`, `stack`, `tine`, `dual`)
 *   - 7 band-friendly operator waveforms (including TX81Z halfSine / absSine / pulseSine)
 *   - Optional harmonic ratio snapping + fine detune, velocity-to-mod-index,
 *     and LFO routing to Filter, FM Mod Index, or Vibrato
 *
 * Legacy songs (`voicing: "classic"`) continue using the v1 Web Audio path.
 */
export default class WebAudioSynthFM extends WebAudioInstrumentBase {
  static PARAM_KEY_MAP = {
    carrierRatio: "fmCarrierRatio",
    carrierWaveform: "fmCarrierWaveform",
    modRatio: "fmModRatio",
    modIndex: "fmModIndex",
    modWaveform: "fmModWaveform",
    modAttack: "fmModAttack",
    modDecay: "fmModDecay",
    modSustain: "fmModSustain",
    modRelease: "fmModRelease",
    feedback: "fmFeedback",
    subLevel: "fmSubLevel",
    drive: "fmDrive",
    attack: "fmAttack",
    decay: "fmDecay",
    sustain: "fmSustain",
    release: "fmRelease",
    filterFreq: "fmFilterFreq",
    filterQ: "fmFilterQ",
    detune: "fmDetune",
    volume: "fmVolume",
    unison: "fmUnison",
    unisonSpread: "fmUnisonSpread",
  };

  static LFO_INTERVALS = [
    { label: "Off", beats: 0 },
    { label: "4 bar", beats: 16 },
    { label: "2 bar", beats: 8 },
    { label: "1 bar", beats: 4 },
    { label: "1/2", beats: 2 },
    { label: "1/4", beats: 1 },
    { label: "1/8", beats: 0.5 },
    { label: "1/16", beats: 0.25 },
  ];

  /** Musical carrier/modulator ratios randomize/mutate snap to. */
  static CARRIER_RATIOS = [0.5, 1, 2, 3];
  static MOD_RATIOS = [0.5, 1, 1.41, 1.5, 2, 2.5, 3, 3.14, 3.5, 4, 5, 6, 7];
  static OP3_RATIOS = [1, 1.5, 2, 3, 4, 5, 7, 10, 14];

  static WAVEFORMS = ["sine", "triangle", "sawtooth", "square", "halfSine", "absSine", "pulseSine"];
  static WAVEFORM_LABELS = ["SIN", "TRI", "SAW", "SQR", "HALF", "ABS", "PLS"];

  /**
   * Param schema (see global/param-schema.js). Single source of truth for the
   * UI, serialization, randomize/mutate, and hardware mapping.
   */
  static PARAMS = [
    // ---- FM operators ----
    { param: "voicing", label: "Mode", type: "enum", options: ["classic", "modern"],
      optionLabels: ["Classic", "Modern"], legacyDefault: "classic",
      group: "osc", role: "tone", priority: 3, rand: { weights: [0, 1] },
      tooltip: "Classic = v1 Web Audio FM (legacy songs); Modern = 4-op Phase Modulation worklet with 1-sample feedback." },
    { param: "algorithm", label: "Algo", type: "enum", options: ["2op", "stack", "tine", "dual"],
      optionLabels: ["2-Op", "Stack", "Tine+Body", "Dual Mod"], legacyDefault: "2op",
      group: "osc", role: "wave", priority: 1, rand: { weights: [2, 3, 3, 2] },
      tooltip: "Operator routing: 2-Op (2→1), Stack (4→3→2→1), Tine+Body (parallel E-piano pairs), or Dual Mod ((2+3)→1)." },
    { param: "carrierRatio", label: "Carrier", min: 0.5, max: 4, step: 0.01,
      group: "osc", role: "ratio", priority: 2, rand: { min: 0.5, max: 2 },
      tooltip: "Carrier frequency ratio relative to note pitch." },
    { param: "carrierWaveform", label: "Car Wave", type: "enum",
      options: WebAudioSynthFM.WAVEFORMS, optionLabels: WebAudioSynthFM.WAVEFORM_LABELS,
      legacyDefault: "sine",
      group: "osc", role: "wave", priority: 2, rand: { weights: [6, 3, 1, 1, 2, 1, 1] },
      tooltip: "Carrier waveform. Sine = classic DX; Half/Abs/Pulse add TX81Z character." },
    { param: "ratioMode", label: "Ratio Snap", type: "enum", options: ["harmonic", "free"],
      optionLabels: ["Harmonic", "Free"], legacyDefault: "free",
      group: "osc", role: "ratio", priority: 3, rand: { weights: [4, 1] },
      tooltip: "Harmonic snaps Mod Ratio to musical integer/half-step ratios; Free allows continuous metallic tuning." },
    { param: "modRatio", label: "Mod Ratio", min: 0.5, max: 8, step: 0.01,
      group: "osc", role: "ratio", priority: 1, rand: { min: 0.5, max: 7 },
      tooltip: "Modulator frequency ratio. Shapes harmonic structure." },
    { param: "modFine", label: "Mod Fine", min: -0.5, max: 0.5, step: 0.005, legacyDefault: 0,
      group: "osc", role: "detune", priority: 3, rand: { min: -0.04, max: 0.04 },
      tooltip: "Fine offset added to Mod Ratio for chorus/bell shimmer or metallic beating." },
    { param: "modIndex", label: "Mod Index", min: 0, max: 12, step: 0.1,
      group: "osc", role: "index", priority: 1, rand: { min: 0.5, max: 5.5 },
      tooltip: "FM modulation depth. Higher = brighter, denser harmonics." },
    { param: "modWaveform", label: "Mod Wave", type: "enum",
      options: WebAudioSynthFM.WAVEFORMS, optionLabels: WebAudioSynthFM.WAVEFORM_LABELS,
      legacyDefault: "sine",
      group: "osc", role: "wave", priority: 2, rand: { weights: [6, 2, 1, 1, 2, 2, 1] },
      tooltip: "Modulator waveform. Sine = classic FM; others add rich/edgy sidebands." },
    { param: "op3Ratio", label: "Op3 Ratio", min: 0.5, max: 14, step: 0.5, legacyDefault: 1,
      group: "osc", role: "ratio", priority: 2, rand: { min: 1, max: 14 },
      tooltip: "Operator 3 / Tine frequency ratio (used in Stack, Tine+Body, and Dual Mod algorithms)." },
    { param: "op3Index", label: "Op3 Depth", min: 0, max: 8, step: 0.1, legacyDefault: 0,
      group: "osc", role: "index", priority: 2, rand: { min: 0, max: 4.5 },
      tooltip: "Operator 3 / Tine modulation or mix depth." },
    { param: "feedback", label: "Feedback", min: 0, max: 1000, step: 1,
      group: "osc", role: "feedback", priority: 2, rand: { min: 0, max: 45, bias: 2 },
      tooltip: "Modulator self-feedback (smooth sawtooth grit in 0–100, metallic overdrive above 100)." },
    { param: "subLevel", label: "Sub", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "osc", role: "level", priority: 2, rand: { min: 0, max: 0.45, bias: 1.8 },
      tooltip: "Pure sine sub-oscillator (1 octave down) for solid low-end weight." },
    // ---- Modulator (brightness) envelope ----
    { param: "modAttack", label: "M.Atk", min: 0.001, max: 2, step: 0.001,
      group: "filter-env", role: "filterAttack", priority: 3, rand: { min: 0.001, max: 0.12, bias: 2 },
      tooltip: "How quickly FM modulation reaches peak intensity." },
    { param: "modDecay", label: "M.Dec", min: 0.01, max: 4, step: 0.01,
      group: "filter-env", role: "filterDecay", priority: 1, rand: { min: 0.04, max: 1.2 },
      tooltip: "How quickly FM modulation decays to Mod Sustain." },
    { param: "modSustain", label: "M.Sus", min: 0, max: 1, step: 0.01,
      group: "filter-env", role: "filterSustain", priority: 2, rand: { min: 0, max: 0.65 },
      tooltip: "Modulation depth held while note is gated (0–1 of peak)." },
    { param: "modRelease", label: "M.Rel", min: 0.01, max: 4, step: 0.01,
      group: "filter-env", role: "filterRelease", priority: 3, rand: { min: 0.08, max: 1.4 },
      tooltip: "How quickly FM modulation fades after note-off." },
    { param: "op3Decay", label: "Op3 Dec", min: 0.01, max: 3, step: 0.01, legacyDefault: 0.2,
      group: "filter-env", role: "filterDecay", priority: 3, rand: { min: 0.03, max: 0.8 },
      tooltip: "Operator 3 / Tine decay time." },
    // ---- Unison ----
    { param: "unison", label: "Unison", type: "bool",
      group: "osc", role: "unison", priority: 3,
      tooltip: "Stack 3 detuned, stereo-panned voices per note." },
    { param: "unisonSpread", label: "Spread", min: 0, max: 50, step: 1,
      group: "osc", role: "detune", priority: 3, rand: { min: 4, max: 22 },
      tooltip: "Detune & stereo width spread for unison voices." },
    // ---- Amp envelope ----
    { param: "attack", label: "Attack", min: 0.001, max: 2, step: 0.001,
      group: "amp-env", role: "attack", priority: 1, rand: { min: 0.001, max: 0.25, bias: 2.5 },
      tooltip: "Amplitude envelope attack time." },
    { param: "decay", label: "Decay", min: 0.01, max: 2, step: 0.01,
      group: "amp-env", role: "decay", priority: 1, rand: { min: 0.08, max: 1.2 },
      tooltip: "Amplitude envelope decay time." },
    { param: "sustain", label: "Sustain", min: 0, max: 1, step: 0.01,
      group: "amp-env", role: "sustain", priority: 1, rand: { min: 0.1, max: 0.85 },
      tooltip: "Amplitude sustain level (0–1) during held notes." },
    { param: "release", label: "Release", min: 0.01, max: 4, step: 0.01,
      group: "amp-env", role: "release", priority: 2, rand: { min: 0.08, max: 1.4 },
      tooltip: "Amplitude envelope release time after note-off." },
    { param: "gate", label: "Gate", min: 0.1, max: 16, step: 0.05, scale: "log",
      group: "amp-env", role: "gate", priority: 2, rand: false,
      tooltip: "Sequenced note length in steps." },
    // ---- Filter & Drive ----
    { param: "filterFreq", apply: "live", label: "Filter", min: 100, max: 16000, step: 1, scale: "log",
      group: "filter", role: "cutoff", priority: 1, rand: { min: 1400, max: 14000 },
      tooltip: "Lowpass filter cutoff frequency." },
    { param: "filterQ", apply: "live", label: "Filter Q", min: 0.5, max: 20, step: 0.1,
      group: "filter", role: "resonance", priority: 2, rand: { min: 0.5, max: 5 },
      tooltip: "Filter resonance." },
    { param: "drive", label: "Drive", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "character", role: "drive", priority: 2, rand: { min: 0, max: 0.35, bias: 2 },
      tooltip: "Warm soft-clip saturation before the filter." },
    { param: "velToMod", label: "Vel→Mod", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "character", role: "envAmt", priority: 2, rand: { min: 0, max: 0.65 },
      tooltip: "Velocity / step accents open up FM modulation index." },
    { param: "detune", label: "Detune", min: -50, max: 50, step: 1,
      group: "pitch", role: "pitch", priority: 3, rand: { min: 0, max: 6 },
      tooltip: "Global pitch detune in cents." },
    // ---- LFO ----
    { param: "lfoInterval", label: "Rate", type: "enum", options: [0, 16, 8, 4, 2, 1, 0.5, 0.25],
      optionLabels: ["Off", "4 bar", "2 bar", "1 bar", "1/2", "1/4", "1/8", "1/16"],
      group: "mod", role: "lfoRate", priority: 3, rand: { weights: [6, 1, 1, 2, 1, 1, 0, 0] },
      tooltip: "LFO cycle length, synced to BPM. Off = no LFO." },
    { param: "lfoShape", label: "Shape", type: "enum", options: ["sine", "triangle", "sawtooth", "square"],
      group: "mod", role: "lfoShape", priority: 3, rand: { weights: [3, 2, 1, 1] },
      tooltip: "LFO waveform." },
    { param: "lfoDest", label: "Dest", type: "enum", options: ["filter", "modIndex", "pitch"],
      optionLabels: ["Filter", "FM Index", "Vibrato"], legacyDefault: "filter",
      group: "mod", role: "lfoTarget", priority: 2, rand: { weights: [3, 3, 1] },
      tooltip: "LFO target: Filter cutoff, FM Mod Index, or pitch Vibrato." },
    { param: "lfoDepth", label: "LFO Depth", min: 0, max: 4000, step: 10,
      group: "mod", role: "lfoDepth", priority: 3, rand: { min: 0, max: 1400, bias: 1.5 },
      tooltip: "LFO modulation depth (Hz for Filter, scaled depth for FM Index / Vibrato)." },
    // ---- Pitch / sequencing (part-level: excluded from randomize) ----
    { param: "octaveOffset", label: "Octave", min: -2, max: 2, step: 1,
      group: "pitch", role: "octave", priority: 3, rand: false,
      tooltip: "Shift all notes up or down by octaves." },
    { param: "octaveJumpProb", label: "Oct Jump", min: 0, max: 1, step: 0.01,
      group: "seq", role: "octaveJump", priority: 3, rand: false,
      tooltip: "Probability of randomly jumping an octave each step." },
  ];

  /** Cross-param rules applied after randomize/mutate (see sound-design.js). */
  static constrain(v) {
    const snap = (x, set) => set.reduce((best, r) => (Math.abs(r - x) < Math.abs(best - x) ? r : best), set[0]);
    if (typeof v.carrierRatio === "number") v.carrierRatio = snap(v.carrierRatio, WebAudioSynthFM.CARRIER_RATIOS);
    if (typeof v.modRatio === "number") v.modRatio = snap(v.modRatio, WebAudioSynthFM.MOD_RATIOS);
    if (typeof v.op3Ratio === "number") v.op3Ratio = snap(v.op3Ratio, WebAudioSynthFM.OP3_RATIOS);
    if (v.modIndex > 3.5 && v.feedback > 30) v.feedback = 30;
    if (v.modWaveform !== "sine" && v.modIndex > 3.2) v.modIndex = 3.2;
    if (v.carrierWaveform !== "sine" && v.modIndex > 4) v.modIndex = 4;
    return v;
  }

  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  static TRIGGER_ARGS = { trigger: ["notes", "duration", "time", "velocity"] };
  static PATTERN_ROLE = "keys";
  static NOTE_RANGE = [24, 60];

  constructor(ctx, preset = "Default") {
    super(ctx, null);

    this.voicing = "modern";
    this.algorithm = "tine";
    this.carrierRatio = 1;
    this.carrierWaveform = "sine";
    this.ratioMode = "harmonic";
    this.modRatio = 2;
    this.modFine = 0;
    this.modIndex = 2.5;
    this.op3Ratio = 14;
    this.op3Index = 2.2;
    this.op3Decay = 0.09;
    this.modAttack = 0.002;
    this.modDecay = 0.25;
    this.modSustain = 0.15;
    this.modRelease = 0.25;
    this.modWaveform = "sine";
    this.feedback = 0;
    this.subLevel = 0;
    this._drive = 0;
    this.velToMod = 0.35;
    this.unison = false;
    this.unisonSpread = 10;
    this.attack = 0.005;
    this.decay = 0.25;
    this.sustain = 0.4;
    this.release = 0.35;
    this.detune = 0;
    this.gate = 1;

    this._driveNode = ctx.createWaveShaper();
    this._filter = ctx.createBiquadFilter();
    this._filter.type = "lowpass";
    this._filter.frequency.value = 9000;
    this._filter.Q.value = 1;

    this._driveNode.connect(this._filter);
    this._filter.connect(this._out);
    this._updateDriveCurve(0);

    // Filter LFO — continuous oscillator modulating filter cutoff when lfoDest === "filter"
    this._lfo = ctx.createOscillator();
    this._lfo.type = "sine";
    this._lfo.frequency.value = 0;
    this._lfoGain = ctx.createGain();
    this._lfoGain.gain.value = 0;
    this._lfo.connect(this._lfoGain);
    this._lfoGain.connect(this._filter.frequency);
    this._lfo.start();

    this._lfoInterval = 0;
    this._lfoDepthVal = 0;
    this._lfoDest = "filter";
    this._bpm = 120;
    this.octaveOffset = 0;
    this.octaveJumpProb = 0;
    this._scaleName = "Minor";
    this._chordSize = 3;

    // 4-op Phase-Modulation AudioWorklet voice engine (bypasses shared post-chord _driveNode;
    // applies clean per-voice unity-gain drive inside the worklet instead)
    this._worklet = new WorkletVoiceHost(
      ctx,
      new URL("./synth-fm.worklet.js", import.meta.url).href,
      "wam-synth-fm",
    );
    this._worklet.connect(this._filter);

    const initialPreset = preset && WebAudioSynthFM.PRESETS[preset] ? preset : "E_Piano";
    this.applyPreset(initialPreset);
  }

  _updateDriveCurve(amount) {
    this._driveNode.curve = makeSoftClipCurve(amount);
    this._driveNode.oversample = amount > 0.2 ? "2x" : "none";
  }

  get drive() {
    return this._drive ?? 0;
  }
  set drive(v) {
    this._drive = v;
    if (this._driveNode) this._updateDriveCurve(v);
  }

  /** Live params: the shared post-voice filter (its own filter LFO adds on top). */
  _liveParam(param) {
    if (param === "filterFreq") return { target: this._filter.frequency };
    if (param === "filterQ") return { target: this._filter.Q };
    return null;
  }

  get filterFreq() {
    return this._filterFreqVal ?? this._filter.frequency.value;
  }
  set filterFreq(v) {
    this._setLive("filterFreq", "_filterFreqVal", v);
  }

  get filterQ() {
    return this._filterQVal ?? this._filter.Q.value;
  }
  set filterQ(v) {
    this._setLive("filterQ", "_filterQVal", v);
  }

  get lfoDepth() {
    return this._lfoDepthVal;
  }
  set lfoDepth(v) {
    this._lfoDepthVal = v;
    this._syncFilterLfo();
    this._postLiveParams();
  }

  get lfoDest() {
    return this._lfoDest;
  }
  set lfoDest(v) {
    this._lfoDest = v;
    this._syncFilterLfo();
    this._postLiveParams();
  }

  get lfoShape() {
    return this._lfo.type;
  }
  set lfoShape(v) {
    this._lfo.type = v;
    this._postLiveParams();
  }

  get lfoInterval() {
    return this._lfoInterval;
  }
  set lfoInterval(beats) {
    this._lfoInterval = beats;
    this._updateLfoRate();
    this._postLiveParams();
  }

  get bpm() {
    return this._bpm;
  }
  set bpm(v) {
    this._bpm = v;
    this._updateLfoRate();
    this._postLiveParams();
  }

  _syncFilterLfo() {
    if (!this._lfoGain) return;
    this._lfoGain.gain.value = this._lfoDest === "filter" ? (this._lfoDepthVal ?? 0) : 0;
  }

  _updateLfoRate() {
    if (this._lfoInterval <= 0 || this._bpm <= 0) {
      this._lfo.frequency.value = 0;
    } else {
      const beatDurationSec = 60 / this._bpm;
      this._lfo.frequency.value = 1 / (this._lfoInterval * beatDurationSec);
    }
  }

  _postLiveParams() {
    this._worklet?.post({
      type: "params",
      params: {
        lfoInterval: this._lfoInterval,
        lfoShape: this._lfo.type,
        lfoDepth: this._lfoDepthVal,
        lfoDest: this._lfoDest,
        bpm: this._bpm,
      },
    });
  }

  _voiceParamSnapshot() {
    return {
      algorithm: this.algorithm,
      carrierRatio: this.carrierRatio,
      carrierWaveform: this.carrierWaveform,
      ratioMode: this.ratioMode,
      modRatio: this.modRatio,
      modFine: this.modFine,
      modIndex: this.modIndex,
      modWaveform: this.modWaveform,
      op3Ratio: this.op3Ratio,
      op3Index: this.op3Index,
      op3Decay: this.op3Decay,
      feedback: this.feedback,
      subLevel: this.subLevel,
      modAttack: this.modAttack,
      modDecay: this.modDecay,
      modSustain: this.modSustain,
      modRelease: this.modRelease,
      attack: this.attack,
      decay: this.decay,
      sustain: this.sustain,
      release: this.release,
      velToMod: this.velToMod,
      drive: this.drive,
      detune: this.detune,
    };
  }

  /**
   * @param {number|number[]} midiNotes  Single note or chord array
   * @param {number} stepDurSec          Gated note duration in seconds
   * @param {number} atTime              Scheduled AudioContext time
   * @param {number} velocity            Note velocity (0–1)
   */
  trigger(midiNotes, stepDurSec = 0.25, atTime = 0, velocity = 0.85) {
    const t = atTime > 0 ? atTime : this.ctx.currentTime;
    const raw = Array.isArray(midiNotes) ? midiNotes : [midiNotes];
    const shift = this.octaveOffset * 12 + (Math.random() < this.octaveJumpProb ? 12 : 0);
    const notes = raw.map((n) => n + shift);

    // Classic v1 voice path for existing songs (voicing === "classic")
    if (this.voicing === "classic") {
      const dur = this.attack + this.decay + this.release + 0.1;
      const gainScale = 1 / notes.length;
      if (this.unison) {
        const voices = 3;
        const spread = this.unisonSpread;
        for (const midi of notes) {
          for (let i = 0; i < voices; i++) {
            const detune = (i - (voices - 1) / 2) * spread;
            this._legacyVoice(midi, dur, t, gainScale / voices, detune);
          }
          if ((this.subLevel ?? 0) > 0.01) {
            this._subVoice(midi, dur, t, gainScale * this.subLevel);
          }
        }
      } else {
        for (const midi of notes) {
          this._legacyVoice(midi, dur, t, gainScale, 0);
          if ((this.subLevel ?? 0) > 0.01) {
            this._subVoice(midi, dur, t, gainScale * this.subLevel);
          }
        }
      }
      return this;
    }

    const holdSec = Math.max(0.02, stepDurSec || 0.25);
    // Constant-power scaling keeps chords and unison full instead of dropping -19dB
    const noteScale = 1 / Math.sqrt(notes.length);

    if (this._worklet && !this._worklet.failed) {
      const params = this._voiceParamSnapshot();
      if (this.unison) {
        const voices = 3;
        const spread = this.unisonSpread ?? 10;
        const voiceScale = noteScale / Math.sqrt(voices);
        const panWidth = Math.min(0.85, 0.25 + (spread / 50) * 0.6);
        const pans = [-panWidth, 0, panWidth];
        for (const midi of notes) {
          for (let i = 0; i < voices; i++) {
            const detune = (i - 1) * spread;
            this._worklet.post({
              type: "trigger",
              time: t,
              midi,
              holdSec,
              velocity,
              gainScale: voiceScale,
              pan: pans[i],
              detune,
              params,
            });
          }
        }
      } else {
        for (const midi of notes) {
          this._worklet.post({
            type: "trigger",
            time: t,
            midi,
            holdSec,
            velocity,
            gainScale: noteScale,
            pan: 0,
            detune: 0,
            params,
          });
        }
      }
      return this;
    }

    // Fallback Web Audio path when AudioWorklet is unavailable
    if (this.unison) {
      const voices = 3;
      const spread = this.unisonSpread ?? 10;
      const voiceScale = noteScale / Math.sqrt(voices);
      const panWidth = Math.min(0.85, 0.25 + (spread / 50) * 0.6);
      const pans = [-panWidth, 0, panWidth];
      for (const midi of notes) {
        for (let i = 0; i < voices; i++) {
          const detune = (i - 1) * spread;
          this._voice(midi, holdSec, t, voiceScale, detune, pans[i]);
        }
        if ((this.subLevel ?? 0) > 0.01) {
          this._subVoice(midi, holdSec, t, noteScale * this.subLevel);
        }
      }
    } else {
      for (const midi of notes) {
        this._voice(midi, holdSec, t, noteScale, 0, 0);
        if ((this.subLevel ?? 0) > 0.01) {
          this._subVoice(midi, holdSec, t, noteScale * this.subLevel);
        }
      }
    }
    return this;
  }

  noteOn(midiNotes, velocity = 0.85, atTime = 0) {
    const t = atTime > 0 ? atTime : this.ctx.currentTime;
    if (this.voicing === "classic" || !this._worklet || this._worklet.failed) {
      return this.trigger(midiNotes, 1.5, t, velocity);
    }
    const raw = Array.isArray(midiNotes) ? midiNotes : [midiNotes];
    const shift = this.octaveOffset * 12;
    const noteScale = 1 / Math.sqrt(raw.length);
    const params = this._voiceParamSnapshot();

    if (this.unison) {
      const voices = 3;
      const spread = this.unisonSpread ?? 10;
      const voiceScale = noteScale / Math.sqrt(voices);
      const panWidth = Math.min(0.85, 0.25 + (spread / 50) * 0.6);
      const pans = [-panWidth, 0, panWidth];
      for (const rawMidi of raw) {
        for (let i = 0; i < voices; i++) {
          this._worklet.post({
            type: "trigger",
            time: t,
            midi: rawMidi + shift,
            noteKey: rawMidi,
            holdSec: null,
            sustain: true,
            velocity,
            gainScale: voiceScale,
            pan: pans[i],
            detune: (i - 1) * spread,
            params,
          });
        }
      }
    } else {
      for (const rawMidi of raw) {
        this._worklet.post({
          type: "trigger",
          time: t,
          midi: rawMidi + shift,
          noteKey: rawMidi,
          holdSec: null,
          sustain: true,
          velocity,
          gainScale: noteScale,
          pan: 0,
          detune: 0,
          params,
        });
      }
    }
    return this;
  }

  noteOff(midiNotes = null, atTime = 0) {
    if (!this._worklet || this._worklet.failed) return this;
    const t = atTime > 0 ? atTime : this.ctx.currentTime;
    if (midiNotes == null) {
      this._worklet.post({ type: "noteOff", noteKey: null, time: t });
      return this;
    }
    const raw = Array.isArray(midiNotes) ? midiNotes : [midiNotes];
    for (const n of raw) {
      this._worklet.post({ type: "noteOff", noteKey: n, time: t });
    }
    return this;
  }

  _subVoice(midi, holdSec, t, peakGain) {
    const ctx = this.ctx;
    const dest = this._drive > 0.005 ? this._driveNode : this._filter;
    const subFreq = WebAudioInstrumentBase._midiToFreq(midi) * 0.5;
    const subOsc = ctx.createOscillator();
    const subEnv = ctx.createGain();
    subOsc.type = "sine";
    subOsc.frequency.value = subFreq;

    applyADSR(subEnv.gain, {
      start: t,
      peak: peakGain * 0.85,
      attack: this.attack,
      decay: this.decay,
      sustain: this.sustain,
      release: this.release,
      releaseAt: t + holdSec,
    });

    subOsc.connect(subEnv);
    subEnv.connect(dest);
    const stopAt = t + holdSec + this.release + 0.06;
    subOsc.start(t);
    subOsc.stop(stopAt);
    subOsc.onended = () => {
      subOsc.disconnect();
      subEnv.disconnect();
    };
  }

  _voice(midi, holdSec, t, gainScale = 1, detune = 0, pan = 0) {
    const ctx = this.ctx;
    const dest = this._drive > 0.005 ? this._driveNode : this._filter;
    const baseFreq = WebAudioInstrumentBase._midiToFreq(midi);
    const carrierFreq = baseFreq * this.carrierRatio;
    const modFreq = baseFreq * this.modRatio;
    const modDepth = modFreq * this.modIndex;

    const toWebAudioWave = (w) => (["sine", "triangle", "sawtooth", "square"].includes(w) ? w : "sine");

    // ---- Modulator ----
    const modOsc = ctx.createOscillator();
    modOsc.type = toWebAudioWave(this.modWaveform);
    modOsc.frequency.value = modFreq;
    modOsc.detune.value = this.detune + detune;

    const modEnv = ctx.createGain();
    applyADSR(modEnv.gain, {
      start: t,
      peak: modDepth,
      attack: this.modAttack,
      decay: this.modDecay,
      sustain: this.modSustain,
      release: this.modRelease,
      releaseAt: t + holdSec,
    });

    // ---- Carrier ----
    const carrierOsc = ctx.createOscillator();
    carrierOsc.type = toWebAudioWave(this.carrierWaveform);
    carrierOsc.frequency.value = carrierFreq;
    carrierOsc.detune.value = this.detune + detune;

    const carrierEnv = ctx.createGain();
    applyADSR(carrierEnv.gain, {
      start: t,
      peak: gainScale,
      attack: this.attack,
      decay: this.decay,
      sustain: this.sustain,
      release: this.release,
      releaseAt: t + holdSec,
    });

    modOsc.connect(modEnv);
    modEnv.connect(carrierOsc.frequency);
    carrierOsc.connect(carrierEnv);

    let panner = null;
    if (pan !== 0 && typeof ctx.createStereoPanner === "function") {
      panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      carrierEnv.connect(panner);
      panner.connect(dest);
    } else {
      carrierEnv.connect(dest);
    }

    const stopAt = t + holdSec + Math.max(this.release, this.modRelease) + 0.06;
    modOsc.start(t);
    modOsc.stop(stopAt);
    carrierOsc.start(t);
    carrierOsc.stop(stopAt);

    carrierOsc.onended = () => {
      modOsc.disconnect();
      modEnv.disconnect();
      carrierOsc.disconnect();
      carrierEnv.disconnect();
      if (panner) panner.disconnect();
    };
  }

  _legacyVoice(midi, dur, atTime, gainScale = 1, detune = 0) {
    const ctx = this.ctx;
    const dest = this._drive > 0.005 ? this._driveNode : this._filter;
    const baseFreq = WebAudioInstrumentBase._midiToFreq(midi);
    const carrierFreq = baseFreq * this.carrierRatio;
    const modFreq = baseFreq * this.modRatio;
    const modDepth = carrierFreq * this.modIndex;

    const modOsc = ctx.createOscillator();
    modOsc.type = ["sine", "triangle", "sawtooth", "square"].includes(this.modWaveform) ? this.modWaveform : "sine";
    modOsc.frequency.value = modFreq;

    const modEnv = ctx.createGain();
    applyADSR(modEnv.gain, {
      start: atTime,
      peak: modDepth,
      attack: this.modAttack,
      decay: this.modDecay,
      sustain: this.modSustain,
      release: this.modRelease,
      releaseAt: atTime + dur,
    });

    if (this.feedback > 0) {
      const feedbackGain = ctx.createGain();
      feedbackGain.gain.value = this.feedback;
      modOsc.connect(feedbackGain);
      feedbackGain.connect(modOsc.frequency);
    }

    const carrierOsc = ctx.createOscillator();
    carrierOsc.type = ["sine", "triangle", "sawtooth", "square"].includes(this.carrierWaveform) ? this.carrierWaveform : "sine";
    carrierOsc.frequency.value = carrierFreq;
    carrierOsc.detune.value = this.detune + detune;

    const sus = Math.max(0.0001, this.sustain) * gainScale;
    const carrierEnv = ctx.createGain();
    carrierEnv.gain.setValueAtTime(0, atTime);
    carrierEnv.gain.linearRampToValueAtTime(gainScale, atTime + this.attack);
    carrierEnv.gain.exponentialRampToValueAtTime(sus, atTime + this.attack + this.decay);
    carrierEnv.gain.setValueAtTime(sus, atTime + this.attack + this.decay);
    carrierEnv.gain.exponentialRampToValueAtTime(0.0001, atTime + this.attack + this.decay + this.release);

    modOsc.connect(modEnv);
    modEnv.connect(carrierOsc.frequency);
    carrierOsc.connect(carrierEnv);
    carrierEnv.connect(dest);

    modOsc.start(atTime);
    modOsc.stop(atTime + dur + this.modRelease);
    carrierOsc.start(atTime);
    carrierOsc.stop(atTime + dur);

    carrierOsc.onended = () => {
      modOsc.disconnect();
      modEnv.disconnect();
      carrierOsc.disconnect();
      carrierEnv.disconnect();
    };
  }

  static DEFAULT_EXTRA_PARAMS = {
    voicing: "modern",
    algorithm: "2op",
    carrierWaveform: "sine",
    ratioMode: "free",
    modFine: 0,
    op3Ratio: 1,
    op3Index: 0,
    op3Decay: 0.2,
    subLevel: 0,
    drive: 0,
    velToMod: 0,
    lfoInterval: 0,
    lfoShape: "sine",
    lfoDest: "filter",
    modAttack: 0.002,
    modDecay: 0.2,
    modSustain: 0.12,
    modRelease: 0.25,
    modWaveform: "sine",
    feedback: 0,
    unison: false,
    unisonSpread: 10,
  };

  applyPreset(name) {
    Object.assign(this, WebAudioSynthFM.DEFAULT_EXTRA_PARAMS);
    super.applyPreset(name);
  }

  /** Trigger the sequence step, building a chord from the current scale and handling ratchet. */
  triggerSequenceStep(index, s, subTime, subStepDur) {
    const chordSize = this._chordSize ?? 1;
    const chord = chordSize === 1 ? s.note + 24 : buildChordFromScale(s.note + 24, this._scaleName, chordSize);
    const velocity = typeof s.velocity === "number" ? s.velocity : s.accent ? 1.0 : 0.78;
    this._triggerRatcheted(s, subTime, subStepDur, (t, dur) => this.trigger(chord, dur, t, velocity));
  }

  destroy() {
    this._worklet?.destroy();
    try { this._lfo?.stop(); } catch {}
    try { this._lfo?.disconnect(); } catch {}
    try { this._lfoGain?.disconnect(); } catch {}
    try { this._driveNode?.disconnect(); } catch {}
    try { this._filter?.disconnect(); } catch {}
    try { this._out?.disconnect(); } catch {}
  }
}

// ---- Controls companion component ----

export class WebAudioSynthFMControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioSynthFM.PARAMS);

  static DEFAULT_PATTERN() {
    const active = new Set([0, 8]);
    return Array.from({ length: 16 }, (_, i) => ({
      active: active.has(i),
      note: 29,
      probability: 1,
      ratchet: 1,
      conditions: "off",
    }));
  }

  constructor() {
    super();
    this._chordSizeSelect = null;
    this._rootMidi = 29;
    this._scaleName = "Minor";
    this._chordSize = 3;
  }

  _defaultColor() {
    return "#4af";
  }
  _defaultTitle() {
    return "FM Synth";
  }
  _fxTitle() {
    return "FM FX";
  }

  _defaultJamKey() {
    return "n";
  }

  _triggerJam(time, stepDurationSec) {
    const notes = scaleNotesInRange(this._rootMidi, this._scaleName, 24, 48);
    if (notes.length) {
      const note = notes[Math.floor(Math.random() * notes.length)];
      const chord =
        this._chordSize === 1 ? note + 24 : buildChordFromScale(note + 24, this._scaleName, this._chordSize);
      this._instrument.trigger(chord, stepDurationSec, time, 0.9);
    }
  }

  bind(instrument, ctx, options = {}) {
    this._chordSize = options.chordSize ?? 3;
    instrument._chordSize = this._chordSize;
    instrument.setScale(this._rootMidi, this._scaleName);
    if (options.fx?.bpm) instrument.bpm = options.fx.bpm;
    super.bind(instrument, ctx, options);
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    // ---- FM Operators ----
    const { el: fmEl, controls: fmCtrl } = createSection("FM Operators");
    fmCtrl.appendChild(enumStack(mkSlider("voicing"), mkSlider("algorithm"), mkSlider("ratioMode")));
    fmCtrl.appendChild(enumStack(mkSlider("carrierWaveform"), mkSlider("modWaveform")));
    fmCtrl.appendChild(mkSlider("carrierRatio"));
    fmCtrl.appendChild(mkSlider("modRatio"));
    fmCtrl.appendChild(mkSlider("modFine"));
    fmCtrl.appendChild(mkSlider("modIndex"));
    fmCtrl.appendChild(mkSlider("op3Ratio"));
    fmCtrl.appendChild(mkSlider("op3Index"));
    fmCtrl.appendChild(mkSlider("feedback"));
    fmCtrl.appendChild(mkSlider("subLevel"));
    controls.appendChild(fmEl);

    // ---- Modulator Envelope ----
    const { el: modEnvEl, controls: modEnvCtrl } = createSection("Mod Env");
    modEnvCtrl.appendChild(mkSlider("modAttack"));
    modEnvCtrl.appendChild(mkSlider("modDecay"));
    modEnvCtrl.appendChild(mkSlider("modSustain"));
    modEnvCtrl.appendChild(mkSlider("modRelease"));
    modEnvCtrl.appendChild(mkSlider("op3Decay"));
    controls.appendChild(modEnvEl);

    // ---- Amp Envelope ----
    const { el: envEl, controls: envCtrl } = createSection("Amp Env");
    envCtrl.appendChild(mkSlider("attack"));
    envCtrl.appendChild(mkSlider("decay"));
    envCtrl.appendChild(mkSlider("sustain"));
    envCtrl.appendChild(mkSlider("release"));
    envCtrl.appendChild(mkSlider("gate"));
    controls.appendChild(envEl);

    // ---- Unison & Filter ----
    const { el: filtEl, controls: filtCtrl } = createSection("Filter & Width");
    filtCtrl.appendChild(mkSlider("unison"));
    filtCtrl.appendChild(mkSlider("unisonSpread", { label: "Spread" }));
    filtCtrl.appendChild(mkSlider("filterFreq", { label: "Cutoff" }));
    filtCtrl.appendChild(mkSlider("filterQ", { label: "Res" }));
    filtCtrl.appendChild(mkSlider("drive"));
    filtCtrl.appendChild(mkSlider("velToMod"));
    filtCtrl.appendChild(mkSlider("detune"));
    controls.appendChild(filtEl);

    // ---- LFO ----
    const { el: lfoEl, controls: lfoCtrl } = createSection("LFO");
    lfoCtrl.appendChild(enumStack(mkSlider("lfoInterval"), mkSlider("lfoShape"), mkSlider("lfoDest")));
    lfoCtrl.appendChild(mkSlider("lfoDepth", { label: "Depth" }));
    controls.appendChild(lfoEl);

    // ---- Octave ----
    const { el: octEl, controls: octCtrl } = createSection("Octave");
    octCtrl.appendChild(mkSlider("octaveOffset", { label: "Offset" }));
    octCtrl.appendChild(mkSlider("octaveJumpProb", { label: "Jump Prob" }));
    controls.appendChild(octEl);

    // ---- Sequencer ----
    const { controls: seqCtrl } = this._buildSequencerSection({ onRandomize: () => this.randomize() });

    const chordWrap = createCtrl("Chord", { tooltip: "Number of notes per step trigger." });
    this._chordSizeSelect = document.createElement("select");
    this._chordSizeSelect.className = "wam-select";
    [1, 2, 3, 4].forEach((n) => {
      const opt = document.createElement("option");
      opt.value = n;
      opt.textContent = n === 1 ? "1 note" : `${n} notes`;
      if (n === this._chordSize) opt.selected = true;
      this._chordSizeSelect.appendChild(opt);
    });
    this._chordSizeSelect.addEventListener("change", () => {
      this._chordSize = parseInt(this._chordSizeSelect.value);
      this._instrument.chordSize = this._chordSize;
      this._emitChange();
    });
    chordWrap.appendChild(this._chordSizeSelect);
    seqCtrl.appendChild(chordWrap);

    this._createSequencer(expanded, color);
  }

  _seqInitOptions(color) {
    return {
      steps: WebAudioSynthFMControls.DEFAULT_PATTERN(),
      noteOptions: scaleNoteOptions(this._rootMidi, this._scaleName, 24, 60),
      accent: true,
      probability: true,
      ratchet: true,
      conditions: true,
      color,
    };
  }

  set bpm(v) {
    if (this._fxUnit) this._fxUnit.bpm = v;
    if (this._instrument) this._instrument.bpm = v;
  }

  _extendJSON(obj) {
    obj.chordSize = this._chordSize;
  }

  _restoreExtra(obj) {
    if (obj.chordSize != null) {
      this._chordSize = obj.chordSize;
      if (this._instrument) this._instrument.chordSize = obj.chordSize;
      if (this._chordSizeSelect) this._chordSizeSelect.value = obj.chordSize;
    }
    const inst = this._instrument;
    if (!inst) return;
    if (obj.lfoInterval != null) inst.lfoInterval = obj.lfoInterval;
    if (obj.lfoShape != null) inst.lfoShape = obj.lfoShape;
    if (obj.lfoDest != null) inst.lfoDest = obj.lfoDest;
    if (obj.modAttack != null) inst.modAttack = obj.modAttack;
    if (obj.modDecay != null) inst.modDecay = obj.modDecay;
    if (obj.modSustain != null) inst.modSustain = obj.modSustain;
    if (obj.modRelease != null) inst.modRelease = obj.modRelease;
    if (obj.modWaveform != null) inst.modWaveform = obj.modWaveform;
    if (obj.feedback != null) inst.feedback = obj.feedback;
    if (obj.unison != null) inst.unison = obj.unison;
    if (obj.unisonSpread != null) inst.unisonSpread = obj.unisonSpread;
  }

  setScale(rootMidi, scaleName) {
    this._rootMidi = rootMidi;
    this._scaleName = scaleName;
    if (this._instrument) this._instrument.setScale(rootMidi, scaleName);
    this._seq?.setNoteOptions(scaleNoteOptions(rootMidi, scaleName, 24, 60));
  }
}

customElements.define("wam-synth-fm-controls", WebAudioSynthFMControls);
