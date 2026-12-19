/**
 * <wam-piano-keys> — 25-key (2-octave) touch keyboard that plays the focused
 * instrument through the Launchkey controller (midi/launchkey-controller.js),
 * so it follows scale snap, octave shift, Steps-mode pitch entry and record arm
 * exactly like the hardware keys. Works with no MIDI device connected.
 *
 * Used for the key row inside <wam-launchkey-map> and on its own in the
 * playground's Keys dock sheet. The `toolbar` attribute adds a header with the
 * target track and Oct −/+ (the Launchkey's own side buttons cover that in the map).
 *
 * Multi-touch: each finger holds its own key (released by pointerId), so chords work.
 *
 * Usage: el.controller = launchkeyController;
 */
import { launchkeyController, midiToNoteLabel } from "../midi/launchkey-controller.js";
import { Events } from "../global/events.js";
import { injectOnce } from "./track-surface.js";
import { injectThemeCSS } from "./theme-css.js";

export const WHITE_SEMITONES = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24];
/** [semitone, white-key boundary index it sits on] */
export const BLACK_KEYS = [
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

export const PIANO_KEYS_CSS = /* css */ `
  wam-piano-keys { display: block; }
  .wam-pk-bar { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; font-size: .72rem;
    color: var(--wam-text-secondary, #bcbce0); }
  .wam-pk-bar[hidden] { display: none; }
  .wam-pk-target { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .wam-pk-target::before { content: ""; flex: none; width: 8px; height: 8px; border-radius: 2px; background: var(--c, #555); }
  .wam-pk-oct { display: inline-flex; align-items: center; gap: 4px; }
  .wam-pk-oct button { font: inherit; min-width: 28px; height: 26px; padding: 0 8px; margin: 0; cursor: pointer;
    border-radius: var(--wam-radius-ctrl, 4px); border: 1px solid var(--wam-border-ctrl, #30304d);
    background: var(--wam-bg-elevated, #171726); color: inherit; touch-action: manipulation; }
  .wam-pk-oct button:disabled { opacity: .35; cursor: default; }
  .wam-lk-keys { position: relative; height: 48px; margin-top: 2px; border-radius: var(--wam-radius-ctrl, 4px); overflow: hidden;
    user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
  .wam-lk-whites { display: grid; grid-template-columns: repeat(15, minmax(0, 1fr)); gap: 2px; height: 100%; }
  .wam-lk-wkey {
    all: unset; box-sizing: border-box; cursor: pointer; touch-action: none;
    height: 100%; background: #d6d9e6; color: #222; border-radius: 0 0 var(--wam-radius-ctrl, 3px) var(--wam-radius-ctrl, 3px);
    display: flex; align-items: flex-end; justify-content: center; padding-bottom: 2px;
    font-size: 0.5rem; font-weight: 600;
  }
  .wam-lk-wkey[data-c] { background: #eef1fa; }
  .wam-lk-wkey[data-pressed] { background: #38bdf8; color: #111; }
  .wam-lk-bkey {
    all: unset; box-sizing: border-box; cursor: pointer; touch-action: none;
    position: absolute; top: 0; height: 60%; width: 4.5%; transform: translateX(-50%);
    background: #14151e; border: 1px solid #2d3042; border-radius: 0 0 var(--wam-radius-ctrl, 3px) var(--wam-radius-ctrl, 3px); z-index: 2;
  }
  .wam-lk-bkey[data-pressed] { background: #38bdf8; border-color: #fff; }
  @media (max-width: 640px) { .wam-lk-keys { height: 54px; } }
  /* Standalone (dock sheet): big playable keys. */
  wam-piano-keys[toolbar] .wam-lk-keys { height: clamp(120px, 28vh, 200px); }
  wam-piano-keys[toolbar] .wam-lk-bkey { width: 5%; }
  wam-piano-keys[toolbar] .wam-lk-wkey { font-size: .7rem; padding-bottom: 6px; }
`;

export class WamPianoKeys extends HTMLElement {
  constructor() {
    super();
    this._controller = launchkeyController;
    this._keyEls = new Map();
    this._held = new Map(); // pointerId → { midi, el }
    this._onState = (e) => this.render(e.detail);
    this._onUp = (e) => this._release(e.pointerId);
  }

  set controller(c) {
    this._controller = c ?? launchkeyController;
    if (this.isConnected) this.render();
  }

  get controller() {
    return this._controller;
  }

  connectedCallback() {
    injectThemeCSS();
    injectOnce("wam-piano-keys-css", PIANO_KEYS_CSS);
    if (!this._built) this._build();
    document.addEventListener(Events.LAUNCHKEY_STATE, this._onState);
    window.addEventListener("pointerup", this._onUp);
    window.addEventListener("pointercancel", this._onUp);
    this.render();
  }

  disconnectedCallback() {
    document.removeEventListener(Events.LAUNCHKEY_STATE, this._onState);
    window.removeEventListener("pointerup", this._onUp);
    window.removeEventListener("pointercancel", this._onUp);
    for (const id of [...this._held.keys()]) this._release(id);
  }

  _build() {
    this._built = true;
    const bar = document.createElement("div");
    bar.className = "wam-pk-bar";
    bar.innerHTML = `<span class="wam-pk-target"></span>
      <span class="wam-pk-oct">
        <button type="button" data-oct="-1" title="Octave down">Oct −</button>
        <span class="wam-pk-range"></span>
        <button type="button" data-oct="1" title="Octave up">Oct +</button>
      </span>`;
    bar.addEventListener("click", (e) => {
      const b = e.target.closest("[data-oct]");
      if (b) this._controller?.shiftOctave?.(Number(b.dataset.oct));
    });
    this._bar = bar;
    this._target = bar.querySelector(".wam-pk-target");
    this._range = bar.querySelector(".wam-pk-range");
    this._octDown = bar.querySelector('[data-oct="-1"]');
    this._octUp = bar.querySelector('[data-oct="1"]');

    const keys = document.createElement("div");
    keys.className = "wam-lk-keys";
    const whites = document.createElement("div");
    whites.className = "wam-lk-whites";
    for (const semi of WHITE_SEMITONES) {
      const k = document.createElement("button");
      k.type = "button";
      k.className = "wam-lk-wkey";
      k.dataset.lkKey = String(semi);
      if (semi % 12 === 0) k.setAttribute("data-c", "");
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
      keys.appendChild(k);
      this._keyEls.set(semi, k);
    }
    keys.addEventListener("pointerdown", (e) => this._press(e));
    keys.addEventListener("contextmenu", (e) => e.preventDefault());
    this.append(bar, keys);
  }

  _press(e) {
    const el = e.target.closest("[data-lk-key]");
    if (!el || e.button > 0) return;
    e.preventDefault();
    this._release(e.pointerId); // a finger only ever holds one key
    const base = this._controller?.baseMidi ?? 48;
    const midi = base + Number(el.dataset.lkKey);
    el.setAttribute("data-pressed", "");
    this._held.set(e.pointerId, { midi, el });
    this._controller?.pressKey(midi, 0.85);
  }

  _release(pointerId) {
    const h = this._held.get(pointerId);
    if (!h) return;
    this._held.delete(pointerId);
    if (![...this._held.values()].some((o) => o.el === h.el)) h.el.removeAttribute("data-pressed");
    this._controller?.releaseKey?.(h.midi);
  }

  render(state = this._controller?.state) {
    if (!this._built || !state) return;
    const base = state.baseMidi ?? 48;
    for (const semi of WHITE_SEMITONES) {
      const k = this._keyEls.get(semi);
      if (k) k.textContent = semi % 12 === 0 ? midiToNoteLabel(base + semi) : "";
    }
    const showBar = this.hasAttribute("toolbar");
    this._bar.hidden = !showBar;
    if (!showBar) return;
    this._target.textContent = state.focusedTitle ? `Playing: ${state.focusedTitle}` : "Pick a track to play";
    this._target.style.setProperty("--c", state.focusedColor ?? "#555");
    this._range.textContent = `${midiToNoteLabel(base)}–${midiToNoteLabel(base + 24)}`;
    const off = state.octaveOffset ?? 0;
    this._octDown.disabled = off <= -2;
    this._octUp.disabled = off >= 2;
  }
}

if (!customElements.get("wam-piano-keys")) customElements.define("wam-piano-keys", WamPianoKeys);
