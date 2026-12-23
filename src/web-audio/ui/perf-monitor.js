/**
 * <wam-perf-monitor> — collapsible app-health panel (sits under the transport).
 *
 * Collapsed: one status line (health dot + voices / scheduler headroom / heap /
 * MIDI rate). Expanded: per-area stats, sparklines over the last ~2 minutes,
 * current issues, the incident log, and "Copy report" (JSON to the clipboard
 * for pasting into an issue or an agent chat).
 *
 * Renders from the headless `perfMonitor` (global/perf-monitor.js); it never
 * measures anything itself. Light DOM, like the other wam controls.
 *
 *   const el = document.createElement("wam-perf-monitor");
 *   el.monitor = perfMonitor; // defaults to the shared instance
 *   el.bodyHost = slot;        // optional: render the expanded body there instead of inline
 *   el.setAttribute("compact", ""); // optional: just a "● Health" launcher button (stats in its tooltip)
 *
 * Compact mode is for toolbars: the element is `display: contents`, so its
 * button sits in the host's flex/grid row, and it takes the `wam-launcher`
 * class (plus `data-active` while open). Pair it with a bodyHost.
 */
import { perfMonitor as sharedMonitor, HEALTH, LOAD_BAD, LOAD_WARN } from "../global/perf-monitor.js";
import { Events } from "../global/events.js";
import { icon } from "./icons.js";

const OPEN_KEY = "wam_perf_monitor_open";

/**
 * Browser pages worth opening when audio misbehaves. Pages can't navigate to
 * chrome:// URLs (Chrome blocks it), so those get a Copy button to paste into
 * the address bar; https tools get a normal link.
 */
export const CHROME_TOOLS = [
  { url: "chrome://media-internals/", label: "Media internals (Audio tab)", why: "Every audio stream Chrome has open, across all tabs, with per-stream logs." },
  { url: "chrome://discards/", label: "Discards", why: "All tabs, which ones are audible, frozen or discarded; find stray tabs playing audio." },
  { url: "chrome://settings/performance", label: "Performance settings", why: "Energy Saver throttles background work; Memory Saver discards tabs. Exempt localhost if it bites." },
  { url: "chrome://gpu/", label: "GPU", why: "GPU process / WebGPU status for the 3D visuals." },
  { url: "chrome://device-log/", label: "Device log", why: "USB device connect/disconnect events (MIDI controllers, audio interfaces)." },
  { url: "chrome://process-internals/", label: "Process internals", why: "Which tabs and frames share a renderer process." },
  { url: "chrome://tracing/", label: "Tracing (legacy)", why: "Record an 'audio' category trace when a glitch reproduces." },
  { url: "https://ui.perfetto.dev/", label: "Perfetto", why: "Modern trace recorder/viewer; record with the audio + renderer categories.", link: true },
];

let _cssInjected = false;
function injectCSS() {
  if (_cssInjected || typeof document === "undefined") return;
  _cssInjected = true;
  const style = document.createElement("style");
  style.textContent = `
    wam-perf-monitor {
      display: block; margin-top: 6px; font-size: 0.68rem; line-height: 1.3;
      background: var(--wam-bg-surface, #12121e); color: var(--wam-text-primary, #d8d8f0);
      border: 1px solid var(--wam-border-panel, #2c2c44); border-radius: 8px;
    }
    wam-perf-monitor[compact] { display: contents; }
    wam-perf-monitor[compact] .wpm-summary, wam-perf-monitor[compact] .wpm-chev { display: none; }
    wam-perf-monitor[compact] .wpm-head { gap: 5px; }
    wam-perf-monitor:not([compact]) .wpm-head {
      all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 6px; width: 100%;
      padding: 4px 8px; cursor: pointer; min-height: 24px;
    }
    wam-perf-monitor:not([compact]) .wpm-head:focus-visible { outline: 1px solid var(--wam-ui-accent, #6366f1); }
    wam-perf-monitor .wpm-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: #555; }
    wam-perf-monitor[data-health="ok"] .wpm-dot { background: #3cb54f; }
    wam-perf-monitor[data-health="warn"] .wpm-dot { background: #e6b422; }
    wam-perf-monitor[data-health="bad"] .wpm-dot { background: #e5484d; box-shadow: 0 0 6px #e5484d; }
    wam-perf-monitor[compact] .wpm-title { font-weight: inherit; color: inherit; }
    wam-perf-monitor:not([compact]) .wpm-title { font-weight: 600; color: var(--wam-text-secondary, #a8a8c8); }
    wam-perf-monitor .wpm-summary {
      flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      color: var(--wam-text-muted, #7a7a9a); font-variant-numeric: tabular-nums;
    }
    wam-perf-monitor .wpm-chev { color: var(--wam-text-muted, #7a7a9a); transition: transform .15s; }
    wam-perf-monitor[open] .wpm-chev { transform: rotate(90deg); }
    .wpm-body { display: block; padding: 2px 8px 8px; font-size: 0.68rem; line-height: 1.3; color: var(--wam-text-primary, #d8d8f0); }
    .wpm-body[hidden] { display: none; }
    wam-perf-monitor > .wpm-body { border-top: 1px solid var(--wam-border-divider, #24243a); }
    /* Hosted mode: the body lives in an app-provided slot (e.g. above the instruments). */
    .wpm-host:empty { display: none; }
    .wpm-host > .wpm-body {
      margin-bottom: 0.75rem; padding: 6px 10px 10px;
      background: var(--wam-bg-surface, #12121e);
      border: 1px solid var(--wam-border-panel, #2c2c44); border-radius: 8px;
    }
    .wpm-body .wpm-body-head { display: none; align-items: center; gap: 6px; margin-bottom: 2px; }
    .wpm-host .wpm-body-head { display: flex; }
    .wpm-body .wpm-body-head strong { font-size: 0.74rem; }
    .wpm-body .wpm-body-head button {
      margin: 0 0 0 auto; height: 21px; min-height: 21px; padding: 0 8px; font-size: 0.66rem; width: auto;
    }
    /* Load meter: the right edge is the ceiling; the ticks are the warn / alarm levels. */
    .wpm-body .wpm-load { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 8px; margin: 6px 0; }
    .wpm-body .wpm-load-bar {
      position: relative; height: 12px; overflow: hidden; border-radius: 3px;
      background: var(--wam-bg-well, #0a0a12); border: 1px solid var(--wam-border-panel, #222236);
    }
    .wpm-body .wpm-load-fill { position: absolute; inset: 0 auto 0 0; width: 0; background: #3cb54f; transition: width .3s; }
    .wpm-body .wpm-load[data-level="warn"] .wpm-load-fill { background: #e6b422; }
    .wpm-body .wpm-load[data-level="bad"] .wpm-load-fill { background: #e5484d; }
    .wpm-body .wpm-load-tick { position: absolute; top: 0; bottom: 0; width: 1px; background: rgba(255, 255, 255, 0.3); }
    .wpm-body .wpm-load-peak { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -2px; background: var(--wam-text-primary, #d8d8f0); }
    .wpm-body .wpm-load-value { font-variant-numeric: tabular-nums; text-align: right; }
    .wpm-body .wpm-tracks { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 4px 8px; margin: 8px 0; }
    .wpm-body .wpm-tracks[hidden] { display: none; }
    .wpm-body .wpm-tracks h6 { margin: 0; font-size: 0.62rem; text-transform: uppercase; letter-spacing: .06em; color: var(--wam-text-muted, #7a7a9a); }
    .wpm-body .wpm-tracks button { margin: 0; height: 21px; min-height: 21px; padding: 0 8px; font-size: 0.66rem; width: auto; }
    .wpm-body .wpm-track-list { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 3px 16px; }
    .wpm-body .wpm-track { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr) 2.6rem; align-items: center; gap: 8px; }
    .wpm-body .wpm-track > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--wam-text-secondary, #a8a8c8); }
    .wpm-body .wpm-track > span:last-child { text-align: right; font-variant-numeric: tabular-nums; }
    .wpm-body .wpm-track-bar { display: flex; height: 8px; overflow: hidden; border-radius: 2px; background: var(--wam-bg-well, #0a0a12); }
    .wpm-body .wpm-track-bar i { display: block; height: 100%; background: #6366f1; }
    .wpm-body .wpm-track-bar i + i { background: #38bdf8; }
    .wpm-body .wpm-track[data-heavy] > span:last-child { color: #f0cc6a; }
    .wpm-body .wpm-track-key { grid-column: 1 / -1; font-size: 0.6rem; color: var(--wam-text-muted, #7a7a9a); }
    .wpm-body .wpm-track-key b { font-weight: inherit; color: #8b8df8; }
    .wpm-body .wpm-track-key b + b { color: #38bdf8; }
    .wpm-body .wpm-issues { margin: 6px 0; padding: 0; list-style: none; }
    .wpm-body .wpm-issues li { padding: 1px 0; }
    .wpm-body .wpm-issues li[data-level="bad"] { color: #ff8a8d; }
    .wpm-body .wpm-issues li[data-level="warn"] { color: #f0cc6a; }
    .wpm-body .wpm-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 6px 10px; margin-top: 6px;
    }
    .wpm-body .wpm-sec h6 {
      margin: 0 0 2px; font-size: 0.62rem; text-transform: uppercase; letter-spacing: .06em;
      color: var(--wam-text-muted, #7a7a9a);
    }
    .wpm-body .wpm-row { display: flex; justify-content: space-between; gap: 6px; }
    .wpm-body .wpm-row > span:first-child { color: var(--wam-text-secondary, #a8a8c8); }
    .wpm-body .wpm-row > span:last-child { font-variant-numeric: tabular-nums; text-align: right; }
    .wpm-body .wpm-row[data-level="warn"] > span:last-child { color: #f0cc6a; }
    .wpm-body .wpm-row[data-level="bad"] > span:last-child { color: #ff8a8d; }
    .wpm-body .wpm-sparks { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 6px 10px; margin-top: 8px; }
    .wpm-body .wpm-spark { display: flex; flex-direction: column; gap: 1px; }
    .wpm-body .wpm-spark label { margin: 0; font-size: 0.6rem; color: var(--wam-text-muted, #7a7a9a); display: flex; justify-content: space-between; }
    .wpm-body .wpm-spark canvas {
      width: 100%; height: 26px; background: var(--wam-bg-well, #0a0a12);
      border: 1px solid var(--wam-border-panel, #222236); border-radius: 3px;
    }
    .wpm-body .wpm-log {
      margin-top: 8px; max-height: 140px; overflow: auto; font-family: ui-monospace, monospace; font-size: 0.62rem;
      background: var(--wam-bg-well, #0a0a12); border: 1px solid var(--wam-border-panel, #222236); border-radius: 3px; padding: 3px 5px;
    }
    .wpm-body .wpm-log div[data-level="bad"] { color: #ff8a8d; }
    .wpm-body .wpm-log div[data-level="warn"] { color: #f0cc6a; }
    .wpm-body .wpm-log div[data-level="ok"] { color: #8ef5a2; }
    .wpm-body .wpm-log .wpm-empty { color: var(--wam-text-muted, #7a7a9a); }
    .wpm-body .wpm-actions { display: flex; gap: 6px; margin-top: 6px; align-items: center; }
    .wpm-body .wpm-actions button {
      margin: 0; height: 21px; min-height: 21px; padding: 0 8px; font-size: 0.66rem; width: auto;
      border-radius: var(--wam-radius-ctrl, 4px);
    }
    .wpm-body .wpm-tools { margin-top: 8px; }
    .wpm-body .wpm-tools summary { cursor: pointer; color: var(--wam-text-secondary, #a8a8c8); font-size: 0.66rem; }
    .wpm-body .wpm-tool { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 1px 8px; padding: 3px 0; border-bottom: 1px solid var(--wam-border-divider, #24243a); }
    .wpm-body .wpm-tool code { font-size: 0.62rem; overflow-wrap: anywhere; }
    .wpm-body .wpm-tool small { grid-column: 1; color: var(--wam-text-muted, #7a7a9a); font-size: 0.6rem; }
    .wpm-body .wpm-tool button, .wpm-body .wpm-tool a {
      grid-column: 2; grid-row: 1 / 3; align-self: center; margin: 0; height: 21px; min-height: 21px;
      padding: 0 8px; font-size: 0.64rem; width: auto; line-height: 19px;
    }
    .wpm-body .wpm-tools-hint { color: var(--wam-text-muted, #7a7a9a); font-size: 0.6rem; margin: 2px 0 4px; }
    .wpm-body .wpm-note { color: var(--wam-text-muted, #7a7a9a); font-size: 0.6rem; }
  `;
  document.head.appendChild(style);
}

const SPARKS = [
  { key: "load", label: "Audio engine %", get: (s) => (s.audio.load == null ? null : s.audio.load * 100), fmt: (v) => v.toFixed(0), color: "#f97316", floor: 0, ceil: 100 },
  { key: "voices", label: "Live voices", get: (s) => s.audio.liveSources, fmt: (v) => v.toFixed(0), color: "#6366f1" },
  { key: "lead", label: "Sched. headroom ms", get: (s) => s.scheduler?.running ? s.scheduler.minLeadMs : null, fmt: (v) => v.toFixed(0), color: "#3cb54f", floor: 0 },
  { key: "longtask", label: "Long tasks ms/s", get: (s) => s.main.longTaskMs, fmt: (v) => v.toFixed(0), color: "#e6b422", floor: 0 },
  { key: "heap", label: "JS heap MB", get: (s) => s.main.heapMB, fmt: (v) => v.toFixed(0), color: "#38bdf8" },
  { key: "midi", label: "MIDI out msg/s", get: (s) => s.midi.outPerSec, fmt: (v) => v.toFixed(0), color: "#e879f9", floor: 0 },
  { key: "rms", label: "Master RMS dB", get: (s) => (Number.isFinite(s.audio.rmsDb) ? s.audio.rmsDb : null), fmt: (v) => v.toFixed(0), color: "#a3a3c2" },
];

/** One line explaining a track's load, for tooltips. */
function trackLoadTitle(r) {
  if (r.waiting) return "No sample loaded yet";
  if (r.skipped) return "Can't be measured on its own";
  if (r.load == null) return "Not measured yet";
  const of = (v) => `${Math.round((r.load ? v / r.load : 0) * r.share * 100)}%`;
  return `${Math.round(r.share * 100)}% of this song's audio work (instrument ${of(r.synth)}, effects ${of(r.fx)})${r.heavy ? ". One of the heaviest tracks" : ""}`;
}

export class WamPerfMonitor extends HTMLElement {
  constructor() {
    super();
    this.monitor = sharedMonitor;
    this._off = null;
    this._built = false;
  }

  connectedCallback() {
    injectCSS();
    if (!this._built) this._build();
    this._off?.();
    this.monitor.watchLoad = this.open;
    this._off = this.monitor.onSample((s) => {
      this._render(s);
      if (this.open) this.monitor.refreshTrackLoads();
    });
    document.addEventListener(Events.CONTROLS_CHANGE, this._onEdit);
    if (this.monitor.latest) this._render(this.monitor.latest);
  }

  disconnectedCallback() {
    this._off?.();
    this._off = null;
    this.monitor.watchLoad = false;
    document.removeEventListener(Events.CONTROLS_CHANGE, this._onEdit);
    this._showOnStrips(null);
  }

  _onEdit = () => this.monitor.markTracksChanged();

  get open() {
    return this.hasAttribute("open");
  }

  set open(v) {
    this.toggleAttribute("open", !!v);
    this._head?.setAttribute("aria-expanded", String(!!v));
    this._head?.toggleAttribute("data-active", !!v);
    if (this._body) this._body.hidden = !v;
    this.monitor.watchLoad = !!v && this.isConnected;
    this._placeBody();
    try {
      localStorage.setItem(OPEN_KEY, v ? "1" : "0");
    } catch {}
    if (v && this.monitor.latest) this._render(this.monitor.latest);
    if (!v) this._showOnStrips(null);
  }

  /**
   * Optional container for the expanded body (e.g. a slot above the instrument
   * list). The body moves there while open; null keeps it inline below the head.
   */
  get bodyHost() {
    return this._bodyHost ?? null;
  }

  set bodyHost(el) {
    this._bodyHost = el ?? null;
    this._bodyHost?.classList.add("wpm-host");
    this._placeBody();
  }

  _placeBody() {
    if (!this._body) return;
    const target = this._bodyHost && this.open ? this._bodyHost : this;
    if (this._body.parentNode !== target) target.appendChild(this._body);
  }

  _build() {
    this._built = true;
    this.innerHTML = `
      <button type="button" class="wpm-head" aria-expanded="false" title="App health: audio, scheduler, main thread, MIDI">
        <span class="wpm-dot"></span><span class="wpm-title">Health</span>
        <span class="wpm-summary">waiting for audio…</span><span class="wpm-chev">${icon("chevron-right")}</span>
      </button>
      <div class="wpm-body" hidden>
        <div class="wpm-body-head"><strong>App health</strong><button type="button" class="secondary outline" data-act="close">Close</button></div>
        <div class="wpm-load" title="How much of its time the audio engine needs to compute the sound. At 100% it can't keep up and the output crackles. White line: busiest moment in the last second.">
          <span>Audio engine</span>
          <div class="wpm-load-bar" role="meter" aria-label="Audio engine load" aria-valuemin="0" aria-valuemax="100">
            <div class="wpm-load-fill"></div>
            <span class="wpm-load-tick" style="left:${LOAD_WARN * 100}%"></span><span class="wpm-load-tick" style="left:${LOAD_BAD * 100}%"></span>
            <span class="wpm-load-peak" hidden></span>
          </div>
          <span class="wpm-load-value">–</span>
        </div>
        <ul class="wpm-issues"></ul>
        <div class="wpm-tracks" hidden>
          <h6>Load by track</h6>
          <button type="button" class="secondary outline" data-act="measure" title="Play each track by itself in the background (silently) and time it. Muted tracks show what they cost when unmuted.">Measure</button>
          <div class="wpm-track-list"></div>
        </div>
        <div class="wpm-grid"></div>
        <div class="wpm-sparks"></div>
        <div class="wpm-log"></div>
        <details class="wpm-tools">
          <summary>Chrome tools</summary>
          <p class="wpm-tools-hint">Chrome doesn't let pages open chrome:// links: copy one and paste it into the address bar. DevTools → More tools → WebAudio shows render capacity (audio-thread load).</p>
          <div class="wpm-tools-list"></div>
        </details>
        <div class="wpm-actions">
          <button type="button" class="secondary outline" data-act="copy">Copy report</button>
          <button type="button" class="secondary outline" data-act="reset-output" title="Crackling or silent? Rebuild the audio output without reloading (short gap).">Reset audio</button>
          <button type="button" class="secondary outline" data-act="clear">Clear</button>
          <span class="wpm-note"></span>
        </div>
      </div>`;
    this._head = this.querySelector(".wpm-head");
    if (this.hasAttribute("compact")) this._head.classList.add("wam-launcher");
    this._body = this.querySelector(".wpm-body");
    this._summary = this.querySelector(".wpm-summary");
    const b = this._body;
    this._load = b.querySelector(".wpm-load");
    this._issues = b.querySelector(".wpm-issues");
    this._grid = b.querySelector(".wpm-grid");
    this._log = b.querySelector(".wpm-log");
    this._note = b.querySelector(".wpm-note");
    this._tracks = b.querySelector(".wpm-tracks");
    b.querySelector('[data-act="measure"]').addEventListener("click", () => this.monitor.measureTracks({ force: true }));
    const sparkWrap = b.querySelector(".wpm-sparks");
    this._sparks = SPARKS.map((def) => {
      const box = document.createElement("div");
      box.className = "wpm-spark";
      const label = document.createElement("label");
      label.innerHTML = `<span>${def.label}</span><span></span>`;
      const canvas = document.createElement("canvas");
      canvas.width = 240;
      canvas.height = 52;
      box.append(label, canvas);
      sparkWrap.appendChild(box);
      return { def, canvas, value: label.lastElementChild };
    });

    const toolList = b.querySelector(".wpm-tools-list");
    for (const t of CHROME_TOOLS) {
      const row = document.createElement("div");
      row.className = "wpm-tool";
      const code = document.createElement("code");
      code.textContent = t.url;
      code.title = t.label;
      const why = document.createElement("small");
      why.textContent = `${t.label}: ${t.why}`;
      let act;
      if (t.link) {
        act = document.createElement("a");
        act.href = t.url;
        act.target = "_blank";
        act.rel = "noopener";
        act.setAttribute("role", "button");
        act.className = "secondary outline";
        act.textContent = "Open";
      } else {
        act = document.createElement("button");
        act.type = "button";
        act.className = "secondary outline";
        act.textContent = "Copy";
        act.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(t.url);
            act.textContent = "Copied";
          } catch {
            act.textContent = "Select";
            getSelection?.()?.selectAllChildren?.(code);
          }
          setTimeout(() => (act.textContent = "Copy"), 1500);
        });
      }
      row.append(code, act, why);
      toolList.appendChild(row);
    }

    this._head.addEventListener("click", () => (this.open = !this.open));
    b.querySelector('[data-act="close"]').addEventListener("click", () => (this.open = false));
    b.querySelector('[data-act="copy"]').addEventListener("click", () => this._copyReport());
    b.querySelector('[data-act="reset-output"]').addEventListener("click", () => this.monitor.resetOutput());
    b.querySelector('[data-act="clear"]').addEventListener("click", () => {
      this.monitor.clear();
      this._note.textContent = "Cleared.";
      if (this.monitor.latest) this._render(this.monitor.latest);
    });

    let saved = null;
    try {
      saved = localStorage.getItem(OPEN_KEY);
    } catch {}
    this.open = saved === "1";
  }

  async _copyReport() {
    const text = JSON.stringify(this.monitor.report(), null, 2);
    try {
      await navigator.clipboard.writeText(text);
      this._note.textContent = "Report copied to clipboard.";
    } catch {
      console.log("[wam perf report]", text);
      this._note.textContent = "Clipboard blocked: report logged to the console.";
    }
  }

  _render(s) {
    this.dataset.health = s.health;
    const a = s.audio;
    const sc = s.scheduler;
    const m = s.main;
    const bits = [];
    if (a.state !== "running") bits.push(`audio ${a.state}`);
    if (a.load != null) bits.push(`audio ${Math.round(a.load * 100)}%`);
    bits.push(`${a.liveSources} voices`);
    if (sc?.running && sc.minLeadMs != null) bits.push(`headroom ${sc.minLeadMs.toFixed(0)}ms`);
    if (sc?.running && sc.late) bits.push(`${sc.late} late`);
    if (m.heapMB != null) bits.push(`heap ${m.heapMB.toFixed(0)}MB`);
    if (s.midi.outPerSec >= 0.5 || s.midi.inPerSec >= 0.5) bits.push(`midi ${s.midi.inPerSec.toFixed(0)}↓ ${s.midi.outPerSec.toFixed(0)}↑/s`);
    const worst = s.issues.find((i) => i.level === HEALTH.BAD) ?? s.issues.find((i) => i.level === HEALTH.WARN);
    this._summary.textContent = (worst ? `${worst.text} · ` : "") + bits.join(" · ");
    this._head.title = `App health: ${worst ? worst.text : "all good"}
${bits.join(" · ")}`;

    if (!this.open) return; // body only renders while expanded

    this._renderLoad(a);
    this._renderTracks();
    this._issues.replaceChildren(
      ...s.issues.map((i) => {
        const li = document.createElement("li");
        li.dataset.level = i.level;
        li.textContent = i.text;
        return li;
      }),
    );

    const fmt = (v, d = 0, u = "") => (v == null || !Number.isFinite(v) ? "–" : `${v.toFixed(d)}${u}`);
    const lvl = (bad, warn) => (bad ? "bad" : warn ? "warn" : "");
    const ps = a.playbackStats;
    const sections = [
      [
        "Audio",
        [
          ["State", a.state, lvl(a.state !== "running", false)],
          ["Sample rate", fmt(a.sampleRate, 0, " Hz")],
          ["Output route", a.outputRoute ?? "–"],
          ["Latency base / out", `${fmt(a.baseLatencyMs, 1)} / ${fmt(a.outputLatencyMs, 1)} ms`],
          ["Clock rate", a.clockRate == null ? "–" : `${(a.clockRate * 100).toFixed(1)}%`, lvl(a.clockRate != null && Math.abs(a.clockRate - 1) > 0.03, false)],
          ["Live voices (peak)", `${a.liveSources} (${a.peakLiveSources})`, lvl(a.liveSources > 600, a.liveSources > 250)],
          ["Sources created", fmt(a.sourcesCreatedPerSec, 0, "/s")],
          ["Master peak / RMS", `${fmt(a.peakDb, 1)} / ${fmt(a.rmsDb, 1)} dB`, lvl(a.nonFinite, false)],
          ["Underruns", ps?.underrunEvents != null ? `${ps.underrunEvents} (${fmt((ps.underrunDuration ?? 0) * 1000, 0, " ms")})` : "n/a in this browser", lvl(ps?.underrunEventsDelta > 0, false)],
        ],
      ],
      [
        "Scheduler",
        sc?.running
          ? [
              ["Late steps", String(sc.late), lvl(sc.late > 0, false)],
              ["Headroom (min)", fmt(sc.minLeadMs, 0, " ms"), lvl(false, sc.minLeadMs != null && sc.minLeadMs < 25)],
              ["Timer gap (max)", fmt(sc.maxGapMs, 0, " ms"), lvl(false, sc.maxGapMs > 90)],
              ["Step work (max)", fmt(sc.maxWorkMs, 1, " ms"), lvl(false, sc.maxWorkMs > 15)],
              ["Step work load", fmt(sc.workPct, 1, "%")],
              ["Instruments", String(s.instruments)],
            ]
          : [["Status", "stopped"], ["Instruments", String(s.instruments)]],
      ],
      [
        "Voices by track",
        (a.sourcesByOwner ?? []).length
          ? a.sourcesByOwner.map((o) => [o.owner, `${fmt(o.perSec, 0, "/s")} · ${o.live} live (peak ${o.peakLive})`, lvl(false, o.perSec > 20 || o.live > 60)])
          : [["–", "no voices yet"]],
      ],
      [
        "Main thread",
        [
          [m.longTaskType === "long-animation-frame" ? "Long frames" : "Long tasks", m.longTaskType ? `${m.longTasks} · ${fmt(m.longTaskMs, 0, " ms")}` : "n/a", lvl(false, m.longTaskMs > 150)],
          ["Worst block", m.worstTaskMs ? fmt(m.worstTaskMs, 0, " ms") : "–", lvl(false, m.worstTaskMs > 200)],
          ["FPS", s.hidden ? "hidden" : fmt(m.fps, 0), lvl(false, !s.hidden && m.fps < 30)],
          ["Timer drift", fmt(m.timerDriftMs, 0, " ms"), lvl(false, m.timerDriftMs > 100)],
          ["JS heap", m.heapMB == null ? "n/a" : `${fmt(m.heapMB, 0)} MB (${m.heapGrowthMB >= 0 ? "+" : ""}${fmt(m.heapGrowthMB, 0)})`],
          ["DOM nodes", m.domNodes == null ? "–" : `${m.domNodes} (${m.domGrowth >= 0 ? "+" : ""}${m.domGrowth})`, lvl(false, m.domGrowth > 5000)],
        ],
      ],
      [
        "MIDI",
        [
          ["In", fmt(s.midi.inPerSec, 0, " msg/s")],
          ["Out", fmt(s.midi.outPerSec, 0, " msg/s"), lvl(false, s.midi.outPerSec > 400)],
          ["Out bytes", fmt(s.midi.outBytesPerSec, 0, " B/s")],
          ["Sysex", String(s.midi.sysex), lvl(false, s.midi.sysex > 30)],
          ["Worst burst", `${s.midi.worstBurst} / 50 ms`, lvl(false, s.midi.worstBurst > 40)],
          ["Send errors", String(this.monitor.totals.midiErrors), lvl(this.monitor.totals.midiErrors > 0, false)],
        ],
      ],
      [
        "Tabs",
        s.page
          ? [
              ["AudioContexts here", `${s.page.runningContexts} running / ${s.page.contexts}`, lvl(false, s.page.runningContexts > 1)],
              ["Other wam tabs", String(s.page.otherTabs)],
              ["…running audio", String(s.page.otherTabsRunningAudio), lvl(false, s.page.otherTabsRunningAudio > 0)],
              ["…playing", String(s.page.otherTabsPlaying), lvl(false, s.page.otherTabsPlaying > 0)],
            ]
          : [],
      ],
    ];
    this._grid.replaceChildren(
      ...sections.map(([title, rows]) => {
        const sec = document.createElement("div");
        sec.className = "wpm-sec";
        const h = document.createElement("h6");
        h.textContent = title;
        sec.appendChild(h);
        for (const [k, v, level] of rows) {
          const row = document.createElement("div");
          row.className = "wpm-row";
          if (level) row.dataset.level = level;
          const ks = document.createElement("span");
          ks.textContent = k;
          const vs = document.createElement("span");
          vs.textContent = v;
          row.append(ks, vs);
          sec.appendChild(row);
        }
        return sec;
      }),
    );

    for (const sp of this._sparks) this._drawSpark(sp);

    const inc = this.monitor.incidents.slice(-40).reverse();
    if (!inc.length) {
      this._log.innerHTML = `<div class="wpm-empty">No incidents logged.</div>`;
    } else {
      this._log.replaceChildren(
        ...inc.map((i) => {
          const d = document.createElement("div");
          d.dataset.level = i.level;
          d.textContent = `${i.at.slice(11, 19)}  ${i.message}${i.count > 1 ? `  ×${i.count}` : ""}`;
          return d;
        }),
      );
    }
  }

  _renderLoad({ load, loadPeak }) {
    const bar = this._load.querySelector(".wpm-load-bar");
    const peak = this._load.querySelector(".wpm-load-peak");
    const pct = (v) => Math.round(v * 100);
    const at = (v) => `${Math.min(100, v * 100)}%`;
    const known = load != null;
    this._load.dataset.level = !known ? "" : load >= LOAD_BAD ? "bad" : load >= LOAD_WARN ? "warn" : "ok";
    this._load.querySelector(".wpm-load-fill").style.width = known ? at(load) : "0";
    peak.hidden = !known;
    if (known) {
      peak.style.left = at(loadPeak);
      bar.setAttribute("aria-valuenow", String(Math.min(100, pct(load))));
    } else bar.removeAttribute("aria-valuenow");
    this._load.querySelector(".wpm-load-value").textContent = known ? `${pct(load)}% (peak ${pct(loadPeak)}%)` : "not measured";
  }

  /** Load by track: a row per track here, and a small bar in each track's header. */
  _renderTracks() {
    const loads = this.monitor.trackLoads();
    this._tracks.hidden = !this.monitor.hasTracks;
    const btn = this._tracks.querySelector("button");
    btn.disabled = !!loads?.busy;
    btn.textContent = loads?.busy ? "Measuring…" : "Measure";
    const pct = (v) => `${Math.round(v * 100)}%`;
    const list = this._tracks.querySelector(".wpm-track-list");
    const rows = [...(loads?.rows ?? [])].sort((x, y) => (y.load ?? -1) - (x.load ?? -1));
    if (loads?.master) rows.push({ title: "Master FX", ...loads.master, synth: 0, fx: loads.master.load });
    list.replaceChildren(
      ...rows.map((r) => {
        const row = document.createElement("div");
        row.className = "wpm-track";
        row.toggleAttribute("data-heavy", !!r.heavy);
        const name = document.createElement("span");
        name.textContent = r.title;
        const bar = document.createElement("div");
        bar.className = "wpm-track-bar";
        const value = document.createElement("span");
        if (r.load == null) {
          value.textContent = "–";
          row.title = trackLoadTitle(r);
        } else {
          for (const part of [r.synth, r.fx]) {
            const i = document.createElement("i");
            i.style.width = `${r.load ? (part / r.load) * r.rel * 100 : 0}%`;
            bar.appendChild(i);
          }
          value.textContent = pct(r.share);
          row.title = trackLoadTitle(r);
        }
        row.append(name, bar, value);
        return row;
      }),
    );
    if (rows.some((r) => r.load != null)) {
      const key = document.createElement("div");
      key.className = "wpm-track-key";
      key.innerHTML = "Share of this song's audio work: <b>instrument</b> + <b>effects</b>, each track in its busiest pattern.";
      list.appendChild(key);
    }
    this._showOnStrips(loads);
  }

  _showOnStrips(loads) {
    const next = new Map((loads?.rows ?? []).map((r) => [r.key, r]));
    for (const key of this._stripsShown ?? []) if (!next.has(key)) key.setLoadShare?.(null);
    for (const [key, r] of next) key.setLoadShare?.(r.load == null ? null : { rel: r.rel, share: r.share, heavy: r.heavy, title: trackLoadTitle(r) });
    this._stripsShown = [...next.keys()];
  }

  _drawSpark({ def, canvas, value }) {
    const vals = this.monitor.history.map(def.get);
    const nums = vals.filter((v) => v != null && Number.isFinite(v));
    const last = nums[nums.length - 1];
    value.textContent = last == null ? "–" : def.fmt(last);
    const g = canvas.getContext?.("2d");
    if (!g) return;
    const W = canvas.width;
    const H = canvas.height;
    g.clearRect(0, 0, W, H);
    if (nums.length < 2) return;
    let lo = Math.min(...nums);
    let hi = Math.max(...nums);
    if (def.floor != null) lo = Math.min(lo, def.floor);
    if (def.ceil != null) hi = Math.max(hi, def.ceil);
    if (hi - lo < 1e-6) hi = lo + 1;
    const n = 120;
    g.strokeStyle = def.color;
    g.lineWidth = 2;
    g.beginPath();
    let pen = false;
    vals.forEach((v, i) => {
      if (v == null || !Number.isFinite(v)) {
        pen = false;
        return;
      }
      const x = ((i + n - vals.length) / (n - 1)) * W;
      const y = H - 3 - ((v - lo) / (hi - lo)) * (H - 6);
      pen ? g.lineTo(x, y) : g.moveTo(x, y);
      pen = true;
    });
    g.stroke();
  }
}

if (!customElements.get("wam-perf-monitor")) customElements.define("wam-perf-monitor", WamPerfMonitor);
