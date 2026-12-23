import { injectThemeCSS } from "./theme-css.js";

/**
 * Shared style injection for `<wam-mixer>` (`ui/mixer-panel.js`).
 */
let cssInjected = false;

export function injectMixerCSS() {
  injectThemeCSS();
  if (cssInjected || typeof document === "undefined") return;
  cssInjected = true;
  const style = document.createElement("style");
  style.id = "wam-mixer-css";
  style.textContent = /* css */ `
    wam-mixer {
      display: block;
      background: var(--wam-bg-surface, #12131c);
      border: 1px solid var(--wam-border-panel, #26283a);
      border-radius: var(--wam-radius-panel, 7px);
      padding: 8px 10px;
      color: var(--wam-text-primary, #d8d8ec);
      font-size: 0.7rem;
      user-select: none;
      -webkit-user-select: none;
    }
    .wam-mix-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px 10px;
      margin-bottom: 8px;
      padding-bottom: 6px;
      border-bottom: 1px solid var(--wam-border-divider, #222436);
    }
    .wam-mix-title { font-weight: 700; color: var(--wam-text-primary, #fff); letter-spacing: 0.03em; }
    .wam-mix-trim { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
    .wam-mix-trim-label { font-size: 0.65rem; color: var(--wam-text-secondary, #9898b8); margin-right: 2px; }
    .wam-mix-trim-btn {
      all: unset;
      box-sizing: border-box;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      height: var(--wam-btn-h-xs, 20px);
      min-height: var(--wam-btn-h-xs, 20px);
      cursor: pointer;
      padding: 0 6px;
      border-radius: var(--wam-radius-ctrl, 4px);
      border: 1px solid var(--wam-border-ctrl, #343852);
      background: var(--wam-bg-elevated, #1c1e2e);
      color: var(--wam-text-primary, #d8d8f0);
      font-size: 0.64rem;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      touch-action: manipulation;
    }
    .wam-mix-trim-btn:hover { background: var(--wam-bg-hover, #282c42); border-color: var(--wam-border-ctrl-hover, #5b6390); color: #fff; }
    wam-slider.wam-mix-trim-range { width: 78px; height: var(--wam-btn-h-sm, 24px); margin: 0 2px; }
    .wam-mix-strips {
      display: flex;
      gap: 6px;
      overflow-x: auto;
      overflow-y: hidden;
      -webkit-overflow-scrolling: touch;
      overscroll-behavior-x: contain;
      scroll-snap-type: x proximity;
      touch-action: pan-x;
      padding-bottom: 6px;
      align-items: stretch;
    }
    .wam-mix-strip {
      flex: 0 0 64px;
      min-width: 64px;
      scroll-snap-align: start;
      background: var(--wam-bg-panel, #171925);
      border: 1px solid var(--wam-border-section, #26293d);
      border-top: 3px solid var(--c, var(--wam-ui-accent, #6366f1));
      border-radius: var(--wam-radius-section, 5px);
      padding: 5px 4px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
    }
    .wam-mix-strip[data-focused] {
      border-color: color-mix(in srgb, var(--c, var(--wam-ui-accent, #6366f1)) 55%, var(--wam-border-section, #26293d));
      border-top-color: var(--c, var(--wam-ui-accent, #6366f1));
      background: var(--wam-bg-elevated, #1c1f30);
    }
    .wam-mix-strip[data-master] { margin-left: auto; border-top-color: var(--wam-ui-accent, #a5b4fc); background: var(--wam-bg-elevated, #191b2b); }
    .wam-mix-name {
      width: 100%;
      height: 1rem;
      line-height: 1rem;
      flex: 0 0 auto;
      text-align: center;
      font-size: 0.66rem;
      font-weight: 600;
      color: var(--wam-text-primary, #f1f5f9);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
    }
    .wam-mix-sub {
      width: 100%;
      height: 0.85rem;
      line-height: 0.85rem;
      flex: 0 0 auto;
      text-align: center;
      font-size: 0.55rem;
      color: var(--wam-text-muted, #7c84a3);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .wam-mix-fader-row {
      display: flex;
      align-items: stretch;
      justify-content: center;
      gap: 4px;
    }
    .wam-mix-fader-row wam-level-meter {
      height: 82px;
    }
    .wam-mix-fader-row wam-level-meter canvas {
      width: 7px;
      height: 100%;
      border: 1px solid var(--wam-border-panel, #26293d);
      box-sizing: border-box;
    }
    .wam-mix-fader-track {
      width: 18px;
      height: 82px;
      border-radius: 4px;
      background: var(--wam-bg-well, #0d0e16);
      border: 1px solid var(--wam-border-ctrl, #30344d);
      position: relative;
      overflow: hidden;
      cursor: ns-resize;
      touch-action: pan-x;
    }
    .wam-mix-fader-track:hover { border-color: var(--wam-border-ctrl-hover, #5d6591); }
    .wam-mix-fader-fill {
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      background: var(--c, var(--wam-ui-accent, #6366f1));
      opacity: 0.82;
      pointer-events: none;
    }
    .wam-mix-strip[data-muted] .wam-mix-fader-fill { background: #993b44; opacity: 0.45; }
    .wam-mix-val {
      height: 0.85rem;
      line-height: 0.85rem;
      flex: 0 0 auto;
      font-size: 0.6rem;
      color: var(--wam-text-secondary, #a3acc9);
      font-variant-numeric: tabular-nums;
    }
    .wam-mix-pan-track {
      width: 52px;
      height: 10px;
      border-radius: 3px;
      background: var(--wam-bg-well, #0d0e16);
      border: 1px solid var(--wam-border-ctrl, #2d3147);
      position: relative;
      cursor: ew-resize;
      touch-action: none;
    }
    .wam-mix-pan-center {
      position: absolute;
      top: 1px;
      bottom: 1px;
      left: 50%;
      width: 1px;
      background: var(--wam-border-ctrl, #3a3f5c);
      pointer-events: none;
    }
    .wam-mix-pan-thumb {
      position: absolute;
      top: 1px;
      bottom: 1px;
      width: 6px;
      margin-left: -3px;
      border-radius: 2px;
      background: var(--c, var(--wam-ui-accent, #6366f1));
      pointer-events: none;
    }
    .wam-mix-btns { display: flex; gap: 3px; width: 100%; justify-content: center; margin-top: auto; }
    .wam-mix-ms {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 22px;
      height: 17px;
      line-height: 1;
      text-align: center;
      font-size: 0.58rem;
      font-weight: 700;
      border-radius: 3px;
      border: 1px solid var(--wam-border-ctrl, #32364f);
      background: var(--wam-bg-input, #131521);
      color: var(--wam-text-secondary, #8f96b8);
      touch-action: manipulation;
    }
    .wam-mix-ms[data-muted] { background: #6b1d26; border-color: #d14352; color: #fff; }
    .wam-mix-ms[data-scene-silent]:not([data-muted]) { border-style: dashed; border-color: #e8a040; color: #e8a040; background: rgba(232, 160, 64, 0.14); }
    .wam-mix-ms[data-soloed] { background: #856404; border-color: #eab308; color: #fff; }
    .wam-mix-empty { padding: 8px 4px; color: var(--wam-text-muted, #7c84a3); font-style: italic; }
    @media (pointer: coarse), (max-width: 640px) {
      .wam-mix-strip { flex: 0 0 76px; min-width: 76px; padding: 7px 5px; gap: 5px; }
      .wam-mix-fader-track { width: 26px; height: 96px; }
      .wam-mix-fader-row wam-level-meter { height: 96px; }
      .wam-mix-fader-row wam-level-meter canvas { width: 8px; }
      .wam-mix-pan-track { width: 60px; height: 18px; }
      .wam-mix-pan-thumb { width: 8px; margin-left: -4px; }
      .wam-mix-ms { min-width: var(--wam-btn-h-md, 28px); height: var(--wam-btn-h-md, 28px); font-size: 0.68rem; }
      .wam-mix-trim-btn { height: var(--wam-btn-h-touch, 32px); min-height: var(--wam-btn-h-touch, 32px); padding: 0 9px; font-size: 0.72rem; }
      wam-slider.wam-mix-trim-range { width: 96px; height: var(--wam-btn-h-md, 28px); }
    }
  `;
  document.head.appendChild(style);
}
