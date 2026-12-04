/**
 * SnareShards — Crisp monochrome architectural blades that snap-rotate and fan
 * outward radially on snare hits, throwing hard shadows and a sharp white/color edge flash.
 */
import React, { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

const SHARD_COUNT = 8;

export default function SnareShards({
  bus,
  slotId = null,
  instrumentType = "snare",
  color = "#ff8800",
  position = [-3.2, 1.7, -0.5],
}) {
  const groupRef = useRef();
  const shardRefs = useRef([]);
  const coreLightRef = useRef();
  const snapAngle = useRef(0);
  const lastHitCount = useRef(0);
  const popColor = useMemo(() => new THREE.Color(color), [color]);
  const white = useMemo(() => new THREE.Color("#f8fafc"), []);

  const angles = useMemo(
    () => Array.from({ length: SHARD_COUNT }, (_, i) => (i / SHARD_COUNT) * Math.PI * 2),
    [],
  );

  useFrame((_, delta) => {
    const sig = (slotId != null ? bus.getSignalForSlot(slotId) : null) || bus.getSignalForType(instrumentType);
    const e = sig?.energy ?? 0;
    const hits = sig?.hitCount ?? 0;

    if (hits !== lastHitCount.current) {
      lastHitCount.current = hits;
      snapAngle.current += Math.PI / 4;
    }

    if (groupRef.current) {
      groupRef.current.rotation.z = THREE.MathUtils.lerp(
        groupRef.current.rotation.z,
        snapAngle.current,
        Math.min(1, delta * 14),
      );
      groupRef.current.rotation.y += delta * (0.25 + e * 1.4);
    }

    for (let i = 0; i < SHARD_COUNT; i++) {
      const mesh = shardRefs.current[i];
      if (!mesh) continue;
      const a = angles[i];
      const radius = 0.65 + e * 1.25;
      mesh.position.set(Math.cos(a) * radius, Math.sin(a) * radius, 0);
      mesh.rotation.set(0, 0, a);
      mesh.scale.set(1 + e * 0.9, 1, 1);
      if (mesh.material) {
        mesh.material.emissive.copy(i % 2 === 0 ? white : popColor);
        mesh.material.emissiveIntensity = e * (i % 2 === 0 ? 1.8 : 2.8);
      }
    }

    if (coreLightRef.current) {
      coreLightRef.current.intensity = e * 12;
    }
  });

  return (
    <group position={position}>
      <group ref={groupRef}>
        {angles.map((a, idx) => (
          <mesh
            key={idx}
            ref={(el) => (shardRefs.current[idx] = el)}
            position={[Math.cos(a) * 0.65, Math.sin(a) * 0.65, 0]}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[0.72, 0.07, 0.24]} />
            <meshStandardMaterial color="#1f232e" roughness={0.35} metalness={0.65} toneMapped={false} />
          </mesh>
        ))}
      </group>
      <pointLight ref={coreLightRef} distance={9} decay={2} color="#ffffff" intensity={0} />
    </group>
  );
}
