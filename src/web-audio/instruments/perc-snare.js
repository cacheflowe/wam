import WebAudioInstrumentBase from "../global/instrument-base.js";
import "../ui/step-seq.js";
import { WebAudioControlsBase, createSection } from "../ui/controls-base.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/perc-snare.json" with { type: "json" };
import { presetMap } from "../global/presets.js";

/**
 * WebAudioPercSnare — Modern layered snare & clap synth with dual-mode shell body,
 * equal-power tone/noise balance, transient crack, wire buzz, 4-stage formant clap,
 * and saturation drive.
 */
export default class WebAudioPercSnare extends WebAudioInstrumentBase {
  /** Presets live in ../presets/perc-snare.json (written by the dev preset store). */
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  /** trigger() argument layout, for note events (see global/note-event.js). */
  static TRIGGER_ARGS = { trigger: ["velocity", "time"] };
  /** Pattern generator role + note range (see global/pattern-gen.js). */
  static PATTERN_ROLE = "snare";

  /**
   * Param schema (see global/param-schema.js). Single source of truth for the
   * UI, serialization, randomize/mutate, and hardware mapping.
   */
  static PARAMS = [
    { param: "toneWave", label: "Shape", type: "enum", options: ["sine", "triangle", "square"],
      group: "body", role: "wave", priority: 2, rand: { weights: [3, 3, 1] },
      tooltip: "Shell body oscillator waveform." },
    { param: "clapMode", label: "Clap", type: "bool",
      group: "body", role: "body", priority: 3, rand: false,
      tooltip: "Clap mode: staggered 909/CP-style formant bursts." },
    { param: "toneFreq", label: "Tone", min: 80, max: 500, step: 1,
      group: "body", role: "pitch", priority: 1, rand: { min: 155, max: 310 },
      tooltip: "Fundamental shell pitch in Hz." },
    { param: "toneSweep", label: "Sweep", min: 0, max: 300, step: 1,
      group: "body", role: "pitchAmt", priority: 2, rand: { min: 35, max: 165 },
      tooltip: "Initial shell pitch drop in Hz." },
    { param: "toneDecay", label: "T.Decay", min: 0.01, max: 0.35, step: 0.01,
      group: "body", role: "decay", priority: 2, rand: { min: 0.03, max: 0.15 },
      tooltip: "Shell body decay time." },
    { param: "noiseFreq", label: "N.Freq", min: 400, max: 8000, step: 1, scale: "log",
      group: "filter", role: "cutoff", priority: 1, rand: { min: 900, max: 3800 },
      tooltip: "Noise filter center/cutoff frequency." },
    { param: "noiseDecay", label: "N.Decay", min: 0.02, max: 0.6, step: 0.01,
      group: "amp-env", role: "release", priority: 1, rand: { min: 0.07, max: 0.28 },
      tooltip: "Noise snap/clap tail decay time." },
    { param: "noiseSweep", label: "N.Swp", min: 0, max: 1, step: 0.01,
      group: "filter", role: "envAmt", priority: 3, rand: { min: 0, max: 0.55 },
      tooltip: "Filter envelope movement on the noise burst." },
    { param: "noiseMix", label: "Mix", min: 0, max: 1, step: 0.01,
      group: "body", role: "noise", priority: 1, rand: { min: 0.3, max: 0.85 },
      tooltip: "Equal-power balance between shell body (0) and noise crack (1)." },
    { param: "snap", label: "Snap", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "character", role: "click", priority: 2, rand: { min: 0.15, max: 0.75 },
      tooltip: "Fast 4ms stick-attack transient and 3D shell overtone for mix cut." },
    { param: "buzz", label: "Buzz", min: 0, max: 1, step: 0.01,
      group: "character", role: "snap", priority: 2, rand: { min: 0, max: 0.45 },
      tooltip: "Snare wire rattle sustain layer." },
    { param: "drive", label: "Drive", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "character", role: "drive", priority: 2, rand: { min: 0, max: 0.4, bias: 1.8 },
      tooltip: "Soft-clip saturation gluing shell and wires together." },
  ];

  /** Cross-param rules applied after randomize/mutate (see sound-design.js). */
  static constrain(v) {
    if (v.noiseDecay > 0.24 && v.buzz > 0.32) v.buzz = 0.32;
    if (v.toneSweep >= v.toneFreq * 0.85) v.toneSweep = Math.round(v.toneFreq * 0.75);
    return v;
  }

  constructor(ctx, preset = "Default") {
    super(ctx, null);
    this.snap = 0.35;
    this._drive = 0.12;
    this._noiseBuffer = this._buildNoiseBuffer();

    this._driveNode = ctx.createWaveShaper();
    this._driveNode.connect(this._out);
    this._updateDriveCurve(this._drive);

    this.applyPreset(preset);
  }

  _updateDriveCurve(amount) {
    const samples = 512;
    const curve = new Float32Array(samples);
    const k = 1 + amount * 14;
    const norm = Math.tanh(k) * (1 + amount * 0.15);
    for (let i = 0; i < samples; i++) {
      const x = (i / (samples - 1)) * 2 - 1;
      curve[i] = Math.tanh(k * x) / norm;
    }
    this._driveNode.curve = curve;
    this._driveNode.oversample = amount > 0.25 ? "2x" : "none";
  }

  set drive(v) {
    this._drive = v;
    if (this._driveNode) this._updateDriveCurve(v);
  }
  get drive() {
    return this._drive ?? 0;
  }

  _buildNoiseBuffer() {
    const ctx = this.ctx;
    const length = Math.floor(ctx.sampleRate * 0.7);
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  /**
   * @param {number} [velocity]  0–1
   * @param {number} [atTime]    AudioContext time
   */
  trigger(velocity = 1, atTime = 0) {
    const ctx = this.ctx;
    const t = atTime > 0 ? atTime : ctx.currentTime;
    const snapAmt = this.snap ?? 0;
    const driveAmt = this._drive ?? 0;

    // Exact v1 snare/clap path when snap & drive are 0 (existing songs sound identical)
    if (snapAmt <= 0.001 && driveAmt <= 0.001) {
      const legacyToneGain = 1 - this.noiseMix;
      if (legacyToneGain > 0.01) {
        const osc = ctx.createOscillator();
        const amp = ctx.createGain();
        osc.type = this.toneWave || "sine";
        osc.frequency.setValueAtTime(this.toneFreq, t);
        osc.frequency.exponentialRampToValueAtTime(Math.max(1, this.toneFreq - this.toneSweep), t + this.toneDecay * 0.5);
        amp.gain.setValueAtTime(velocity * legacyToneGain, t);
        amp.gain.exponentialRampToValueAtTime(0.001, t + this.toneDecay);
        osc.connect(amp);
        amp.connect(this._out);
        osc.start(t);
        osc.stop(t + this.toneDecay + 0.05);
      }
      if (this.noiseMix > 0.01) {
        if (this.clapMode) {
          for (let i = 0; i < 3; i++) {
            const offset = i * (0.008 + Math.random() * 0.012);
            this._fireLegacyNoiseBurst(velocity * this.noiseMix * 0.8, t + offset);
          }
        } else {
          this._fireLegacyNoiseBurst(velocity * this.noiseMix, t);
        }
      }
      if (this.buzz > 0.01) {
        const buzzNoise = ctx.createBufferSource();
        buzzNoise.buffer = this._noiseBuffer;
        const buzzFilter = ctx.createBiquadFilter();
        buzzFilter.type = "bandpass";
        buzzFilter.frequency.value = 1800;
        buzzFilter.Q.value = 3;
        const buzzAmp = ctx.createGain();
        const buzzDecay = this.noiseDecay * 2.5;
        buzzAmp.gain.setValueAtTime(velocity * this.buzz * 0.5, t + 0.005);
        buzzAmp.gain.exponentialRampToValueAtTime(0.001, t + buzzDecay);
        buzzNoise.connect(buzzFilter);
        buzzFilter.connect(buzzAmp);
        buzzAmp.connect(this._out);
        buzzNoise.start(t);
        buzzNoise.stop(t + buzzDecay + 0.05);
      }
      return this;
    }

    const dest = driveAmt > 0.005 ? this._driveNode : this._out;

    // Equal-power crossfade avoids the -6dB mid-knob energy dip
    const mix = Math.max(0, Math.min(1, this.noiseMix ?? 0.5));
    const toneGain = Math.cos(mix * Math.PI * 0.5);
    const noiseGain = Math.sin(mix * Math.PI * 0.5);

    // ---- 1. Dual-Mode Shell Body (fundamental + 1.58x drum-head overtone) ----
    if (toneGain > 0.01 && !this.clapMode) {
      const targetFreq = Math.max(30, this.toneFreq);
      const startFreq = targetFreq + (this.toneSweep ?? 0);

      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = this.toneWave || "sine";
      osc.frequency.setValueAtTime(startFreq, t);
      osc.frequency.exponentialRampToValueAtTime(targetFreq, t + Math.max(0.008, this.toneDecay * 0.45));
      amp.gain.setValueAtTime(velocity * toneGain * 0.9, t);
      amp.gain.exponentialRampToValueAtTime(0.0008, t + this.toneDecay);
      osc.connect(amp);
      amp.connect(dest);
      osc.start(t);
      osc.stop(t + this.toneDecay + 0.04);

      // Second shell mode (~909 dual-bridged-T overtone) for 3D snare body
      const osc2 = ctx.createOscillator();
      const amp2 = ctx.createGain();
      osc2.type = "triangle";
      osc2.frequency.setValueAtTime(startFreq * 1.58, t);
      osc2.frequency.exponentialRampToValueAtTime(targetFreq * 1.58, t + Math.max(0.006, this.toneDecay * 0.35));
      const d2 = Math.max(0.01, this.toneDecay * 0.65);
      amp2.gain.setValueAtTime(velocity * toneGain * 0.32, t);
      amp2.gain.exponentialRampToValueAtTime(0.0008, t + d2);
      osc2.connect(amp2);
      amp2.connect(dest);
      osc2.start(t);
      osc2.stop(t + d2 + 0.03);
    }

    // ---- 2. Stick / Transient Snap (4ms crisp attack pop) ----
    if (snapAmt > 0.01) {
      const snapNoise = ctx.createBufferSource();
      snapNoise.buffer = this._noiseBuffer;
      const snapBpf = ctx.createBiquadFilter();
      snapBpf.type = "bandpass";
      snapBpf.frequency.value = 2500;
      snapBpf.Q.value = 1.2;
      const snapAmp = ctx.createGain();
      snapAmp.gain.setValueAtTime(velocity * snapAmt * 0.75, t);
      snapAmp.gain.exponentialRampToValueAtTime(0.001, t + 0.006);
      snapNoise.connect(snapBpf);
      snapBpf.connect(snapAmp);
      snapAmp.connect(dest);
      snapNoise.start(t);
      snapNoise.stop(t + 0.012);
    }

    // ---- 3. Noise Snap / 909 Formant Clap ----
    if (noiseGain > 0.01) {
      if (this.clapMode) {
        // Classic 4-tap handclap: 3 tight 10ms flam micro-bursts + resonant tail
        const offsets = [0, 0.010, 0.021];
        for (let i = 0; i < offsets.length; i++) {
          this._fireClapBurst(velocity * noiseGain * 0.75, t + offsets[i], 0.014);
        }
        this._fireClapBurst(velocity * noiseGain * 0.85, t + 0.031, Math.max(0.06, this.noiseDecay));
      } else {
        this._fireNoiseBurst(velocity * noiseGain, t, dest);
      }
    }

    // ---- 4. Snare Wire Buzz (resonant mid-high rattle tail) ----
    if (this.buzz > 0.01) {
      const buzzNoise = ctx.createBufferSource();
      buzzNoise.buffer = this._noiseBuffer;

      const buzzFilter = ctx.createBiquadFilter();
      buzzFilter.type = "bandpass";
      buzzFilter.frequency.value = Math.min(4500, Math.max(1400, this.noiseFreq * 1.15));
      buzzFilter.Q.value = 2.2;

      const buzzAmp = ctx.createGain();
      const buzzDecay = Math.min(0.65, this.noiseDecay * 2.1);
      buzzAmp.gain.setValueAtTime(0.001, t);
      buzzAmp.gain.linearRampToValueAtTime(velocity * this.buzz * 0.5, t + 0.005);
      buzzAmp.gain.exponentialRampToValueAtTime(0.0008, t + buzzDecay);

      buzzNoise.connect(buzzFilter);
      buzzFilter.connect(buzzAmp);
      buzzAmp.connect(dest);
      buzzNoise.start(t);
      buzzNoise.stop(t + buzzDecay + 0.04);
    }

    return this;
  }

  _fireLegacyNoiseBurst(gain, t) {
    const ctx = this.ctx;
    const noise = ctx.createBufferSource();
    noise.buffer = this._noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = this.noiseFreq;
    filter.Q.value = 0.7;
    const sweep = this.noiseSweep ?? 0;
    if (sweep > 0) {
      const peakFreq = this.noiseFreq * (1 + sweep * 3);
      filter.frequency.setValueAtTime(peakFreq, t);
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, this.noiseFreq * 0.5), t + this.noiseDecay);
    }
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(gain, t);
    amp.gain.exponentialRampToValueAtTime(0.001, t + this.noiseDecay);
    noise.connect(filter);
    filter.connect(amp);
    amp.connect(this._out);
    noise.start(t);
    noise.stop(t + this.noiseDecay + 0.05);
  }

  _fireClapBurst(gain, t, decaySec) {
    const ctx = this.ctx;
    const dest = this._drive > 0.005 ? this._driveNode : this._out;
    const noise = ctx.createBufferSource();
    noise.buffer = this._noiseBuffer;

    // Bandpass around vocal/hand resonance (~1.3–2.4 kHz) for meaty claps instead of thin hiss
    const bpf = ctx.createBiquadFilter();
    bpf.type = "bandpass";
    bpf.frequency.value = Math.max(850, Math.min(3400, this.noiseFreq));
    bpf.Q.value = 1.35;

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(gain, t);
    amp.gain.exponentialRampToValueAtTime(0.0008, t + decaySec);

    noise.connect(bpf);
    bpf.connect(amp);
    amp.connect(dest);
    noise.start(t);
    noise.stop(t + decaySec + 0.02);
  }

  _fireNoiseBurst(gain, t, dest) {
    const ctx = this.ctx;
    const noise = ctx.createBufferSource();
    noise.buffer = this._noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = this.noiseFreq;
    filter.Q.value = 0.8;

    const sweep = this.noiseSweep ?? 0;
    if (sweep > 0) {
      const peakFreq = Math.min(14000, this.noiseFreq * (1 + sweep * 2.8));
      filter.frequency.setValueAtTime(peakFreq, t);
      filter.frequency.exponentialRampToValueAtTime(Math.max(120, this.noiseFreq * 0.65), t + this.noiseDecay);
    }

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(gain, t);
    amp.gain.exponentialRampToValueAtTime(0.0008, t + this.noiseDecay);

    noise.connect(filter);
    filter.connect(amp);
    amp.connect(dest);

    noise.start(t);
    noise.stop(t + this.noiseDecay + 0.04);
  }

  /** Trigger the sequence step, handling ratchet subdivisions. */
  triggerSequenceStep(index, s, subTime, subStepDur) {
    this._triggerRatcheted(s, subTime, subStepDur, (t) => this.trigger(0.8, t));
  }
}

// ---- Controls companion component ----

export class WebAudioPercSnareControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioPercSnare.PARAMS);

  static DEFAULT_PATTERN() {
    return Array.from({ length: 16 }, (_, i) => ({
      active: i === 4 || i === 12,
      probability: 1,
      ratchet: 1,
      conditions: "off",
    }));
  }

  constructor() {
    super();
  }

  _defaultColor() {
    return "#f80";
  }
  _defaultTitle() {
    return "Snare";
  }
  _fxTitle() {
    return "Snare FX";
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    const { el: bodyEl, controls: bodySec } = createSection("Shell Body");
    bodySec.appendChild(mkSlider("toneWave"));
    bodySec.appendChild(mkSlider("clapMode"));
    bodySec.appendChild(mkSlider("toneFreq"));
    bodySec.appendChild(mkSlider("toneSweep"));
    bodySec.appendChild(mkSlider("toneDecay"));
    bodySec.appendChild(mkSlider("noiseMix"));
    controls.appendChild(bodyEl);

    const { el: snapEl, controls: snapSec } = createSection("Snap & Wires");
    snapSec.appendChild(mkSlider("snap"));
    snapSec.appendChild(mkSlider("noiseFreq"));
    snapSec.appendChild(mkSlider("noiseDecay"));
    snapSec.appendChild(mkSlider("noiseSweep"));
    snapSec.appendChild(mkSlider("buzz"));
    snapSec.appendChild(mkSlider("drive"));
    controls.appendChild(snapEl);

    // ---- Sequencer ----
    this._buildSequencerSection({ onRandomize: () => this.randomize() });
    this._createSequencer(expanded, color);
  }

  // ---- Subclass hooks ----

  _seqInitOptions(color) {
    return {
      steps: WebAudioPercSnareControls.DEFAULT_PATTERN(),
      probability: true,
      ratchet: true,
      conditions: true,
      color,
    };
  }

  _triggerJam(time, stepDurationSec) {
    this._instrument.trigger(0.8, time);
  }

  // ---- Serialization ----

  _extendJSON(obj) {}

  _restoreExtra(obj) {}
}

customElements.define("wam-perc-snare-controls", WebAudioPercSnareControls);
