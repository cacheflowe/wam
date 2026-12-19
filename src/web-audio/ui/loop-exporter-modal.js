/**
 * <wam-loop-exporter> — Aspect-locked 2/4/8-bar A/V Loop Export Preview Overlay.
 *
 * Launches from Playground's Record drawer to frame either Data HUD (`#hud-visuals-app`)
 * or 3D Stage (`#visuals-app`) at exact `16:9` / `1:1` / `9:16` proportions, runs a
 * bar-synced preroll + loop capture (canvas stream for 3D, Region Capture for Data HUD),
 * previews the rendered video on repeat, and downloads MP4/WebM + sample-exact WAV.
 */
import {
  EXPORT_ASPECTS,
  EXPORT_BAR_OPTIONS,
  EXPORT_PREROLL_OPTIONS,
  acquireStageVideoStream,
  buildExportUrl,
  computeLoopPlan,
  runLoopExport,
  sanitizeFilename,
} from "../global/loop-exporter.js";
import { icon, iconLabel, setIcon } from "./icons.js";

const SCENE_OPTIONS = Object.freeze([
  { id: "obsidian-core", label: "Obsidian Core" },
  { id: "monolith-stage", label: "Monolith Stage" },
  { id: "shadow-grid", label: "Shadow Grid" },
  { id: "void-corridor", label: "Void Corridor" },
  { id: "obsidian-vgpu", label: "Obsidian Glass (WebGPU)" },
]);

const PALETTE_OPTIONS = Object.freeze([
  { id: "chroma", label: "Monolith + Chroma" },
  { id: "monolith", label: "Monolith B/W" },
  { id: "phosphor", label: "Phosphor CRT" },
  { id: "amber", label: "Amber Scope" },
]);

const MORPH_OPTIONS = Object.freeze(["2bar", "bar", "4bar", "beat", "off"]);

let _cssInjected = false;
function injectCSS() {
  if (_cssInjected || typeof document === "undefined") return;
  _cssInjected = true;
  const style = document.createElement("style");
  style.textContent = /* css */ `
    wam-loop-exporter {
      position: fixed;
      inset: 0;
      z-index: 1200;
      display: flex;
      flex-direction: column;
      background: rgba(6, 7, 12, 0.94);
      backdrop-filter: blur(8px);
      color: #d6d8ea;
      font: 12px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    wam-loop-exporter[hidden] {
      display: none !important;
    }
    wam-loop-exporter .wle-bar-top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      padding: 8px 14px;
      background: #10121c;
      border-bottom: 1px solid #282b42;
      flex: 0 0 auto;
    }
    wam-loop-exporter .wle-title {
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: #9b8dff;
      margin-right: 4px;
    }
    wam-loop-exporter .wle-group {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      background: #171a29;
      border: 1px solid #282c44;
      border-radius: 5px;
      padding: 2px 5px;
    }
    wam-loop-exporter .wle-lbl {
      font-size: 10px;
      text-transform: uppercase;
      opacity: 0.7;
      margin-right: 2px;
    }
    wam-loop-exporter .wle-btn,
    wam-loop-exporter .wle-select {
      font: inherit;
      font-size: 11px;
      line-height: 1.2;
      padding: 4px 8px;
      margin: 0;
      width: auto;
      border-radius: 4px;
      border: 1px solid #303452;
      background: #1a1d2e;
      color: #dfe1f4;
      cursor: pointer;
    }
    wam-loop-exporter .wle-btn:hover {
      border-color: #6b6b9c;
      color: #fff;
    }
    wam-loop-exporter .wle-btn[data-active="true"] {
      background: #2b2266;
      border-color: #9b8dff;
      color: #fff;
      font-weight: 700;
    }
    wam-loop-exporter .wle-btn-primary {
      background: #7f1d1d;
      border-color: #ef4444;
      color: #fff;
      font-weight: 700;
    }
    wam-loop-exporter .wle-btn-primary[data-recording="true"] {
      background: #b91c1c;
      animation: wlePulse 1s infinite alternate;
    }
    @keyframes wlePulse {
      from { filter: brightness(1); }
      to { filter: brightness(1.22); }
    }
    wam-loop-exporter .wle-spacer {
      margin-left: auto;
    }
    wam-loop-exporter .wle-body {
      position: relative;
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      overflow: hidden;
    }
    wam-loop-exporter .wle-viewport {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      border: 1px solid #383d5c;
      box-shadow: 0 18px 48px rgba(0, 0, 0, 0.75);
      background: #050508;
      overflow: hidden;
    }
    wam-loop-exporter .wle-stage {
      position: relative;
      background: #050508;
      overflow: hidden;
      transform-origin: center center;
      flex: 0 0 auto;
    }
    wam-loop-exporter .wle-iframe {
      display: block;
      width: 100%;
      height: 100%;
      border: 0;
      background: #050508;
    }
    wam-loop-exporter .wle-review {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      width: 100%;
      height: 100%;
    }
    wam-loop-exporter .wle-review[hidden] {
      display: none !important;
    }
    wam-loop-exporter .wle-video {
      max-width: 100%;
      max-height: calc(100% - 70px);
      background: #000;
      border: 1px solid #383d5c;
    }
    wam-loop-exporter .wle-review-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }
    wam-loop-exporter .wle-meta {
      font-size: 11px;
      color: #a6add0;
      margin-right: 6px;
    }
    wam-loop-exporter .wle-foot {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 14px;
      background: #10121c;
      border-top: 1px solid #282b42;
      flex: 0 0 auto;
    }
    wam-loop-exporter .wle-progress-track {
      flex: 1 1 auto;
      height: 8px;
      background: #191c2b;
      border: 1px solid #2b2f48;
      border-radius: 4px;
      overflow: hidden;
    }
    wam-loop-exporter .wle-progress-fill {
      height: 100%;
      width: 0%;
      background: linear-gradient(90deg, #6366f1, #22c55e);
      transition: width 80ms linear;
    }
    wam-loop-exporter .wle-status {
      min-width: 240px;
      font-size: 11px;
      color: #b8bddc;
    }
    wam-loop-exporter .wle-status[data-error="true"] {
      color: #ff8e9e;
    }
  `;
  document.head.appendChild(style);
}

export default class WamLoopExporterModal extends HTMLElement {
  constructor() {
    super();
    this._hooks = {};
    this._source = "hud";
    this._aspectId = "16:9";
    this._bars = 4;
    this._prerollBars = 1;
    this._sceneId = SCENE_OPTIONS[0].id;
    this._paletteId = PALETTE_OPTIONS[0].id;
    this._morphMode = MORPH_OPTIONS[0];

    this._built = false;
    this._rendering = false;
    this._activeJob = null;
    this._activeVideoCleanup = null;
    this._result = null;
    this._videoUrl = null;
    this._onKeyDown = (e) => {
      if (e.key === "Escape" && !this.hidden) this.close();
    };
    this._onResize = () => this._layoutStage();
  }

  configure(hooks = {}) {
    this._hooks = { ...hooks };
    return this;
  }

  open({ source } = {}) {
    if (!this._built) this._build();
    if (source === "hud" || source === "3d") this._source = source;
    this.hidden = false;
    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("resize", this._onResize);
    this._clearReview();
    this._syncUI();
    this._reloadIframe();
    this._layoutStage();
    this._setStatus("Ready — frames aligned to bar downbeat");
    return this;
  }

  close() {
    this._cancelRender();
    this._clearReview();
    this.hidden = true;
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("resize", this._onResize);
    if (this._iframe) this._iframe.src = "about:blank";
  }

  disconnectedCallback() {
    this.close();
  }

  _build() {
    injectCSS();
    this._built = true;
    this.innerHTML = "";
    this.hidden = true;

    const top = document.createElement("div");
    top.className = "wle-bar-top";

    const title = document.createElement("span");
    title.className = "wle-title";
    title.textContent = "A/V Loop Exporter";
    top.appendChild(title);

    // Source tabs
    const srcGrp = document.createElement("div");
    srcGrp.className = "wle-group";
    this._hudBtn = this._mkBtn("Data HUD", "data-exp-source", "hud", () => this._setSource("hud"));
    this._3dBtn = this._mkBtn("3D Stage", "data-exp-source", "3d", () => this._setSource("3d"));
    srcGrp.append(this._hudBtn, this._3dBtn);
    top.appendChild(srcGrp);

    // 3D Scene / HUD Palette sub-controls
    const subGrp = document.createElement("div");
    subGrp.className = "wle-group";
    this._sceneSelect = document.createElement("select");
    this._sceneSelect.className = "wle-select";
    this._sceneSelect.setAttribute("data-exp-scene", "");
    for (const s of SCENE_OPTIONS) {
      const o = document.createElement("option");
      o.value = s.id;
      o.textContent = s.label;
      this._sceneSelect.appendChild(o);
    }
    this._sceneSelect.addEventListener("change", () => {
      this._sceneId = this._sceneSelect.value;
      this._reloadIframe();
    });

    this._paletteSelect = document.createElement("select");
    this._paletteSelect.className = "wle-select";
    this._paletteSelect.setAttribute("data-exp-palette", "");
    for (const p of PALETTE_OPTIONS) {
      const o = document.createElement("option");
      o.value = p.id;
      o.textContent = p.label;
      this._paletteSelect.appendChild(o);
    }
    this._paletteSelect.addEventListener("change", () => {
      this._paletteId = this._paletteSelect.value;
      this._reloadIframe();
    });

    this._morphSelect = document.createElement("select");
    this._morphSelect.className = "wle-select";
    this._morphSelect.setAttribute("data-exp-morph", "");
    for (const m of MORPH_OPTIONS) {
      const o = document.createElement("option");
      o.value = m;
      o.textContent = `morph:${m}`;
      this._morphSelect.appendChild(o);
    }
    this._morphSelect.addEventListener("change", () => {
      this._morphMode = this._morphSelect.value;
      this._reloadIframe();
    });
    subGrp.append(this._sceneSelect, this._paletteSelect, this._morphSelect);
    top.appendChild(subGrp);

    // Aspect pills
    const aspGrp = document.createElement("div");
    aspGrp.className = "wle-group";
    this._aspectBtns = new Map();
    for (const asp of EXPORT_ASPECTS) {
      const b = this._mkBtn(asp.id, "data-exp-aspect", asp.id, () => this._setAspect(asp.id));
      aspGrp.appendChild(b);
      this._aspectBtns.set(asp.id, b);
    }
    top.appendChild(aspGrp);

    // Bars & Preroll selects
    const timeGrp = document.createElement("div");
    timeGrp.className = "wle-group";
    const barsLbl = document.createElement("span");
    barsLbl.className = "wle-lbl";
    barsLbl.textContent = "Loop";
    this._barsSelect = document.createElement("select");
    this._barsSelect.className = "wle-select";
    this._barsSelect.setAttribute("data-exp-bars", "");
    for (const b of EXPORT_BAR_OPTIONS) {
      const o = document.createElement("option");
      o.value = String(b);
      o.textContent = `${b} bars`;
      this._barsSelect.appendChild(o);
    }
    this._barsSelect.value = String(this._bars);
    this._barsSelect.addEventListener("change", () => {
      this._bars = Number(this._barsSelect.value) || 4;
      this._reloadIframe();
    });

    const preLbl = document.createElement("span");
    preLbl.className = "wle-lbl";
    preLbl.textContent = "Preroll";
    this._prerollSelect = document.createElement("select");
    this._prerollSelect.className = "wle-select";
    this._prerollSelect.setAttribute("data-exp-preroll", "");
    for (const p of EXPORT_PREROLL_OPTIONS) {
      const o = document.createElement("option");
      o.value = String(p);
      o.textContent = `${p} bar${p === 1 ? "" : "s"}`;
      this._prerollSelect.appendChild(o);
    }
    this._prerollSelect.value = String(this._prerollBars);
    this._prerollSelect.addEventListener("change", () => {
      this._prerollBars = Number(this._prerollSelect.value) || 0;
    });
    timeGrp.append(barsLbl, this._barsSelect, preLbl, this._prerollSelect);
    top.appendChild(timeGrp);

    const spacer = document.createElement("span");
    spacer.className = "wle-spacer";
    top.appendChild(spacer);

    this._renderBtn = document.createElement("button");
    this._renderBtn.type = "button";
    this._renderBtn.className = "wle-btn wle-btn-primary";
    this._renderBtn.setAttribute("data-exp-render", "");
    setIcon(this._renderBtn, "circle-dot", "Render Loop");
    this._renderBtn.addEventListener("click", () => {
      if (this._rendering) this._cancelRender();
      else this._startRender();
    });

    this._closeBtn = document.createElement("button");
    this._closeBtn.type = "button";
    this._closeBtn.className = "wle-btn";
    this._closeBtn.setAttribute("data-exp-close", "");
    setIcon(this._closeBtn, "x", "Close");
    this._closeBtn.addEventListener("click", () => this.close());

    top.append(this._renderBtn, this._closeBtn);

    // Body: Live aspect-locked stage + post-render review pane
    const body = document.createElement("div");
    body.className = "wle-body";
    this._bodyEl = body;

    this._viewportEl = document.createElement("div");
    this._viewportEl.className = "wle-viewport";
    this._viewportEl.setAttribute("data-exp-viewport", "");

    this._stageEl = document.createElement("div");
    this._stageEl.className = "wle-stage";
    this._stageEl.setAttribute("data-exp-stage", "");

    this._iframe = document.createElement("iframe");
    this._iframe.className = "wle-iframe";
    this._iframe.setAttribute("data-exp-iframe", "");
    this._iframe.title = "Loop Export Stage";
    this._iframe.addEventListener("load", () => this._hooks.onSnapshotReplay?.());
    this._stageEl.appendChild(this._iframe);
    this._viewportEl.appendChild(this._stageEl);

    this._reviewEl = document.createElement("div");
    this._reviewEl.className = "wle-review";
    this._reviewEl.setAttribute("data-exp-review", "");
    this._reviewEl.hidden = true;

    this._videoEl = document.createElement("video");
    this._videoEl.className = "wle-video";
    this._videoEl.setAttribute("data-exp-video", "");
    this._videoEl.controls = true;
    this._videoEl.loop = true;
    this._videoEl.autoplay = true;
    this._videoEl.playsInline = true;

    const rBar = document.createElement("div");
    rBar.className = "wle-review-bar";
    this._metaEl = document.createElement("span");
    this._metaEl.className = "wle-meta";
    this._metaEl.setAttribute("data-exp-meta", "");

    this._dlVideoBtn = this._mkBtn("Download Video", "data-exp-dl-video", "", () => this._downloadVideo());
    setIcon(this._dlVideoBtn, "download", "Download Video");
    this._dlWavBtn = this._mkBtn("Download Loop WAV", "data-exp-dl-wav", "", () => this._downloadWav());
    setIcon(this._dlWavBtn, "download", "Download Loop WAV");
    this._rerenderBtn = this._mkBtn("Re-render", "data-exp-rerender", "", () => {
      this._clearReview();
      this._layoutStage();
      this._startRender();
    });
    this._backBtn = this._mkBtn("Live Stage", "data-exp-back", "", () => {
      this._clearReview();
      this._layoutStage();
      this._setStatus("Ready — adjust framing or re-render");
    });

    setIcon(this._rerenderBtn, "rotate-ccw", "Re-render");
    rBar.append(this._metaEl, this._dlVideoBtn, this._dlWavBtn, this._rerenderBtn, this._backBtn);
    this._reviewEl.append(this._videoEl, rBar);
    body.append(this._viewportEl, this._reviewEl);

    // Footer status & progress bar
    const foot = document.createElement("div");
    foot.className = "wle-foot";
    this._statusEl = document.createElement("span");
    this._statusEl.className = "wle-status";
    this._statusEl.setAttribute("data-exp-status", "");
    const pTrack = document.createElement("div");
    pTrack.className = "wle-progress-track";
    this._progressFill = document.createElement("div");
    this._progressFill.className = "wle-progress-fill";
    this._progressFill.setAttribute("data-exp-progress", "");
    pTrack.appendChild(this._progressFill);
    foot.append(this._statusEl, pTrack);

    this.append(top, body, foot);
  }

  _mkBtn(label, attr, val, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "wle-btn";
    if (attr) b.setAttribute(attr, val);
    b.textContent = label;
    b.addEventListener("click", onClick);
    return b;
  }

  _setSource(src) {
    if (this._rendering) return;
    this._source = src === "3d" ? "3d" : "hud";
    this._clearReview();
    this._syncUI();
    this._reloadIframe();
    this._layoutStage();
  }

  _setAspect(aspectId) {
    if (this._rendering) return;
    if (!EXPORT_ASPECTS.some((a) => a.id === aspectId)) return;
    this._aspectId = aspectId;
    this._syncUI();
    this._layoutStage();
  }

  _syncUI() {
    if (!this._built) return;
    this._hudBtn.dataset.active = String(this._source === "hud");
    this._3dBtn.dataset.active = String(this._source === "3d");
    this._sceneSelect.hidden = this._source !== "3d";
    this._paletteSelect.hidden = this._source !== "hud";
    this._morphSelect.hidden = this._source !== "hud";
    this._sceneSelect.value = this._sceneId;
    this._paletteSelect.value = this._paletteId;
    this._morphSelect.value = this._morphMode;
    this._barsSelect.value = String(this._bars);
    this._prerollSelect.value = String(this._prerollBars);
    for (const [id, btn] of this._aspectBtns) {
      btn.dataset.active = String(id === this._aspectId);
    }
    this._renderBtn.dataset.recording = String(this._rendering);
    setIcon(this._renderBtn, this._rendering ? "square" : "circle-dot", this._rendering ? "Cancel" : "Render Loop");
  }

  _reloadIframe() {
    if (!this._iframe) return;
    const url = buildExportUrl({
      source: this._source,
      loopBars: this._bars,
      scene: this._sceneId,
      palette: this._paletteId,
      morph: this._morphMode,
    });
    if (this._iframe.getAttribute("src") !== url) {
      this._iframe.setAttribute("src", url);
    }
  }

  _layoutStage() {
    if (!this._bodyEl || !this._viewportEl || !this._stageEl) return;
    const asp = EXPORT_ASPECTS.find((a) => a.id === this._aspectId) || EXPORT_ASPECTS[0];
    const availW = Math.max(320, (this._bodyEl.clientWidth || window.innerWidth || 1280) - 32);
    const availH = Math.max(200, (this._bodyEl.clientHeight || window.innerHeight || 720) - 32);
    const scale = Math.min(availW / asp.width, availH / asp.height, 1);
    const boxW = Math.max(200, Math.round(asp.width * scale));
    const boxH = Math.max(200, Math.round(asp.height * scale));

    this._viewportEl.style.width = `${boxW}px`;
    this._viewportEl.style.height = `${boxH}px`;

    if (this._source === "3d") {
      this._stageEl.style.width = `${asp.width}px`;
      this._stageEl.style.height = `${asp.height}px`;
      this._stageEl.style.transform = `scale(${scale.toFixed(5)})`;
    } else {
      this._stageEl.style.width = `${boxW}px`;
      this._stageEl.style.height = `${boxH}px`;
      this._stageEl.style.transform = "";
    }
  }

  _setStatus(text, isError = false, progress = null) {
    if (this._statusEl) {
      this._statusEl.textContent = text;
      this._statusEl.dataset.error = String(!!isError);
    }
    if (progress != null && this._progressFill) {
      this._progressFill.style.width = `${Math.max(0, Math.min(100, Math.round(progress * 100)))}%`;
    }
  }

  _clearReview() {
    if (this._videoUrl) {
      URL.revokeObjectURL(this._videoUrl);
      this._videoUrl = null;
    }
    this._result = null;
    if (this._videoEl) {
      this._videoEl.pause?.();
      this._videoEl.removeAttribute("src");
    }
    if (this._reviewEl) this._reviewEl.hidden = true;
    if (this._viewportEl) this._viewportEl.hidden = false;
  }

  _cancelRender() {
    this._activeJob?.cancel?.();
    this._activeJob = null;
    this._activeVideoCleanup?.();
    this._activeVideoCleanup = null;
    if (this._rendering) {
      this._rendering = false;
      this._syncUI();
      this._setStatus("Export cancelled", false, 0);
    }
  }

  async _startRender() {
    if (this._rendering) return;
    const ctx = this._hooks.getContext?.();
    const clock = this._hooks.getClock?.();
    const transport = this._hooks.getTransport?.();
    const audioNode = this._hooks.getAudioNode?.();
    const audioStream = this._hooks.getAudioStream?.();

    if (!ctx || !clock) {
      this._setStatus("Audio context / clock not initialized yet.", true, 0);
      return;
    }
    ctx.resume?.().catch?.(() => {});

    this._rendering = true;
    this._clearReview();
    this._syncUI();
    this._setStatus("Requesting stage video capture...", false, 0);

    let videoRes = null;
    try {
      videoRes = await acquireStageVideoStream({
        source: this._source,
        iframe: this._iframe,
        stageEl: this._stageEl,
        fps: 60,
      });
    } catch (err) {
      this._rendering = false;
      this._syncUI();
      this._setStatus(err?.message || "Video capture cancelled or failed.", true, 0);
      return;
    }

    if (!this._rendering) {
      videoRes.cleanup?.();
      return;
    }
    this._activeVideoCleanup = videoRes.cleanup;

    const job = runLoopExport({
      ctx,
      clock,
      transport,
      audioNode,
      audioStream,
      videoStream: videoRes.stream,
      bars: this._bars,
      prerollBars: this._prerollBars,
      onProgress: (p) => {
        if (p.phase === "preroll") {
          this._setStatus(`Preroll bar ${p.bar}/${p.totalBars} (warming FX tails)...`, false, 0.04);
        } else if (p.phase === "recording") {
          this._setStatus(`Recording bar ${p.bar}/${p.totalBars}...`, false, p.progress);
        } else if (p.phase === "finalizing") {
          this._setStatus("Encoding seamless loop...", false, 1);
        }
      },
    });
    this._activeJob = job;

    try {
      const res = await job.promise;
      videoRes.cleanup?.();
      this._activeVideoCleanup = null;
      this._activeJob = null;
      this._rendering = false;
      this._syncUI();

      if (!res || res.cancelled) return;
      this._showReview(res, videoRes.method);
    } catch (err) {
      videoRes.cleanup?.();
      this._activeVideoCleanup = null;
      this._activeJob = null;
      this._rendering = false;
      this._syncUI();
      this._setStatus(err?.message || "Loop export failed.", true, 0);
    }
  }

  _showReview(res, method) {
    this._result = res;
    if (res.videoBlob && res.videoBlob.size > 0) {
      this._videoUrl = URL.createObjectURL(res.videoBlob);
      this._videoEl.src = this._videoUrl;
      this._videoEl.play?.().catch?.(() => {});
    }
    this._viewportEl.hidden = true;
    this._reviewEl.hidden = false;
    this._dlWavBtn.hidden = !res.wavBlob;

    const plan = res.plan || computeLoopPlan({ bars: this._bars });
    const vMb = res.videoBlob ? (res.videoBlob.size / (1024 * 1024)).toFixed(2) : "0.00";
    const wMb = res.wavBlob ? (res.wavBlob.size / (1024 * 1024)).toFixed(2) : null;
    this._metaEl.textContent = `${res.videoExt.toUpperCase()} (${vMb} MB)${wMb ? ` · WAV (${wMb} MB · ${plan.totalFrames} frames)` : ""} · ${plan.bars} bars @ ${plan.bpm} BPM (${method})`;
    this._setStatus("Export complete — previewing loop", false, 1);
  }

  _downloadBlob(blob, filename) {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  _downloadVideo() {
    if (!this._result?.videoBlob) return;
    const name = sanitizeFilename(this._hooks.getSongName?.());
    this._downloadBlob(this._result.videoBlob, `${name}-${this._bars}bar-${this._aspectId.replace(":", "x")}.${this._result.videoExt}`);
  }

  _downloadWav() {
    if (!this._result?.wavBlob) return;
    const name = sanitizeFilename(this._hooks.getSongName?.());
    this._downloadBlob(this._result.wavBlob, `${name}-${this._bars}bar-loop.wav`);
  }
}

if (!customElements.get("wam-loop-exporter")) {
  customElements.define("wam-loop-exporter", WamLoopExporterModal);
}
