import "../ui/step-seq.js";
import WebAudioInstrumentBase from "../global/instrument-base.js";
import { WebAudioControlsBase, createSection, createCtrl, enumStack } from "../ui/controls-base.js";
import { buildChordFromScale, scaleNoteOptions, scaleNotesInRange } from "../global/scales.js";
import { WorkletVoiceHost } from "../global/dsp/worklet-loader.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/synth-westcoast.json" with { type: "json" };
import { presetMap } from "../global/presets.js";

/**
 * WebAudioSynthWestCoast — Wavefolder + Vactrol LPG synthesizer.
 *
 * Complex oscillator (Through-Zero PM + Ring Mod) → 2x oversampled clean
 * wavefolder with asymmetry bias & DC blocker → resonant vactrol Low-Pass Gate
 * with crisp Amp Env + dedicated Tone Env ADSRs.
 */
export default class WebAudioSynthWestCoast extends WebAudioInstrumentBase {
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  static TRIGGER_ARGS = { trigger: ["notes", "duration", "velocity", "time"] };
  static PATTERN_ROLE = "lead";
  static NOTE_RANGE = [24, 72];

  static PARAMS = [
    // ---- Complex Oscillator & Wavefolder ----
    { param: "wave", label: "Wave", type: "enum", options: ["sine", "triangle"],
      group: "osc", role: "wave", priority: 2, rand: { weights: [3, 2] },
      tooltip: "Principal oscillator base shape before wavefolding." },
    { param: "fold", label: "Fold", min: 0, max: 1, step: 0.01,
      group: "osc", role: "tone", priority: 1, rand: { min: 0.15, max: 0.85 },
      tooltip: "Wavefolder drive depth — adds rich, gnarly odd & even overtones without a filter." },
    { param: "symmetry", label: "Sym", min: -1, max: 1, step: 0.01,
      group: "osc", role: "detune", priority: 2, rand: { min: -0.5, max: 0.5 },
      tooltip: "Wavefolder DC bias asymmetry — introduces warm even harmonics and vocal sweeps." },
    { param: "fmRatio", label: "FM Ratio", min: 0.5, max: 8, step: 0.5,
      group: "osc", role: "ratio", priority: 2, rand: { min: 0.5, max: 4 },
      tooltip: "Modulator-to-principal oscillator frequency ratio." },
    { param: "fmIndex", label: "FM Index", min: 0, max: 6, step: 0.05,
      group: "osc", role: "index", priority: 1, rand: { min: 0, max: 2.8 },
      tooltip: "Through-Zero FM depth." },
    { param: "ringMod", label: "Ring Mod", min: 0, max: 1, step: 0.01,
      group: "osc", role: "noise", priority: 3, rand: { min: 0, max: 0.35, bias: 2 },
      tooltip: "Blend in principal × modulator ring-modulation sidebands." },
    { param: "mono", label: "Mono", type: "bool",
      group: "osc", role: "unison", priority: 3, rand: false,
      tooltip: "Monophonic voice with glide vs 6-voice polyphonic." },
    // ---- Vactrol Low-Pass Gate ----
    { param: "lpgMode", label: "LPG Mode", type: "enum", options: ["both", "lpf", "vca"],
      optionLabels: ["Both", "LPF", "VCA"],
      group: "filter", role: "filterType", priority: 1, rand: { weights: [5, 3, 2] },
      tooltip: "Both = coupled vactrol filter + amp gate; LPF = filter only; VCA = amp only." },
    { param: "lpgCutoff", label: "LPG Cut", min: 120, max: 16000, step: 10, scale: "log",
      group: "filter", role: "cutoff", priority: 1, rand: { min: 1400, max: 12000 },
      tooltip: "Peak cutoff frequency of the resonant Low-Pass Gate." },
    { param: "lpgRes", label: "LPG Res", min: 0.5, max: 10, step: 0.1,
      group: "filter", role: "resonance", priority: 1, rand: { min: 0.8, max: 6.5 },
      tooltip: "Low-Pass Gate filter resonance (Q)." },
    { param: "vactrolRing", label: "Ring", min: 0, max: 1, step: 0.01,
      group: "filter", role: "body", priority: 2, rand: { min: 0.15, max: 0.75 },
      tooltip: "Vactrol photoresistor sluggish tail — longer values give woody Buchla ring-out." },
    { param: "foldEnvAmt", label: "Fold Env", min: -1, max: 1, step: 0.01,
      group: "filter", role: "envAmt", priority: 1, rand: { min: -0.2, max: 0.75 },
      tooltip: "Envelope modulation applied to wavefold depth." },
    { param: "fmEnvAmt", label: "FM Env", min: 0, max: 6, step: 0.05,
      group: "filter", role: "feedback", priority: 2, rand: { min: 0, max: 3 },
      tooltip: "Tone Env modulation applied to Through-Zero FM depth." },
    // ---- Tone Env (Fold / FM / LPG sweep) ----
    { param: "modAttack", label: "T.Atk", min: 0.001, max: 2, step: 0.001, scale: "log", legacyDefault: 0.003,
      group: "filter-env", role: "filterAttack", priority: 2, rand: { min: 0.001, max: 0.2, bias: 2.5 },
      tooltip: "Tone envelope attack time (drives Fold Env, FM Env, and LPG sweep)." },
    { param: "modDecay", label: "T.Dec", min: 0.01, max: 3, step: 0.01, scale: "log", legacyDefault: 0.25,
      group: "filter-env", role: "filterDecay", priority: 1, rand: { min: 0.04, max: 0.9 },
      tooltip: "Tone envelope decay time." },
    { param: "modSustain", label: "T.Sus", min: 0, max: 1, step: 0.01, legacyDefault: 0.2,
      group: "filter-env", role: "filterSustain", priority: 2, rand: { min: 0, max: 0.65 },
      tooltip: "Tone envelope sustain level during held notes." },
    { param: "modRelease", label: "T.Rel", min: 0.015, max: 3, step: 0.01, scale: "log", legacyDefault: 0.3,
      group: "filter-env", role: "filterRelease", priority: 3, rand: { min: 0.06, max: 1.0 },
      tooltip: "Tone envelope release time after note-off." },
    // ---- Amp Env & Pitch ----
    { param: "attack", label: "Attack", min: 0.001, max: 2, step: 0.001, scale: "log",
      group: "amp-env", role: "attack", priority: 1, rand: { min: 0.001, max: 0.18, bias: 2.5 },
      tooltip: "Envelope attack time." },
    { param: "decay", label: "Decay", min: 0.02, max: 3, step: 0.01, scale: "log",
      group: "amp-env", role: "decay", priority: 1, rand: { min: 0.08, max: 0.9 },
      tooltip: "Envelope decay time." },
    { param: "sustain", label: "Sustain", min: 0, max: 1, step: 0.01,
      group: "amp-env", role: "sustain", priority: 2, rand: { min: 0.05, max: 0.75 },
      tooltip: "Envelope sustain level during gate hold." },
    { param: "release", label: "Release", min: 0.02, max: 3, step: 0.01, scale: "log",
      group: "amp-env", role: "release", priority: 2, rand: { min: 0.1, max: 1.2 },
      tooltip: "Envelope release time." },
    { param: "gate", label: "Gate", min: 0.1, max: 16, step: 0.05, scale: "log",
      group: "amp-env", role: "gate", priority: 2, rand: false,
      tooltip: "Sequenced note length in steps." },
    { param: "glide", label: "Glide", min: 0, max: 0.5, step: 0.005, scale: "log",
      group: "pitch", role: "glide", priority: 2, rand: { min: 0, max: 0.08, bias: 2.5 },
      tooltip: "Portamento glide time in Mono mode." },
    { param: "pitchEnvAmt", label: "P.Env", min: -24, max: 24, step: 1,
      group: "pitch", role: "pitchAmt", priority: 2, rand: { min: -7, max: 12 },
      tooltip: "Pitch transient depth in semitones (for woody pings & laser zaps)." },
    { param: "pitchEnvDecay", label: "P.Dec", min: 0.005, max: 0.3, step: 0.005, scale: "log",
      group: "pitch", role: "pitchDecay", priority: 3, rand: { min: 0.01, max: 0.08 },
      tooltip: "Pitch transient decay time." },
    // ---- Modulation & Character ----
    { param: "lfoInterval", label: "Rate", type: "enum", options: [0, 16, 8, 4, 2, 1, 0.5, 0.25],
      optionLabels: ["Off", "4 bar", "2 bar", "1 bar", "1/2", "1/4", "1/8", "1/16"],
      group: "mod", role: "lfoRate", priority: 3, rand: { weights: [5, 1, 1, 2, 2, 1, 1, 0] },
      tooltip: "BPM-synced LFO cycle length." },
    { param: "lfoDepth", label: "LFO Depth", min: 0, max: 1, step: 0.01,
      group: "mod", role: "lfoDepth", priority: 3, rand: { min: 0, max: 0.55, bias: 1.5 },
      tooltip: "LFO modulation depth." },
    { param: "lfoDest", label: "Dest", type: "enum", options: ["fold", "symmetry", "fm", "lpg"],
      optionLabels: ["Fold", "Sym", "FM", "LPG"],
      group: "mod", role: "lfoTarget", priority: 3, rand: { weights: [3, 3, 2, 2] },
      tooltip: "LFO modulation target." },
    { param: "drive", label: "Drive", min: 0, max: 1, step: 0.01,
      group: "character", role: "drive", priority: 2, rand: { min: 0, max: 0.35, bias: 2 },
      tooltip: "Warm post-LPG soft-clip saturation." },
    // ---- Pitch / sequencing ----
    { param: "octaveOffset", label: "Octave", min: -2, max: 2, step: 1,
      group: "pitch", role: "octave", priority: 3, rand: false,
      tooltip: "Shift all notes up or down by octaves." },
    { param: "octaveJumpProb", label: "Oct Jump", min: 0, max: 1, step: 0.01,
      group: "seq", role: "octaveJump", priority: 3, rand: false,
      tooltip: "Probability of randomly jumping an octave each step." },
  ];

  static FM_RATIOS = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4];

  static constrain(v) {
    const snap = (x, set) => set.reduce((best, r) => (Math.abs(r - x) < Math.abs(best - x) ? r : best), set[0]);
    if (typeof v.fmRatio === "number") v.fmRatio = snap(v.fmRatio, WebAudioSynthWestCoast.FM_RATIOS);
    if (v.ringMod > 0.2 && v.fold > 0.65) v.fold = 0.65;
    return v;
  }

  constructor(ctx, preset = "Default") {
    super(ctx, null);

    this.wave = "sine";
    this.fold = 0.42;
    this.symmetry = 0.1;
    this.fmRatio = 2;
    this.fmIndex = 0.8;
    this.ringMod = 0;
    this.mono = false;
    this.lpgMode = "both";
    this.lpgCutoff = 5200;
    this.lpgRes = 1.8;
    this.vactrolRing = 0.4;
    this.foldEnvAmt = 0.45;
    this.fmEnvAmt = 1.2;
    this.attack = 0.003;
    this.decay = 0.28;
    this.sustain = 0.2;
    this.release = 0.38;
    this.modAttack = 0.003;
    this.modDecay = 0.22;
    this.modSustain = 0.15;
    this.modRelease = 0.28;
    this.gate = 1;
    this.glide = 0;
    this.pitchEnvAmt = 0;
    this.pitchEnvDecay = 0.025;
    this._lfoInterval = 0;
    this._lfoDepth = 0;
    this._lfoDest = "fold";
    this.drive = 0.04;
    this._bpm = 120;
    this.octaveOffset = 0;
    this.octaveJumpProb = 0;
    this._scaleName = "Minor";
    this._chordSize = 1;

    this._worklet = new WorkletVoiceHost(
      ctx,
      new URL("./synth-westcoast.worklet.js", import.meta.url).href,
      "wam-synth-westcoast",
    );
    this._worklet.connect(this._out);

    this.applyPreset(preset);
  }

  get lfoInterval() {
    return this._lfoInterval;
  }
  set lfoInterval(v) {
    this._lfoInterval = v;
    this._postLiveParams();
  }

  get lfoDepth() {
    return this._lfoDepth;
  }
  set lfoDepth(v) {
    this._lfoDepth = v;
    this._postLiveParams();
  }

  get lfoDest() {
    return this._lfoDest;
  }
  set lfoDest(v) {
    this._lfoDest = v;
    this._postLiveParams();
  }

  get bpm() {
    return this._bpm;
  }
  set bpm(v) {
    this._bpm = v;
    this._postLiveParams();
  }

  _postLiveParams() {
    this._worklet?.post({
      type: "params",
      params: {
        lfoInterval: this._lfoInterval,
        lfoDepth: this._lfoDepth,
        lfoDest: this._lfoDest,
        bpm: this._bpm,
      },
    });
  }

  _paramSnapshot() {
    return {
      wave: this.wave,
      fold: this.fold,
      symmetry: this.symmetry,
      fmRatio: this.fmRatio,
      fmIndex: this.fmIndex,
      ringMod: this.ringMod,
      mono: this.mono,
      lpgMode: this.lpgMode,
      lpgCutoff: this.lpgCutoff,
      lpgRes: this.lpgRes,
      vactrolRing: this.vactrolRing,
      foldEnvAmt: this.foldEnvAmt,
      fmEnvAmt: this.fmEnvAmt,
      attack: this.attack,
      decay: this.decay,
      sustain: this.sustain,
      release: this.release,
      modAttack: this.modAttack,
      modDecay: this.modDecay,
      modSustain: this.modSustain,
      modRelease: this.modRelease,
      glide: this.glide,
      pitchEnvAmt: this.pitchEnvAmt,
      pitchEnvDecay: this.pitchEnvDecay,
      drive: this.drive,
    };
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
    const baseNote = s.note ?? 41;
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

export class WebAudioSynthWestCoastControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioSynthWestCoast.PARAMS);

  static DEFAULT_PATTERN() {
    const active = new Set([0, 2, 4, 7, 10, 12, 14]);
    return Array.from({ length: 16 }, (_, i) => ({
      active: active.has(i),
      note: 41,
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

  _defaultColor() {
    return "#f92";
  }
  _defaultTitle() {
    return "Wavefolder";
  }
  _fxTitle() {
    return "Wavefolder FX";
  }
  _defaultJamKey() {
    return "w";
  }

  _triggerJam(time, stepDurationSec) {
    const notes = scaleNotesInRange(this._rootMidi, this._scaleName, 24, 60);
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

    // ---- Complex Oscillator & Wavefolder ----
    const { el: oscEl, controls: oscCtrl } = createSection("Complex Osc");
    oscCtrl.appendChild(enumStack(mkSlider("wave"), mkSlider("mono")));
    oscCtrl.appendChild(mkSlider("fold"));
    oscCtrl.appendChild(mkSlider("symmetry"));
    oscCtrl.appendChild(mkSlider("fmRatio"));
    oscCtrl.appendChild(mkSlider("fmIndex"));
    oscCtrl.appendChild(mkSlider("ringMod"));
    controls.appendChild(oscEl);

    // ---- Vactrol LPG ----
    const { el: lpgEl, controls: lpgCtrl } = createSection("Vactrol LPG");
    lpgCtrl.appendChild(mkSlider("lpgMode"));
    lpgCtrl.appendChild(mkSlider("lpgCutoff"));
    lpgCtrl.appendChild(mkSlider("lpgRes"));
    lpgCtrl.appendChild(mkSlider("vactrolRing"));
    lpgCtrl.appendChild(mkSlider("foldEnvAmt"));
    lpgCtrl.appendChild(mkSlider("fmEnvAmt"));
    controls.appendChild(lpgEl);

    // ---- Tone Env ----
    const { el: modEnvEl, controls: modEnvCtrl } = createSection("Tone Env");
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

    // ---- Pitch & Drive ----
    const { el: pitchEl, controls: pitchCtrl } = createSection("Pitch & Drive");
    pitchCtrl.appendChild(mkSlider("glide"));
    pitchCtrl.appendChild(mkSlider("pitchEnvAmt"));
    pitchCtrl.appendChild(mkSlider("pitchEnvDecay"));
    pitchCtrl.appendChild(mkSlider("drive"));
    pitchCtrl.appendChild(mkSlider("octaveOffset", { label: "Offset" }));
    pitchCtrl.appendChild(mkSlider("octaveJumpProb", { label: "Jump Prob" }));
    controls.appendChild(pitchEl);

    // ---- LFO ----
    const { el: lfoEl, controls: lfoCtrl } = createSection("LFO");
    lfoCtrl.appendChild(enumStack(mkSlider("lfoInterval"), mkSlider("lfoDest")));
    lfoCtrl.appendChild(mkSlider("lfoDepth", { label: "Depth" }));
    controls.appendChild(lfoEl);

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
      steps: WebAudioSynthWestCoastControls.DEFAULT_PATTERN(),
      noteOptions: scaleNoteOptions(this._rootMidi, this._scaleName, 24, 72),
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
    this._seq?.setNoteOptions(scaleNoteOptions(rootMidi, scaleName, 24, 72));
  }
}

customElements.define("wam-synth-westcoast-controls", WebAudioSynthWestCoastControls);
