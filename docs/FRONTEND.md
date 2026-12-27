# Frontend Architecture

## Component Model

All UI is built with vanilla Web Components (`HTMLElement` subclasses). Light DOM (no Shadow DOM), CSS injected once per component. General conventions: [.ai/skills/oversite-web-components.md](../.ai/skills/oversite-web-components.md).

## Component Inventory

| Component | Tag | File | Purpose |
|---|---|---|---|
| `WebAudioKnob` | `<wam-knob>` | `knob.js` | Rotary param control (the default for instrument params); fires `knob-input` |
| `WebAudioSlider` | `<wam-slider>` | `slider.js` | Compact draggable + click-to-type pill control with linear/log scale and accent fill (shared base for `<wam-bpm>`); fires `slider-input` |
| `WebAudioBpm` | `<wam-bpm>` | `bpm.js` | BPM-configured specialization of `<wam-slider>` (used in `<wam-transport>`, `<preset-lab>`, `<wam-visual-hud>`); fires `slider-input` |
| `WebAudioStepSeq` | `<wam-step-seq>` | `step-seq.js` | 16/32/64-step pattern grid (one bar of 16 shown at a time, with bar tabs + Follow) with note select and accent toggles |
| `WebAudioWaveform` | `<wam-waveform>` | `waveform.js` | Click-to-cycle visualizer: FFT bars → oscilloscope → scrolling history → spectrogram waterfall |
| `WebAudioInstrumentScope` | `<wam-instrument-scope>` | `instrument-scope.js` | Per-instrument visualization band in its own section after Seq (opt-in `static SCOPE = true`): pitch-locked Scope, scrolling Wave, spectrum + filter curve, envelope with note dots. See [Instrument Scope](#instrument-scope-instrument-scopejs) |
| `WamVideoSurface` | `<wam-video-surface>` | `video-surface.js` | Canvas that draws a Video Slicer's current frame; bind with `surface.bind(instrument)`, move it anywhere, several can show one instrument. See [Video Slicer picture](#video-slicer-picture-video-surfacejs) |
| `WebAudioFxUnit` | `<wam-fx-unit>` | `fx/fx-unit.js` | UI over an `FxChain` with collapsible FX stage pills + `All` toggle, per-stage undoable `Reset` buttons, a `Limit` normalization stage (`Limit` toggle + `Thresh dB` + `Gain dB`), and an optional `stages` allowlist (used by Transport Master FX to show only `eq`, `filter`, `delay`, `reverb`, `limiter`) |
| `WamDrawer` | `<wam-drawer>` | `drawer.js` | Shared slide-out tool panel; one panel open at a time, dismissed via close/backdrop/Escape |
| `WamMidiInputPicker` | `<wam-midi-input-picker>` | `midi-input-picker.js` | Web MIDI access manager + device dropdown; normalizes note/CC into `wam-midi-message` events |
| `WamMidiMonitor` | `<wam-midi-monitor>` | `midi-monitor.js` | Live debug view of normalized `wam-control-input` events |
| `InstrumentSourcePicker` | `<wam-instrument-source-picker>` | `instrument-source-picker.js` | Instrument-bus dropdown for FX modulator/carrier/trigger routing; emits `source-change` |
| `WamMixer` | `<wam-mixer>` | `mixer-panel.js` | Bottom-docked multi-track mixer (desktop + mobile `.wam-dock-sheet`: vertical faders with pooled track/master VU meters on one RAF loop, pan bars, mute/solo, Master strip, All-Tracks trim). Faders and pan bars drag *relative* and slower than the pointer (`MIX_DRAG_PIXELS` = 300 px for the full range, Shift 5× finer), so grabbing never snaps the value to the pointer |
| `WamSceneGrid` | `<wam-scene-grid>` | `scene-grid.js` | Scene launcher (`▤ Scenes` view): rows = scenes, columns = tracks; ▶ launch on the quantize grid (Shift = next bar), ● Capture, click-cycle cells (hold → patterns → silent), right-click = capture one track. Owns no state: driven by the headless `SceneBank` + playground callbacks. Capture saves a muted track as silent; launching re-applies each cell's sound snapshot via `ctrl.applySceneCell()` and unmutes tracks the scene plays (silent cells stop triggers without muting, so tails ring; dashed Mute outline). Solo / volume / pan are never touched |
| `WamTracker` | `<wam-tracker>` | `tracker-view.js` | Interactive vertical Tracker pattern editor (`00..15` rows, QWERTY piano + MIDI recording, block selection, copy/paste, transpose, undo/redo, live playheads) |
| `WebAudioLaunchkeyMap` | `<wam-launchkey-map>` | `launchkey-map.js` | On-screen mirror of Novation Launchkey Mini MK3 (8 global knobs, 16 Jam/Slices/Steps/Global pads, 25 playable mini-keys); stacked below LCXL & Launchpad |
| `WamValueHud` | `<wam-value-hud>` | `value-hud.js` | Top-of-screen popup (mobile-stacked label above value + "was …" + Reset): live value of whatever knob / fader / step is changing, plus ↶ / ↷ undo-redo and Ctrl/Cmd+Z |
| `UiLibraryApp` | `<ui-library>` | `../app/ui-library.js` | `#ui-library` component workbench/showcase page (tokens, controls, UI kit, transport/FX, sequencers, live instrument strip, multi-touch playground) |
| `*Controls` | various | per-instrument files | UI panel for each instrument; wraps instrument + analyser + FxUnit + waveform |

### `WebAudioControlsBase` layout

`ui/controls-base.js` keeps the core (constructor, `bind()`, subclass hooks, FX unit, routing, panel visibility, and composed `SequencerPanel` / `PresetPanel` panels); CSS injectors live separately in `ui/controls-css.js` and `ui/step-seq-css.js`. Feature code lives in `ui/controls/`, each file a plain class whose methods are installed onto the base prototype by `installMethods()` (`controls/install.js`):

| File | Feature |
|---|---|
| `controls/param-controls.js` | schema-driven knob/select/toggle builders + public hardware/inspection API |
| `controls/sequencer-panel.js` | standalone `SequencerPanel` (step grid, Length select, pattern tabs A, B, … with add/remove, mini strips, chain bar, Humanize section (Swing/Jitter/Vel± knobs), Generate section (Rand: whole pattern / rhythm only / notes only / extras only, with Style, Hits, Notes, Lengths and Extras menus; Evolve; Shift; Undo), Playback section). Order in the Seq group: Patterns & Chain and the other sections, then **Steps last**, which is the one open by default) |
| `controls/sequencer-ui.js` | thin prototype facade delegating to `this._seqPanel` |
| `controls/playback.js` | `step()` (→ `PatternTrack`), launch / volume / mute / randomize pattern |
| `controls/evolve.js` | Evolve adapter + Evolve / Keep / Return |
| `controls/jam.js` | jam binding / keys / trigger notification, jam-learn input interception, `wireJamPress()` (fire on each pointer's press for multi-touch), jam timing via `global/jam-mode.js` |
| `controls/preset-panel.js` | standalone `PresetPanel` — slim live performance controls by default (`◀ ▶` steppers, `⚄ Rand`, `≈ Mutate`, `↶`/`↷`, `💾 Save`) plus per-section `⚄` selective randomize buttons on every randomizable Ctrl section; opt-in `options.curationMode` enables full curation management |
| `controls/preset-curator.js` | `PresetCurator` workbench (`🎲 Gen 8` / `≈ Breed 8` candidate pills, 1-click tag pills, modal-free `💾 Save`, 1-click `✕ Toss` + `↶ Restore`), hosted by `#preset-lab` (`src/app/preset-lab.js`) or inline when `curationMode: true` |
| `src/app/source-bench.js` | `<wam-source-bench>` in `#preset-lab`: feeds instruments that work on other tracks (`BENCHES`: Granular's source, the Vocoder's voice and synth). Each slot plays one of `FEEDS` (loops, synths, noise, mic) through its own `Channel` and tap, announced with `instrument-bus-update` like playground tracks, so the instrument's own pickers and `restoreLinks()` make the link. Level is set before the tap. Hear switches source / result / both; the mic never goes to the speakers. Keys plays the slot's synth (or the instrument) from the computer or on-screen keyboard. |
| `controls/presets.js` | thin prototype facade delegating to `this._presetPanel` |
| `controls/sound-design-ui.js` | thin prototype facade exposing `SoundDesignControls` API (`randomizeSound`, `canUndoSound`, etc.) |
| `controls/section-masonry.js` | `SectionMasonry` regular `1-col`/`2-col` macro-column skyline packer for `.wam-section-top > .wam-controls`, keeping `Ctrl` above a divided dedicated `FX` band (`[data-fx-section]`); falls back to CSS `flex-wrap` when unmeasured |
| `controls/serialization.js` | `toJSON` / `fromJSON` + hooks |

`installMethods` throws on a name collision, and groups are installed **before** `applyInputLearnMixin` (the mixin only fills gaps; `jam.js` overrides `_handleControlInput`). Pinned by [tests/controls-split.test.js](../tests/controls-split.test.js).

## Controls Companion Pattern

Each instrument file exports the audio class (default export) and a `*Controls` element (`extends WebAudioControlsBase`). The instrument owns the sound and its param schema; the Controls element is UI over it and holds a reference to the instrument, never the other way round.

Contract (provided by the base; subclasses fill in the hooks):

```js
controls.bind(instrument, ctx, { color, title, fx })  // build UI + audio routing
controls.connect(masterGain)                          // route the channel's output
controls.step(index, time, stepDurSec)                // called on each clock tick (sequenced types)
controls.setActiveStep(i)                             // step indicator
controls.bpm = 128                                    // propagates tempo (FX, instrument)
controls.toJSON() / controls.fromJSON(obj)            // song format, see State Persistence

// Subclass hooks
static SLIDER_DEFS = sliderDefs(Instrument.PARAMS)    // derived; never hand-written for schema instruments
_buildControls(controls, expanded, mkSlider, ctx, options)
_seqInitOptions(color) / _triggerJam(time, dur)       // sequencer + jam behavior
_onSliderInput(param, value) / _restoreParam(key, val)
_extendJSON(obj) / _restoreExtra(obj)
```

Signal chain after `bind()` (a `Channel`, `global/channel.js`):

```
instrument._out → Channel.input → FxChain → preFader ─→ fader → panner → connect() target
                                              │          └→ post ─→ AnalyserNode → <wam-waveform>
                                              │                  └→ AnalyserNode → VU meter
                                              └─ bus / sidechain taps (controls.preFaderOutput)
```

The analysers tap post-fader. Bus sends tap `preFaderOutput` (post-FX, pre-volume/mute), so muting a track doesn't kill its sidechain key.

## Channel Strip

Every Controls component includes a permanent channel strip (always visible, not inside the collapsed panel):

- **Volume**: `controls._channel.volume` (not `instrument.volume`) — compact inline 20 px dial on the strip (shows value badge while dragging; double-click resets to the track's starting level)
- **Pan**: `controls._channel.pan` (`StereoPannerNode`) — compact inline 20 px dial right next to `Vol` on the strip (double-click resets to center `0`)
- **Mute / Solo**: independent flags on the `Channel`, stacked horizontally (`M` / `S`) in the strip. The fader gain is derived as `volume × !muted × !soloSuppressed`, so nothing has to remember a pre-mute volume
- **Track VU meter** — `controls.meterAnalyser` taps post-fader and renders inside `<wam-mixer>` on one shared `requestAnimationFrame` loop (individual instrument strips omit inline VU canvases; Transport keeps the Master meter and pauses it while the mixer is open)
- **Reorder controls** (when `onMove` is provided) — a drag handle (`⋮⋮`) at the start of the strip plus inline `▲` / `▼` buttons for undoable rack reordering
- **Inline remove action** (optional) — passing `onRemove` in `bind(instrument, ctx, { ..., onRemove })` / `createChannelStrip(..., { onRemove })` renders a compact `.wam-strip-remove-btn` (`✕`) inline at the right edge of the strip (`stopPropagation()` keeps it separate from collapse toggling)

The strip is created by `createChannelStrip()` (exported from `controls-factory.js`). The strip never mutates its host panel: clicking it dispatches a bubbling `strip-collapse-toggle` event, and the owning panel (`WebAudioControlsBase`) decides whether to toggle `data-collapsed` on itself. Collapse policy (`CHANNEL_STRIP_COLLAPSED_DEFAULT`) lives with the panel, not the strip.

Instrument strips carry `[data-instrument-strip]` and have two rows:

- **Header row**: `⋮⋮` + `Name`, the `54 px` `Waveform` (only while the track is open: a collapsed track removes it and disconnects its analyser; with **Health** open, the track's load bar takes its place), a uniform `Jam` slot across synths/looper/slicer/vocoder, `Mute + Solo`, and the `172 px` `Ctrl / FX / Seq / Scope` toggles (the order the parts appear in the panel; instruments without a scope keep an invisible Scope slot, `data-placeholder`, so the columns line up; buttons carry `data-panel`). Collapsed tracks hide the ✎ rename button and the Ctrl / FX / Seq / Scope toggles (`.wam-strip-nav-group`): a track's title (with chevron) is what opens it, and the toggles only appear on the open, focused track. The other columns stay the same, so tracks still line up down the rack.
- **Extra row** (`.wam-strip-extra-group`, open panels only): `Vol` / `Pan` (`.wam-strip-level-group`) on the left, then `▲`/`▼`, copy `⧉` and `✕` on the right. Collapsing hides the whole row.

The transport strip (`noCollapse`) has no extra row and keeps its volume knob inline.

### Knob reset (double-click / double-tap)

Every `<wam-knob>` (and `<wam-slider>`) resets on double-click with the mouse, or double-tap on touch (a second press within 320 ms / 24 px; mobile browsers don't fire `dblclick` reliably). `resetToDefault()` emits the normal `knob-input` / `slider-input`, so undo, MIDI learn and FX all see it like a drag. The target is resolved at click time by `knob.defaultValue`: a `resolveDefault()` callback property if set, else the `default` attribute. No default means no reset.

**Modified indicator.** The same default drives a visual cue ([src/web-audio/ui/modified-state.js](../src/web-audio/ui/modified-state.js)): a knob/slider whose value differs from `defaultValue` by more than half a step gets `data-modified` (label + value text in the accent color); at its default the value text is muted (`data-has-default`). Controls with no default keep the plain accent look. It re-checks on every render, when `resolveDefault` is assigned, and when the preset panel's `loadedName` changes (preset load, song load) via `refreshModifiedIn(host)`. So "modified" means *changed since the loaded preset*; strip pan/volume compare to their `default` attributes. Registered instrument selects and toggles (`_registerSelect` / `_registerToggle`) get the same `data-modified` on the element and its `.wam-ctrl` wrapper (label in the accent color; select text too) from `ControlsBase._refreshChoiceModified()`, which compares the instrument's value to the loaded preset's (else the starting value) after every `knob-input` and on preset/song load. FX unit knobs compare to their `default` attribute (the neutral `FX_DEFAULTS` value, same as reset), and FX toggles (`_addToggle`) mark themselves against `FX_DEFAULTS` in their visual sync.

| Knob | Resets to |
|---|---|
| Instrument params (`_makeNumericControl`) | `_paramDefault(param)`: the **loaded preset's** value (`PresetPanel.presetValue`, built-in or user preset), else the built-in `Default` preset, else the value when the knob was built (part-level params like octave aren't in presets), else the schema's `legacyDefault` |
| FX knobs (`fx-unit.js` `_addSlider`) | `FX_DEFAULTS[param]`, the neutral value "Reset FX" uses |
| Filter sweep, strip Pan, Humanize | `0` (center / off) |
| Strip Volume | the track's starting level |
| Time-stretch Pitch | `0` |

The loaded preset is `PresetPanel.loadedName`, set when a preset is chosen and saved in `toJSON()` as `preset` (restored without re-applying it: the saved params win).

### Volume node vs. instrument volume

The channel strip volume is the `Channel`'s volume (`this._channel.volume`). `instrument.volume` is the instrument's own pre-FX output gain, which presets may set. Don't use it for the mixer level.

The strip's slider is `this._channelStripVolSlider`. `this._sliders["volume"]` can be overwritten by `mkSlider()` when an instrument exposes its own `volume` param, so use `_channelStripVolSlider` when you specifically need the strip control.

## CSS Architecture

### Injection Pattern

All component CSS is injected once per page via a static `#cssInjected` flag:

```js
static #cssInjected = false;
static _injectCSS() {
  if (WebAudioSlider.#cssInjected) return;
  WebAudioSlider.#cssInjected = true;
  const style = document.createElement("style");
  style.textContent = `...`;
  document.head.appendChild(style);
}
```

`injectControlsCSS()` (exported from `controls-factory.js`) injects shared `.wam-*` class styles used by all controls components.

### Panel UI kit (`ui-kit-css.js`)

Drawer panels and other app chrome (not instrument controls) share one compact look from [`ui/ui-kit-css.js`](../src/web-audio/ui/ui-kit-css.js). Call `injectUiKitCSS()` (idempotent) and use these classes instead of inline styles or one-off button CSS:

| Class | What |
|---|---|
| `.wam-btn` | 24px button. `data-tone="accent"` (primary action), `"danger"`, `"ghost"`; `data-active` = pressed |
| `input.wam-input` | 24px text/search field (element + class so it beats PicoCSS, see below) |
| `.wam-row` | wrapping flex row of controls; a `.wam-grow` child fills the space |
| `.wam-grid-2` | full-width 2-column grid of equal (50%) buttons; `data-span="2"` makes one span the row |
| `.wam-seg > .wam-btn` | segmented toggle (sort modes, views); one `data-active` |
| `.wam-kit-head` | section header: `.wam-kit-title` (small caps) + `.wam-kit-count`, then a `.wam-seg` or `.wam-kit-end` pushed right |
| `.wam-list > .wam-list-row` | data list, used instead of a `<select>` when rows need extra info: `.wam-list-main` (`.wam-list-name` + `.wam-list-sub`), `.wam-list-meta` (right-aligned), `.wam-list-actions`; `data-active`, `data-clickable`. Rows are `flex: none` so a long list scrolls rather than squashing rows (squashed rows made the two text lines overlap) |
| `.wam-kit-empty`, `.wam-kit-hint`, `.wam-kit-status[data-level="error"]` | empty state, help text, status line |

It reads only theme tokens, so every theme restyles it, and touch screens get 32px controls. Current users: the Songs panel (`<wam-arrangement-library>`) and *Recover an autosave*. Candidates to move onto it: the other drawer panels (MIDI, Sync, Evolve, Record) and the near-identical `.wam-view-chip` / `.wam-col-chip` / `.wam-footer-btn` styles.

### SVG Icons (`icons.js`)

UI glyphs and pictographic emoji are replaced by inline Lucide SVGs from [`ui/icons.js`](../src/web-audio/ui/icons.js) (24×24 `viewBox`, 2px round stroke, `currentColor`, `aria-hidden="true"`, no runtime dependency — only used icons are inlined).

- **Helpers**: `icon(name, { size, filled, cls })`, `iconLabel(name, text, opts)` (escapes text), `setIcon(el, name, text, opts)`, `setLabel(el, spec)` (`"icon:play Start"` / `"icon:x"` / plain text), `hasIcon(name)`, `iconNames()`, and the `<wam-icon name="..." size="...">` element.
- **Plain-text sinks**: `title`, `data-tooltip`, `aria-label`, `<option>`, and toast/HUD strings use plain words instead of emoji glyphs.
- **Adding an icon**: copy the inner SVG markup from [lucide.dev](https://lucide.dev) (ISC License) into `ICONS` in `src/web-audio/ui/icons.js`. All icons and button alignment tiers are previewed in the **Icons** section of `#ui-library`, and `tests/icons.test.js` checks for missing names and stray pictographic emoji in `src/`.


### Theming & Control Height Tokens (`theme-css.js`)

Global design tokens and theme presets live in [`ui/theme-css.js`](../src/web-audio/ui/theme-css.js) (`injectThemeCSS()`, `initTheme()`, `applyTheme()`, `getTheme()`, `WAM_THEMES` — re-exported from `controls-factory.js` and automatically injected by every control, panel, and app entry point). Tokens are injected once inside `:where(:root)` (zero specificity) and **prepended** to `document.head` so any host stylesheet or `[data-wam-theme]` override wins cleanly without `!important`.

- **Built-in theme presets (`WAM_THEMES`)**: `obsidian` (default), `slate` (`Studio Slate`), `analog` (`Warm Analog`), `terminal` (`Phosphor`), `contrast` (`High Contrast`), and `monolith` (`Monolith` — mid-contrast monochrome graphite with `0px` radii). `applyTheme(id)` sets `<html data-wam-theme="...">`, persists to `localStorage` (`wam_theme`), and fires `Events.THEME_CHANGE`; Playground exposes a compact `<select data-theme-select>` switcher in the **Setup** group of `.wam-topbar-tools`. The launchers sit in labeled `.wam-tool-group[data-tool-group]` sub-grids: **Song** (New, Songs, Share, Record), **Perform** (Jam mode, Evolve), **MIDI** (MIDI devices, plus on wide screens the LCXL / Launchpad / Launchkey side-column view toggles `[data-col-toggle]`), **Setup** (Sync, Theme, UI SFX, Health), **Open** (3D Viz, Data HUD, Sounds). Every launcher has a pop-up tooltip: titles inside the toolbar move to `data-tip` (including ones set later, via a MutationObserver) and show in one fixed `.wam-float-tip` on `<body>`, clamped to the viewport so the side column can't clip it; selects keep `title`. The view bar above the rack (`.wam-view-bar`) holds the main workspace toggles in three `.wam-view-group`s with small `.wam-view-group-label` headers: **Song** (Rack, Scenes, Auto-arrange; while Auto is on its settings show as a full-width accent-bordered panel under the bar), **Play** (Mixer, Pads, Keys, Steps), and Visuals. The Tracker toggle is hidden for now (`toggleTracker()` still works). A dashed **+ Add Instrument** button (`[data-rack-add]`) at the bottom of the rack is the only way to add an instrument: it opens into a menu of instrument types plus *Paste Instrument JSON* inside its own dashed box (`.wam-rack-add-wrap` / `.wam-rack-add-menu`). Picking one, Esc, or a press outside closes it. There is no Add drawer panel, menu launcher, or footer button.
- **Complete panel token coverage**: semantic surface, border, text, shadow, and UI accent tokens (`--wam-bg-*`, `--wam-border-*`, `--wam-text-*`, `--wam-ui-accent*`, `--wam-font-*`, `--wam-radius-*`, `--wam-select-scrub-icon*`) drive controls/FX panels as well as standalone tool panels (`<wam-mixer>`, `<wam-tracker>`, `<wam-step-seq>`, `<wam-piano-roll>`, `<wam-drawer>`, `<wam-value-hud>`, hardware maps, Playground, and Preset Lab).
- **Menu toggle state**: `.wam-launcher`, `.wam-view-chip`, `.wam-footer-btn` and the MENU button share one `[data-active]` rule in `playground.js` (accent fill, accent border, bottom bar). On/off settings also set `data-led` for an indicator light (hollow = off, lit = on). Keep their `:hover` styles inside `@media (hover: hover)`: on touch, hover sticks after a tap and hides the real state.
- **2-Tier Control Height Grid (Option A)**:
  - Section headers (`.wam-section > .wam-title`): fixed `min-height: var(--wam-section-title-h)` (`18px`), aligning plain titles and `.wam-title-row` header controls (`.wam-section-rand-btn`, `.wam-title-toggle`) identically.
  - Control labels (`.wam-section-controls .wam-ctrl > label` & `.wam-knob-label`): `var(--wam-label-h)` (`12px`) + `var(--wam-label-gap)` (`2px`).
  - **Compact tier (`42px` total = `12px` label + `2px` gap + `28px` `--wam-ctrl-h-compact`)**: used in `.wam-pattern-row`, `.wam-preset-section`, and `[data-density="compact"]` so `Humanize` `xs` knobs (`28px` dial), sequencer selects/num-inputs/action buttons (`28px`), and `Patterns` tab + mini-strip (`19px + 2px + 7px = 28px`) share the exact same height.
  - **Standard tier (`58px` total = `12px` label + `2px` gap + `44px` `--wam-ctrl-h-std`)**: default in `Ctrl` & `FX` sections so standard knobs (`32px` SVG + `2px` gap + `10px` value readout = `44px` body), full-height buttons/selects/sliders (`44px`), EQ graph canvas (`58px`), and 2-row horizontal `.wam-enum-stack` dropdowns (`2 × 27px + 4px = 58px`) align cleanly.

Per-instrument accent colors still cascade via CSS custom properties on the panel element (`--slider-accent`, `--fx-accent`) falling back to `var(--wam-accent-default)`:

```js
this.style.setProperty("--slider-accent", options.color || "#0f0");
this.style.setProperty("--fx-accent", options.color);
```

All child elements (knobs, sliders, step buttons, active pills, waveform borders) read `--slider-accent` or `--fx-accent`. Changing global `--wam-*` tokens re-themes the chrome without losing per-instrument accent cascades.

### PicoCSS

The app shell uses [PicoCSS](https://picocss.com/) v2 for base typography, forms, and layout. Limit component CSS to `.wam-*` scoped selectors to avoid collisions.

#### Overriding PicoCSS on `<input>` elements

PicoCSS v2 uses CSS Level 4 `:not(A,B,C,...)` to target form elements with rules like:

```css
/* specificity: (0,1,1) — one element + one attribute from :not() */
input:not([type=checkbox],[type=radio],[type=range]) {
  height: calc(1rem * var(--pico-line-height) + var(--pico-form-element-spacing-vertical) * 2 + ...);
}
input:not([type=checkbox],[type=radio],[type=range],[type=file]) {
  padding: var(--pico-form-element-spacing-vertical) var(--pico-form-element-spacing-horizontal);
}
```

A bare class selector like `.wam-num-input` has specificity `(0,1,0)` and **loses** to these rules, even with our style tag injected after PicoCSS.

**The fix**: include the element type in the selector — `input.wam-num-input` — which reaches `(0,1,1)`, tying PicoCSS's specificity. Since `injectControlsCSS()` appends a `<style>` tag via `document.head.appendChild()`, it always lands after the PicoCSS `<link>` in source order. Equal-specificity rules resolve by source order, so ours win. No `!important` needed.

**Rule**: whenever a `.wam-*` class is applied to an `<input>` element, use `input.wam-class` (not just `.wam-class`) in `injectControlsCSS()` to ensure it overrides PicoCSS form element rules. `<button>` and `<select>` are not affected — PicoCSS targets them with lower-specificity selectors that our class rules already beat.

## Knob / Slider Components

`mkSlider()` creates a `<wam-knob>` unless the def sets `knob: false`, in which case it creates `<wam-slider>`. Both take these attributes:

| Attribute | Type | Description |
|---|---|---|
| `param` | string | Property name on the bound instrument |
| `min` | number | Minimum value |
| `max` | number | Maximum value |
| `step` | number | Increment |
| `scale` | `"log"` or omit | Logarithmic mapping for frequency controls |
| `value` | number | Initial value |
| `data-tooltip` | string | PicoCSS tooltip shown on hover of the label text only |

Knobs fire `knob-input` and sliders fire `slider-input`, both with `detail: { param, value }`, and both bubble. `WebAudioControlsBase` listens for both: volume and pan go to the `Channel`, and everything else goes to `_onSliderInput(param, value)` (default: `instrument[param] = value`). Then it calls `_emitChange()`.

### Tooltips

Set `tooltip` on the param's `PARAMS` entry (on the instrument). `mkSlider()` reads it from the derived `SLIDER_DEFS` and sets `data-tooltip` on the outer `<wam-slider>` element. `WebAudioSlider._build()` then moves the attribute from the outer element to the inner `.wam-label-text` span, so the PicoCSS tooltip triggers on the label text.

## UI Controls Rule: every control needs a label and tooltip

**Every interactive control — slider, select, button — must be wrapped so it has a visible label and a hover tooltip.** This is the single most important layout rule in the codebase. Bare `<select>` or `<button>` elements appended directly to a section are not acceptable.

### Sliders

`<wam-slider>` handles this natively. Set `label` (visible) and `data-tooltip` (hover) on the element:

```js
const s = document.createElement("wam-slider");
s.setAttribute("label", "Cutoff");
s.setAttribute("data-tooltip", "Low-pass filter cutoff frequency.");
```

Or, in `_buildControls()`, by param name (label and tooltip come from `PARAMS`):

```js
sec.appendChild(mkSlider("cutoff"));
```

### Selects and Buttons: `createCtrl()`

Any non-knob control (a `<select>`, a `<button>`, a number input) must be wrapped with `createCtrl()` from `ui/controls-factory.js` (subclasses import it from `controls-base.js`, which re-exports it). This creates a `div.wam-ctrl` containing a `<label>` (with optional PicoCSS tooltip) and appends the control as a child:

```js
import { createCtrl } from "../ui/controls-base.js";

// Select
const mySelect = document.createElement("select");
mySelect.className = "wam-select";
// ... populate options ...
const ctrl = createCtrl("Shape", { tooltip: "Oscillator waveform shape." });
ctrl.appendChild(mySelect);
sec.appendChild(ctrl);

// Button
const btn = document.createElement("button");
btn.textContent = "Randomize";
const btnCtrl = createCtrl("Rand", { tooltip: "Randomize the sequencer pattern." });
btnCtrl.appendChild(btn);
sec.appendChild(btnCtrl);
```

**Signature:**
```js
createCtrl(labelText, { wide = false, tooltip = null } = {}) → HTMLElement
```
- `wide: true` sets `min-width: 220px` instead of the default `110px` — use for longer selects.
- `tooltip` is set as `data-tooltip` on the `<label>`, so PicoCSS shows it on label hover only (not on the input itself).

### What this produces

```html
<div class="wam-ctrl">
  <label data-tooltip="Oscillator waveform shape.">Shape</label>
  <select class="wam-select">...</select>
</div>
```

Enum and bool **params** don't need this by hand: `mkSlider("filterType")` builds the labeled select (or an On/Off toggle for a bool) from the schema (`ui/controls/param-controls.js`; labels from `optionLabels` / `OPTION_LABELS`). Only for a non-param select or toggle (e.g. chord size), build it with `createCtrl` and call `this._registerSelect(param, el)` / `_registerToggle(param, el)` so it dispatches `knob-input` and is restored and preset-synced automatically.

---

## Controls Layout: `createSection()`

All instrument-specific parameter groups use `createSection(label)` from `controls-factory.js`:

```js
const { el, controls } = createSection("Envelope");
controls.appendChild(mkSlider({ param: "attack", ... }));
controls.appendChild(mkSlider({ param: "decay", ... }));
expanded.appendChild(el);
```

This produces:

```html
<div class="wam-section">
  <div class="wam-title">Envelope</div>
  <div class="wam-section-controls">...</div>
</div>
```

Key CSS classes:
- `.wam-section` — groups a title and controls row
- `.wam-title` — section label (also used for channel strip title)
- `.wam-section-controls` — flex row for sliders, selects, and buttons
- `.wam-ctrl` — labeled wrapper for any non-slider control (see above)
- `.wam-select` — styled `<select>` (max-width: 160px for instrument controls; 120px inside FX unit); `installSelectTouchScrub()` in `ui/drag-control.js` adds delegated vertical touch-scrubbing (`>= 10px` vertical slide steps options with `<wam-value-hud>` feedback and suppresses the trailing click, while short taps still open the native OS picker normally; opt out via `[data-no-scrub]`)

Do not use `.wam-controls` as a section container — use `createSection()` instead.

## Step Sequencer UI

`<wam-step-seq>` renders a 16-, 32- or 64-step grid. Each step has:
- **Active toggle** (click): enables/disables the step
- **Note select** (dropdown): MIDI note from the current scale
- **Accent toggle** (shift-click or secondary button): boosts velocity

Opt-in per-step controls (enabled via the `init` options `accent` / `probability` / `ratchet` / `conditions`):
- **Probability** (slider, 0–1): chance the step fires
- **Ratchet** (selector, 1/2/3): subdivides the step into repeats
- **Trig condition** (dropdown): Elektron-style `X:Y` bar-cycle gate — the step fires only on pass X of every Y bars. Options are built from `CONDITION_GROUPS` in [src/web-audio/global/sequencer-conditions.js](../src/web-audio/global/sequencer-conditions.js) into grouped `<optgroup>`s; that module is the single source of truth shared with the playback evaluator (see [docs/BACKEND.md](BACKEND.md#step-trig-conditions-gate-by-bar-cycle)).

**The note and condition menus are filled on first use.** Until one is touched or focused, its `<select>` holds a single option, the current value; `_fillMenu()` adds the rest. Read choices from `noteOptions` / `CONDITION_GROUPS`, never from a step menu's `<option>`s.

The component fires `step-change` events. Controls serialize/restore step state via `toJSON()`/`fromJSON()`. `<wam-piano-roll>` renders an alternate note/slice piano roll over the same steps with a selected-step inspector (`+ Ctrl Lock…` for per-step instrument params and `+ FX Lock…` for `FX_LOCK_PARAMS`, shown as `CTRL` / `FX` badged chips with Shift-drag sliders and `Clear`). In pitched mode it also provides a compact toolbar above the grid (`-Oct`/`+Oct`/`Reset` to expand across `C0–C8`, `Chrom` toggle with dimmed off-scale rows, and undoable `-8va`/`+8va` pattern transpose; extended-octave notes keep their octave across scale changes), direct horizontal note-length drawing and `.wam-pr-resize` tail resizing (diagonal drag switches to melody painting, clicking a tail resizes its note), crosshair row/column hover highlighting, themed floating tooltips via shared `ui/float-tip.js` (pitch, step span, accent/prob/ratchet/cond, Ctrl/FX locks; suppressed on touch), piano-key glissando auditioning, and keyboard shortcuts (`ArrowLeft`/`ArrowRight` step, `Shift+ArrowLeft`/`ArrowRight` length, `ArrowUp`/`ArrowDown` pitch or `Shift` octave, `Delete`/`Backspace` clear).

The piano roll stays mounted (hidden) once opened and **remembers its view per pattern** for the session: `restoreView(patternName)` runs on open and on pattern switch, returning to where you left that pattern, or centering on its notes the first time (`scrollToActiveNotes()`). The view is saved on scroll as the top visible note plus a pixel offset and the horizontal scroll, so it also survives grid rebuilds that add or remove rows (scale change, an out-of-scale note, song load). It isn't saved in the song.

### Pattern length (16 / 32 / 64)

Each track has **one** pattern length, set with the **Length** select in the Steps header (`SequencerPanel.setPatternLength(n)`, undoable). It resizes every pattern and the Evolve homes. Growing repeats the existing bars, so the track sounds the same until you edit it; shrinking cuts the end. Length is never stored separately: it comes from the step arrays (`patternLength()` in `global/pattern-track.js`), and a song with mixed lengths loads padded to the longest.

- **Grid paging:** `<wam-step-seq>` shows one bar of 16 at a time. Bar tabs (`.wass-bars`) mark the shown bar, bars that have active steps (dot) and the playing bar (underline); **Follow** makes the shown bar track the playhead (off by default, so editing while playing doesn't jump). API: `barCount`, `bar`, `setBar(b)`, `pageOffset`, `follow`; it emits `Events.STEP_PAGE_CHANGE` `{ bar, offset }`.
- **Hardware & mirrors:** the LCXL step buttons, Launchpad rows, Launchkey step pads and the on-screen maps all edit the shown bar (`pageOffset + pad`) and repaint on `STEP_PAGE_CHANGE`.
- **Elsewhere:** mini pattern strips stay 16 dots (each dot covers 2 or 4 steps); Rotate's max follows the length; Randomize / Evolve regenerate fill the whole length (the generated bar repeats); the piano roll shows every step (scrolls horizontally); the tracker shows as many rows as the longest track, with a divider per bar, and dims rows past a shorter track's end.

### Sample folder picker

`SampleFolderPicker` ([ui/sample-folder-picker.js](../src/web-audio/ui/sample-folder-picker.js)) is the **Folder** + **Sample/Loop** dropdowns (with ◀ ▶) shared by the Sampler, Break Slicer, Video Slicer and Loop Player. The host places `picker.folderWrap` / `picker.fileWrap` (the Folder row hides when there's only one folder) and passes a backend for how a selection reaches audio: `catalogBackend(() => instrument)` for catalog instruments, a small custom one in the Loop Player. The picker owns `setFolders(folders, preferredId)` (re-callable when the dev library arrives late; keeps the current or restored selection), `step(dir)` (also the hardware Preset ◀ ▶), `pickRandom()`, `loadEmbedded(name, dataUri)` (dropped files), `toJSON()` → `{ folder, file, fileData? }` and `restore(obj)` (reads legacy `category` / `pool`). A user folder switch selects that folder's first file; the Loop Player starts on "— None —". Model and legacy handling: [BACKEND.md](BACKEND.md#sample-folders-globalsample-foldersjs).

### Media editor (`media-editor.js`)

`<wam-media-editor>` ([ui/media-editor.js](../src/web-audio/ui/media-editor.js)) edits the sample loaded on one sample track; the DSP is headless in [global/media-edit.js](../src/web-audio/global/media-edit.js). It's movable: `editor.bind(ctrl)` takes any Controls set up with `installSampleEdit(proto)` (Sampler, Break Slicer, Loop Player), which adds `getEditableSample()` → `{ key, name, buffer }` (the Loop Player overrides it: one loaded loop), `applyEditedSample(name, dataUri)` (loads the WAV like a dropped file and records an undo that restores the previous `{ folder, file, fileData }`), and `_buildEditButton(row)`: an **EDIT** button that fires a bubbling `wam-edit-media` `{ ctrl }`. The host decides where the editor shows: the playground's `openMediaEditor(ctrl)` opens it in a tab-less drawer panel (`addPanel(id, el, title, { tab: false })`, `setTitle`); the Preset Lab's Media tabs keep one bound above the instrument. Edits stay a draft (`editor.edits`) until APPLY; the editor reloads when the track's sample changes (`CONTROLS_CHANGE`). The Video Slicer turns EDIT off. User guide: [references/loading-media.md](references/loading-media.md) *Editing a sample*.

**Recorded takes.** `editor.editTake({ name, buffer, aligned, beats })` loads a take as a draft that isn't on the track (`hasTake`; track changes don't replace it; APPLY loads it even untouched, named by `takeOutputName`; `discardTake()`). The waveform draws a beat grid at the BPM (origin: the take's first sample when `aligned`, else the trim start); SNAP snaps handles to 1/16 notes; WITH SONG starts PREVIEW on the next bar of `ctrl.clock` while it runs.

### Mic recorder (`mic-recorder.js`)

`<wam-mic-recorder>` ([ui/mic-recorder.js](../src/web-audio/ui/mic-recorder.js)) records the mic for one sample track: `bind(ctrl)`, `arm()` (opens the mic; the meter runs), `record()` / `stop()` / `toggle()`, `disarm()` (closes it; also on `bind(null)` and disconnect). It reads `ctrl.clock` for bar lines and BPM; the host sets `startTransport` so Bars takes can start the song. It fires a bubbling `wam-take-recorded` `{ ctrl, name, buffer, aligned, beats }`; the hosts pass it to `editor.editTake`. Sample Controls get a REC button from `installSampleEdit` (`_buildRecordButton(row)`, event `wam-record-media` `{ ctrl }`). Tests swap the mic and capture node through `getUserMedia`, `createCaptureNode` and `listDevices` properties. Headless capture: [global/mic-recorder.js](../src/web-audio/global/mic-recorder.js) + `mic-capture.worklet.js`.

### Stem exporter (`stem-exporter-modal.js`)

`<wam-stem-exporter>` ([ui/stem-exporter-modal.js](../src/web-audio/ui/stem-exporter-modal.js)) opens from the Playground's **Record** drawer (**Export Stems (WAV)**, next to **Export A/V Loop**). It drives [global/stem-exporter.js](../src/web-audio/global/stem-exporter.js) to render each track (Post-FX, Post-Fader/Pan, skipping Master FX) plus an optional `00-full-mix.wav` across either the full **Scenes arrangement** or an N-bar **Loop** at `16/24/32-bit` and `44.1/48/88.2/96 kHz` (probed against `OfflineAudioContext`), writing into a validated output folder via `showDirectoryPicker` (with an individual-download fallback).

## Waveform Visualizer

`<wam-waveform>` connects to an `AnalyserNode` and renders via `<canvas>`. Click to cycle modes:
1. **History** (`history`, default) — scrolling waveform of the last 6 s
2. **FFT bars** (`bars`) — frequency magnitude bars
3. **Oscilloscope** (`waveform`) — time-domain waveform
4. **Spectrogram waterfall** (`spectrogram`) — scrolling frequency content over time

**History** shares its drawing with the instrument scope's Wave view ([ui/scope-views/rolling-wave.js](../src/web-audio/ui/scope-views/rolling-wave.js) over `RollingPeaks`). It reads the analyser and redraws only when a new pixel column is due (about 20 times a second on the transport strip, not 60). Track strips use a fixed scale: the edges are `TRACK_FULL_SCALE` (0.5, about -6 dBFS), so height is the track's real output level and tracks compare by eye; louder peaks are cut off at the edge.

On the **transport** (`init(…, { master: { reduction } })`) it shows the mix against the ceiling, at a fixed scale:
- The top and bottom lines are 0 dBFS. Peaks are dimmed; the solid body is the average (RMS), so a squashed mix looks like a solid block.
- Columns turn amber when the limiter pulls down more than 1 dB, red past 4 dB or when the signal reaches 0 dBFS (limiter off).
- The number is the average level over the last 3 s in dB RMS, skipping silence: blue below −20 (quiet), green, red above −9 (hot). These are rules of thumb for loud electronic music, set in `rolling-wave.js`; it is not LUFS.
- The analyser mixes stereo down to mono, so a peak in only one channel reads low.

The transport remembers its mode per device (`storageKey`, `wam_master_viz`). Tests: [tests/waveform-history.test.js](../tests/waveform-history.test.js).

## Rendering performance: don't work while unseen

Every channel adds UI that animates or re-renders. These rules keep a 12-track song cheap on the main thread:

- **Canvas animation uses one shared rAF loop per component type** (`<wam-waveform>`, `<wam-level-meter>`). A loop skips an element while `document.hidden`, while an IntersectionObserver reports it off screen or `display:none`, and while its input is silent (it draws the idle state once, then re-probes every 6th frame). The mixer drives its own meters (`manual: true`) and pauses them while closed.
- **Views that rebuild their DOM on app events** (`<wam-mixer>`, `<wam-tracker>`) gate `requestRender()` with `VisibilityGate` ([ui/visibility-gate.js](../src/web-audio/ui/visibility-gate.js)). While hidden they only mark themselves dirty, then render once when they become visible. Per-step work, such as the tracker playhead, is coalesced to one paint per frame.
- **Animation is visual only.** Showing modulation (track LFOs draw a range and a moving dot on the knob) never edits the param. Never dispatch `knob-input` per frame: that writes the animated value into saved params and fires `controls-change` (autosave, mixer/tracker re-render, performance stream) 60 times a second.
- **Closed visuals are torn down.** The embedded visuals iframe is removed when its panel closes.

## Input Abstraction & Learn

Control input from the computer keyboard and MIDI hardware is normalized into a single source-agnostic stream so the "learn" system never has to special-case a device. The layer lives in [src/web-audio/input/](../src/web-audio/input/):

- **`input-bindings.js`** — the contract. Adapters call `registerBindingType(source, { equals, format })`; the rest of the app compares bindings with `bindingsEqual()` and labels them with `formatBinding()` without knowing the source. Adapters dispatch normalized `wam-control-input` events (a `wam-control-input` event carries `{ binding, value: 0..1, trigger }`) and the learn UI dispatches `wam-binding-feedback` (bound / unbound / value) so hardware can mirror state. `migrateLegacyBinding()` upgrades pre-abstraction saved bindings (e.g. a bare keyboard `key` string) to the tagged shape.
- **`keyboard-source.js`** — `KeyboardInputSource` (singleton via `ensureKeyboardInputSource()`) maps non-modifier key press/release to `wam-control-input`. Modifier and lock keys (`IGNORED_KEYBOARD_KEYS`: `Shift`, `Control`, `Alt`, `Meta`, `CapsLock`, etc.) and unmodified Ctrl/Meta/Alt chords are ignored so holding `Shift` for fine knob drag never triggers or learns a binding.
- **`midi-source.js`** — `MidiInputSource` (singleton via `ensureMidiInputSource()`) converts raw `wam-midi-message` events from the picker into `wam-control-input`. Raw MIDI still broadcasts so device-specific handlers (LED feedback, template tracking) can listen too.

### Commands

Beyond per-parameter control input, a binding can be mapped to a high-level **command** — an app action like transport play/stop or instrument navigation, independent of any device. The contract lives in `input-bindings.js`:

- `registerCommandBinding(binding, command)` / `commandForBinding(binding)` — a source-agnostic map keyed by a canonicalized binding (sorted-key serialization, so property order doesn't matter).
- Each adapter checks `commandForBinding()` **before** emitting normal control input; on a match it calls `dispatchCommand(command, …)` which fires a `wam-command` event (`detail = { command, … }`) and skips the control-input path. Commands fire **once, on press** — MIDI note-off is already filtered by the picker, CC releases (value 0) are dropped, and the keyboard adapter ignores the key-up. The keyboard adapter also `preventDefault()`s a matched key so arrows/space don't scroll the page.
- `PlaygroundApp` listens for `wam-command` and runs the action (`_handleCommand`). Default bindings, registered at app init: Launch Control XL **Device** button and keyboard **Space** → `play-stop`; XL **↑/↓** arrows and keyboard **↑/↓** → previous / next instrument; XL **←/→** → knob page; XL **Mute / Solo / Record Arm** → Steps / Mixer / Perform mode for the channel buttons. The XL control→command defaults live declaratively in `midi/launch-control-xl.js` as `DEFAULT_COMMAND_CONTROLS`; the app turns them into bindings via `bindingFor()`.

### Input Learn Mixin

`input-learn.js` exports `InputLearnMixin`, `applyInputLearnMixin(targetClass)`, `INPUT_LEARN_GESTURES_ENABLED`, and `isUnlearnableBinding()`. Applying the mixin gives control panels (`WebAudioControlsBase` and `WebAudioTransportControls`) source-agnostic parameter mapping, auto-mapping (`setAutoBindings`), and saved `_paramBindings` / `_jamBinding` playback. Passive click-and-hold / right-click learn gestures (`_wireInputLearn` and Jam hold-to-learn) are currently disabled (`INPUT_LEARN_GESTURES_ENABLED = false`) because LCXL auto-mapping covers normal controller use and hold-to-learn interfered with Shift fine-drag; `isUnlearnableBinding()` also ensures modifier keys (`Shift`, `Control`, `Alt`, `Meta`, `CapsLock`) and `Escape` can never be learned.

### Focus Manager

`focus-manager.js` exports the `focusManager` singleton. It tracks the focused instrument panel, outlines it with `.wam-focused`, and broadcasts `wam-instrument-focus-change`. Controls dispatch focus on pointerdown so hardware (notably the sequencer buttons) follows the active instrument. Call `focusManager.start()` once at app init.

On focus change, `PlaygroundApp` emphasizes the active instrument: it **opens the focused instrument's panels** (`openPanels()`) and **closes every other instrument's** (`closePanels()`), then scrolls the focused row to just below the sticky transport bar.

**Which panels open.** The first time, `DEFAULT_PANELS` in `controls-base.js`: Ctrl, Seq and Scope, with FX and Mod off. After that, the ones the user left open. Each header toggle click records the state (`_rememberPanels`), so panels revealed by hardware don't count, and closing the last panel by hand goes back to the defaults. Saved per track as `openPanels`, next to `sections` (what's showing now).

### MIDI hardware & bottom-docked sheet

Device drivers live in [src/web-audio/midi/](../src/web-audio/midi/) — see [docs/BACKEND.md](BACKEND.md#midi-hardware-control), the [Launch Control XL map](references/launch-control-xl.md) and the [Launchpad Mini MK3 mapping](references/launchpad-mini-mk3.md). Instrument overview navigation (formerly the standalone `<wam-instrument-minimap>`) now lives inside `<wam-sequencer-overview>`. On both wide desktop and mobile, `<wam-mixer>` opens in the shared fixed bottom sheet (`.wam-dock-sheet`), anchored cleanly above `.wam-footer-bar` (`--wam-footer-offset`) with zero margin gap. The footer scrolls sideways when its buttons (Play, Mix, Grid, Keys, Pads, Undo; the focused-track and LCXL buttons are hidden for now) don't fit, hiding the scrollbar and fading whichever edge has more (`data-more-left` / `data-more-right`).

**Solo API.** Controls expose `soloed`, `setSoloed(on)` and `toggleSolo()`. They go through the same path as the strip's Solo button (`solo-change` → `_applySolo()`, then `controls-change`).

**Side column.** On screens wider than 1100px the playground always shows a fixed right-hand `.wam-side-column` (formerly `.wam-hw-column`; it holds more than hardware). `<main>` and the side column share one inset, `--wam-pane-pad` on the top and sides and `--wam-pane-pad-end` at the bottom (12px / 24px; 8px sides on phones), set in the playground's "App panes" CSS. From top to bottom: the top bar (`<wam-transport compact>`, drawer launchers in labeled groups (see theming above), song name, save status), `<wam-hardware-map layout="column">` when the map placement puts it there ("Auto" with an LCXL connected, or "Right column"), and `<wam-sequencer-overview>`, which shows whether or not any MIDI device is connected. The placement setting now only moves the LCXL map. On narrow screens the top bar goes back to the top of `<main>` (full strip layout, no `compact`), and the overview goes to the MIDI drawer. `compact` is a CSS-only variant (in `transport.js`): two short rows (Play, meter/waveform, BPM; then key/scale, volume, Limit, FX), with the strip name and the control labels' tooltips hidden. Elements moved between these spots must survive disconnect/reconnect: `wam-transport` re-attaches input learn in `connectedCallback`, and `wam-waveform` reuses its canvas and restarts drawing. The overview (`el.driver = launchpadSequencer`) is a host for two standalone surfaces, `<wam-step-matrix>` (every track's steps; 32/64-step patterns stack all bars, toggles are absolute via `driver.toggleStepAt`) and `<wam-jam-pads>` (All / Drums pad modes). The same two elements open on their own in the dock sheet from the view bar's **Play** group (Pads / Keys / Steps) (and the footer Pads button) via `playground.toggleDock("pads" | "keys" | "steps")` (Keys is `<wam-piano-keys toolbar>`, the same keyboard as the Launchkey map's key row; standalone it fits 2–5 octaves to its width); see [jam-surfaces plan](exec-plans/active/jam-surfaces.md). With the `window` attribute they outline the rows shown on the Launchpad, and repaints through `launchpadSequencer.subscribe()` (once per frame at most). The LCXL map uses instrument colors too: `performanceSurface.state` carries `focusedColor` (sets `--wam-hw-accent`, which tints the knob dials and the Steps-mode buttons) and a `color` per fader (its fill and focused label). Choice knobs stay blue, and Mixer/Perform button states keep their semantic green/red/amber. Controls expose `color`, `trackTitle` and `focused` getters for surfaces like this (`trackTitle`, not `title`, which would shadow `HTMLElement.title`). The on-screen `<wam-midi-input-picker>` owns the single `MIDIAccess` for the page; everything else reuses its `.midiAccess` (see [docs/RELIABILITY.md](RELIABILITY.md) for why one access object is mandatory). Manual hardware test checklist: [docs/testing/midi-input-and-led-testing.md](testing/midi-input-and-led-testing.md).

## State Persistence

Every Controls component implements:

```js
toJSON()   // → { params, fx, muted, soloed, pan, jamBinding, midiParamBindings, speedMultiplier,
           //     patternParams, sections, patterns, chain, [evolveEnabled], … }
fromJSON() // ← restores all of it; missing keys keep defaults
```

`params` contains every `SLIDER_DEFS` entry and every schema param (`instrument.constructor.PARAMS`: numbers, enums and bools). All instruments and the vocoder FX use `static PARAMS`; `_restoreExtra(obj)` only keeps fallbacks for legacy song files. Implementation: `ui/controls/serialization.js`.

The app collects all controls' JSON into one state object. The playground autosaves it via [src/app/playground-autosave.js](../src/app/playground-autosave.js) and can encode it as a share link (see *Share links* below).

### Session autosave (playground)

- **Where:** the `autosave` store of the `wam` IndexedDB (same keys as below), with an in-memory copy so `load()` / `recent()` stay synchronous; the playground awaits `autosave.ready()` before restoring, and the Recover list calls `refresh()` (other tabs write too). When the page hides or closes, `flush()` also writes a synchronous localStorage copy, since an async write may not finish; `ready()` folds those copies back in (newest `savedAt` wins) and removes them, which also migrated saves from before IndexedDB. No IndexedDB (or it won't open): localStorage as before.
- **Per tab:** each tab saves to `wam_playground:tab:<tabId>`; the tab id lives in `sessionStorage` (survives refresh). A refresh restores *that tab's* work — another open tab (e.g. one receiving the same MIDI or sync messages) can't overwrite it. A new tab starts from the newest save across tabs. Old single-key saves (`wam_playground_settings`) are migrated on first load.
- **Debounced 400 ms, flushed on `pagehide` / `visibilitychange` / `beforeunload`**, so a refresh right after an edit keeps it.
- **Embedded media stays out of the save:** big `data:` URLs (dropped samples, video clips) are stored once in IndexedDB and the save holds a `wam-media:<hash>` reference (`media: mediaStore` option; `_applyState()` inlines references back). A save waits for new media to be stored, except at page close. Share links and downloads come from the live state, so they stay inline. Details: [RELIABILITY.md](RELIABILITY.md) *Browser storage*.
- **Never silent:** serialization/storage errors log to the console and show a "⚠ Not saving" badge next to the song name; in localStorage-only mode a full store prunes old tab saves and retries.
- **Robust restore:** each instrument restores in its own try/catch (one bad instrument doesn't abort the load or leave saving disabled). The state about to be loaded is backed up first (`wam_playground:backup`). Startup restore doesn't re-save (an unchanged refresh isn't "newer work").
- **Recovery:** Songs drawer → *Recover an autosave* lists recent sessions from any tab plus the pre-load backup. ✕ deletes one (`autosave.remove(tabId)` / `clearBackup()`), and *Delete all but this tab* clears the rest (`removeOthers()`). This tab's own autosave can't be deleted, since it's the live session.

### Songs panel (playground)

`<wam-arrangement-library>` ([ui/arrangement-library.js](../src/web-audio/ui/arrangement-library.js)) is the ♪ Songs drawer. From the top: a **Song title** label and field on one row; **Save to browser** (the `songs` store of the `wam` IndexedDB via `songLibrary`, media by reference; full width unless the dev-only **💾 Save to repo** sits beside it); a 2 × 2 grid of Copy / Paste JSON and Export / Import .json; a filter box; and two lists. Each list has its title and count on one row, with controls on the row below:

- **Bundled songs:** click a row to load it. In dev, the active row gets **💾 Overwrite**. A *Sort* row switches A–Z / Newest (newest *created* first), persisted in `localStorage` (`wam_songs_sort_bundled`).
- **Saved in this browser:** always newest first, with no reordering.

The lists scroll inside fixed heights (bundled `min(40vh, 360px)`, saved `min(30vh, 260px)`). The panel is registered with `drawer.addPanel(..., { fit: true })`, so inline in the side column the drawer drops its 55vh scroll box and you never get a scrollbar inside a scrollbar; the side column itself scrolls. Use `fit` for any drawer panel that scrolls its own lists. Bundled rows show bpm, track count and how long ago the song was *created*; hovering shows the full created and modified dates. Saved rows show when they were saved. Bundled songs load lazily, so their date, bpm and track count come from the `virtual:wam-song-meta` module ([vite-plugins/wam-song-meta.js](../vite-plugins/wam-song-meta.js)). The dates come from the song's own `created` / `modified` fields (ISO strings), so they survive deploys and fresh clones. The dev repo save ([vite-plugins/wam-song-store.js](../vite-plugins/wam-song-store.js) `stampSongDates`) stamps them: `modified` is set to now, and `created` is kept from the file being replaced. `_getState()` also writes them, carrying the loaded song's `created`. Songs without the fields fall back to the file's last git commit time, or to its mtime.

**Tapping a song** marks its row "Loading…" right away, before the file downloads (some are over 2 MB) and before the page is busy building tracks. While playing, the row then reads "Next" until the song swaps in on a bar. Only the last song tapped loads: `_requestLoad()` drops an earlier one that is still downloading, and `arrangement-load-start` tells the playground to drop one that is queued or being built (`_dropQueuedSong()`). Stop drops a queued song; one already built and waiting for its bar swaps in at once. Start new load buttons through `_requestLoad()`, not `_fireLoad()`.

**Building the song:** `_applyState()` builds the new tracks off the page in ~12 ms slices (`BUILD_SLICE_MS`, `afterPaint()` in [ui/after-paint.js](../src/web-audio/ui/after-paint.js)) and swaps them all in at once, on the next bar when playing or right away when stopped. A newer load drops one still being built, a half-built song is never saved, and hidden pages (lock-screen Next) don't wait for animation frames. Undo / redo pass `sliced: false` and load in one go when stopped. Next step: [lazy panels](exec-plans/active/lazy-panels.md).

The song name survives edits. An edit marks the toolbar label "(edited)" but keeps `songName`, so the Songs panel title, its 💾 Overwrite button and later saves still target the same song. Loading another song, or saving under a new title, changes the name. The plugin is registered in both `vite.config.js` and `vitest.config.js`.
- **Share links** load once, then the URL is reset to `#playground-app` so a refresh restores your edits rather than the shared song. Legacy `#s=` links still open the playground.

### Share links (playground)

The toolbar **⤴ Share** button ([src/app/playground-share.js](../src/app/playground-share.js)) makes:

| Link | When |
|---|---|
| `#playground-app&song=<id>` | the current song is a bundled song (`src/data/songs/*.json`), unchanged — id = slug of its name (`electro-break`) |
| `#playground-app&z=<base64url>` | anything else: the whole session, UTF-8 JSON, `deflate-raw`-compressed (~6× shorter) |
| `#playground-app&s=<base64url>` | same, uncompressed — browsers without `CompressionStream`, and old links |

**Song mode:** with Song mode on in the Scenes panel when you press Share, the link also gets `&mode=song`. The song then loads with Song mode armed (`SceneBank.armSong(null, 0, { ignoreHold: true })`), so any Play button starts the scene list from the top. Hold scenes play for their `bars`, because a listener wouldn't know to press Next; turning Song mode off and on again brings Hold back.

**Auto:** with Auto-arrange on when you press Share, the link gets `&mode=auto&auto=<bars>-<density %>-<energy curve 0|1>-<seed>`, so a short bundled-song link carries your settings too, and the same seed gives the listener the same arrangement. The first pass plays every unmuted track: `AutoArranger.introTicks` is set at Play to the longest unmuted track's loop (`loopTicks`: its whole chain), and changes begin at the first phrase boundary at or after it. Stop + Play gives the full pass again; switching Auto off and on returns to normal Auto. Song mode and Auto exclude each other, so a link has at most one `mode`.

On phones (`pointer: coarse` + Web Share API) it opens the native share sheet; elsewhere it copies the link and shows a toast. Opening any share link shows a full-screen **▶ Play** overlay with the song name (the tap also unlocks audio) on a card styled with the theme tokens. Pressing Play also collapses the main menu for that visit, without changing the saved open/closed choice; *Just look around* only dismisses the card. Below 760px a floating ▶/■ button stays in the bottom-right corner. Tests: [tests/playground-share.test.js](../tests/playground-share.test.js).

Missing keys in `fromJSON()` fall back to defaults (`?? defaultValue`), so older saved states load cleanly when new parameters are added.

### How a slider change reaches localStorage

```
user drags slider
  → wam-slider fires slider-input (bubbles)
  → controls-base knob-input/slider-input handler applies the change
  → handler calls this._emitChange()
  → controls-change event bubbles to app
  → app's controls-change listener calls _debouncedSave() → autosave.schedule()
  → 400ms later (or on page hide/unload): localStorage.setItem("wam_playground:tab:<tabId>", ...)
```

Any user interaction that should be persisted **must** result in `_emitChange()` being called. The base input handler calls it automatically for all slider params (volume, pan, and SLIDER_DEFS params). Other interactions — selects, buttons, step changes — must call `_emitChange()` explicitly. Do not call `_emitChange()` from `_onSliderInput()` overrides; the base handler already calls it after `_onSliderInput` returns.

### Serializing volume

`toJSON()` writes `params.volume = this._channel.volume`. Because mute is a separate flag, a muted track still saves its real level.

### Overriding `_restoreParam`

The base `_restoreParam` handles `"volume"` specially: it sets `_channel.volume` and `_channelStripVolSlider`. It also handles registered selects and toggles and knobs, re-dispatching `knob-input`. When a subclass overrides `_restoreParam`, call `super._restoreParam(key, val)` for all keys not explicitly handled:

```js
// Correct
_restoreParam(key, val) {
  if (key === "oscType") {
    this._instrument.oscType = val;
    this._syncWaveSelect();
  } else {
    super._restoreParam(key, val);  // handles volume, selects, toggles, knobs
  }
}

// Wrong — bypasses the Channel and the channel strip slider for "volume"
_restoreParam(key, val) {
  this._instrument[key] = val;
  if (this._sliders[key]) this._sliders[key].value = val;
}
```

The second pattern skips the channel strip, so `volume` lands on the instrument's own gain instead of the `Channel`.

## Value HUD & Undo

`<wam-value-hud>` (top of screen) and the undo stack are driven by two small headless modules:

- `global/undo-history.js` — `undoHistory` (`push` / `undo` / `redo` / `canUndo` / scoped `undo({ scope })`, `redo({ scope })`, `canUndoFor(scope)`, `nextUndoLabelFor(scope)`, 150 entries). Entries are `{ label, undo, redo, valid?, scope? }`; `suspended` is true while one is applied so recorders ignore the events it causes. Open (unflushed) gestures are exposed via `onPending()` so Undo buttons enable immediately on first change instead of waiting for `IDLE_MS`. Emits `Events.UNDO_CHANGE`.
- `global/undo-recorder.js` — `startUndoRecording()` listens in the capture phase for `knob-input` / `slider-input` (any `<wam-knob>` / `<wam-slider>` / `<wam-bpm>`, whoever moved it: mouse, touch, LCXL, Launchkey), `step-change` (any `<wam-step-seq>` edit: grid, Tracker, Launchpad, Launchkey, live record — tagged with the active pattern tab so step undo stays valid and re-selects the pattern after switching tabs), and native `change` on unregistered `<select>` / `<input type="number">` (capture phase so `stopPropagation()` in app handlers cannot hide them). Runs of changes to one target < 700 ms apart coalesce into **one** undo step that starts at the first value. `recordValueChange({ key, label, before, after, format, apply, scope? })` covers non-element values (Launchkey Master / Energy / Drift / Swing). `recordAction({ label, display, beforeDisplay?, undo, redo, valid?, scope? })` records a discrete action (Preset load, Sound/Pattern Rand / Mutate, Evolve / Keep / Return / Clear / Copy, Chain edits, Mute/Solo, instrument reorder) with one undo step. Every change also emits `Events.VALUE_HUD` `{ key, label, display, startDisplay, reset }`, rendered in `<wam-value-hud>` with the label stacked above value + `"was …"` so mobile stays readable without truncation. Elements with `data-no-undo` opt out; registered controls (with a `data-wam-param` attribute) are skipped in favor of the knob/slider path. Each sequencer's own `↶`/`↷` buttons are scoped to its `SequencerPanel` (`scope: this`) so they undo/redo that instrument's sequence even after touching other tracks, while still sharing the chronological global `Ctrl/Cmd+Z` / HUD stack.
- Knobs / sliders keep `prevValue` (value before the latest change) and `formatValue(v)`; `<wam-step-seq>` puts the step's previous contents in `step-change` `detail.before`.
- `apply()` callbacks go through the normal event path, so autosave, hardware LEDs and other views stay in sync. The HUD's ↺ Reset is just `apply(startValue)` and is therefore undoable too.
- Shortcuts: Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z / Ctrl+Y (ignored in text fields and the Tracker grid, which keeps its own history). ↶ ↷ chips live in the right-column toggle bar; ↶ is in the mobile footer.
- Not undoable (yet): whole-song load, instrument add/remove.

## UI Sounds (`ui/ui-sounds.js`)

Zero-dependency, Cuelume-inspired Web Audio micro-sounds synthesized live with short oscillator and filtered-noise transients (no asset files). Works across desktop, iOS Safari, and Android:

- **Routing & playback suppression:** `setUiSoundContext(ctx, dest, { isPlaying })` registers an existing `AudioContext`, output node (`this._media.input` in Playground, so UI sounds bypass Master FX and the audio recorder while still playing through `MediaSessionBridge` on iOS), and live playback check. UI sounds are automatically suppressed while the transport is playing (`Events.TRANSPORT_PLAY` / `Events.TRANSPORT_STOP` and Playground's `isPlaying` check) so they never overlap with music. Outside Playground, `playUiSound()` falls back to a shared `AudioContext` when available.
- **Sound palette (`UI_SOUND_PRESETS`):** `tap`, `toggle` (pitch direction reflects `active` state), `select` (pitch-tracked step detent), `notch` (subtle pitch-tracked rotary tick), `edge` (end-stop thump), `center` (bipolar center detent), `press` (hardware pad/transport thump), `open`, `close`, `reset` (double-click / double-tap reset chirp), `success`, and `error`.
- **Delegated button & drag sounds:** `installButtonSounds()` (installed once on `document` from `injectControlsCSS()` and `src/site/app.js`) triggers on mouse and touch clicks, with `data-ui-sound="preset|off|none"` overrides. `createDragSounds()` drives rate-limited detents for `<wam-knob>`, `<wam-slider>`, `<wam-bpm>`, `<wam-mixer>` faders/pan bars, and `installSelectTouchScrub()`, while programmatic `.value` updates stay silent.
- **Preference & toolbar toggle:** `getUiSoundsEnabled()` / `setUiSoundsEnabled()` persist `"1"` / `"0"` under `localStorage` key `wam_ui_sounds` (`UI_SOUNDS_STORAGE_KEY`) and broadcast `Events.UI_SOUNDS_CHANGE`. `<playground-app>` exposes a `🔊 UI SFX` / `🔇 UI SFX` toggle (`[data-ui-sounds-toggle]`) in the top toolbar for both desktop and mobile. Tests: [tests/ui-sounds.test.js](../tests/ui-sounds.test.js).

## Jam Timing (`global/jam-mode.js`)

While the clock runs, a jam (button, key, MIDI, hardware pad) waits for the next free 16th step by default (`"beat"`), which lands 100–225 ms after the press at 120 BPM because the scheduler works ~100 ms ahead of the audio. `"now"` plays it right away instead, like a pad. While stopped, a jam always plays right away. `getJamMode()` / `setJamMode()` persist under `localStorage` key `wam_jam_mode` (per device, not per song) and broadcast `Events.JAM_MODE_CHANGE`; `JamControls._queueJam()` reads it. `<playground-app>` exposes a `♩ Jam: Beat` / `⚡ Jam: Now` toggle (`[data-jam-mode-toggle]`) in the top toolbar. The Loop Player's K/S segment buttons are loop jumps and stay on the beat. Tests: [tests/pattern-playback.test.js](../tests/pattern-playback.test.js), [tests/ui-sounds.test.js](../tests/ui-sounds.test.js).

## Instrument Scope (`instrument-scope.js`)

`<wam-instrument-scope>` shows what an instrument's sound is doing and why, in a band in its expanded panel. A Controls class opts in with `static SCOPE = true` (Acid, Mono, Pad today); `WebAudioControlsBase._mountScope()` puts it in its own `.wam-section-scope` after the Seq section (the panel follows the header's Ctrl / FX / Seq / Scope order) and calls `scope.bind(controls)`. The Scope toggle hides that section (`data-hidden`); a panel counts as collapsed only when the top row, Seq and the scope are all closed. Plan and next steps: [exec-plans/active/instrument-scope.md](exec-plans/active/instrument-scope.md).

- **Views** ([ui/scope-views/views.js](../src/web-audio/ui/scope-views/views.js)), each `{ id, label, applies(src), draw(g, src, w, h) }`; a chip shows only when `applies()` is true:
  - **Scope**: the wave locked to the played note. `findPeriod()` searches near the note's period and its octaves (Acid reports notes before its octave shift / jumps) and keeps only correlation peaks; no lock (chords, noise) → free-running. Between notes it holds the last audible wave, dimmed.
  - **Wave**: a scrolling min / max waveform over the last bar (at the instrument's BPM, clamped 1–6 s), like a sample view, with ticks at note starts. Its scale is fixed (never fitted to the peak): **Post** has the track's volume applied and shares the strip's `TRACK_FULL_SCALE`, **Pre** shows the dry signal with 1.0 at the edges. Mute is ignored, so a muted track still shows. Each frame adds only the samples that are new since the last one (from `ctx.currentTime`), into a `RollingPeaks` column ring (`scope-math.js`); audio missed while hidden scrolls in as silence.
  - **Filter**: the live spectrum with the instrument's filter response from `describeFilter()`, drawn with `biquadResponseDb()` ([fx/fx-eq.js](../src/web-audio/fx/fx-eq.js)), which mirrors `BiquadFilterNode` (lowpass / highpass `Q` is in dB). Dashed: the curve at the envelope's peak. Drawn at the knob value; per-note envelope / LFO motion shows in the spectrum only.
  - **Env**: `describeEnvelope({ duration })` lines (amp solid, filter dashed) with a dot per note at `ctx.currentTime − outputLatency − note.time`, so dots move when the note is heard.
- **Shapes come from the instrument** ([global/instrument-shapes.js](../src/web-audio/global/instrument-shapes.js)): `WebAudioInstrumentBase.describeEnvelope()` / `describeFilter()` default to the param roles (`attack`…`release`, `filterAttack`…, `cutoff`, `resonance`, `filterType`, `envAmt` in octaves). Override where `trigger()` does something else: Acid (VCA hold 0.7 of the step + 50 ms release, exponential filter decay, `peak = base·(1+4·envMod)`, LFO-adjusted cutoff) and Pad (filter env holds at sustain, no release).
- **Audio** comes from an analyser created on first draw and disconnected when the band closes or leaves the DOM. The **Pre / Post** chips pick where it listens: **Post** (default) on `channel.preFader` (after the FX, before the volume fader, so it's what you hear at any volume), **Pre** on `channel.input` (the dry instrument). Notes come from the panel's `Events.NOTE_OUT`.
- **Cost**: draws on the shared [ui/frame-loop.js](../src/web-audio/ui/frame-loop.js) only while open, connected, laid out and on screen. **Open / closed is the strip's Scope toggle**, per track like Ctrl / FX / Seq: saved with the song as `sections.scope` (older saves follow `sections.ctrl`), and opened / closed with the rest by `setAllPanels()`. Closed hides the band. The chosen view and Pre / Post persist per device under `localStorage` key `wam_instrument_scope`. The element can be moved (re-parented) and resumes.
- Tests: [tests/instrument-scope.test.js](../tests/instrument-scope.test.js).

## Track LFOs (`controls/mods.js`)

The **Mod** header toggle (after Scope) opens a `.wam-section-mod` band of LFO cards at the bottom of the panel. It's the `ModControls` mixin over the headless `TrackLfos` ([global/track-lfo.js](../src/web-audio/global/track-lfo.js)); `bind()` calls `_initMods()`. Plan, targets and limits: [exec-plans/active/track-lfos.md](exec-plans/active/track-lfos.md).

- **Targets** (`_modTargetMap()`): `{ key, label, min, max, scale, get(), schedule(v, t, tc), el() }` for channel `volume` / `pan`, every instrument param with a mod input (`instrument.canModulate(param)`: the `apply: "live"` params and the Acid / Mono / Poly cutoff; see "Live params & modulation" in [BACKEND.md](BACKEND.md)), and the `fx:*` keys of `FX_LOCK_PARAMS`. `el()` finds the control (`_sliders[param]`, `_panSlider`, the FX unit's `_learnRegistry`). A new live instrument param shows up here by itself.
- **Eye (identify):** `_identifyModTarget(id)` opens the target's Ctrl / FX section (`setCtrlSectionOpen` / `fxUnit.setStageOpen`, nothing else closes), scrolls to it and sets `data-mod-identify` for 1.5 s (a pulsing outline; static under reduced motion).
- **With the panel:** `setAllPanels(false)` closes MOD, `setAllPanels(true)` reopens it only when the track has LFOs, and `hasOpenSections` / the collapsed check include `modOpen`.
- **RETRIG:** the panel forwards its own `Events.NOTE_OUT` to `mods.noteOn(time)`, which restarts LFOs that have `retrigger` on.
- **Playback:** `_stepInner` calls `_mods.tick()` per step (8 `setTargetAtTime` points across the step); `resetSequencer` releases targets to their knob values. An active FX step lock skips that param.
- **ASSIGN:** a capture-phase `pointerdown` on the panel; the controls that can be assigned get `data-mod-assignable` while it's armed.
- **Indicators:** `wam-knob.setModulation({ lo, hi, value })` draws an outer arc and a dot; `wam-slider.setModulation()` adds a band and a tick on the host (the 2 px track clips children). `null` clears it. Both set `data-modulated` and add "~" to the label. Values are knob-space (`min..max`).
- Card sliders (`mod-depth`, `mod-phase`) stop `slider-input` at the section, so they never reach the instrument's param handlers.
- **Saved** as `mods` plus `sections.mod` in the track's `toJSON()`.
- The header nav group is 232 px wide on desktop so five toggles line up across tracks.

## Video Slicer picture (`video-surface.js`)

`<wam-video-surface>` draws `instrument.currentFrame()` (the frame for what's being heard right now, see [BACKEND.md](BACKEND.md#video-slicer-instrumentsvideo-slicerjs)) on a canvas. It holds no video state: `surface.bind(instrument)` / `unbind()`, `surface.message = "…"` for loading / error text.

- **Movable.** Re-parent it anywhere and it keeps its binding; several surfaces can bind one instrument and each draws the same frame. The Video Slicer panel's surface is `ctrl.videoSurface`, placed above the waveform and capped at 420 px wide. Picture-in-picture later is `canvas.captureStream()` into a hidden `<video>`.
- **Cost:** draws on the shared [ui/frame-loop.js](../src/web-audio/ui/frame-loop.js) only while connected and on screen (IntersectionObserver), and skips the draw when the frame hasn't changed. The canvas is the decoded frame size (320 px wide); CSS scales it, and the element takes the clip's aspect ratio.
- **Loading a clip** (`ctrl.loadDroppedClip(file)`, checks the size limit first): pick from the Folder / Clip dropdowns; **LOAD** (file picker, in the waveform's button row); drop a video anywhere on the panel; or paste a copied file (Ctrl+V) while the track is focused. While decoding, the picture shows "Decoding clip… N%" and a bar (`surface.progress`, 0..1 or null). Before loading, a clip worth converting (can't play here / over 20 s or 8 MB / much bigger than needed) brings up a question (`choicePopover`, [ui/confirm-popover.js](../src/web-audio/ui/confirm-popover.js)): Cancel / Keep original / Convert, with Start / Length for long clips; converting shows "Converting… N%" ([global/video-convert.js](../src/web-audio/global/video-convert.js)). On the dev server, **TO LIBRARY** on every sample instrument (shown while a dropped file is embedded; [ui/library-save.js](../src/web-audio/ui/library-save.js), `installLibrarySave` + `static LIBRARY_KIND`) saves it into `_assets/video/` or `_assets/samples/dropped/` and switches the track to the library file (`ctrl.saveToLibrary()`; fires a bubbling `wam-media-library-changed`, which the playground answers by re-reading the library; failures fire `wam-media-library-error`, toasted). Panel drops for every sample instrument go through [ui/file-drop.js](../src/web-audio/ui/file-drop.js) (`wirePanelFileDrop(el, { kind, onFile })`: dashed outline, `data-file-drop="audio|video"`, other files fall through to the page). In the playground, a file dropped or pasted elsewhere adds a track (`_importMediaFiles`: audio → Sampler, video → Video Slicer); paste goes to the focused track if it takes that kind; the page overlay hides over a panel that takes the dragged kind. Full guide: [references/loading-media.md](references/loading-media.md).
- **Cue editing** lives in the Video Slicer Controls: the **Cues** section (`Cues` toggle, **+ CUE** at the current picture position, **CLEAR**); on the waveform, double-click empty space to add a cue, drag a cue to move it, double-click a cue to remove it. Pads and step notes read `C1…` in cue mode. With **Own Len** on, each cue's length shows as a bar in the bottom lane of the strip (`BOTTOM_LANE` in `waveform-trim.js`); drag its end to set that cue's length in beats, double-click it to go back to **Cue Len**. The Break Slicer Controls expose `_extraWaveHandles()` / `_onExtraWaveHandle(handle, norm|null)` for this: `wireWaveformHandles` takes `extraHandles: [{ handle, norm, lane? }]` from `getState()`, and `lane: "bottom"` handles only hit in the lower part of the strip, so they can share an x with a divider.
- Tests: [tests/video-slicer.test.js](../tests/video-slicer.test.js), [tests/video-playhead.test.js](../tests/video-playhead.test.js).

## Related Docs

- [BACKEND.md](BACKEND.md): the audio engine that Controls wraps
- [.ai/skills/wam-controls-and-params.md](../.ai/skills/wam-controls-and-params.md): recipe for adding params and knobs
- [.ai/skills/oversite-web-components.md](../.ai/skills/oversite-web-components.md)
