import "../ui/step-seq.js";
import WebAudioInstrumentBase from "../global/instrument-base.js";
import { WebAudioControlsBase, createSection, createCtrl, enumStack } from "../ui/controls-base.js";
import { SCALES, buildChordFromScale, scaleNoteOptions, scaleNotesInRange } from "../global/scales.js";
import { loadSample, readFileAsDataUri } from "../global/sample-utils.js";
import { installSampleCatalog } from "../global/sample-folders.js";
import { SampleFolderPicker, catalogBackend } from "../ui/sample-folder-picker.js";
import { setIcon } from "../ui/icons.js";
import { WorkletVoiceHost } from "../global/dsp/worklet-loader.js";
import { findParam, sliderDefs, toNormalized } from "../global/param-schema.js";
import { audibleTime } from "../global/video-playhead.js";
import presetData from "../presets/synth-granular.json" with { type: "json" };
import { presetMap } from "../global/presets.js";
import { holdTap, releaseTap } from "../global/channel.js";
import { Events } from "../global/events.js";
import "../ui/instrument-source-picker.js";

/** Grain params a track LFO can move while sound plays: each has a `<param>Mod` input on the worklet. */
export const GRAIN_MODS = Object.freeze([
  "position", "spray", "grainSize", "density", "scanSpeed", "pitchSpread", "shimmer", "reverseChance", "stereoSpread",
]);

/** With another track as the source: how far back Position reaches, in beats. */
export const LIVE_BEATS = Object.freeze([1, 2, 4, 8]);
/**
 * With another track as the source, what plays the grains:
 *   follow   its notes, at its own pitch (always on when it has no notes, e.g. a loop)
 *   always   a steady cloud while the transport runs
 *   pattern  our own pattern, which shifts the source's pitch from the Root Pitch
 */
export const LIVE_PLAY = Object.freeze(["follow", "always", "pattern"]);
/** Seconds of ring buffer. Position reaches at most 2/3 of it. */
const RING_SECONDS = 12;

/**
 * WebAudioSynthGranular — Granular Cloud & Texture synthesizer.
 *
 * Reads overlapping micro-grains from any sample in the shared sample library
 * (or the built-in harmonic fallback pad buffer before a file loads), with
 * position spray, scan drift, freeze, octave shimmer, reverse chance, stereo
 * scatter, and gated vs drone modes. Grains can lock to the tempo (Sync) and
 * scatter in key (Scatter); track LFOs can move every param in GRAIN_MODS.
 *
 * Instead of a sample it can granulate another track live: `setLiveSource(tap)`
 * records the tap into a ring buffer and the grains read from that.
 */
export default class WebAudioSynthGranular extends WebAudioInstrumentBase {
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  static TRIGGER_ARGS = { trigger: ["notes", "duration", "velocity", "time"] };
  static PATTERN_ROLE = "pad";
  static NOTE_RANGE = [48, 72];

  static PARAMS = [
    // ---- Grain Engine ----
    { param: "playMode", label: "Mode", type: "enum", options: ["gated", "drone"],
      optionLabels: ["Gated", "Drone"],
      group: "osc", role: "filterType", priority: 2, rand: { weights: [7, 1] },
      tooltip: "Gated plays per-note envelopes; Drone sustains continuously once triggered until Stop." },
    { param: "position", label: "Position", min: 0, max: 1, step: 0.005,
      group: "osc", role: "tone", priority: 1, rand: { min: 0.05, max: 0.9 },
      tooltip: "Where grains read in the sample. Listening to another track: how far back (0 is now)." },
    { param: "spray", label: "Spray", min: 0, max: 1, step: 0.01,
      group: "osc", role: "noise", priority: 1, rand: { min: 0.02, max: 0.65 },
      tooltip: "Random position scatter around the cursor for each grain." },
    { param: "grainSize", label: "Size", min: 0.01, max: 0.4, step: 0.002, scale: "log",
      group: "osc", role: "decay", priority: 1, rand: { min: 0.025, max: 0.28 },
      tooltip: "Grain duration in seconds (short = glitchy/percussive, long = smooth wash)." },
    { param: "density", label: "Density", min: 1, max: 40, step: 0.5, scale: "log",
      group: "osc", role: "lfoRate", priority: 1, rand: { min: 4, max: 32 },
      tooltip: "Grains spawned per second. With Sync on, grains stacked on each hit (1 to 4)." },
    { param: "grainSync", label: "Sync", type: "enum", options: ["free", "1/4", "1/8", "1/8T", "1/16", "1/16T", "1/32"],
      optionLabels: ["Free", "1/4", "1/8", "1/8T", "1/16", "1/16T", "1/32"], legacyDefault: "free",
      group: "osc", priority: 2, rand: { weights: [6, 0, 1, 1, 2, 1, 1] },
      tooltip: "Lock grains to the tempo, counted from the start of each note. Free uses Density." },
    { param: "windowShape", label: "Window", type: "enum", options: ["hann", "triangle", "tukey", "exp"],
      optionLabels: ["Hann", "Tri", "Soft", "Pluck"],
      group: "osc", role: "wave", priority: 2, rand: { weights: [4, 2, 3, 2] },
      tooltip: "Amplitude envelope shape of each grain." },
    { param: "scanSpeed", label: "Scan", min: -1, max: 1, step: 0.01,
      group: "mod", role: "lfoDepth", priority: 2, rand: { min: -0.35, max: 0.35 },
      tooltip: "Automatic cursor drift speed through the sample (buffer lengths/sec)." },
    { param: "freeze", label: "Freeze", type: "bool",
      group: "osc", role: "unison", priority: 2, rand: { weights: [3, 2] },
      tooltip: "Lock cursor at Position (disables Scan drift for frozen textures)." },
    { param: "hold", label: "Hold", type: "bool", legacyDefault: false,
      group: "seq", priority: 3, rand: false, // part-level: presets and step locks leave it alone
      tooltip: "Listening to another track: stop recording it and keep playing the moment you caught." },
    // ---- Pitch & Stereo ----
    { param: "pitchSpread", label: "P.Scatter", min: 0, max: 1, step: 0.01,
      group: "pitch", role: "detune", priority: 2, rand: { min: 0, max: 0.45, bias: 1.5 },
      tooltip: "How much grain pitches scatter. Free detunes every grain (±6 semitones at max); with Scatter to on Scale or Oct+5th, how many grains jump to another note." },
    { param: "scatterMode", label: "Scatter to", type: "enum", options: ["free", "scale", "fifths"],
      optionLabels: ["Free", "Scale", "Oct+5th"], legacyDefault: "free",
      group: "pitch", priority: 2, rand: { weights: [1, 3, 3] },
      tooltip: "Where scattered grains land: Free detunes them, Scale picks notes in the song's key, Oct+5th only octaves and fifths." },
    { param: "shimmer", label: "Shimmer", min: 0, max: 1, step: 0.01,
      group: "character", role: "envAmt", priority: 1, rand: { min: 0, max: 0.5, bias: 1.6 },
      tooltip: "Probability of spawning octave-up (+12 st) shimmer grains." },
    { param: "reverseChance", label: "Reverse", min: 0, max: 1, step: 0.01,
      group: "character", role: "feedback", priority: 2, rand: { min: 0, max: 0.6 },
      tooltip: "Probability that each grain plays backward." },
    { param: "stereoSpread", label: "Width", min: 0, max: 1, step: 0.01,
      group: "character", role: "body", priority: 2, rand: { min: 0.25, max: 0.95 },
      tooltip: "Stereo panorama scatter across grains." },
    { param: "rootMidi", label: "Root Pitch", min: 36, max: 84, step: 1,
      group: "pitch", role: "pitch", priority: 3, rand: false,
      tooltip: "Natural MIDI pitch reference of the loaded sample (60 = C4)." },
    { param: "octaveOffset", label: "Octave", min: -2, max: 2, step: 1,
      group: "pitch", role: "octave", priority: 3, rand: false,
      tooltip: "Shift all notes up or down by octaves." },
    { param: "octaveJumpProb", label: "Oct Jump", min: 0, max: 1, step: 0.01,
      group: "seq", role: "octaveJump", priority: 3, rand: false,
      tooltip: "Probability of randomly jumping an octave each step." },
    // ---- Filter & Amp Env ----
    { param: "filterFreq", apply: "live", label: "Filter", min: 120, max: 16000, step: 10, scale: "log",
      group: "filter", role: "cutoff", priority: 1, rand: { min: 800, max: 14000 },
      tooltip: "Post-cloud lowpass filter cutoff." },
    { param: "filterQ", apply: "live", label: "Res", min: 0.5, max: 12, step: 0.1,
      group: "filter", role: "resonance", priority: 2, rand: { min: 0.5, max: 4.5 },
      tooltip: "Post-cloud filter resonance." },
    { param: "attack", label: "Attack", min: 0.005, max: 4, step: 0.005, scale: "log",
      group: "amp-env", role: "attack", priority: 1, rand: { min: 0.01, max: 0.9, bias: 1.8 },
      tooltip: "Cloud amplitude attack time." },
    { param: "decay", label: "Decay", min: 0.02, max: 3, step: 0.01, scale: "log",
      group: "amp-env", role: "filterDecay", priority: 3, rand: { min: 0.1, max: 1.5 },
      tooltip: "Cloud amplitude decay time." },
    { param: "sustain", label: "Sustain", min: 0, max: 1, step: 0.01,
      group: "amp-env", role: "sustain", priority: 2, rand: { min: 0.4, max: 0.95 },
      tooltip: "Cloud amplitude sustain level." },
    { param: "release", label: "Release", min: 0.05, max: 6, step: 0.01, scale: "log",
      group: "amp-env", role: "release", priority: 1, rand: { min: 0.2, max: 2.8 },
      tooltip: "Cloud amplitude release time." },
    { param: "gate", label: "Gate", min: 0.1, max: 16, step: 0.05, scale: "log",
      group: "amp-env", role: "gate", priority: 2, rand: false,
      tooltip: "Sequenced note length in steps." },
  ];

  constructor(ctx, preset = "Default") {
    super(ctx, null);
    this._initSampleCatalog();

    this._playMode = "gated";
    this._position = 0.25;
    this._spray = 0.18;
    this._grainSize = 0.13;
    this._density = 14;
    this._windowShape = "hann";
    this._scanSpeed = 0.06;
    this._freeze = false;
    this._hold = false;
    this._liveTap = null;
    this._livePlay = "follow";
    this._liveBeats = 4;
    this._droneMidi = null; // the always-on note, while it sounds
    this._pitchSpread = 0.08;
    this._grainSync = "free";
    this._scatterMode = "free";
    this._shimmer = 0.2;
    this._reverseChance = 0.15;
    this._stereoSpread = 0.65;
    this._sampleRootMidi = 60;
    this.octaveOffset = 0;
    this.octaveJumpProb = 0;
    this._attack = 0.08;
    this._decay = 0.45;
    this._sustain = 0.85;
    this._release = 0.9;
    this.gate = 1;
    this._scaleName = "Minor";
    this._chordSize = 3;

    this._filter = ctx.createBiquadFilter();
    this._filter.type = "lowpass";
    this._filter.frequency.value = 9000;
    this._filter.Q.value = 1;
    this._filter.connect(this._out);

    // A delay in the path lets a track we listen to be ducked by us (the shortest a loop may have).
    this._liveIn = ctx.createDelay(0.1);
    this._liveIn.delayTime.value = 128 / (ctx.sampleRate || 44100);
    this._worklet = new WorkletVoiceHost(
      ctx,
      new URL("./synth-granular.worklet.js", import.meta.url).href,
      "wam-synth-granular",
      {
        input: this._liveIn,
        onMessage: (msg) => {
          if (msg?.type === "peaks") this.dispatchEvent(new CustomEvent("live-peaks", { detail: msg }));
        },
      },
    );
    this._worklet.connect(this._filter);

    this._fallbackBuffer = this._createFallbackBuffer();
    this._activeBuffer = this._fallbackBuffer;
    this._sendBufferToWorklet(this._fallbackBuffer);

    this.addEventListener("sample-loaded", (e) => {
      const sample = this._samples.get(e.detail?.key ?? this._activeSampleKey);
      if (sample?.buffer) {
        this._activeBuffer = sample.buffer;
        this._sendBufferToWorklet(sample.buffer);
      }
    });

    this.applyPreset(preset);
  }

  /** Built-in 2s stereo harmonic chord pad buffer so Granular works before any file loads. */
  _createFallbackBuffer() {
    const sr = this.ctx?.sampleRate || 44100;
    const len = Math.max(1024, Math.floor(sr * 2));
    const buf = this.ctx.createBuffer(2, len, sr);
    const L = buf.getChannelData(0);
    const R = buf.getChannelData(1);
    // Warm C3 + G3 + D4 + E4 harmonic bed (loop-friendly integer cycles over 2s)
    const freqs = [131, 196.5, 294, 330, 524];
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      let sL = 0;
      let sR = 0;
      for (let k = 0; k < freqs.length; k++) {
        const w = 1 / (k + 1.4);
        const phase = 2 * Math.PI * freqs[k] * t;
        sL += Math.sin(phase + k * 0.4) * w;
        sR += Math.sin(phase - k * 0.4) * w;
      }
      L[i] = sL * 0.42;
      R[i] = sR * 0.42;
    }
    return buf;
  }

  _sendBufferToWorklet(buffer) {
    if (!buffer || !this._worklet) return;
    const L = new Float32Array(buffer.getChannelData(0));
    const R = buffer.numberOfChannels > 1 ? new Float32Array(buffer.getChannelData(1)) : new Float32Array(L);
    this._worklet.post(
      { type: "buffer", left: L, right: R, sampleRate: buffer.sampleRate || this.ctx?.sampleRate || 44100 },
      [L.buffer, R.buffer],
    );
  }

  async loadSample(url, label, key = url) {
    const buffer = await loadSample(this.ctx, url);
    const sampleKey = key || url;
    this._samples.set(sampleKey, { buffer, label: label || sampleKey });
    if (!this._sampleKeys.includes(sampleKey)) this._sampleKeys.push(sampleKey);
    if (!this._activeSampleKey) this._activeSampleKey = sampleKey;
    if (this._activeSampleKey === sampleKey) {
      this._activeBuffer = buffer;
      this._sendBufferToWorklet(buffer);
      this.dispatchEvent(new CustomEvent("sample-loaded", { detail: { key: sampleKey } }));
    }
    return sampleKey;
  }

  // ---- Live source (another track) ----

  /** Granulate another track: a bus tap (Channel.createTap), or null for the sample again. */
  setLiveSource(tapNode) {
    const tap = tapNode ?? null;
    if (tap === this._liveTap) return;
    // Same guard as the Vocoder: the source track may already be gone.
    if (this._liveTap) try { this._liveTap.disconnect(this._liveIn); } catch {}
    holdTap(tap); // a muted source must keep running
    releaseTap(this._liveTap);
    const wasLive = !!this._liveTap;
    this._liveTap = tap;
    if (!tap) {
      this._worklet.post({ type: "live", on: false });
      this.holdLive(false);
      return;
    }
    if (wasLive && this._worklet.isReady) {
      this._worklet.post({ type: "live", on: true }); // same ring, new source
    } else {
      // Allocated here: too big to make on the audio thread.
      const len = Math.ceil(RING_SECONDS * (this.ctx.sampleRate || 44100));
      const left = new Float32Array(len);
      const right = new Float32Array(len);
      this._worklet.post({ type: "live", on: true, left, right }, [left.buffer, right.buffer]);
    }
    tap.connect(this._liveIn);
  }

  /** Is another track the source? */
  get isLive() {
    return !!this._liveTap;
  }

  /** What plays the grains with a live source (LIVE_PLAY). */
  get livePlay() { return this._livePlay; }
  set livePlay(v) {
    this._livePlay = LIVE_PLAY.includes(v) ? v : "follow";
    if (this._livePlay === "pattern") this.holdLive(false);
  }

  /** How far back Position reaches with a live source (LIVE_BEATS). */
  get liveBeats() { return this._liveBeats; }
  set liveBeats(v) {
    this._liveBeats = LIVE_BEATS.includes(Number(v)) ? Number(v) : 4;
    this._postParams();
  }

  /**
   * What plays the grains now: `null` for our own pattern, "follow" for the
   * source's notes, "always" for a steady cloud.
   * @param {boolean} sourceHasNotes
   */
  livePlaysNow(sourceHasNotes) {
    if (!this.isLive || this._livePlay === "pattern") return null;
    return this._livePlay === "follow" && sourceHasNotes ? "follow" : "always";
  }

  /** Sound the steady cloud, or let it go. Call on every clock tick. */
  holdLive(on, atTime = 0) {
    const midi = on && this.isLive ? this._sampleRootMidi + this.octaveOffset * 12 : null;
    if (midi === this._droneMidi) return;
    this._droneMidi = midi;
    if (midi == null) {
      this._worklet?.post({ type: "droneOff" });
      return;
    }
    this._worklet?.post({
      type: "trigger", drone: true, time: atTime > 0 ? atTime : this.ctx.currentTime, midi, noteKey: "live",
      holdSec: null, sustain: true, velocity: 0.85, gainScale: 1, params: this._noteParams(),
    });
  }

  /** Release everything that sounds until it's told to stop: the steady cloud and Drone mode's note. */
  stopDrone() {
    this._droneMidi = null;
    this._worklet?.post({ type: "droneOff" });
  }

  /** Play one of the source's notes: its timing, length and velocity. The recorded sound already has its pitch. */
  followNote(duration, velocity, time) {
    this.trigger(this._sampleRootMidi, duration ?? 0.25, typeof velocity === "number" ? velocity : 0.85, time);
  }

  /** Ask for the last few seconds' loudness; the answer is a "live-peaks" event. */
  requestLivePeaks() {
    if (this.isLive) this._worklet?.post({ type: "peaks" });
  }

  _liveParamSnapshot() {
    return {
      liveBeats: this._liveBeats,
      hold: this._hold,
      playMode: this._playMode,
      position: this._position,
      spray: this._spray,
      grainSize: this._grainSize,
      density: this._density,
      windowShape: this._windowShape,
      scanSpeed: this._scanSpeed,
      freeze: this._freeze,
      pitchSpread: this._pitchSpread,
      shimmer: this._shimmer,
      reverseChance: this._reverseChance,
      stereoSpread: this._stereoSpread,
      rootMidi: this._sampleRootMidi,
      grainSync: this._grainSync,
      scatterMode: this._scatterMode,
      bpm: this.bpm,
      scale: this._scalePitchClasses(),
      attack: this._attack,
      decay: this._decay,
      sustain: this._sustain,
      release: this._release,
    };
  }

  /** What a note carries. Not Hold: a note scheduled before you pressed it would switch it back. */
  _noteParams() {
    const { hold: _hold, ...params } = this._liveParamSnapshot();
    return params;
  }

  /** The key as pitch classes (0–11), or null before a key is set. */
  _scalePitchClasses() {
    const steps = SCALES[this._scaleName];
    return steps && this._rootMidi != null ? steps.map((s) => (this._rootMidi + s) % 12) : null;
  }

  setScale(rootMidi, scaleName) {
    super.setScale(rootMidi, scaleName);
    this._postParams();
  }

  get bpm() { return this._bpm ?? 120; }
  set bpm(v) {
    if (v === this._bpm) return;
    this._bpm = v;
    this._postParams();
  }

  _postParams() {
    this._worklet?.post({ type: "params", params: this._liveParamSnapshot() });
  }

  get filterFreq() { return this._filterFreqVal ?? this._filter.frequency.value; }
  set filterFreq(v) { this._setLive("filterFreq", "_filterFreqVal", v); }

  get filterQ() { return this._filterQVal ?? this._filter.Q.value; }
  set filterQ(v) { this._setLive("filterQ", "_filterQVal", v); }

  /**
   * Mod inputs: the shared output filter, and an offset from the knob (in knob
   * travel) for each grain param. Grain knobs and p-locks still go by message;
   * the offset adds to whichever value a grain is spawned with.
   */
  _liveParam(param) {
    if (param === "filterFreq") return { target: this._filter.frequency };
    if (param === "filterQ") return { target: this._filter.Q };
    if (GRAIN_MODS.includes(param)) {
      const def = findParam(WebAudioSynthGranular.PARAMS, param);
      return {
        target: this._worklet.param(`${param}Mod`),
        map: (v) => toNormalized(def, v) - toNormalized(def, this[param]),
      };
    }
    return null;
  }

  get playMode() { return this._playMode; }
  set playMode(v) { this._playMode = v; this._postParams(); }

  get position() { return this._position; }
  set position(v) { this._position = v; this._postParams(); }

  get spray() { return this._spray; }
  set spray(v) { this._spray = v; this._postParams(); }

  get grainSize() { return this._grainSize; }
  set grainSize(v) { this._grainSize = v; this._postParams(); }

  get density() { return this._density; }
  set density(v) { this._density = v; this._postParams(); }

  get windowShape() { return this._windowShape; }
  set windowShape(v) { this._windowShape = v; this._postParams(); }

  get scanSpeed() { return this._scanSpeed; }
  set scanSpeed(v) { this._scanSpeed = v; this._postParams(); }

  get freeze() { return this._freeze; }
  set freeze(v) { this._freeze = !!v; this._postParams(); }

  get hold() { return this._hold; }
  set hold(v) { this._hold = !!v; this._postParams(); }

  get pitchSpread() { return this._pitchSpread; }
  set pitchSpread(v) { this._pitchSpread = v; this._postParams(); }

  get grainSync() { return this._grainSync; }
  set grainSync(v) { this._grainSync = v; this._postParams(); }

  get scatterMode() { return this._scatterMode; }
  set scatterMode(v) { this._scatterMode = v; this._postParams(); }

  get shimmer() { return this._shimmer; }
  set shimmer(v) { this._shimmer = v; this._postParams(); }

  get reverseChance() { return this._reverseChance; }
  set reverseChance(v) { this._reverseChance = v; this._postParams(); }

  get stereoSpread() { return this._stereoSpread; }
  set stereoSpread(v) { this._stereoSpread = v; this._postParams(); }

  get rootMidi() { return this._sampleRootMidi; }
  set rootMidi(v) { this._sampleRootMidi = v; this._postParams(); }

  get attack() { return this._attack; }
  set attack(v) { this._attack = v; this._postParams(); }

  get decay() { return this._decay; }
  set decay(v) { this._decay = v; this._postParams(); }

  get sustain() { return this._sustain; }
  set sustain(v) { this._sustain = v; this._postParams(); }

  get release() { return this._release; }
  set release(v) { this._release = v; this._postParams(); }

  get activeBuffer() {
    return this._activeBuffer;
  }

  trigger(midiNotes, stepDurSec = 0.35, velocity = 0.85, atTime = 0) {
    const t = atTime > 0 ? atTime : this.ctx.currentTime;
    const raw = Array.isArray(midiNotes) ? midiNotes : [midiNotes];
    const shift = this.octaveOffset * 12 + (Math.random() < this.octaveJumpProb ? 12 : 0);
    const notes = raw.map((n) => (n ?? this._sampleRootMidi) + shift);
    const holdSec = Math.max(0.02, stepDurSec || 0.35);
    const gainScale = 1 / Math.sqrt(notes.length);
    const params = this._noteParams();

    notes.forEach((midi, idx) => {
      const rawKey = raw[idx] ?? raw[0] ?? this._sampleRootMidi;
      this._worklet?.post({
        type: "trigger",
        time: t,
        midi,
        noteKey: rawKey,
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
    const params = this._noteParams();

    for (const rawMidi of raw) {
      const base = rawMidi ?? this._sampleRootMidi;
      this._worklet?.post({
        type: "trigger",
        time: t,
        midi: base + shift,
        noteKey: rawMidi ?? base,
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
    const baseNote = s.note ?? 60;
    const chord = chordSize === 1 ? baseNote : buildChordFromScale(baseNote, this._scaleName ?? "Minor", chordSize);
    const velocity = typeof s.velocity === "number" ? s.velocity : s.accent ? 1.0 : 0.8;
    this._triggerRatcheted(s, subTime, subStepDur, (t, dur) => this.trigger(chord, dur, velocity, t));
  }

  reset() {
    this._droneMidi = null;
    this._worklet?.post({ type: "reset" });
  }

  destroy() {
    this.setLiveSource(null);
    this._worklet?.destroy();
    try { this._filter?.disconnect(); } catch {}
    try { this._out?.disconnect(); } catch {}
  }
}
installSampleCatalog(WebAudioSynthGranular.prototype);
{
  // Listening to another track needs no sample.
  const ready = Object.getOwnPropertyDescriptor(WebAudioSynthGranular.prototype, "audioReady").get;
  Object.defineProperty(WebAudioSynthGranular.prototype, "audioReady", {
    configurable: true,
    get() { return this.isLive || ready.call(this); },
  });
}

// ---- Controls companion component ----

export class WebAudioSynthGranularControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioSynthGranular.PARAMS);

  static DEFAULT_PATTERN() {
    const active = new Set([0, 8]);
    return Array.from({ length: 16 }, (_, i) => ({
      active: active.has(i),
      note: 60,
      probability: 1,
      ratchet: 1,
      conditions: "off",
    }));
  }

  constructor() {
    super();
    this._picker = null;
    this._chordSizeSelect = null;
    this._waveCanvas = null;
    this._wavePeaks = null;
    this._livePeaks = null; // the source's last few seconds, newest first
    this._livePicker = null;
    this._liveSrc = null; // controls of the track we listen to
    this._cloudPos = null; // Position as the LFOs move it, or null
    this._scaleRootMidi = 29;
    this._scaleName = "Minor";
    this._chordSize = 3;
  }

  _defaultColor() {
    return "#d6f";
  }
  _defaultTitle() {
    return "Granular";
  }
  _fxTitle() {
    return "Granular FX";
  }
  _defaultJamKey() {
    return "g";
  }

  _triggerJam(time, stepDurationSec) {
    const notes = scaleNotesInRange(this._scaleRootMidi, this._scaleName, 48, 72);
    const note = notes.length ? notes[Math.floor(Math.random() * notes.length)] : 60;
    const chord = this._chordSize === 1 ? note : buildChordFromScale(note, this._scaleName, this._chordSize);
    this._instrument.trigger(chord, stepDurationSec || 0.35, 0.9, time);
  }

  bind(instrument, ctx, options = {}) {
    this._chordSize = options.chordSize ?? 3;
    instrument.chordSize = this._chordSize;
    instrument.setScale(this._scaleRootMidi, this._scaleName);
    if (options.fx?.bpm) instrument.bpm = options.fx.bpm;
    instrument.addEventListener("sample-loaded", () => {
      this._computeWaveformPeaks();
      this._drawWaveformPreview();
    });
    instrument.addEventListener("live-peaks", (e) => {
      if (!instrument.isLive) return;
      this._livePeaks = e.detail.peaks;
      this._drawWaveformPreview();
    });
    super.bind(instrument, ctx, options);
    this._computeWaveformPeaks();
    this._drawWaveformPreview();
  }

  _computeWaveformPeaks() {
    const buf = this._instrument?.activeBuffer;
    if (!buf) {
      this._wavePeaks = null;
      return;
    }
    const bins = 96;
    const data = buf.getChannelData(0);
    const len = data.length;
    const step = Math.max(1, Math.floor(len / bins));
    const peaks = new Float32Array(bins);
    for (let b = 0; b < bins; b++) {
      const start = b * step;
      const end = Math.min(len, start + step);
      let max = 0;
      for (let i = start; i < end; i++) {
        const a = Math.abs(data[i]);
        if (a > max) max = a;
      }
      peaks[b] = max;
    }
    this._wavePeaks = peaks;
  }

  _drawWaveformPreview() {
    const canvas = this._waveCanvas;
    if (!canvas) return;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx2d.clearRect(0, 0, w, h);

    // Spray region highlight
    const pos = this._cloudPos ?? this._instrument?.position ?? 0.25;
    const spray = this._instrument?.spray ?? 0.18;
    const halfSpray = spray * 0.5;
    const live = !!this._instrument?.isLive;
    const x0 = Math.max(0, (pos - halfSpray) * w);
    const x1 = Math.min(w, (pos + halfSpray) * w);
    ctx2d.fillStyle = "rgba(221, 102, 255, 0.18)";
    ctx2d.fillRect(x0, 0, Math.max(2, x1 - x0), h);

    // Waveform peaks
    const peaks = live ? this._livePeaks : this._wavePeaks;
    if (peaks) {
      ctx2d.fillStyle = "rgba(221, 102, 255, 0.72)";
      const barW = w / peaks.length;
      const mid = h * 0.5;
      for (let i = 0; i < peaks.length; i++) {
        const bh = Math.max(1, peaks[i] * (h - 4));
        ctx2d.fillRect(i * barW, mid - bh * 0.5, Math.max(1, barW - 0.5), bh);
      }
    }

    // Cursor line
    const cx = Math.max(1, Math.min(w - 1, pos * w));
    ctx2d.strokeStyle = "#fff";
    ctx2d.lineWidth = 1.5;
    ctx2d.beginPath();
    ctx2d.moveTo(cx, 0);
    ctx2d.lineTo(cx, h);
    ctx2d.stroke();
  }

  /** While an LFO moves Position, the Cloud cursor follows it. */
  _modFrame() {
    super._modFrame();
    const pos = this._mods?.running ? this._mods.valueAt("position", audibleTime(this._ctx)) : null;
    if (pos === this._cloudPos) return;
    this._cloudPos = pos;
    if (this._waveCanvas?.offsetParent) this._drawWaveformPreview();
  }

  _releaseMods() {
    super._releaseMods();
    this._cloudPos = null;
    this._drawWaveformPreview();
  }

  set bpm(v) {
    super.bpm = v;
    if (this._instrument) this._instrument.bpm = v;
  }

  _onSliderInput(param, value) {
    super._onSliderInput(param, value);
    if (param === "position" || param === "spray") {
      this._drawWaveformPreview();
    }
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    // ---- Source: a sample, or another track ----
    const { el: sampleEl, controls: sampleCtrl } = createSection("Source");
    sampleCtrl.appendChild(this._buildLiveSource());
    this._picker = new SampleFolderPicker({
      backend: catalogBackend(() => this._instrument),
      fileLabel: "Sample",
      noun: "sample",
      onSelect: (key, { user }) => {
        if (!user) return;
        this._instrument.ensureSampleLoaded(key).then(() => {
          this._computeWaveformPeaks();
          this._drawWaveformPreview();
        });
        this._emitChange();
      },
    });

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

    this._picker.folderWrap.classList.add("wam-gran-sample");
    this._picker.fileWrap.classList.add("wam-gran-sample");
    sampleCtrl.appendChild(enumStack(this._picker.folderWrap, this._picker.fileWrap, chordWrap));

    const actionsWrap = createCtrl("Actions", { tooltip: "Pick a random sample, audition, or load an audio file." });
    const actionRow = document.createElement("div");
    actionRow.style.cssText = "display:flex;gap:.25rem;";
    const randBtn = document.createElement("button");
    randBtn.type = "button";
    randBtn.className = "wam-wave-btn wam-gran-sample";
    randBtn.textContent = "PICK";
    randBtn.title = "Pick a random sample from the current folder";
    randBtn.addEventListener("click", () => this._picker.pickRandom());

    const playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = "wam-wave-btn";
    setIcon(playBtn, "play", "PLAY");
    playBtn.title = "Audition the granular cloud";
    playBtn.addEventListener("click", async () => {
      if (ctx.state === "suspended") await ctx.resume();
      this._instrument.trigger(this._instrument.rootMidi ?? 60, 0.8, 0.9, ctx.currentTime);
    });

    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "audio/*";
    fileInput.hidden = true;
    fileInput.setAttribute("data-sample-file-input", "");
    const loadBtn = document.createElement("button");
    loadBtn.type = "button";
    loadBtn.className = "wam-wave-btn wam-gran-sample";
    setIcon(loadBtn, "folder-open", "LOAD");
    loadBtn.title = "Load an audio file from disk";
    loadBtn.setAttribute("data-sample-file-btn", "");
    loadBtn.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const dataUri = await readFileAsDataUri(file);
        await this.loadEmbeddedSample(file.name, dataUri);
      } catch (err) {
        console.warn("[Granular] Failed to read audio file:", err);
      } finally {
        fileInput.value = "";
      }
    });
    actionRow.append(randBtn, playBtn, loadBtn, fileInput);
    actionsWrap.appendChild(actionRow);
    sampleCtrl.appendChild(actionsWrap);

    const previewWrap = createCtrl("Cloud", { tooltip: "The sample, with Position and Spray. Listening to another track: its last few seconds, newest on the left." });
    this._waveCanvas = document.createElement("canvas");
    this._waveCanvas.width = 160;
    this._waveCanvas.height = 36;
    this._waveCanvas.style.cssText = "width:140px;height:36px;border-radius:4px;background:rgba(0,0,0,0.35);display:block;";
    previewWrap.appendChild(this._waveCanvas);
    sampleCtrl.appendChild(previewWrap);
    const holdCtl = mkSlider("hold");
    holdCtl.classList.add("wam-gran-live");
    sampleCtrl.appendChild(holdCtl);
    controls.appendChild(sampleEl);

    // ---- Grain Engine ----
    const { el: grainEl, controls: grainCtrl } = createSection("Grains");
    grainCtrl.appendChild(enumStack(mkSlider("playMode"), mkSlider("windowShape"), mkSlider("grainSync")));
    grainCtrl.appendChild(mkSlider("position"));
    grainCtrl.appendChild(mkSlider("spray"));
    grainCtrl.appendChild(mkSlider("grainSize"));
    grainCtrl.appendChild(mkSlider("density"));
    grainCtrl.appendChild(mkSlider("scanSpeed"));
    grainCtrl.appendChild(mkSlider("freeze"));
    controls.appendChild(grainEl);

    // ---- Pitch & Stereo ----
    const { el: pitchEl, controls: pitchCtrl } = createSection("Pitch & Space");
    pitchCtrl.appendChild(mkSlider("scatterMode"));
    pitchCtrl.appendChild(mkSlider("pitchSpread"));
    pitchCtrl.appendChild(mkSlider("shimmer"));
    pitchCtrl.appendChild(mkSlider("reverseChance"));
    pitchCtrl.appendChild(mkSlider("stereoSpread"));
    pitchCtrl.appendChild(mkSlider("rootMidi"));
    pitchCtrl.appendChild(mkSlider("octaveOffset", { label: "Offset" }));
    pitchCtrl.appendChild(mkSlider("octaveJumpProb", { label: "Jump Prob" }));
    controls.appendChild(pitchEl);

    // ---- Filter & Env ----
    const { el: envEl, controls: envCtrl } = createSection("Filter & Env");
    envCtrl.appendChild(mkSlider("filterFreq"));
    envCtrl.appendChild(mkSlider("filterQ"));
    envCtrl.appendChild(mkSlider("attack"));
    envCtrl.appendChild(mkSlider("decay"));
    envCtrl.appendChild(mkSlider("sustain"));
    envCtrl.appendChild(mkSlider("release"));
    envCtrl.appendChild(mkSlider("gate"));
    controls.appendChild(envEl);

    // ---- Sequencer ----
    this._buildSequencerSection({ onRandomize: () => this.randomize() });
    this._createSequencer(expanded, color);

    const folders = options.folders ?? options.categories;
    if (Array.isArray(folders) && folders.length > 0) {
      this.setSampleFolders(folders, options.initialFolder ?? options.initialCategory ?? null);
    } else if (options.files?.length) {
      const base = options.basePath ?? "";
      this.setSampleFolders([{ id: "files", label: "Samples", files: options.files.map((f) => ({ ...f, file: base + f.file })) }]);
    }
  }

  // ---- Live source: granulate another track ----

  _buildLiveSource() {
    const picker = document.createElement("wam-instrument-source-picker");
    picker.setAttribute("none-label", "Sample");
    picker.className = "wam-gran-source";
    picker.isBlocked = (ctrl) => this._feeds(ctrl);
    if (this._hostId != null) picker.excludeId = this._hostId;
    picker.addEventListener("source-change", (e) => {
      e.stopPropagation();
      this._setLiveSource(picker.sourceCtrl, picker.tapNode);
      this._emitChange();
    });
    this._livePicker = picker;
    const listenWrap = createCtrl("Listen to", {
      tooltip: "Make grains from a sample, or from another track while it plays. Turn that track down to hear only the grains.",
    });
    listenWrap.appendChild(picker);

    const mkSelect = (label, tooltip, options, prop) => {
      const wrap = createCtrl(label, { tooltip });
      wrap.classList.add("wam-gran-live");
      const sel = document.createElement("select");
      sel.className = `wam-select wam-gran-${prop}`;
      for (const [value, text] of options) sel.add(new Option(text, value));
      sel.value = String(this._instrument[prop]);
      sel.addEventListener("change", () => {
        this._instrument[prop] = sel.value;
        this._syncLiveState();
        this._emitChange();
      });
      wrap.appendChild(sel);
      return [wrap, sel];
    };
    const [playWrap, playSel] = mkSelect(
      "Played by",
      "Its notes: a cloud on each note of that track, at that track's pitch. Always on: a steady cloud while the song plays. My pattern: this track's steps, which shift the pitch from Root Pitch. Loops have no notes, so they're always on.",
      [["follow", "Its notes"], ["always", "Always on"], ["pattern", "My pattern"]],
      "livePlay",
    );
    const [beatsWrap, beatsSel] = mkSelect(
      "Reach",
      "How far back Position goes. With 1 bar, Position 0.25 is one beat ago.",
      LIVE_BEATS.map((b) => [String(b), b < 4 ? `${b} beat${b > 1 ? "s" : ""}` : `${b / 4} bar${b > 4 ? "s" : ""}`]),
      "liveBeats",
    );
    this._livePlaySel = playSel;
    this._liveBeatsSel = beatsSel;
    return enumStack(listenWrap, playWrap, beatsWrap);
  }

  /** Does `ctrl` listen to us, directly or through other Granular tracks? Then we can't listen to it. */
  _feeds(ctrl) {
    for (let c = ctrl, n = 0; c && n < 64; c = c._liveSrc, n++) if (c === this) return true;
    return false;
  }

  /** Playground hook: our own instance id, hidden from the source lists. */
  setSidechainHostId(id) {
    super.setSidechainHostId?.(id);
    this._hostId = id;
    if (this._livePicker) this._livePicker.excludeId = id;
  }

  /** The track we listen to (its instance id), or null. */
  get liveSourceId() {
    return this._liveSrc ? (this._livePicker?.value ?? null) : null;
  }

  _setLiveSource(srcCtrl, tapNode) {
    const next = srcCtrl && tapNode && !this._feeds(srcCtrl) ? srcCtrl : null;
    if (srcCtrl && !next && this._livePicker) this._livePicker.value = null;
    this._onSourceNote ??= (e) => this._playSourceNote(e.detail);
    this._liveSrc?.removeEventListener(Events.NOTE_OUT, this._onSourceNote);
    this._liveSrc = next;
    next?.addEventListener(Events.NOTE_OUT, this._onSourceNote);
    this._livePeaks = null;
    this._instrument?.setLiveSource(next ? tapNode : null);
    this._syncLiveState();
  }

  /** What plays the grains now: null (our pattern), "follow" or "always". */
  _livePlays() {
    const src = this._liveSrc;
    if (!src) return null;
    const hasNotes = !!src._seqPanel?.seq && src._livePlays?.() !== "always";
    return this._instrument?.livePlaysNow(hasNotes) ?? null;
  }

  _playSourceNote(note) {
    if (note?.time == null || !this._instrument || this.sceneSilent) return;
    if (this._livePlays() !== "follow") return;
    this._instrument.followNote(note.duration, note.velocity, note.time);
  }

  /** Every tick: keep the steady cloud going, except while a scene or a long mute has this track out. */
  _onStepTick(_index, time) {
    this._instrument.holdLive(this._livePlays() === "always" && !this.sceneSilent && !this._channel?.resting, time);
  }

  /** Our own pattern only plays when nothing else does. */
  _runStepSlot(slot, result) {
    if (this._livePlays()) return false;
    return super._runStepSlot(slot, result);
  }

  /** Transport play / stop: a drone doesn't outlast the song. */
  resetSequencer() {
    super.resetSequencer();
    this._instrument?.stopDrone();
  }

  /** Show the controls that apply, dim a pattern that isn't playing, and draw the live Cloud view. */
  _syncLiveState() {
    const live = !!this._liveSrc;
    this.toggleAttribute("data-live", live);
    this.toggleAttribute("data-pattern-off", !!this._livePlays());
    if (live && !this._livePoll) {
      this._livePoll = setInterval(() => {
        if (this._waveCanvas?.offsetParent && !document.hidden) this._instrument?.requestLivePeaks();
      }, 80);
    } else if (!live && this._livePoll) {
      clearInterval(this._livePoll);
      this._livePoll = null;
    }
    this._drawWaveformPreview();
  }

  /** Playground hook after a song load: every track exists now, and ids are remapped. */
  restoreLinks({ liveSourceId = null } = {}) {
    const picker = this._livePicker;
    if (!picker) return;
    picker.value = liveSourceId;
    this._setLiveSource(picker.sourceCtrl, picker.tapNode);
  }

  disconnectedCallback() {
    super.disconnectedCallback?.();
    // Removed track: let go of the source. A drag-reorder reconnects synchronously, so keep it then.
    queueMicrotask(() => {
      if (!this.isConnected) this._setLiveSource(null, null);
    });
  }

  async loadEmbeddedSample(fileName, dataUri) {
    const key = await this._picker?.loadEmbedded(fileName, dataUri);
    if (!key) return false;
    this._computeWaveformPeaks();
    this._drawWaveformPreview();
    this._emitChange();
    return true;
  }

  setSampleFolders(folders, preferredFolderId = null) {
    this._picker?.setFolders(folders, preferredFolderId);
  }

  _seqInitOptions(color) {
    return {
      steps: WebAudioSynthGranularControls.DEFAULT_PATTERN(),
      noteOptions: scaleNoteOptions(this._scaleRootMidi, this._scaleName, 48, 72),
      accent: true,
      probability: true,
      ratchet: true,
      conditions: true,
      color,
    };
  }

  _extendJSON(obj) {
    Object.assign(obj, this._picker?.toJSON() ?? {});
    obj.chordSize = this._chordSize;
    const id = this.liveSourceId;
    if (id != null) obj.liveSourceId = id;
    if (id != null || this._instrument.livePlay !== "follow") obj.livePlay = this._instrument.livePlay;
    if (id != null || this._instrument.liveBeats !== 4) obj.liveBeats = this._instrument.liveBeats;
  }

  _restoreExtra(obj) {
    this._picker?.restore(obj);
    this._instrument.livePlay = obj.livePlay ?? "follow";
    this._instrument.liveBeats = obj.liveBeats ?? 4;
    if (this._livePlaySel) this._livePlaySel.value = this._instrument.livePlay;
    if (this._liveBeatsSel) this._liveBeatsSel.value = String(this._instrument.liveBeats);
    // A song load strips the id and calls restoreLinks() later; undo and duplicate use the live ids.
    if ("liveSourceId" in obj) this.restoreLinks({ liveSourceId: obj.liveSourceId });
    else this._syncLiveState();
    if (obj.chordSize != null) {
      this._chordSize = obj.chordSize;
      if (this._instrument) this._instrument.chordSize = obj.chordSize;
      if (this._chordSizeSelect) this._chordSizeSelect.value = obj.chordSize;
    }
    this._computeWaveformPeaks();
    this._drawWaveformPreview();
  }

  setScale(rootMidi, scaleName) {
    this._scaleRootMidi = rootMidi;
    this._scaleName = scaleName;
    if (this._instrument) this._instrument.setScale(rootMidi, scaleName);
    this._seq?.setNoteOptions(scaleNoteOptions(rootMidi, scaleName, 48, 72));
  }
}

if (typeof document !== "undefined" && !document.querySelector("style[data-wam-granular]")) {
  const style = document.createElement("style");
  style.dataset.wamGranular = "";
  style.textContent = `
    wam-synth-granular-controls:not([data-live]) .wam-gran-live,
    wam-synth-granular-controls[data-live] .wam-gran-sample { display: none !important; }
    wam-synth-granular-controls[data-pattern-off] wam-step-seq,
    wam-synth-granular-controls[data-pattern-off] wam-piano-roll { opacity: .4; }
  `;
  document.head.appendChild(style);
}

customElements.define("wam-synth-granular-controls", WebAudioSynthGranularControls);
