import WebAudioSampleSlicer, { WebAudioSampleSlicerControls } from "./sample-slicer.js";
import { buildReverseBuffer, decodeDataUri, readFileAsDataUri } from "../global/sample-utils.js";
import { sliderDefs } from "../global/param-schema.js";
import { presetMap } from "../global/presets.js";
import { installSampleCatalog, sampleBasename } from "../global/sample-folders.js";
import { loadVideoClip, checkClipLimits, VIDEO_LIMITS } from "../global/video-clip.js";
import { VideoPlayhead, audibleTime, cuePiecePoints, sanitizeCues } from "../global/video-playhead.js";
import { extractHighResPeaks, BOTTOM_LANE } from "../ui/waveform-trim.js";
import { createSection, createCtrl } from "../ui/controls-base.js";
import "../ui/video-surface.js";
import { setIcon } from "../ui/icons.js";
import { isVideoFile, wirePanelFileDrop } from "../ui/file-drop.js";
import { probeClip, conversionAdvice, convertClip, estimateConvertedBytes, CONVERT } from "../global/video-convert.js";
import { choicePopover } from "../ui/confirm-popover.js";
import presetData from "../presets/video-slicer.json" with { type: "json" };

const MIN_GAP = 0.005; // smallest piece, as a fraction of the clip (matches the Break Slicer)
const CUE_BEAT_SNAP = 0.25; // own cue lengths snap to 1/16 notes
const CUE_BEATS_MAX = 64;

/** Map key for a cue: its start in whole milliseconds (cues are rounded to the ms). */
const cueKey = (sec) => Math.round(Number(sec) * 1000);

/** A cue length in beats, snapped and clamped; null when not a usable number. */
export function snapCueBeats(beats) {
  const b = Number(beats);
  if (!Number.isFinite(b) || b <= 0) return null;
  return Math.min(CUE_BEATS_MAX, Math.max(CUE_BEAT_SNAP, Math.round(b / CUE_BEAT_SNAP) * CUE_BEAT_SNAP));
}

export { isVideoFile }; // moved to ui/file-drop.js; re-exported for existing callers

function bufferDuration(buf) {
  if (!buf) return 0;
  if (Number.isFinite(buf.duration) && buf.duration > 0) return buf.duration;
  const len = Number(buf.length) || 0;
  return len > 0 ? len / (Number(buf.sampleRate) || 44100) : 0;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * WebAudioVideoSlicer — the Break Slicer with a picture.
 *
 * Loads a short video clip (decoded once through WebCodecs / Mediabunny into an
 * AudioBuffer + a frame store) and plays it exactly like the Break Slicer; the
 * picture follows the sound via `slice-trigger` → `VideoPlayhead`. Show it with
 * `<wam-video-surface>` bound to the instrument.
 *
 * Pieces are either equal slices (the Break Slicer's `slices` + dividers) or
 * custom cue points (`cueMode`): each cue plays to the next, the last to the
 * trim end. In cue mode `pieceCount` / `slicePoints` report the cue pieces, so
 * steps, jams, MIDI and the Launchkey address cues without knowing the mode.
 *
 * Own-length cues (`cueOwnLength`, opt-in): each cue plays for its own length
 * in beats (`cueBeats` by default, or a per-cue length dragged on the strip)
 * instead of to the next cue, so cues can leave gaps or overlap. Turn `tempoSync`
 * off to play the clip at its natural speed instead of fitting it to bars.
 */
export default class WebAudioVideoSlicer extends WebAudioSampleSlicer {
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  static PARAMS = [
    ...WebAudioSampleSlicer.PARAMS.map((def) => {
      if (def.param === "gate") {
        return {
          ...def,
          min: 0.1,
          max: 8,
          step: 0.01,
          scale: "log",
          tooltip: "Slice/cue length multiplier (<1 = tight chop, >1 = plays past slice boundary up to 8x until choked or clip end).",
        };
      }
      if (def.param === "release") {
        return {
          ...def,
          min: 0.003,
          max: 4,
          step: 0.001,
          scale: "log",
          tooltip: "Release fade-out in seconds (up to 4 s). Extends playback when longer than the slice; in Black mode, fades the picture to black in sync with audio.",
        };
      }
      return def;
    }),
    {
      param: "endMode", label: "At End", type: "enum", options: ["pause", "black"],
      optionLabels: ["Pause", "Black"], legacyDefault: "pause",
      group: "amp-env", priority: 2, rand: false,
      tooltip: "What the picture does when a slice/cue ends or transport stops: Pause holds the last frame; Black fades/cuts to black with Rel.",
    },
    {
      param: "cueMode", label: "Cues", type: "bool",
      group: "seq", priority: 3, rand: false,
      tooltip: "Play custom cue points instead of equal slices. Each cue plays to the next one.",
    },
    {
      param: "cueOwnLength", label: "Own Len", type: "bool",
      group: "seq", priority: 3, rand: false,
      tooltip: "Cue mode: each cue plays for its own length in beats instead of up to the next cue (gaps and overlaps allowed; turn Choke off to let them overlap). Drag a cue's end in the bottom lane of the strip; double-click it to go back to Cue Len.",
    },
    {
      param: "cueBeats", label: "Cue Len", type: "enum", control: "slider",
      options: [0.25, 0.5, 1, 2, 4, 8, 16],
      optionLabels: ["1/4", "1/2", "1", "2", "4", "8", "16"],
      group: "seq", priority: 3, rand: false,
      tooltip: "Own-length cues: the length in beats of every cue that hasn't got its own.",
    },
  ];

  constructor(ctx, preset = "Default") {
    super(ctx, preset);
    this._cues = []; // seconds on the clip, sorted
    this._cuesKey = null; // the clip the cues were set on
    if (this._cueMode === undefined) this._cueMode = false;
    this._cueLens = new Map(); // cueKey(start) → own length in beats
    if (this.cueOwnLength === undefined) this.cueOwnLength = false;
    if (this.cueBeats === undefined) this.cueBeats = 1;
    if (this.endMode === undefined) this.endMode = "pause";
    this.playhead = new VideoPlayhead();
    /** { level: "ok" | "warn" | "refuse" | "error" | "loading", message } for the active clip. */
    this.clipStatus = { level: "ok", message: "" };
    /** Decoder (swappable in tests): (bytes, ctx, opts) → loadVideoClip result. */
    this.decodeClip = loadVideoClip;
    this.addEventListener("slice-trigger", (e) => this.playhead.push(e.detail));
    this.addEventListener("sample-loaded", () => this.playhead.reset());
  }

  // ---- Clip loading (the sample catalog calls loadSample for the active key) ----

  async loadSample(url, label, key = url) {
    const sampleKey = key || url;
    this._lastDecodePct = -1;
    this._setClipStatus("loading", "Decoding clip…", 0);
    try {
      const bytes = await this._fetchClipBytes(url);
      const pre = checkClipLimits({ bytes: bytes.byteLength });
      if (pre.level === "refuse") throw new Error(pre.message);

      const clip = await this.decodeClip(bytes, this.ctx, {
        frameWidth: VIDEO_LIMITS.frameWidth,
        onProgress: (p) => this._reportDecodeProgress(p),
      });
      const check = checkClipLimits({ bytes: bytes.byteLength, seconds: clip.duration });
      if (check.level === "refuse") {
        clip.frames?.close();
        throw new Error(check.message);
      }
      // Stepping quickly through a folder: keep only the clip that's still wanted.
      if (this._activeSampleKey && this._activeSampleKey !== sampleKey) {
        clip.frames?.close();
        return null;
      }

      const sr = this.ctx.sampleRate || 48000;
      const buffer = clip.audioBuffer ?? this.ctx.createBuffer(1, Math.max(1, Math.round(clip.duration * sr)), sr);
      this._evictClips(sampleKey);
      const waveData = extractHighResPeaks(buffer, 512);
      this._samples.set(sampleKey, {
        buffer,
        reverseBuffer: buildReverseBuffer(this.ctx, buffer),
        label: label || sampleKey,
        detectedBars: this._parseBars(sampleKey, bufferDuration(buffer)),
        peaks: waveData.peaks,
        waveData,
        frames: clip.frames,
        clip: {
          duration: clip.duration,
          fps: clip.fps,
          width: clip.width,
          height: clip.height,
          videoCodec: clip.videoCodec ?? null,
          audioCodec: clip.audioCodec ?? null,
          hasAudio: !!clip.audioBuffer,
          bytes: bytes.byteLength,
        },
      });
      if (!this._sampleKeys.includes(sampleKey)) this._sampleKeys.push(sampleKey);
      if (!this._activeSampleKey) this._activeSampleKey = sampleKey;
      // Cues belong to the clip they were set on: a different clip starts fresh.
      if (this._cuesKey != null && sampleBasename(this._cuesKey) !== sampleBasename(sampleKey)) {
        this._cues = [];
        this._cueLens.clear();
      }
      this._cuesKey = sampleKey;
      if (this._cueMode && this._cues.length === 0) this.seedCuesFromSlices();

      // Big dropped clips are fine for the autosave: it keeps embedded media in IndexedDB (global/storage/media-store.js).
      const notes = [check.message, !clip.audioBuffer ? "This clip has no audio track." : ""].filter(Boolean);
      this._setClipStatus(notes.length ? "warn" : "ok", notes.join(" "));
      this.dispatchEvent(new CustomEvent("sample-loaded", { detail: { key: sampleKey } }));
      return sampleKey;
    } catch (err) {
      this._setClipStatus("error", err?.message || String(err));
      throw err;
    }
  }

  async _fetchClipBytes(url) {
    if (url.startsWith("data:")) return decodeDataUri(url);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Couldn't load the clip (${res.status}).`);
    return res.arrayBuffer();
  }

  /** The clip moved to a new key (saved to the library): its cues go with it. */
  rekeySample(oldKey, newKey, opts) {
    const moved = super.rekeySample?.(oldKey, newKey, opts) ?? false;
    if (moved && this._cuesKey === oldKey) this._cuesKey = newKey;
    return moved;
  }

  /** Decoded frames are big: keep only the active clip's. */
  _evictClips(keepKey) {
    for (const [key, entry] of this._samples) {
      if (key === keepKey) continue;
      entry.frames?.close?.();
      this._samples.delete(key);
    }
  }

  _setClipStatus(level, message = "", progress = null) {
    this.clipStatus = progress == null ? { level, message } : { level, message, progress };
    this.dispatchEvent(new CustomEvent("clip-status", { detail: this.clipStatus }));
  }

  /**
   * Decoder progress → "Decoding clip… 42%". Frames are most of the work, so the
   * video pass fills 0–90 % and the audio pass the rest. Reported only when the
   * whole percent changes.
   */
  _reportDecodeProgress({ stage, done = 0, total = 0 } = {}) {
    if (!(total > 0)) return;
    const f = Math.min(1, Math.max(0, done / total));
    const progress = stage === "audio" ? 0.9 + 0.1 * f : 0.9 * f;
    const pct = Math.floor(progress * 100);
    if (pct === this._lastDecodePct) return;
    this._lastDecodePct = pct;
    this._setClipStatus("loading", `Decoding clip… ${pct}%`, progress);
  }

  /** The active clip's frame store, or null. */
  get frames() {
    return this.activeEntry?.frames ?? null;
  }

  /** Info about the active clip ({ duration, fps, width, height, … }), or null. */
  get clipInfo() {
    return this.activeEntry?.clip ?? null;
  }

  /** Length of the active clip's audio timeline in seconds (what pieces are measured against). */
  get clipDuration() {
    return bufferDuration(this.activeEntry?.buffer);
  }

  stop(atTime) {
    const t = atTime ?? this.ctx.currentTime;
    super.stop(t);
    this.playhead.stopAt(t);
  }

  /** Source time showing now: the playhead, or the first piece's start before anything plays. */
  positionNow(now = audibleTime(this.ctx)) {
    const pos = this.playhead.positionAt(now);
    return pos ?? this.slicePoints[0] * this.clipDuration;
  }

  /** The frame to draw now (for `<wam-video-surface>`), or null without a clip (or when ended in Black mode). */
  currentFrame(now = audibleTime(this.ctx)) {
    const frames = this.frames;
    if (!frames?.count) return null;
    const st = this.playhead.stateAt(now);
    if (this.endMode === "black") {
      return (!st || st.ended) ? null : frames.frameAt(st.position);
    }
    return frames.frameAt(st ? st.position : this.slicePoints[0] * this.clipDuration);
  }

  /** Opacity (0..1) for the picture at `now`: always 1 in Pause mode; fades to 0 over Rel in Black mode. */
  currentAlpha(now = audibleTime(this.ctx)) {
    if (this.endMode !== "black") return 1;
    const st = this.playhead.stateAt(now);
    return st ? st.alpha : 0;
  }

  // ---- Cue mode ----

  get cueMode() {
    return !!this._cueMode;
  }
  set cueMode(v) {
    const next = !!v;
    if (next && !this._cueMode && this._cues?.length === 0) {
      this._cueMode = false;
      this.seedCuesFromSlices();
    }
    this._cueMode = next;
  }

  /** Cue times in seconds (a copy). */
  get cues() {
    return [...(this._cues ?? [])];
  }
  set cues(list) {
    this._setCues(list, this.clipDuration || Infinity);
  }

  /** Start cue mode from the current slices: one cue per slice start. */
  seedCuesFromSlices() {
    const dur = this.clipDuration;
    if (!dur) return;
    const pts = super.slicePoints; // slice-mode points
    this._setCues(pts.slice(0, -1).map((p) => p * dur), dur);
  }

  /** Add a cue at `sec`; returns its piece index (or -1). */
  addCue(sec) {
    const dur = this.clipDuration;
    const s = Number(sec);
    if (!dur || !Number.isFinite(s) || s < 0 || s / dur >= this._loopEnd - MIN_GAP) return -1;
    const near = this._visibleCueSeconds().findIndex((c) => Math.abs(c - s) < MIN_GAP * dur);
    if (near >= 0 && this._cues.length) return near; // already a cue there
    this._setCues([...this._cues, s], dur);
    const pts = this._cuePoints();
    let idx = 0;
    for (let i = 0; i < pts.length - 1; i++) if (pts[i] * dur <= s + 0.0005) idx = i;
    return idx;
  }

  /** Remove the cue that starts piece `idx`. */
  removeCue(idx) {
    const dur = this.clipDuration;
    if (!dur) return;
    const visible = this._visibleCueSeconds();
    if (idx < 0 || idx >= visible.length) return;
    visible.splice(idx, 1);
    this._setCues([...visible, ...this._hiddenCues()], dur);
  }

  clearCues() {
    this._setCues([]);
  }

  /** `moved`: { from, to } seconds, so a dragged cue keeps its own length. */
  _setCues(list, dur = this.clipDuration || Infinity, moved = null) {
    const lens = this._cueLens;
    if (moved && lens.has(cueKey(moved.from))) {
      const beats = lens.get(cueKey(moved.from));
      lens.delete(cueKey(moved.from));
      lens.set(cueKey(moved.to), beats);
    }
    this._cues = sanitizeCues(list, dur);
    this._pruneCueLengths();
    this._cuesKey = this._activeSampleKey ?? this._cuesKey;
  }

  /** Drop own lengths whose cue is gone. */
  _pruneCueLengths() {
    const keys = new Set(this._cues.map(cueKey));
    for (const k of [...this._cueLens.keys()]) if (!keys.has(k)) this._cueLens.delete(k);
  }

  // ---- Own-length cues ----

  /** Cue mode with own lengths: pieces end after their length, not at the next cue. */
  get ownLengthActive() {
    return !!(this._cueMode && this.cueOwnLength);
  }

  /** Length in beats of cue piece `idx` (its own, or `cueBeats`). */
  cueLengthBeats(idx) {
    const sec = this._visibleCueSeconds()[idx];
    const own = sec == null ? undefined : this._cueLens.get(cueKey(sec));
    return own ?? (snapCueBeats(this.cueBeats) ?? 1);
  }

  /** Whether cue piece `idx` has its own length (not the `cueBeats` default). */
  hasOwnCueLength(idx) {
    const sec = this._visibleCueSeconds()[idx];
    return sec != null && this._cueLens.has(cueKey(sec));
  }

  /** Give cue piece `idx` its own length in beats (snapped to 1/4 beat); null clears it. */
  setCueLength(idx, beats) {
    const sec = this._visibleCueSeconds()[idx];
    if (sec == null) return;
    const snapped = beats == null ? null : snapCueBeats(beats);
    if (snapped == null) this._cueLens.delete(cueKey(sec));
    else this._cueLens.set(cueKey(sec), snapped);
  }

  /** Set cue piece `idx`'s length from where its end should land (normalized on the clip). */
  setCueEnd(idx, endNorm) {
    const dur = this.clipDuration;
    const sec = this._visibleCueSeconds()[idx];
    if (!dur || sec == null || !Number.isFinite(Number(endNorm))) return;
    const bufSec = Math.max(0, Number(endNorm) * dur - sec);
    this.setCueLength(idx, bufSec / this.playbackRate / this._beatSeconds());
  }

  /** Own lengths aligned with `cues` (null = uses `cueBeats`); null when none are set. */
  get cueLengths() {
    if (!this._cueLens.size) return null;
    return this._cues.map((c) => this._cueLens.get(cueKey(c)) ?? null);
  }
  set cueLengths(list) {
    this._cueLens.clear();
    if (!Array.isArray(list)) return;
    this._cues.forEach((c, i) => {
      const b = snapCueBeats(list[i]);
      if (b != null) this._cueLens.set(cueKey(c), b);
    });
  }

  _beatSeconds() {
    return 60 / (Number(this.bpm) > 0 ? Number(this.bpm) : 120);
  }

  /** Own-length cues end after their beats (clip seconds = song seconds × rate), capped at the clip end. */
  getSliceBounds(sliceIdx) {
    const b = super.getSliceBounds(sliceIdx);
    if (!this.ownLengthActive) return b;
    const dur = this.clipDuration;
    if (!dur) return b;
    const n = Math.max(1, this.pieceCount);
    const idx = (((sliceIdx | 0) % n) + n) % n;
    const want = this.cueLengthBeats(idx) * this._beatSeconds() * this.playbackRate;
    const endSec = Math.min(dur, b.startSec + want);
    return { ...b, endSec, endNorm: endSec / dur, durSec: Math.max(0.005, endSec - b.startSec) };
  }

  _cuePoints() {
    return cuePiecePoints(this._cues, this.clipDuration, this._loopEnd, MIN_GAP);
  }

  /** Cue seconds that start pieces (index = piece index). */
  _visibleCueSeconds() {
    const dur = this.clipDuration;
    return this._cuePoints().slice(0, -1).map((p) => p * dur);
  }

  /** Cues past the trim end (kept so moving the end back brings them back). */
  _hiddenCues() {
    const dur = this.clipDuration;
    return dur ? this._cues.filter((c) => c / dur >= this._loopEnd - MIN_GAP) : [];
  }

  // ---- Piece geometry: cue mode reports cue pieces through the slicer's API ----
  // (`slices` stays the slice-mode setting; `pieceCount` / `slicePoints` follow the mode.)

  get pieceCount() {
    return this._cueMode && this._cues ? this._cuePoints().length - 1 : super.pieceCount;
  }

  get slicePoints() {
    return this._cueMode && this._cues ? this._cuePoints() : super.slicePoints;
  }
  set slicePoints(pts) {
    super.slicePoints = pts; // saved dividers belong to slice mode
  }

  /** In cue mode the start is the first cue. */
  get loopStart() {
    return this._cueMode && this._cues ? this._cuePoints()[0] : super.loopStart;
  }
  set loopStart(v) {
    if (this._cueMode) {
      this.setSliceBoundary(0, v);
      return;
    }
    super.loopStart = v;
  }
  get loopEnd() {
    return super.loopEnd;
  }
  set loopEnd(v) {
    super.loopEnd = v;
  }

  /** The slice-mode trim start, whatever the mode (saved with the song). */
  get sliceTrimStart() {
    return this._loopStart;
  }

  get originalBpm() {
    if (!this._cueMode) return super.originalBpm;
    const pts = this._cuePoints();
    const dur = this.clipDuration * Math.max(MIN_GAP, pts[pts.length - 1] - pts[0]);
    return dur ? (this.effectiveBars * 4 * 60) / dur : 120;
  }

  setSliceBoundary(idx, norm) {
    if (!this._cueMode) return super.setSliceBoundary(idx, norm);
    const raw = Number(norm);
    const dur = this.clipDuration;
    if (!Number.isFinite(raw) || !dur) return;
    const pts = this._cuePoints();
    const n = pts.length - 1;
    if (idx >= n) {
      this._loopEnd = clamp(raw, pts[n - 1] + MIN_GAP, 1);
      return;
    }
    const lo = idx > 0 ? pts[idx - 1] + MIN_GAP : 0;
    const hi = pts[idx + 1] - MIN_GAP;
    if (hi < lo) return;
    const visible = pts.slice(0, -1);
    const from = visible[idx] * dur;
    visible[idx] = clamp(raw, lo, hi);
    const to = Math.round(visible[idx] * dur * 1000) / 1000;
    this._setCues([...visible.map((p) => p * dur), ...this._hiddenCues()], dur, { from, to });
  }

  /** Double-click: the end handle resets the trim; a cue is removed. */
  resetSliceBoundary(idx) {
    if (!this._cueMode) return super.resetSliceBoundary(idx);
    const n = this._cuePoints().length - 1;
    if (idx >= n) {
      this._loopEnd = 1;
      return;
    }
    this.removeCue(idx);
  }
}
installSampleCatalog(WebAudioVideoSlicer.prototype);

// ---- Controls companion component ----

export class WebAudioVideoSlicerControls extends WebAudioSampleSlicerControls {
  static SLIDER_DEFS = sliderDefs(WebAudioVideoSlicer.PARAMS);

  constructor() {
    super();
    this._surface = null;
    this._statusEl = null;
    this._onClipStatus = (e) => this._renderClipStatus(e.detail);
    // Cue pieces depend on the clip's length: rebuild pads / step options once it decodes.
    this._onSampleLoaded = () => {
      if (this._padEls.length !== this.sliceCount) this._onSlicesChanged({ normalizeSteps: false });
      else this._drawWaveform();
    };
  }

  _defaultColor() {
    return "#f6c";
  }
  _defaultTitle() {
    return "Video Slicer";
  }
  _fxTitle() {
    return "Video FX";
  }

  /** The `<wam-video-surface>` in the expanded panel (move it elsewhere to show the picture there). */
  get videoSurface() {
    return this._surface;
  }

  get hasPresets() {
    return (this._instrument?.sampleKeys?.length ?? 0) > 0;
  }

  formatStepNote(midi) {
    const idx = this._instrument ? this._instrument.midiToSlice(midi) : 0;
    return `${this._instrument?.cueMode ? "C" : "S"}${String(idx + 1).padStart(2, "0")}`;
  }

  _sliceNoteOptions(count = this.sliceCount) {
    const p = this._instrument?.cueMode ? "C" : "S";
    return super._sliceNoteOptions(count).map(([label, midi], i) => [`${p}${i + 1}`, midi]);
  }

  _rebuildSlicePads() {
    super._rebuildSlicePads();
    if (!this._instrument?.cueMode) return;
    this._padEls.forEach((btn, i) => {
      btn.textContent = `C${i + 1}`;
      btn.title = `Cue ${i + 1} (MIDI ${this.sliceToMidi(i)})`;
    });
  }

  _buildControls(controls, expanded, mkSlider, ctx, options) {
    super._buildControls(controls, expanded, mkSlider, ctx, options);
    const inst = this._instrument;
    inst.removeEventListener("clip-status", this._onClipStatus);
    inst.addEventListener("clip-status", this._onClipStatus);

    // Wording: clips, not loops.
    const sampleTitle = controls.querySelector(".wam-section > .wam-title");
    if (sampleTitle) sampleTitle.textContent = "Clip";
    const fileLabel = this._picker?.fileWrap?.querySelector("label");
    if (fileLabel) {
      fileLabel.textContent = "Clip";
      fileLabel.setAttribute("data-tooltip", "Select a video clip. Step through the folder with the prev/next buttons. To use your own: drop a video file (MP4, WebM, MOV) anywhere on this panel, paste a copied file (Ctrl+V) while this track is focused, or press LOAD.");
    }
    if (this._waveEmpty) this._waveEmpty.textContent = "No clip (drop or paste a video file, or LOAD)";
    this._buildLoadButton();
    const shapeCtrl = [...controls.querySelectorAll(".wam-section")]
      .find((el) => el.querySelector(".wam-title")?.textContent === "Shape")
      ?.querySelector(".wam-section-controls");
    shapeCtrl?.appendChild(mkSlider("endMode"));
    if (this._waveWrap) {
      this._waveWrap.title = "Drag [ ] trim handles or piece dividers; click a piece to audition. Cue mode: double-click to add a cue, double-click a cue to remove it.";
    }

    // ---- Cues section ----
    const { el: cueEl, controls: cueCtrl } = createSection("Cues");
    cueCtrl.appendChild(mkSlider("cueMode"));
    cueCtrl.appendChild(mkSlider("cueOwnLength"));
    cueCtrl.appendChild(mkSlider("cueBeats"));
    const actions = createCtrl("Edit", { tooltip: "Add a cue where the picture is now, or clear every cue." });
    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:.25rem;";
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "wam-wave-btn";
    addBtn.dataset.videoAddCue = "";
    addBtn.textContent = "+ CUE";
    addBtn.setAttribute("data-tooltip", "Add a cue at the current picture position (turns on cue mode)");
    addBtn.addEventListener("click", () => this.addCueAtPlayhead());
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "wam-wave-btn";
    clearBtn.dataset.videoClearCues = "";
    clearBtn.textContent = "CLEAR";
    clearBtn.setAttribute("data-tooltip", "Remove every cue (cue mode then plays the whole trim as one piece)");
    clearBtn.addEventListener("click", () => {
      this._instrument?.clearCues();
      this._onSlicesChanged({ normalizeSteps: true });
      this._emitChange();
    });
    row.append(addBtn, clearBtn);
    actions.appendChild(row);
    cueCtrl.appendChild(actions);
    controls.appendChild(cueEl);

    // ---- Picture: the surface sits on top of the waveform stage ----
    const stage = this._waveWrap?.parentElement;
    this._surface = document.createElement("wam-video-surface");
    this._surface.style.cssText = "width:min(100%, 420px);margin:0 auto;";
    this._surface.bind(inst);
    this._statusEl = document.createElement("div");
    this._statusEl.className = "wam-video-status";
    this._statusEl.style.cssText = "font-family:monospace;font-size:.68rem;color:#fbbf24;";
    stage?.prepend(this._surface, this._statusEl); // the stage already takes dropped clips

    // Cue mode: double-click empty waveform space adds a cue there.
    this._waveWrap?.addEventListener("dblclick", (e) => {
      if (e.defaultPrevented || !this._instrument?.cueMode) return;
      const rect = this._waveWrap.getBoundingClientRect();
      const norm = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      this.addCue(norm * this._instrument.clipDuration);
    });

    this._renderClipStatus(inst.clipStatus);
  }

  /** Add a cue at `sec` (switching to cue mode), refresh pads / steps / waveform. */
  addCue(sec) {
    const inst = this._instrument;
    if (!inst?.clipDuration) return -1;
    if (!inst.cueMode) this._setParam("cueMode", true);
    const idx = inst.addCue(sec);
    this._onSlicesChanged({ normalizeSteps: true });
    this._emitChange();
    return idx;
  }

  addCueAtPlayhead() {
    return this._instrument ? this.addCue(this._instrument.positionNow()) : -1;
  }

  /** Set a param on the instrument and sync its control, as if the user changed it. */
  _setParam(param, value) {
    this._onSliderInput(param, value);
  }

  _onSliderInput(param, value) {
    super._onSliderInput(param, value);
    if (param === "cueMode") this._onSlicesChanged({ normalizeSteps: true });
    // Own-length bars depend on these (and Sync / Fit Loop / Speed / Pitch change the playback rate).
    if (["cueOwnLength", "cueBeats", "tempoSync", "fitLoop", "speedMultiplier", "pitch", "bars"].includes(param)) this._drawWaveform();
  }

  // ---- Own-length cues on the strip: a bar per cue in the bottom lane, its end draggable ----

  _extraWaveHandles() {
    const inst = this._instrument;
    if (!inst?.ownLengthActive || !inst.clipDuration) return null;
    return Array.from({ length: inst.pieceCount }, (_, i) => ({
      handle: { kind: "cueEnd", index: i },
      norm: inst.getSliceBounds(i).endNorm,
      lane: "bottom",
    }));
  }

  /** Drag a cue's end to set its own length; double-click (norm null) goes back to Cue Len. */
  _onExtraWaveHandle(handle, norm) {
    const inst = this._instrument;
    if (handle?.kind !== "cueEnd" || !inst) return;
    if (norm == null) inst.setCueLength(handle.index, null);
    else inst.setCueEnd(handle.index, norm);
    this._drawWaveform();
    this._emitChange();
  }

  _drawWaveform() {
    super._drawWaveform();
    this._drawCueLengths();
  }

  _drawCueLengths() {
    const inst = this._instrument;
    const canvas = this._waveCanvas;
    if (!inst?.ownLengthActive || !inst.clipDuration || !canvas) return;
    const g = canvas.getContext?.("2d");
    if (!g) return;
    const W = canvas.width;
    const H = canvas.height;
    const dpr = W / Math.max(1, canvas.clientWidth || W);
    const laneTop = Math.round(H * (1 - BOTTOM_LANE));
    const n = inst.pieceCount;
    const rowH = Math.max(3 * dpr, Math.min(7 * dpr, (H - laneTop - 2 * dpr) / Math.max(1, Math.min(n, 4))));
    const color = this._color || "#f6c";
    const hover = this._waveHover;
    const drag = this._waveWire?.getDragHandle?.() ?? null;
    g.save();
    g.setTransform?.(1, 0, 0, 1, 0, 0);
    g.fillStyle = "rgba(4, 6, 10, 0.45)";
    g.fillRect(0, laneTop, W, H - laneTop);
    for (let i = 0; i < n; i++) {
      const { startNorm, endNorm } = inst.getSliceBounds(i);
      const x0 = startNorm * W;
      const x1 = Math.max(x0 + 2 * dpr, endNorm * W);
      const y = laneTop + 1 * dpr + (i % 4) * rowH; // stagger so overlaps stay readable
      const hot = [hover, drag].some((h) => h?.kind === "cueEnd" && h.index === i);
      g.globalAlpha = i === this._activeSlice ? 0.95 : 0.6;
      g.fillStyle = color;
      g.fillRect(x0, y, x1 - x0, rowH - 1 * dpr);
      g.globalAlpha = 1;
      g.fillStyle = hot ? "#fff" : inst.hasOwnCueLength(i) ? "#fde047" : "rgba(255,255,255,0.75)";
      g.fillRect(x1 - (hot ? 3 : 2) * dpr, laneTop, (hot ? 3 : 2) * dpr, H - laneTop);
    }
    g.restore();
  }

  _renderClipStatus(status) {
    const level = status?.level ?? "ok";
    const msg = status?.message ?? "";
    if (this._surface) {
      this._surface.message = level === "loading" || level === "error" ? msg : "";
      this._surface.progress = level === "loading" ? (status?.progress ?? null) : null;
    }
    if (this._statusEl) {
      this._statusEl.textContent = level === "warn" ? msg : "";
      this._statusEl.hidden = level !== "warn" || !msg;
    }
    if (this._waveEmpty && level === "error") this._waveEmpty.textContent = msg;
    this._refreshLibraryButton();
  }

  /** LOAD: pick a video file from disk (works on phones, where dragging files isn't possible). */
  _buildLoadButton() {
    const row = this._sampleActionRow;
    if (!row || row.querySelector("[data-video-load]")) return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "video/*,.mp4,.m4v,.mov,.webm";
    input.hidden = true;
    input.setAttribute("data-video-file-input", "");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wam-wave-btn";
    btn.setAttribute("data-video-load", "");
    setIcon(btn, "folder-open", "LOAD");
    btn.setAttribute("data-tooltip", "Load a video file (MP4, WebM, MOV) from disk. It's saved with the song.");
    btn.addEventListener("click", () => input.click());
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      input.value = "";
      if (file) await this.loadDroppedClip(file);
    });
    // LOAD sits before TO LIBRARY (built by the Break Slicer base, ui/library-save.js).
    row.insertBefore(btn, this._libraryBtn ?? null);
    row.append(input);
  }

  /** TO LIBRARY failures show under the picture, like other clip messages. */
  _libraryError(message) {
    this._renderClipStatus({ level: "warn", message });
  }

  /** A video dropped anywhere on the panel replaces the clip; audio falls through to the page. */
  _wirePanelDrop() {
    wirePanelFileDrop(this, { kind: "video", onFile: (file) => this.loadDroppedFile(file) });
  }

  loadDroppedFile(file) {
    return this.loadDroppedClip(file);
  }

  /** Load a dropped / picked / pasted video File as the active clip (saved with the song as `fileData`). */
  async loadDroppedClip(file) {
    // Offer a conversion first when it's worth it (can't play here / too long / much bigger than needed).
    const probe = await this._probeDropped(file);
    if (probe) {
      const advice = conversionAdvice(probe);
      if (advice.reasons.length) {
        const choice = await this._askConvert(file, probe, advice);
        if (!choice) return false; // cancelled
        if (choice.convert) {
          file = await this._convertDropped(file, choice);
          if (!file) return false;
        }
      }
    }
    const check = checkClipLimits({ bytes: file.size ?? 0 });
    if (check.level === "refuse") {
      this._renderClipStatus({ level: "error", message: check.message });
      return false;
    }
    try {
      const dataUri = await readFileAsDataUri(file);
      return await this.loadEmbeddedSample(file.name, dataUri);
    } catch (err) {
      console.warn("[VideoSlicer] Failed to read dropped clip:", err);
      return false;
    }
  }

  /** What the dropped file is (null when Mediabunny can't read it: the decode then reports why). */
  _probeDropped(file) {
    return probeClip(file).catch(() => null);
  }

  /**
   * Ask before converting. Resolves `{ convert: true, start, end }`, `{ convert: false }`
   * (keep the original) or null (cancel).
   */
  async _askConvert(file, probe, advice) {
    const body = document.createElement("div");
    body.className = "wam-convert-body";
    body.setAttribute("data-convert-dialog", "");
    const list = document.createElement("ul");
    for (const r of advice.reasons) {
      const li = document.createElement("li");
      li.textContent = r.text;
      li.dataset.reason = r.code;
      list.append(li);
    }
    const estimate = document.createElement("p");
    estimate.className = "wam-convert-estimate";
    let startIn = null;
    let lenIn = null;
    const field = (label, value, max) => {
      const wrap = document.createElement("label");
      wrap.textContent = `${label} (s) `;
      const input = document.createElement("input");
      input.type = "number";
      input.className = "wam-input";
      input.min = "0";
      input.max = String(max);
      input.step = "0.1";
      input.value = String(value);
      input.style.width = "5.5em";
      input.addEventListener("keydown", (e) => e.stopPropagation());
      wrap.append(input);
      return { wrap, input };
    };
    const range = () => {
      const start = startIn ? Math.max(0, Math.min(probe.seconds, Number(startIn.value) || 0)) : 0;
      const len = lenIn ? Math.max(0.1, Number(lenIn.value) || 0) : probe.seconds;
      return { start, end: Math.min(probe.seconds, start + len) };
    };
    const updateEstimate = () => {
      const { start, end } = range();
      const mb = (n) => `${(n / (1024 * 1024)).toFixed(1)} MB`;
      estimate.textContent = `Now ${mb(probe.bytes)}, ${probe.width}×${probe.height}, ${probe.seconds.toFixed(1)} s. Converted: about ${mb(estimateConvertedBytes(end - start, probe))} at up to ${CONVERT.targetWidth} px, ${(end - start).toFixed(1)} s.`;
    };
    body.append(list);
    if (advice.trim) {
      const row = document.createElement("div");
      row.className = "wam-convert-trim";
      const s = field("Start", 0, probe.seconds);
      const l = field("Length", Math.min(probe.seconds, VIDEO_LIMITS.softSeconds).toFixed(1), probe.seconds);
      startIn = s.input;
      lenIn = l.input;
      startIn.setAttribute("data-convert-start", "");
      lenIn.setAttribute("data-convert-length", "");
      startIn.addEventListener("input", updateEstimate);
      lenIn.addEventListener("input", updateEstimate);
      row.append(s.wrap, " ", l.wrap);
      body.append(row);
    }
    body.append(estimate);
    updateEstimate();
    const choice = await choicePopover(`Convert "${file.name}" before loading?`, {
      body,
      dismissValue: null,
      choices: [
        { label: "Cancel", value: null, attr: "data-convert-cancel" },
        { label: "Keep original", value: "keep", attr: "data-convert-keep", disabled: !advice.canKeep },
        { label: "Convert", value: "convert", attr: "data-convert-ok", tone: "accent" },
      ],
    });
    if (choice === "keep") return { convert: false };
    if (choice !== "convert") return null;
    const { start, end } = range();
    const trimmed = start > 0 || end < probe.seconds;
    return { convert: true, ...(trimmed ? { start, end } : {}) };
  }

  /** Convert with progress over the picture; resolves the converted File, or null on failure. */
  async _convertDropped(file, { start, end } = {}) {
    let lastPct = -1;
    const show = (p) => {
      const pct = Math.floor(p * 100);
      if (pct === lastPct) return; // one update per whole percent
      lastPct = pct;
      this._renderClipStatus({ level: "loading", message: `Converting… ${pct}%`, progress: p });
    };
    show(0);
    try {
      const out = await convertClip(file, { start, end, onProgress: show });
      const stem = String(file.name || "clip").replace(/\.[a-z0-9]{1,5}$/i, "");
      return new File([out.bytes], stem + out.ext, { type: out.mime });
    } catch (err) {
      console.warn("[VideoSlicer] Conversion failed:", err);
      this._renderClipStatus({ level: "error", message: `Couldn't convert: ${err?.message || err}` });
      return null;
    }
  }

  disconnectedCallback() {
    super.disconnectedCallback?.();
    this._instrument?.removeEventListener("clip-status", this._onClipStatus);
  }

  // ---- Serialization: clip + slice-mode trim/dividers + cues ----

  _extendJSON(obj) {
    Object.assign(obj, this._picker?.toJSON() ?? {});
    const inst = this._instrument;
    if (!inst) return;
    if (inst.sliceTrimStart > 0) obj.loopStart = inst.sliceTrimStart;
    if (inst.loopEnd < 1) obj.loopEnd = inst.loopEnd;
    if (inst._slicePoints) obj.slicePoints = [...inst._slicePoints];
    if (inst.cues.length) obj.cues = inst.cues;
    const lens = inst.cueLengths;
    if (lens) obj.cueLengths = lens;
  }

  _restoreExtra(obj) {
    const inst = this._instrument;
    const wasCue = inst?._cueMode ?? false;
    if (inst) inst._cueMode = false;
    try {
      super._restoreExtra(obj);
    } finally {
      if (inst) {
        inst._cues = sanitizeCues(obj.cues);
        inst.cueLengths = obj.cueLengths ?? null;
        inst._cuesKey = obj.file || (obj.fileData ? "embedded-sample" : null);
        inst._cueMode = wasCue;
      }
    }
    this._onSlicesChanged({ normalizeSteps: false });
  }
}

WebAudioVideoSlicerControls.LIBRARY_KIND = "video";
// The media editor works on audio samples only: no EDIT here (a WAV would drop the picture).
WebAudioVideoSlicerControls.prototype._buildEditButton = () => null;
WebAudioVideoSlicerControls.prototype._buildRecordButton = () => null; // records audio only
WebAudioVideoSlicerControls.prototype.getEditableSample = async () => null;
if (!customElements.get("wam-video-slicer-controls")) {
  customElements.define("wam-video-slicer-controls", WebAudioVideoSlicerControls);
}
