# Audio Routing Patterns

How audio graphs are assembled in this library. The full consumer guide is [INTEGRATION.md](../INTEGRATION.md); the engine pieces are in [BACKEND.md](../BACKEND.md).

## The connect() / input protocol

Every instrument, effect, `FxChain`, `Channel` and Controls panel exposes:

```js
connect(node)  // routes the output to node.input ?? node; returns this
get input()    // the entry AudioNode for upstream connections
```

So library objects and raw `AudioNode`s chain interchangeably: `acid.connect(delay)`, `delay.connect(ctx.destination)`, `acid.connect(analyser)`.

- `connect()` returns **the source** (`this`), not the target. `a.connect(b).connect(c)` connects `a` to both `b` and `c` (fan-out). It does **not** build `a → b → c`.
- Calling `connect()` several times fans out, which is how you build parallel sends. There is no send-bus abstraction; wire sends manually.
- Don't reach into `_out` from outside a class. Go through `connect()`.

## Channel signal chain (inside a Controls panel)

`bind()` builds a `Channel` (`global/channel.js`):

```
instrument._out → Channel.input → FxChain → preFader ─→ fader → panner → controls.connect(target)
                                              │          └→ post → analysers (waveform, VU meter)
                                              └─ preFaderOutput: bus / sidechain taps (post-FX, pre-volume/mute)
```

The fader gain is derived as `volume × !muted × !soloSuppressed`. The playground connects each panel to the transport's master bus (master gain → master FX → `MasterLimiter` → destination).

## FxChain stages

```
input → filter → delay → chorus → reverb → compressor (sidechain duck) → out
```

The stages run serially. Filter, delay, chorus and reverb each handle their own dry/wet (0 wet = transparent). `<wam-fx-unit>` is the UI over an `FxChain` (`fxUnit.chain`).

## Sidechain compressor

`WebAudioFxCompressor` (`fx/fx-compressor.js`) is a per-channel ducker wrapping an `AudioWorkletNode` (`sidechain-compressor-processor`) with two inputs:

- **input 0:** the channel signal (fed from the reverb)
- **input 1:** the sidechain *key*, set with `comp.setSidechainSource(tapNode)`

The worklet runs an envelope follower (independent **attack** and **release**) on the key, and reduces the channel gain by up to **amount** once the key passes **threshold**. That's the classic kick-driven pump.

- **Tempo-synced release:** with **Sync** on, the release is a beat division (`FxChain.RELEASE_DIVISIONS`, 1/1 … 1/16 including 1/8T) at the current BPM (`release = beats × 60 / bpm`), recomputed when the BPM changes. With Sync off, the free **Release** (ms) knob applies.
- **Gain-reduction meter:** the worklet posts its peak reduction (0..1) through `port.postMessage`. The compressor exposes it as `comp.reduction` and an `onReduction` callback, which the FX UI draws as a "Reduction" bar.
- **Key source:** chosen in the FX UI with `<wam-instrument-source-picker>`, which lists the playground's instrument bus (each track's pre-fader tap). **With no source selected, audio passes through untouched.** Until the worklet module loads, the compressor routes through a dry bypass, so the chain is valid synchronously.
- A panel's own tap is hidden from its picker (`controls.setSidechainHostId(id)`), because self-sidechaining creates a feedback path. Pick the kick or another track.

## Cross-track links on song load

The sidechain source (`fx.compSourceId`), the 808's Follow source (`followId`), Granular's source (`liveSourceId`) and the Vocoder's sources (`params._modulatorInstanceId` / `_carrierInstanceId`) are saved as **instance ids**, and loading a song assigns new ones (the counter never resets). So the playground loads each track with `withoutLinks(state)`, then, once every track exists, `_restoreLinks()` maps each saved `instanceId` to its new id and restores the links (`fxUnit.fromJSON({ compSourceId })`, `ctrl.restoreLinks({ followId, liveSourceId, modulatorId, carrierId })`). Songs saved without instance ids keep the raw id. A new cross-track link must be added to both functions, or it points at a dead id after the first song switch.

Anything holding a source track's tap must guard its targeted `tap.disconnect(dest)` with try/catch: removing a track (or clearing for a song load) calls `tapNode.disconnect()` on everything first, and a targeted disconnect of an already-cut link throws `InvalidAccessError`.

## Granular listening to another track (audio and notes)

**Listen to** uses both links at once: the source's tap (`holdTap`, so a muted source keeps running) feeds the worklet's ring buffer, and its `wam-note-out` notes play the grains. The picker's `isBlocked(ctrl)` greys out tracks that already listen to this one. Details: [BACKEND.md](../BACKEND.md#granular-listening-to-another-track).

## 808 Follow (note layering, not audio)

The 808's **Follow** picker (`<wam-instrument-source-picker>`, which also exposes `sourceCtrl`) layers a sub under another track's *notes*. It listens for `wam-note-out` on the source's Controls element. Every wrapped `trigger()` dispatches it (non-bubbling, with the `note-event.js` description) **even while that track is muted or another is soloed**, unlike `wam-trigger`, which is gated by audibility. For each note the 808 plays the lowest pitch dropped into C1–B2 (`WebAudioSynth808Controls.followNote`, then its Octave param) at the note's time and length. Drums (no notes) trigger the 808's scale root. **Sync Glide** and **Sync Attack** (`followSyncGlide` / `followSyncAttack`) use the source's glide and `attack` for each followed note instead of the 808's knobs, so the sub fades in with a slow synth; a source without that param falls back to the knob. While following, the 808's own pattern is silent (`_runStepSlot` returns false; the grid dims). A static depth guard stops two 808s that follow each other from looping. Follow is a playground feature: the headless `SongPlayer` doesn't play it.
