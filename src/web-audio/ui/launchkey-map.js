/**
 * `<wam-launchkey-map>` — On-screen mirror of the Novation Launchkey Mini [MK3]
 * (midi/launchkey-controller.js), mounted below the LCXL and Launchpad maps.
 *
 * Works with or without hardware connected:
 *   - 8 draggable global knobs (Master Vol, Filter, Delay, Reverb, Chorus, Energy, Drift, Swing)
 *   - 16 interactive RGB pads (Jam default following Launchpad's active window / Steps sequence editor / Global perform)
 *   - Side transport & navigation buttons (◀/▶ Track, Mode cycle, ▶ Play, ● Rec, Mute)
 *   - Playable 25-key 2-octave mini-keyboard (supports hold-step-pad + click-key or Shift/right-click latch pitch entry)
 */
import { LK_KNOBS, LK_MODES, midiToNoteLabel, launchkeyController } from "../midi/launchkey-controller.js";
import { Events } from "../global/events.js";
import { injectLaunchkeyMapCSS } from "./launchkey-map-css.js";

const WHITE_SEMITONES = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24];
const BLACK_KEYS = [
  [1, 1],
  [3, 2],
  [6, 4],
  [8, 5],
  [10, 6],
  [13, 8],
  [15, 9],
  [18, 11],
  [20, 12],
  [22, 13],
];

export class WebAudioLaunchkeyMap extends HTMLElement {
  constructor() {
    super();
    this._controller = launchkeyController;
    this._state = null;
    this._built = false;
    this._lastKey = "";
    this._knobEls = [];
    this._padEls = [];
    this._keyEls = new Map();
    this._modeBtns = [];
    this._onState = (e) => this.render(e.detail);
  }

  set controller(ctrl) {
    this._controller = ctrl ?? launchkeyController;
    if (this.isConnected) this.render(this._controller?.state ?? null);
  }

  get controller() {
    return this._controller;
  }

  connectedCallback() {
    injectLaunchkeyMapCSS();
    this._ensureBuilt();
    document.addEventListener(Events.LAUNCHKEY_STATE, this._onState);
    this.render(this._controller?.state ?? this._state ?? null);
  }

  disconnectedCallback() {
    document.removeEventListener(Events.LAUNCHKEY_STATE, this._onState);
  }

  _ensureBuilt() {
    if (this._built) return;
    this._built = true;
    this.innerHTML = "";

    const head = document.createElement("div");
    head.className = "wam-lk-head";

    const title = document.createElement("span");
    title.className = "wam-lk-title";
    title.textContent = "Launchkey Mini MK3";

    this._badgeEl = document.createElement("span");
    this._badgeEl.className = "wam-lk-badge";
    this._badgeEl.textContent = "Virtual";

    const modes = document.createElement("div");
    modes.className = "wam-lk-modes";
    this._modeBtns = [
      [LK_MODES.JAM, "Jam"],
      [LK_MODES.STEPS, "Steps"],
      [LK_MODES.GLOBAL, "Global"],
    ].map(([m, lbl]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wam-lk-chip";
      b.dataset.lkMode = m;
      b.textContent = lbl;
      b.addEventListener("click", () => this._controller?.setPadMode(m));
      modes.appendChild(b);
      return b;
    });

    this._recBtn = document.createElement("button");
    this._recBtn.type = "button";
    this._recBtn.className = "wam-lk-chip wam-lk-chip-pill";
    this._recBtn.setAttribute("data-rec", "");
    this._recBtn.textContent = "● Rec";
    this._recBtn.addEventListener("click", () => this._controller?.toggleRecordArm());

    this._snapBtn = document.createElement("button");
    this._snapBtn.type = "button";
    this._snapBtn.className = "wam-lk-chip wam-lk-chip-pill";
    this._snapBtn.setAttribute("data-snap", "");
    this._snapBtn.textContent = "Scale";
    this._snapBtn.addEventListener("click", () => this._controller?.toggleScaleSnap());

    head.append(title, this._badgeEl, modes, this._recBtn, this._snapBtn);

    const sub = document.createElement("div");
    sub.className = "wam-lk-sub";
    this._hintEl = document.createElement("span");
    const octWrap = document.createElement("span");
    octWrap.className = "wam-lk-oct";
    const octDown = document.createElement("button");
    octDown.type = "button";
    octDown.className = "wam-lk-chip wam-lk-oct-btn";
    octDown.textContent = "Oct −";
    octDown.addEventListener("click", () => this._controller?.shiftOctave(-1));
    this._octLbl = document.createElement("span");
    const octUp = document.createElement("button");
    octUp.type = "button";
    octUp.className = "wam-lk-chip wam-lk-oct-btn";
    octUp.textContent = "Oct +";
    octUp.addEventListener("click", () => this._controller?.shiftOctave(1));
    octWrap.append(octDown, this._octLbl, octUp);
    sub.append(this._hintEl, octWrap);

    const device = document.createElement("div");
    device.className = "wam-lk-device";
    const grid = document.createElement("div");
    grid.className = "wam-lk-grid";

    // Row 1: 8 global knobs + side Track ◀/▶ + Mode
    this._knobEls = LK_KNOBS.map((k, idx) => {
      const wrap = document.createElement("div");
      wrap.className = "wam-lk-knob";
      wrap.dataset.lkKnob = String(idx);
      const dial = document.createElement("i");
      dial.className = "wam-lk-dial";
      const lbl = document.createElement("span");
      lbl.className = "wam-lk-klabel";
      lbl.textContent = k.label;
      const val = document.createElement("span");
      val.className = "wam-lk-kval";
      wrap.append(dial, lbl, val);
      this._wireKnobDrag(wrap, idx);
      grid.appendChild(wrap);
      return { wrap, dial, lbl, val };
    });

    const sideTop = document.createElement("div");
    sideTop.className = "wam-lk-side";
    const trackPair = document.createElement("div");
    trackPair.className = "wam-lk-pair";
    trackPair.append(
      this._mkSideBtn("trackPrev", "◀", "Previous instrument"),
      this._mkSideBtn("trackNext", "▶", "Next instrument"),
    );
    this._modeSideBtn = this._mkSideBtn("sceneLaunch", "Mode", "Cycle pad mode (Jam / Steps / Global)");
    sideTop.append(trackPair, this._modeSideBtn);
    grid.appendChild(sideTop);

    // Rows 2–3: 16 RGB pads (rows 0..1 × cols 0..7) + Play/Rec/Mute side controls
    this._padEls = [];
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 8; col++) {
        const idx = row * 8 + col;
        const pad = document.createElement("button");
        pad.type = "button";
        pad.className = "wam-lk-pad";
        pad.dataset.lkPad = String(idx);
        const plabel = document.createElement("span");
        plabel.className = "wam-lk-plabel";
        const psub = document.createElement("span");
        psub.className = "wam-lk-psub";
        pad.append(plabel, psub);
        this._wirePad(pad, row, col, idx);
        grid.appendChild(pad);
        this._padEls.push({ pad, plabel, psub });
      }
      const sideRow = document.createElement("div");
      sideRow.className = "wam-lk-side";
      if (row === 0) {
        this._playBtn = this._mkSideBtn("play", "▶", "Play / Stop");
        this._muteSideBtn = this._mkSideBtn("stopSoloMute", "Mute", "Mute / Unmute focused instrument");
        sideRow.append(this._playBtn, this._muteSideBtn);
      } else {
        this._recSideBtn = this._mkSideBtn("record", "● Rec", "Arm / disarm MIDI recording");
        sideRow.append(this._recSideBtn);
      }
      grid.appendChild(sideRow);
    }

    // Bottom row: 25-key 2-octave mini-keyboard
    const keys = document.createElement("div");
    keys.className = "wam-lk-keys";
    const whites = document.createElement("div");
    whites.className = "wam-lk-whites";
    this._keyEls.clear();

    for (const semi of WHITE_SEMITONES) {
      const k = document.createElement("button");
      k.type = "button";
      k.className = "wam-lk-wkey";
      k.dataset.lkKey = String(semi);
      if (semi % 12 === 0) k.setAttribute("data-c", "");
      this._wireKey(k, semi);
      whites.appendChild(k);
      this._keyEls.set(semi, k);
    }
    keys.appendChild(whites);

    for (const [semi, wBoundary] of BLACK_KEYS) {
      const k = document.createElement("button");
      k.type = "button";
      k.className = "wam-lk-bkey";
      k.dataset.lkKey = String(semi);
      k.style.left = `${(wBoundary / 15) * 100}%`;
      this._wireKey(k, semi);
      keys.appendChild(k);
      this._keyEls.set(semi, k);
    }

    device.append(grid, keys);
    this.append(head, sub, device);
  }

  _mkSideBtn(id, label, title) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "wam-lk-btn";
    b.dataset.lkBtn = id;
    b.textContent = label;
    b.title = title;
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this._controller?.pressButton(id);
    });
    return b;
  }

  _wireKnobDrag(el, idx) {
    el.addEventListener("pointerdown", (e) => {
      if (!this._controller?.setKnob) return;
      e.preventDefault();
      const startY = e.clientY;
      const startV = this._state?.knobs?.[idx]?.value ?? 0.5;
      const onMove = (ev) => {
        const next = Math.max(0, Math.min(1, startV + (startY - ev.clientY) / 110));
        this._controller.setKnob(idx, next);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
  }

  _wirePad(el, row, col, idx) {
    el.addEventListener("pointerdown", (e) => {
      if (e.button === 2) return;
      e.preventDefault();
      if (e.shiftKey && this._state?.mode === LK_MODES.STEPS) {
        this._controller?.toggleLatchStep(idx);
        return;
      }
      this._controller?.pressPad(row, col);
      const onUp = () => {
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        this._controller?.releasePad(row, col);
      };
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
    el.addEventListener("contextmenu", (e) => {
      if (this._state?.mode !== LK_MODES.STEPS) return;
      e.preventDefault();
      this._controller?.toggleLatchStep(idx);
    });
  }

  _wireKey(el, semi) {
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const base = this._state?.baseMidi ?? 48;
      el.setAttribute("data-pressed", "");
      setTimeout(() => el.removeAttribute("data-pressed"), 140);
      this._controller?.pressKey(base + semi, 0.85);
    });
  }

  render(state) {
    this._ensureBuilt();
    if (!state) return;
    const key = JSON.stringify(state);
    if (key === this._lastKey) return;
    this._lastKey = key;
    this._state = state;

    this._badgeEl.toggleAttribute("data-on", !!state.connected);
    this._badgeEl.textContent = state.connected ? "Connected ●" : "Virtual";

    for (const b of this._modeBtns) {
      b.toggleAttribute("data-active", b.dataset.lkMode === state.mode);
    }
    this._recBtn.toggleAttribute("data-active", !!state.recordArmed);
    this._snapBtn.toggleAttribute("data-active", !!state.scaleSnap);
    this._octLbl.textContent = `${midiToNoteLabel(state.baseMidi)}–${midiToNoteLabel(state.baseMidi + 24)}`;

    if (state.mode === LK_MODES.JAM) {
      const from = state.windowOffset + 1;
      const to = state.windowOffset + state.windowSize;
      this._hintEl.textContent = `Jam pads · Launchpad window tracks ${from}–${to}`;
    } else if (state.mode === LK_MODES.STEPS) {
      const target = state.focusedTitle ?? "no instrument";
      this._hintEl.textContent = `Steps (${target}) · Tap toggle · Hold or right-click pad + key sets pitch`;
    } else {
      this._hintEl.textContent = `Global perform · ${state.focusedTitle ?? "Shared controls"}`;
    }

    state.knobs.forEach((k, i) => {
      const slot = this._knobEls[i];
      if (!slot) return;
      slot.dial.style.setProperty("--v", k.value.toFixed(3));
      slot.lbl.textContent = k.label;
      slot.val.textContent = k.display;
      slot.wrap.title = `${k.label}: ${k.display} (drag up/down)`;
    });

    state.pads.forEach((p, i) => {
      const slot = this._padEls[i];
      if (!slot) return;
      const el = slot.pad;
      if (p.color) el.style.setProperty("--lk-c", p.color);
      else el.style.removeProperty("--lk-c");
      el.toggleAttribute("data-empty", !!p.empty);
      el.toggleAttribute("data-active", !!p.active);
      el.toggleAttribute("data-focused", !!p.focused);
      el.toggleAttribute("data-muted", !!p.muted);
      el.toggleAttribute("data-playing", !!p.playing);
      el.toggleAttribute("data-held", !!p.held);
      el.toggleAttribute("data-latched", !!p.latched);
      el.toggleAttribute("data-in-window", !!p.inWindow);
      slot.plabel.textContent = p.label;
      slot.psub.textContent = p.sublabel;
      el.title = p.kind === "step" ? `Step ${p.label}${p.sublabel ? ` (${p.sublabel})` : ""} — tap toggle, hold/right-click + key sets pitch` : p.label;
    });

    this._playBtn.setAttribute("data-lit", state.playing ? "green" : "");
    this._recSideBtn.setAttribute("data-lit", state.recordArmed ? "red" : "");
    this._muteSideBtn.setAttribute("data-lit", state.focusedMuted ? "red" : "");
    this._modeSideBtn.setAttribute("data-lit", "cyan");

    for (const semi of WHITE_SEMITONES) {
      const k = this._keyEls.get(semi);
      if (k) k.textContent = semi % 12 === 0 ? midiToNoteLabel(state.baseMidi + semi) : "";
    }
  }
}

customElements.define("wam-launchkey-map", WebAudioLaunchkeyMap);
