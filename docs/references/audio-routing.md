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
