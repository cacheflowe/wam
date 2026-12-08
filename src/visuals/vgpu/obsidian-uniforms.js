/**
 * Obsidian Glass (`vgpu`) — Pure-JS per-frame uniform & camera state packer.
 * Translates VisualBus envelopes, MirrorGate state, CameraDirector modes,
 * material inversion modes, and FxRack config into the 9 vec4f ObsidianParams layout.
 */

import { computeAdaptiveFraming } from "../camera/camera-framing.js";

const DIRECTOR_SHOTS = [
  { pos: [0, 2.25, 8.2], target: [0, 1.85, 0], fov: 42 },
  { pos: [6.4, 3.35, 5.2], target: [0, 1.85, 0], fov: 40 },
  { pos: [-5.4, 0.85, 4.9], target: [0, 1.95, 0], fov: 46 },
  { pos: [1.3, 6.2, 4.5], target: [0, 1.8, 0], fov: 38 },
  { pos: [-4.6, 2.55, -5.8], target: [0, 1.85, 0], fov: 43 },
];

function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function hexToLinearRgb(hex) {
  if (typeof hex !== "string") return [0.95, 0.96, 1.0];
  let clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3) {
    clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
  }
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [0.95, 0.96, 1.0];
  const n = parseInt(clean, 16);
  const srgb = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  return srgb.map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
}

export function createInitialObsidianUniforms() {
  return {
    camPos: [0, 2.25, 8.2, (42 * Math.PI) / 180],
    camTarget: [0, 1.85, 0, 0],
    resolution: [1280, 720, 1280 / 720, 0],
    rhythm: [0, 0, 0, 0],
    drums: [0, 0, 0, 0.016],
    synth: [0, 0, 0, 0],
    accent: [0.95, 0.96, 1.0, 0],
    postA: [0, 0, 0, 0],
    postB: [0.45, 0.0005, 0.06, 0.72],
  };
}

export function createCameraState() {
  return {
    shotIndex: 0,
    lastCutBucket: -1,
    pos: [0, 2.25, 8.2],
    target: [0, 1.85, 0],
    fovDeg: 42,
    orbitAngle: 0,
    toonMix: 0,
    accentColor: "#f8fafc",
    accentFlash: 0,
    lastStepSeen: -1,
    initialized: false,
  };
}

/**
 * Compute uniform struct values matching WGSL `ObsidianParams` verbatim.
 */
export function packObsidianUniforms(
  bus,
  {
    timeSec = 0,
    dt = 0.016,
    width = 1280,
    height = 720,
    materialMode = "auto",
    cameraMode = "director",
    cutBars = 4,
    fxConfig = {},
    mirrorState = null,
    camState = null,
    loopBars = 0,
  } = {},
) {
  const state = camState || createCameraState();
  const safeW = Math.max(1, Number(width) || 1280);
  const safeH = Math.max(1, Number(height) || 720);
  const clampedDt = Math.max(0.001, Math.min(0.05, Number(dt) || 0.016));

  const kick = bus?.evalRule("kick") ?? 0;
  const snare = bus?.evalRule("snare") ?? 0;
  const hihat = bus?.evalRule("hihat") ?? 0;
  const bass = bus?.evalRule("bass") ?? 0;
  const pad = bus?.evalRule("pad") ?? 0;
  const sampler = bus?.evalRule("sampler") ?? 0;

  const beatPhase = bus?.clock?.beatPhase ?? 0;
  const barPhase = bus?.clock?.barPhase ?? 0;
  const step = bus?.clock?.step ?? 0;
  const bar = bus?.clock?.bar ?? 0;
  const safeLoop = Math.max(0, Math.round(Number(loopBars) || 0));
  const wrappedBar = safeLoop > 0 ? (((bar % safeLoop) + safeLoop) % safeLoop) : bar;
  const loopPhase = safeLoop > 0 ? (wrappedBar + barPhase) / safeLoop : null;

  // Camera tracking matching CameraDirector modes
  const bucket = Math.floor(wrappedBar / Math.max(1, cutBars));
  if (cameraMode === "director" && bucket !== state.lastCutBucket) {
    state.lastCutBucket = bucket;
    state.shotIndex = bucket % DIRECTOR_SHOTS.length;
  }

  let goalPos;
  let goalTarget = [0, 1.85, 0];
  let goalFov = 42;
  if (cameraMode === "orbit") {
    state.orbitAngle += clampedDt * (0.14 + bass * 0.25);
    const radius = 7.8 - kick * 0.4;
    goalPos = [
      Math.cos(state.orbitAngle) * radius,
      2.2 + Math.sin(state.orbitAngle * 0.65) * 0.9,
      Math.sin(state.orbitAngle) * radius,
    ];
    goalFov = 43;
  } else if (cameraMode === "locked") {
    goalPos = [0, 2.25, 8.2];
    goalFov = 42;
  } else {
    const shot = DIRECTOR_SHOTS[state.shotIndex % DIRECTOR_SHOTS.length];
    const drift = loopPhase != null ? loopPhase * Math.PI * 2 : timeSec * 0.14;
    goalPos = [
      shot.pos[0] + Math.sin(drift) * 0.35,
      shot.pos[1] + Math.cos(drift * 0.7) * 0.2,
      shot.pos[2] - kick * 0.32,
    ];
    goalTarget = shot.target;
    goalFov = shot.fov - kick * 2.2;
  }

  const { fovDeg: framedFov, distanceScale } = computeAdaptiveFraming(safeW / safeH, goalFov);
  goalFov = framedFov;
  goalPos = [
    goalTarget[0] + (goalPos[0] - goalTarget[0]) * distanceScale,
    goalTarget[1] + (goalPos[1] - goalTarget[1]) * distanceScale,
    goalTarget[2] + (goalPos[2] - goalTarget[2]) * distanceScale,
  ];

  if (!state.initialized) {
    state.pos[0] = goalPos[0];
    state.pos[1] = goalPos[1];
    state.pos[2] = goalPos[2];
    state.target[0] = goalTarget[0];
    state.target[1] = goalTarget[1];
    state.target[2] = goalTarget[2];
    state.fovDeg = goalFov;
    state.initialized = true;
  } else {
    const damp = 1 - Math.exp(-clampedDt * 4.5);
    state.pos[0] = lerp(state.pos[0], goalPos[0], damp);
    state.pos[1] = lerp(state.pos[1], goalPos[1], damp);
    state.pos[2] = lerp(state.pos[2], goalPos[2], damp);
    state.target[0] = lerp(state.target[0], goalTarget[0], damp);
    state.target[1] = lerp(state.target[1], goalTarget[1], damp);
    state.target[2] = lerp(state.target[2], goalTarget[2], damp);
    state.fovDeg = lerp(state.fovDeg, goalFov, damp);
  }

  // Material inversion: Glossy Obsidian & Smoked Glass <-> Dark Toon
  const targetToon =
    materialMode === "toon" ? 1 : materialMode === "glossy" ? 0 : Math.floor(bar / 4) % 2 === 1 ? 1 : 0;
  state.toonMix = lerp(state.toonMix, targetToon, 1 - Math.exp(-clampedDt * 9));

  // Restrained rare color accent tracking the hottest active slot
  let bestEnergy = 0.55;
  let bestColor = null;
  if (bus?.slots) {
    for (const s of bus.slots) {
      const env = bus.getSignalForSlot(s.id ?? `slot:${s.slot}`);
      if (env && env.energy > bestEnergy && s.color) {
        bestEnergy = env.energy;
        bestColor = s.color;
      }
    }
  }
  if (bestColor && (kick > 0.75 || snare > 0.75 || sampler > 0.75)) {
    state.accentColor = bestColor;
    state.accentFlash = Math.min(1, Math.max(state.accentFlash, bestEnergy * 0.95));
  }
  state.accentFlash *= Math.exp(-clampedDt * 7.5);
  const accentRgb = hexToLinearRgb(state.accentColor);

  // Shared FxRack evaluation
  const evalFx = (cfg, cap = 1) => {
    if (!cfg?.enabled) return 0;
    const m = bus ? bus.evalRule(cfg.rule || "none") : 0;
    return Math.max(0, Math.min(cap, (cfg.base ?? 0) + m * (cfg.amount ?? 0)));
  };

  const bloomAmount = evalFx(fxConfig.bloom, 2.5);
  const chromaAmount = evalFx(fxConfig.chromatic, 0.02);
  const noiseAmount = evalFx(fxConfig.noise, 0.35);
  const exclusionAmount = evalFx(fxConfig.exclusion, 1.0);
  const exclusionMode = fxConfig.exclusion?.mode === "difference" ? 1 : 0;
  const vignetteAmount = evalFx(fxConfig.vignette, 1.3);

  const mirrorEnabled = fxConfig.mirror?.enabled;
  const mirrorAxis = mirrorEnabled ? (mirrorState?.axis ?? 0) : 0;
  const mirrorFlip = mirrorEnabled ? (mirrorState?.flip ?? 0) : 0;

  return {
    camPos: [state.pos[0], state.pos[1], state.pos[2], (state.fovDeg * Math.PI) / 180],
    camTarget: [state.target[0], state.target[1], state.target[2], timeSec],
    resolution: [safeW, safeH, safeW / safeH, state.toonMix],
    rhythm: [beatPhase, barPhase, step, bar],
    drums: [kick, snare, hihat, clampedDt],
    synth: [bass, pad, sampler, Math.min(2, kick + snare + hihat * 0.6 + bass * 0.5 + pad * 0.4)],
    accent: [accentRgb[0], accentRgb[1], accentRgb[2], state.accentFlash],
    postA: [mirrorAxis, mirrorFlip, exclusionAmount, exclusionMode],
    postB: [bloomAmount, chromaAmount, noiseAmount, vignetteAmount],
  };
}
