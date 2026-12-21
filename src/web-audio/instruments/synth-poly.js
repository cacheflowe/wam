import WebAudioInstrumentBase from "../global/instrument-base.js";
import { applyADSR, applyFilterEnv, scheduleHoldEnvelope, releaseHeldEnvelope } from "../global/dsp/envelope.js";
import { createUnisonOscBank } from "../global/dsp/oscillator.js";
import { ParamTimeline, trackParam } from "../global/dsp/param-timeline.js";
import { makeSoftClipCurve } from "../global/dsp/distortion.js";
import { VoiceMod, centsFrom } from "../global/dsp/voice-mod.js";
import "../ui/step-seq.js";
import { scaleNoteOptions, scaleNotesInRange, buildChordFromScale } from "../global/scales.js";
import { WebAudioControlsBase, createSection, createCtrl, enumStack } from "../ui/controls-base.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/synth-poly.json" with { type: "json" };
import { presetMap } from "../global/presets.js";

/**
 * WebAudioSynthPoly — Flagship polyphonic subtractive synthesizer.
 *
 *   Osc A (stereo unison) ─┐
 *   Osc B (stereo unison) ─┤
 *   Sub (mono center)     ─┤→ voiceMixer → [drive] → filter (12dB / 24dB) → amp → out
 *   Noise                 ─┘                            ▲                    ▲
 *                                                 filter ADSR            amp ADSR
 *                                                 (+ key track)          (+ LFO)
 *
 * Includes per-voice stereo unison width, pitch transient envelope (for plucks,
 * brass, and rave stabs), selectable 12dB / 24dB cascaded filter slope, and
 * pre-filter soft-clip drive.
 */
export default class WebAudioSynthPoly extends WebAudioInstrumentBase {
  static LFO_SYNC = [
    { label: "Free", beats: 0 },
    { label: "1 bar", beats: 4 },
    { label: "1/2", beats: 2 },
    { label: "1/4", beats: 1 },
    { label: "1/8", beats: 0.5 },
    { label: "1/8T", beats: 1 / 3 },
    { label: "1/16", beats: 0.25 },
  ];

  static PARAMS = [
    // ---- Osc A ----
    { param: "oscAType", label: "A Wave", type: "enum", options: ["sawtooth", "square", "triangle", "sine"],
      group: "osc", role: "wave", priority: 1, rand: { weights: [4, 2, 2, 1] },
      tooltip: "Oscillator A waveform." },
    { param: "oscASemi", label: "A Semi", min: -24, max: 24, step: 1,
      group: "osc", role: "pitch", priority: 3, rand: false,
      tooltip: "Oscillator A pitch offset in semitones." },
    { param: "oscADetune", label: "A Fine", min: -50, max: 50, step: 1,
      group: "osc", role: "detune", priority: 3, rand: { min: -10, max: 10 },
      tooltip: "Oscillator A fine detune in cents." },
    { param: "oscALevel", label: "A Level", min: 0, max: 1, step: 0.01,
      group: "osc", role: "level", priority: 3, rand: { min: 0.4, max: 0.8 },
      tooltip: "Oscillator A mix level." },
    // ---- Osc B ----
    { param: "oscBType", label: "B Wave", type: "enum", options: ["sawtooth", "square", "triangle", "sine"],
      group: "osc", role: "wave", priority: 2, rand: { weights: [4, 2, 2, 1] },
      tooltip: "Oscillator B waveform." },
    { param: "oscBSemi", label: "B Semi", min: -24, max: 24, step: 1,
      group: "osc", role: "pitch", priority: 2, rand: false,
      tooltip: "Oscillator B pitch offset in semitones." },
    { param: "oscBDetune", label: "B Fine", min: -50, max: 50, step: 1,
      group: "osc", role: "detune", priority: 2, rand: { min: -25, max: 25 },
      tooltip: "Oscillator B fine detune in cents." },
    { param: "oscBLevel", label: "B Level", min: 0, max: 1, step: 0.01,
      group: "osc", role: "level", priority: 2, rand: { min: 0, max: 0.7 },
      tooltip: "Oscillator B mix level." },
    // ---- Mix & Unison ----
    { param: "subLevel", label: "Sub", min: 0, max: 1, step: 0.01,
      group: "osc", role: "level", priority: 2, rand: { min: 0, max: 0.5 },
      tooltip: "Sub oscillator (sine, one octave below, mono center) level." },
    { param: "noiseLevel", label: "Noise", min: 0, max: 1, step: 0.01,
      group: "osc", role: "noise", priority: 2, rand: { min: 0, max: 0.15, bias: 2 },
      tooltip: "White-noise level." },
    { param: "unisonVoices", label: "Unison", min: 1, max: 4, step: 1,
      group: "osc", role: "unison", priority: 3, rand: { min: 1, max: 3 },
      tooltip: "Unison voices per oscillator." },
    { param: "unisonDetune", label: "U.Spread", min: 0, max: 50, step: 1,
      group: "osc", role: "detune", priority: 2, rand: { min: 0, max: 25 },
      tooltip: "Unison detune spread in cents." },
    { param: "stereoWidth", label: "Width", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "osc", role: "detune", priority: 3, rand: { min: 0.25, max: 0.85 },
      tooltip: "Stereo pan spread across unison voices." },
    // ---- Filter & Drive ----
    { param: "filterType", label: "Filter Type", type: "enum", options: ["lowpass", "highpass", "bandpass", "notch"],
      group: "filter", role: "filterType", priority: 3, rand: { weights: [7, 1, 1, 0] },
      tooltip: "Filter mode." },
    { param: "filterSlope", label: "Slope", type: "enum", options: [12, 24], legacyDefault: 12,
      optionLabels: ["12dB", "24dB"],
      group: "filter", role: "filterType", priority: 3, rand: { weights: [2, 4] },
      tooltip: "12dB gentle 2-pole or 24dB cascaded 4-pole ladder slope." },
    { param: "filterFreq", label: "Cutoff", min: 20, max: 16000, step: 1, scale: "log",
      group: "filter", role: "cutoff", priority: 1, rand: { min: 300, max: 6000 },
      tooltip: "Filter base cutoff." },
    { param: "filterQ", label: "Res", min: 0.1, max: 20, step: 0.1,
      group: "filter", role: "resonance", priority: 1, rand: { min: 0.5, max: 10 },
      tooltip: "Filter resonance." },
    { param: "drive", label: "Drive", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "character", role: "drive", priority: 2, rand: { min: 0, max: 0.35, bias: 2 },
      tooltip: "Warm pre-filter saturation." },
    { param: "filterEnvAmt", label: "Env Amt", min: -6, max: 6, step: 0.1,
      group: "filter", role: "envAmt", priority: 1, rand: { min: -1.5, max: 4 },
      tooltip: "Filter envelope depth in octaves." },
    { param: "filterKeytrack", label: "Key Trk", min: 0, max: 1, step: 0.01,
      group: "filter", role: "keytrack", priority: 3, rand: { min: 0, max: 0.7 },
      tooltip: "Filter cutoff tracking of note pitch." },
    // ---- Filter envelope ----
    { param: "filterAttack", label: "F.Atk", min: 0.001, max: 8, step: 0.001,
      group: "filter-env", role: "filterAttack", priority: 2, rand: { min: 0.001, max: 0.4, bias: 2 },
      tooltip: "Filter envelope attack." },
    { param: "filterDecay", label: "F.Dec", min: 0.01, max: 4, step: 0.01,
      group: "filter-env", role: "filterDecay", priority: 1, rand: { min: 0.05, max: 1.2 },
      tooltip: "Filter envelope decay." },
    { param: "filterSustain", label: "F.Sus", min: 0, max: 1, step: 0.01,
      group: "filter-env", role: "filterSustain", priority: 2, rand: { min: 0, max: 0.8 },
      tooltip: "Filter envelope sustain." },
    { param: "filterRelease", label: "F.Rel", min: 0.01, max: 8, step: 0.01,
      group: "filter-env", role: "filterRelease", priority: 2, rand: { min: 0.05, max: 1.5 },
      tooltip: "Filter envelope release." },
    // ---- Amp & Pitch Envelope ----
    { param: "attack", label: "Attack", min: 0.001, max: 8, step: 0.001,
      group: "amp-env", role: "attack", priority: 1, rand: { min: 0.001, max: 0.5, bias: 2 },
      tooltip: "Amplitude attack." },
    { param: "decay", label: "Decay", min: 0.01, max: 4, step: 0.01,
      group: "amp-env", role: "decay", priority: 1, rand: { min: 0.05, max: 1.5 },
      tooltip: "Amplitude decay." },
    { param: "sustain", label: "Sustain", min: 0, max: 1, step: 0.01,
      group: "amp-env", role: "sustain", priority: 1, rand: { min: 0, max: 1 },
      tooltip: "Amplitude sustain." },
    { param: "release", label: "Release", min: 0.01, max: 8, step: 0.01,
      group: "amp-env", role: "release", priority: 1, rand: { min: 0.05, max: 1.5 },
      tooltip: "Amplitude release." },
    { param: "gate", label: "Gate", min: 0.1, max: 16, step: 0.05, scale: "log",
      group: "amp-env", role: "gate", priority: 2, rand: false,
      tooltip: "Sequenced note length, in steps." },
    { param: "glide", label: "Glide", min: 0, max: 2, step: 0.01, scale: "log",
      group: "pitch", role: "glide", priority: 2, rand: { min: 0, max: 0.1, bias: 2 },
      tooltip: "Portamento glide time." },
    { param: "pitchEnvAmt", label: "P.Env", min: -24, max: 24, step: 1, legacyDefault: 0,
      group: "pitch", role: "pitchAmt", priority: 2, rand: false,
      tooltip: "Pitch envelope offset in semitones for plucks, brass, and stabs." },
    { param: "pitchEnvDecay", label: "P.Dec", min: 0.005, max: 0.5, step: 0.005, legacyDefault: 0.04,
      group: "pitch", role: "pitchDecay", priority: 3, rand: { min: 0.015, max: 0.12 },
      tooltip: "Pitch envelope decay time in seconds." },
    // ---- LFO 1 ----
    { param: "lfo1Sync", label: "L1 Sync", type: "enum", options: [0, 4, 2, 1, 0.5, 1 / 3, 0.25],
      optionLabels: ["Free", "1 bar", "1/2", "1/4", "1/8", "1/8T", "1/16"],
      group: "mod", role: "lfoRate", priority: 3, rand: { weights: [3, 1, 1, 1, 1, 1, 1] },
      tooltip: "LFO 1 tempo sync (beats per cycle; Free = use Rate)." },
    { param: "lfo1Rate", label: "L1 Rate", min: 0.01, max: 20, step: 0.01,
      group: "mod", role: "lfoRate", priority: 2, rand: { min: 0.1, max: 8 },
      tooltip: "LFO 1 free rate (Hz). Used when Sync = Free." },
    { param: "lfo1Depth", label: "L1 Depth", min: 0, max: 1, step: 0.01,
      group: "mod", role: "lfoDepth", priority: 2, rand: { min: 0, max: 0.4, bias: 2 },
      tooltip: "LFO 1 depth (0 = off)." },
    { param: "lfo1Shape", label: "L1 Shape", type: "enum", options: ["sawtooth", "square", "triangle", "sine"],
      group: "mod", role: "lfoShape", priority: 3, rand: { weights: [1, 1, 2, 3] },
      tooltip: "LFO 1 waveform." },
    { param: "lfo1Dest", label: "L1 Dest", type: "enum", options: ["off", "filter", "pitch", "amp"],
      group: "mod", role: "lfoTarget", priority: 3, rand: { weights: [1, 4, 1, 1] },
      tooltip: "LFO 1 destination." },
    // ---- LFO 2 ----
    { param: "lfo2Sync", label: "L2 Sync", type: "enum", options: [0, 4, 2, 1, 0.5, 1 / 3, 0.25],
      optionLabels: ["Free", "1 bar", "1/2", "1/4", "1/8", "1/8T", "1/16"],
      group: "mod", role: "lfoRate", priority: 3, rand: { weights: [3, 1, 1, 1, 1, 1, 1] },
      tooltip: "LFO 2 tempo sync (beats per cycle; Free = use Rate)." },
    { param: "lfo2Rate", label: "L2 Rate", min: 0.01, max: 20, step: 0.01,
      group: "mod", role: "lfoRate", priority: 3, rand: { min: 0.1, max: 8 },
      tooltip: "LFO 2 free rate (Hz). Used when Sync = Free." },
    { param: "lfo2Depth", label: "L2 Depth", min: 0, max: 1, step: 0.01,
      group: "mod", role: "lfoDepth", priority: 3, rand: { min: 0, max: 0.4, bias: 2 },
      tooltip: "LFO 2 depth (0 = off)." },
    { param: "lfo2Shape", label: "L2 Shape", type: "enum", options: ["sawtooth", "square", "triangle", "sine"],
      group: "mod", role: "lfoShape", priority: 3, rand: { weights: [1, 1, 2, 3] },
      tooltip: "LFO 2 waveform." },
    { param: "lfo2Dest", label: "L2 Dest", type: "enum", options: ["off", "filter", "pitch", "amp"],
      group: "mod", role: "lfoTarget", priority: 3, rand: { weights: [2, 1, 2, 1] },
      tooltip: "LFO 2 destination." },
    // ---- Voice / sequencing (part-level: excluded from randomize) ----
    { param: "octaveOffset", label: "Octave", min: -2, max: 2, step: 1,
      group: "pitch", role: "octave", priority: 3, rand: false,
      tooltip: "Shift all notes by octaves." },
    { param: "octaveJumpProb", label: "Oct Jump", min: 0, max: 1, step: 0.01,
      group: "seq", role: "octaveJump", priority: 3, rand: false,
      tooltip: "Chance of an octave jump per note." },
    { param: "voiceLimit", label: "V.Limit", min: 0, max: 16, step: 1,
      group: "seq", role: "voices", priority: 3, rand: false,
      tooltip: "Max simultaneous voices (0 = unlimited)." },
  ];

  static constrain(v) {
    for (const n of [1, 2]) {
      if (v[`lfo${n}Dest`] === "pitch" && v[`lfo${n}Depth`] > 0.08) v[`lfo${n}Depth`] = 0.08;
      if (v[`lfo${n}Dest`] === "amp" && v[`lfo${n}Depth`] > 0.5) v[`lfo${n}Depth`] = 0.5;
    }
    if (v.filterType === "highpass" && v.filterFreq > 1500) v.filterFreq = 1500;
    if (v.filterType === "lowpass" && v.filterFreq < 400 && v.filterEnvAmt < 1) v.filterEnvAmt = 1;
    if (v.filterQ > 12 && v.filterEnvAmt > 3) v.filterEnvAmt = 3;
    if (v.oscALevel + v.oscBLevel + v.subLevel < 0.4) v.oscALevel = 0.6;
    if (v.unisonVoices <= 1) {
      v.unisonDetune = 0;
      v.stereoWidth = 0;
    }
    return v;
  }

  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  static TRIGGER_ARGS = { trigger: ["notes", "duration", "velocity", "time"] };
  static PATTERN_ROLE = "keys";
  static NOTE_RANGE = [36, 72];

  constructor(ctx, preset = "Default") {
    super(ctx, null);
    this._cutoffMod = new VoiceMod(ctx); // track LFOs on Cutoff (see _liveParam)
    // Glide pitch (first chord note) over time, so glide starts from where the
    // last chord's pitch actually is (it may still be mid-glide), not its target.
    this._pitch = new ParamTimeline(null, 0);
    this._activeVoices = [];
    this._heldVoices = new Map();
    this._bpm = 120;
    this._scaleName = "Minor";
    this._chordSize = 1;

    const len = Math.ceil(ctx.sampleRate);
    this._noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const nd = this._noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) nd[i] = Math.random() * 2 - 1;

    this.oscAType = "sawtooth"; this.oscASemi = 0; this.oscADetune = 0; this.oscALevel = 0.7;
    this.oscBType = "sawtooth"; this.oscBSemi = 0; this.oscBDetune = 8; this.oscBLevel = 0.5;
    this.subLevel = 0; this.noiseLevel = 0;
    this.unisonVoices = 1; this.unisonDetune = 0; this.stereoWidth = 0;
    this.filterType = "lowpass"; this.filterSlope = 12; this.filterFreq = 1400; this.filterQ = 3;
    this._drive = 0; this._driveCurve = makeSoftClipCurve(0);
    this.filterEnvAmt = 1.5; this.filterKeytrack = 0.3;
    this.filterAttack = 0.02; this.filterDecay = 0.3; this.filterSustain = 0.2; this.filterRelease = 0.4;
    this.attack = 0.01; this.decay = 0.3; this.sustain = 0.6; this.release = 0.4;
    this.glide = 0;
    this.pitchEnvAmt = 0; this.pitchEnvDecay = 0.04;
    this.lfo1Rate = 5; this.lfo1Sync = 0; this.lfo1Shape = "sine"; this.lfo1Depth = 0; this.lfo1Dest = "filter";
    this.lfo2Rate = 0.5; this.lfo2Sync = 0; this.lfo2Shape = "sine"; this.lfo2Depth = 0; this.lfo2Dest = "pitch";
    this.voiceLimit = 12;
    this.octaveOffset = 0;
    this.octaveJumpProb = 0;
    this.gate = 1;

    this.applyPreset(preset);
  }

  get drive() {
    return this._drive ?? 0;
  }
  set drive(v) {
    this._drive = v;
    this._driveCurve = makeSoftClipCurve(v);
  }

  get bpm() {
    return this._bpm;
  }
  set bpm(v) {
    this._bpm = v;
  }

  reset() {
    this._pitch.clear(0);
    this.noteOff(null);
  }

  /**
   * Mod input: Cutoff is set per note (knob and p-locks apply at note start);
   * a track LFO sweeps every sounding voice through the shared VoiceMod, in
   * cents from the knob, into each voice filter's detune.
   */
  _liveParam(param) {
    if (param !== "filterFreq") return null;
    return { target: this._cutoffMod.offset, map: (this._cutoffCents ??= centsFrom(() => this.filterFreq)) };
  }

  destroy() {
    super.destroy();
    this._cutoffMod?.destroy();
  }

  noteOn(midiNotes, velocity = 0.85, atTime = 0) {
    const ctx = this.ctx;
    const t = atTime > 0 ? atTime : ctx.currentTime;
    const raw = Array.isArray(midiNotes) ? midiNotes : [midiNotes];
    const shift = this.octaveOffset * 12;
    const peak = velocity / Math.sqrt(raw.length);
    const prevFreq = this._pitch.holdAt(t);

    this._steal(raw.length);
    for (const rawMidi of raw) {
      this.noteOff(rawMidi, t);
      const voice = this._spawnHeldVoice(rawMidi + shift, peak, t, prevFreq);
      this._heldVoices.set(rawMidi, voice);
    }
    const glideTo = 440 * Math.pow(2, ((raw[0] + shift) - 69) / 12);
    if (this.glide > 0 && prevFreq > 0) this._pitch.linearRampToValueAtTime(glideTo, t + this.glide);
    else this._pitch.setValueAtTime(glideTo, t);
    return this;
  }

  noteOff(midiNotes = null, atTime = 0) {
    if (!this._heldVoices.size) return this;
    const t = atTime > 0 ? atTime : this.ctx.currentTime;
    const keys = midiNotes == null
      ? [...this._heldVoices.keys()]
      : (Array.isArray(midiNotes) ? midiNotes : [midiNotes]);

    for (const k of keys) {
      const hv = this._heldVoices.get(k);
      if (!hv) continue;
      this._heldVoices.delete(k);
      const ampEnd = releaseHeldEnvelope(hv.ampParam, { at: t, release: this.release, to: 0 });
      let maxEnd = ampEnd;
      for (const flt of hv.filters) {
        const end = releaseHeldEnvelope(flt.param, { at: t, release: this.filterRelease, to: flt.base });
        if (end > maxEnd) maxEnd = end;
      }
      const stopAt = maxEnd + 0.05;
      for (const src of hv.sources) {
        try { src.stop(stopAt); } catch {}
      }
      const lastOsc = hv.sources[0];
      if (lastOsc) {
        lastOsc.onended = () => {
          for (const n of hv.nodes) {
            try { n.disconnect(); } catch {}
          }
        };
      }
    }
    return this;
  }

  _spawnHeldVoice(midi, peak, t, prevFreq) {
    const ctx = this.ctx;
    const noteFreq = 440 * Math.pow(2, (midi - 69) / 12);
    const uni = Math.max(1, Math.round(this.unisonVoices));
    const uniComp = 1 / Math.sqrt(uni);
    const width = uni > 1 ? (this.stereoWidth ?? 0) : 0;

    const voiceMixer = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const is24dB = Number(this.filterSlope) === 24;
    const filter2 = is24dB ? ctx.createBiquadFilter() : null;
    const amp = ctx.createGain();
    const ampParam = trackParam(amp.gain);
    const nodes = [voiceMixer, filter, amp];
    if (filter2) nodes.push(filter2);
    nodes.push(this._cutoffMod.attach(filter.detune, filter2?.detune));

    const aGain = ctx.createGain();
    aGain.gain.value = this.oscALevel * uniComp;
    aGain.connect(voiceMixer);
    nodes.push(aGain);
    const oscs = [
      ...createUnisonOscBank(ctx, {
        voices: uni, type: this.oscAType,
        detune: this.oscASemi * 100 + this.oscADetune,
        spread: this.unisonDetune, stereoSpread: width,
        freq: noteFreq, glideFrom: prevFreq, glideTime: this.glide,
        start: t, stop: Infinity, dest: aGain, nodes,
      }),
    ];

    const bGain = ctx.createGain();
    bGain.gain.value = this.oscBLevel * uniComp;
    bGain.connect(voiceMixer);
    nodes.push(bGain);
    oscs.push(
      ...createUnisonOscBank(ctx, {
        voices: uni, type: this.oscBType,
        detune: this.oscBSemi * 100 + this.oscBDetune,
        spread: this.unisonDetune, stereoSpread: width,
        freq: noteFreq, glideFrom: prevFreq, glideTime: this.glide,
        start: t, stop: Infinity, dest: bGain, nodes,
      }),
    );

    const sources = [...oscs];
    const pEnv = this.pitchEnvAmt ?? 0;
    if (pEnv !== 0) {
      const pDec = Math.max(0.005, this.pitchEnvDecay ?? 0.04);
      for (const osc of oscs) {
        const restDetune = osc.detune.value;
        osc.detune.setValueAtTime(restDetune + pEnv * 100, t);
        osc.detune.linearRampToValueAtTime(restDetune, t + pDec);
      }
    }

    if (this.subLevel > 0) {
      const subOsc = ctx.createOscillator();
      const subGain = ctx.createGain();
      subOsc.type = "sine";
      const isModernVoice = is24dB || width > 0 || (this._drive ?? 0) > 0.005 || pEnv !== 0;
      if (isModernVoice && this.glide > 0 && prevFreq > 0) {
        subOsc.frequency.setValueAtTime(prevFreq / 2, t);
        subOsc.frequency.linearRampToValueAtTime(noteFreq / 2, t + this.glide);
      } else {
        subOsc.frequency.value = noteFreq / 2;
      }
      subGain.gain.value = this.subLevel;
      subOsc.connect(subGain);
      subGain.connect(voiceMixer);
      subOsc.start(t);
      sources.push(subOsc);
      nodes.push(subOsc, subGain);
    }

    if (this.noiseLevel > 0) {
      const noise = ctx.createBufferSource();
      const noiseGain = ctx.createGain();
      noise.buffer = this._noiseBuffer;
      noise.loop = true;
      noiseGain.gain.value = this.noiseLevel;
      noise.connect(noiseGain);
      noiseGain.connect(voiceMixer);
      noise.start(t);
      sources.push(noise);
      nodes.push(noise, noiseGain);
    }

    const base = Math.max(20, Math.min(20000, this.filterFreq * Math.pow(2, (this.filterKeytrack * (midi - 60)) / 12)));
    const stageQ = is24dB ? Math.max(0.5, Math.sqrt(Math.max(0.25, this.filterQ)) * 1.15) : this.filterQ;
    const rawFilters = filter2 ? [filter, filter2] : [filter];
    const fltPeak = Math.max(20, Math.min(20000, base * Math.pow(2, this.filterEnvAmt)));
    const fltSus = base + (fltPeak - base) * this.filterSustain;
    const trackedFilters = [];
    for (const f of rawFilters) {
      f.type = this.filterType;
      f.Q.value = stageQ;
      const param = trackParam(f.frequency);
      scheduleHoldEnvelope(param, {
        start: t, from: base, peak: fltPeak, sustain: fltSus,
        attack: Math.max(0.001, this.filterAttack), decay: this.filterDecay,
      });
      trackedFilters.push({ param, base });
    }

    scheduleHoldEnvelope(ampParam, {
      start: t, peak, sustain: peak * this.sustain,
      attack: this.attack, decay: this.decay,
    });

    if ((this._drive ?? 0) > 0.005) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = this._driveCurve;
      if (this._drive > 0.2) shaper.oversample = "2x";
      voiceMixer.connect(shaper);
      shaper.connect(filter);
      nodes.push(shaper);
    } else {
      voiceMixer.connect(filter);
    }

    if (filter2) {
      filter.connect(filter2);
      filter2.connect(amp);
    } else {
      filter.connect(amp);
    }
    amp.connect(this._out);

    for (const n of [1, 2]) {
      const depth = this[`lfo${n}Depth`];
      const dest = this[`lfo${n}Dest`];
      if (depth <= 0 || dest === "off") continue;
      const sync = this[`lfo${n}Sync`];
      const freq = sync > 0 ? this._bpm / 60 / sync : this[`lfo${n}Rate`];
      const lfoOsc = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfoOsc.type = this[`lfo${n}Shape`];
      lfoOsc.frequency.value = freq;
      lfoOsc.connect(lfoGain);
      if (dest === "pitch") {
        lfoGain.gain.value = depth * 1200;
        for (const o of oscs) lfoGain.connect(o.detune);
      } else if (dest === "amp") {
        lfoGain.gain.value = depth * 0.5;
        lfoGain.connect(amp.gain);
      } else {
        lfoGain.gain.value = depth * 2400;
        for (const f of rawFilters) lfoGain.connect(f.detune);
      }
      lfoOsc.start(t);
      sources.push(lfoOsc);
      nodes.push(lfoOsc, lfoGain);
    }

    return { ampParam, filters: trackedFilters, sources, nodes };
  }

  trigger(midiNotes, durationSec, velocity = 1, atTime = 0) {
    const ctx = this.ctx;
    const t = atTime > 0 ? atTime : ctx.currentTime;
    const shift = this.octaveOffset * 12 + (Math.random() < this.octaveJumpProb ? 12 : 0);
    const notes = (Array.isArray(midiNotes) ? midiNotes : [midiNotes]).map((n) => n + shift);
    const peak = velocity / Math.sqrt(notes.length);
    const prevFreq = this._pitch.holdAt(t);

    this._steal(notes.length);
    for (const midi of notes) this._voice(midi, durationSec, peak, t, prevFreq);
    const glideTo = 440 * Math.pow(2, (notes[0] - 69) / 12);
    if (this.glide > 0 && prevFreq > 0) this._pitch.linearRampToValueAtTime(glideTo, t + this.glide);
    else this._pitch.setValueAtTime(glideTo, t);
  }

  _steal(newCount) {
    if (this.voiceLimit <= 0) return;
    const now = this.ctx.currentTime;
    this._activeVoices = this._activeVoices.filter((v) => v.stopTime > now);
    while (this._activeVoices.length + newCount > this.voiceLimit) {
      const stolen = this._activeVoices.shift();
      if (!stolen) break;
      stolen.amp.gain.cancelScheduledValues(now);
      stolen.amp.gain.setValueAtTime(stolen.amp.gain.value, now);
      stolen.amp.gain.linearRampToValueAtTime(0, now + 0.05);
    }
  }

  _voice(midi, durationSec, peak, t, prevFreq) {
    const ctx = this.ctx;
    const noteFreq = 440 * Math.pow(2, (midi - 69) / 12);
    const stopTime = t + durationSec + Math.max(this.release, this.filterRelease) + 0.1;
    const uni = Math.max(1, Math.round(this.unisonVoices));
    const uniComp = 1 / Math.sqrt(uni);
    const width = uni > 1 ? (this.stereoWidth ?? 0) : 0;

    const voiceMixer = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const is24dB = Number(this.filterSlope) === 24;
    const filter2 = is24dB ? ctx.createBiquadFilter() : null;
    const amp = ctx.createGain();
    const nodes = [voiceMixer, filter, amp];
    if (filter2) nodes.push(filter2);
    nodes.push(this._cutoffMod.attach(filter.detune, filter2?.detune));
    const oscs = [];

    // ---- Oscillator A ----
    const aGain = ctx.createGain();
    aGain.gain.value = this.oscALevel * uniComp;
    aGain.connect(voiceMixer);
    nodes.push(aGain);
    oscs.push(
      ...createUnisonOscBank(ctx, {
        voices: uni, type: this.oscAType,
        detune: this.oscASemi * 100 + this.oscADetune,
        spread: this.unisonDetune, stereoSpread: width,
        freq: noteFreq, glideFrom: prevFreq, glideTime: this.glide,
        start: t, stop: stopTime, dest: aGain, nodes,
      }),
    );

    // ---- Oscillator B ----
    const bGain = ctx.createGain();
    bGain.gain.value = this.oscBLevel * uniComp;
    bGain.connect(voiceMixer);
    nodes.push(bGain);
    oscs.push(
      ...createUnisonOscBank(ctx, {
        voices: uni, type: this.oscBType,
        detune: this.oscBSemi * 100 + this.oscBDetune,
        spread: this.unisonDetune, stereoSpread: width,
        freq: noteFreq, glideFrom: prevFreq, glideTime: this.glide,
        start: t, stop: stopTime, dest: bGain, nodes,
      }),
    );

    // ---- Pitch Transient Envelope (plucks / brass / stabs) ----
    const pEnv = this.pitchEnvAmt ?? 0;
    if (pEnv !== 0) {
      const pDec = Math.max(0.005, this.pitchEnvDecay ?? 0.04);
      for (const osc of oscs) {
        const restDetune = osc.detune.value;
        osc.detune.setValueAtTime(restDetune + pEnv * 100, t);
        osc.detune.linearRampToValueAtTime(restDetune, t + pDec);
      }
    }

    // ---- Sub oscillator (sine, one octave below, mono center) ----
    if (this.subLevel > 0) {
      const subOsc = ctx.createOscillator();
      const subGain = ctx.createGain();
      subOsc.type = "sine";
      const isModernVoice = is24dB || width > 0 || (this._drive ?? 0) > 0.005 || pEnv !== 0;
      if (isModernVoice && this.glide > 0 && prevFreq > 0) {
        subOsc.frequency.setValueAtTime(prevFreq / 2, t);
        subOsc.frequency.linearRampToValueAtTime(noteFreq / 2, t + this.glide);
      } else {
        subOsc.frequency.value = noteFreq / 2;
      }
      subGain.gain.value = this.subLevel;
      subOsc.connect(subGain);
      subGain.connect(voiceMixer);
      subOsc.start(t);
      subOsc.stop(stopTime);
      nodes.push(subOsc, subGain);
    }

    // ---- Noise ----
    if (this.noiseLevel > 0) {
      const noise = ctx.createBufferSource();
      const noiseGain = ctx.createGain();
      noise.buffer = this._noiseBuffer;
      noise.loop = true;
      noiseGain.gain.value = this.noiseLevel;
      noise.connect(noiseGain);
      noiseGain.connect(voiceMixer);
      noise.start(t);
      noise.stop(stopTime);
      nodes.push(noise, noiseGain);
    }

    // ---- Filter (12dB or cascaded 24dB) with key tracking + envelope ----
    const base = Math.max(20, Math.min(20000, this.filterFreq * Math.pow(2, (this.filterKeytrack * (midi - 60)) / 12)));
    const stageQ = is24dB ? Math.max(0.5, Math.sqrt(Math.max(0.25, this.filterQ)) * 1.15) : this.filterQ;
    const filters = filter2 ? [filter, filter2] : [filter];
    for (const f of filters) {
      f.type = this.filterType;
      f.Q.value = stageQ;
      applyFilterEnv(f.frequency, {
        base, envAmtOctaves: this.filterEnvAmt, sustain: this.filterSustain,
        attack: this.filterAttack, decay: this.filterDecay, release: this.filterRelease,
        start: t, releaseAt: t + durationSec,
      });
    }

    // ---- Amp envelope ----
    applyADSR(amp.gain, {
      start: t, peak,
      attack: this.attack, decay: this.decay, sustain: this.sustain, release: this.release,
      releaseAt: t + durationSec,
    });

    // ---- Pre-filter saturation drive (only inserted when drive > 0) ----
    if ((this._drive ?? 0) > 0.005) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = this._driveCurve;
      if (this._drive > 0.2) shaper.oversample = "2x";
      voiceMixer.connect(shaper);
      shaper.connect(filter);
      nodes.push(shaper);
    } else {
      voiceMixer.connect(filter);
    }

    if (filter2) {
      filter.connect(filter2);
      filter2.connect(amp);
    } else {
      filter.connect(amp);
    }
    amp.connect(this._out);

    // ---- LFOs ----
    this._applyLFO(1, { filters, amp, oscs, start: t, stop: stopTime }, nodes);
    this._applyLFO(2, { filters, amp, oscs, start: t, stop: stopTime }, nodes);

    if (this.voiceLimit > 0) this._activeVoices.push({ amp, stopTime });

    oscs[oscs.length - 1].onended = () => {
      for (const n of nodes) n.disconnect();
    };
  }

  _applyLFO(n, { filters, amp, oscs, start, stop }, nodes) {
    const depth = this[`lfo${n}Depth`];
    const dest = this[`lfo${n}Dest`];
    if (depth <= 0 || dest === "off") return;

    const sync = this[`lfo${n}Sync`];
    const freq = sync > 0 ? this._bpm / 60 / sync : this[`lfo${n}Rate`];

    const lfoOsc = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfoOsc.type = this[`lfo${n}Shape`];
    lfoOsc.frequency.value = freq;
    lfoOsc.connect(lfoGain);

    if (dest === "pitch") {
      lfoGain.gain.value = depth * 1200;
      for (const o of oscs) lfoGain.connect(o.detune);
    } else if (dest === "amp") {
      lfoGain.gain.value = depth * 0.5;
      lfoGain.connect(amp.gain);
    } else {
      lfoGain.gain.value = depth * 2400;
      for (const f of filters) lfoGain.connect(f.detune);
    }

    lfoOsc.start(start);
    lfoOsc.stop(stop);
    nodes.push(lfoOsc, lfoGain);
  }

  triggerSequenceStep(index, s, subTime, subStepDur) {
    const chordSize = this._chordSize ?? 1;
    const chord = chordSize === 1 ? s.note : buildChordFromScale(s.note, this._scaleName, chordSize);
    this._triggerRatcheted(s, subTime, subStepDur, (t, dur) => this.trigger(chord, dur, 0.8, t));
  }
}

// ---- Controls companion component ----

export class WebAudioSynthPolyControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioSynthPoly.PARAMS);

  static DEFAULT_PATTERN() {
    const active = new Set([0, 4, 8, 12]);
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
    this._rootMidi = 41;
    this._scaleName = "Minor";
    this._chordSize = 1;
  }

  _defaultColor() {
    return "#7cf";
  }
  _defaultTitle() {
    return "Poly Synth";
  }
  _fxTitle() {
    return "Poly FX";
  }

  _triggerJam(time, stepDurationSec) {
    const notes = scaleNotesInRange(this._rootMidi, this._scaleName, 36, 84);
    if (notes.length) {
      const note = notes[Math.floor(Math.random() * notes.length)];
      const chord = this._chordSize === 1 ? note : buildChordFromScale(note, this._scaleName, this._chordSize);
      this._instrument.trigger(chord, stepDurationSec, 0.8, time);
    }
  }

  set bpm(v) {
    super.bpm = v;
    if (this._instrument) this._instrument.bpm = v;
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    // ---- Osc A ----
    const { el: aEl, controls: aCtrl } = createSection("Osc A");
    aCtrl.appendChild(mkSlider("oscAType", { label: "Wave" }));
    aCtrl.appendChild(mkSlider("oscASemi", { label: "Semi" }));
    aCtrl.appendChild(mkSlider("oscADetune", { label: "Fine" }));
    aCtrl.appendChild(mkSlider("oscALevel", { label: "Level" }));
    controls.appendChild(aEl);

    // ---- Osc B ----
    const { el: bEl, controls: bCtrl } = createSection("Osc B");
    bCtrl.appendChild(mkSlider("oscBType", { label: "Wave" }));
    bCtrl.appendChild(mkSlider("oscBSemi", { label: "Semi" }));
    bCtrl.appendChild(mkSlider("oscBDetune", { label: "Fine" }));
    bCtrl.appendChild(mkSlider("oscBLevel", { label: "Level" }));
    controls.appendChild(bEl);

    // ---- Mix & Unison ----
    const { el: mixEl, controls: mixCtrl } = createSection("Mix & Stereo");
    mixCtrl.appendChild(mkSlider("subLevel"));
    mixCtrl.appendChild(mkSlider("noiseLevel"));
    mixCtrl.appendChild(mkSlider("unisonVoices"));
    mixCtrl.appendChild(mkSlider("unisonDetune", { label: "Spread" }));
    mixCtrl.appendChild(mkSlider("stereoWidth", { label: "Width" }));
    controls.appendChild(mixEl);

    // ---- Filter ----
    const { el: fEl, controls: fCtrl } = createSection("Filter & Drive");
    fCtrl.appendChild(enumStack(mkSlider("filterType", { label: "Type" }), mkSlider("filterSlope", { label: "Slope" })));
    fCtrl.appendChild(mkSlider("filterFreq"));
    fCtrl.appendChild(mkSlider("filterQ"));
    fCtrl.appendChild(mkSlider("drive"));
    fCtrl.appendChild(mkSlider("filterEnvAmt"));
    fCtrl.appendChild(mkSlider("filterKeytrack"));
    controls.appendChild(fEl);

    // ---- Filter Envelope ----
    const { el: feEl, controls: feCtrl } = createSection("Filter Env");
    feCtrl.appendChild(mkSlider("filterAttack"));
    feCtrl.appendChild(mkSlider("filterDecay"));
    feCtrl.appendChild(mkSlider("filterSustain"));
    feCtrl.appendChild(mkSlider("filterRelease"));
    controls.appendChild(feEl);

    // ---- Amp & Pitch Envelope ----
    const { el: envEl, controls: envCtrl } = createSection("Amp & Pitch");
    envCtrl.appendChild(mkSlider("attack"));
    envCtrl.appendChild(mkSlider("decay"));
    envCtrl.appendChild(mkSlider("sustain"));
    envCtrl.appendChild(mkSlider("release"));
    envCtrl.appendChild(mkSlider("gate"));
    envCtrl.appendChild(mkSlider("glide"));
    envCtrl.appendChild(mkSlider("pitchEnvAmt"));
    envCtrl.appendChild(mkSlider("pitchEnvDecay"));
    controls.appendChild(envEl);

    // ---- LFO 1 & 2 ----
    for (const n of [1, 2]) {
      const { el, controls: lc } = createSection(`LFO ${n}`);
      lc.appendChild(
        enumStack(
          mkSlider(`lfo${n}Sync`, { label: "Sync" }),
          mkSlider(`lfo${n}Shape`, { label: "Shape" }),
          mkSlider(`lfo${n}Dest`, { label: "Dest" }),
        ),
      );
      lc.appendChild(mkSlider(`lfo${n}Rate`, { label: "Rate" }));
      lc.appendChild(mkSlider(`lfo${n}Depth`, { label: "Depth" }));
      controls.appendChild(el);
    }

    // ---- Voice ----
    const { el: vEl, controls: vCtrl } = createSection("Voice");
    vCtrl.appendChild(mkSlider("octaveOffset"));
    vCtrl.appendChild(mkSlider("octaveJumpProb", { label: "Jump" }));
    vCtrl.appendChild(mkSlider("voiceLimit"));
    controls.appendChild(vEl);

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
    this._instrument.chordSize = this._chordSize;
    this._instrument.setScale(this._rootMidi, this._scaleName);

    this._createSequencer(expanded, color);
  }

  _seqInitOptions(color) {
    return {
      steps: WebAudioSynthPolyControls.DEFAULT_PATTERN(),
      noteOptions: scaleNoteOptions(this._rootMidi, this._scaleName, 24, 84),
      probability: true,
      ratchet: true,
      conditions: true,
      color,
    };
  }

  setScale(rootMidi, scaleName) {
    this._rootMidi = rootMidi;
    this._scaleName = scaleName;
    this._instrument.setScale(rootMidi, scaleName);
    this._seq?.setNoteOptions(scaleNoteOptions(rootMidi, scaleName, 24, 84));
  }

  _extendJSON(obj) {
    obj.chordSize = this._chordSize;
  }

  _restoreExtra(obj) {
    if (obj.chordSize != null) {
      this._chordSize = obj.chordSize;
      this._instrument.chordSize = obj.chordSize;
      if (this._chordSizeSelect) this._chordSizeSelect.value = obj.chordSize;
    }
  }
}

customElements.define("wam-synth-poly-controls", WebAudioSynthPolyControls);
