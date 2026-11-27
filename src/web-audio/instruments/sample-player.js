import WebAudioInstrumentBase from "../global/instrument-base.js";
import { loadSample, buildReverseBuffer } from "../global/sample-utils.js";
import { scaleNoteOptions, buildChordFromScale } from "../global/scales.js";
import "../ui/step-seq.js";
import { WebAudioControlsBase, createSection, createCtrl } from "../ui/controls-base.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/sample-player.json" with { type: "json" };
import { presetMap } from "../global/presets.js";

/**
 * WebAudioSamplePlayer — one-shot sample player with ADSR, pitch, and reverse.
 *
 * Loads a set of WAV files and plays them as one-shots. Supports:
 *   - Drum mode: natural pitch + octave offset
 *   - Melodic mode: pitch-shifted via playback rate to target MIDI note
 *   - ADSR amplitude envelope
 *   - Reverse playback (random chance or deterministic)
 *   - Multiple samples with selection per trigger
 *
 * Usage:
 *   const sampler = new WebAudioSamplePlayer(ctx);
 *   await sampler.loadAll("/audio/samples/kicks/", [{ label: "808", file: "kick-808.wav" }]);
 *   sampler.connect(ctx.destination);
 *   sampler.trigger(null, 0.5, 0.9, ctx.currentTime); // drum mode
 *   sampler.trigger(60, 0.5, 0.9, ctx.currentTime);   // melodic mode (C4)
 */
export default class WebAudioSamplePlayer extends WebAudioInstrumentBase {
  /** Presets live in ../presets/sample-player.json (written by the dev preset store). */
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  /** trigger() argument layout, for note events (see global/note-event.js). */
  static TRIGGER_ARGS = { trigger: ["notes", "duration", "velocity", "time"], triggerDrum: ["velocity", "duration", "time"] };
  /** Pattern generator role (see global/pattern-gen.js). */
  static PATTERN_ROLE = "kick";

  /**
   * Param schema (see global/param-schema.js). Single source of truth for the
   * UI, serialization, randomize/mutate, and hardware mapping.
   */
  static PARAMS = [
    // ---- Sample ----
    { param: "choke", label: "Choke", type: "bool",
      group: "seq", role: "voices", priority: 3, rand: false,
      tooltip: "Cut previous sound on retrigger. Off = polyphonic layering." },
    // ---- Envelope ----
    { param: "useEnvelope", label: "ADSR", type: "bool",
      group: "amp-env", role: "level", priority: 2, rand: false,
      tooltip: "Enable ADSR envelope shaping. Off = play full sample." },
    { param: "attack", label: "Atk", min: 0.001, max: 0.5, step: 0.001,
      group: "amp-env", role: "attack", priority: 1, rand: { min: 0.001, max: 0.1, bias: 2 },
      tooltip: "Attack time — how fast the sound fades in." },
    { param: "decay", label: "Decay", min: 0.01, max: 2, step: 0.01,
      group: "amp-env", role: "decay", priority: 1, rand: { min: 0.05, max: 1, bias: 1.5 },
      tooltip: "Decay time — fade from peak to sustain level." },
    { param: "sustain", label: "Sus", min: 0, max: 1, step: 0.01,
      group: "amp-env", role: "sustain", priority: 2, rand: { min: 0.2, max: 1 },
      tooltip: "Sustain level — held until release." },
    { param: "release", label: "Rel", min: 0.01, max: 2, step: 0.01,
      group: "amp-env", role: "release", priority: 2, rand: { min: 0.02, max: 0.5, bias: 1.5 },
      tooltip: "Release time — fade out after note ends." },
    // ---- Pitch ----
    { param: "rootMidi", label: "Pitch", min: 24, max: 84, step: 1,
      group: "pitch", role: "pitch", priority: 1, rand: { min: 48, max: 72 },
      tooltip: "Pitch offset in semitones (60 = natural)." },
    { param: "octaveOffset", label: "Octave", min: -2, max: 2, step: 1,
      group: "pitch", role: "octave", priority: 3, rand: false,
      tooltip: "Transpose by octaves." },
    { param: "octaveJumpProb", label: "Oct Jump", min: 0, max: 1, step: 0.01,
      group: "seq", role: "octaveJump", priority: 3, rand: false,
      tooltip: "Chance of jumping up one octave per trigger." },
    { param: "reverseChance", label: "Reverse", min: 0, max: 1, step: 0.01,
      group: "character", role: "drive", priority: 2, rand: { min: 0, max: 0.5, bias: 2 },
      tooltip: "Chance of playing sample reversed." },
  ];

  /** Melodic mode: steps play notes (pitched) instead of one-shot hits. */
  get melodicMode() {
    return !!this._melodicMode;
  }
  set melodicMode(v) {
    this._melodicMode = !!v;
  }

  constructor(ctx, preset = "Default") {
    super(ctx, null);
    this._samples = new Map(); // key → { buffer, reverseBuffer, label }
    this._sampleKeys = []; // ordered list of keys
    this._activeSampleKey = null;

    // ADSR
    this.attack = 0.002;
    this.decay = 0.1;
    this.sustain = 1.0;
    this.release = 0.05;
    this.useEnvelope = false;

    // Pitch
    this.rootMidi = 60;
    this.octaveOffset = 0;
    this.octaveJumpProb = 0;

    // Reverse
    this.reverseChance = 0;

    // Choke: when true, each new trigger kills previous voices
    this.choke = true;
    this._activeVoices = []; // [{ source, gain }]

    // Melodic/chord context for sequenced steps (mirrored from Controls on change)
    this._melodicMode = false;
    this._chordSize = 1;
    this._scaleName = "Chromatic";

    this.applyPreset(preset);
  }

  // ---- Loading ----

  async loadSample(url, label) {
    const buffer = await loadSample(this.ctx, url);
    const reverseBuffer = buildReverseBuffer(this.ctx, buffer);
    // Use full URL as key so it matches dropdown option values
    const key = url;
    this._samples.set(key, { buffer, reverseBuffer, label: label || key });
    if (!this._sampleKeys.includes(key)) this._sampleKeys.push(key);
    if (!this._activeSampleKey) this._activeSampleKey = key;
    return key;
  }

  async loadAll(basePath, files) {
    for (const { label, file } of files) {
      await this.loadSample(basePath + file, label);
    }
  }

  selectSample(key) {
    if (this._samples.has(key)) this._activeSampleKey = key;
  }

  getSample(key) {
    return this._samples.get(key) || null;
  }

  getRandomSample() {
    if (this._sampleKeys.length === 0) return null;
    const key = this._sampleKeys[Math.floor(Math.random() * this._sampleKeys.length)];
    return { ...this._samples.get(key), key };
  }

  get loaded() {
    return this._samples.size > 0;
  }
  get sampleKeys() {
    return this._sampleKeys;
  }
  get activeSampleKey() {
    return this._activeSampleKey;
  }

  // ---- Playback ----

  /**
   * @param {number|number[]|null} midi  Target MIDI note(s) (null = drum mode, array = chord)
   * @param {number} duration    Step duration in seconds (for ADSR sustain hold)
   * @param {number} velocity    0–1
   * @param {number} atTime      AudioContext scheduled time
   * @param {object} [opts]      { reverse, sampleKey }
   */
  trigger(midi, duration, velocity = 0.8, atTime = 0, { reverse = false, sampleKey = null } = {}) {
    if (!this.loaded) return this;

    // Multi-note (chord): trigger each note independently with gain scaling
    const notes = Array.isArray(midi) ? midi : [midi];
    const gainScale = notes.length > 1 ? 1 / notes.length : 1;
    for (const note of notes) {
      this._triggerSingle(note, duration, velocity * gainScale, atTime, { reverse, sampleKey });
    }
    return this;
  }

  _triggerSingle(midi, duration, velocity, atTime, { reverse = false, sampleKey = null } = {}) {
    const ctx = this.ctx;
    const t = atTime > 0 ? atTime : ctx.currentTime;

    // Choke previous voices
    if (this.choke) {
      for (const v of this._activeVoices) {
        try {
          v.gain.gain.cancelScheduledValues(t);
          v.gain.gain.setValueAtTime(v.gain.gain.value, t);
          v.gain.gain.linearRampToValueAtTime(0, t + 0.005);
          v.source.stop(t + 0.01);
        } catch (_) {
          /* already stopped */
        }
      }
      this._activeVoices = [];
    }

    // Pick sample
    let sample;
    if (sampleKey && this._samples.has(sampleKey)) {
      sample = this._samples.get(sampleKey);
    } else {
      sample = this._samples.get(this._activeSampleKey);
    }
    if (!sample) return;

    // Reverse decision
    const useReverse = reverse || Math.random() < this.reverseChance;
    const buffer = useReverse ? sample.reverseBuffer : sample.buffer;

    // Playback rate (pitch)
    // rootMidi acts as a pitch offset: higher = higher pitch
    let playbackRate = 1.0;
    const jump = Math.random() < this.octaveJumpProb ? 12 : 0;
    const pitchOffset = this.rootMidi - 60 + this.octaveOffset * 12 + jump;
    if (midi != null) {
      // Melodic mode: shift to target MIDI note + pitch offset
      playbackRate = WebAudioInstrumentBase._midiToFreq(midi + pitchOffset) / WebAudioInstrumentBase._midiToFreq(60);
    } else {
      // Drum mode: pitch offset from natural
      playbackRate = Math.pow(2, pitchOffset / 12);
    }

    // Create source
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = playbackRate;
    source.loop = false;

    if (this.useEnvelope) {
      // ADSR envelope
      const env = ctx.createGain();
      const a = this.attack;
      const d = this.decay;
      const s = this.sustain;
      const r = this.release;
      const peakGain = velocity;
      const sustainGain = peakGain * s;

      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(peakGain, t + a);
      env.gain.linearRampToValueAtTime(sustainGain, t + a + d);

      // Schedule release after duration
      const releaseStart = t + Math.max(duration, a + d);
      env.gain.setValueAtTime(sustainGain, releaseStart);
      env.gain.exponentialRampToValueAtTime(0.001, releaseStart + r);

      source.connect(env);
      env.connect(this._out);

      const voice = { source, gain: env };
      source.start(t);
      const bufferDuration = buffer.duration / playbackRate;
      const envDuration = releaseStart + r + 0.01 - t;
      source.stop(t + Math.min(bufferDuration, envDuration));
      source.onended = () => {
        this._activeVoices = this._activeVoices.filter((v) => v !== voice);
      };
      this._activeVoices.push(voice);
    } else {
      // No envelope — play sample at velocity, let it finish naturally
      const gain = ctx.createGain();
      gain.gain.value = velocity;
      source.connect(gain);
      gain.connect(this._out);

      const voice = { source, gain };
      source.start(t);
      source.onended = () => {
        this._activeVoices = this._activeVoices.filter((v) => v !== voice);
      };
      this._activeVoices.push(voice);
    }
  }

  /**
   * Drum-mode convenience trigger (no pitch shifting).
   */
  triggerDrum(velocity = 0.8, duration = 0.5, atTime = 0, { reverse = false, sampleKey = null } = {}) {
    return this.trigger(null, duration, velocity, atTime, { reverse, sampleKey });
  }

  reset() {
    // Nothing to reset — fire-and-forget nodes GC naturally
  }

  /** Trigger the sequence step: melodic pitch/chord if enabled, drum hit otherwise. */
  triggerSequenceStep(index, s, subTime, subStepDur) {
    let midi;
    if (this._melodicMode) {
      const rootNote = (s.note ?? 60) + 24;
      const chordSize = this._chordSize ?? 1;
      midi = chordSize === 1 ? rootNote : buildChordFromScale(rootNote, this._scaleName ?? "Chromatic", chordSize);
    } else {
      midi = null;
    }
    this._triggerRatcheted(s, subTime, subStepDur, (t, dur) => this.trigger(midi, dur, 0.8, t));
  }
}

// ---- Controls companion component ----

export class WebAudioSamplePlayerControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioSamplePlayer.PARAMS);

  static DEFAULT_PATTERN() {
    return Array.from({ length: 16 }, (_, i) => ({
      active: i === 0 || i === 4 || i === 8 || i === 12,
      note: 60,
      probability: 1,
      ratchet: 1,
      conditions: "off",
    }));
  }

  constructor() {
    super();
    this._fileSelect = null;
    this._melodicMode = false;
    this._chordSize = 1;
  }

  _defaultColor() {
    return "#f8a";
  }
  _defaultTitle() {
    return "Sampler";
  }
  _fxTitle() {
    return "Sampler FX";
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    // ---- Sample selection ----
    const { el: sampleEl, controls: sampleCtrl } = createSection("Sample");

    // File dropdown
    const fileWrap = createCtrl("File", { tooltip: "Select which sample file to play." });
    this._fileSelect = document.createElement("select");
    this._fileSelect.className = "wam-select";
    if (options.files) {
      for (const { label, file } of options.files) {
        const opt = document.createElement("option");
        opt.value = file;
        opt.textContent = label;
        this._fileSelect.appendChild(opt);
      }
    }
    this._fileSelect.addEventListener("change", () => {
      this._instrument.selectSample(this._fileSelect.value);
      this._emitChange();
    });
    fileWrap.appendChild(this._fileSelect);
    sampleCtrl.appendChild(fileWrap);

    // Random sample picker
    const randWrap = createCtrl("Random", { tooltip: "Pick a random sample from the loaded set." });
    const randBtn = document.createElement("button");
    randBtn.className = "wam-wave-btn";
    randBtn.textContent = "PICK";
    randBtn.addEventListener("click", () => {
      if (!this._instrument?.loaded) return;
      const sample = this._instrument.getRandomSample();
      if (sample) {
        this._instrument.selectSample(sample.key);
        this._fileSelect.value = sample.key;
        this._emitChange();
      }
    });
    randWrap.appendChild(randBtn);
    sampleCtrl.appendChild(randWrap);

    // Melodic mode toggle
    const melodicWrap = createCtrl("Mode", { tooltip: "Melodic: pitch samples to scale notes. Drum: natural pitch." });
    this._melodicBtn = document.createElement("button");
    this._melodicBtn.className = "wam-wave-btn";
    this._melodicBtn.textContent = "MELODIC";
    if (this._melodicMode) this._melodicBtn.classList.add("wam-wave-active");
    this._melodicBtn.addEventListener("click", () => {
      this._melodicMode = !this._melodicMode;
      this._instrument.melodicMode = this._melodicMode;
      this._melodicBtn.classList.toggle("wam-wave-active", this._melodicMode);
      // Update sequencer note options
      if (this._melodicMode) {
        this._seq?.setNoteOptions(scaleNoteOptions(this._rootMidi ?? 48, this._scaleName ?? "Chromatic", 36, 72));
      } else {
        this._seq?.setNoteOptions([]);
      }
      this._emitChange();
    });
    melodicWrap.appendChild(this._melodicBtn);
    sampleCtrl.appendChild(melodicWrap);

    // Choke toggle (mono voice — cut previous on retrigger)
    sampleCtrl.appendChild(mkSlider("choke"));

    // Chord size (only effective in melodic mode)
    const chordWrap = createCtrl("Chord", { tooltip: "Number of notes per step trigger (melodic mode)." });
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
    sampleCtrl.appendChild(chordWrap);

    controls.appendChild(sampleEl);

    // ---- Envelope ----
    const { el: envEl, controls: envCtrl } = createSection("Envelope");
    envCtrl.appendChild(mkSlider("useEnvelope"));
    envCtrl.appendChild(mkSlider("attack"));
    envCtrl.appendChild(mkSlider("decay"));
    envCtrl.appendChild(mkSlider("sustain"));
    envCtrl.appendChild(mkSlider("release"));
    controls.appendChild(envEl);

    // ---- Pitch ----
    const { el: pitchEl, controls: pitchCtrl } = createSection("Pitch");
    pitchCtrl.appendChild(mkSlider("rootMidi"));
    pitchCtrl.appendChild(mkSlider("octaveOffset"));
    pitchCtrl.appendChild(mkSlider("octaveJumpProb"));
    pitchCtrl.appendChild(mkSlider("reverseChance"));
    controls.appendChild(pitchEl);

    // ---- Sequencer Speed ----
    this._buildSequencerSection({
      onRandomize: () => this.randomize(),
    });

    // ---- Step sequencer ----
    this._instrument.melodicMode = this._melodicMode;
    this._instrument.chordSize = this._chordSize;
    this._createSequencer(expanded, color);

    // Load samples
    if (options.files) {
      this._basePath = options.basePath ?? "";
      this._instrument.loadAll(this._basePath, options.files);
    }
  }

  // ---- Subclass hooks ----

  _seqInitOptions(color) {
    const seqOpts = {
      steps: WebAudioSamplePlayerControls.DEFAULT_PATTERN(),
      probability: true,
      ratchet: true,
      conditions: true,
      color,
    };
    if (this._melodicMode) {
      seqOpts.noteOptions = scaleNoteOptions(this._rootMidi ?? 48, this._scaleName ?? "Chromatic", 36, 72);
    }
    return seqOpts;
  }

  _triggerJam(time, stepDurationSec) {
    if (!this._instrument?.loaded) return;
    this._instrument.triggerDrum(0.9, 0.5, time);
  }

  // ---- Scale broadcast ----

  setScale(rootMidi, scaleName) {
    this._rootMidi = rootMidi;
    this._scaleName = scaleName;
    this._instrument.setScale(rootMidi, scaleName);
    if (this._seq && this._melodicMode) {
      this._seq.setNoteOptions(scaleNoteOptions(rootMidi, scaleName, 36, 72));
    }
  }

  // ---- Serialization ----

  _extendJSON(obj) {
    obj.file = this._fileSelect?.value || "";
    obj.melodicMode = this._melodicMode;
    obj.chordSize = this._chordSize;
  }

  _restoreExtra(obj) {
    if (obj.file && this._fileSelect) {
      this._fileSelect.value = obj.file;
      this._instrument?.selectSample(obj.file);
    }
    if (obj.melodicMode != null) {
      this._melodicMode = obj.melodicMode;
      this._instrument.melodicMode = obj.melodicMode;
      if (this._melodicBtn) {
        this._melodicBtn.classList.toggle("wam-wave-active", obj.melodicMode);
      }
      if (this._melodicMode && this._seq) {
        this._seq.setNoteOptions(scaleNoteOptions(this._rootMidi ?? 48, this._scaleName ?? "Chromatic", 36, 72));
      }
    }
    if (obj.chordSize != null) {
      this._chordSize = obj.chordSize;
      this._instrument.chordSize = obj.chordSize;
      if (this._chordSizeSelect) this._chordSizeSelect.value = obj.chordSize;
    }
    // Legacy saves stored choke at top level instead of params.choke
    if (obj.choke != null && obj.params?.choke == null) {
      this._restoreParam("choke", obj.choke);
    }
  }
}

customElements.define("wam-sample-player-controls", WebAudioSamplePlayerControls);
