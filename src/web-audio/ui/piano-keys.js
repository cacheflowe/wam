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
 * Range: 2 octaves (25 keys) by default, matching the Launchkey. With `toolbar`
 * (standalone), it fits as many octaves as the width allows (2–5, ~34px per white
 * key) and widens around the Launchkey's range so the octave buttons still apply.
 *
 * Usage: el.controller = launchkeyController;
 */
import { launchkeyController, midiToNoteLabel } from "../midi/launchkey-controller.js";
import { Events } from "../global/events.js";
import { injectOnce } from "./track-surface.js";
import { injectThemeCSS } from "./theme-css.js";

const OCT_WHITES = [0, 2, 4, 5, 7, 9, 11];
const OCT_BLACKS = [
  [1, 1],
  [3, 2],
  [6, 4],
  [8, 5],
  [10, 6],
];
const MIN_OCTAVES = 2;
const MAX_OCTAVES = 5;
const WHITE_KEY_PX = 34;

/** White semitones and [semitone, white boundary] black keys for `octaves` octaves plus the top C. */
export function keyLayout(octaves = 2) {
  const whites = [];
  const blacks = [];
  for (let o = 0; o < octaves; o++) {
    for (const w of OCT_WHITES) whites.push(o * 12 + w);
    for (const [b, at] of OCT_BLACKS) blacks.push([o * 12 + b, o * 7 + at]);
  }
  whites.push(octaves * 12);
  return { whites, blacks };
}

export const WHITE_SEMITONES = keyLayout(2).whites;
/** [semitone, white-key boundary index it sits on] */
export const BLACK_KEYS = keyLayout(2).blacks;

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
  .wam-lk-whites { display: grid; grid-template-columns: repeat(var(--whites, 15), minmax(0, 1fr)); gap: 2px; height: 100%; }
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
    position: absolute; top: 0; height: 60%; width: calc(var(--wk, 6.667%) * 0.68); transform: translateX(-50%);
    background: #14151e; border: 1px solid #2d3042; border-radius: 0 0 var(--wam-radius-ctrl, 3px) var(--wam-radius-ctrl, 3px); z-index: 2;
  }
  .wam-lk-bkey[data-pressed] { background: #38bdf8; border-color: #fff; }
  @media (max-width: 640px) { .wam-lk-keys { height: 54px; } }
  /* Standalone (dock sheet): big playable keys. */
  wam-piano-keys[toolbar] .wam-lk-keys { height: clamp(120px, 28vh, 200px); }
  wam-piano-keys[toolbar] .wam-lk-bkey { width: calc(var(--wk) * 0.62); }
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
    this._octaves = MIN_OCTAVES;
    this._ro = null;
  }

  /** Octaves that fit: 2 unless standalone (`toolbar`), then by width. */
  _fitOctaves() {
    if (!this.hasAttribute("toolbar")) return MIN_OCTAVES;
    const w = this.clientWidth || 0;
    const fit = Math.floor((w / WHITE_KEY_PX - 1) / 7);
    return Math.max(MIN_OCTAVES, Math.min(MAX_OCTAVES, fit));
  }

  /** Lowest MIDI note shown: extra octaves are added around the Launchkey's 2-octave window. */
  _lowMidi(base = this._controller?.baseMidi ?? 48) {
    const below = Math.floor((this._octaves - MIN_OCTAVES) / 2);
    return Math.max(0, base - 12 * below);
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
    if (typeof ResizeObserver === "function" && !this._ro) {
      this._ro = new ResizeObserver(() => this._refit());
      this._ro.observe(this);
    }
    this._refit();
    this.render();
  }

  _refit() {
    const oct = this._fitOctaves();
    if (oct === this._octaves && this._keysBuilt) return;
    this._octaves = oct;
    this._buildKeys();
    this.render();
  }

  disconnectedCallback() {
    document.removeEventListener(Events.LAUNCHKEY_STATE, this._onState);
    window.removeEventListener("pointerup", this._onUp);
    window.removeEventListener("pointercancel", this._onUp);
    this._ro?.disconnect();
    this._ro = null;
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
    keys.dataset.uiSound = "off"; // keys play the instrument; no UI click on top
    this._keysEl = keys;
    keys.addEventListener("pointerdown", (e) => this._press(e));
    keys.addEventListener("contextmenu", (e) => e.preventDefault());
    this.append(bar, keys);
  }

  _buildKeys() {
    this._keysBuilt = true;
    for (const id of [...this._held.keys()]) this._release(id);
    const keys = this._keysEl;
    keys.replaceChildren();
    this._keyEls.clear();
    const { whites: whiteSemis, blacks } = keyLayout(this._octaves);
    keys.style.setProperty("--whites", String(whiteSemis.length));
    keys.style.setProperty("--wk", `${100 / whiteSemis.length}%`);
    const whites = document.createElement("div");
    whites.className = "wam-lk-whites";
    for (const semi of whiteSemis) {
      const k = document.createElement("button");
      k.type = "button";
      k.className = "wam-lk-wkey";
      k.dataset.lkKey = String(semi);
      if (semi % 12 === 0) k.setAttribute("data-c", "");
      whites.appendChild(k);
      this._keyEls.set(semi, k);
    }
    keys.appendChild(whites);
    for (const [semi, wBoundary] of blacks) {
      const k = document.createElement("button");
      k.type = "button";
      k.className = "wam-lk-bkey";
      k.dataset.lkKey = String(semi);
      k.style.left = `${(wBoundary / whiteSemis.length) * 100}%`;
      keys.appendChild(k);
      this._keyEls.set(semi, k);
    }
  }

  get octaves() {
    return this._octaves;
  }

  _press(e) {
    const el = e.target.closest("[data-lk-key]");
    if (!el || e.button > 0) return;
    e.preventDefault();
    this._release(e.pointerId); // a finger only ever holds one key
    const midi = this._lowMidi() + Number(el.dataset.lkKey);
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
    const low = this._lowMidi(state.baseMidi ?? 48);
    for (const [semi, k] of this._keyEls) {
      if (k.classList.contains("wam-lk-wkey")) k.textContent = semi % 12 === 0 ? midiToNoteLabel(low + semi) : "";
    }
    const showBar = this.hasAttribute("toolbar");
    this._bar.hidden = !showBar;
    if (!showBar) return;
    this._target.textContent = state.focusedTitle ? `Playing: ${state.focusedTitle}` : "Pick a track to play";
    this._target.style.setProperty("--c", state.focusedColor ?? "#555");
    this._range.textContent = `${midiToNoteLabel(low)}–${midiToNoteLabel(low + 12 * this._octaves)}`;
    const off = state.octaveOffset ?? 0;
    this._octDown.disabled = off <= -2;
    this._octUp.disabled = off >= 2;
  }
}

if (!customElements.get("wam-piano-keys")) customElements.define("wam-piano-keys", WamPianoKeys);
