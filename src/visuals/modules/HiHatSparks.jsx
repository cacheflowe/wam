/**
 * HiHatSparks — Precision orbital halo of 32 crisp monochrome micro-bars via InstancedMesh.
 * Closed hits tick tightly inward/upward; open hi-hats expand radius and flash specular silver/pop.
 */
import React, { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

const BAR_COUNT = 32;

export default function HiHatSparks({
  bus,
  slotId = null,
  instrumentType = "hihat",
  color = "#ffdd33",
  position = [0, 3.2, 0],
}) {
  const instRef = useRef();
  const groupRef = useRef();
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const baseMat = useRef();
  const openBlend = useRef(0);
  const popColor = useMemo(() => new THREE.Color(color), [color]);
  const steelColor = useMemo(() => new THREE.Color("#94a3b8"), []);
  const scratchColor = useMemo(() => new THREE.Color(), []);

  useFrame((state, delta) => {
    const sig = (slotId != null ? bus.getSignalForSlot(slotId) : null) || bus.getSignalForType(instrumentType);
    const e = sig?.energy ?? 0;
    const isOpen = !!sig?.open;
    openBlend.current = THREE.MathUtils.lerp(openBlend.current, isOpen ? 1 : 0, Math.min(1, delta * 10));

    if (groupRef.current) {
      groupRef.current.rotation.y += delta * (0.2 + e * 0.9);
      groupRef.current.rotation.x = Math.sin(state.clock.elapsedTime * 0.35) * 0.12;
    }

    const mesh = instRef.current;
    if (!mesh) return;
    const radius = 2.6 + openBlend.current * 0.85 + e * 0.3;
    const activeStep = (bus.clock.totalStep % BAR_COUNT + BAR_COUNT) % BAR_COUNT;

    for (let i = 0; i < BAR_COUNT; i++) {
      const a = (i / BAR_COUNT) * Math.PI * 2;
      const isStepHead = i === activeStep;
      const pulse = isStepHead ? 0.65 + e * 1.4 : e * 0.45;
      dummy.position.set(Math.cos(a) * radius, (isStepHead ? e * 0.28 : 0), Math.sin(a) * radius);
      dummy.rotation.set(0, -a, 0);
      dummy.scale.set(1, 0.25 + pulse * 1.6, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      scratchColor.copy(steelColor).lerp(popColor, isStepHead ? Math.min(1, 0.4 + e) : e * 0.35);
      mesh.setColorAt(i, scratchColor);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    if (baseMat.current) {
      baseMat.current.emissiveIntensity = 0.2 + e * 1.5;
    }
  });

  return (
    <group ref={groupRef} position={position}>
      <instancedMesh ref={instRef} args={[null, null, BAR_COUNT]} castShadow>
        <boxGeometry args={[0.04, 0.45, 0.12]} />
        <meshStandardMaterial
          ref={baseMat}
          color="#cbd5e1"
          emissive={color}
          emissiveIntensity={0.2}
          roughness={0.3}
          metalness={0.7}
          toneMapped={false}
        />
      </instancedMesh>
    </group>
  );
}
