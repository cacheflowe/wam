import { tonemapAces, linearToSrgb3, luminance } from "@vgpu/wgsl-std/color";

struct ObsidianParams {
  camPos: vec4f,
  camTarget: vec4f,
  resolution: vec4f,
  rhythm: vec4f,
  drums: vec4f,
  synth: vec4f,
  accent: vec4f,
  postA: vec4f,
  postB: vec4f,
};

@group(0) @binding(0) var<uniform> params: ObsidianParams;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var hdrSampler: sampler;

fn hash12(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn posMod(x: f32, y: f32) -> f32 {
  return x - y * floor(x / y);
}

fn exRect(p: vec2f, center: vec2f, halfSize: vec2f) -> f32 {
  let d = abs(p - center) - halfSize;
  return step(max(d.x, d.y), 0.0);
}

fn rotateQuarter(p: vec2f, qTurn: u32) -> vec2f {
  switch qTurn % 4u {
    case 1u: { return vec2f(-p.y, p.x); }
    case 2u: { return vec2f(-p.x, -p.y); }
    case 3u: { return vec2f(p.y, -p.x); }
    default: { return p; }
  }
}

fn exclusionMask(uv: vec2f) -> f32 {
  let aspect = params.resolution.z;
  var p = (uv - 0.5) * vec2f(aspect, 1.0);

  let barCount = params.rhythm.w;
  let stepCount = params.rhythm.z;
  let beatIdx = floor(stepCount / 4.0);
  let beatPhase = params.rhythm.x;
  let kick = params.drums.x;
  let snare = params.drums.y;
  let hihat = params.drums.z;

  // Non-homogenous seed shifting per bar + 2-beat phrase
  let phraseId = floor((barCount * 4.0 + beatIdx) * 0.5);
  let seedA = hash12(vec2f(phraseId + 1.0, barCount * 0.37));
  let seedB = hash12(vec2f(barCount * 1.13, phraseId + 7.0));
  let seedC = hash12(vec2f(beatIdx + 3.0, barCount + 11.0));

  // Asymmetric screen layout anchor (breaks dead-center repetition)
  var anchor = vec2f(0.0);
  let anchorPick = u32(seedA * 5.0) % 5u;
  if (anchorPick == 1u) { anchor = vec2f(-0.28 * aspect, 0.08); }
  else if (anchorPick == 2u) { anchor = vec2f(0.28 * aspect, -0.10); }
  else if (anchorPick == 3u) { anchor = vec2f(0.12 * aspect, 0.19); }
  else if (anchorPick == 4u) { anchor = vec2f(-0.14 * aspect, -0.18); }

  let orient = u32(seedB * 4.0 + beatIdx) % 4u;
  var lp = rotateQuarter(p - anchor, orient);
  if (seedC > 0.55) {
    lp.x = -lp.x;
  }

  // 12 distinct architectural geometric layouts
  let patternId = u32(seedA * 12.0 + floor(barCount * 1.618) * 3.0) % 12u;
  var mask = 0.0;

  switch patternId {
    case 0u: {
      // Sparse bounded razor slits
      let slide = select(0.12, -0.10, (u32(stepCount) % 2u) == 0u);
      let vBar = exRect(lp, vec2f(slide, 0.0), vec2f(0.012 + kick * 0.014, 0.28));
      let hBar = exRect(lp, vec2f(0.0, (seedC - 0.5) * 0.18), vec2f(0.30, 0.010 + snare * 0.012));
      mask = abs(vBar - hBar);
    }
    case 1u: {
      // Thin 45 deg diamond hairline aperture
      let r = vec2f(lp.x + lp.y, lp.x - lp.y) * 0.70710678;
      let dVal = max(abs(r.x), abs(r.y));
      let rOut = 0.21 + beatPhase * 0.04 + kick * 0.06;
      let thick = 0.014 + snare * 0.010;
      mask = step(rOut - thick, dVal) * step(dVal, rOut);
    }
    case 2u: {
      // Slim architectural corner L-brackets
      let reach = 0.14 + kick * 0.06;
      let thick = 0.010 + snare * 0.008;
      let b1 = max(
        exRect(lp, vec2f(-0.22, 0.18), vec2f(reach, thick)),
        exRect(lp, vec2f(-0.22 - reach + thick, 0.18 - reach * 0.45), vec2f(thick, reach * 0.5))
      );
      let b2 = max(
        exRect(lp, vec2f(0.22, -0.18), vec2f(reach, thick)),
        exRect(lp, vec2f(0.22 + reach - thick, -0.18 + reach * 0.45), vec2f(thick, reach * 0.5))
      );
      mask = max(b1, b2);
    }
    case 3u: {
      // Wide-spaced thin 45 deg louver slats
      let diag = (lp.x + lp.y) * 0.70710678;
      let stripe = step(abs(posMod(diag + beatPhase * 0.14, 0.34) - 0.17), 0.011 + snare * 0.009);
      let winClip = exRect(lp, vec2f(0.0), vec2f(0.26, 0.18));
      mask = stripe * winClip;
    }
    case 4u: {
      // Thin stepped staircase ribbon
      let st = floor(lp.y * 7.0) / 7.0;
      let stepLine = step(abs(lp.x - st * 0.48 - (seedB - 0.5) * 0.12), 0.014 + kick * 0.010);
      let winClip = exRect(lp, vec2f(0.0), vec2f(0.32, 0.26));
      mask = stepLine * winClip;
    }
    case 5u: {
      // Delicate registration crosshairs
      let armLen = 0.22 + kick * 0.04;
      let crossH = exRect(lp, vec2f(0.0), vec2f(armLen, 0.0045));
      let crossV = exRect(lp, vec2f(0.0), vec2f(0.0045, armLen));
      let centerCut = exRect(lp, vec2f(0.0), vec2f(0.09, 0.09));
      mask = max(crossH, crossV) * (1.0 - centerCut);
    }
    case 6u: {
      // Sparse modular tiles (only 2-4 isolated micro squares)
      let gp = lp * 5.2;
      let cid = floor(gp);
      let inBounds = exRect(lp, vec2f(0.0), vec2f(0.36, 0.36));
      let rndTile = hash12(cid + vec2f(phraseId, beatIdx));
      let tileOn = step(0.84 - kick * 0.06 - snare * 0.05, rndTile);
      let margin = step(abs(fract(gp.x) - 0.5), 0.24) * step(abs(fract(gp.y) - 0.5), 0.24);
      mask = inBounds * tileOn * margin;
    }
    case 7u: {
      // Slender staggered architectural pillars
      let span = 0.18 + kick * 0.08;
      let pillarA = exRect(lp, vec2f(-span, 0.06), vec2f(0.016, 0.26));
      let pillarB = exRect(lp, vec2f(span * 1.1, -0.06), vec2f(0.014 + snare * 0.010, 0.22));
      mask = max(pillarA, pillarB);
    }
    case 8u: {
      // Thin chamfered octagonal hairline
      let m1 = max(abs(lp.x), abs(lp.y));
      let m2 = (abs(lp.x) + abs(lp.y)) * 0.70710678;
      let octDist = max(m1, m2);
      let rOut = 0.24 + kick * 0.05;
      let thick = 0.014 + snare * 0.008;
      mask = step(rOut - thick, octDist) * step(octDist, rOut);
    }
    case 9u: {
      // Minimalist cantilevered T-line + single micro-square
      let barTop = exRect(lp, vec2f(-0.04, 0.08), vec2f(0.22 + snare * 0.05, 0.013));
      let stem = exRect(lp, vec2f(-0.10, -0.03), vec2f(0.012, 0.14 + kick * 0.04));
      let counter = exRect(lp, vec2f(0.18, -0.14), vec2f(0.038, 0.038));
      mask = max(max(barTop, stem), counter);
    }
    case 10u: {
      // Single floating 45 deg chevron line
      let chev = abs(lp.x) * 0.8 + lp.y - 0.04;
      let lineHit = step(abs(chev), 0.014 + kick * 0.010);
      let winClip = exRect(lp, vec2f(0.0), vec2f(0.28, 0.18));
      mask = lineHit * winClip;
    }
    default: {
      // Sparse drafting ticks along a narrow horizontal band
      let ticks = step(0.82, fract(lp.x * 9.0 + hash12(vec2f(floor(lp.x * 5.0), phraseId)) * 0.4 + hihat * 0.2));
      let stripArea = exRect(lp, vec2f(0.0, (seedC - 0.5) * 0.18), vec2f(0.32 + kick * 0.04, 0.022 + snare * 0.014));
      mask = ticks * stripArea;
    }
  }

  return clamp(mask, 0.0, 1.0);
}

@fragment
fn fs_main(@location(0) rawUv: vec2f) -> @location(0) vec4f {
  var uv = rawUv;

  // 1. Mirror Axis post-FX (0=off, 1=horizontal, 2=vertical, 3=quad)
  let mAxis = params.postA.x;
  let mFlip = params.postA.y;
  if (mAxis >= 0.5) {
    let mirrorX = (mAxis < 1.5) || (mAxis > 2.5);
    let mirrorY = (mAxis > 1.5);
    if (mirrorX) {
      uv.x = select(
        select(uv.x, 1.0 - uv.x, uv.x < 0.5),
        select(uv.x, 1.0 - uv.x, uv.x > 0.5),
        mFlip < 0.5
      );
    }
    if (mirrorY) {
      uv.y = select(
        select(uv.y, 1.0 - uv.y, uv.y < 0.5),
        select(uv.y, 1.0 - uv.y, uv.y > 0.5),
        mFlip < 0.5
      );
    }
  }

  // 2. Radial Chromatic Aberration + HDR sample
  let toEdge = uv - 0.5;
  let chroma = params.postB.y * (0.4 + dot(toEdge, toEdge) * 2.4);
  let rSample = textureSampleLevel(hdrTex, hdrSampler, clamp(uv + toEdge * chroma, vec2f(0.0), vec2f(1.0)), 0.0).r;
  let gSample = textureSampleLevel(hdrTex, hdrSampler, clamp(uv, vec2f(0.0), vec2f(1.0)), 0.0).g;
  let bSample = textureSampleLevel(hdrTex, hdrSampler, clamp(uv - toEdge * chroma, vec2f(0.0), vec2f(1.0)), 0.0).b;
  var col = vec3f(rSample, gSample, bSample);

  // 3. Selective HDR Bloom halo
  let bloomAmt = params.postB.x;
  if (bloomAmt > 0.001) {
    let texel = vec2f(1.0 / max(1.0, params.resolution.x), 1.0 / max(1.0, params.resolution.y));
    var bloomAcc = vec3f(0.0);
    let offsets = array<vec2f, 8>(
      vec2f(1.0, 0.0), vec2f(-1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.0, -1.0),
      vec2f(1.4, 1.4), vec2f(-1.4, 1.4), vec2f(1.4, -1.4), vec2f(-1.4, -1.4)
    );
    for (var i = 0; i < 8; i++) {
      let s = textureSampleLevel(hdrTex, hdrSampler, clamp(uv + offsets[i] * texel * 6.5, vec2f(0.0), vec2f(1.0)), 0.0).rgb;
      let lum = luminance(s);
      bloomAcc += max(vec3f(0.0), s * smoothstep(0.75, 1.35, lum));
    }
    col += (bloomAcc / 8.0) * bloomAmt * 0.55;
  }

  // Tone-map HDR -> sRGB display space before Exclusion/Difference screen compositing
  col = linearToSrgb3(tonemapAces(col));

  // 4. Exclusion / Difference architectural layer compositing
  let exAmt = params.postA.z;
  if (exAmt > 0.001) {
    let layer = vec3f(clamp(exclusionMask(rawUv) * exAmt, 0.0, 1.0));
    if (params.postA.w > 0.5) {
      col = abs(col - layer);
    } else {
      col = col + layer - 2.0 * col * layer;
    }
  }

  // 5. Film Grain + Vignette
  let grain = (hash12(rawUv * params.resolution.xy + params.camTarget.w * 120.0) - 0.5) * params.postB.z;
  col = clamp(col + grain, vec3f(0.0), vec3f(1.0));

  let d = length((rawUv - 0.5) * vec2f(params.resolution.z * 0.68, 1.0));
  let vig = clamp(1.0 - smoothstep(0.28, 0.92, d) * params.postB.w, 0.0, 1.0);
  col *= vig;

  return vec4f(col, 1.0);
}
