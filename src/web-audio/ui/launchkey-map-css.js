/**
 * Injected CSS for `<wam-launchkey-map>` — kept separate so `launchkey-map.js`
 * stays small and focused on state sync and pointer interaction.
 */
const LAUNCHKEY_MAP_CSS = /* css */ `
  wam-launchkey-map {
    display: block; font-size: 0.68rem; line-height: 1.25; color: #c8c8e0;
    margin-top: 12px; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
  }
  .wam-lk-head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; margin-bottom: 4px; }
  .wam-lk-title { font-weight: 600; color: #fff; }
  .wam-lk-badge {
    font-size: 0.6rem; padding: 1px 6px; border-radius: 8px;
    background: #1d1d28; border: 1px solid #323244; color: #9a9ab8;
  }
  .wam-lk-badge[data-on] { color: #7d7; border-color: #2f6c3d; background: #142a1b; }

  .wam-lk-modes { display: inline-flex; margin-left: auto; }
  .wam-lk-chip {
    all: unset; box-sizing: border-box; cursor: pointer; touch-action: manipulation;
    font: inherit; font-size: 0.6rem; font-weight: 600; padding: 2px 6px;
    border: 1px solid #333345; background: #1d1d28; color: #b8b8d0;
  }
  .wam-lk-modes .wam-lk-chip:first-child { border-radius: 3px 0 0 3px; }
  .wam-lk-modes .wam-lk-chip:last-child { border-radius: 0 3px 3px 0; border-left: 0; }
  .wam-lk-modes .wam-lk-chip:not(:first-child):not(:last-child) { border-left: 0; }
  .wam-lk-chip[data-active] { background: #38bdf8; border-color: #38bdf8; color: #111; }
  .wam-lk-chip-pill { border-radius: 3px; }
  .wam-lk-chip-pill[data-rec][data-active] { background: #ef4444; border-color: #ef4444; color: #fff; }
  .wam-lk-chip-pill[data-snap][data-active] { background: #22c55e; border-color: #22c55e; color: #111; }

  .wam-lk-sub {
    display: flex; align-items: center; justify-content: space-between; gap: 6px;
    font-size: 0.61rem; color: #9a9ab8; margin-bottom: 5px; flex-wrap: wrap;
  }
  .wam-lk-oct { display: inline-flex; align-items: center; gap: 3px; }
  .wam-lk-oct-btn { padding: 1px 6px; border-radius: 3px; }

  .wam-lk-device {
    display: flex; flex-direction: column; gap: 6px;
    background: #15151d; border: 1px solid #2a2a3a; border-radius: 8px; padding: 7px 6px;
  }
  .wam-lk-grid {
    display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)) 52px; gap: 4px 3px; align-items: center;
  }

  .wam-lk-knob {
    display: flex; flex-direction: column; align-items: center; gap: 1px; min-width: 0;
    text-align: center; cursor: ns-resize; touch-action: none;
  }
  .wam-lk-dial {
    width: 24px; height: 24px; border-radius: 50%; position: relative;
    background: conic-gradient(from 225deg, #38bdf8 calc(var(--v, 0) * 270deg), #34343f 0 270deg, transparent 0);
  }
  .wam-lk-dial::after { content: ""; position: absolute; inset: 4px; border-radius: 50%; background: #1d1d27; }
  .wam-lk-klabel, .wam-lk-kval { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wam-lk-klabel { font-size: 0.58rem; color: #b8b8d0; }
  .wam-lk-kval { font-size: 0.56rem; opacity: 0.7; font-variant-numeric: tabular-nums; }

  .wam-lk-pad {
    all: unset; box-sizing: border-box; cursor: pointer; touch-action: manipulation;
    min-height: 34px; padding: 2px 3px; border-radius: 4px;
    border: 1px solid #333342; background: #1d1d27; color: #c8c8e0;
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

  .wam-lk-side { display: flex; flex-direction: column; gap: 3px; justify-content: center; }
  .wam-lk-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; }
  .wam-lk-btn {
    all: unset; box-sizing: border-box; cursor: pointer; touch-action: manipulation;
    min-height: 22px; padding: 1px 3px; border-radius: 4px;
    border: 1px solid #333342; background: #1d1d27; color: #c8c8e0;
    display: flex; align-items: center; justify-content: center; text-align: center;
    font-size: 0.56rem; font-weight: 600;
  }
  .wam-lk-btn:hover { border-color: #778; }
  .wam-lk-btn[data-lit="green"] { background: #1f5f2a; border-color: #3c9a4b; color: #fff; }
  .wam-lk-btn[data-lit="red"] { background: #6b1d1d; border-color: #ef4444; color: #fff; }
  .wam-lk-btn[data-lit="cyan"] { background: #164e63; border-color: #38bdf8; color: #fff; }

  /* 25-key 2-octave mini-keyboard */
  .wam-lk-keys { position: relative; height: 48px; margin-top: 2px; border-radius: 4px; overflow: hidden; }
  .wam-lk-whites { display: grid; grid-template-columns: repeat(15, minmax(0, 1fr)); gap: 2px; height: 100%; }
  .wam-lk-wkey {
    all: unset; box-sizing: border-box; cursor: pointer; touch-action: manipulation;
    height: 100%; background: #d6d9e6; color: #222; border-radius: 0 0 3px 3px;
    display: flex; align-items: flex-end; justify-content: center; padding-bottom: 2px;
    font-size: 0.5rem; font-weight: 600;
  }
  .wam-lk-wkey[data-c] { background: #eef1fa; }
  .wam-lk-wkey[data-pressed] { background: #38bdf8; color: #111; }
  .wam-lk-bkey {
    all: unset; box-sizing: border-box; cursor: pointer; touch-action: manipulation;
    position: absolute; top: 0; height: 60%; width: 4.5%; transform: translateX(-50%);
    background: #14151e; border: 1px solid #2d3042; border-radius: 0 0 3px 3px; z-index: 2;
  }
  .wam-lk-bkey[data-pressed] { background: #38bdf8; border-color: #fff; }

  @media (max-width: 640px) {
    .wam-lk-grid { grid-template-columns: repeat(8, minmax(0, 1fr)) 44px; }
    .wam-lk-pad { min-height: 36px; }
    .wam-lk-keys { height: 54px; }
    .wam-lk-chip { padding: 4px 7px; }
  }
`;

let cssInjected = false;

export function injectLaunchkeyMapCSS() {
  if (cssInjected) return;
  cssInjected = true;
  const style = document.createElement("style");
  style.textContent = LAUNCHKEY_MAP_CSS;
  document.head.appendChild(style);
}
