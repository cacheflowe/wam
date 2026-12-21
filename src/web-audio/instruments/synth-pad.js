import WebAudioInstrumentBase from "../global/instrument-base.js";

/** Reference the filter envelope is scheduled around (see the constructor). */
const PAD_CUTOFF_REF = 1000;
const padCutoffCents = (hz) => 1200 * Math.log2(Math.max(1, hz) / PAD_CUTOFF_REF);
import "../ui/step-seq.js";
import { scaleNoteOptions, scaleNotesInRange, buildChordFromScale } from "../global/scales.js";
import { WebAudioControlsBase, createSection, createCtrl, enumStack } from "../ui/controls-base.js";
import { applyADSR, scheduleHoldEnvelope, releaseHeldEnvelope } from "../global/dsp/envelope.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/synth-pad.json" with { type: "json" };
import { presetMap } from "../global/presets.js";
import { trackParam } from "../global/dsp/param-timeline.js";
import { disconnectOnEnded } from "../global/dsp/voice-cleanup.js";
import { defaultEnvelope, envelopePolyline, withLength } from "../global/instrument-shapes.js";

export default class WebAudioSynthPad extends WebAudioInstrumentBase {
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  static TRIGGER_ARGS = { trigger: ["notes", "duration", "velocity", "time"] };
  static PATTERN_ROLE = "pad";
  static NOTE_RANGE = [36, 72];

  static PARAMS = [
    // ---- Tone ----
    { param: "oscType", label: "Shape", type: "enum", options: ["sine", "triangle", "sawtooth", "square"],
      group: "osc", role: "wave", priority: 1, rand: { weights: [3, 3, 3, 1] },
      tooltip: "Oscillator waveform." },
    { param: "detune2", label: "Spread", min: 0, max: 60, step: 1,
      group: "osc", role: "detune", priority: 1, rand: { min: 6, max: 26 },
      tooltip: "Dual-oscillator detune spread in cents for lush chorus." },
    { param: "stereoWidth", label: "Width", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "osc", role: "detune", priority: 2, rand: { min: 0.35, max: 0.9 },
      tooltip: "Stereo pan spread between the dual detuned voices." },
    { param: "subLevel", label: "Warmth", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "osc", role: "level", priority: 2, rand: { min: 0, max: 0.45 },
      tooltip: "Root sub-octave sine warmth layer." },
    // ---- Envelope ----
    { param: "attack", label: "Attack", min: 0.01, max: 8, step: 0.01,
      group: "amp-env", role: "attack", priority: 1, rand: { min: 0.05, max: 1.2, bias: 1.5 },
      tooltip: "Amplitude envelope attack time." },
    { param: "decay", label: "Decay", min: 0.01, max: 2, step: 0.01,
      group: "amp-env", role: "decay", priority: 2, rand: { min: 0.2, max: 1.5 },
      tooltip: "Amplitude envelope decay time." },
    { param: "sustain", label: "Sustain", min: 0, max: 1, step: 0.01,
      group: "amp-env", role: "sustain", priority: 2, rand: { min: 0.5, max: 0.95 },
      tooltip: "Amplitude sustain level during held notes." },
    { param: "release", label: "Release", min: 0.01, max: 10, step: 0.01,
      group: "amp-env", role: "release", priority: 1, rand: { min: 0.8, max: 5, bias: 1.5 },
      tooltip: "Amplitude release time." },
    { param: "gate", label: "Gate", min: 0.1, max: 16, step: 0.05, scale: "log",
      group: "seq", role: "gate", priority: 2, rand: false,
      tooltip: "Sequenced note length, in steps. Long attacks need a long gate to bloom." },
    // ---- Filter ----
    { param: "filterType", label: "Type", type: "enum", options: ["lowpass", "highpass", "bandpass", "notch"],
      group: "filter", role: "filterType", priority: 3, rand: { weights: [10, 1, 1, 0] },
      tooltip: "Filter mode." },
    { param: "filterFreq", apply: "live", label: "Cutoff", min: 80, max: 16000, step: 10, scale: "log",
      group: "filter", role: "cutoff", priority: 1, rand: { min: 600, max: 9000 },
      tooltip: "Output filter cutoff." },
    { param: "filterQ", apply: "live", label: "Res", min: 0.1, max: 10, step: 0.1,
      group: "filter", role: "resonance", priority: 2, rand: { min: 0.3, max: 4 },
      tooltip: "Filter resonance." },
    { param: "filterEnvAmt", label: "Env Amt", min: -6, max: 6, step: 0.1,
      group: "filter", role: "envAmt", priority: 2, rand: { min: -1, max: 2 },
      tooltip: "Filter envelope depth in octaves." },
    { param: "velToFilter", label: "Vel→Flt", min: 0, max: 1, step: 0.01,
      group: "filter", priority: 3, rand: { min: 0, max: 0.4 },
      tooltip: "Velocity modulates filter cutoff (0–2 octaves at max)." },
    // ---- Filter envelope ----
    { param: "filterAttack", label: "F.Atk", min: 0.001, max: 8, step: 0.001,
      group: "filter-env", role: "filterAttack", priority: 2, rand: { min: 0.05, max: 2, bias: 1.5 },
      tooltip: "Filter envelope attack time." },
    { param: "filterDecay", label: "F.Dec", min: 0.01, max: 4, step: 0.01,
      group: "filter-env", role: "filterDecay", priority: 2, rand: { min: 0.2, max: 2 },
      tooltip: "Filter envelope decay time." },
    { param: "filterSustain", label: "F.Sus", min: 0, max: 1, step: 0.01,
      group: "filter-env", role: "filterSustain", priority: 3, rand: { min: 0, max: 0.8 },
      tooltip: "Filter sustain level." },
    // ---- LFO ----
    { param: "lfoRate", label: "LFO Rate", min: 0.01, max: 20, step: 0.01,
      group: "mod", role: "lfoRate", priority: 2, rand: { min: 0.05, max: 4, bias: 2 },
      tooltip: "LFO speed in Hz." },
    { param: "lfoDepth", label: "LFO Depth", min: 0, max: 1, step: 0.01,
      group: "mod", role: "lfoDepth", priority: 2, rand: { min: 0, max: 0.25, bias: 1.5 },
      tooltip: "LFO modulation depth (0 = off)." },
    { param: "lfoShape", label: "Shape", type: "enum", options: ["sine", "triangle", "square", "sawtooth"],
      group: "mod", role: "lfoShape", priority: 3, rand: { weights: [4, 3, 1, 1] },
      tooltip: "LFO waveform." },
    { param: "lfoDest", label: "Dest", type: "enum", options: ["filter", "pitch", "amp"],
      group: "mod", role: "lfoTarget", priority: 3, rand: { weights: [3, 1, 2] },
      tooltip: "What the LFO modulates." },
    // ---- Pitch / voicing / sequencing (part-level: excluded from randomize) ----
    { param: "octaveOffset", label: "Octave", min: -2, max: 2, step: 1,
      group: "pitch", role: "octave", priority: 3, rand: false,
      tooltip: "Shift all notes up or down by octaves." },
    { param: "octaveJumpProb", label: "Oct Jump", min: 0, max: 1, step: 0.01,
      group: "seq", role: "octaveJump", priority: 3, rand: false,
      tooltip: "Probability of randomly jumping an octave on each note." },
    { param: "voiceLimit", label: "V.Limit", min: 0, max: 16, step: 1,
      group: "seq", role: "voices", priority: 3, rand: false,
      tooltip: "Max simultaneous voices. Oldest voice stolen when exceeded." },
  ];

  static constrain(v) {
    if (v.lfoDest === "pitch" && v.lfoDepth > 0.04) v.lfoDepth = 0.04;
    if (v.filterType === "highpass" && v.filterFreq > 1200) v.filterFreq = 1200;
    if (v.filterType === "bandpass" && v.filterQ > 3) v.filterQ = 3;
    if (v.detune2 <= 0) v.stereoWidth = 0;
    return v;
  }

  constructor(ctx, preset = "Default") {
    super(ctx, null);
    this._activeVoices = [];
    this._heldVoices = new Map();

    this._filter = ctx.createBiquadFilter();
    this._filter.type = "lowpass";
    // The cutoff is split in two so the envelope and the knob never overwrite
    // each other: `frequency` carries the filter envelope as a ratio around
    // PAD_CUTOFF_REF, `detune` carries the knob (and LFOs / p-locks) in cents
    // from that reference. Heard cutoff = frequency × 2^(detune / 1200).
    this._filter.frequency.value = PAD_CUTOFF_REF;
    // Shared by every voice; tracked so a retrigger can hold the sweep where it is.
    this._cutoff = trackParam(this._filter.frequency);
    this._filterFreq = 14000;
    this._filter.detune.value = padCutoffCents(14000);
    this._filter.Q.value = 0.8;
    this._filter.connect(this._out);

    this.detune2 = 0;
    this.stereoWidth = 0;
    this.subLevel = 0;
    this.filterEnvAmt = 0;
    this.filterAttack = 0.5;
    this.filterDecay = 0.4;
    this.filterSustain = 0;
    this.lfoRate = 2;
    this.lfoDepth = 0;
    this.lfoShape = "sine";
    this.lfoDest = "filter";
    this.voiceLimit = 12;
    this.velToFilter = 0;
    this.octaveOffset = 0;
    this.octaveJumpProb = 0;
    this.gate = 4;
    this._scaleName = "Minor";
    this._chordSize = 3;

    this.applyPreset(preset);
  }

  /** The Cutoff setting, not `frequency.value` (in a browser that's the live, swept cutoff). */
  get filterFreq() {
    return this._filterFreq;
  }
  set filterFreq(v) {
    this._setLive("filterFreq", "_filterFreq", v);
  }

  get filterQ() {
    return this._filterQVal ?? this._filter.Q.value;
  }
  set filterQ(v) {
    this._setLive("filterQ", "_filterQVal", v);
  }

  /** Live params: the shared filter. Cutoff goes to `detune` (see the constructor). */
  _liveParam(param) {
    if (param === "filterFreq") return { target: this._filter.detune, map: padCutoffCents };
    if (param === "filterQ") return { target: this._filter.Q };
    return null;
  }

  get filterType() {
    return this._filter.type;
  }
  set filterType(v) {
    this._filter.type = v;
  }

  /**
   * Mirrors noteOn(): the shared filter rises over filterAttack, falls to
   * filterSustain over filterDecay and stays there (no filter release), so the
   * filter line runs at sustain to the end of the amp release.
   */
  describeEnvelope({ duration = 0.25 } = {}) {
    const env = defaultEnvelope(this, { hold: duration });
    const end = duration + Math.max(0, this.release);
    env.filter = {
      points: envelopePolyline({ attack: this.filterAttack, decay: this.filterDecay, sustain: this.filterSustain, release: 0, hold: end }),
      amount: this.filterEnvAmt,
      unit: "oct",
    };
    return withLength(env);
  }

  reset() {
    this.noteOff(null);
  }

  noteOn(midiNotes, velocity = 0.85, atTime = 0) {
    const ctx = this.ctx;
    const t = atTime > 0 ? atTime : ctx.currentTime;
    const raw = Array.isArray(midiNotes) ? midiNotes : [midiNotes];
    const shift = this.octaveOffset * 12;
    const perVoice = velocity / Math.sqrt(raw.length);
    const mixerGain = this.detune2 > 0 ? 0.7 : 1;
    const panAmt = this.detune2 > 0 ? (this.stereoWidth ?? 0) * 0.85 : 0;

    const velShift = velocity * this.velToFilter * 2;
    const baseFreq = this.filterFreq * Math.pow(2, velShift);
    if (this.filterEnvAmt !== 0 || velShift !== 0) {
      const peakFreq = Math.max(20, Math.min(20000, baseFreq * Math.pow(2, this.filterEnvAmt)));
      const susFreq = baseFreq + (peakFreq - baseFreq) * this.filterSustain;
      const fAtk = Math.max(0.001, this.filterAttack);
      const c = this._cutoff;
      const k = PAD_CUTOFF_REF / this.filterFreq; // the envelope as a ratio; detune adds the knob
      c.holdAt(t);
      c.linearRampToValueAtTime(baseFreq * k, t + Math.min(0.005, fAtk / 2));
      c.linearRampToValueAtTime(peakFreq * k, t + fAtk);
      c.linearRampToValueAtTime(susFreq * k, t + fAtk + this.filterDecay);
    } else {
      // No sweep: settle back to the reference (an earlier chord may have left a sustain level).
      this._cutoff.holdAt(t);
      this._cutoff.linearRampToValueAtTime(PAD_CUTOFF_REF, t + 0.005);
    }

    raw.forEach((rawMidi, idx) => {
      this.noteOff(rawMidi, t);
      const freq = 440 * Math.pow(2, (rawMidi + shift - 69) / 12);
      const amps = [];
      const sources = [];
      const nodes = [];

      const makeHeldVoice = (detuneOffset, panPos = 0) => {
        const osc = ctx.createOscillator();
        const amp = ctx.createGain();
        const ampParam = trackParam(amp.gain);
        osc.type = this.oscType;
        osc.frequency.value = freq;
        osc.detune.value = detuneOffset;

        const vol = detuneOffset === 0 ? perVoice * mixerGain : perVoice * 0.6;
        scheduleHoldEnvelope(ampParam, {
          start: t,
          peak: vol,
          sustain: vol * this.sustain,
          attack: this.attack,
          decay: this.decay,
        });
        osc.connect(amp);
        let panner = null;
        if (panPos !== 0 && typeof ctx.createStereoPanner === "function") {
          panner = ctx.createStereoPanner();
          panner.pan.value = panPos;
          amp.connect(panner);
          panner.connect(this._filter);
          nodes.push(panner);
        } else {
          amp.connect(this._filter);
        }
        osc.start(t);
        sources.push(osc);
        nodes.push(osc, amp);
        amps.push(ampParam);
      };

      makeHeldVoice(this.detune2 > 0 ? this.detune2 / 2 : 0, panAmt ? -panAmt : 0);
      if (this.detune2 > 0) makeHeldVoice(-this.detune2 / 2, panAmt ? panAmt : 0);

      if (idx === 0 && (this.subLevel ?? 0) > 0.01) {
        const subOsc = ctx.createOscillator();
        const subAmp = ctx.createGain();
        const subParam = trackParam(subAmp.gain);
        subOsc.type = "sine";
        subOsc.frequency.value = freq / 2;
        scheduleHoldEnvelope(subParam, {
          start: t,
          peak: velocity * this.subLevel * 0.55,
          sustain: velocity * this.subLevel * 0.55 * this.sustain,
          attack: this.attack,
          decay: this.decay,
        });
        subOsc.connect(subAmp);
        subAmp.connect(this._filter);
        subOsc.start(t);
        sources.push(subOsc);
        nodes.push(subOsc, subAmp);
        amps.push(subParam);
      }

      this._heldVoices.set(rawMidi, { amps, sources, nodes });
    });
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
      let maxEnd = t;
      for (const a of hv.amps) {
        const end = releaseHeldEnvelope(a, { at: t, release: this.release, to: 0 });
        if (end > maxEnd) maxEnd = end;
      }
      const stopAt = maxEnd + 0.05;
      for (const s of hv.sources) {
        try { s.stop(stopAt); } catch {}
      }
      if (hv.sources[0]) disconnectOnEnded(hv.sources[0], ...hv.nodes);
    }
    return this;
  }

  trigger(midiNotes, durationSec, velocity = 1, atTime = 0) {
    const ctx = this.ctx;
    const t = atTime > 0 ? atTime : ctx.currentTime;
    const shift = this.octaveOffset * 12 + (Math.random() < this.octaveJumpProb ? 12 : 0);
    const notes = (Array.isArray(midiNotes) ? midiNotes : [midiNotes]).map((n) => n + shift);
    const perVoice = velocity / Math.sqrt(notes.length);
    const mixerGain = this.detune2 > 0 ? 0.7 : 1;
    const noteStopTime = t + durationSec + this.release + 0.1;

    if (this.voiceLimit > 0) {
      const now = ctx.currentTime;
      this._activeVoices = this._activeVoices.filter((v) => v.stopTime > now);
      const newVoiceCount = notes.length * (this.detune2 > 0 ? 2 : 1);
      while (this._activeVoices.length + newVoiceCount > this.voiceLimit) {
        const stolen = this._activeVoices.shift();
        if (stolen) {
          stolen.amp.gain.cancelScheduledValues(now);
          stolen.amp.gain.setValueAtTime(stolen.amp.gain.value, now);
          stolen.amp.gain.linearRampToValueAtTime(0, now + Math.min(this.release, 0.15));
        }
      }
    }

    const velShift = velocity * this.velToFilter * 2;
    const baseFreq = this.filterFreq * Math.pow(2, velShift);
    if (this.filterEnvAmt !== 0 || velShift !== 0) {
      const peakFreq = Math.max(20, Math.min(20000, baseFreq * Math.pow(2, this.filterEnvAmt)));
      const susFreq = baseFreq + (peakFreq - baseFreq) * this.filterSustain;
      const fAtk = Math.max(0.001, this.filterAttack);
      // Retrigger the shared sweep: hold the cutoff wherever the last chord's
      // sweep is at t (plain cancelScheduledValues would snap it back first),
      // then a few ms into the new sweep's start instead of a hard step.
      const c = this._cutoff;
      const k = PAD_CUTOFF_REF / this.filterFreq; // the envelope as a ratio; detune adds the knob
      c.holdAt(t);
      c.linearRampToValueAtTime(baseFreq * k, t + Math.min(0.005, fAtk / 2));
      c.linearRampToValueAtTime(peakFreq * k, t + fAtk);
      c.linearRampToValueAtTime(susFreq * k, t + fAtk + this.filterDecay);
    } else {
      // No sweep: settle back to the reference (an earlier chord may have left a sustain level).
      this._cutoff.holdAt(t);
      this._cutoff.linearRampToValueAtTime(PAD_CUTOFF_REF, t + 0.005);
    }

    if (this.lfoDepth > 0 && this.lfoDest === "filter") {
      const lfoOsc = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfoOsc.type = this.lfoShape;
      lfoOsc.frequency.value = this.lfoRate;
      lfoGain.gain.value = this.lfoDepth * 2000 * (PAD_CUTOFF_REF / this.filterFreq); // Hz at the knob's cutoff
      lfoOsc.connect(lfoGain);
      lfoGain.connect(this._filter.frequency);
      lfoOsc.start(t);
      lfoOsc.stop(noteStopTime);
      disconnectOnEnded(lfoOsc, lfoGain);
    }

    const panAmt = this.detune2 > 0 ? (this.stereoWidth ?? 0) * 0.85 : 0;

    notes.forEach((midi, idx) => {
      const freq = 440 * Math.pow(2, (midi - 69) / 12);

      const makeVoice = (detuneOffset, panPos = 0) => {
        const osc = ctx.createOscillator();
        const amp = ctx.createGain();

        osc.type = this.oscType;
        osc.frequency.value = freq;
        osc.detune.value = detuneOffset;

        const vol = detuneOffset === 0 ? perVoice * mixerGain : perVoice * 0.6;
        applyADSR(amp.gain, {
          start: t,
          peak: vol,
          attack: this.attack,
          decay: this.decay,
          sustain: this.sustain,
          release: this.release,
          releaseAt: t + durationSec,
        });

        osc.connect(amp);
        let panner = null;
        if (panPos !== 0 && typeof ctx.createStereoPanner === "function") {
          panner = ctx.createStereoPanner();
          panner.pan.value = panPos;
          amp.connect(panner);
          panner.connect(this._filter);
        } else {
          amp.connect(this._filter);
        }
        osc.start(t);
        osc.stop(noteStopTime);
        disconnectOnEnded(osc, amp, panner);

        if (this.lfoDepth > 0 && this.lfoDest !== "filter") {
          const lfoOsc = ctx.createOscillator();
          const lfoGain = ctx.createGain();
          lfoOsc.type = this.lfoShape;
          lfoOsc.frequency.value = this.lfoRate;
          lfoOsc.connect(lfoGain);
          if (this.lfoDest === "pitch") {
            lfoGain.gain.value = this.lfoDepth * 1200;
            lfoGain.connect(osc.detune);
          } else {
            lfoGain.gain.value = this.lfoDepth * 0.4;
            lfoGain.connect(amp.gain);
          }
          lfoOsc.start(t);
          lfoOsc.stop(noteStopTime);
        }

        if (this.voiceLimit > 0) {
          this._activeVoices.push({ amp, stopTime: noteStopTime });
        }
      };

      makeVoice(this.detune2 > 0 ? this.detune2 / 2 : 0, panAmt ? -panAmt : 0);
      if (this.detune2 > 0) makeVoice(-this.detune2 / 2, panAmt ? panAmt : 0);

      // Root sub-octave warmth layer (anchored on lowest chord voice so chords don't muddy)
      if (idx === 0 && (this.subLevel ?? 0) > 0.01) {
        const subOsc = ctx.createOscillator();
        const subAmp = ctx.createGain();
        subOsc.type = "sine";
        subOsc.frequency.value = freq / 2;
        applyADSR(subAmp.gain, {
          start: t,
          peak: velocity * this.subLevel * 0.55,
          attack: this.attack,
          decay: this.decay,
          sustain: this.sustain,
          release: this.release,
          releaseAt: t + durationSec,
        });
        subOsc.connect(subAmp);
        subAmp.connect(this._filter);
        subOsc.start(t);
        subOsc.stop(noteStopTime);
        disconnectOnEnded(subOsc, subAmp);
      }
    });

    return this;
  }

  triggerSequenceStep(index, s, subTime, subStepDur) {
    const chordSize = this._chordSize ?? 1;
    const chord = chordSize === 1 ? s.note : buildChordFromScale(s.note, this._scaleName, chordSize);
    this._triggerRatcheted(s, subTime, subStepDur, (t, dur) => this.trigger(chord, dur, 0.8, t));
  }
}

// ---- Controls companion component ----

export class WebAudioSynthPadControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioSynthPad.PARAMS);

  static DEFAULT_PATTERN() {
    const active = new Set([0, 4, 8, 12]);
    return Array.from({ length: 16 }, (_, i) => ({
      active: active.has(i),
      note: 29,
      probability: 1,
      ratchet: 1,
      conditions: "off",
    }));
  }

  constructor() {
    super();
    this._rootMidi = 29;
    this._scaleName = "Minor";
    this._chordSize = 3;
  }

  _defaultColor() {
    return "#88f";
  }
  _defaultTitle() {
    return "Pad Synth";
  }
  _fxTitle() {
    return "Pad FX";
  }

  _triggerJam(time, stepDurationSec) {
    const notes = scaleNotesInRange(this._rootMidi, this._scaleName, 36, 72);
    if (notes.length) {
      const note = notes[Math.floor(Math.random() * notes.length)];
      const chord = this._chordSize === 1 ? note : buildChordFromScale(note, this._scaleName, this._chordSize);
      this._instrument.trigger(chord, stepDurationSec, 0.8, time);
    }
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    const { el: toneEl, controls: toneCtrl } = createSection("Tone & Stereo");
    toneCtrl.appendChild(mkSlider("oscType"));
    toneCtrl.appendChild(mkSlider("detune2"));
    toneCtrl.appendChild(mkSlider("stereoWidth"));
    toneCtrl.appendChild(mkSlider("subLevel"));
    controls.appendChild(toneEl);

    const { el: envEl, controls: envCtrl } = createSection("Envelope");
    envCtrl.appendChild(mkSlider("attack"));
    envCtrl.appendChild(mkSlider("decay"));
    envCtrl.appendChild(mkSlider("sustain"));
    envCtrl.appendChild(mkSlider("release"));
    envCtrl.appendChild(mkSlider("gate"));
    controls.appendChild(envEl);

    const { el: filterEl, controls: filterCtrl } = createSection("Filter");
    filterCtrl.appendChild(mkSlider("filterType"));
    filterCtrl.appendChild(mkSlider("filterFreq"));
    filterCtrl.appendChild(mkSlider("filterQ"));
    filterCtrl.appendChild(mkSlider("filterEnvAmt"));
    controls.appendChild(filterEl);

    const { el: fenvEl, controls: fenvCtrl } = createSection("Filter Env");
    fenvCtrl.appendChild(mkSlider("filterAttack"));
    fenvCtrl.appendChild(mkSlider("filterDecay"));
    fenvCtrl.appendChild(mkSlider("filterSustain"));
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

    const { el: voiceEl, controls: voiceCtrl } = createSection("Voice");
    voiceCtrl.appendChild(mkSlider("voiceLimit"));
    voiceCtrl.appendChild(mkSlider("velToFilter"));
    controls.appendChild(voiceEl);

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
      steps: WebAudioSynthPadControls.DEFAULT_PATTERN(),
      noteOptions: scaleNoteOptions(this._rootMidi, this._scaleName, 36, 72),
      probability: true,
      ratchet: true,
      conditions: true,
      color,
    };
  }

  setScale(rootMidi, scaleName) {
    this._rootMidi = rootMidi;
    if (this._instrument) this._instrument.setScale(rootMidi, scaleName);
    this._scaleName = scaleName;
    this._seq?.setNoteOptions(scaleNoteOptions(rootMidi, scaleName, 36, 72));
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

customElements.define("wam-synth-pad-controls", WebAudioSynthPadControls);
