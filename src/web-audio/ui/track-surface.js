/**
 * Shared bits for the on-screen track surfaces (<wam-step-matrix>,
 * <wam-jam-pads>) that can live inside the Launchpad panel
 * (<wam-sequencer-overview>) or on their own in the playground.
 *
 * The "track source" is the Launchpad driver (midi/launchpad-sequencer.js):
 * it works with or without hardware and exposes instruments, mute/solo,
 * playheads, jam + flash state, and subscribe().
 */

/** Pattern roles that count as drums for the Drums pad view. */
export const DRUM_ROLES = new Set(["kick", "snare", "hat", "perc", "slicer"]);

export function patternRoleOf(ctrl) {
  const inst = ctrl?._instrument;
  return inst?.patternRole ?? inst?.constructor?.PATTERN_ROLE ?? null;
}

export function isDrumTrack(ctrl) {
  return DRUM_ROLES.has(patternRoleOf(ctrl)) || (ctrl?.jamSlotCount ?? 1) > 1;
}

/** Focus (or scroll to) an instrument's panel, the same way a track-name click does everywhere. */
export function focusCtrl(ctrl) {
  if (!ctrl) return;
  if (ctrl.focused && !ctrl.collapsed) {
    ctrl.scrollIntoView?.({ block: "start", behavior: "smooth" });
    return;
  }
  ctrl.dispatchEvent(new CustomEvent("wam-instrument-focus", { bubbles: true, detail: { controls: ctrl } }));
}

/** Silenced = muted, scene-silent, or suppressed by another track's solo. */
export function silencedOf(driver, ctrl, anySoloed) {
  return driver?.isSilenced ? driver.isSilenced(ctrl, anySoloed) : !!(ctrl.muted || (anySoloed && !ctrl.soloed));
}

/** Inject a CSS block once per document. */
export function injectOnce(id, css) {
  if (document.getElementById(id)) return;
  const style = document.createElement("style");
  style.id = id;
  style.textContent = css;
  document.head.appendChild(style);
}

/** Block long-press menus / text selection on pads and mute buttons. */
export function blockContextMenu(el, selector) {
  el.addEventListener("contextmenu", (e) => {
    if (e.target.closest(selector)) e.preventDefault();
  });
}
