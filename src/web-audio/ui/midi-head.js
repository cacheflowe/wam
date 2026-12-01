/**
 * Shared header UI for the three MIDI hardware controls in the hardware
 * column — Launch Control XL (`<wam-hardware-map>`), Launchpad Mini MK3
 * (`<wam-sequencer-overview>`) and Launchkey Mini MK3 (`<wam-launchkey-map>`).
 *
 * All three share the same title + live connection-status pill: the styles
 * come from `MIDI_HEAD_CSS` (injected once), the behaviour from
 * `setMidiStatus`. Each component keeps its own title text, extras (mode
 * chips, nav buttons, …) and any `wam-*` rules for those.
 */
export const MIDI_HEAD_CSS = /* css */ `
  .wam-midi-head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin-bottom: 6px; }
  .wam-midi-head-title { font-weight: 600; color: #fff; }
  .wam-midi-status {
    white-space: nowrap; font-size: 0.62rem;
    padding: 1px 7px; border-radius: 8px;
    background: #1d1d28; border: 1px solid #323244; color: #9a9ab8;
  }
  .wam-midi-status[data-on] { color: #7d7; border-color: #2f6c3d; background: #142a1b; }
`;

/**
 * Sets a status pill: text depends on connection, `data-on` drives the
 * connected styling. `onText`/`offText` keep each device's own wording.
 */
export function setMidiStatus(el, connected, onText, offText) {
  if (!el) return;
  el.textContent = connected ? onText : offText;
  el.toggleAttribute("data-on", !!connected);
}
