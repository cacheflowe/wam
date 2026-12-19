import WebAudioSampleSlicer, { WebAudioSampleSlicerControls } from "./sample-slicer.js";
import { buildReverseBuffer, decodeDataUri, readFileAsDataUri } from "../global/sample-utils.js";
import { sliderDefs } from "../global/param-schema.js";
import { presetMap } from "../global/presets.js";
import { installSampleCatalog, sampleBasename } from "../global/sample-folders.js";
import { loadVideoClip, checkClipLimits, VIDEO_LIMITS } from "../global/video-clip.js";
import { VideoPlayhead, audibleTime, cuePiecePoints, sanitizeCues } from "../global/video-playhead.js";
import { extractHighResPeaks } from "../ui/waveform-trim.js";
import { createSection, createCtrl } from "../ui/controls-base.js";
import "../ui/video-surface.js";
import { setIcon } from "../ui/icons.js";
import presetData from "../presets/video-slicer.json" with { type: "json" };

const VIDEO_EXT_RE = /\.(mp4|m4v|mov|webm)$/i;
const MIN_GAP = 0.005; // smallest piece, as a fraction of the clip (matches the Break Slicer)

/** True when a File looks like a video clip (by MIME or extension). */
export function isVideoFile(file) {
  if (!file) return false;
  if (typeof file.type === "string" && file.type.toLowerCase().startsWith("video/")) return true;
  return VIDEO_EXT_RE.test(String(file.name ?? ""));
}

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
 */
export default class WebAudioVideoSlicer extends WebAudioSampleSlicer {
  static PRESET_DATA = presetData;
  static PRESETS = presetMap(presetData);

  static PARAMS = [
    ...WebAudioSampleSlicer.PARAMS,
    {
      param: "cueMode", label: "Cues", type: "bool",
      group: "seq", priority: 3, rand: false,
      tooltip: "Play custom cue points instead of equal slices. Each cue plays to the next one.",
    },
  ];

  constructor(ctx, preset = "Default") {
    super(ctx, preset);
    this._cues = []; // seconds on the clip, sorted
    this._cuesKey = null; // the clip the cues were set on
    if (this._cueMode === undefined) this._cueMode = false;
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
    this._setClipStatus("loading", "Decoding clip…");
    try {
      const bytes = await this._fetchClipBytes(url);
      const pre = checkClipLimits({ bytes: bytes.byteLength });
      if (pre.level === "refuse") throw new Error(pre.message);

      const clip = await this.decodeClip(bytes, this.ctx, { frameWidth: VIDEO_LIMITS.frameWidth });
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
      if (this._cuesKey != null && sampleBasename(this._cuesKey) !== sampleBasename(sampleKey)) this._cues = [];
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

  /** Decoded frames are big: keep only the active clip's. */
  _evictClips(keepKey) {
    for (const [key, entry] of this._samples) {
      if (key === keepKey) continue;
      entry.frames?.close?.();
      this._samples.delete(key);
    }
  }

  _setClipStatus(level, message = "") {
    this.clipStatus = { level, message };
    this.dispatchEvent(new CustomEvent("clip-status", { detail: this.clipStatus }));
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

  /** Source time showing now: the playhead, or the first piece's start before anything plays. */
  positionNow(now = audibleTime(this.ctx)) {
    const pos = this.playhead.positionAt(now);
    return pos ?? this.slicePoints[0] * this.clipDuration;
  }

  /** The frame to draw now (for `<wam-video-surface>`), or null without a clip. */
  currentFrame(now = audibleTime(this.ctx)) {
    const frames = this.frames;
    if (!frames?.count) return null;
    return frames.frameAt(this.positionNow(now));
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

  _setCues(list, dur = this.clipDuration || Infinity) {
    this._cues = sanitizeCues(list, dur);
    this._cuesKey = this._activeSampleKey ?? this._cuesKey;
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
    visible[idx] = clamp(raw, lo, hi);
    this._setCues([...visible.map((p) => p * dur), ...this._hiddenCues()], dur);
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
    this._wirePanelDrop();
    if (this._waveWrap) {
      this._waveWrap.title = "Drag [ ] trim handles or piece dividers; click a piece to audition. Cue mode: double-click to add a cue, double-click a cue to remove it.";
    }

    // ---- Cues section ----
    const { el: cueEl, controls: cueCtrl } = createSection("Cues");
    cueCtrl.appendChild(mkSlider("cueMode"));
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
  }

  _renderClipStatus(status) {
    const level = status?.level ?? "ok";
    const msg = status?.message ?? "";
    if (this._surface) this._surface.message = level === "loading" || level === "error" ? msg : "";
    if (this._statusEl) {
      this._statusEl.textContent = level === "warn" ? msg : "";
      this._statusEl.hidden = level !== "warn" || !msg;
    }
    if (this._waveEmpty && level === "error") this._waveEmpty.textContent = msg;
  }

  _wireAudioDrop(targetEl) {
    if (!targetEl) return;
    targetEl.addEventListener("dragover", (e) => {
      const files = [...(e.dataTransfer?.files ?? [])];
      const items = [...(e.dataTransfer?.items ?? [])];
      if (!files.some(isVideoFile) && !items.some((it) => it.kind === "file")) return;
      e.preventDefault();
      e.stopPropagation();
      targetEl.setAttribute("data-drop-hover", "");
    });
    targetEl.addEventListener("dragleave", () => targetEl.removeAttribute("data-drop-hover"));
    targetEl.addEventListener("drop", async (e) => {
      targetEl.removeAttribute("data-drop-hover");
      const file = [...(e.dataTransfer?.files ?? [])].find(isVideoFile);
      if (!file) return;
      e.preventDefault();
      e.stopPropagation();
      await this.loadDroppedClip(file);
    });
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
    row.append(btn, input);
  }

  /**
   * The whole panel takes a dropped video (not only the picture / waveform), so
   * it never falls through to the page's "add a track" drop.
   */
  _wirePanelDrop() {
    if (this._panelDropWired) return;
    this._panelDropWired = true;
    const carriesVideo = (dt) =>
      [...(dt?.files ?? [])].some(isVideoFile) ||
      [...(dt?.items ?? [])].some((it) => it.kind === "file" && (!it.type || it.type.startsWith("video/")));
    this.addEventListener("dragover", (e) => {
      if (!carriesVideo(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      this.setAttribute("data-drop-hover", "");
    });
    this.addEventListener("dragleave", (e) => {
      if (!e.relatedTarget || !this.contains(e.relatedTarget)) this.removeAttribute("data-drop-hover");
    });
    this.addEventListener("drop", async (e) => {
      this.removeAttribute("data-drop-hover");
      const file = [...(e.dataTransfer?.files ?? [])].find(isVideoFile);
      if (!file) return;
      e.preventDefault();
      e.stopPropagation();
      await this.loadDroppedClip(file);
    });
  }

  /** Load a dropped / picked / pasted video File as the active clip (saved with the song as `fileData`). */
  async loadDroppedClip(file) {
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
        inst._cuesKey = obj.file || (obj.fileData ? "embedded-sample" : null);
        inst._cueMode = wasCue;
      }
    }
    this._onSlicesChanged({ normalizeSteps: false });
  }
}

if (!customElements.get("wam-video-slicer-controls")) {
  customElements.define("wam-video-slicer-controls", WebAudioVideoSlicerControls);
}
