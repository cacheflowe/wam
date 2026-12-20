/**
 * "Modified" indicator shared by <wam-knob> and <wam-slider>: a control whose
 * value differs from its reset default (`defaultValue` — the loaded preset's
 * value for instrument params, the `default` attribute otherwise) gets the
 * `data-modified` attribute, and CSS lights its label/value text in the accent
 * color. Controls with no default never get it (they keep the plain look).
 * Instrument selects / toggles get the same attribute (on the element and its
 * .wam-ctrl wrapper) from ControlsBase._refreshChoiceModified.
 */

/** True when `value` differs from `def` by more than half a step (or a hair of the range). */
export function isModified(value, def, { min = 0, max = 1, step = 0 } = {}) {
  if (def == null || !Number.isFinite(def) || !Number.isFinite(value)) return false;
  const tol = Math.max(Number.isFinite(step) && step > 0 ? step / 2 : 0, Math.abs(max - min) * 1e-4, 1e-9);
  return Math.abs(value - def) > tol;
}

/** Set / clear `data-modified` on `el`, plus `data-has-default` so CSS can tell "default" from "no default". */
export function applyModified(el, value, def, range) {
  el.toggleAttribute("data-has-default", def != null && Number.isFinite(def));
  el.toggleAttribute("data-modified", isModified(value, def, range));
}

/** Re-check every knob / slider under `root` (after a preset or song load moves the defaults). */
export function refreshModifiedIn(root) {
  for (const el of root?.querySelectorAll?.("wam-knob, wam-slider") ?? []) el.refreshModified?.();
  root?._refreshChoiceModified?.(); // instrument Controls: selects + toggles
}
