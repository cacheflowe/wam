import WebAudioInstrumentBase from "../global/instrument-base.js";
import "../ui/step-seq.js";
import { WebAudioControlsBase, createSection } from "../ui/controls-base.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/perc-kick.json" with { type: "json" };
import { presetMap } from "../global/presets.js";

/**
 * WebAudioPercKick — Modern club/electronic kick drum with 2-stage pitch envelope,
 * body sustain hold, woody/beater transient click, saturation drive, and tone shaping.
 *
 * Layers:
 *   1. Body — sine + subtle 2nd-harmonic warmth with fast initial punch snap → sub glide
 *   2. Click — pre-baked bandpass noise + pitched beater transient for mix definition
 *   3. Drive + Tone — oversampled tanh saturation into lowpass tone sculpting
 */
export default class WebAudioPercKick extends WebAudioInstrumentBase {
  /** Presets live in ../presets/perc-kick.json (written by the dev preset store). */
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  /** trigger() argument layout, for note events (see global/note-event.js). */
  static TRIGGER_ARGS = { trigger: ["velocity", "time"] };
  /** Pattern generator role + note range (see global/pattern-gen.js). */
  static PATTERN_ROLE = "kick";

  /**
   * Param schema (see global/param-schema.js). Single source of truth for the
   * UI, serialization, randomize/mutate, and hardware mapping.
   */
  static PARAMS = [
    { param: "startFreq", label: "Start", min: 50, max: 500, step: 1,
      group: "pitch", role: "pitchAmt", priority: 1, rand: { min: 110, max: 260 },
      tooltip: "Body sweep starting frequency in Hz." },
    { param: "endFreq", label: "Sub", min: 24, max: 200, step: 1,
      group: "pitch", role: "pitch", priority: 1, rand: { min: 36, max: 62 },
      tooltip: "Fundamental sub pitch at the end of the sweep." },
    { param: "sweepTime", label: "Sweep", min: 0.01, max: 0.5, step: 0.005,
      group: "pitch", role: "pitchDecay", priority: 1, rand: { min: 0.025, max: 0.13 },
      tooltip: "Duration of the body pitch drop." },
    { param: "punch", label: "Punch", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "pitch", role: "snap", priority: 2, rand: { min: 0.2, max: 0.85 },
      tooltip: "Fast 6ms transient pitch snap for chest-hit knock." },
    { param: "decay", label: "Decay", min: 0.05, max: 1.5, step: 0.01,
      group: "amp-env", role: "decay", priority: 1, rand: { min: 0.2, max: 0.65 },
      tooltip: "Body decay time. Longer = sustaining sub boom." },
    { param: "body", label: "Body", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "amp-env", role: "sustain", priority: 2, rand: { min: 0.15, max: 0.7 },
      tooltip: "Envelope hold & low-mid harmonic fullness before decay." },
    { param: "click", label: "Click", min: 0, max: 1, step: 0.01,
      group: "body", role: "click", priority: 2, rand: { min: 0.05, max: 0.6 },
      tooltip: "Beater transient click amount for top-end attack." },
    { param: "drive", label: "Drive", min: 0, max: 1, step: 0.01,
      group: "character", role: "drive", priority: 2, rand: { min: 0, max: 0.45, bias: 1.8 },
      tooltip: "Analog-style tanh saturation for harmonic weight and grit." },
    { param: "tone", label: "Tone", min: 300, max: 16000, step: 10, scale: "log", legacyDefault: 16000,
      group: "filter", role: "cutoff", priority: 2, rand: { min: 1800, max: 14000 },
      tooltip: "Post-drive lowpass filter cutoff to tame fizz or sculpt dark kicks." },
  ];

  /** Cross-param rules applied after randomize/mutate (see sound-design.js). */
  static constrain(v) {
    if (v.startFreq < v.endFreq * 1.6) v.startFreq = Math.min(500, Math.round(v.endFreq * 2.2));
    if (v.drive > 0.5 && v.tone > 8000) v.tone = 6500;
    return v;
  }

  constructor(ctx, preset = "Default") {
    super(ctx, null);
    this.punch = 0.45;
    this.body = 0.35;
    this._tone = 12000;

    // Pre-bake reusable noise buffers (modern shaped beater + flat white noise for legacy click)
    const noiseLen = Math.max(1, Math.floor(ctx.sampleRate * 0.025));
    this._clickBuffer = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    this._rawNoiseBuffer = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const nd = this._clickBuffer.getChannelData(0);
    const rnd = this._rawNoiseBuffer.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) {
      const w = Math.random() * 2 - 1;
      rnd[i] = w;
      nd[i] = w * Math.pow(1 - i / noiseLen, 1.8);
    }

    // Drive waveshaper + optional post-drive tone lowpass
    this._driveNode = ctx.createWaveShaper();
    this._toneFilter = ctx.createBiquadFilter();
    this._toneFilter.type = "lowpass";
    this._toneFilter.frequency.value = this._tone;
    this._toneFilter.Q.value = 0.6;
    this._toneFilter.connect(this._out);
    this._syncRouting();
    this._updateDriveCurve(0);
    this.applyPreset(preset);
  }

  _syncRouting() {
    if (!this._driveNode || !this._toneFilter) return;
    this._driveNode.disconnect();
    // Bypass _toneFilter completely at max tone (16kHz legacy default)
    if ((this._tone ?? 16000) >= 15990) {
      this._driveNode.connect(this._out);
    } else {
      this._driveNode.connect(this._toneFilter);
    }
  }

  _updateDriveCurve(amount) {
    const samples = 256;
    const curve = new Float32Array(samples);
    const k = 1 + amount * 20;
    for (let i = 0; i < samples; i++) {
      const x = (i / (samples - 1)) * 2 - 1;
      curve[i] = Math.tanh(k * x) / Math.tanh(k);
    }
    this._driveNode.curve = curve;
    this._driveNode.oversample = amount > 0.3 ? "4x" : "none";
  }

  set drive(v) {
    this._drive = v;
    this._updateDriveCurve(v);
  }
  get drive() {
    return this._drive ?? 0;
  }

  set tone(v) {
    this._tone = v;
    if (this._toneFilter) this._toneFilter.frequency.value = v;
    this._syncRouting();
  }
  get tone() {
    return this._tone ?? 12000;
  }

  /**
   * @param {number} [velocity]  0–1
   * @param {number} [atTime]    AudioContext time
   */
  trigger(velocity = 1, atTime = 0) {
    const ctx = this.ctx;
    const t = atTime > 0 ? atTime : ctx.currentTime;
    const useToneFilter = (this._tone ?? 16000) < 15990;
    const cleanOut = useToneFilter ? this._toneFilter : this._out;
    const dest = this._drive > 0 ? this._driveNode : cleanOut;

    const punchAmt = this.punch ?? 0;
    const bodyAmt = this.body ?? 0;

    // Exact v1 voice path when punch & body are 0 (existing songs sound identical)
    if (punchAmt <= 0.001 && bodyAmt <= 0.001) {
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(this.startFreq, t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, this.endFreq), t + this.sweepTime);
      amp.gain.setValueAtTime(velocity, t);
      amp.gain.exponentialRampToValueAtTime(0.001, t + this.decay);
      osc.connect(amp);
      amp.connect(dest);
      osc.start(t);
      osc.stop(t + this.decay + 0.05);

      if (this.click > 0.01) {
        const clickDur = 0.008;
        const noiseSrc = ctx.createBufferSource();
        noiseSrc.buffer = this._rawNoiseBuffer;
        const clickHpf = ctx.createBiquadFilter();
        clickHpf.type = "highpass";
        clickHpf.frequency.value = 2000;
        const clickAmp = ctx.createGain();
        clickAmp.gain.setValueAtTime(velocity * this.click * 0.6, t);
        clickAmp.gain.exponentialRampToValueAtTime(0.001, t + clickDur);
        noiseSrc.connect(clickHpf);
        clickHpf.connect(clickAmp);
        clickAmp.connect(dest);
        noiseSrc.start(t);
        noiseSrc.stop(t + clickDur + 0.01);

        const clickOsc = ctx.createOscillator();
        clickOsc.type = "triangle";
        clickOsc.frequency.value = this.startFreq * 3;
        const clickOscAmp = ctx.createGain();
        clickOscAmp.gain.setValueAtTime(velocity * this.click * 0.4, t);
        clickOscAmp.gain.exponentialRampToValueAtTime(0.001, t + clickDur * 0.7);
        clickOsc.connect(clickOscAmp);
        clickOscAmp.connect(dest);
        clickOsc.start(t);
        clickOsc.stop(t + clickDur + 0.01);
      }
      return this;
    }

    const endF = Math.max(16, this.endFreq);
    const startF = Math.max(16, this.startFreq);
    const snapTime = 0.006;

    // ---- 1. Fundamental Body (2-stage pitch contour + sustain hold) ----
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = "sine";

    if (punchAmt > 0.01 && startF >= endF) {
      const snapPeak = Math.min(1400, startF * (1 + punchAmt * 2.4));
      osc.frequency.setValueAtTime(snapPeak, t);
      osc.frequency.exponentialRampToValueAtTime(startF, t + snapTime);
      osc.frequency.exponentialRampToValueAtTime(endF, t + snapTime + this.sweepTime);
    } else {
      osc.frequency.setValueAtTime(startF, t);
      osc.frequency.exponentialRampToValueAtTime(endF, t + this.sweepTime);
    }

    // Tiny 1.5ms anti-click attack, hold stage for chest/sub weight, then exponential decay
    const holdDur = bodyAmt * Math.min(0.085, this.decay * 0.35);
    amp.gain.setValueAtTime(0.001, t);
    amp.gain.linearRampToValueAtTime(velocity, t + 0.0015);
    if (holdDur > 0.003) {
      amp.gain.setValueAtTime(velocity * 0.94, t + 0.0015 + holdDur);
    }
    amp.gain.exponentialRampToValueAtTime(0.0008, t + this.decay);

    osc.connect(amp);
    amp.connect(dest);
    osc.start(t);
    osc.stop(t + this.decay + 0.04);

    // Subtle 2nd-harmonic warmth layer so sub kicks translate on small speakers
    if (bodyAmt > 0.15) {
      const warmOsc = ctx.createOscillator();
      const warmAmp = ctx.createGain();
      warmOsc.type = "triangle";
      warmOsc.frequency.setValueAtTime(startF * 1.5, t);
      warmOsc.frequency.exponentialRampToValueAtTime(endF * 2, t + this.sweepTime * 0.8);
      const warmDur = Math.min(this.decay * 0.45, 0.18);
      warmAmp.gain.setValueAtTime(velocity * bodyAmt * 0.16, t);
      warmAmp.gain.exponentialRampToValueAtTime(0.0008, t + warmDur);
      warmOsc.connect(warmAmp);
      warmAmp.connect(dest);
      warmOsc.start(t);
      warmOsc.stop(t + warmDur + 0.02);
    }

    // ---- 2. Beater Click Transient (focused bandpass noise + woody knock) ----
    if (this.click > 0.01) {
      const clickDur = 0.011;
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = this._clickBuffer;

      const clickBpf = ctx.createBiquadFilter();
      clickBpf.type = "bandpass";
      clickBpf.frequency.value = 2600;
      clickBpf.Q.value = 1.1;

      const clickAmp = ctx.createGain();
      clickAmp.gain.setValueAtTime(velocity * this.click * 0.75, t);
      clickAmp.gain.exponentialRampToValueAtTime(0.001, t + clickDur);

      noiseSrc.connect(clickBpf);
      clickBpf.connect(clickAmp);
      clickAmp.connect(dest);
      noiseSrc.start(t);
      noiseSrc.stop(t + clickDur + 0.01);

      const clickOsc = ctx.createOscillator();
      clickOsc.type = "triangle";
      clickOsc.frequency.setValueAtTime(Math.min(2400, startF * 3.2), t);
      clickOsc.frequency.exponentialRampToValueAtTime(Math.max(80, startF * 0.9), t + clickDur * 0.8);
      const clickOscAmp = ctx.createGain();
      clickOscAmp.gain.setValueAtTime(velocity * this.click * 0.45, t);
      clickOscAmp.gain.exponentialRampToValueAtTime(0.001, t + clickDur * 0.8);
      clickOsc.connect(clickOscAmp);
      clickOscAmp.connect(dest);
      clickOsc.start(t);
      clickOsc.stop(t + clickDur + 0.01);
    }

    return this;
  }

  /** Trigger the sequence step, handling ratchet subdivisions. */
  triggerSequenceStep(index, s, subTime, subStepDur) {
    this._triggerRatcheted(s, subTime, subStepDur, (t) => this.trigger(0.9, t));
  }
}

// ---- Controls companion component ----

export class WebAudioPercKickControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioPercKick.PARAMS);

  static DEFAULT_PATTERN() {
    return Array.from({ length: 16 }, (_, i) => ({
      active: i === 0 || i === 8,
      probability: 1,
      ratchet: 1,
      conditions: "off",
    }));
  }

  constructor() {
    super();
  }

  _defaultColor() {
    return "#f44";
  }
  _defaultTitle() {
    return "Kick";
  }
  _fxTitle() {
    return "Kick FX";
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    const { el: pitchEl, controls: pitchSec } = createSection("Pitch & Punch");
    pitchSec.appendChild(mkSlider("startFreq"));
    pitchSec.appendChild(mkSlider("endFreq"));
    pitchSec.appendChild(mkSlider("sweepTime"));
    pitchSec.appendChild(mkSlider("punch"));
    controls.appendChild(pitchEl);

    const { el: bodyEl, controls: bodySec } = createSection("Body & Grit");
    bodySec.appendChild(mkSlider("decay"));
    bodySec.appendChild(mkSlider("body"));
    bodySec.appendChild(mkSlider("click"));
    bodySec.appendChild(mkSlider("drive"));
    bodySec.appendChild(mkSlider("tone"));
    controls.appendChild(bodyEl);

    // ---- Sequencer ----
    this._buildSequencerSection({ onRandomize: () => this.randomize() });
    this._createSequencer(expanded, color);
  }

  // ---- Subclass hooks ----

  _seqInitOptions(color) {
    return {
      steps: WebAudioPercKickControls.DEFAULT_PATTERN(),
      probability: true,
      ratchet: true,
      conditions: true,
      color,
    };
  }

  _triggerJam(time, stepDurationSec) {
    this._instrument.trigger(0.9, time);
  }

  // ---- Serialization ----

  _extendJSON(obj) {}

  _restoreExtra(obj) {}
}

customElements.define("wam-perc-kick-controls", WebAudioPercKickControls);
