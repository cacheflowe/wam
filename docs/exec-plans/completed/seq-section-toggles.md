# Plan: Toggleable Sequence Control Sections

Status: Completed (2026-12-05; implemented and tests green)
Owner: Justin Gitlin
Created: 2026-12-05

## Goal

Make the sequence section sub-panels ("Sequencer", "Humanize", "Generate", "Patterns & Chain") collapsible via pill tabs, matching the existing "Ctrl" section bar (`_buildCtrlSectionBar` in `controls-base.js`) and per-stage FX pills in `<wam-fx-unit>`.

Currently the Seq section (`.wam-section-seq`) shows all of its sub-sections at once; only the whole Seq section is toggled by the header `Seq` button.

## Scope

In scope:
- Build a `seqControls` pill bar (`.wam-ctrl-bar`-style) inside the Seq section listing each present sub-section, with an "All" toggle.
- Hide/show sub-section elements via `hidden` + `data-open` on pills; replicate `.wam-ctrl-bar` CSS.
- Wire `_masonry.schedule()` on toggle; reuse `isCtrlSectionOpen`/`setCtrlSectionOpen` patterns (or refactor into shared helper).
- Tests: pill toggles hide/show sub-sections; "All" toggles all; state survives fromJSON-ish re-render.

Out of scope:
- Changing the audio/state of the sequencer (no logic changes).
- Patterns & Chain section behavior (it stays visible by default; optional toggle included if trivially same mechanism).

## Implementation sketch

1. **`controls-base.js`**: add `_seqStages` Map + `_buildSeqSectionBar(options)` — same shape as `_buildCtrlSectionBar` but querying sections inside `.wam-section-seq` (`.wam-section` not already in the top bar). Pills use `data-seq-stage`.
2. **`sequencer-panel.js`**: no changes required; sections are already `.wam-section` elements in the seq container. Optionally set `data-seq-section="..."` on each (Sequencer/Humanize/Generate/Patterns & Chain) for stable ids.
3. **`controls-css.js`**: reuse `.wam-ctrl-bar` styles; add `.wam-seq-bar` alias if needed (likely no new CSS needed).
4. Handle missing optional sections (Humanize/Generate absent when not applicable) — pills only for present sections; "All" hidden when < 2 sections.
5. Default: all shown (current behavior), with an `options` flag to start collapsed only when the user previously collapsed them (persist per-host if needed — start simple: default open, no persistence).

## Tests

- `tests/fx-chain.test.js`-adjacent: new `tests/seq-section-toggles.test.js` — build a controls panel, assert pill count matches sub-sections, click pill → section hidden, "All" button toggles all, "All" state reflects every-open.

## Acceptance

- [ ] `npm test` green; `npm run build` clean.
- [ ] Seq sub-sections toggleable like Ctrl sections; masonry re-layouts.
