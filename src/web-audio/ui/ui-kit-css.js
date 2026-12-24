/**
 * Shared compact UI kit for drawer panels and other app chrome (not instrument
 * controls, which use controls-css.js). One look for buttons, text fields,
 * segmented toggles and data lists, built only from the theme tokens in
 * theme-css.js, so every theme restyles it.
 *
 *   import { injectUiKitCSS } from "../ui/ui-kit-css.js";
 *   injectUiKitCSS(); // idempotent; call from connectedCallback / _buildUI
 *
 * Classes
 *   .wam-btn                       24px button. data-tone="accent" | "danger" | "ghost"; data-active = pressed
 *   input.wam-input                24px text/search field (element+class beats PicoCSS)
 *   .wam-row                       flex row of controls (wraps); .wam-grow makes a child fill
 *   .wam-grid-2                    full-width 2-column grid of equal buttons; data-span="2" spans a row
 *   .wam-seg > .wam-btn            segmented toggle (one data-active)
 *   .wam-kit-head                  section header: .wam-kit-title (small caps), .wam-kit-count, controls after
 *   .wam-list > .wam-list-row      data list; row: .wam-list-main (.wam-list-name + .wam-list-sub), .wam-list-meta, .wam-list-actions
 *                                  row[data-active] highlights; row[data-clickable] gets hover/cursor.
 *                                  Rows never shrink (flex: none), so long lists scroll instead of overlapping.
 *   .wam-kit-empty / .wam-kit-hint / .wam-kit-status[data-level]
 *
 * Touch (coarse pointer) bumps controls to 32px.
 */
import { injectThemeCSS } from "./theme-css.js";

let _injected = false;

export function injectUiKitCSS() {
  injectThemeCSS();
  if (_injected || typeof document === "undefined") return;
  _injected = true;
  const s = document.createElement("style");
  s.dataset.wamUiKit = "";
  s.textContent = `
    .wam-btn, button.wam-btn, a.wam-btn {
      box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: 4px;
      height: var(--wam-btn-h-sm, 24px); min-height: var(--wam-btn-h-sm, 24px); width: auto; margin: 0; padding: 0 9px;
      font-family: inherit; font-size: .72rem; font-weight: 500; line-height: 1; white-space: nowrap; text-decoration: none;
      background: var(--wam-bg-elevated, #1a1b2a); color: var(--wam-text-primary, #dbe2f4);
      border: 1px solid var(--wam-border-ctrl, #333); border-radius: var(--wam-radius-ctrl, 4px);
      cursor: pointer; box-shadow: none; transition: border-color .12s, background-color .12s, color .12s;
    }
    .wam-btn[data-size="xs"], button.wam-btn[data-size="xs"], a.wam-btn[data-size="xs"] {
      height: var(--wam-btn-h-xs, 20px); min-height: var(--wam-btn-h-xs, 20px); padding: 0 6px; font-size: .66rem;
    }
    .wam-btn[data-size="md"], button.wam-btn[data-size="md"], a.wam-btn[data-size="md"] {
      height: var(--wam-btn-h-md, 28px); min-height: var(--wam-btn-h-md, 28px);
    }
    @media (hover: hover) {
      .wam-btn:hover { border-color: var(--wam-border-ctrl-hover, #555); color: #fff; }
    }
    .wam-btn:focus-visible { outline: 1px solid var(--wam-ui-accent, #818cf8); outline-offset: 1px; }
    .wam-btn:disabled { opacity: .45; cursor: default; }
    .wam-btn[data-active] { background: var(--wam-ui-accent-bg, #2a2060); border-color: var(--wam-ui-accent-border, #9b8dff); color: #fff; }
    .wam-btn[data-tone="instrument"] {
      background: color-mix(in srgb, var(--slider-accent, var(--wam-accent-default, #0f0)) 10%, var(--wam-bg-panel, #111));
      color: var(--slider-accent, var(--wam-accent-default, #0f0));
      border-color: var(--slider-accent, var(--wam-accent-default, #0f0));
    }
    @media (hover: hover) {
      .wam-btn[data-tone="instrument"]:hover {
        background: var(--slider-accent, var(--wam-accent-default, #0f0));
        color: var(--wam-accent-contrast, #000);
      }
    }
    .wam-btn[data-variant="pill"] {
      background: var(--wam-bg-pill, #14161e);
      color: var(--wam-text-pill, #7c8499);
      border-color: var(--wam-border-ctrl, #333);
    }
    @media (hover: hover) {
      .wam-btn[data-variant="pill"]:hover {
        border-color: var(--wam-border-ctrl-hover, #556);
        color: var(--wam-text-pill-hover, #cfd6e8);
      }
    }
    .wam-btn[data-variant="pill"][data-open],
    .wam-btn[data-variant="pill"][data-active] {
      border-color: var(--slider-accent, var(--wam-accent-default, #0f0));
      color: var(--slider-accent, var(--wam-accent-default, #0f0));
      background: color-mix(in srgb, var(--slider-accent, var(--wam-accent-default, #0f0)) 14%, var(--wam-bg-panel, #111));
    }
    .wam-btn[data-tone="accent"] {
      background: color-mix(in srgb, var(--wam-ui-accent, #818cf8) 18%, var(--wam-bg-elevated, #1a1b2a));
      border-color: color-mix(in srgb, var(--wam-ui-accent, #818cf8) 55%, transparent); color: #fff;
    }
    @media (hover: hover) {
      .wam-btn[data-tone="accent"]:hover { border-color: var(--wam-ui-accent-border, #9b8dff); }
    }
    .wam-btn[data-tone="danger"] { background: transparent; color: var(--wam-danger-text, #e66); border-color: var(--wam-danger-border, #6f2f2f); }
    @media (hover: hover) {
      .wam-btn[data-tone="danger"]:hover { border-color: var(--wam-danger-text, #e66); }
    }
    .wam-btn[data-tone="ghost"] { background: transparent; border-color: transparent; color: var(--wam-text-secondary, #9aa3c2); }
    @media (hover: hover) {
      .wam-btn[data-tone="ghost"]:hover { color: #fff; border-color: var(--wam-border-ctrl, #333); }
    }
    .wam-btn[hidden] { display: none; }

    input.wam-input {
      box-sizing: border-box; height: var(--wam-btn-h-sm, 24px); min-height: var(--wam-btn-h-sm, 24px); width: auto; min-width: 0; margin: 0; padding: 0 8px;
      font-family: inherit; font-size: .74rem; line-height: 1;
      background: var(--wam-bg-input, #1a1a1a); color: var(--wam-text-primary, #dbe2f4);
      border: 1px solid var(--wam-border-ctrl, #333); border-radius: var(--wam-radius-ctrl, 4px); box-shadow: none;
    }
    input.wam-input::placeholder { color: var(--wam-text-secondary, #9aa3c2); opacity: .6; }
    input.wam-input:focus { border-color: var(--wam-ui-accent-border, #9b8dff); box-shadow: none; outline: none; }

    .wam-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
    .wam-row > .wam-grow { flex: 1 1 140px; }
    .wam-grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px; }
    .wam-grid-2 > .wam-btn { width: 100%; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .wam-grid-2 > [data-span="2"] { grid-column: 1 / -1; }

    .wam-seg { display: inline-flex; flex: none; }
    .wam-seg > .wam-btn { border-radius: 0; margin-left: -1px; padding: 0 7px; font-size: .68rem; }
    .wam-seg > .wam-btn:first-child { margin-left: 0; border-radius: var(--wam-radius-ctrl, 4px) 0 0 var(--wam-radius-ctrl, 4px); }
    .wam-seg > .wam-btn:last-child { border-radius: 0 var(--wam-radius-ctrl, 4px) var(--wam-radius-ctrl, 4px) 0; }
    .wam-seg > .wam-btn[data-active] { position: relative; z-index: 1; }

    .wam-kit-head { display: flex; align-items: center; gap: 6px; margin: 0 0 4px; min-height: 24px; }
    .wam-kit-title {
      margin: 0; font-size: .64rem; font-weight: 600; text-transform: uppercase; letter-spacing: .07em;
      color: var(--wam-text-secondary, #9aa3c2);
    }
    .wam-kit-count { font-size: .64rem; color: var(--wam-text-secondary, #9aa3c2); opacity: .7; font-variant-numeric: tabular-nums; }
    .wam-kit-head > .wam-seg, .wam-kit-head > .wam-kit-end { margin-left: auto; }

    .wam-list {
      display: flex; flex-direction: column; max-height: 46vh; overflow-y: auto;
      border: 1px solid var(--wam-border-ctrl, #333); border-radius: var(--wam-radius-ctrl, 4px);
      background: var(--wam-bg-well, #0d0d0d);
    }
    .wam-list-row {
      /* flex: none: the list is a scrolling flex column with a max-height, so rows
         would otherwise shrink below their content and the two text lines overlap. */
      position: relative; flex: none; display: flex; align-items: center; gap: 8px; min-height: 30px; padding: 4px 6px 4px 9px;
      line-height: 1.25;
      border-bottom: 1px solid color-mix(in srgb, var(--wam-border-ctrl, #333) 55%, transparent);
      font-size: .76rem; color: var(--wam-text-primary, #dbe2f4);
    }
    .wam-list-row:last-child { border-bottom: 0; }
    .wam-list-row[data-clickable] { cursor: pointer; }
    @media (hover: hover) {
      .wam-list-row[data-clickable]:hover { background: var(--wam-bg-hover, #25283d); }
    }
    .wam-list-row[data-clickable]:active { background: color-mix(in srgb, var(--wam-ui-accent, #818cf8) 24%, transparent); }
    .wam-list-row[data-active] { background: color-mix(in srgb, var(--wam-ui-accent, #818cf8) 14%, transparent); }
    .wam-list-row[data-active]::before {
      content: ""; position: absolute; left: 0; top: 3px; bottom: 3px; width: 3px; border-radius: 2px;
      background: var(--wam-ui-accent, #818cf8);
    }
    .wam-list-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .wam-list-name { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; line-height: 1.25; }
    .wam-list-row[data-active] .wam-list-name { color: #fff; }
    .wam-list-sub, .wam-list-meta {
      font-size: .66rem; color: var(--wam-text-secondary, #9aa3c2); font-variant-numeric: tabular-nums;
      display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 1.25;
    }
    .wam-list-meta { flex: none; text-align: right; }
    .wam-list-actions { flex: none; display: inline-flex; gap: 3px; }
    .wam-list-actions .wam-btn { height: var(--wam-btn-h-xs, 20px); min-height: var(--wam-btn-h-xs, 20px); padding: 0 6px; font-size: .68rem; }

    /* Styled toggle-pill checkbox wrapper: <label class="wam-check"><input type="checkbox"> Label</label> */
    .wam-check {
      display: inline-flex; flex-direction: row; align-items: center; gap: 7px; margin: 0;
      font-size: .74rem; line-height: 1.25; color: var(--wam-text-primary, #dbe2f4);
      cursor: pointer; user-select: none; -webkit-user-select: none; touch-action: manipulation;
    }
    .wam-check > input[type="checkbox"] {
      appearance: none; -webkit-appearance: none; position: relative; flex: 0 0 auto;
      width: 26px; height: 14px; min-width: 26px; min-height: 14px; margin: 0; padding: 0;
      border-radius: var(--wam-radius-ctrl, 3px); border: 1px solid var(--wam-border-ctrl, #333);
      background: var(--wam-bg-well, #0d0d0d); background-image: none; box-shadow: none;
      cursor: pointer; transition: background-color .12s, border-color .12s;
    }
    .wam-check > input[type="checkbox"]::after {
      content: ""; position: absolute; top: 2px; left: 2px; width: 10px; height: 8px; border-radius: 1px;
      background: var(--wam-text-muted, #667); transition: transform .12s, background-color .12s;
    }
    @media (hover: hover) {
      .wam-check > input[type="checkbox"]:hover { border-color: var(--wam-border-ctrl-hover, #555); }
    }
    .wam-check > input[type="checkbox"]:checked {
      background: color-mix(in srgb, var(--slider-accent, var(--wam-ui-accent, #818cf8)) 28%, var(--wam-bg-well, #0d0d0d));
      border-color: var(--slider-accent, var(--wam-ui-accent, #818cf8));
    }
    .wam-check > input[type="checkbox"]:checked::after {
      transform: translateX(10px);
      background: var(--slider-accent, var(--wam-ui-accent, #818cf8));
    }
    .wam-check > input[type="checkbox"]:focus-visible {
      outline: 1px solid var(--slider-accent, var(--wam-ui-accent, #818cf8)); outline-offset: 1px;
    }
    .wam-check-compact {
      gap: 5px; font-size: .66rem; color: var(--wam-text-secondary, #9aa3c2);
    }

    .wam-kit-empty { padding: 8px 9px; font-size: .74rem; font-style: italic; color: var(--wam-text-secondary, #9aa3c2); opacity: .7; }
    .wam-kit-hint { margin: 0; font-size: .7rem; color: var(--wam-text-secondary, #9aa3c2); opacity: .8; }
    .wam-kit-status { font-size: .72rem; color: #4f8; }
    .wam-kit-status[data-level="error"] { color: var(--wam-danger-text, #e66); }
    .wam-kit-status[hidden] { display: none; }

    @media (pointer: coarse) {
      .wam-btn, button.wam-btn, a.wam-btn, input.wam-input { height: var(--wam-btn-h-touch, 32px); min-height: var(--wam-btn-h-touch, 32px); }
      .wam-list-row { min-height: 40px; }
      .wam-list-actions .wam-btn { height: var(--wam-btn-h-touch, 32px); min-height: var(--wam-btn-h-touch, 32px); padding: 0 9px; }
    }
  `;
  document.head.appendChild(s);
}
