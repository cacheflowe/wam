/**
 * Styles for `<wam-piano-roll>` (injected once per page).
 * Matches `<wam-step-seq>` `--seq-color` + `--wam-*` design tokens.
 */
import { injectThemeCSS } from "./theme-css.js";
import { installSelectTouchScrub } from "./drag-control.js";

let injected = false;

export function injectPianoRollCSS() {
  injectThemeCSS();
  installSelectTouchScrub();
  if (injected) return;
  injected = true;
  const s = document.createElement("style");
  s.textContent = `
    wam-piano-roll {
      display: block;
      width: 100%;
      margin-top: 6px;
      font-family: var(--wam-font-mono, monospace);
      font-size: 0.74rem;
      color: var(--wam-text-primary, #c8d0e0);
      user-select: none;
    }
    wam-piano-roll[hidden] {
      display: none !important;
    }
    .wam-pr-scroll {
      overflow: auto;
      max-height: 290px;
      border: 1px solid var(--wam-border-panel, #2b3040);
      border-radius: 4px;
      background: var(--wam-bg-well, #0f1118);
    }
    .wam-pr-grid {
      display: grid;
      grid-template-columns: 44px repeat(16, minmax(22px, 1fr));
      min-width: 396px;
      gap: 1px;
      background: var(--wam-border-divider, #1b202c);
    }
    .wam-pr-corner,
    .wam-pr-step-head,
    .wam-pr-row-lbl {
      position: sticky;
      z-index: 1;
      background: var(--wam-bg-panel, #141824);
      color: var(--wam-text-muted, #8892a8);
      font-size: 0.68rem;
      line-height: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      box-sizing: border-box;
    }
    .wam-pr-corner {
      top: 0;
      left: 0;
      z-index: 3;
      height: 20px;
    }
    .wam-pr-step-head {
      top: 0;
      height: 20px;
      cursor: pointer;
      border: 0;
      padding: 0;
      margin: 0;
    }
    .wam-pr-step-head[data-beat] {
      color: var(--wam-text-secondary, #b7c0d4);
      background: var(--wam-bg-elevated, #181d2b);
    }
    .wam-pr-step-head[data-selected] {
      color: var(--wam-accent-contrast, #111);
      background: var(--seq-color, #e6c229);
      font-weight: bold;
    }
    .wam-pr-step-head[data-playing] {
      box-shadow: inset 0 -2px 0 #fff;
      color: #fff;
    }
    .wam-pr-row-lbl {
      left: 0;
      z-index: 2;
      height: 20px;
      justify-content: flex-end;
      padding: 0 5px;
      border: 0;
      margin: 0;
      cursor: pointer;
      background: var(--wam-bg-surface, #161a26);
      color: var(--wam-text-secondary, #aeb7cb);
    }
    .wam-pr-row-lbl:hover {
      color: #fff;
      background: var(--wam-bg-hover, #202739);
    }
    .wam-pr-row-lbl[data-sharp] {
      background: var(--wam-bg-well, #10131c);
      color: var(--wam-text-muted, #7c859a);
    }
    .wam-pr-cell {
      height: 20px;
      padding: 0;
      margin: 0;
      border: 0;
      background: var(--wam-bg-app, #141720);
      position: relative;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: var(--wam-font-mono, monospace);
      font-size: 0.62rem;
      line-height: 1;
      color: var(--wam-accent-contrast, #0b0e14);
    }
    .wam-pr-cell[data-sharp] {
      background: var(--wam-bg-well, #10131b);
    }
    .wam-pr-cell[data-beat] {
      background: var(--wam-bg-panel, #171b26);
    }
    .wam-pr-cell[data-sharp][data-beat] {
      background: var(--wam-bg-surface, #121620);
    }
    .wam-pr-cell[data-selected-col] {
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--seq-color, #4f8) 38%, transparent);
    }
    .wam-pr-cell[data-playing] {
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.45);
    }
    .wam-pr-cell[data-active] {
      background: var(--seq-color, #4f8) !important;
      opacity: var(--pr-prob, 1);
      color: var(--wam-accent-contrast, #09100b);
      font-weight: bold;
      border-radius: 2px;
      box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.25);
    }
    .wam-pr-cell[data-active][data-accent] {
      box-shadow: inset 0 0 0 2px #fff;
    }
    .wam-pr-cell[data-active][data-locked] {
      border-bottom: 2px solid #fff;
    }
    .wam-pr-cell[data-active][data-has-fx-locks] {
      border-bottom-color: #6cb6ff;
    }
    .wam-pr-cell[data-tail] {
      background: color-mix(in srgb, var(--seq-color, #4f8) 42%, var(--wam-bg-panel, #141824)) !important;
      border-radius: 0 2px 2px 0;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14);
    }
    .wam-pr-badge {
      pointer-events: none;
      font-size: 0.6rem;
      letter-spacing: -0.04em;
    }
    .wam-pr-props {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 10px;
      margin-top: 6px;
      padding: 6px 8px;
      background: var(--wam-bg-panel, #141824);
      border: 1px solid var(--wam-border-panel, #2b3040);
      border-radius: var(--wam-radius-panel, 6px);
    }
    .wam-pr-step-tag {
      font-weight: bold;
      color: var(--seq-color, #4f8);
      font-size: 0.72rem;
      min-width: 44px;
    }
    .wam-pr-prop {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 0.7rem;
      color: var(--wam-text-ctrl, #9ba5ba);
    }
    .wam-pr-props .wam-toggle-btn,
    .wam-pr-props .wam-select {
      height: var(--wam-ctrl-h-compact, 26px);
      min-height: var(--wam-ctrl-h-compact, 26px);
      padding: 0 7px;
      font-size: 0.7rem;
      margin: 0;
    }
    .wam-pr-lock-add[data-kind="ctrl"] {
      border-color: color-mix(in srgb, var(--seq-color, #4f8) 40%, var(--wam-border-ctrl, #333));
      color: color-mix(in srgb, var(--seq-color, #4f8) 80%, #eef);
    }
    .wam-pr-lock-add[data-kind="fx"] {
      border-color: color-mix(in srgb, #6cb6ff 42%, var(--wam-border-ctrl, #333));
      color: #93c9ff;
      background: var(--wam-bg-section-fx, rgba(15, 20, 35, 0.35));
    }
    .wam-pr-prob-range {
      width: 68px;
      margin: 0;
      accent-color: var(--seq-color, #4f8);
    }
    .wam-pr-prob-val {
      min-width: 30px;
      color: var(--wam-text-primary, #d7dfef);
      font-size: 0.68rem;
    }
    .wam-pr-locks {
      flex: 1 1 100%;
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-top: 2px;
      padding: 7px 8px;
      background: var(--wam-bg-well, #0d1018);
      border: 1px solid var(--wam-border-section, #262b3c);
      border-radius: var(--wam-radius-section, 5px);
    }
    .wam-pr-locks[hidden] {
      display: none !important;
    }
    .wam-pr-locks-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .wam-pr-locks-title {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 0.64rem;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--wam-text-muted, #8892a8);
      font-weight: 700;
    }
    .wam-pr-locks-count {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 16px;
      height: 15px;
      padding: 0 4px;
      border-radius: 999px;
      background: #202636;
      color: #c8d3ea;
      font-size: 0.62rem;
      line-height: 1;
    }
    .wam-pr-locks-clear {
      all: unset;
      cursor: pointer;
      padding: 1px 6px;
      border-radius: 3px;
      border: 1px solid #3a2b30;
      background: #1d1418;
      color: #d98888;
      font-size: 0.62rem;
      line-height: 1.3;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .wam-pr-locks-clear:hover {
      border-color: #a64a54;
      color: #ffb3ba;
      background: #2d181e;
    }
    .wam-pr-locks-chips {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 5px 8px;
    }
    .wam-pr-lock-chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      min-height: 24px;
      padding: 2px 6px;
      border-radius: var(--wam-radius-ctrl, 4px);
      background: #161b29;
      border: 1px solid color-mix(in srgb, var(--seq-color, #4f8) 42%, #2b3040);
      font-size: 0.68rem;
      color: var(--wam-text-primary, #d7dfef);
    }
    .wam-pr-lock-chip[data-kind="fx"] {
      background: var(--wam-bg-section-fx, rgba(16, 24, 42, 0.72));
      border-color: color-mix(in srgb, #6cb6ff 45%, var(--wam-border-section-fx, #2a2a3a));
    }
    .wam-pr-lock-kind {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: 14px;
      padding: 0 4px;
      border-radius: 3px;
      font-size: 0.56rem;
      font-weight: 700;
      letter-spacing: 0.06em;
      line-height: 1;
    }
    .wam-pr-lock-kind[data-kind="ctrl"] {
      background: color-mix(in srgb, var(--seq-color, #4f8) 20%, transparent);
      color: var(--seq-color, #4f8);
      border: 1px solid color-mix(in srgb, var(--seq-color, #4f8) 45%, transparent);
    }
    .wam-pr-lock-kind[data-kind="fx"] {
      background: rgba(108, 182, 255, 0.16);
      color: #7dc4ff;
      border: 1px solid rgba(108, 182, 255, 0.45);
    }
    .wam-pr-lock-name {
      color: #dbe4f6;
      font-weight: 600;
    }
    .wam-pr-lock-range {
      width: 64px;
      margin: 0;
      accent-color: var(--seq-color, #4f8);
    }
    .wam-pr-lock-chip[data-kind="fx"] .wam-pr-lock-range {
      accent-color: #6cb6ff;
    }
    .wam-pr-lock-val {
      min-width: 34px;
      color: #9fb0c9;
      font-variant-numeric: tabular-nums;
      text-align: right;
    }
    .wam-pr-lock-rm {
      all: unset;
      cursor: pointer;
      color: #8892a8;
      padding: 0 3px;
      line-height: 1;
      border-radius: 2px;
    }
    .wam-pr-lock-rm:hover {
      color: #ff7a7a;
      background: rgba(255, 90, 90, 0.12);
    }
  `;
  document.head.appendChild(s);
}
