/**
 * ObsidianCore — Minimalist dark void cluster scene:
 *   - Pure black void (no floor plane or backdrop wall): razor-thin dark
 *     obsidian cuboids disappear into shadow and catch sudden specular gleams.
 *   - Restrained color accents: only a small curated subset (~5 of 30) ever pop
 *     with color briefly on triggers while everything else stays monochrome.
 *   - Shiny Obsidian (`MeshPhysicalMaterial`) <-> Dark Toon (`MeshToonMaterial` + edge
 *     lines) inversion every 4 bars or via [M].
 *   - Beat-snapping spotlights, 45/90/180 moving blades, Exclusion planes & AngularSwarm.
 */
import React, { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import * as THREE from "three";
import { ClusterPhysics, SNAP_STEP } from "../engine/cluster-physics.js";
import AngularSwarm from "../modules/AngularSwarm.jsx";

const BODY_COUNT = 30;

function createToonGradientTexture() {
  // Deep void blacks jumping sharply to stark monochrome specular edge band
  const data = new Uint8Array([4, 4, 6, 255, 16, 18, 24, 255, 64, 70, 82, 255, 224, 232, 244, 255]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export default function ObsidianCore({ bus, slots, materialMode = "auto" }) {
  const physics = useMemo(
    () => new ClusterPhysics({ count: BODY_COUNT, center: [0, 1.85, 0], floorY: null }),
    [],
  );
  const clusterGroupRef = useRef();
  const bodyMeshRefs = useRef([]);
  const edgeMeshRefs = useRef([]);
  const planeFrameRefs = useRef([]);
  const exclPlaneRefs = useRef([]);
  const spotLightRef = useRef();
  const orbitLightRef = useRef();
  const coreLightRef = useRef();

  const lastHits = useRef({});
  const lastLightBeat = useRef(-1);
  const spotTargetAngle = useRef(Math.PI / 4);
  const spotAngleCur = useRef(Math.PI / 4);

  const toonMap = useMemo(() => createToonGradientTexture(), []);

  const sharedGeos = useMemo(() => {
    const box = new THREE.BoxGeometry(1, 1, 1);
    const boxEdges = new THREE.EdgesGeometry(box);
    return { box, boxEdges };
  }, []);

  const bodyMaterials = useMemo(() => {
    return physics.bodies.map(() => {
      const glossy = new THREE.MeshPhysicalMaterial({
        color: "#050609",
        metalness: 0.96,
        roughness: 0.055,
        clearcoat: 1.0,
        clearcoatRoughness: 0.035,
        envMapIntensity: 1.7,
        emissive: "#000000",
        emissiveIntensity: 0,
      });
      const toon = new THREE.MeshToonMaterial({
        color: "#11141c",
        gradientMap: toonMap,
        emissive: "#000000",
        emissiveIntensity: 0,
      });
      const edge = new THREE.LineBasicMaterial({
        color: "#cbd5e1",
        transparent: true,
        opacity: 0.55,
      });
      return { glossy, toon, edge };
    });
  }, [physics, toonMap]);

  const exclMaterials = useMemo(() => {
    return [0, 1].map(
      () =>
        new THREE.MeshBasicMaterial({
          color: "#000000",
          side: THREE.DoubleSide,
          depthWrite: false,
          transparent: false,
          blending: THREE.CustomBlending,
          blendEquation: THREE.AddEquation,
          blendSrc: THREE.OneMinusDstColorFactor,
          blendDst: THREE.OneMinusSrcColorFactor,
        }),
    );
  }, []);

  const tmpColor = useMemo(() => new THREE.Color(), []);
  const whiteTint = useMemo(() => new THREE.Color("#e2e8f0"), []);
  const coreTint = useMemo(() => new THREE.Color("#e2e8f0"), []);

  useEffect(() => {
    return () => {
      toonMap.dispose();
      sharedGeos.box.dispose();
      sharedGeos.boxEdges.dispose();
      for (const m of bodyMaterials) {
        m.glossy.dispose();
        m.toon.dispose();
        m.edge.dispose();
      }
      for (const m of exclMaterials) m.dispose();
    };
  }, [toonMap, sharedGeos, bodyMaterials, exclMaterials]);

  useFrame((state, delta) => {
    const step = bus.clock.step;
    const bar = bus.clock.bar;

    const checkType = (typeKey, role) => {
      const sig = bus.getSignalForType(typeKey);
      if (!sig) return;
      const prev = lastHits.current[typeKey] ?? 0;
      if (sig.hitCount !== prev) {
        lastHits.current[typeKey] = sig.hitCount;
        physics.applyImpulse(role, {
          strength: 0.5 + (sig.velocity ?? 0.8) * 0.8,
          pitch: sig.normalizedPitch ?? 0.5,
          accent: !!sig.accent,
          color: sig.color || null,
          step,
        });
        if (sig.color) {
          tmpColor.set(sig.color);
          coreTint.copy(whiteTint).lerp(tmpColor, 0.22);
        }
      }
    };

    checkType("kick", "kick");
    checkType("sampler-kicks", "kick");
    checkType("snare", "snare");
    checkType("sampler-snares", "snare");
    checkType("hihat", "hihat");
    checkType("acid", "bass");
    checkType("bass808", "bass");
    checkType("mono", "bass");
    checkType("pad", "pad");
    checkType("poly", "pad");
    checkType("fm", "pad");
    checkType("sampler", "sampler");
    checkType("sampler-hits", "sampler");
    checkType("blipfx", "sampler");

    physics.step(delta, { downbeatPulse: bus.pulses.downbeat });

    const useToon =
      materialMode === "toon"
        ? true
        : materialMode === "glossy"
          ? false
          : (bar % 8) >= 4;

    if (clusterGroupRef.current) {
      clusterGroupRef.current.rotation.y += delta * (0.14 + bus.evalRule("pad") * 0.35);
    }

    for (let i = 0; i < physics.bodies.length; i++) {
      const b = physics.bodies[i];
      const mesh = bodyMeshRefs.current[i];
      const edge = edgeMeshRefs.current[i];
      const mats = bodyMaterials[i];
      if (!mesh) continue;

      mesh.position.set(b.pos[0], b.pos[1], b.pos[2]);
      mesh.rotation.set(b.rot[0], b.rot[1], b.rot[2]);
      mesh.scale.set(b.scale[0], b.scale[1], b.scale[2]);

      const activeMat = useToon ? mats.toon : mats.glossy;
      if (mesh.material !== activeMat) mesh.material = activeMat;

      // Only the small curated accent subset gets colored glow; all other cuboids stay dark monochrome
      if (b.isAccent && b.colorFlash > 0.02) {
        tmpColor.set(b.popColor || "#e2e8f0");
        activeMat.emissive.copy(tmpColor);
        activeMat.emissiveIntensity = b.colorFlash * (useToon ? 1.3 : 2.3);
      } else {
        activeMat.emissive.setHex(0x000000);
        activeMat.emissiveIntensity = 0;
      }

      if (edge) {
        // Disappear in glossy void unless struck with a sharp transient flash; graphic lines appear in Toon mode
        edge.visible = useToon || b.flash > 0.55;
        mats.edge.opacity = useToon ? 0.35 + b.flash * 0.6 : b.flash * 0.45;
      }
    }

    // Beat-snapping architectural spotlight & orbiting rim point light
    const totalBeat = bus.clock.totalBeat;
    if (bus.clock.playing && totalBeat !== lastLightBeat.current) {
      lastLightBeat.current = totalBeat;
      if (bus.clock.beat % 2 === 0) {
        spotTargetAngle.current += SNAP_STEP;
      }
    }
    spotAngleCur.current = THREE.MathUtils.lerp(spotAngleCur.current, spotTargetAngle.current, Math.min(1, delta * 10));

    const kick = bus.evalRule("kick");
    const snare = bus.evalRule("snare");
    const bass = bus.evalRule("bass");

    if (spotLightRef.current) {
      const r = 8.8;
      spotLightRef.current.position.set(
        Math.cos(spotAngleCur.current) * r,
        6.5 + kick * 1.8,
        Math.sin(spotAngleCur.current) * r,
      );
      spotLightRef.current.intensity = (useToon ? 65 : 105) + kick * 70 + bus.pulses.downbeat * 35;
    }

    if (orbitLightRef.current) {
      const flip180 = (bar % 2 === 0 ? 0 : Math.PI) + state.clock.elapsedTime * 0.45;
      orbitLightRef.current.position.set(
        Math.cos(flip180) * 6.5,
        1.85 + Math.sin(bus.clock.beatPhase * Math.PI) * 2.4,
        Math.sin(flip180) * 6.5,
      );
      orbitLightRef.current.intensity = 10 + snare * 48;
    }

    if (coreLightRef.current) {
      coreLightRef.current.color.copy(coreTint);
      coreLightRef.current.intensity = 0.8 + Math.max(kick, snare, bass) * 22;
    }

    // Moving & scaling razor-thin architectural framing blades (90° / 45° / 180°)
    const pRefs = planeFrameRefs.current;
    if (pRefs[0]) {
      const s = 1 + kick * 0.4 + bass * 0.28;
      pRefs[0].scale.set(s, 0.025 + snare * 0.14, 1);
      pRefs[0].position.y = 1.85 + Math.sin(bus.clock.beatPhase * Math.PI) * 0.5;
    }
    if (pRefs[1]) {
      pRefs[1].rotation.z = SNAP_STEP * (1 + (bar % 2) * 2);
      const s = 1 + bus.pulses.downbeat * 0.35 + snare * 0.25;
      pRefs[1].scale.set(s, s, 1);
    }
    if (pRefs[2]) {
      pRefs[2].position.x = -3.9 - kick * 0.8;
      pRefs[2].scale.set(1, 0.85 + bass * 0.85, 1);
    }
    if (pRefs[3]) {
      pRefs[3].position.x = 3.9 + kick * 0.8;
      pRefs[3].scale.set(1, 0.85 + snare * 0.85, 1);
    }

    // Foreground Hardware Exclusion-blended crisp negative-space planes
    const ex0 = exclPlaneRefs.current[0];
    if (ex0) {
      const pulse = Math.max(snare * 0.9, bus.pulses.downbeat * 0.85);
      ex0.rotation.z = step % 4 === 0 ? 0 : SNAP_STEP;
      ex0.scale.set(1.2 + kick * 2.4, 0.14 + pulse * 1.15, 1);
      const v = useToon ? Math.max(0.16, pulse) : pulse;
      exclMaterials[0].color.setRGB(v, v, v);
    }

    const ex1 = exclPlaneRefs.current[1];
    if (ex1) {
      const pulse = Math.max(bus.pulses.every2Bars * 0.95, snare * 0.7);
      ex1.rotation.z = SNAP_STEP * (1 + (bar % 4));
      ex1.scale.set(0.18 + pulse * 1.4, 2.2 + bass * 1.6, 1);
      exclMaterials[1].color.setRGB(pulse * 0.85, pulse * 0.85, pulse * 0.85);
    }
  });

  const leadColor = slots[0]?.color || "#ffffff";

  return (
    <group>
      <fogExp2 attach="fog" args={["#030407", 0.048]} />

      {/* Razor-thin reflection strips so obsidian surfaces stay pitch-dark except specular grazing angles */}
      <Environment resolution={256} frames={1}>
        <group rotation={[0, Math.PI / 4, 0]}>
          <Lightformer form="rect" intensity={6.5} color="#f8fafc" position={[0, 7.5, 0]} rotation={[Math.PI / 2, 0, 0]} scale={[14, 0.65, 1]} />
          <Lightformer form="rect" intensity={5.0} color="#e2e8f0" position={[8.5, 2.5, 2]} rotation={[0, -Math.PI / 2, 0]} scale={[12, 0.45, 1]} />
          <Lightformer form="rect" intensity={3.8} color="#94a3b8" position={[-8.5, 3, -2]} rotation={[0, Math.PI / 2, 0]} scale={[12, 0.35, 1]} />
          <Lightformer form="rect" intensity={1.8} color={leadColor} position={[0, 1.8, -10]} scale={[10, 0.25, 1]} />
        </group>
      </Environment>

      <ambientLight intensity={0.035} color="#e2e8f0" />

      <spotLight
        ref={spotLightRef}
        position={[6, 7, 6]}
        angle={0.52}
        penumbra={0.3}
        intensity={105}
        color="#f8fafc"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0003}
      />

      <pointLight ref={orbitLightRef} position={[-6, 2.2, -5]} distance={15} decay={2} color="#e2e8f0" intensity={10} />
      <pointLight ref={coreLightRef} position={[0, 1.85, 0]} distance={8} decay={2} color="#e2e8f0" intensity={0.8} />

      {/* Center-clustered thin architectural cuboids in open black void */}
      <group ref={clusterGroupRef}>
        {physics.bodies.map((b, idx) => (
          <mesh
            key={b.index}
            ref={(el) => (bodyMeshRefs.current[idx] = el)}
            geometry={sharedGeos.box}
            material={bodyMaterials[idx].glossy}
            castShadow
            receiveShadow
          >
            <lineSegments
              ref={(el) => (edgeMeshRefs.current[idx] = el)}
              geometry={sharedGeos.boxEdges}
              material={bodyMaterials[idx].edge}
              visible={false}
            />
          </mesh>
        ))}
      </group>

      {/* Beat-stepped angular lattice micro-cuboids surrounding the cluster */}
      <AngularSwarm bus={bus} color={leadColor} position={[0, 1.85, 0]} />

      {/* Razor-thin architectural moving & scaling blades (90° / 45° / 180°) */}
      <mesh ref={(el) => (planeFrameRefs.current[0] = el)} position={[0, 1.85, -1.8]} castShadow>
        <boxGeometry args={[7.4, 1, 0.025]} />
        <meshPhysicalMaterial color="#06070b" metalness={0.96} roughness={0.06} clearcoat={1} />
      </mesh>
      <mesh ref={(el) => (planeFrameRefs.current[1] = el)} position={[0, 2.0, -3.2]} rotation={[0, 0, SNAP_STEP]}>
        <ringGeometry args={[2.78, 2.83, 4]} />
        <meshStandardMaterial color="#94a3b8" emissive="#e2e8f0" emissiveIntensity={0.18} side={THREE.DoubleSide} />
      </mesh>
      <mesh ref={(el) => (planeFrameRefs.current[2] = el)} position={[-3.9, 2.0, -1.2]} castShadow>
        <boxGeometry args={[0.04, 3.8, 1.2]} />
        <meshPhysicalMaterial color="#06070b" metalness={0.95} roughness={0.07} clearcoat={1} />
      </mesh>
      <mesh ref={(el) => (planeFrameRefs.current[3] = el)} position={[3.9, 2.0, -1.2]} castShadow>
        <boxGeometry args={[0.04, 3.8, 1.2]} />
        <meshPhysicalMaterial color="#06070b" metalness={0.95} roughness={0.07} clearcoat={1} />
      </mesh>

      {/* Hardware GL Exclusion planes cutting across the foreground */}
      <mesh ref={(el) => (exclPlaneRefs.current[0] = el)} position={[0, 1.9, 2.5]} material={exclMaterials[0]}>
        <planeGeometry args={[2.2, 1.2]} />
      </mesh>
      <mesh ref={(el) => (exclPlaneRefs.current[1] = el)} position={[0, 1.9, 2.8]} material={exclMaterials[1]}>
        <planeGeometry args={[1.4, 2.2]} />
      </mesh>
    </group>
  );
}
