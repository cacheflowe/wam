/**
 * SectionMasonry — regular 1-col / 2-col macro-column 2D skyline layout for
 * `.wam-section` containers inside `.wam-section-top > .wam-controls`.
 *
 * Why macro-columns + separate Ctrl/FX bands:
 * - Uniform 1-col (~188px+) and 2-col spans keep section edges aligned in a
 *   clean grid instead of 5–6 jagged micro-column widths.
 * - Skyline packing within each band tucks short 1-row cards into valleys next
 *   to taller 2-row cards in natural left-to-right order (within a 14px band).
 * - Partitioning `[data-fx-section]` into its own lower band guarantees FX
 *   units always start cleanly in their own dedicated row below instrument Ctrl
 *   sections instead of scattering into leftover Ctrl valleys.
 *
 * Degrades cleanly to CSS `flex-wrap` when `clientWidth === 0` (collapsed panels,
 * SSR, and jsdom unit tests).
 */

const DESKTOP_COL_MIN_PX = 188;
const MOBILE_COL_MIN_PX = 156;
const MAX_COLS = 5;
const GAP_PX = 6;
const PAD_X = 8;
const PAD_TOP = 6;
const PAD_BOTTOM = 8;
const SHELF_QUANT_PX = 14;
const FX_BAND_GAP_PX = 15;

/**
 * Compute how many aligned macro-columns fit inside `innerW`.
 * Desktop/tablet uses >=188px columns (up to 4 knobs per row in 1 col); narrow
 * phones (>=318px inner width) get a regular 2-column grid.
 *
 * @param {number} innerW
 * @returns {number}
 */
export function computeGridCols(innerW) {
  if (innerW >= 580) {
    return Math.min(MAX_COLS, Math.max(2, Math.floor((innerW + GAP_PX) / (DESKTOP_COL_MIN_PX + GAP_PX))));
  }
  if (innerW >= MOBILE_COL_MIN_PX * 2 + GAP_PX) return 2;
  return 1;
}

/**
 * Compute the regular macro-column span (`1`, `2`, or full `cols`) for a `.wam-section`.
 *
 * @param {HTMLElement} sectionEl
 * @param {number} cols  Total macro-columns available across the container
 * @returns {number}     Column span in [1, cols]
 */
export function computeSectionSpan(sectionEl, cols) {
  if (cols <= 1) return 1;
  if (sectionEl.classList.contains("wam-fx-bar") || sectionEl.classList.contains("wam-ctrl-bar")) return cols;
  if (sectionEl.querySelector(".wam-curate-panel:not([hidden])")) return cols;

  if (sectionEl.classList.contains("wam-preset-section") || sectionEl.querySelector(".wam-preset-actions")) {
    return cols === 2 ? 2 : 1;
  }

  const ctrlContainer = sectionEl.querySelector(".wam-section-controls");
  const children = ctrlContainer ? [...ctrlContainer.children] : [];
  let units = 0;

  for (const child of children) {
    if (child.hidden || child.hasAttribute("data-hidden")) continue;
    if (child.classList.contains("wam-curate-panel")) continue;
    const tag = child.tagName.toLowerCase();
    if (tag === "wam-knob" || tag === "wam-filter-sweep") {
      units += 1;
    } else if (tag === "wam-slider") {
      units += 2.2;
    } else if (child.classList.contains("wam-wave-row")) {
      units += 2.5;
    } else if (child.classList.contains("wam-enum-stack")) {
      units += 1.7;
    } else if (child.classList.contains("wam-ctrl-wide")) {
      units += 3;
    } else if (child.classList.contains("wam-ctrl")) {
      if (child.querySelector("select")) {
        units += 1.5;
      } else {
        const btns = child.querySelectorAll("button").length;
        units += btns > 1 ? btns * 1.1 : 1.1;
      }
    } else {
      units += 1.4;
    }
  }

  if (cols === 2) return units > 3.6 ? 2 : 1;
  return units > 5.2 ? Math.min(cols, 2) : 1;
}

/**
 * Pure 2D skyline bin-packer over modular columns.
 * Places each item in sequential order into the highest available shelf
 * (quantized by `SHELF_QUANT_PX` so tiny 2–4px height differences don't break
 * left-to-right reading order, while real 1-row vs 2-row height differences
 * immediately fill vertical valleys).
 *
 * @param {number[]} spans    Column span per item (1..cols)
 * @param {number[]} heights  Measured pixel height per item
 * @param {number}   cols     Total columns
 * @param {number}   colW     Pixel width of 1 column
 * @param {number}   [gap=6]  Pixel gap between columns and stacked rows
 * @param {object}   [opts]
 * @returns {{ placements: Array<{ col: number, span: number, x: number, y: number, width: number }>, totalHeight: number }}
 */
export function packSkyline(spans, heights, cols, colW, gap = GAP_PX, opts = {}) {
  const padX = opts.padX ?? PAD_X;
  const padTop = opts.padTop ?? PAD_TOP;
  const padBottom = opts.padBottom ?? PAD_BOTTOM;
  const quant = opts.quant ?? SHELF_QUANT_PX;

  const skyline = new Float64Array(cols);
  skyline.fill(padTop);

  const placements = [];
  for (let i = 0; i < spans.length; i++) {
    const span = Math.max(1, Math.min(cols, spans[i]));
    const h = Math.max(0, heights[i]);

    let bestCol = 0;
    let bestY = Infinity;
    let bestBand = Infinity;

    for (let c = 0; c <= cols - span; c++) {
      let maxY = 0;
      for (let k = c; k < c + span; k++) {
        if (skyline[k] > maxY) maxY = skyline[k];
      }
      const band = Math.floor(maxY / quant);
      if (band < bestBand || (band === bestBand && c < bestCol)) {
        bestBand = band;
        bestY = maxY;
        bestCol = c;
      }
    }

    // Recompute exact y at bestCol (in case a slightly lower exact y existed earlier in the same band)
    let exactY = padTop;
    for (let k = bestCol; k < bestCol + span; k++) {
      if (skyline[k] > exactY) exactY = skyline[k];
    }
    bestY = exactY;

    const x = padX + bestCol * (colW + gap);
    const width = span * colW + (span - 1) * gap;
    placements.push({ col: bestCol, span, x, y: bestY, width });

    const nextY = bestY + h + gap;
    for (let k = bestCol; k < bestCol + span; k++) {
      skyline[k] = nextY;
    }
  }

  let maxBottom = padTop;
  for (let k = 0; k < cols; k++) {
    if (skyline[k] > maxBottom) maxBottom = skyline[k];
  }
  const totalHeight = placements.length > 0 ? maxBottom - gap + padBottom : 0;
  return { placements, totalHeight };
}

export class SectionMasonry {
  constructor(host) {
    this._host = host;
    this._container = null;
    this._ro = null;
    this._raf = 0;
    this._inLayout = false;
  }

  observe(container) {
    this.disconnect();
    this._container = container;
    if (!container || typeof ResizeObserver !== "function") return;
    this._ro = new ResizeObserver(() => {
      if (!this._inLayout) this.schedule();
    });
    this._ro.observe(container);
    for (const sec of this._allSections()) this._ro.observe(sec);
    this.schedule();
  }

  disconnect() {
    if (this._raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(this._raf);
    this._raf = 0;
    this._ro?.disconnect();
    this._ro = null;
    this._container = null;
  }

  schedule() {
    if (!this._container) return;
    if (typeof requestAnimationFrame !== "function") {
      this.layout();
      return;
    }
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      this.layout();
    });
  }

  _allSections() {
    if (!this._container) return [];
    const out = [];
    for (const child of this._container.children) {
      if (child.classList.contains("wam-section")) {
        out.push(child);
      } else {
        for (const nested of child.children) {
          if (nested.classList.contains("wam-section")) out.push(nested);
        }
      }
    }
    return out;
  }

  _resetInlineStyles(sections) {
    if (this._container) {
      this._container.removeAttribute("data-masonry");
      this._container.removeAttribute("data-fx-divider");
      this._container.style.removeProperty("--wam-fx-divider-y");
      this._container.style.height = "";
    }
    for (const s of sections) {
      s.style.position = "";
      s.style.width = "";
      s.style.left = "";
      s.style.top = "";
    }
  }

  layout() {
    const container = this._container;
    if (!container) return;
    this._resetInlineStyles(this._allSections());
  }
}
