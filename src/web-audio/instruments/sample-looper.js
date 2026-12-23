import "../ui/slider.js";
import "../fx/fx-unit.js";
import "../ui/waveform.js";
import "../fx/pitch-shift.js";
import "../fx/time-stretch.js";
import WebAudioInstrumentBase from "../global/instrument-base.js";
import { loadSample, buildReverseBuffer, readFileAsDataUri } from "../global/sample-utils.js";
import { WebAudioControlsBase, createSection, createCtrl, enumStack, wireJamPress } from "../ui/controls-base.js";
import { extractHighResPeaks, drawHighResWaveform, wireWaveformHandles } from "../ui/waveform-trim.js";
import { sliderDefs } from "../global/param-schema.js";
import { SampleFolderPicker } from "../ui/sample-folder-picker.js";
import { wirePanelFileDrop } from "../ui/file-drop.js";
import { installLibrarySave } from "../ui/library-save.js";
import { installSampleEdit } from "../ui/media-editor.js";
import { sampleBasename } from "../global/sample-folders.js";
import { canWriteMediaLibrary } from "../global/media-library.js";
import { setIcon } from "../ui/icons.js";
import { perfMonitor } from "../global/perf-monitor.js";

const LOOPER_MIN_TRIM_SPAN = 0.02;

let looperCssInjected = false;
function injectLooperCSS() {
  if (looperCssInjected || typeof document === "undefined") return;
  looperCssInjected = true;
  const style = document.createElement("style");
  style.textContent = `
    .wam-looper-stage {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-top: 4px;
    }
    .wam-looper-wave-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-family: monospace;
      font-size: 0.68rem;
      color: var(--wam-text-muted, #9aa4bf);
    }
    .wam-looper-reset-btn {
      font-family: monospace;
      font-size: 0.66rem;
      line-height: 1;
      padding: 2px 6px;
      min-height: 20px;
      border-radius: var(--wam-radius-ctrl, 3px);
      border: 1px solid var(--wam-border, #282d3e);
      background: var(--wam-bg-panel, #141722);
      color: var(--wam-text, #cbd5e1);
      cursor: pointer;
    }
    .wam-looper-reset-btn:hover {
      border-color: var(--wam-accent, #0cc);
    }
    .wam-looper-wave-wrap {
      position: relative;
      width: 100%;
      height: 68px;
      background: #07080c;
      border: 1px solid var(--wam-border, #1b1f2c);
      border-radius: var(--wam-radius-ctrl, 4px);
      overflow: hidden;
      cursor: pointer;
      touch-action: none;
    }
    .wam-looper-wave {
      display: block;
      width: 100%;
      height: 100%;
    }
  `;
  document.head.appendChild(style);
}

/**
 * WebAudioLoopPlayer — loads a loop, time-stretches it to the target
 * BPM, and plays it continuously with optional random playhead jumps that
 * snap to musical subdivisions and automatically return to the nominal
 * (on-track) position after a set number of steps.
 *
 * Architecture:
 *
 *   BufferSourceNode handles ALL transport. Its start(atTime, offset) method
 *   provides sample-accurate scheduling, which is essential for beat-synced
 *   loops with random jumps and reverses. Forward playback uses loop=true so
 *   the Web Audio engine wraps at sample precision — no stop/start glitch.
 *
 *   When useTimeStretch is enabled, a WebAudioPitchShift AudioWorklet EFFECT
 *   is inserted in the audio chain (not as a source — see pitch-shift.js for
 *   why). This gives independent control over speed and pitch:
 *
 *     - stretchRatio (×0.5/×1/×2) multiplies the BufferSourceNode playbackRate,
 *       which changes BOTH speed and pitch of the raw audio.
 *     - The pitch-shift effect then compensates to remove the unwanted pitch
 *       change: totalShift = userPitchShift - 12 * log2(stretchRatio)
 *     - Net result: speed changes independently of pitch, plus separate pitch control.
 *
 *   Signal chain:
 *     BufferSourceNode → [PitchShiftNode] → GainNode(_out) → ...
 *     (PitchShiftNode is only present when useTimeStretch is enabled)
 *
 * Playback rate formula:
 *   effectiveRate = (targetBpm / originalBpm) * speedMultiplier * stretchRatio
 *
 * Loop position tracking:
 *   loopSteps = round(bars * 16 / (speedMultiplier * stretchRatio))
 *   nominalOffset = (globalStep % loopSteps) / loopSteps * bufferDuration
 *
 * Usage:
 *   const looper = new WebAudioLoopPlayer(ctx, { subdivision: 8, returnSteps: 4 });
 *   await looper.load('/audio/loops/breaks/example_loop_4_.wav');
 *   looper.connect(ctx.destination);
 *
 *   // In sequencer onStep — call on every step:
 *   looper.trigger(globalStep, bpm, time);
 */
export default class WebAudioLoopPlayer extends WebAudioInstrumentBase {
  /** Muted for a while, it still plays silently: a loop or long sample keeps its place for the unmute. */
  static PLAYS_WHILE_MUTED = true;

  /**
   * Param schema (see global/param-schema.js). Single source of truth for the
   * UI, serialization, randomize/mutate, and hardware mapping.
   */
  static PARAMS = [
    { param: "subdivision", label: "Jump Grid", type: "enum", control: "slider", options: [4, 8, 16],
      optionLabels: ["÷4", "÷8", "÷16"],
      group: "seq", role: "lfoRate", priority: 2, rand: false,
      tooltip: "How finely the loop is sliced for random jumps." },
    { param: "returnSteps", label: "Return", type: "enum", control: "slider", options: [1, 2, 4, 8, 16],
      optionLabels: ["1 step", "2 steps", "4 steps", "8 steps", "16 steps"],
      group: "seq", role: "gate", priority: 2, rand: false,
      tooltip: "Steps before a random jump snaps back to normal playback." },
    { param: "randomChance", label: "Random", min: 0, max: 1, step: 0.01,
      group: "seq", role: "octaveJump", priority: 2, rand: { min: 0, max: 0.4 },
      tooltip: "Probability of jumping to a random segment instead of playing in sequence." },
    { param: "reverseChance", label: "Reverse", min: 0, max: 0.25, step: 0.01,
      group: "character", role: "drive", priority: 2, rand: { min: 0, max: 0.15 },
      tooltip: "Probability of reversing a segment on each hit." },
    { param: "gainBoost", label: "Boost", min: 0.25, max: 4, step: 0.01,
      group: "character", role: "level", priority: 2, rand: false,
      tooltip: "Instrument gain multiplier before channel-strip volume." },
  ];

  /**
   * @param {AudioContext} ctx
   * @param {object} [options]
   * @param {number} [options.speedMultiplier=1]  Cycles N× faster; pitch shifts accordingly
   * @param {number} [options.subdivision=8]      On-beat jump slots (4, 8, or 16)
   * @param {number} [options.returnSteps=4]      Steps after a jump before returning to nominal
   * @param {number} [options.randomChance=0.1]   0–1 probability of a forward jump per step
   * @param {number} [options.reverseChance=0.04] 0–1 probability of a reverse-playback event per step
   * @param {number} [options.volume=0.8]
   * @param {number} [options.gainBoost=1] Instrument-level gain multiplier (applied before controls output)
   * @param {{label: string, file: string}[]} [options.files=[]] Loop file options for controls.
   * @param {string} [options.basePath=""] Base path prepended when loading selected files.
   */
  constructor(ctx, options = {}) {
    super(ctx, null); // no presets — skip applyPreset

    this._defaultSpeedMultiplier = options.speedMultiplier ?? 1;
    this.speedMultiplier = this._defaultSpeedMultiplier;
    this.subdivision = options.subdivision ?? 8;
    this.returnSteps = options.returnSteps ?? 4;
    this.randomChance = options.randomChance ?? 0.1;
    this.reverseChance = options.reverseChance ?? 0.04;

    this._buffer = null;
    this._reverseBuffer = null;
    this._waveData = null;
    this._bars = 4;
    this._originalBpm = 120;
    this._loopStart = 0;
    this._loopEnd = 1;

    this._source = null;
    this._sourceReversed = false;
    this._sourcePlaybackRate = -1;
    this._returnAtStep = -1;
    this._loadError = null;
    this._loadToken = 0;
    this._detectedLoopSteps = null;
    this._autoSpeedMultiplier = 1;

    this._files = Array.isArray(options.files) ? options.files : [];
    this._basePath = options.basePath ?? "";

    // Pitch-shift effect (inserted in audio chain when useTimeStretch is enabled)
    this._useTimeStretch = options.useTimeStretch ?? false;
    this._pitchShift = 0;
    this._stretchRatio = 1; // ×0.5 / ×1 / ×2 — loop tempo multiplier (independent of Speed)
    this._grainStyle = "clean"; // "clean" (512 samples) or "vintage" (2048 samples)
    this._pitchShiftNode = null;

    this._baseVolume = options.volume ?? 0.8;
    this._gainBoost = options.gainBoost ?? 1;
    this._applyOutputGain();
  }

  _applyOutputGain() {
    this._out.gain.value = this._baseVolume * this._gainBoost;
  }

  // ---- Loading ----

  async load(url, bars, { sourceUrl = null } = {}) {
    const token = ++this._loadToken;
    this.stop();
    this._buffer = null;
    this._loadError = null;
    this._setDetectedLoopLength(url);
    let buffer;
    try {
      buffer = await loadSample(this.ctx, sourceUrl || url);
    } catch (e) {
      if (token !== this._loadToken || this._destroyed) return this;
      this._loadError = e;
      throw e;
    }
    if (token !== this._loadToken || this._destroyed) return this;
    this._buffer = buffer;
    this._bars = bars ?? this._parseBars(url);
    this._originalBpm = (this._bars * 4 * 60) / this._buffer.duration;
    this._reverseBuffer = buildReverseBuffer(this.ctx, this._buffer);
    this._waveData = extractHighResPeaks(this._buffer, 512);
    this._returnAtStep = -1;

    await this._initPitchShift();
    if (token !== this._loadToken || this._destroyed) return this;
    this.dispatchEvent(new CustomEvent("buffer-loaded", { detail: { url } }));
    return this;
  }

  /** Pitch-shift effect node (lazy: only once a loop is loaded, and only when enabled). */
  async _initPitchShift() {
    if (!this._useTimeStretch || this._pitchShiftNode) return;
    const { default: WebAudioPitchShift } = await import("../fx/pitch-shift.js");
    if (this._destroyed || this._pitchShiftNode) return; // track removed while loading
    const shifter = new WebAudioPitchShift(this.ctx);
    this._pitchShiftNode = shifter;
    await shifter.ready;
    if (this._destroyed) return;
    shifter.connect(this._out);
  }

  get audioReady() {
    return this.loaded;
  }

  /** Play the audio another Loop Player has loaded (buffers are shared, not copied). */
  async adoptSamples(from) {
    if (!from?._buffer) return;
    for (const k of ["_buffer", "_reverseBuffer", "_waveData", "_bars", "_originalBpm", "_loopStart", "_loopEnd", "_useTimeStretch"]) this[k] = from[k];
    await this._initPitchShift();
    this.pitchShift = from.pitchShift;
    this.stretchRatio = from.stretchRatio;
    this.speedMultiplier = from.speedMultiplier;
  }

  async loadByFile(file, bars, dataUri = null) {
    if (!file) {
      this.clearLoadedSample();
      return this;
    }
    const embedded =
      typeof dataUri === "string" && dataUri.startsWith("data:")
        ? dataUri
        : file.startsWith("data:")
          ? file
          : null;
    if (embedded) {
      return this.load(file, bars, { sourceUrl: embedded });
    }
    return this.load(this._basePath + file, bars);
  }

  clearLoadedSample() {
    this._loadToken++;
    this.stop();
    this._buffer = null;
    this._reverseBuffer = null;
    this._waveData = null;
    this._loadError = null;
    this._returnAtStep = -1;
    this._sourcePlaybackRate = -1;
    this.dispatchEvent(new CustomEvent("buffer-loaded", { detail: { url: "" } }));
    return this;
  }

  get activeWaveData() {
    return this._waveData;
  }

  get loopStart() {
    return this._loopStart;
  }

  set loopStart(v) {
    const raw = Number(v);
    if (!Number.isFinite(raw)) return;
    const next = Math.max(0, Math.min(this._loopEnd - LOOPER_MIN_TRIM_SPAN, raw));
    if (next === this._loopStart) return;
    this._loopStart = next;
    this._syncLiveLoopBounds();
  }

  get loopEnd() {
    return this._loopEnd;
  }

  set loopEnd(v) {
    const raw = Number(v);
    if (!Number.isFinite(raw)) return;
    const next = Math.min(1, Math.max(this._loopStart + LOOPER_MIN_TRIM_SPAN, raw));
    if (next === this._loopEnd) return;
    this._loopEnd = next;
    this._syncLiveLoopBounds();
  }

  resetTrim() {
    this._loopStart = 0;
    this._loopEnd = 1;
    this._syncLiveLoopBounds();
    return this;
  }

  getWindowSec() {
    const dur = this._buffer?.duration || 0;
    if (dur <= 0) return { startSec: 0, endSec: 0, durSec: 0 };
    const startSec = this._loopStart * dur;
    const endSec = this._loopEnd * dur;
    return {
      startSec,
      endSec,
      durSec: Math.max(0.005, endSec - startSec),
    };
  }

  get effectiveOriginalBpm() {
    const span = Math.max(LOOPER_MIN_TRIM_SPAN, this._loopEnd - this._loopStart);
    return this._originalBpm / span;
  }

  _syncLiveLoopBounds() {
    if (!this._source || !this._buffer || this._sourceReversed) return;
    const { startSec, endSec } = this.getWindowSec();
    this._source.loopStart = startSec;
    this._source.loopEnd = endSec;
  }

  setFileCatalog(files, basePath = "") {
    this._files = Array.isArray(files) ? files : [];
    this._basePath = basePath;
  }

  get fileCatalog() {
    return { files: this._files, basePath: this._basePath };
  }

  _parseBars(url) {
    const legacyMatch = url.match(/_loop_(\d+)_/i);
    if (legacyMatch) return parseInt(legacyMatch[1], 10) / 4;

    const stepMatch = /(?:^|[-_.])loop[-_](\d+)(?=\.[^.]+$|[-_.]|$)/i.exec(url ?? "");
    if (stepMatch) {
      const loopSteps = parseInt(stepMatch[1], 10);
      if (Number.isFinite(loopSteps) && loopSteps > 0) return loopSteps / 4;
    }

    return 4;
  }

  _setDetectedLoopLength(fileOrUrl) {
    const match = /(?:^|[-_.])loop[-_](\d+)(?=\.[^.]+$|[-_.]|$)/i.exec(fileOrUrl ?? "");
    const steps = match ? parseInt(match[1], 10) : null;
    this._detectedLoopSteps = Number.isFinite(steps) && steps > 0 ? steps : null;
    this._autoSpeedMultiplier = 1;
    return { steps: this._detectedLoopSteps, multiplier: this._autoSpeedMultiplier };
  }

  get autoSpeedMultiplier() {
    return this._autoSpeedMultiplier;
  }

  get defaultSpeedMultiplier() {
    return this._defaultSpeedMultiplier;
  }

  get detectedLoopSteps() {
    return this._detectedLoopSteps;
  }

  get volume() {
    return this._baseVolume;
  }

  set volume(v) {
    this._baseVolume = v;
    this._applyOutputGain();
  }

  get gainBoost() {
    return this._gainBoost;
  }

  set gainBoost(v) {
    this._gainBoost = v;
    this._applyOutputGain();
  }

  get loaded() {
    return this._buffer !== null;
  }

  // ---- Properties ----

  get pitchShift() {
    return this._pitchShift;
  }

  set pitchShift(v) {
    this._pitchShift = v;
    this._updatePitchShift();
  }

  get stretchRatio() {
    return this._stretchRatio;
  }

  set stretchRatio(v) {
    this._stretchRatio = v;
    this._updatePitchShift();
    // Force restart on next trigger to apply new playbackRate
    this._sourcePlaybackRate = -1;
  }

  get grainStyle() {
    return this._grainStyle;
  }

  set grainStyle(v) {
    this._grainStyle = v;
    if (this._pitchShiftNode) {
      this._pitchShiftNode.grainSize = v === "vintage" ? 1024 : 512;
    }
  }

  /** Recalculate pitch-shift effect: user pitch + compensation for stretchRatio. */
  _updatePitchShift() {
    if (!this._pitchShiftNode) return;
    const compensation = this._stretchRatio !== 1 ? -12 * Math.log2(this._stretchRatio) : 0;
    this._pitchShiftNode.pitchShift = this._pitchShift + compensation;
  }

  // ---- Playback ----

  /**
   * Call on every sequencer step. The looping source runs continuously;
   * this only intervenes for initial start, BPM changes, jumps, and returns.
   *
   * @param {number} globalStep  Absolute step count (resets to 0 on play).
   * @param {number} bpm         Current tempo in BPM.
   * @param {number} atTime      AudioContext scheduled time for this step.
   */
  trigger(globalStep, bpm, atTime) {
    if (!this._buffer) return;

    const playbackRate = (bpm / this.effectiveOriginalBpm) * this.speedMultiplier;
    const effectiveRate = playbackRate * this._stretchRatio;
    const effectiveMultiplier = this.speedMultiplier * this._stretchRatio;
    const loopSteps = Math.max(1, Math.round((this._bars * 16) / effectiveMultiplier));
    const { startSec, endSec, durSec } = this.getWindowSec();
    const bufDur = this._buffer.duration;
    const nominalOffset = startSec + ((globalStep % loopSteps) / loopSteps) * durSec;

    // Initial start or reverse event ended naturally — start looping from nominal
    if (!this._source) {
      this._startSource(nominalOffset, atTime, effectiveRate, false);
      this._returnAtStep = -1;
      return;
    }

    // BPM or stretchRatio changed — resync to nominal position with new rate
    if (Math.abs(this._sourcePlaybackRate - effectiveRate) > 0.0001) {
      this._startSource(nominalOffset, atTime, effectiveRate, false);
      this._returnAtStep = -1;
      return;
    }

    // Return from jump or reverse — back to nominal (forward)
    if (this._returnAtStep >= 0 && globalStep >= this._returnAtStep) {
      this._startSource(nominalOffset, atTime, effectiveRate, false);
      this._returnAtStep = -1;
      return;
    }

    // Random events — only when not already mid-jump
    if (this._returnAtStep < 0) {
      // Reverse playback (lower probability, checked first)
      if (Math.random() < this.reverseChance) {
        const slot = Math.floor(Math.random() * this.subdivision);
        const jumpOffset = Math.max(0, bufDur - endSec) + (slot / this.subdivision) * durSec;
        this._startSource(jumpOffset, atTime, effectiveRate, true);
        this._returnAtStep = globalStep + this.returnSteps;
        return;
      }
      // Forward jump
      if (Math.random() < this.randomChance) {
        const slot = Math.floor(Math.random() * this.subdivision);
        const jumpOffset = startSec + (slot / this.subdivision) * durSec;
        this._startSource(jumpOffset, atTime, effectiveRate, false);
        this._returnAtStep = globalStep + this.returnSteps;
      }
    }
  }

  _startSource(offset, atTime, playbackRate, reverse) {
    // Always use BufferSourceNode for sample-accurate transport
    if (this._source) {
      try {
        this._source.stop(atTime);
      } catch (e) {
        // already ended
      }
      this._source = null;
    }

    const buf = reverse ? this._reverseBuffer : this._buffer;
    const { startSec, endSec } = this.getWindowSec();
    const source = this.ctx.createBufferSource();
    source.buffer = buf;
    source.playbackRate.value = playbackRate;

    // Forward sources loop seamlessly at the sample level — no stop/start glitch
    // Reverse sources play once; trigger() handles the return when they end
    if (!reverse) {
      source.loop = true;
      source.loopStart = startSec;
      source.loopEnd = endSec > startSec ? endSec : buf.duration;
    }

    // Route through pitch-shift effect if available, otherwise direct to output
    source.connect(this._pitchShiftNode?.input ?? this._out);
    source.start(atTime, offset);
    this._source = source;
    this._sourceReversed = !!reverse;
    this._sourcePlaybackRate = playbackRate;
    source.onended = () => {
      if (this._source === source) this._source = null;
      source.disconnect();
    };
  }

  /**
   * Jump immediately to a fixed segment of the buffer (e.g. kick / hat / snare positions).
   *
   * @param {number} segIndex    0-based segment index (0 = start, 1 = 1/3, 2 = 2/3 for numSegments=3)
   * @param {number} numSegments Number of equal segments to divide the buffer into
   * @param {number} bpm         Current tempo
   * @param {number} atTime      Scheduled AudioContext time
   * @param {number} [globalStep=-1]  Current sequencer step; if provided, schedules return to
   *                                  nominal position after `returnSteps` steps (same as random chops).
   *                                  Pass -1 (default) to stay at the jump position indefinitely.
   */
  jumpToSegment(segIndex, numSegments, bpm, atTime, globalStep = -1) {
    if (!this._buffer) return;
    const playbackRate = (bpm / this.effectiveOriginalBpm) * this.speedMultiplier * this._stretchRatio;
    const { startSec, durSec } = this.getWindowSec();
    const offset = startSec + (segIndex / numSegments) * durSec;
    this._startSource(offset, atTime, playbackRate, false);
    this._returnAtStep = globalStep >= 0 ? globalStep + this.returnSteps : -1;
  }

  stop(atTime) {
    if (this._source) {
      try {
        this._source.stop(atTime ?? this.ctx.currentTime);
      } catch (e) {
        // already ended
      }
      this._source = null;
    }
    this._returnAtStep = -1;
  }

  reset() {
    this._returnAtStep = -1;
    this.stop();
  }

  /** The loop source runs until told to stop, so a removed track must stop it. */
  destroy() {
    this._destroyed = true;
    this.stop();
    this._pitchShiftNode?.destroy();
    this._pitchShiftNode = null;
    super.destroy();
  }
}

// ---- Controls companion component ----

const SPEED_MULTIPLIERS = [
  { label: "×0.5", value: 0.5 },
  { label: "×1", value: 1 },
  { label: "×2", value: 2 },
  { label: "×4", value: 4 },
  { label: "×8", value: 8 },
  { label: "×16", value: 16 },
];

const AUTO_SPEED_VALUE = "auto";

function formatSpeedMultiplier(value) {
  return Number.isInteger(value) ? `${value}` : `${value}`.replace(/\.0+$/, "");
}

/**
 * WebAudioLoopPlayerControls — portable control panel for WebAudioLoopPlayer.
 *
 * Builds file select, speed/subdivision/return selects, sliders (randomChance,
 * reverseChance, volume), jam buttons (K/H/S), FX unit, and waveform.
 *
 * Audio routing: instrument → analyser → fxUnit → controls._out
 *
 * Usage:
 *   const controls = document.createElement("wam-sample-looper-controls");
 *   parent.appendChild(controls);
 *   controls.bind(loopPlayer, ctx, {
 *     files: [{ label: "Think (4)", file: "0034-break-think.badsister_loop_4_.wav" }],
 *     basePath: "/audio/loops/breaks/",
 *     fx: { bpm: 128 },
 *   });
 *   controls.connect(masterGain);
 *   // On each sequencer tick:
 *   controls.step(globalStep, bpm, time);
 */
export class WebAudioLoopPlayerControls extends WebAudioControlsBase {
  static SCOPE_VIEWS = ["scope", "wave"]; // a loop: no per-note envelope / filter to draw
  static SLIDER_DEFS = sliderDefs(WebAudioLoopPlayer.PARAMS);

  constructor() {
    super();
    this._picker = null; // SampleFolderPicker (Folder + Loop dropdowns)
    this._speedSelect = null;
    this._tsControls = null;
    this._basePath = "";
    this._pendingSegment = -1;
    this._globalStep = 0;
    this._speedMode = AUTO_SPEED_VALUE;
    this._embeddedFiles = new Map();
    this._waveCanvas = null;
    this._waveWrap = null;
    this._trimReadout = null;
    this._waveWire = null;
    this._waveHover = null;
    this._onBufferLoaded = () => this._refreshWaveform();
  }

  // ---- Override points ----

  _defaultColor() {
    return "#0cc";
  }
  _defaultTitle() {
    return "Loop Player";
  }
  _fxTitle() {
    return "Loop FX";
  }

  // ---- Build controls ----

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    injectLooperCSS();
    const color = options.color || this._defaultColor();
    this._instrument.removeEventListener("buffer-loaded", this._onBufferLoaded);
    this._instrument.addEventListener("buffer-loaded", this._onBufferLoaded);

    // Folders: the folder library, or a flat file list (bind option / instrument catalog) as one folder.
    const catalog = this._instrument.fileCatalog;
    const files = options.files?.length ? options.files : catalog.files;
    this._basePath = options.basePath ?? catalog.basePath;
    const folders = options.folders?.length
      ? options.folders
      : files?.length
        ? [{ id: "files", label: "Loops", files: files.map((f) => ({ ...f, file: this._basePath + f.file })) }]
        : [];
    // Files carry their full path now, so the engine resolves them with no base path.
    this._instrument.setFileCatalog(folders.flatMap((f) => f.files), "");

    const mkSelect = (labelText, appendTo, { tooltip = null } = {}) => {
      const wrap = createCtrl(labelText, tooltip ? { tooltip } : {});
      const sel = document.createElement("select");
      sel.className = "wam-select";
      wrap.appendChild(sel);
      appendTo.appendChild(wrap);
      return sel;
    };

    // ---- Loop section ----
    const { el: loopEl, controls: loopCtrl } = createSection("Loop");
    const loopSelects = [];

    this._picker = new SampleFolderPicker({
      backend: this._pickerBackend(),
      fileLabel: "Loop",
      noun: "loop",
      allowNone: true,
      onSelect: (_key, { user }) => {
        if (user) this._emitChange();
      },
    });
    if (folders.length) {
      loopSelects.push(this._picker.folderWrap, this._picker.fileWrap);
    }

    const speedWrap = createCtrl("Speed", {
      tooltip: "Playback speed multiplier. Auto matches the loop to the current BPM.",
    });
    this._speedSelect = document.createElement("select");
    this._speedSelect.className = "wam-select";
    speedWrap.appendChild(this._speedSelect);
    const autoOpt = document.createElement("option");
    autoOpt.value = AUTO_SPEED_VALUE;
    this._speedSelect.appendChild(autoOpt);
    for (const { label, value } of SPEED_MULTIPLIERS) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = label;
      this._speedSelect.appendChild(opt);
    }
    this._refreshAutoSpeedOption(this._fileSelect?.value || "");
    this._speedSelect.value = this._speedMode;
    this._speedSelect.addEventListener("change", () => {
      if (this._speedSelect.value === AUTO_SPEED_VALUE) {
        this._applyAutoSpeed(this._fileSelect?.value || "");
      } else {
        this._speedMode = "manual";
        this._instrument.speedMultiplier = parseFloat(this._speedSelect.value);
      }
      this._emitChange();
    });

    loopSelects.push(speedWrap, mkSlider("subdivision"));
    loopCtrl.appendChild(enumStack(...loopSelects));
    if (folders.length) this._picker.setFolders(folders, options.initialFolder ?? null);

    if (canWriteMediaLibrary()) {
      // TO LIBRARY (dev server, dropped files): ui/library-save.js; the wrap hides with the button.
      const libWrap = createCtrl("Library", { tooltip: "Save the dropped loop into the dev library." });
      libWrap.setAttribute("data-library-wrap", "");
      loopCtrl.appendChild(libWrap);
      this._buildLibraryButton(libWrap);
    }
    // EDIT: opens <wam-media-editor> on the loaded loop (ui/media-editor.js); REC: <wam-mic-recorder>.
    const editWrap = createCtrl("Edit", { tooltip: "EDIT: trim, fit to beats, fade, normalize or reverse the loop. REC: record a new loop from the microphone." });
    const editRow = document.createElement("div");
    editRow.style.cssText = "display:flex;gap:.25rem;";
    editWrap.appendChild(editRow);
    loopCtrl.appendChild(editWrap);
    this._buildEditButton(editRow);
    this._buildRecordButton(editRow);
    controls.appendChild(loopEl);
    // Audio dropped anywhere on the panel replaces the loop (ui/file-drop.js).
    wirePanelFileDrop(this, { kind: "audio", onFile: (file) => this.loadDroppedFile(file) });

    // ---- Chop section ----
    const { el: chopEl, controls: chopCtrl } = createSection("Chop");

    chopCtrl.appendChild(mkSlider("returnSteps"));
    chopCtrl.appendChild(mkSlider("randomChance"));
    chopCtrl.appendChild(mkSlider("reverseChance"));
    controls.appendChild(chopEl);

    // ---- Mix section ----
    const { el: mixEl, controls: mixCtrl } = createSection("Mix");
    mixCtrl.appendChild(mkSlider("gainBoost"));
    controls.appendChild(mixEl);

    // ---- Time-stretch controls (only when enabled) ----
    this._tsControls = null;
    if (this._instrument._useTimeStretch) {
      this._tsControls = document.createElement("wam-time-stretch-controls");
      controls.appendChild(this._tsControls);
      this._tsControls.init(this._instrument, { color: options.color || this._defaultColor() });
    }

    // ---- Interactive High-Res Waveform Trim Stage ----
    const stage = document.createElement("div");
    stage.className = "wam-looper-stage";

    const waveHead = document.createElement("div");
    waveHead.className = "wam-looper-wave-head";
    this._trimReadout = document.createElement("span");
    this._trimReadout.className = "wam-looper-trim-readout";
    const resetTrimBtn = document.createElement("button");
    resetTrimBtn.type = "button";
    resetTrimBtn.className = "wam-looper-reset-btn";
    resetTrimBtn.dataset.looperResetTrim = "";
    setIcon(resetTrimBtn, "rotate-ccw", "Trim");
    resetTrimBtn.title = "Reset loop start and end trim handles";
    resetTrimBtn.addEventListener("click", () => {
      this._instrument?.resetTrim();
      this._refreshWaveform();
      this._emitChange();
    });
    waveHead.append(this._trimReadout, resetTrimBtn);

    this._waveWrap = document.createElement("div");
    this._waveWrap.className = "wam-looper-wave-wrap";
    this._waveWrap.title = "Drag [ ] brackets to trim loop start & end (double-click bracket to reset)";
    this._waveCanvas = document.createElement("canvas");
    this._waveCanvas.className = "wam-looper-wave";
    this._waveWrap.appendChild(this._waveCanvas);

    this._waveWire?.dispose?.();
    this._waveWire = wireWaveformHandles(this._waveWrap, {
      getState: () => {
        if (!this._instrument) return null;
        return { start: this._instrument.loopStart, end: this._instrument.loopEnd };
      },
      onChange: (handle, norm) => {
        if (!this._instrument) return;
        if (handle.kind === "start") this._instrument.loopStart = norm;
        else if (handle.kind === "end") this._instrument.loopEnd = norm;
        this._refreshWaveform();
        this._emitChange();
      },
      onReset: (handle) => {
        if (!this._instrument) return;
        if (handle.kind === "start") this._instrument.loopStart = 0;
        else if (handle.kind === "end") this._instrument.loopEnd = 1;
        this._refreshWaveform();
        this._emitChange();
      },
      onHoverChange: (handle) => {
        this._waveHover = handle;
        this._drawWaveform();
      },
    });

    stage.append(waveHead, this._waveWrap);
    expanded.appendChild(stage);
    this._refreshWaveform();
  }

  _refreshWaveform() {
    if (this._trimReadout && this._instrument) {
      const s = Math.round(this._instrument.loopStart * 100);
      const e = Math.round(this._instrument.loopEnd * 100);
      this._trimReadout.textContent = `${s}% – ${e}%`;
    }
    this._drawWaveform();
  }

  _drawWaveform() {
    if (!this._waveCanvas) return;
    drawHighResWaveform(this._waveCanvas, this._instrument?.activeWaveData ?? null, {
      color: this._color || this._defaultColor(),
      start: this._instrument?.loopStart ?? 0,
      end: this._instrument?.loopEnd ?? 1,
      hoverHandle: this._waveHover,
      dragHandle: this._waveWire?.getDragHandle?.() ?? null,
      emptyText: "Select a loop sample…",
    });
  }

  disconnectedCallback() {
    super.disconnectedCallback?.();
    this._waveWire?.dispose?.();
    this._waveWire = null;
    this._instrument?.removeEventListener("buffer-loaded", this._onBufferLoaded);
  }

  _buildStripActions(strip, options = {}) {
    const keys = options.jamKeys ?? ["z", "x"];
    for (const [label, seg] of [
      ["K", 0],
      ["S", 1],
    ]) {
      const key = keys[seg] ?? null;
      const btn = document.createElement("button");
      btn.textContent = label;
      btn.className = "wam-jam-btn";
      btn.title = key ? `Jump to segment ${label} [${key.toUpperCase()}]` : `Jump to segment ${label}`;
      wireJamPress(btn, () => {
        this._pendingSegment = seg;
      });
      strip.appendChild(btn);
      if (key)
        this._bindJamKey(key, () => {
          this._pendingSegment = seg;
        });
    }
  }

  _refreshAutoSpeedOption(file) {
    if (!this._instrument || !this._speedSelect) return;
    this._instrument._setDetectedLoopLength(file);
    const autoOpt = this._speedSelect.querySelector(`option[value="${AUTO_SPEED_VALUE}"]`);
    if (!autoOpt) return;
    const steps = this._instrument.detectedLoopSteps;
    autoOpt.textContent = steps ? `Auto (natural x1, loop-${steps})` : "Auto (natural x1)";
  }

  _applyAutoSpeed(file) {
    this._speedMode = AUTO_SPEED_VALUE;
    this._refreshAutoSpeedOption(file);
    this._instrument.speedMultiplier = this._instrument.autoSpeedMultiplier;
    if (this._speedSelect) this._speedSelect.value = AUTO_SPEED_VALUE;
  }

  // ---- File loading ----

  /** Active loop key ("" = none). */
  get _fileSelect() {
    return this._picker?.fileSelect ?? null;
  }

  /** How the shared folder picker reaches this instrument (see ui/sample-folder-picker.js). */
  /** TO LIBRARY: the Loop Player keeps one loaded file and its own embedded-file map. */
  _libraryTarget() {
    const key = this._loadedFile;
    const dataUri = key ? this._embeddedFiles.get(key) : null;
    return key && dataUri ? { key, dataUri } : null;
  }

  _rekeyToLibrary(oldKey, newKey) {
    this._embeddedFiles.delete(oldKey);
    if (this._loadedFile === oldKey) this._loadedFile = newKey; // same audio: no reload
  }

  /** Media editor: the one loaded loop (waits for a load in flight). */
  async getEditableSample() {
    const key = this._loadedFile;
    if (!key) return null;
    try {
      await this._loadPromise;
    } catch {
      return null;
    }
    if (key !== this._loadedFile) return null;
    const buffer = this._instrument?._buffer ?? null;
    return buffer ? { key, name: sampleBasename(key), buffer } : null;
  }

  /** Load a dropped audio File as the loop (saved with the song as `fileData`). */
  async loadDroppedFile(file) {
    try {
      return await this.loadEmbeddedSample(file.name, await readFileAsDataUri(file));
    } catch (err) {
      console.warn("[LoopPlayer] Failed to read audio file:", err);
      return false;
    }
  }

  async loadEmbeddedSample(fileName, dataUri) {
    const key = await this._picker?.loadEmbedded(fileName, dataUri);
    if (!key) return false;
    this._emitChange();
    return true;
  }

  _pickerBackend() {
    return {
      selectFolder: (folder, selectKey, { user }) => {
        const current = this._picker?.value ?? "";
        const inFolder = (k) => k && folder.files.some((f) => f.file === k);
        const key = selectKey ?? (inFolder(current) ? current : user ? (folder.files[0]?.file ?? "") : "");
        if (key !== this._loadedFile || user) this._loadFile(key, { resetSpeed: user });
        return key;
      },
      selectSample: (key) => this._loadFile(key, { resetSpeed: true }),
      registerExternal: (key, _label, dataUri) => {
        if (dataUri) this._embeddedFiles.set(key, dataUri);
        this._loadFile(key, { resetSpeed: false });
        return Promise.resolve(key);
      },
      setDataUri: (key, dataUri) => this._embeddedFiles.set(key, dataUri),
      getDataUri: (key) => this._embeddedFiles.get(key) ?? null,
    };
  }

  _loadFile(file, { resetSpeed = false } = {}) {
    if (!this._instrument) return;
    this._loadedFile = file || "";
    if (!file) {
      this._instrument.clearLoadedSample();
      if (resetSpeed || this._speedMode === AUTO_SPEED_VALUE) this._applyAutoSpeed("");
      return;
    }
    if (resetSpeed || this._speedMode === AUTO_SPEED_VALUE) {
      this._applyAutoSpeed(file);
    } else {
      this._refreshAutoSpeedOption(file);
    }
    const dataUri = this._embeddedFiles.get(file) ?? null;
    this._loadPromise = this._instrument.loadByFile(file, undefined, dataUri);
    this._loadPromise.catch(() => {
      this.dispatchEvent(
        new CustomEvent("controls-error", {
          bubbles: true,
          composed: true,
          detail: { message: `Failed to load loop file: ${file}` },
        }),
      );
    });
  }

  /** Programmatically select a loop file by key. */
  selectFile(filename) {
    this._picker?.select(filename, { user: false });
  }

  /** Set the loop folders (initially, or when the library manifest resolves); keeps the current / restored loop. */
  setSampleFolders(folders, preferredFolderId = null) {
    if (!Array.isArray(folders) || folders.length === 0) return;
    this._instrument?.setFileCatalog(folders.flatMap((f) => f.files), "");
    this._picker?.setFolders(folders, preferredFolderId);
  }

  // ---- Sequencer integration ----

  /**
   * Called by the host on each sequencer tick.
   * @param {number} globalStep  Absolute step count
   * @param {number} bpm         Current tempo
   * @param {number} time        AudioContext scheduled time
   */
  step(globalStep, bpm, time) {
    if (!this._instrument?.loaded) return;
    this._globalStep = globalStep;
    perfMonitor.withOwner(this.trackTitle, () => {
      if (this._pendingSegment >= 0) {
        this._instrument.jumpToSegment(this._pendingSegment, 4, bpm, time, globalStep);
        this._pendingSegment = -1;
      } else {
        this._instrument.trigger(globalStep, bpm, time);
      }
    });
  }

  /** Queue a segment jump for the next step (for keyboard shortcuts). */
  jumpToSegment(seg) {
    this._pendingSegment = seg;
  }

  setActiveStep() {
    /* no-op — loop player has no step grid */
  }
  setScale() {
    /* no-op — loop player doesn't use notes */
  }

  // ---- Serialization ----

  _extendJSON(obj) {
    Object.assign(obj, this._picker?.toJSON() ?? { file: "" });
    obj.speedMode = this._speedMode;
    obj.speedMultiplier = this._instrument.speedMultiplier;
    obj.ts = this._tsControls?.toJSON();
    if (this._instrument) {
      if (this._instrument.loopStart > 0) obj.loopStart = this._instrument.loopStart;
      if (this._instrument.loopEnd < 1) obj.loopEnd = this._instrument.loopEnd;
    }
  }

  _restoreExtra(obj) {
    queueMicrotask(() => this._refreshLibraryButton());
    if (this._instrument) {
      this._instrument.resetTrim();
      const s = Number(obj.loopStart);
      const e = Number(obj.loopEnd);
      const start = Number.isFinite(s) ? Math.max(0, Math.min(1 - LOOPER_MIN_TRIM_SPAN, s)) : 0;
      const end = Number.isFinite(e) ? Math.min(1, Math.max(start + LOOPER_MIN_TRIM_SPAN, e)) : 1;
      if (end > 0) this._instrument.loopEnd = end;
      if (start > 0) this._instrument.loopStart = start;
      this._refreshWaveform();
    }
    this._speedMode = obj.speedMode == null || obj.speedMode === AUTO_SPEED_VALUE ? AUTO_SPEED_VALUE : "manual";
    // Legacy saves stored subdivision / returnSteps at top level instead of params
    if (obj.subdivision != null && obj.params?.subdivision == null) {
      this._restoreParam("subdivision", obj.subdivision);
    }
    if (obj.returnSteps != null && obj.params?.returnSteps == null) {
      this._restoreParam("returnSteps", obj.returnSteps);
    }
    const fileData = typeof obj.fileData === "string" && obj.fileData.startsWith("data:") ? obj.fileData : null;
    const fileKey = obj.file || (fileData ? "embedded-sample" : "");
    this._picker?.restore(obj);
    if (this._speedMode === AUTO_SPEED_VALUE) {
      this._applyAutoSpeed(fileKey || this._picker?.value || "");
    } else if (obj.speedMultiplier != null) {
      this._instrument.speedMultiplier = obj.speedMultiplier;
      if (this._speedSelect) this._speedSelect.value = `${obj.speedMultiplier}`;
    }
    if (obj.ts) this._tsControls?.fromJSON(obj.ts);
  }
}

if (!customElements.get("wam-sample-looper-controls")) {
  WebAudioLoopPlayerControls.LIBRARY_KIND = "audio";
installLibrarySave(WebAudioLoopPlayerControls.prototype);
installSampleEdit(WebAudioLoopPlayerControls.prototype);
customElements.define("wam-sample-looper-controls", WebAudioLoopPlayerControls);
}
