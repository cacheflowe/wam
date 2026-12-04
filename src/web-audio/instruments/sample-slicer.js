import WebAudioInstrumentBase from "../global/instrument-base.js";
import { loadSample, buildReverseBuffer, sampleLabelFromFile, isAudioFile, readFileAsDataUri } from "../global/sample-utils.js";
import { sliderDefs } from "../global/param-schema.js";
import { presetMap } from "../global/presets.js";
import { recordAction } from "../global/undo-recorder.js";
import { Events } from "../global/events.js";
import "../ui/step-seq.js";
import "../ui/waveform.js";
import "../ui/level-meter.js";
import "../ui/knob.js";
import "../ui/slider.js";
import "../fx/fx-unit.js";
import { WebAudioControlsBase, createSection, createCtrl, enumStack } from "../ui/controls-base.js";
import presetData from "../presets/sample-slicer.json" with { type: "json" };

export const SLICER_BASE_MIDI = 48; // C3: aligns 1:1 with Launchkey Mini MK3 default octave

function bufferDuration(buf) {
  if (!buf) return 0;
  if (Number.isFinite(buf.duration) && buf.duration > 0) return buf.duration;
  const len = Number(buf.length) || 0;
  const sr = Number(buf.sampleRate) || 44100;
  return len > 0 ? len / sr : 0;
}

function computePeaks(buffer, bins = 256) {
  const out = new Float32Array(bins);
  if (!buffer || !buffer.length || typeof buffer.getChannelData !== "function") return out;
  const data = buffer.getChannelData(0);
  if (!data || !data.length) return out;
  const step = Math.max(1, Math.floor(data.length / bins));
  for (let b = 0; b < bins; b++) {
    const start = b * step;
    const end = Math.min(data.length, start + step);
    let peak = 0;
    for (let i = start; i < end; i++) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
    out[b] = peak;
  }
  return out;
}

let slicerCssInjected = false;
function injectSlicerCSS() {
  if (slicerCssInjected || typeof document === "undefined") return;
  slicerCssInjected = true;
  const style = document.createElement("style");
  style.id = "wam-slicer-css";
  style.textContent = /* css */ `
    .wam-slicer-stage {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-bottom: 6px;
      padding: 6px;
      background: #0d0f14;
      border: 1px solid #222634;
      border-radius: 5px;
      transition: border-color 120ms ease, background 120ms ease;
    }
    .wam-slicer-stage[data-drop-hover] {
      border-color: var(--slider-accent, #4f8);
      background: color-mix(in srgb, var(--slider-accent, #4f8) 10%, #0d0f14);
    }
    .wam-slicer-wave-wrap {
      position: relative;
      width: 100%;
      height: 54px;
      background: #07080c;
      border: 1px solid #1b1f2c;
      border-radius: 4px;
      overflow: hidden;
      cursor: pointer;
      touch-action: manipulation;
    }
    .wam-slicer-wave {
      display: block;
      width: 100%;
      height: 100%;
    }
    .wam-slicer-empty {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: monospace;
      font-size: 0.7rem;
      color: #6b7280;
      pointer-events: none;
    }
    .wam-slicer-pads {
      display: grid;
      grid-template-columns: repeat(8, minmax(0, 1fr));
      gap: 3px;
    }
    .wam-slicer-pads[data-cols="4"] {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
    .wam-slicer-pad {
      font-family: monospace;
      font-size: 0.68rem;
      line-height: 1;
      height: 24px;
      min-height: 24px;
      padding: 0 2px;
      margin: 0;
      border-radius: 3px;
      border: 1px solid #282d3e;
      background: #141722;
      color: #9aa4bf;
      cursor: pointer;
      user-select: none;
      -webkit-user-select: none;
      touch-action: manipulation;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background 60ms, border-color 60ms, color 60ms;
    }
    .wam-slicer-pad:hover {
      border-color: var(--slider-accent, #4f8);
      color: #e5e7eb;
    }
    .wam-slicer-pad[data-beat] {
      border-color: color-mix(in srgb, var(--slider-accent, #4f8) 40%, #282d3e);
      color: #cbd5e1;
    }
    .wam-slicer-pad[data-active] {
      background: var(--slider-accent, #4f8);
      border-color: var(--slider-accent, #4f8);
      color: #081014;
      font-weight: 700;
      transition: none;
    }
    @media (pointer: coarse), (max-width: 640px) {
      .wam-slicer-pads {
        grid-template-columns: repeat(4, minmax(0, 1fr));
      }
      .wam-slicer-pad {
        height: 28px;
        min-height: 28px;
      }
    }
  `;
  document.head.appendChild(style);
}

/**
 * WebAudioSampleSlicer — step-sequenced breakbeat chopper.
 *
 * Divides a loaded loop buffer into `slices` (4 / 8 / 16 / 32) equal segments and
 * maps sequential MIDI notes (`SLICER_BASE_MIDI` = 48 = C3 → Slice 1, 49 → Slice 2, …)
 * to individual slices. Each trigger plays only its bounded slice (with click-free
 * micro-fades and optional choke) and stops cleanly at the slice boundary instead of
 * continuing through the rest of the loop.
 */
export default class WebAudioSampleSlicer extends WebAudioInstrumentBase {
  static BASE_MIDI = SLICER_BASE_MIDI;
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);
  static TRIGGER_ARGS = { trigger: ["notes", "duration", "velocity", "time"] };
  static PATTERN_ROLE = "slicer";
  static NOTE_RANGE = [SLICER_BASE_MIDI, SLICER_BASE_MIDI + 15];

  static PARAMS = [
    {
      param: "slices", label: "Slices", type: "enum", options: [4, 8, 16, 32],
      optionLabels: ["4", "8", "16", "32"],
      group: "seq", role: "lfoRate", priority: 1, rand: false,
      tooltip: "Number of equal slices across the loop.",
    },
    {
      param: "bars", label: "Bars", type: "enum", options: [0, 0.5, 1, 2, 4, 8],
      optionLabels: ["Auto", "1/2", "1", "2", "4", "8"],
      group: "seq", role: "ratio", priority: 2, rand: false,
      tooltip: "Loop bar length used for BPM sync (Auto detects from filename or length).",
    },
    {
      param: "tempoSync", label: "Sync", type: "bool",
      group: "seq", role: "lfoOn", priority: 2, rand: false,
      tooltip: "Match loop playback speed to the song BPM.",
    },
    {
      param: "choke", label: "Choke", type: "bool",
      group: "seq", role: "voices", priority: 2, rand: false,
      tooltip: "Cut the previous slice when a new slice triggers.",
    },
    {
      param: "gate", label: "Length", min: 0.1, max: 2, step: 0.01,
      group: "amp-env", role: "gate", priority: 1, rand: { min: 0.4, max: 1.2 },
      tooltip: "Slice length multiplier (<1 = tight staccato chop, >1 = overlaps until choked).",
    },
    {
      param: "attack", label: "Atk", min: 0.001, max: 0.08, step: 0.001,
      group: "amp-env", role: "attack", priority: 2, rand: { min: 0.001, max: 0.015, bias: 2 },
      tooltip: "Micro fade-in at slice start to avoid clicks.",
    },
    {
      param: "release", label: "Rel", min: 0.003, max: 0.25, step: 0.001,
      group: "amp-env", role: "release", priority: 1, rand: { min: 0.005, max: 0.08, bias: 1.5 },
      tooltip: "Fade-out tail at the end of each slice.",
    },
    {
      param: "pitch", label: "Pitch", min: -12, max: 12, step: 0.1,
      group: "pitch", role: "pitch", priority: 1, rand: { min: -5, max: 5 },
      tooltip: "Repitch slices in semitones (-12 to +12).",
    },
    {
      param: "reverseChance", label: "Reverse", min: 0, max: 1, step: 0.01,
      group: "character", role: "drive", priority: 2, rand: { min: 0, max: 0.35, bias: 2 },
      tooltip: "Probability of playing a slice reversed.",
    },
    {
      param: "boost", label: "Boost", min: 0.25, max: 4, step: 0.05, legacyDefault: 1,
      group: "character", role: "level", priority: 1, rand: false,
      tooltip: "Sample level boost before channel-strip volume.",
    },
  ];

  constructor(ctx, preset = "Default") {
    super(ctx, null);

    this._samples = new Map(); // key → { buffer, reverseBuffer, label, detectedBars, peaks }
    this._catalog = new Map(); // key → { url, label, dataUri? }
    this._loadingPromises = new Map();
    this._pools = []; // [{ id, label, files: [{ label, file }] }]
    this._activePool = null;
    this._sampleKeys = [];
    this._activeSampleKey = null;
    this._activeVoices = [];
    this.lastTriggeredSlice = -1;

    // Part & slice defaults
    this.slices = 16;
    this.bars = 0; // 0 = Auto
    this.tempoSync = true;
    this.choke = true;
    this.gate = 1.0;

    // Preset sound defaults
    this.attack = 0.002;
    this.release = 0.012;
    this.pitch = 0;
    this.reverseChance = 0;
    this.boost = 1.3;
    this._bpm = 120;

    this.applyPreset(preset);
  }

  get noteRange() {
    const n = Math.max(1, Number(this.slices) || 16);
    return [SLICER_BASE_MIDI, SLICER_BASE_MIDI + n - 1];
  }

  // ---- Sample & Pool Loading ----

  _parseBars(url, bufDur = 0) {
    const legacyMatch = /_loop_(\d+)_/i.exec(url ?? "");
    if (legacyMatch) {
      const steps = parseInt(legacyMatch[1], 10);
      if (Number.isFinite(steps) && steps > 0) return steps / 4;
    }
    const stepMatch = /(?:^|[-_.])loop[-_](\d+)(?=\.[^.]+$|[-_.]|$)/i.exec(url ?? "");
    if (stepMatch) {
      const steps = parseInt(stepMatch[1], 10);
      if (Number.isFinite(steps) && steps > 0) return steps / 4;
    }
    if (bufDur > 0) {
      const est = Math.pow(2, Math.round(Math.log2(Math.max(0.5, bufDur / 2))));
      return Math.max(0.5, Math.min(8, est));
    }
    return 1;
  }

  async loadSample(url, label, key = url) {
    const buffer = await loadSample(this.ctx, url);
    const reverseBuffer = buildReverseBuffer(this.ctx, buffer);
    const sampleKey = key || url;
    const detectedBars = this._parseBars(sampleKey, bufferDuration(buffer));
    const peaks = computePeaks(buffer, 256);
    this._samples.set(sampleKey, {
      buffer,
      reverseBuffer,
      label: label || sampleKey,
      detectedBars,
      peaks,
    });
    if (!this._sampleKeys.includes(sampleKey)) this._sampleKeys.push(sampleKey);
    if (!this._activeSampleKey) this._activeSampleKey = sampleKey;
    this.dispatchEvent(new CustomEvent("sample-loaded", { detail: { key: sampleKey } }));
    return sampleKey;
  }

  registerSamples(basePath, files, { selectFirst = true, selectKey = null } = {}) {
    this._sampleKeys = [];
    for (const { label, file } of files || []) {
      const key = (basePath ?? "") + file;
      const existingDataUri = this._catalog.get(key)?.dataUri ?? null;
      this._catalog.set(key, {
        url: existingDataUri || key,
        label: label || key,
        ...(existingDataUri ? { dataUri: existingDataUri } : {}),
      });
      if (!this._sampleKeys.includes(key)) this._sampleKeys.push(key);
    }
    const target = selectKey && this._sampleKeys.includes(selectKey)
      ? selectKey
      : selectFirst
        ? (this._sampleKeys[0] ?? null)
        : null;
    this._activeSampleKey = null;
    if (target) this.selectSample(target);
  }

  getSampleDataUri(key) {
    return this._catalog.get(key)?.dataUri ?? null;
  }

  setSampleDataUri(key, dataUri) {
    if (!key || typeof dataUri !== "string" || !dataUri.startsWith("data:")) return;
    const prev = this._catalog.get(key);
    const label = prev?.label || sampleLabelFromFile(decodeURIComponent(key.split("/").pop() || key));
    this._catalog.set(key, { url: dataUri, label, dataUri });
    if (prev && prev.url !== dataUri) this._samples.delete(key);
  }

  ensureSampleLoaded(key) {
    if (!key) return Promise.resolve(null);
    if (this._samples.has(key)) return Promise.resolve(key);
    if (this._loadingPromises.has(key)) return this._loadingPromises.get(key);
    const entry = this._catalog.get(key);
    if (!entry) return Promise.resolve(null);

    const p = this.loadSample(entry.url, entry.label, key)
      .catch((err) => {
        console.warn(`[BreakSlicer] Failed to load "${key}":`, err);
        return null;
      })
      .finally(() => {
        this._loadingPromises.delete(key);
      });
    this._loadingPromises.set(key, p);
    return p;
  }

  setPools(pools, initialPoolId = null) {
    this._pools = Array.isArray(pools) ? pools : [];
    if (this._pools.length === 0) return false;
    const targetId = this._pools.some((p) => p.id === initialPoolId) ? initialPoolId : this._pools[0].id;
    return this.selectPool(targetId);
  }

  selectPool(poolId, { selectKey = null } = {}) {
    const pool = this._pools.find((p) => p.id === poolId);
    if (!pool) return false;
    this._activePool = pool.id;
    this.registerSamples("", pool.files, { selectFirst: true, selectKey });
    return true;
  }

  selectSample(key) {
    if (this._samples.has(key)) {
      this._activeSampleKey = key;
      this.dispatchEvent(new CustomEvent("sample-loaded", { detail: { key } }));
      return Promise.resolve(key);
    }
    if (this._catalog.has(key)) {
      this._activeSampleKey = key;
      return this.ensureSampleLoaded(key);
    }
    return Promise.resolve(null);
  }

  registerExternalSample(key, label = null, dataUri = null) {
    if (!key) return Promise.resolve(null);
    const resolvedDataUri =
      typeof dataUri === "string" && dataUri.startsWith("data:")
        ? dataUri
        : key.startsWith("data:")
          ? key
          : null;
    const sourceUrl = resolvedDataUri || key;
    const cleanLabel = label || sampleLabelFromFile(decodeURIComponent(key.split("/").pop() || key));
    const prev = this._catalog.get(key);
    if (!prev || (resolvedDataUri && prev.dataUri !== resolvedDataUri)) {
      this._catalog.set(key, {
        url: sourceUrl,
        label: prev?.label || cleanLabel,
        ...(resolvedDataUri ? { dataUri: resolvedDataUri } : {}),
      });
      if (resolvedDataUri && prev?.url !== resolvedDataUri) {
        this._samples.delete(key);
      }
    }
    if (!this._sampleKeys.includes(key)) {
      this._sampleKeys.push(key);
    }
    return this.selectSample(key);
  }

  stepSample(dir = 1) {
    const n = this._sampleKeys.length;
    if (!n) return null;
    const cur = Math.max(0, this._sampleKeys.indexOf(this._activeSampleKey));
    const next = this._sampleKeys[(cur + dir + n) % n];
    this.selectSample(next);
    return next;
  }

  getRandomSample() {
    if (this._sampleKeys.length === 0) return null;
    const key = this._sampleKeys[Math.floor(Math.random() * this._sampleKeys.length)];
    if (!this._samples.has(key)) this.ensureSampleLoaded(key);
    const decoded = this._samples.get(key);
    const label = decoded?.label ?? this._catalog.get(key)?.label ?? key;
    return { ...(decoded || {}), label, key };
  }

  get loaded() {
    return this._samples.size > 0 || this._catalog.size > 0;
  }
  get pools() {
    return this._pools;
  }
  get activePool() {
    return this._activePool;
  }
  get sampleKeys() {
    return this._sampleKeys;
  }
  get activeSampleKey() {
    return this._activeSampleKey;
  }
  get activeEntry() {
    return this._activeSampleKey ? (this._samples.get(this._activeSampleKey) ?? null) : null;
  }
  get activeBuffer() {
    return this.activeEntry?.buffer ?? null;
  }
  get activePeaks() {
    return this.activeEntry?.peaks ?? null;
  }
  get detectedBars() {
    return this.activeEntry?.detectedBars ?? 1;
  }
  get effectiveBars() {
    return this.bars > 0 ? this.bars : this.detectedBars;
  }
  get originalBpm() {
    const entry = this.activeEntry;
    const dur = bufferDuration(entry?.buffer);
    if (!dur) return 120;
    return (this.effectiveBars * 4 * 60) / dur;
  }
  get playbackRate() {
    const pitchRate = Math.pow(2, (this.pitch || 0) / 12);
    const entry = this.activeEntry;
    const tempoRate = this.tempoSync && entry ? (this.bpm || 120) / this.originalBpm : 1;
    return Math.max(0.1, Math.min(8, tempoRate * pitchRate));
  }

  // ---- Slice Mapping & Bounded Trigger ----

  midiToSlice(midi) {
    const n = Math.max(1, Number(this.slices) || 16);
    if (!Number.isFinite(midi)) return 0;
    const raw = Math.round(midi) - SLICER_BASE_MIDI;
    return ((raw % n) + n) % n;
  }

  sliceToMidi(sliceIdx) {
    const n = Math.max(1, Number(this.slices) || 16);
    const idx = (((sliceIdx | 0) % n) + n) % n;
    return SLICER_BASE_MIDI + idx;
  }

  quarterSliceIndex(slot) {
    const n = Math.max(1, Number(this.slices) || 16);
    const s = ((slot | 0) % 4 + 4) % 4;
    return Math.floor((s * n) / 4);
  }

  _chokeActiveVoices(atTime) {
    const t = Math.max(0, atTime ?? this.ctx.currentTime);
    for (const v of this._activeVoices) {
      try {
        v.gain.gain.cancelScheduledValues(t);
        v.gain.gain.setValueAtTime(v.gain.gain.value, t);
        v.gain.gain.linearRampToValueAtTime(0.0001, t + 0.004);
        v.source.stop(t + 0.006);
      } catch {
        // already stopped
      }
    }
    this._activeVoices = [];
  }

  /**
   * Play a single slice of the active loop buffer and stop cleanly at its end.
   *
   * @param {number|number[]|null} midi  Target MIDI note (`48` = slice 0, `49` = slice 1, ...)
   * @param {number|null} duration       Optional max duration in seconds (e.g. ratchet subdivision)
   * @param {number} velocity            0..1
   * @param {number} atTime              AudioContext scheduled time
   * @param {{ reverse?: boolean|null, sliceIndex?: number|null }} [opts]
   */
  trigger(midi, duration = null, velocity = 0.85, atTime = 0, { reverse = null, sliceIndex = null } = {}) {
    if (!this.loaded) return this;
    const note = Array.isArray(midi) ? midi[0] : midi;
    const entry = this.activeEntry;
    if (!entry) {
      if (this._activeSampleKey) this.ensureSampleLoaded(this._activeSampleKey);
      return this;
    }

    const bufDur = bufferDuration(entry.buffer);
    if (bufDur <= 0) return this;

    const n = Math.max(1, Number(this.slices) || 16);
    const sliceIdx = sliceIndex != null
      ? (((sliceIndex | 0) % n) + n) % n
      : this.midiToSlice(note);

    const sliceBufDur = bufDur / n;
    const rate = this.playbackRate;
    const isRev = reverse != null ? !!reverse : (this.reverseChance > 0 && Math.random() < this.reverseChance);
    const sourceBuf = isRev ? entry.reverseBuffer : entry.buffer;
    const offset = isRev
      ? Math.max(0, (n - 1 - sliceIdx) * sliceBufDur)
      : sliceIdx * sliceBufDur;

    const targetBufLen = Math.min(sliceBufDur * (this.gate ?? 1), Math.max(0.005, bufDur - offset));
    let realDur = targetBufLen / rate;
    if (duration != null && Number.isFinite(duration) && duration > 0) {
      realDur = Math.min(realDur, duration);
    }
    realDur = Math.max(0.01, realDur);

    const t = Math.max(0, atTime || this.ctx.currentTime);
    if (this.choke) this._chokeActiveVoices(t);

    const source = this.ctx.createBufferSource();
    source.buffer = sourceBuf;
    source.playbackRate.setValueAtTime(rate, t);

    const env = this.ctx.createGain();
    const peak = Math.max(0.001, Math.min(1, velocity) * (this.boost ?? 1));
    const atk = Math.min(this.attack ?? 0.002, realDur * 0.4);
    const rel = Math.min(this.release ?? 0.012, Math.max(0.003, realDur - atk));
    const fadeStart = Math.max(t + atk, t + realDur - rel);

    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(peak, t + atk);
    env.gain.setValueAtTime(peak, fadeStart);
    env.gain.linearRampToValueAtTime(0.0001, t + realDur);

    source.connect(env);
    env.connect(this._out);

    source.start(t, offset);
    source.stop(t + realDur + 0.005);

    const voice = { source, gain: env };
    this._activeVoices.push(voice);
    source.onended = () => {
      const idx = this._activeVoices.indexOf(voice);
      if (idx !== -1) this._activeVoices.splice(idx, 1);
      try {
        source.disconnect();
        env.disconnect();
      } catch {
        // ignore
      }
    };

    this.lastTriggeredSlice = sliceIdx;
    this.dispatchEvent(
      new CustomEvent("slice-trigger", {
        detail: { slice: sliceIdx, time: t, duration: realDur, reverse: isRev },
      }),
    );
    return this;
  }

  triggerSlice(sliceIdx, duration = null, velocity = 0.9, atTime = 0, opts = {}) {
    return this.trigger(this.sliceToMidi(sliceIdx), duration, velocity, atTime, { ...opts, sliceIndex: sliceIdx });
  }

  triggerSequenceStep(index, s, subTime, subStepDur) {
    const ratchet = s.ratchet ?? 1;
    const hitDur = ratchet > 1 ? (subStepDur / ratchet) * 0.9 : null;
    this._triggerRatcheted(s, subTime, subStepDur, (t) => {
      const vel = (s.accent ? 1.0 : 0.85) * (s.velocity ?? 1);
      this.trigger(s.note ?? SLICER_BASE_MIDI, hitDur, vel, t);
    });
  }

  stop(atTime) {
    this._chokeActiveVoices(atTime ?? this.ctx.currentTime);
  }

  reset() {
    this.stop();
  }
}

// ---- Controls companion component ----

export class WebAudioSampleSlicerControls extends WebAudioControlsBase {
  static SLIDER_DEFS = sliderDefs(WebAudioSampleSlicer.PARAMS);

  static DEFAULT_PATTERN(slices = 16) {
    const n = Math.max(1, Number(slices) || 16);
    return Array.from({ length: 16 }, (_, i) => ({
      active: true,
      note: SLICER_BASE_MIDI + (i % n),
      accent: i % 4 === 0,
      probability: 1,
      ratchet: 1,
      conditions: "",
    }));
  }

  constructor() {
    super();
    this._poolWrap = null;
    this._poolSelect = null;
    this._fileSelect = null;
    this._waveCanvas = null;
    this._waveWrap = null;
    this._waveEmpty = null;
    this._padsWrap = null;
    this._padEls = [];
    this._stripJamBtns = [];
    this._pendingJamSlice = null;
    this._pendingRestore = null;
    this._activeSlice = -1;
    this._sliceFlashTimers = [];
    this._onSampleLoaded = () => this._drawWaveform();
    this._onSliceTrigger = (e) => this._schedulePadFlash(e.detail);
  }

  // ---- Identity hooks ----

  _defaultColor() {
    return "#4f8";
  }
  _defaultTitle() {
    return "Break Slicer";
  }
  _fxTitle() {
    return "Slicer FX";
  }

  // ---- Public capabilities for Launchpad / Launchkey / Tracker ----

  get sliceCount() {
    return Math.max(1, Number(this._instrument?.slices) || 16);
  }

  get jamSlotCount() {
    return 4;
  }

  get jamSlotLabels() {
    return [0, 1, 2, 3].map((i) => `S${(this._instrument?.quarterSliceIndex(i) ?? i * 4) + 1}`);
  }

  get hasPresets() {
    return (this._instrument?.sampleKeys?.length ?? 0) > 0;
  }

  get bpm() {
    return this._instrument?.bpm ?? 120;
  }

  set bpm(v) {
    super.bpm = v;
    if (this._instrument) this._instrument.bpm = v;
  }

  sliceToMidi(sliceIdx) {
    return this._instrument ? this._instrument.sliceToMidi(sliceIdx) : SLICER_BASE_MIDI + (sliceIdx | 0);
  }

  resolveSliceMidi(rawMidi) {
    if (!this._instrument) return SLICER_BASE_MIDI;
    return this._instrument.sliceToMidi(this._instrument.midiToSlice(rawMidi));
  }

  formatStepNote(midi) {
    const idx = this._instrument ? this._instrument.midiToSlice(midi) : Math.max(0, Math.round(midi) - SLICER_BASE_MIDI);
    return `S${String(idx + 1).padStart(2, "0")}`;
  }

  stepPreset(dir = 1) {
    const next = this._instrument?.stepSample(dir);
    if (next && this._fileSelect) {
      this._fileSelect.value = next;
      this._auditionIfRunning(next);
      this._emitChange();
    }
  }

  jamSlot(subIndex) {
    const slice = this._instrument?.quarterSliceIndex(subIndex) ?? ((subIndex | 0) * 4);
    this._pendingJamSlice = slice;
    this._queueJam();
  }

  triggerSlice(sliceIdx, velocity = 0.9) {
    if (!this._instrument?.loaded) return;
    if (this._ctx?.state === "suspended") this._ctx.resume();
    const when = (this._ctx?.currentTime ?? 0) + 0.005;
    this._instrument.triggerSlice(sliceIdx, null, velocity, when);
  }

  _triggerJam(time, _stepDurationSec) {
    if (!this._instrument?.loaded) return;
    const slice = this._pendingJamSlice ?? 0;
    this._pendingJamSlice = null;
    this._instrument.triggerSlice(slice, null, 0.92, time);
  }

  _onStepTick(_index, _time, stepDurationSec) {
    if (!this._instrument) return;
    const liveBpm = this.clock?.bpm ?? (stepDurationSec > 0 ? 15 / stepDurationSec : null);
    if (liveBpm && Number.isFinite(liveBpm)) this._instrument.bpm = liveBpm;
  }

  // ---- Channel strip quick-jam buttons (4 quarter slices) ----

  _buildStripActions(strip) {
    strip.setAttribute("data-jam-slots", "4");
    this._stripJamBtns = [];
    for (let i = 0; i < 4; i++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wam-jam-btn";
      btn.textContent = String(i + 1);
      btn.addEventListener("pointerdown", (e) => {
        if (e.button === 0) this.jamSlot(i);
      });
      btn.addEventListener("click", (e) => {
        if (e.detail === 0) this.jamSlot(i);
      });
      strip.appendChild(btn);
      this._stripJamBtns.push(btn);
    }
    this._refreshStripJamTooltips();
  }

  _refreshStripJamTooltips() {
    this._stripJamBtns.forEach((btn, i) => {
      const slice = this._instrument?.quarterSliceIndex(i) ?? i * 4;
      btn.title = `Jam Slice ${slice + 1} (next step, or instant when stopped)`;
    });
  }

  // ---- Build controls ----

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    injectSlicerCSS();
    const color = options.color || this._defaultColor();
    if (options.fx?.bpm) this._instrument.bpm = options.fx.bpm;

    this._instrument.removeEventListener("sample-loaded", this._onSampleLoaded);
    this._instrument.removeEventListener("slice-trigger", this._onSliceTrigger);
    this._instrument.addEventListener("sample-loaded", this._onSampleLoaded);
    this._instrument.addEventListener("slice-trigger", this._onSliceTrigger);

    // ---- Sample section ----
    const { el: sampleEl, controls: sampleCtrl } = createSection("Sample");

    this._poolWrap = createCtrl("Pool", { tooltip: "Loop pool (Breaks / Perc / Vocals)." });
    this._poolSelect = document.createElement("select");
    this._poolSelect.className = "wam-select";
    this._poolSelect.addEventListener("change", () => {
      this._applyPoolSelection(this._poolSelect.value);
      this._emitChange();
    });
    this._poolWrap.appendChild(this._poolSelect);
    this._poolWrap.hidden = true;

    const fileWrap = createCtrl("Loop", { tooltip: "Select breakbeat or loop. Drop any audio file onto the waveform." });
    this._fileSelect = document.createElement("select");
    this._fileSelect.className = "wam-select";
    this._fileSelect.style.cssText = "flex:1 1 auto;min-width:0;";

    const fileRow = document.createElement("div");
    fileRow.className = "wam-preset-row";
    fileRow.style.cssText = "display:flex;gap:.25rem;align-items:stretch;";
    const mkStepBtn = (label, dir, title) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.className = "wam-action-btn wam-preset-step";
      b.title = title;
      b.style.cssText = "flex:0 0 auto;padding:0 .4rem;";
      b.addEventListener("click", () => this.stepPreset(dir));
      return b;
    };
    fileRow.append(mkStepBtn("◀", -1, "Previous loop"), this._fileSelect, mkStepBtn("▶", 1, "Next loop"));

    this._fileSelect.addEventListener("change", () => {
      const val = this._fileSelect.value;
      this._instrument.selectSample(val);
      this._auditionIfRunning(val);
      this._emitChange();
    });
    fileWrap.appendChild(fileRow);

    sampleCtrl.appendChild(enumStack(this._poolWrap, fileWrap));

    const actionWrap = createCtrl("Actions", { tooltip: "Pick a random loop or reset to a straight 1→N slice sequence." });
    const actionRow = document.createElement("div");
    actionRow.style.cssText = "display:flex;gap:.25rem;";
    const pickBtn = document.createElement("button");
    pickBtn.type = "button";
    pickBtn.className = "wam-wave-btn";
    pickBtn.textContent = "PICK";
    pickBtn.title = "Pick a random loop from the active pool";
    pickBtn.addEventListener("click", () => {
      if (!this._instrument?.loaded) return;
      const sample = this._instrument.getRandomSample();
      if (sample) {
        this._instrument.selectSample(sample.key);
        this._fileSelect.value = sample.key;
        this._auditionIfRunning(sample.key);
        this._emitChange();
      }
    });
    const straightBtn = document.createElement("button");
    straightBtn.type = "button";
    straightBtn.className = "wam-wave-btn";
    straightBtn.textContent = "1→N";
    straightBtn.title = "Reset pattern to straight sequential slices (1..N)";
    straightBtn.addEventListener("click", () => this.resetStraightPattern());
    actionRow.append(pickBtn, straightBtn);
    actionWrap.appendChild(actionRow);
    sampleCtrl.appendChild(actionWrap);
    this._wireAudioDrop(sampleEl);
    controls.appendChild(sampleEl);

    // ---- Slice section ----
    const { el: sliceEl, controls: sliceCtrl } = createSection("Slice");
    sliceCtrl.appendChild(enumStack(mkSlider("slices"), mkSlider("bars")));
    sliceCtrl.appendChild(mkSlider("tempoSync"));
    sliceCtrl.appendChild(mkSlider("choke"));
    controls.appendChild(sliceEl);

    // ---- Shape section ----
    const { el: shapeEl, controls: shapeCtrl } = createSection("Shape");
    shapeCtrl.appendChild(mkSlider("gate"));
    shapeCtrl.appendChild(mkSlider("attack"));
    shapeCtrl.appendChild(mkSlider("release"));
    controls.appendChild(shapeEl);

    // ---- Pitch & Mix section ----
    const { el: pitchEl, controls: pitchCtrl } = createSection("Pitch & Mix");
    pitchCtrl.appendChild(mkSlider("pitch"));
    pitchCtrl.appendChild(mkSlider("reverseChance"));
    pitchCtrl.appendChild(mkSlider("boost"));
    controls.appendChild(pitchEl);

    // ---- Interactive Waveform + Slice Pad Stage (above the step grid) ----
    const stage = document.createElement("div");
    stage.className = "wam-slicer-stage";
    this._wireAudioDrop(stage);

    this._waveWrap = document.createElement("div");
    this._waveWrap.className = "wam-slicer-wave-wrap";
    this._waveWrap.title = "Click any slice to trigger it, or drop a WAV/MP3/OGG loop here";
    this._waveCanvas = document.createElement("canvas");
    this._waveCanvas.className = "wam-slicer-wave";
    this._waveEmpty = document.createElement("div");
    this._waveEmpty.className = "wam-slicer-empty";
    this._waveEmpty.textContent = "Loading loop… (or drop audio file)";
    this._waveWrap.append(this._waveCanvas, this._waveEmpty);

    this._waveWrap.addEventListener("pointerdown", (e) => {
      if (e.button > 0) return;
      const rect = this._waveWrap.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width - 1, e.clientX - rect.left));
      const slice = rect.width > 0 ? Math.floor((x / rect.width) * this.sliceCount) : 0;
      this.triggerSlice(slice, 0.92);
    });

    this._padsWrap = document.createElement("div");
    this._padsWrap.className = "wam-slicer-pads";
    stage.append(this._waveWrap, this._padsWrap);
    expanded.appendChild(stage);

    // ---- Sequencer Speed + Step Grid ----
    this._buildSequencerSection({
      onRandomize: () => this.randomize(),
    });
    this._createSequencer(expanded, color);

    // Populate pools / files
    if (Array.isArray(options.pools) && options.pools.length > 0) {
      this.setSamplePools(options.pools, options.initialPool ?? null);
    } else if (options.files) {
      this._populateFileOptions(options.files);
      this._instrument.registerSamples(options.basePath ?? "", options.files);
    }

    this._rebuildSlicePads();
    this._drawWaveform();
    this._refreshStripJamTooltips();
  }

  _wireAudioDrop(targetEl) {
    if (!targetEl) return;
    targetEl.addEventListener("dragover", (e) => {
      const items = [...(e.dataTransfer?.items ?? [])];
      const files = [...(e.dataTransfer?.files ?? [])];
      const hasAudio = files.some(isAudioFile) || items.some((it) => it.kind === "file");
      if (!hasAudio) return;
      e.preventDefault();
      e.stopPropagation();
      targetEl.setAttribute("data-drop-hover", "");
    });
    targetEl.addEventListener("dragleave", () => {
      targetEl.removeAttribute("data-drop-hover");
    });
    targetEl.addEventListener("drop", async (e) => {
      targetEl.removeAttribute("data-drop-hover");
      const file = [...(e.dataTransfer?.files ?? [])].find(isAudioFile);
      if (!file) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        const dataUri = await readFileAsDataUri(file);
        await this.loadEmbeddedSample(file.name, dataUri);
      } catch (err) {
        console.warn("[BreakSlicer] Failed to read dropped audio file:", err);
      }
    });
  }

  _sliceNoteOptions(count = this.sliceCount) {
    return Array.from({ length: count }, (_, i) => [`S${i + 1}`, SLICER_BASE_MIDI + i]);
  }

  _rebuildSlicePads() {
    if (!this._padsWrap) return;
    const n = this.sliceCount;
    this._padsWrap.innerHTML = "";
    this._padsWrap.dataset.cols = n === 4 ? "4" : "8";
    this._padEls = [];
    for (let i = 0; i < n; i++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wam-slicer-pad";
      btn.dataset.slice = String(i);
      btn.textContent = `S${i + 1}`;
      btn.title = `Slice ${i + 1} (MIDI ${SLICER_BASE_MIDI + i})`;
      if (i % Math.max(1, n / 4) === 0) btn.setAttribute("data-beat", "");
      btn.addEventListener("pointerdown", (e) => {
        if (e.button === 0) this.triggerSlice(i, 0.92);
      });
      btn.addEventListener("click", (e) => {
        if (e.detail === 0) this.triggerSlice(i, 0.92);
      });
      this._padsWrap.appendChild(btn);
      this._padEls.push(btn);
    }
  }

  _drawWaveform() {
    const canvas = this._waveCanvas;
    if (!canvas) return;
    const peaks = this._instrument?.activePeaks ?? null;
    if (this._waveEmpty) this._waveEmpty.hidden = !!peaks;

    const w = Math.max(240, canvas.clientWidth || 320);
    const h = Math.max(44, canvas.clientHeight || 54);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;

    const ctx2d = canvas.getContext?.("2d");
    if (!ctx2d) return;

    ctx2d.clearRect(0, 0, w, h);
    const n = this.sliceCount;
    const sliceW = w / n;
    const accent = this._color || "#4f8";

    if (this._activeSlice >= 0 && this._activeSlice < n) {
      ctx2d.save();
      ctx2d.globalAlpha = 0.22;
      ctx2d.fillStyle = accent;
      ctx2d.fillRect(this._activeSlice * sliceW, 0, sliceW, h);
      ctx2d.restore();
    }

    if (peaks && peaks.length > 0) {
      const mid = h / 2;
      ctx2d.fillStyle = accent;
      const barW = w / peaks.length;
      for (let i = 0; i < peaks.length; i++) {
        const amp = Math.max(0.03, peaks[i]) * (h * 0.44);
        ctx2d.fillRect(i * barW, mid - amp, Math.max(1, barW - 0.5), amp * 2);
      }
    }

    ctx2d.strokeStyle = "rgba(255,255,255,0.22)";
    ctx2d.lineWidth = 1;
    ctx2d.font = "9px monospace";
    ctx2d.fillStyle = "rgba(255,255,255,0.55)";
    for (let i = 0; i < n; i++) {
      const x = Math.round(i * sliceW) + 0.5;
      if (i > 0) {
        ctx2d.beginPath();
        ctx2d.moveTo(x, 0);
        ctx2d.lineTo(x, h);
        ctx2d.stroke();
      }
      if (n <= 16 || i % 2 === 0) {
        ctx2d.fillText(String(i + 1), i * sliceW + 3, 10);
      }
    }
  }

  _schedulePadFlash({ slice, time }) {
    const idx = slice | 0;
    const nowSec = this._ctx?.currentTime ?? 0;
    const delayMs = Math.max(0, Math.min(500, ((time ?? nowSec) - nowSec) * 1000));
    const t = setTimeout(() => {
      this._activeSlice = idx;
      this._padEls.forEach((el, i) => el.toggleAttribute("data-active", i === idx));
      this._drawWaveform();
      const offTimer = setTimeout(() => {
        if (this._activeSlice === idx) {
          this._activeSlice = -1;
          this._padEls[idx]?.removeAttribute("data-active");
          this._drawWaveform();
        }
      }, 110);
      this._sliceFlashTimers.push(offTimer);
    }, delayMs);
    this._sliceFlashTimers.push(t);
  }

  disconnectedCallback() {
    super.disconnectedCallback?.();
    for (const t of this._sliceFlashTimers) clearTimeout(t);
    this._sliceFlashTimers = [];
  }

  _onSliderInput(param, value) {
    super._onSliderInput(param, value);
    if (param === "slices") {
      this._onSlicesChanged({ normalizeSteps: true });
    }
  }

  _onSlicesChanged({ normalizeSteps = true } = {}) {
    const n = this.sliceCount;
    if (this._seq) {
      this._seq.setNoteOptions(this._sliceNoteOptions(n));
      if (normalizeSteps && this._instrument?.steps?.length) {
        const normalized = this._instrument.steps.map((s) => ({
          ...s,
          note: this.resolveSliceMidi(s.note ?? SLICER_BASE_MIDI),
        }));
        this._instrument.steps = normalized;
        this._syncPatternEdit();
      }
    }
    this._rebuildSlicePads();
    this._drawWaveform();
    this._refreshStripJamTooltips();
  }

  resetStraightPattern() {
    if (!this._seq || !this._instrument) return;
    const name = this._seqPanel?.editedPatternName?.() ?? "A";
    const before = this._evolveSnapshot?.(name);
    const straight = WebAudioSampleSlicerControls.DEFAULT_PATTERN(this.sliceCount);
    if (this._seqPanel?.patterns?.[name]) {
      this._writePatternSteps(name, straight);
    } else {
      this._instrument.steps = straight;
    }
    this.evolver?.userEdited(name);
    const after = this._evolveSnapshot?.(name);
    if (before && after && JSON.stringify(before) !== JSON.stringify(after)) {
      recordAction({
        label: "Straight Chop",
        display: `1→${this.sliceCount}`,
        undo: () => this._restoreEvolveState(name, before),
        redo: () => this._restoreEvolveState(name, after),
        valid: () => !!(this.evolver && this._seqPanel?.patterns?.[name]),
      });
    }
    this._emitChange();
  }

  // ---- Sample / Pool Selection ----

  _auditionIfRunning(key) {
    const ctx = this._instrument?.ctx;
    if (!ctx || ctx.state !== "running") return;
    this._instrument.ensureSampleLoaded(key).then((loadedKey) => {
      if (loadedKey && this._instrument?.activeSampleKey === loadedKey) {
        this._instrument.triggerSlice(0, null, 0.85, ctx.currentTime);
      }
    });
  }

  _populateFileOptions(files) {
    if (!this._fileSelect) return;
    this._fileSelect.innerHTML = "";
    for (const { label, file } of files || []) {
      const opt = document.createElement("option");
      opt.value = file;
      opt.textContent = label;
      this._fileSelect.appendChild(opt);
    }
  }

  _applyPoolSelection(poolId, { selectKey = null } = {}) {
    const pools = this._instrument?.pools ?? [];
    const pool = pools.find((p) => p.id === poolId) ?? pools[0];
    if (!pool) return false;
    this._instrument.selectPool(pool.id, { selectKey });
    if (this._poolSelect) this._poolSelect.value = pool.id;
    this._populateFileOptions(pool.files);
    if (this._fileSelect && this._instrument.activeSampleKey) {
      this._fileSelect.value = this._instrument.activeSampleKey;
    }
    return true;
  }

  setSamplePools(pools, preferredPoolId = null) {
    if (!this._instrument || !Array.isArray(pools) || pools.length === 0) return;
    const savedPool = this._pendingRestore?.pool || this._instrument.activePool || preferredPoolId;
    const savedFile = this._pendingRestore?.file || this._fileSelect?.value || "";
    const savedFileData = this._pendingRestore?.fileData ?? this._instrument.getSampleDataUri(savedFile) ?? null;

    this._instrument.setPools(pools, savedPool);
    if (this._poolSelect) {
      this._poolSelect.innerHTML = "";
      for (const p of pools) {
        const opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = `${p.label} (${p.files.length})`;
        this._poolSelect.appendChild(opt);
      }
    }
    if (this._poolWrap) this._poolWrap.hidden = pools.length <= 1;

    const match = this._findMatchingSample(pools, savedPool, savedFile);
    const targetPool = match?.poolId ?? (pools.some((p) => p.id === savedPool) ? savedPool : (preferredPoolId ?? pools[0].id));
    if (match?.file && savedFileData) {
      this._instrument.setSampleDataUri(match.file, savedFileData);
    }
    this._applyPoolSelection(targetPool, { selectKey: match?.file ?? null });
    if (!match && savedFile) {
      const label = sampleLabelFromFile(decodeURIComponent(savedFile.split("/").pop() || savedFile));
      this._ensureSelectOption(this._fileSelect, savedFile, label);
      this._instrument.registerExternalSample(savedFile, label, savedFileData);
    }
  }

  setSampleFiles(files) {
    if (!Array.isArray(files) || !this._instrument) return;
    const pools = this._instrument.pools;
    if (pools.length > 0) {
      const activeId = this._instrument.activePool || pools[0].id;
      const updated = pools.map((p) => (p.id === activeId ? { ...p, files } : p));
      this.setSamplePools(updated, activeId);
    } else {
      this._populateFileOptions(files);
      this._instrument.registerSamples("", files, { selectFirst: true });
    }
  }

  _findMatchingSample(pools, poolHint, fileUrl) {
    if (!fileUrl) return null;
    const basename = decodeURIComponent(fileUrl.split("/").pop() || "");
    const ordered = poolHint
      ? [...pools.filter((p) => p.id === poolHint), ...pools.filter((p) => p.id !== poolHint)]
      : pools;
    for (const pool of ordered) {
      const exact = pool.files.find((f) => f.file === fileUrl);
      if (exact) return { poolId: pool.id, file: exact.file };
    }
    if (basename) {
      for (const pool of ordered) {
        const byName = pool.files.find((f) => decodeURIComponent(f.file.split("/").pop() || "") === basename);
        if (byName) return { poolId: pool.id, file: byName.file };
      }
    }
    return null;
  }

  async loadEmbeddedSample(fileName, dataUri) {
    if (typeof dataUri !== "string" || !dataUri.startsWith("data:")) return false;
    const fileKey = String(fileName || "dropped-loop.wav").trim() || "dropped-loop.wav";
    const label = sampleLabelFromFile(decodeURIComponent(fileKey.split("/").pop() || fileKey));
    this._pendingRestore = {
      pool: this._instrument?.activePool ?? null,
      file: fileKey,
      fileData: dataUri,
    };
    this._ensureSelectOption(this._fileSelect, fileKey, label);
    const loadedKey = await this._instrument?.registerExternalSample(fileKey, label, dataUri);
    if (!loadedKey) return false;
    this._drawWaveform();
    this._emitChange();
    return true;
  }

  _ensureSelectOption(select, value, label) {
    if (!select || !value) return;
    if (![...select.options].some((o) => o.value === value)) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label || sampleLabelFromFile(decodeURIComponent(value.split("/").pop() || value));
      select.appendChild(opt);
    }
    select.value = value;
  }

  // ---- Sequencer & Scale hooks ----

  _seqInitOptions(color) {
    return {
      steps: WebAudioSampleSlicerControls.DEFAULT_PATTERN(this.sliceCount),
      noteOptions: this._sliceNoteOptions(this.sliceCount),
      accent: true,
      probability: true,
      ratchet: true,
      conditions: true,
      color,
    };
  }

  setScale(rootMidi, scaleName) {
    // Slicer step notes address slices (S1..SN), not musical pitches — never overwrite noteOptions.
    this._rootMidi = rootMidi;
    this._scaleName = scaleName;
  }

  // ---- Serialization ----

  _extendJSON(obj) {
    if (this._instrument?.activePool) {
      obj.pool = this._instrument.activePool;
    }
    obj.file = this._fileSelect?.value || this._instrument?.activeSampleKey || "";
    const fileData = this._instrument?.getSampleDataUri?.(obj.file);
    if (fileData && obj.file !== fileData) {
      obj.fileData = fileData;
    }
  }

  _restoreExtra(obj) {
    this._onSlicesChanged({ normalizeSteps: false });
    const fileData = typeof obj.fileData === "string" && obj.fileData.startsWith("data:") ? obj.fileData : null;
    const fileKey = obj.file || (fileData ? "embedded-loop" : "");
    if (obj.pool || fileKey) {
      this._pendingRestore = { pool: obj.pool ?? null, file: fileKey || null, fileData };
    }
    const pools = this._instrument?.pools ?? [];
    if (pools.length > 0 && (obj.pool || fileKey)) {
      const match = this._findMatchingSample(pools, obj.pool, fileKey);
      const targetPool = match?.poolId ?? (pools.some((p) => p.id === obj.pool) ? obj.pool : null);
      if (targetPool && match?.file) {
        if (fileData) this._instrument?.setSampleDataUri(match.file, fileData);
        this._applyPoolSelection(targetPool, { selectKey: match.file });
      } else if (fileKey) {
        if (targetPool) this._applyPoolSelection(targetPool, { selectKey: null });
        const label = sampleLabelFromFile(decodeURIComponent(fileKey.split("/").pop() || fileKey));
        this._ensureSelectOption(this._fileSelect, fileKey, label);
        this._instrument?.registerExternalSample(fileKey, label, fileData);
      } else if (targetPool) {
        this._applyPoolSelection(targetPool, { selectKey: null });
      }
    } else if (fileKey) {
      const label = sampleLabelFromFile(decodeURIComponent(fileKey.split("/").pop() || fileKey));
      this._ensureSelectOption(this._fileSelect, fileKey, label);
      this._instrument?.registerExternalSample(fileKey, label, fileData);
    }
  }
}

if (!customElements.get("wam-sample-slicer-controls")) {
  customElements.define("wam-sample-slicer-controls", WebAudioSampleSlicerControls);
}
