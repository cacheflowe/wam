# Plan: Granular Sound Design (Contained Grains, Live Sources, a Lab for Two-Track Instruments)

Status: Steps 1 and 2 built (2026-12-27), pending Justin's listening; steps 3–5 proposed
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

### 3. A bench in the Preset Lab for instruments that need a second track

Justin's idea: Granular (with step 2) and the Vocoder depend on another track, and that's hard to learn or test inside a full song. Today `#vocoder-app` ([src/app/vocoder.js](../../../src/app/vocoder.js)) is a separate page.

- [ ] In the Preset Lab, instruments with a source get a small **source bench**: pick what feeds them (a drum loop, a vocal, a chord pad, the mic), start / stop it, set its level, and hear source only, result only, or both.
- [ ] Granular and the Vocoder both use it. The Lab doesn't list the Vocoder today.
- [ ] Show how it works: the signal path with live meters at each point, next to the Lab's existing "How It Works" guide.
- [ ] Bring over what the Vocoder page has that the Lab lacks (mic, built-in / FM / Mono carriers, QWERTY keys), then retire the page and send `#vocoder-app` to the Lab.

### 4. A Grains effect for any track

- [ ] The step 2 engine as an FX stage: freeze, tempo-locked stutter, in-key shimmer. Decide after living with step 2, which may already cover it.

### 5. Resample to Granular

- [ ] One button records a few bars of a track into a new Granular track. Useful for keeping a moment; less urgent once step 2 works.
