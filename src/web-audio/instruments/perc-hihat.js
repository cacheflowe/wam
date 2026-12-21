import WebAudioInstrumentBase from "../global/instrument-base.js";
import "../ui/step-seq.js";
import { WebAudioControlsBase, createSection } from "../ui/controls-base.js";
import { sliderDefs } from "../global/param-schema.js";
import presetData from "../presets/perc-hihat.json" with { type: "json" };
import { presetMap } from "../global/presets.js";
import { trackParam } from "../global/dsp/param-timeline.js";
import { disconnectOnEnded } from "../global/dsp/voice-cleanup.js";

/**
 * WebAudioPercHihat — Modern 808/909-inspired hi-hat, shaker & cymbal voice.
 *
 * Combines a gain-staged 6-oscillator inharmonic square bank (routed through a
 * metallic bandpass formant) with crisp filtered air noise, variable attack
 * (for crisp ticks through soft shakers), click-free choke, and subtle saturation.
 */
export default class WebAudioPercHihat extends WebAudioInstrumentBase {
  // 808/909/bell inharmonic cymbal ratio banks
  static METAL_RATIOS = [1, 1.4471, 1.617, 1.9265, 2.5028, 2.6637];
  static BANKS = {
    "808": [1, 1.4471, 1.617, 1.9265, 2.5028, 2.6637],
    "909": [1, 1.342, 1.618, 2.091, 2.743, 3.317],
    bell: [1, 1.504, 2.01, 2.99],
  };

  /** Presets live in ../presets/perc-hihat.json (written by the dev preset store). */
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  /** trigger() argument layout, for note events (see global/note-event.js). */
  static TRIGGER_ARGS = { trigger: ["velocity", "time", "open"] };
  /** Pattern generator role + note range (see global/pattern-gen.js). */
  static PATTERN_ROLE = "hat";

  /**
   * Param schema (see global/param-schema.js). Single source of truth for the
   * UI, serialization, randomize/mutate, and hardware mapping.
   */
  static PARAMS = [
    { param: "metalBank", label: "Circuit", type: "enum", options: ["808", "909", "fm", "bell", "lofi"], legacyDefault: "808",
      group: "body", role: "wave", priority: 2, rand: { weights: [4, 3, 2, 1, 2] },
      tooltip: "Metallic source: 808 6-osc, 909 bright cymbal, FM ring, bell perc, or 12-bit lo-fi." },
    { param: "tone", label: "Tone", min: 150, max: 700, step: 1,
      group: "body", role: "pitch", priority: 1, rand: { min: 250, max: 480 },
      tooltip: "Base frequency for the metallic circuit." },
    { param: "spread", label: "Spread", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "body", role: "detune", priority: 2, rand: { min: 0, max: 0.8 },
      tooltip: "Warps metallic oscillator ratios from tight chime to wide trashy wash." },
    { param: "metalMix", label: "Metal", min: 0, max: 1, step: 0.01,
      group: "body", role: "tone", priority: 1, rand: { min: 0.15, max: 0.78 },
      tooltip: "Balance between metallic cymbal bank (1) and air noise (0)." },
    { param: "filterFreq", label: "Freq", min: 2000, max: 16000, step: 1, scale: "log",
      group: "filter", role: "cutoff", priority: 1, rand: { min: 5200, max: 12500 },
      tooltip: "Highpass cutoff frequency. Higher = crisper, lighter." },
    { param: "filterQ", label: "Q", min: 0.1, max: 5, step: 0.1,
      group: "filter", role: "resonance", priority: 2, rand: { min: 0.4, max: 1.8 },
      tooltip: "Filter resonance for metallic focus." },
    { param: "attack", label: "Attack", min: 0, max: 0.06, step: 0.001, legacyDefault: 0,
      group: "amp-env", role: "attack", priority: 2, rand: { min: 0.001, max: 0.018, bias: 2.2 },
      tooltip: "Attack time. 0–1ms = razor tick; 15–40ms = shaker / brushed groove." },
    { param: "decay", label: "Closed", min: 0.01, max: 0.25, step: 0.005,
      group: "amp-env", role: "decay", priority: 1, rand: { min: 0.03, max: 0.1 },
      tooltip: "Closed hat decay time." },
    { param: "openDecay", label: "Open", min: 0.05, max: 0.9, step: 0.01,
      group: "amp-env", role: "release", priority: 2, rand: { min: 0.18, max: 0.48 },
      tooltip: "Open hat decay time (choked cleanly by subsequent hits)." },
    { param: "drive", label: "Crisp", min: 0, max: 1, step: 0.01, legacyDefault: 0,
      group: "character", role: "drive", priority: 2, rand: { min: 0, max: 0.4, bias: 1.8 },
      tooltip: "Harmonic saturation for analog cymbal sizzle and presence." },
  ];

  /** Cross-param rules applied after randomize/mutate (see sound-design.js). */
  static constrain(v) {
    if (v.openDecay < v.decay * 2.5) v.openDecay = Math.min(0.9, Math.round(v.decay * 3 * 100) / 100);
    if (v.attack > v.decay * 0.6) v.attack = Math.max(0.001, Math.round(v.decay * 0.45 * 1000) / 1000);
    return v;
  }

  constructor(ctx, preset = "Default") {
    super(ctx, null);
    this.metalBank = "808";
    this.spread = 0;
    this.attack = 0.001;
    this._drive = 0.15;
    this._noiseBuffer = this._buildNoiseBuffer();
    this._lofiNoiseBuffer = this._buildLofiNoiseBuffer();
    this._activeVoice = null; // { env: ParamTimeline (amp gain), start }
    this.isOpen = false;

    this._driveNode = ctx.createWaveShaper();
    this._driveNode.connect(this._out);
    this._updateDriveCurve(this._drive);

    this.applyPreset(preset);
  }

  _updateDriveCurve(amount) {
    const samples = 512;
    const curve = new Float32Array(samples);
    const k = 1 + amount * 12;
    const norm = Math.tanh(k) * (1 + amount * 0.12);
    for (let i = 0; i < samples; i++) {
      const x = (i / (samples - 1)) * 2 - 1;
      curve[i] = Math.tanh(k * x) / norm;
    }
    this._driveNode.curve = curve;
    this._driveNode.oversample = amount > 0.2 ? "2x" : "none";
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
    const length = Math.floor(ctx.sampleRate * 0.8);
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  _buildLofiNoiseBuffer() {
    const ctx = this.ctx;
    const length = Math.floor(ctx.sampleRate * 0.8);
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let held = 0;
    for (let i = 0; i < length; i++) {
      if (i % 5 === 0) {
        const raw = Math.random() * 2 - 1;
        held = Math.round(raw * 2048) / 2048;
      }
      data[i] = held;
    }
    return buf;
  }

  /**
   * Click-free choke of a ringing hat at `t` (open hat cut by the next hit):
   * holds the level it will actually have at `t`, then fades
   * (see global/dsp/param-timeline.js).
   */
  _chokeOpenHat(t, { to = 0.0001, curve = "linear" } = {}) {
    const prev = this._activeVoice;
    if (!prev) return;
    this._activeVoice = null;
    if (t >= prev.start) prev.env.fadeOut(t, 0.005, { to, curve });
  }

  /**
   * @param {number} [velocity]  0–1
   * @param {number} [atTime]    AudioContext time
   * @param {boolean} [open]     Force open (true) or closed (false). Uses this.isOpen if undefined.
   */
  trigger(velocity = 1, atTime = 0, open) {
    const ctx = this.ctx;
    const t = atTime > 0 ? atTime : ctx.currentTime;
    const isOpen = open !== undefined ? open : this.isOpen;
    const rawAtk = this.attack ?? 0;
    const driveAmt = this._drive ?? 0;
    const bank = this.metalBank || "808";
    const spreadAmt = this.spread ?? 0;

    // Exact v1 hi-hat path when upgraded params are at their legacy defaults
    if (rawAtk <= 0.0001 && driveAmt <= 0.001 && bank === "808" && spreadAmt <= 0.001) {
      const legacyDecay = isOpen ? this.openDecay : this.decay;
      this._chokeOpenHat(t, { to: 0.001, curve: "exponential" });
      const amp = ctx.createGain();
      const env = trackParam(amp.gain);
      env.setValueAtTime(velocity, t);
      env.exponentialRampToValueAtTime(0.001, t + legacyDecay);
      amp.connect(this._out);
      this._activeVoice = isOpen ? { env, start: t } : null;

      const hpf = ctx.createBiquadFilter();
      hpf.type = "highpass";
      hpf.frequency.value = this.filterFreq;
      hpf.Q.value = this.filterQ;
      hpf.connect(amp);

      if (this.metalMix > 0.01) {
        const metalGain = ctx.createGain();
        metalGain.gain.value = this.metalMix;
        metalGain.connect(hpf);
        for (const ratio of WebAudioPercHihat.METAL_RATIOS) {
          const osc = ctx.createOscillator();
          osc.type = "square";
          osc.frequency.value = this.tone * ratio;
          osc.connect(metalGain);
          osc.start(t);
          osc.stop(t + legacyDecay + 0.05);
          disconnectOnEnded(osc, amp);
        }
      }
      const legacyNoiseMix = 1 - this.metalMix;
      if (legacyNoiseMix > 0.01) {
        const noiseGain = ctx.createGain();
        noiseGain.gain.value = legacyNoiseMix;
        noiseGain.connect(hpf);
        const noise = ctx.createBufferSource();
        noise.buffer = this._noiseBuffer;
        const bpf = ctx.createBiquadFilter();
        bpf.type = "bandpass";
        bpf.frequency.value = this.filterFreq;
        bpf.Q.value = this.filterQ * 0.5;
        noise.connect(bpf);
        bpf.connect(noiseGain);
        noise.start(t);
        noise.stop(t + legacyDecay + 0.05);
        disconnectOnEnded(noise, amp);
      }
      return this;
    }

    const vel = Math.max(0.05, Math.min(1, velocity));
    const atk = Math.max(0.001, rawAtk);
    const baseDecay = Math.max(0.01, isOpen ? this.openDecay : this.decay);
    const decay = Math.max(0.01, baseDecay * (0.78 + vel * 0.28));
    const dest = driveAmt > 0.005 ? this._driveNode : this._out;

    this._chokeOpenHat(t);

    const mix = Math.max(0, Math.min(1, this.metalMix ?? 0.5));
    const metalAmt = Math.sin(mix * Math.PI * 0.5);
    const noiseAmt = Math.cos(mix * Math.PI * 0.5);

    const amp = ctx.createGain();
    const env = trackParam(amp.gain);
    env.setValueAtTime(0.0005, t);
    env.linearRampToValueAtTime(velocity, t + atk);
    env.exponentialRampToValueAtTime(0.0005, t + atk + decay);
    amp.connect(dest);
    this._activeVoice = { env, start: t };

    const hpf = ctx.createBiquadFilter();
    hpf.type = "highpass";
    hpf.frequency.value = Math.min(18000, this.filterFreq * (0.78 + vel * 0.32));
    hpf.Q.value = this.filterQ;
    hpf.connect(amp);

    const stopAt = t + atk + decay + 0.04;
    const warpRatio = (r) => (spreadAmt <= 0.001 ? r : 1 + (r - 1) * (0.7 + spreadAmt * 0.8));

    // ---- 1. Metallic cymbal circuit + bandpass body formant ----
    if (metalAmt > 0.01) {
      const metalFormant = ctx.createBiquadFilter();
      metalFormant.type = "bandpass";
      metalFormant.frequency.value = Math.min(11000, Math.max(2400, this.tone * 11));
      metalFormant.Q.value = bank === "bell" ? 1.8 : 0.85;

      const metalGain = ctx.createGain();
      metalGain.gain.value = bank === "lofi" ? metalAmt * 0.9 : metalAmt * 0.26;
      metalFormant.connect(metalGain);
      metalGain.connect(hpf);

      if (bank === "fm") {
        for (const [carR, modR] of [
          [2.1, 1.414],
          [3.4, 2.718],
        ]) {
          const car = ctx.createOscillator();
          const mod = ctx.createOscillator();
          const modGain = ctx.createGain();
          car.type = "sine";
          mod.type = "sine";
          car.frequency.value = this.tone * warpRatio(carR);
          mod.frequency.value = this.tone * warpRatio(modR);
          modGain.gain.value = this.tone * (1.2 + spreadAmt * 1.5);
          mod.connect(modGain);
          modGain.connect(car.frequency);
          car.connect(metalFormant);
          mod.start(t);
          car.start(t);
          mod.stop(stopAt);
          disconnectOnEnded(mod, modGain);
          car.stop(stopAt);
          disconnectOnEnded(car, amp);
        }
      } else if (bank === "lofi") {
        const lofi = ctx.createBufferSource();
        lofi.buffer = this._lofiNoiseBuffer;
        const lofiBpf = ctx.createBiquadFilter();
        lofiBpf.type = "bandpass";
        lofiBpf.frequency.value = Math.min(14000, this.tone * 10);
        lofiBpf.Q.value = 2.2;
        lofi.connect(lofiBpf);
        lofiBpf.connect(metalFormant);
        lofi.start(t);
        lofi.stop(stopAt);
        disconnectOnEnded(lofi, amp);
      } else {
        const ratios = WebAudioPercHihat.BANKS[bank] ?? WebAudioPercHihat.BANKS["808"];
        for (const ratio of ratios) {
          const osc = ctx.createOscillator();
          osc.type = "square";
          osc.frequency.value = this.tone * warpRatio(ratio);
          osc.connect(metalFormant);
          osc.start(t);
          osc.stop(stopAt);
          disconnectOnEnded(osc, amp);
        }
      }
    }

    // ---- 2. Crisp Air Noise Layer ----
    if (noiseAmt > 0.01) {
      const noiseGain = ctx.createGain();
      noiseGain.gain.value = noiseAmt * 1.15;
      noiseGain.connect(hpf);

      const noise = ctx.createBufferSource();
      noise.buffer = this._noiseBuffer;
      const bpf = ctx.createBiquadFilter();
      bpf.type = "bandpass";
      bpf.frequency.value = Math.min(14000, this.filterFreq * 1.15);
      bpf.Q.value = Math.max(0.35, this.filterQ * 0.45);
      noise.connect(bpf);
      bpf.connect(noiseGain);
      noise.start(t);
      noise.stop(stopAt);
      disconnectOnEnded(noise, amp);
    }

    return this;
  }

  /** Trigger the sequence step, handling ratchet subdivisions and open/closed state. */
  triggerSequenceStep(index, s, subTime, subStepDur) {
    const isOpen = s.open ?? false;
    this._triggerRatcheted(s, subTime, subStepDur, (t) => this.trigger(0.7, t, isOpen));
  }
}

// ---- Controls companion component ----

export class WebAudioPercHihatControls extends WebAudioControlsBase {
  static SCOPE = false; // drums: one-shot hits, the scope views add little
  static SLIDER_DEFS = sliderDefs(WebAudioPercHihat.PARAMS);

  static DEFAULT_PATTERN() {
    return Array.from({ length: 16 }, (_, i) => ({
      active: i % 2 === 0,
      probability: 1,
      ratchet: 1,
      conditions: "off",
      open: false,
    }));
  }

  constructor() {
    super();
  }

  _defaultColor() {
    return "#ff0";
  }
  _defaultTitle() {
    return "Hi-Hat";
  }
  _fxTitle() {
    return "HiHat FX";
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    const color = options.color || this._defaultColor();

    const { el: toneEl, controls: toneSec } = createSection("Cymbal & Filter");
    toneSec.appendChild(mkSlider("metalBank"));
    toneSec.appendChild(mkSlider("tone"));
    toneSec.appendChild(mkSlider("spread"));
    toneSec.appendChild(mkSlider("metalMix"));
    toneSec.appendChild(mkSlider("filterFreq"));
    toneSec.appendChild(mkSlider("filterQ"));
    toneSec.appendChild(mkSlider("drive"));
    controls.appendChild(toneEl);

    const { el: envEl, controls: envSec } = createSection("Envelope");
    envSec.appendChild(mkSlider("attack"));
    envSec.appendChild(mkSlider("decay"));
    envSec.appendChild(mkSlider("openDecay"));
    controls.appendChild(envEl);

    // ---- Sequencer ----
    this._buildSequencerSection({ onRandomize: () => this.randomize() });
    this._createSequencer(expanded, color);
  }

  // ---- Subclass hooks ----

  _seqInitOptions(color) {
    return {
      steps: WebAudioPercHihatControls.DEFAULT_PATTERN(),
      probability: true,
      ratchet: true,
      conditions: true,
      openClose: true,
      color,
    };
  }

  _triggerJam(time, stepDurationSec) {
    this._instrument.trigger(0.7, time, false);
  }

  _extendJSON(obj) {}

  _restoreExtra(obj) {}
}

customElements.define("wam-perc-hihat-controls", WebAudioPercHihatControls);
