/**
 * ShadowGrid — Pairs the custom GLSL MonochromeField shader horizon + dust motes
 * with a shadow-casting overhead spotlight that snaps azimuth every 2 bars.
 */
import React, { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import MonochromeField from "../modules/MonochromeField.jsx";
import InstrumentEnsemble from "./InstrumentEnsemble.jsx";

export default function ShadowGrid({ bus, slots, slotOverrides }) {
  const sweepLightRef = useRef();
  const targetAngle = useRef(0);
  const lastSnapBar = useRef(-1);

  useFrame((state, delta) => {
    const bar = bus.clock.bar;
    if (bus.clock.playing && bus.clock.downbeat && bar !== lastSnapBar.current && bar % 2 === 0) {
      lastSnapBar.current = bar;
      targetAngle.current += Math.PI / 2;
    }

    if (sweepLightRef.current) {
      const a = targetAngle.current + state.clock.elapsedTime * 0.14;
      const r = 7.5;
      const desiredX = Math.cos(a) * r;
      const desiredZ = Math.sin(a) * r;
      const lerp = Math.min(1, delta * 5);
      sweepLightRef.current.position.x = THREE.MathUtils.lerp(sweepLightRef.current.position.x, desiredX, lerp);
      sweepLightRef.current.position.z = THREE.MathUtils.lerp(sweepLightRef.current.position.z, desiredZ, lerp);
      sweepLightRef.current.intensity = 42 + bus.evalRule("kick") * 35;
    }
  });

  const leadColor = slots[0]?.color || "#e2e8f0";

  return (
    <group>
      <fogExp2 attach="fog" args={["#050609", 0.036]} />
      <ambientLight intensity={0.12} color="#e2e8f0" />

      <spotLight
        ref={sweepLightRef}
        position={[7.5, 9, 4]}
        angle={0.58}
        penumbra={0.5}
        intensity={45}
        color="#f8fafc"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
      />

      {/* Matte shadow receiver under the translucent GLSL grid */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[56, 56]} />
        <meshStandardMaterial color="#06070a" roughness={0.92} metalness={0.08} />
      </mesh>

      <MonochromeField bus={bus} color={leadColor} />
      <InstrumentEnsemble bus={bus} slots={slots} slotOverrides={slotOverrides} />
    </group>
  );
}
