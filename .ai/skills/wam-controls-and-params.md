---
name: wam-controls-and-params
description: Recipe for adding or changing an instrument parameter in wam — the static PARAMS schema, knobs/selects/toggles in the Controls companion, serialization, presets, randomize/mutate, hardware auto-mapping, and the tests that pin it all. Use whenever you touch PARAMS, SLIDER_DEFS, _buildControls, toJSON/fromJSON, preset JSON, or a *Controls class.
---

# Instrument params & Controls

One declaration drives everything: the instrument's `static PARAMS` ([src/web-audio/global/param-schema.js](src/web-audio/global/param-schema.js)). The UI, serialization, presets, randomize/mutate, and LCXL auto-mapping all read it. Smallest worked example: [src/web-audio/instruments/perc-kick.js](src/web-audio/instruments/perc-kick.js). An example with enum selects: [src/web-audio/instruments/synth-mono.js](src/web-audio/instruments/synth-mono.js).

## How a knob change flows

```
<wam-knob param="cutoff"> drag
  → knob-input {param, value}  (bubbles; selects/toggles dispatch the same event once registered)
  → WebAudioControlsBase handleInput (controls-base.js)
      volume/pan → this._channel        everything else → this._onSliderInput(param, value)
                                                            → this._instrument[param] = value  (setter side effects run here)
  → this._emitChange() → controls-change → playground autosave (400 ms debounce)
```

Restore runs the same path in reverse: `fromJSON` → `_restoreParam(key, val)` sets the control and re-dispatches `knob-input`, so the instrument gets the value through the same setter.

## Recipe: add a numeric param

1. **Instrument property.** Add a field or getter/setter on the audio class. If changing it must rebuild nodes or curves, put that work in the setter (see `drive` in perc-kick.js). Read the property inside `trigger()` so the next note picks it up. Voices are fire-and-forget, so don't keep per-voice references just to update them.
2. **Schema entry** in `static PARAMS`:
   ```js
   { param: "cutoff", label: "Cutoff", min: 80, max: 18000, step: 1, scale: "log",
     group: "filter", role: "cutoff", priority: 1, rand: { min: 300, max: 8000 },
     tooltip: "Low-pass cutoff." }
   ```
   - `group` must be in `GROUPS` and `role` must be in `ROLES` (both in param-schema.js), or `validateParams` fails the tests. Add a new role to `ROLES` only if no existing one fits. `role` is what makes the same LCXL knob do the same musical job on every instrument (`midi/auto-map.js` `ROLE_SLOTS`).
   - `priority` is 1–3 (1 = most important): the order auto-map hands out knobs.
   - `rand` is the curated randomize range, or `false` to never randomize the param (use that for structural params). `scale: "log"` needs `min > 0`.
   - `legacyDefault`: when adding a new param to an **existing** instrument, set `legacyDefault` to the neutral/bypass value (`0`, `12`, `"classic"`, etc.) that preserves the exact DSP of already-saved songs (`fromJSON` and `SongPlayer` apply `legacyDefault` whenever an older song JSON omits that key, while new instances and presets use the upgraded defaults).
3. **Knob.** Controls classes set `static SLIDER_DEFS = sliderDefs(Instrument.PARAMS)` (the volume def plus every **numeric** param). In `_buildControls(controls, expanded, mkSlider, ctx, options)`, append `mkSlider("cutoff")` to a `createSection("Filter")`. You can pass overrides, e.g. `mkSlider("cutoff", { label: "Cut" })`. `mkSlider` throws if the param isn't in SLIDER_DEFS. It renders `<wam-knob>` by default; set `knob: false` in the def for `<wam-slider>`.
4. **Serialization is automatic** for numeric params, because `toJSON` iterates SLIDER_DEFS.
5. **Presets.** Add the key to **every** preset in `src/web-audio/presets/<instrument>.json` (shape: `{ instrument, presets: [{ name, tags, params }] }`). Presets must be complete: `tests/presets.test.js` fails if any preset is missing a sound param (otherwise values leak from the previously loaded preset). Every key must also exist in PARAMS, and `volume` must be present. Part-level params (`group: "seq"`, or roles `octave`/`octaveJump`/`gate`/`voices`) are left out of presets on purpose; see `isPartParam` in `global/presets.js`.
6. **Live or note-time?** Most params are read in `trigger()` (note-time: do nothing extra). If the param drives a node that keeps sounding (a shared filter or gain), mark it `apply: "live"` in PARAMS, write the setter as `set x(v) { this._setLive("x", "_x", v); }`, return the stored field from the getter (never `node.param.value`), and return the mod input from `_liveParam(param)` (`{ target: audioParam, map? }`). That makes knob moves smooth, p-locks scheduled at the step, and the param a track LFO target. A per-voice param can get a mod input without being live (see `VoiceMod` and the Acid / Mono / Poly cutoff). Details: "Live params & modulation" in [docs/BACKEND.md](docs/BACKEND.md); tests in [tests/live-params.test.js](tests/live-params.test.js).
7. **Cross-param rules.** If randomize can produce bad combinations, add or extend `static constrain(v)` on the instrument (`sound-design.js` calls it after randomize/mutate).

## Recipe: enum or bool param

Declare it in PARAMS (`type: "enum", options: [...]` or `type: "bool"`) and place it with the same call as a knob: `sec.appendChild(mkSlider("filterType"))`. Overrides work the same way (`mkSlider("lfo1Shape", { label: "Shape" })`).

- **enum** → a labeled `<select>` (`ui/controls/param-controls.js`). Option text comes from `optionLabels` (parallel to `options`), else the shared defaults in `OPTION_LABELS` (SAW/SQR/…, LP/HP/…), else the capitalized value. Numeric options (`[0, 4, 1 / 3]`) parse back to the exact option, so no `parseFloat` is needed.
- **bool** → a labeled On/Off toggle (`.wam-toggle-btn`, `data-active`).
- Both are registered (`_selects` / `_toggles`), so presets, randomize/mutate, restore, and choice-knob mapping on hardware already handle them. **Serialization is automatic:** `toJSON` saves every PARAMS entry directly.
- Only for a control that *isn't* a param (e.g. chord size) or needs a custom widget: build it with `createCtrl(label, { tooltip })` + `_registerSelect` / `_registerToggle`, and sync it in `_syncExtraControls()`.
- For extra behavior when the value changes (e.g. acid starts the LFO animation), override `_onSliderInput`, call `super` first, then react. Don't touch the toggle's text or class; the base does that (`_setToggleState`).

## Overriding Controls hooks: rules

- `_onSliderInput(param, value)`: **don't** call `_emitChange()` here, because the base handler calls it afterwards. Call `super._onSliderInput(...)` for params you don't handle specially.
- `_restoreParam(key, val)`: always fall through to `super._restoreParam(key, val)`. The base handles `volume` (Channel + strip slider), registered selects and toggles, and knobs.
- Any other persistable interaction (buttons, custom widgets, step edits) **must** call `this._emitChange()`, or it isn't autosaved.
- Anything that mutates state the user didn't touch via a knob/slider (buttons, selects, number inputs, steps, discrete actions) is auto-captured by the undo bus (`global/undo-recorder.js`, capture phase, `data-no-undo` opts out) — you only call `recordAction({ label, display, beforeDisplay?, undo, redo, valid? })` or `recordValueChange({ key, label, before, after, format, apply })` yourself for state outside the DOM event path (e.g. Launchkey global knobs, Evolve/Keep/Return/Copy/Clear, pattern switch). Registered controls (`data-wam-param`) are skipped in favor of the knob path; don't double-record.
- Volume lives on the Channel (`this._channel.volume`); `this._channelStripVolSlider` is the strip control. Never use `instrument.volume` for the mixer level.
- Base feature methods (sequencer UI, playback, presets, sound design, serialization, jam, evolve) live in `src/web-audio/ui/controls/*.js` and are installed onto `WebAudioControlsBase.prototype`. Override them in the subclass as usual. If you add a method to one of those files, it must not share a name with one in another group, or `installMethods` throws at import.
- Knob double-click / double-tap reset is automatic for schema knobs: `_makeNumericControl` sets `knob.resolveDefault` → `_paramDefault(param)` (loaded preset → `Default` preset → starting value → `legacyDefault`). A hand-built knob needs a `default` attribute or a `resolveDefault` callback, or it won't reset. The same default drives the `data-modified` text highlight (src/web-audio/ui/modified-state.js). See "Knob reset" in [docs/FRONTEND.md](docs/FRONTEND.md).
- Use `trackTitle`, not `title` (`title` would shadow `HTMLElement.title`).
- When styling an `<input>` with a `.wam-*` class, use `input.wam-x` in the CSS so it beats PicoCSS specificity.

## Checklist before you're done

- [ ] Param in `static PARAMS` with valid `group`/`role`, a `tooltip`, and a sensible `rand`
- [ ] Control placed via `mkSlider("name")` (knob, select or toggle, all from the schema)
- [ ] Every preset in the JSON has the new key (if it's a sound param)
- [ ] Old songs still load: the instrument's default value covers a missing key
- [ ] A param on a shared node is `apply: "live"` with a `_setLive` setter and a `_liveParam` entry (pin it in [tests/live-params.test.js](tests/live-params.test.js))
- [ ] If the instrument is new to the schema, add it to `MIGRATED` in [tests/param-schema.test.js](tests/param-schema.test.js) (that runs `validateParams`, the SLIDER_DEFS parity check, and the preset-key checks)
- [ ] `npm test` passes; if DSP output changed on purpose, review the diff in `tests/synth-dsp-snapshot.test.js` before updating the snapshot

## Related

- Playback loop and layers: skill `wam-orientation`
- Controls contract and channel strip: [docs/FRONTEND.md](docs/FRONTEND.md); adding a whole instrument: [docs/BACKEND.md](docs/BACKEND.md)
- Prior debugging notes: [docs/learnings/web-component-controls.md](docs/learnings/web-component-controls.md)
