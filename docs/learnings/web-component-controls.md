# Learnings — Web Component Controls

## Dedicated USB MIDI controllers triggering LCXL buttons / Play-Stop on Windows (`LKMK3 MIDI`)

**Symptom** — Pressing piano keys on a Novation Launchkey Mini [MK3] on Windows unexpectedly toggled transport Play/Stop, toggled sequencer steps, or muted/launched patterns instead of only setting sequencer/tracker notes.

**Root cause** — On Windows, Novation's class-compliant USB descriptors name the Launchkey Mini MK3 ports **`LKMK3 MIDI`** and **`MIDIIN2 (LKMK3 MIDI)`** (abbreviated, unlike macOS `"Launchkey Mini MK3"`). Because `isLaunchkeyMiniPort` missed `LKMK3`, `LaunchkeyController` ignored the device while `<wam-midi-input-picker>` auto-selected `LKMK3 MIDI` as `inputs[0]` (and persisted its port id in `localStorage`), broadcasting every key press into `wam-midi-message` → `MidiInputSource` where notes collided with LCXL channel buttons (`41–44, 57–60, 73–76, 89–92`) and side commands (`105 = PLAY_STOP`). Also `.onmidimessage =` clobbers other listeners on the same `MIDIInput`.

**Fix** — Match abbreviated Windows USB descriptors (`LKMK3`, `LPMiniMK3`, `[MK3]`) in the device map, exclude dedicated `adoptAccess` controller ports (`isDedicatedControllerPort`) from `<wam-midi-input-picker>` (clearing any stale saved id), attach drivers via `addEventListener("midimessage", ...)` + `port.open()`, and never pass Note On/Off messages from the keyboard port into the DAW pad parser.

## Taps need several tries on a phone (views that rebuild their DOM while a finger is down)

**Symptom** — On mobile, buttons in the Mixer / Tracker sometimes needed 2–4 taps to register while the song was playing.

**Root cause** — `<wam-mixer>` and `<wam-tracker>` call `replaceChildren()` on every `controls-change` / `step-change` / `solo-change` (and the Tracker also on `wam-launchkey-state`, which the Launchkey driver emits on every step). A `click` only fires if the *same* element receives pointerdown **and** pointerup; if a re-render swaps the button out while the finger is down (≈80–150 ms), the click is silently dropped. Lots of renders per second ⇒ most taps lose.

**Fix** — Don't rebuild under a pressed pointer. `ui/press-guard.js` (`PressGuard`) tracks pointerdown inside the host and window pointerup/cancel; `requestRender()` returns early via `guard.shouldDefer()` and the deferred render runs on release (after the click). Also: only re-render the Tracker when the Launchkey's Rec / Scale values actually *changed*. For new views, prefer updating nodes in place (like `<wam-sequencer-overview>`, `<wam-hardware-map>`) and act on `pointerdown` for tap targets.

## Toggle registered twice flips state twice per click (FM Unison)

**Symptom** — The FM synth's Unison button appeared dead: clicking it never left `instrument.unison` true, no matter how many times you clicked.

**Root cause** — Two `click` listeners on the same button both wrote to the same state:

1. A bespoke `uniToggle.addEventListener("click", ...)` that flipped `this._instrument.unison` directly and set the button's `data-active` attribute.
2. The base-class listener added by `_registerToggle("unison", uniToggle)` (controls-base.js), which reads `!this._instrument[param]` **after** listener 1 has already mutated it, then dispatches the inverted value as a `knob-input` event that the instrument writes back.

Per click: custom listener sets `unison = true` → base listener computes `!true = false` → writes `false` back. The double flip cancels on every click, so the toggle could never latch on.

**Fix** — One state path per control. Remove the bespoke click listener entirely; keep only `_registerToggle` (knob-input event → `handleInput` → `_onSliderInput` → instrument). Sync the visual in `_onSliderInput` and `_syncExtraControls` instead — the acid-synth pattern:

```js
// in _onSliderInput(param, value):
if (param === "unison") {
  if (value) this._unisonToggle.setAttribute("data-active", "");
  else this._unisonToggle.removeAttribute("data-active");
}
```

Rule of thumb: a control element may have exactly one source of truth for its state. If the base class already wires a control (`_registerSelect`, `_registerToggle`, slider defs), never add a second listener that also writes instrument state — add visual sync hooks instead.

## `setAttribute(name, null)` stores the literal string `"null"`

**Symptom** — The FM Unison button rendered with the "active" style while unison was off; the DOM showed `data-active="null"`.

**Root cause** — `setAttribute` coerces its value with `String()`, so `setAttribute("data-active", null)` produces the attribute value `"null"`. The CSS rule is an **attribute-presence** selector (`.wam-toggle-btn[data-active]`), which matches any value — including `"null"` — so the button looked active.

**Fix** — Toggle presence, not value:

```js
if (active) el.setAttribute("data-active", "");
else el.removeAttribute("data-active");
```

(`toggleAttribute(name, boolean)` is equally safe.) Any code that "clears" an attribute with `setAttribute(name, null)` will silently keep it present.


## Playground: work lost on refresh (multi-tab clobbering, swallowed errors, broken share links)

**Symptom:** an unsaved song in the playground didn't survive a refresh.

**Root causes (any of):**
- All tabs autosaved to ONE localStorage key — a second playground tab (common with MIDI controllers, which deliver input to every tab, or with Sync test tabs) overwrote the song whenever it saved.
- `_saveToLocalStorage` caught *every* error ("quota or private mode — ignore"), so a throwing `toJSON()` silently disabled saving.
- `_applyState` had no per-instrument error handling: one throwing `fromJSON()` aborted the restore and left `_isLoadingState = true`, so no later edit was ever saved.
- Share links were `#s=…`, which the hash router treats as an element name (`createElement("s=…")` throws) — they never opened the playground.

**Fix:** `src/app/playground-autosave.js` (per-tab keys via sessionStorage, flush on pagehide, visible errors, backups, recovery list), `_applyState` try/finally + per-instrument isolation, share links as `#playground-app&s=…` (router maps legacy `#s=`).

**Testing gotcha:** when checking that a step toggle persisted, compare against the value *after* toggling — default patterns already have steps active, so a toggle can turn a step OFF.

## Performance buttons feel late on touch screens

**Symptom:** Jam (and the loop player's K/S) buttons trigger noticeably late on phones; fine with a mouse.

**Root cause:** `click` fires when the finger *lifts*, and mobile browsers may delay it further. `mousedown` on touch is a compatibility event sent only after `touchend`, so it's late too.

**Fix:** trigger on `pointerdown` (touch, mouse and pen at the moment of contact) and keep `click` only for keyboard activation, which arrives as a click with `detail === 0`. That also prevents double-firing (pointer press + its click). Add `touch-action: manipulation` (no double-tap-zoom wait) and suppress text selection, the iOS callout and `contextmenu` if the button also has hold behavior.

```js
btn.addEventListener("pointerdown", (e) => { if (e.button === 0) fire(); });
btn.addEventListener("click", (e) => { if (e.detail === 0) fire(); }); // Enter / Space
```

## Moving a component breaks it (dead MIDI learn, frozen waveform)

**Symptom:** after the playground moves an element to another spot in the page (e.g. the transport into the right column on wide screens), its MIDI-learned controls stop responding, or a `<wam-waveform>` stops animating and gains a second canvas.

**Root cause:** moving a node calls `disconnectedCallback` then `connectedCallback`. Components that tear down in `disconnectedCallback` but only set up in `init()` (or that build their DOM on every connect) never recover.

**Fix:** make connect idempotent and resume what disconnect stopped: build once (`if (!this._built)` / reuse the canvas), and re-attach listeners or loops when already initialized (`if (this._ctx) this._attachInputLearn()`, `if (this._analyser) this._startLoop()`). In the app, move only when the node is actually out of place, so you don't trigger reconnects you don't need (`arrange()` in `playground.js`).

## `<wam-step-seq>.setNoteOptions()` snapping to lowest octave after starting with empty `noteOptions`

**Symptom:** Switching Sampler from drum mode (`noteOptions: []`) into melodic mode snapped step notes to the bottom of the range (or left `instrument.steps` out of sync), while a stray `+ 24` in `SamplePlayer.triggerSequenceStep` transposed `note: 60` (`C4`, already 1.0× natural pitch) up two octaves (`4.0×` speed).

**Root cause:** When `<wam-step-seq>` initialized with `noteOptions: []`, each `<select class="wass-note">` had no `<option>` children, so `parseInt(sel.value)` returned `NaN`. In `vals.reduce((a, b) => Math.abs(b - prev) < Math.abs(a - prev) ? b : a, vals[0])`, comparisons with `NaN` are always `false`, collapsing every step to `vals[0]`.

**Fix:** Fall back to `this._steps[i]?.note ?? 60` when `parseInt(sel.value, 10)` is not finite (`step-seq.js`), sync `this._syncPatternEdit()` after `setNoteOptions(...)`, and pass `s.note ?? 60` directly in `SamplePlayer.triggerSequenceStep` without adding `+ 24`.

## Active sequencer steps displaying blank note dropdowns

**Symptom:** Some active steps in `<wam-step-seq>` showed an empty `<select>` box with no note displayed (and were missing rows in `<wam-piano-roll>`).

**Root cause:** Five gaps combined: (1) HTML `<select>.value = midi` leaves `selectedIndex = -1` (blank box) whenever `midi` is missing (`null`/`undefined`) or valid-but-outside `noteOptions` (out-of-scale notes in songs or transposed presets); (2) `WebAudioSynthFMControls` built `scaleNoteOptions(..., 24, 48)` while `WebAudioSynthFM.NOTE_RANGE` is `[24, 60]`; (3) Playground background song staging applied the *previous* song's root/scale in `_buildInstrumentEntry` before attaching staged tracks; (4) `setNoteOptions()` left inactive A–D pattern tabs and `instrument.steps` un-synced; and (5) `<wam-piano-roll>` only generated rows from `noteOptions`.

**Fix:** Backfill missing/null melodic step notes with a valid neighbor fallback in `WebAudioStepSeq`, render ephemeral sorted `option[data-custom-note]` entries (`C#4*`) for deliberate finite out-of-scale notes without mutating song data, widen `WebAudioSynthFMControls` to `[24, 60]`, pass `{ root, scale }` during staged song loading, sync `patterns` A–D + `instrument.steps` on `note-options-change`, and surface active out-of-scale rows in `<wam-piano-roll>`.

## Modulation animation flooding `controls-change` (acid filter LFO)
**Symptom:** with an acid synth's filter LFO on, the main thread stayed busy, the mixer and tracker rebuilt constantly (even while hidden), and the saved cutoff drifted to wherever the sweep happened to be.
**Root cause:** the LFO's rAF loop dispatched `knob-input` every frame to move the cutoff knob. `knob-input` is the *user edit* path: the controls base sets `instrument.cutoff`, emits `controls-change`, the playground autosaves and streams the param, and `<wam-mixer>` / `<wam-tracker>` re-render on every `controls-change`.
**Fix:** animate the knob with `knob.value = v` only, and skip it while the tab or knob is hidden. Restore the baseline on stop. (That LFO was replaced by track LFOs on 2026-12-23, which draw on the knob instead; the note snapshot reads `ctrl.mods.valueAt()`.) Rule: **events are for edits, not for display.**


## Mobile sideways scrolling from invisible tooltips
**Symptom:** on a phone, tapping an instrument to expand it made the playground's `<main>` scroll sideways (447–454px of content in a 390px screen), even though no element's box stuck out.
**Root cause:** Pico's `[data-tooltip]::before` / `::after` are always `display: block; position: absolute; left: 50%` with `opacity: 0`. Invisible tooltips are still laid out, and a tooltipped button near the right edge pushes its `max-content` tooltip past the edge, which widens the scroll container's `scrollWidth`. Expanded instruments have many tooltipped buttons on the right (Copy, Remove, Evolve, pills). Finding it took measuring `el.scrollWidth` against each box: tiny buttons (28px) reported a scroll width of about 120px.
**Fix:** in `theme-css.js`, `[data-tooltip]:not(:hover):not(:focus)::before/::after { display: none }`, plus none at all under `@media (hover: none)`. Theme CSS is *prepended* to `<head>`, so Pico wins ties on specificity; the touch rule uses `html [data-tooltip][data-tooltip]::before` to win. When chasing overflow, look for content spilling out (`left + scrollWidth`), not just boxes (`getBoundingClientRect().right`).

## Piano roll out of sync after randomize / evolve / shift
**Symptom:** with the Piano Roll open, Randomize (and other code-side pattern changes) updated the step grid and the sound, but the roll kept showing the old notes.
**Root cause:** the roll was synced by hand: each caller had to remember `pianoRoll?.sync()` after assigning `seq.steps`. `setPatternSteps()` (randomize, Evolve), shift, and some undo paths didn't.
**Fix:** the `<wam-step-seq>` `steps` setter fires `steps-replace` (`Events.STEPS_REPLACE`), and `<wam-piano-roll>.bind()` listens on its grid: one batched sync per microtask, skipped while hidden (opening the roll syncs). It is deliberately not `step-change`, which means "user edit" and drives Evolve's user-edit tracking and the song-edited flag. Rule: **a view over shared data subscribes to the data's owner; don't rely on every writer to notify it.**

## Jam buttons: press feedback late / second finger ignored on touch

**Symptom:** on phones, the jam "press" tick came late, and with two fingers it never played; on iOS a second finger could start a pinch-zoom instead of a second jam.
**Root cause:** the jam itself already fired on `pointerdown`, but the UI press sound is delegated on `click` (fires only on lift, and never for a multi-finger tap). `touch-action: manipulation` still allows pinch, and iOS ignores `user-scalable=no`.
**Fix:** `wireJamPress(btn, fn)` (ui/controls/jam.js) fires `fn` and the press sound on each pointer's `pointerdown`, sets `data-ui-sound="off"` so the click doesn't sound again, and keeps keyboard activation (`click` with `detail === 0`). `.wam-jam-btn` uses `touch-action: none`. Use it for any new jam-style button.
