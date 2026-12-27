# Docs Index

Start with [ARCHITECTURE.md](ARCHITECTURE.md), then [DESIGN.md](DESIGN.md). AI agents: load the `wam-orientation` skill first (`.ai/skills/wam-orientation.md`).

## Core
| Doc | Covers |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Layers, playback flow (Clock → PatternTrack → instrument → Channel → master), directory map, data ownership |
| [DESIGN.md](DESIGN.md) | Principles and design decisions: the "why" |
| [BACKEND.md](BACKEND.md) | Engine reference: instruments, FX, param schema, presets, sound design, pattern engine, adding an instrument |
| [FRONTEND.md](FRONTEND.md) | Controls and UI: components, Controls contract, channel strip, CSS/Pico, input and learn, persistence, share links |
| [INTEGRATION.md](INTEGRATION.md) | Using the library from another app (SongPlayer, manual wiring) |
| [RELIABILITY.md](RELIABILITY.md) | Failure modes, security and deployment headers, PWA kill switch |

## Design decisions
- [design-docs/event-driven-control.md](design-docs/event-driven-control.md): all control flows through element events
- [design-docs/sync-architecture.md](design-docs/sync-architecture.md): AppStore / Oversite sync (to be renamed from `event-migration-plan.md`)

## Plans
- [exec-plans/roadmap.md](exec-plans/roadmap.md): vision and open backlog
- [exec-plans/tech-debt-tracker.md](exec-plans/tech-debt-tracker.md)
- [exec-plans/active/](exec-plans/active/): in-flight plans (architecture refactor, jammable playground, tracker mode, scenes & arrangement, auto-arrange, instrument scope, video slicer, media tools, jam surfaces, track LFOs, UI normalization, lazy panels, granular sound design)
- [exec-plans/completed/](exec-plans/completed/): finished plans (percussion variety, undo & sequencer UI, IndexedDB storage, big sound FX, MIDI UI & Launchkey, new effects batch, seq section toggles)
- [exec-plans/completed/roadmap-completed.md](exec-plans/completed/roadmap-completed.md): archive of shipped roadmap items

## References
- [references/audio-routing.md](references/audio-routing.md): buses, sidechain
- [references/performance-stream.md](references/performance-stream.md): wire contract for external visualizers
- [references/visualizer.md](references/visualizer.md): visualizer system
- [references/launch-control-xl.md](references/launch-control-xl.md), [references/launchpad-mini-mk3.md](references/launchpad-mini-mk3.md), [references/launchkey-mini-mk3.md](references/launchkey-mini-mk3.md): hardware maps
- [references/loop-player.md](references/loop-player.md): loop player behavior
- [references/loading-media.md](references/loading-media.md): loading audio & video into instruments (library folders, drop, LOAD, paste), limits, where files are stored

## Testing
- [testing/midi-input-and-led-testing.md](testing/midi-input-and-led-testing.md), [testing/lcxl-performance-walkthrough.md](testing/lcxl-performance-walkthrough.md): manual hardware checklists
- [testing/media-loading-walkthrough.md](testing/media-loading-walkthrough.md): manual checklist for loading audio & video files
- Automated tests: `npm test` (Vitest, `tests/`)

## Learnings (debugging log)
[learnings/](learnings/) records hard-won fixes as Symptom → Root cause → Fix. **Read it before debugging; add to it after solving anything non-obvious.**
- [learnings/browser-storage.md](learnings/browser-storage.md)
- [learnings/build-and-tooling.md](learnings/build-and-tooling.md)
- [learnings/testing.md](learnings/testing.md)
- [learnings/web-audio-dsp.md](learnings/web-audio-dsp.md)
- [learnings/web-component-controls.md](learnings/web-component-controls.md)
