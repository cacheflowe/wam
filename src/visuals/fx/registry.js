/**
 * Modular Post-FX Rack definitions + default trigger / musical-count bindings.
 */

export const FX_DEFINITIONS = Object.freeze([
  {
    id: "bloom",
    label: "Bloom",
    description: "Selective HDR glow on color-pop slits and specular accents",
    defaultEnabled: true,
    defaultBase: 0.45,
    min: 0,
    max: 2.5,
    step: 0.05,
    defaultRule: "kick",
    defaultAmount: 1.15,
  },
  {
    id: "chromatic",
    label: "Chromatic Aberration",
    description: "Sharp RGB edge split driven by transients or snares",
    defaultEnabled: true,
    defaultBase: 0.0004,
    min: 0,
    max: 0.006,
    step: 0.0002,
    defaultRule: "snare",
    defaultAmount: 0.0035,
  },
  {
    id: "glitch",
    label: "Digital Glitch",
    description: "Micro-frame tear bursts triggered on musical bar counts",
    defaultEnabled: false,
    defaultBase: 0,
    min: 0,
    max: 1,
    step: 0.05,
    defaultRule: "every4Bars",
    defaultAmount: 0.8,
  },
  {
    id: "noise",
    label: "Film Grain",
    description: "Subtle monochrome sensor texture",
    defaultEnabled: true,
    defaultBase: 0.06,
    min: 0,
    max: 0.3,
    step: 0.01,
    defaultRule: "none",
    defaultAmount: 0.08,
  },
  {
    id: "exclusion",
    label: "Exclusion / Diff Layer",
    description: "Sharp 45/90/180 geometric planes composited via Exclusion or Difference blend",
    defaultEnabled: true,
    defaultBase: 0,
    min: 0,
    max: 1,
    step: 0.05,
    defaultRule: "snare",
    defaultAmount: 0.95,
    modes: ["exclusion", "difference"],
    defaultMode: "exclusion",
  },
  {
    id: "mirror",
    label: "Mirror Axis",
    description: "Random horizontal, vertical, or 4-quadrant mirror gated for N beats",
    defaultEnabled: true,
    defaultBase: 0.55,
    min: 0,
    max: 1,
    step: 0.05,
    baseLabel: "Chance",
    defaultRule: "every2Bars",
    defaultAmount: 2,
    amountMin: 1,
    amountMax: 8,
    amountStep: 1,
    amountLabel: "Beats",
    modes: ["random", "horizontal", "vertical", "quad"],
    defaultMode: "random",
  },
  {
    id: "vignette",
    label: "Vignette",
    description: "Theatrical dark edge framing",
    defaultEnabled: true,
    defaultBase: 0.72,
    min: 0,
    max: 1.2,
    step: 0.05,
    defaultRule: "none",
    defaultAmount: 0.25,
  },
]);

export function createDefaultFxConfig() {
  const out = {};
  for (const def of FX_DEFINITIONS) {
    out[def.id] = {
      enabled: def.defaultEnabled,
      base: def.defaultBase,
      rule: def.defaultRule,
      amount: def.defaultAmount,
      ...(def.modes ? { mode: def.defaultMode ?? def.modes[0] } : {}),
    };
  }
  return out;
}
