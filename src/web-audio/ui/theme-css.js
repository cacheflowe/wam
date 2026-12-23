import { Events } from "../global/events.js";
import { installTouchButtonBlur } from "./touch-focus.js";

export const THEME_STORAGE_KEY = "wam_theme";

export const WAM_THEMES = Object.freeze([
  Object.freeze({ id: "obsidian", label: "Obsidian" }),
  Object.freeze({ id: "slate", label: "Studio Slate" }),
  Object.freeze({ id: "analog", label: "Warm Analog" }),
  Object.freeze({ id: "terminal", label: "Phosphor" }),
  Object.freeze({ id: "contrast", label: "High Contrast" }),
  Object.freeze({ id: "monolith", label: "Monolith" }),
]);

const VALID_THEME_IDS = new Set(WAM_THEMES.map((t) => t.id));
let _themeCSSInjected = false;

function scrubIconSvg(strokeHex, strokeWidth = "1.6") {
  const encoded = encodeURIComponent(strokeHex);
  return `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 16' fill='none' stroke='${encoded}' stroke-width='${strokeWidth}' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.5 6.2L6 3.5l2.5 2.7'/%3E%3Cpath d='M3.5 9.8L6 12.5l2.5-2.7'/%3E%3C/svg%3E")`;
}

/**
 * Resolve the currently active or saved global WAM theme id (defaults to `"obsidian"`).
 */
export function getTheme() {
  const fromDom = typeof document !== "undefined" ? document.documentElement?.dataset?.wamTheme : null;
  if (fromDom && VALID_THEME_IDS.has(fromDom)) return fromDom;
  try {
    const saved = globalThis.localStorage?.getItem?.(THEME_STORAGE_KEY);
    if (saved && VALID_THEME_IDS.has(saved)) return saved;
  } catch {}
  return "obsidian";
}

/**
 * Apply a global WAM theme by id (`[data-wam-theme]` on `<html>`), persist it to
 * `localStorage` (when `persist` is true), and broadcast `Events.THEME_CHANGE`.
 * Invalid ids gracefully fall back to `"obsidian"`.
 */
export function applyTheme(id, { persist = true } = {}) {
  const next = VALID_THEME_IDS.has(id) ? id : "obsidian";
  injectThemeCSS();
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.dataset.wamTheme = next;
  }
  if (persist) {
    try {
      globalThis.localStorage?.setItem?.(THEME_STORAGE_KEY, next);
    } catch {}
  }
  if (typeof document !== "undefined") {
    document.dispatchEvent(new CustomEvent(Events.THEME_CHANGE, { detail: { theme: next } }));
  }
  return next;
}

/**
 * Inject theme CSS tokens and activate the stored (or default `"obsidian"`) theme.
 */
export function initTheme() {
  injectThemeCSS();
  installTouchButtonBlur();
  return applyTheme(getTheme(), { persist: false });
}

/**
 * Inject global `--wam-*` design tokens once per document.
 * Base tokens live inside `:where(:root)` (zero specificity) and preset overrides
 * inside `[data-wam-theme="..."]`, while preserving per-instrument `--slider-accent` /
 * `--fx-accent` / `--seq-color` cascades.
 */
export function injectThemeCSS() {
  if (typeof document === "undefined") return;
  if (document.getElementById("wam-theme-tokens")) {
    _themeCSSInjected = true;
    return;
  }
  if (_themeCSSInjected && document.head?.querySelector("#wam-theme-tokens")) return;
  _themeCSSInjected = true;
  const s = document.createElement("style");
  s.id = "wam-theme-tokens";
  s.textContent = /* css */ `
    :where(:root) {
      /* Typography */
      --wam-font-mono: monospace;
      --wam-font-size-title: 0.7em;
      --wam-font-size-label: 0.62em;
      --wam-font-size-ctrl: 0.8em;
      --wam-font-size-select: 0.72rem;
      --wam-font-size-option: 0.75rem;
      --wam-font-size-tooltip: 0.68rem;
      --wam-font-size-val: 0.65em;
      --wam-font-size-xs-val: 0.56em;

      /* Radii */
      --wam-radius-panel: 6px;
      --wam-radius-section: 5px;
      --wam-radius-ctrl: 3px;
      --wam-radius-pill: 999px;

      /* Control Height & Layout Grid (4px multiples: xs 20px / sm 24px / Compact 28px body (44px slot) / Standard 44px body (60px slot)) */
      --wam-section-pad-y: 5px;
      --wam-section-pad-x: 7px;
      --wam-section-gap: 4px;
      --wam-section-title-h: 20px;
      --wam-ctrl-gap-y: 4px;
      --wam-ctrl-gap-x: 6px;
      --wam-label-h: 12px;
      --wam-label-gap: 4px;
      --wam-knob-svg-std: 32px;
      --wam-knob-val-h: 10px;
      --wam-knob-svg-xs: 28px;
      --wam-btn-h-xs: 20px;
      --wam-btn-h-sm: 24px;
      --wam-btn-h-md: 28px;
      --wam-btn-h-touch: 32px;
      --wam-ctrl-h-compact: 28px;
      --wam-slot-h-compact: calc(var(--wam-label-h) + var(--wam-label-gap) + var(--wam-ctrl-h-compact));
      --wam-ctrl-h-std: 44px;
      --wam-slot-h-std: calc(var(--wam-label-h) + var(--wam-label-gap) + var(--wam-ctrl-h-std));
      --wam-stack-gap: 4px;
      --wam-ctrl-h-stack: calc((var(--wam-slot-h-std) - var(--wam-stack-gap)) / 2);
      --wam-ctrl-h-strip: var(--wam-btn-h-sm);
      --wam-ctrl-h-slim: var(--wam-btn-h-xs);
      --wam-pattern-tab-h: 20px;
      --wam-pattern-strip-gap: 2px;
      --wam-pattern-dot-h: 6px;

      /* Semantic Surfaces, Borders, Text & Chrome Accents (Obsidian base) */
      --wam-bg-app: #0d0d14;
      --wam-bg-surface: #12131c;
      --wam-bg-elevated: #1a1b2a;
      --wam-bg-overlay: rgba(22, 22, 36, 0.96);
      --wam-bg-dock: rgba(13, 13, 22, 0.97);
      --wam-bg-panel: #141414;
      --wam-bg-section: rgba(255, 255, 255, 0.02);
      --wam-bg-section-fx: rgba(15, 20, 35, 0.3);
      --wam-bg-input: #1a1a1a;
      --wam-bg-well: #0d0d0d;
      --wam-bg-pill: #14161e;
      --wam-bg-meter: #222;
      --wam-bg-hover: #25283d;
      --wam-bg-active: #2a2060;

      --wam-border-app: #24243a;
      --wam-border-panel: #222;
      --wam-border-section: #2a2a2a;
      --wam-border-section-fx: #2a2a3a;
      --wam-border-divider: #1d1d1d;
      --wam-border-fx-divider: #23263a;
      --wam-border-ctrl: #333;
      --wam-border-ctrl-hover: #555;
      --wam-border-active: #9b8dff;
      --wam-knob-track: #222;

      --wam-text-primary: #dbe2f4;
      --wam-text-secondary: #9aa3c2;
      --wam-text-muted: #555;
      --wam-text-ctrl: #888;
      --wam-text-pill: #7c8499;
      --wam-text-pill-hover: #cfd6e8;

      --wam-ui-accent: #818cf8;
      --wam-ui-accent-bg: #2a2060;
      --wam-ui-accent-border: #9b8dff;

      --wam-accent-default: #0f0;
      --wam-accent-contrast: #000;
      --wam-danger: #c00;
      --wam-danger-text: #e66;
      --wam-danger-border: #6f2f2f;

      --wam-shadow-panel: 0 4px 16px rgba(0, 0, 0, 0.35);
      --wam-shadow-overlay: 0 6px 24px rgba(0, 0, 0, 0.45);
      --wam-select-scrub-icon: ${scrubIconSvg("#8892a8", "1.6")};
      --wam-select-scrub-icon-active: ${scrubIconSvg("#ffffff", "1.8")};
    }

    [data-wam-theme] {
      --pico-background-color: var(--wam-bg-app);
      --pico-color: var(--wam-text-primary);
    }

    /* Studio Slate: cool steel console palette */
    [data-wam-theme="slate"] {
      --wam-bg-app: #111824;
      --wam-bg-surface: #182131;
      --wam-bg-elevated: #222e42;
      --wam-bg-overlay: rgba(24, 33, 49, 0.97);
      --wam-bg-dock: rgba(17, 24, 36, 0.97);
      --wam-bg-panel: #192232;
      --wam-bg-section: rgba(186, 210, 245, 0.035);
      --wam-bg-section-fx: rgba(20, 38, 62, 0.45);
      --wam-bg-input: #141c29;
      --wam-bg-well: #0e141f;
      --wam-bg-pill: #1b2537;
      --wam-bg-meter: #253145;
      --wam-bg-hover: #29384f;
      --wam-bg-active: #1f3c5c;
      --wam-border-app: #2b3a52;
      --wam-border-panel: #2d3c54;
      --wam-border-section: #33435e;
      --wam-border-section-fx: #355074;
      --wam-border-divider: #263348;
      --wam-border-fx-divider: #2f4768;
      --wam-border-ctrl: #3b4c68;
      --wam-border-ctrl-hover: #5e779e;
      --wam-border-active: #60a5fa;
      --wam-knob-track: #263348;
      --wam-text-primary: #e2ecf8;
      --wam-text-secondary: #a2b5cf;
      --wam-text-muted: #6f829e;
      --wam-text-ctrl: #9cb0cb;
      --wam-text-pill: #94a8c4;
      --wam-text-pill-hover: #eef5ff;
      --wam-ui-accent: #60a5fa;
      --wam-ui-accent-bg: #1d3b5f;
      --wam-ui-accent-border: #60a5fa;
      --wam-select-scrub-icon: ${scrubIconSvg("#94a8c4", "1.6")};
    }

    /* Warm Analog: espresso charcoal + amber studio console */
    [data-wam-theme="analog"] {
      --wam-bg-app: #171310;
      --wam-bg-surface: #1f1914;
      --wam-bg-elevated: #2a211a;
      --wam-bg-overlay: rgba(31, 25, 20, 0.97);
      --wam-bg-dock: rgba(23, 19, 16, 0.97);
      --wam-bg-panel: #1e1814;
      --wam-bg-section: rgba(255, 228, 196, 0.025);
      --wam-bg-section-fx: rgba(48, 32, 18, 0.36);
      --wam-bg-input: #17120e;
      --wam-bg-well: #110d0a;
      --wam-bg-pill: #231c17;
      --wam-bg-meter: #2c221b;
      --wam-bg-hover: #352920;
      --wam-bg-active: #4b2d12;
      --wam-border-app: #352a22;
      --wam-border-panel: #362b23;
      --wam-border-section: #3d3027;
      --wam-border-section-fx: #4e3927;
      --wam-border-divider: #2b221b;
      --wam-border-fx-divider: #473525;
      --wam-border-ctrl: #47392e;
      --wam-border-ctrl-hover: #735c49;
      --wam-border-active: #f59e0b;
      --wam-knob-track: #2d241c;
      --wam-text-primary: #f3eadf;
      --wam-text-secondary: #bfa994;
      --wam-text-muted: #826f5e;
      --wam-text-ctrl: #b59e88;
      --wam-text-pill: #b09882;
      --wam-text-pill-hover: #fff4e6;
      --wam-ui-accent: #f59e0b;
      --wam-ui-accent-bg: #4b2d12;
      --wam-ui-accent-border: #f59e0b;
      --wam-select-scrub-icon: ${scrubIconSvg("#bfa994", "1.6")};
    }

    /* Phosphor: deep emerald CRT hardware rack */
    [data-wam-theme="terminal"] {
      --wam-bg-app: #07100c;
      --wam-bg-surface: #0b1711;
      --wam-bg-elevated: #11221a;
      --wam-bg-overlay: rgba(9, 20, 15, 0.97);
      --wam-bg-dock: rgba(7, 16, 12, 0.97);
      --wam-bg-panel: #0c1712;
      --wam-bg-section: rgba(52, 211, 153, 0.025);
      --wam-bg-section-fx: rgba(12, 36, 30, 0.42);
      --wam-bg-input: #08120e;
      --wam-bg-well: #050b08;
      --wam-bg-pill: #0d1c15;
      --wam-bg-meter: #13281e;
      --wam-bg-hover: #163124;
      --wam-bg-active: #12422d;
      --wam-border-app: #183427;
      --wam-border-panel: #193528;
      --wam-border-section: #1e3f30;
      --wam-border-section-fx: #214e41;
      --wam-border-divider: #13291f;
      --wam-border-fx-divider: #1d4237;
      --wam-border-ctrl: #234937;
      --wam-border-ctrl-hover: #387558;
      --wam-border-active: #34d399;
      --wam-knob-track: #142b20;
      --wam-text-primary: #d9f7e8;
      --wam-text-secondary: #86bfa2;
      --wam-text-muted: #4b8066;
      --wam-text-ctrl: #7fb89b;
      --wam-text-pill: #76b092;
      --wam-text-pill-hover: #ecfff5;
      --wam-ui-accent: #34d399;
      --wam-ui-accent-bg: #12422d;
      --wam-ui-accent-border: #34d399;
      --wam-select-scrub-icon: ${scrubIconSvg("#86bfa2", "1.6")};
    }

    /* High Contrast: pure black + razor borders for live stage / clarity */
    [data-wam-theme="contrast"] {
      --wam-bg-app: #000000;
      --wam-bg-surface: #070709;
      --wam-bg-elevated: #141418;
      --wam-bg-overlay: rgba(5, 5, 8, 0.99);
      --wam-bg-dock: rgba(0, 0, 0, 0.99);
      --wam-bg-panel: #08080b;
      --wam-bg-section: rgba(255, 255, 255, 0.03);
      --wam-bg-section-fx: rgba(24, 38, 68, 0.45);
      --wam-bg-input: #000000;
      --wam-bg-well: #000000;
      --wam-bg-pill: #0f1014;
      --wam-bg-meter: #18181f;
      --wam-bg-hover: #22232c;
      --wam-bg-active: #1a2d5a;
      --wam-border-app: #52586a;
      --wam-border-panel: #565c70;
      --wam-border-section: #62687c;
      --wam-border-section-fx: #5f86c2;
      --wam-border-divider: #3c4152;
      --wam-border-fx-divider: #5578ad;
      --wam-border-ctrl: #788098;
      --wam-border-ctrl-hover: #ffffff;
      --wam-border-active: #ffffff;
      --wam-knob-track: #262934;
      --wam-text-primary: #ffffff;
      --wam-text-secondary: #d4daf0;
      --wam-text-muted: #98a2be;
      --wam-text-ctrl: #e2e8ff;
      --wam-text-pill: #d0d8ee;
      --wam-text-pill-hover: #ffffff;
      --wam-ui-accent: #7dd3fc;
      --wam-ui-accent-bg: #1e3a8a;
      --wam-ui-accent-border: #7dd3fc;
      --wam-select-scrub-icon: ${scrubIconSvg("#ffffff", "1.8")};
    }

    /* Monolith: mid-contrast dark monochrome graphite + zero rounded corners */
    [data-wam-theme="monolith"] {
      --wam-radius-panel: 0px;
      --wam-radius-section: 0px;
      --wam-radius-ctrl: 0px;
      --wam-radius-pill: 0px;
      --wam-bg-app: #141517;
      --wam-bg-surface: #1a1b1e;
      --wam-bg-elevated: #222428;
      --wam-bg-overlay: rgba(24, 25, 29, 0.97);
      --wam-bg-dock: rgba(20, 21, 23, 0.97);
      --wam-bg-panel: #191a1d;
      --wam-bg-section: rgba(210, 214, 222, 0.025);
      --wam-bg-section-fx: rgba(210, 214, 222, 0.04);
      --wam-bg-input: #141518;
      --wam-bg-well: #101113;
      --wam-bg-pill: #1d1f23;
      --wam-bg-meter: #27292f;
      --wam-bg-hover: #2b2e35;
      --wam-bg-active: #343840;
      --wam-border-app: #2d3036;
      --wam-border-panel: #30333a;
      --wam-border-section: #353941;
      --wam-border-section-fx: #3c4049;
      --wam-border-divider: #26292e;
      --wam-border-fx-divider: #31343c;
      --wam-border-ctrl: #3f434d;
      --wam-border-ctrl-hover: #6c727f;
      --wam-border-active: #9da4b2;
      --wam-knob-track: #292c32;
      --wam-text-primary: #c4c8d0;
      --wam-text-secondary: #9298a3;
      --wam-text-muted: #626770;
      --wam-text-ctrl: #9fa5b0;
      --wam-text-pill: #8f95a0;
      --wam-text-pill-hover: #d2d6de;
      --wam-ui-accent: #aeb4bf;
      --wam-ui-accent-bg: #2e3138;
      --wam-ui-accent-border: #8b919d;
      --wam-select-scrub-icon: ${scrubIconSvg("#8f95a0", "1.6")};
      --wam-select-scrub-icon-active: ${scrubIconSvg("#d2d6de", "1.8")};
      --wam-shadow-panel: none;
      --wam-shadow-overlay: 0 2px 10px rgba(0, 0, 0, 0.35);
    }

    [data-wam-theme="monolith"] :is(
      .wam-panel, .wam-section, .wam-strip, .wam-ctrl-bar,
      .wam-btn, .wam-toggle-btn, .wam-launcher, .wam-select,
      .wam-fx-pill, .wam-ctrl-pill, .wam-seq-pill, .wam-pat-tab,
      .wam-pr-chip, .wam-pr-btn, .wam-step, .wam-step-btn,
      .wam-drawer-panel, .wam-hud-card, .wam-mixer-ch,
      wam-hardware-map, wam-sequencer-overview, wam-launchkey-map,
      .wam-midi-frame, .wam-midi-status, .wam-midi-tab, .wam-midi-chip,
      .wam-hw-btn, .wam-hw-track, .wam-hw-ebar,
      .wam-so-row, .wam-so-cell, .wam-so-mute, .wam-so-pad, .wam-so-subpad, .wam-so-name::before,
      .wam-lk-pad, .wam-lk-btn, .wam-lk-keys, .wam-lk-wkey, .wam-lk-bkey,
      .wam-value-hud, .wam-vh-card, .wam-vh-nub, .wam-vh-btn, .wam-toast, .wam-palette-btn,
      .wam-drop-overlay-card, .wam-evolve-panel fieldset,
      .wam-slicer-stage, .wam-slicer-wave-wrap, .wam-slicer-pad,
      .wam-looper-stage, .wam-looper-wave-wrap, .wam-mini-dot,
      button, select, input
    ) {
      border-radius: 0 !important;
    }

    /* Uniform dropdown popup option sizing across all selects */
    select option,
    select optgroup {
      font-family: var(--wam-font-mono, monospace);
      font-size: var(--wam-font-size-option, 0.75rem);
      font-weight: 400;
    }

    /* Unified themed hover tooltips (shared across all [data-tooltip] labels, headers, and action buttons) */
    :root [data-tooltip]:not(a, button, input) {
      cursor: help;
      border-bottom: 0;
      text-decoration: none;
    }
    button[data-tooltip],
    .wam-btn[data-tooltip],
    .wam-toggle-btn[data-tooltip],
    .wam-action-btn[data-tooltip],
    .wam-launcher[data-tooltip],
    .wam-ctrl-pill[data-tooltip],
    .wam-fx-pill[data-tooltip],
    .wam-check[data-tooltip] {
      cursor: pointer;
    }
    :root [data-tooltip]::before {
      white-space: normal;
      width: max-content;
      max-width: 220px;
      padding: 4px 7px;
      font-family: var(--wam-font-mono, monospace);
      font-size: var(--wam-font-size-tooltip, 0.68rem);
      line-height: 1.3;
      font-weight: 400;
      text-transform: none;
      letter-spacing: normal;
      text-align: left;
      background: var(--wam-bg-overlay, rgba(22, 22, 36, 0.96));
      color: var(--wam-text-primary, #dbe2f4);
      border: 1px solid var(--wam-border-ctrl-hover, #555);
      border-radius: var(--wam-radius-ctrl, 3px);
      box-shadow: var(--wam-shadow-overlay, 0 6px 24px rgba(0, 0, 0, 0.45));
      pointer-events: none;
      z-index: 999;
    }
    /* Pico keeps every tooltip laid out (absolute, opacity 0) even when hidden. Near the right edge
       those invisible boxes widen the scroll area, so on mobile an expanded instrument (lots of
       tooltipped buttons) made the page scroll sideways. Lay them out only while shown, and not at
       all on touch screens, where a tap would otherwise focus a button and pop its tooltip. */
    [data-tooltip]:not(:hover):not(:focus)::before,
    [data-tooltip]:not(:hover):not(:focus)::after {
      display: none;
    }
    @media (hover: none) {
      html [data-tooltip][data-tooltip]::before,
      html [data-tooltip][data-tooltip]::after {
        display: none;
      }
    }
    /* Shared fixed-position floating tooltip on <body> (never clipped by scroll containers). */
    .wam-float-tip {
      position: fixed;
      z-index: 1000;
      pointer-events: none;
      max-width: 260px;
      width: max-content;
      white-space: pre-line;
      padding: 4px 7px;
      font-family: var(--wam-font-mono, monospace);
      font-size: var(--wam-font-size-tooltip, 0.68rem);
      line-height: 1.35;
      color: var(--wam-text-primary, #dbe2f4);
      background: var(--wam-bg-overlay, rgba(22, 22, 36, 0.96));
      border: 1px solid var(--wam-border-ctrl-hover, #555);
      border-radius: var(--wam-radius-ctrl, 3px);
      box-shadow: var(--wam-shadow-overlay, 0 6px 24px rgba(0, 0, 0, 0.45));
    }
    .wam-float-tip[hidden] {
      display: none;
    }
    @media (hover: none) {
      .wam-float-tip {
        display: none;
      }
    }
    /* Keep keyboard :focus-visible rings, but clear PicoCSS's sticky :focus ring after pointer/touch presses. */
    button:focus:not(:focus-visible),
    [role="button"]:focus:not(:focus-visible),
    input[type="button"]:focus:not(:focus-visible),
    input[type="submit"]:focus:not(:focus-visible),
    input[type="reset"]:focus:not(:focus-visible) {
      --pico-box-shadow: none;
      box-shadow: none;
      outline: none;
    }
    @media (hover: none), (pointer: coarse) {
      button,
      [role="button"],
      input[type="button"],
      input[type="submit"],
      input[type="reset"] {
        -webkit-tap-highlight-color: transparent;
      }
      button:focus,
      [role="button"]:focus,
      input[type="button"]:focus,
      input[type="submit"]:focus,
      input[type="reset"]:focus {
        --pico-box-shadow: none;
        box-shadow: none;
        outline: none;
      }
    }
  `;
  (document.head ?? document.documentElement).prepend(s);
}
