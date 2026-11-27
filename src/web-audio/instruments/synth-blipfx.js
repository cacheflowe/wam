import WebAudioInstrumentBase from "../global/instrument-base.js";
import "../ui/step-seq.js";
import { WebAudioControlsBase, createSection, createCtrl } from "../ui/controls-base.js";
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

  /**
   * Param schema (see global/param-schema.js). Single source of truth for the
   * UI, serialization, randomize/mutate, and hardware mapping.
   */
  static PARAMS = [
    // ---- Tone ----
    { param: "shape", label: "Shape", type: "enum", options: [0, 1, 2, 3, 4, 5],
      optionLabels: WebAudioSynthBlipFX.SHAPES,
      group: "osc", role: "wave", priority: 1,
      tooltip: "Oscillator waveform shape." },
    { param: "frequency", label: "Freq", min: 20, max: 2000, step: 1, scale: "log",
      group: "osc", role: "pitch", priority: 1, rand: { min: 40, max: 800 },
      tooltip: "Base oscillator frequency in Hz." },
    { param: "chance", label: "Chance", min: 0, max: 1, step: 0.01,
      group: "seq", role: "level", priority: 2, rand: false,
      tooltip: "Probability this sound fires each step. 1 = always plays." },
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
    { param: "lpfFreq", label: "LPF", min: 80, max: 8000, step: 1, scale: "log",
      group: "filter", role: "cutoff", priority: 1, rand: false,
      tooltip: "Lowpass filter cutoff. Removes high frequencies." },
    { param: "hpfFreq", label: "HPF", min: 20, max: 2000, step: 1, scale: "log",
      group: "filter", role: "cutoff", priority: 2, rand: false,
      tooltip: "Highpass filter cutoff. Removes low frequencies." },
    { param: "lpfResonance", label: "Resonance", min: 0.5, max: 15, step: 0.1,
      group: "filter", role: "resonance", priority: 1, rand: false,
      tooltip: "Resonance (Q) shared by both LP and HP filters." },
  ];

  /**
   * @param {AudioContext} ctx
   * @param {object} [options]
   * @param {number}  [options.volume=0.6]
   * @param {boolean} [options.randomizeOnTrigger=false]
   */
  constructor(ctx, options = {}) {
    super(ctx, null); // creates ctx + _out, skips preset
    this.randomizeOnTrigger = options.randomizeOnTrigger ?? false;
    this.chance = options.chance ?? 0.15;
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

    this.randomize();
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
    this._shape = v;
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
    return this._lpf.frequency.value;
  }
  set lpfFreq(v) {
    this._lpf.frequency.value = v;
  }

  get lpfResonance() {
    return this._lpf.Q.value;
  }
  set lpfResonance(v) {
    this._lpf.Q.value = v;
  }

  get hpfFreq() {
    return this._hpf.frequency.value;
  }
  set hpfFreq(v) {
    this._hpf.frequency.value = v;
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
        amp = sustainVolume * Math.max(0, 1 - (t - attack - decay - sustain) / release);
      }

      // Tremolo
      if (tremolo > 0) amp *= 1 - tremolo * (0.5 + 0.5 * Math.sin(2 * Math.PI * 7 * t));

      // Frequency: pitch slide + acceleration + jump
      curSlide += deltaSlide / sr;
      curFreq *= Math.pow(2, curSlide / (sr * 12));
      const jumpOffset = t >= pitchJumpTime ? pitchJump : 0;
      const freq = curFreq * Math.pow(2, jumpOffset / 12);

      // FM modulation
      const modFreq = modulation > 0 ? freq * (1 + modulation * Math.cos(modOffset)) : freq;
      if (modulation > 0) modOffset += 0.01;

      phase = (phase + modFreq / sr) % 1;

      // Oscillator shape
      let s;
      switch (shape) {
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

      data[i] = amp * Math.max(-1, Math.min(1, s));
    }

    return buf;
  }
}

// ---- Controls companion component ----

export class WebAudioSynthBlipFXControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioSynthBlipFX.PARAMS);

  static DEFAULT_PATTERN() {
    return Array.from({ length: 16 }, () => ({
      active: false,
      probability: 1,
      ratchet: 1,
      conditions: "off",
    }));
  }

  constructor() {
    super();
    this._locked = false;
    this._lockBtn = null;
    this._seq = null;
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
    if (!this._locked) {
      this._instrument.randomize();
      this._syncSliders();
      this._syncExtraControls();
    }
    this._instrument.trigger(time);
  }

  // ---- Bind override to capture chance from options ----

  bind(instrument, ctx, options = {}) {
    if (options.chance != null) instrument.chance = options.chance;
    super.bind(instrument, ctx, options);
  }

  // ---- Build controls (subclass hook) ----

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    // ---- Tone ----
    const { el: toneEl, controls: toneCtrl } = createSection("Tone");

    // Randomize + Rand/Trig toggle in same row
    const actionWrap = createCtrl("Actions");
    const newBtn = document.createElement("button");
    newBtn.textContent = "\u2684 Randomize";
    newBtn.className = "wam-action-btn";
    newBtn.addEventListener("click", () => {
      this._instrument.randomize();
      this._syncSliders();
      this._syncExtraControls();
      this._emitChange();
    });
    actionWrap.appendChild(newBtn);

    this._lockBtn = document.createElement("button");
    this._lockBtn.textContent = "\uD83C\uDFB2 Rand/Trig: ON";
    this._lockBtn.className = "wam-action-btn";
    this._lockBtn.addEventListener("click", () => {
      this._locked = !this._locked;
      this._lockBtn.textContent = this._locked ? "\uD83C\uDFB2 Rand/Trig: OFF" : "\uD83C\uDFB2 Rand/Trig: ON";
      this._lockBtn.style.opacity = this._locked ? "0.6" : "1";
      this._emitChange();
    });
    actionWrap.appendChild(this._lockBtn);
    toneCtrl.appendChild(actionWrap);

    toneCtrl.appendChild(mkSlider("shape"));
    toneCtrl.appendChild(mkSlider("frequency"));
    toneCtrl.appendChild(mkSlider("chance"));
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
    this._buildSequencerSection();
    this._createSequencer(expanded, color);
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

  _syncExtraControls() {
    const sel = this._selects.shape?.el;
    if (sel && this._instrument) {
      sel.value = String(this._instrument.shape);
    }
  }

  // ---- Sequencer integration ----

  /**
   * Per-slot sequencer hook called by base Playback.step() (PatternTrack).
   *
   * Unlocked (Rand/Trig ON): chance decides whether each step fires.
   * When it fires, the step is marked active in the grid — building a
   * visual trail of trigger positions — and the sound is randomized.
   *
   * Locked (Rand/Trig OFF): delegates to normal PatternTrack playback so
   * the grid pattern (including the painted trail) plays back as-is with
   * fixed sound.
   */
  _runStepSlot(slot, result) {
    if (this._locked) return super._runStepSlot(slot, result);

    const fires = Math.random() < (this._instrument?.chance ?? 0.15);
    this._setTrailStep(result.patternName, slot.index, fires);
    if (!fires) return false;

    this._instrument.randomize();
    this._syncSliders();
    this._syncExtraControls();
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

  /** Trigger the current sound immediately (randomizes first unless locked). */
  triggerNow() {
    if (!this._instrument || !this._ctx) return;
    if (!this._locked) {
      this._instrument.randomize();
      this._syncSliders();
      this._syncExtraControls();
    }
    this._instrument.trigger(this._ctx.currentTime);
  }

  // ---- Serialization overrides ----

  _extraToJSON(params) {
    params.locked = this._locked;
  }

  _restoreParam(key, val) {
    if (key === "locked") {
      // handled in _restoreExtra
    } else {
      super._restoreParam(key, val);
    }
  }

  _restoreExtra(obj) {
    if (obj.params?.locked != null && this._lockBtn) {
      this._locked = !!obj.params.locked;
      this._lockBtn.textContent = this._locked ? "🎲 Rand/Trig: OFF" : "🎲 Rand/Trig: ON";
      this._lockBtn.style.opacity = this._locked ? "0.6" : "1";
    }
  }

  _extendJSON(obj) {}
}

customElements.define("wam-synth-blipfx-controls", WebAudioSynthBlipFXControls);
