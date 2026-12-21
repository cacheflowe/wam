import WebAudioInstrumentBase from "../global/instrument-base.js";
import "../ui/step-seq.js";
import { WebAudioControlsBase, createSection } from "../ui/controls-base.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/synth-blipfx.json" with { type: "json" };
import { presetMap } from "../global/presets.js";

/**
 * WebAudioSynthBlipFX — procedural sound effect synthesizer.
 *
 * Bakes sound effects into AudioBuffers from a rich set of synthesis parameters:
 * oscillator shape (6 types), frequency, pitch slide/jump/acceleration, ADSR
 * amplitude envelope, noise, tremolo, bit-crush, FM modulation, shape curve
 * distortion, and cyclic repeat. Call randomize() to generate a new random
 * squelch, or use applyPreset() for curated sounds. trigger() is fire-and-forget.
 *
 * Usage:
 *   const sfx = new WebAudioSynthBlipFX(ctx);
 *   sfx.connect(ctx.destination);
 *   sfx.applyPreset("Laser");
 *   sfx.trigger(atTime);
 */
export default class WebAudioSynthBlipFX extends WebAudioInstrumentBase {
  /** Presets live in ../presets/synth-blipfx.json (written by the dev preset store). */
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  /** trigger() argument layout, for note events (see global/note-event.js). */
  static TRIGGER_ARGS = { trigger: ["time"] };
  /** Pattern generator role + note range (see global/pattern-gen.js). */
  static PATTERN_ROLE = "fx";

  static SHAPES = ["Sine", "Triangle", "Saw", "Square", "Noise", "Tan"];

  static MODES = Object.freeze({
    PRESET: "preset",
    RAND_SOUND: "randSound",
    CHANCE: "chance",
    CHAOS: "chaos",
  });

  /**
   * Param schema (see global/param-schema.js). Single source of truth for the
   * UI, serialization, randomize/mutate, and hardware mapping.
   */
  static PARAMS = [
    // ---- Tone ----
    { param: "mode", label: "Mode", type: "enum",
      options: ["preset", "randSound", "chance", "chaos"],
      optionLabels: ["Preset", "Rand Sound", "Chance", "Chaos"],
      group: "seq", priority: 1, rand: false,
      tooltip: "Preset: sequencer + fixed sound. Rand Sound: sequencer + random sound per hit. Chance: random triggers + fixed sound. Chaos: random triggers + random sound." },
    { param: "chance", label: "Chance", min: 0, max: 1, step: 0.01,
      group: "seq", role: "level", priority: 2, rand: false,
      tooltip: "Trigger probability per step in Chance / Chaos modes. 1 = every step." },
    { param: "shape", label: "Shape", type: "enum", options: [0, 1, 2, 3, 4, 5],
      optionLabels: WebAudioSynthBlipFX.SHAPES,
      group: "osc", role: "wave", priority: 1,
      tooltip: "Oscillator waveform shape." },
    { param: "frequency", label: "Freq", min: 20, max: 2000, step: 1, scale: "log",
      group: "osc", role: "pitch", priority: 1, rand: { min: 40, max: 800 },
      tooltip: "Base oscillator frequency in Hz." },
    // ---- Envelope ----
    { param: "attack", label: "Attack", min: 0, max: 0.2, step: 0.001,
      group: "amp-env", role: "attack", priority: 1, rand: { min: 0, max: 0.02 },
      tooltip: "Volume envelope attack time." },
    { param: "decay", label: "Decay", min: 0, max: 0.5, step: 0.01,
      group: "amp-env", role: "decay", priority: 1, rand: { min: 0, max: 0.1 },
      tooltip: "Volume envelope decay time." },
    { param: "sustain", label: "Sustain", min: 0, max: 0.3, step: 0.01,
      group: "amp-env", role: "sustain", priority: 2, rand: { min: 0, max: 0.08 },
      tooltip: "Sustain duration (seconds after decay)." },
    { param: "sustainVolume", label: "Sus Vol", min: 0, max: 1, step: 0.01,
      group: "amp-env", role: "level", priority: 2, rand: { min: 0.3, max: 1 },
      tooltip: "Volume level during the sustain phase." },
    { param: "release", label: "Release", min: 0.01, max: 1, step: 0.01,
      group: "amp-env", role: "release", priority: 1, rand: { min: 0.04, max: 0.39 },
      tooltip: "Volume fade-out after the sustain ends." },
    // ---- Pitch ----
    { param: "slide", label: "Slide", min: -40, max: 40, step: 0.5,
      group: "pitch", role: "pitchAmt", priority: 1, rand: { min: -28, max: 28 },
      tooltip: "Pitch slide rate in semitones/second." },
    { param: "deltaSlide", label: "Slide Accel", min: -30, max: 30, step: 0.5,
      group: "pitch", role: "pitchDecay", priority: 2, rand: { min: -10, max: 10 },
      tooltip: "Acceleration of the pitch slide over time." },
    { param: "pitchJump", label: "P.Jump", min: -36, max: 36, step: 1,
      group: "pitch", role: "pitch", priority: 2, rand: { min: -24, max: 24 },
      tooltip: "Sudden pitch shift in semitones at jump time." },
    { param: "pitchJumpTime", label: "Jump Time", min: 0, max: 0.3, step: 0.01,
      group: "pitch", role: "pitchDecay", priority: 3, rand: { min: 0, max: 0.18 },
      tooltip: "When the pitch jump occurs within the sound." },
    { param: "repeatTime", label: "Repeat", min: 0, max: 0.5, step: 0.01,
      group: "pitch", role: "lfoRate", priority: 2, rand: { min: 0, max: 0.3, bias: 2 },
      tooltip: "Time between note restarts for a fluttering effect." },
    // ---- Character ----
    { param: "noise", label: "Noise", min: 0, max: 1, step: 0.01,
      group: "character", role: "noise", priority: 1, rand: { min: 0, max: 0.5, bias: 2 },
      tooltip: "Blend of white noise into the oscillator signal." },
    { param: "modulation", label: "FM Mod", min: 0, max: 1, step: 0.01,
      group: "character", role: "index", priority: 2, rand: { min: 0, max: 0.5, bias: 2 },
      tooltip: "FM modulation depth applied to the oscillator." },
    { param: "shapeCurve", label: "Shape Pwr", min: 0.1, max: 5, step: 0.1,
      group: "character", role: "drive", priority: 2, rand: { min: 0.5, max: 2.5 },
      tooltip: "Waveshaper curve power. Higher = more distorted waveform." },
    { param: "tremolo", label: "Tremolo", min: 0, max: 1, step: 0.01,
      group: "character", role: "lfoDepth", priority: 3, rand: { min: 0, max: 0.6, bias: 2 },
      tooltip: "Amplitude tremolo depth." },
    { param: "bitCrush", label: "BitCrush", min: 0, max: 1, step: 0.01,
      group: "character", role: "drive", priority: 1, rand: { min: 0, max: 0.7, bias: 3 },
      tooltip: "Bit reduction. Higher = more lo-fi digital crunch." },
    // ---- Filter ----
    { param: "lpfFreq", apply: "live", label: "LPF", min: 80, max: 8000, step: 1, scale: "log",
      group: "filter", role: "cutoff", priority: 1, rand: false,
      tooltip: "Lowpass filter cutoff. Removes high frequencies." },
    { param: "hpfFreq", apply: "live", label: "HPF", min: 20, max: 2000, step: 1, scale: "log",
      group: "filter", role: "cutoff", priority: 2, rand: false,
      tooltip: "Highpass filter cutoff. Removes low frequencies." },
    { param: "lpfResonance", apply: "live", label: "Resonance", min: 0.5, max: 15, step: 0.1,
      group: "filter", role: "resonance", priority: 1, rand: false,
      tooltip: "Lowpass filter resonance (Q)." },
  ];

  /**
   * @param {AudioContext} ctx
   * @param {object} [options]
   * @param {number}  [options.volume=0.6]
   * @param {boolean} [options.randomizeOnTrigger=false]
   * @param {string}  [options.mode="preset"]
   * @param {string|null} [options.preset]
   */
  constructor(ctx, options = {}) {
    super(ctx, null); // creates ctx + _out, skips preset
    this.randomizeOnTrigger = options.randomizeOnTrigger ?? false;
    this.chance = options.chance ?? 0.15;
    this._mode = WebAudioSynthBlipFX.MODES.PRESET;
    if (options.mode != null) this.mode = options.mode;
    this._buffer = null;
    this._dirty = false;
    this._rebakeTimer = null;

    // Synthesis params — all exposed as properties
    this._frequency = 220;
    this._attack = 0.01;
    this._decay = 0;
    this._sustain = 0.05;
    this._sustainVolume = 1;
    this._release = 0.15;
    this._shape = 0;
    this._shapeCurve = 1;
    this._noise = 0;
    this._slide = 0;
    this._deltaSlide = 0;
    this._pitchJump = 0;
    this._pitchJumpTime = 0.05;
    this._repeatTime = 0;
    this._modulation = 0;
    this._tremolo = 0;
    this._bitCrush = 0;

    // Set initial volume
    this._out.gain.value = options.volume ?? 0.6;

    // HPF -> LPF filter chain before output
    this._hpf = ctx.createBiquadFilter();
    this._hpf.type = "highpass";
    this._hpf.frequency.value = options.hpfFreq ?? 80;
    this._hpf.Q.value = 1;

    this._lpf = ctx.createBiquadFilter();
    this._lpf.type = "lowpass";
    this._lpf.frequency.value = options.lpfFreq ?? 1200;
    this._lpf.Q.value = options.lpfResonance ?? 1;

    this._hpf.connect(this._lpf);
    this._lpf.connect(this._out);

    if (options.preset === null) {
      this._rebake();
    } else {
      const initialPreset = options.preset ?? Object.keys(WebAudioSynthBlipFX.PRESETS)[0];
      if (initialPreset && WebAudioSynthBlipFX.PRESETS[initialPreset]) {
        this.applyPreset(initialPreset);
      } else {
        this.randomize();
      }
    }
    if (options.volume != null) this._out.gain.value = options.volume;
  }

  get mode() {
    return this._mode;
  }
  set mode(v) {
    const valid = Object.values(WebAudioSynthBlipFX.MODES);
    this._mode = valid.includes(v) ? v : WebAudioSynthBlipFX.MODES.PRESET;
  }

  // ---- Synthesis param properties (set marks dirty) ----

  get frequency() {
    return this._frequency;
  }
  set frequency(v) {
    this._frequency = v;
    this._markDirty();
  }

  get attack() {
    return this._attack;
  }
  set attack(v) {
    this._attack = v;
    this._markDirty();
  }

  get decay() {
    return this._decay;
  }
  set decay(v) {
    this._decay = v;
    this._markDirty();
  }

  get sustain() {
    return this._sustain;
  }
  set sustain(v) {
    this._sustain = v;
    this._markDirty();
  }

  get sustainVolume() {
    return this._sustainVolume;
  }
  set sustainVolume(v) {
    this._sustainVolume = v;
    this._markDirty();
  }

  get release() {
    return this._release;
  }
  set release(v) {
    this._release = v;
    this._markDirty();
  }

  get shape() {
    return this._shape;
  }
  set shape(v) {
    this._shape = Number(v) || 0;
    this._markDirty();
  }

  get shapeCurve() {
    return this._shapeCurve;
  }
  set shapeCurve(v) {
    this._shapeCurve = v;
    this._markDirty();
  }

  get noise() {
    return this._noise;
  }
  set noise(v) {
    this._noise = v;
    this._markDirty();
  }

  get slide() {
    return this._slide;
  }
  set slide(v) {
    this._slide = v;
    this._markDirty();
  }

  get deltaSlide() {
    return this._deltaSlide;
  }
  set deltaSlide(v) {
    this._deltaSlide = v;
    this._markDirty();
  }

  get pitchJump() {
    return this._pitchJump;
  }
  set pitchJump(v) {
    this._pitchJump = v;
    this._markDirty();
  }

  get pitchJumpTime() {
    return this._pitchJumpTime;
  }
  set pitchJumpTime(v) {
    this._pitchJumpTime = v;
    this._markDirty();
  }

  get repeatTime() {
    return this._repeatTime;
  }
  set repeatTime(v) {
    this._repeatTime = v;
    this._markDirty();
  }

  get modulation() {
    return this._modulation;
  }
  set modulation(v) {
    this._modulation = v;
    this._markDirty();
  }

  get tremolo() {
    return this._tremolo;
  }
  set tremolo(v) {
    this._tremolo = v;
    this._markDirty();
  }

  get bitCrush() {
    return this._bitCrush;
  }
  set bitCrush(v) {
    this._bitCrush = v;
    this._markDirty();
  }

  // ---- Filter / output properties (no rebake needed) ----

  get lpfFreq() {
    return this._lpfFreqVal ?? this._lpf.frequency.value;
  }
  set lpfFreq(v) {
    this._setLive("lpfFreq", "_lpfFreqVal", v);
  }

  get lpfResonance() {
    return this._lpfQVal ?? this._lpf.Q.value;
  }
  set lpfResonance(v) {
    this._setLive("lpfResonance", "_lpfQVal", v);
  }

  get hpfFreq() {
    return this._hpfFreqVal ?? this._hpf.frequency.value;
  }
  set hpfFreq(v) {
    this._setLive("hpfFreq", "_hpfFreqVal", v);
  }

  /** Live params: the shared output low / high pass. */
  _liveParam(param) {
    if (param === "lpfFreq") return { target: this._lpf.frequency };
    if (param === "lpfResonance") return { target: this._lpf.Q };
    if (param === "hpfFreq") return { target: this._hpf.frequency };
    return null;
  }

  // ---- Routing (override base) ----

  get input() {
    return this._hpf;
  }

  // ---- Presets (override base — batch-set without intermediate rebakes) ----

  applyPreset(name) {
    const p = WebAudioSynthBlipFX.PRESETS[name];
    if (!p) return;
    for (const [key, val] of Object.entries(p)) {
      if (key === "volume") {
        this.volume = val;
        continue;
      }
      if (key === "shape") {
        this._shape = Number(val) || 0;
        continue;
      }
      const prop = `_${key}`;
      if (prop in this) this[prop] = val;
      else if (key in this) this[key] = val;
    }
    this._rebake();
  }

  // ---- Debounced rebake ----

  _markDirty() {
    this._dirty = true;
    clearTimeout(this._rebakeTimer);
    this._rebakeTimer = setTimeout(() => this._flushRebake(), 50);
  }

  _flushRebake() {
    if (!this._dirty) return;
    this._dirty = false;
    this._rebake();
  }

  _rebake() {
    clearTimeout(this._rebakeTimer);
    this._rebakeTimer = null;
    this._dirty = false;
    this._buffer = this._generateBuffer();
  }

  // ---- Sound generation ----

  /** Bake a new random sound effect into the internal buffer. */
  randomize() {
    const r = () => Math.random();
    this._frequency = 40 + r() * 760;
    this._attack = r() * 0.02;
    this._decay = r() * 0.1;
    this._sustain = r() * 0.08;
    this._sustainVolume = 0.3 + r() * 0.7;
    this._release = 0.04 + r() * 0.35;
    this._shape = Math.floor(r() * 6);
    this._shapeCurve = 0.5 + r() * 2;
    this._noise = Math.pow(r(), 2) * 0.5;
    this._slide = (r() * 2 - 1) * 28;
    this._deltaSlide = Math.pow(r(), 2) * (r() > 0.5 ? 10 : -10);
    this._pitchJump = (r() * 2 - 1) * 24;
    this._pitchJumpTime = r() * 0.18;
    this._repeatTime = r() < 0.3 ? r() * 0.3 : 0;
    this._modulation = r() < 0.3 ? r() * 0.5 : 0;
    this._tremolo = Math.pow(r(), 2) * 0.6;
    this._bitCrush = Math.pow(r(), 3) * 0.7;
    this._rebake();
  }

  /** Schedule one sound effect hit. */
  trigger(atTime) {
    if (this.randomizeOnTrigger) this.randomize();
    else this._flushRebake(); // ensure buffer is up-to-date
    if (!this._buffer) return;
    const source = this.ctx.createBufferSource();
    source.buffer = this._buffer;
    source.connect(this._hpf);
    source.start(atTime);
    source.onended = () => source.disconnect();
  }

  /** Trigger the sequence step, handling ratchet subdivisions. */
  triggerSequenceStep(index, s, subTime, subStepDur) {
    this._triggerRatcheted(s, subTime, subStepDur, (t) => this.trigger(t));
  }

  // ---- Synthesis ----

  _generateBuffer() {
    const {
      _frequency: frequency,
      _attack: attack,
      _decay: decay,
      _sustain: sustain,
      _sustainVolume: sustainVolume,
      _release: release,
      _shape: shape,
      _shapeCurve: shapeCurve,
      _noise: noise,
      _slide: slide,
      _deltaSlide: deltaSlide,
      _pitchJump: pitchJump,
      _pitchJumpTime: pitchJumpTime,
      _repeatTime: repeatTime,
      _modulation: modulation,
      _tremolo: tremolo,
      _bitCrush: bitCrush,
    } = this;

    const sr = this.ctx.sampleRate;
    const duration = attack + decay + sustain + release;
    if (duration <= 0) return null;
    const length = Math.ceil(sr * duration);
    const buf = this.ctx.createBuffer(1, length, sr);
    const data = buf.getChannelData(0);
    let phase = 0;
    let curSlide = slide;
    let curFreq = frequency;
    let modOffset = 0;
    const repeatSamples = repeatTime > 0 ? Math.floor(repeatTime * sr) : 0;

    for (let i = 0; i < length; i++) {
      const t = i / sr;

      // Cyclic reset (laser/alarm effects)
      if (repeatSamples > 0 && i > 0 && i % repeatSamples === 0) {
        curFreq = frequency;
        curSlide = slide;
        phase = 0;
      }

      // ADSR amplitude envelope
      let amp;
      if (t < attack) {
        amp = attack > 0 ? t / attack : 1;
      } else if (t < attack + decay) {
        // Decay: lerp from 1 down to sustainVolume
        const decayProgress = decay > 0 ? (t - attack) / decay : 1;
        amp = 1 - (1 - sustainVolume) * decayProgress;
      } else if (t < attack + decay + sustain) {
        amp = sustainVolume;
      } else {
        amp = release > 0 ? sustainVolume * Math.max(0, 1 - (t - attack - decay - sustain) / release) : 0;
      }

      // Tremolo
      if (tremolo > 0) amp *= 1 - tremolo * (0.5 + 0.5 * Math.sin(2 * Math.PI * 7 * t));

      // Frequency: pitch slide + acceleration + jump (clamped to audible/Nyquist range)
      curSlide += deltaSlide / sr;
      curFreq = Math.min(sr * 0.45, Math.max(5, curFreq * Math.pow(2, curSlide / (sr * 12))));
      const jumpOffset = t >= pitchJumpTime ? pitchJump : 0;
      const freq = Math.min(sr * 0.45, Math.max(5, curFreq * Math.pow(2, jumpOffset / 12)));

      // FM modulation
      const modFreq = Math.min(sr * 0.45, Math.max(0, modulation > 0 ? freq * (1 + modulation * Math.cos(modOffset)) : freq));
      if (modulation > 0) modOffset += 0.01;

      phase = (phase + modFreq / sr) % 1;
      if (phase < 0) phase += 1;

      // Oscillator shape
      let s;
      switch (Number(shape) || 0) {
        case 1:
          s = 1 - Math.abs(4 * phase - 2);
          break; // triangle
        case 2:
          s = 1 - 2 * phase;
          break; // sawtooth
        case 3:
          s = phase < 0.5 ? 1 : -1;
          break; // square
        case 4:
          s = Math.sin(Math.pow(2 * Math.PI * phase, 3));
          break; // noise-like
        case 5:
          s = Math.max(-1, Math.min(1, Math.tan(Math.PI * phase)));
          break; // tan
        default:
          s = Math.sin(2 * Math.PI * phase); // sine
      }

      // Shape curve (harmonic distortion)
      if (shapeCurve !== 1 && shapeCurve > 0) {
        s = (s >= 0 ? 1 : -1) * Math.pow(Math.abs(s), shapeCurve);
      }

      // Noise mix
      if (noise > 0) s += noise * (Math.random() * 2 - 1);

      // Bit crush
      if (bitCrush > 0) {
        const steps = Math.pow(2, Math.max(1, Math.round((1 - bitCrush) * 9)));
        s = Math.round(s * steps) / steps;
      }

      const out = amp * Math.max(-1, Math.min(1, s));
      data[i] = Number.isFinite(out) ? out : 0;
    }

    return buf;
  }
}

// ---- Controls companion component ----

export class WebAudioSynthBlipFXControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioSynthBlipFX.PARAMS);

  static DEFAULT_PATTERN() {
    return Array.from({ length: 16 }, (_, i) => ({
      active: i === 0 || i === 8,
      probability: 1,
      ratchet: 1,
      conditions: "off",
    }));
  }

  constructor() {
    super();
    this._seq = null;
  }

  get _mode() {
    return this._instrument?.mode ?? WebAudioSynthBlipFX.MODES.PRESET;
  }
  get _usesChanceTriggers() {
    return this._mode === WebAudioSynthBlipFX.MODES.CHANCE || this._mode === WebAudioSynthBlipFX.MODES.CHAOS;
  }
  get _randomizesSound() {
    return this._mode === WebAudioSynthBlipFX.MODES.RAND_SOUND || this._mode === WebAudioSynthBlipFX.MODES.CHAOS;
  }

  // ---- Identity overrides ----

  _defaultColor() {
    return "#c0f";
  }
  _defaultTitle() {
    return "BlipFX Sound Effects";
  }
  _fxTitle() {
    return "SFX FX";
  }

  _defaultJamKey() {
    return "v";
  }

  _triggerJam(time, stepDurationSec) {
    if (this._randomizesSound) {
      this._instrument.randomize();
      this._syncSliders();
      this._syncExtraControls();
    }
    this._instrument.trigger(time);
  }

  // ---- Bind override to capture chance / mode from options ----

  bind(instrument, ctx, options = {}) {
    if (options.chance != null) instrument.chance = options.chance;
    if (options.mode != null) instrument.mode = options.mode;
    super.bind(instrument, ctx, options);
  }

  // ---- Build controls (subclass hook) ----

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    // ---- Tone ----
    const { el: toneEl, controls: toneCtrl } = createSection("Tone");
    toneCtrl.appendChild(mkSlider("mode"));
    toneCtrl.appendChild(mkSlider("chance"));
    toneCtrl.appendChild(mkSlider("shape"));
    toneCtrl.appendChild(mkSlider("frequency"));
    controls.appendChild(toneEl);

    // ---- Envelope ----
    const { el: envEl, controls: envCtrl } = createSection("Envelope");
    envCtrl.appendChild(mkSlider("attack"));
    envCtrl.appendChild(mkSlider("decay"));
    envCtrl.appendChild(mkSlider("sustain"));
    envCtrl.appendChild(mkSlider("sustainVolume"));
    envCtrl.appendChild(mkSlider("release"));
    controls.appendChild(envEl);

    // ---- Pitch ----
    const { el: pitchEl, controls: pitchCtrl } = createSection("Pitch");
    pitchCtrl.appendChild(mkSlider("slide"));
    pitchCtrl.appendChild(mkSlider("deltaSlide"));
    pitchCtrl.appendChild(mkSlider("pitchJump"));
    pitchCtrl.appendChild(mkSlider("pitchJumpTime"));
    pitchCtrl.appendChild(mkSlider("repeatTime"));
    controls.appendChild(pitchEl);

    // ---- Character ----
    const { el: charEl, controls: charCtrl } = createSection("Character");
    charCtrl.appendChild(mkSlider("noise"));
    charCtrl.appendChild(mkSlider("modulation"));
    charCtrl.appendChild(mkSlider("shapeCurve"));
    charCtrl.appendChild(mkSlider("tremolo"));
    charCtrl.appendChild(mkSlider("bitCrush"));
    controls.appendChild(charEl);

    // ---- Filter ----
    const { el: filtEl, controls: filtCtrl } = createSection("Filter");
    filtCtrl.appendChild(mkSlider("lpfFreq"));
    filtCtrl.appendChild(mkSlider("hpfFreq"));
    filtCtrl.appendChild(mkSlider("lpfResonance"));
    controls.appendChild(filtEl);

    // ---- Sequencer ----
    const color = options.color || this._defaultColor();
    this._buildSequencerSection({ onRandomize: () => this.randomize() });
    this._createSequencer(expanded, color);
    this._syncModeUi();
  }

  // ---- Subclass hooks ----

  _seqInitOptions(color) {
    return {
      steps: WebAudioSynthBlipFXControls.DEFAULT_PATTERN(),
      probability: true,
      ratchet: true,
      conditions: true,
      color,
    };
  }

  // ---- Sync overrides ----

  _onSliderInput(param, value) {
    super._onSliderInput(param, value);
    if (param === "mode") this._syncModeUi();
  }

  _syncModeUi() {
    const chanceEl = this._sliders?.chance;
    if (chanceEl) chanceEl.style.opacity = this._usesChanceTriggers ? "1" : "0.45";
  }

  _syncExtraControls() {
    const shapeSel = this._selects.shape?.el;
    if (shapeSel && this._instrument) {
      shapeSel.value = String(this._instrument.shape);
    }
    const modeSel = this._selects.mode?.el;
    if (modeSel && this._instrument) {
      modeSel.value = String(this._instrument.mode);
    }
    this._syncModeUi();
  }

  // ---- Sequencer integration ----

  /**
   * Per-slot sequencer hook called by base Playback.step() (PatternTrack).
   *
   * - `preset`    : normal PatternTrack steps with the current preset/edited sound.
   * - `randSound` : normal PatternTrack steps, randomizing the sound on each active hit.
   * - `chance`    : `chance` decides whether each step fires (painting a grid trail), keeping fixed sound.
   * - `chaos`     : `chance` decides triggers (painting a grid trail) + randomizes the sound per hit.
   */
  _runStepSlot(slot, result) {
    if (!this._usesChanceTriggers) {
      if (!slot.fires) return false;
      if (this._randomizesSound) {
        this._instrument.randomize();
        this._syncSliders();
        this._syncExtraControls();
      }
      this._instrument.triggerSequenceStep(slot.index, slot.step, slot.time, slot.dur);
      return true;
    }

    if (this.sceneSilent) return false;
    const fires = Math.random() < (this._instrument?.chance ?? 0.15);
    this._setTrailStep(result.patternName, slot.index, fires);
    if (!fires) return false;

    if (this._randomizesSound) {
      this._instrument.randomize();
      this._syncSliders();
      this._syncExtraControls();
    }
    this._instrument.triggerSequenceStep(slot.index, slot.step ?? {}, slot.time, slot.dur);
    return true;
  }

  /** Paint or erase a trail step across pattern data, visible grid, and mini-strip without triggering autosave. */
  _setTrailStep(patternName, stepIndex, active) {
    this._seqPanel.setTrailStep(patternName, stepIndex, active);
  }

  setScale() {
    /* no-op — blipfx doesn't use note data */
  }

  /** Trigger the current sound immediately (randomizes first in Rand Sound / Chaos modes). */
  triggerNow() {
    if (!this._instrument || !this._ctx) return;
    if (this._randomizesSound) {
      this._instrument.randomize();
      this._syncSliders();
      this._syncExtraControls();
    }
    this._instrument.trigger(this._ctx.currentTime);
  }

  // ---- Serialization overrides ----

  _restoreParam(key, val) {
    if (key === "locked") {
      // legacy flag migrated in _restoreExtra
    } else {
      super._restoreParam(key, val);
    }
  }

  _restoreExtra(obj) {
    if (obj.params?.mode == null && obj.params?.locked != null && this._instrument) {
      const migrated = obj.params.locked ? WebAudioSynthBlipFX.MODES.PRESET : WebAudioSynthBlipFX.MODES.CHAOS;
      this._instrument.mode = migrated;
      if (this._selects.mode?.el) this._selects.mode.el.value = migrated;
    }
    this._syncModeUi();
  }

  _extendJSON(obj) {}
}

customElements.define("wam-synth-blipfx-controls", WebAudioSynthBlipFXControls);
