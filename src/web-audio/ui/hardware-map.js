/**
 * <wam-hardware-map> — on-screen mirror of the Launch Control XL, laid out
 * one-to-one with the device:
 *
 *   knobs row 1 (Send A)        8 knobs   │ ▲ ▼   (instrument)
 *   knobs row 2 (Send B)        8 knobs   │ ◀ ▶   (knob page)
 *   knobs row 3 (Pan/Device)    8 knobs   │
 *   faders                      8 faders  │ Device (play) · Mute (Steps)
 *   buttons row 1 (Track Focus) 8 buttons │ Solo (Mixer)
 *   buttons row 2 (Track Ctrl)  8 buttons │ Record Arm (Perform)
 *
 * Shares the normalized MIDI panel anatomy from `ui/midi-head.js`:
 *   Row 1 (`.wam-midi-head`): Title + clickable mode tabs + `● Connected` / `Virtual` pill
 *   Row 2 (`.wam-midi-sub`):  Active mode & focused-track info + ▲/▼ & page ◀/▶ chips
 *   Row 3 (`.wam-midi-frame`): 8-channel + side-column hardware chassis + Evolve strip
 *
 * Placement attributes (the drawing is the same in all of them):
 *   docked          — fixed to the bottom of the viewport.
 *   layout="column" — inside the right-hand column (`.wam-side-column`).
 *
 * Usage: el.surface = performanceSurface;  (required for interaction)
 */
import { MODES } from "../midi/performance-surface.js";
import { COMMANDS, CONTROLS } from "../midi/launch-control-xl.js";
import { dispatchCommand } from "../input/input-bindings.js";
import { Events } from "../global/events.js";
import { ledFeedback } from "../midi/led-feedback.js";
import { MIDI_HEAD_CSS, MIDI_FOCUS_EVENT, MIDI_STATUS_OFF, MIDI_STATUS_ON } from "./midi-head.js";
import { icon } from "./icons.js";
import { startRelativeDrag, startTrackDrag } from "./drag-control.js";
import { injectThemeCSS } from "./theme-css.js";
import "./knob.js";

const KNOB_ROWS = [1, 2, 3].map((r) => CONTROLS.filter((c) => c.group === `knobsRow${r}`).map((c) => c.id));

const CSS = /* css */ `
  wam-hardware-map { display: block; font-size: 0.68rem; line-height: 1.25; color: var(--wam-text-primary, #c8c8e0); }
  wam-hardware-map[docked] {
    position: fixed; left: 0; right: 0; bottom: var(--wam-footer-offset, 0px); z-index: 50;
    background: var(--wam-bg-dock, rgba(13, 13, 20, 0.97)); border-top: 1px solid var(--wam-border-panel, #2a2a3a);
    padding: 6px 10px 8px; max-height: 44vh; overflow: auto;
  }
  wam-hardware-map[docked] .wam-hw-wrap { max-width: 820px; margin: 0 auto; }
  /* Docked under the main area, not under the right column. */
  playground-app.wam-side-column-open wam-hardware-map[docked] { right: var(--wam-side-column-width, 440px); }
  /* The right-hand .wam-side-column itself (size, padding) is laid out by the
     playground next to <main>; see "App panes" in src/app/playground.js. */

  /* Fader: vertical track filled from the bottom, slot name under it. */
  .wam-hw-fader { display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 0; margin-top: 4px; user-select: none; }
  .wam-hw-track { width: 14px; height: 64px; border-radius: var(--wam-radius-ctrl, 3px); background: var(--wam-bg-well, #2a2a35); position: relative; overflow: hidden; border: 1px solid var(--wam-border-ctrl, #383848); }
  .wam-hw-fader[data-fader] .wam-hw-track { cursor: ns-resize; touch-action: none; }
  .wam-hw-fader[data-fader] .wam-hw-track:hover { border-color: #667; }
  .wam-hw-fader[data-fader] .wam-hw-flabel { cursor: pointer; }
  .wam-hw-track > i { position: absolute; left: 0; right: 0; bottom: 0; background: var(--c, #6c8); pointer-events: none; }
  .wam-hw-fader[data-muted] .wam-hw-track > i { background: #a44; }
  .wam-hw-fader[data-focused] .wam-hw-flabel { color: var(--c, #e6c229); font-weight: 600; }
  .wam-hw-fader[data-empty] { opacity: 0.3; }
  .wam-hw-flabel { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wam-hw-pickup { opacity: 0.55; font-size: 0.56rem; }

  /* Buttons: square-ish pads like the hardware. */
  .wam-hw-btn {
    all: unset; box-sizing: border-box; cursor: pointer; touch-action: manipulation;
    min-height: 30px; padding: 2px;
    display: flex; align-items: center; justify-content: center; text-align: center;
    border: 1px solid var(--wam-border-ctrl, #333344); border-radius: var(--wam-radius-ctrl, 4px); background: var(--wam-bg-elevated, #1d1d27);
    font-size: 0.6rem; line-height: 1.1; overflow: hidden; word-break: break-word;
  }
  .wam-hw-btn:hover { border-color: #778; }
  .wam-hw-btn[data-empty] { opacity: 0.28; cursor: default; }
  .wam-hw-btn[data-lit="green"] { background: #1f5f2a; border-color: #3c9a4b; color: #fff; }
  .wam-hw-btn[data-lit="green-full"] { background: #3cb54f; border-color: #8f8; color: #111; }
  .wam-hw-btn[data-lit="amber"] { background: #6a4d10; border-color: #c9952a; color: #fff; }
  .wam-hw-btn[data-lit="yellow"] { background: #e6c229; border-color: #e6c229; color: #111; }
  .wam-hw-btn[data-lit="red"] { background: #5f1f1f; border-color: #a33; color: #fff; }
  .wam-hw-btn[data-lit="red-low"] { background: #3a1818; border-color: #a33; color: #fff; }
  /* Steps mode: the focused instrument's own color (--wam-hw-accent). */
  .wam-hw-btn[data-lit="step"] {
    background: color-mix(in srgb, var(--wam-hw-accent, #3c9a4b) 40%, #1d1d27);
    border-color: var(--wam-hw-accent, #3c9a4b); color: #fff;
  }
  .wam-hw-btn[data-lit="step-full"] { background: var(--wam-hw-accent, #3cb54f); border-color: #fff; color: #111; }
  .wam-hw-btn[data-lit="step-head"] { border-color: #fff; color: #fff; }
  .wam-midi-side .wam-hw-btn { min-height: 24px; font-size: 0.56rem; }

  .wam-hw-evolve { margin-top: 8px; display: flex; flex-direction: column; gap: 3px; }
  .wam-hw-energy { display: flex; align-items: center; gap: 6px; }
  .wam-hw-ebar { flex: 1; height: 6px; border-radius: var(--wam-radius-ctrl, 3px); background: #2a2a35; overflow: hidden; }
  .wam-hw-ebar > i { display: block; height: 100%; background: linear-gradient(90deg, #3c9a4b, #e6c229 60%, #e05a2a); }
  .wam-hw-log { margin: 0; padding-left: 1.1rem; opacity: .8; font-size: 0.62rem; }
  @media (max-width: 640px) {
    .wam-hw-track { height: 38px; width: 8px; }
    .wam-hw-btn { min-height: 22px; font-size: 0.52rem; padding: 1px; }
    .wam-midi-side .wam-hw-btn { min-height: 20px; font-size: 0.5rem; }
  }
  @container wam-midi (min-width: 600px) {
    .wam-hw-track { width: 22px; height: 104px; }
    .wam-hw-btn { min-height: 44px; font-size: 0.74rem; padding: 4px; }
    .wam-midi-side .wam-hw-btn { min-height: 34px; font-size: 0.68rem; }
    .wam-hw-flabel { font-size: 0.72rem; }
  }
  @container wam-midi (min-width: 900px) {
    .wam-hw-track { width: 28px; height: 140px; }
    .wam-hw-btn { min-height: 56px; font-size: 0.84rem; padding: 6px; }
    .wam-midi-side .wam-hw-btn { min-height: 44px; font-size: 0.74rem; }
    .wam-hw-flabel { font-size: 0.82rem; }
  }
`;

let cssInjected = false;

/** An instrument color safe to drop into a style attribute ("#rgb", "#rrggbb", "rgb(…)", names), else null. */
function cssColor(c) {
  return typeof c === "string" && /^[#a-z0-9(),.%\s]{1,40}$/i.test(c) ? c : null;
}

export class WamHardwareMap extends HTMLElement {
  constructor() {
    super();
    this.surface = null;
    this._state = null;
    this._onState = (e) => this.render(e.detail);
    this._connected = !!ledFeedback.connected;
    this._onConnection = (e) => {
      const connected = !!e.detail?.connected;
      if (connected === this._connected) return;
      this._connected = connected;
      this.render(this.surface?.state ?? this._state ?? null);
    };
  }

  connectedCallback() {
    injectThemeCSS();
    if (!cssInjected) {
      const style = document.createElement("style");
      style.textContent = MIDI_HEAD_CSS + CSS;
      document.head.appendChild(style);
      cssInjected = true;
    }
    document.addEventListener("wam-hardware-state", this._onState);
    document.addEventListener(Events.LCXL_CONNECTION, this._onConnection);
    if (!this._listening) {
      // pointerdown, not click: the map re-renders as the playhead moves, which
      // can swap the element between press and release and swallow a click.
      this.addEventListener("pointerdown", (e) => this._handlePress(e));
      this._listening = true;
    }
    this._lastKey = null;
    this._lastStructKey = null;
    this.render(this.surface?.state ?? this._state ?? null);
  }

  disconnectedCallback() {
    document.removeEventListener("wam-hardware-state", this._onState);
    document.removeEventListener(Events.LCXL_CONNECTION, this._onConnection);
  }

  _handlePress(e) {
    if (e.button > 0) return;
    const focusBtn = e.target.closest("[data-midi-focus]");
    if (focusBtn && this.contains(focusBtn)) {
      e.preventDefault();
      this.dispatchEvent(new CustomEvent(MIDI_FOCUS_EVENT, { bubbles: true, detail: { controller: "lcxl", el: this } }));
      return;
    }

    const faderTrack = e.target.closest("[data-fader-track]");
    if (faderTrack && this.contains(faderTrack) && this.surface?.setFader) {
      e.preventDefault();
      const idx = Number(faderTrack.dataset.faderTrack);
      const rect = faderTrack.getBoundingClientRect();
      startTrackDrag(e, {
        rect,
        axis: "y",
        startValue: this._state?.faders?.[idx]?.volume ?? 0.5,
        captureEl: faderTrack,
        onValue: (v) => this.surface.setFader(idx, v),
      });
      return;
    }

    const faderLabel = e.target.closest("[data-focus-slot]");
    if (faderLabel && this.contains(faderLabel) && this.surface) {
      const idx = Number(faderLabel.dataset.focusSlot);
      const ctrl = this.surface._instruments?.()?.[idx];
      if (ctrl) {
        ctrl.dispatchEvent(new CustomEvent(Events.INSTRUMENT_FOCUS, { bubbles: true, detail: { controls: ctrl } }));
      }
      return;
    }

    const knobEl = e.target.closest("[data-knob]");
    if (knobEl && this.contains(knobEl) && this.surface?.setKnob) {
      e.preventDefault();
      const id = knobEl.dataset.knob;
      const startV = this._state?.knobs?.[id]?.value ?? 0.5;
      startRelativeDrag(e, {
        startValue: startV,
        pixels: 110,
        axis: "y",
        captureEl: knobEl,
        onValue: (v) => this.surface.setKnob(id, v),
      });
      return;
    }

    const el = e.target.closest("[data-cmd],[data-press]");
    if (!el || !this.contains(el) || el.disabled) return;
    e.preventDefault();
    if (el.dataset.cmd) dispatchCommand(el.dataset.cmd);
    else if (el.dataset.press && this.surface) {
      const [row, i] = el.dataset.press.split(":");
      this.surface.pressButton(row, Number(i));
    }
  }

  _structKey(state) {
    if (!state) return "none";
    const kMeta = {};
    for (const row of KNOB_ROWS) {
      for (const id of row) {
        const a = state.knobs?.[id];
        kMeta[id] = a ? [a.label, a.param, !!a.choice] : null;
      }
    }
    const fMeta = (state.faders ?? []).map((f) => (f ? [f.title, f.color, !!f.muted, !!f.focused, !!f.picked] : null));
    return JSON.stringify({
      c: this._connected ? 1 : 0,
      mode: state.mode,
      page: state.page,
      pageCount: state.pageCount,
      focusedTitle: state.focusedTitle,
      focusedColor: state.focusedColor,
      kMeta,
      fMeta,
      steps: state.steps,
      buttons: state.buttons,
      evolve: state.evolve,
    });
  }

  _patchValues(state) {
    for (const row of KNOB_ROWS) {
      for (const id of row) {
        const a = state.knobs?.[id];
        if (!a) continue;
        const wrap = this.querySelector(`[data-knob="${id}"]`);
        if (!wrap) continue;
        const kEl = wrap.querySelector("wam-knob");
        if (kEl) kEl.value = a.value ?? 0;
        const kVal = wrap.querySelector(".wam-midi-kval");
        if (kVal) kVal.textContent = a.display ?? "";
        wrap.title = `${a.label} (${a.param}) — drag up/down to adjust`;
      }
    }
    (state.faders ?? []).forEach((f, i) => {
      if (!f) return;
      const fEl = this.querySelector(`[data-fader="${i}"]`);
      if (!fEl) return;
      const bar = fEl.querySelector(".wam-hw-track > i");
      if (bar) bar.style.height = `${Math.round((f.volume ?? 0) * 100)}%`;
      fEl.title = `${f.title} volume (${Math.round((f.volume ?? 0) * 100)}%) — drag fader to adjust`;
    });
  }

  render(state) {
    const key = state ? JSON.stringify(state) + "|" + (this._connected ? 1 : 0) : String(this._connected);
    if (key === this._lastKey) return; // nothing visible changed
    this._lastKey = key;
    this._state = state;
    if (!state) {
      this._lastStructKey = null;
      this.textContent = "Hardware map appears once the playground starts.";
      return;
    }
    const structKey = this._structKey(state);
    if (structKey === this._lastStructKey && this.querySelector(".wam-hw-wrap")) {
      this._patchValues(state);
      return;
    }
    this._lastStructKey = structKey;
    const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    const focusedLabel = esc(state.focusedTitle ?? "no instrument");
    const pages = state.pageCount > 1;
    const pageInfo = pages ? ` · page ${state.page + 1}/${state.pageCount}` : "";

    const modeTab = (mode, cmd, label, tip) =>
      `<button type="button" class="wam-midi-tab" data-cmd="${cmd}" data-lcxl-mode="${mode}"${state.mode === mode ? " data-active" : ""} title="${esc(tip)}">${label}</button>`;

    const head = `<span class="wam-midi-head-title">Launch Control XL</span>
      <span class="wam-midi-status"${this._connected ? " data-on" : ""}>${esc(this._connected ? MIDI_STATUS_ON : MIDI_STATUS_OFF)}</span>`;

    const toolbar = `<span class="wam-midi-tabs">
        ${modeTab(MODES.STEPS, COMMANDS.MODE_STEPS, "Steps", "Steps mode: 16 channel buttons edit steps (LCXL Mute)")}
        ${modeTab(MODES.MIXER, COMMANDS.MODE_MIXER, "Mixer", "Mixer mode: mute + focus slots 1–8 (LCXL Solo)")}
        ${modeTab(MODES.PERFORM, COMMANDS.MODE_PERFORM, "Perform", "Perform mode: launch patterns A–D + mutate/randomize (LCXL Rec Arm)")}
      </span>
      <span class="wam-midi-actions">
        <span class="wam-midi-group">
          <button type="button" class="wam-midi-chip" data-cmd="${COMMANDS.PREV_INSTRUMENT}" title="Previous instrument (LCXL up arrow)">${icon("chevron-up")}</button>
          <button type="button" class="wam-midi-chip" data-cmd="${COMMANDS.NEXT_INSTRUMENT}" title="Next instrument (LCXL down arrow)">${icon("chevron-down")}</button>
        </span>
        <span class="wam-midi-group">
          <button type="button" class="wam-midi-chip" data-cmd="${COMMANDS.PAGE_PREV}"${pages ? "" : " disabled"} title="Previous knob page (LCXL left arrow)">${icon("chevron-left")}</button>
          <button type="button" class="wam-midi-chip" data-cmd="${COMMANDS.PAGE_NEXT}"${pages ? "" : " disabled"} title="Next knob page (LCXL right arrow)">${icon("chevron-right")}</button>
        </span>
        <button type="button" class="wam-midi-chip wam-midi-focus-btn" data-midi-focus="lcxl" title="Expand Launch Control XL to full-screen focus mode">${icon("maximize")}</button>
      </span>`;

    const modeSummary =
      state.mode === MODES.MIXER
        ? `Mixer slots 1–8 · Knobs → <b>${focusedLabel}</b>${pageInfo}`
        : state.mode === MODES.PERFORM
          ? `Perform actions · <b>${focusedLabel}</b>${pageInfo}`
          : `Steps + Knobs → <b>${focusedLabel}</b>${pageInfo}`;

    const sub = `<span class="wam-midi-info">${modeSummary}</span>`;

    const knob = (id) => {
      const a = state.knobs[id];
      if (!a) {
        return `<div class="wam-midi-knob" data-empty><wam-knob size="xs" min="0" max="1" step="0.001" value="0" data-midi-mirror></wam-knob><span class="wam-midi-klabel">—</span><span class="wam-midi-kval"></span></div>`;
      }
      const val = a.value != null ? a.value.toFixed(3) : "0";
      const tip = `${a.label} (${a.param}) — drag up/down to adjust`;
      return `<div class="wam-midi-knob" data-knob="${esc(id)}" ${a.choice ? "data-choice" : ""} title="${esc(tip)}">
          <wam-knob size="xs" min="0" max="1" step="0.001" value="${val}" data-midi-mirror></wam-knob>
          <span class="wam-midi-klabel">${esc(a.label)}</span>
          <span class="wam-midi-kval">${esc(a.display ?? "")}</span>
        </div>`;
    };

    const fader = (f, i) =>
      !f
        ? `<div class="wam-hw-fader" data-empty><span class="wam-hw-track"></span><span class="wam-hw-flabel">${i + 1}</span></div>`
        : `<div class="wam-hw-fader" data-fader="${i}" ${cssColor(f.color) ? `style="--c:${cssColor(f.color)}"` : ""} ${f.muted ? "data-muted" : ""} ${f.focused ? "data-focused" : ""} title="${esc(f.title)} volume (${Math.round((f.volume ?? 0) * 100)}%) — drag fader to adjust">
            <span class="wam-hw-track" data-fader-track="${i}"><i style="height:${Math.round((f.volume ?? 0) * 100)}%"></i></span>
            <span class="wam-hw-flabel" data-focus-slot="${i}">${esc(f.title)}</span>
            ${f.picked ? "" : `<span class="wam-hw-pickup">${icon("arrow-up-down")} pick</span>`}
          </div>`;

    const btn = (row, i) => {
      const label = state.buttons[row][i];
      const lit = this._lit(state, row, i);
      return label
        ? `<button class="wam-hw-btn" data-press="${row}:${i}" ${lit ? `data-lit="${lit}"` : ""} title="${esc(label)}">${esc(label)}</button>`
        : `<span class="wam-hw-btn" data-empty></span>`;
    };

    const side = (cmd, label, title, lit) =>
      `<button class="wam-hw-btn" data-cmd="${cmd}" ${lit ? `data-lit="${lit}"` : ""} title="${esc(title)}">${label}</button>`;
    const sideCells = [
      `<div class="wam-midi-side"><div class="wam-midi-pair">${side(COMMANDS.PREV_INSTRUMENT, icon("chevron-up"), "Previous instrument")}${side(COMMANDS.NEXT_INSTRUMENT, icon("chevron-down"), "Next instrument")}</div></div>`,
      `<div class="wam-midi-side"><div class="wam-midi-pair">${side(COMMANDS.PAGE_PREV, icon("chevron-left"), "Previous knob page", pages ? "red-low" : null)}${side(COMMANDS.PAGE_NEXT, icon("chevron-right"), "Next knob page", pages ? "red-low" : null)}</div></div>`,
      `<div class="wam-midi-side"></div>`,
      `<div class="wam-midi-side">${side(COMMANDS.PLAY_STOP, `Device<br>${icon("play")} ${icon("square")}`, "Device: play / stop")}${side(COMMANDS.MODE_STEPS, "Mute<br>Steps", "Mute: Steps mode", state.mode === MODES.STEPS ? "yellow" : null)}</div>`,
      `<div class="wam-midi-side">${side(COMMANDS.MODE_MIXER, "Solo<br>Mixer", "Solo: Mixer mode", state.mode === MODES.MIXER ? "yellow" : null)}</div>`,
      `<div class="wam-midi-side">${side(COMMANDS.MODE_PERFORM, "Rec<br>Perform", "Record Arm: Perform mode", state.mode === MODES.PERFORM ? "yellow" : null)}</div>`,
    ];

    const rows = [
      ...KNOB_ROWS.map((ids) => ids.map(knob).join("")),
      state.faders.map(fader).join(""),
      state.buttons.top.map((_, i) => btn("top", i)).join(""),
      state.buttons.bottom.map((_, i) => btn("bottom", i)).join(""),
    ];
    const device = rows.map((cells, r) => cells + sideCells[r]).join("");

    const ev = state.evolve;
    const evolve = ev
      ? `<div class="wam-hw-evolve">
          <div class="wam-hw-energy" title="Energy = knob C8 (bottom-right knob)">∿ Evolve ${ev.auto ? "auto" : "manual"}${ev.drift ? ` · drift ${Math.round(ev.drift * 100)}%` : ""} · Energy
            <span class="wam-hw-ebar"><i style="width:${Math.round(ev.energy * 100)}%"></i></span>${Math.round(ev.energy * 100)}%</div>
          ${ev.log.length ? `<ol class="wam-hw-log">${ev.log.map((x) => `<li>bar ${x.bar + 1} · ${esc(x.label)}: ${esc(x.what)}</li>`).join("")}</ol>` : ""}
        </div>`
      : "";

    const accent = cssColor(state.focusedColor);
    this.innerHTML = `<div class="wam-hw-wrap" ${accent ? `style="--wam-hw-accent:${accent}"` : ""}>
      <div class="wam-midi-head">${head}</div>
      <div class="wam-midi-toolbar">${toolbar}</div>
      <div class="wam-midi-sub">${sub}</div>
      <div class="wam-hw-device wam-midi-frame wam-midi-8x-grid">${device}</div>
      ${evolve}
    </div>`;
  }

  /** Approximate the device LED for a channel button (display only). */
  _lit(state, row, i) {
    if (state.mode === MODES.STEPS) {
      const st = state.steps?.[row === "top" ? i : 8 + i];
      if (!st) return null;
      if (st.playing) return st.active ? "step-full" : "step-head";
      return st.active ? "step" : null;
    }
    if (state.mode === MODES.MIXER) {
      const f = state.faders[i];
      if (!f) return null;
      if (row === "top") return f.muted ? "red" : "green";
      return f.focused ? "amber" : "green";
    }
    if (state.mode === MODES.PERFORM && row === "top" && i < 4) {
      const p = state.patterns[i];
      if (!p) return null;
      return p.queued ? "amber" : p.playing ? "green" : null;
    }
    return null;
  }
}

customElements.define("wam-hardware-map", WamHardwareMap);
