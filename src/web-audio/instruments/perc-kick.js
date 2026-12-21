import WebAudioInstrumentBase from "../global/instrument-base.js";
import "../ui/step-seq.js";
import { WebAudioControlsBase, createSection } from "../ui/controls-base.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/perc-kick.json" with { type: "json" };
import { presetMap } from "../global/presets.js";
import { disconnectOnEnded } from "../global/dsp/voice-cleanup.js";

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
    { param: "bodyMode", label: "Mode", type: "enum", options: ["sine", "triangle", "fm", "fold"], legacyDefault: "sine",
      group: "pitch", role: "wave", priority: 2, rand: { weights: [4, 2, 2, 1] },
      tooltip: "Body waveform / synthesis character: sine, triangle, FM knock, or wavefolder." },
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
    { param: "clickTone", label: "ClickHz", min: 800, max: 9000, step: 10, scale: "log", legacyDefault: 2400,
      group: "body", role: "tone", priority: 3, rand: { min: 1100, max: 6500 },
      tooltip: "Beater click bandpass frequency (low = woody thud, high = 909 plastic snap)." },
    { param: "drive", label: "Drive", min: 0, max: 1, step: 0.01,
      group: "character", role: "drive", priority: 2, rand: { min: 0, max: 0.45, bias: 1.8 },
      tooltip: "Analog-style tanh saturation for harmonic weight and grit." },
    { param: "scoop", apply: "live", label: "Scoop", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "filter", role: "body", priority: 3, rand: { min: 0, max: 0.65 },
      tooltip: "Mid-scoop cut around 300 Hz for modern club kick clarity." },
    { param: "tone", apply: "live", label: "Tone", min: 300, max: 16000, step: 10, scale: "log", legacyDefault: 16000,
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
    this.bodyMode = "sine";
    this.punch = 0.45;
    this.body = 0.35;
    this.clickTone = 2400;
    this._scoop = 0;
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

    // Pre-bake asymmetric wavefolder curve for "fold" body mode
    this._foldCurve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * 2 - 1;
      this._foldCurve[i] = Math.sin((x + 0.1 * x * x) * 3.2);
    }

    // Drive waveshaper + optional post-drive tone lowpass + optional club mid-scoop EQ
    this._driveNode = ctx.createWaveShaper();
    this._toneFilter = ctx.createBiquadFilter();
    this._toneFilter.type = "lowpass";
    this._toneFilter.frequency.value = this._tone;
    this._toneFilter.Q.value = 0.6;
    this._scoopFilter = ctx.createBiquadFilter();
    this._scoopFilter.type = "peaking";
    this._scoopFilter.frequency.value = 300;
    this._scoopFilter.Q.value = 1.4;
    this._scoopFilter.gain.value = 0;
    this._scoopFilter.connect(this._out);
    this._syncRouting();
    this._updateDriveCurve(0);
    this.applyPreset(preset);
  }

  _syncRouting() {
    if (!this._driveNode || !this._toneFilter || !this._scoopFilter) return;
    this._driveNode.disconnect();
    this._toneFilter.disconnect();
    const useScoop = this._modScoop || (this._scoop ?? 0) > 0.01;
    const useTone = this._modTone || (this._tone ?? 16000) < 15990;
    const postTone = useScoop ? this._scoopFilter : this._out;
    this._toneFilter.connect(postTone);
    this._driveNode.connect(useTone ? this._toneFilter : postTone);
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
    if (this._toneFilter) this._setLive("tone", "_tone", v);
    this._syncRouting();
  }
  get tone() {
    return this._tone ?? 12000;
  }

  set scoop(v) {
    const s = Math.max(0, Math.min(1, Number(v) || 0));
    this._scoop = s;
    if (this._scoopFilter) this._setLive("scoop", "_scoop", s);
    this._syncRouting();
  }

  /**
   * Live params: the shared post-drive tone / scoop filters. They're bypassed at
   * their neutral values; asking for one as a mod input keeps it in the chain
   * from then on (transparent at 16 kHz / 0 dB), so modulation can reach it.
   */
  _liveParam(param, forKnob = false) {
    if (!this._toneFilter) return null;
    if (param === "tone") {
      if (!forKnob && !this._modTone) { this._modTone = true; this._syncRouting(); }
      return { target: this._toneFilter.frequency };
    }
    if (param === "scoop") {
      if (!forKnob && !this._modScoop) { this._modScoop = true; this._syncRouting(); }
      return { target: this._scoopFilter.gain, map: (v) => -Math.max(0, Math.min(1, v)) * 9 };
    }
    return null;
  }
  get scoop() {
    return this._scoop ?? 0;
  }

  /**
   * @param {number} [velocity]  0–1
   * @param {number} [atTime]    AudioContext time
   */
  trigger(velocity = 1, atTime = 0) {
    const ctx = this.ctx;
    const t = atTime > 0 ? atTime : ctx.currentTime;
    const useToneFilter = (this._tone ?? 16000) < 15990;
    const useScoop = (this._scoop ?? 0) > 0.01;
    const postTone = useScoop ? this._scoopFilter : this._out;
    const cleanOut = useToneFilter ? this._toneFilter : postTone;
    const dest = this._drive > 0 ? this._driveNode : cleanOut;

    const punchAmt = this.punch ?? 0;
    const bodyAmt = this.body ?? 0;
    const mode = this.bodyMode || "sine";

    // Exact v1 voice path when upgraded params are at their legacy defaults
    if (punchAmt <= 0.001 && bodyAmt <= 0.001 && mode === "sine" && !useScoop) {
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
      disconnectOnEnded(osc, amp);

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
        disconnectOnEnded(noiseSrc, clickAmp);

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
        disconnectOnEnded(clickOsc, clickOscAmp);
      }
      return this;
    }

    const endF = Math.max(16, this.endFreq);
    const startF = Math.max(16, this.startFreq);
    const snapTime = 0.006;

    // ---- 1. Fundamental Body (2-stage pitch contour + sustain hold) ----
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = mode === "triangle" ? "triangle" : "sine";

    if (punchAmt > 0.01 && startF >= endF) {
      const snapPeak = Math.min(1400, startF * (1 + punchAmt * 2.4));
      osc.frequency.setValueAtTime(snapPeak, t);
      osc.frequency.exponentialRampToValueAtTime(startF, t + snapTime);
      osc.frequency.exponentialRampToValueAtTime(endF, t + snapTime + this.sweepTime);
    } else {
      osc.frequency.setValueAtTime(startF, t);
      osc.frequency.exponentialRampToValueAtTime(endF, t + this.sweepTime);
    }

    if (mode === "fm") {
      const fmOsc = ctx.createOscillator();
      fmOsc.type = "sine";
      fmOsc.frequency.setValueAtTime(startF * 2.2, t);
      fmOsc.frequency.exponentialRampToValueAtTime(Math.max(20, endF * 2.2), t + 0.025);
      const fmGain = ctx.createGain();
      fmGain.gain.setValueAtTime(startF * 1.4, t);
      fmGain.gain.exponentialRampToValueAtTime(0.001, t + 0.018);
      fmOsc.connect(fmGain);
      fmGain.connect(osc.frequency);
      fmOsc.start(t);
      fmOsc.stop(t + 0.03);
      disconnectOnEnded(fmOsc, fmGain);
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
    let fold = null;
    if (mode === "fold") {
      fold = ctx.createWaveShaper();
      fold.curve = this._foldCurve;
      amp.connect(fold);
      fold.connect(dest);
    } else {
      amp.connect(dest);
    }
    osc.start(t);
    osc.stop(t + this.decay + 0.04);
    disconnectOnEnded(osc, amp, fold);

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
      disconnectOnEnded(warmOsc, warmAmp);
    }

    // ---- 2. Beater Click Transient (focused bandpass noise + woody knock) ----
    if (this.click > 0.01) {
      const clickDur = 0.011;
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = this._clickBuffer;

      const clickBpf = ctx.createBiquadFilter();
      clickBpf.type = "bandpass";
      clickBpf.frequency.value = this.clickTone ?? 2400;
      clickBpf.Q.value = 1.1;

      const clickAmp = ctx.createGain();
      clickAmp.gain.setValueAtTime(velocity * this.click * 0.75, t);
      clickAmp.gain.exponentialRampToValueAtTime(0.001, t + clickDur);

      noiseSrc.connect(clickBpf);
      clickBpf.connect(clickAmp);
      clickAmp.connect(dest);
      noiseSrc.start(t);
      noiseSrc.stop(t + clickDur + 0.01);
      disconnectOnEnded(noiseSrc, clickAmp);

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
      disconnectOnEnded(clickOsc, clickOscAmp);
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
  static SCOPE = false; // drums: one-shot hits, the scope views add little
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
    pitchSec.appendChild(mkSlider("bodyMode"));
    pitchSec.appendChild(mkSlider("startFreq"));
    pitchSec.appendChild(mkSlider("endFreq"));
    pitchSec.appendChild(mkSlider("sweepTime"));
    pitchSec.appendChild(mkSlider("punch"));
    controls.appendChild(pitchEl);

    const { el: bodyEl, controls: bodySec } = createSection("Body & Grit");
    bodySec.appendChild(mkSlider("decay"));
    bodySec.appendChild(mkSlider("body"));
    bodySec.appendChild(mkSlider("click"));
    bodySec.appendChild(mkSlider("clickTone"));
    bodySec.appendChild(mkSlider("drive"));
    bodySec.appendChild(mkSlider("scoop"));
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
