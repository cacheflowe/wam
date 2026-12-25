# Reliability, Security & Deployment

## Known failure modes

### 1. AudioContext suspended (most common)
**Symptom:** no audio; `ctx.state === "suspended"`.
**Cause:** browsers require a user gesture before audio output.
**Fix:** call `await ctx.resume()` inside a click/tap handler (Play does this).

### 2. AudioWorklet module load failure
**Symptom:** pitch-shift, time-stretch or the compressor is silent; a DOMException on `addModule()`.
**Cause:** an unresolvable URL, or missing COOP/COEP headers.
**Fix:** load with `new URL("./x.worklet.js", import.meta.url).href`, and keep the headers (see below).

### 3. Sample load failure
**Symptom:** a loop player or sampler is silent.
**Cause:** a missing file or a suspended context. The playground globs local `/_assets/samples/...` (git-ignored) when present, and otherwise falls back to the files in `public/audio/samples/{breaks,perc-loops,kicks,snares,hits,vocals}` (`samplesConfig` in `src/app/playground.js`).
**Surfacing:** a failed file load in the looper dispatches a bubbling `controls-error` event.

### 3b. Video clip won't load (Video Slicer)
**Symptom:** the picture says "This browser can't decode this video (…)", "Clip too big", or "No video track".
**Cause:** the browser has no WebCodecs decoder for the clip's codec (HEVC phone clips are the usual case; WebCodecs itself is missing in older Safari), or the clip is over the hard limit (30 s / 48 MB). Decoded frames cost ~6.6 MB per clip second at 320 px, so the limits are about memory, not file size alone.
**Fix:** drop the clip again and choose **Convert** in the question that appears (it makes an H.264 / AAC MP4 this browser can play, and can trim; [references/loading-media.md](references/loading-media.md)), or re-encode it elsewhere, keeping clips under ~20 s. Converting needs a WebCodecs encoder: checked in desktop Chrome; Firefox / Safari not yet. Dropped clips are embedded in the song; the autosave keeps them in IndexedDB (see *Browser storage* below), so size is limited only by the browser's quota. Browsers checked so far: Chrome desktop only ([video-slicer.md](exec-plans/active/video-slicer.md)).

### 4. Visual step indicator lags under load
The sequencer's `setInterval` lookahead has a few ms of jitter, and UI updates are timed against `ctx.currentTime`. Audio is unaffected, since everything is scheduled on the audio timeline; only the indicator can drift. This is acceptable at normal tempos.

### 5. Old saved state after a param is renamed or removed
`fromJSON()` restores known keys and falls back to defaults for missing ones. If a param is renamed, old songs and autosaves silently lose that value, so add a migration in the Controls' `_restoreParam` / `_restoreExtra` or keep the old key working.

### 6. MIDI hardware input wedges after sysex output (Windows)
**Symptom:** a controller's input goes dead (knobs and buttons stop registering) while LED/sysex output still works. It survives page reloads; only unplugging and replugging the device fixes it.
**Causes** (both seen on the Launch Control XL):
1. Sending a separate sysex per incoming MIDI event (e.g. echoing an LED on every CC tick during a knob sweep). Bursts of tiny `F0…F7` messages stall the device's input callback, a long-standing Chromium/Windows behavior.
2. Two `MIDIAccess` objects contending for the same ports.

The stall lives in the OS/driver layer, so a reload can't clear it.

**Fix:**
- Send LED changes through [`midi/midi-output.js`](../src/web-audio/midi/midi-output.js), which queues them, dedupes them, and flushes at most once per frame as one multi-pair sysex.
- Use exactly one `MIDIAccess` per page: reuse `<wam-midi-input-picker>`'s `.midiAccess` (set its `sysex` attribute) instead of requesting your own.

Details: [references/launch-control-xl.md](references/launch-control-xl.md).
**Recovery:** replug the device or restart the browser.

## Health monitor (diagnosing dropouts, glitches, dead audio)
The playground has a **● Health** launcher among the top-bar toolbar buttons; its dot is green, yellow or red, and its tooltip holds the one-line stats (`<wam-perf-monitor compact>`, [ui/perf-monitor.js](../src/web-audio/ui/perf-monitor.js)), driven by the headless `perfMonitor` ([global/perf-monitor.js](../src/web-audio/global/perf-monitor.js)), which samples once a second. Click it to open the full panel above the instruments: stats, sparklines over about 2 minutes, and an incident log. **Copy report** puts a JSON bundle on the clipboard for issues or agent chats. A **Voices by track** section splits source creation (per second, live, peak live) by track, so a slow audio thread on a phone can be traced to the instrument creating the most nodes. Playback wraps each track's step in `perfMonitor.withOwner(trackTitle, fn)` (controls `step()`, `SongPlayer._advance`, the Sample Looper); sources created outside a step (previews, timers) count as `other`. The report JSON carries it as `latest.audio.sourcesByOwner`.

| Symptom | Stat to check |
|---|---|
| Glitch / dropped notes | Scheduler **late steps** > 0, low **headroom**, large **timer gap** (main thread stalled), **long frames** with the worst script |
| Crackle that comes and goes with how busy the song is | **Audio engine** load near 100%, **Underruns** (Chrome only) |
| Audio slowly degrades ("tired") | **Live voices** climbing and never falling (sources started without `stop()`), heap / DOM growth, **clock rate** off 100% |
| Crackle on every track, lasting until refresh | **Output route** and **Sample rate**; try **Reset audio** (see *Background playback & lock screen*) |
| Audio dead, context running | **NaN/Infinity on master bus** (a filter blew up), or **silent while playing** |
| Audio dead, context not running | `AudioContext` state change in the incident log; **media device list changed** |
| Fine after a Chrome restart, bad after hours | **Tabs**: other wam tabs running audio (all tabs share Chrome's audio output); more than 1 AudioContext in this page. For non-wam tabs, check `chrome://media-internals` → Audio and Chrome's Task Manager (Shift+Esc) |
| MIDI wedge / crash | **Worst burst** per 50 ms, sysex per second, **send errors**, port connect/disconnect |

How it measures: it wraps the playground context's `createOscillator` / `createBufferSource` / `createConstantSource` to count started vs. ended sources. It wraps `MIDIOutput.prototype.send` once to count output from every module. It adds input listeners only to ports that another module already opened (adding a listener opens a port). `installPageAudioTracker()` (called first thing in `src/site/app.js`) wraps the global `AudioContext` constructor to count this page's contexts and announces them to other wam tabs over a `BroadcastChannel`. It reads `WebAudioSequencer.stats`, which the monitor resets each sample. Underrun counts come from `AudioContext.playbackStats` and show "n/a" where the browser doesn't expose it. The clock-rate check is a heuristic.

**Audio engine load** ([global/render-load.js](../src/web-audio/global/render-load.js)) is the meter at the top of the panel. 100% is the ceiling: computing the sound takes as long as playing it, and the output crackles. It warns at 70% and alarms at 90% (`LOAD_WARN` / `LOAD_BAD`). No browser gives pages this number (`renderCapacity` never shipped), so a silent worklet times it: blocks for one device buffer render back to back, so the gaps between them are compute time. It tracked DevTools → WebAudio's render capacity within about 6 points from 0 to 100% in desktop Chrome. It says "not measured" where the device renders one block at a time or the timings don't fit a known buffer size. A track muted for a few seconds (or silenced by another track's Solo) hardly counts: see "Resting channels" in [BACKEND.md](BACKEND.md). The probe costs about 4 points of load itself, so it runs all the time only while the panel is open, else 1 second in every 10. Tests: [tests/render-load.test.js](../tests/render-load.test.js).

**Load by track** ([global/track-cost.js](../src/web-audio/global/track-cost.js)): press **Measure** in the panel to see which tracks are expensive. Each track is rendered alone, silently, in an `OfflineAudioContext` (its sound, FX and busiest pattern, through `SongPlayer`) and timed; a second render without the FX chain splits it into instrument and effects. While the panel is open, every track header shows the same number in a small bar (amber: at least 1.75× the average track).
- Numbers are **shares of the song's audio work**, measured on this device. They don't add up to the Audio engine meter, which reads higher and wanders from run to run.
- Mute doesn't matter here: a muted track shows what it costs when you unmute it.
- After the first Measure, edited tracks are measured again once edits pause for 2.5 s. On touch devices that doesn't happen during playback; use the button.
- The Vocoder can't be measured. A sampler with no sample loaded shows "–".
- **Copy report** includes the results (`trackLoads`). Tests: [tests/track-cost.test.js](../tests/track-cost.test.js).

## Resilience patterns
- **Idempotent CSS injection:** each component injects its CSS once per page, behind a static flag.
- **Forward-compatible state:** `fromJSON()` defaults missing keys, and playground restore runs per instrument in its own try/catch, so one bad instrument doesn't abort the load.
- **Visible save failures:** autosave errors log and show a "⚠ Not saving" badge (see [FRONTEND.md](FRONTEND.md)).
- **Safe restart:** `WebAudioSequencer.start()` stops first if already running.
- **Master safety limiter:** `MasterLimiter` sits at the end of the transport chain (togglable).

## Security & deployment

wam is a client-side app with no accounts and no backend of its own. The real surfaces:

- **Cross-origin isolation (required).** `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` are set in `vite.config.js` (dev) and [`public/_headers`](../public/_headers) (production, Cloudflare Pages-style). Without them, worklets fail. A consequence: any cross-origin asset (e.g. samples on a CDN) needs CORS and CORP headers, and must be fetched with `mode: "cors"`.
- **Sync WebSocket (optional).** `src/site/sync-manager.js` connects to an Oversite server with a user-entered URL, channel, role and optional `authKey`. These settings persist in `localStorage` and can come from `?sync=` URL params. On an https page, a non-local `ws://` URL is blocked by the browser, so use `wss://` (the settings panel warns about this). The default URL comes from the page origin (`src/site/sync-url.js`): `wss://<page host>/ws`, which the dev/preview server proxies to the Oversite relay on `localhost:3003`, so it works whether the page is opened as `localhost`, a LAN IP, or an mDNS name like `cachefloweasus.local` (`allowedHosts: [".local"]` in `vite.config.js`). A saved `ws://localhost:3003/ws` is replaced with that default when the page is opened from another host. Treat the auth key as a shared secret, not real authentication.
- **Preset-store endpoint is dev-only.** [`vite-plugins/wam-preset-store.js`](../vite-plugins/wam-preset-store.js) exposes `POST` / `DELETE /__wam/presets/...`, which writes into `src/web-audio/presets/`. It is registered only under `vite dev` (`apply: "serve"`); production builds have no endpoint.
- **Untrusted state.** Share links (`#…&z=` / `&s=`) and localStorage hold song JSON that anyone can craft. `fromJSON()` writes values to instrument properties and never evaluates them. Render any user-entered text (preset, song or player names) with `textContent`, never `innerHTML`.
- **Dependencies.** The engine has none at runtime; `p5` (visualizer) and `oversite` (sync) are the runtime packages. Run `npm audit` after `npm run update-libs`.

### Static sample packaging (`file` / `fileData`)

All sample-based instruments (`sample-player.js`, `sample-looper.js`, and `sample-slicer.js`) share one production packaging contract so songs using local sample packs play on static builds with no loose audio files exposed:

1. **Instrument serialization (`_extendJSON` / `_restoreExtra`)**: Controls save `state.file` (URL or sample key) and, when available, `state.fileData` (inline base64 `data:` URI from `getSampleDataUri()`). On load, `_restoreExtra()` reads `state.fileData` and calls `setSampleDataUri()` / `registerExternalSample()` so Web Audio decodes straight from the embedded data URI instead of fetching over HTTP.
2. **Automatic base64 embedding (`vite-plugins/wam-song-samples.js`)**: `embedLocalSongSamples()` scans `song.instruments[*].state.file` generically for any local path (`/__wam/samples/...`, `samples2/...`, or `_assets/...`) and writes the base64 `data:` URI into `state.fileData`. This runs automatically when saving a song in dev ([`vite-plugins/wam-song-store.js`](../vite-plugins/wam-song-store.js)), manually via `npm run embed-song-samples`, and as a build fallback during `vite build`. Public files under `public/audio/samples/...` remain ordinary static URLs.
   Embedded 16 / 24-bit WAVs are stored as **FLAC** ([`vite-plugins/flac-samples.js`](../vite-plugins/flac-samples.js)) when a song is saved to the repo and by `npm run embed-song-samples`: about 60% smaller, with the same samples and length (each one is decoded and compared before it replaces the WAV), so loops still line up. It needs `ffmpeg` on the PATH; without it the WAV is kept. The `file` name keeps its `.wav`, since it names the library file. Samples embedded only during `vite build` stay WAV.
3. **Dropped files saved to the library (dev):** **TO LIBRARY** on a sample instrument posts its embedded file to [`vite-plugins/wam-media-store.js`](../vite-plugins/wam-media-store.js), which writes video into `_assets/video/` and audio into `_assets/samples/dropped/` (same bytes → reused; a different file with that name → `-2`, …). The track then saves `{ folder, file: "_assets/…/<name>" }` with no `fileData`; rule 2 embeds it again when the song is saved to the repo or built. A share link or download made on the dev server in between references the library file, like any library sample.
4. **Scope note**: Playground/Controls `fromJSON()` handles `state.file` / `state.fileData`; headless `SongPlayer` ([`src/web-audio/global/song-player.js`](../src/web-audio/global/song-player.js)) does not currently load sample files.

### Browser storage (embedded media in IndexedDB)

Plan: [exec-plans/completed/indexeddb-storage.md](exec-plans/completed/indexeddb-storage.md). Steps 1–5 built: the autosave, embedded media, user presets and saved songs all live in the `wam` IndexedDB.

- **The live song keeps its `data:` URLs.** Share links, downloaded song files and repo saves are built from the live state, so they always carry media inline and never contain a reference.
- **Only the autosave swaps media for references.** `PlaygroundAutosave` runs each save through `mediaStore.externalize()` ([`global/storage/media-store.js`](../src/web-audio/global/storage/media-store.js)): a base64 `data:` URL of 16 K characters or more becomes `wam-media:<sha-256>`, and its bytes go once into the `media` store of the `wam` IndexedDB ([`wam-db.js`](../src/web-audio/global/storage/wam-db.js)). New media is stored first and the save waits for it, except when the page is hiding or closing (`flush()`), which writes it inline rather than lose the save. If storing fails (quota, private mode), that media just stays inline.
- **Loading:** `_applyState()` in the playground inlines references back (`mediaStore.inline()`); one that is gone becomes `null` (the instrument falls back to its library file, if any) and a toast says how many were missing.
- **Clean-up:** after a startup restore, `afterStartup()` deletes media that no autosave, backup or legacy save references, sparing anything stored in the last 10 minutes (another tab may be about to save a reference). After each save, `mediaStore.ensure()` checks that every reference it wrote still exists and stores it again from the live copy if another tab swept it.
- **Autosave in IndexedDB, with a close-time copy:** saves go to the `autosave` store in the background. `flush()` at `pagehide` / hidden also writes a synchronous localStorage copy; the next `ready()` merges it (newest `savedAt` wins), moves any media it holds inline out of line, and removes it. If an IndexedDB write fails, the save is reported ("⚠ Not saving") and written to localStorage instead. If IndexedDB won't open at all, the autosave stays in localStorage.
- **User presets:** `userPresets` ([`global/storage/user-presets.js`](../src/web-audio/global/storage/user-presets.js)) keeps every class's presets in memory (sync `get` / `set` for the panel and curator) and writes the `presets` store in the background. On first use it merges and removes the old `wam-user-presets-<Class>` localStorage keys. Other tabs hear changes over `BroadcastChannel("wam-storage")` and re-list. A failed write falls back to the localStorage key, which the next load folds back in.
- **Saved songs:** the Songs panel's "Saved in this browser" list uses `songLibrary` ([`global/storage/song-library.js`](../src/web-audio/global/storage/song-library.js)), the `songs` store, with media by reference like the autosave. On first use it copies songs from the old `WamArrangementLibrary` database (media moved out of line; a song already copied isn't overwritten by an older copy) and deletes that database. The first save asks the browser to keep wam's storage (`navigator.storage.persist()`). The startup media sweep also keeps everything saved songs reference (`otherMediaRefs`); if they can't be read, nothing is swept.
- **Storage readout:** the Songs panel shows how much the site stores (`describeStorage()` in `storage-info.js`), with "(kept)" once the browser agreed to keep it. Persistent storage is asked on the first song save, or when media is dropped (only with fresh user activation, so startup never prompts).
- **Eviction:** browser storage can be cleared by the user or under disk pressure; a downloaded song file is the real backup.

## PWA / service worker

Offline support is **disabled**. `public/sw.js` is a kill-switch worker. On activate it deletes every Cache Storage entry, unregisters itself, and reloads the pages it controls.

The old cache-first worker served the HTML shell from cache forever, so returning visitors got stuck on stale builds. `src/site/app.js` still registers `/sw.js` on purpose, so already-affected browsers pick up the kill switch quickly. `public/manifest.json` (install / home-screen metadata) is unaffected.

To reinstate offline support, restore the caching worker from git history, but use network-first (or stale-while-revalidate) for `/` and `/index.html`, keep cache-first only for Vite's content-hashed assets, and bump `CACHE_NAME`.

## Background playback & lock screen (iOS)

[`src/web-audio/global/media-session.js`](../src/web-audio/global/media-session.js) `MediaSessionBridge` sits between the playground's master out and the speakers (`transport.connect(media.input)` in `playground.js` `_initAudio`).

- **Now Playing:** Media Session metadata shows the song name, the artist "WAM" and `/images/icon.png` as artwork. Lock-screen and hardware **play**, **pause/stop**, **next** and **previous** buttons work. Next and previous step through the bundled songs in the Songs panel's current order (`<wam-arrangement-library>.stepSampleSong(±1)`). While the transport is playing, the switch is queued to the next bar.
- **iOS output route:** iOS gives a page a media session and keeps its audio running in the background only when an HTMLMediaElement is playing. Plain Web Audio gets neither. So on iPhone/iPad the master goes `ctx → MediaStreamDestination → hidden <audio>`.
  - Until the first Play (a user gesture), output stays direct, so jamming still sounds.
  - The element is never paused after that, because pausing it would silence live jamming while stopped. `playbackState` reports playing or paused instead.
  - Other platforms stay direct.
  - To force a route for testing, add `?mediaRoute=element` or `?mediaRoute=direct` to the URL.
- **`navigator.audioSession.type = "playback"`** is set where the browser supports it (newer Safari). It plays through the silent switch.
- **Clock while hidden:** browsers slow timers on hidden pages. While `document.visibilityState === "hidden"`, the sequencer ([`sequencer.js`](../src/web-audio/global/sequencer.js)) schedules 1.5 s ahead instead of 0.1 s. Trade-off: knob changes and Stop take up to 1.5 s to be heard while the page is hidden.
- **Resetting a bad output without a reload:** `resetOutput()` builds a new stream and `<audio>`, then suspends and resumes the context. **● Health → Reset audio** runs it. On the element route the stream and `<audio>` are also rebuilt automatically after waking from screen sleep, an interruption (call, Siri) or an audio device change. If iOS blocks the new element without a gesture, output goes direct and the next tap restores the element.
- **Turning it off:** **Setup → Background** (shown on iPhone / iPad only, on by default, saved per device in `wam_background_audio`). Off means sound always goes direct and is expected to stop when the phone locks [UNVERIFIED on a device]. It applies immediately. On wake the context is resumed. This does not change the context's sample rate, which is fixed when the page creates it.
- **Phone crackle that lasts until refresh (open, 2026-12-22):** cause [UNVERIFIED]. Seen starting the moment the screen went to sleep, with audio continuing in the background. Suspects: this element route, a sample-rate change after the page loaded, or plain overload (muted tracks still render). To tell them apart: press **Reset audio** while it crackles, **Copy report** (it includes the output route and sample rate), and compare a session with `?mediaRoute=direct`.
- **Status:** tested in desktop Chrome with `?mediaRoute=element`. Behavior on an actual iPhone (locked screen, background, Control Center) is [UNVERIFIED]. If timers stall completely in the background, the next step is driving the sequencer tick from a Web Worker.

## Browser support
Needs Web Audio with AudioWorklet, Custom Elements, and ES2022 class features (private fields). Hardware features also need Web MIDI with sysex. The Video Slicer also needs WebCodecs (`VideoDecoder` / `AudioDecoder`); without it the instrument loads but can't decode clips. Tested versions: [UNVERIFIED] (the old doc claimed Chrome 120+, Firefox 120+, Safari 17+).
