/**
 * AngularSwarm — 56 razor-thin rectangular micro-cuboids arranged on a discrete
 * 3D architectural lattice, stepping along sharp 90° / 45° axes on every beat,
 * step, and hi-hat/snare hit. Predominantly monochrome dark chrome/slate with
 * rare accent color pops on designated nodes.
 */
import React, { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

const PARTICLE_COUNT = 56;
const GRID_STEP = 0.72;
const BOUND = 5; // +-5 lattice units = +-3.6m around center

// Orthogonal + 45° horizontal travel vectors (strictly angular movement)
const DIRECTIONS = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
  [1, 0, 1],
  [-1, 0, 1],
  [1, 0, -1],
  [-1, 0, -1],
];

function fract(v) {
  return v - Math.floor(v);
}

function hash(n) {
  return fract(Math.sin(n * 91.7 + 17.3) * 43758.5453);
}

export default function AngularSwarm({
  bus,
  slotId = null,
  instrumentType = "hihat",
  color = "#ffdd33",
  position = [0, 1.85, 0],
}) {
  const meshRef = useRef();
  const matRef = useRef();
  const lastStep = useRef(-1);
  const lastBeat = useRef(-1);
  const lastSnareHits = useRef(0);

  const particles = useMemo(() => {
    return Array.from({ length: PARTICLE_COUNT }, (_, i) => {
      // Arrange in an angular cubic lattice shell outside the tight inner core
      let gx = Math.round((hash(i + 1) * 2 - 1) * BOUND);
      let gy = Math.round((hash(i + 31) * 2 - 1) * (BOUND - 1));
      let gz = Math.round((hash(i + 71) * 2 - 1) * BOUND);
      if (Math.abs(gx) < 2 && Math.abs(gy) < 2 && Math.abs(gz) < 2) {
        gx = gx >= 0 ? 3 : -3;
      }
      const dirIdx = i % DIRECTIONS.length;
      return {
        gx,
        gy,
        gz,
        px: gx * GRID_STEP,
        py: gy * GRID_STEP,
        pz: gz * GRID_STEP,
        dirIdx,
        flash: 0,
        isAccent: i % 11 === 0, // restrained 5 accent micro-shards out of 56
      };
    });
  }, []);

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const obsidianBase = useMemo(() => new THREE.Color("#141720"), []);
  const silverEdge = useMemo(() => new THREE.Color("#dbe4f0"), []);
  const popColor = useMemo(() => new THREE.Color(color), [color]);
  const tmpColor = useMemo(() => new THREE.Color(), []);

  useFrame((_, delta) => {
    const dt = Math.min(0.05, delta || 0);
    const totalStep = bus.clock.totalStep;
    const totalBeat = bus.clock.totalBeat;
    const hatSig = (slotId != null ? bus.getSignalForSlot(slotId) : null) || bus.getSignalForType(instrumentType);
    const snareSig = bus.getSignalForType("snare");
    const hatEnergy = hatSig?.energy ?? 0;

    // 1. Discrete lattice step advance every 16th tick
    if (bus.clock.playing && totalStep !== lastStep.current) {
      lastStep.current = totalStep;
      const lane = totalStep % 4;
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        if (i % 4 !== lane && !(hatSig?.open && i % 2 === 0)) continue;
        const p = particles[i];
        const dir = DIRECTIONS[p.dirIdx];
        const hops = hatSig?.open ? 2 : 1;
        p.gx += dir[0] * hops;
        p.gy += dir[1] * hops;
        p.gz += dir[2] * hops;

        // Wrap sharply across opposite architectural face
        if (p.gx > BOUND) p.gx = -BOUND;
        else if (p.gx < -BOUND) p.gx = BOUND;
        if (p.gy > BOUND - 1) p.gy = -(BOUND - 1);
        else if (p.gy < -(BOUND - 1)) p.gy = BOUND - 1;
        if (p.gz > BOUND) p.gz = -BOUND;
        else if (p.gz < -BOUND) p.gz = BOUND;

        p.flash = Math.min(1, 0.55 + hatEnergy * 0.65);
      }
    }

    // 2. Crisp 90° / 45° direction turns on quarter beats and snare hits
    const snareHits = snareSig?.hitCount ?? 0;
    const turnBeat = bus.clock.playing && totalBeat !== lastBeat.current;
    const turnSnare = snareHits !== lastSnareHits.current;
    if (turnBeat) lastBeat.current = totalBeat;
    if (turnSnare) lastSnareHits.current = snareHits;

    if (turnBeat || turnSnare) {
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        if (turnSnare && i % 3 === 0) {
          particles[i].dirIdx = (particles[i].dirIdx + 2) % DIRECTIONS.length;
          particles[i].flash = 1;
        } else if (turnBeat && i % 4 === (totalBeat % 4)) {
          particles[i].dirIdx = (particles[i].dirIdx + 1) % DIRECTIONS.length;
        }
      }
    }

    const mesh = meshRef.current;
    if (!mesh) return;
    const snapLerp = 1 - Math.exp(-dt * 20);
    const flashDecay = Math.exp(-dt * 11);

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const p = particles[i];
      p.px += (p.gx * GRID_STEP - p.px) * snapLerp;
      p.py += (p.gy * GRID_STEP - p.py) * snapLerp;
      p.pz += (p.gz * GRID_STEP - p.pz) * snapLerp;
      p.flash *= flashDecay;

      const dir = DIRECTIONS[p.dirIdx];
      // Orient micro-cuboid strictly to 0° / 45° / 90° along travel axis
      const rotY = dir[0] !== 0 && dir[2] !== 0 ? (dir[0] * dir[2] > 0 ? Math.PI / 4 : -Math.PI / 4) : dir[2] !== 0 ? Math.PI / 2 : 0;
      const rotZ = dir[1] !== 0 ? Math.PI / 2 : 0;

      dummy.position.set(p.px, p.py, p.pz);
      dummy.rotation.set(0, rotY, rotZ);
      const stretch = 1 + p.flash * 1.15 + hatEnergy * 0.4;
      dummy.scale.set(stretch, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);

      // Monochrome dark graphite -> rare sharp silver or accent flash
      if (p.isAccent && p.flash > 0.25) {
        tmpColor.copy(obsidianBase).lerp(popColor, p.flash);
      } else {
        tmpColor.copy(obsidianBase).lerp(silverEdge, p.flash * 0.85);
      }
      mesh.setColorAt(i, tmpColor);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    if (matRef.current) {
      matRef.current.emissiveIntensity = 0.08 + hatEnergy * 0.45;
    }
  });

  return (
    <group position={position}>
      <instancedMesh ref={meshRef} args={[null, null, PARTICLE_COUNT]} castShadow>
        <boxGeometry args={[0.2, 0.022, 0.036]} />
        <meshStandardMaterial
          ref={matRef}
          color="#ffffff"
          roughness={0.14}
          metalness={0.88}
          emissive="#94a3b8"
          emissiveIntensity={0.08}
        />
      </instancedMesh>
    </group>
  );
}
