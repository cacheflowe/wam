import { MIDI_HEAD_CSS } from "./midi-head.js";
import { injectThemeCSS } from "./theme-css.js";
/**
 * Injected CSS for `<wam-launchkey-map>`. Kept separate so `launchkey-map.js`
 * stays small and focused on state sync and pointer interaction. Shares header,
 * tabs, chips, info sub-bar, chassis frame, 8+side grid, and mini-dials from
 * `ui/midi-head.js`.
 */
const LAUNCHKEY_MAP_CSS = /* css */ `
  wam-launchkey-map {
    user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
    --wam-midi-dial: #38bdf8;
  }

  .wam-lk-device {
    display: flex; flex-direction: column; gap: 6px;
  }

  .wam-lk-pad {
    all: unset; box-sizing: border-box; cursor: pointer; touch-action: manipulation;
    min-height: 34px; padding: 2px 3px; border-radius: var(--wam-radius-ctrl, 4px);
    border: 1px solid var(--wam-border-ctrl, #333344); background: var(--wam-bg-elevated, #1d1d27); color: var(--wam-text-primary, #c8c8e0);
    display: flex; flex-direction: column; align-items: center; justify-content: center;
    text-align: center; position: relative; overflow: hidden; transition: background 60ms, border-color 60ms;
  }
  .wam-lk-pad:hover { border-color: #778; }
  .wam-lk-pad[data-empty] { opacity: 0.28; cursor: default; }
  .wam-lk-pad[data-active] {
    background: color-mix(in srgb, var(--lk-c, #38bdf8) 38%, #1d1d27);
    border-color: color-mix(in srgb, var(--lk-c, #38bdf8) 80%, #fff); color: #fff;
  }
  .wam-lk-pad[data-focused] { box-shadow: inset 0 0 0 1px #fff; }
  .wam-lk-pad[data-in-window]::before {
    content: ""; position: absolute; top: 0; left: 0; right: 0; height: 2px; background: #fff; opacity: 0.85;
  }
  .wam-lk-pad[data-muted] { opacity: 0.42; border-color: #933; }
  .wam-lk-pad[data-playing] { background: var(--lk-c, #38bdf8); color: #111; border-color: #fff; }
  .wam-lk-pad[data-held], .wam-lk-pad[data-latched] {
    background: #fff; color: #111; border-color: #facc15;
    box-shadow: 0 0 0 1px #facc15;
  }
  .wam-lk-plabel { font-size: 0.56rem; font-weight: 600; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wam-lk-psub { font-size: 0.53rem; opacity: 0.85; line-height: 1; }

  .wam-lk-btn {
    all: unset; box-sizing: border-box; cursor: pointer; touch-action: manipulation;
    min-height: 24px; padding: 1px 3px; border-radius: var(--wam-radius-ctrl, 4px);
    border: 1px solid var(--wam-border-ctrl, #333344); background: var(--wam-bg-elevated, #1d1d27); color: var(--wam-text-primary, #c8c8e0);
    display: flex; align-items: center; justify-content: center; text-align: center;
    font-size: 0.56rem; font-weight: 600;
  }
  .wam-lk-btn:hover { border-color: #778; }
  .wam-lk-btn[data-lit="green"] { background: #1f5f2a; border-color: #3c9a4b; color: #fff; }
  .wam-lk-btn[data-lit="red"] { background: #6b1d1d; border-color: #ef4444; color: #fff; }
  .wam-lk-btn[data-lit="cyan"] { background: #164e63; border-color: #38bdf8; color: #fff; }

  /* 25-key mini-keyboard styles live in ui/piano-keys.js (<wam-piano-keys>). */

  @media (max-width: 640px) {
    .wam-lk-pad { min-height: 36px; }
  }
  @container wam-midi (min-width: 600px) {
    .wam-lk-pad { min-height: 60px; padding: 6px; }
    .wam-lk-plabel { font-size: 0.76rem; }
    .wam-lk-psub { font-size: 0.68rem; }
    .wam-lk-btn { min-height: 36px; font-size: 0.72rem; }
    wam-piano-keys .wam-lk-keys { height: 110px; }
    .wam-lk-wkey { font-size: 0.68rem; padding-bottom: 5px; }
  }
  @container wam-midi (min-width: 900px) {
    .wam-lk-pad { min-height: 82px; padding: 8px; }
    .wam-lk-plabel { font-size: 0.86rem; }
    .wam-lk-psub { font-size: 0.78rem; }
    .wam-lk-btn { min-height: 44px; font-size: 0.78rem; }
    wam-piano-keys .wam-lk-keys { height: 150px; }
  }
`;

let cssInjected = false;

export function injectLaunchkeyMapCSS() {
  injectThemeCSS();
  if (cssInjected) return;
  cssInjected = true;
  const style = document.createElement("style");
  style.textContent = MIDI_HEAD_CSS + LAUNCHKEY_MAP_CSS;
  document.head.appendChild(style);
}
