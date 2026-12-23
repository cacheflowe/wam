---
name: wam-add-effect
description: Recipe for adding or changing an audio effect in wam: an effect class in src/web-audio/fx/, wiring it into FxChain (flat params, toJSON/fromJSON, BPM sync), its knobs in <wam-fx-unit> (restore, MIDI learn, auto-map), AudioWorklet-backed effects, click-free param changes, and the tests. Use whenever you touch src/web-audio/fx/, FxChain params, the FX unit UI, or a worklet.
---

# Effects (FX)

Every instrument channel and the master bus run the same chain, [src/web-audio/fx/fx-chain.js](src/web-audio/fx/fx-chain.js) `FxChain`, which is audio only. `<wam-fx-unit>` ([fx-unit.js](src/web-audio/fx/fx-unit.js)) is its UI. The headless `SongPlayer` uses `FxChain` directly. Simple effect to copy: [fx-delay.js](src/web-audio/fx/fx-delay.js). AudioWorklet example: [fx-compressor.js](src/web-audio/fx/fx-compressor.js) + `fx-compressor.worklet.js`.

## How it flows

```
instrument → Channel.input → FxChain: eq → wah → filter → drive → punch → phaser → tremolo → delay → chorus → reverb → width → compressor → limiter → out → preFader → fader → panner
                              (global/channel.js setFx)          (each stage handles dry/wet or passthrough)
master:  masterGain → <wam-fx-unit> (transport, with Limit stage enabled) → analysers / recorder / destination

<wam-knob param="delayMix"> → knob-input {param, value} → fx-unit handleFxInput → chain.set("delayMix", v)
                                                                                  → this.delay.wet = v
save:    fxUnit.toJSON() = { ...chain.toJSON(), compSourceId }      (the song's `fx` object)
restore: fxUnit.fromJSON(obj) → FxChain.normalize (legacy names) → restore(param) sets knob + re-dispatches knob-input
tempo:   transport bpm → controls → fxUnit.bpm → chain.bpm → delay.bpm / synced comp release
```

Everything uses the routing protocol `connect(node) { out.connect(node.input ?? node); return this; }` plus a `get input()`, so effects, chains and raw `AudioNode`s chain the same way. `connect()` returns the **source**, so chained calls fan out rather than forming a series.

## Recipe: a new stage in the chain

1. **Effect class** in `src/web-audio/fx/fx-<name>.js`: `constructor(ctx, options = {})` builds `_in` / `_out` GainNodes, exposes `get input()` and `connect()`, and does its own dry/wet internally. Expose each param as a getter/setter.
   - Change AudioParams with `setTargetAtTime(v, ctx.currentTime, 0.02)` (as `fx-delay.js` `feedback` and `fx-chorus.js` do) (through `glide()` on a wet path, see below), not `.value =`, while audio may be running. A jump in gain or delay time clicks.
   - Never `exponentialRampToValueAtTime(0, …)`: it throws. Ramp to `0.001`, then `setValueAtTime(0, t)` (see [docs/learnings/web-audio-dsp.md](docs/learnings/web-audio-dsp.md)).
   - **Lazy FX activation (required for heavy resources & LFOs):** Keep stages on a dry/zero-CPU bypass when disengaged (`wet === 0`, `depth === 0`, neutral Width, or `setSidechainSource(null)`). Defer allocating reverb IR buffers (use `fx-reverb.js` per-context IR cache), AudioWorkletNodes (`fx-compressor.js`), and LFO `OscillatorNode`s (`delay`, `phaser`, `chorus`, `tremolo`, `wah`) until first enabled, and stop/disconnect them cleanly when turned off and inside `destroy()`. **Unplug the wet path's output too**: Chrome keeps rendering nodes that lead to the output even when nothing feeds them (this once cost ~2% of the engine per track). Connect the wet path to `_out` through `PathOutput` ([src/web-audio/fx/stage-bypass.js](src/web-audio/fx/stage-bypass.js)): `plug()` when connecting the input, `release()` when cutting it, with a `tail()` long enough for echoes to ring out. Set wet-path params with its `glide(param, value, tc, time)`, after `plug()`; ramps on unplugged nodes aren't processed. Return stored values from getters, never `.value`. Always-inline stages with no wet control (`eq`, `filter`) use [src/web-audio/fx/stage-bypass.js](src/web-audio/fx/stage-bypass.js) `StageBypass` + `IdleWatcher`: crossfade to a dry path at neutral and unplug the processing path, but stay engaged while a step lock holds a param away from its baseline.
2. **Tempo-synced params are in beats**, never seconds or Hz: `seconds = 60 / bpm × beats`. Give the class a `bpm` setter that recomputes, and a static list of musical divisions (`WebAudioFxDelay.INTERVALS`, `FxChain.RELEASE_DIVISIONS`). Forward it from `FxChain`'s `set bpm(v)`. Always ramp `delayTime` / LFO frequency via `setTargetAtTime(v, ctx.currentTime, 0.02)` on `bpm` or `interval` changes (as `fx-delay.js` and `fx-tremolo.js` do).
3. **Wire it into `FxChain`** (all in [fx-chain.js](src/web-audio/fx/fx-chain.js)):
   - construct it from `options.<flatName> ?? default` in the constructor;
   - splice it into the serial `connect` chain at the right point;
   - add it to `STAGE_SPECS` (serial chain order) and add its `<stageId>Bypass: 0` default to `FX_DEFAULTS` and `toFullJSON()` so per-stage lazy `StageBypass` works automatically;
   - add a `case` for every flat param name in `set(param, value)`. Names are prefixed per stage (`reverbWet`, `delayInterval`, `compThreshold`). Values arrive as numbers, so map enums to indices (see `chorusShape` / `CHORUS_SHAPES`);
   - add every param to `toJSON()` with a `?? default`.
   - If you rename or retype a param, translate the old value in `FxChain.normalize()` so old songs still load.
   - Clean up in `destroy()` if the effect holds worklets, timers or listeners.
4. **UI in `<wam-fx-unit>`** ([fx-unit.js](src/web-audio/fx/fx-unit.js) `_buildUI`):
   - make a section with `mkFxSection(label, stageId)` (adds `data-fx-section`, `data-fx-stage="<stageId>"`, and the header `Bypass` + `Reset` buttons);
   - register `<stageId>` in `STAGE_DEFAULTS` (with `<stageId>Bypass: 0`) and in the collapsible `.wam-fx-bar` pill list, and implement its `_hasStageActivity(id)` check (`isStageEngaged(id)` combines that with `!isStageBypassed(id)`); idle stages start hidden by default and show an indicator dot when non-bypassed (amber ring when bypassed), engaged stages auto-open in `_buildUI()` and `fromJSON()`, and toggling pills dispatches `"fx-layout-change"` so `SectionMasonry` re-packs;
   - add knobs with `this._addSlider(param, label, min, max, step, value, { tooltip, scale })`; every knob needs a tooltip;
   - **add a `restore("<param>", obj.<param>)` line in `fromJSON()`**. Without it the chain loads the value, but the knob stays where it was.

   The delegated `knob-input` listener already routes every knob to `chain.set()`.
5. **MIDI learn / LCXL auto-map come for free.** `fxUnit._learnRegistry` collects every `wam-knob[param]` / `wam-filter-sweep[param]` in the unit. The host panel wires learn on them (`controls-base.js` `bind()`), and `midi/auto-map.js` `fxDefs()` lays unbound FX knobs out on pages after the instrument's own (`group: "fx"`, `priority: 3`). Keep the `param` attribute on the element.
6. **Per-instrument defaults** live in [src/web-audio/instruments/registry.js](src/web-audio/instruments/registry.js) (`fx: { reverbWet: 0.15, … }`). `noFx: true` gives a type no chain.

## AudioWorklet effects

- Load the module with `await ctx.audioWorklet.addModule(new URL("./fx-x.worklet.js", import.meta.url))`; Vite needs this form. The worklet file ends with `registerProcessor("x-processor", Class)`, and `new AudioWorkletNode(ctx, "x-processor", {...})` must use the same name.
- Loading is async, so construct synchronously with a **dry bypass** (`_in → _bypass → _out`), then splice the node in and drop the bypass once loaded. Cache param values set before then and apply them to `node.parameters` (that's what `fx-compressor.js` `_init()` does). Expose `get ready()` (the init promise) for tests and callers.
- Params are `static get parameterDescriptors()` in the processor. Set them with `node.parameters.get(name).setValueAtTime(v, ctx.currentTime)`. Metering goes processor → `this.port.postMessage` → `node.port.onmessage` (see `onReduction`).
- Sidechain / multiple inputs: `numberOfInputs: 2`; connect the key with `tap.connect(node, 0, 1)`. Tap channels at `controls.preFaderOutput` (post-FX, pre-mute); see [docs/references/audio-routing.md](docs/references/audio-routing.md).
- Worklets need a secure context with COOP/COEP headers (`vite.config.js`, `public/_headers`).

## Not in the chain

Some effects are used outside `FxChain`:
- the sample looper imports `pitch-shift.js` / `time-stretch.js` (also worklets);
- the vocoder is a bus effect registered as its own instrument type (`fx-vocoder.js`; see "Bus-based FX" in [docs/BACKEND.md](docs/BACKEND.md)).

`MasterLimiter` ([fx-limiter.js](src/web-audio/fx/fx-limiter.js)) always sits last inside `FxChain` (bypassed by default on channels, enabled by default on master). Don't put an effect after it.

## Checklist

- [ ] Class: `input` / `connect()`, internal dry/wet, smoothed param setters, `bpm` if any time is musical
- [ ] `FxChain`: constructor option + default, chain order, `set()` case, `toJSON()` entry, `normalize()` for renamed params, `destroy()`
- [ ] `<wam-fx-unit>`: knob with tooltip in a `mkFxSection(label, stageId)`, pill + `isStageEngaged(stageId)` entry, **and** a `restore()` line in `fromJSON()`
- [ ] Tests: add the param to `SAMPLE_FX` in [tests/fx-chain.test.js](tests/fx-chain.test.js). That covers the headless round trip and the UI `fromJSON` → knob + chain. Add a test for any BPM sync (like "tempo-synced compressor release follows bpm"). `tests/setup.js` mocks `audioWorklet.addModule` and `AudioWorkletNode`, so worklet effects construct in tests.
- [ ] `npm test` (from an uppercase `D:\` path on Windows)

## Related

- Layers and the playback loop: skill `wam-orientation`. Instrument params: skill `wam-controls-and-params`.
- [docs/references/audio-routing.md](docs/references/audio-routing.md): channel chain, buses, sidechain
- [docs/BACKEND.md](docs/BACKEND.md): Effects Classes table, headless `FxChain` / `SongPlayer`
- [docs/DESIGN.md](docs/DESIGN.md): routing protocol, time in beats
