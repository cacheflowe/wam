/**
 * FxRack — Post-processing pipeline driven inside `useFrame` directly from
 * VisualBus triggers & musical counts with zero React re-renders per hit.
 */
import React, { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import {
  EffectComposer,
  Bloom,
  ChromaticAberration,
  Glitch,
  Noise,
  Vignette,
} from "@react-three/postprocessing";
import { BlendFunction, GlitchMode } from "postprocessing";
import * as THREE from "three";
import { ExclusionOverlay } from "./ExclusionOverlayEffect.js";
import { MirrorFx } from "./MirrorEffect.js";
import { MirrorGate } from "./mirror-gate.js";

export default function FxRack({ bus, fxConfig }) {
  const mirrorRef = useRef();
  const bloomRef = useRef();
  const chromaRef = useRef();
  const glitchRef = useRef();
  const noiseRef = useRef();
  const exclusionRef = useRef();
  const vignetteRef = useRef();
  const chromaOffset = useMemo(() => new THREE.Vector2(0.0004, 0.0002), []);
  const mirrorGate = useMemo(() => new MirrorGate(), []);

  useFrame(() => {
    const mCfg = fxConfig.mirror;
    const mState = mirrorGate.update(bus, mCfg || { enabled: false });
    if (mCfg?.enabled && mirrorRef.current?.uniforms) {
      mirrorRef.current.uniforms.get("uAxis").value = mState.axis;
      mirrorRef.current.uniforms.get("uFlip").value = mState.flip;
    }

    const bCfg = fxConfig.bloom;
    if (bCfg?.enabled && bloomRef.current) {
      const m = bus.evalRule(bCfg.rule);
      bloomRef.current.intensity = Math.max(0, bCfg.base + m * bCfg.amount);
    }

    const cCfg = fxConfig.chromatic;
    if (cCfg?.enabled && chromaRef.current?.offset) {
      const m = bus.evalRule(cCfg.rule);
      const val = Math.max(0, cCfg.base + m * cCfg.amount);
      chromaRef.current.offset.set(val, val * 0.55);
    }

    const gCfg = fxConfig.glitch;
    if (gCfg?.enabled && glitchRef.current) {
      const m = bus.evalRule(gCfg.rule);
      const level = gCfg.base + m * gCfg.amount;
      glitchRef.current.mode = level > 0.35 ? GlitchMode.CONSTANT_MILD : GlitchMode.DISABLED;
    }

    const nCfg = fxConfig.noise;
    if (nCfg?.enabled && noiseRef.current?.blendMode?.opacity) {
      const m = bus.evalRule(nCfg.rule);
      noiseRef.current.blendMode.opacity.value = Math.max(0, Math.min(0.4, nCfg.base + m * nCfg.amount));
    }

    const eCfg = fxConfig.exclusion;
    if (eCfg?.enabled && exclusionRef.current?.uniforms) {
      const m = bus.evalRule(eCfg.rule);
      const val = Math.max(0, Math.min(1, eCfg.base + m * eCfg.amount));
      const u = exclusionRef.current.uniforms;
      u.get("uIntensity").value = val;
      u.get("uBeatPhase").value = bus.clock.beatPhase;
      u.get("uStep").value = bus.clock.step;
      u.get("uBar").value = bus.clock.bar;
      u.get("uKick").value = bus.evalRule("kick");
      u.get("uSnare").value = bus.evalRule("snare");
      if (exclusionRef.current.blendMode?.opacity) {
        exclusionRef.current.blendMode.opacity.value = val;
      }
    }

    const vCfg = fxConfig.vignette;
    if (vCfg?.enabled && vignetteRef.current) {
      const m = bus.evalRule(vCfg.rule);
      vignetteRef.current.darkness = Math.max(0, Math.min(1.3, vCfg.base + m * vCfg.amount));
    }
  });

  const anyEnabled = Object.values(fxConfig).some((v) => v?.enabled);
  if (!anyEnabled) return null;

  return (
    <EffectComposer multisampling={4}>
      {fxConfig.mirror?.enabled && <MirrorFx ref={mirrorRef} />}
      {fxConfig.bloom?.enabled && (
        <Bloom
          ref={bloomRef}
          mipmapBlur
          luminanceThreshold={0.82}
          luminanceSmoothing={0.25}
          intensity={fxConfig.bloom.base}
        />
      )}
      {fxConfig.chromatic?.enabled && (
        <ChromaticAberration
          ref={chromaRef}
          offset={chromaOffset}
          radialModulation
          modulationOffset={0.25}
        />
      )}
      {fxConfig.glitch?.enabled && (
        <Glitch
          ref={glitchRef}
          delay={[0.1, 0.4]}
          duration={[0.05, 0.14]}
          strength={[0.03, 0.12]}
          mode={GlitchMode.DISABLED}
        />
      )}
      {fxConfig.noise?.enabled && (
        <Noise
          ref={noiseRef}
          opacity={fxConfig.noise.base}
          blendFunction={BlendFunction.SCREEN}
        />
      )}
      {fxConfig.exclusion?.enabled && (
        <ExclusionOverlay
          key={fxConfig.exclusion.mode || "exclusion"}
          ref={exclusionRef}
          blendFunction={
            fxConfig.exclusion.mode === "difference" ? BlendFunction.DIFFERENCE : BlendFunction.EXCLUSION
          }
        />
      )}
      {fxConfig.vignette?.enabled && (
        <Vignette
          ref={vignetteRef}
          eskil={false}
          offset={0.22}
          darkness={fxConfig.vignette.base}
        />
      )}
    </EffectComposer>
  );
}
