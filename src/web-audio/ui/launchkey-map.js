/**
 * `<wam-launchkey-map>` — On-screen mirror of the Novation Launchkey Mini [MK3]
 * (midi/launchkey-controller.js), mounted below the LCXL and Launchpad maps.
 *
 * Shares the normalized MIDI panel anatomy from `ui/midi-head.js`:
 *   Row 1 (`.wam-midi-head`): Title + segmented mode tabs + `● Connected` / `Virtual` pill
 *   Row 2 (`.wam-midi-sub`):  Active mode/target info + `● Rec`, `Scale`, and `Oct −/+` chips
 *   Row 3 (`.wam-midi-frame`): 8 global knobs, 16 RGB pads, side buttons, and 25 mini-keys
 */
import { LK_KNOBS, LK_MODES, midiToNoteLabel, launchkeyController } from "../midi/launchkey-controller.js";
import { Events } from "../global/events.js";
import { injectLaunchkeyMapCSS } from "./launchkey-map-css.js";
import "./knob.js";
import { setMidiStatus } from "./midi-head.js";
import { icon, iconLabel, setIcon } from "./icons.js";
import { startRelativeDrag } from "./drag-control.js";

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

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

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

    // Row 1: Title (left) + Connection Status (right)
    const head = document.createElement("div");
    head.className = "wam-midi-head";

    const title = document.createElement("span");
    title.className = "wam-midi-head-title";
    title.textContent = "Launchkey Mini MK3";

    this._statusEl = document.createElement("span");
    this._statusEl.className = "wam-midi-status";

    head.append(title, this._statusEl);

    // Row 2: Mode Toggle Tabs first, then Global/Device State & Octave Chips
    const toolbar = document.createElement("div");
    toolbar.className = "wam-midi-toolbar";

    const modes = document.createElement("div");
    modes.className = "wam-midi-tabs";
    const modeEntries = [
      [LK_MODES.JAM, "Jam"],
      ...(LK_MODES.SLICES ? [[LK_MODES.SLICES, "Slices"]] : []),
      [LK_MODES.STEPS, "Steps"],
    ];
    this._modeBtns = modeEntries.map(([m, lbl]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wam-midi-tab";
      b.dataset.lkMode = m;
      b.textContent = lbl;
      b.addEventListener("click", () => this._controller?.setPadMode(m));
      modes.appendChild(b);
      return b;
    });

    const actions = document.createElement("span");
    actions.className = "wam-midi-actions";

    this._recBtn = document.createElement("button");
    this._recBtn.type = "button";
    this._recBtn.className = "wam-midi-chip";
    this._recBtn.dataset.tone = "rec";
    this._recBtn.setAttribute("data-rec", "");
    setIcon(this._recBtn, "circle", "Rec", { filled: true });
    this._recBtn.title = "Arm / disarm live MIDI step recording";
    this._recBtn.addEventListener("click", () => this._controller?.toggleRecordArm());

    this._snapBtn = document.createElement("button");
    this._snapBtn.type = "button";
    this._snapBtn.className = "wam-midi-chip";
    this._snapBtn.dataset.tone = "snap";
    this._snapBtn.setAttribute("data-snap", "");
    this._snapBtn.textContent = "Scale";
    this._snapBtn.title = "Snap incoming MIDI pitches to the song scale";
    this._snapBtn.addEventListener("click", () => this._controller?.toggleScaleSnap());

    const octWrap = document.createElement("span");
    octWrap.className = "wam-midi-group";
    const octDown = document.createElement("button");
    octDown.type = "button";
    octDown.className = "wam-midi-chip";
    octDown.textContent = "Oct −";
    octDown.title = "Shift mini-keyboard down one octave";
    octDown.addEventListener("click", () => this._controller?.shiftOctave(-1));
    this._octLbl = document.createElement("span");
    this._octLbl.className = "wam-midi-readout";
    const octUp = document.createElement("button");
    octUp.type = "button";
    octUp.className = "wam-midi-chip";
    octUp.textContent = "Oct +";
    octUp.title = "Shift mini-keyboard up one octave";
    octUp.addEventListener("click", () => this._controller?.shiftOctave(1));
    octWrap.append(octDown, this._octLbl, octUp);

    actions.append(this._recBtn, this._snapBtn, octWrap);
    toolbar.append(modes, actions);

    // Row 3: Mode/Focus Info Area
    const sub = document.createElement("div");
    sub.className = "wam-midi-sub";
    this._hintEl = document.createElement("span");
    this._hintEl.className = "wam-midi-info";
    sub.appendChild(this._hintEl);

    // Row 3: Hardware Chassis Frame
    const device = document.createElement("div");
    device.className = "wam-lk-device wam-midi-frame";
    const grid = document.createElement("div");
    grid.className = "wam-lk-grid wam-midi-8x-grid";

    // Row 1 inside chassis: 8 global knobs + side Track ◀/▶ + Mode
    this._knobEls = LK_KNOBS.map((k, idx) => {
      const wrap = document.createElement("div");
      wrap.className = "wam-midi-knob";
      wrap.dataset.lkKnob = String(idx);
      const dial = document.createElement("wam-knob");
      dial.setAttribute("size", "xs");
      dial.setAttribute("min", "0");
      dial.setAttribute("max", "1");
      dial.setAttribute("step", "0.001");
      dial.setAttribute("value", "0");
      dial.setAttribute("data-midi-mirror", "");
      const lbl = document.createElement("span");
      lbl.className = "wam-midi-klabel";
      lbl.textContent = k.label;
      const val = document.createElement("span");
      val.className = "wam-midi-kval";
      wrap.append(dial, lbl, val);
      this._wireKnobDrag(wrap, idx);
      grid.appendChild(wrap);
      return { wrap, dial, lbl, val };
    });

    const sideTop = document.createElement("div");
    sideTop.className = "wam-midi-side";
    const trackPair = document.createElement("div");
    trackPair.className = "wam-midi-pair";
    trackPair.append(
      this._mkSideBtn("trackPrev", icon("chevron-left"), "Previous instrument"),
      this._mkSideBtn("trackNext", icon("chevron-right"), "Next instrument"),
    );
    this._modeSideBtn = this._mkSideBtn("sceneLaunch", "Mode", "Cycle pad mode");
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
      sideRow.className = "wam-midi-side";
      if (row === 0) {
        this._playBtn = this._mkSideBtn("play", icon("play"), "Play / Stop");
        this._muteSideBtn = this._mkSideBtn("stopSoloMute", "Mute", "Mute / Unmute focused instrument");
        sideRow.append(this._playBtn, this._muteSideBtn);
      } else {
        this._recSideBtn = this._mkSideBtn("record", iconLabel("circle", "Rec", { filled: true }), "Arm / disarm MIDI recording");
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
    this.append(head, toolbar, sub, device);
  }

  _mkSideBtn(id, label, title) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "wam-lk-btn";
    b.dataset.lkBtn = id;
    b.innerHTML = label; // trusted constant markup (may contain an icon)
    b.title = title;
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this._controller?.pressButton(id);
    });
    return b;
  }

  _wireKnobDrag(el, idx) {
    el.addEventListener("pointerdown", (e) => {
      if (e.button > 0 || !this._controller?.setKnob) return;
      e.preventDefault();
      const startV = this._state?.knobs?.[idx]?.value ?? 0.5;
      startRelativeDrag(e, {
        startValue: startV,
        pixels: 110,
        axis: "y",
        onValue: (v) => this._controller.setKnob(idx, v),
      });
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
      const midi = base + semi;
      el.setAttribute("data-pressed", "");
      this._controller?.pressKey(midi, 0.85);
      const onUp = () => {
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        el.removeAttribute("data-pressed");
        this._controller?.releaseKey?.(midi);
      };
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
  }

  render(state) {
    this._ensureBuilt();
    if (!state) return;
    const key = JSON.stringify(state);
    if (key === this._lastKey) return;
    this._lastKey = key;
    this._state = state;

    setMidiStatus(this._statusEl, !!state.connected);

    for (const b of this._modeBtns) {
      if (b.dataset.lkMode === LK_MODES.SLICES) {
        b.hidden = !(state.focusedSliceCount > 0 || state.mode === LK_MODES.SLICES);
      }
      b.toggleAttribute("data-active", b.dataset.lkMode === state.mode);
    }
    this._recBtn.toggleAttribute("data-active", !!state.recordArmed);
    this._snapBtn.toggleAttribute("data-active", !!state.scaleSnap);
    this._octLbl.textContent = `${midiToNoteLabel(state.baseMidi)}–${midiToNoteLabel(state.baseMidi + 24)}`;

    const target = esc(state.focusedTitle ?? "no instrument");
    if (state.mode === LK_MODES.JAM) {
      if (!state.trackCount) {
        this._hintEl.textContent = "Jam · Add an instrument to jam";
      } else {
        const from = state.windowOffset + 1;
        const to = Math.min(state.trackCount, state.windowOffset + 16);
        const total = state.trackCount > 16 ? ` of ${state.trackCount}` : "";
        this._hintEl.innerHTML = `Jam · Tracks <b>${from}–${to}</b>${total} · Tap focuses + jams`;
      }
    } else if (state.mode === LK_MODES.SLICES) {
      this._hintEl.innerHTML = `Slices · <b>${target}</b> · Tap pads or keys to chop${state.recordArmed ? " (Rec armed)" : ""}`;
    } else {
      this._hintEl.innerHTML = `Steps · <b>${target}</b> · Tap = toggle · Hold/right-click + key = pitch`;
    }

    state.knobs.forEach((k, i) => {
      const slot = this._knobEls[i];
      if (!slot) return;
      slot.dial.value = k.value;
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
