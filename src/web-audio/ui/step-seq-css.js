import { injectThemeCSS } from "./theme-css.js";
import { injectUiKitCSS } from "./ui-kit-css.js";

let cssInjected = false;

/** Inject shared CSS for `<wam-step-seq>` once per document. */
export function injectStepSeqCSS() {
  injectThemeCSS();
  injectUiKitCSS();
  if (cssInjected) return;
  cssInjected = true;
  const style = document.createElement("style");
  style.textContent = /* css */ `
    wam-step-seq {
      display: grid;
      grid-template-columns: repeat(var(--seq-cols, 16), 1fr);
      gap: 6px 4px;
    }
    wam-step-seq .wass-step {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 3px;
      min-width: 0;
      padding: 4px 2px;
      border-radius: 4px;
      transition: background 0.05s;
    }
    wam-step-seq .wass-step[data-beat] {
      background: color-mix(in srgb, var(--seq-color, var(--wam-accent-default, #0f0)) 7%, var(--wam-bg-elevated, rgba(255, 255, 255, 0.04)));
      box-shadow: inset 0 2px 0 color-mix(in srgb, var(--seq-color, var(--wam-accent-default, #0f0)) 45%, transparent);
    }
    wam-step-seq .wass-step[data-beat] .wass-num {
      opacity: 0.95;
      font-weight: 700;
      color: var(--seq-color, var(--wam-accent-default, #0f0));
    }
    wam-step-seq .wass-step.wass-active {
      background: color-mix(in srgb, var(--seq-color, #0f0) 25%, transparent);
    }
    wam-step-seq .wass-step[hidden] { display: none; }
    /* Bar tabs for 32/64-step patterns: one bar of 16 is shown at a time. */
    wam-step-seq .wass-bars {
      grid-column: 1 / -1;
      display: flex; align-items: center; gap: 4px; flex-wrap: wrap;
    }
    wam-step-seq .wass-bar, wam-step-seq .wass-follow {
      position: relative; margin: 0; width: auto; min-width: 30px; height: var(--wam-btn-h-xs, 20px); min-height: var(--wam-btn-h-xs, 20px); padding: 0 8px;
      font-size: 0.66rem; line-height: 1; cursor: pointer;
      background: var(--wam-bg-elevated, #1a1a2e); color: var(--wam-text-secondary, #9a9ac0);
      border: 1px solid var(--wam-border-ctrl, #3a3a5a); border-radius: var(--wam-radius-ctrl, 4px);
    }
    wam-step-seq .wass-bar[data-active] {
      color: var(--wam-accent-contrast, #111); font-weight: 600;
      background: var(--seq-color, var(--wam-accent-default, #0f0)); border-color: var(--seq-color, var(--wam-accent-default, #0f0));
    }
    /* Bar has active steps (dot), bar holds the playhead (underline). */
    wam-step-seq .wass-bar[data-has]::after {
      content: ""; position: absolute; top: 2px; right: 3px; width: 4px; height: 4px; border-radius: 50%;
      background: currentColor; opacity: .7;
    }
    wam-step-seq .wass-bar[data-playing] { box-shadow: inset 0 -2px 0 var(--seq-color, var(--wam-accent-default, #0f0)); }
    wam-step-seq .wass-follow { margin-left: auto; }
    wam-step-seq .wass-follow[data-active] { color: #fff; border-color: var(--seq-color, var(--wam-accent-default, #0f0)); }
    @media (pointer: coarse) {
      wam-step-seq .wass-bar, wam-step-seq .wass-follow { height: var(--wam-btn-h-touch, 32px); min-height: var(--wam-btn-h-touch, 32px); min-width: 40px; }
    }
    wam-step-seq .wass-num {
      font-size: 0.6rem;
      opacity: 0.5;
      line-height: 1;
    }
    wam-step-seq .wass-on {
      background: none;
      border: 1px solid color-mix(in srgb, var(--seq-color, #0f0) 50%, transparent);
      color: color-mix(in srgb, var(--seq-color, #0f0) 50%, transparent);
      width: 100%;
      height: var(--wam-btn-h-sm, 24px);
      min-height: var(--wam-btn-h-sm, 24px);
      font-size: 0.7rem;
      cursor: pointer;
      padding: 0;
      line-height: 1;
      transition: all 0.1s;
    }
    wam-step-seq .wass-on.on {
      background: var(--seq-color, var(--wam-accent-default, #0f0));
      border-color: var(--seq-color, var(--wam-accent-default, #0f0));
      color: var(--wam-accent-contrast, #111);
    }
    wam-step-seq .wass-note {
      font-size: 0.6rem;
      width: 100%;
      min-width: 0;
      background: var(--wam-bg-input, #222);
      color: var(--wam-text-primary, #ccc);
      border: 1px solid var(--wam-border-ctrl, #444);
      border-radius: 2px;
      padding: 1px 2px;
    }
    wam-step-seq .wass-accent {
      width: 100%;
      height: var(--wam-btn-h-xs, 20px);
      min-height: var(--wam-btn-h-xs, 20px);
      justify-content: center;
      gap: 3px;
      font-size: 0.54rem;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      --slider-accent: var(--seq-color, var(--wam-accent-default, #0f0));
    }
    wam-step-seq .wass-accent > input[type="checkbox"] {
      width: 20px;
      height: 12px;
      min-width: 20px;
      min-height: 12px;
    }
    wam-step-seq .wass-accent > input[type="checkbox"]::after {
      width: 8px;
      height: 6px;
    }
    wam-step-seq .wass-accent > input[type="checkbox"]:checked::after {
      transform: translateX(6px);
    }
    wam-step-seq .wass-probability,
    wam-step-seq .wass-ratchet {
      display: flex;
      align-items: center;
      gap: 2px;
      font-size: 0.55rem;
      opacity: 0.92;
      width: 100%;
      min-width: 0;
    }
    wam-step-seq .wass-probability wam-slider,
    wam-step-seq .wass-ratchet wam-slider {
      width: 100%;
      padding: 0 3px;
      gap: 2px;
      font-size: 0.56rem;
      --slider-accent: var(--seq-color, #0f0);
    }
    wam-step-seq .wass-probability wam-slider .wam-bpm-label,
    wam-step-seq .wass-ratchet wam-slider .wam-bpm-label {
      font-size: 0.78em;
      letter-spacing: 0.02em;
    }
    wam-step-seq .wass-conditions {
      font-size: 0.55rem;
      width: 100%;
      min-width: 0;
      background: var(--wam-bg-input, #222);
      color: var(--wam-text-primary, #ccc);
      border: 1px solid var(--wam-border-ctrl, #444);
      border-radius: 2px;
      padding: 1px 2px;
      opacity: 0.7;
    }
    wam-step-seq .wass-pattern-controls {
      grid-column: 1 / -1;
      display: flex;
      gap: 12px;
      padding: 8px 4px;
      border-top: 1px solid var(--wam-border-divider, #333);
      flex-wrap: wrap;
      align-items: center;
      font-size: 0.65rem;
      opacity: 0.8;
    }
    wam-step-seq .wass-pattern-control {
      display: flex;
      align-items: center;
      gap: 4px;
      white-space: nowrap;
    }
    wam-step-seq .wass-pattern-control label {
      opacity: 0.7;
    }
    wam-step-seq .wass-pattern-control input,
    wam-step-seq .wass-pattern-control select {
      font-size: 0.65rem;
      padding: 2px 4px;
      background: var(--wam-bg-input, #222);
      color: var(--wam-text-primary, #ccc);
      border: 1px solid var(--wam-border-ctrl, #444);
      border-radius: 2px;
    }
    wam-step-seq .wass-rand-btn {
      font-family: var(--wam-font-mono, monospace);
      font-size: 0.65rem;
      padding: 2px 8px;
      height: 20px;
      box-sizing: border-box;
      background: var(--wam-bg-input, #222);
      color: var(--seq-color, var(--wam-accent-default, #0f0));
      border: 1px solid var(--seq-color, var(--wam-accent-default, #0f0));
      border-radius: 3px;
      cursor: pointer;
    }
    wam-step-seq .wass-rand-btn:hover {
      background: var(--seq-color, var(--wam-accent-default, #0f0));
      color: var(--wam-accent-contrast, #000);
    }
    wam-step-seq .wass-rand-row {
      grid-column: 1 / -1;
      display: flex;
      padding: 6px 4px;
      border-top: 1px solid var(--wam-border-divider, #333);
    }
    /* Compact mode: hide everything but the step number + on/off toggle,
       so cells stay legible at 8 (or even 16) per row on a narrow screen. */
    wam-step-seq[data-compact] .wass-note,
    wam-step-seq[data-compact] .wass-accent,
    wam-step-seq[data-compact] .wass-probability,
    wam-step-seq[data-compact] .wass-ratchet,
    wam-step-seq[data-compact] .wass-conditions {
      display: none;
    }
    wam-step-seq[data-compact] .wass-step {
      padding: 2px 1px;
      gap: 1px;
    }
  `;
  document.head.appendChild(style);
}
