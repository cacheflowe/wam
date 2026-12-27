# Plan: Granular Sound Design (Contained Grains, Live Sources, a Lab for Two-Track Instruments)

Status: Steps 1 to 3 built (2026-12-27), pending Justin's listening; steps 4–5 proposed
Owner: Justin Gitlin
Created: 2026-12-27

## Goal

Less traditional sounds, without losing control of them. Granular is the way in: Justin liked it in a video, and `synth-granular` existed but no bundled song used it. The unusual settings have to stay **contained**: moved by LFOs inside a range you choose, in the song's key, and on its grid.

## Steps

### 1. Tame the Granular synth: built 2026-12-27

- [x] **LFOs on the grains.** Position, Spray, Size, Density, Scan, P.Scatter, Shimmer, Reverse and Width are LFO targets (`GRAIN_MODS`). Each has a `<param>Mod` AudioParam on the worklet: an offset in knob travel, added to the knob (or p-lock) value when a grain spawns. The Cloud view's cursor follows Position.
- [x] **Sync:** Free, or a grain every 1/4 to 1/32 (with triplets), sample-accurate from the start of each note. Density then stacks 1–4 grains on each hit.
- [x] **Scatter to:** Free (the old detune), Scale (notes in the song's key), or Oct+5th. P.Scatter sets how many grains jump.
- [x] **Presets can carry LFOs** (`mods`, for every instrument). Loading a preset replaces the last preset's LFOs and keeps yours; Save includes LFOs on the instrument's own knobs. Six new Granular presets use them: Slow Drift, Tide Choir, Pulse 16, Triplet Glass, Step Scanner, Locked Glitch.
- [x] Old sounds unchanged: with the new settings off, the 12 older presets render sample-for-sample the same as before.
- [ ] Justin listens: are the new presets the right kind of sound, and at the right level?

### 2. Granulate another track, live: built 2026-12-27

Justin's idea: augment another track the way 808 Follow and the Vocoder do, instead of recording something into Granular first. How it works: [BACKEND.md](../../BACKEND.md#granular-listening-to-another-track).

- [x] **Listen to** (Source): a sample, or another track, tapped after its FX and before its fader, so the original can be turned down or muted while the cloud keeps going.
- [x] **Reach**: how far back Position goes (1 beat to 2 bars). With 1 bar, Position 0.25 is one beat ago.
- [x] **Hold**: keep the moment. Its own switch, not Freeze: most presets have Freeze on, and loading one would have stopped the live track.
- [x] **Played by**: Its notes (follow), Always on, or My pattern. With Its notes the pitch isn't shifted, because the recorded sound already has it.
- [x] The Cloud view shows the last few seconds, newest on the left.
- [x] Links survive save / load, track removal, scenes, `SongPlayer` and the stem exporter. A track can't feed itself through other Granulars.
- [x] Fixed on the way: Drone mode kept sounding after Stop.
- [ ] Justin listens: which sources and settings are worth a preset?

### 3. A bench in the Preset Lab for instruments that need a second track: built 2026-12-27

Justin's idea: Granular (with step 2) and the Vocoder depend on another track, and that's hard to learn or test inside a full song. Now `<wam-source-bench>` ([src/app/source-bench.js](../../../src/app/source-bench.js)).

- [x] Pick what feeds the instrument (beat, drum loop, vocal loop, saw / pad / FM chords, mono line, noise, mic), set its level, start / stop, and hear the source, the result or both.
- [x] Granular and the Vocoder use it. The Vocoder has its own **Two-Track** tab in the Lab. Granular starts on its own sample, so presets sound as before until you pick a source.
- [x] The bench is drawn as the signal path, with a meter on each source and on the result, above "How It Works". The Vocoder's guide is rewritten: it described controls the Vocoder doesn't have.
- [x] The Vocoder page is gone; `#vocoder-app` opens the Lab. The mic, noise, FM and Mono carriers and the QWERTY keys came along. The plain oscillator's Pitch slider and wave buttons didn't: Saw chords cover it.
- [x] Fixed on the way: Lab phrases now run preset LFOs, the Lab's BPM reaches the instrument (tempo-synced grains), and the bundled vocal loop's file name matches the code (it was missing on deployed builds).
- [ ] Justin tries it: which sources are missing?

### 4. A Grains effect for any track

- [ ] The step 2 engine as an FX stage: freeze, tempo-locked stutter, in-key shimmer. Decide after living with step 2, which may already cover it.

### 5. Resample to Granular

- [ ] One button records a few bars of a track into a new Granular track. Useful for keeping a moment; less urgent once step 2 works.
