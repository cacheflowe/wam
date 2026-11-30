/**
 * Shared style injection for `<wam-tracker>` (`ui/tracker-view.js`).
 */
let cssInjected = false;

export function injectTrackerCSS() {
  if (cssInjected || typeof document === "undefined") return;
  cssInjected = true;
  const style = document.createElement("style");
  style.id = "wam-tracker-css";
  style.textContent = /* css */ `
    wam-tracker {
      display: block;
      background: #0f111a;
      border: 1px solid #25283d;
      border-radius: 7px;
      padding: 8px 10px;
      color: #dbe2f4;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.72rem;
      user-select: none;
    }
    .wam-trk-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px 12px;
      margin-bottom: 8px;
      padding-bottom: 6px;
      border-bottom: 1px solid #202437;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .wam-trk-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .wam-trk-title { font-weight: 700; color: #fff; font-size: 0.78rem; }
    .wam-trk-ctl { display: inline-flex; align-items: center; gap: 4px; font-size: 0.68rem; color: #9aa3c2; }
    .wam-trk-select, .wam-trk-btn {
      font-size: 0.66rem; padding: 2px 6px; height: 22px; border-radius: 4px;
      border: 1px solid #2e344f; background: #171a29; color: #e2e8f0; cursor: pointer; margin: 0; width: auto;
    }
    .wam-trk-btn[data-active] { border-color: #6366f1; background: #272952; color: #fff; }
    .wam-trk-btn[data-rec][data-active] { border-color: #ef4444; background: #5b181f; color: #fecaca; }
    .wam-trk-btn:disabled { opacity: 0.4; cursor: default; }
    .wam-trk-help { font-size: 0.64rem; color: #7982a3; }
    .wam-trk-help kbd {
      padding: 0 4px; border-radius: 3px; background: #181c2c; border: 1px solid #2c324d;
      color: #cbd5e1; font-size: 0.61rem;
    }
    .wam-trk-scroll { overflow-x: auto; padding-bottom: 4px; }
    .wam-trk-grid {
      display: grid; grid-template-columns: 34px repeat(var(--trk-cols, 1), minmax(126px, 1fr));
      gap: 1px; background: #1c2033; border: 1px solid #262b44; border-radius: 5px; outline: none;
    }
    .wam-trk-grid:focus-visible { box-shadow: 0 0 0 2px #6366f1; }
    .wam-trk-corner, .wam-trk-colhead { background: #141726; padding: 5px 6px; position: sticky; top: 0; z-index: 2; }
    .wam-trk-corner { display: flex; align-items: center; justify-content: center; color: #647096; font-size: 0.62rem; }
    .wam-trk-colhead { border-top: 3px solid var(--c, #6366f1); display: flex; flex-direction: column; gap: 3px; min-width: 0; }
    .wam-trk-colhead[data-focused] { background: #1b1f34; }
    .wam-trk-head-top { display: flex; align-items: center; justify-content: space-between; gap: 4px; min-width: 0; }
    .wam-trk-name {
      font-family: system-ui, -apple-system, sans-serif; font-weight: 700; font-size: 0.7rem;
      color: #f8fafc; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer;
    }
    .wam-trk-type {
      font-family: system-ui, -apple-system, sans-serif; font-size: 0.56rem; color: #828cb0;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .wam-trk-ms-group, .wam-trk-pats { display: flex; align-items: center; gap: 2px; }
    .wam-trk-mini-btn {
      all: unset; box-sizing: border-box; cursor: pointer; padding: 1px 4px; min-width: 16px;
      text-align: center; font-size: 0.56rem; font-weight: 700; border-radius: 3px;
      border: 1px solid #2d334d; background: #101320; color: #8e98ba;
    }
    .wam-trk-mini-btn:hover { border-color: #55608f; color: #fff; }
    .wam-trk-mini-btn[data-muted] { background: #6b1d26; border-color: #d14352; color: #fff; }
    .wam-trk-mini-btn[data-soloed] { background: #856404; border-color: #eab308; color: #fff; }
    .wam-trk-mini-btn[data-active] {
      border-color: var(--c, #6366f1); color: #fff;
      background: color-mix(in srgb, var(--c, #6366f1) 28%, #101320);
    }
    .wam-trk-mini-btn[data-playing]::after { content: "•"; margin-left: 2px; color: #4ade80; }
    .wam-trk-rownum {
      background: #121522; color: #626c8f; display: flex; align-items: center;
      justify-content: center; font-size: 0.64rem; padding: 2px 0;
    }
    .wam-trk-rownum[data-beat] { background: #171b2d; color: #a5b4fc; font-weight: 700; }
    .wam-trk-rownum[data-playhead] { background: #2b3258; color: #fff; }
    .wam-trk-cell {
      background: #10131f; padding: 2px 5px; min-height: 22px; display: flex;
      align-items: center; justify-content: space-between; gap: 4px; cursor: pointer; border: 1px solid transparent;
    }
    .wam-trk-cell[data-beat] { background: #141828; }
    .wam-trk-cell[data-active] { background: color-mix(in srgb, var(--c, #6366f1) 16%, #121626); }
    .wam-trk-cell[data-playing] { background: color-mix(in srgb, var(--c, #6366f1) 36%, #1e243d); }
    .wam-trk-cell[data-selected] {
      background: color-mix(in srgb, #818cf8 26%, #141828);
      border-color: rgba(165, 180, 252, 0.55);
    }
    .wam-trk-cell[data-cursor] { border-color: #f8fafc; box-shadow: inset 0 0 0 1px rgba(248, 250, 252, 0.45); }
    .wam-trk-note { font-weight: 700; letter-spacing: 0.03em; color: #4b5373; }
    .wam-trk-cell[data-active] .wam-trk-note { color: var(--c, #a5b4fc); }
    .wam-trk-meta { display: inline-flex; align-items: center; gap: 3px; font-size: 0.58rem; }
    .wam-trk-fx { padding: 0 3px; border-radius: 2px; background: rgba(255, 255, 255, 0.06); color: #94a3b8; }
    .wam-trk-fx[data-acc] { color: #fde047; background: rgba(250, 204, 21, 0.16); font-weight: 700; }
    .wam-trk-fx[data-prob] { color: #67e8f9; }
    .wam-trk-fx[data-rat] { color: #f9a8d4; }
    .wam-trk-empty { padding: 14px; color: #7c84a3; font-family: system-ui, sans-serif; font-style: italic; }
    @media (pointer: coarse), (max-width: 640px) {
      .wam-trk-select, .wam-trk-btn { height: 28px; min-height: 28px; padding: 2px 8px; font-size: 0.72rem; }
      .wam-trk-mini-btn { min-width: 24px; min-height: 24px; padding: 2px 5px; font-size: 0.66rem; }
      .wam-trk-cell { min-height: 30px; padding: 4px 6px; }
    }
  `;
  document.head.appendChild(style);
}
