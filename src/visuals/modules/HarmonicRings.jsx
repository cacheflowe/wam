/**
 * HarmonicRings — Three concentric orthogonal brushed-steel square/polygonal torus
 * gimbals casting crisp shadows and glowing subtly along pitch & chord energy.
 */
import React, { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

export default function HarmonicRings({
  bus,
  slotId = null,
  instrumentType = "pad",
  color = "#aa88ff",
  position = [0, 2.2, 0],
}) {
  const ringRefs = useRef([]);
  const popColor = useMemo(() => new THREE.Color(color), [color]);

  useFrame((_, delta) => {
    const sig = (slotId != null ? bus.getSignalForSlot(slotId) : null) || bus.getSignalForType(instrumentType);
    const e = sig?.energy ?? 0;
    const pitch = sig?.normalizedPitch ?? 0.5;
    const barPulse = bus.pulses.downbeat * 0.15;

    const speeds = [0.18 + pitch * 0.25, -0.22 - pitch * 0.18, 0.12 + e * 0.5];
    for (let i = 0; i < 3; i++) {
      const mesh = ringRefs.current[i];
      if (!mesh) continue;
      mesh.rotation.x += delta * speeds[i] * (i === 0 ? 1 : 0.6);
      mesh.rotation.y += delta * speeds[(i + 1) % 3] * (1 + e * 0.8);
      const s = 1 + e * (0.08 + i * 0.04) + barPulse * 0.06;
      mesh.scale.setScalar(s);
      if (mesh.material) {
        mesh.material.emissive.copy(popColor);
        mesh.material.emissiveIntensity = 0.05 + e * (i === 1 ? 1.8 : 0.9);
      }
    }
  });

  return (
    <group position={position}>
      {[1.55, 2.15, 2.8].map((r, idx) => (
        <mesh
          key={r}
          ref={(el) => (ringRefs.current[idx] = el)}
          rotation={[idx * 0.7, idx * 1.1, 0]}
          castShadow
        >
          <torusGeometry args={[r, 0.025, 4, idx === 0 ? 6 : 8]} />
          <meshStandardMaterial color="#33394a" roughness={0.28} metalness={0.82} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}
