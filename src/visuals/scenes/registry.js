/**
 * Scene Presets Registry — swappable full 3D stages composing lighting, geometry,
 * camera presets, shaders, and instrument module ensembles.
 */
import ObsidianCore from "./ObsidianCore.jsx";
import MonolithStage from "./MonolithStage.jsx";
import ShadowGrid from "./ShadowGrid.jsx";
import VoidCorridor from "./VoidCorridor.jsx";

export const SCENE_PRESETS = Object.freeze([
  {
    id: "obsidian-core",
    label: "Obsidian Core",
    hotkey: "1",
    engine: "r3f",
    description: "Center-clustered physics, glossy/toon inversion, 45/90/180 planes & Exclusion blend",
    component: ObsidianCore,
  },
  {
    id: "monolith-stage",
    label: "Monolith Stage",
    hotkey: "2",
    engine: "r3f",
    description: "Stark raking shadows across obsidian architectural floor & backdrop",
    component: MonolithStage,
  },
  {
    id: "shadow-grid",
    label: "Shadow Grid",
    hotkey: "3",
    engine: "r3f",
    description: "Custom GLSL horizon grid + bar-synced rotating spotlight shadows",
    component: ShadowGrid,
  },
  {
    id: "void-corridor",
    label: "Void Corridor",
    hotkey: "4",
    engine: "r3f",
    description: "Advancing monochrome portal arches synced to tempo and bar phase",
    component: VoidCorridor,
  },
  {
    id: "obsidian-vgpu",
    label: "Obsidian Glass",
    hotkey: "5",
    engine: "vgpu",
    description: "WebGPU raymarched obsidian & smoked-glass refraction, 2048 GPU compute angular shards, Mirror & Exclusion",
    loader: () => import("../vgpu/scenes/obsidian-glass.js"),
  },
]);

const byId = new Map(SCENE_PRESETS.map((s) => [s.id, s]));

export function getScenePreset(id) {
  return byId.get(id) ?? SCENE_PRESETS[0];
}
