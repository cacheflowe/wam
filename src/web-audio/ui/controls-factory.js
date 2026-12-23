// Register the sibling control elements as a side effect so a bare
// `import "./controls-factory.js"` still pulls in the full basic-control family.
import "./level-meter.js";
import { gainFaderState } from "../global/channel.js";
import "./knob.js";
import "./slider.js";
import { setIcon } from "./icons.js";
import "./value-hud.js"; // live-value popup + undo (replaces the old <wam-param-display>)
import { recordAction } from "../global/undo-recorder.js";
export { injectControlsCSS } from "./controls-css.js";
export { WAM_THEMES, applyTheme, getTheme, initTheme, injectThemeCSS } from "./theme-css.js";
export {
  UI_SOUNDS_STORAGE_KEY,
  UI_SOUND_PRESETS,
  getUiSoundsEnabled,
  setUiSoundsEnabled,
  setUiSoundContext,
  isUiSoundsSuppressedByTransport,
  setUiSoundsTransportPlaying,
  playUiSound,
} from "./ui-sounds.js";

// Set to false to start all channel strips expanded by default.
export const CHANNEL_STRIP_COLLAPSED_DEFAULT = true;

/**
 * Create a labeled control wrapper for use inside `.wam-section-controls`.
 * Append the returned element to a section controls row; add your input as a child.
 *
 * @param {string}  labelText
 * @param {object}  [opts]
 * @param {boolean} [opts.wide=false]  Use min-width: 220px instead of 110px
 * @returns {HTMLElement}
 */
export function createCtrl(labelText, { wide = false, tooltip = null } = {}) {
  const el = document.createElement("div");
  el.className = wide ? "wam-ctrl wam-ctrl-wide" : "wam-ctrl";
  const lbl = document.createElement("label");
  lbl.textContent = labelText;
  if (tooltip) lbl.setAttribute("data-tooltip", tooltip);
  el.appendChild(lbl);
  return el;
}

/**
 * Create a labeled section group for use inside `.wam-controls`.
 * Append the returned `el` to the controls container; add children to `controls`.
 *
 * @param {string} label  Section heading text
 * @returns {{ el: HTMLElement, controls: HTMLElement }}
 */
export function createSection(label) {
  const el = document.createElement("div");
  el.className = "wam-section";
  const lbl = document.createElement("div");
  lbl.className = "wam-title";
  lbl.textContent = label;
  el.appendChild(lbl);
  const controls = document.createElement("div");
  controls.className = "wam-section-controls";
  el.appendChild(controls);
  return { el, controls };
}

/**
 * Wrap two or more labeled controls (typically enum selects) in a vertical stack.
 * Place the returned element in a `.wam-section-controls` row next to a knob
 * to save horizontal room.
 *
 * @param {...HTMLElement} controls
 * @returns {HTMLElement} the `.wam-enum-stack` wrapper
 */
export function enumStack(...controls) {
  const wrap = document.createElement("div");
  wrap.className = "wam-enum-stack";
  for (const c of controls) wrap.appendChild(c);
  return wrap;
}

/**
 * Create a channel strip row for an instrument controls panel.
 * Includes instrument name (collapse toggle), level meter, vol slider, pan slider, mute button.
 * Applies CHANNEL_STRIP_COLLAPSED_DEFAULT to parentEl immediately.
 *
 * @param {HTMLElement} parentEl
 * @param {object} opts
 * @param {string}   opts.title
 * @param {object}   [opts.channel]    Fader state { volume, muted, soloSuppressed } — a Channel (global/channel.js)
 * @param {function} [opts.getOutGain] Legacy: a getter for a single gain node (wrapped in gainFaderState)
 * @param {number}   [opts.initialVol=1]
 * @param {number}   [opts.initialPan=0]
 * @param {boolean}  [opts.pan=true]        Set false to omit the pan slider (e.g. master bus)
 * @param {boolean}  [opts.showMeter=false]  Set true to mount a VU level meter beside the waveform (e.g. master transport)
 * @returns {{ volSlider, panSlider, meter, isMuted, setMuted }}
 */
export function createChannelStrip(
  parentEl,
  {
    title,
    channel = null,
    getOutGain,
    initialVol = 1,
    initialPan = 0,
    pan = true,
    noCollapse = false,
    showMuteSolo = true,
    showMeter = false,
    onRemove = null,
    onRename = null,
    onMove = null,
    onCopyJson = null,
  },
) {
  // Volume / mute / solo live in the fader state (derived gain — see global/channel.js); the strip is just its UI.
  const fader = channel ?? gainFaderState(getOutGain, initialVol);
  if (!noCollapse && CHANNEL_STRIP_COLLAPSED_DEFAULT) parentEl.setAttribute("data-collapsed", "");

  const strip = document.createElement("div");
  strip.className = "wam-channel-strip";
  if (!noCollapse) {
    strip.setAttribute("data-instrument-strip", "");
    // Collapse/expand is driven only by the name group (below), not the strip background,
    // so stray clicks on the dense button row can't toggle the strip.
  }

  // Group 1: Name (+ optional custom trackName badge, inline rename, and collapse chevron)
  let currentCustomName = "";
  const nameGroup = document.createElement("div");
  nameGroup.className = "wam-strip-name-group";
  let dragHandle = null;
  if (typeof onMove === "function") {
    dragHandle = document.createElement("span");
    dragHandle.className = "wam-strip-drag-handle";
    setIcon(dragHandle, "grip-vertical");
    dragHandle.title = "Drag to reorder track";
    dragHandle.setAttribute("aria-hidden", "true");
    dragHandle.addEventListener("click", (e) => e.stopPropagation());
    nameGroup.appendChild(dragHandle);
  }
  const nameEl = document.createElement("span");
  nameEl.className = "wam-strip-name";
  nameEl.textContent = title;
  nameGroup.appendChild(nameEl);

  let typeBadge = null;
  let renameBtn = null;
  let removeBtn = null;
  const paintTrackName = () => {
    nameEl.textContent = currentCustomName || title;
    if (typeBadge) {
      typeBadge.textContent = title;
      typeBadge.hidden = !currentCustomName;
    }
    if (removeBtn) {
      const label = currentCustomName ? `${currentCustomName} (${title})` : title;
      removeBtn.setAttribute("data-tooltip", `Remove ${label}`);
      removeBtn.setAttribute("aria-label", `Remove ${label}`);
    }
  };
  const setTrackName = (raw) => {
    currentCustomName = String(raw ?? "").trim().slice(0, 40);
    paintTrackName();
    return currentCustomName;
  };

  if (!noCollapse) {
    typeBadge = document.createElement("span");
    typeBadge.className = "wam-strip-type";
    typeBadge.hidden = true;
    nameGroup.appendChild(typeBadge);

    renameBtn = document.createElement("button");
    renameBtn.type = "button";
    renameBtn.className = "wam-strip-rename-btn";
    setIcon(renameBtn, "pencil");
    renameBtn.title = "Rename track (leave blank for default instrument name)";
    renameBtn.setAttribute("aria-label", "Rename track");
    const openRename = (e) => {
      e.stopPropagation();
      if (nameGroup.querySelector(".wam-strip-name-input")) return;
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "wam-strip-name-input";
      inp.maxLength = 40;
      inp.placeholder = title;
      inp.value = currentCustomName;
      nameEl.hidden = true;
      typeBadge.hidden = true;
      renameBtn.hidden = true;
      nameGroup.insertBefore(inp, nameEl);
      inp.focus();
      inp.select();

      let closed = false;
      const finish = (commit) => {
        if (closed) return;
        closed = true;
        const val = inp.value;
        inp.remove();
        nameEl.hidden = false;
        renameBtn.hidden = false;
        if (commit) {
          const clean = setTrackName(val);
          onRename?.(clean);
        } else {
          paintTrackName();
        }
      };
      inp.addEventListener("click", (ev) => ev.stopPropagation());
      inp.addEventListener("keydown", (ev) => {
        ev.stopPropagation();
        if (ev.key === "Enter") {
          ev.preventDefault();
          finish(true);
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          finish(false);
        }
      });
      inp.addEventListener("blur", () => finish(true));
    };
    renameBtn.addEventListener("click", openRename);
    nameGroup.appendChild(renameBtn);

    const chevron = document.createElement("span");
    chevron.className = "wam-strip-chevron";
    setIcon(chevron, "chevron-down");
    nameGroup.appendChild(chevron);
    nameGroup.style.cssText += "cursor:pointer;user-select:none;";
    nameGroup.title = "Open / close this track (shows its Ctrl, FX, Seq and Scope toggles)";
    nameGroup.addEventListener("click", (e) => {
      e.stopPropagation();
      parentEl.dispatchEvent(
        new CustomEvent("strip-collapse-toggle", {
          bubbles: true,
          detail: { onWaveform: false, fromTitle: true },
        }),
      );
    });
  }
  strip.appendChild(nameGroup);

  // Group 2: Visualizers — optional meter (master transport) + waveform added later by bind()
  const vizGroup = document.createElement("div");
  vizGroup.className = "wam-strip-viz-group";
  const meter = showMeter ? document.createElement("wam-level-meter") : null;
  if (meter) vizGroup.appendChild(meter);
  strip.appendChild(vizGroup);

  // Group 3: Jam/trigger buttons — filled by _buildStripActions in bind()
  const jamGroup = document.createElement("div");
  jamGroup.className = "wam-strip-jam-group";
  strip.appendChild(jamGroup);

  // Group 4: Mix — volume, pan, mute
  const mixGroup = document.createElement("div");
  mixGroup.className = "wam-strip-mix-group";
  // Instrument strips: the open header puts nav before viz, jam and mute/solo so
  // the right-side performance controls align with collapsed strips. Everything extra
  // (vol/pan knobs, ▲▼, copy, ✕) sits in a second row that only shows when the panel
  // is open. The transport (noCollapse) keeps its knobs inline.
  const extraGroup = noCollapse ? null : document.createElement("div");
  if (extraGroup) extraGroup.className = "wam-strip-extra-group";
  const levelGroup = noCollapse ? mixGroup : document.createElement("div");
  if (extraGroup) {
    levelGroup.className = "wam-strip-level-group";
    extraGroup.appendChild(levelGroup);
  }

  const volSlider = document.createElement("wam-slider");
  volSlider.setAttribute("param", "volume");
  volSlider.setAttribute("label", "Vol");
  volSlider.setAttribute("min", "0");
  volSlider.setAttribute("max", "1");
  volSlider.setAttribute("step", "0.01");
  volSlider.setAttribute("default", String(initialVol ?? 1)); // double-click → the track's starting level
  if (!noCollapse) volSlider.setAttribute("size", "xs");
  volSlider.formatDisplay = (v) => `${Math.round(v * 100)}%`;
  volSlider.value = initialVol;
  levelGroup.appendChild(volSlider);

  let panSlider = null;
  if (pan) {
    panSlider = document.createElement("wam-slider");
    panSlider.setAttribute("param", "pan");
    panSlider.setAttribute("label", "Pan");
    panSlider.setAttribute("min", "-1");
    panSlider.setAttribute("max", "1");
    panSlider.setAttribute("step", "0.01");
    panSlider.setAttribute("default", "0");
    if (!noCollapse) panSlider.setAttribute("size", "xs");
    panSlider.formatDisplay = (v) =>
      Math.abs(v) < 0.015 ? "C" : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`;
    panSlider.value = initialPan;
    levelGroup.appendChild(panSlider);
  }

  // Mute + Solo share a horizontal sub-group inside the mix cluster.
  const muteSoloGroup = document.createElement("div");
  muteSoloGroup.className = "wam-strip-mute-solo-group";

  const muteBtn = showMuteSolo ? document.createElement("button") : null;
  if (muteBtn) {
    muteBtn.className = "wam-mute-btn";
    muteBtn.textContent = "Mute";
    const muteWrap = createCtrl("Mute", { tooltip: "Mute/unmute this channel." });
    muteWrap.appendChild(muteBtn);
    muteSoloGroup.appendChild(muteWrap);
  }

  const soloBtn = showMuteSolo ? document.createElement("button") : null;
  if (soloBtn) {
    soloBtn.className = "wam-solo-btn";
    soloBtn.textContent = "Solo";
    const soloWrap = createCtrl("Solo", { tooltip: "Solo this channel — mute all others." });
    soloWrap.appendChild(soloBtn);
    muteSoloGroup.appendChild(soloWrap);
  }

  if (muteBtn || soloBtn) mixGroup.appendChild(muteSoloGroup);

  // Group 5: Section nav toggles (Ctrl/Seq/FX) — filled by bind()
  const navGroup = document.createElement("div");
  navGroup.className = "wam-strip-nav-group";
  strip.appendChild(mixGroup);
  strip.appendChild(navGroup);

  let moveUpBtn = null;
  let moveDownBtn = null;
  if (typeof onMove === "function") {
    const moveGroup = document.createElement("div");
    moveGroup.className = "wam-strip-move-group";
    const mkMoveBtn = (label, dir, tip) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wam-strip-move-btn";
      b.dataset.move = String(dir);
      setIcon(b, label);
      b.title = tip;
      b.setAttribute("aria-label", tip);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        onMove(dir);
      });
      return b;
    };
    moveUpBtn = mkMoveBtn("chevron-up", -1, "Move track up");
    moveDownBtn = mkMoveBtn("chevron-down", 1, "Move track down");
    moveGroup.append(moveUpBtn, moveDownBtn);
    (extraGroup ?? strip).appendChild(moveGroup);
  }

  if (typeof onCopyJson === "function") {
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "wam-strip-copy-btn";
    setIcon(copyBtn, "copy");
    copyBtn.setAttribute("data-tooltip", "Copy instrument JSON (paste into another song via + Add)");
    copyBtn.setAttribute("aria-label", "Copy instrument JSON");
    copyBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      onCopyJson();
    });
    (extraGroup ?? strip).appendChild(copyBtn);
  }

  if (typeof onRemove === "function") {
    removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "wam-strip-remove-btn";
    setIcon(removeBtn, "x");
    paintTrackName();
    removeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      onRemove();
    });
    (extraGroup ?? strip).appendChild(removeBtn);
  }
  if (extraGroup) strip.appendChild(extraGroup);

  parentEl.appendChild(strip);

  let soloed = false; // UI state; the mixer turns it into fader.soloSuppressed on other channels

  const syncMuteButton = () => {
    if (!muteBtn) return;
    muteBtn.classList.toggle("wam-muted", fader.muted);
    muteBtn.textContent = "Mute";
  };

  const syncSoloButton = () => {
    if (!soloBtn) return;
    soloBtn.classList.toggle("wam-soloed", soloed);
    soloBtn.textContent = "Solo";
  };

  const setMuted = (v) => {
    fader.muted = v;
    syncMuteButton();
  };

  const applyMute = (v) => {
    setMuted(v);
    parentEl.dispatchEvent(new CustomEvent("controls-change", { bubbles: true }));
  };

  const applySolo = (v) => {
    soloed = !!v;
    syncSoloButton();
    parentEl.dispatchEvent(new CustomEvent("solo-change", { bubbles: true, detail: { soloed } }));
    parentEl.dispatchEvent(new CustomEvent("controls-change", { bubbles: true }));
  };

  const muteLabel = title ? `${title} · Mute` : "Mute";
  const soloLabel = title ? `${title} · Solo` : "Solo";

  muteBtn?.addEventListener("click", () => {
    if (parentEl.sceneSilent) {
      const wasMuted = !!fader.muted;
      parentEl.clearSceneSilent?.();
      if (wasMuted) applyMute(false);
      recordAction({
        label: muteLabel,
        display: "On",
        beforeDisplay: "Scene out",
        undo: () => {
          parentEl.setSceneSilent?.(true);
          if (wasMuted) applyMute(true);
        },
        redo: () => {
          parentEl.clearSceneSilent?.();
          if (wasMuted) applyMute(false);
        },
        valid: () => parentEl.isConnected,
      });
      return;
    }
    const before = !!fader.muted;
    applyMute(!before);
    const nowMuted = !before;
    recordAction({
      label: muteLabel,
      display: nowMuted ? "Muted" : "On",
      beforeDisplay: nowMuted ? "On" : "Muted",
      undo: () => applyMute(before),
      redo: () => applyMute(!before),
      valid: () => parentEl.isConnected,
    });
  });

  soloBtn?.addEventListener("click", () => {
    const before = soloed;
    applySolo(!before);
    const nowSoloed = !before;
    recordAction({
      label: soloLabel,
      display: nowSoloed ? "Solo" : "On",
      beforeDisplay: nowSoloed ? "On" : "Solo",
      undo: () => applySolo(before),
      redo: () => applySolo(!before),
      valid: () => parentEl.isConnected,
    });
  });

  return {
    strip,
    vizGroup,
    jamGroup,
    mixGroup,
    navGroup,
    volSlider,
    panSlider,
    meter,
    moveUpBtn,
    moveDownBtn,
    dragHandle,
    fader,
    setTrackName,
    isMuted: () => fader.muted,
    isSoloed: () => soloed,
    /** The channel's volume (independent of mute/solo). */
    getVolume: () => fader.volume,
    setVolume: (v) => {
      fader.volume = v;
    },
    /** @deprecated volume is independent of mute now — same as setVolume. */
    setPreMuteVolume: (v) => {
      fader.volume = v;
    },
    setMuted,
    /** Live toggle — same as clicking the Mute button. */
    toggleMuted: () => {
      setMuted(!fader.muted);
      parentEl.dispatchEvent(new CustomEvent("controls-change", { bubbles: true }));
    },
    setSoloed: (v) => {
      soloed = !!v;
      syncSoloButton();
    },
    /** Silence/restore for solo coordination (independent of mute and volume). */
    applySoloSuppress: (suppressed) => {
      fader.soloSuppressed = suppressed;
    },
  };
}

const _flashTimers = new WeakMap();

/**
 * Briefly flash a highlighted accent border on a panel or sub-panel when the
 * user toggles it open, then remove the animation class cleanly.
 */
export function flashPanel(el) {
  if (!el || !el.classList) return;
  const prev = _flashTimers.get(el);
  if (prev) clearTimeout(prev);
  el.classList.remove("wam-panel-flash");
  void el.offsetWidth;
  el.classList.add("wam-panel-flash");
  const clear = () => {
    const t = _flashTimers.get(el);
    if (t) {
      clearTimeout(t);
      _flashTimers.delete(el);
    }
    el.classList.remove("wam-panel-flash");
  };
  el.addEventListener("animationend", clear, { once: true });
  _flashTimers.set(el, setTimeout(clear, 750));
}
