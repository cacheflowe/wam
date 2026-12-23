/**
 * Shared fixed-position floating tooltip helper (rendered on `<body>`).
 *
 * Keeps tooltips above scrollable containers and overflow-clipped side columns.
 * Lazily appends its singleton element only when shown so empty/initial DOMs
 * stay clean.
 */
let tipEl = null;
let currentOwner = null;

function ensureTipEl() {
  if (!tipEl) {
    tipEl = document.createElement("div");
    tipEl.className = "wam-float-tip";
    tipEl.setAttribute("data-wam-float-tip", "");
    tipEl.setAttribute("role", "tooltip");
    tipEl.hidden = true;
  }
  if (!tipEl.isConnected && document.body) {
    document.body.appendChild(tipEl);
  }
  return tipEl;
}

/**
 * Show the shared floating tooltip anchored above `anchorEl` (flipping below
 * when near the top of the viewport) and clamped horizontally inside the window.
 *
 * @param {Element} anchorEl
 * @param {string} text
 * @param {object|null} [owner]
 */
export function showFloatTip(anchorEl, text, owner = null) {
  if (!anchorEl || !text) return;
  const el = ensureTipEl();
  currentOwner = owner ?? anchorEl;
  el.textContent = text;
  el.hidden = false;

  const r = anchorEl.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const vw = window.innerWidth || 0;
  const vh = window.innerHeight || 0;
  const left = vw > 0 ? Math.max(6, Math.min(r.left + r.width / 2 - w / 2, vw - w - 6)) : r.left;
  const above = r.top - h - 6;
  const below = r.bottom + 6;
  const top = above < 6 && vh > 0 ? Math.min(below, Math.max(6, vh - h - 6)) : Math.max(6, above);
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

/**
 * Hide the shared floating tooltip (only if owned by `owner`, or unconditionally
 * when `owner` is omitted/null).
 *
 * @param {object|null} [owner]
 */
export function hideFloatTip(owner = null) {
  if (!tipEl) return;
  if (owner != null && currentOwner != null && owner !== currentOwner) return;
  tipEl.hidden = true;
  currentOwner = null;
}
