/**
 * <wam-jam-pads> — tap pads that play each track (the Launchpad Jam view).
 *
 * Two layouts (`mode` attribute / property):
 *   - "all"   one pad per track; a slicer gets a 2×2 of sub-pads (mirrors the Launchpad Jam grid)
 *   - "drums" big finger-drum pads for drum tracks only (kick/snare/hat/perc roles); a slicer's
 *             slots become full-size pads of their own
 *
 * `tabs` attribute shows an All | Drums switch. `window` dims pads outside the
 * Launchpad window when hardware is connected (used inside <wam-sequencer-overview>).
 * Pads fire on pointerdown and handle multi-touch, so two thumbs can play at once.
 *
 * Usage: el.driver = launchpadSequencer;
 */
import { focusCtrl, silencedOf, injectOnce, blockContextMenu, isDrumTrack } from "./track-surface.js";
import { injectThemeCSS } from "./theme-css.js";
import { MIDI_HEAD_CSS } from "./midi-head.js";

export const JAM_MODES = { ALL: "all", DRUMS: "drums" };

export const JAM_PADS_CSS = /* css */ `
  wam-jam-pads { display: block; font-size: 0.68rem; line-height: 1.2; color: var(--wam-text-primary, #c8c8e0); }
  .wam-jp-tabs { display: flex; gap: 4px; margin-bottom: 6px; }
  .wam-jp-tabs[hidden] { display: none; }
  .wam-jp-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; }
  .wam-so-empty { opacity: .6; padding: 2px 4px; }
  .wam-so-pad { aspect-ratio: 1.6; border-radius: var(--wam-radius-ctrl, 4px); cursor: pointer; display: flex; align-items: flex-end;
    padding: 3px 5px; box-sizing: border-box; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
    color: #fff; font-size: .62rem; border: 1px solid color-mix(in srgb, var(--c) 60%, #333344);
    background: color-mix(in srgb, var(--c) 28%, #1d1d27); transition: background 60ms, border-color 60ms;
    user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: manipulation; }
  .wam-so-pad:hover { border-color: #778; }
  .wam-so-pad[data-flash] { background: var(--c); color: #111; transition: none; }
  .wam-so-pad[data-focused] { border-color: #fff; }
  .wam-so-pad[data-silenced] { opacity: .35; }
  .wam-so-pad[data-off-page] { filter: saturate(.5); opacity: .55; }
  .wam-so-pad[data-off-page][data-silenced] { opacity: .2; }
  .wam-so-pad-quad { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: auto 1fr 1fr; gap: 2px;
    padding: 3px; align-items: stretch; }
  .wam-so-pad-title { grid-column: 1 / -1; font-size: .56rem; line-height: 1.1; overflow: hidden;
    white-space: nowrap; text-overflow: ellipsis; opacity: .9; }
  .wam-so-subpad { border-radius: var(--wam-radius-ctrl, 2px); display: flex; align-items: center; justify-content: center;
    font-size: .56rem; font-family: monospace; color: #e2e8f0;
    background: color-mix(in srgb, var(--c) 18%, #14141d); border: 1px solid color-mix(in srgb, var(--c) 45%, #2a2a3a);
    transition: background 60ms, color 60ms; }
  .wam-so-subpad:hover { border-color: #fff; }
  .wam-so-subpad[data-flash] { background: var(--c); color: #111; font-weight: 700; transition: none; }
  /* Drums: square finger-drum pads. */
  wam-jam-pads[mode="drums"] .wam-so-pad { aspect-ratio: 1; font-size: .75rem; padding: 6px; }
  @media (pointer: coarse) {
    .wam-jp-grid { gap: 6px; }
    .wam-so-pad { aspect-ratio: 1.2; font-size: .72rem; }
  }
`;

export class WamJamPads extends HTMLElement {
  static get observedAttributes() {
    return ["mode", "tabs"];
  }

  constructor() {
    super();
    this._driver = null;
    this._unsub = null;
    this._pads = [];
    this._key = null;
  }

  set driver(d) {
    if (d === this._driver) return;
    this._unsub?.();
    this._unsub = null;
    this._driver = d;
    if (this.isConnected) this._subscribe();
  }

  get driver() {
    return this._driver;
  }

  get mode() {
    return this.getAttribute("mode") === JAM_MODES.DRUMS ? JAM_MODES.DRUMS : JAM_MODES.ALL;
  }

  set mode(m) {
    this.setAttribute("mode", m === JAM_MODES.DRUMS ? JAM_MODES.DRUMS : JAM_MODES.ALL);
  }

  attributeChangedCallback() {
    this._key = null;
    if (this._built) this.render();
  }

  connectedCallback() {
    injectThemeCSS();
    injectOnce("wam-midi-head-css", MIDI_HEAD_CSS); // tab styling when used outside the MIDI panel
    injectOnce("wam-jam-pads-css", JAM_PADS_CSS);
    if (!this._built) this._build();
    this._subscribe();
  }

  disconnectedCallback() {
    this._unsub?.();
    this._unsub = null;
  }

  _subscribe() {
    this._unsub?.();
    this._unsub = this._driver?.subscribe(() => this.render()) ?? null;
    this.render();
  }

  _build() {
    this._built = true;
    this.innerHTML = `
      <div class="wam-jp-tabs wam-midi-tabs" hidden>
        <button type="button" class="wam-midi-tab" data-jam-mode="${JAM_MODES.ALL}" title="One pad per track">All</button>
        <button type="button" class="wam-midi-tab" data-jam-mode="${JAM_MODES.DRUMS}" title="Big pads for drum tracks only">Drums</button>
      </div>
      <div class="wam-jp-grid"></div>`;
    this._tabsEl = this.querySelector(".wam-jp-tabs");
    this._grid = this.querySelector(".wam-jp-grid");
    // pointerdown, not click: fires on touch contact so pads feel instant; each finger is its own event.
    this.addEventListener("pointerdown", (e) => this._handlePress(e));
    blockContextMenu(this, ".wam-so-pad");
  }

  _handlePress(e) {
    if (e.button > 0) return;
    const tab = e.target.closest("[data-jam-mode]");
    if (tab) {
      this.mode = tab.dataset.jamMode;
      return;
    }
    const d = this._driver;
    if (!d) return;
    const sub = e.target.closest("[data-sub]");
    const padEl = e.target.closest(".wam-so-pad");
    const p = padEl ? this._pads[Number(padEl.dataset.index)] : null;
    if (!p) return;
    const subIdx = sub ? Number(sub.dataset.sub) : p.slot;
    if (subIdx != null) {
      if (p.seqIdx >= 0) return d.jam(p.seqIdx, subIdx);
      if (typeof p.ctrl.jamSlot === "function") return p.ctrl.jamSlot(subIdx);
      return focusCtrl(p.ctrl);
    }
    if (p.seqIdx >= 0) return d.jam(p.seqIdx);
    if (p.ctrl.jam) return p.ctrl.jam();
    return focusCtrl(p.ctrl);
  }

  /** Pad specs for the current mode: { ctrl, seqIdx, slot (sub-index or null), quad }. */
  _specs(list, seqList) {
    const multi = (c) => (c.jamSlotCount ?? 1) > 1 && typeof c.jamSlot === "function";
    if (this.mode === JAM_MODES.ALL) {
      return list.map((ctrl) => ({ ctrl, seqIdx: seqList.indexOf(ctrl), slot: null, quad: multi(ctrl) }));
    }
    const specs = [];
    for (const ctrl of list) {
      if (!isDrumTrack(ctrl)) continue;
      const seqIdx = seqList.indexOf(ctrl);
      if (multi(ctrl)) for (let s = 0; s < ctrl.jamSlotCount; s++) specs.push({ ctrl, seqIdx, slot: s, quad: false });
      else specs.push({ ctrl, seqIdx, slot: null, quad: false });
    }
    return specs;
  }

  _rebuild(specs) {
    this._grid.innerHTML = "";
    this._pads = [];
    if (!specs.length) {
      this._grid.innerHTML =
        this.mode === JAM_MODES.DRUMS
          ? `<div class="wam-so-empty" style="grid-column:1/-1">No drum tracks yet: add a Kick, Snare, Hi-Hat or Slicer.</div>`
          : `<div class="wam-so-empty" style="grid-column:1/-1">Add an instrument to jam on it here.</div>`;
      return;
    }
    this._pads = specs.map((spec, index) => {
      const { ctrl, seqIdx, slot, quad } = spec;
      const title = ctrl.trackTitle ?? `Slot ${index + 1}`;
      const pad = document.createElement("div");
      pad.className = "wam-so-pad";
      pad.dataset.index = index;
      pad.style.setProperty("--c", ctrl.color ?? "#0f0");
      const p = { ...spec, pad };
      if (quad) {
        pad.classList.add("wam-so-pad-quad");
        const t = document.createElement("span");
        t.className = "wam-so-pad-title";
        t.textContent = title;
        pad.appendChild(t);
        p.subpads = Array.from({ length: 4 }, (_, s) => {
          const sp = document.createElement("span");
          sp.className = "wam-so-subpad";
          sp.dataset.sub = String(s);
          sp.title = `Jam ${title} · ${s + 1}`;
          pad.appendChild(sp);
          return sp;
        });
      } else {
        pad.textContent = slot != null ? `${title} · ${ctrl.jamSlotLabels?.[slot] ?? slot + 1}` : title;
        pad.title = seqIdx >= 0 || ctrl.jam || slot != null ? `Jam ${pad.textContent}` : `Jump to ${pad.textContent}`;
      }
      this._grid.appendChild(pad);
      return p;
    });
  }

  render() {
    if (!this._built || !this.isConnected || this.hidden) return;
    const d = this._driver;
    const seqList = d?.instruments ?? [];
    const list = d?.allInstruments ?? seqList;
    this._tabsEl.hidden = !this.hasAttribute("tabs");
    for (const t of this._tabsEl.querySelectorAll("[data-jam-mode]")) {
      const on = t.dataset.jamMode === this.mode;
      t.toggleAttribute("data-active", on);
      t.toggleAttribute("data-on", on);
    }
    const specs = this._specs(list, seqList);
    const key = this.mode + "|" + specs.map((s) => `${list.indexOf(s.ctrl)}:${s.slot}:${s.quad}`).join(",");
    if (key !== this._key || specs.some((s, i) => s.ctrl !== this._pads[i]?.ctrl)) {
      this._key = key;
      this._rebuild(specs);
    }
    const { offset = 0, size = 4, connected = false } = d?.state ?? {};
    const showWin = this.hasAttribute("window");
    const last = Math.min(seqList.length, offset + size) - 1;
    const anySoloed = list.some((c) => c.soloed);
    for (const p of this._pads) {
      const inWin = p.seqIdx >= 0 && p.seqIdx >= offset && p.seqIdx <= last;
      const labels = p.ctrl.jamSlotLabels ?? ["1", "2", "3", "4"];
      p.pad.toggleAttribute("data-flash", p.subpads ? false : !!d?.isFlashing?.(p.ctrl, p.slot));
      p.pad.toggleAttribute("data-focused", !!p.ctrl.focused);
      p.pad.toggleAttribute("data-silenced", silencedOf(d, p.ctrl, anySoloed));
      p.pad.toggleAttribute("data-off-page", showWin && !inWin && !!connected);
      p.subpads?.forEach((sp, s) => {
        sp.textContent = labels[s] ?? String(s + 1);
        sp.toggleAttribute("data-flash", !!d?.isFlashing?.(p.ctrl, s));
      });
    }
  }
}

if (!customElements.get("wam-jam-pads")) customElements.define("wam-jam-pads", WamJamPads);
