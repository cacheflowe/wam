import "../ui/step-seq.js";
import WebAudioInstrumentBase from "../global/instrument-base.js";
import { WebAudioControlsBase, createSection, createCtrl, enumStack } from "../ui/controls-base.js";
import { buildChordFromScale, scaleNoteOptions, scaleNotesInRange } from "../global/scales.js";
import { WorkletVoiceHost } from "../global/dsp/worklet-loader.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/synth-neuro.json" with { type: "json" };
import { presetMap } from "../global/presets.js";

/**
 * WebAudioSynthNeuro — Frequency-split Neurofunk & Reese Bass synthesizer.
 *
 * Parallel clean mono sub + crossover-split mid/top engine (6 osc sources)
 * feeding a Z-Plane dual-filter sandwich (Filter A → Mid-Stage Drive → Filter B)
 * with 5 neuro topologies (`lp-notch`, `dual-notch`, `formant`, `bp-comb`, `phaser`).
 */
export default class WebAudioSynthNeuro extends WebAudioInstrumentBase {
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  static TRIGGER_ARGS = { trigger: ["notes", "duration", "velocity", "time"] };
  static PATTERN_ROLE = "bass";
  static NOTE_RANGE = [24, 60];

  static PARAMS = [
    // ---- Core & Sub Split ----
    { param: "source", label: "Source", type: "enum",
      options: ["reese", "hoover", "square", "fm", "fold", "sync"],
      optionLabels: ["Reese", "Hoover", "Pulse", "FM", "Fold", "Sync"],
      group: "osc", role: "wave", priority: 1, rand: { weights: [4, 2, 2, 2, 2, 1] },
      tooltip: "Mid/top oscillator engine (detuned Reese saws, PWM Hoover, Hollow Pulse, 2-op FM, Wavefold, or Hard Sync)." },
    { param: "detune", label: "Detune", min: 0, max: 60, step: 0.5,
      group: "osc", role: "detune", priority: 1, rand: { min: 8, max: 42 },
      tooltip: "Detune beating speed across unison oscillators in cents." },
    { param: "grit", label: "Grit", min: 0, max: 1, step: 0.01,
      group: "osc", role: "index", priority: 1, rand: { min: 0.15, max: 0.78 },
      tooltip: "Source-dependent harmonic bite (FM index, wavefold depth, pulse width, or sync ratio)." },
    { param: "subLevel", label: "Sub", min: 0, max: 1, step: 0.01,
      group: "osc", role: "body", priority: 1, rand: { min: 0.45, max: 0.9 },
      tooltip: "Parallel clean mono sub level (0 = mid-only layer for 808 Bass Follow)." },
    { param: "crossover", label: "Split Hz", min: 40, max: 300, step: 1, scale: "log",
      group: "filter", role: "tone", priority: 2, rand: { min: 85, max: 165 },
      tooltip: "Highpass crossover carving lows out of the mid/top distortion path (40 Hz = bypass)." },
    { param: "stereoWidth", label: "Width", min: 0, max: 1, step: 0.01,
      group: "osc", role: "noise", priority: 2, rand: { min: 0.25, max: 0.85 },
      tooltip: "Stereo width above the sub crossover (sub stays dead-center mono)." },
    { param: "mono", label: "Mono", type: "bool",
      group: "osc", role: "unison", priority: 2, rand: { weights: [8, 1] },
      tooltip: "Monophonic legato portamento vs 6-voice polyphonic chords/stabs." },

    // ---- Z-Plane Sandwich & Drive ----
    { param: "filterMode", label: "Z-Mode", type: "enum",
      options: ["lp-notch", "dual-notch", "formant", "bp-comb", "phaser"],
      optionLabels: ["LP+Notch", "Dual Notch", "Formant", "BP+Comb", "Phaser"],
      group: "filter", role: "filterType", priority: 1, rand: { weights: [4, 3, 2, 2, 2] },
      tooltip: "Z-Plane dual-filter topology wrapped around the mid-stage drive." },
    { param: "cutoff", label: "Cutoff", min: 80, max: 12000, step: 5, scale: "log",
      group: "filter", role: "cutoff", priority: 1, rand: { min: 420, max: 2600 },
      tooltip: "Center frequency of the Z-Plane dual-filter sandwich." },
    { param: "morph", label: "Morph", min: 0, max: 1, step: 0.01,
      group: "filter", role: "feedback", priority: 1, rand: { min: 0.12, max: 0.72 },
      tooltip: "Opposing filter twist, vowel morph, comb delay, or phaser sweep position." },
    { param: "resonance", label: "Res", min: 0.5, max: 12, step: 0.1,
      group: "filter", role: "resonance", priority: 1, rand: { min: 1.8, max: 7.2 },
      tooltip: "Notch/formant/comb resonance depth." },
    { param: "modEnvAmt", label: "Env Amt", min: -1, max: 1, step: 0.01,
      group: "filter", role: "envAmt", priority: 1, rand: { min: -0.4, max: 0.88 },
      tooltip: "Morph envelope depth driving Cutoff and Morph." },
    { param: "driveMode", label: "Circuit", type: "enum",
      options: ["mackie", "tube", "fuzz", "fold"],
      optionLabels: ["Mackie", "Tube", "Fuzz", "Fold"],
      group: "character", role: "click", priority: 2, rand: { weights: [4, 3, 2, 2] },
      tooltip: "Mid-stage distortion circuit sandwiched between Filter A and Filter B." },
    { param: "drive", label: "Drive", min: 0, max: 1, step: 0.01,
      group: "character", role: "drive", priority: 1, rand: { min: 0.2, max: 0.75 },
      tooltip: "Mid-stage overdrive saturation intensity." },

    // ---- Morph Env ----
    { param: "modDest", label: "M.Dest", type: "enum",
      options: ["zplane", "all", "grit", "lfo-rate", "lfo-depth"],
      optionLabels: ["Z-Plane", "All", "Grit+Drv", "LFO Rate", "LFO Fade"],
      legacyDefault: "zplane", group: "filter-env", role: "keytrack", priority: 1, rand: { weights: [4, 3, 2, 2, 2] },
      tooltip: "What Morph Env shapes over time: Z-Plane filter/morph, All (Z+Grit+Drive), Grit+Drive only, LFO Speed, or LFO Fade-In." },
    { param: "midSwell", label: "Mid Swell", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "filter-env", role: "level", priority: 2, rand: { min: 0, max: 0.75, bias: 1.8 },
      tooltip: "0 = Sub & Mids share Amp Env. Up to 1 = clean Sub hits immediately while Mid/Top growl swells along Morph Env." },
    { param: "modAttack", label: "M.Atk", min: 0.001, max: 4, step: 0.001, scale: "log",
      group: "filter-env", role: "filterAttack", priority: 2, rand: { min: 0.002, max: 0.35, bias: 2.0 },
      tooltip: "Morph envelope attack time (up to 4s for multi-bar neuro builds)." },
    { param: "modDecay", label: "M.Dec", min: 0.01, max: 4, step: 0.01, scale: "log",
      group: "filter-env", role: "filterDecay", priority: 1, rand: { min: 0.12, max: 1.1 },
      tooltip: "Morph envelope decay time." },
    { param: "modSustain", label: "M.Sus", min: 0, max: 1, step: 0.01,
      group: "filter-env", role: "filterSustain", priority: 2, rand: { min: 0.05, max: 0.55 },
      tooltip: "Morph envelope sustain level." },
    { param: "modRelease", label: "M.Rel", min: 0.015, max: 3, step: 0.01, scale: "log",
      group: "filter-env", role: "filterRelease", priority: 3, rand: { min: 0.08, max: 0.6 },
      tooltip: "Morph envelope release time." },

    // ---- Amp Env ----
    { param: "attack", label: "Attack", min: 0.001, max: 2, step: 0.001, scale: "log",
      group: "amp-env", role: "attack", priority: 1, rand: { min: 0.001, max: 0.06, bias: 2.5 },
      tooltip: "Amplitude envelope attack time." },
    { param: "decay", label: "Decay", min: 0.01, max: 3, step: 0.01, scale: "log",
      group: "amp-env", role: "decay", priority: 1, rand: { min: 0.12, max: 0.8 },
      tooltip: "Amplitude envelope decay time." },
    { param: "sustain", label: "Sustain", min: 0, max: 1, step: 0.01,
      group: "amp-env", role: "sustain", priority: 2, rand: { min: 0.45, max: 0.95 },
      tooltip: "Amplitude sustain level during held notes." },
    { param: "release", label: "Release", min: 0.015, max: 3, step: 0.01, scale: "log",
      group: "amp-env", role: "release", priority: 2, rand: { min: 0.08, max: 0.45 },
      tooltip: "Amplitude release time." },
    { param: "gate", label: "Gate", min: 0.1, max: 16, step: 0.05, scale: "log",
      group: "seq", role: "gate", priority: 2, rand: false,
      tooltip: "Sequenced note length in steps." },

    // ---- LFO & Glide ----
    { param: "lfoSync", label: "Sync", type: "enum",
      options: [0, 16, 8, 4, 2, 1, 0.5, 0.25],
      optionLabels: ["Free", "4 bar", "2 bar", "1 bar", "1/2", "1/4", "1/8", "1/16"],
      legacyDefault: 0, group: "mod", role: "lfoOn", priority: 1, rand: { weights: [4, 1, 1, 2, 2, 2, 2, 1] },
      tooltip: "Lock LFO cycle to song BPM, or use Free Hz Rate." },
    { param: "lfoDest", label: "Dest", type: "enum",
      options: ["morph", "cutoff", "grit", "pitch"],
      optionLabels: ["Morph", "Cutoff", "Grit", "Pitch"],
      group: "mod", role: "lfoTarget", priority: 2, rand: { weights: [5, 3, 2, 1] },
      tooltip: "LFO modulation destination." },
    { param: "lfoShape", label: "Shape", type: "enum",
      options: ["sine", "triangle", "saw", "ramp", "sh"],
      optionLabels: ["Sine", "Tri", "Saw", "Ramp", "S&H"],
      group: "mod", role: "lfoShape", priority: 3, rand: { weights: [4, 3, 1, 1, 1] },
      tooltip: "LFO waveform shape." },
    { param: "lfoRate", label: "Rate", min: 0.05, max: 20, step: 0.01, scale: "log",
      group: "mod", role: "lfoRate", priority: 1, rand: { min: 0.35, max: 6.5 },
      tooltip: "LFO speed in Hz." },
    { param: "lfoDepth", label: "Depth", min: 0, max: 1, step: 0.01,
      group: "mod", role: "lfoDepth", priority: 1, rand: { min: 0.1, max: 0.65 },
      tooltip: "LFO modulation amount." },
    { param: "glide", label: "Glide", min: 0, max: 0.5, step: 0.005, scale: "log",
      group: "pitch", role: "glide", priority: 1, rand: { min: 0, max: 0.14, bias: 2 },
      tooltip: "Legato portamento slide time in Mono mode." },
    { param: "pitchEnvAmt", label: "P.Env", min: -24, max: 24, step: 1,
      group: "pitch", role: "pitchAmt", priority: 3, rand: { min: -5, max: 12, bias: 1.5 },
      tooltip: "Fast pitch transient depth in semitones." },
    { param: "pitchEnvDecay", label: "P.Dec", min: 0.005, max: 0.5, step: 0.005, scale: "log",
      group: "pitch", role: "pitchDecay", priority: 3, rand: { min: 0.015, max: 0.09 },
      tooltip: "Pitch transient decay time." },

    // ---- Sequencing ----
    { param: "octaveOffset", label: "Octave", min: -2, max: 2, step: 1,
      group: "pitch", role: "octave", priority: 3, rand: false,
      tooltip: "Shift all notes up or down by octaves." },
    { param: "octaveJumpProb", label: "Oct Jump", min: 0, max: 1, step: 0.01,
      group: "seq", role: "octaveJump", priority: 3, rand: false,
      tooltip: "Probability of randomly jumping an octave each step." },
  ];

  static constrain(v) {
    if (v.filterMode === "bp-comb" && v.resonance > 8.5) v.resonance = 8.5;
    if (v.subLevel > 0.5 && v.attack > 0.15) v.attack = 0.06;
    return v;
  }

  constructor(ctx, preset = "Default") {
    super(ctx, null);

    this.source = "reese";
    this.detune = 24;
    this.grit = 0.35;
    this.subLevel = 0.72;
    this.crossover = 110;
    this.stereoWidth = 0.55;
    this.mono = true;

    this.filterMode = "lp-notch";
    this.cutoff = 950;
    this.morph = 0.45;
    this.resonance = 3.8;
    this.modEnvAmt = 0.55;
    this.driveMode = "mackie";
    this.drive = 0.45;

    this._modDest = "zplane";
    this._midSwell = 0;
    this.modAttack = 0.015;
    this.modDecay = 0.36;
    this.modSustain = 0.28;
    this.modRelease = 0.25;

    this.attack = 0.004;
    this.decay = 0.22;
    this.sustain = 0.85;
    this.release = 0.18;
    this.gate = 1;

    this._lfoSync = 0;
    this._bpm = 120;
    this._lfoDest = "morph";
    this._lfoShape = "sine";
    this._lfoRate = 1.6;
    this._lfoDepth = 0.35;

    this.glide = 0.04;
    this.pitchEnvAmt = 0;
    this.pitchEnvDecay = 0.03;

    this.octaveOffset = 0;
    this.octaveJumpProb = 0;
    this._scaleName = "Minor";
    this._chordSize = 1;

    this._worklet = new WorkletVoiceHost(
      ctx,
      new URL("./synth-neuro.worklet.js", import.meta.url).href,
      "wam-synth-neuro",
    );
    this._worklet.connect(this._out);

    this.applyPreset(preset);
  }

  get modDest() { return this._modDest; }
  set modDest(v) { this._modDest = v; this._postLiveParams(); }

  get midSwell() { return this._midSwell; }
  set midSwell(v) { this._midSwell = v; this._postLiveParams(); }

  get lfoSync() { return this._lfoSync; }
  set lfoSync(v) { this._lfoSync = v; this._postLiveParams(); }

  get bpm() { return this._bpm; }
  set bpm(v) { this._bpm = v; this._postLiveParams(); }

  get lfoDest() { return this._lfoDest; }
  set lfoDest(v) { this._lfoDest = v; this._postLiveParams(); }

  get lfoShape() { return this._lfoShape; }
  set lfoShape(v) { this._lfoShape = v; this._postLiveParams(); }

  get lfoRate() { return this._lfoRate; }
  set lfoRate(v) { this._lfoRate = v; this._postLiveParams(); }

  get lfoDepth() { return this._lfoDepth; }
  set lfoDepth(v) { this._lfoDepth = v; this._postLiveParams(); }

  _postLiveParams() {
    this._worklet?.post({
      type: "params",
      params: {
        modDest: this._modDest,
        midSwell: this._midSwell,
        lfoSync: this._lfoSync,
        bpm: this._bpm,
        lfoDest: this._lfoDest,
        lfoShape: this._lfoShape,
        lfoRate: this._lfoRate,
        lfoDepth: this._lfoDepth,
      },
    });
  }

  _paramSnapshot() {
    return {
      source: this.source,
      detune: this.detune,
      grit: this.grit,
      subLevel: this.subLevel,
      crossover: this.crossover,
      stereoWidth: this.stereoWidth,
      mono: this.mono,
      filterMode: this.filterMode,
      cutoff: this.cutoff,
      morph: this.morph,
      resonance: this.resonance,
      modEnvAmt: this.modEnvAmt,
      modDest: this._modDest,
      midSwell: this._midSwell,
      driveMode: this.driveMode,
      drive: this.drive,
      modAttack: this.modAttack,
      modDecay: this.modDecay,
      modSustain: this.modSustain,
      modRelease: this.modRelease,
      attack: this.attack,
      decay: this.decay,
      sustain: this.sustain,
      release: this.release,
      lfoSync: this._lfoSync,
      bpm: this._bpm,
      lfoDest: this._lfoDest,
      lfoShape: this._lfoShape,
      lfoRate: this._lfoRate,
      lfoDepth: this._lfoDepth,
      glide: this.glide,
      pitchEnvAmt: this.pitchEnvAmt,
      pitchEnvDecay: this.pitchEnvDecay,
    };
  }

  setScale(rootMidi, scaleName) {
    this._scaleRoot = rootMidi;
    this._scaleName = scaleName;
  }

  reset() {
    this._worklet?.post({ type: "reset" });
  }

  trigger(midiNotes, stepDurSec = 0.25, velocity = 0.85, atTime = 0) {
    const t = atTime > 0 ? atTime : this.ctx.currentTime;
    const raw = Array.isArray(midiNotes) ? midiNotes : [midiNotes];
    const shift = this.octaveOffset * 12 + (Math.random() < this.octaveJumpProb ? 12 : 0);
    const notes = this.mono ? [raw[0] + shift] : raw.map((n) => n + shift);
    const holdSec = Math.max(0.02, stepDurSec || 0.25);
    const gainScale = 1 / Math.sqrt(notes.length);
    const params = this._paramSnapshot();

    notes.forEach((midi, idx) => {
      const pan = notes.length > 1 ? ((idx / (notes.length - 1)) - 0.5) * 0.6 : 0;
      this._worklet?.post({
        type: "trigger",
        time: t,
        midi,
        noteKey: raw[idx] ?? raw[0],
        holdSec,
        velocity,
        gainScale,
        pan,
        params,
      });
    });
    return this;
  }

  noteOn(midiNotes, velocity = 0.85, atTime = 0) {
    const t = atTime > 0 ? atTime : this.ctx.currentTime;
    const raw = Array.isArray(midiNotes) ? midiNotes : [midiNotes];
    const shift = this.octaveOffset * 12;
    const notes = this.mono ? [raw[0]] : raw;
    const gainScale = 1 / Math.sqrt(notes.length);
    const params = this._paramSnapshot();

    notes.forEach((n, idx) => {
      const pan = notes.length > 1 ? ((idx / (notes.length - 1)) - 0.5) * 0.6 : 0;
      this._worklet?.post({
        type: "trigger",
        time: t,
        midi: n + shift,
        noteKey: n,
        holdSec: null,
        sustain: true,
        velocity,
        gainScale,
        pan,
        params,
      });
    });
    return this;
  }

  noteOff(midiNotes = null, atTime = 0) {
    const t = atTime > 0 ? atTime : this.ctx.currentTime;
    if (midiNotes == null) {
      this._worklet?.post({ type: "noteOff", noteKey: null, time: t });
      return this;
    }
    const raw = Array.isArray(midiNotes) ? midiNotes : [midiNotes];
    for (const n of raw) {
      this._worklet?.post({ type: "noteOff", noteKey: n, time: t });
    }
    return this;
  }

  triggerSequenceStep(index, s, subTime, subStepDur) {
    const chordSize = this.mono ? 1 : (this._chordSize ?? 1);
    const baseNote = s.note ?? 29;
    const chord = chordSize === 1 ? baseNote : buildChordFromScale(baseNote, this._scaleName, chordSize);
    const velocity = typeof s.velocity === "number" ? s.velocity : s.accent ? 1.0 : 0.78;
    this._triggerRatcheted(s, subTime, subStepDur, (t, dur) => this.trigger(chord, dur, velocity, t));
  }

  destroy() {
    this._worklet?.destroy();
    try { this._out?.disconnect(); } catch {}
  }
}

// ---- Controls companion component ----

export class WebAudioSynthNeuroControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioSynthNeuro.PARAMS);

  static DEFAULT_PATTERN() {
    const active = new Set([0, 3, 6, 8, 10, 14]);
    return Array.from({ length: 16 }, (_, i) => ({
      active: active.has(i),
      note: i === 6 || i === 14 ? 32 : 29,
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
    this._chordSize = 1;
  }

  _defaultColor() { return "#f3a"; }
  _defaultTitle() { return "Neuro Bass"; }
  _fxTitle() { return "Neuro FX"; }
  _defaultJamKey() { return "n"; }

  _triggerJam(time, stepDurationSec) {
    const notes = scaleNotesInRange(this._rootMidi, this._scaleName, 24, 52);
    if (notes.length) {
      const note = notes[Math.floor(Math.random() * notes.length)];
      const chord =
        this._instrument?.mono || this._chordSize === 1
          ? note
          : buildChordFromScale(note, this._scaleName, this._chordSize);
      this._instrument.trigger(chord, stepDurationSec || 0.25, 0.9, time);
    }
  }

  bind(instrument, ctx, options = {}) {
    this._chordSize = options.chordSize ?? 1;
    instrument.chordSize = this._chordSize;
    instrument.setScale(this._rootMidi, this._scaleName);
    if (options.fx?.bpm) instrument.bpm = options.fx.bpm;
    super.bind(instrument, ctx, options);
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    // ---- Core & Split ----
    const { el: oscEl, controls: oscCtrl } = createSection("Core & Split");
    oscCtrl.appendChild(enumStack(mkSlider("source"), mkSlider("mono")));
    oscCtrl.appendChild(mkSlider("detune"));
    oscCtrl.appendChild(mkSlider("grit"));
    oscCtrl.appendChild(mkSlider("subLevel"));
    oscCtrl.appendChild(mkSlider("crossover"));
    oscCtrl.appendChild(mkSlider("stereoWidth"));
    controls.appendChild(oscEl);

    // ---- Z-Plane & Drive ----
    const { el: fltEl, controls: fltCtrl } = createSection("Z-Plane & Drive");
    fltCtrl.appendChild(enumStack(mkSlider("filterMode"), mkSlider("driveMode")));
    fltCtrl.appendChild(mkSlider("cutoff"));
    fltCtrl.appendChild(mkSlider("morph"));
    fltCtrl.appendChild(mkSlider("resonance"));
    fltCtrl.appendChild(mkSlider("drive"));
    fltCtrl.appendChild(mkSlider("modEnvAmt"));
    controls.appendChild(fltEl);

    // ---- Morph Env ----
    const { el: modEnvEl, controls: modEnvCtrl } = createSection("Morph Env");
    modEnvCtrl.appendChild(mkSlider("modDest"));
    modEnvCtrl.appendChild(mkSlider("midSwell"));
    modEnvCtrl.appendChild(mkSlider("modAttack"));
    modEnvCtrl.appendChild(mkSlider("modDecay"));
    modEnvCtrl.appendChild(mkSlider("modSustain"));
    modEnvCtrl.appendChild(mkSlider("modRelease"));
    controls.appendChild(modEnvEl);

    // ---- Amp Env ----
    const { el: envEl, controls: envCtrl } = createSection("Amp Env");
    envCtrl.appendChild(mkSlider("attack"));
    envCtrl.appendChild(mkSlider("decay"));
    envCtrl.appendChild(mkSlider("sustain"));
    envCtrl.appendChild(mkSlider("release"));
    envCtrl.appendChild(mkSlider("gate"));
    controls.appendChild(envEl);

    // ---- LFO & Glide ----
    const { el: modEl, controls: modCtrl } = createSection("LFO & Glide");
    modCtrl.appendChild(enumStack(mkSlider("lfoDest"), mkSlider("lfoShape")));
    modCtrl.appendChild(mkSlider("lfoSync"));
    modCtrl.appendChild(mkSlider("lfoRate"));
    modCtrl.appendChild(mkSlider("lfoDepth"));
    modCtrl.appendChild(mkSlider("glide"));
    modCtrl.appendChild(mkSlider("pitchEnvAmt"));
    modCtrl.appendChild(mkSlider("pitchEnvDecay"));
    modCtrl.appendChild(mkSlider("octaveOffset", { label: "Offset" }));
    modCtrl.appendChild(mkSlider("octaveJumpProb", { label: "Jump Prob" }));
    controls.appendChild(modEl);

    // ---- Sequencer ----
    const { controls: seqCtrl } = this._buildSequencerSection({ onRandomize: () => this.randomize() });

    const chordWrap = createCtrl("Chord", { tooltip: "Number of notes per step trigger (when Mono is Off)." });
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
      steps: WebAudioSynthNeuroControls.DEFAULT_PATTERN(),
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
  }

  setScale(rootMidi, scaleName) {
    this._rootMidi = rootMidi;
    this._scaleName = scaleName;
    if (this._instrument) this._instrument.setScale(rootMidi, scaleName);
    this._seq?.setNoteOptions(scaleNoteOptions(rootMidi, scaleName, 24, 60));
  }
}

customElements.define("wam-synth-neuro-controls", WebAudioSynthNeuroControls);
