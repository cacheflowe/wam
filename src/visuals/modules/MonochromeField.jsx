/**
 * MonochromeField — Minimalist custom GLSL precision ground grid & faint horizon
 * pulse shader + sparse monochrome dust motes driven by beatPhase and bar downbeats.
 */
import React, { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

const VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uBeatPhase;
  uniform float uDownbeat;
  uniform float uKick;
  uniform vec3 uAccent;
  varying vec2 vUv;
  varying vec3 vWorldPos;

  float gridLine(vec2 coord, float width) {
    vec2 g = abs(fract(coord - 0.5) - 0.5) / fwidth(coord);
    float d = min(g.x, g.y);
    return 1.0 - min(d / width, 1.0);
  }

  void main() {
    float dist = length(vWorldPos.xz);
    float fade = smoothstep(28.0, 2.0, dist);
    float fine = gridLine(vWorldPos.xz * 1.0, 1.05);
    float major = gridLine(vWorldPos.xz * 0.25, 1.4);

    // Expanding architectural radial pulse on bar downbeats
    float ringPos = fract(uBeatPhase + uTime * 0.05) * 18.0;
    float ring = smoothstep(0.45, 0.0, abs(dist - ringPos)) * (0.25 + uDownbeat * 0.85);

    vec3 baseCol = vec3(0.025, 0.028, 0.036);
    vec3 lineCol = mix(vec3(0.16, 0.18, 0.23), vec3(0.55, 0.60, 0.72), major);
    vec3 col = baseCol + lineCol * max(fine * 0.35, major * 0.65) * fade;
    col += uAccent * ring * fade * (0.35 + uKick * 0.65);

    float alpha = clamp((max(fine * 0.3, major * 0.55) + ring * 0.6) * fade, 0.0, 0.9);
    gl_FragColor = vec4(col, alpha);
  }
`;

const DUST_COUNT = 180;

export default function MonochromeField({ bus, color = "#e2e8f0" }) {
  const matRef = useRef();
  const pointsRef = useRef();
  const accentCol = useMemo(() => new THREE.Color(color), [color]);

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uBeatPhase: { value: 0 },
      uDownbeat: { value: 0 },
      uKick: { value: 0 },
      uAccent: { value: accentCol.clone() },
    }),
    [accentCol],
  );

  const dustGeo = useMemo(() => {
    const positions = new Float32Array(DUST_COUNT * 3);
    for (let i = 0; i < DUST_COUNT; i++) {
      // Deterministic clean distribution across the stage volume
      const a = i * 2.39996;
      const r = 1.5 + ((i * 73) % 100) * 0.14;
      positions[i * 3] = Math.cos(a) * r;
      positions[i * 3 + 1] = 0.4 + ((i * 37) % 100) * 0.075;
      positions[i * 3 + 2] = Math.sin(a) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    return geo;
  }, []);

  useFrame((state, delta) => {
    if (matRef.current) {
      matRef.current.uniforms.uTime.value = state.clock.elapsedTime;
      matRef.current.uniforms.uBeatPhase.value = bus.clock.beatPhase;
      matRef.current.uniforms.uDownbeat.value = bus.pulses.downbeat;
      matRef.current.uniforms.uKick.value = bus.evalRule("kick");
      matRef.current.uniforms.uAccent.value.copy(accentCol);
    }
    if (pointsRef.current) {
      pointsRef.current.rotation.y += delta * (0.04 + bus.evalRule("hihat") * 0.15);
    }
  });

  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, 0]}>
        <planeGeometry args={[56, 56]} />
        <shaderMaterial
          ref={matRef}
          vertexShader={VERT}
          fragmentShader={FRAG}
          uniforms={uniforms}
          transparent
          depthWrite={false}
        />
      </mesh>
      <points ref={pointsRef} geometry={dustGeo}>
        <pointsMaterial color="#cbd5e1" size={0.045} transparent opacity={0.45} sizeAttenuation depthWrite={false} />
      </points>
    </group>
  );
}
