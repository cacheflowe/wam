import "../ui/step-seq.js";
import WebAudioInstrumentBase from "../global/instrument-base.js";
import { WebAudioControlsBase, createSection, createCtrl, enumStack } from "../ui/controls-base.js";
import { buildChordFromScale, scaleNoteOptions, scaleNotesInRange } from "../global/scales.js";
import { WorkletVoiceHost } from "../global/dsp/worklet-loader.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/synth-modal.json" with { type: "json" };
import { presetMap } from "../global/presets.js";

/**
 * WebAudioSynthModal — Physical Modeling Resonator synthesizer.
 *
 * Three acoustic resonator topologies running in an AudioWorklet:
 *   - `string`: Extended Karplus-Strong waveguide with pick-position comb & stiffness
 *   - `modal`:  12-mode coupled resonant bank (wood, drum membrane, plate, glass/bell)
 *   - `bowed`:  Continuous nonlinear bow-friction waveguide with breath excitation
 */
export default class WebAudioSynthModal extends WebAudioInstrumentBase {
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  static TRIGGER_ARGS = { trigger: ["notes", "duration", "velocity", "time"] };
  static PATTERN_ROLE = "keys";
  static NOTE_RANGE = [36, 84];

  static PARAMS = [
    // ---- Resonator ----
    { param: "model", label: "Model", type: "enum", options: ["string", "modal", "bowed"],
      optionLabels: ["String", "Modal", "Bowed"],
      group: "osc", role: "wave", priority: 1, rand: { weights: [4, 4, 2] },
      tooltip: "Resonator topology: plucked String waveguide, 12-mode Modal bank, or continuous Bowed waveguide." },
    { param: "exciter", label: "Exciter", type: "enum", options: ["pluck", "mallet", "noise", "bow"],
      optionLabels: ["Pluck", "Mallet", "Noise", "Bow"],
      group: "body", role: "click", priority: 2, rand: { weights: [4, 3, 2, 1] },
      tooltip: "Excitation burst driving the resonator." },
    { param: "tuned", label: "Tone Lock", type: "bool", legacyDefault: false,
      group: "osc", role: "keytrack", priority: 1, rand: { weights: [3, 5] },
      tooltip: "On: lock partials to harmonic synth notes with strong fundamental. Off: raw acoustic / inharmonic percussion." },
    { param: "structure", label: "Structure", min: 0, max: 1, step: 0.01,
      group: "body", role: "tone", priority: 1, rand: { min: 0, max: 1 },
      tooltip: "Inharmonicity / geometry: harmonic wood (0) → drum membrane → marimba plate → bell/glass (1)." },
    { param: "brightness", label: "Bright", min: 0, max: 1, step: 0.01,
      group: "filter", role: "cutoff", priority: 1, rand: { min: 0.2, max: 0.95 },
      tooltip: "High-frequency damping inside the resonator." },
    { param: "damping", label: "Damping", min: 0.05, max: 6, step: 0.01, scale: "log",
      group: "amp-env", role: "decay", priority: 1, rand: { min: 0.2, max: 3.2 },
      tooltip: "Resonance ring-out decay time in seconds." },
    { param: "position", label: "Position", min: 0.05, max: 0.5, step: 0.01,
      group: "body", role: "detune", priority: 2, rand: { min: 0.08, max: 0.45 },
      tooltip: "Pluck/strike position along the string or bar (near edge = nasal/bright, center = hollow/warm)." },
    { param: "exciterTone", label: "Exc.Tone", min: 200, max: 12000, step: 10, scale: "log",
      group: "filter", role: "resonance", priority: 2, rand: { min: 900, max: 9500 },
      tooltip: "Lowpass tone shaping of the initial pluck/mallet transient." },
    { param: "sympathetic", label: "Symp", min: 0, max: 1, step: 0.01,
      group: "body", role: "body", priority: 2, rand: { min: 0, max: 0.65 },
      tooltip: "Sympathetic octave/overtone resonance shimmer." },
    // ---- Envelope & Space ----
    { param: "attack", label: "Attack", min: 0.001, max: 2, step: 0.001, scale: "log",
      group: "amp-env", role: "attack", priority: 2, rand: { min: 0.001, max: 0.15, bias: 2.5 },
      tooltip: "Excitation / bow pressure attack time." },
    { param: "release", label: "Release", min: 0.02, max: 4, step: 0.01, scale: "log",
      group: "amp-env", role: "release", priority: 2, rand: { min: 0.15, max: 2.2 },
      tooltip: "Damping tail after note release." },
    { param: "gate", label: "Gate", min: 0.1, max: 16, step: 0.05, scale: "log",
      group: "amp-env", role: "gate", priority: 2, rand: false,
      tooltip: "Sequenced note length in steps." },
    { param: "stereoWidth", label: "Width", min: 0, max: 1, step: 0.01,
      group: "osc", role: "unison", priority: 3, rand: { min: 0.2, max: 0.8 },
      tooltip: "Stereo dispersion across partials / waveguide taps." },
    { param: "drive", label: "Drive", min: 0, max: 1, step: 0.01,
      group: "character", role: "drive", priority: 3, rand: { min: 0, max: 0.3, bias: 2 },
      tooltip: "Warm post-resonator soft-clip saturation." },
    // ---- Pitch / sequencing ----
    { param: "octaveOffset", label: "Octave", min: -2, max: 2, step: 1,
      group: "pitch", role: "octave", priority: 3, rand: false,
      tooltip: "Shift all notes up or down by octaves." },
    { param: "octaveJumpProb", label: "Oct Jump", min: 0, max: 1, step: 0.01,
      group: "seq", role: "octaveJump", priority: 3, rand: false,
      tooltip: "Probability of randomly jumping an octave each step." },
  ];

  static constrain(v) {
    if (v.model === "bowed") {
      v.exciter = "bow";
      if (typeof v.attack === "number" && v.attack < 0.03) v.attack = 0.06;
    }
    return v;
  }

  constructor(ctx, preset = "Default") {
    super(ctx, null);

    this.model = "string";
    this.exciter = "pluck";
    this.tuned = true;
    this.structure = 0.15;
    this.brightness = 0.68;
    this.damping = 1.4;
    this.position = 0.22;
    this.exciterTone = 4200;
    this.sympathetic = 0.22;
    this.attack = 0.001;
    this.release = 0.85;
    this.gate = 1;
    this.stereoWidth = 0.45;
    this.drive = 0.05;
    this.octaveOffset = 0;
    this.octaveJumpProb = 0;
    this._scaleName = "Minor";
    this._chordSize = 1;

    this._worklet = new WorkletVoiceHost(
      ctx,
      new URL("./synth-modal.worklet.js", import.meta.url).href,
      "wam-synth-modal",
    );
    this._worklet.connect(this._out);

    this.applyPreset(preset);
  }

  _paramSnapshot() {
    return {
      model: this.model,
      exciter: this.exciter,
      tuned: this.tuned,
      structure: this.structure,
      brightness: this.brightness,
      damping: this.damping,
      position: this.position,
      exciterTone: this.exciterTone,
      sympathetic: this.sympathetic,
      attack: this.attack,
      release: this.release,
      stereoWidth: this.stereoWidth,
      drive: this.drive,
    };
  }

  trigger(midiNotes, stepDurSec = 0.25, velocity = 0.85, atTime = 0) {
    const t = atTime > 0 ? atTime : this.ctx.currentTime;
    const raw = Array.isArray(midiNotes) ? midiNotes : [midiNotes];
    const shift = this.octaveOffset * 12 + (Math.random() < this.octaveJumpProb ? 12 : 0);
    const notes = raw.map((n) => n + shift);
    const holdSec = Math.max(0.02, stepDurSec || 0.25);
    const gainScale = 1 / Math.sqrt(notes.length);
    const params = this._paramSnapshot();

    notes.forEach((midi, idx) => {
      this._worklet?.post({
        type: "trigger",
        time: t,
        midi,
        noteKey: raw[idx] ?? raw[0],
        holdSec,
        velocity,
        gainScale,
        params,
      });
    });
    return this;
  }

  noteOn(midiNotes, velocity = 0.85, atTime = 0) {
    const t = atTime > 0 ? atTime : this.ctx.currentTime;
    const raw = Array.isArray(midiNotes) ? midiNotes : [midiNotes];
    const shift = this.octaveOffset * 12;
    const gainScale = 1 / Math.sqrt(raw.length);
    const params = this._paramSnapshot();

    for (const rawMidi of raw) {
      this._worklet?.post({
        type: "trigger",
        time: t,
        midi: rawMidi + shift,
        noteKey: rawMidi,
        holdSec: null,
        sustain: true,
        velocity,
        gainScale,
        params,
      });
    }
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
    const chordSize = this._chordSize ?? 1;
    const baseNote = s.note ?? 53;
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

export class WebAudioSynthModalControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioSynthModal.PARAMS);

  static DEFAULT_PATTERN() {
    const active = new Set([0, 3, 6, 10, 12]);
    return Array.from({ length: 16 }, (_, i) => ({
      active: active.has(i),
      note: 53,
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
    return "#2ec";
  }
  _defaultTitle() {
    return "Resonator";
  }
  _fxTitle() {
    return "Resonator FX";
  }
  _defaultJamKey() {
    return "m";
  }

  _triggerJam(time, stepDurationSec) {
    const notes = scaleNotesInRange(this._rootMidi, this._scaleName, 36, 72);
    if (notes.length) {
      const note = notes[Math.floor(Math.random() * notes.length)];
      const chord = this._chordSize === 1 ? note : buildChordFromScale(note, this._scaleName, this._chordSize);
      this._instrument.trigger(chord, stepDurationSec || 0.25, 0.9, time);
    }
  }

  bind(instrument, ctx, options = {}) {
    this._chordSize = options.chordSize ?? 1;
    instrument.chordSize = this._chordSize;
    instrument.setScale(this._rootMidi, this._scaleName);
    super.bind(instrument, ctx, options);
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    // ---- Resonator ----
    const { el: resEl, controls: resCtrl } = createSection("Resonator");
    resCtrl.appendChild(enumStack(mkSlider("model"), mkSlider("exciter"), mkSlider("tuned")));
    resCtrl.appendChild(mkSlider("structure"));
    resCtrl.appendChild(mkSlider("brightness"));
    resCtrl.appendChild(mkSlider("damping"));
    resCtrl.appendChild(mkSlider("position"));
    resCtrl.appendChild(mkSlider("exciterTone"));
    resCtrl.appendChild(mkSlider("sympathetic"));
    controls.appendChild(resEl);

    // ---- Envelope & Space ----
    const { el: envEl, controls: envCtrl } = createSection("Envelope & Space");
    envCtrl.appendChild(mkSlider("attack"));
    envCtrl.appendChild(mkSlider("release"));
    envCtrl.appendChild(mkSlider("gate"));
    envCtrl.appendChild(mkSlider("stereoWidth"));
    envCtrl.appendChild(mkSlider("drive"));
    controls.appendChild(envEl);

    // ---- Pitch ----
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
      steps: WebAudioSynthModalControls.DEFAULT_PATTERN(),
      noteOptions: scaleNoteOptions(this._rootMidi, this._scaleName, 36, 84),
      accent: true,
      probability: true,
      ratchet: true,
      conditions: true,
      color,
    };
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
    this._seq?.setNoteOptions(scaleNoteOptions(rootMidi, scaleName, 36, 84));
  }
}

customElements.define("wam-synth-modal-controls", WebAudioSynthModalControls);
