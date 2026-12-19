# Plan: Video Slicer (Beat Slicer With a Picture)

Status: Planned (2026-12-19), not started
Owner: Justin Gitlin
Created: 2026-12-19

## Goal

Load a short video clip into an instrument that plays like the **Break Slicer**: the clip's audio is cut into pieces and sequenced, jammed and effected as usual, and the **picture follows the sound**, jumping to each piece as it plays. Fast slices and ratchets should stutter the picture with the beat.

Unlike the Break Slicer, pieces can be **custom cue points** set on the clip, not only equal slices.

## Decisions (2026-12-19, Justin)

| Question | Decision |
|---|---|
| Separate instrument or a Break Slicer mode? | **Separate instrument** (`video-slicer`). Video brings enough of its own features (cue points, frame display, clip handling) that folding it into the Break Slicer would add too many conditionals |
| Where the picture shows | **In the expanded instrument first.** The picture must be able to move to (or also appear in) other places in the app later. Picture-in-picture comes later |
| Clip storage | **Small clips are stored like audio files:** in the library folder, and embedded in songs when dropped in |
| Dev library folder | `_assets/video/` |
| Decoding | **WebCodecs through Mediabunny** (below), not seeking a `<video>` element |

## Why WebCodecs + Mediabunny

Seeking a `<video>` element can't land on a beat:

- **It isn't scheduled on the audio clock.**
- **Each jump decodes forward from the previous keyframe**, which can be ~2 s back in a normal MP4.
- **It can't play backwards.**

Workarounds such as keyframe-only re-encodes and HTTP Range support all fight that.

**WebCodecs** (`VideoDecoder` / `AudioDecoder`) gives the decoded frames and audio directly. It doesn't read container files (MP4, WebM, MOV), so something must split the file into encoded packets first.

**Mediabunny** (v1.66.8, MPL-2.0, no dependencies) does that container reading on top of WebCodecs. It hands back decoded video frames by timestamp and decoded audio as `AudioBuffer`s. With it:

- **Decode once at load, then every jump is instant.** All frames are decoded up front into small `ImageBitmap`s and indexed by time. Jumping to a slice or cue is an array lookup plus `drawImage`, so any normal clip works and no special encoding is needed.
- **Reverse is real.** Frames are walked backwards.
- **Timing matches the audio exactly.** Each animation frame draws the frame for "where the audio is now", worked out from the slice's scheduled `time`, `offset` and `rate`.
- **Audio comes from the same file.** That makes it consistent across browsers instead of relying on each browser's `decodeAudioData` support for video containers.
- **No Range requests are needed.** Clips are small and loaded whole, like samples.

**Costs:**

- **A runtime dependency.** The audio engine has none today. It would be **loaded only when a Video Slicer is created** (dynamic `import()`), so other users never download it. The bundled (tree-shaken) size is measured in Step 1; the 12 MB npm install size is mostly alternate builds and types.
- **Memory.** Decoded frames are stored downscaled. At 320×180 RGBA a frame is ~230 KB, so a 10 s clip at 30 fps is ~69 MB. Limits on length and size (below) keep this bounded.
- **Browser support for WebCodecs** (especially iOS Safari) is `[UNVERIFIED]` until Step 1.

## Model

### Pieces: slices or cue points

- **Slices mode** (like the Break Slicer): `slices` = 4 / 8 / 16 / 32 equal pieces between the trim points.
- **Cue mode:** an ordered list of cue times on the clip. Each cue plays to the next one (the last plays to the trim end).
  - Cues are added, moved and deleted on a filmstrip / waveform strip in the panel.
  - There is a "cue at playhead" button and a tap-to-cue mode while auditioning.
- **Both map to the same thing:** piece `i` = `{ start, end }` in source seconds. Steps, the piano roll, jams and the Launchkey pads address piece indices, so the rest of the slicer plumbing doesn't care which mode made them.

### Audio

The audio side behaves like the Break Slicer's: Speed, Pitch, Reverse chance, Choke, Gate, Attack / Release, ratchets, step sequencer, jams, FX, save / load.

**Shared slice-playback core.** `sample-slicer.js` `trigger()` will be extracted (or subclassed) so both instruments compute `offset` / `rate` / `duration` the same way. Whether to share by subclass or by a helper module is decided in Step 3, after reading the current code closely. Either way, the Break Slicer's behavior and tests must not change.

**Event.** Each played piece emits `slice-trigger` with `{ slice, time, duration, reverse, offset, rate }`. `offset` and `rate` are new and additive.

### Picture

- **Frame store** (`VideoFrameStore`, headless). It holds the decoded `ImageBitmap`s and their timestamps; `frameAt(sourceSeconds)` returns the nearest frame.
- **Playhead model** (`VideoPlayhead`, headless, pure). It takes `slice-trigger` events and `ctx.currentTime − outputLatency`, and returns the source time to show right now:
  - Forward: `offset + (now − time) · rate`.
  - Reversed: counts backwards from the piece end.
  - Holds the last frame after a piece ends, until the next piece starts.
  - The newest piece always wins, which matches Choke.
- **`<wam-video-surface>`.** A canvas element that draws `frameAt(playhead.now())` on the shared frame loop. It owns no video state; it's bound to an instrument (`surface.bind(videoSlicer)`). So:
  - **It can be moved** anywhere in the DOM (re-parent the element) without losing anything.
  - **Several surfaces can show the same instrument at once** (the panel plus a stage elsewhere), each drawing the same frame.
  - Picture-in-picture later is `canvas.captureStream()` → a hidden `<video>` → `requestPictureInPicture()`.
- **First home:** the Video Slicer's expanded panel, above the piece strip.

### Files and saving

- **Library:** `_assets/video/` in dev, listed by the dev sample-library plugin as another folder set, using a video extension list (`mp4|webm|mov`).
  - Clips are fetched whole like samples, so the existing whole-file route is fine.
  - A small committed demo clip in `public/video/` is the production fallback.
- **Dropped clips** are embedded in the song as a data URI, like dropped audio. `vite-plugins/wam-song-samples.js` treats video references like samples.
- **Size limits** (checked at load, values tuned in Step 1):
  - A soft cap of roughly ≤ 20 s and ≤ 8 MB file size.
  - Above the cap, the clip loads with a warning.
  - A hard cap refuses with a message, so songs and memory stay sane.
- **Frames are rebuilt at load, never saved.** Songs store the file (or library path), trim, mode, slices / cues and params.

## Steps

- [ ] **1. Spike** in Chrome, Firefox, Safari (desktop + iOS). Record results here:
  - Mediabunny reads MP4 / H.264+AAC, WebM / VP9+Opus and a phone MOV.
  - Decode-all-frames time and memory for a 10 s 1080p clip downscaled to 320 px wide.
  - Audio decode to `AudioBuffer`.
  - Bundled size of the dynamic import chunk.
  - Which browsers lack the needed WebCodecs support, and the fallback (a "not supported in this browser" state is acceptable).
- [ ] **2. Headless pieces.**
  - `VideoPlayhead`, tested with a fake clock: forward, reversed, pitched, ratcheted, newest-wins, hold after end.
  - `VideoFrameStore.frameAt` (nearest frame, edges).
  - Piece list from slices vs cues.
- [ ] **3. Shared slice core.** Extract or subclass the Break Slicer's `trigger()` math. Add `offset` / `rate` to `slice-trigger`. Break Slicer tests stay green unchanged.
- [ ] **4. `WebAudioVideoSlicer` instrument.**
  - Lazy-loaded Mediabunny.
  - Load from the library or a dropped file into an `AudioBuffer` + frame store.
  - Pieces from slices or cues.
  - `toJSON` / `fromJSON` with the clip, trim, mode, cues and params.
  - Size limits.
- [ ] **5. `<wam-video-surface>`.** Canvas, bind / unbind, shared frame loop, draws only when visible, survives re-parenting.
  - Test: moving the element keeps drawing; two surfaces bound to one instrument.
- [ ] **6. Controls.**
  - Clip picker (library + drop).
  - The surface in the panel.
  - A filmstrip / waveform piece strip with trim handles and cue editing (add, drag, delete, cue at playhead).
  - Slices / Cues toggle.
  - The Break Slicer's knobs.
  - Jam buttons (`wireJamPress`).
  - Registry entry `video-slicer`, role `slicer`.
- [ ] **7. Instrument checklist.** Follow [.ai/skills/wam-add-instrument.md](../../../.ai/skills/wam-add-instrument.md): presets, performance-stream and test lists, playground picker.
- [ ] **8. Browser check.** 16 pieces at 120–170 BPM with ratchets and reverse: picture and sound line up by eye; cue editing; save → reload restores clip and cues; dropped clip round-trips.
- [ ] **9. Docs.**
  - `docs/BACKEND.md`: the instrument.
  - `docs/FRONTEND.md`: `<wam-video-surface>` and cue editing.
  - `docs/RELIABILITY.md`: WebCodecs support, memory limits.
  - The design note about the Mediabunny dependency in `docs/DESIGN.md`.
  - `npm run ai-sync`.

## Later

- Picture-in-picture and a full-screen / stage placement for `<wam-video-surface>`.
- Showing the picture in the visuals apps or on synced devices (they'd need the clip too).
- A Sampler-style video instrument (one clip per pad).
- Video effects (color, glitch, feedback).

## Open questions

- **Frame resolution:** is 320 px wide enough for the panel, or should the decode size follow the largest surface showing the clip (re-decode on demand)?
- **Cue editing on phones:** tap-to-cue while playing, or edit only on the strip?
- **Production demo clip:** which clip is OK to commit?
