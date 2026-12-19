# Plan: UI Normalization & Control Consolidation

Status: Done (Packets 1–5 complete including Lucide SVG icon system)
Created: 2026-12-16
Owner: Justin Gitlin

## Goal

Unify WAM's controls, heights, dropdowns, and button styles into a predictable visual grid and shared component primitives so panels stack cleanly across rows and columns and behave consistently on desktop and touch.

## Packets

### Packet 1 — `<wam-slider>` Tiers, Bipolar Fill & Channel Strip `Vol`/`Pan` *(Done 2026-12-16)*
- [x] Add height tiers to `<wam-slider>` (`size="xs"` `18px`, default `sm` `24px`, `size="md"` `28px`, `size="std"` `44px`) so sliders align cleanly beside buttons, selects, and knobs.
- [x] Add reflected `min` / `max` / `step` property getters & setters on `WebAudioSlider`.
- [x] Draw bipolar fill bars (`min < 0 && max > 0`, e.g., `Pan`, `Formant`, `Filter Sweep`) from the zero-point center outward.
- [x] Replace `Vol` and `Pan` `<wam-knob>` controls in `createChannelStrip()` (`ui/controls-factory.js`) — covering both instrument headers and `<wam-transport>` — with `<wam-slider>` (`%` and `L/C/R` readouts).

### Packet 2 — Step-Seq `Acc` Pills, Sequencer Numeric Sliders & `<wam-pr-props>` Standardization *(Done 2026-12-16)*
- [x] Replace raw `10×10px` `<input type="checkbox">` `Acc` checkboxes in `<wam-step-seq>` (`ui/step-seq.js`) with full-width `.wass-accent` toggle pill buttons matching `.wass-on`.
- [x] Replace `<input type="number">` inputs (`Density`, `Rotate`, `Rot.Bars` in `ui/controls/sequencer-panel.js` and `ui/step-seq.js`) with `<wam-slider>`.
- [x] Refactor `<wam-piano-roll>` properties bar (`.wam-pr-props` in `ui/piano-roll.js`) to use stacked `createCtrl(label, { tooltip })` cells with tooltips on titles and convert `Len` (`1–16`) and `Ratch` (`1x–3x`) to `<wam-slider size="md">`.

### Packet 3 — Universal Pointer + Touch Drag-to-Cycle on All Dropdowns *(Done 2026-12-16)*
- [x] Widen `installSelectTouchScrub()` (`ui/drag-control.js`) to cover all app dropdowns (`select.wam-select, select.wass-note, select.wass-ratchet, select.wass-conditions, select.plab-select`).
- [x] Support desktop mouse/pen vertical drag-scrub (`pointerdown` + `≥6px` vertical drag) alongside touch scrubbing, with Value HUD feedback and `"select"` UI sounds, while opening the native picker cleanly on plain clicks (`showPicker()`).

### Packet 4 — 4px Multiple Height Grid & Button Consolidation *(Done 2026-12-16)*
- [x] Align the 2-tier height grid on exact 4px multiples: `xs = 20px`, `Compact = 28px` body (`44px` slot with `12px` label + `4px` gap), `Standard = 44px` body (`60px` slot), so `2 × 28px + 4px gap = 60px` stacks evenly beside Standard controls.
- [x] Collapse the scattered button heights (`15px..32px`) onto 4 height tokens (`20px`, `24px`, `28px`, `32px` coarse touch).
- [x] Converge shared button tokens and variants (`.wam-btn[data-size="xs" | "md"]`, `[data-tone="instrument"]`, `[data-variant="pill"]`) in `ui-kit-css.js` and align `.wam-ctrl-pill`, `.wam-fx-pill`, `.wam-launcher`, `.plab-btn`, `.wam-mix-trim-btn`, strip nav/action buttons, and step-seq tabs onto them.

### Packet 5 — Remaining Native Inputs, Discrete Sliders, Tooltips & SVG Icons *(Done 2026-12-18)*
- [x] Replace remaining raw `<input type="checkbox">` controls (Evolve, Sync, MIDI, 808 Sync Glide) with shared `.wam-check` styled toggle pills.
- [x] Add optional `values="4,8,16,32"` discrete-list support on `<wam-slider>` for numeric option params (`Slices`, `Bars`, `Speed`, `Jump Grid`, `Return`).
- [x] Unify hover tooltips (`[data-tooltip]` shared dark overlay styling across labels, section pills, nav toggles, copy/remove, and slicer/808 controls).
- [x] Adopt Lucide SVG icons in [`src/web-audio/ui/icons.js`](../../../src/web-audio/ui/icons.js) (zero runtime dependency, `currentColor`), replace UI emoji/glyphs across apps & controls, add the **Icons** gallery + alignment check in `#ui-library`, and enforce hygiene in `tests/icons.test.js`.
