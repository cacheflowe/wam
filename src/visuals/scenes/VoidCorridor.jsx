/**
 * VoidCorridor — Perspective architectural portal tunnel of 18 rectangular frames
 * advancing smoothly with continuous beatPhase & bar counts, lit by stark backlight.
 */
import React, { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import InstrumentEnsemble from "./InstrumentEnsemble.jsx";

const PORTAL_COUNT = 18;
const SPACING = 2.4;

export default function VoidCorridor({ bus, slots, slotOverrides }) {
  const portalMeshRef = useRef();
  const backLightRef = useRef();
  const scrollRef = useRef(0);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const frameDark = useMemo(() => new THREE.Color("#171922"), []);
  const frameWhite = useMemo(() => new THREE.Color("#f8fafc"), []);
  const tmpColor = useMemo(() => new THREE.Color(), []);

  useFrame((_, delta) => {
    const kick = bus.evalRule("kick");
    const downbeat = bus.pulses.downbeat;
    const speed = bus.clock.playing ? (bus.clock.bpm / 128) * (3.2 + kick * 2.2) : 0.65;
    scrollRef.current = (scrollRef.current + delta * speed) % SPACING;

    const mesh = portalMeshRef.current;
    if (mesh) {
      const depthSpan = PORTAL_COUNT * SPACING;
      for (let i = 0; i < PORTAL_COUNT; i++) {
        const z = 7.5 - ((i * SPACING - scrollRef.current + depthSpan) % depthSpan);
        const tilt = ((bus.clock.bar % 4) * 0.04) * Math.sin(i * 0.4);
        const s = 1 + downbeat * 0.04;
        dummy.position.set(0, 2.35, z);
        dummy.rotation.set(0, 0, tilt);
        dummy.scale.set(s, s, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);

        const activePulse = i === (bus.clock.step % PORTAL_COUNT) ? Math.min(1, 0.35 + kick) : downbeat * 0.25;
        tmpColor.copy(frameDark).lerp(frameWhite, activePulse);
        mesh.setColorAt(i, tmpColor);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }

    if (backLightRef.current) {
      backLightRef.current.intensity = 18 + kick * 36 + downbeat * 18;
    }
  });

  return (
    <group>
      <fogExp2 attach="fog" args={["#050508", 0.055]} />
      <ambientLight intensity={0.12} color="#cbd5e1" />

      <directionalLight
        position={[4.5, 8.5, 7]}
        intensity={2.2}
        color="#f8fafc"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0005}
      />

      {/* Strong cold backlight down the corridor */}
      <pointLight ref={backLightRef} position={[0, 2.6, -24]} distance={42} decay={1.6} color="#e2e8f0" intensity={24} />

      {/* Matte corridor floor */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -10]} receiveShadow>
        <planeGeometry args={[18, 60]} />
        <meshStandardMaterial color="#08090d" roughness={0.84} metalness={0.2} />
      </mesh>

      {/* Portal frame arches */}
      <instancedMesh ref={portalMeshRef} args={[null, null, PORTAL_COUNT]} castShadow receiveShadow>
        <torusGeometry args={[4.4, 0.055, 4, 4]} />
        <meshStandardMaterial color="#ffffff" roughness={0.35} metalness={0.7} />
      </instancedMesh>

      <InstrumentEnsemble bus={bus} slots={slots} slotOverrides={slotOverrides} />
    </group>
  );
}
