/**
 * MonolithStage — Dramatic monochrome architectural brutalist stage with a raking
 * shadow-casting directional light, matte floor & backdrop wall, and instrument modules.
 */
import React, { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import InstrumentEnsemble from "./InstrumentEnsemble.jsx";

export default function MonolithStage({ bus, slots, slotOverrides }) {
  const keyLightRef = useRef();
  const rimLightRef = useRef();

  useFrame(() => {
    const downbeat = bus.pulses.downbeat;
    const snare = bus.evalRule("snare");
    if (keyLightRef.current) {
      keyLightRef.current.intensity = 2.8 + downbeat * 1.4;
    }
    if (rimLightRef.current) {
      rimLightRef.current.intensity = 22 + snare * 40;
    }
  });

  return (
    <group>
      <fogExp2 attach="fog" args={["#06070b", 0.042]} />
      <ambientLight intensity={0.14} color="#cbd5e1" />

      {/* Primary stark raking key light casting crisp architectural shadows */}
      <directionalLight
        ref={keyLightRef}
        position={[7.5, 9.5, 6]}
        intensity={2.8}
        color="#f1f5f9"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-near={1}
        shadow-camera-far={30}
        shadow-camera-left={-9}
        shadow-camera-right={9}
        shadow-camera-top={9}
        shadow-camera-bottom={-4}
        shadow-bias={-0.0004}
      />

      {/* Cold top-rear rim spotlight for stark silhouettes */}
      <spotLight
        ref={rimLightRef}
        position={[-5, 8.5, -7]}
        angle={0.48}
        penumbra={0.65}
        intensity={22}
        color="#93c5fd"
        castShadow
        shadow-mapSize={[1024, 1024]}
      />

      {/* Matte obsidian floor */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[48, 48]} />
        <meshStandardMaterial color="#090a0e" roughness={0.85} metalness={0.15} />
      </mesh>

      {/* Architectural shadow-catching rear monolith wall */}
      <mesh position={[0, 5, -6.5]} receiveShadow>
        <boxGeometry args={[28, 12, 0.4]} />
        <meshStandardMaterial color="#0b0c12" roughness={0.9} metalness={0.1} />
      </mesh>

      <InstrumentEnsemble bus={bus} slots={slots} slotOverrides={slotOverrides} />
    </group>
  );
}
