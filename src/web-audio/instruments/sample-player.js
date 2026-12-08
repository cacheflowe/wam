import WebAudioInstrumentBase from "../global/instrument-base.js";
import { loadSample, buildReverseBuffer, sampleLabelFromFile, readFileAsDataUri } from "../global/sample-utils.js";
import { scaleNoteOptions, scaleNotesInRange, buildChordFromScale } from "../global/scales.js";
import "../ui/step-seq.js";
import { WebAudioControlsBase, createSection, createCtrl, enumStack } from "../ui/controls-base.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/sample-player.json" with { type: "json" };
import { presetMap } from "../global/presets.js";
import { trackParam } from "../global/dsp/param-timeline.js";

/** Scale note choices clamped around C4 (`60`), always keeping `C4` so natural sample pitch stays selectable. */
function samplerNoteOptions(rootMidi, scaleName) {
  const opts = scaleNoteOptions(rootMidi, scaleName, 48, 72);
  if (!opts.some(([, m]) => m === 60)) {
    opts.push(["C4", 60]);
    opts.sort((a, b) => a[1] - b[1]);
  }
  return opts;
}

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
  /** Pattern generator fallback role (see global/pattern-gen.js) and melodic range around natural pitch 60. */
  static PATTERN_ROLE = "kick";
  static NOTE_RANGE = [55, 72];

  /** Dynamic pattern role for shared Playback.randomize() / Evolve: melodic roles when pitched, folder-matched drum roles otherwise. */
  get patternRole() {
    const cat = this._activeCategory ?? "";
    if (this._melodicMode) {
      if (/bass/i.test(cat)) return "bass";
      if (/pad/i.test(cat)) return "pad";
      if (/lead/i.test(cat)) return "lead";
      return "keys";
    }
    if (/snare|clap/i.test(cat)) return "snare";
    if (/hat|cymbal|perc|top/i.test(cat)) return "hat";
    if (/fx/i.test(cat)) return "fx";
    return WebAudioSamplePlayer.PATTERN_ROLE;
  }

  /**
   * Param schema (see global/param-schema.js). Single source of truth for the
   * UI, serialization, randomize/mutate, and hardware mapping.
   */
  static PARAMS = [
    // ---- Sample ----
    { param: "boost", label: "Boost", min: 0.25, max: 4, step: 0.05, legacyDefault: 1,
      group: "amp-env", role: "level", priority: 1, rand: false,
      tooltip: "Sample level boost (1 = unity, up to 4× / +12 dB to match synth levels)." },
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
    this._catalog = new Map(); // key → { url, label } (lazy, decoded on demand)
    this._loadingPromises = new Map(); // key → Promise<string|null>
    this._categories = []; // [{ id, label, melodic?, files: [{ label, file }] }]
    this._activeCategory = null;
    this._sampleKeys = []; // ordered list of keys in active category/set
    this._activeSampleKey = null;

    // Sample gain boost (1 = unity; 1.6 default gives samples +4 dB headroom alongside synths)
    this.boost = 1.6;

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
    this._activeVoices = []; // [{ source, gain, env: ParamTimeline of gain.gain }]

    // Melodic/chord context for sequenced steps (mirrored from Controls on change)
    this._melodicMode = true;
    this._chordSize = 1;
    this._scaleName = "Chromatic";

    this.applyPreset(preset);
  }

  // ---- Loading ----

  async loadSample(url, label, key = url) {
    const buffer = await loadSample(this.ctx, url);
    const reverseBuffer = buildReverseBuffer(this.ctx, buffer);
    // Use readable key (URL/path) so it matches dropdown option values even when decoded from data: URI
    const sampleKey = key || url;
    this._samples.set(sampleKey, { buffer, reverseBuffer, label: label || sampleKey });
    if (!this._sampleKeys.includes(sampleKey)) this._sampleKeys.push(sampleKey);
    if (!this._activeSampleKey) this._activeSampleKey = sampleKey;
    return sampleKey;
  }

  async loadAll(basePath, files) {
    for (const { label, file } of files) {
      await this.loadSample(basePath + file, label);
    }
  }

  /**
   * Register sample descriptors without eagerly decoding every file.
   * Only the active sample is decoded upfront; others decode on selection.
   */
  registerSamples(basePath, files, { selectFirst = true, selectKey = null } = {}) {
    this._sampleKeys = [];
    for (const { label, file } of files || []) {
      const key = (basePath ?? "") + file;
      const existingDataUri = this._catalog.get(key)?.dataUri ?? null;
      this._catalog.set(key, {
        url: existingDataUri || key,
        label: label || key,
        ...(existingDataUri ? { dataUri: existingDataUri } : {}),
      });
      if (!this._sampleKeys.includes(key)) this._sampleKeys.push(key);
    }
    const target = selectKey && this._sampleKeys.includes(selectKey)
      ? selectKey
      : selectFirst
        ? (this._sampleKeys[0] ?? null)
        : null;
    this._activeSampleKey = null;
    if (target) this.selectSample(target);
  }

  /** Return embedded `data:` URI associated with `key`, if any. */
  getSampleDataUri(key) {
    return this._catalog.get(key)?.dataUri ?? null;
  }

  /** Attach an embedded `data:` URI to `key` so decoding uses it instead of fetching over the network. */
  setSampleDataUri(key, dataUri) {
    if (!key || typeof dataUri !== "string" || !dataUri.startsWith("data:")) return;
    const prev = this._catalog.get(key);
    const label = prev?.label || sampleLabelFromFile(decodeURIComponent(key.split("/").pop() || key));
    this._catalog.set(key, { url: dataUri, label, dataUri });
    if (prev && prev.url !== dataUri) {
      this._samples.delete(key);
    }
  }

  /**
   * Ensure a registered sample key is fetched and decoded into AudioBuffers.
   * Deduplicates concurrent requests for the same key.
   */
  ensureSampleLoaded(key) {
    if (!key) return Promise.resolve(null);
    if (this._samples.has(key)) return Promise.resolve(key);
    if (this._loadingPromises.has(key)) return this._loadingPromises.get(key);
    const entry = this._catalog.get(key);
    if (!entry) return Promise.resolve(null);

    const p = this.loadSample(entry.url, entry.label, key)
      .catch((err) => {
        console.warn(`[SamplePlayer] Failed to load "${key}":`, err);
        return null;
      })
      .finally(() => {
        this._loadingPromises.delete(key);
      });
    this._loadingPromises.set(key, p);
    return p;
  }

  /**
   * Provide categorized sample folders: [{ id, label, melodic?, files: [{ label, file }] }].
   */
  setCategories(categories, initialCategoryId = null) {
    this._categories = Array.isArray(categories) ? categories : [];
    if (this._categories.length === 0) return false;
    const targetId = this._categories.some((c) => c.id === initialCategoryId)
      ? initialCategoryId
      : this._categories[0].id;
    return this.selectCategory(targetId);
  }

  /**
   * Switch active sample category and lazily decode its selected sample.
   */
  selectCategory(categoryId, { selectKey = null } = {}) {
    const cat = this._categories.find((c) => c.id === categoryId);
    if (!cat) return false;
    this._activeCategory = cat.id;
    this.registerSamples("", cat.files, { selectFirst: true, selectKey });
    return true;
  }

  selectSample(key) {
    if (this._samples.has(key)) {
      this._activeSampleKey = key;
      return Promise.resolve(key);
    }
    if (this._catalog.has(key)) {
      this._activeSampleKey = key;
      return this.ensureSampleLoaded(key);
    }
    return Promise.resolve(null);
  }

  /** Register an external/bundled sample URL or embedded `data:` URI and select it for lazy decode. */
  registerExternalSample(key, label = null, dataUri = null) {
    if (!key) return Promise.resolve(null);
    const resolvedDataUri =
      typeof dataUri === "string" && dataUri.startsWith("data:")
        ? dataUri
        : key.startsWith("data:")
          ? key
          : null;
    const sourceUrl = resolvedDataUri || key;
    const cleanLabel = label || sampleLabelFromFile(decodeURIComponent(key.split("/").pop() || key));
    const prev = this._catalog.get(key);
    if (!prev || (resolvedDataUri && prev.dataUri !== resolvedDataUri)) {
      this._catalog.set(key, {
        url: sourceUrl,
        label: prev?.label || cleanLabel,
        ...(resolvedDataUri ? { dataUri: resolvedDataUri } : {}),
      });
      if (resolvedDataUri && prev?.url !== resolvedDataUri) {
        this._samples.delete(key);
      }
    }
    if (!this._sampleKeys.includes(key)) {
      this._sampleKeys.push(key);
    }
    return this.selectSample(key);
  }

  /** Step backward (-1) or forward (+1) through the current sample list. */
  stepSample(dir = 1) {
    const n = this._sampleKeys.length;
    if (!n) return null;
    const cur = Math.max(0, this._sampleKeys.indexOf(this._activeSampleKey));
    const next = this._sampleKeys[(cur + dir + n) % n];
    this.selectSample(next);
    return next;
  }

  getSample(key) {
    return this._samples.get(key) || null;
  }

  getRandomSample() {
    if (this._sampleKeys.length === 0) return null;
    const key = this._sampleKeys[Math.floor(Math.random() * this._sampleKeys.length)];
    if (!this._samples.has(key)) this.ensureSampleLoaded(key);
    const decoded = this._samples.get(key);
    const label = decoded?.label ?? this._catalog.get(key)?.label ?? key;
    return { ...(decoded || {}), label, key };
  }

  get loaded() {
    return this._samples.size > 0 || this._catalog.size > 0;
  }
  get categories() {
    return this._categories;
  }
  get activeCategory() {
    return this._activeCategory;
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
          v.env.fadeOut(t, 0.005, { to: 0 });
          v.source.stop(t + 0.01);
        } catch (_) {
          /* already stopped */
        }
      }
      this._activeVoices = [];
    }

    // Pick sample (if still decoding lazily, trigger load and skip this hit cleanly)
    const targetKey = sampleKey && (this._samples.has(sampleKey) || this._catalog.has(sampleKey))
      ? sampleKey
      : this._activeSampleKey;
    const sample = targetKey ? this._samples.get(targetKey) : null;
    if (!sample) {
      if (targetKey && this._catalog.has(targetKey)) this.ensureSampleLoaded(targetKey);
      return;
    }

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

    const levelBoost = this.boost ?? 1;
    if (this.useEnvelope) {
      // ADSR envelope
      const envNode = ctx.createGain();
      const env = trackParam(envNode.gain);
      const a = this.attack;
      const d = this.decay;
      const s = this.sustain;
      const r = this.release;
      const peakGain = velocity * levelBoost;
      const sustainGain = peakGain * s;

      env.setValueAtTime(0, t);
      env.linearRampToValueAtTime(peakGain, t + a);
      env.linearRampToValueAtTime(sustainGain, t + a + d);

      // Schedule release after duration
      const releaseStart = t + Math.max(duration, a + d);
      env.setValueAtTime(sustainGain, releaseStart);
      env.exponentialRampToValueAtTime(0.001, releaseStart + r);

      source.connect(envNode);
      envNode.connect(this._out);

      const voice = { source, gain: envNode, env };
      source.start(t);
      const bufferDuration = buffer.duration / playbackRate;
      const envDuration = releaseStart + r + 0.01 - t;
      source.stop(t + Math.min(bufferDuration, envDuration));
      source.onended = () => {
        this._activeVoices = this._activeVoices.filter((v) => v !== voice);
      };
      this._activeVoices.push(voice);
    } else {
      // No envelope — play sample at boosted velocity, let it finish naturally
      const gain = ctx.createGain();
      const env = trackParam(gain.gain);
      env.value = velocity * levelBoost;
      source.connect(gain);
      gain.connect(this._out);

      const voice = { source, gain, env };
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
      // MIDI 60 = 1.0x natural sample pitch (matching _triggerSingle and DEFAULT_PATTERN)
      const rootNote = s.note ?? 60;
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
    this._categoryWrap = null;
    this._categorySelect = null;
    this._fileSelect = null;
    this._pendingRestore = null;
    this._melodicMode = true;
    this._chordSize = 1;
    this._rootMidi = 29;
    this._scaleName = "Minor";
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

  /** Omit the Presets UI section: the Sample folder + file picker IS the sound selector. */
  _buildPresetSection() {
    return null;
  }

  /** Let hardware "Preset ◀ / ▶" buttons step through samples in the active folder. */
  get hasPresets() {
    return (this._instrument?.sampleKeys?.length ?? 0) > 0;
  }

  stepPreset(dir = 1) {
    const next = this._instrument?.stepSample(dir);
    if (next && this._fileSelect) {
      this._fileSelect.value = next;
      this._auditionIfRunning(next);
      this._emitChange();
    }
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    // ---- Sample selection ----
    const { el: sampleEl, controls: sampleCtrl } = createSection("Sample");

    // Category dropdown (shown when multiple categories are available)
    this._categoryWrap = createCtrl("Folder", { tooltip: "Choose sample category folder." });
    this._categorySelect = document.createElement("select");
    this._categorySelect.className = "wam-select";
    this._categorySelect.addEventListener("change", () => {
      this._applyCategorySelection(this._categorySelect.value, { userInitiated: true });
      this._emitChange();
    });
    this._categoryWrap.appendChild(this._categorySelect);
    this._categoryWrap.hidden = true;

    // File dropdown + ◀ ▶ stepper
    const fileWrap = createCtrl("Sample", { tooltip: "Select sample file. ◀ ▶ step through the folder." });
    this._fileSelect = document.createElement("select");
    this._fileSelect.className = "wam-select";
    this._fileSelect.style.cssText = "flex:1 1 auto;min-width:0;";

    const fileRow = document.createElement("div");
    fileRow.className = "wam-preset-row";
    fileRow.style.cssText = "display:flex;gap:.25rem;align-items:stretch;";
    const mkStepBtn = (label, dir, title) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.className = "wam-action-btn wam-preset-step";
      b.title = title;
      b.style.cssText = "flex:0 0 auto;padding:0 .4rem;";
      b.addEventListener("click", () => {
        const next = this._instrument?.stepSample(dir);
        if (next && this._fileSelect) {
          this._fileSelect.value = next;
          this._auditionIfRunning(next);
          this._emitChange();
        }
      });
      return b;
    };
    fileRow.append(mkStepBtn("◀", -1, "Previous sample"), this._fileSelect, mkStepBtn("▶", 1, "Next sample"));

    this._fileSelect.addEventListener("change", () => {
      const val = this._fileSelect.value;
      this._instrument.selectSample(val);
      this._auditionIfRunning(val);
      this._emitChange();
    });
    fileWrap.appendChild(fileRow);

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

    sampleCtrl.appendChild(enumStack(this._categoryWrap, fileWrap, chordWrap));

    // Random sample picker + preview trigger
    const randWrap = createCtrl("Actions", { tooltip: "Pick a random sample in this folder or audition the active sample." });
    const actionRow = document.createElement("div");
    actionRow.style.cssText = "display:flex;gap:.25rem;";
    const randBtn = document.createElement("button");
    randBtn.className = "wam-wave-btn";
    randBtn.textContent = "PICK";
    randBtn.title = "Pick a random sample from the current folder";
    randBtn.addEventListener("click", () => {
      if (!this._instrument?.loaded) return;
      const sample = this._instrument.getRandomSample();
      if (sample) {
        this._instrument.selectSample(sample.key);
        this._fileSelect.value = sample.key;
        this._auditionIfRunning(sample.key);
        this._emitChange();
      }
    });
    const playBtn = document.createElement("button");
    playBtn.className = "wam-wave-btn";
    playBtn.textContent = "▶ HIT";
    playBtn.title = "Audition the selected sample";
    playBtn.addEventListener("click", async () => {
      if (!this._instrument?.loaded) return;
      if (ctx.state === "suspended") await ctx.resume();
      const key = this._instrument.activeSampleKey;
      await this._instrument.ensureSampleLoaded(key);
      this._instrument.triggerDrum(0.9, 0.5, ctx.currentTime);
    });
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "audio/*";
    fileInput.hidden = true;
    fileInput.setAttribute("data-sample-file-input", "");
    const loadBtn = document.createElement("button");
    loadBtn.type = "button";
    loadBtn.className = "wam-wave-btn";
    loadBtn.textContent = "📂 LOAD";
    loadBtn.title = "Load an audio file (WAV/MP3/OGG/FLAC) from disk";
    loadBtn.setAttribute("data-sample-file-btn", "");
    loadBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const dataUri = await readFileAsDataUri(file);
        const ok = await this.loadEmbeddedSample(file.name, dataUri);
        if (ok) this._auditionIfRunning(this._instrument?.activeSampleKey);
      } catch (err) {
        console.warn("[Sampler] Failed to read selected audio file:", err);
      } finally {
        fileInput.value = "";
      }
    });
    actionRow.append(randBtn, playBtn, loadBtn, fileInput);
    randWrap.appendChild(actionRow);
    sampleCtrl.appendChild(randWrap);

    // Melodic mode toggle
    const melodicWrap = createCtrl("Mode", { tooltip: "Melodic: pitch samples to scale notes. Drum: natural pitch." });
    this._melodicBtn = document.createElement("button");
    this._melodicBtn.className = "wam-wave-btn";
    this._melodicBtn.textContent = "MELODIC";
    if (this._melodicMode) this._melodicBtn.classList.add("wam-wave-active");
    this._melodicBtn.addEventListener("click", () => {
      this._setMelodicState(!this._melodicMode);
      this._emitChange();
    });
    melodicWrap.appendChild(this._melodicBtn);
    sampleCtrl.appendChild(melodicWrap);

    // Sample gain boost (0.25× – 4×) & choke toggle
    sampleCtrl.appendChild(mkSlider("boost"));
    sampleCtrl.appendChild(mkSlider("choke"));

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

    // Load samples: categorized library (lazy) or flat file list
    this._basePath = options.basePath ?? "";
    if (Array.isArray(options.categories) && options.categories.length > 0) {
      this.setSampleCategories(options.categories, options.initialCategory ?? null);
    } else if (options.files) {
      this._populateFileOptions(options.files, this._basePath);
      this._instrument.registerSamples(this._basePath, options.files);
    }
  }

  /** Audition sample on manual selection when AudioContext is already active. */
  _auditionIfRunning(key) {
    const ctx = this._instrument?.ctx;
    if (!ctx || ctx.state !== "running") return;
    this._instrument.ensureSampleLoaded(key).then((loadedKey) => {
      if (loadedKey && this._instrument?.activeSampleKey === loadedKey) {
        this._instrument.triggerDrum(0.85, 0.5, ctx.currentTime);
      }
    });
  }

  _populateFileOptions(files, basePath = "") {
    if (!this._fileSelect) return;
    this._fileSelect.innerHTML = "";
    for (const { label, file } of files || []) {
      const opt = document.createElement("option");
      opt.value = basePath + file;
      opt.textContent = label;
      this._fileSelect.appendChild(opt);
    }
  }

  /**
   * Load an embedded `data:audio/...;base64,...` sample (e.g. from drag-and-drop),
   * register it as the active sample, and survive async manifest population.
   * @param {string} fileName
   * @param {string} dataUri
   * @returns {Promise<boolean>}
   */
  async loadEmbeddedSample(fileName, dataUri) {
    if (typeof dataUri !== "string" || !dataUri.startsWith("data:")) return false;
    const fileKey = String(fileName || "dropped-sample.wav").trim() || "dropped-sample.wav";
    const label = sampleLabelFromFile(decodeURIComponent(fileKey.split("/").pop() || fileKey));
    this._pendingRestore = {
      category: this._instrument?.activeCategory ?? null,
      file: fileKey,
      fileData: dataUri,
    };
    this._ensureSelectOption(this._fileSelect, fileKey, label);
    const loadedKey = await this._instrument?.registerExternalSample(fileKey, label, dataUri);
    if (!loadedKey) return false;
    this._emitChange();
    return true;
  }

  _setMelodicState(enabled) {
    this._melodicMode = !!enabled;
    if (this._instrument) this._instrument.melodicMode = this._melodicMode;
    if (this._melodicBtn) this._melodicBtn.classList.toggle("wam-wave-active", this._melodicMode);
    if (this._seq) {
      this._seq.setNoteOptions(
        this._melodicMode ? samplerNoteOptions(this._rootMidi ?? 29, this._scaleName ?? "Minor") : [],
      );
      if (this._melodicMode) this._syncPatternEdit();
    }
  }

  _applyCategorySelection(categoryId, { userInitiated = false, selectKey = null } = {}) {
    const cats = this._instrument?.categories ?? [];
    const cat = cats.find((c) => c.id === categoryId) ?? cats[0];
    if (!cat) return false;
    this._instrument.selectCategory(cat.id, { selectKey });
    if (this._categorySelect) this._categorySelect.value = cat.id;
    this._populateFileOptions(cat.files, "");
    if (this._fileSelect && this._instrument.activeSampleKey) {
      this._fileSelect.value = this._instrument.activeSampleKey;
    }
    if (userInitiated && cat.melodic === true && !this._melodicMode) {
      this._setMelodicState(true);
    }
    return true;
  }

  /**
   * Update available sample categories (e.g. when `/__wam/samples` resolves).
   * Preserves or re-applies any saved `{ category, file, fileData }` state from `fromJSON`.
   */
  setSampleCategories(categories, preferredCategoryId = null) {
    if (!this._instrument || !Array.isArray(categories) || categories.length === 0) return;
    const savedCat = this._pendingRestore?.category || this._instrument.activeCategory || preferredCategoryId;
    const savedFile = this._pendingRestore?.file || this._fileSelect?.value || "";
    const savedFileData = this._pendingRestore?.fileData ?? this._instrument.getSampleDataUri(savedFile) ?? null;

    this._instrument.setCategories(categories, savedCat);
    if (this._categorySelect) {
      this._categorySelect.innerHTML = "";
      for (const cat of categories) {
        const opt = document.createElement("option");
        opt.value = cat.id;
        opt.textContent = `${cat.label} (${cat.files.length})`;
        this._categorySelect.appendChild(opt);
      }
    }
    if (this._categoryWrap) {
      this._categoryWrap.hidden = categories.length <= 1;
    }

    const resolvedMatch = this._findMatchingSample(categories, savedCat, savedFile);
    const targetCat = resolvedMatch?.categoryId
      ?? (categories.some((c) => c.id === savedCat) ? savedCat : (preferredCategoryId ?? categories[0].id));
    if (resolvedMatch?.file && savedFileData) {
      this._instrument.setSampleDataUri(resolvedMatch.file, savedFileData);
    }
    this._applyCategorySelection(targetCat, {
      userInitiated: false,
      selectKey: resolvedMatch?.file ?? null,
    });
    if (!resolvedMatch && savedFile) {
      const label = sampleLabelFromFile(decodeURIComponent(savedFile.split("/").pop() || savedFile));
      this._ensureSelectOption(this._fileSelect, savedFile, label);
      this._instrument.registerExternalSample(savedFile, label, savedFileData);
    }
  }

  /** Match exact sample URL or fallback to matching filename across categories. */
  _findMatchingSample(categories, categoryHint, fileUrl) {
    if (!fileUrl) return null;
    const basename = decodeURIComponent(fileUrl.split("/").pop() || "");
    const ordered = categoryHint
      ? [
          ...categories.filter((c) => c.id === categoryHint),
          ...categories.filter((c) => c.id !== categoryHint),
        ]
      : categories;

    for (const cat of ordered) {
      const exact = cat.files.find((f) => f.file === fileUrl);
      if (exact) return { categoryId: cat.id, file: exact.file };
    }
    if (basename) {
      for (const cat of ordered) {
        const byName = cat.files.find((f) => decodeURIComponent(f.file.split("/").pop() || "") === basename);
        if (byName) return { categoryId: cat.id, file: byName.file };
      }
    }
    return null;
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
      seqOpts.noteOptions = samplerNoteOptions(this._rootMidi ?? 29, this._scaleName ?? "Minor");
    }
    return seqOpts;
  }

  _triggerJam(time, stepDurationSec) {
    if (!this._instrument?.loaded) return;
    if (this._melodicMode) {
      const notes = scaleNotesInRange(this._rootMidi ?? 29, this._scaleName ?? "Minor", 55, 72);
      const midi = notes.length ? notes[Math.floor(Math.random() * notes.length)] : 60;
      this._instrument.trigger(midi, stepDurationSec || 0.25, 0.9, time);
      return;
    }
    this._instrument.triggerDrum(0.9, 0.5, time);
  }

  // ---- Scale broadcast ----

  setScale(rootMidi, scaleName) {
    this._rootMidi = rootMidi;
    this._scaleName = scaleName;
    this._instrument.setScale(rootMidi, scaleName);
    if (this._seq && this._melodicMode) {
      this._seq.setNoteOptions(samplerNoteOptions(rootMidi, scaleName));
      this._syncPatternEdit();
    }
  }

  // ---- Serialization ----

  _extendJSON(obj) {
    if (this._instrument?.activeCategory) {
      obj.category = this._instrument.activeCategory;
    }
    obj.file = this._fileSelect?.value || this._instrument?.activeSampleKey || "";
    const fileData = this._instrument?.getSampleDataUri?.(obj.file);
    if (fileData && obj.file !== fileData) {
      obj.fileData = fileData;
    }
    obj.melodicMode = this._melodicMode;
    obj.chordSize = this._chordSize;
  }

  _ensureSelectOption(select, value, label) {
    if (!select || !value) return;
    if (![...select.options].some((o) => o.value === value)) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label || sampleLabelFromFile(decodeURIComponent(value.split("/").pop() || value));
      select.appendChild(opt);
    }
    select.value = value;
  }

  _restoreExtra(obj) {
    const fileData = typeof obj.fileData === "string" && obj.fileData.startsWith("data:") ? obj.fileData : null;
    const fileKey = obj.file || (fileData ? "embedded-sample" : "");
    if (obj.category || fileKey) {
      this._pendingRestore = { category: obj.category ?? null, file: fileKey || null, fileData };
    }
    const cats = this._instrument?.categories ?? [];
    if (cats.length > 0 && (obj.category || fileKey)) {
      const match = this._findMatchingSample(cats, obj.category, fileKey);
      const targetCat = match?.categoryId ?? (cats.some((c) => c.id === obj.category) ? obj.category : null);
      if (targetCat && match?.file) {
        if (fileData) this._instrument?.setSampleDataUri(match.file, fileData);
        this._applyCategorySelection(targetCat, { userInitiated: false, selectKey: match.file });
      } else if (fileKey) {
        if (targetCat) this._applyCategorySelection(targetCat, { userInitiated: false, selectKey: null });
        const label = sampleLabelFromFile(decodeURIComponent(fileKey.split("/").pop() || fileKey));
        this._ensureSelectOption(this._fileSelect, fileKey, label);
        this._instrument?.registerExternalSample(fileKey, label, fileData);
      } else if (targetCat) {
        this._applyCategorySelection(targetCat, { userInitiated: false, selectKey: null });
      }
    } else if (fileKey) {
      const label = sampleLabelFromFile(decodeURIComponent(fileKey.split("/").pop() || fileKey));
      this._ensureSelectOption(this._fileSelect, fileKey, label);
      this._instrument?.registerExternalSample(fileKey, label, fileData);
    }
    if (obj.melodicMode != null) {
      this._setMelodicState(obj.melodicMode);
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
