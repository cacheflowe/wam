# Plan: Video Slicer (Beat Slicer With a Picture)

Status: First version built (2026-12-19). Chrome only so far; Firefox / Safari / iOS and a by-ear sync check are still open (Step 8).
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

**Event.** Each played piece emits `slice-trigger` with `{ slice, time, duration, reverse, offset, rate }`. `offset` and `rate` are new and additive. `offset` is on the sample's *forward* timeline: a reversed piece plays from `offset` back toward 0.

**How it's shared (built).** `WebAudioVideoSlicer extends WebAudioSampleSlicer`. The Break Slicer gained one getter, `pieceCount` (defaults to `slices`), which the piece geometry reads (MIDI mapping, bounds, jams, pads, `sliceCount`). The Video Slicer overrides `pieceCount` / `slicePoints` in cue mode, so `slices` always stays the slice-mode setting (and round-trips as a normal param). Clip decoding is the subclass's `loadSample`, so the sample catalog, folder picker and embedding work unchanged.

### Picture

- **Frame store** (`VideoFrameStore`, headless). It holds the decoded `ImageBitmap`s and their timestamps; `frameAt(sourceSeconds)` returns the frame *showing* at that time (the last one starting at or before it).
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
- **Dropped clips** (also LOAD, paste, or a video dropped on the page, which adds a new Video Slicer) are embedded in the song as a data URI, like dropped audio. `vite-plugins/wam-song-samples.js` treats video references like samples.
- **Size limits** (checked at load, values tuned in Step 1):
  - A soft cap of roughly ≤ 20 s and ≤ 8 MB file size.
  - Above the cap, the clip loads with a warning.
  - A hard cap refuses with a message, so songs and memory stay sane.
- **Frames are rebuilt at load, never saved.** Songs store the file (or library path), trim, mode, slices / cues and params.

## Steps

- [~] **1. Spike** in Chrome, Firefox, Safari (desktop + iOS). Record results here:
  - Mediabunny reads MP4 / H.264+AAC, WebM / VP9+Opus and a phone MOV.
  - Decode-all-frames time and memory for a 10 s 1080p clip downscaled to 320 px wide.
  - Audio decode to `AudioBuffer`.
  - Bundled size of the dynamic import chunk.
  - Which browsers lack the needed WebCodecs support, and the fallback (a "not supported in this browser" state is acceptable).

  **Results, Chrome desktop (2026-12-19)**, test clips made with ffmpeg `testsrc`, decoded to 320 px wide:

  | Clip | Codecs | Decode (video + audio) | Frames | Frame memory | Audio |
  |---|---|---|---|---|---|
  | MP4 640×360, 8 s | H.264 / AAC | 500 ms (incl. 110 ms first import) | 240 | 52.7 MB | 8.02 s, 48 kHz |
  | WebM 640×360, 8 s | VP9 / Opus | 247 ms | 240 | 52.7 MB | yes |
  | MOV 640×360, 8 s | H.264 / AAC | 207 ms | 240 | 52.7 MB | yes |
  | MP4 1920×1080, 10 s | H.264 / AAC | 477 ms | 300 | 65.9 MB | yes |

  - Frame timestamps land exactly on the 1/30 s grid.
  - Frames cost ~6.6 MB per second of clip (320×180 RGBA, 30 fps), so the **hard cap is 30 s** (~200 MB) and the soft cap 20 s.
  - Bundled Mediabunny chunk: **771 KB raw / 196 KB gzip**, in its own chunk, loaded only by the dynamic import.
  - In the playground: click to decoded picture ~0.8 s for the 10 s 1080p clip; drawing a frame costs a few µs.
  - **Not done:** Firefox, Safari, iOS Safari, a real phone MOV (HEVC on iPhones may not decode in every browser). Without WebCodecs the clip load fails with the decoder's message in the panel.
- [x] **2. Headless pieces.**
  - `VideoPlayhead`, tested with a fake clock: forward, reversed, pitched, ratcheted, newest-wins, hold after end.
  - `VideoFrameStore.frameAt` (frame showing at a time, edges).
  - Piece list from slices vs cues.
- [x] **3. Shared slice core.** Extract or subclass the Break Slicer's `trigger()` math. Add `offset` / `rate` to `slice-trigger`. Break Slicer tests stay green unchanged.
- [x] **4. `WebAudioVideoSlicer` instrument.**
  - Lazy-loaded Mediabunny.
  - Load from the library or a dropped file into an `AudioBuffer` + frame store.
  - Pieces from slices or cues.
  - `toJSON` / `fromJSON` with the clip, trim, mode, cues and params.
  - Size limits.
- [x] **5. `<wam-video-surface>`.** Canvas, bind / unbind, shared frame loop, draws only when visible, survives re-parenting.
  - Test: moving the element keeps drawing; two surfaces bound to one instrument.
- [x] **6. Controls.**
  - Clip picker (library + drop).
  - The surface in the panel.
  - A waveform piece strip with trim handles and cue editing (add, drag, delete, cue at playhead). Filmstrip thumbnails under the waveform are not built yet.
  - Slices / Cues toggle.
  - The Break Slicer's knobs.
  - Jam buttons (`wireJamPress`).
  - Registry entry `video-slicer`, role `slicer`.
- [x] **7. Instrument checklist.** Follow [.ai/skills/wam-add-instrument.md](../../../.ai/skills/wam-add-instrument.md): presets, performance-stream and test lists, playground picker.
- [~] **8. Browser check.** 16 pieces at 120–170 BPM with ratchets and reverse: picture and sound line up by eye; cue editing; save → reload restores clip and cues; dropped clip round-trips.
  - Done (Chrome, headless, 2026-12-19): the picture position follows each piece forward and backward (reverse) while playing; + CUE / cue mode / C-pads; autosave → reload restores clip, cue mode, cues and pads; a dropped WebM loads and saves as `fileData`; the committed demo clip loads.
  - Open: **watch and listen** at 120–170 BPM with ratchets (latency compensation uses `getOutputTimestamp()`); Firefox / Safari / iOS.
- [x] **9. Docs.**
  - `docs/BACKEND.md`: the instrument.
  - `docs/FRONTEND.md`: `<wam-video-surface>` and cue editing.
  - `docs/RELIABILITY.md`: WebCodecs support, memory limits.
  - The design note about the Mediabunny dependency in `docs/DESIGN.md`.
  - `npm run ai-sync`.

### What the first version does (2026-12-19)

- **Library:** `_assets/video/` (top level → "Video" folder, subfolders → "Video: …"), flagged `video: true` so only the Video Slicer offers them (`filterFolders(…, "video")`). Production fallback: `public/video/beat-pattern-loop-8.mp4` (a 4 s ffmpeg test pattern with a beep per beat, 217 KB).
- **Clip load:** decode once; only the active clip's frames are kept; clips without audio get a silent buffer (warning); over the soft cap → warning, over the hard cap → refused with a message over the picture.
- **Cue mode** (`cueMode` toggle in the Cues section): turning it on seeds one cue per current slice. Double-click the waveform to add a cue, drag to move, double-click a cue to remove it; **+ CUE** adds one where the picture is now. Pads and step notes read `C1…`. Cues belong to the clip they were set on: loading a different clip starts fresh. Cues past the trim end are kept and come back when the end moves back.
- **Own-length cues (2026-12-20, opt-in):** **Own Len** (`cueOwnLength`) in the Cues section makes each cue play for its own length in beats instead of up to the next cue, so cues can leave gaps or overlap (turn Choke off to hear overlaps). **Cue Len** (`cueBeats`, 1/4–16 beats) is the length of every cue without its own. On the strip, a bar per cue sits in the bottom lane; drag its end to give that cue its own length (snaps to 1/4 beat, shown with a yellow end), double-click the end to go back to Cue Len. A moved cue keeps its length. Lengths are song time: at a new BPM they follow the tempo. For a clip that isn't a loop, turn **Sync** off so it plays at its natural speed instead of being fitted to bars.
- **Note length, release tail & Pause / Black end mode (2026-12-21):** Video Slicer widens **Length** (`gate`, `0.1–8×` log) and **Rel** (`release`, `0.003–4 s` log; extends playback past a short slice up to clip end), adds **At End** (`endMode`: `Pause` holds the last frame, `Black` fades the picture to black in sync with `Rel` and blanks on `stop()`), and enables per-step `length` (`1–16` steps) in `<wam-piano-roll>` (for both `S1..SN` slices and `C1..CN` cues). Multi-step steps play continuously across slice boundaries up to the clip end.
- **Fit Loop (2026-12-21, opt-in):** **Fit Loop** (`fitLoop`, default `false`, `legacyDefault: false`, inherited from Break Slicer) stretches the trimmed clip to match the track's current loop length (`loopBars = patternLength / (16 × seqSpeed)`), overriding manual **Bars** and **Sync** (dimmed while active) so sequential slices (`S1..SN` / `1→N`) play continuously and seamlessly through the whole clip across pattern length and seq speed changes. `SongPlayer` syncs `instrument.loopBars` identically on load.
- **Saved state:** `{ folder, file, fileData?, loopStart?, loopEnd?, slicePoints?, cues?, cueLengths? }` plus params (`cueMode`, `cueOwnLength`, `cueBeats`, `endMode`, `fitLoop`, `gate`, `release`, `slices`, …). `cueLengths` lines up with `cues` (null = uses Cue Len) and is left out when no cue has its own length. Frames are never saved.
- **Picture:** `<wam-video-surface>` above the waveform (capped at 420 px wide); `ctrl.videoSurface` can be re-parented anywhere.
- **Big dropped clips (fixed 2026-12-19):** the autosave keeps embedded media in IndexedDB by content hash ([indexeddb-storage.md](../completed/indexeddb-storage.md), step 2), so a dropped clip of any size survives a reload, up to the browser's storage quota. The old ~3 MB warning is gone.

### Loading clips (2026-12-19)

LOAD button, drop anywhere on the panel, page drop (adds a Video Slicer), paste (into the focused Video Slicer, else a new one). How it works: [references/loading-media.md](../../references/loading-media.md). Manual checks still to do: [testing/media-loading-walkthrough.md](../../testing/media-loading-walkthrough.md) (real file-manager drags, Firefox / Safari, phones, share links with clips).

**Possible improvements** (the ones Justin picked are now steps in [media-tools.md](media-tools.md): progress (done), convert / shrink, panel drop for every sample instrument (done), save to the dev library):
- **Undo for a clip replacement.** Loading a clip into an existing Video Slicer (drop, LOAD, paste) isn't an undo step yet; adding a track by page drop is.
- **Share links with big clips.** The whole song, media included, goes into the URL, so a long clip likely makes the link too long to use. Options: warn above a size, or share without media / point at a hosted file.
- **Progress while decoding.** A long clip shows "loading" with no progress; Mediabunny can report it.
- **Re-encode on load.** Clips the browser can't decode (HEVC from phones) could be converted with Mediabunny, and long or high-bitrate clips trimmed / downscaled before embedding, to keep songs small.
- **Drop on a Sampler / Loop Player panel.** Only the Break Slicer and Video Slicer take a file on their own panel; the Sampler and Loop Player could too, in the same way.
- **Pull audio out of a video** into a Sampler / Break Slicer (`../media-converter` `audioExtract.ts`).
- **A visible "drop here" hint** on an empty Video Slicer picture, and a folder-write option on the dev server (save a dropped clip into `_assets/video/`, like the planned recorder does for samples).

## Later

- Tap-to-cue while auditioning (keyboard / pad), and cue editing on phones.

- Picture-in-picture and a full-screen / stage placement for `<wam-video-surface>`.
- Showing the picture in the visuals apps or on synced devices (they'd need the clip too).
- A Sampler-style video instrument (one clip per pad).
- Video effects (color, glitch, feedback).

## Open questions

- **Frame resolution:** is 320 px wide enough for the panel, or should the decode size follow the largest surface showing the clip (re-decode on demand)?
- **Cue editing on phones:** tap-to-cue while playing, or edit only on the strip?
- **Production demo clip:** which clip is OK to commit?
