# Visualizer Apps (`#visuals-app` & `#hud-visuals-app`)

Visuals run in standalone hash-routed apps separated from the Instrument Playground (the legacy embedded p5 `<wam-visualizer>` / `WamAnalysisBus` / `sketches/` drawer inside Playground has been removed). Both visualizer apps are driven by the [Performance Stream](performance-stream.md) (`VisualBus`, `VisualSyncAdapter`, and `MockPerformanceSimulator`) and share the collapsible `<wam-visual-hud>` (`[src/visuals/ui/visual-hud.js](../../src/visuals/ui/visual-hud.js)`) + `<wam-visual-sync-panel>` (`[src/visuals/ui/visual-sync-panel.js](../../src/visuals/ui/visual-sync-panel.js)`) Web Component controls (`Stream`, `Sim`, manual pads, live event log, and fullscreen/visibility toggles).

## 1. 3D Stage (`#visuals-app`)

Lazy-loaded React Three Fiber / Three.js + experimental WebGPU (`vgpu`) visual synthesizer stage in [src/app/visuals-app.js](../../src/app/visuals-app.js) and [src/visuals/mount.jsx](../../src/visuals/mount.jsx).
- **Signal Engine** ([src/visuals/engine/visual-bus.js](../../src/visuals/engine/visual-bus.js)): translates `trigger`, `param.change`, `transport.beat`, and `instruments.list` into per-slot envelopes, continuous beat/bar phases, and declarative modulation rules.
- **Sync & Simulation**: [src/visuals/engine/sync-adapter.js](../../src/visuals/engine/sync-adapter.js) connects as an Observer (`BroadcastChannel` or Oversite WebSocket) without altering Playground Host settings; [src/visuals/engine/mock-simulator.js](../../src/visuals/engine/mock-simulator.js) runs an offline 16th-note groove with Acid filter sweeps for standalone development.

## 2. HTML Glitchy Data HUD (`#hud-visuals-app` / `#hud-visuals`)

Pure HTML/CSS/SVG full-screen telemetry & visual app in [src/app/hud-visuals.js](../../src/app/hud-visuals.js) with zero React/Three.js dependencies:
- **Subdivided beat-morphing grid** ([src/visuals/hud/hud-layout.js](../../src/visuals/hud/hud-layout.js)): sharp-edged instrument tiles stretching smoothly with beat phase and switching architectural subdivision presets on a 2-bar morph cadence (`ASYM-LEFT`, `PANORAMA`, `BENTO-X`, `BARCODE`, `CROSS-SPLIT`, `FOCUS-LOCK`).
- **Per-instrument animated doodads** ([src/visuals/hud/instrument-doodads.js](../../src/visuals/hud/instrument-doodads.js)): technical SVG graphics driven by triggers and `param.change` — e.g. the Acid duck (`acid`) opens its beak to quack on hits and crouches lower when filter `cutoff` drops; plus `piston`, `burst`, `cymbal`, `wave`, and `radar` doodads for other instrument families.
- **Full-bleed canvas with shared toggleable HUD (`[D]`/`[H]`)**: defaults to **Monolith + Chroma** (`chroma`), `2bar` morph cadence, and blend overlays off (`Blend Overlays: OFF`), placing layout/appearance settings alongside Stream sync and Sim controls inside `<wam-visual-hud>`.
