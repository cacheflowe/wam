/**
 * Shared layout & visual chrome for the three MIDI hardware panels in
 * `.wam-hw-column` / `.wam-dock-sheet`:
 *   - Launch Control XL (`<wam-hardware-map>`)
 *   - Launchpad Mini MK3 (`<wam-sequencer-overview>`)
 *   - Launchkey Mini MK3 (`<wam-launchkey-map>`)
 *
 * Every MIDI panel follows the same row-by-row hierarchy inside its card:
 *   1. `.wam-midi-head`    — Title (`.wam-midi-head-title`) on the left +
 *      connection pill (`.wam-midi-status`: `● Connected` / `Virtual`) on the right.
 *   2. `.wam-midi-toolbar` — Segmented mode toggle tabs (`.wam-midi-tabs` >
 *      `.wam-midi-tab`) first, followed by global/device state & nav chips
 *      (`.wam-midi-actions` > `.wam-midi-chip`).
 *   3. `.wam-midi-sub`     — Mode & target info line (`.wam-midi-info`).
 *   4. `.wam-midi-frame`   — Dark hardware chassis housing the grid/pads/knobs,
 *      with shared mini-knob dials (`.wam-midi-knob` / `.wam-midi-dial`) and
 *      8-column + side-column hardware proportions.
 */
export const MIDI_HEAD_CSS = /* css */ `
  /* Outer card & clear vertical separation between stacked MIDI panels */
  wam-hardware-map:not([docked]),
  wam-sequencer-overview,
  wam-launchkey-map {
    display: block;
    font-size: 0.68rem;
    line-height: 1.25;
    color: var(--wam-text-primary, #c8c8e0);
    background: var(--wam-bg-surface, #101018);
    border: 1px solid var(--wam-border-panel, #27273a);
    border-radius: var(--wam-radius-panel, 10px);
    padding: 8px 9px 10px;
    box-shadow: var(--wam-shadow-panel, 0 3px 12px rgba(0, 0, 0, 0.28));
  }
  .wam-hw-column > wam-hardware-map:not([docked]),
  .wam-hw-column > wam-sequencer-overview,
  .wam-hw-column > wam-launchkey-map {
    margin-top: 12px;
  }
  .wam-dock-sheet wam-hardware-map:not([docked]) + wam-sequencer-overview,
  .wam-dock-sheet wam-sequencer-overview + wam-launchkey-map {
    margin-top: 10px;
  }

  /* Row 1: Title (left) + Connection Pill (right) */
  .wam-midi-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
    padding-bottom: 5px;
    border-bottom: 1px solid var(--wam-border-divider, #1e1e2e);
  }
  .wam-midi-head-title {
    font-weight: 700;
    font-size: 0.72rem;
    letter-spacing: 0.01em;
    color: var(--wam-text-primary, #f4f4fc);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Consistent connection status pill (always far right of .wam-midi-head) */
  .wam-midi-status {
    margin-left: auto;
    flex: none;
    white-space: nowrap;
    font-size: 0.6rem;
    font-weight: 600;
    padding: 1px 7px;
    border-radius: var(--wam-radius-pill, 999px);
    background: var(--wam-bg-pill, #191924);
    border: 1px solid var(--wam-border-ctrl, #303044);
    color: var(--wam-text-secondary, #8e8eae);
  }
  .wam-midi-status[data-on] {
    color: #7ee787;
    border-color: #2f6c3d;
    background: #13291a;
  }

  /* Row 2: Mode Toggle Tabs first, then Global/Device State & Nav Controls */
  .wam-midi-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
    margin-bottom: 5px;
  }
  .wam-midi-tabs {
    display: inline-flex;
    align-items: center;
  }
  .wam-midi-tab,
  .wam-midi-chip {
    all: unset;
    box-sizing: border-box;
    cursor: pointer;
    touch-action: manipulation;
    user-select: none;
    -webkit-user-select: none;
    font-family: inherit;
    font-size: 0.6rem;
    font-weight: 600;
    line-height: 1.2;
    padding: 2px 7px;
    background: var(--wam-bg-elevated, #1b1b28);
    border: 1px solid var(--wam-border-ctrl, #34344a);
    color: var(--wam-text-secondary, #b8b8d4);
    white-space: nowrap;
    transition: background 80ms, border-color 80ms, color 80ms;
  }
  .wam-midi-tab {
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .wam-midi-tabs > .wam-midi-tab:first-child { border-radius: var(--wam-radius-ctrl, 4px) 0 0 var(--wam-radius-ctrl, 4px); }
  .wam-midi-tabs > .wam-midi-tab:last-child { border-radius: 0 var(--wam-radius-ctrl, 4px) var(--wam-radius-ctrl, 4px) 0; }
  .wam-midi-tabs > .wam-midi-tab:only-child { border-radius: var(--wam-radius-ctrl, 4px); }
  .wam-midi-tabs > .wam-midi-tab:not(:first-child) { border-left: 0; }
  .wam-midi-tab:hover:not([data-active]):not([data-on]),
  .wam-midi-chip:hover:not(:disabled):not([data-active]) {
    border-color: #5c5c80;
    color: #fff;
  }
  .wam-midi-tab[data-active],
  .wam-midi-tab[data-on] {
    background: #e6c229;
    border-color: #e6c229;
    color: #111;
  }

  /* Standalone state / navigation chips (Rec, Scale, Oct -/+, ▲/▼, ◀/▶) */
  .wam-midi-chip {
    border-radius: var(--wam-radius-ctrl, 4px);
  }
  .wam-midi-chip:disabled {
    opacity: 0.3;
    cursor: default;
  }
  .wam-midi-chip[data-active] {
    background: #38bdf8;
    border-color: #38bdf8;
    color: #111;
  }
  .wam-midi-chip[data-tone="rec"][data-active] {
    background: #ef4444;
    border-color: #ef4444;
    color: #fff;
  }
  .wam-midi-chip[data-tone="snap"][data-active] {
    background: #22c55e;
    border-color: #22c55e;
    color: #111;
  }
  .wam-midi-actions {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }
  .wam-midi-group {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .wam-midi-readout {
    font-size: 0.58rem;
    color: #b8b8d4;
    font-variant-numeric: tabular-nums;
    padding: 0 2px;
  }

  /* Row 3: Mode / Focus Info Area */
  .wam-midi-sub {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 16px;
    margin-bottom: 6px;
    font-size: 0.61rem;
    color: var(--wam-text-secondary, #9a9ab8);
  }
  .wam-midi-info {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1 1 auto;
  }
  .wam-midi-info b {
    color: var(--wam-text-primary, #e4e4f6);
    font-weight: 600;
  }

  /* Row 4: Hardware chassis frame + shared 8-col+side grid & mini-knob dials */
  .wam-midi-frame {
    background: var(--wam-bg-well, #15151f);
    border: 1px solid var(--wam-border-panel, #2a2a3c);
    border-radius: var(--wam-radius-section, 8px);
    padding: 7px 6px;
  }
  .wam-midi-8x-grid {
    display: grid;
    grid-template-columns: repeat(8, minmax(0, 1fr)) 52px;
    gap: 4px 3px;
    align-items: center;
  }
  .wam-midi-side {
    display: flex;
    flex-direction: column;
    gap: 3px;
    justify-content: center;
  }
  .wam-midi-pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 3px;
  }

  /* Shared mini rotary dial used by both LCXL (24 knobs) and Launchkey (8 knobs) */
  .wam-midi-knob {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1px;
    min-width: 0;
    text-align: center;
    user-select: none;
    -webkit-user-select: none;
  }
  .wam-midi-knob[data-knob],
  .wam-midi-knob[data-lk-knob] {
    cursor: ns-resize;
    touch-action: none;
  }
  .wam-midi-dial {
    width: 25px;
    height: 25px;
    border-radius: 50%;
    position: relative;
    background: conic-gradient(
      from 225deg,
      var(--wam-midi-dial, var(--wam-hw-accent, #e6c229)) calc(var(--v, 0) * 270deg),
      var(--wam-knob-track, #343442) 0 270deg,
      transparent 0
    );
  }
  .wam-midi-dial::after {
    content: "";
    position: absolute;
    inset: 4px;
    border-radius: 50%;
    background: var(--wam-bg-panel, #1c1c27);
  }
  .wam-midi-knob[data-choice] .wam-midi-dial { --wam-midi-dial: #6cf; }
  .wam-midi-knob[data-empty] .wam-midi-dial { opacity: 0.32; }
  .wam-midi-klabel,
  .wam-midi-kval {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .wam-midi-klabel {
    font-size: 0.58rem;
    color: #c4c4dc;
  }
  .wam-midi-kval {
    font-size: 0.56rem;
    opacity: 0.68;
    font-variant-numeric: tabular-nums;
    min-height: 1.2em;
  }
  .wam-midi-knob[data-empty] .wam-midi-klabel { opacity: 0.3; }

  @media (max-width: 640px) {
    .wam-midi-8x-grid {
      grid-template-columns: repeat(8, minmax(0, 1fr)) 44px;
      gap: 3px 2px;
    }
    .wam-midi-dial { width: 21px; height: 21px; }
    .wam-midi-dial::after { inset: 3px; }
    .wam-midi-kval { font-size: 0.53rem; }
    .wam-midi-tab, .wam-midi-chip { padding: 3px 7px; }
  }
`;

export const MIDI_STATUS_ON = "● Connected";
export const MIDI_STATUS_OFF = "Virtual";

/**
 * Update a `.wam-midi-status` pill with consistent wording and `data-on` styling.
 */
export function setMidiStatus(el, connected, onText = MIDI_STATUS_ON, offText = MIDI_STATUS_OFF) {
  if (!el) return;
  el.textContent = connected ? onText : offText;
  el.toggleAttribute("data-on", !!connected);
}
