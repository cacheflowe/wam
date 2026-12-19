# Plan: Media Tools (Loading, Converting, Saving & Editing Audio / Video)

Follow-ups to the Video Slicer's loading work ([video-slicer.md](video-slicer.md), [references/loading-media.md](../../references/loading-media.md)), and the home for the sample recorder & wave editor idea ([roadmap.md](../roadmap.md), *Sample Recorder & Wave Editor Notes*).

## Decisions (2026-12-19)

Justin picked these from the improvement list:

1. Show progress while a clip decodes.
2. Convert clips the browser can't play, and shrink long ones, with Mediabunny.
3. Let the Sampler and Loop Player take a file dropped on their own panel.
4. On the dev server, an option to save a dropped clip into `_assets/video/`.

**Editor:** an editor mode inside the **Preset Lab** (real auditioning and testing there), built **modular** so the same editor can also open inside the playground for a track.

Answers to the step 3 / 4 questions (2026-12-19):

- **Converting asks first**, never automatic. When to offer it is a threshold (below).
- **Audio stays WAV.** Samples aren't converted to Opus (or any lossy format): see *Why WAV for samples* below.
- **Library save goes to the top of `_assets/video/`.** Once saved, the song **stops embedding** the clip and references the library file; it's embedded again only when the song is saved to the repo / built for the web (`wam-song-samples.js`), the same rule as library audio.
- **Name collisions:** same name and same bytes reuse the file; a different file gets `-2`, `-3`, … (not asked for; picked as the quiet default).

## Steps

- [x] **1. Decode progress.** `WebAudioVideoSlicer` passes the decoder's `onProgress` on as `clip-status` `{ level: "loading", message: "Decoding clip… 42%", progress }` (video pass 0–90 %, audio pass the rest, one event per whole percent). `<wam-video-surface>` has a `progress` property (thin bar along the bottom); the panel shows the message and bar while loading. Checked in Chrome with an 11.9 MB clip: ~100 updates, 0 → 99 %.
- [x] **2. Drop a file on any sample instrument's panel.** `ui/file-drop.js`: `wirePanelFileDrop(el, { kind, onFile })` + `dragCarries(dt, kind)`. Every sample instrument's Controls (Sampler, Loop Player, Break Slicer: audio; Video Slicer: video) takes a matching file dropped anywhere on its panel through `ctrl.loadDroppedFile(file)` and marks itself `data-file-drop="<kind>"`. Other files fall through to the page drop. The playground's overlay and paste both read that attribute: the overlay hides over a panel that takes the dragged kind; paste goes to the focused track when it takes that kind, else adds a track. (Before: only the Break Slicer's waveform / Loop section and the Video Slicer took drops.) Granular isn't wired yet.
- [x] **3. Convert and shrink clips (Mediabunny `Conversion`), asking first.** ([global/video-convert.js](../../../src/web-audio/global/video-convert.js); the Video Slicer's `loadDroppedClip` → `_probeDropped` → `_askConvert` → `_convertDropped`; dialog: `choicePopover` in [ui/confirm-popover.js](../../../src/web-audio/ui/confirm-popover.js).) Every dropped / LOAD-picked / pasted clip is probed (`probeClip`, no decode); `conversionAdvice` offers a conversion when any of these hold (decided 2026-12-19):
  - **Can't play:** no decodable video track (e.g. HEVC from some phones). "Keep original" is disabled.
  - **Too long / big:** over the soft limit (20 s or 8 MB). Long clips get Start / Length fields (default 20 s). Clips over the hard limit can still come in this way.
  - **Much bigger than needed:** wider than 640 px or over ~400 KB per clip second, **and** the copy would be under 70 % of the original (a synthetic 1080p test pattern at 30 KB/s isn't offered; converting would grow it).
  The dialog shows the reasons, the current size / resolution / length and the estimated result; Cancel / Keep original / Convert. The output is MP4 (H.264 + AAC) when the browser can encode it, else WebM (VP9 or VP8 + Opus); at most 640 px wide (never upscaled), video at most 1 Mbps and never above the source's own rate, audio 128 kbps. Progress shows over the picture ("Converting… N%"), then the copy decodes and is what's embedded (named `<original name>.mp4`).
  - **Checked in Chrome (desktop, 2026-12-19):** encoders avc, hevc, vp8, vp9, av1, aac, opus available (no mp3 / flac). An 8 s 11.4 MB clip → 1.1 MB in 3.5 s (estimate 1.08 MB); an 8 s 1080p → 640 px in 0.7 s. **Not yet checked:** Firefox and Safari encoders, a real phone HEVC clip, a 30 s 1080p clip's time.
- **Why WAV for samples (not Opus):** lossy codecs (Opus, AAC, MP3) add encoder delay / padding at the start and end, so a loop cut to an exact number of beats can come back a few ms off unless the decoder trims it exactly, which matters for the Loop Player and slicers. WAV decodes the same everywhere, sample for sample. Opus itself decodes in current Chrome, Edge and Firefox; Safari's support has varied by version and container [UNVERIFIED: check current Safari / iOS before relying on it]. For a video's audio track the codec matters less (it's re-decoded into an AudioBuffer once), so the conversion target can use AAC or Opus by what the browser encodes.
- [x] **4. Save a dropped file to the dev library.** Video Slicer **TO LIBRARY** (dev server only, shown while the active clip is embedded): `saveVideoToLibrary` ([global/media-library.js](../../../src/web-audio/global/media-library.js)) posts the bytes to `POST /__wam/media/video?name=` ([vite-plugins/wam-media-store.js](../../../vite-plugins/wam-media-store.js): `cleanMediaName`, `pickLibraryName`), which writes `_assets/video/<name>`. The decoded clip moves to the library key (`rekeySample` in the sample catalog; cues move with it), so nothing decodes again; the track saves `{ folder: "video", file }` without `fileData`; a bubbling `wam-media-library-changed` makes the playground re-read the library and toast. Checked in Chrome: 11.9 MB clip saved, cue kept, reload restores it from the library. Library `.webm` now embeds as `video/webm` on repo save. **Audio (2026-12-19):** the same **TO LIBRARY** on the Sampler, Break Slicer and Loop Player writes to a fixed `_assets/samples/dropped/` (decided; a smarter migration into real folders can come later). The "Dropped" folder is offered to every audio instrument (`isLoopFolder` counts it as a loop folder too). Only `.wav .mp3 .ogg .flac` are offered (what the library lists). The shared logic is [ui/library-save.js](../../../src/web-audio/ui/library-save.js) (`installLibrarySave`, `static LIBRARY_KIND`); the endpoint takes `POST /__wam/media/<video|audio>`. Checked in Chrome: Sampler and Loop Player files saved, listed under Dropped, restored from the library after reload; a repo save re-embeds them.
- [ ] **5. Media editor component.** A headless operations module (trim, fade, normalize, reverse, fit to N beats, convert) + a movable `<wam-media-editor>` element that edits one instrument's file: waveform (and filmstrip for video), trim handles, playhead, Apply. Non-destructive edit list by default, destructive Apply / consolidate as an option (roadmap decisions). Port the trim timeline from `../media-converter` (`trimController.ts`, `uiTimeline.ts`).
- [ ] **6. Preset Lab editor mode.** A "Media" mode in the Preset Lab that lists the sample instruments (today `getCuratableInstruments()` skips them), hosts one with its Controls plus `<wam-media-editor>`, auditions with the lab's clock / loop / phrase, and sends the result to the playground (via the autosave / AppStore, to decide). The *Samples & video* note becomes this mode's intro.
- [ ] **7. Editor in the playground.** The same `<wam-media-editor>` opens for a track (drawer or popover from the instrument panel), so a file can be fixed without leaving the song.
- [ ] **8. Docs and tests** in each step; manual checks in [testing/media-loading-walkthrough.md](../../testing/media-loading-walkthrough.md).

## Open questions

- **Dropped folder migration:** files pile up in `_assets/samples/dropped/`; later, a way to move one into a real folder (and update songs that use it).
- **Converting:** after trying real phone clips, are the thresholds and the 1 Mbps / 640 px target right? Should the convert question also offer a smaller width (320 px) for very small songs?
- **Editor (steps 5–7):** how the Preset Lab hands a finished file to the playground; whether the recorder (mic) lands in the same mode.
