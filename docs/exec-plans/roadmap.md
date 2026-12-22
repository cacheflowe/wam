# Roadmap

Owner: Justin Gitlin
Last reviewed: 2026-12-16

## Vision

A library of browser instruments that are:
1. Individually importable into any web app
2. Fully functional headless (no Controls UI), driven by one clock
3. Documented well enough that agents and contributors can add instruments by following existing patterns

The playground (`#playground-app`) is the primary product and test bed. Active, scoped work lives in [active/](active/), finished plans live in [completed/](completed/), and known shortcuts are listed in [tech-debt-tracker.md](tech-debt-tracker.md).

**Completed work** (knobs, channel-strip section toggles, JSON presets + Preset Lab + dev preset/song stores, multi-pattern sequencer + chain, Evolve, Loop Player, Break Slicer, Poly synth, Percussion synthesis variety, sidechain compressor, recorder, LCXL + Launchpad + Launchkey integration, bottom-docked mixer with pooled meters, collapsible FX stage pills, instrument reordering, stacked Value HUD & global Undo bus, drag-and-drop base64 Sampler import, song library + share links, Oversite sync, lazy R3F 3D Visuals app) is recorded in git history, not here.

## Backlog

| Goal | Priority | Notes |
|---|---|---|
| **MIDI UI normalization & Launchkey 2-mode redesign** | — | *Done (2026-12-05)* — shipped shared MIDI chrome + 2-mode Launchkey (`Jam` / `Steps` + conditional `Slices` for Slicer), Ch 10 Drum pad map, immediate press toggle, live 25-key play & Tracker recording guard ([active/midi-ui-and-launchkey.md](active/midi-ui-and-launchkey.md)) |
| **New Effects Batch (EQ, Ping-Pong Delay, Phaser, Tremolo, Auto-Wah)** | — | *Done (2026-12-05)* — shipped all 5 stages (`fx-eq`, `fx-delay` Ping-Pong toggle + smooth BPM ramps, `fx-phaser`, `fx-tremolo`, `fx-wah`) into `FxChain` + `<wam-fx-unit>` ([active/new-effects-batch.md](active/new-effects-batch.md)) |
| **Big Sound FX (Drive, Punch Comp, Stereo Width, Limiter Drive)** | — | *Done (2026-12-05)* — shipped all 4 packets (`fx-saturator`, `fx-punch`, `fx-width`, `MasterLimiter` drive + `limiterDrive` transport knob) ([active/big-sound-fx.md](active/big-sound-fx.md)) |
| **Collapsible `Seq` control tabs + `Compact` placement** | — | *Done (2026-12-05)* — shipped `.wam-ctrl-bar[data-seq-bar]` pills with `Steps` + `Compact` open by default |
| **Compact intrinsic-width control flow** | — | *Done (2026-12-05)* — `SectionMasonry.layout()` now clears fixed column sizing so open Ctrl/FX cards hug their content via native flex-wrap packing |
| **Revisit sequence randomizing & evolving (discuss)** | Medium | Shift (`←`/`→`) & Notes-only Randomize (`♪`) shipped; hold a dedicated conversation later on how pattern randomize & evolve should work together |
| **Copy / Paste single instrument JSON across songs** | — | *Done (2026-12-05)* — expanded strip `⧉` Copy JSON button + `+ Add` → `📋 Paste Instrument JSON` via [instrument-clip.js](../../src/web-audio/global/instrument-clip.js) |
| **Alternate Sequencer View: Piano Roll + Step Properties Bar** | — | *Done (2026-12-05)* — shipped toggleable `<wam-piano-roll>` `Roll` view for pitched instruments (`synth-*`, Sampler) and Break Slicer (`S1..S16` slice lanes) with a selected-note step-properties strip underneath (accent, slide, probability, ratchet, trig conditions) ([piano-roll.js](../../src/web-audio/ui/piano-roll.js)) |
| **Piano Roll auto-scroll to active notes** | — | *Done (2026-12-06)* — `<wam-piano-roll>` auto-centers vertical scroll around active notes (`scrollToActiveNotes()`) when opening `Roll` view or switching patterns ([piano-roll.js](../../src/web-audio/ui/piano-roll.js)) |
| **Parametric EQ frequency-response graph** | — | *Done (2026-12-06)* — compact `<canvas>` curve inside `<wam-fx-unit>` EQ stage (`computeEqResponseDb` in [fx-eq.js](../../src/web-audio/fx/fx-eq.js), redraws only on open / EQ knob input — zero idle CPU) |
| **Break Slicer & Loop Player: interactive high-res waveform trim & slice points** | — | *Done (2026-12-06)* — 512-bin peak+RMS DPR waveform stage ([waveform-trim.js](../../src/web-audio/ui/waveform-trim.js)) with draggable `[` / `]` start/end trim brackets in both Break Slicer ([sample-slicer.js](../../src/web-audio/instruments/sample-slicer.js)) and Loop Player ([sample-looper.js](../../src/web-audio/instruments/sample-looper.js)), plus draggable per-slice boundaries, double-click handle reset, `↺ Trim` button, trimmed tempo-sync scaling, and JSON persistence |
| **Zero-Glitch Live Performance Loading (Background Song Staging & Caches)** | — | *Done (2026-12-05)* — shipped per-`AudioContext` `AudioBuffer` + `WeakMap` reverse-buffer caches ([sample-utils.js](../../src/web-audio/global/sample-utils.js)), static `<wam-knob>` SVG template cloning ([knob.js](../../src/web-audio/ui/knob.js)), and 2-track/frame background song staging with bar-downbeat atomic swap & epoch cancellation ([playground.js](../../src/app/playground.js)); optional collapsed-strip DOM deferral remains available if ever needed |
| **Undo coverage audit & architecture consolidation** | — | *Done (2026-12-05)* — unified `<wam-tracker>` undo/redo into global `undoHistory` (`scope: this`), added undoable FX `Reset` pill in `<wam-fx-unit>`, and added undo/redo for Playground track add, remove, paste JSON, and song load |
| **Piano Roll note length / gate & ADSR sustain** | — | *Done (2026-12-06)* — per-step `length` (`1..16` steps, `[data-pr-prop="length"]` in Piano Roll + `[data-tail]` bar) scales `durationSec` in [`instrument-base.js`](../../src/web-audio/global/instrument-base.js) to drive ADSR `Sustain` across multi-step notes |
| **Per-step parameter locks (trigger-time automation + safe FX locks)** | — | *Done (2026-12-06)* — sparse `step.locks = { param: val }` driven by `lockableParams(PARAMS)` (`+ Ctrl Lock…`) plus performance-safe `FX_LOCK_PARAMS` (`fx:*` keys via `AudioParam`-only `FxChain.applyStepLocks()` / `clearStepLocks()` in Playback & `SongPlayer`), with `CTRL`/`FX` badged chips, Shift-drag sliders & `Clear` in [`piano-roll.js`](../../src/web-audio/ui/piano-roll.js) |
| **Mobile `<select>` vertical touch-scrub** | — | *Done (2026-12-06)* — delegated `installSelectTouchScrub()` in [`drag-control.js`](../../src/web-audio/ui/drag-control.js) lets touch users slide up/down on `.wam-select` dropdowns with `<wam-value-hud>` feedback while leaving short taps on native pickers & desktop mouse unchanged |
| **Control height & vertical alignment standardization** | — | *Done (2026-12-06)* — Option A 2-tier height grid via `--wam-*` tokens ([theme-css.js](../../src/web-audio/ui/theme-css.js), [controls-css.js](../../src/web-audio/ui/controls-css.js)): `18px` section headers, `12px` labels, `42px` Compact tier (`28px` body for Sequencer, `Humanize` `xs` knobs, Presets, `19+2+7` Patterns tabs), `58px` Standard tier (`44px` body for `Ctrl`/`FX` knobs/controls, `58px` EQ graph, `27px` horizontal `.wam-enum-stack` rows) |
| **Global CSS token & theming system** | — | *Done (2026-12-06)* — 6 built-in theme presets (`obsidian`, `slate`, `analog`, `terminal`, `contrast`, `monolith`) with `applyTheme()`/`initTheme()` persistence & `Events.THEME_CHANGE` ([theme-css.js](../../src/web-audio/ui/theme-css.js)), full `--wam-*` token sweep across Mixer/Tracker/StepSeq/PianoRoll/Drawer/ValueHUD/MIDI hardware panels/Playground/PresetLab preserving per-instrument accents, plus `[data-theme-select]` switcher in Playground |
| **808 Kick/Bass musical note mode** | — | *Done (2026-12-06)* — `Drum` / `Bass` mode selector in [synth-808.js](../../src/web-audio/instruments/synth-808.js) (`Bass` adds monophonic voice choking, Piano Roll gate length support & C1–C4 `[24, 60]` range while `legacyDefault: "drum"` keeps saved songs intact) |
| **Preset / Randomize / Save & Load Ctrl section split** | — | *Done (2026-12-07)* — split [preset-panel.js](../../src/web-audio/ui/controls/preset-panel.js) into 3 toggleable `Ctrl` sections (`Preset`, `Randomize`, `Save / Load`) |
| **Unlimited dynamic sequencer patterns (`A..Z`, `AA..`)** | — | *Done (2026-12-07)* — tracks start with `A` only and add/copy/remove patterns on demand in [sequencer-panel.js](../../src/web-audio/ui/controls/sequencer-panel.js) & [pattern-track.js](../../src/web-audio/global/pattern-track.js) (`+` / `−`, undoable, 64-bar chain) |
| **Click-free voice chokes & glide (`ParamTimeline`)** | — | *Done (2026-12-08)* — shared [param-timeline.js](../../src/web-audio/global/dsp/param-timeline.js) fixes the old note popping back up on choke (808 Bass, hi-hat, sampler, slicer, pad filter retrigger) and glide jumps (808, mono, poly) |
| **808 Follow (sub layer under another track)** | — | *Done (2026-12-08)* — 808 plays a sub under another track's notes via `wam-note-out`; song load now remaps cross-track link ids (also fixes sidechain sources) ([synth-808.js](../../src/web-audio/instruments/synth-808.js)) |
| **16 / 32 / 64-step patterns** | — | *Built (2026-12-08), pending Justin's testing* — one length per track (Length select, undoable; growing repeats bars), bar-paged step grid with Follow, page-aware LCXL / Launchpad / Launchkey, length-aware Randomize / Evolve, tracker rows per step |
| **Live-performance hardening (play a show without a refresh)** | High | *Raised (2026-12-22)* — wam should run a full set in front of a crowd: no artifacts that build up, and a way to recover without reloading. First fixes landed *(notes below)* |
| **Finish the sequencer-length conversation (discuss)** | High | Pick up after testing 32/64-step patterns. Open points: Follow default (currently off, so the grid doesn't jump while editing during playback); whether Randomize / Evolve should vary later bars instead of repeating the first; whether density / rotation / trig conditions should count bars rather than whole passes on long patterns (today "every 2" on a 64-step pattern = every 8 bars); per-step `length` is still capped at 16; mobile UX (bar tabs, a scrollable pattern-tab strip, long-press in place of Shift-click shortcuts); LCXL Perform's pattern-launch buttons are still A–D only |
| **Shared sample folders; one Loop Player** | — | *Built (2026-12-09), pending testing* — Sampler, Break Slicer and Loop Player share one Folder + Sample picker ([sample-folder-picker.js](../../src/web-audio/ui/sample-folder-picker.js)) and lazy catalog ([sample-folders.js](../../src/web-audio/global/sample-folders.js)); the three loop players are one `loop` type (old ids migrate); the dev library merges samples2 + `_assets/samples` into one folder list; bundled songs migrated to `{ folder, file }`. **TODO: test the Sampler more** (folder switching, melodic folders, ◀ ▶ / PICK, dropped files, old `sampler-*` songs) |
| **Song name survives edits; created / modified in song JSON** | — | *Built (2026-12-09), pending testing* — edits mark the song "(edited)" instead of clearing its name, so the Songs panel title / 💾 Overwrite keep targeting it; songs carry ISO `created` / `modified` (repo save keeps `created`, stamps `modified`; [wam-song-store.js](../../vite-plugins/wam-song-store.js) `stampSongDates`), and song-meta prefers them over git/mtime; all bundled songs backfilled |
| **Knob reset to defaults & Piano Roll view memory** | — | *Done (2026-12-08)* — double-click / double-tap resets any knob (instrument → loaded preset, FX → neutral); Piano Roll returns to where you left each pattern |
| **Sparse song JSON slimming** | — | *Done (2026-12-07)* — omitted default step fields (`compactStep` in [pattern-track.js](../../src/web-audio/global/pattern-track.js)), dry FX defaults ([fx-chain.js](../../src/web-audio/fx/fx-chain.js), [fx-unit.js](../../src/web-audio/fx/fx-unit.js)), and empty MIDI bindings with full legacy compatibility |
| **MIDI hardware surface pruning / revisit (discuss)** | Medium | Review Launch Control XL / Launchpad / Launchkey mappings to trim unused features (such as LCXL pattern-launch buttons) and improve single-controller fallback coverage *(notes below under MIDI Hardware Standalone & Pruning Notes)* |
| **BroadcastChannel Visuals bridge & embedded `<iframe>` panel** | — | *Done (2026-12-07)* — [broadcast-bridge.js](../../src/web-audio/global/broadcast-bridge.js) (`AppStoreBroadcastChannel` envelope + snapshot replay) streams Playground into [sync-adapter.js](../../src/visuals/engine/sync-adapter.js) and a toggleable `◈ Visuals` `?embed=1` iframe panel in [playground.js](../../src/app/playground.js) with zero server setup |
| **Scenes & Arrangement (pattern blocks for performing & song writing)** | High | *Step 1 built (2026-12-10), pending Justin's testing* — `▤ Scenes` launcher: Capture the current state as a scene, launch on a 4-bar grid (1/2/4/8, Shift = next bar), cells = chain / silent / hold + sound snapshot that resets live tweaks at the next scene; mute = out at Capture, playing cells unmute at launch. Next (Step 2, pick up from the plan's Handoff section): Launchpad / LCXL scene launch, then arrangement + song mode + record-a-performance ([active/scenes-and-arrangement.md](active/scenes-and-arrangement.md)) |
| **Auto-arrange (randomized song from the current loops)** | Medium | *Built (2026-12-17), pending Justin's testing* — an `Auto` toggle that brings every instrument in/out each phrase by role weights (drums mostly stay), with dwell / flip-limit guard rails, an energy curve and seeded rerolls; screen-only, no pins; separate from Scenes, reuses `PatternTrack.silent` ([active/auto-arrange.md](active/auto-arrange.md)) |
| **Instrument scope (per-instrument visualization)** | Medium | *First slice built (2026-12-19), pending Justin's testing* — a `<wam-instrument-scope>` band in the expanded panel: pitch-locked scope, spectrum + filter-response curve, envelope with a note playhead; first slice on Acid / Mono / Pad, shapes from param roles with per-instrument overrides ([active/instrument-scope.md](active/instrument-scope.md)) |
| **Video Slicer (beat slicer with a picture)** | Medium | *First version built (2026-12-19)* — a separate `video-slicer` instrument (subclass of the Break Slicer) with equal slices or custom cue points; clips decoded once with WebCodecs via Mediabunny (lazy-loaded) into a frame store, drawn by a movable `<wam-video-surface>` canvas timed to the audio; clips from `_assets/video/` or dropped in (embedded). Open: Firefox / Safari / iOS, a by-ear sync check, picture-in-picture (big dropped clips now survive reloads via IndexedDB) ([active/video-slicer.md](active/video-slicer.md)) |
| **Sample recorder & wave editor (idea, discuss)** | Medium | *Editor first slice done (2026-12-19):* `<wam-media-editor>` (trim, fades, gain / normalize, reverse, fit to N beats by crop / pad, undoable APPLY) opens from EDIT on the Sampler, Break Slicer and Loop Player, in the playground drawer and the Preset Lab's Media tabs ([active/media-tools.md](active/media-tools.md) steps 5–7). *Mic recording done (2026-12-20):* REC on the Sampler / Break Slicer / Loop Player → `<wam-mic-recorder>` (Free or 1–8 bars in time with the song, count-in, click, Voice / Raw, latency compensation) → the take opens in the editor as a draft with a beat grid, SNAP and WITH SONG preview (step 8). Still to come: time-stretch, live mic into the Vocoder. Record short sounds from the mic (or import / paste audio), then trim, fade, normalize and **fit them to the loop** (crop or stretch to N beats at the song's BPM) before dropping them into a sampler, Break Slicer or Loop Player. Its own app like the preset lab, built modular enough to also pop up inside the playground; the wave editor could become the shared editor for every sample instrument. Audio operations through Mediabunny, porting from `../media-converter` *(notes below under Sample Recorder & Wave Editor Notes)* |
| **Audiovisual piece: render to video + real-time web runtime (assignment)** | High | *Raised (2026-12-20)* — Justin has an assignment: an audiovisual piece written in wam, with visuals made for the song, delivered **two ways**: a high-res rendered video, and a real-time version that runs in a browser. **First:** what we need to write a song with a specific visual output and render it. **Later:** packaging a player "runtime" + the song data for a website. ~3–4 min (maybe a loop, same order on video), bespoke visuals, 4K plus other output formats, real-time may vary, no live input (decided 2026-12-20). Gaps: a finished / looping song (Scenes Song mode), visuals driven by song time + events (live or recorded), and an offline frame-by-frame renderer *(notes below under Audiovisual Piece Notes)* |
| **Track LFOs: any number per track, each on any parameter** | Medium | *Phase 1 built (2026-12-20), pending Justin's testing:* a MOD part per track with LFO cards on channel Vol / Pan and the 14 smooth FX params, scheduled from song position, with indicators on the knobs ([active/track-lfos.md](active/track-lfos.md)). *2026-12-21:* live-param refactor (`apply: "live"`, one `scheduleParam` path, p-locks on shared nodes fixed) put instrument filters (and Acid / Mono / Poly cutoff) in reach, plus RETRIG on note. Phase 2: params read at note start. *Raised (2026-12-20)* — add LFOs to a track (as many as you like), each driving one instrument or FX parameter: shape, tempo-synced or free rate, depth, phase, and a target picked by clicking a knob. The target knob shows a modulation ring. Builds on the param schema (`PARAMS`, `lockableParams`, `FX_LOCK_PARAMS`) and generalizes the few synths' single built-in LFO (`lfoRate` / `lfoDepth` / `lfoShape` / `lfoDest`, fixed targets). Two kinds of target: AudioParams modulated smoothly at audio rate, and trigger-time params sampled per note like p-locks. Phase from song time so the audiovisual renderer and seeking get the same result every time. *Leaning:* the knob moves + a mod ring and dot; a MOD part in the track header; phase 1 smooth (AudioParam) targets only, LFOs on the track, scene vs pattern ownership decided later (p-locks and scene snapshots can already vary LFO params) *(notes below under Track LFO Notes)* |
| **Listen / view-only mode for shared songs (discuss)** | Future | Share a song without full edit access: a link or flag opens a **listen view** with transport, a read-only sequencer per instrument (steps / piano roll with playhead, no editing, no knobs or FX panels), and optionally a visualizer (HUD or 3D) instead of the full editor. Open questions: share-link flag vs separate route; whether mute/solo stays available to listeners; how "read-only" is enforced (it's a UI mode on a client-side app, not a permission system). Ties into the song-writing rethink above: once songs have structure, listen mode could play a **whole song** by stepping through a queue of sequencer patterns / scenes, with the current section shown |
| **Video-scoring editor app (idea)** | Future | A new app for writing custom scores to picture: load a video, lay instrument tracks on a timeline under it, and write notes in an open-ended piano roll (not bound to 16/32/64-step loops), with per-note parameter locks like the existing Piano Roll p-locks. *(notes below under Video-Scoring Editor Idea)* |
| **IndexedDB storage (songs, autosave, presets, media)** | — | *Done (2026-12-19)* — one `wam` IndexedDB ([global/storage/](../../src/web-audio/global/storage/)) for the autosave (with a close-time localStorage copy), saved songs, user presets (shared live across tabs) and embedded media, stored once by content hash and referenced from browser storage only, so share links / downloads / repo saves stay inline. Big dropped clips survive reloads; the Songs panel shows storage use; persistent storage asked on first save. Old localStorage / `WamArrangementLibrary` data migrates on first load ([completed/indexeddb-storage.md](completed/indexeddb-storage.md)) |
| **Revisit the vocoder (vocals from samples)** | Medium | *2026-12-21:* checked end to end (mic take on a Loop Player → Vocoder track, Pad carrier, sources muted). Fixed: output ~37 dB under the carrier (linear envelope + makeup, now level at defaults); song load threw when a routed Vocoder was cleared; Modulator / Carrier came back empty after switching songs (now remapped with the other cross-track links). Pending Justin's listening test. *Raised (2026-12-19)* — with the sampler, recorder and Video Slicer bringing vocal samples in, the vocoder becomes a way to make them more interesting. Was a low-priority polish item (gate threshold added; latency & carrier routing left). Start from what exists: the playground's **Vocoder** track (`WebAudioVocoderFx`: one track as the modulator, another as the carrier, so a vocal sample track can already drive it), the `#vocoder` app (mic in, built-in / FM / Mono carrier) and the mic-only `WebAudioVocoder`. Questions to pick up: testing it with vocal samples, latency and carrier routing, better carriers, and the earlier ideas (formant shift, whisper, freeze, vintage pitch shift) |
| **Tracker Mode — Step 3 (variable pattern lengths, song order matrix & envelopes)** | High | Phase 1 editing & MIDI recording complete (`Rack / Tracker / Split`, block select, copy/paste, transpose, undo/redo, `Events.MIDI_NOTE`); next up: variable pattern lengths, p-locks & song matrix ([active/tracker-mode.md](active/tracker-mode.md)). **Decided (2026-12-08):** pattern length is 16/32/64 **per instrument**, not mixed within a chain |
| **Audio/Visual 4-bar loop renderer & exporter** | *Done (2026-12-07)* | Seamless 4-bar looping WAV / WebM / MP4 capture paired with Data HUD or 3D Visuals (`loop-exporter.js`, `pcm-capture.worklet.js`, `loop-exporter-modal.js`) |
| **Revisit global / automated Evolve (`Conductor`)** | Low | Re-evaluate mental model, UI visibility, and how automatic `Energy` / `Drift` variations behave across multi-pattern chains |
| **MIDI clock sync** | Medium | Follow incoming 24 ppq clock (note input & step recording shipped via `launchkey-controller.js` + `Playback.playNote()`) |
| **Inline Sampler file picker** | — | *Done (2026-12-06)* — inline `📂 LOAD` picker in `WebAudioSamplePlayerControls` (`sample-player.js`) alongside page-level audio drop |
| **Preset import/export files** | — | *Done (2026-12-06)* — `⬇` / `⬆` JSON bundle export/import in `PresetPanel` (`presets.js` / `preset-panel.js`) for static-site mode |
| **Auto-normalization / gain staging** | Medium | Proportional All-Tracks level trim + bottom-docked `<wam-mixer>` shipped; remaining: offline RMS auto-trim after randomize |
| **Humanization (remaining: trigger delay & ghost notes)** | Low | Per-track `swing` (`0–75%`), `jitter` (`±0–20 ms`), and `velVar` (`±0–20%`) shipped in `PatternTrack`; remaining: fixed trigger offset & inactive-step ghost hits |
| **Resurrect manual MIDI/keyboard learn (opt-in Learn mode)** | Low | Passive click-and-hold / right-click learn (`_wireInputLearn` and Jam hold-to-learn) is currently disabled (`INPUT_LEARN_GESTURES_ENABLED = false` in [ui/input-learn.js](../../src/web-audio/ui/input-learn.js)) because LCXL auto-mapping covers normal use and hold-to-learn interfered with Shift fine-drag. When revisiting, gate behind an explicit UI **Learn** mode toggle instead of passive hold gestures, and keep modifier/lock keys (`Shift`, `Control`, `Alt`, `Meta`, `CapsLock`) permanently excluded via `IGNORED_KEYBOARD_KEYS` / `isUnlearnableBinding` |
| **HTML Glitchy Data HUD visual app (`#hud-visuals`)** | — | *Done (2026-12-06)* — pure HTML/CSS/SVG `<hud-visuals-app>` ([hud-visuals.js](../../src/app/hud-visuals.js), [hud-layout.js](../../src/visuals/hud/hud-layout.js)) with beat-morphing grid subdivisions, per-slot stream logs + real/fabricated telemetry, `mix-blend-mode` overlays, `VisualSyncAdapter` + `MockPerformanceSimulator`, and throttled `param.change` stream |
| **Per-instrument animated graphics / doodads (Acid quacking duck & friends)** | Low | *Phase 1 Done (2026-12-06)* — SVG doodads ([instrument-doodads.js](../../src/visuals/hud/instrument-doodads.js)): Acid quacking duck (`cutoff` crouch stance + trigger beak/quack), piston, burst, cymbal, wave & radar; remaining: bespoke characters for more synth/drum instruments |
| **Visualizer modes** | Medium | Corner position presets (LED panel capture); focused-knob full-view mode |
| **Multi-section songs** | — | Moved to [active/tracker-mode.md](active/tracker-mode.md) |
| **Synced device / tablet focused controller UI** | Medium | Full-screen modal focus mode for `<wam-hardware-map>` (LCXL), `<wam-sequencer-overview>` (Launchpad), and `<wam-launchkey-map>` (Launchkey) with container-responsive CSS (`@container`) so a synced tablet can act as a live knob-map legend or standalone touch controller when physical MIDI hardware isn't on hand |
| **Global send / return FX bus** | Medium | Shared global send FX buses (Delay, Reverb, plus optional parallel glue/drive, dub filter-delay, stereo chorus/shimmer, and sidechain-ducked wet returns) fed by per-instrument FX send-mix controls |
| **Visuals curation & polish** | Medium | Review every visual one-by-one (keep / remove / adjust); verify wide-format presentation (HUD grid columns + 3D camera framing landed 2026-12-08, needs per-visual check) |
| **A/V loop capture hardening** | Medium | More real-world testing, more visual arrangements for export, and performance/fidelity optimization of the app while capturing |
| **UI component library page & SVG icon system** | — | *Done (2026-12-18), pending testing* — `#ui-library` ([ui-library.js](../../src/app/ui-library.js)) renders Playground tokens, SVG icon gallery + button alignment check, core controls, UI kit/overlays, transport/FX/waveform, step-seq + piano roll, live instrument controls, and a multi-touch playground; all UI emoji/glyphs replaced with inline Lucide SVGs ([icons.js](../../src/web-audio/ui/icons.js)) + `tests/icons.test.js` hygiene check *(notes below under UI Component Library & Icon System Notes)* |
| **UI normalization & control consolidation** | — | *Done (2026-12-18), pending testing* — `<wam-slider>` tiers + bipolar fill + discrete `values="..."`, Channel Strip/Sequencer/Slicer/Looper numeric inputs → `<wam-slider>`, `.wam-check` toggle pills, 4px height grid (`20/24/28/32/44/60px`), button & tooltip unification, universal pointer/touch dropdown drag-scrub, and inline Lucide SVG icon system ([active/ui-normalization.md](active/ui-normalization.md)) |
| **Piano Roll UX & interaction improvements** | Medium | Direct click-and-drag note length drawing/resizing in `<wam-piano-roll>` ([piano-roll.js](../../src/web-audio/ui/piano-roll.js)) instead of relying only on the Length dropdown, expanded usable octave range above/below current cutoffs, hovered-row pitch highlighting, and hover tooltips on notes matching app tooltips — plus broader piano-roll workflow polish *(notes below under Piano Roll Improvements Notes)* |
| **Multi-touch UI control handling** | Medium | Proper simultaneous multi-finger interaction across touchscreen UI controls (knobs, faders, pads, selects, toggles) via independent `pointerId` tracking and touch-gesture hygiene; pairs with the UI component library page as a test playground *(notes below under Multi-Touch UI Controls Notes)* |
| **Multi-user jamming surface** | Future | Transport sync exists; see [../design-docs/sync-architecture.md](../design-docs/sync-architecture.md) for remaining phases |
| **npm package publication** | Low | Named module exports per instrument |

### Usage Feedback Notes (2026-12-05)

Follow-up topics captured from live Playground use — tackle next / discuss before implementation where noted:

1. **808 Kick/Bass musical mode (discuss first)**: Decide between always-pitched note tracking vs. a `Drum / Bass` mode toggle on `synth-808.js`, ensuring existing saved songs remain backward-compatible.
2. **Tracker & Sequence-Bank combos**: *Designed & Step 1 built (2026-12-10)* as Scenes & Arrangement — see [active/scenes-and-arrangement.md](active/scenes-and-arrangement.md).
3. **Randomize & Evolve discussion (discuss later)**: Notes-only randomize (`♪`) & step shift (`←`/`→`) shipped; revisit sequence randomizing & evolving in a dedicated conversation.

*(Completed 2026-12-05: minimal collapsed mobile strip hiding Remove/Rename/Volume while keeping Mute/Solo, all new-instrument FX dry/off by default without touching saved songs, sequencer step shift `←`/`→`, notes-only randomize `♪`, Collapsible `Seq` pills + `Steps`/`Compact`, Big Sound FX `fx-saturator` / `fx-punch` / `fx-width` / `MasterLimiter` drive, compact intrinsic-width flex flow, single-instrument JSON Copy/Paste, Launchkey 2-mode redesign + live 25-key play, New Effects Batch EQ / Ping-Pong Delay toggle / Phaser / Tremolo / Auto-Wah, lazy FX activation + Reverb IR cache + pooled waveform loop + batched $O(N)$ song loading, alternate `<wam-piano-roll>` view + step properties bar, zero-glitch frame-sliced live song loading + `AudioBuffer`/knob SVG caches, and unified Tracker + FX Reset + Playground session undo.)*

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

### UI Component Library & Icon System Notes (2026-12-16)

- **Dedicated component library / workbench page:** add a page or hash route (alongside `#playground-app`) that renders all UI components used in the instrument playground in one place (`<wam-knob>`, controls, selects, toggles, step sequencer, piano roll, FX unit, modals, Value HUD, toasts, etc.) across themes and states.
- **Visibility & normalization:** audit which components are used across which UIs, compare sizing/spacing/behavior side by side to normalize inconsistencies, and provide an isolated test bed for iterating on components (including testing multi-touch control behavior on touchscreen devices).
- **SVG icon system (replace emojis):** replace ad-hoc UI emoji glyphs with SVGs from an existing SVG icon library (e.g., Lucide, Tabler, Phosphor — select during planning) rather than hand-drawing custom icons.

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

### Humanization (remaining)

Per-instrument `swing` (`0–75%`), `jitter` (`±0–20 ms`), and `velVar` (`±0–20%`) are implemented in `PatternTrack`, `SequencerPanel` (`Humanize` knobs), and `static PARAMS` (group `seq`). Remaining optional enhancements:

- **Trigger delay**: a fixed per-instrument offset (push or drag).
- **Ghost notes**: quiet extra hits on inactive steps. (Pattern generation already has a `ghosts` decorator in `global/pattern-gen.js`, but it lowers probability on weak *active* steps; it doesn't add quiet hits.)
- **Accent drift**: accents migrate to neighboring steps every N bars (overlaps with Evolve, `global/evolver.js`).

### New effects

Scoped into 5 packets in [active/new-effects-batch.md](active/new-effects-batch.md): 3-band Parametric EQ (first in the FX chain), Ping-Pong mode for Delay, Stereo Phaser, BPM-synced Tremolo/Auto-Pan, and Auto-Wah (audio-rate envelope follower + LFO).

### Possible future instruments

Arpeggiator, Karplus-Strong pluck, melodic sampler, granular synth, standalone bitcrusher (currently only inside BlipFX), ring modulator.

### Production synth consolidation

`synth-poly.js` covers the polysynth goal (including stereo unison width, 12dB/24dB filter slope, pre-filter drive, and pitch transient envelope). Still open: wavetables via `PeriodicWave`, and presets that reproduce Mono/Pad/Acid before deciding whether to retire them.

### Live-Performance Hardening Notes (2026-12-22)

**Goal:** play a show in front of a crowd. Nothing degrades over a set, and anything that does go wrong recovers without a page refresh.

**Landed (pending testing):** removed tracks are freed (they used to pile up on every song switch); **● Health → Reset audio** rebuilds the output without a reload; the iOS output rebuilds itself after interruptions and device changes. See [RELIABILITY.md](../RELIABILITY.md) and [learnings/web-audio-dsp.md](../learnings/web-audio-dsp.md).

**Next, roughly in order:**

1. **Confirm the phone crackle fix.** On iPhone it starts when the screen sleeps during background playback. The output now rebuilds on wake, and **Setup → Background** turns the feature off. Check on the phone that waking clears it, and that it never starts with Background off.
2. **Cut the audio load.** Shared reverb returns ([tech debt #15](tech-debt-tracker.md)); stop rendering muted tracks (today they cost the same as audible ones). Set a load budget per song and show it.
3. **Latency setting.** `new AudioContext()` uses the smallest buffer. A "Stable / Responsive" choice (`latencyHint`) would trade jam latency for headroom, likely with Stable as the phone default.
4. **Rebuild the audio engine in place.** Recreate the AudioContext and reload the current song at the next bar, for faults a new output can't fix (wrong sample rate, NaN in a filter).
5. **Contain faults per track.** Detect NaN / runaway level on a channel, mute and rebuild that track only.
6. **Protect the clock.** Drive the sequencer tick from a Worker so a busy page can't delay notes.
7. **Automated soak test.** Hours of playback and song switches in headless Chrome, failing on node growth, underruns or late steps.
8. **Show mode.** Screen wake lock, confirm before leaving the page, no autosave / UI work that can stall playback, everything available offline.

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

## Reference libraries (study, don't depend on)

- [Tone.js](https://github.com/Tonejs/Tone.js): transport/scheduling, effect parameter ranges, `PluckSynth`
- [Tuna.js](https://github.com/Theodeus/tuna): readable effects (phaser, tremolo, Moog filter, bitcrusher)
- [SoundTouchJS](https://github.com/cutterbl/SoundTouchJS): WSOLA time-stretch/pitch-shift (LGPL) as a possible upgrade to the OLA worklets
