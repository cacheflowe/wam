import { injectThemeCSS } from "./theme-css.js";
import { injectUiKitCSS } from "./ui-kit-css.js";
import { installSelectTouchScrub } from "./drag-control.js";
import { installButtonSounds } from "./ui-sounds.js";

let _controlsCSSInjected = false;

/**
 * Inject shared CSS for `<wam-*-controls>` components.
 * Call from any controls component's bind() — only injects once.
 */
export function injectControlsCSS() {
  injectThemeCSS();
  injectUiKitCSS();
  installSelectTouchScrub();
  installButtonSounds();
  if (_controlsCSSInjected) return;
  _controlsCSSInjected = true;
  const s = document.createElement("style");
  s.textContent = /* css */ `
    .wam-panel {
      display: block;
      background: var(--wam-bg-panel, #141414);
      border: 1px solid var(--wam-border-panel, #222);
      border-radius: var(--wam-radius-panel, 6px);
      font-family: var(--wam-font-mono, monospace);
      -webkit-user-select: none;
      user-select: none;
    }
    /* ---- Transport strip groups ---- */
    .wam-strip-bpm-group {
      display: flex;
      align-items: center;
      flex: 0 1 auto;
      min-width: 82px;
    }
    .wam-strip-scale-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: 0 0 auto;
    }
    .wam-strip-scale-group .wam-select { max-width: 90px; }
    /* ---- Nav group label ---- */
    .wam-title {
      font-size: var(--wam-font-size-title, 0.7em);
      color: var(--slider-accent, var(--wam-text-muted, #555));
      text-transform: uppercase;
      letter-spacing: 0.1em;
      padding: 10px 14px 0;
    }
    .wam-controls {
      display: flex;
      flex-direction: column;
      gap: 0;
      padding: 6px 14px 10px;
    }

    /* ---- Combined Ctrl+FX row (2D Skyline Masonry when measured, flex-wrap fallback) ---- */
    .wam-section-top { padding: 0; }
    .wam-section-top > .wam-controls {
      display: flex;
      flex-direction: row;
      flex-wrap: wrap;
      align-items: flex-start;
      gap: 6px;
      padding: 6px 8px 8px;
    }
    .wam-section-top > .wam-controls[data-masonry] { display: block; position: relative; padding: 0; }
    .wam-section-top > .wam-controls[data-masonry][data-fx-divider]::before {
      content: ""; position: absolute; left: 8px; right: 8px;
      top: var(--wam-fx-divider-y, 0px); height: 1px; background: var(--wam-border-fx-divider, #23263a); pointer-events: none;
    }
    .wam-section-top:not([data-hide-fx]) > .wam-controls:not([data-masonry]) > wam-fx-unit {
      display: flex; flex-wrap: wrap; align-items: flex-start; gap: 6px; flex: 1 1 100%; width: 100%;
    }
    .wam-section-top:not([data-hide-ctrl]):not([data-hide-fx]) > .wam-controls:not([data-masonry]) > wam-fx-unit {
      padding-top: 6px; margin-top: 2px; border-top: 1px solid var(--wam-border-fx-divider, #23263a);
    }
    wam-time-stretch-controls { display: contents; }
    .wam-controls .wam-section[data-fx-section] {
      background: var(--wam-bg-section-fx, rgba(15, 20, 35, 0.3));
      border-color: var(--wam-border-section-fx, #2a2a3a);
    }
    .wam-section-top[data-hide-ctrl] .wam-controls .wam-section:not([data-fx-section]) { display: none; }
    .wam-section-top[data-hide-fx] .wam-controls .wam-section[data-fx-section] { display: none; }
    .wam-section {
      display: flex;
      flex-direction: column;
      flex: 0 1 auto;
      box-sizing: border-box;
      min-width: 0;
      max-width: 100%;
      gap: var(--wam-section-gap, 4px);
      padding: var(--wam-section-pad-y, 5px) var(--wam-section-pad-x, 7px);
      border: 1px solid var(--wam-border-section, #2a2a2a);
      border-radius: var(--wam-radius-section, 5px);
      background: var(--wam-bg-section, rgba(255, 255, 255, 0.02));
    }
    .wam-section[hidden] { display: none !important; }
    @keyframes wam-panel-flash {
      0% {
        border-color: var(--slider-accent, var(--wam-accent-default, #0f0));
        box-shadow: inset 0 0 0 1.5px var(--slider-accent, var(--wam-accent-default, #0f0)),
                    0 0 12px color-mix(in srgb, var(--slider-accent, var(--wam-accent-default, #0f0)) 45%, transparent);
      }
      25% {
        border-color: var(--slider-accent, var(--wam-accent-default, #0f0));
        box-shadow: inset 0 0 0 1.5px var(--slider-accent, var(--wam-accent-default, #0f0)),
                    0 0 10px color-mix(in srgb, var(--slider-accent, var(--wam-accent-default, #0f0)) 35%, transparent);
      }
      100% {
        box-shadow: inset 0 0 0 0 transparent, 0 0 0 transparent;
      }
    }
    .wam-panel-flash {
      animation: wam-panel-flash 700ms ease-out;
    }
    @media (prefers-reduced-motion: reduce) {
      .wam-panel-flash { animation: none; }
    }
    .wam-section:has(.wam-curate-panel:not([hidden])) { flex: 1 1 100%; }
    .wam-section > .wam-title {
      display: flex;
      align-items: center;
      min-height: var(--wam-section-title-h, 18px);
      line-height: 1;
      padding: 0;
    }
    .wam-title-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .wam-title-toggle {
      height: var(--wam-btn-h-xs, 20px); min-height: var(--wam-btn-h-xs, 20px); padding: 0 6px; font-size: 0.62rem; line-height: 1;
    }
    .wam-title-row .wam-select {
      height: var(--wam-btn-h-xs, 20px); min-height: var(--wam-btn-h-xs, 20px);
      min-width: 0; width: auto; font-size: 0.68rem;
    }
    .wam-section-rand-btn {
      all: unset;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 0.78rem;
      line-height: 1;
      padding: 1px 3px;
      border-radius: var(--wam-radius-pill, 3px);
      color: var(--wam-text-muted, rgba(255, 255, 255, 0.5));
      opacity: 0.55;
      touch-action: manipulation;
      transition: opacity 0.15s, color 0.15s, background 0.15s, transform 0.1s;
    }
    .wam-section-rand-btn:hover {
      opacity: 1;
      color: var(--slider-accent, var(--wam-text-primary, #fff));
      background: var(--wam-bg-hover, rgba(255, 255, 255, 0.08));
    }
    .wam-section-rand-btn:active { transform: scale(0.9); }
    .wam-section-rand-btn:focus-visible {
      outline: 1px solid var(--slider-accent, var(--wam-accent, #7cf));
      opacity: 1;
    }
    .wam-section-controls {
      --wam-ctrl-h: var(--wam-ctrl-h-std, 44px);
      --wam-slot-h: var(--wam-slot-h-std, 58px);
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      gap: var(--wam-ctrl-gap-y, 4px) var(--wam-ctrl-gap-x, 6px);
    }
    .wam-pattern-row .wam-section-controls,
    .wam-preset-section .wam-section-controls,
    [data-density="compact"] .wam-section-controls {
      --wam-ctrl-h: var(--wam-ctrl-h-compact, 28px);
      --wam-slot-h: var(--wam-slot-h-compact, 42px);
    }
    .wam-ctrl-bar {
      flex: 1 1 100%;
      width: 100%;
      padding: 4px 7px;
    }
    .wam-ctrl-bar .wam-ctrl-bar-controls {
      align-items: center;
      gap: var(--wam-ctrl-gap-y, 4px) var(--wam-ctrl-gap-x, 6px);
    }
    .wam-ctrl-bar .wam-ctrl-bar-label {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: var(--wam-ctrl-h-strip, 24px);
      min-height: var(--wam-ctrl-h-strip, 24px);
      min-width: 44px;
      padding: 0 8px;
      margin-right: 2px;
      box-sizing: border-box;
      border-radius: var(--wam-radius-ctrl, 3px);
      font-family: var(--wam-font-mono, monospace);
      font-size: var(--wam-font-size-title, 0.7em);
      font-weight: 700;
      line-height: 1;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      background: var(--slider-accent, var(--wam-accent-default, #0f0));
      color: var(--wam-accent-contrast, #000);
      border: 1px solid var(--slider-accent, var(--wam-accent-default, #0f0));
      flex: 0 0 auto;
    }
    .wam-ctrl-bar .wam-ctrl-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: var(--wam-ctrl-h-strip, 24px);
      min-height: var(--wam-ctrl-h-strip, 24px);
      margin: 0;
      padding: 0 8px;
      font-family: var(--wam-font-mono, monospace);
      font-size: 0.74em;
      line-height: 1;
      box-sizing: border-box;
      border-radius: var(--wam-radius-ctrl, 3px);
      border: 1px solid var(--wam-border-ctrl, #333);
      background: var(--wam-bg-pill, #14161e);
      color: var(--wam-text-pill, #7c8499);
      cursor: pointer;
      white-space: nowrap;
      touch-action: manipulation;
      box-shadow: none;
    }
    @media (hover: hover) {
      .wam-ctrl-bar .wam-ctrl-pill:hover {
        border-color: var(--wam-border-ctrl-hover, #556);
        color: var(--wam-text-pill-hover, #cfd6e8);
      }
    }
    .wam-ctrl-bar .wam-ctrl-pill[data-open] {
      border-color: var(--slider-accent, var(--wam-accent-default, #0f0));
      color: var(--slider-accent, var(--wam-accent-default, #0f0));
      background: color-mix(in srgb, var(--slider-accent, var(--wam-accent-default, #0f0)) 14%, var(--wam-bg-panel, #111));
    }
    .wam-ctrl-bar .wam-ctrl-pill-all:not([data-open]) {
      border-style: dashed;
    }
    .wam-section-controls wam-knob { min-width: 38px; gap: var(--wam-label-gap, 2px); }
    .wam-section-controls wam-knob .wam-knob-label {
      display: flex; align-items: center; justify-content: center;
      font-size: var(--wam-font-size-label, 0.62em);
      height: var(--wam-label-h, 12px); line-height: var(--wam-label-h, 12px); margin: 0;
    }
    .wam-section-controls wam-knob .wam-knob-svg {
      width: var(--wam-knob-svg-std, 32px); height: var(--wam-knob-svg-std, 32px); display: block;
    }
    .wam-section-controls wam-knob:not([data-size="xs"]) .wam-knob-value {
      height: var(--wam-knob-val-h, 10px); line-height: var(--wam-knob-val-h, 10px);
    }
    .wam-section-controls wam-knob[data-size="xs"] { min-width: 32px; gap: var(--wam-label-gap, 2px); }
    .wam-section-controls wam-knob[data-size="xs"] .wam-knob-svg {
      width: var(--wam-knob-svg-xs, 28px); height: var(--wam-knob-svg-xs, 28px);
    }
    .wam-section-controls > wam-slider {
      flex: 1 1 110px; min-width: 96px; height: var(--wam-ctrl-h-compact, 28px); align-self: center;
    }
    .wam-section-controls .wam-ctrl > wam-slider {
      flex: 0 0 auto;
      height: var(--wam-ctrl-h, var(--wam-ctrl-h-compact, 28px));
      min-width: 56px;
      width: 100%;
    }
    .wam-section-controls .wam-ctrl > wam-slider.wam-num-slider {
      width: 60px;
      min-width: 56px;
    }
    .wam-preset-section > .wam-section-controls {
      flex-direction: column;
      align-items: stretch;
      gap: 5px;
    }
    .wam-preset-section .wam-ctrl { width: 100%; }
    .wam-preset-actions,
    .wam-preset-io-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
    .wam-preset-actions .wam-action-btn,
    .wam-preset-io-actions .wam-action-btn { padding: 0 7px; }
    .wam-mutate-row .wam-select { min-width: 58px; }
    .wam-wave-row { display: flex; gap: 4px; flex-wrap: wrap; }
    .wam-evolve-row { display: flex; gap: 3px; }
    .wam-rand-controls { display: contents; }
    /* Stacked labeled controls (e.g. two enum selects) beside a knob: horizontal rows matching Standard height */
    .wam-section-controls .wam-enum-stack {
      --wam-ctrl-h: var(--wam-ctrl-h-stack, 28px);
      display: flex;
      flex-direction: column;
      gap: var(--wam-stack-gap, 4px);
      align-items: stretch;
      align-self: flex-start;
      flex: 1 1 110px;
      min-width: 0;
      max-width: 100%;
    }
    .wam-section-controls .wam-enum-stack > [hidden] { display: none; }
    .wam-section-controls .wam-enum-stack .wam-ctrl {
      flex-direction: row;
      align-items: center;
      gap: 4px;
      height: var(--wam-ctrl-h-stack, 28px);
      min-width: 0;
      max-width: 100%;
      flex: 0 0 auto;
    }
    .wam-section-controls .wam-enum-stack .wam-ctrl > label {
      flex: 0 0 auto;
      min-width: 6.5ch;
      height: auto;
      line-height: 1;
    }
    .wam-section-controls .wam-enum-stack .wam-ctrl > :nth-child(2) {
      flex: 1 1 auto;
      min-width: 0;
    }
    .wam-section-controls .wam-enum-stack .wam-select { width: 100%; max-width: 100%; min-width: 0; }
    .wam-section-controls .wam-enum-stack .wam-ctrl > wam-slider { flex: 1 1 auto; height: var(--wam-ctrl-h-stack, 28px); min-width: 0; width: 100%; }
    /* ---- Shared control foundation ---- */
    /* All interactive controls share the same height, font, and box model.
       <input> elements need the element+class selector (input.wam-num-input) to reach
       specificity (0,1,1) — matching PicoCSS's input:not(...) rules — and win by
       source order since this style tag is injected after PicoCSS loads. */
    .wam-select,
    input.wam-num-input,
    .wam-wave-btn,
    .wam-toggle-btn,
    .wam-mute-btn,
    .wam-solo-btn,
    .wam-action-btn,
    .wam-jam-btn,
    .wam-play-btn {
      font-family: var(--wam-font-mono, monospace);
      font-size: var(--wam-font-size-ctrl, 0.8em);
      height: var(--wam-ctrl-h-strip, 24px);
      min-height: var(--wam-ctrl-h-strip, 24px);
      margin: 0;
      line-height: 1;
      box-sizing: border-box;
      border-radius: var(--wam-radius-ctrl, 3px);
      white-space: nowrap;
      cursor: pointer;
      box-shadow: none;
    }
    .wam-wave-btn,
    .wam-toggle-btn,
    .wam-mute-btn,
    .wam-solo-btn,
    .wam-action-btn,
    .wam-jam-btn,
    .wam-play-btn,
    .wam-rec-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    /* Inside expanded Ctrl/FX/Seq panels, controls and action buttons adopt the active tier height */
    .wam-section-controls .wam-select,
    .wam-section-controls input.wam-num-input,
    .wam-section-controls .wam-wave-btn,
    .wam-section-controls .wam-toggle-btn,
    .wam-section-controls .wam-action-btn {
      height: var(--wam-ctrl-h, 44px);
      min-height: var(--wam-ctrl-h, 44px);
    }
    .wam-pattern-row .wam-action-btn {
      min-width: var(--wam-ctrl-h-compact, 28px);
      padding: 0 6px;
    }
    /* ---- Passive inputs (select, number, wave) ---- */
    .wam-select,
    input.wam-num-input,
    .wam-wave-btn {
      background: var(--wam-bg-input, #1a1a1a);
      color: var(--wam-text-ctrl, #888);
      border: 1px solid var(--wam-border-ctrl, #333);
    }
    .wam-select { 
      font-size: var(--wam-font-size-select, 0.72rem);
      padding: 0 5px; 
      min-width: 64px; 
      max-width: 150px; 
    }
    .wam-select:not([data-no-scrub]):not(:disabled) {
      background-image: var(--wam-select-scrub-icon);
      background-repeat: no-repeat;
      background-position: right 4px center;
      background-size: 10px 14px;
      padding-right: 17px;
    }
    .wam-select[data-scrubbing] {
      border-color: var(--slider-accent, var(--wam-accent-default, #0f0)) !important;
      box-shadow: 0 0 0 1px var(--slider-accent, var(--wam-accent-default, #0f0));
      background-image: var(--wam-select-scrub-icon-active);
      color: var(--wam-text-primary, #eef);
    }
    @media (pointer: coarse) {
      .wam-select:not([data-no-scrub]) { touch-action: pan-x; }
      .wam-select:not([data-no-scrub]):not(:disabled) {
        background-size: 11px 15px;
        padding-right: 19px;
      }
    }
    .wam-preset-row .wam-select { min-width: 0; max-width: none; }
    input.wam-num-input {
      padding: 0 5px;
      width: 52px;
      -moz-appearance: textfield;
    }
    input.wam-num-input::-webkit-inner-spin-button,
    input.wam-num-input::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
    .wam-wave-btn { padding: 0 10px; }
    .wam-wave-btn.wam-wave-active {
      color: var(--slider-accent, var(--wam-accent-default, #0f0));
      border-color: var(--slider-accent, var(--wam-accent-default, #0f0));
    }
    /* ---- Neutral toggle buttons (Ctrl / Seq / FX / Mute / Solo) ---- */
    .wam-toggle-btn,
    .wam-mute-btn,
    .wam-solo-btn {
      padding: 0 10px;
      background: transparent;
      color: var(--wam-text-muted, #555);
      border: 1px solid var(--wam-border-ctrl, #333);
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .wam-toggle-btn[data-active] {
      background: color-mix(in srgb, var(--slider-accent, var(--wam-accent-default, #0f0)) 15%, transparent);
      color: var(--slider-accent, var(--wam-accent-default, #0f0));
      border-color: var(--slider-accent, var(--wam-accent-default, #0f0));
    }
    @media (hover: hover) {
      .wam-toggle-btn:hover { color: var(--wam-text-ctrl, #888); border-color: var(--wam-border-ctrl-hover, #555); }
      .wam-toggle-btn[data-active]:hover {
        background: color-mix(in srgb, var(--slider-accent, var(--wam-accent-default, #0f0)) 25%, transparent);
      }
    }
    .wam-mute-btn.wam-muted { background: #a00; color: #fff; border-color: #a00; }
    .wam-solo-btn.wam-soloed { background: #c90; color: #fff; border-color: #c90; }
    /* ---- Accent buttons (action, jam, play) ---- */
    .wam-action-btn,
    .wam-jam-btn,
    .wam-play-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      background: color-mix(in srgb, var(--slider-accent, var(--wam-accent-default, #0f0)) 10%, var(--wam-bg-panel, #111));
      color: var(--slider-accent, var(--wam-accent-default, #0f0));
      border: 1px solid var(--slider-accent, var(--wam-accent-default, #0f0));
      white-space: nowrap;
    }
    .wam-action-btn { padding: 0 12px; }
    .wam-jam-btn    { padding: 0 10px; text-transform: uppercase; letter-spacing: 0.05em;
      /* Touch: none (not manipulation) so a second finger is its own press, not a pinch-zoom
         (iOS ignores user-scalable=no); no text selection / callout on hold. See wireJamPress. */
      touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
    .wam-trigger-led {
      flex: none; width: 8px; height: 8px; margin: 0 2px; align-self: center; border-radius: 50%;
      background: color-mix(in srgb, var(--slider-accent, var(--wam-accent-default, #0f0)) 15%, var(--wam-bg-panel, #111));
      pointer-events: none;
    }
    .wam-trigger-led.wam-trigger-led-on { animation: wam-trigger-led-flash 180ms ease-out; }
    @keyframes wam-trigger-led-flash {
      from { background: var(--slider-accent, var(--wam-accent-default, #0f0)); opacity: var(--led-level, 1);
             box-shadow: 0 0 6px var(--slider-accent, var(--wam-accent-default, #0f0)); }
    }
    /* Modified indicator (selects / toggles): label + select text light up when off-default. */
    .wam-ctrl[data-modified] > label { color: var(--slider-accent, var(--wam-accent-default, #0f0)); }
    select.wam-select[data-modified] { color: var(--slider-accent, var(--wam-accent-default, #0f0)); }
    .wam-play-btn   { padding: 0 14px; letter-spacing: 0.04em; }
    @media (hover: hover) {
      .wam-action-btn:hover,
      .wam-jam-btn:hover,
      .wam-play-btn:hover { background: var(--slider-accent, var(--wam-accent-default, #0f0)); color: var(--wam-accent-contrast, #000); }
    }
    .wam-action-btn:disabled {
      opacity: 0.35;
      cursor: default;
      pointer-events: none;
    }
    .wam-action-btn-danger {
      background: color-mix(in srgb, var(--wam-danger, #c00) 10%, var(--wam-bg-panel, #111));
      color: var(--wam-danger-text, #e66);
      border-color: var(--wam-danger-border, #6f2f2f);
    }
    @media (hover: hover) {
      .wam-action-btn-danger:hover {
        background: #b22;
        border-color: #e55;
        color: #fff;
      }
    }
    .wam-jam-btn.wam-jam-learning {
      background: var(--slider-accent, #0f0);
      color: #000;
      animation: wam-jam-pulse 0.6s ease-in-out infinite alternate;
    }
    @keyframes wam-jam-pulse {
      from { opacity: 1; }
      to   { opacity: 0.5; }
    }
    .wam-play-btn.wam-playing {
      background: color-mix(in srgb, var(--slider-accent, #0f0) 20%, #111);
    }
    /* ---- Record button ---- */
    .wam-rec-btn {
      font-family: monospace;
      font-size: 0.8em;
      height: var(--wam-ctrl-h-strip, 24px);
      min-height: var(--wam-ctrl-h-strip, 24px);
      margin: 0;
      line-height: 1;
      box-sizing: border-box;
      border-radius: 3px;
      cursor: pointer;
      padding: 0 10px;
      background: color-mix(in srgb, #c00 10%, #111);
      color: #c00;
      border: 1px solid #c00;
      white-space: nowrap;
    }
    .wam-rec-btn:hover { background: #c00; color: #fff; }
    .wam-rec-btn.wam-recording {
      background: #c00;
      color: #fff;
      animation: wam-rec-pulse 1s ease-in-out infinite;
    }
    @keyframes wam-rec-pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.6; }
    }
    .wam-rec-timer {
      font-family: monospace;
      font-size: 0.75em;
      color: #c00;
      min-width: 2.5em;
    }
    .wam-rec-video-btn:not(.wam-recording) {
      background: color-mix(in srgb, #c80 10%, #111);
      color: #c80;
      border-color: #c80;
    }
    .wam-rec-video-btn:not(.wam-recording):hover { background: #c80; color: #000; }
    .wam-rec-loop-select {
      width: 100px;
      min-width: 100px;
      padding: 0 2px;
      text-align: center;
    }
    /* ---- Labeled control wrapper ---- */
    .wam-ctrl {
      display: flex;
      flex-direction: column;
      gap: var(--wam-label-gap, 2px);
      min-width: 0;
      flex: 0 1 auto;
    }
    .wam-ctrl-wide { flex: 1 1 170px; min-width: 140px; }
    .wam-ctrl label {
      font-size: var(--wam-font-size-label, 0.62em);
      color: var(--wam-text-muted, #555);
      text-transform: uppercase;
      letter-spacing: 0.05em;
      margin: 0;
    }
    .wam-section-controls .wam-ctrl > label {
      display: flex;
      align-items: center;
      height: var(--wam-label-h, 12px);
      line-height: var(--wam-label-h, 12px);
      white-space: nowrap;
    }
    .wam-ctrl > :nth-child(2) {
      margin-bottom: 0;
    }
    /* ---- Action row ---- */
    .wam-action-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      padding: 6px 10px;
      border-top: 1px solid var(--wam-border-divider, #1e1e1e);
    }
    /* ---- Section visibility ---- */
    [data-hidden] { display: none !important; }
    .wam-section-seq { border-top: 1px solid var(--wam-border-divider, #1d1d1d); }
    .wam-section-seq > .wam-controls {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 6px 8px 8px;
    }
    .wam-section-seq > .wam-controls > .wam-ctrl-bar[data-seq-bar] {
      flex: 0 0 auto;
      width: 100%;
    }
    .wam-section-top[data-hidden] + .wam-section-seq { border-top: none; }
    /* Scope band: its own section after Seq (matches the header's Ctrl / FX / Seq / Scope order) */
    .wam-section-scope { border-top: 1px solid var(--wam-border-divider, #1d1d1d); padding-bottom: 8px; }
    .wam-section-top[data-hidden] + .wam-section-seq[data-hidden] + .wam-section-scope { border-top: none; }
    /* ---- Channel strip (base used by <wam-transport>; instruments add [data-instrument-strip]) ---- */
    .wam-channel-strip {
      display: flex; align-items: center; gap: 5px 8px; flex-wrap: wrap; padding: 4px 10px;
      border-bottom: 1px solid var(--wam-border-divider, #1d1d1d); border-radius: var(--wam-radius-section, 5px) var(--wam-radius-section, 5px) 0 0; overflow: visible;
      position: sticky; top: 0; z-index: 10; background: var(--wam-bg-panel, #141414);
    }
    .wam-strip-name-group { display: flex; align-items: center; gap: 5px; flex: 0 1 150px; min-width: 72px; overflow: hidden; }
    .wam-strip-name {
      font-size: 0.92rem; color: var(--slider-accent, #0f0); text-transform: uppercase;
      letter-spacing: 0.08em; opacity: 0.85; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .wam-strip-chevron { font-size: 0.95rem; color: #555; transition: transform 0.15s ease; line-height: 1; flex-shrink: 0; }
    [data-collapsed] > .wam-channel-strip .wam-strip-chevron { transform: rotate(-90deg); }
    .wam-strip-viz-group { display: flex; align-items: center; gap: 4px; flex: 0 1 68px; max-width: 68px; min-width: 0; overflow: hidden; }
    .wam-strip-viz-group wam-level-meter { flex-shrink: 0; }
    .wam-strip-viz-group wam-waveform { flex: 1 1 0; width: 0; height: var(--wam-btn-h-xs, 20px); min-width: 0; background: #080808; border-radius: var(--wam-radius-ctrl, 2px); }
    /* Load share (Health open): fills toward the song's heaviest track; replaces the waveform. */
    .wam-strip-load {
      flex: 1 1 0; min-width: 34px; height: var(--wam-btn-h-xs, 20px); display: flex; align-items: center; justify-content: center;
      font-size: 0.64rem; font-variant-numeric: tabular-nums; color: var(--wam-text-primary, #d8d8f0);
      border-radius: var(--wam-radius-ctrl, 2px); border: 1px solid var(--wam-border-panel, #2c2c44);
      background: linear-gradient(90deg, rgba(99, 102, 241, 0.55) calc(var(--load, 0) * 100%), var(--wam-bg-well, #080808) 0);
    }
    .wam-strip-load[data-heavy] { background: linear-gradient(90deg, rgba(230, 180, 34, 0.55) calc(var(--load, 0) * 100%), var(--wam-bg-well, #080808) 0); }
    .wam-strip-load ~ wam-waveform { display: none; }
    .wam-strip-jam-group { display: flex; align-items: center; gap: 4px; flex: 0 0 auto; }
    .wam-strip-jam-group:empty { display: none; }
    .wam-strip-mix-group { display: flex; align-items: center; gap: 6px; flex: 1 1 150px; min-width: 120px; }
    .wam-strip-mix-group wam-knob { flex: 0 0 auto; min-width: 38px; gap: 1px; }
    .wam-strip-mix-group wam-knob .wam-knob-svg { width: 30px; height: 30px; }
    .wam-strip-mix-group wam-slider { flex: 0 0 auto; min-width: 72px; }
    .wam-strip-mute-solo-group { display: flex; gap: 4px; flex: 0 0 auto; }
    .wam-strip-nav-group { display: flex; align-items: flex-end; gap: 4px; flex: 0 0 auto; margin-left: auto; }
    .wam-strip-nav-group .wam-ctrl { min-width: auto; }
    .wam-strip-nav-group:empty { display: none; }
    .wam-strip-remove-btn {
      display: inline-flex; align-items: center; justify-content: center;
      font-family: monospace; font-size: 0.72rem; line-height: 1; height: var(--wam-btn-h-xs, 20px); min-height: var(--wam-btn-h-xs, 20px);
      padding: 0 5px; margin: 0 0 0 2px; background: transparent; color: #755;
      border: 1px solid #332426; border-radius: var(--wam-radius-ctrl, 3px); cursor: pointer; flex: 0 0 auto;
    }
    .wam-strip-remove-btn:hover { background: #5a1820; border-color: #c44; color: #fee; }
    .wam-strip-copy-btn {
      display: inline-flex; align-items: center; justify-content: center;
      font-family: monospace; font-size: 0.68rem; line-height: 1; height: var(--wam-btn-h-xs, 20px); min-height: var(--wam-btn-h-xs, 20px);
      width: 22px; padding: 0; margin: 0; background: transparent; color: #789;
      border: 1px solid #2b2d3c; border-radius: var(--wam-radius-ctrl, 3px); cursor: pointer; flex: 0 0 auto;
    }
    .wam-strip-copy-btn:hover { color: #eef; border-color: #68a; background: #1e2438; }
    .wam-strip-drag-handle {
      cursor: grab; color: #555; font-size: 0.72rem; line-height: 1; padding: 0 2px;
      flex: 0 0 auto; user-select: none; -webkit-user-select: none;
    }
    .wam-strip-drag-handle:hover { color: #bbb; }
    .wam-strip-drag-handle:active { cursor: grabbing; }
    .wam-strip-move-group { display: inline-flex; align-items: center; gap: 2px; flex: 0 0 auto; }
    .wam-strip-move-btn {
      display: inline-flex; align-items: center; justify-content: center;
      font-family: monospace; font-size: 0.56rem; line-height: 1;
      width: var(--wam-btn-h-xs, 20px); height: var(--wam-btn-h-xs, 20px); min-height: var(--wam-btn-h-xs, 20px); padding: 0; margin: 0;
      background: transparent; color: #667; border: 1px solid #2b2d3c; border-radius: var(--wam-radius-ctrl, 3px); cursor: pointer;
    }
    .wam-strip-move-btn:hover:not(:disabled) { color: #ddd; border-color: #556; background: #1e2030; }
    .wam-strip-move-btn:disabled { opacity: 0.25; cursor: default; }
    /* ---- Unified slim instrument channel strip (collapsed & expanded share height + column widths) ---- */
    .wam-channel-strip[data-instrument-strip] {
      flex-wrap: wrap; padding: 2px 8px; gap: 2px 6px; min-height: 28px;
      border-left: 3px solid var(--slider-accent, #0f0);
    }
    /* Header row = name · nav (open only) · viz · jam · mute/solo, so the right-side
       performance controls stay aligned across open and collapsed tracks.
       The extra row (vol/pan, ▲▼, copy, ✕) wraps below and only shows when open. */
    .wam-channel-strip[data-instrument-strip] > :not(.wam-strip-extra-group) { flex-shrink: 0; }
    .wam-channel-strip[data-instrument-strip] > .wam-strip-name-group { flex-shrink: 1; }
    .wam-strip-extra-group {
      order: 6;
      display: flex; align-items: center; gap: 6px; flex: 1 0 100%; min-width: 0;
      padding: 2px 0 1px; border-top: 1px solid var(--wam-border-divider, #1d1d1d);
    }
    [data-collapsed] > .wam-channel-strip[data-instrument-strip] .wam-strip-extra-group { display: none; }
    .wam-strip-level-group { display: flex; align-items: center; gap: 10px; flex: 0 0 auto; }
    .wam-strip-extra-group .wam-strip-move-group { margin-left: auto; }
    [data-collapsed] > .wam-channel-strip[data-instrument-strip] {
      border-bottom-color: transparent; border-radius: var(--wam-radius-section, 5px); position: relative;
    }
    [data-collapsed] > .wam-channel-strip[data-instrument-strip] .wam-strip-rename-btn { display: none; }
    /* Section toggles (Ctrl / FX / Seq / Scope) only show on the open track; click the title to open one. */
    [data-collapsed] > .wam-channel-strip[data-instrument-strip] .wam-strip-nav-group { display: none; }
    .wam-channel-strip[data-instrument-strip] .wam-strip-name-group { order: 0; flex: 1 1 80px; width: auto; min-width: 56px; padding-bottom: 0; gap: 4px; overflow: hidden; }
    .wam-channel-strip[data-instrument-strip] .wam-strip-name { font-size: 0.76rem; letter-spacing: 0.06em; opacity: 0.9; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .wam-focused > .wam-channel-strip[data-instrument-strip] .wam-strip-name { opacity: 1; font-weight: 600; }
    .wam-strip-type {
      font-size: 0.58rem; color: #889; background: #ffffff0e; border: 1px solid #ffffff16;
      border-radius: 3px; padding: 0 4px; line-height: 1.35; white-space: nowrap; flex: 0 0 auto;
    }
    .wam-strip-rename-btn {
      display: inline-flex; align-items: center; justify-content: center;
      font-size: 0.62rem; line-height: 1; height: 17px; min-height: 17px; padding: 0 3px; margin: 0;
      background: transparent; border: 1px solid transparent; border-radius: 3px; color: #667;
      cursor: pointer; opacity: 0.45; flex: 0 0 auto; width: auto;
    }
    .wam-strip-name-group:hover .wam-strip-rename-btn { opacity: 0.95; color: #bbb; border-color: #333; }
    input.wam-strip-name-input {
      height: 19px; min-height: 19px; max-width: 120px; padding: 0 4px; margin: 0;
      font-size: 0.72rem; background: #0c0c12; color: #fff; border: 1px solid var(--slider-accent, #0f0); border-radius: 3px;
    }
    .wam-channel-strip[data-instrument-strip] .wam-strip-chevron { font-size: 0.8rem; }
    .wam-channel-strip[data-instrument-strip] .wam-strip-viz-group { order: 2; flex: 0 0 54px; width: 54px; max-width: 54px; min-width: 0; }
    .wam-channel-strip[data-instrument-strip] .wam-strip-viz-group wam-waveform { height: var(--wam-btn-h-xs, 20px); }
    .wam-channel-strip[data-instrument-strip] .wam-strip-jam-group { order: 3; flex: 0 0 74px; width: 74px; gap: 3px; overflow: hidden; }
    .wam-channel-strip[data-instrument-strip] .wam-strip-jam-group:empty { display: flex; visibility: hidden; }
    .wam-channel-strip[data-instrument-strip] .wam-strip-jam-group .wam-jam-btn {
      flex: 1 1 0; width: 0; min-width: 0; height: var(--wam-btn-h-xs, 20px); min-height: var(--wam-btn-h-xs, 20px); padding: 0 5px;
      font-size: 0.66rem; letter-spacing: 0.03em; text-align: center; overflow: hidden; text-overflow: ellipsis;
    }
    .wam-channel-strip[data-instrument-strip] .wam-strip-jam-group[data-jam-slots="4"] { gap: 2px; }
    .wam-channel-strip[data-instrument-strip] .wam-strip-jam-group[data-jam-slots="4"] .wam-jam-btn {
      padding: 0; font-size: 0.6rem; letter-spacing: 0;
    }
    .wam-channel-strip[data-instrument-strip] .wam-strip-mix-group { order: 4; flex: 0 0 auto; min-width: max-content; gap: 6px; }
    .wam-channel-strip[data-instrument-strip] .wam-strip-level-group wam-slider {
      height: var(--wam-btn-h-xs, 20px); min-width: 68px;
    }
    .wam-channel-strip[data-instrument-strip] .wam-strip-mute-solo-group { flex-direction: row; gap: 3px; align-items: center; }
    .wam-channel-strip[data-instrument-strip] .wam-strip-mute-solo-group .wam-ctrl label,
    .wam-channel-strip[data-instrument-strip] .wam-strip-nav-group .wam-ctrl label { display: none; }
    .wam-channel-strip[data-instrument-strip] .wam-mute-btn,
    .wam-channel-strip[data-instrument-strip] .wam-solo-btn {
      min-width: 38px; height: var(--wam-btn-h-xs, 20px); min-height: var(--wam-btn-h-xs, 20px); padding: 0 5px; font-size: 0.64rem; text-align: center;
    }
    .wam-channel-strip[data-instrument-strip] .wam-strip-nav-group {
      order: 1; flex: 0 0 auto; min-width: 0; gap: 3px; margin-left: 0; justify-content: flex-end; align-items: center;
    }
    .wam-channel-strip[data-instrument-strip] .wam-strip-nav-group .wam-toggle-btn {
      height: var(--wam-btn-h-xs, 20px); min-height: var(--wam-btn-h-xs, 20px); padding: 0 6px; font-size: 0.64rem;
    }
    .wam-channel-strip[data-instrument-strip] .wam-strip-remove-btn {
      flex: 0 0 20px; width: 20px; height: var(--wam-btn-h-xs, 20px); min-height: var(--wam-btn-h-xs, 20px); padding: 0; margin: 0; text-align: center;
    }
    [data-no-sequencer] .wam-strip-nav-group .wam-toggle-btn[data-panel="seq"] { display: none; }
    /* Instruments without a scope keep an invisible Scope slot so the toggle columns line up. */
    .wam-strip-nav-group .wam-toggle-btn[data-placeholder] { visibility: hidden; pointer-events: none; }
    @media (pointer: coarse), (max-width: 640px) {
      .wam-channel-strip[data-instrument-strip] { min-height: 36px; padding: 3px 8px; }
      .wam-channel-strip[data-instrument-strip] .wam-strip-name-group { flex: 1 1 64px; width: auto; }
      .wam-channel-strip[data-instrument-strip] .wam-strip-rename-btn { min-width: var(--wam-btn-h-sm, 24px); height: var(--wam-btn-h-sm, 24px); min-height: var(--wam-btn-h-sm, 24px); font-size: 0.75rem; opacity: 0.7; }
      .wam-channel-strip[data-instrument-strip] .wam-strip-viz-group wam-waveform { display: none; }
      .wam-channel-strip[data-instrument-strip] .wam-strip-viz-group { flex: 0 0 auto; min-width: 0; }
      .wam-channel-strip[data-instrument-strip] .wam-strip-jam-group { flex: 0 0 60px; width: 60px; }
      .wam-channel-strip[data-instrument-strip] .wam-strip-jam-group .wam-jam-btn { height: var(--wam-btn-h-md, 28px); min-height: var(--wam-btn-h-md, 28px); font-size: 0.72rem; }
      .wam-channel-strip[data-instrument-strip] .wam-strip-jam-group[data-jam-slots="4"] { flex: 0 0 88px; width: 88px; }
      .wam-channel-strip[data-instrument-strip] .wam-strip-jam-group[data-jam-slots="4"] .wam-jam-btn { font-size: 0.68rem; }
      .wam-channel-strip[data-instrument-strip] .wam-strip-level-group wam-slider {
        height: var(--wam-btn-h-md, 28px); min-width: 78px;
      }
      .wam-channel-strip[data-instrument-strip] .wam-strip-mute-solo-group .wam-mute-btn,
      .wam-channel-strip[data-instrument-strip] .wam-strip-mute-solo-group .wam-solo-btn { height: var(--wam-btn-h-md, 28px); min-height: var(--wam-btn-h-md, 28px); min-width: 42px; font-size: 0.7rem; }
      .wam-channel-strip[data-instrument-strip] .wam-strip-nav-group .wam-toggle-btn { height: var(--wam-btn-h-md, 28px); min-height: var(--wam-btn-h-md, 28px); padding: 0 8px; font-size: 0.7rem; }
      .wam-channel-strip[data-instrument-strip] .wam-strip-remove-btn { width: var(--wam-btn-h-md, 28px); flex: 0 0 var(--wam-btn-h-md, 28px); height: var(--wam-btn-h-md, 28px); min-height: var(--wam-btn-h-md, 28px); font-size: 0.78rem; }
      .wam-channel-strip[data-instrument-strip] .wam-strip-copy-btn { width: var(--wam-btn-h-md, 28px); height: var(--wam-btn-h-md, 28px); min-height: var(--wam-btn-h-md, 28px); font-size: 0.75rem; }
      .wam-channel-strip[data-instrument-strip] .wam-strip-move-btn { width: var(--wam-btn-h-md, 28px); height: var(--wam-btn-h-md, 28px); min-height: var(--wam-btn-h-md, 28px); font-size: 0.68rem; }
      .wam-channel-strip[data-instrument-strip] .wam-strip-jam-group:empty { display: none; }
      [data-collapsed] > .wam-channel-strip[data-instrument-strip] .wam-strip-nav-group,
      [data-collapsed] > .wam-channel-strip[data-instrument-strip] .wam-strip-move-group,
      [data-collapsed] > .wam-channel-strip[data-instrument-strip] .wam-strip-drag-handle { display: none; }
      .wam-preset-actions .wam-action-btn,
      .wam-preset-io-actions .wam-action-btn,
      .wam-preset-row .wam-action-btn {
        height: var(--wam-btn-h-touch, 32px);
        min-height: var(--wam-btn-h-touch, 32px);
      }
      .wam-ctrl-bar .wam-ctrl-bar-label {
        height: var(--wam-ctrl-h-compact, 28px);
        min-height: var(--wam-ctrl-h-compact, 28px);
      }
      .wam-ctrl-bar .wam-ctrl-pill {
        height: var(--wam-btn-h-touch, 32px);
        min-height: var(--wam-btn-h-touch, 32px);
        padding: 0 9px;
        font-size: 0.76em;
      }
      :not([data-collapsed]) > .wam-channel-strip[data-instrument-strip] { flex-wrap: wrap; }
      :not([data-collapsed]) > .wam-channel-strip[data-instrument-strip] .wam-strip-nav-group { width: auto; flex: 0 0 auto; }
      .wam-strip-nav-group .wam-toggle-btn[data-placeholder] { display: none; }
    }
    @media (max-width: 640px) {
      :not([data-collapsed]) > .wam-channel-strip[data-instrument-strip] .wam-strip-nav-group {
        order: 5; flex: 1 0 100%; justify-content: flex-end;
      }
    }
    /* ---- Expanded / collapsed ---- */
    /* Sections are hidden via data-hidden (setAllPanels). data-collapsed only
     drives the chevron rotation above — keeping the two concerns separate */
    [data-no-sequencer] wam-step-seq,
    [data-no-sequencer] .wam-action-row { display: none; }
    /* ---- Tooltips: core rules live in theme-css.js; keep compact min-width for section/control labels ---- */
    .wam-label-text[data-tooltip]::before,
    .wam-ctrl label[data-tooltip]::before,
    .wam-title[data-tooltip]::before {
      min-width: 130px;
      max-width: 220px;
    }
    /* ---- Preset Curation Workbench (ui/controls/preset-curator.js) ---- */
    .wam-action-btn[data-active] {
      border-color: var(--slider-accent, var(--wam-accent-default, #0f0));
      color: var(--slider-accent, var(--wam-accent-default, #0f0));
      background: #1a241a;
    }
    .wam-curate-panel {
      flex: 1 1 100%;
      width: 100%;
      margin-top: 0.35rem;
      padding: 0.45rem 0.55rem;
      background: var(--wam-bg-well, #0d0d0d);
      border: 1px solid var(--wam-border-section, #262626);
      border-radius: 4px;
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
    }
    .wam-curate-panel[hidden] { display: none; }
    .wam-curate-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.3rem;
    }
    .wam-curate-cands {
      display: inline-flex;
      gap: 0.2rem;
      flex-wrap: wrap;
    }
    .wam-curate-cand {
      min-width: var(--wam-btn-h-sm, 24px);
      height: var(--wam-btn-h-sm, 24px);
      padding: 0 0.3rem;
      font-family: monospace;
      font-size: 0.68rem;
      background: #161616;
      color: #888;
      border: 1px solid #2c2c2c;
      border-radius: 3px;
      cursor: pointer;
    }
    .wam-curate-cand[data-visited] { color: #ccc; border-color: #444; }
    .wam-curate-cand[data-active] {
      background: #1c281c;
      color: var(--slider-accent, #0f0);
      border-color: var(--slider-accent, #0f0);
      font-weight: 700;
    }
    .wam-curate-input,
    .wam-curate-tag-input {
      height: 1.55rem !important;
      margin: 0 !important;
      padding: 0 0.4rem !important;
      font-family: monospace;
      font-size: 0.72rem !important;
      background: #141414 !important;
      color: #eee !important;
      border: 1px solid #333 !important;
      border-radius: 3px;
    }
    .wam-curate-input { width: 145px; flex: 0 1 160px; }
    .wam-curate-tag-input { width: 68px; flex: 0 0 68px; }
    .wam-curate-primary { border-color: #2f6f3e !important; color: #8ef5a2 !important; }
    .wam-curate-danger  { border-color: #6f2f2f !important; color: #ff8e8e !important; }
    .wam-curate-status {
      font-family: monospace;
      font-size: 0.65rem;
      color: #8ad88a;
      margin-left: 0.25rem;
    }
    .wam-curate-status[data-error] { color: #ff7a7a; }
    .wam-curate-tags {
      display: flex;
      flex-wrap: wrap;
      gap: 0.22rem;
    }
    .wam-curate-tag {
      padding: 0.08rem 0.38rem;
      font-family: monospace;
      font-size: 0.62rem;
      background: #151515;
      color: #777;
      border: 1px solid #2a2a2a;
      border-radius: 999px;
      cursor: pointer;
    }
    .wam-curate-tag[data-active] {
      background: #1e2b1e;
      color: var(--slider-accent, #0f0);
      border-color: var(--slider-accent, #0f0);
    }
  `;
  document.head.appendChild(s);
}
