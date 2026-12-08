/**
 * CameraDirector — Hybrid camera controller supporting:
 *   - "director": slow architectural drift + crisp bar-count angle cuts + kick camera impulse
 *   - "orbit":    free OrbitControls with smooth damping
 *   - "locked":   fixed wide establishing framing
 */
import React, { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { computeAdaptiveFraming } from "./camera-framing.js";

export const CAMERA_MODES = Object.freeze(["director", "orbit", "locked"]);

const SHOTS = [
  { pos: [0, 3.1, 9.6], target: [0, 1.4, -0.5] },      // Wide front architectural establishing
  { pos: [-5.6, 2.2, 6.8], target: [0.4, 1.5, -0.8] }, // Low raking left diagonal
  { pos: [5.4, 4.4, 6.2], target: [-0.2, 1.3, -0.8] }, // Elevated right architectural angle
  { pos: [0.2, 1.3, 6.2], target: [0, 1.9, -1.2] },    // Dramatic low hero upward angle
  { pos: [-2.8, 6.6, 7.2], target: [0, 0.8, -0.8] },   // High overhead shadow geometry angle
];

export default function CameraDirector({
  bus,
  mode = "director",
  cutBars = 4,
  loopBars = 0,
  presets = SHOTS,
}) {
  const { camera, size } = useThree();
  const shotIndex = useRef(0);
  const lastCutBar = useRef(-1);
  const hasFramed = useRef(false);
  const desiredPos = useMemo(() => new THREE.Vector3(0, 3.1, 9.6), []);
  const desiredTarget = useMemo(() => new THREE.Vector3(0, 1.4, -0.5), []);
  const currentTarget = useMemo(() => new THREE.Vector3(0, 1.4, -0.5), []);

  useFrame((state, delta) => {
    const aspect = size.height > 0 ? size.width / size.height : 16 / 9;
    const { fovDeg, distanceScale } = computeAdaptiveFraming(aspect, 42);
    if (camera.isPerspectiveCamera) {
      if (!hasFramed.current) {
        camera.fov = fovDeg;
        camera.updateProjectionMatrix();
      } else if (Math.abs(camera.fov - fovDeg) > 0.05) {
        camera.fov = THREE.MathUtils.lerp(camera.fov, fovDeg, 1 - Math.exp(-delta * 7));
        camera.updateProjectionMatrix();
      }
    }

    if (mode === "orbit") {
      hasFramed.current = true;
      return;
    }

    const shots = presets.length ? presets : SHOTS;
    const safeLoop = Math.max(0, Math.round(Number(loopBars) || 0));
    const wrappedBar = safeLoop > 0 ? (((bus.clock.bar % safeLoop) + safeLoop) % safeLoop) : bus.clock.bar;
    const loopPhase = safeLoop > 0 ? (wrappedBar + (bus.clock.barPhase ?? 0)) / safeLoop : null;

    if (mode === "director") {
      const interval = Math.max(1, Number(cutBars) || 4);
      if (safeLoop > 0) {
        shotIndex.current = Math.floor(wrappedBar / interval) % shots.length;
      } else if (bus.clock.playing && bus.clock.downbeat && wrappedBar !== lastCutBar.current && wrappedBar % interval === 0) {
        lastCutBar.current = wrappedBar;
        shotIndex.current = (shotIndex.current + 1) % shots.length;
      }
    } else {
      shotIndex.current = 0;
    }

    const shot = shots[shotIndex.current % shots.length];
    const t = state.clock.elapsedTime;
    const kick = bus.evalRule("kick");
    const drift = mode === "director"
      ? (loopPhase != null ? Math.sin(loopPhase * Math.PI * 2) * 0.55 : Math.sin(t * 0.28) * 0.55)
      : 0;
    const impulseZ = -kick * 0.22;

    const rawX = shot.pos[0] + drift;
    const rawY = shot.pos[1] + kick * 0.06;
    const rawZ = shot.pos[2] + impulseZ;
    desiredTarget.set(shot.target[0], shot.target[1], shot.target[2]);
    desiredPos.set(
      desiredTarget.x + (rawX - desiredTarget.x) * distanceScale,
      desiredTarget.y + (rawY - desiredTarget.y) * distanceScale,
      desiredTarget.z + (rawZ - desiredTarget.z) * distanceScale,
    );

    if (!hasFramed.current) {
      camera.position.copy(desiredPos);
      currentTarget.copy(desiredTarget);
      hasFramed.current = true;
    } else {
      const damp = mode === "director" ? 1 - Math.exp(-delta * 3.8) : 1 - Math.exp(-delta * 6);
      camera.position.lerp(desiredPos, damp);
      currentTarget.lerp(desiredTarget, damp);
    }
    camera.lookAt(currentTarget);
  });

  if (mode === "orbit") {
    return <OrbitControls enableDamping dampingFactor={0.07} target={[0, 1.4, -0.5]} maxPolarAngle={Math.PI * 0.49} />;
  }
  return null;
}
