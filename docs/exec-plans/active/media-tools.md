# Plan: Media Tools (Loading, Converting, Saving & Editing Audio / Video)

Follow-ups to the Video Slicer's loading work ([video-slicer.md](video-slicer.md), [references/loading-media.md](../../references/loading-media.md)), and the home for the sample recorder & wave editor idea ([roadmap.md](../roadmap.md), *Sample Recorder & Wave Editor Notes*).

## Decisions (2026-12-19)

Justin picked these from the improvement list:

1. Show progress while a clip decodes.
2. Convert clips the browser can't play, and shrink long ones, with Mediabunny.
3. Let the Sampler and Loop Player take a file dropped on their own panel.
4. On the dev server, an option to save a dropped clip into `_assets/video/`.

**Editor:** an editor mode inside the **Preset Lab** (real auditioning and testing there), built **modular** so the same editor can also open inside the playground for a track.

## Steps

- [x] **1. Decode progress.** `WebAudioVideoSlicer` passes the decoder's `onProgress` on as `clip-status` `{ level: "loading", message: "Decoding clip… 42%", progress }` (video pass 0–90 %, audio pass the rest, one event per whole percent). `<wam-video-surface>` has a `progress` property (thin bar along the bottom); the panel shows the message and bar while loading. Checked in Chrome with an 11.9 MB clip: ~100 updates, 0 → 99 %.
- [x] **2. Drop a file on any sample instrument's panel.** `ui/file-drop.js`: `wirePanelFileDrop(el, { kind, onFile })` + `dragCarries(dt, kind)`. Every sample instrument's Controls (Sampler, Loop Player, Break Slicer: audio; Video Slicer: video) takes a matching file dropped anywhere on its panel through `ctrl.loadDroppedFile(file)` and marks itself `data-file-drop="<kind>"`. Other files fall through to the page drop. The playground's overlay and paste both read that attribute: the overlay hides over a panel that takes the dragged kind; paste goes to the focused track when it takes that kind, else adds a track. (Before: only the Break Slicer's waveform / Loop section and the Video Slicer took drops.) Granular isn't wired yet.
- [ ] **3. Convert and shrink clips (Mediabunny `Conversion`).** When a clip can't be decoded (`canDecode()` false, e.g. HEVC from phones) or is over the soft limit, offer to convert it before loading: H.264 (or VP9) at a small width (the frames are 320 px anyway), AAC / Opus audio, and an optional trim to a start / length. Runs in the page with progress; the converted file is what gets embedded, so songs stay small. Needs a spike: which codecs `canEncode()` in Chrome / Firefox / Safari, speed for a 30 s 1080p clip, and the quality setting. Questions below.
- [ ] **4. Save a dropped clip to the dev library.** On the dev server, the Video Slicer (and the audio sample instruments) get a "Save to library" action: a dev-only endpoint writes the file into `_assets/video/` (or `_assets/samples/<folder>/` for audio), the library rescans, and the track switches to `{ folder, file }` with the embedded copy kept as the off-dev fallback (the same switch the planned recorder makes). Follow the song / preset store plugins (`vite-plugins/wam-song-store.js`) for the endpoint, path checks (`resolveInside`) and dev-only gating. Questions below.
- [ ] **5. Media editor component.** A headless operations module (trim, fade, normalize, reverse, fit to N beats, convert) + a movable `<wam-media-editor>` element that edits one instrument's file: waveform (and filmstrip for video), trim handles, playhead, Apply. Non-destructive edit list by default, destructive Apply / consolidate as an option (roadmap decisions). Port the trim timeline from `../media-converter` (`trimController.ts`, `uiTimeline.ts`).
- [ ] **6. Preset Lab editor mode.** A "Media" mode in the Preset Lab that lists the sample instruments (today `getCuratableInstruments()` skips them), hosts one with its Controls plus `<wam-media-editor>`, auditions with the lab's clock / loop / phrase, and sends the result to the playground (via the autosave / AppStore, to decide). The *Samples & video* note becomes this mode's intro.
- [ ] **7. Editor in the playground.** The same `<wam-media-editor>` opens for a track (drawer or popover from the instrument panel), so a file can be fixed without leaving the song.
- [ ] **8. Docs and tests** in each step; manual checks in [testing/media-loading-walkthrough.md](../../testing/media-loading-walkthrough.md).

## Open questions

- **Converting (step 3):** convert automatically when needed, or always ask first? Default target width (320 px matches the frames; 480 / 640 keeps room for a bigger picture later)? Should audio files be converted too (e.g. WAV → Opus to shrink songs)?
- **Library save (step 4):** which folder by default (`_assets/video/` top level, or a `dropped/` subfolder)? What if a file with that name exists: rename, or ask? Should saving to the library also remove the embedded copy from the song (smaller song, but it then needs the library or the build's embedding)?
- **Editor (steps 5–7):** how the Preset Lab hands a finished file to the playground; whether the recorder (mic) lands in the same mode.
