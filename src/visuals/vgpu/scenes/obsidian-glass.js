/**
 * Obsidian Glass (vgpu) — WebGPU compute + raymarched obsidian & smoked-glass scene.
 *
 * Passes per frame:
 *   1. Compute pass (`obsidian-particles.wgsl`): 2048 center-gravity + lattice-snapped micro-shards
 *   2. Offscreen HDR target (`rgba16float`):
 *      - Fullscreen raymarched architectural blades, smoked-glass refractive core, soft shadows & AO
 *      - Instanced additive angular micro-shard particles read directly from GPU storage buffer
 *   3. Canvas surface composite (`obsidian-composite.wgsl`):
 *      - Shared Mirror Axis (MirrorGate), Chromatic Aberration, HDR Bloom halo,
 *        ACES Tonemap, Exclusion/Difference layer planes, Film Grain & Vignette.
 */
import * as defaultVgpu from "vgpu";
import particlesComputeShader from "../shaders/obsidian-particles.wgsl";
import particlesRenderShader from "../shaders/obsidian-particles-render.wgsl";
import raymarchShader from "../shaders/obsidian-raymarch.wgsl";
import compositeShader from "../shaders/obsidian-composite.wgsl";
import { createInitialObsidianUniforms } from "../obsidian-uniforms.js";

export const PARTICLE_COUNT = 384; // 8 geometric tracks × 48 convoy members

function seeded(i) {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/**
 * Populate 384 convoy particles organized into 2 tight streams across 8 geometric
 * tracks around `(0, 1.85, 0)`. `posAndPhase.w` holds normalized track progress [0, 1),
 * `velAndAccent.w` holds flock head-to-tail intensity `[0.15..1.0]`.
 */
export function buildInitialParticleData(count = PARTICLE_COUNT) {
  const data = new Float32Array(count * 8);
  const perTrack = Math.max(1, Math.floor(count / 8));
  for (let i = 0; i < count; i++) {
    const stepIdx = i * 8;
    const trackId = i % 8;
    const slotInTrack = Math.floor(i / 8); // 0..47
    const convoySize = Math.max(1, Math.floor(perTrack / 2)); // 24 per stream, 2 streams/track
    const convoyIdx = Math.floor(slotInTrack / convoySize); // 0 or 1
    const rankInConvoy = slotInTrack % convoySize; // 0 = head, convoySize-1 = tail

    // Tight flock clustering along 22% of the perimeter per stream
    const lag = rankInConvoy / convoySize;
    const trackU = (convoyIdx * 0.5 + (1 - lag) * 0.22 + (seeded(i + 17) - 0.5) * 0.008 + 1) % 1;

    // Initial tangent seed; compute shader snaps strictly onto the 3D polyline on frame 1
    const angle = (trackId / 8) * Math.PI * 2;
    data[stepIdx + 0] = Math.cos(angle) * 2.1;
    data[stepIdx + 1] = 1.85;
    data[stepIdx + 2] = Math.sin(angle) * 2.1;
    data[stepIdx + 3] = trackU;

    const headWeight = Math.pow(1 - lag, 1.8);
    data[stepIdx + 4] = -Math.sin(angle);
    data[stepIdx + 5] = 0;
    data[stepIdx + 6] = Math.cos(angle);
    data[stepIdx + 7] = 0.12 + headWeight * 0.88;
  }
  return data;
}

export async function createObsidianGlassScene(gpu, canvasTarget, { api = defaultVgpu } = {}) {
  const { compute, draw, effect, sampler, storage, target, uniforms } = api;

  const initialSize = [
    Math.max(2, canvasTarget?.size?.[0] ?? 1280),
    Math.max(2, canvasTarget?.size?.[1] ?? 720),
  ];

  // Fallback gracefully between rgba16float HDR and rgba8unorm if adapter lacks float16 render target support
  let hdrTarget;
  try {
    hdrTarget = target(gpu, {
      size: initialSize,
      format: "rgba16float",
      label: "obsidian-glass.hdr",
    });
  } catch {
    hdrTarget = target(gpu, {
      size: initialSize,
      format: "rgba8unorm",
      label: "obsidian-glass.hdr-fallback",
    });
  }

  const sharedParams = uniforms(gpu, createInitialObsidianUniforms());

  const particleBytes = PARTICLE_COUNT * 8 * 4;
  const particleStorage = storage(gpu, particleBytes, "read-write");
  particleStorage.write(buildInitialParticleData(PARTICLE_COUNT));

  const linearSampler = sampler(gpu, {
    magFilter: "linear",
    minFilter: "linear",
    addressModeU: "clamp-to-edge",
    addressModeV: "clamp-to-edge",
  });

  const particleCompute = compute(gpu, particlesComputeShader, {
    label: "obsidian-particles.compute",
    set: {
      params: sharedParams,
      particles: particleStorage,
    },
  });

  const raymarchEffect = effect(gpu, raymarchShader, {
    label: "obsidian-raymarch",
    set: {
      params: sharedParams,
    },
  });

  const particleDraw = draw(gpu, {
    label: "obsidian-particles.draw",
    shader: particlesRenderShader,
    vertices: 6,
    instances: PARTICLE_COUNT,
    blend: "additive",
    depth: false,
    set: {
      params: sharedParams,
      particles: particleStorage,
    },
  });

  const compositeEffect = effect(gpu, compositeShader, {
    label: "obsidian-composite",
    set: {
      params: sharedParams,
      hdrTex: hdrTarget,
      hdrSampler: linearSampler,
    },
  });

  // Pre-warm pipelines before the first frame where supported
  await Promise.allSettled([
    particleCompute.compile?.(),
    raymarchEffect.compile?.(hdrTarget),
    particleDraw.compile?.(hdrTarget),
    compositeEffect.compile?.(canvasTarget),
  ]);

  let disposed = false;

  return {
    resize(width, height) {
      if (disposed) return;
      const w = Math.max(2, Math.round(width));
      const h = Math.max(2, Math.round(height));
      if (hdrTarget.size[0] !== w || hdrTarget.size[1] !== h) {
        hdrTarget.resize([w, h]);
      }
    },

    render(f, uniformValues, outTarget = canvasTarget) {
      if (disposed) return;
      sharedParams.set(uniformValues);

      f.computePass({ label: "obsidian.particles" }, (cp) => {
        cp.dispatch(particleCompute, Math.ceil(PARTICLE_COUNT / 64), 1, 1);
      });

      f.pass({ target: hdrTarget, clear: [0, 0, 0, 1] }, (rp) => {
        rp.draw(raymarchEffect);
        rp.draw(particleDraw);
      });

      f.pass({ target: outTarget, clear: [0, 0, 0, 1] }, (rp) => {
        rp.draw(compositeEffect);
      });
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      particleCompute.dispose?.();
      raymarchEffect.dispose?.();
      particleDraw.dispose?.();
      compositeEffect.dispose?.();
      particleStorage.destroy?.();
      hdrTarget.destroy?.();
    },
  };
}
