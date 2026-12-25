import "../ui/slider.js";
import "../ui/step-seq.js";
import { scaleNoteOptions, scaleNotesInRange } from "../global/scales.js";
import WebAudioInstrumentBase from "../global/instrument-base.js";
import { WebAudioControlsBase, createSection, createCtrl } from "../ui/controls-base.js";
import { makeSoftClipCurve } from "../global/dsp/distortion.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/synth-808.json" with { type: "json" };
import { presetMap } from "../global/presets.js";
import { trackParam } from "../global/dsp/param-timeline.js";
import { Events } from "../global/events.js";
import "../ui/instrument-source-picker.js";

/**
 * WebAudioSynth808 — Modern pitched 808 sub-bass synthesizer with portamento glide,
 * punch sustain hold, oversampled harmonic saturation, click transient, and sub layer.
 */
export default class WebAudioSynth808 extends WebAudioInstrumentBase {
  /** Presets live in ../presets/synth-808.json (written by the dev preset store). */
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  /** trigger() argument layout, for note events (see global/note-event.js). */
  static TRIGGER_ARGS = { trigger: ["notes", "duration", "time"] };
  /** Pattern generator role + note range (see global/pattern-gen.js). */
  static PATTERN_ROLE = "bass";
  static NOTE_RANGE = [24, 60];

  /**
   * Param schema (see global/param-schema.js). Single source of truth for the
   * UI, serialization, randomize/mutate, and hardware mapping.
   */
  static PARAMS = [
    { param: "mode", label: "Mode", type: "enum",
      options: ["drum", "bass"], optionLabels: ["Drum", "Bass"],
      legacyDefault: "drum", group: "body", priority: 1, rand: false,
      tooltip: "Drum: classic overlapping 808 kick pitch-drop. Bass: monophonic self-choking melodic sub that follows note length & glides cleanly." },
    // ---- Tone ----
    { param: "tone", apply: "live", label: "Tone", min: 50, max: 8000, step: 1, scale: "log",
      group: "filter", role: "tone", priority: 1, rand: { min: 600, max: 4800 },
      tooltip: "Tone lowpass cutoff. Lower = warm round sub; higher = upper-harmonic bite." },
    // ---- Shape ----
    { param: "attack", label: "Attack", min: 0, max: 4, step: 0.001, scale: "log", legacyDefault: 0,
      group: "amp-env", role: "attack", priority: 2, rand: false,
      tooltip: "Fade-in time. 0 = the usual instant 808 hit; longer swells in and softens the click." },
    { param: "decay", label: "Decay", min: 0.1, max: 3, step: 0.01,
      group: "amp-env", role: "decay", priority: 1, rand: { min: 0.35, max: 2.1 },
      tooltip: "Amplitude decay time. Longer = sustained sub-bass tail." },
    { param: "punch", label: "Punch", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "body", role: "snap", priority: 2, rand: { min: 0, max: 0.75 },
      tooltip: "Initial body hold & chest-thump punch before decay." },
    { param: "pitchSweepSemitones", label: "Pitch Sweep", min: 0, max: 36, step: 1,
      group: "pitch", role: "pitchAmt", priority: 1, rand: { min: 5, max: 28 },
      tooltip: "Starting pitch above target in semitones — creates the 808 pitch drop." },
    { param: "pitchDecay", label: "Pitch Decay", min: 0.01, max: 1, step: 0.01,
      group: "pitch", role: "pitchDecay", priority: 1, rand: { min: 0.025, max: 0.22 },
      tooltip: "How quickly the pitch drop resolves to the target note." },
    { param: "glide", label: "Glide", min: 0, max: 0.4, step: 0.005, scale: "log", legacyDefault: 0,
      group: "pitch", role: "glide", priority: 2, rand: { min: 0, max: 0.14, bias: 2.2 },
      tooltip: "Portamento slide time between notes (Drill / UK bass glides)." },
    // ---- Character ----
    { param: "distortion", label: "Distortion", min: 0, max: 1, step: 0.01,
      group: "character", role: "drive", priority: 1, rand: { min: 0, max: 0.45, bias: 1.8 },
      tooltip: "Harmonic saturation so sub bass cuts through small speakers." },
    { param: "click", label: "Click", min: 0, max: 1, step: 0.01,
      group: "character", role: "click", priority: 2, rand: { min: 0, max: 0.6 },
      tooltip: "Adds a transient click at note onset for extra punch." },
    { param: "subOscMix", label: "Sub Mix", min: 0, max: 1, step: 0.01,
      group: "body", role: "body", priority: 2, rand: { min: 0, max: 0.6 },
      tooltip: "Blend of a sub-octave oscillator beneath the main tone." },
    // ---- Pitch / sequencing (part-level: excluded from randomize) ----
    { param: "octaveOffset", label: "Octave", min: -2, max: 2, step: 1,
      group: "pitch", role: "octave", priority: 3, rand: false,
      tooltip: "Shift all notes up or down by octaves." },
    { param: "octaveJumpProb", label: "Oct Jump", min: 0, max: 1, step: 0.01,
      group: "seq", role: "octaveJump", priority: 3, rand: false,
      tooltip: "Probability of randomly jumping an octave on each note." },
  ];

  /** Cross-param rules applied after randomize/mutate (see sound-design.js). */
  static constrain(v) {
    if (v.pitchSweepSemitones > 24 && v.pitchDecay > 0.15) v.pitchDecay = 0.15;
    if (v.distortion > 0.25 && v.click > 0.4) v.click = 0.4;
    return v;
  }

  /**
   * @param {AudioContext} ctx
   * @param {string} [preset="Default"]
   */
  constructor(ctx, preset = "Default") {
    super(ctx, null);

    this.mode = "drum";
    this.attack = 0;
    this.punch = 0;
    this.glide = 0;
    this._lastFreq = 0;
    this._activeVoice = null;
    this._heldKey = null;
    this._pendingVelocity = null;
    this._pendingGlide = null;
    this._pendingAttack = null;
    this._distortion = 0;
    this._distortionCurve = makeSoftClipCurve(0);

    // Tone lowpass — shaping before output
    this._filter = ctx.createBiquadFilter();
    this._filter.type = "lowpass";
    this._filter.Q.value = 1;
    this._filter.connect(this._out);

    // Pre-bake click noise buffer (15ms, linearly enveloped) — reused on every trigger
    const clickSamples = Math.ceil(ctx.sampleRate * 0.015);
    this._clickBuffer = ctx.createBuffer(1, clickSamples, ctx.sampleRate);
    const cd = this._clickBuffer.getChannelData(0);
    for (let i = 0; i < clickSamples; i++) {
      cd[i] = (Math.random() * 2 - 1) * (1 - i / clickSamples);
    }

    this.octaveOffset = 0;
    this.octaveJumpProb = 0;
    this.applyPreset(preset);
  }

  /** Clear portamento memory and choke any ringing bass voice when stopping/restarting. */
  reset() {
    this._lastFreq = 0;
    this._heldKey = null;
    this._chokeActiveVoice(this.ctx.currentTime);
  }

  stop(atTime) {
    this._chokeActiveVoice(atTime ?? this.ctx.currentTime);
  }

  /**
   * Click-free choke of the ringing Bass-mode voice at `atTime` (usually a
   * future, lookahead-scheduled time). ParamTimeline.fadeOut holds the level
   * the voice will actually have at that time (see global/dsp/param-timeline.js).
   * A new hit covers the 6 ms cut; a note that fades in doesn't, so it asks for
   * a longer `fade` (_chokeFade) or the cut is heard as a click.
   */
  _chokeActiveVoice(atTime, fade = 0.006) {
    const v = this._activeVoice;
    if (!v) return;
    this._activeVoice = null;
    const t = Math.max(0, atTime ?? this.ctx.currentTime);
    try {
      v.amp.fadeOut(t, fade);
      v.osc.stop(t + fade + 0.002);
    } catch {
      // already stopped
    }
    if (v.subAmp && v.subOsc) {
      try {
        v.subAmp.fadeOut(t, fade);
        v.subOsc.stop(t + fade + 0.002);
      } catch {
        // already stopped
      }
    }
  }

  // ---- Properties ----

  get distortion() {
    return this._distortion;
  }

  set distortion(v) {
    this._distortion = v;
    this._distortionCurve = makeSoftClipCurve(v);
  }

  get tone() {
    return this._toneVal ?? this._filter.frequency.value;
  }
  set tone(v) {
    this._setLive("tone", "_toneVal", v);
  }

  /** Live params: the shared tone lowpass. */
  _liveParam(param) {
    return param === "tone" ? { target: this._filter.frequency } : null;
  }

  // ---- Playback ----

  /** The attack for this note: the followed track's (Sync Attack) when set, else the knob. Read once per note. */
  _takeAttack() {
    const pending = this._pendingAttack;
    this._pendingAttack = null;
    const atk = Number.isFinite(pending) ? pending : this.attack;
    return atk > 0.002 ? atk : 0; // shorter is the plain hit
  }

  /**
   * Start a note's level at `t`: at once, or faded in over `attack` like the
   * synths' envelopes (dsp/envelope.js). A note whose gate ends mid-attack stops
   * rising there. Returns { peak, end }: the level reached, and when.
   */
  _startLevel(amp, level, t, attack, gateEnd = Infinity) {
    if (!attack) {
      amp.setValueAtTime(level, t);
      return { peak: level, end: t };
    }
    const end = Math.min(t + attack, gateEnd);
    const peak = (level * (end - t)) / attack;
    amp.setValueAtTime(0, t);
    amp.linearRampToValueAtTime(peak, end);
    return { peak, end };
  }

  /** How long the previous note takes to fade under one with this attack: a short crossfade. */
  _chokeFade(attack) {
    return Math.max(0.006, Math.min(0.08, attack * 0.5));
  }

  /** The click marks a hit: it fades out of the sound as the attack grows (gone at 50 ms). */
  _clickLevel(attack) {
    return this.click * Math.max(0, 1 - attack / 0.05);
  }

  /**
   * Schedule one 808 hit.
   *
   * @param {number} midi        MIDI note number (24–60 for 808 drum/bass)
   * @param {number} stepDurSec  Duration of one sequencer step (or multi-step note length) in seconds
   * @param {number} atTime      AudioContext scheduled time
   */
  trigger(midi, stepDurSec, atTime) {
    const ctx = this.ctx;
    const isBass = this.mode === "bass";
    const pendingVel = this._pendingVelocity;
    const pendingGlide = this._pendingGlide;
    this._pendingVelocity = null;
    this._pendingGlide = null;
    const attack = this._takeAttack();
    const velGain = pendingVel != null ? 0.45 + 0.55 * Math.max(0, Math.min(1, pendingVel)) : 1;
    const effGlide = typeof pendingGlide === "number" && Number.isFinite(pendingGlide) ? pendingGlide : this.glide;

    const shifted = midi + this.octaveOffset * 12 + (Math.random() < this.octaveJumpProb ? 12 : 0);
    const targetFreq = WebAudioInstrumentBase._midiToFreq(shifted);
    // Glide from where the ringing voice actually is at atTime (it may still be
    // mid-glide or mid-sweep), not from its target, so the pitch never jumps.
    let prevFreq = this._lastFreq;
    const prev = isBass ? this._activeVoice : null;
    if (prev && atTime >= prev.start && atTime < prev.end) prevFreq = prev.freq.valueAt(atTime);
    this._lastFreq = targetFreq;
    if (isBass) this._chokeActiveVoice(atTime, this._chokeFade(attack));

    const osc = ctx.createOscillator();
    const dist = ctx.createWaveShaper();
    const vca = ctx.createGain();
    const freq = trackParam(osc.frequency);
    const amp = trackParam(vca.gain);

    osc.type = "sine";

    // Portamento glide from previous note when glide > 0, else 808 pitch drop
    if (effGlide > 0.002 && prevFreq > 0 && Math.abs(prevFreq - targetFreq) > 0.1) {
      freq.setValueAtTime(prevFreq, atTime);
      freq.exponentialRampToValueAtTime(targetFreq, atTime + effGlide);
    } else if (isBass) {
      const sweepSt = this.pitchSweepSemitones * 0.35;
      const startFreq = targetFreq * Math.pow(2, sweepSt / 12);
      const sweepDec = Math.max(0.008, Math.min(this.pitchDecay, 0.06));
      freq.setValueAtTime(startFreq, atTime);
      freq.exponentialRampToValueAtTime(targetFreq, atTime + sweepDec);
    } else {
      const startFreq = targetFreq * Math.pow(2, this.pitchSweepSemitones / 12);
      freq.setValueAtTime(startFreq, atTime);
      freq.exponentialRampToValueAtTime(targetFreq, atTime + this.pitchDecay);
    }

    dist.curve = this._distortionCurve;
    if ((this.punch > 0 || effGlide > 0) && this._distortion > 0.15) dist.oversample = "2x";

    // Amplitude: in Bass mode follow Piano Roll note length/gate + short release;
    // in Drum mode use the classic free decay envelope.
    let stopAt;
    if (isBass && Number.isFinite(stepDurSec) && stepDurSec > 0) {
      const gateDur = Math.max(0.04, stepDurSec * 0.92);
      const relDur = Math.min(this.decay, Math.max(0.06, this.decay * 0.35));
      const { end } = this._startLevel(amp, velGain, atTime, attack, atTime + gateDur);
      // Ease down over the note: a jump to 0.95 at the gate clicks just as the release starts.
      if (end < atTime + gateDur) amp.linearRampToValueAtTime(0.95 * velGain, atTime + gateDur);
      amp.exponentialRampToValueAtTime(0.0001, atTime + gateDur + relDur);
      stopAt = atTime + gateDur + relDur + 0.05;
    } else {
      const { end } = this._startLevel(amp, velGain, atTime, attack);
      const holdDur = (this.punch ?? 0) * Math.min(0.08, this.decay * 0.25);
      if (holdDur > 0.002) {
        amp.linearRampToValueAtTime(0.95 * velGain, end + holdDur);
      }
      amp.exponentialRampToValueAtTime(0.0001, end + this.decay);
      stopAt = end + this.decay + 0.05;
    }

    osc.connect(dist);
    dist.connect(vca);
    vca.connect(this._filter);

    osc.start(atTime);
    osc.stop(stopAt);

    // Click transient — pre-baked noise burst, bypasses tone filter for raw punch
    const click = this._clickLevel(attack);
    if (click > 0) {
      const clickSrc = ctx.createBufferSource();
      clickSrc.buffer = this._clickBuffer;
      const clickGain = ctx.createGain();
      clickGain.gain.setValueAtTime(click * velGain, atTime);
      clickSrc.connect(clickGain);
      clickGain.connect(this._out);
      clickSrc.start(atTime);
      clickSrc.onended = () => {
        clickSrc.disconnect();
        clickGain.disconnect();
      };
    }

    // Sub oscillator — one octave below, through tone filter (glides in lockstep)
    let subOsc = null;
    let subGain = null;
    let subAmp = null;
    if (this.subOscMix > 0) {
      subOsc = ctx.createOscillator();
      subGain = ctx.createGain();
      subAmp = trackParam(subGain.gain);
      subOsc.type = "sine";
      if (effGlide > 0.002 && prevFreq > 0 && Math.abs(prevFreq - targetFreq) > 0.1) {
        subOsc.frequency.setValueAtTime(prevFreq / 2, atTime);
        subOsc.frequency.exponentialRampToValueAtTime(targetFreq / 2, atTime + effGlide);
      } else {
        subOsc.frequency.value = targetFreq / 2;
      }
      const subLevel = this.subOscMix * velGain;
      if (isBass && Number.isFinite(stepDurSec) && stepDurSec > 0) {
        const gateDur = Math.max(0.04, stepDurSec * 0.92);
        const relDur = Math.min(this.decay, Math.max(0.06, this.decay * 0.35));
        const { peak } = this._startLevel(subAmp, subLevel, atTime, attack, atTime + gateDur);
        subAmp.setValueAtTime(peak, atTime + gateDur);
        subAmp.exponentialRampToValueAtTime(0.0001, atTime + gateDur + relDur);
      } else {
        const { end } = this._startLevel(subAmp, subLevel, atTime, attack);
        subAmp.exponentialRampToValueAtTime(0.0001, end + this.decay);
      }
      subOsc.connect(subGain);
      subGain.connect(this._filter);
      subOsc.start(atTime);
      subOsc.stop(stopAt);
      const sOsc = subOsc;
      const sGain = subGain;
      sOsc.onended = () => {
        sOsc.disconnect();
        sGain.disconnect();
      };
    }

    const voice = isBass
      ? { osc, amp, freq, subOsc, subAmp, start: atTime, end: stopAt }
      : null;
    if (voice) this._activeVoice = voice;
    osc.onended = () => {
      if (voice && this._activeVoice === voice) this._activeVoice = null;
      osc.disconnect();
      dist.disconnect();
      vca.disconnect();
    };
  }

  /** Trigger the sequence step, handling ratchet subdivisions. */
  triggerSequenceStep(index, s, subTime, subStepDur) {
    this._triggerRatcheted(s, subTime, subStepDur, (t, dur) => this.trigger(s.note, dur, t));
  }

  noteOn(midiNote, velocity = 0.85, atTime = 0) {
    const ctx = this.ctx;
    const t = atTime > 0 ? atTime : ctx.currentTime;
    const raw = Array.isArray(midiNote) ? midiNote[0] : midiNote;
    const pendingVel = this._pendingVelocity;
    const pendingGlide = this._pendingGlide;
    this._pendingVelocity = null;
    this._pendingGlide = null;
    const attack = this._takeAttack();
    const vel = pendingVel != null ? pendingVel : velocity;
    const velGain = 0.45 + 0.55 * Math.max(0, Math.min(1, vel));
    const effGlide = typeof pendingGlide === "number" && Number.isFinite(pendingGlide) ? pendingGlide : this.glide;

    const shifted = raw + this.octaveOffset * 12;
    const targetFreq = WebAudioInstrumentBase._midiToFreq(shifted);
    let prevFreq = this._lastFreq;
    const prev = this._activeVoice;
    if (prev && t >= prev.start && t < prev.end) prevFreq = prev.freq.valueAt(t);
    this._lastFreq = targetFreq;
    this._chokeActiveVoice(t, this._chokeFade(attack));

    const osc = ctx.createOscillator();
    const dist = ctx.createWaveShaper();
    const vca = ctx.createGain();
    const freq = trackParam(osc.frequency);
    const amp = trackParam(vca.gain);

    osc.type = "sine";
    if (effGlide > 0.002 && prevFreq > 0 && Math.abs(prevFreq - targetFreq) > 0.1) {
      freq.setValueAtTime(prevFreq, t);
      freq.exponentialRampToValueAtTime(targetFreq, t + effGlide);
    } else if (this.mode === "bass") {
      const sweepSt = this.pitchSweepSemitones * 0.35;
      const startFreq = targetFreq * Math.pow(2, sweepSt / 12);
      const sweepDec = Math.max(0.008, Math.min(this.pitchDecay, 0.06));
      freq.setValueAtTime(startFreq, t);
      freq.exponentialRampToValueAtTime(targetFreq, t + sweepDec);
    } else {
      const startFreq = targetFreq * Math.pow(2, this.pitchSweepSemitones / 12);
      freq.setValueAtTime(startFreq, t);
      freq.exponentialRampToValueAtTime(targetFreq, t + this.pitchDecay);
    }

    dist.curve = this._distortionCurve;
    if ((this.punch > 0 || effGlide > 0) && this._distortion > 0.15) dist.oversample = "2x";
    this._startLevel(amp, velGain, t, attack);
    if (!attack) amp.linearRampToValueAtTime(0.95 * velGain, t + 0.02);

    osc.connect(dist);
    dist.connect(vca);
    vca.connect(this._filter);
    osc.start(t);

    const click = this._clickLevel(attack);
    if (click > 0) {
      const clickSrc = ctx.createBufferSource();
      clickSrc.buffer = this._clickBuffer;
      const clickGain = ctx.createGain();
      clickGain.gain.setValueAtTime(click * velGain, t);
      clickSrc.connect(clickGain);
      clickGain.connect(this._out);
      clickSrc.start(t);
      clickSrc.onended = () => {
        clickSrc.disconnect();
        clickGain.disconnect();
      };
    }

    let subOsc = null;
    let subGain = null;
    let subAmp = null;
    if (this.subOscMix > 0) {
      subOsc = ctx.createOscillator();
      subGain = ctx.createGain();
      subAmp = trackParam(subGain.gain);
      subOsc.type = "sine";
      if (effGlide > 0.002 && prevFreq > 0 && Math.abs(prevFreq - targetFreq) > 0.1) {
        subOsc.frequency.setValueAtTime(prevFreq / 2, t);
        subOsc.frequency.exponentialRampToValueAtTime(targetFreq / 2, t + effGlide);
      } else {
        subOsc.frequency.value = targetFreq / 2;
      }
      this._startLevel(subAmp, this.subOscMix * velGain, t, attack);
      subOsc.connect(subGain);
      subGain.connect(this._filter);
      subOsc.start(t);
      subOsc.onended = () => {
        subOsc.disconnect();
        subGain.disconnect();
      };
    }

    const voice = { osc, amp, freq, subOsc, subAmp, start: t, end: Infinity };
    this._activeVoice = voice;
    this._heldKey = raw;
    osc.onended = () => {
      if (this._activeVoice === voice) this._activeVoice = null;
      osc.disconnect();
      dist.disconnect();
      vca.disconnect();
    };
    return this;
  }

  noteOff(midiNotes = null, atTime = 0) {
    if (!this._activeVoice || this._heldKey == null) return this;
    if (midiNotes != null) {
      const raw = Array.isArray(midiNotes) ? midiNotes : [midiNotes];
      if (!raw.includes(this._heldKey)) return this;
    }
    const t = atTime > 0 ? atTime : this.ctx.currentTime;
    const v = this._activeVoice;
    this._activeVoice = null;
    this._heldKey = null;
    const relDur = Math.min(this.decay, Math.max(0.06, this.decay * 0.35));
    try {
      v.amp.fadeOut(t, relDur, { to: 0.0001, curve: "exponential" });
      v.osc.stop(t + relDur + 0.03);
    } catch {}
    if (v.subAmp && v.subOsc) {
      try {
        v.subAmp.fadeOut(t, relDur, { to: 0.0001, curve: "exponential" });
        v.subOsc.stop(t + relDur + 0.03);
      } catch {}
    }
    return this;
  }
}

// ---- Controls companion component ----

export class WebAudioSynth808Controls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioSynth808.PARAMS);

  static DEFAULT_PATTERN() {
    return Array.from({ length: 16 }, (_, i) => ({
      active: i === 0 || i === 8,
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
    this._followSyncGlide = false;
    this._followSyncAttack = false;
    this._syncGlideCb = null;
    this._syncAttackCb = null;
  }

  _defaultColor() {
    return "#fa0";
  }
  _defaultTitle() {
    return "808 Bass";
  }
  _fxTitle() {
    return "Bass FX";
  }

  _triggerJam(time, stepDurationSec) {
    const notes = scaleNotesInRange(this._rootMidi, this._scaleName, 24, 60);
    if (notes.length) {
      this._instrument.trigger(notes[Math.floor(Math.random() * notes.length)], stepDurationSec, time);
    }
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    const { el: shapeEl, controls: shapeCtrl } = createSection("Shape & Glide");
    const modeWrap = createCtrl("Mode", {
      tooltip: "Drum: classic overlapping 808 kick. Bass: monophonic self-choking melodic sub following note length.",
    });
    const modeSel = document.createElement("select");
    modeSel.className = "wam-select";
    for (const [val, lbl] of [
      ["drum", "Drum"],
      ["bass", "Bass"],
    ]) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = lbl;
      modeSel.appendChild(opt);
    }
    modeSel.value = this._instrument.mode || "drum";
    modeWrap.appendChild(modeSel);
    shapeCtrl.appendChild(modeWrap);
    this._registerSelect("mode", modeSel);

    // Follow: play a sub under another instrument's notes instead of our own pattern.
    const followWrap = createCtrl("Follow", {
      tooltip:
        "Layer a sub under another track: plays its lowest note, dropped into the 808 range (C1–B2, then Octave), with its note length. Your own pattern is muted while following. Drums (no notes) trigger the scale root.",
    });
    const picker = document.createElement("wam-instrument-source-picker");
    picker.setAttribute("none-label", "Off");
    picker.className = "wam-808-follow";
    followWrap.appendChild(picker);
    shapeCtrl.appendChild(followWrap);
    this._followPicker = picker;
    if (this._hostId != null) picker.excludeId = this._hostId;
    picker.addEventListener("source-change", (e) => {
      e.stopPropagation();
      if (picker.value != null) this._pendingFollowId = null;
      this._setFollowSource(picker.sourceCtrl);
      this._emitChange();
    });

    const mkSync = (name, text, tooltip) => {
      const prop = `_followSync${name}`;
      const label = document.createElement("label");
      label.className = `wam-check wam-check-compact wam-808-sync-${name.toLowerCase()}-wrap`;
      label.setAttribute("data-tooltip", tooltip);
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = `wam-808-sync-${name.toLowerCase()}`;
      cb.checked = this[prop];
      cb.addEventListener("change", () => {
        this[prop] = cb.checked;
        this._emitChange();
      });
      label.append(cb, ` ${text}`);
      followWrap.appendChild(label);
      return cb;
    };
    this._syncGlideCb = mkSync("Glide", "Sync Glide", "Copy glide/portamento time from the followed synth track.");
    this._syncAttackCb = mkSync(
      "Attack",
      "Sync Attack",
      "Fade in with the followed track: use its Attack instead of the knob here. Tracks without an Attack use the knob.",
    );

    shapeCtrl.appendChild(mkSlider("attack"));
    shapeCtrl.appendChild(mkSlider("decay"));
    shapeCtrl.appendChild(mkSlider("punch"));
    shapeCtrl.appendChild(mkSlider("pitchSweepSemitones"));
    shapeCtrl.appendChild(mkSlider("pitchDecay"));
    shapeCtrl.appendChild(mkSlider("glide"));
    controls.appendChild(shapeEl);

    const { el: charEl, controls: charCtrl } = createSection("Tone & Grit");
    charCtrl.appendChild(mkSlider("tone"));
    charCtrl.appendChild(mkSlider("distortion"));
    charCtrl.appendChild(mkSlider("click"));
    charCtrl.appendChild(mkSlider("subOscMix"));
    controls.appendChild(charEl);

    const { el: octEl, controls: octCtrl } = createSection("Octave");
    octCtrl.appendChild(mkSlider("octaveOffset", { label: "Offset" }));
    octCtrl.appendChild(mkSlider("octaveJumpProb", { label: "Jump Prob" }));
    controls.appendChild(octEl);

    this._buildSequencerSection({ onRandomize: () => this.randomize() });
    this._createSequencer(expanded, color);
  }

  _seqInitOptions(color) {
    return {
      steps: WebAudioSynth808Controls.DEFAULT_PATTERN(),
      noteOptions: scaleNoteOptions(this._rootMidi, this._scaleName, 24, 60),
      probability: true,
      ratchet: true,
      conditions: true,
      color,
    };
  }

  setScale(rootMidi, scaleName) {
    this._rootMidi = rootMidi;
    this._scaleName = scaleName;
    this._seq?.setNoteOptions(scaleNoteOptions(rootMidi, scaleName, 24, 60));
  }

  // ---- Follow (sub layer under another track) ----

  /** Map a followed note into the 808's sub range: C1–B2, before the Octave param. */
  static followNote(midi) {
    let m = midi;
    while (m > 47) m -= 12;
    while (m < 24) m += 12;
    return m;
  }

  /** Playground hook: our own instance id, hidden from the Follow list (and the sidechain picker). */
  setSidechainHostId(id) {
    super.setSidechainHostId?.(id);
    this._hostId = id;
    if (this._followPicker) this._followPicker.excludeId = id;
  }

  /** The followed track's instance id, or null. */
  get followId() {
    return this._followSrc ? (this._followPicker?.value ?? null) : null;
  }

  _setFollowSource(srcCtrl) {
    const next = srcCtrl && srcCtrl !== this ? srcCtrl : null;
    if (next === this._followSrc) return;
    this._onFollowNote ??= (e) => this._playFollowNote(e.detail);
    this._followSrc?.removeEventListener(Events.NOTE_OUT, this._onFollowNote);
    this._followSrc = next;
    this._followSrc?.addEventListener(Events.NOTE_OUT, this._onFollowNote);
    this.toggleAttribute("data-following", !!next);
  }

  _playFollowNote(note) {
    if (!note || note.time == null || !this._instrument || this.sceneSilent) return;
    // Two 808s following each other would loop forever.
    if (WebAudioSynth808Controls._followDepth > 0) return;
    const src = note.notes.length ? Math.min(...note.notes) : this._rootMidi;
    this._instrument._pendingVelocity = typeof note.velocity === "number" ? note.velocity : null;
    if (this._followSyncGlide) {
      const srcInst = this._followSrc?._instrument;
      const g = srcInst?.glide ?? srcInst?.portamento;
      this._instrument._pendingGlide = typeof g === "number" ? g : null;
    } else {
      this._instrument._pendingGlide = null;
    }
    const srcAttack = this._followSyncAttack ? this._followSrc?._instrument?.attack : null;
    this._instrument._pendingAttack = typeof srcAttack === "number" ? srcAttack : null;
    WebAudioSynth808Controls._followDepth++;
    try {
      this._instrument.trigger(WebAudioSynth808Controls.followNote(src), note.duration ?? undefined, note.time);
    } finally {
      // Only for this note, even when it was skipped (a resting track).
      this._instrument._pendingVelocity = this._instrument._pendingGlide = this._instrument._pendingAttack = null;
      WebAudioSynth808Controls._followDepth--;
    }
  }

  /** While following, our own pattern stays silent (the playhead still runs). */
  _runStepSlot(slot, result) {
    if (this._followSrc) return false;
    return super._runStepSlot(slot, result);
  }

  /** Playground hook after a song load: links are restored once every track exists, with remapped ids. */
  restoreLinks({ followId = null } = {}) {
    this._pendingFollowId = followId;
    this._applyPendingFollow();
  }

  _applyPendingFollow() {
    const picker = this._followPicker;
    const id = this._pendingFollowId;
    if (!picker) return;
    if (id == null) {
      picker.value = null;
      this._setFollowSource(null);
      return;
    }
    picker.value = id;
    if (picker.value === id && picker.sourceCtrl) {
      this._pendingFollowId = null;
      this._setFollowSource(picker.sourceCtrl);
    }
  }

  _extendJSON(obj) {
    const id = this.followId;
    if (id != null) obj.followId = id;
    if (this._followSyncGlide) obj.followSyncGlide = true;
    if (this._followSyncAttack) obj.followSyncAttack = true;
  }

  _restoreExtra(obj) {
    // A song load strips followId and calls restoreLinks() later (ids are remapped);
    // a direct fromJSON (undo, duplicate) restores against the live ids.
    if ("followId" in obj) this.restoreLinks({ followId: obj.followId });
    this._followSyncGlide = !!obj.followSyncGlide;
    if (this._syncGlideCb) this._syncGlideCb.checked = this._followSyncGlide;
    this._followSyncAttack = !!obj.followSyncAttack;
    if (this._syncAttackCb) this._syncAttackCb.checked = this._followSyncAttack;
  }

  disconnectedCallback() {
    super.disconnectedCallback?.();
    // Removed track: stop listening. A drag-reorder reconnects synchronously, so keep the link then.
    queueMicrotask(() => {
      if (!this.isConnected) this._setFollowSource(null);
    });
  }
}

WebAudioSynth808Controls._followDepth = 0;

if (typeof document !== "undefined" && !document.querySelector("style[data-wam-808]")) {
  const style = document.createElement("style");
  style.dataset.wam808 = "";
  // Following: the 808's own pattern is muted, so show it that way.
  style.textContent = `
    wam-synth-808-controls[data-following] wam-step-seq,
    wam-synth-808-controls[data-following] wam-piano-roll { opacity: .4; }
    wam-synth-808-controls .wam-808-follow select { min-width: 9em; }
  `;
  document.head.appendChild(style);
}

customElements.define("wam-synth-808-controls", WebAudioSynth808Controls);
