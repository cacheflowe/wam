# Roadmap

Owner: Justin Gitlin
Last reviewed: 2026-12-21

## Vision

A library of browser instruments that are:
1. Individually importable into any web app
2. Fully functional headless (no Controls UI), driven by one clock
3. Documented well enough that agents and contributors can add instruments by following existing patterns

The playground (`#playground-app`) is the primary product and test bed. Active, scoped work lives in [active/](active/), finished plans and shipped items live in [completed/](completed/) (see [completed/roadmap-completed.md](completed/roadmap-completed.md)), and known shortcuts are listed in [tech-debt-tracker.md](tech-debt-tracker.md).

## In Progress & Built (Pending Testing)

| Goal | Priority | Status & Remaining |
|---|---|---|
| **Scenes & Arrangement (pattern blocks for performing & song writing)** | High | *Steps 1–3 built (2026-12-10/11), pending testing* — `▤ Scenes` launcher: Capture the current state as a scene, launch on a 4-bar grid (1/2/4/8, Shift = next bar), cells = chain / silent / hold + sound snapshot that resets live tweaks at the next scene; mute = out at Capture, playing cells unmute at launch. Next: Launchpad / LCXL verification, song mode, record-a-performance ([active/scenes-and-arrangement.md](active/scenes-and-arrangement.md)) |
| **Track LFOs: any number per track, each on any parameter** | Medium | *Phase 1 + live instrument params built (2026-12-20/21), pending testing* — MOD band per track with LFO cards on channel Vol / Pan, live instrument params (filters / Acid / Mono / Poly cutoff), and the 14 smooth FX params, scheduled from song position, with knob/slider indicators, offset, eye button & RETRIG on note. Replaced Acid's built-in filter LFO (2026-12-23); the other synths' built-in LFOs are next to review ([active/track-lfos.md](active/track-lfos.md)). Phase 2: trigger-time params read at note start, scene vs pattern ownership *(notes below under Track LFO Notes)* |
| **Sample recorder & wave editor** | Medium | *Editor + mic recording built (2026-12-19/20), pending testing* — `<wam-media-editor>` (trim, fades, gain / normalize, reverse, fit to N beats by crop / pad, undoable APPLY) opens from EDIT on Sampler, Break Slicer and Loop Player, playground drawer, and Preset Lab Media tabs ([active/media-tools.md](active/media-tools.md) steps 5–7); `<wam-mic-recorder>` (Free or 1–8 bars in time with song, count-in, click, Voice / Raw, latency compensation) opens from REC → take opens in editor with beat grid, SNAP & WITH SONG preview (step 8). Remaining: time-stretch, live mic into Vocoder, re-editable edit lists, video trimming, cross-tab paste *(notes below under Sample Recorder & Wave Editor Notes)* |
| **Video Slicer (beat slicer with a picture)** | Medium | *First version + own-length cues built (2026-12-19), pending cross-browser & sync check* — separate `video-slicer` instrument (subclass of Break Slicer) with equal slices or custom cue points; clips decoded once with WebCodecs via Mediabunny (lazy-loaded) into a frame store, drawn by a movable `<wam-video-surface>` canvas timed to the audio; clips from `_assets/video/` or dropped in (embedded, big clips survive reloads via IndexedDB). Open: Firefox / Safari / iOS, by-ear sync check, picture-in-picture ([active/video-slicer.md](active/video-slicer.md)) |
| **Revisit the vocoder (vocals from samples)** | Medium | *Fixes landed (2026-12-21), pending listening test* — checked end to end (mic take on Loop Player → Vocoder track, Pad carrier, sources muted). Fixed: output ~37 dB under the carrier (linear envelope + makeup, now level at defaults); song load threw when a routed Vocoder was cleared; Modulator / Carrier came back empty after switching songs (now remapped with other cross-track links). Open: latency and carrier routing, better carriers, formant shift / whisper / freeze / vintage pitch shift |
| **Instrument scope (per-instrument visualization)** | Medium | *First slice built (2026-12-19), pending testing* — `<wam-instrument-scope>` band in the expanded panel: pitch-locked scope, spectrum + filter-response curve, envelope with note playhead; shapes from param roles with per-instrument overrides, now enabled across non-drum / non-vocoder instruments ([active/instrument-scope.md](active/instrument-scope.md)) |
| **Auto-arrange (randomized song from the current loops)** | Medium | *Built (2026-12-17), pending testing* — `Auto` toggle that brings every instrument in/out each phrase by role weights (drums mostly stay), with dwell / flip-limit guard rails, energy curve and seeded rerolls; screen-only, no pins; separate from Scenes, reuses `PatternTrack.silent` ([active/auto-arrange.md](active/auto-arrange.md)) |
| **16 / 32 / 64-step patterns** | — | *Built (2026-12-08), pending testing* — one length per track (Length select, undoable; growing repeats bars), bar-paged step grid with Follow, page-aware LCXL / Launchpad / Launchkey, length-aware Randomize / Evolve, tracker rows per step (feeds into *Finish the sequencer-length conversation*) |
| **Shared sample folders; one Loop Player** | — | *Built (2026-12-09), pending testing* — Sampler, Break Slicer and Loop Player share one Folder + Sample picker ([sample-folder-picker.js](../../src/web-audio/ui/sample-folder-picker.js)) and lazy catalog ([sample-folders.js](../../src/web-audio/global/sample-folders.js)); three loop players unified into one `loop` type (old ids migrate); dev library merges samples2 + `_assets/samples`; bundled songs migrated to `{ folder, file }`. **TODO: test the Sampler more** (folder switching, melodic folders, ◀ ▶ / PICK, dropped files, old `sampler-*` songs) |
| **Song name survives edits; created / modified in song JSON** | — | *Built (2026-12-09), pending testing* — edits mark the song "(edited)" instead of clearing its name, so the Songs panel title / 💾 Overwrite keep targeting it; songs carry ISO `created` / `modified` (repo save keeps `created`, stamps `modified`; [wam-song-store.js](../../vite-plugins/wam-song-store.js) `stampSongDates`), and song-meta prefers them over git/mtime; all bundled songs backfilled |
| **UI normalization, component library & SVG icon system** | — | *Built (2026-12-18), pending testing* — `<wam-slider>` tiers + bipolar fill + discrete `values="..."`, numeric inputs → `<wam-slider>`, `.wam-check` toggle pills, 4px height grid (`20/24/28/32/44/60px`), button & tooltip unification, universal pointer/touch dropdown drag-scrub ([active/ui-normalization.md](active/ui-normalization.md)); `#ui-library` ([ui-library.js](../../src/app/ui-library.js)) workbench + inline Lucide SVGs ([icons.js](../../src/web-audio/ui/icons.js)) + `tests/icons.test.js` hygiene check |
| **Piano Roll UX & interaction improvements** | Medium | *Built (2026-12-21), pending testing* — direct horizontal note-length drawing & `.wam-pr-resize` tail resizing, expanded `C0–C8` octaves (`-Oct`/`+Oct`/`Reset`), `Chrom` mode with dimmed off-scale rows, undoable `-8va`/`+8va` transpose, extended-octave preservation across scale changes, crosshair row/column hover highlight, shared floating tooltips (`ui/float-tip.js`), piano-key glissando auditioning, and keyboard editing shortcuts ([piano-roll.js](../../src/web-audio/ui/piano-roll.js)) *(notes below under Piano Roll Improvements Notes)* |
| **Multi-touch UI control handling** | Medium | *Built (2026-12-21), pending touch-hardware check* — per-`pointerId` / per-touch tracking and pointer capture across `drag-control.js` (`startRelativeDrag`, `startTrackDrag`, multi-touch select scrub), `PressGuard`, `<wam-mixer>` concurrent faders/pan, `<wam-launchkey-map>` pads, `<wam-step-matrix>` mute holds, `waveform-trim.js`, and `<wam-piano-roll>`; expanded `#ui-library` multi-touch test pad with a second slider and select *(notes below under Multi-Touch UI Controls Notes)* |
| **Synced device / tablet focused controller UI** | Medium | *Built (2026-12-21), pending tablet check* — full-viewport focus overlay in the playground with Play/Stop, BPM, controller switcher tabs (`LCXL` / `Launchpad` / `Launchkey`), `Esc` close, `?controller=` URL param, expand buttons in each controller toolbar, and `@container wam-midi` responsive scaling across `<wam-hardware-map>`, `<wam-sequencer-overview>`, and `<wam-launchkey-map>` |

## Upcoming Backlog

| Goal | Priority | Notes |
|---|---|---|
| **Audiovisual piece: render to video + real-time web runtime (assignment)** | High | *Raised (2026-12-20)* — an audiovisual piece written in wam, with visuals made for the song, delivered **two ways**: a high-res rendered video, and a real-time version that runs in a browser. ~3–4 min (maybe a loop, same order on video), bespoke visuals, 4K plus other output formats, real-time may vary, no live input (decided 2026-12-20). Gaps: a finished / looping song (Scenes Song mode), visuals driven by song time + events (live or recorded), and an offline frame-by-frame renderer *(notes below under Audiovisual Piece Notes)* |
| **Live-performance hardening (play a show without a refresh)** | High | *Raised (2026-12-22)* — wam should run a full set in front of a crowd: no artifacts that build up, and a way to recover without reloading. First fixes landed *(notes below)* |
| **Finish the sequencer-length conversation (discuss)** | High | Pick up after testing 32/64-step patterns. Open points: Follow default (currently off, so the grid doesn't jump while editing during playback); whether Randomize / Evolve should vary later bars instead of repeating the first; whether density / rotation / trig conditions should count bars rather than whole passes on long patterns (today "every 2" on a 64-step pattern = every 8 bars); per-step `length` is still capped at 16; mobile UX (bar tabs, a scrollable pattern-tab strip, long-press in place of Shift-click shortcuts); LCXL Perform's pattern-launch buttons are still A–D only |
| **Tracker Mode — Step 3 (variable pattern lengths, song order matrix & envelopes)** | High | Phase 1 editing & MIDI recording complete (`Rack / Tracker / Split`, block select, copy/paste, transpose, undo/redo, `Events.MIDI_NOTE`); Tracker UI is currently parked in the grouped view bar. Next up: variable pattern lengths, p-locks & song matrix ([active/tracker-mode.md](active/tracker-mode.md)). **Decided (2026-12-08):** pattern length is 16/32/64 **per instrument**, not mixed within a chain |
| **Revisit sequence randomizing & evolving (discuss)** | Medium | Shift (`←`/`→`) & Notes-only Randomize (`♪`) shipped; *built 2026-12-23, pending testing*: Style / Hits / Notes / Lengths / Extras menus, rhythm-only and extras-only re-rolls, more rhythms and note schemes, no ratchets in anything random. Still open: hold a dedicated conversation later on how pattern randomize & evolve should work together |
| **MIDI hardware surface pruning / revisit (discuss)** | Medium | Review Launch Control XL / Launchpad / Launchkey mappings to trim unused features (such as LCXL pattern-launch buttons) and improve single-controller fallback coverage *(notes below under MIDI Hardware Standalone & Pruning Notes)* |
| **MIDI clock sync** | Medium | Follow incoming 24 ppq clock (note input & step recording shipped via `launchkey-controller.js` + `Playback.playNote()`) |
| **Global send / return FX bus** | Medium | Shared global send FX buses (Delay, Reverb, plus optional parallel glue/drive, dub filter-delay, stereo chorus/shimmer, and sidechain-ducked wet returns) fed by per-instrument FX send-mix controls |
| **Sound design tools (discuss)** | Medium | *Raised (2026-12-27)*: how to make sounds more interesting, maybe with new and different effects in the rack, maybe with other tools. First up is granular: *steps 1 to 3 built (2026-12-27), pending listening*: LFOs on the grains, tempo sync, in-key scatter, presets that carry LFOs, granulating another track live, and a Preset Lab bench for Granular and the Vocoder. Next, if still wanted: a Grains effect ([active/granular-sound-design.md](active/granular-sound-design.md)); *(other ideas below under Sound Design Notes)* |
| **Auto-normalization / gain staging (remaining)** | Medium | Proportional All-Tracks level trim + bottom-docked `<wam-mixer>` shipped; remaining: offline RMS auto-trim after randomize |
| **Visualizer modes** | Medium | Corner position presets (LED panel capture); focused-knob full-view mode |
| **Visuals curation & polish** | Medium | Review every visual one-by-one (keep / remove / adjust); verify wide-format presentation (HUD grid columns + 3D camera framing landed 2026-12-08, needs per-visual check) |
| **A/V loop capture hardening** | Medium | More real-world testing, more visual arrangements for export, and performance/fidelity optimization of the app while capturing |
| **Revisit global / automated Evolve (`Conductor`)** | Low | Re-evaluate mental model, UI visibility, and how automatic `Energy` / `Drift` variations behave across multi-pattern chains |
| **Humanization (remaining: trigger delay & ghost notes)** | Low | Per-track `swing` (`0–75%`), `jitter` (`±0–20 ms`), and `velVar` (`±0–20%`) shipped in `PatternTrack`; remaining: fixed trigger offset & inactive-step ghost hits |
| **Resurrect manual MIDI/keyboard learn (opt-in Learn mode)** | Low | Passive click-and-hold / right-click learn (`_wireInputLearn` and Jam hold-to-learn) is currently disabled (`INPUT_LEARN_GESTURES_ENABLED = false` in [ui/input-learn.js](../../src/web-audio/ui/input-learn.js)) because LCXL auto-mapping covers normal use and hold-to-learn interfered with Shift fine-drag. When revisiting, gate behind an explicit UI **Learn** mode toggle instead of passive hold gestures, and keep modifier/lock keys (`Shift`, `Control`, `Alt`, `Meta`, `CapsLock`) permanently excluded via `IGNORED_KEYBOARD_KEYS` / `isUnlearnableBinding` |
| **Per-instrument animated graphics / doodads (remaining)** | Low | *Phase 1 Done (2026-12-06)* — SVG doodads ([instrument-doodads.js](../../src/visuals/hud/instrument-doodads.js)): Acid quacking duck (`cutoff` crouch stance + trigger beak/quack), piston, burst, cymbal, wave & radar; remaining: bespoke characters for more synth/drum instruments |
| **npm package publication** | Low | Named module exports per instrument |
| **Listen / view-only mode for shared songs (discuss)** | Future | Share a song without full edit access: a link or flag opens a **listen view** with transport, a read-only sequencer per instrument (steps / piano roll with playhead, no editing, no knobs or FX panels), and optionally a visualizer (HUD or 3D) instead of the full editor. Open questions: share-link flag vs separate route; whether mute/solo stays available to listeners; how "read-only" is enforced (it's a UI mode on a client-side app, not a permission system). Ties into the song-writing rethink above: once songs have structure, listen mode could play a **whole song** by stepping through a queue of sequencer patterns / scenes, with the current section shown |
| **Video-scoring editor app (idea)** | Future | A new app for writing custom scores to picture: load a video, lay instrument tracks on a timeline under it, and write notes in an open-ended piano roll (not bound to 16/32/64-step loops), with per-note parameter locks like the existing Piano Roll p-locks. *(notes below under Video-Scoring Editor Idea)* |
| **Multi-user jamming surface** | Future | Transport sync exists; see [../design-docs/sync-architecture.md](../design-docs/sync-architecture.md) for remaining phases |

### Audiovisual Piece Notes (2026-12-20)

**The assignment:** one audiovisual piece, written in wam, with visuals made for this song (not a generic visualizer). It's delivered as (1) a **rendered video** in high resolution and (2) a **real-time** version that runs in a browser. The real-time web delivery comes later; first, what it takes to *write* the song with its visuals and *render* it.

**What we have:**

- **Song structure:** Scenes & Arrangement ([active/scenes-and-arrangement.md](active/scenes-and-arrangement.md)). Scene rows over every track; **Song** mode plays them in order by each row's `bars`. Song mode was built 2026-12-10/11 and is not yet tested in a browser, per that plan. Auto-arrange builds a song from the current loops ([active/auto-arrange.md](active/auto-arrange.md)).
- **Events for visuals:** the performance stream ([references/performance-stream.md](../references/performance-stream.md)). It sends `trigger`, `transport.beat`, `instruments.list` and `param.change`, each timed to when the sound is heard. The BroadcastChannel bridge feeds the embedded visuals.
- **Visual apps:** the 3D stage (`#visuals-app`, WebGPU / R3F scenes in `src/visuals/`), the Data HUD (`#hud-visuals-app`), the p5 visualizer, the instrument scope, and the Video Slicer (video clips cut on the beat).
- **Capture:** the A/V loop exporter (`global/loop-exporter.js`). It records 2 / 4 / 8 bars **in real time**: sample-exact WAV through `pcm-capture.worklet.js`, video with `MediaRecorder` at 16:9, 1:1 or 9:16 (up to 1920×1080 / 1080×1920).
- **Encoding:** Mediabunny (already used for video decoding and converting) can encode and mux with WebCodecs.

**What's missing (to discuss and turn into a plan):**

1. **A finished, linear song.** Test and finish Song mode so a song has a fixed start, sections and end. The renderer and the runtime both play that. This overlaps Tracker Mode step 3 (song order, parameter envelopes): automation across the whole song (filter sweeps, builds, a fade-out) is part of "finished" ([active/tracker-mode.md](active/tracker-mode.md)).
2. **Repeatable playback (nice to have, see Decisions).** To re-render the same take, or keep a favorite one. Today, probability, ratchets, trig conditions, jitter, random chop and the Evolve / Conductor drift use `Math.random` in about 32 files under `src/web-audio`. They need a **seeded random source** per song (and per track), so a seed reproduces a performance. A "freeze" option could also bake chosen random results into the song.
3. **Song time and seeking.** The engine only plays forward from the start (the `WebAudioSequencer` look-ahead `setInterval`). Authoring visuals needs "jump to bar 33"; rendering needs to step at a fixed rate instead of with the wall clock. Both need the song state at any time *t*: which scene, which pattern step, and the param values from automation.
4. **An event timeline (the score).** Play the song once (or compute it without sound) into a list of timed events: triggers with note / velocity, scene changes, param changes, beats. It's the performance stream, recorded and saved with the song. In the render (and when seeking while authoring), visuals read this list; in real time they get the same events live.
5. **Visuals that are a function of song time.** A visual piece is `draw(t, events, songState)` with no wall-clock time and no frame-to-frame drift, plus **visual cues** tied to the song: per scene / section (look, palette, camera), or at given bars. These need an authoring view: song timeline + visual preview + scrub. To decide: which visual engine the piece uses (3D WebGPU stage, p5, HUD, Video Slicer clips, or a new piece-specific scene), and whether visual cues live in the scene rows or in their own track.
6. **A new render output (offline, high-res).** Instead of capturing in real time:
   - **Audio:** render the whole song offline (an `OfflineAudioContext`; `Clock` already takes one, but the sequencer's timer scheduling, AudioWorklets and lazy sample loading must work there). Or record the real-time playback to WAV once, as a fallback.
   - **Video:** render frames one at a time at a fixed fps and resolution (4K, 60 fps or whatever the brief asks) from the event timeline, encode with WebCodecs through Mediabunny, and mux with the audio. Slower than real time is fine; dropped frames aren't. This replaces `MediaRecorder` (which records whatever the screen manages in real time) for final renders.
   - Check: frame-perfect sync (frame *n* = time *n / fps*), color / quality settings, and output size limits in the browser. A Node / headless-Chrome render path could be a fallback.
7. **Later: the web runtime.** A small player bundle without the editor UI: the audio engine, the instruments the song uses, the song JSON with its media (samples, clips: embedded or as files), and the visual piece. It needs a start button (audio unlock), loading progress, a performance budget for phones and laptops, and maybe the rendered video as a fallback when a device can't keep up. It relates to the listen / view-only mode idea above and to the build's song embedding (`vite-plugins/wam-song-samples.js`).

**Decisions (2026-12-20):**

| Question | Answer | What it means |
|---|---|---|
| Length | About 3–4 minutes, **maybe a loop** | Song mode needs a clean end *and* a seamless wrap back to the top (the scenes list already has `⟲ Loop`). A looping piece also suits the web: it can run indefinitely. The rendered video would be one pass, or a pass that loops seamlessly. |
| Visuals | **New and bespoke** to this song and its timeline | Not a generic visualizer: a piece-specific visual module that knows the song's sections and tracks. It still reads the same inputs (song time, events, scene), so the plumbing is reusable for later pieces. |
| Real-time vs video | **The real-time version can vary** ("the magic of audio software") | The video doesn't have to match the web version. So in real time, visuals **react to the live events** as they happen; in the render, they read the event list recorded from that pass. Same visual code, two event sources. Seeded randomness drops from "required" to "nice to have" (a re-render that matches, a favorite take). |
| Live input | **None** | No mic / camera / MIDI in the runtime: simpler player, no permission prompts. |
| Resolution | **4K ideally**, but there may be **several output formats** | Render settings are per output, not fixed: a list of output presets (e.g. 4K 16:9 master, plus other sizes / aspect ratios later). The bespoke visuals must lay out for any aspect ratio and scale to 4K (resolution-independent drawing, no fixed pixel sizes). The current exporter's 1920×1080 cap and its 3 aspects don't cover this. |
| Loop order | **Same order for the video**; the real-time version **may vary** | The render plays the arranged order once (or seamlessly looped). The runtime can play that order or vary it (e.g. an auto-arrange-style option per loop pass) — a runtime setting, not a different song. |

**Still open:** frame rate and deadline.

### Live-Performance Hardening Notes (2026-12-22)

**Goal:** play a show in front of a crowd. Nothing degrades over a set, and anything that does go wrong recovers without a page refresh.

**Landed (pending testing):** removed tracks are freed (they used to pile up on every song switch); **● Health → Reset audio** rebuilds the output without a reload; the iOS output rebuilds itself after interruptions and device changes. See [RELIABILITY.md](../RELIABILITY.md) and [learnings/web-audio-dsp.md](../learnings/web-audio-dsp.md).

**Next, roughly in order:**

1. **Confirm the phone crackle fix.** On iPhone it starts when the screen sleeps during background playback. The output now rebuilds on wake, and **Setup → Background** turns the feature off. Check on the phone that waking clears it, and that it never starts with Background off.
2. **Cut the audio load.** Under way: switched-off effects are free now. So are muted tracks. What's left is in **Audio load: what's left** below.
3. **Latency setting.** `new AudioContext()` uses the smallest buffer. A "Stable / Responsive" choice (`latencyHint`) would trade jam latency for headroom, likely with Stable as the phone default.
4. **Rebuild the audio engine in place.** Recreate the AudioContext and reload the current song at the next bar, for faults a new output can't fix (wrong sample rate, NaN in a filter).
5. **Contain faults per track.** Detect NaN / runaway level on a channel, mute and rebuild that track only.
6. **Protect the clock.** Drive the sequencer tick from a Worker so a busy page can't delay notes.
7. **Automated soak test.** Hours of playback and song switches in headless Chrome, failing on node growth, underruns or late steps.
8. **Show mode.** Screen wake lock, confirm before leaving the page, no autosave / UI work that can stall playback, everything available offline.

#### Audio load: what's left (2026-12-23)

**Where it stands.** Old and new code, back to back on Justin's desktop (**● Health → Audio engine**, medians; readings wander between runs):

| Song | Before | After unplugging idle effects |
|---|---|---|
| `acidance` playing | 70% | 32% |
| `duster` playing | 42% | 20% |

Earlier single readings of the old code were much higher (97–99% with underruns, 82–86%), so check a real set too. Costs per instrument and effect: [learnings/web-audio-dsp.md](../learnings/web-audio-dsp.md).

**To do, roughly in order:**

- [x] **Stop rendering muted tracks** (2026-12-23). A track silenced by Mute or another track's Solo for 4 s rests: its notes are skipped and its FX unplugged; loops and samples keep running to hold their place. `acidance` with every track audible reads ~72%, with every track muted ~3%. How it works: "Resting channels" in [BACKEND.md](../BACKEND.md).
- [ ] **Scene-silent tracks** (sitting out a scene) already skip notes, but their FX keep running. They could rest the same way, once their tails end.
- [ ] **Loading big songs:** builds in slices since 2026-12-25 (longest freeze 1.4 s → ~0.35 s at phone-like speed). Step menus fill when used since 2026-12-27 (a fifth fewer page elements). Next: build a track's panels only when opened ([lazy panels](active/lazy-panels.md)).
- [ ] **Shared reverbs** ([tech debt #15](tech-debt-tracker.md)). A 2.5 s reverb costs ~3%, a 6 s one ~4–5.5%, and each track runs its own. It changes how songs sound (the fader, pan and mute stop shaping the tail), so decide by ear first. Overlaps with the global send effects idea below.
- [ ] **The heavy synths:** FM (~7.7%), West Coast (~5.6%), Neuro (~2.3%), Pad (~2.2%); most others are under 1%. While silent they cost almost nothing (FM 0.5%, the rest less), so the cost is in the voices: look at how many ring at once and what each one computes.
- [ ] **What's left of an idle FX chain:** ten still take ~3%. Phaser (~1%) and Chorus (~0.6%) are the priciest after reverb when on.
- [ ] **The load meter itself** costs ~4 points while the Health panel is open (1 s in 10 otherwise). Close it for a show.

**Not measured yet:**

- [ ] **On the iPhone.** Every number here is desktop Chrome. Does Health show a load there, and has the crackle gone (item 1)?
- [ ] **Underruns after the fix.** The before / after runs couldn't read them.
- [ ] **A full set:** load over hours and many song switches (item 7).

### Track LFO Notes (2026-12-20)

Idea stage, not scoped. Justin asked: could a track have any number of LFOs, each attached to an instrument parameter, and what might that look like?

**What exists to build on**
- Every param is described in the instrument's static `PARAMS` (range, step, enum options, group, role). `lockableParams(PARAMS)` already lists what per-step p-locks can set, and `FX_LOCK_PARAMS` lists the FX params that are safe to change while playing (`fx:*` keys, AudioParam-only, `FxChain.applyStepLocks()`).
- A few synths have one built-in LFO with fixed targets (`lfoRate`, `lfoDepth`, `lfoShape`, `lfoDest`: filter / pitch / amp). Some FX have their own (chorus, phaser, tremolo, wah).
- The Clock gives song position (tick, step, bar) for every consumer.

**Two kinds of target (the main design point)**
- **AudioParam targets** (channel volume / pan, FX params like filter cutoff or delay time, synth params that are live AudioParams): an `OscillatorNode` (or a small worklet for S&H / random shapes) → depth `GainNode` → the param. Smooth and cheap, and the sound moves between notes too.
- **Trigger-time params** (most instrument params, read when a note starts: decay, slice choice, FM ratio…): the LFO value is worked out from song time at each trigger and applied like a p-lock (base value + offset). It's stepped (one value per note), which is the musical behavior for those params anyway.
- Each `PARAMS` entry would need to say which kind it is (e.g. an `audioParam` getter or a `mod: "audio" | "trigger"` field).

**One LFO**
- Shape: sine, triangle, saw up / down, square, sample & hold, smooth random.
- Rate: tempo-synced (1/32 to 16 bars, dotted / triplet) or free (Hz).
- Depth: bipolar, as a share of the target's range (enums step through their options).
- Phase / offset.
- Retrigger: free-running from the song start, or restarting on each note.
- Optional: on / off, and a fade-in.
- Several LFOs on the same param add up, clamped to its range.

**How a track would hold them**
- A **Mod** section on the track: a list of LFO cards with **+ LFO**.
- Each card has a small shape preview with a moving dot, and its target ("→ Cutoff").
- **Assign:** click ASSIGN on a card, then click or wiggle any knob or FX knob on that track (like MIDI learn), or pick from a menu of the track's params.
- The target knob shows a ring or arc for the range the LFO sweeps and where it is now, so you can see what's moving. LFO rate and depth are params themselves, so the LCXL auto-map, p-locks and MIDI learn can reach them.
- Saved with the track: `mods: [{ id, shape, rate, sync, depth, phase, retrigger, target }]`.

**How it fits with the rest**
- **P-locks:** a lock sets the base value for that step; the LFO still adds on top. Or a per-LFO "locks win" option.
- **Randomize / Mutate:** leave the LFOs alone, or optionally randomize rates and depths.
- **Phase from song time** (tick → phase, not wall clock): the result is the same on every play, so the audiovisual piece's offline renderer and "seek to bar 33" both work (see Audiovisual Piece Notes, gaps 2–3).
- **Performance stream:** modulated values could be sent as `param.change` (throttled), so visuals can follow an LFO.
- **Later:** a full mod matrix (envelope followers, step sequencer lanes, velocity as sources); replacing the built-in synth LFOs with this; global LFOs that span tracks.

**Leaning (2026-12-20, Justin's answers + recommendations, not final)**
- **The knob moves** with the LFO (shows the live value), plus a thin ring for the base value and sweep range and a small modulation dot on every modulated knob. Same family as a planned **automation indicator** (a knob that a pattern's p-locks / envelopes move gets its own marker).
- **Who owns the LFOs: the track (phase 1), deciding scene vs pattern later.** Justin isn't sure scenes should own them; they might belong with sequence patterns. Phase 1 keeps them on the track (always running, saved with the track like its knobs). Each LFO's rate, depth and on / off are ordinary params, so both existing mechanisms can already vary them: a **p-lock** on an LFO's depth or on / off makes it follow a pattern (pattern B wobbles, A doesn't), and a **scene's sound snapshot** (`params`, `fx`, plus `mods`) captures LFO settings like knobs. Use decides which feels right; a first-class "LFOs per pattern" can come later if p-locks aren't enough. Context: patterns hold steps, notes and p-locks; a scene cell holds which chain plays plus that optional sound snapshot; per-pattern movement also has the tracker plan's parameter envelopes ([active/tracker-mode.md](active/tracker-mode.md)).
- **A scene without `mods` keeps the current LFOs** (like a scene without a sound snapshot keeps the knobs).
- **Where the controls go:** a **MOD** part in the track header next to CTRL / FX / SEQ / SCOPE (collapsed by default, a count on the toggle, e.g. "MOD 2"), not inside SEQ, which reads as per-pattern. Its cards reach both CTRL and FX knobs.
- **Phase 1: smooth LFOs only** (decided): audio-rate on AudioParam targets (channel volume / pan, FX params, synth params that are live AudioParams); only those knobs offer ASSIGN. **Phase 2:** the trigger-time params, sampled per note (the p-lock path) and / or swept during a note (synth voices exposing them as per-voice AudioParams).

**Questions to settle**
- Scene vs pattern ownership, after living with track-level LFOs + p-locks + scene snapshots.
- ~~Which synth params are live AudioParams today (the phase 1 target list)~~ Settled for phase 1 (2026-12-20): channel Vol / Pan and the 14 `FX_LOCK_PARAMS`, driven by scheduled ramps through each param's own mapping. Synth params wait for a per-instrument audit in phase 2, since most are read at note start ([active/track-lfos.md](active/track-lfos.md)).

### Sample Recorder & Wave Editor Notes (2026-12-19)

Idea stage: Justin isn't sure yet how it should work. Collected here so the pieces line up when it's scoped into a plan.

- **Capture:** mic recording (`getUserMedia`, with input-level meter and a count-in on the song clock), plus file import / drag-drop and paste (copy audio from one sampler, paste into another). Short clips are the point: grab a sound, use it.
- **Prepare before it lands in an instrument:** trim start / end, fades, normalize, reverse, and **fit to the loop**: crop or loop-extend to a whole number of beats, or time-stretch to N beats at the current BPM (pitch kept). Then send to a Sampler pad, the Break Slicer (with slices) or the Loop Player.
- **Where it lives:** its own app (`#…`, like `#preset-lab`), with the editor as a component that can also open as a popover / drawer inside the playground, so you can record without leaving the song. Same modular split as the instrument scope (`<wam-instrument-scope>`) and the planned `<wam-video-surface>`: headless audio operations + a movable UI element.
- **Preset Lab as the home? (decided 2026-12-19: an editor mode in the Preset Lab, modular so it also opens in the playground; plan: [active/media-tools.md](active/media-tools.md)):** Justin suggested the Preset Lab could be where audio and video editing happens with the new instruments and editing tools. It already auditions one instrument at a time with a clock, loop and phrase, which an editor needs. It currently only lists synthesized instruments (`getCuratableInstruments` skips `samples` instruments), so it would gain a media mode: pick a sample instrument, load / record / edit its file, audition, then send it to the playground. The lab now has a *Samples & video* note pointing at how loading works today ([references/loading-media.md](../references/loading-media.md)).
- **Shared wave editor:** the same editor could replace the per-instrument trim views (`ui/waveform-trim.js`, used by the Break Slicer and Loop Player) and edit samples already in a song later, not only new recordings.
- **Mediabunny for audio operations** (decode any container, encode / export, streaming `process` hooks). The Video Slicer already uses it ([active/video-slicer.md](active/video-slicer.md), `global/video-clip.js`), so both share one lazily loaded dependency.
- **Reference: `../media-converter`** (TypeScript; wam is plain JS, so code is ported, not imported):
  - `src/trimController.ts` + `src/uiTimeline.ts` (trim editor on a waveform track: handles, range drag, playhead scrub, exact time fields, sections)
  - `src/audioStretch.ts` (WSOLA speed change without pitch change, as a Mediabunny `process` hook)
  - `src/audioWorkflow.ts` / `src/audioFormats.ts` (audio workspace, waveform, output formats and encoder support checks)
  - `src/audioMix.ts`, `src/audioExtract.ts` (mixing, pulling audio out of video)
  - `src/voiceEnhance.ts` (low-cut, EQ, compressor / gate, loudness, limiter) and `src/neuralDenoise.ts` (ONNX denoiser) for cleaning up mic recordings.
- **Already in wam to build on:** `<wam-recorder>` (master WAV / tab capture), `PcmLoopTap` + `pcm-capture.worklet.js` (sample-exact capture, `global/loop-exporter.js`), `fx/time-stretch.js` (real-time granular stretch / pitch), sample folders + embedded data-URI samples in songs (`global/sample-folders.js`), and the scope's `RollingPeaks` / waveform drawing.
- **Saving (decided 2026-12-19):** recordings are **saved inside the song** as `fileData`, like dropped samples, so a song works anywhere. **On the dev server** they're also written to a local library folder (e.g. `_assets/samples/12-recordings/`, through a dev-only write endpoint like the song and preset stores). The song then references `{ folder, file }`, the dev server loads it from the library, and off-dev it falls back to the embedded copy. That is the same switch `SampleFolderPicker` already makes for library samples, and `wam-song-samples.js` embeds local files at build.
- **Editing (decided 2026-12-19): non-destructive by default, with a destructive option.**
  - **Non-destructive:** the original audio is kept and the edits are a small list (trim, fades, gain / normalize, reverse, fit-to-loop stretch) saved with the instrument and applied when it plays or renders. Every edit is undoable through the global undo history, and edits can be changed later.
  - **Destructive "Apply" / consolidate:** renders the edit list into new audio and replaces the stored file, cutting the excess to save space in the song file (and the library file on dev). It's undoable while the session lasts (the previous audio stays in undo history), but once the song is saved the trimmed audio is gone, so the button says so.
  - The same model applies when the editor replaces the Break Slicer / Loop Player trim views.
- **Library samples (decided 2026-12-19):** edits to a library sample stay with the song by default. On the dev server there is also **"Save over library file"**, with a warning that other songs or instruments may use the same file, so the audio can be fixed in the library without leaving the project. Before writing, the warning lists the bundled songs that reference the file (where the dev server can scan them).
- **Open questions:**
  - whether "fit to loop" stretches offline (rendered once) or uses the live time-stretch
  - how paste works across apps / tabs (clipboard audio support is limited; a shared AppStore / BroadcastChannel handoff may be needed)
  - library naming / folder for recordings

### Piano Roll Improvements Notes (2026-12-16)

- **Direct note-length drawing / resizing:** click-and-drag horizontally to draw multi-step notes directly in `<wam-piano-roll>` ([piano-roll.js](../../src/web-audio/ui/piano-roll.js)) (and/or resize existing note tails) rather than relying solely on the Length dropdown.
- **Expanded octave range:** revisit the upper and lower octave cutoffs so notes above and below the main octaves remain accessible when needed.
- **Hover row highlight:** highlight the entire pitch row under the pointer (and its keyboard label) so it is immediately clear which note you are targeting across wide patterns.
- **Note hover tooltips:** display note details on hover (pitch, step, length, velocity/accent, parameter locks, etc.), consistent with tooltips elsewhere in the app.
- **Broader workflow polish (discuss):** flag `<wam-piano-roll>` as a high-value UI surface for additional enhancements when this work is picked up (e.g., auditioning, multi-note selection/transpose, velocity/length editing ergonomics).

### Multi-Touch UI Controls Notes (2026-12-16)

- **Simultaneous multi-finger control:** allow players on phones/tablets to manipulate multiple UI controls at once (e.g., turning two knobs simultaneously, riding mixer faders while toggling steps/mutes, or playing pads while tweaking FX).
- **Pointer & gesture audit:** review drag/touch handlers across controls (`drag-control.js`, `<wam-knob>`, sliders, step/pad grids, `<select>` touch-scrub) to eliminate shared singleton drag state, track active interactions per `pointerId` with `setPointerCapture`, and tighten `touch-action` rules so concurrent touches don't collide or trigger page scroll/zoom.
- **Component library test bed:** use the planned UI component library page to test and verify multi-touch behavior across all controls side by side on touchscreen hardware.

### Video-Scoring Editor Idea (2026-12-11)

A future app (its own hash route next to `#playground-app`) for writing scores to picture.

- **Video + timeline:** load a local video file and show it above a horizontal timeline. Instrument tracks are lanes under the video, and scrubbing or playing the timeline moves the video in sync.
- **Open-ended piano roll:** notes are placed at any time and length on the timeline (beats at a set tempo, or seconds/frames), instead of in the fixed 16/32/64-step loops the sequencer uses today.
- **Per-note parameter locks:** each note can carry its own instrument and FX param values, the same idea as today's per-step `step.locks` in [piano-roll.js](../../src/web-audio/ui/piano-roll.js).
- **Reuse:** the existing instruments, presets, `FxChain`, and the headless engine pieces (`Clock`, `SongPlayer`), so a score is "instruments + note events" rather than a new engine.

Open questions to discuss before planning:
- Is time measured in bars/beats at a tempo (with tempo changes), or in seconds/frames, or both?
- How does it stay in sync with the video: video as the master clock, or audio as master with the video following?
- Is a score a new JSON format, or an extension of song JSON?
- Export: render audio only (offline, like the benchmark path), or mux the audio back into the video? The A/V loop exporter's WebM/MP4 capture might be reusable.
- Markers/cues on the video (hit points) that notes can snap to.

### MIDI Hardware Standalone & Pruning Notes (2026-12-07)

Ideas captured for making each controller more self-sufficient when part of the 4-controller rig (LCXL, 2× Launchpad Mini MK3, Launchkey Mini MK3) is disconnected, plus surface cleanup:

- **Launchkey Mini MK3 standalone fallback**: Add a knob-bank toggle (`Master / FX` vs `Focused Synth Top-8`, auto-defaulting to `Focused Synth` when LCXL isn't connected) and match Launchpad's tap-Mute / hold-Solo on `Stop/Solo/Mute`.
- **Launchpad Mini MK3 (`Keys` / `User` buttons)**: Map the unused `Keys` top button to a scale-locked note grid (optional split with top 2 step rows for punching pitches without Launchkey), and consider `User` for 8-column LED volume faders / Perform pads (with `Swap L↔R` on long-press when dual Launchpads are connected).
- **Launch Control XL (`MIXER` / `PERFORM` / `◀/▶`)**: Add hold-to-Solo on `MIXER` Mute buttons, add a `Master / FX / Evolve` page to `◀/▶` knob paging for running without Launchkey, and prune/repurpose underused `PERFORM` buttons (`Pattern A–D`, `Keep / Return`).

### Synced Tablet Controller Focus & Global Send FX Notes (2026-12-08)

- **Synced Device / Tablet Focused Controller UI**:
  - Allow a synced client (or the main window) to pop `<wam-hardware-map>` (LCXL), `<wam-sequencer-overview>` (Launchpad), or `<wam-launchkey-map>` (Launchkey) into a full-viewport modal focus mode (potentially addressable via URL/sync view param so a tablet opens straight into a single controller).
  - Dual purpose: (1) an always-readable live legend showing what physical knobs/pads currently control, and (2) a touch-playable replacement surface when physical MIDI hardware isn't connected.
  - Refactor each controller UI's layout to use CSS container queries (`container-type: inline-size` / `@container`) and fluid sizing so knobs, faders, step pads, and labels scale up cleanly to fill tablet/desktop viewports rather than staying sized for narrow sidebars.
- **Global Send / Return FX Bus**:
  - Add shared master-level send/return buses alongside each instrument's insert `FxChain`, exposing per-instrument send-level knobs (pre- or post-fader) in the instrument FX section to mix each voice into the shared returns.
  - Core candidates: **Global Delay** (BPM-synced ping-pong/stereo tape delay so all sent tracks share one cohesive echo space) and **Global Reverb** (shared room/hall/plate space that glues drums + synths together while saving CPU vs. per-track convolvers).
  - Additional send-bus candidates to consider: **Parallel Saturation / Tape Glue** (New York-style parallel grit/compression return), **Dub Filter-Delay / Feedback Send** (resonant bandpass/highpass + tape delay with dub throw/feedback swell), **Stereo Chorus / Shimmer Wash** (wide modulated or pitch-shifted ambient tail), **Bitcrush / Lo-Fi Bus**, and **Sidechain-Ducked Wet Return** (routing the reverb/delay return through the existing sidechain ducking key so big washes pump cleanly around the kick).

### Visuals & A/V Capture Follow-ups (2026-12-08)

- **Visuals curation & polish**:
  - Each visual gets its own conversation: decide keep / remove / adjust, then tune individually.
  - Re-check wide-format presentation per visual (HUD grid columns and 3D camera framing for short/wide windows were addressed; may already be sufficient).
- **A/V loop capture hardening**:
  - Test the 4-bar exporter more broadly (instruments, songs, visual types, resolutions, browsers).
  - Add more visual arrangements/layouts to export.
  - Optimize for peak performance and fidelity during capture (e.g., pause or throttle non-essential UI work, fixed render resolution, frame-pacing and dropped-frame checks, encoder settings).

### Sound Design Notes (2026-12-27)

Justin wants a conversation about making sounds more interesting: more effects in the rack, but maybe new and different ones. Nothing below is decided; these are starting ideas.

**Already there:** EQ, wah, filter, phaser, tremolo, delay, chorus, reverb, drive (tape / tube / clip), punch compressor, width, sidechain; the vocoder; track LFOs on smooth params; per-step locks. Mostly mixing and classic modulation effects, in one fixed order.

- **Effects that change what a sound is:** frequency shifter / ring modulator, tuned resonator (rings at the song's key), bitcrusher, wavefolder.
- **Effects that play with time:** beat repeat / stutter, reverse, tape stop, freeze, a granular cloud on any track.
- **Movement:** an envelope follower as a modulation source (one track's loudness moves another track's knob), stepped / random modulation, a macro knob that moves several params at once.
- **Resampling:** bounce a track with its effects into a Sampler, Break Slicer or Granular track, then process it again.
- **Order and layering:** reorder the stages, split a sound into bands, or layer two instruments under one pattern.

Related: Global Send / Return FX Bus (above), track LFO "Later" notes, Possible future instruments (below).

### Humanization (remaining)

Per-instrument `swing` (`0–75%`), `jitter` (`±0–20 ms`), and `velVar` (`±0–20%`) are implemented in `PatternTrack`, `SequencerPanel` (`Humanize` knobs), and `static PARAMS` (group `seq`). Remaining optional enhancements:

- **Trigger delay**: a fixed per-instrument offset (push or drag).
- **Ghost notes**: quiet extra hits on inactive steps. (Pattern generation already has a `ghosts` decorator in `global/pattern-gen.js`, but it lowers probability on weak *active* steps; it doesn't add quiet hits.)
- **Accent drift**: accents migrate to neighboring steps every N bars (overlaps with Evolve, `global/evolver.js`).

### Possible future instruments

Arpeggiator, Karplus-Strong pluck, melodic sampler, granular synth, standalone bitcrusher (currently only inside BlipFX), ring modulator.

### Production synth consolidation

`synth-poly.js` covers the polysynth goal (including stereo unison width, 12dB/24dB filter slope, pre-filter drive, and pitch transient envelope). Still open: wavetables via `PeriodicWave`, and presets that reproduce Mono/Pad/Acid before deciding whether to retire them.

## Reference libraries (study, don't depend on)

- [Tone.js](https://github.com/Tonejs/Tone.js): transport/scheduling, effect parameter ranges, `PluckSynth`
- [Tuna.js](https://github.com/Theodeus/tuna): readable effects (phaser, tremolo, Moog filter, bitcrusher)
- [SoundTouchJS](https://github.com/cutterbl/SoundTouchJS): WSOLA time-stretch/pitch-shift (LGPL) as a possible upgrade to the OLA worklets
