# Learnings — Web Component Controls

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
