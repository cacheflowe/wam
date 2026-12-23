import WebAudioInstrumentBase from "../global/instrument-base.js";
import { loadSample, buildReverseBuffer, readFileAsDataUri } from "../global/sample-utils.js";
import { scaleNoteOptions, scaleNotesInRange, buildChordFromScale } from "../global/scales.js";
import "../ui/step-seq.js";
import { WebAudioControlsBase, createSection, createCtrl, enumStack } from "../ui/controls-base.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/sample-player.json" with { type: "json" };
import { presetMap } from "../global/presets.js";
import { trackParam } from "../global/dsp/param-timeline.js";
import { installSampleCatalog } from "../global/sample-folders.js";
import { SampleFolderPicker, catalogBackend } from "../ui/sample-folder-picker.js";
import { wirePanelFileDrop } from "../ui/file-drop.js";
import { installLibrarySave } from "../ui/library-save.js";
import { installSampleEdit } from "../ui/media-editor.js";
import { setIcon } from "../ui/icons.js";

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
  /** Muted for a while, it still plays silently: a loop or long sample keeps its place for the unmute. */
  static PLAYS_WHILE_MUTED = true;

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
    const cat = this.activeFolder ?? "";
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
    this._initSampleCatalog(); // folders + lazy per-key decode (global/sample-folders.js)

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

    // Multi-note (chord): choke previous voices once per trigger, then play all chord notes together
    const notes = Array.isArray(midi) ? midi : [midi];
    const t = atTime > 0 ? atTime : this.ctx.currentTime;
    if (this.choke && this._activeVoices.length > 0) {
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

    const gainScale = notes.length > 1 ? 1 / notes.length : 1;
    for (const note of notes) {
      this._triggerSingle(note, duration, velocity * gainScale, atTime, { reverse, sampleKey });
    }
    return this;
  }

  _triggerSingle(midi, duration, velocity, atTime, { reverse = false, sampleKey = null } = {}) {
    const ctx = this.ctx;
    const t = atTime > 0 ? atTime : ctx.currentTime;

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
      const holdDur = Number.isFinite(duration) ? Math.max(0, duration) : 0;
      const releaseStart = t + Math.max(holdDur, a + d);
      env.setValueAtTime(sustainGain, releaseStart);
      if (sustainGain > 0.001) {
        env.exponentialRampToValueAtTime(0.001, releaseStart + r);
        env.setValueAtTime(0, releaseStart + r);
      } else {
        env.linearRampToValueAtTime(0, releaseStart + r);
      }

      source.connect(envNode);
      envNode.connect(this._out);

      const voice = { source, gain: envNode, env };
      source.start(t);
      const bufferDuration = buffer.duration / playbackRate;
      const envDuration = releaseStart + r + 0.01 - t;
      source.stop(t + Math.min(bufferDuration, envDuration));
      source.onended = () => {
        try {
          envNode.disconnect();
        } catch {}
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
        try {
          gain.disconnect();
        } catch {}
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
installSampleCatalog(WebAudioSamplePlayer.prototype);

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
    this._picker = null; // SampleFolderPicker (Folder + Sample dropdowns)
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
    this._picker?.step(dir);
  }

  /** Folder dropdown (kept for tests / callers that poke the DOM). */
  get _categorySelect() {
    return this._picker?.folderSelect ?? null;
  }
  get _categoryWrap() {
    return this._picker?.folderWrap ?? null;
  }
  get _fileSelect() {
    return this._picker?.fileSelect ?? null;
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    // ---- Sample selection ----
    const { el: sampleEl, controls: sampleCtrl } = createSection("Sample");

    // Folder + Sample dropdowns (shared with Break Slicer / Loop Player)
    this._picker = new SampleFolderPicker({
      backend: catalogBackend(() => this._instrument),
      fileLabel: "Sample",
      noun: "sample",
      onSelect: (key, { user }) => {
        this._seqPanel?.syncRandomizeUI(); // the folder decides the pattern role
        if (!user) return;
        this._auditionIfRunning(key);
        this._emitChange();
      },
      onFolder: (folder, { user }) => {
        if (user && folder.melodic === true && !this._melodicMode) this._setMelodicState(true);
      },
    });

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

    sampleCtrl.appendChild(enumStack(this._picker.folderWrap, this._picker.fileWrap, chordWrap));

    // Random sample picker + preview trigger
    const randWrap = createCtrl("Actions", { tooltip: "Pick a random sample in this folder or audition the active sample." });
    const actionRow = document.createElement("div");
    actionRow.style.cssText = "display:flex;gap:.25rem;";
    const randBtn = document.createElement("button");
    randBtn.className = "wam-wave-btn";
    randBtn.textContent = "PICK";
    randBtn.title = "Pick a random sample from the current folder";
    randBtn.addEventListener("click", () => {
      this._picker.pickRandom();
    });
    const playBtn = document.createElement("button");
    playBtn.className = "wam-wave-btn";
    setIcon(playBtn, "play", "HIT");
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
    setIcon(loadBtn, "folder-open", "LOAD");
    loadBtn.title = "Load an audio file (WAV/MP3/OGG/FLAC) from disk";
    loadBtn.setAttribute("data-sample-file-btn", "");
    loadBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (file) await this.loadDroppedFile(file);
    });
    actionRow.append(randBtn, playBtn, loadBtn, fileInput);
    this._buildEditButton(actionRow); // EDIT: opens <wam-media-editor> (ui/media-editor.js)
    this._buildRecordButton(actionRow); // REC: opens <wam-mic-recorder> (ui/mic-recorder.js)
    this._buildLibraryButton(actionRow); // TO LIBRARY (dev server, dropped files): ui/library-save.js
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
    // Audio dropped anywhere on the panel replaces the sample (ui/file-drop.js).
    wirePanelFileDrop(this, { kind: "audio", onFile: (file) => this.loadDroppedFile(file) });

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

    // Load samples: folder library (lazy decode), or a flat file list as one folder
    const folders = options.folders ?? options.categories;
    if (Array.isArray(folders) && folders.length > 0) {
      this.setSampleFolders(folders, options.initialFolder ?? options.initialCategory ?? null);
    } else if (options.files?.length) {
      const base = options.basePath ?? "";
      this.setSampleFolders([{ id: "files", label: "Samples", files: options.files.map((f) => ({ ...f, file: base + f.file })) }]);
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

  /**
   * Load an embedded `data:audio/...;base64,...` sample (e.g. from drag-and-drop)
   * and select it; it is saved with the song as `fileData`.
   * @returns {Promise<boolean>}
   */
  /** Load a dropped / LOAD-picked audio File as the sample (saved with the song as `fileData`). */
  async loadDroppedFile(file) {
    try {
      const ok = await this.loadEmbeddedSample(file.name, await readFileAsDataUri(file));
      if (ok) this._auditionIfRunning(this._instrument?.activeSampleKey);
      return ok;
    } catch (err) {
      console.warn("[Sampler] Failed to read audio file:", err);
      return false;
    }
  }

  async loadEmbeddedSample(fileName, dataUri) {
    const key = await this._picker?.loadEmbedded(fileName, dataUri);
    if (!key) return false;
    this._emitChange();
    return true;
  }

  _setMelodicState(enabled) {
    this._melodicMode = !!enabled;
    if (this._instrument) this._instrument.melodicMode = this._melodicMode;
    this._seqPanel?.syncRandomizeUI(); // note menus only while melodic
    if (this._melodicBtn) this._melodicBtn.classList.toggle("wam-wave-active", this._melodicMode);
    if (this._seq) {
      this._seq.setNoteOptions(
        this._melodicMode ? samplerNoteOptions(this._rootMidi ?? 29, this._scaleName ?? "Minor") : [],
      );
      if (this._melodicMode) this._syncPatternEdit();
    }
  }

  /**
   * Set the sample folders (initially, or when `/__wam/samples` resolves).
   * Keeps the current or restored `{ folder, file, fileData }` selection.
   */
  setSampleFolders(folders, preferredFolderId = null) {
    this._picker?.setFolders(folders, preferredFolderId);
  }

  /** Older name for `setSampleFolders`. */
  setSampleCategories(categories, preferredCategoryId = null) {
    this.setSampleFolders(categories, preferredCategoryId);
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
    Object.assign(obj, this._picker?.toJSON() ?? {});
    obj.melodicMode = this._melodicMode;
    obj.chordSize = this._chordSize;
  }

  _restoreExtra(obj) {
    this._picker?.restore(obj);
    queueMicrotask(() => this._refreshLibraryButton());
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

WebAudioSamplePlayerControls.LIBRARY_KIND = "audio";
installLibrarySave(WebAudioSamplePlayerControls.prototype);
installSampleEdit(WebAudioSamplePlayerControls.prototype);
customElements.define("wam-sample-player-controls", WebAudioSamplePlayerControls);
