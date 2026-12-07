/**
 * Layout presets, palette definitions, and telemetry formatters for `<hud-visuals-app>`.
 */

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export const HUD_PALETTES = Object.freeze({
  monolith: Object.freeze({
    id: "monolith",
    label: "Monolith B/W",
    bg: "#121315",
    surface: "#181a1d",
    elevated: "#202226",
    border: "#343840",
    borderHot: "#8d94a1",
    text: "#c2c7d0",
    muted: "#707682",
    accent: "#aeb4c0",
    overlayA: "#c8ccd4",
    overlayB: "#8f96a3",
    useTrackColors: false,
  }),
  phosphor: Object.freeze({
    id: "phosphor",
    label: "Phosphor CRT",
    bg: "#09110d",
    surface: "#0d1812",
    elevated: "#13231b",
    border: "#224434",
    borderHot: "#55a882",
    text: "#b9dfd0",
    muted: "#5f8c76",
    accent: "#59c496",
    overlayA: "#7de2b8",
    overlayB: "#3e8b69",
    useTrackColors: false,
  }),
  amber: Object.freeze({
    id: "amber",
    label: "Amber Scope",
    bg: "#14100b",
    surface: "#1c160f",
    elevated: "#251d14",
    border: "#443423",
    borderHot: "#b58547",
    text: "#dfd0bd",
    muted: "#8b775f",
    accent: "#d69e54",
    overlayA: "#e6b472",
    overlayB: "#9d6e35",
    useTrackColors: false,
  }),
  chroma: Object.freeze({
    id: "chroma",
    label: "Monolith + Chroma",
    bg: "#121315",
    surface: "#181a1d",
    elevated: "#202226",
    border: "#343840",
    borderHot: "#9ea5b3",
    text: "#c6cbd4",
    muted: "#767c88",
    accent: "#c6cbd4",
    overlayA: "#d0d5df",
    overlayB: "#8d95a6",
    useTrackColors: true,
  }),
});

export const LAYOUT_PRESETS = Object.freeze([
  "ASYM-LEFT",
  "PANORAMA",
  "BENTO-X",
  "BARCODE",
  "CROSS-SPLIT",
  "FOCUS-LOCK",
]);

/**
 * Compute architectural CSS grid tracks and per-tile spans across any slot count.
 * `driftPhase` may advance continuously across multiple seconds/bars without clamping.
 */
export function computeGridTemplate(count, presetIndex = 0, driftPhase = 0, energy = 0, options = {}) {
  const n = Math.max(1, Number(count) || 1);
  const idx = ((Number(presetIndex) || 0) % LAYOUT_PRESETS.length + LAYOUT_PRESETS.length) % LAYOUT_PRESETS.length;
  const name = LAYOUT_PRESETS[idx];
  const phase = Number.isFinite(Number(driftPhase)) ? Number(driftPhase) : 0;
  const osc = Math.sin(phase * Math.PI * 2);
  const pulse = clamp(energy, 0, 1);
  const stretch = 0.08 + pulse * 0.04;
  const rawAspect = Number(options?.aspect);
  const aspect = Number.isFinite(rawAspect) && rawAspect > 0 ? rawAspect : 16 / 9;

  let colCount;
  if (aspect > 2.3 || aspect < 0.9) {
    const maxCols = Math.min(n, aspect > 2.3 ? 8 : 3);
    let bestCols = 1;
    let bestScore = Infinity;
    for (let cols = 1; cols <= maxCols; cols++) {
      const rows = Math.ceil(n / cols);
      const empty = rows * cols - n;
      const tileAspect = (aspect * rows) / cols;
      const score = Math.abs(Math.log(tileAspect / 1.15)) + (empty / (rows * cols)) * 0.45;
      if (score < bestScore) {
        bestScore = score;
        bestCols = cols;
      }
    }
    colCount = bestCols;
  } else {
    colCount =
      n <= 1
        ? 1
        : n === 2
          ? name === "PANORAMA" || name === "CROSS-SPLIT"
            ? 1
            : 2
          : n === 3
            ? name === "ASYM-LEFT" || name === "BENTO-X" || name === "CROSS-SPLIT"
              ? 2
              : 3
            : name === "BARCODE"
              ? Math.min(n, 4)
              : 3;
  }

  const baseRows = Math.max(1, Math.ceil(n / colCount));
  const spans = Array.from({ length: n }, (_, i) => {
    let colSpan = 1;
    let rowSpan = 1;
    let candidate = 1;
    if (n >= 4 && i === 0 && (name === "BENTO-X" || name === "FOCUS-LOCK")) {
      candidate = colCount >= 3 ? 2 : 1;
    } else if (n === 5 && i === 0 && name === "ASYM-LEFT") {
      candidate = 2;
    } else if (n === 4 && i === 3 && name === "PANORAMA") {
      candidate = colCount;
    }
    if (candidate > 1) {
      if (aspect >= 0.9 && aspect <= 2.3) {
        colSpan = candidate;
      } else if (baseRows > 1 && n + (candidate - 1) <= baseRows * colCount) {
        colSpan = candidate;
      }
    }
    return { colSpan, rowSpan };
  });

  const totalOccupied = spans.reduce((sum, sp) => sum + sp.colSpan * sp.rowSpan, 0);
  const rowCount = Math.max(1, Math.ceil(totalOccupied / colCount));
  const emptyCells = Math.max(0, rowCount * colCount - totalOccupied);

  const colWeights = [];
  for (let c = 0; c < colCount; c++) {
    let base = 1;
    if (name === "ASYM-LEFT" && c === 0) base = 1.45;
    else if (name === "PANORAMA" && c === colCount - 1) base = 1.4;
    else if (name === "BENTO-X" && c === 1) base = 1.35;
    else if (name === "BARCODE") base = c % 2 === 0 ? 1.25 : 0.85;
    else if (name === "CROSS-SPLIT" && c === 0) base = 0.85;
    else if (name === "FOCUS-LOCK" && c === 0) base = 1.6;
    const mod = (c % 2 === 0 ? 1 : -1) * osc * stretch;
    colWeights.push(Math.max(0.55, base + mod));
  }
  const colSum = colWeights.reduce((a, b) => a + b, 0);
  const columns = colCount === 1
    ? "1fr"
    : colWeights.map((w) => `${((w * colCount) / colSum).toFixed(3)}fr`).join(" ");

  const rowWeights = [];
  for (let r = 0; r < rowCount; r++) {
    let base = 1;
    if (name === "PANORAMA" && r === 0) base = 0.82;
    else if (name === "FOCUS-LOCK" && r === 0) base = 1.35;
    else if (name === "CROSS-SPLIT" && r === 1) base = 1.35;
    const mod = (r % 2 === 0 ? -1 : 1) * osc * stretch * 0.85;
    rowWeights.push(Math.max(0.55, base + mod));
  }
  const rowSum = rowWeights.reduce((a, b) => a + b, 0);
  const rows = rowCount === 1
    ? "1fr"
    : rowWeights.map((w) => `${((w * rowCount) / rowSum).toFixed(3)}fr`).join(" ");

  return {
    name,
    columns,
    rows,
    spans,
    colCount,
    rowCount,
    emptyCells,
  };
}

/** Format a MIDI note number as pitch + approximate Hz, e.g. `C2 65Hz`. */
export function formatMidiNote(midi) {
  if (typeof midi !== "number" || !Number.isFinite(midi)) return "--";
  const rounded = Math.round(midi);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  const hz = Math.round(440 * Math.pow(2, (midi - 69) / 12));
  return `${name}${octave} ${hz}Hz`;
}

/**
 * Blend real envelope/clock metrics with stylized glitch telemetry strings.
 */
export function makeFabricatedTelemetry(slotId, env, clock, elapsed = 0) {
  const hits = Number(env?.hitCount ?? 0);
  const step = Number(clock?.totalStep ?? 0);
  const idNum = typeof slotId === "number" ? slotId : String(slotId || "").length * 17 + 9;
  const recent = env?.recentHits || [];

  let ioiMs = "--";
  if (recent.length >= 2) {
    const dt = Math.round(recent[recent.length - 1].time - recent[recent.length - 2].time);
    if (Number.isFinite(dt) && dt >= 0) ioiMs = `${dt}ms`;
  }

  const densityPct = Math.min(100, Math.round((recent.length / 16) * 100));
  const crcNum = ((idNum * 73 + hits * 131 + step * 17) & 0xffff) >>> 0;
  const crc = `0x${crcNum.toString(16).toUpperCase().padStart(4, "0")}`;
  const entropy = (0.14 + ((Math.sin(elapsed * 2.3 + idNum + hits * 0.7) * 0.5 + 0.5) * 0.84)).toFixed(2);
  const phaseDelta = (((clock?.beatPhase ?? 0) * 18 - 9) + (idNum % 5) - 2).toFixed(1);
  const busLoad = `${Math.min(99, Math.round(18 + (env?.energy ?? 0) * 58 + (hits % 11))).toString().padStart(2, "0")}%`;
  const pktSeq = `${(hits + idNum * 16).toString(16).toUpperCase().padStart(4, "0")}`;

  return {
    ioiMs,
    density: `${densityPct}%`,
    hits,
    crc,
    entropy,
    phaseDelta: `${Number(phaseDelta) >= 0 ? "+" : ""}${phaseDelta}ms`,
    busLoad,
    pktSeq,
  };
}
