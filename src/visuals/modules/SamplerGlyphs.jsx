/**
 * SamplerGlyphs — Pair of minimalist hovering geometric octahedrons & wireframe frames
 * that snap orientation and pop crisp edges on sampler / blipfx hits.
 */
import React, { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

const GLYPH_COUNT = 4;

export default function SamplerGlyphs({
  bus,
  slotId = null,
  instrumentType = "sampler",
  color = "#ff88aa",
  position = [3.2, 1.6, -0.5],
}) {
  const glyphRefs = useRef([]);
  const snapRot = useRef(0);
  const lastHits = useRef(0);
  const popColor = useMemo(() => new THREE.Color(color), [color]);

  const offsets = useMemo(
    () => [
      [-0.75, 0.55, 0],
      [0.75, 0.55, 0],
      [-0.75, -0.55, 0.25],
      [0.75, -0.55, -0.25],
    ],
    [],
  );

  useFrame((state, delta) => {
    const sig = (slotId != null ? bus.getSignalForSlot(slotId) : null) || bus.getSignalForType(instrumentType);
    const e = sig?.energy ?? 0;
    const hits = sig?.hitCount ?? 0;
    if (hits !== lastHits.current) {
      lastHits.current = hits;
      snapRot.current += Math.PI / 2;
    }

    for (let i = 0; i < GLYPH_COUNT; i++) {
      const mesh = glyphRefs.current[i];
      if (!mesh) continue;
      const activeIdx = hits % GLYPH_COUNT;
      const isLit = i === activeIdx;
      const targetRot = snapRot.current + state.clock.elapsedTime * (0.25 + i * 0.08);
      mesh.rotation.y = THREE.MathUtils.lerp(mesh.rotation.y, targetRot, Math.min(1, delta * 12));
      mesh.rotation.x += delta * (0.2 + e * 0.6);
      const scale = isLit ? 1 + e * 0.65 : 1 + e * 0.18;
      mesh.scale.setScalar(scale);
      if (mesh.material) {
        mesh.material.emissive.copy(popColor);
        mesh.material.emissiveIntensity = isLit ? 0.2 + e * 3.0 : e * 0.6;
      }
    }
  });

  return (
    <group position={position}>
      {offsets.map((off, idx) => (
        <mesh key={idx} ref={(el) => (glyphRefs.current[idx] = el)} position={off} castShadow receiveShadow>
          <octahedronGeometry args={[0.28, 0]} />
          <meshStandardMaterial color="#1e222e" roughness={0.32} metalness={0.72} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}
