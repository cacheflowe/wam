# wam

Web Audio Music: a browser instrument library and playground. It includes synths, drums, samplers, effects, a multi-pattern step sequencer, and MIDI hardware support (Launch Control XL, Launchpad Mini MK3). It's built on the Web Audio API and vanilla Web Components, with no framework and no TypeScript.

Live at: https://wam-4tg.pages.dev/

## Quick start

```sh
npm install           # install dev tooling (also runs the agent-config sync via postinstall)
npm run dev           # Vite dev server at https://localhost:8005 (self-signed cert via @vitejs/plugin-basic-ssl)
npm test              # Vitest, single run
```

| Script | What it does |
|---|---|
| `npm run dev` | Dev server: HTTPS, port 8005, `host: true` (reachable on the LAN for phone testing), COOP/COEP headers, dev-only preset-store (`/__wam/presets`), song-store (`/__wam/songs`) and media-store (`/__wam/media/video`) endpoints |
| `npm run build` | Production bundle → `dist/` (bundles only local samples referenced by `src/data/songs/*.json` via `vite-plugins/wam-song-samples.js`) |
| `npm run preview` | Serve `dist/` locally. The COOP/COEP headers are set only under `server` in `vite.config.js`, not `preview`, so worklet features may not behave as in dev |
| `npm test` / `npm run test:watch` / `npm run test:coverage` | Vitest: run once / watch / with coverage |
| `npm run update-libs` | Upgrade all deps to latest (npm-check-updates + install); run `npm audit` after |
| `npm run ai-sync` / `npm run ai-watch` | Regenerate agent config (CLAUDE.md, AGENTS.md, skills) from `.ai/` |

**Headers:** AudioWorklet and SharedArrayBuffer need cross-origin isolation (`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`). Dev sets them in `vite.config.js`, and production sets them in `public/_headers`. Keep both in any deployment.

**Audio:** browsers start the `AudioContext` suspended, so press Play or tap something first.

## Apps

Routed by hash in `src/site/app.js`:
- `#playground-app`: the main instrument playground
- `#preset-lab`: dedicated sound & preset curator (`Gen 8` / `Breed 8`, section locks, tag browser, repo JSON save & toss)
- `#generative-music`
- `#generative-music-plants`
- `#generative-ambient`
- `#preset-lab&inst=vocoder`: the Vocoder on the Preset Lab's source bench (was `#vocoder-app`, which still opens it)
- `#launch-control-xl-app`

## Docs

| Start with | For |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Layers, directory map, playback flow |
| [docs/DESIGN.md](docs/DESIGN.md) | Principles and design decisions |
| [docs/BACKEND.md](docs/BACKEND.md) / [docs/FRONTEND.md](docs/FRONTEND.md) | Engine reference / Controls and UI reference |
| [docs/INTEGRATION.md](docs/INTEGRATION.md) | Using the library from another app |
| [docs/RELIABILITY.md](docs/RELIABILITY.md) | Failure modes, security, deployment |
| [docs/README.md](docs/README.md) | Full docs index |

AI coding agents: see `CLAUDE.md` / `AGENTS.md`, which are generated from `.ai/`.

## Inspo

Web libraries

- https://cuelume-site.pages.dev/ - UI sounds
- https://haptics.lochie.me/ - haptics

Web instruments

- WebMIDI
- https://github.com/Tonejs/Tone.js
- https://git.gay/heydon/hyperblam
- https://synth.playtronica.com/
- https://www.websynths.com/
- https://github.com/stuartmemo/qwerty-hancock
- https://bs.stranno.su/drone-ambient-noise-synthesizer/
