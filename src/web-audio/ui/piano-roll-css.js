/**
 * Styles for `<wam-piano-roll>` (injected once per page).
 * Matches `<wam-step-seq>` `--seq-color` token and 28px interactive ergonomics.
 */
let injected = false;

export function injectPianoRollCSS() {
  if (injected) return;
  injected = true;
  const s = document.createElement("style");
  s.textContent = `
    wam-piano-roll {
      display: block;
      width: 100%;
      margin-top: 6px;
      font-family: monospace;
      font-size: 0.74rem;
      color: #c8d0e0;
      user-select: none;
    }
    wam-piano-roll[hidden] {
      display: none !important;
    }
    .wam-pr-scroll {
      overflow: auto;
      max-height: 290px;
      border: 1px solid #2b3040;
      border-radius: 4px;
      background: #0f1118;
    }
    .wam-pr-grid {
      display: grid;
      grid-template-columns: 44px repeat(16, minmax(22px, 1fr));
      min-width: 396px;
      gap: 1px;
      background: #1b202c;
    }
    .wam-pr-corner,
    .wam-pr-step-head,
    .wam-pr-row-lbl {
      position: sticky;
      z-index: 1;
      background: #141824;
      color: #8892a8;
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
      color: #b7c0d4;
      background: #181d2b;
    }
    .wam-pr-step-head[data-selected] {
      color: #111;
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
      background: #161a26;
      color: #aeb7cb;
    }
    .wam-pr-row-lbl:hover {
      color: #fff;
      background: #202739;
    }
    .wam-pr-row-lbl[data-sharp] {
      background: #10131c;
      color: #7c859a;
    }
    .wam-pr-cell {
      height: 20px;
      padding: 0;
      margin: 0;
      border: 0;
      background: #141720;
      position: relative;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: monospace;
      font-size: 0.62rem;
      line-height: 1;
      color: #0b0e14;
    }
    .wam-pr-cell[data-sharp] {
      background: #10131b;
    }
    .wam-pr-cell[data-beat] {
      background: #171b26;
    }
    .wam-pr-cell[data-sharp][data-beat] {
      background: #121620;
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
      color: #09100b;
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
    .wam-pr-cell[data-tail] {
      background: color-mix(in srgb, var(--seq-color, #4f8) 42%, #141824) !important;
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
      background: #141824;
      border: 1px solid #2b3040;
      border-radius: 4px;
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
      color: #9ba5ba;
    }
    .wam-pr-props .wam-toggle-btn,
    .wam-pr-props .wam-select {
      height: 24px;
      min-height: 24px;
      padding: 0 6px;
      font-size: 0.7rem;
      margin: 0;
    }
    .wam-pr-prob-range {
      width: 68px;
      margin: 0;
      accent-color: var(--seq-color, #4f8);
    }
    .wam-pr-prob-val {
      min-width: 30px;
      color: #d7dfef;
      font-size: 0.68rem;
    }
    .wam-pr-locks {
      flex: 1 1 100%;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 5px 8px;
      padding-top: 5px;
      border-top: 1px solid #222738;
    }
    .wam-pr-locks[hidden] {
      display: none !important;
    }
    .wam-pr-lock-chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2px 6px;
      border-radius: 4px;
      background: #191f30;
      border: 1px solid color-mix(in srgb, var(--seq-color, #4f8) 45%, #2b3040);
      font-size: 0.68rem;
      color: #d7dfef;
    }
    .wam-pr-lock-name {
      color: var(--seq-color, #4f8);
      font-weight: 600;
    }
    .wam-pr-lock-range {
      width: 64px;
      margin: 0;
      accent-color: var(--seq-color, #4f8);
    }
    .wam-pr-lock-val {
      min-width: 28px;
      color: #9fb0c9;
      font-variant-numeric: tabular-nums;
    }
    .wam-pr-lock-rm {
      all: unset;
      cursor: pointer;
      color: #8892a8;
      padding: 0 2px;
      line-height: 1;
    }
    .wam-pr-lock-rm:hover {
      color: #ff7a7a;
    }
  `;
  document.head.appendChild(s);
}
