# wam — Web Audio Instrument Library

Browser-based synthesizer toolkit: instruments, effects, and UI controls built on the Web Audio API and Web Components. The audio engine has no runtime dependencies (except Mediabunny, imported on demand by the Video Slicer to decode clips); the visualizer uses p5 and multi-client sync uses oversite.

## Quick Start

```sh
npm install        # install Vite dev tooling
npm run dev        # start dev server at https://localhost:8005 (self-signed cert via basicSsl)
npm test           # Vitest (npm run test:watch for watch mode)
npm run build      # production bundle → dist/
npm run preview    # serve the production build locally
npm run ai-sync    # regenerate CLAUDE.md / AGENTS.md / skills from .ai/
npm run update-libs # update all dependencies to latest
```

## Key Directories

```
src/web-audio/     # instruments, effects, UI controls, utilities (the library)
src/css/           # PicoCSS base + global styles
src/site/          # app entry point and site-level components
src/app/           # apps (playground, preset-lab, visuals-app, generative, vocoder), routed by hash in src/site/app.js
src/visuals/       # 3D WebGPU/R3F visuals scenes, modules, FX & Obsidian Glass shaders
src/data/songs/    # bundled song JSON
tests/             # Vitest (npm test); Web Audio mock in tests/setup.js
public/            # static assets (audio samples, images)
docs/              # all project documentation
.ai/skills/        # agent skill sources (synced to .claude/, .github/, .agents/)
```

## Environment Constraints

- **HTTPS / COOP+COEP**: AudioWorklet and SharedArrayBuffer need a secure context. The dev server sets `Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy: require-corp` (see `vite.config.js`). Keep these headers in any deployment.
- **User gesture**: Browsers suspend AudioContext on creation. Always call `ctx.resume()` inside a user interaction handler before producing audio.
- **ES modules only**: All files use `import`/`export`. No CommonJS.
- **No TypeScript**: Vanilla JS only.
- **No frameworks**: Vanilla Web Components (`HTMLElement`), no React/Vue/Svelte.
- **AudioWorklet paths**: Worklet scripts must be loaded via `addModule(url)` with a resolvable URL. In Vite, use `new URL('./file.worklet.js', import.meta.url).href`.

## Architecture

See [ARCHITECTURE.md](docs/ARCHITECTURE.md) for system context, audio graph, and domain boundaries.

## Docs Index

Full index: [docs/README.md](docs/README.md).

| Topic | File |
|---|---|
| Layers, directory map, playback flow | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Design principles & decisions (the "why") | [docs/DESIGN.md](docs/DESIGN.md) |
| Audio engine, instruments, adding an instrument | [docs/BACKEND.md](docs/BACKEND.md) |
| Controls / UI components, persistence | [docs/FRONTEND.md](docs/FRONTEND.md) |
| Using the library from another app | [docs/INTEGRATION.md](docs/INTEGRATION.md) |
| Failure modes, security, deployment, PWA | [docs/RELIABILITY.md](docs/RELIABILITY.md) |
| Event-driven control / sync architecture | [docs/design-docs/](docs/design-docs/) |
| Roadmap / active plans / tech debt | [docs/exec-plans/](docs/exec-plans/) |
| Hardware maps, routing, performance stream, visualizer | [docs/references/](docs/references/) |
| Debugging log | [docs/learnings/](docs/learnings/) |

## Start Here (agents)

- **[.ai/skills/wam-orientation.md](.ai/skills/wam-orientation.md)**: load first. Layers, the playback loop, audio routing, registry, state, events, and where to look for what.
- **[.ai/skills/wam-controls-and-params.md](.ai/skills/wam-controls-and-params.md)**: the recipe for adding or changing instrument params, knobs, selects/toggles, presets, and serialization.
- **[.ai/skills/wam-add-instrument.md](.ai/skills/wam-add-instrument.md)**: a new instrument end to end (audio class, presets, Controls, registry, tests).
- **[.ai/skills/wam-add-effect.md](.ai/skills/wam-add-effect.md)**: effects, the FX chain/unit, worklets, sidechain.
- **[.ai/skills/wam-midi-hardware.md](.ai/skills/wam-midi-hardware.md)**: MIDI input, learn, commands, auto-map, LCXL / Launchpad drivers, LED output.
- Web Component conventions: [.ai/skills/oversite-web-components.md](.ai/skills/oversite-web-components.md) (wam uses light DOM; see the CSS notes in [docs/FRONTEND.md](docs/FRONTEND.md)).
