# Manual Testing — Loading Audio & Video

Checks for the file loading paths in [references/loading-media.md](../references/loading-media.md). The automated tests cover the panel drop on every sample instrument, the Video Slicer's LOAD button, decode progress, and the playground's overlay and paste routing with fake events; a headless Chrome run covered the same with synthetic events and a real 11.9 MB clip. What follows needs real hands, real files and real browsers.

**Setup:** `npm run dev`, open `https://localhost:8005/#playground-app`. Have ready: a short MP4 (H.264/AAC, under 20 s), a WebM, a MOV from a phone, a WAV, an MP3, and a non-media file (a .txt).

## Desktop (Chrome first, then Firefox and Safari)

1. **Video on the Video Slicer panel.** Add a Video Slicer. Drag the MP4 from the file manager over the header, the knobs, the picture and the waveform: the panel shows a dashed outline, the page overlay does not. Drop on each spot in turn: the clip loads every time and the picture follows playback.
2. **Audio over the Video Slicer.** Drag the WAV over the same panel: the page overlay shows. Drop it: a new Sampler is added; the Video Slicer keeps its clip.
3. **Audio panels.** Drag the WAV over a Sampler, a Loop Player and a Break Slicer (header, knobs, sequencer): each panel shows a dashed outline, the overlay hides; drop loads it into that track. Drag the MP4 over them: the overlay shows; drop adds a Video Slicer.
4. **Page drop.** Drop the MP4 on empty page space: a new Video Slicer named after the file. Drop the WAV and MP3 together: two Samplers. Drop the .txt: a toast explains what's accepted, nothing is added.
5. **LOAD.** Click LOAD on a Video Slicer, pick the WebM: it loads. Pick the MOV: it loads, or shows a clear codec error (note which).
6. **Paste.** Copy the MP4 in the file manager (Ctrl+C on the file). Click a Video Slicer so it's the focused track, press Ctrl+V: the clip loads into it, no new track. Focus a synth track and paste again: a new Video Slicer. Copy the WAV, focus a Sampler / Loop Player / Break Slicer and paste: it loads there; with a synth focused: a new Sampler. Paste text into the song name field: no track is added.
7. **Progress.** Drop a long clip (15–30 s): "Decoding clip… N%" and a bar along the bottom of the picture count up, then disappear.
8. **Limits.** Drop a clip over 20 s or 8 MB: it loads with a warning. Over 30 s or 48 MB: refused, with a message over the picture; the previous clip stays.
9. **Saving.** After loading a dropped clip: reload the page, the clip comes back. Save the song to the Songs panel, load another song, load it back: the clip is there. Download the song JSON and open it in another browser: the clip is there.
10. **TO LIBRARY (dev server).** Drop a clip on a Video Slicer, add a cue, click TO LIBRARY: a toast names `_assets/video/<name>`, the file is there, the Clip dropdown shows it in the Video folder, the cue is kept, the button hides. Reload: the clip comes back from the library. Do it again with the same file: "Already in the library". A different file with the same name: saved as `<name>-2`. Save the song to the repo: its JSON has the clip as `fileData` again.
11. **Share link.** Share a song with a small dropped clip (under ~1 MB) and open the link in a new window. Then try one with a big clip and note whether the link copies and opens at all (the whole song, media included, is in the URL; a long clip may be too long for a URL).
12. **Undo.** After a page drop adds a track, undo removes it (check the toast / undo bus); after a paste into an existing Video Slicer, note whether undo restores the previous clip (it may not; see the improvements list).

## Phone / tablet

13. **LOAD on iOS Safari and Android Chrome:** the picker offers the camera roll / files; a phone-recorded clip loads (HEVC MOV may fail on some devices; note which).
14. Paste and drop aren't expected to work on phones; LOAD is the path.

## Report back

For each step: browser + OS, pass / fail, and anything odd (wrong track named, overlay stuck on screen, clip loads in the wrong track, error text unclear).
