/**
 * BassRibbon — Architectural colonnade of 16 slender monochrome columns (InstancedMesh)
 * synced to sequencer steps 0–15, rising with MIDI pitch and popping emissive caps on triggers.
 */
import React, { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

const COL_COUNT = 16;

export default function BassRibbon({
  bus,
  slotId = null,
  instrumentType = "acid",
  color = "#88ff00",
  position = [0, 0, -2.8],
}) {
  const meshRef = useRef();
  const stepEnergies = useMemo(() => new Float32Array(COL_COUNT), []);
  const stepPitches = useMemo(() => new Float32Array(COL_COUNT).fill(0.35), []);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const popColor = useMemo(() => new THREE.Color(color), [color]);
  const darkCol = useMemo(() => new THREE.Color("#1e222d"), []);
  const accentWhite = useMemo(() => new THREE.Color("#f8fafc"), []);
  const tmpColor = useMemo(() => new THREE.Color(), []);
  const lastHits = useRef(0);

  useFrame((_, delta) => {
    const sig = (slotId != null ? bus.getSignalForSlot(slotId) : null) || bus.getSignalForType(instrumentType);
    const hits = sig?.hitCount ?? 0;

    if (hits !== lastHits.current) {
      lastHits.current = hits;
      const stepIdx = ((sig?.step ?? bus.clock.step) % COL_COUNT + COL_COUNT) % COL_COUNT;
      stepEnergies[stepIdx] = Math.max(stepEnergies[stepIdx], Math.min(1.4, 0.4 + (sig?.velocity ?? 0.8)));
      if (sig?.normalizedPitch != null) {
        stepPitches[stepIdx] = sig.normalizedPitch;
      }
    }

    const mesh = meshRef.current;
    if (!mesh) return;
    const decay = Math.exp(-delta * 6.5);
    const curStep = bus.clock.step % COL_COUNT;

    for (let i = 0; i < COL_COUNT; i++) {
      stepEnergies[i] *= decay;
      const e = stepEnergies[i];
      const h = 0.28 + stepPitches[i] * 2.1 + e * 1.45;
      const x = (i - (COL_COUNT - 1) / 2) * 0.46;
      dummy.position.set(x, h / 2, 0);
      dummy.scale.set(1, h, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      const isCurrent = bus.clock.playing && i === curStep;
      tmpColor.copy(darkCol).lerp(popColor, Math.min(1, e * 1.1));
      if (isCurrent) tmpColor.lerp(accentWhite, 0.45);
      mesh.setColorAt(i, tmpColor);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });

  return (
    <group position={position}>
      <instancedMesh ref={meshRef} args={[null, null, COL_COUNT]} castShadow receiveShadow>
        <boxGeometry args={[0.26, 1, 0.26]} />
        <meshStandardMaterial color="#ffffff" roughness={0.42} metalness={0.55} />
      </instancedMesh>
    </group>
  );
}
