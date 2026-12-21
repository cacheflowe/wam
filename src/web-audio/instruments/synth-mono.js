import WebAudioInstrumentBase from "../global/instrument-base.js";
import "../ui/step-seq.js";
import { scaleNoteOptions, scaleNotesInRange } from "../global/scales.js";
import { WebAudioControlsBase, createSection, enumStack } from "../ui/controls-base.js";
import { applyADSR, applyFilterEnv, scheduleHoldEnvelope, releaseHeldEnvelope } from "../global/dsp/envelope.js";
import { createUnisonOscBank } from "../global/dsp/oscillator.js";
import { ParamTimeline, trackParam } from "../global/dsp/param-timeline.js";
import { makeSoftClipCurve } from "../global/dsp/distortion.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/synth-mono.json" with { type: "json" };
import { presetMap } from "../global/presets.js";
import { disconnectOnEnded } from "../global/dsp/voice-cleanup.js";
import { VoiceMod, centsFrom } from "../global/dsp/voice-mod.js";

export default class WebAudioSynthMono extends WebAudioInstrumentBase {
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  static TRIGGER_ARGS = { trigger: ["notes", "duration", "velocity", "time"] };
  static PATTERN_ROLE = "lead";
  static NOTE_RANGE = [24, 72];

  static PARAMS = [
    // ---- Tone ----
    { param: "oscType", label: "Shape", type: "enum", options: ["sawtooth", "square", "triangle", "sine"],
      group: "osc", role: "wave", priority: 1, rand: { weights: [4, 3, 2, 1] },
      tooltip: "Oscillator waveform." },
    { param: "detune", label: "Detune", min: -50, max: 50, step: 1,
      group: "pitch", role: "pitch", priority: 3, rand: false,
      tooltip: "Global pitch offset in cents." },
    { param: "unisonVoices", label: "Voices", min: 1, max: 8, step: 1,
      group: "osc", role: "unison", priority: 3, rand: { min: 1, max: 4 },
      tooltip: "Unison voice count (1 = off)." },
    { param: "unisonDetune", label: "Spread", min: 0, max: 100, step: 1,
      group: "osc", role: "detune", priority: 2, rand: { min: 0, max: 30 },
      tooltip: "Unison detune spread in cents across all voices." },
    { param: "stereoWidth", label: "Width", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "osc", role: "detune", priority: 3, rand: { min: 0, max: 0.7 },
      tooltip: "Stereo pan spread across unison voices." },
    { param: "subGain", label: "Sub", min: 0, max: 1, step: 0.01,
      group: "osc", role: "level", priority: 2, rand: { min: 0, max: 0.5 },
      tooltip: "Sub-octave oscillator level (mono center)." },
    { param: "portamento", label: "Glide", min: 0, max: 2, step: 0.01, scale: "log",
      group: "pitch", role: "glide", priority: 2, rand: { min: 0, max: 0.15, bias: 2 },
      tooltip: "Portamento glide time in seconds." },
    // ---- Envelope ----
    { param: "attack", label: "Attack", min: 0.001, max: 4, step: 0.001,
      group: "amp-env", role: "attack", priority: 1, rand: { min: 0.001, max: 0.4, bias: 2 },
      tooltip: "Amplitude envelope attack time." },
    { param: "decay", label: "Decay", min: 0.01, max: 4, step: 0.01,
      group: "amp-env", role: "decay", priority: 1, rand: { min: 0.05, max: 1.2, bias: 1.5 },
      tooltip: "Amplitude envelope decay time." },
    { param: "sustain", label: "Sustain", min: 0, max: 1, step: 0.01,
      group: "amp-env", role: "sustain", priority: 1, rand: { min: 0.1, max: 0.9 },
      tooltip: "Amplitude sustain level during held notes." },
    { param: "release", label: "Release", min: 0.01, max: 5, step: 0.01,
      group: "amp-env", role: "release", priority: 2, rand: { min: 0.05, max: 1.5, bias: 1.5 },
      tooltip: "Amplitude release time." },
    { param: "gate", label: "Gate", min: 0.1, max: 16, step: 0.05, scale: "log",
      group: "seq", role: "gate", priority: 2, rand: false,
      tooltip: "Sequenced note length, in steps." },
    // ---- Filter & Drive ----
    { param: "filterType", label: "Type", type: "enum", options: ["lowpass", "highpass", "bandpass", "notch"],
      group: "filter", role: "filterType", priority: 2, rand: { weights: [8, 1, 2, 0] },
      tooltip: "Filter mode." },
    { param: "filterFreq", label: "Cutoff", min: 20, max: 12000, step: 1, scale: "log",
      group: "filter", role: "cutoff", priority: 1, rand: { min: 150, max: 5000 },
      tooltip: "Filter base cutoff frequency." },
    { param: "filterQ", label: "Res", min: 0.5, max: 20, step: 0.1,
      group: "filter", role: "resonance", priority: 1, rand: { min: 0.7, max: 12 },
      tooltip: "Filter resonance." },
    { param: "drive", label: "Drive", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "character", role: "drive", priority: 2, rand: { min: 0, max: 0.4, bias: 1.8 },
      tooltip: "Post-filter saturation for analog bite and weight." },
    { param: "filterEnvAmt", label: "Env Amt", min: -6, max: 6, step: 0.1,
      group: "filter", role: "envAmt", priority: 1, rand: { min: -1, max: 4 },
      tooltip: "Filter envelope depth in octaves. Negative = downward sweep." },
    // ---- Filter envelope ----
    { param: "filterAttack", label: "F.Atk", min: 0.001, max: 4, step: 0.001,
      group: "filter-env", role: "filterAttack", priority: 2, rand: { min: 0.001, max: 0.3, bias: 2 },
      tooltip: "Filter envelope attack time." },
    { param: "filterDecay", label: "F.Dec", min: 0.01, max: 4, step: 0.01,
      group: "filter-env", role: "filterDecay", priority: 1, rand: { min: 0.05, max: 1.2, bias: 1.5 },
      tooltip: "Filter envelope decay time." },
    { param: "filterSustain", label: "F.Sus", min: 0, max: 1, step: 0.01,
      group: "filter-env", role: "filterSustain", priority: 2, rand: { min: 0, max: 0.6 },
      tooltip: "Filter sustain level (0 = full decay, 1 = stay at peak)." },
    { param: "filterRelease", label: "F.Rel", min: 0.01, max: 5, step: 0.01,
      group: "filter-env", role: "filterRelease", priority: 3, rand: { min: 0.05, max: 1.5, bias: 1.5 },
      tooltip: "Filter envelope release time." },
    // ---- LFO ----
    { param: "lfoRate", label: "LFO Rate", min: 0.01, max: 20, step: 0.01,
      group: "mod", role: "lfoRate", priority: 2, rand: { min: 0.1, max: 8, bias: 1.5 },
      tooltip: "LFO speed in Hz." },
    { param: "lfoDepth", label: "LFO Depth", min: 0, max: 1, step: 0.01,
      group: "mod", role: "lfoDepth", priority: 2, rand: { min: 0, max: 0.3, bias: 1.5 },
      tooltip: "LFO modulation depth (0 = off)." },
    { param: "lfoShape", label: "Shape", type: "enum", options: ["sine", "triangle", "square", "sawtooth"],
      group: "mod", role: "lfoShape", priority: 3, rand: { weights: [3, 2, 1, 1] },
      tooltip: "LFO waveform." },
    { param: "lfoDest", label: "Dest", type: "enum", options: ["filter", "pitch", "amp"],
      group: "mod", role: "lfoTarget", priority: 3, rand: { weights: [3, 1, 1] },
      tooltip: "What the LFO modulates." },
    // ---- Pitch / sequencing (part-level: excluded from randomize) ----
    { param: "octaveOffset", label: "Octave", min: -2, max: 2, step: 1,
      group: "pitch", role: "octave", priority: 3, rand: false,
      tooltip: "Shift all notes up or down by octaves." },
    { param: "octaveJumpProb", label: "Oct Jump", min: 0, max: 1, step: 0.01,
      group: "seq", role: "octaveJump", priority: 3, rand: false,
      tooltip: "Probability of randomly jumping an octave on each note." },
  ];

  static constrain(v) {
    if (v.lfoDest === "pitch" && v.lfoDepth > 0.05) v.lfoDepth = 0.05;
    if (v.filterType === "highpass" && v.filterFreq > 1500) v.filterFreq = 1500;
    if (v.filterType === "bandpass" && v.filterQ > 6) v.filterQ = 6;
    if (v.filterType === "lowpass" && v.filterFreq < 300 && v.filterEnvAmt < 1) v.filterEnvAmt = 1;
    if (v.unisonVoices <= 1) {
      v.unisonDetune = 0;
      v.stereoWidth = 0;
    }
    return v;
  }

  constructor(ctx, preset = "Default") {
    super(ctx, null);
    this._cutoffMod = new VoiceMod(ctx); // track LFOs on Cutoff (see _liveParam)
    // Glide pitch over time, so portamento starts from where the last note's
    // pitch actually is (it may still be mid-glide), not from its target.
    this._pitch = new ParamTimeline(null, 0);
    this._heldVoice = null;
    this.oscType = "sawtooth";
    this.attack = 0.02;
    this.decay = 0.2;
    this.sustain = 0.5;
    this.release = 0.4;
    this.filterType = "lowpass";
    this.filterFreq = 600;
    this.filterQ = 4;
    this._drive = 0;
    this._driveCurve = makeSoftClipCurve(0);
    this.filterEnvAmt = 2;
    this.filterAttack = 0.02;
    this.filterDecay = 0.2;
    this.filterSustain = 0;
    this.filterRelease = 0.4;
    this.detune = 0;
    this.unisonVoices = 1;
    this.unisonDetune = 0;
    this.stereoWidth = 0;
    this.subGain = 0;
    this.portamento = 0;
    this.lfoRate = 2;
    this.lfoDepth = 0;
    this.lfoShape = "sine";
    this.lfoDest = "filter";
    this.octaveOffset = 0;
    this.octaveJumpProb = 0;
    this.gate = 1;
    this.applyPreset(preset);
  }

  reset() {
    this._pitch.clear(0);
    this.noteOff(null);
  }

  get drive() {
    return this._drive ?? 0;
  }
  set drive(v) {
    this._drive = v;
    this._driveCurve = makeSoftClipCurve(v);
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

  trigger(midiNote, durationSec, velocity = 1, atTime = 0) {
    const ctx = this.ctx;
    const t = atTime > 0 ? atTime : ctx.currentTime;
    const shifted = midiNote + this.octaveOffset * 12 + (Math.random() < this.octaveJumpProb ? 12 : 0);
    const freq = 440 * Math.pow(2, (shifted - 69) / 12);
    const prevFreq = this._pitch.holdAt(t);
    const voices = Math.max(1, Math.round(this.unisonVoices));
    const stopTime = t + durationSec + Math.max(this.release, this.filterRelease) + 0.1;

    const mixer = ctx.createGain();
    mixer.gain.value = 1 / Math.sqrt(voices);
    const filter = ctx.createBiquadFilter();
    const amp = ctx.createGain();

    const allOscs = createUnisonOscBank(ctx, {
      voices,
      type: this.oscType,
      detune: this.detune,
      spread: this.unisonDetune,
      stereoSpread: voices > 1 ? (this.stereoWidth ?? 0) : 0,
      freq,
      glideFrom: prevFreq,
      glideTime: this.portamento,
      glideCurve: "linear",
      start: t,
      stop: stopTime,
      dest: mixer,
    });
    if (this.portamento > 0 && prevFreq > 0) this._pitch.linearRampToValueAtTime(freq, t + this.portamento);
    else this._pitch.setValueAtTime(freq, t);

    // Sub oscillator — sine one octave below
    if (this.subGain > 0) {
      const subOsc = ctx.createOscillator();
      const subGainNode = ctx.createGain();
      subOsc.type = "sine";
      const isModernMono = (this.stereoWidth ?? 0) > 0 || (this._drive ?? 0) > 0.005;
      if (isModernMono && this.portamento > 0 && prevFreq > 0) {
        subOsc.frequency.setValueAtTime(prevFreq / 2, t);
        subOsc.frequency.linearRampToValueAtTime(freq / 2, t + this.portamento);
      } else {
        subOsc.frequency.value = freq / 2;
      }
      subGainNode.gain.value = this.subGain;
      subOsc.connect(subGainNode);
      subGainNode.connect(amp);
      subOsc.start(t);
      subOsc.stop(stopTime);
    }

    filter.type = this.filterType;
    filter.Q.value = this.filterQ;

    applyADSR(amp.gain, {
      start: t,
      peak: velocity,
      attack: this.attack,
      decay: this.decay,
      sustain: this.sustain,
      release: this.release,
      releaseAt: t + durationSec,
    });

    mixer.connect(filter);
    let postFilter = filter;
    if ((this._drive ?? 0) > 0.005) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = this._driveCurve;
      if (this._drive > 0.2) shaper.oversample = "2x";
      filter.connect(shaper);
      postFilter = shaper;
    }
    postFilter.connect(amp);
    amp.connect(this._out);

    const lfoTargetsFilter = this.lfoDepth > 0 && this.lfoDest === "filter";

    applyFilterEnv(filter.frequency, {
      base: this.filterFreq,
      envAmtOctaves: this.filterEnvAmt,
      sustain: this.filterSustain,
      attack: this.filterAttack,
      decay: this.filterDecay,
      release: this.filterRelease,
      start: t,
      releaseAt: t + durationSec,
    });

    if (lfoTargetsFilter) {
      const lfoOsc = ctx.createOscillator();
      const lfoGainNode = ctx.createGain();
      lfoOsc.type = this.lfoShape;
      lfoOsc.frequency.value = this.lfoRate;
      lfoGainNode.gain.value = this.lfoDepth * 2400;
      lfoOsc.connect(lfoGainNode);
      const smoother = ctx.createBiquadFilter();
      smoother.type = "lowpass";
      smoother.frequency.value = 300;
      smoother.Q.value = 0.5;
      lfoGainNode.connect(smoother);
      smoother.connect(filter.detune);
      lfoOsc.start(t);
      lfoOsc.stop(stopTime);
    }

    if (this.lfoDepth > 0 && !lfoTargetsFilter) {
      const lfoOsc = ctx.createOscillator();
      const lfoGainNode = ctx.createGain();
      lfoOsc.type = this.lfoShape;
      lfoOsc.frequency.value = this.lfoRate;
      lfoOsc.connect(lfoGainNode);

      if (this.lfoDest === "pitch") {
        lfoGainNode.gain.value = this.lfoDepth * 1200;
        for (const osc of allOscs) lfoGainNode.connect(osc.detune);
      } else {
        const tremoloNode = ctx.createGain();
        tremoloNode.gain.value = 1.0 - this.lfoDepth * 0.5;
        postFilter.disconnect(amp);
        postFilter.connect(tremoloNode);
        tremoloNode.connect(amp);
        lfoGainNode.gain.value = Math.min(this.lfoDepth * 0.5, 1.0 - this.lfoDepth * 0.5);
        lfoGainNode.connect(tremoloNode.gain);
      }
      lfoOsc.start(t);
      lfoOsc.stop(stopTime);
    }

    // Unhook the finished voice so Chrome stops processing its filter / shaper / amp.
    disconnectOnEnded(allOscs[0], amp, this._cutoffMod.attach(filter.detune));

    return this;
  }

  triggerSequenceStep(index, s, subTime, subStepDur) {
    this._triggerRatcheted(s, subTime, subStepDur, (t, dur) => this.trigger(s.note, dur, 0.8, t));
  }

  noteOn(midiNote, velocity = 0.85, atTime = 0) {
    const ctx = this.ctx;
    const t = atTime > 0 ? atTime : ctx.currentTime;
    const raw = Array.isArray(midiNote) ? midiNote[0] : midiNote;
    if (this._heldVoice) this._releaseHeldVoice(t, 0.008);

    const shifted = raw + this.octaveOffset * 12;
    const freq = 440 * Math.pow(2, (shifted - 69) / 12);
    const prevFreq = this._pitch.holdAt(t);
    const voices = Math.max(1, Math.round(this.unisonVoices));

    const mixer = ctx.createGain();
    mixer.gain.value = 1 / Math.sqrt(voices);
    const filter = ctx.createBiquadFilter();
    const amp = ctx.createGain();
    const ampParam = trackParam(amp.gain);
    const filterParam = trackParam(filter.frequency);
    const nodes = [mixer, filter, amp, this._cutoffMod.attach(filter.detune)];

    const allOscs = createUnisonOscBank(ctx, {
      voices,
      type: this.oscType,
      detune: this.detune,
      spread: this.unisonDetune,
      stereoSpread: voices > 1 ? (this.stereoWidth ?? 0) : 0,
      freq,
      glideFrom: prevFreq,
      glideTime: this.portamento,
      glideCurve: "linear",
      start: t,
      stop: Infinity,
      dest: mixer,
      nodes,
    });
    const sources = [...allOscs];

    if (this.portamento > 0 && prevFreq > 0) this._pitch.linearRampToValueAtTime(freq, t + this.portamento);
    else this._pitch.setValueAtTime(freq, t);

    if (this.subGain > 0) {
      const subOsc = ctx.createOscillator();
      const subGainNode = ctx.createGain();
      subOsc.type = "sine";
      const isModernMono = (this.stereoWidth ?? 0) > 0 || (this._drive ?? 0) > 0.005;
      if (isModernMono && this.portamento > 0 && prevFreq > 0) {
        subOsc.frequency.setValueAtTime(prevFreq / 2, t);
        subOsc.frequency.linearRampToValueAtTime(freq / 2, t + this.portamento);
      } else {
        subOsc.frequency.value = freq / 2;
      }
      subGainNode.gain.value = this.subGain;
      subOsc.connect(subGainNode);
      subGainNode.connect(amp);
      subOsc.start(t);
      sources.push(subOsc);
      nodes.push(subOsc, subGainNode);
    }

    filter.type = this.filterType;
    filter.Q.value = this.filterQ;

    scheduleHoldEnvelope(ampParam, {
      start: t,
      peak: velocity,
      sustain: velocity * this.sustain,
      attack: this.attack,
      decay: this.decay,
    });

    const filterBase = this.filterFreq;
    const fltPeak = Math.max(20, Math.min(20000, filterBase * Math.pow(2, this.filterEnvAmt)));
    const fltSus = filterBase + (fltPeak - filterBase) * this.filterSustain;
    scheduleHoldEnvelope(filterParam, {
      start: t,
      from: filterBase,
      peak: fltPeak,
      sustain: fltSus,
      attack: Math.max(0.001, this.filterAttack),
      decay: this.filterDecay,
    });

    mixer.connect(filter);
    let postFilter = filter;
    if ((this._drive ?? 0) > 0.005) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = this._driveCurve;
      if (this._drive > 0.2) shaper.oversample = "2x";
      filter.connect(shaper);
      postFilter = shaper;
      nodes.push(shaper);
    }
    postFilter.connect(amp);
    amp.connect(this._out);

    if (this.lfoDepth > 0) {
      const lfoOsc = ctx.createOscillator();
      const lfoGainNode = ctx.createGain();
      lfoOsc.type = this.lfoShape;
      lfoOsc.frequency.value = this.lfoRate;
      lfoOsc.connect(lfoGainNode);
      if (this.lfoDest === "filter") {
        lfoGainNode.gain.value = this.lfoDepth * 2400;
        const smoother = ctx.createBiquadFilter();
        smoother.type = "lowpass";
        smoother.frequency.value = 300;
        smoother.Q.value = 0.5;
        lfoGainNode.connect(smoother);
        smoother.connect(filter.detune);
        nodes.push(smoother);
      } else if (this.lfoDest === "pitch") {
        lfoGainNode.gain.value = this.lfoDepth * 1200;
        for (const osc of allOscs) lfoGainNode.connect(osc.detune);
      } else {
        const tremoloNode = ctx.createGain();
        tremoloNode.gain.value = 1.0 - this.lfoDepth * 0.5;
        postFilter.disconnect(amp);
        postFilter.connect(tremoloNode);
        tremoloNode.connect(amp);
        lfoGainNode.gain.value = Math.min(this.lfoDepth * 0.5, 1.0 - this.lfoDepth * 0.5);
        lfoGainNode.connect(tremoloNode.gain);
        nodes.push(tremoloNode);
      }
      lfoOsc.start(t);
      sources.push(lfoOsc);
      nodes.push(lfoOsc, lfoGainNode);
    }

    this._heldVoice = { key: raw, ampParam, filterParam, filterBase, sources, nodes };
    return this;
  }

  noteOff(midiNotes = null, atTime = 0) {
    if (!this._heldVoice) return this;
    if (midiNotes != null) {
      const raw = Array.isArray(midiNotes) ? midiNotes : [midiNotes];
      if (!raw.includes(this._heldVoice.key)) return this;
    }
    const t = atTime > 0 ? atTime : this.ctx.currentTime;
    this._releaseHeldVoice(t);
    return this;
  }

  _releaseHeldVoice(t, overrideRel = null) {
    const hv = this._heldVoice;
    if (!hv) return;
    this._heldVoice = null;
    const ampEnd = releaseHeldEnvelope(hv.ampParam, { at: t, release: overrideRel ?? this.release, to: 0 });
    const fltEnd = releaseHeldEnvelope(hv.filterParam, {
      at: t,
      release: overrideRel ?? this.filterRelease,
      to: hv.filterBase,
    });
    const stopAt = Math.max(ampEnd, fltEnd) + 0.05;
    for (const src of hv.sources) {
      try { src.stop(stopAt); } catch {}
    }
    disconnectOnEnded(hv.sources[0], ...hv.nodes);
  }
}

// ---- Controls companion component ----

export class WebAudioSynthMonoControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioSynthMono.PARAMS);

  static DEFAULT_PATTERN() {
    return Array.from({ length: 16 }, (_, i) => ({
      active: i % 4 === 0,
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
  }

  _defaultColor() {
    return "#0f0";
  }
  _defaultTitle() {
    return "Mono Synth";
  }
  _fxTitle() {
    return "Mono FX";
  }

  _triggerJam(time, stepDurationSec) {
    const notes = scaleNotesInRange(this._rootMidi, this._scaleName, 24, 72);
    if (notes.length) {
      this._instrument.trigger(notes[Math.floor(Math.random() * notes.length)], stepDurationSec, 0.8, time);
    }
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    const { el: toneEl, controls: toneCtrl } = createSection("Tone & Stereo");
    toneCtrl.appendChild(mkSlider("oscType"));
    toneCtrl.appendChild(mkSlider("detune"));
    toneCtrl.appendChild(mkSlider("unisonVoices"));
    toneCtrl.appendChild(mkSlider("unisonDetune"));
    toneCtrl.appendChild(mkSlider("stereoWidth"));
    toneCtrl.appendChild(mkSlider("subGain"));
    toneCtrl.appendChild(mkSlider("portamento"));
    controls.appendChild(toneEl);

    const { el: envEl, controls: envCtrl } = createSection("Envelope");
    envCtrl.appendChild(mkSlider("attack"));
    envCtrl.appendChild(mkSlider("decay"));
    envCtrl.appendChild(mkSlider("sustain"));
    envCtrl.appendChild(mkSlider("release"));
    envCtrl.appendChild(mkSlider("gate"));
    controls.appendChild(envEl);

    const { el: filterEl, controls: filterCtrl } = createSection("Filter & Drive");
    filterCtrl.appendChild(mkSlider("filterType"));
    filterCtrl.appendChild(mkSlider("filterFreq"));
    filterCtrl.appendChild(mkSlider("filterQ"));
    filterCtrl.appendChild(mkSlider("drive"));
    filterCtrl.appendChild(mkSlider("filterEnvAmt"));
    controls.appendChild(filterEl);

    const { el: fenvEl, controls: fenvCtrl } = createSection("Filter Env");
    fenvCtrl.appendChild(mkSlider("filterAttack"));
    fenvCtrl.appendChild(mkSlider("filterDecay"));
    fenvCtrl.appendChild(mkSlider("filterSustain"));
    fenvCtrl.appendChild(mkSlider("filterRelease"));
    controls.appendChild(fenvEl);

    const { el: lfoEl, controls: lfoCtrl } = createSection("LFO");
    lfoCtrl.appendChild(mkSlider("lfoRate", { label: "Rate" }));
    lfoCtrl.appendChild(mkSlider("lfoDepth", { label: "Depth" }));
    lfoCtrl.appendChild(enumStack(mkSlider("lfoShape"), mkSlider("lfoDest")));
    controls.appendChild(lfoEl);

    const { el: octEl, controls: octCtrl } = createSection("Octave");
    octCtrl.appendChild(mkSlider("octaveOffset", { label: "Offset" }));
    octCtrl.appendChild(mkSlider("octaveJumpProb", { label: "Jump Prob" }));
    controls.appendChild(octEl);

    this._buildSequencerSection({ onRandomize: () => this.randomize() });
    this._createSequencer(expanded, color);
  }

  _seqInitOptions(color) {
    return {
      steps: WebAudioSynthMonoControls.DEFAULT_PATTERN(),
      noteOptions: scaleNoteOptions(this._rootMidi, this._scaleName, 24, 72),
      probability: true,
      ratchet: true,
      conditions: true,
      color,
    };
  }

  setScale(rootMidi, scaleName) {
    this._rootMidi = rootMidi;
    this._scaleName = scaleName;
    this._seq?.setNoteOptions(scaleNoteOptions(rootMidi, scaleName, 24, 72));
  }

  _extendJSON(obj) {
    obj.steps = this._seq?.steps ?? [];
  }

  _restoreExtra(obj) {
    if (obj.steps && this._seq) this._seq.steps = obj.steps;
  }
}

customElements.define("wam-synth-mono-controls", WebAudioSynthMonoControls);
