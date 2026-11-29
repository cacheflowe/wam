// Register the sibling control elements as a side effect so a bare
// `import "./controls-factory.js"` still pulls in the full basic-control family.
import "./level-meter.js";
import { gainFaderState } from "../global/channel.js";
import "./knob.js";
import "./param-display.js";
export { injectControlsCSS } from "./controls-css.js";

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
 * @param {boolean}  [opts.pan=true]   Set false to omit the pan slider (e.g. master bus)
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
    onRemove = null,
  },
) {
  // Volume / mute / solo live in the fader state (derived gain — see global/channel.js); the strip is just its UI.
  const fader = channel ?? gainFaderState(getOutGain, initialVol);
  if (!noCollapse && CHANNEL_STRIP_COLLAPSED_DEFAULT) parentEl.setAttribute("data-collapsed", "");

  const strip = document.createElement("div");
  strip.className = "wam-channel-strip";
  if (!noCollapse) {
    strip.setAttribute("data-instrument-strip", "");
    strip.addEventListener("click", (e) => {
      if (e.target !== strip) return;
      parentEl.dispatchEvent(
        new CustomEvent("strip-collapse-toggle", {
          bubbles: true,
          detail: { onWaveform: false, fromTitle: false },
        }),
      );
    });
  }

  // Group 1: Name (+ optional collapse chevron)
  const nameGroup = document.createElement("div");
  nameGroup.className = "wam-strip-name-group";
  const nameEl = document.createElement("span");
  nameEl.className = "wam-strip-name";
  nameEl.textContent = title;
  nameGroup.appendChild(nameEl);
  if (!noCollapse) {
    const chevron = document.createElement("span");
    chevron.className = "wam-strip-chevron";
    chevron.textContent = "▾";
    nameGroup.appendChild(chevron);
    nameGroup.style.cssText += "cursor:pointer;user-select:none;";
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

  // Group 2: Visualizers — meter here; waveform added later by bind()
  const vizGroup = document.createElement("div");
  vizGroup.className = "wam-strip-viz-group";
  const meter = document.createElement("wam-level-meter");
  vizGroup.appendChild(meter);
  strip.appendChild(vizGroup);

  // Group 3: Jam/trigger buttons — filled by _buildStripActions in bind()
  const jamGroup = document.createElement("div");
  jamGroup.className = "wam-strip-jam-group";
  strip.appendChild(jamGroup);

  // Group 4: Mix — volume, pan, mute
  const mixGroup = document.createElement("div");
  mixGroup.className = "wam-strip-mix-group";

  const volSlider = document.createElement("wam-knob");
  volSlider.setAttribute("param", "volume");
  volSlider.setAttribute("label", "Vol");
  volSlider.setAttribute("min", "0");
  volSlider.setAttribute("max", "1");
  volSlider.setAttribute("step", "0.01");
  volSlider.value = initialVol;
  mixGroup.appendChild(volSlider);

  let panSlider = null;
  if (pan) {
    panSlider = document.createElement("wam-knob");
    panSlider.setAttribute("param", "pan");
    panSlider.setAttribute("label", "Pan");
    panSlider.setAttribute("min", "-1");
    panSlider.setAttribute("max", "1");
    panSlider.setAttribute("step", "0.01");
    panSlider.setAttribute("default", "0");
    panSlider.value = initialPan;
    mixGroup.appendChild(panSlider);
  }

  // Mute + Solo share a sub-group so they can stack into a narrow column on
  // small screens (see the mobile media query below) instead of eating into
  // the horizontal space the vol/pan knobs need.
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

  let removeBtn = null;
  if (typeof onRemove === "function") {
    removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "wam-strip-remove-btn";
    removeBtn.textContent = "✕";
    removeBtn.title = `Remove ${title}`;
    removeBtn.setAttribute("aria-label", `Remove ${title}`);
    removeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      onRemove();
    });
    strip.appendChild(removeBtn);
  }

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

  muteBtn?.addEventListener("click", () => {
    setMuted(!fader.muted);
    parentEl.dispatchEvent(new CustomEvent("controls-change", { bubbles: true }));
  });

  soloBtn?.addEventListener("click", () => {
    soloed = !soloed;
    syncSoloButton();
    parentEl.dispatchEvent(new CustomEvent("solo-change", { bubbles: true, detail: { soloed } }));
    parentEl.dispatchEvent(new CustomEvent("controls-change", { bubbles: true }));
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
    fader,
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
