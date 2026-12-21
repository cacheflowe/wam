import "../ui/slider.js";
import "../ui/step-seq.js";
import { scaleNoteOptions, scaleNotesInRange } from "../global/scales.js";
import WebAudioInstrumentBase from "../global/instrument-base.js";
import { WebAudioControlsBase, createSection } from "../ui/controls-base.js";
import { makeSoftClipCurve } from "../global/dsp/distortion.js";
import { scheduleEnvelope, scheduleHoldEnvelope, releaseHeldEnvelope } from "../global/dsp/envelope.js";
import { trackParam } from "../global/dsp/param-timeline.js";
import { VoiceMod, centsFrom } from "../global/dsp/voice-mod.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/synth-acid.json" with { type: "json" };
import { presetMap } from "../global/presets.js";
import { envelopePolyline, withLength } from "../global/instrument-shapes.js";

/** VCA gate as a fraction of the step, and its release (s). Shared by trigger() and describeEnvelope(). */
const ACID_HOLD = 0.7;
const ACID_RELEASE = 0.05;

/**
 * WebAudioSynthAcid — TB-303-style monophonic acid bass synthesizer.
 *
 * Fire-and-forget voice architecture: each trigger() call creates a fresh
 * oscillator/filter/VCA chain scheduled precisely at `atTime`. Nodes are
 * self-cleaning via osc.onended.
 *
 * Routing convention:
 *   synth.connect(masterGain);          // dry
 *   synth.connect(delayNode);           // or connect to wet send too
 *
 * Usage:
 *   const acid = new WebAudioSynthAcid(ctx, { cutoff: 800, resonance: 20 });
 *   acid.connect(ctx.destination);
 *   acid.trigger(midi, stepDurSec, accent, atTime);
 *   acid.reset(); // clear portamento tracking (call on stop/restart)
 */
export default class WebAudioSynthAcid extends WebAudioInstrumentBase {
  /** Presets live in ../presets/synth-acid.json (written by the dev preset store). */
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  /** trigger() argument layout, for note events (see global/note-event.js). */
  static TRIGGER_ARGS = { trigger: ["notes", "duration", "accent", "time"] };
  /** Pattern generator role + note range (see global/pattern-gen.js). */
  static PATTERN_ROLE = "bass";
  static NOTE_RANGE = [24, 60];
  static PATTERN_ACCENTS = true;

  /** Beat-fraction intervals for the filter LFO rate. */
  static LFO_INTERVALS = [
    { label: "1/4", beats: 1 },
    { label: "1/2", beats: 2 },
    { label: "1 bar", beats: 4 },
  ];

  /**
   * Param schema (see global/param-schema.js). Single source of truth for the
   * UI, serialization, randomize/mutate, and hardware mapping. `rand` ranges
   * are the musically useful sub-ranges a randomize/mutate may land in.
   */
  static PARAMS = [
    // ---- Filter ----
    { param: "cutoff", label: "Cutoff", min: 50, max: 10000, step: 1, scale: "log",
      group: "filter", role: "cutoff", priority: 1, rand: { min: 150, max: 2500 },
      tooltip: "Base filter cutoff. Lower = darker tone." },
    { param: "resonance", label: "Resonance", min: 0.1, max: 30, step: 0.1,
      group: "filter", role: "resonance", priority: 1, rand: { min: 4, max: 24 },
      tooltip: "Filter resonance. High values add a nasal peak at the cutoff." },
    { param: "envMod", label: "Env Mod", min: 0, max: 1, step: 0.01,
      group: "filter", role: "envAmt", priority: 1, rand: { min: 0.2, max: 0.95 },
      tooltip: "How much the envelope opens the filter. Higher = more 'wah'." },
    // ---- Envelope ----
    { param: "decay", label: "Decay", min: 0.01, max: 2, step: 0.01,
      group: "amp-env", role: "decay", priority: 1, rand: { min: 0.08, max: 0.6 },
      tooltip: "Envelope decay time. Sets how quickly the filter closes." },
    { param: "attack", label: "Attack", min: 0.001, max: 0.3, step: 0.001,
      group: "amp-env", role: "attack", priority: 2, rand: { min: 0.001, max: 0.02 },
      tooltip: "Envelope attack time. Short = sharp pluck, long = swell." },
    // ---- Character ----
    { param: "distortion", label: "Distortion", min: 0, max: 1, step: 0.01,
      group: "character", role: "drive", priority: 1, rand: { min: 0, max: 0.5 },
      tooltip: "Waveshaper distortion. Adds harmonic grit to the bass." },
    { param: "portamento", label: "Portamento", min: 0, max: 0.5, step: 0.001, scale: "log",
      group: "pitch", role: "glide", priority: 2, rand: { min: 0, max: 0.08 },
      tooltip: "Slide time between notes. 0 = instant pitch change." },
    // ---- Oscillator ----
    { param: "oscType", label: "Shape", type: "enum", options: ["sawtooth", "square"],
      group: "osc", role: "wave", priority: 1, rand: { weights: [3, 1] },
      tooltip: "Oscillator waveform." },
    { param: "unisonVoices", label: "Unison", min: 1, max: 4, step: 1,
      group: "osc", role: "unison", priority: 3, rand: { min: 1, max: 2 },
      tooltip: "Number of detuned oscillator voices stacked together." },
    { param: "unisonDetune", label: "Detune", min: 0, max: 50, step: 1,
      group: "osc", role: "detune", priority: 2, rand: { min: 0, max: 20 },
      tooltip: "Pitch spread between unison voices in cents." },
    // ---- Filter LFO ----
    { param: "filterLfoActive", label: "Active", type: "bool",
      group: "mod", role: "lfoOn", priority: 3, rand: false,
      tooltip: "Toggle filter cutoff oscillation synced to BPM." },
    { param: "filterLfoLow", label: "Low", min: 50, max: 10000, step: 1, scale: "log",
      group: "mod", role: "lfoLow", priority: 3, rand: { min: 100, max: 1000 },
      tooltip: "Lower bound of the LFO cutoff sweep." },
    { param: "filterLfoHigh", label: "High", min: 50, max: 10000, step: 1, scale: "log",
      group: "mod", role: "lfoHigh", priority: 3, rand: { min: 600, max: 6000 },
      tooltip: "Upper bound of the LFO cutoff sweep." },
    { param: "filterLfoInterval", label: "Rate", type: "enum", options: [1, 2, 4], optionLabels: ["1/4", "1/2", "1 bar"],
      group: "mod", role: "lfoRate", priority: 3, rand: false,
      tooltip: "LFO cycle length as a rhythmic division. Syncs to the current BPM." },
    { param: "filterLfoOffset", label: "Offset", min: 0, max: 15, step: 1,
      group: "mod", role: "lfoPhase", priority: 3, rand: false,
      tooltip: "Phase offset in steps. Shifts where the LFO cycle starts within the loop." },
    // ---- Pitch / sequencing (part-level: excluded from randomize) ----
    { param: "octaveOffset", label: "Octave", min: -2, max: 2, step: 1,
      group: "pitch", role: "octave", priority: 3, rand: false,
      tooltip: "Shift all notes up or down by octaves." },
    { param: "octaveJumpProb", label: "Oct Jump", min: 0, max: 1, step: 0.01,
      group: "seq", role: "octaveJump", priority: 3, rand: false,
      tooltip: "Probability of randomly jumping an octave on each note." },
  ];

  /**
   * Cross-param rules applied after randomize/mutate (see sound-design.js).
   * Keeps rolled sounds from landing in harsh or pointless corners.
   */
  static constrain(v) {
    // Screaming resonance + heavy drive gets harsh and loud fast.
    if (v.resonance > 18 && v.distortion > 0.3) v.distortion = 0.3;
    // A closed filter with no envelope sweep is near-silent mud.
    if (v.cutoff < 300 && v.envMod < 0.4) v.envMod = 0.4;
    // Detune does nothing on a single voice; keep it at 0 so the knob reads honestly.
    if (v.unisonVoices <= 1) v.unisonDetune = 0;
    return v;
  }

  constructor(ctx, preset = "Default") {
    super(ctx, null); // creates ctx + _out but skips preset
    this._cutoffMod = new VoiceMod(ctx); // track LFOs on Cutoff (see _liveParam)
    this._distortion = 0;
    this._distortionCurve = makeSoftClipCurve(0);
    this._lastScheduledFreq = null;
    this._heldVoice = null;
    this.unisonVoices = 1;
    this.unisonDetune = 0;
    this.octaveOffset = 0;
    this.octaveJumpProb = 0;

    // Filter LFO — oscillates cutoff between low/high, synced to BPM
    this.filterLfoActive = false;
    this.filterLfoLow = 100;
    this.filterLfoHigh = 4000;
    this.filterLfoInterval = 4; // beats per full LFO cycle
    this.filterLfoOffset = 0; // phase offset in steps
    this._bpm = 120;
    this._lfoStepPosition = 0; // set by controls on each step tick

    this.applyPreset(preset);
  }

  // ---- Properties ----

  get distortion() {
    return this._distortion;
  }

  set distortion(v) {
    this._distortion = v;
    this._distortionCurve = makeSoftClipCurve(v);
  }

  // ---- Helpers ----

  /** Clear portamento memory — call when stopping/restarting the sequencer. */
  reset() {
    this._lastScheduledFreq = null;
    this.noteOff(null);
  }

  // ---- Playback ----

  /**
   * Mirrors trigger(): the VCA holds for 0.7 of the step (`duration` is the
   * step length) then releases over 50 ms; the filter rises over `attack` and
   * falls exponentially over `decay`, whatever the gate does.
   */
  describeEnvelope({ duration = 0.125 } = {}) {
    return withLength({
      amp: envelopePolyline({ attack: this.attack, decay: 0, sustain: 1, release: ACID_RELEASE, hold: duration * ACID_HOLD }),
      filter: {
        points: envelopePolyline({ attack: this.attack, decay: this.decay, sustain: 0, release: 0, hold: this.attack + this.decay, decayCurve: "exp" }),
        amount: this.envMod,
        unit: "mod",
      },
    });
  }

  /** Mirrors trigger(): fixed lowpass at the LFO-adjusted cutoff, Q = resonance, peak = base·(1 + 4·envMod) (unaccented). */
  describeFilter() {
    const freq = this._effectiveCutoff(this._lfoStepPosition ?? 0);
    return { type: "lowpass", freq, q: this.resonance, peakFreq: Math.min(freq + freq * this.envMod * 4, 18000) };
  }

  /** Compute the effective cutoff given a step position, applying LFO if active. */
  _effectiveCutoff(stepPosition) {
    if (!this.filterLfoActive) return this.cutoff;
    // Convert interval from beats to steps (16th notes = 4 steps per beat)
    const cycleSteps = this.filterLfoInterval * 4;
    const phase = (((stepPosition + this.filterLfoOffset) % cycleSteps) / cycleSteps) * Math.PI * 2;
    const t = (Math.sin(phase) + 1) / 2; // 0..1
    // Logarithmic interpolation between low and high
    const logLow = Math.log(this.filterLfoLow);
    const logHigh = Math.log(this.filterLfoHigh);
    return Math.exp(logLow + t * (logHigh - logLow));
  }

  /**
   * Schedule one note.
   *
   * @param {number} midi        MIDI note number (24–60 typical for acid bass)
   * @param {number} stepDurSec  Duration of one sequencer step in seconds
   * @param {boolean} accent     Accent flag — louder with stronger filter sweep
   * @param {number} atTime      AudioContext scheduled time
   */
  trigger(midi, stepDurSec, accent, atTime) {
    const ctx = this.ctx;
    const shifted = midi + this.octaveOffset * 12 + (Math.random() < this.octaveJumpProb ? 12 : 0);
    const freq = WebAudioInstrumentBase._midiToFreq(shifted);
    const prevFreq = this._lastScheduledFreq;
    this._lastScheduledFreq = freq;

    const dist = ctx.createWaveShaper();
    const filter = ctx.createBiquadFilter();
    const vca = ctx.createGain();

    // Distortion before filter so harmonics get shaped by the cutoff sweep
    dist.curve = this._distortionCurve;

    // Filter envelope
    filter.type = "lowpass";
    filter.Q.value = this.resonance;
    const base = this._effectiveCutoff(this._lfoStepPosition);
    const peak = Math.min(base + base * this.envMod * 4 * (accent ? 1.5 : 1), 18000);
    filter.frequency.setValueAtTime(base, atTime);
    filter.frequency.linearRampToValueAtTime(peak, atTime + this.attack);
    filter.frequency.exponentialRampToValueAtTime(Math.max(base, 30), atTime + this.attack + this.decay);

    // VCA envelope — attack matches filter attack for a unified feel
    const vel = accent ? 1.0 : 0.65;
    const hold = stepDurSec * ACID_HOLD;
    const release = ACID_RELEASE;
    // Attack → hold → release. If the attack outlasts the hold, the release
    // starts from wherever the attack got to (see scheduleEnvelope).
    scheduleEnvelope(vca.gain, {
      start: atTime,
      releaseAt: atTime + hold,
      from: 0.0001,
      peak: vel,
      sustain: vel,
      attack: this.attack,
      decay: 0,
      release,
      curve: "exponential",
    });

    // Create oscillator(s) — unison voices with symmetric detune spread
    const numVoices = Math.max(1, Math.round(this.unisonVoices));
    const voiceGain = 1 / numVoices;
    const oscs = [];

    for (let v = 0; v < numVoices; v++) {
      const osc = ctx.createOscillator();
      osc.type = this.oscType;

      // Detune spread: symmetric around center
      const detuneOffset = numVoices > 1 ? this.unisonDetune * ((v / (numVoices - 1)) * 2 - 1) : 0;
      osc.detune.value = detuneOffset;

      // Portamento: slide from previous note's frequency
      if (this.portamento > 0 && prevFreq !== null && prevFreq !== freq) {
        osc.frequency.setValueAtTime(prevFreq, atTime);
        osc.frequency.exponentialRampToValueAtTime(freq, atTime + this.portamento);
      } else {
        osc.frequency.setValueAtTime(freq, atTime);
      }

      // Per-voice gain for headroom
      if (numVoices > 1) {
        const vGain = ctx.createGain();
        vGain.gain.value = voiceGain;
        osc.connect(vGain);
        vGain.connect(dist);
        osc.onended = () => {
          osc.disconnect();
          vGain.disconnect();
        };
      } else {
        osc.connect(dist);
        osc.onended = () => {
          osc.disconnect();
        };
      }

      osc.start(atTime);
      osc.stop(atTime + hold + release + 0.01);
      oscs.push(osc);
    }

    // Chain: oscs → dist → filter → vca → output
    dist.connect(filter);
    filter.connect(vca);
    vca.connect(this._out);

    const mod = this._cutoffMod.attach(filter.detune);
    // Clean up shared nodes when last voice ends
    oscs[oscs.length - 1].addEventListener("ended", () => {
      dist.disconnect();
      filter.disconnect();
      vca.disconnect();
      mod.disconnect();
    });
  }

  /** Trigger the sequence step, delegating to the instrument. */
  triggerSequenceStep(index, s, time, dur) {
    this._seqTriggerStep(s, time, dur);
  }

  noteOn(midiNote, velocity = 0.85, atTime = 0) {
    const ctx = this.ctx;
    const t = atTime > 0 ? atTime : ctx.currentTime;
    const raw = Array.isArray(midiNote) ? midiNote[0] : midiNote;
    if (this._heldVoice) this._releaseHeldVoice(t, 0.008);

    const shifted = raw + this.octaveOffset * 12;
    const freq = WebAudioInstrumentBase._midiToFreq(shifted);
    const prevFreq = this._lastScheduledFreq;
    this._lastScheduledFreq = freq;

    const dist = ctx.createWaveShaper();
    const filter = ctx.createBiquadFilter();
    const vca = ctx.createGain();
    const vcaParam = trackParam(vca.gain);
    const vel = Math.max(0.1, Math.min(1, velocity));
    const accent = vel >= 0.9;

    dist.curve = this._distortionCurve;
    filter.type = "lowpass";
    filter.Q.value = this.resonance;
    const base = this._effectiveCutoff(this._lfoStepPosition);
    const peak = Math.min(base + base * this.envMod * 4 * (accent ? 1.5 : 1), 18000);
    filter.frequency.setValueAtTime(base, t);
    filter.frequency.linearRampToValueAtTime(peak, t + this.attack);
    filter.frequency.exponentialRampToValueAtTime(Math.max(base, 30), t + this.attack + this.decay);

    scheduleHoldEnvelope(vcaParam, {
      start: t,
      from: 0.0001,
      peak: vel,
      sustain: vel,
      attack: this.attack,
      decay: 0,
      curve: "exponential",
    });

    const numVoices = Math.max(1, Math.round(this.unisonVoices));
    const voiceGain = 1 / numVoices;
    const oscs = [];
    const nodes = [dist, filter, vca, this._cutoffMod.attach(filter.detune)];

    for (let v = 0; v < numVoices; v++) {
      const osc = ctx.createOscillator();
      osc.type = this.oscType;
      const detuneOffset = numVoices > 1 ? this.unisonDetune * ((v / (numVoices - 1)) * 2 - 1) : 0;
      osc.detune.value = detuneOffset;

      if (this.portamento > 0 && prevFreq !== null && prevFreq !== freq) {
        osc.frequency.setValueAtTime(prevFreq, t);
        osc.frequency.exponentialRampToValueAtTime(freq, t + this.portamento);
      } else {
        osc.frequency.setValueAtTime(freq, t);
      }

      if (numVoices > 1) {
        const vGain = ctx.createGain();
        vGain.gain.value = voiceGain;
        osc.connect(vGain);
        vGain.connect(dist);
        nodes.push(vGain);
      } else {
        osc.connect(dist);
      }
      nodes.push(osc);
      osc.start(t);
      oscs.push(osc);
    }

    dist.connect(filter);
    filter.connect(vca);
    vca.connect(this._out);

    this._heldVoice = { key: raw, vcaParam, sources: oscs, nodes };
    return this;
  }

  noteOff(midiNotes = null, atTime = 0) {
    if (!this._heldVoice) return this;
    if (midiNotes != null) {
      const raw = Array.isArray(midiNotes) ? midiNotes : [midiNotes];
      if (!raw.includes(this._heldVoice.key)) return this;
    }
    const t = atTime > 0 ? atTime : this.ctx.currentTime;
    this._releaseHeldVoice(t, 0.05);
    return this;
  }

  _releaseHeldVoice(t, releaseSec = 0.05) {
    const hv = this._heldVoice;
    if (!hv) return;
    this._heldVoice = null;
    const endTime = releaseHeldEnvelope(hv.vcaParam, {
      at: t,
      release: releaseSec,
      to: 0.0001,
      curve: "exponential",
    });
    const stopAt = endTime + 0.02;
    for (const osc of hv.sources) {
      try { osc.stop(stopAt); } catch {}
    }
    const last = hv.sources[hv.sources.length - 1];
    if (last) {
      last.addEventListener("ended", () => {
        for (const n of hv.nodes) {
          try { n.disconnect(); } catch {}
        }
      });
    }
  }


  /**
   * Mod input: Cutoff is set per note (knob and p-locks apply at note start);
   * a track LFO sweeps every sounding voice through the shared VoiceMod, in
   * cents from the knob, into each voice filter's detune.
   */
  _liveParam(param) {
    if (param !== "cutoff") return null;
    return { target: this._cutoffMod.offset, map: (this._cutoffCents ??= centsFrom(() => this.cutoff)) };
  }

  destroy() {
    super.destroy();
    this._cutoffMod?.destroy();
  }

  /** Internal sequencer trigger logic (audio). */
  _seqTriggerStep(s, subTime, subStepDur) {
    this._triggerRatcheted(s, subTime, subStepDur, (t, dur, i) =>
      this.trigger(s.note, dur, s.accent && i === 0, t),
    );
  }

  /** Per-tick hook (see instrument-base onTick): the filter LFO follows the step position. */
  onTick(index) {
    this._lfoStepPosition = index;
  }
}

// ---- Controls companion component ----

/**
 * WebAudioSynthAcidControls — portable control panel for WebAudioSynthAcid.
 *
 * Creates parameter sliders, preset dropdown, SAW/SQR toggle, step sequencer,
 * randomize/note buttons, waveform display, and FX unit.
 *
 * Audio routing: instrument → analyser → fxUnit → controls._out
 *
 * Usage:
 *   const controls = document.createElement("wam-synth-acid-controls");
 *   parent.appendChild(controls);
 *   controls.bind(acid, ctx, { fx: { bpm: 128 } });
 *   controls.setScale(29, "Minor");
 *   controls.connect(masterGain);
 *   // On each sequencer tick:
 *   controls.step(index, time, stepDurationSec);
 */
export class WebAudioSynthAcidControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioSynthAcid.PARAMS);

  static DEFAULT_PATTERN() {
    const notes = [29, 29, 36, 29, 34, 29, 36, 41, 29, 36, 34, 29, 32, 34, 36, 29];
    const active = new Set([0, 2, 4, 6, 7, 9, 11, 12, 14]);
    const accent = new Set([0, 7, 12]);
    return notes.map((note, i) => ({
      active: active.has(i),
      note,
      accent: accent.has(i),
      probability: 1,
      ratchet: 1,
      conditions: "off",
    }));
  }

  constructor() {
    super();
    this._rootMidi = 29;
    this._scaleName = "Minor";
    this._lfoAnimId = null;
  }

  // ---- Base class overrides ----

  _defaultColor() {
    return "#0f0";
  }
  _defaultTitle() {
    return "TB-303 Acid";
  }
  _fxTitle() {
    return "Acid FX";
  }

  _defaultJamKey() {
    return "b";
  }

  _triggerJam(time, stepDurationSec) {
    const notes = scaleNotesInRange(this._rootMidi, this._scaleName, 24, 60);
    if (notes.length) {
      this._instrument.trigger(notes[Math.floor(Math.random() * notes.length)], stepDurationSec, false, time);
    }
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    // ---- Tone ----
    const { el: toneEl, controls: toneCtrl } = createSection("Tone");
    toneCtrl.appendChild(mkSlider("oscType"));

    controls.appendChild(toneEl);

    // ---- Filter ----
    const { el: filterEl, controls: filterCtrl } = createSection("Filter");
    filterCtrl.appendChild(mkSlider("cutoff"));
    filterCtrl.appendChild(mkSlider("resonance"));
    filterCtrl.appendChild(mkSlider("envMod"));
    controls.appendChild(filterEl);

    // ---- Filter LFO ----
    const { el: lfoEl, controls: lfoCtrl } = createSection("Filter LFO");
    lfoCtrl.appendChild(mkSlider("filterLfoActive"));
    lfoCtrl.appendChild(
      mkSlider("filterLfoLow"),
    );
    lfoCtrl.appendChild(
      mkSlider("filterLfoHigh"),
    );
    lfoCtrl.appendChild(mkSlider("filterLfoInterval"));
    lfoCtrl.appendChild(
      mkSlider("filterLfoOffset"),
    );
    controls.appendChild(lfoEl);

    // ---- Envelope ----
    const { el: envEl, controls: envCtrl } = createSection("Envelope");
    envCtrl.appendChild(mkSlider("attack"));
    envCtrl.appendChild(mkSlider("decay"));
    controls.appendChild(envEl);

    // ---- Character ----
    const { el: charEl, controls: charCtrl } = createSection("Character");
    charCtrl.appendChild(mkSlider("distortion"));
    charCtrl.appendChild(mkSlider("portamento"));
    controls.appendChild(charEl);

    // ---- Unison ----
    const { el: unisonEl, controls: unisonCtrl } = createSection("Unison");
    unisonCtrl.appendChild(mkSlider("unisonVoices", { label: "Voices" }));
    unisonCtrl.appendChild(mkSlider("unisonDetune"));
    controls.appendChild(unisonEl);

    // ---- Octave ----
    const { el: octEl, controls: octCtrl } = createSection("Octave");
    octCtrl.appendChild(mkSlider("octaveOffset", { label: "Offset" }));
    octCtrl.appendChild(mkSlider("octaveJumpProb", { label: "Jump Prob" }));
    controls.appendChild(octEl);

    // ---- Sequencer ----
    this._buildSequencerSection({ onRandomize: () => this.randomize() });
    this._createSequencer(expanded, color);
  }

  // ---- Subclass hooks ----

  _seqInitOptions(color) {
    return {
      steps: WebAudioSynthAcidControls.DEFAULT_PATTERN(),
      noteOptions: scaleNoteOptions(this._rootMidi, this._scaleName, 24, 60),
      accent: true,
      probability: true,
      ratchet: true,
      conditions: true,
      color,
    };
  }

  _onStepTick(index) {
    this._instrument.onTick(index);
  }

  // ---- Serialization hooks ----

  _onSliderInput(param, value) {
    super._onSliderInput(param, value);
    // Toggle state/text is handled by the base (schema toggle); just drive the LFO animation.
    if (param === "filterLfoActive") value ? this._startLfoAnim() : this._stopLfoAnim();
  }

  // ---- BPM forwarding ----

  set bpm(v) {
    super.bpm = v;
    if (this._instrument) this._instrument.bpm = v;
  }

  // ---- Filter LFO animation ----

  _startLfoAnim() {
    if (this._lfoAnimId) return;
    const tick = () => {
      if (!this._instrument?.filterLfoActive) {
        this._lfoAnimId = null;
        return;
      }
      // Visual only: move the knob to show the sweep. No knob-input event: that
      // would write the animated value into the saved cutoff and fire
      // controls-change (autosave, mixer/tracker re-render, stream) every frame.
      // Skipped while the tab or the knob isn't visible.
      const knob = this._sliders["cutoff"];
      if (knob?.isConnected && !document.hidden && !knob.closest("[hidden]")) {
        const cutoffVal = this._instrument._effectiveCutoff(this._instrument._lfoStepPosition);
        if (cutoffVal !== this._lfoShownCutoff) {
          this._lfoShownCutoff = cutoffVal;
          knob.value = cutoffVal;
        }
      }
      this._lfoAnimId = requestAnimationFrame(tick);
    };
    this._lfoAnimId = requestAnimationFrame(tick);
  }

  _stopLfoAnim() {
    this._lfoShownCutoff = null;
    const knob = this._sliders?.["cutoff"];
    if (knob && this._instrument) knob.value = this._instrument.cutoff; // back to the baseline
    if (this._lfoAnimId) {
      cancelAnimationFrame(this._lfoAnimId);
      this._lfoAnimId = null;
    }
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._stopLfoAnim();
  }

  /** Check if a step meets its condition (e.g., "1:2" = every other bar). */

  /** Update note options when global scale changes. */
  setScale(rootMidi, scaleName) {
    this._rootMidi = rootMidi;
    this._scaleName = scaleName;
    this._seq?.setNoteOptions(scaleNoteOptions(rootMidi, scaleName, 24, 60));
  }

}

customElements.define("wam-synth-acid-controls", WebAudioSynthAcidControls);
