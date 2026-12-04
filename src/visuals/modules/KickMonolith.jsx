/**
 * KickMonolith — Matte-obsidian architectural slab with a razor-thin emissive
 * slit, dynamic raking shadow-casting pointLight, and floor shockwave frames.
 */
import React, { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

export default function KickMonolith({
  bus,
  slotId = null,
  instrumentType = "kick",
  color = "#ff4444",
  position = [0, 0, 0],
}) {
  const slabRef = useRef();
  const slitRef = useRef();
  const lightRef = useRef();
  const ringARef = useRef();
  const ringBRef = useRef();
  const hitPhase = useRef(0);
  const lastHits = useRef(0);
  const popColor = useMemo(() => new THREE.Color(color), [color]);

  useFrame((_, delta) => {
    const sig = (slotId != null ? bus.getSignalForSlot(slotId) : null) || bus.getSignalForType(instrumentType);
    const e = sig?.energy ?? 0;
    const beatPulse = bus.pulses.beat * 0.22;
    const hitCount = sig?.hitCount ?? 0;
    if (hitCount !== lastHits.current) {
      lastHits.current = hitCount;
      hitPhase.current = 0;
    }
    hitPhase.current = Math.min(1, hitPhase.current + delta * 2.1);

    if (slabRef.current) {
      const sy = 1 + e * 0.24 + beatPulse * 0.08;
      const sxz = 1 - e * 0.04;
      slabRef.current.scale.set(sxz, sy, sxz);
      slabRef.current.position.y = (2.8 * sy) / 2;
    }

    if (slitRef.current) {
      slitRef.current.material.emissiveIntensity = 0.25 + e * 4.5 + (sig?.accentEnergy ?? 0) * 2.0;
      slitRef.current.material.emissive.copy(popColor);
      slitRef.current.material.color.copy(popColor);
    }

    if (lightRef.current) {
      lightRef.current.intensity = 1.5 + e * 18;
      lightRef.current.color.copy(popColor);
    }

    if (ringARef.current) {
      const p = hitPhase.current;
      const s = 1 + p * 5.2;
      ringARef.current.scale.set(s, s, 1);
      ringARef.current.material.opacity = Math.max(0, (1 - p) * 0.72 * Math.min(1, 0.35 + e));
    }

    if (ringBRef.current) {
      const p = (hitPhase.current + 0.5) % 1;
      const s = 1 + p * 4.2;
      ringBRef.current.scale.set(s, s, 1);
      ringBRef.current.material.opacity = Math.max(0, (1 - p) * 0.32 * bus.clock.beatPhase);
    }
  });

  return (
    <group position={position}>
      {/* Central matte-obsidian monolith */}
      <mesh ref={slabRef} position={[0, 1.4, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.15, 2.8, 0.55]} />
        <meshStandardMaterial color="#101218" roughness={0.58} metalness={0.35} />
      </mesh>

      {/* Razor-thin vertical emissive color pop slit */}
      <mesh ref={slitRef} position={[0, 1.4, 0.285]}>
        <boxGeometry args={[0.045, 2.2, 0.02]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.4} toneMapped={false} />
      </mesh>

      {/* Surge point light to project dramatic shadows across nearby geometry */}
      <pointLight ref={lightRef} position={[0, 1.8, 0.9]} distance={12} decay={2} color={color} intensity={1.5} />

      {/* Ground shockwave square frames */}
      <mesh ref={ringARef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <ringGeometry args={[0.92, 0.97, 4]} />
        <meshBasicMaterial color={color} transparent opacity={0} depthWrite={false} />
      </mesh>
      <mesh ref={ringBRef} rotation={[-Math.PI / 2, 0, Math.PI / 4]} position={[0, 0.025, 0]}>
        <ringGeometry args={[0.9, 0.94, 4]} />
        <meshBasicMaterial color="#e2e8f0" transparent opacity={0} depthWrite={false} />
      </mesh>
    </group>
  );
}
