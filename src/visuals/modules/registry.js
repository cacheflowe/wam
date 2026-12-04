/**
 * Visual Module Registry — maps modular R3F instrument components to `wam`
 * instrument types (`kick`, `snare`, `hihat`, `acid`, `pad`, `sampler`, etc.).
 */
import KickMonolith from "./KickMonolith.jsx";
import SnareShards from "./SnareShards.jsx";
import HiHatSparks from "./HiHatSparks.jsx";
import BassRibbon from "./BassRibbon.jsx";
import HarmonicRings from "./HarmonicRings.jsx";
import SamplerGlyphs from "./SamplerGlyphs.jsx";
import AngularSwarm from "./AngularSwarm.jsx";

export const VISUAL_MODULES = Object.freeze([
  {
    id: "kick-monolith",
    label: "Kick Monolith",
    description: "Matte obsidian monolith with razor slit, floor shockwaves, and surging shadow light",
    defaultTypes: ["kick", "sampler-kicks"],
    component: KickMonolith,
  },
  {
    id: "snare-shards",
    label: "Snare Shards",
    description: "Snap-rotating architectural plates with sharp rim flashes",
    defaultTypes: ["snare", "sampler-snares"],
    component: SnareShards,
  },
  {
    id: "hihat-sparks",
    label: "Hi-Hat Halo",
    description: "Instanced orbital halo of vertical needles expanding on open hats",
    defaultTypes: ["hihat"],
    component: HiHatSparks,
  },
  {
    id: "bass-ribbon",
    label: "Pitch Colonnade",
    description: "16-column step array rising with MIDI pitch and active step glow",
    defaultTypes: ["acid", "bass808", "mono"],
    component: BassRibbon,
  },
  {
    id: "harmonic-rings",
    label: "Harmonic Gimbals",
    description: "Three orthogonal low-poly metallic rings driven by chords and bar pulses",
    defaultTypes: ["pad", "poly", "fm"],
    component: HarmonicRings,
  },
  {
    id: "sampler-glyphs",
    label: "Sampler Octahedrons",
    description: "Hovering monochrome octahedrons snapping orientation per trigger",
    defaultTypes: ["sampler", "sampler-hits", "blipfx"],
    component: SamplerGlyphs,
  },
  {
    id: "angular-swarm",
    label: "Angular Swarm",
    description: "56 micro-cuboids stepping along discrete 45°/90° lattice tracks to the beat",
    defaultTypes: [],
    component: AngularSwarm,
  },
]);

const byId = new Map(VISUAL_MODULES.map((m) => [m.id, m]));

export function getVisualModule(id) {
  return byId.get(id) ?? VISUAL_MODULES[0];
}

export function defaultModuleForInstrument(instrumentType) {
  const match = VISUAL_MODULES.find((m) => m.defaultTypes.includes(instrumentType));
  return match?.id ?? "sampler-glyphs";
}
