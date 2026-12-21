# Loading Audio & Video Into Instruments

How sounds and video clips get into wam's sample instruments, where they're stored, and the code behind each path. For the storage internals see [RELIABILITY.md](../RELIABILITY.md) *Browser storage*; for the Video Slicer itself see [BACKEND.md](../BACKEND.md#video-slicer-instrumentsvideo-slicerjs).

## Which instruments take files

| Instrument | Library folders | Its own drop / load | Page drop / paste |
|---|---|---|---|
| Sampler | every audio folder (incl. Dropped) | drop audio anywhere on the panel; **LOAD** button | an audio file adds a new Sampler; paste loads into the focused one |
| Break Slicer | loop folders (`loop`/`break`/`vocal` ids) | drop audio anywhere on the panel | paste loads into the focused one |
| Loop Player | loop folders | drop audio anywhere on the panel | paste loads into the focused one |
| Granular | every audio folder | — (pick from the dropdowns) | — |
| Video Slicer | video folders only | drop a video anywhere on the panel; **LOAD** button | a video file adds a new Video Slicer; paste loads into the focused one |

Files: audio is `.wav .mp3 .ogg .flac` or any `audio/*` type (`isAudioFile`, [global/sample-utils.js](../../src/web-audio/global/sample-utils.js)); video is `.mp4 .m4v .mov .webm` or any `video/*` type (`isVideoFile`, [instruments/video-slicer.js](../../src/web-audio/instruments/video-slicer.js)). The Video Slicer decodes with WebCodecs through Mediabunny, so the codec matters too: H.264 / AAC MP4 or VP9 / Opus WebM are safe (see [RELIABILITY.md](../RELIABILITY.md)).

## The ways in

1. **Library folders (Folder / Sample / Clip dropdowns).** On the dev server, `vite-plugins/wam-sample-library.js` scans the samples library plus `_assets/samples/<folder>/` for audio and `_assets/video/` for video (top-level files form the "Video" folder, each subfolder its own folder). Copy a file into one of those folders and reload. Songs reference library files as `{ folder, file }`; when a song is saved to the repo, `wam-song-samples.js` embeds local files so the song works off the dev server. Off dev, the bundled fallbacks are used.
2. **Drop on the instrument.** A file of the right kind dropped anywhere on a sample instrument's panel (audio for the Sampler, Loop Player and Break Slicer; video for the Video Slicer) replaces that track's file. The panel shows a dashed outline while hovering. A file of the other kind falls through to the page drop (step 4).
3. **LOAD (Sampler, Video Slicer).** A file picker. Use it on phones and tablets, where dragging files isn't possible.
4. **Drop on the page (playground).** A file dropped anywhere that doesn't take it itself adds a track: audio → a new **Sampler** per file (15 MB limit), video → a new **Video Slicer** per file. The track is named after the file. The full-window overlay shows while dragging, and stays hidden over a panel that will take that kind of file itself (video over a Video Slicer, audio over a Break Slicer stage).
5. **Paste (playground, Ctrl+V / ⌘V).** Copy a file in the file manager and paste into the page (not into a text field). If the focused track takes that kind of file, it loads there; otherwise a video adds a new Video Slicer and audio a new Sampler. Browsers only expose copied *files* this way; copied audio or video *data* from another app (not a file) isn't supported.

## Converting video (asks first)

Before a dropped / LOAD-picked / pasted clip is embedded, the Video Slicer looks at it (no decoding) and asks whether to convert it when:

- **this browser can't play it** (often HEVC from phones; "Keep original" is then disabled),
- **it's over 20 s or 8 MB** (Start / Length fields let you trim a long clip; clips over the hard limit can come in this way), or
- **it's much bigger than needed:** wider than 640 px or over ~400 KB per second, and the copy would be clearly smaller.

The dialog shows why, the current size and the estimated result; **Cancel**, **Keep original**, or **Convert**. Converting makes an MP4 (H.264 + AAC) at most 640 px wide (WebM VP9 + Opus where MP4 can't be encoded), never above the source's own bitrate; progress shows over the picture. Audio samples are never converted (they stay WAV, see [media-tools.md](../exec-plans/active/media-tools.md)).

## Limits

- **Audio, page drop:** 15 MB per file (`MAX_DROP_BYTES` in `_importDroppedAudioFiles`).
- **Video decoding** shows "Decoding clip… N%" and a bar along the bottom of the picture.
- **Video** (`VIDEO_LIMITS`, [global/video-clip.js](../../src/web-audio/global/video-clip.js)): over 20 s or 8 MB warns, over 30 s or 48 MB is refused with a message over the picture. Decoded frames cost about 6.6 MB of memory per clip second (320 px wide), so the length limit matters more than the file size.

## Where a loaded file lives

- **In the dev library (dev server):** **TO LIBRARY** (shown while a dropped file is embedded) writes it into the library and switches the track to the library file, so the song stops embedding it: video → `_assets/video/`, audio (Sampler, Break Slicer, Loop Player; `.wav .mp3 .ogg .flac` only) → `_assets/samples/dropped/` (the "Dropped" folder, offered to every audio instrument). Saving the song to the repo or building embeds it again (`wam-song-samples.js`), like any library sample. Same name and bytes reuse the file; a different file gets `-2`, `-3`, …
- **In the song.** A dropped / pasted / LOAD-picked file is embedded in the instrument's state as `fileData` (a base64 `data:` URL) next to `{ folder, file }`. Song downloads and share links come from the live state, so they carry the file inline and open anywhere.
- **In the browser.** The autosave and saved songs keep each embedded file once in the `wam` IndexedDB (`media` store, keyed by content hash) and store only a `wam-media:<hash>` reference, so big clips don't bloat every save. Loading inlines the references again. The Songs panel shows how much browser storage is used.
- Frames and decoded audio are never saved; they're rebuilt when the clip loads.

## Editing a sample

**EDIT** on a Sampler, Break Slicer or Loop Player opens the media editor for that track's current sample: in the playground it opens in the drawer; in the Preset Lab, the **Media** tabs (Sampler / Break Slicer / Loop Player) keep it open above the instrument. Drag the `[` `]` brackets (or type Start / End) to trim; add fades, gain, NORMALIZE (peak to -1 dB) or REVERSE; **Fit to** N beats makes the result exactly that long at the current BPM (cropping, or padding with silence; no time-stretch yet); TRIM TO BEATS snaps End to a whole number of beats. PREVIEW plays the result (LOOP repeats it). Nothing changes until **APPLY**, which renders a WAV named `<name>-edit.wav` (`-edit-2`, … on later edits; `-loop-<beats>` added when fitted, so the Loop Player knows the length) and loads it on the track like a dropped file: embedded in the song, and TO LIBRARY can save it. Undo (Ctrl+Z) puts the original back. Video isn't edited yet (no EDIT on the Video Slicer).

## Recording from the mic

**REC** on a Sampler, Break Slicer or Loop Player opens the recorder above the editor (playground: the drawer, "Record: <track>"; Preset Lab: the Media card). The browser asks for the microphone the first time.
- **Free:** REC starts, STOP ends the take (up to 120 s).
- **1 / 2 / 4 / 8 bars:** recording starts on the next bar line of the song and stops by itself after exactly that many bars, so the take is a loop in time with the song. **Count-in** waits one bar first; **Click** plays a metronome. If the song is stopped, REC starts it (the first bar is the count-in). The take is shifted by the audio latency the browser reports, so its first sample is the bar line; if takes land late or early, change **Latency** (ms).
- **Voice / Raw:** Voice turns on the browser's echo and noise cleanup and auto level (vocals, e.g. for the Vocoder); Raw turns all of it off (instruments, exact level). Use headphones: the song plays out of the speakers while you record, and Voice's echo cancellation only partly removes it.
- The take opens in the editor as a **NEW TAKE**: the track keeps its sample until **APPLY** (DISCARD drops the take). The grid shows beats and bars at the song's BPM; **SNAP** pulls the handles to 1/16 notes; **WITH SONG** starts PREVIEW on the next bar while the song plays, so you hear the take against it. APPLY loads it as `rec-<time>.wav` (with `-loop-<beats>` when it's a whole number of beats), embedded in the song like a dropped file; undo puts the old sample back.
- To vocode a recording: record a vocal into a Sampler or Loop Player, then pick that track as the playground Vocoder track's modulator.

## Code map

| Piece | Where |
|---|---|
| Page drop overlay, page drop, paste routing | `_wireAudioFileDrop`, `_importMediaFiles`, `_importDroppedAudioFiles`, `_importDroppedVideoFiles` in [src/app/playground.js](../../src/app/playground.js) |
| Panel drop for every sample instrument | `wirePanelFileDrop` / `dragCarries` in [ui/file-drop.js](../../src/web-audio/ui/file-drop.js); each Controls' `loadDroppedFile(file)` (Sampler, Loop Player, Break Slicer `_wirePanelDrop`, Video Slicer override) |
| Video Slicer LOAD, clip load, decode progress | `_buildLoadButton`, `loadDroppedClip`, `_reportDecodeProgress` in [instruments/video-slicer.js](../../src/web-audio/instruments/video-slicer.js); `progress` on [ui/video-surface.js](../../src/web-audio/ui/video-surface.js) |
| Embedding a file in the picker | `SampleFolderPicker.loadEmbedded` ([ui/sample-folder-picker.js](../../src/web-audio/ui/sample-folder-picker.js)) → `loadEmbeddedSample` |
| Save a dropped file to the dev library | [ui/library-save.js](../../src/web-audio/ui/library-save.js) (`installLibrarySave`: TO LIBRARY on every sample instrument), [global/media-library.js](../../src/web-audio/global/media-library.js), [vite-plugins/wam-media-store.js](../../vite-plugins/wam-media-store.js); `rekeySample` in [global/sample-folders.js](../../src/web-audio/global/sample-folders.js) |
| Convert / shrink before loading | [global/video-convert.js](../../src/web-audio/global/video-convert.js) (`probeClip`, `conversionAdvice`, `convertClip`); `_askConvert` / `_convertDropped` in [instruments/video-slicer.js](../../src/web-audio/instruments/video-slicer.js); `choicePopover` in [ui/confirm-popover.js](../../src/web-audio/ui/confirm-popover.js) |
| Media editor | [global/media-edit.js](../../src/web-audio/global/media-edit.js) (headless: `renderEdits`, `encodeWav`, `editedName`); [ui/media-editor.js](../../src/web-audio/ui/media-editor.js) (`<wam-media-editor>`, `installSampleEdit`: EDIT, `getEditableSample`, `applyEditedSample`); `openMediaEditor` in [src/app/playground.js](../../src/app/playground.js); Media mode in [src/app/preset-lab.js](../../src/app/preset-lab.js) |
| Mic recording | [global/mic-recorder.js](../../src/web-audio/global/mic-recorder.js) (headless: `openMic`, `MicRecorder`, `nextBarTime`, `captureLatency`), [global/mic-capture.worklet.js](../../src/web-audio/global/mic-capture.worklet.js); [ui/mic-recorder.js](../../src/web-audio/ui/mic-recorder.js) (`<wam-mic-recorder>`); takes: `editTake` in [ui/media-editor.js](../../src/web-audio/ui/media-editor.js) |
| Library scan | [vite-plugins/wam-sample-library.js](../../vite-plugins/wam-sample-library.js) |
| Embedding library files in repo songs | [vite-plugins/wam-song-samples.js](../../vite-plugins/wam-song-samples.js) |
| Media references in browser storage | [global/storage/media-store.js](../../src/web-audio/global/storage/media-store.js) |

Manual test checklist: [testing/media-loading-walkthrough.md](../testing/media-loading-walkthrough.md).

## Planned

[exec-plans/active/media-tools.md](../exec-plans/active/media-tools.md) (*Open questions*): time-stretch for Fit to, re-editable edit lists, video trimming, a Preset Lab → playground hand-off, the live mic as a Vocoder modulator.
