/**
 * Preset Lab (`#preset-lab`) — Dedicated Sound & Preset Curation App.
 *
 * Moves batch random/mutated candidate generation ("Gen 8" / "Breed 8"),
 * per-section randomize locks, tag-filtered preset browsing, 1-click Toss/Restore,
 * and repo-backed JSON preset saving out of live Playground instruments into a
 * focused sound-design studio with hands-free audition loops.
 */
import { Clock } from "../web-audio/global/clock.js";
import { canWritePresets, presetTags } from "../web-audio/global/presets.js";
import { FALLBACK_SAMPLE_FOLDERS } from "../web-audio/global/sample-folders.js";
import { INSTRUMENTS, createInstrument, controlsOptions } from "../web-audio/instruments/registry.js";
import { initTheme } from "../web-audio/ui/theme-css.js";
import { injectUiKitCSS } from "../web-audio/ui/ui-kit-css.js";
import { icon, iconLabel, setIcon } from "../web-audio/ui/icons.js";
import "../web-audio/ui/bpm.js";
import SourceBench, { BENCH_CSS } from "./source-bench.js";

import "../web-audio/ui/mic-recorder.js";
import "../web-audio/ui/media-editor.js";

const STORAGE_INST_KEY = "wam_preset_lab_inst";
const STORAGE_GUIDE_KEY = "wam_preset_lab_guide_open";

/** All synthesized instruments that support sound presets (including Granular). */
export function getCuratableInstruments() {
  return INSTRUMENTS.filter(
    (def) =>
      !def.hidden &&
      !MEDIA_INSTRUMENT_IDS.includes(def.id) &&
      def.Instrument?.PRESETS &&
      Object.keys(def.Instrument.PRESETS).length > 0,
  );
}

/** Sample/video instruments listed under Media (Video Slicer opens without the audio-only sample editor). */
export const MEDIA_INSTRUMENT_IDS = ["sampler", "slicer", "video-slicer", "loop"];
export function getMediaInstruments() {
  return MEDIA_INSTRUMENT_IDS.map((id) => INSTRUMENTS.find((d) => d.id === id && !d.hidden)).filter(Boolean);
}

/** Instruments with no presets of their own that work on other tracks, listed under Two-Track. */
export const TWO_TRACK_IDS = ["vocoder"];
function getTwoTrackInstruments() {
  return TWO_TRACK_IDS.map((id) => INSTRUMENTS.find((d) => d.id === id && !d.hidden)).filter(Boolean);
}

const ROOT_OPTIONS = [
  { label: "C1 (24)", midi: 24 },
  { label: "F1 (29)", midi: 29 },
  { label: "C2 (36)", midi: 36 },
  { label: "F2 (41)", midi: 41 },
  { label: "A2 (45)", midi: 45 },
  { label: "C3 (48)", midi: 48 },
  { label: "G3 (55)", midi: 55 },
  { label: "C4 (60)", midi: 60 },
  { label: "C5 (72)", midi: 72 },
];

const MINOR_ARP = [0, 3, 7, 10, 12, 10, 7, 3];
const BASS_RIFF = [0, null, 0, 12, null, 7, 0, null, 0, null, 3, 5, null, 7, 10, null];
const KEYS_MOTIF = [0, null, 3, null, 7, null, 10, null, 12, null, 7, null, 5, null, 3, null];

/**
 * "Samples & video" note: sample instruments aren't curated here (their sound is the
 * file), so this says how files get into them today. Full guide: docs/references/loading-media.md.
 */
export function buildMediaNote() {
  const details = document.createElement("details");
  details.className = "plab-media-note";
  details.setAttribute("data-media-note", "");
  const summary = document.createElement("summary");
  setIcon(summary, "folder-open", "Samples & video: loading your own files");
  const intro = document.createElement("p");
  intro.textContent =
    "The Sampler, Break Slicer, Video Slicer and Loop Player live under Media above (Granular is curated in the synth tabs). Load your own files here or in the Playground:";
  const list = document.createElement("ul");
  for (const text of [
    "Drop an audio file anywhere on the page to add a Sampler, or a video file to add a Video Slicer.",
    "Drop audio on a Break Slicer's waveform, or a video anywhere on a Video Slicer, to replace its file.",
    "Video Slicer: LOAD picks a file from disk (the way in on phones).",
    "Paste a copied file (Ctrl+V / ⌘V): video goes to the focused Video Slicer, audio adds a Sampler.",
    "Dev server: copy files into _assets/samples/<folder>/ or _assets/video/ and reload to see them in the Folder dropdowns.",
    "Dropped files are saved inside the song, so downloads and share links carry them.",
  ]) {
    const li = document.createElement("li");
    li.textContent = text;
    list.appendChild(li);
  }
  const later = document.createElement("p");
  later.className = "plab-media-note-later";
  later.textContent =
    "Edit a sample here: pick Sampler, Break Slicer or Loop Player in the Media tabs above, load a file, and trim / fade / fit it to the beat in the editor. In the Playground, EDIT on those tracks opens the same editor.";
  details.append(summary, intro, list, later);
  return details;
}

let stylesInjected = false;
function injectPresetLabCSS() {
  if (stylesInjected) return;
  stylesInjected = true;
  const style = document.createElement("style");
  style.id = "wam-preset-lab-css";
  style.textContent = /* css */ `
    preset-lab {
      display: block;
      min-height: 100vh;
      background: var(--wam-bg-app, #0b0d13);
      color: var(--wam-text-primary, #e2e8f0);
      font-family: system-ui, -apple-system, sans-serif;
      padding-bottom: 2.5rem;
    }
    .plab-shell {
      max-width: 1360px;
      margin: 0 auto;
      padding: .65rem .85rem;
      display: flex;
      flex-direction: column;
      gap: .6rem;
    }
    .plab-topbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: .5rem .75rem;
      padding: .45rem .65rem;
      background: var(--wam-bg-surface, #121621);
      border: 1px solid var(--wam-border-panel, #232a3b);
      border-radius: 6px;
    }
    .plab-brand {
      display: flex;
      align-items: center;
      gap: .55rem;
      flex-wrap: wrap;
    }
    .plab-title {
      font-size: .95rem;
      font-weight: 700;
      letter-spacing: .02em;
      color: #f8fafc;
      margin: 0;
    }
    .plab-nav-link {
      font-size: .74rem;
      padding: .22rem .5rem;
      border-radius: 4px;
      background: #1a2030;
      border: 1px solid #2d364d;
      color: #cbd5e1;
      text-decoration: none;
      white-space: nowrap;
    }
    .plab-nav-link:hover {
      background: #252e44;
      color: #fff;
    }
    .plab-store-badge {
      font-size: .68rem;
      padding: .16rem .45rem;
      border-radius: 999px;
      border: 1px solid #2b4c3f;
      background: rgba(16, 185, 129, .12);
      color: #6ee7b7;
      white-space: nowrap;
    }
    .plab-store-badge[data-local] {
      border-color: #524120;
      background: rgba(245, 158, 11, .12);
      color: #fcd34d;
    }
    .plab-audition {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: .35rem;
    }
    .plab-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      height: var(--wam-btn-h-md, 28px);
      min-height: var(--wam-btn-h-md, 28px);
      font-size: .75rem;
      line-height: 1;
      padding: 0 9px;
      border-radius: var(--wam-radius-ctrl, 4px);
      border: 1px solid var(--wam-border-ctrl, #334155);
      background: var(--wam-bg-elevated, #1e293b);
      color: var(--wam-text-primary, #f1f5f9);
      cursor: pointer;
      white-space: nowrap;
      margin: 0;
      width: auto;
    }
    .plab-btn:hover {
      background: var(--wam-bg-hover, #283548);
      border-color: var(--wam-border-ctrl-hover, #475569);
      color: #fff;
    }
    .plab-btn[data-active] {
      background: #10b981;
      border-color: #059669;
      color: #052e16;
      font-weight: 700;
    }
    .plab-select {
      font-size: var(--wam-font-size-select, 0.72rem);
      padding: .2rem .4rem;
      height: 1.75rem;
      border-radius: 4px;
      border: 1px solid #2d3748;
      background: #0f1420;
      color: #e2e8f0;
      margin: 0;
      width: auto;
    }
    preset-lab wam-bpm {
      height: 1.75rem;
      min-width: 84px;
      --wam-bg-well: #0f1420;
      --wam-border-ctrl: #2d3748;
    }
    .plab-inst-bar {
      display: flex;
      flex-wrap: wrap;
      gap: .35rem;
    }
    .plab-inst-tab {
      display: inline-flex;
      align-items: center;
      gap: .35rem;
      font-size: .76rem;
      font-weight: 600;
      padding: .28rem .6rem;
      border-radius: 5px;
      border: 1px solid #262e42;
      background: #131824;
      color: #cbd5e1;
      cursor: pointer;
      margin: 0;
      width: auto;
      white-space: nowrap;
    }
    .plab-inst-tab::before {
      content: "";
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--inst-color, #6ee7b7);
    }
    .plab-inst-tab[data-active] {
      background: #1c2438;
      border-color: var(--inst-color, #6ee7b7);
      color: #fff;
      box-shadow: 0 0 0 1px color-mix(in srgb, var(--inst-color, #6ee7b7) 45%, transparent);
    }
    .plab-inst-count {
      font-size: .66rem;
      padding: .05rem .34rem;
      border-radius: 999px;
      background: rgba(255,255,255,.08);
      color: #94a3b8;
    }
    .plab-workbench {
      display: grid;
      grid-template-columns: minmax(320px, 1.05fr) minmax(320px, 1fr);
      gap: .6rem;
      align-items: start;
    }
    @media (max-width: 900px) {
      .plab-workbench { grid-template-columns: 1fr; }
    }
    .plab-card {
      background: #121621;
      border: 1px solid #232a3b;
      border-radius: 6px;
      padding: .55rem .65rem;
      display: flex;
      flex-direction: column;
      gap: .45rem;
    }
    .plab-card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: .4rem;
      flex-wrap: wrap;
    }
    .plab-card-title {
      font-size: .72rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: .06em;
      color: #94a3b8;
    }
    .plab-card-tools {
      display: flex;
      align-items: center;
      gap: .3rem;
      flex-wrap: wrap;
    }
    .plab-card .wam-curate-panel {
      margin-top: 0;
      border: none;
      padding: 0;
      background: transparent;
    }
    .plab-filter-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: .28rem;
    }
    .plab-tag-filter {
      font-size: .68rem;
      padding: .14rem .42rem;
      border-radius: 999px;
      border: 1px solid #2a3348;
      background: #171d2c;
      color: #94a3b8;
      cursor: pointer;
      margin: 0;
      width: auto;
      white-space: nowrap;
    }
    .plab-tag-filter[data-active] {
      background: #312e81;
      border-color: #6366f1;
      color: #e0e7ff;
      font-weight: 600;
    }
    .plab-search {
      font-size: .72rem;
      padding: .16rem .45rem;
      height: 1.55rem;
      border-radius: 4px;
      border: 1px solid #2a3348;
      background: #0d111a;
      color: #e2e8f0;
      margin: 0 0 0 auto;
      width: 9rem;
    }
    .plab-preset-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(145px, 1fr));
      gap: .3rem;
      max-height: 185px;
      overflow-y: auto;
      scrollbar-gutter: stable;
      padding-right: .15rem;
    }
    .plab-preset-chip {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: .14rem;
      padding: .3rem .45rem;
      border-radius: 4px;
      border: 1px solid #242c40;
      background: #161c2a;
      color: #e2e8f0;
      cursor: pointer;
      text-align: left;
      margin: 0;
      width: 100%;
    }
    .plab-preset-chip:hover {
      border-color: #3b4968;
      background: #1c2436;
    }
    .plab-preset-chip[data-active] {
      border-color: var(--lab-accent, #6366f1);
      background: color-mix(in srgb, var(--lab-accent, #6366f1) 16%, #161c2a);
    }
    .plab-preset-name {
      font-size: .73rem;
      font-weight: 600;
      line-height: 1.2;
      color: #f8fafc;
      word-break: break-word;
    }
    .plab-preset-tags {
      display: flex;
      flex-wrap: wrap;
      gap: .18rem;
    }
    .plab-preset-mini-tag {
      font-size: .6rem;
      color: #94a3b8;
      background: rgba(255,255,255,.06);
      padding: 0 .28rem;
      border-radius: 3px;
    }
    .plab-inst-sep {
      display: inline-flex; align-items: center; gap: .3rem;
      padding: 0 .4rem 0 .8rem; margin-left: .4rem;
      border-left: 1px solid rgba(255,255,255,.15);
      font-size: .7rem; text-transform: uppercase; letter-spacing: .08em; opacity: .65;
    }
    .plab-media-card { margin-bottom: 1rem; }
    .plab-media-hint { font-size: .72rem; opacity: .65; }
    .plab-media-note {
      margin-top: .6rem;
      background: #121621;
      border: 1px solid #232a3b;
      border-radius: 6px;
      padding: .45rem .7rem;
      font-size: .74rem;
      color: #94a3b8;
    }
    .plab-media-note summary { cursor: pointer; color: #cbd5e1; font-weight: 600; }
    .plab-media-note p { margin: .45rem 0 .25rem; }
    .plab-media-note ul { margin: 0 0 .25rem 1.1rem; padding: 0; }
    .plab-media-note li { margin: .15rem 0; }
    .plab-media-note-later { color: #64748b; }
    .plab-shortcuts {
      font-size: .67rem;
      color: #64748b;
    }
    .plab-shortcuts kbd {
      font-family: ui-monospace, monospace;
      font-size: .64rem;
      padding: .05rem .28rem;
      border-radius: 3px;
      background: #1a2133;
      border: 1px solid #2d3852;
      color: #cbd5e1;
    }
    .plab-guide-card {
      background: linear-gradient(135deg, color-mix(in srgb, var(--lab-accent, #6366f1) 9%, #121621), #121621 55%);
      border: 1px solid color-mix(in srgb, var(--lab-accent, #6366f1) 35%, #232a3b);
      border-radius: 6px;
      padding: .5rem .7rem;
      display: flex;
      flex-direction: column;
      gap: .4rem;
    }
    .plab-guide-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: .5rem;
      flex-wrap: wrap;
    }
    .plab-guide-title-wrap {
      display: flex;
      align-items: center;
      gap: .45rem;
      flex-wrap: wrap;
      min-width: 0;
    }
    .plab-guide-dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: var(--lab-accent, #6366f1);
      flex-shrink: 0;
    }
    .plab-guide-name {
      font-size: .8rem;
      font-weight: 700;
      color: #f8fafc;
      white-space: nowrap;
    }
    .plab-guide-summary {
      font-size: .75rem;
      color: #cbd5e1;
    }
    .plab-guide-flow {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: .68rem;
      color: #a5b4fc;
      background: rgba(15, 23, 42, .65);
      border: 1px solid #29334d;
      border-radius: 4px;
      padding: .16rem .45rem;
      align-self: flex-start;
    }
    .plab-guide-body {
      display: flex;
      flex-direction: column;
      gap: .4rem;
    }
    .plab-guide-desc {
      margin: 0;
      font-size: .76rem;
      line-height: 1.48;
      color: #e2e8f0;
    }
    .plab-guide-tips {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: .35rem;
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .plab-guide-tip {
      font-size: .71rem;
      line-height: 1.38;
      color: #cbd5e1;
      background: rgba(15, 20, 32, .68);
      border: 1px solid #242d42;
      border-radius: 4px;
      padding: .32rem .5rem;
    }
    .plab-guide-tip strong {
      color: var(--lab-accent, #93c5fd);
      font-weight: 600;
      margin-right: .25rem;
    }
  ` + BENCH_CSS;
  document.head.appendChild(style);
}

export default class PresetLabApp extends HTMLElement {
  connectedCallback() {
    initTheme();
    injectUiKitCSS();
    injectPresetLabCSS();
    this._defs = getCuratableInstruments();
    this._ctx = null;
    this._masterGain = null;
    this._clock = null;
    this._offTick = null;
    this._looping = false;
    this._bpm = 122;
    this._phrase = "groove";
    this._rootMidi = 48;
    this._activeTag = "all";
    this._searchQuery = "";
    this._guideOpen = localStorage.getItem(STORAGE_GUIDE_KEY) !== "false";

    this._activeDef = null;
    this._instrument = null;
    this._ctrl = null;
    this._heldMidi = null;

    this._buildUI();
    this._bench.addEventListener("bench-play", (e) => this.toggleLoop(e.detail.on));

    const initialId = this._initialInstrumentId();
    this.selectInstrument(initialId);

    this._onKeyDown = (e) => this._handleKeyDown(e);
    this._onKeyUp = (e) => this._handleKeyUp(e);
    this._onBlur = () => {
      this.endHold();
      this._bench.releaseKeys();
    };
    document.addEventListener("keydown", this._onKeyDown);
    document.addEventListener("keyup", this._onKeyUp);
    window.addEventListener("blur", this._onBlur);
  }

  disconnectedCallback() {
    if (this._onKeyDown) document.removeEventListener("keydown", this._onKeyDown);
    if (this._onKeyUp) document.removeEventListener("keyup", this._onKeyUp);
    if (this._onBlur) window.removeEventListener("blur", this._onBlur);
    this.endHold();
    this.stopLoop();
    this._teardownInstrument();
    if (this._ctx && typeof this._ctx.close === "function") {
      this._ctx.close().catch(() => {});
    }
  }

  _initialInstrumentId() {
    const hash = document.location.hash.replace(/^#/, "");
    const known = (id) => this._defs.some((d) => d.id === id) || MEDIA_INSTRUMENT_IDS.includes(id) || TWO_TRACK_IDS.includes(id);
    for (const part of hash.split("&")) {
      if (part.startsWith("inst=")) {
        const id = decodeURIComponent(part.slice(5));
        if (known(id)) return id;
      }
    }
    const saved = localStorage.getItem(STORAGE_INST_KEY);
    if (saved && known(saved)) return saved;
    return this._defs[0]?.id ?? "acid";
  }

  _ensureAudio() {
    if (this._ctx) return this._ctx;
    const ctx = new AudioContext();
    const master = ctx.createGain();
    master.gain.value = 0.85;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 4;
    master.connect(comp);
    comp.connect(ctx.destination);

    // The instrument goes through its own bus, so the source bench can meter and mute it.
    this._resultIn = ctx.createGain();
    this._resultOut = ctx.createGain();
    this._resultIn.connect(this._resultOut);
    this._resultOut.connect(master);

    const clock = new Clock(ctx, { bpm: this._bpm });
    this._offTick = clock.onTick((pos) => this._onClockTick(pos));

    this._ctx = ctx;
    this._masterGain = master;
    this._clock = clock;
    return ctx;
  }

  async _resumeAudio() {
    const ctx = this._ensureAudio();
    if (ctx.state !== "running") {
      try {
        await ctx.resume();
      } catch {
        // Ignore in non-gesture test environments
      }
    }
  }

  _buildUI() {
    const shell = document.createElement("div");
    shell.className = "plab-shell";

    // ---- Top bar ----
    const topbar = document.createElement("header");
    topbar.className = "plab-topbar";

    const brand = document.createElement("div");
    brand.className = "plab-brand";

    const backLink = document.createElement("a");
    backLink.href = "#";
    backLink.className = "plab-nav-link";
    setIcon(backLink, "arrow-left", "Apps");

    const title = document.createElement("h1");
    title.className = "plab-title";
    setIcon(title, "flask-conical", "Preset Lab");

    const storeBadge = document.createElement("span");
    storeBadge.className = "plab-store-badge";
    const repoWritable = canWritePresets();
    if (repoWritable) {
      setIcon(storeBadge, "circle", "Repo JSON (src/web-audio/presets/)", { filled: true });
      storeBadge.title = "Saves & Tosses write directly to src/web-audio/presets/*.json";
    } else {
      storeBadge.setAttribute("data-local", "");
      setIcon(storeBadge, "circle", "Browser Storage (use Export JSON)", { filled: true });
      storeBadge.title = "Run npm run dev to write directly to src/web-audio/presets/*.json";
    }

    const pgLink = document.createElement("a");
    pgLink.href = "#playground-app";
    pgLink.className = "plab-nav-link";
    setIcon(pgLink, "music", "Playground →");

    brand.append(backLink, title, storeBadge, pgLink);

    // ---- Audition transport ----
    const audition = document.createElement("div");
    audition.className = "plab-audition";

    this._hitBtn = document.createElement("button");
    this._hitBtn.type = "button";
    this._hitBtn.className = "plab-btn";
    setIcon(this._hitBtn, "play", "Hit / Hold");
    this._hitBtn.title = "Hold Space or Hit to sustain the note until release";
    this._hitBtn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.startHold();
      const onUp = () => {
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        this.endHold();
      };
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });

    this._loopBtn = document.createElement("button");
    this._loopBtn.type = "button";
    this._loopBtn.className = "plab-btn";
    setIcon(this._loopBtn, "repeat", "Loop");
    this._loopBtn.title = "Loop a test phrase hands-free while curating (L)";
    this._loopBtn.addEventListener("click", () => this.toggleLoop());

    this._phraseSelect = document.createElement("select");
    this._phraseSelect.className = "plab-select";
    this._phraseSelect.title = "Test phrase used by Loop mode";
    for (const [val, label] of [
      ["groove", "Phrase: Auto Groove"],
      ["hold", "Phrase: Long Hold"],
      ["pulse", "Phrase: Quarter Pulse"],
      ["arp", "Phrase: Minor Arp"],
      ["seq", "Phrase: Instrument Seq"],
    ]) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      this._phraseSelect.appendChild(opt);
    }
    this._phraseSelect.addEventListener("change", () => {
      this._phrase = this._phraseSelect.value;
      if (this._phrase === "seq" && this._ctrl) {
        this._ctrl._applyPanel?.(this._ctrl._seqSection, this._ctrl._seqBtn, true);
      }
    });

    this._rootSelect = document.createElement("select");
    this._rootSelect.className = "plab-select";
    this._rootSelect.title = "Root note for melodic auditioning";
    for (const r of ROOT_OPTIONS) {
      const opt = document.createElement("option");
      opt.value = String(r.midi);
      opt.textContent = r.label;
      if (r.midi === this._rootMidi) opt.selected = true;
      this._rootSelect.appendChild(opt);
    }
    this._rootSelect.addEventListener("change", () => {
      this._rootMidi = parseInt(this._rootSelect.value, 10) || 48;
      this._bench.root = this._rootMidi;
    });

    this._bpmInput = document.createElement("wam-bpm");
    this._bpmInput.setAttribute("param", "bpm");
    this._bpmInput.setAttribute("label", "BPM");
    this._bpmInput.setAttribute("min", "60");
    this._bpmInput.setAttribute("max", "200");
    this._bpmInput.setAttribute("step", "1");
    this._bpmInput.value = this._bpm;
    this._bpmInput.title = "Loop BPM — drag or click to type";
    this._bpmInput.addEventListener("slider-input", (e) => {
      const next = e.detail.value;
      this._bpm = next;
      if (this._clock) this._clock.bpm = next;
      if (this._ctrl) this._ctrl.bpm = next; // most panels only have the setter, so don't test by reading it
      if (this._mediaEditor) this._mediaEditor.bpm = next;
    });

    audition.append(this._hitBtn, this._loopBtn, this._phraseSelect, this._rootSelect, this._bpmInput);
    topbar.append(brand, audition);
    shell.appendChild(topbar);

    // ---- Instrument tabs ----
    this._instBar = document.createElement("div");
    this._instBar.className = "plab-inst-bar";
    shell.appendChild(this._instBar);

    // ---- Source bench (instruments that work on other tracks) ----
    this._bench = document.createElement("wam-source-bench");
    this._bench.hidden = true;
    shell.appendChild(this._bench);

    // ---- Workbench (Curator + Browser) ----
    const workbench = document.createElement("div");
    workbench.className = "plab-workbench";

    // Card 1: Candidate Generator & Approval
    const curateCard = document.createElement("section");
    curateCard.className = "plab-card";
    const curateHead = document.createElement("div");
    curateHead.className = "plab-card-head";
    const curateTitle = document.createElement("span");
    curateTitle.className = "plab-card-title";
    curateTitle.textContent = "Generate, Breed & Approve";

    const curateTools = document.createElement("div");
    curateTools.className = "plab-card-tools";

    const exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.className = "plab-btn";
    setIcon(exportBtn, "clipboard", "Export User JSON");
    exportBtn.title = "Copy local user presets for this instrument to clipboard";
    exportBtn.addEventListener("click", () => this._ctrl?._presetPanel?.exportAllUserPresets());

    curateTools.append(exportBtn);
    curateHead.append(curateTitle, curateTools);

    this._curatorSlot = document.createElement("div");

    const shortcuts = document.createElement("div");
    shortcuts.className = "plab-shortcuts";
    shortcuts.innerHTML =
      `<kbd>Hold Space / Hit</kbd> Sustain · <kbd>L</kbd> Loop · <kbd>G</kbd> Gen 8 · <kbd>B</kbd> Breed 8 · <kbd>1</kbd>–<kbd>8</kbd> Candidate · Randomize sections below with <kbd>${icon("dice-5")}</kbd>`;

    curateCard.append(curateHead, this._curatorSlot, shortcuts);

    // Card 2: Tag-Filterable Preset Browser
    const browserCard = document.createElement("section");
    browserCard.className = "plab-card";
    const browserHead = document.createElement("div");
    browserHead.className = "plab-card-head";
    this._browserTitle = document.createElement("span");
    this._browserTitle.className = "plab-card-title";
    this._browserTitle.textContent = "Preset Browser";

    this._searchInput = document.createElement("input");
    this._searchInput.type = "search";
    this._searchInput.className = "plab-search";
    this._searchInput.placeholder = "Filter presets…";
    this._searchInput.addEventListener("keydown", (e) => e.stopPropagation());
    this._searchInput.addEventListener("input", () => {
      this._searchQuery = this._searchInput.value.trim().toLowerCase();
      this._renderBrowserGrid();
    });

    browserHead.append(this._browserTitle, this._searchInput);

    this._tagFilterRow = document.createElement("div");
    this._tagFilterRow.className = "plab-filter-row";

    this._browserGrid = document.createElement("div");
    this._browserGrid.className = "plab-preset-grid";

    browserCard.append(browserHead, this._tagFilterRow, this._browserGrid);

    workbench.append(curateCard, browserCard);
    shell.appendChild(workbench);
    this._workbench = workbench;

    // ---- Media mode: the sample editor, bound to the selected sample instrument ----
    this._mediaCard = document.createElement("section");
    this._mediaCard.className = "plab-card plab-media-card";
    this._mediaCard.setAttribute("data-media-card", "");
    this._mediaCard.hidden = true;
    const mediaHead = document.createElement("div");
    mediaHead.className = "plab-card-head";
    const mediaTitle = document.createElement("span");
    mediaTitle.className = "plab-card-title";
    mediaTitle.textContent = "Edit Sample";
    const mediaHint = document.createElement("span");
    mediaHint.className = "plab-media-hint";
    mediaHint.textContent = "Record (REC) or drop an audio file on the instrument below, trim, APPLY. LOOP plays its pattern at the BPM; Bars takes record in time with it.";
    mediaHead.append(mediaTitle, mediaHint);
    this._micRecorder = document.createElement("wam-mic-recorder");
    this._micRecorder.startTransport = () => this.toggleLoop(true);
    this._mediaEditor = document.createElement("wam-media-editor");
    this._micRecorder.addEventListener("wam-take-recorded", (e) => {
      if (e.detail?.ctrl === this._mediaEditor.ctrl) this._mediaEditor.editTake(e.detail);
    });
    this._mediaCard.append(mediaHead, this._micRecorder, this._mediaEditor);
    shell.appendChild(this._mediaCard);
    // EDIT on the instrument: the editor is already bound here, so just bring it into view.
    this.addEventListener("wam-edit-media", () => this._mediaCard.scrollIntoView?.({ block: "nearest", behavior: "smooth" }));
    // REC on the instrument: open the mic in the card's recorder.
    this.addEventListener("wam-record-media", () => {
      this._mediaCard.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      this._micRecorder.arm();
    });

    // ---- How It Works Instrument Guide Card ----
    this._guideCard = document.createElement("section");
    this._guideCard.className = "plab-guide-card";
    const guideHead = document.createElement("div");
    guideHead.className = "plab-guide-head";
    const guideTitleWrap = document.createElement("div");
    guideTitleWrap.className = "plab-guide-title-wrap";
    const guideDot = document.createElement("span");
    guideDot.className = "plab-guide-dot";
    this._guideName = document.createElement("span");
    this._guideName.className = "plab-guide-name";
    this._guideSummary = document.createElement("span");
    this._guideSummary.className = "plab-guide-summary";
    guideTitleWrap.append(guideDot, this._guideName, this._guideSummary);

    this._guideToggleBtn = document.createElement("button");
    this._guideToggleBtn.type = "button";
    this._guideToggleBtn.className = "plab-btn";
    this._guideToggleBtn.addEventListener("click", () => {
      this._guideOpen = !this._guideOpen;
      localStorage.setItem(STORAGE_GUIDE_KEY, String(this._guideOpen));
      this._syncGuideVisibility();
    });
    guideHead.append(guideTitleWrap, this._guideToggleBtn);

    this._guideBody = document.createElement("div");
    this._guideBody.className = "plab-guide-body";
    this._guideFlow = document.createElement("div");
    this._guideFlow.className = "plab-guide-flow";
    this._guideDesc = document.createElement("p");
    this._guideDesc.className = "plab-guide-desc";
    this._guideTips = document.createElement("ul");
    this._guideTips.className = "plab-guide-tips";
    this._guideBody.append(this._guideFlow, this._guideDesc, this._guideTips);

    this._guideCard.append(guideHead, this._guideBody);
    shell.appendChild(this._guideCard);

    // ---- Active Instrument Controls Host ----
    this._instrumentHost = document.createElement("div");
    this._instrumentHost.className = "plab-instrument-host";
    shell.appendChild(this._instrumentHost);

    shell.appendChild(buildMediaNote());

    this.replaceChildren(shell);
  }

  _teardownInstrument() {
    this._bench.unbind();
    if (this._ctrl) {
      this._ctrl.disconnect?.();
      this._ctrl.remove();
      this._ctrl = null;
    }
    this._instrument = null;
  }

  _patternRole(def) {
    return def?.Instrument?.PATTERN_ROLE ?? "keys";
  }

  /** True while a Media-tab instrument (Sampler, Break Slicer, Video Slicer, Loop Player) is selected. */
  get mediaMode() {
    return MEDIA_INSTRUMENT_IDS.includes(this._activeDef?.id);
  }

  selectInstrument(id) {
    const def = this._defs.find((d) => d.id === id) ?? [...getMediaInstruments(), ...getTwoTrackInstruments()].find((d) => d.id === id) ?? this._defs[0];
    if (!def) return null;
    if (MEDIA_INSTRUMENT_IDS.includes(def.id)) return this._selectMediaInstrument(def);
    this._setMediaLayout(false);
    const hasPresets = this._defs.includes(def);
    this._workbench.hidden = !hasPresets;
    this._activeDef = def;
    this._activeTag = "all";
    localStorage.setItem(STORAGE_INST_KEY, def.id);
    this.style.setProperty("--lab-accent", def.color);

    // Pick a sensible default octave for 808 sub, bass vs mid/high synths
    if (def.id === "bass808") this._rootMidi = 29;
    else if (this._patternRole(def) === "bass") this._rootMidi = 36;
    else this._rootMidi = 48;
    if (this._rootSelect) this._rootSelect.value = String(this._rootMidi);
    this._bench.root = this._rootMidi;

    const ctx = this._ensureAudio();
    this.endHold();
    this._teardownInstrument();

    const instrument = createInstrument(def, ctx);
    const ctrl = document.createElement(def.controlsTag);
    this._instrumentHost.replaceChildren(ctrl);
    ctrl.bind(instrument, ctx, {
      ...controlsOptions(def, { bpm: this._bpm, folders: this._sampleFolders ?? [] }),
      curationMode: true,
      externalCurator: true,
      ...(hasPresets ? {} : { initialVolume: 0.5 }), // the Vocoder comes out hotter than its sources
    });
    ctrl.clock = this._clock;
    ctrl.connect(this._resultIn);

    // Expand Ctrl + FX immediately for sound design; keep Seq collapsed unless Phrase = Seq
    ctrl.collapsed = false;
    ctrl._applyTopSectionPart?.("ctrl", true);
    ctrl._applyTopSectionPart?.("fx", true);
    ctrl._applyPanel?.(ctrl._seqSection, ctrl._seqBtn, this._phrase === "seq");

    this._instrument = instrument;
    this._ctrl = ctrl;

    // Mount the instrument's PresetCurator into our dedicated workbench card
    const panel = ctrl._presetPanel;
    if (hasPresets && panel?.curator) {
      const curatorEl = panel.curator.mount({ alwaysOpen: true });
      this._curatorSlot.replaceChildren(curatorEl);
      panel.curator.onChange = () => {
        this._renderInstrumentTabs();
        this._renderBrowser();
      };
      panel.select?.addEventListener("change", () => this._highlightActiveChip());
    } else {
      this._curatorSlot.replaceChildren();
    }

    if (SourceBench.has(def)) {
      this._bench.bind({ ctx, def, ctrl, resultIn: this._resultIn, resultOut: this._resultOut, monitor: this._masterGain });
      this._bench.playing = this._looping;
    }

    if (def.samples) this._loadSampleFolders();
    this._renderInstrumentTabs();
    this._renderGuide();
    if (hasPresets) this._renderBrowser();
    return ctrl;
  }

  /** Media mode: a sample/video instrument (audio instruments bind the sample editor; Video Slicer shows its guide). */
  _selectMediaInstrument(def) {
    this._activeDef = def;
    localStorage.setItem(STORAGE_INST_KEY, def.id);
    this.style.setProperty("--lab-accent", def.color);
    const ctx = this._ensureAudio();
    this.endHold();
    this._teardownInstrument();

    const instrument = createInstrument(def, ctx);
    const ctrl = document.createElement(def.controlsTag);
    this._instrumentHost.replaceChildren(ctrl);
    ctrl.bind(instrument, ctx, controlsOptions(def, { bpm: this._bpm, folders: this._sampleFolders ?? [] }));
    ctrl.clock = this._clock;
    ctrl.connect(this._resultIn);
    ctrl.collapsed = false;
    ctrl._applyTopSectionPart?.("ctrl", true); // show the sample/clip picker & waveform
    ctrl.setAllCtrlSectionsOpen?.(true);
    this._instrument = instrument;
    this._ctrl = ctrl;
    this._curatorSlot.replaceChildren();

    const editable = Boolean(ctrl.querySelector("[data-edit-media]"));
    this._setMediaLayout(true, { editable });
    if (editable) {
      this._mediaEditor.bpm = this._bpm;
      this._mediaEditor.bind(ctrl);
      this._micRecorder.bind(ctrl);
    } else {
      this._renderGuide();
    }

    this._loadSampleFolders();
    this._renderInstrumentTabs();
    return ctrl;
  }

  _setMediaLayout(on, { editable = true } = {}) {
    if (this._workbench) this._workbench.hidden = on;
    const showEditor = on && editable;
    if (this._mediaCard) this._mediaCard.hidden = !showEditor;
    if (showEditor && this._guideCard) this._guideCard.hidden = true;
    if (!showEditor) {
      this._mediaEditor?.bind(null);
      this._micRecorder?.bind(null); // closes the mic
    }
  }

  /** The dev library's folders (`/__wam/samples`), fetched once; sample instruments get them. */
  async _loadSampleFolders() {
    if (!this._sampleFoldersPromise) {
      this._sampleFoldersPromise = (async () => {
        try {
          const res = await fetch("/__wam/samples", { headers: { Accept: "application/json" } });
          const data = res.ok ? await res.json() : null;
          const folders = data?.available ? (data.folders ?? data.categories ?? []) : [];
          this._sampleFolders = folders.length ? folders : FALLBACK_SAMPLE_FOLDERS;
        } catch {
          this._sampleFolders = FALLBACK_SAMPLE_FOLDERS; // static build: use committed fallback folders
        }
        return this._sampleFolders;
      })();
    }
    const folders = await this._sampleFoldersPromise;
    const def = this._activeDef;
    if (!folders.length || !def?.samples || typeof this._ctrl?.setSampleFolders !== "function") return;
    const opts = controlsOptions(def, { folders });
    this._ctrl.setSampleFolders(opts.folders, opts.initialFolder);
    if (this.mediaMode && this._mediaEditor?.ctrl && !this._mediaEditor?.hasTake) this._mediaEditor.reload(); // the folder's default sample is now loaded
  }

  _syncGuideVisibility() {
    if (!this._guideBody || !this._guideToggleBtn) return;
    this._guideBody.hidden = !this._guideOpen;
    setIcon(this._guideToggleBtn, this._guideOpen ? "chevron-down" : "chevron-right", this._guideOpen ? "Hide Guide" : "How It Works");
  }

  _renderGuide() {
    if (!this._guideCard) return;
    const def = this._activeDef;
    const guide = def?.guide;
    if (!guide) {
      this._guideCard.hidden = true;
      return;
    }
    this._guideCard.hidden = false;
    this._guideName.textContent = `${def.label} — How It Works`;
    this._guideSummary.textContent = guide.summary;
    this._guideFlow.textContent = guide.signalFlow;
    this._guideDesc.textContent = guide.howItWorks;
    this._guideTips.replaceChildren();
    (guide.tryFirst || []).forEach((tip, idx) => {
      const li = document.createElement("li");
      li.className = "plab-guide-tip";
      const lead = document.createElement("strong");
      lead.textContent = `Try ${idx + 1}:`;
      li.append(lead, document.createTextNode(tip));
      this._guideTips.appendChild(li);
    });
    this._syncGuideVisibility();
  }

  _presetEntriesFor(def, ctrl = null) {
    const Cls = def.Instrument;
    const builtIn = Cls?.PRESET_DATA?.presets
      ? Cls.PRESET_DATA.presets.map((p) => ({ name: p.name, tags: p.tags ?? [], user: false }))
      : Object.keys(Cls?.PRESETS ?? {}).map((name) => ({
          name,
          tags: presetTags(Cls?.PRESET_DATA, name),
          user: false,
        }));
    const userObj = ctrl?._presetPanel?.loadUserPresets?.() ?? {};
    const builtInNames = new Set(builtIn.map((p) => p.name));
    const userEntries = Object.keys(userObj)
      .filter((n) => !builtInNames.has(n))
      .map((name) => ({ name, tags: ["user"], user: true }));
    return [...builtIn, ...userEntries];
  }

  _renderInstrumentTabs() {
    if (!this._instBar) return;
    this._instBar.replaceChildren();
    for (const def of this._defs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "plab-inst-tab";
      btn.dataset.instId = def.id;
      btn.style.setProperty("--inst-color", def.color);
      if (def.guide?.summary) btn.title = def.guide.summary;
      btn.toggleAttribute("data-active", def.id === this._activeDef?.id);

      const count = this._presetEntriesFor(def, def.id === this._activeDef?.id ? this._ctrl : null).length;
      const lbl = document.createElement("span");
      lbl.textContent = def.label;
      const badge = document.createElement("span");
      badge.className = "plab-inst-count";
      badge.textContent = String(count);

      btn.append(lbl, badge);
      btn.addEventListener("click", () => this.selectInstrument(def.id));
      this._instBar.appendChild(btn);
    }
    const mkSep = (iconName, label) => {
      const sep = document.createElement("span");
      sep.className = "plab-inst-sep";
      setIcon(sep, iconName, label);
      this._instBar.appendChild(sep);
    };
    mkSep("mic", "Two-Track");
    for (const def of getTwoTrackInstruments()) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "plab-inst-tab";
      btn.dataset.instId = def.id;
      btn.setAttribute("data-two-track-tab", "");
      btn.style.setProperty("--inst-color", def.color);
      if (def.guide?.summary) btn.title = def.guide.summary;
      btn.toggleAttribute("data-active", def.id === this._activeDef?.id);
      btn.textContent = def.label;
      btn.addEventListener("click", () => this.selectInstrument(def.id));
      this._instBar.appendChild(btn);
    }
    mkSep("waves", "Media");
    for (const def of getMediaInstruments()) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "plab-inst-tab";
      btn.dataset.instId = def.id;
      btn.setAttribute("data-media-tab", "");
      btn.style.setProperty("--inst-color", def.color);
      btn.title = def.id === "video-slicer"
        ? "Load, slice and cue a video clip on the Video Slicer"
        : `Load and edit a sample on the ${def.label}`;
      btn.toggleAttribute("data-active", def.id === this._activeDef?.id);
      btn.textContent = def.label;
      btn.addEventListener("click", () => this.selectInstrument(def.id));
      this._instBar.appendChild(btn);
    }
  }

  _renderBrowser() {
    if (!this._activeDef || !this._tagFilterRow) return;
    const entries = this._presetEntriesFor(this._activeDef, this._ctrl);
    this._browserTitle.textContent = `${this._activeDef.label} Presets (${entries.length})`;

    const tagCounts = new Map();
    for (const e of entries) {
      for (const t of e.tags) {
        const key = t.toLowerCase();
        tagCounts.set(key, (tagCounts.get(key) ?? 0) + 1);
      }
    }
    if (this._activeTag !== "all" && !tagCounts.has(this._activeTag)) {
      this._activeTag = "all";
    }

    this._tagFilterRow.replaceChildren();
    const mkFilter = (tag, label) => {
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "plab-tag-filter";
      pill.dataset.tag = tag;
      pill.textContent = label;
      pill.toggleAttribute("data-active", this._activeTag === tag);
      pill.addEventListener("click", () => {
        this._activeTag = tag;
        this._renderBrowser();
      });
      this._tagFilterRow.appendChild(pill);
    };

    mkFilter("all", `All (${entries.length})`);
    for (const [tag, count] of tagCounts) {
      mkFilter(tag, `${tag} (${count})`);
    }

    this._renderBrowserGrid(entries);
  }

  _renderBrowserGrid(entries = this._presetEntriesFor(this._activeDef, this._ctrl)) {
    if (!this._browserGrid) return;
    this._browserGrid.replaceChildren();
    const currentName = this._ctrl?._presetPanel?.select?.value ?? "";

    const filtered = entries.filter((e) => {
      if (this._activeTag !== "all" && !e.tags.some((t) => t.toLowerCase() === this._activeTag)) {
        return false;
      }
      if (this._searchQuery) {
        const hay = `${e.name} ${e.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(this._searchQuery)) return false;
      }
      return true;
    });

    for (const entry of filtered) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "plab-preset-chip";
      chip.dataset.presetName = entry.name;
      chip.toggleAttribute("data-active", entry.name === currentName);

      const nameEl = document.createElement("span");
      nameEl.className = "plab-preset-name";
      nameEl.textContent = entry.name.replace(/_/g, " ");
      chip.appendChild(nameEl);

      if (entry.tags.length) {
        const tagWrap = document.createElement("span");
        tagWrap.className = "plab-preset-tags";
        for (const t of entry.tags.slice(0, 3)) {
          const mt = document.createElement("span");
          mt.className = "plab-preset-mini-tag";
          mt.textContent = t;
          tagWrap.appendChild(mt);
        }
        chip.appendChild(tagWrap);
      }

      chip.addEventListener("click", async () => {
        const select = this._ctrl?._presetPanel?.select;
        if (!select) return;
        await this._resumeAudio();
        select.value = entry.name;
        select.dispatchEvent(new Event("change"));
        if (!this._looping) this._auditionSingle({ onlyIfRunning: true });
        this._highlightActiveChip();
      });

      this._browserGrid.appendChild(chip);
    }
  }

  _highlightActiveChip() {
    if (!this._browserGrid) return;
    const currentName = this._ctrl?._presetPanel?.select?.value ?? "";
    for (const chip of this._browserGrid.querySelectorAll(".plab-preset-chip")) {
      chip.toggleAttribute("data-active", chip.dataset.presetName === currentName);
    }
  }

  async _auditionSingle({ onlyIfRunning = false } = {}) {
    if (this._activeDef?.id === "bass808") {
      const ctx = this._ensureAudio();
      if (onlyIfRunning && ctx.state !== "running") return;
      if (!onlyIfRunning) await this._resumeAudio();
      this._triggerAuditionNote(this._rootMidi, 0.5, 0.92, ctx.currentTime, 0);
      return;
    }
    await this._ctrl?._presetPanel?.audition({ onlyIfRunning });
  }

  async triggerHit() {
    await this._resumeAudio();
    await this._auditionSingle();
  }

  async startHold() {
    await this._resumeAudio();
    if (this.mediaMode && this._mediaEditor?.ctrl) {
      this._mediaEditor.preview();
      return;
    }
    if (TWO_TRACK_IDS.includes(this._activeDef?.id)) {
      this._bench.noteOn("hit", this._rootMidi); // it has no notes of its own: play its synth
      this._hitBtn?.setAttribute("data-active", "");
      return;
    }
    const midi = this._rootMidi;
    if (this._heldMidi != null) this.endHold();
    if (typeof this._instrument?.noteOn === "function") {
      this._heldMidi = midi;
      this._hitBtn?.setAttribute("data-active", "");
      this._instrument.noteOn(midi, 0.9, (this._ctx?.currentTime ?? 0) + 0.005);
    } else {
      await this._auditionSingle();
    }
  }

  endHold() {
    if (this._bench.active) {
      this._bench.noteOff("hit");
      this._hitBtn?.removeAttribute("data-active");
    }
    if (this._heldMidi == null) return;
    const midi = this._heldMidi;
    this._heldMidi = null;
    this._hitBtn?.removeAttribute("data-active");
    this._instrument?.noteOff?.(midi, (this._ctx?.currentTime ?? 0) + 0.005);
  }

  async toggleLoop(force) {
    const next = typeof force === "boolean" ? force : !this._looping;
    if (next) {
      await this._resumeAudio();
      this._looping = true;
      this._clock?.start();
    } else {
      this.stopLoop();
    }
    this._bench.playing = this._looping;
    this._loopBtn?.toggleAttribute("data-active", this._looping);
    if (this._loopBtn) setIcon(this._loopBtn, this._looping ? "square" : "repeat", this._looping ? "Stop Loop" : "Loop");
    return this._looping;
  }

  stopLoop() {
    this._looping = false;
    this._clock?.stop();
    this._bench.stop();
    this._bench.playing = false;
    if (!this.mediaMode) this._ctrl?.resetSequencer?.(); // LFOs back to their knobs, drones off
    this._loopBtn?.removeAttribute("data-active");
    if (this._loopBtn) setIcon(this._loopBtn, "repeat", "Loop");
  }

  _onClockTick(pos) {
    if (!this._ctrl || !this._instrument) return;
    const { step, time, dur } = pos;
    if (this._bench.active) {
      this._bench.tick(pos, this._bpm);
      if (TWO_TRACK_IDS.includes(this._activeDef?.id)) return;
    }

    if (this._phrase === "seq" || this.mediaMode) {
      if (this._activeDef?.sequenced === false) {
        this._ctrl.step?.(pos.tick, this._bpm, time);
      } else {
        this._ctrl.step?.(step, time, dur);
      }
      return;
    }

    // The phrases below don't go through the panel's step(), so run what it would.
    this._ctrl._mods?.tick(pos.tick, time, dur);
    if (this._ctrl._livePlays) {
      this._ctrl._onStepTick(step, time);
      if (this._ctrl._livePlays()) return; // the source track plays the grains
    }

    const role = this._patternRole(this._activeDef);
    const root = this._rootMidi;

    if (this._phrase === "hold") {
      if (step === 0) this._triggerAuditionNote(root, dur * 12, 0.88, time, step);
      return;
    }

    if (this._phrase === "pulse") {
      if (step % 4 === 0) this._triggerAuditionNote(root, dur * 1.8, 0.88, time);
      return;
    }

    if (this._phrase === "arp") {
      if (step % 2 === 0) {
        const semi = MINOR_ARP[(step >> 1) % MINOR_ARP.length];
        this._triggerAuditionNote(root + semi, dur * 1.6, 0.85, time);
      }
      return;
    }

    // Auto Groove tailored to each instrument's musical role
    if (role === "kick") {
      if (step % 4 === 0 || step === 14) {
        this._triggerAuditionNote(root, dur, step === 14 ? 0.65 : 0.95, time, step);
      }
    } else if (role === "snare") {
      if (step === 4 || step === 12 || step === 15) {
        this._triggerAuditionNote(root, dur, step === 15 ? 0.5 : 0.92, time, step);
      }
    } else if (role === "hat") {
      if (step % 2 === 0 || step === 15) {
        this._triggerAuditionNote(root, dur, step % 4 === 2 ? 0.92 : 0.65, time, step);
      }
    } else if (role === "fx") {
      if (step === 0 || step === 8) {
        this._triggerAuditionNote(root, dur * 4, 0.9, time, step);
      }
    } else if (this._activeDef?.id === "bass808") {
      // 808 Bass is used as a fixed-pitch sub boom, not a melodic riff
      if (step === 0 || step === 8) {
        this._triggerAuditionNote(root, dur * 4, 0.92, time, step);
      }
    } else if (role === "bass") {
      const semi = BASS_RIFF[step];
      if (semi !== null) {
        this._triggerAuditionNote(root + semi, dur * 1.4, semi === 12 ? 0.95 : 0.82, time, step);
      }
    } else if (this._activeDef?.id === "pad" || role === "pad") {
      if (step === 0 || step === 8) {
        const base = step === 0 ? root : root + 3;
        this._triggerAuditionNote(base, dur * 7, 0.8, time, step);
      }
    } else {
      const semi = KEYS_MOTIF[step];
      if (semi !== null) {
        this._triggerAuditionNote(root + semi, dur * 1.8, 0.84, time, step);
      }
    }
  }

  _triggerAuditionNote(midi, durSec, vel, time, step = 0) {
    const inst = this._instrument;
    if (!inst) return;
    inst.onTick?.(step);
    if (typeof inst.triggerSequenceStep === "function") {
      inst.triggerSequenceStep(
        step,
        { active: true, note: midi, accent: vel >= 0.9, velocity: vel, ratchet: 1 },
        time,
        durSec,
      );
    } else if (typeof this._ctrl?._triggerJam === "function") {
      this._ctrl._triggerJam(time, durSec);
    } else if (typeof inst.trigger === "function") {
      inst.trigger(time);
    }
  }

  _handleKeyDown(e) {
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (this._bench.keyDown(e)) return;

    const curator = this._ctrl?._presetPanel?.curator;
    const key = e.key.toLowerCase();
    if (key === " ") {
      e.preventDefault();
      if (!e.repeat) this.startHold();
    } else if (key === "l") {
      e.preventDefault();
      this.toggleLoop();
    } else if (key === "g" && curator) {
      e.preventDefault();
      this._resumeAudio();
      curator.generateCandidates("random", 8);
    } else if (key === "b" && curator) {
      e.preventDefault();
      this._resumeAudio();
      curator.generateCandidates("mutate", 8);
    } else if (key >= "1" && key <= "8" && curator?.candidates?.length) {
      e.preventDefault();
      this._resumeAudio();
      curator.selectCandidate(parseInt(key, 10) - 1);
    }
  }

  _handleKeyUp(e) {
    this._bench.keyUp(e);
    if (e.key === " ") {
      this.endHold();
    }
  }
}

if (!customElements.get("preset-lab")) {
  customElements.define("preset-lab", PresetLabApp);
}
