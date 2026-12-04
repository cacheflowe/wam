/**
 * ExclusionOverlayEffect — Custom Post-Processing effect rendering 12 crisp
 * 45°/90°/180° architectural geometric compositions with non-homogenous layout
 * shifts, discrete orientation flips, and negative-space inversions over time.
 */
import { Effect, BlendFunction } from "postprocessing";
import { wrapEffect } from "@react-three/postprocessing";
import { Uniform } from "three";

const FRAGMENT = /* glsl */ `
  uniform float uIntensity;
  uniform float uBeatPhase;
  uniform float uStep;
  uniform float uBar;
  uniform float uKick;
  uniform float uSnare;

  float exHash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float exRect(vec2 p, vec2 center, vec2 halfSize) {
    vec2 d = abs(p - center) - halfSize;
    return step(max(d.x, d.y), 0.0);
  }

  vec2 rotateQuarter(vec2 p, int qTurn) {
    int q = qTurn - 4 * (qTurn / 4);
    if (q == 1) return vec2(-p.y, p.x);
    if (q == 2) return vec2(-p.x, -p.y);
    if (q == 3) return vec2(p.y, -p.x);
    return p;
  }

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    if (uIntensity <= 0.001) {
      outputColor = vec4(0.0);
      return;
    }

    float aspect = resolution.x / max(1.0, resolution.y);
    vec2 p = (uv - 0.5) * vec2(aspect, 1.0);

    float beatIdx = floor(uStep / 4.0);
    float phraseId = floor((uBar * 4.0 + beatIdx) * 0.5);
    float seedA = exHash(vec2(phraseId + 1.0, uBar * 0.37));
    float seedB = exHash(vec2(uBar * 1.13, phraseId + 7.0));
    float seedC = exHash(vec2(beatIdx + 3.0, uBar + 11.0));

    vec2 anchor = vec2(0.0);
    int anchorPick = int(mod(floor(seedA * 5.0), 5.0));
    if (anchorPick == 1) anchor = vec2(-0.28 * aspect, 0.08);
    else if (anchorPick == 2) anchor = vec2(0.28 * aspect, -0.10);
    else if (anchorPick == 3) anchor = vec2(0.12 * aspect, 0.19);
    else if (anchorPick == 4) anchor = vec2(-0.14 * aspect, -0.18);

    int orient = int(mod(floor(seedB * 4.0) + beatIdx, 4.0));
    vec2 lp = rotateQuarter(p - anchor, orient);
    if (seedC > 0.55) lp.x = -lp.x;

    int patternId = int(mod(floor(seedA * 12.0 + floor(uBar * 1.618) * 3.0), 12.0));
    float mask = 0.0;

    if (patternId == 0) {
      float slide = mod(uStep, 2.0) < 0.5 ? -0.10 : 0.12;
      float vBar = exRect(lp, vec2(slide, 0.0), vec2(0.012 + uKick * 0.014, 0.28));
      float hBar = exRect(lp, vec2(0.0, (seedC - 0.5) * 0.18), vec2(0.30, 0.010 + uSnare * 0.012));
      mask = abs(vBar - hBar);
    } else if (patternId == 1) {
      vec2 r = vec2(lp.x + lp.y, lp.x - lp.y) * 0.70710678;
      float d = max(abs(r.x), abs(r.y));
      float rOut = 0.21 + uBeatPhase * 0.04 + uKick * 0.06;
      float thick = 0.014 + uSnare * 0.010;
      mask = step(rOut - thick, d) * step(d, rOut);
    } else if (patternId == 2) {
      float reach = 0.14 + uKick * 0.06;
      float thick = 0.010 + uSnare * 0.008;
      float b1 = max(
        exRect(lp, vec2(-0.22, 0.18), vec2(reach, thick)),
        exRect(lp, vec2(-0.22 - reach + thick, 0.18 - reach * 0.45), vec2(thick, reach * 0.5))
      );
      float b2 = max(
        exRect(lp, vec2(0.22, -0.18), vec2(reach, thick)),
        exRect(lp, vec2(0.22 + reach - thick, -0.18 + reach * 0.45), vec2(thick, reach * 0.5))
      );
      mask = max(b1, b2);
    } else if (patternId == 3) {
      float diag = (lp.x + lp.y) * 0.70710678;
      float stripe = step(abs(mod(diag + uBeatPhase * 0.14, 0.34) - 0.17), 0.011 + uSnare * 0.009);
      mask = stripe * exRect(lp, vec2(0.0), vec2(0.26, 0.18));
    } else if (patternId == 4) {
      float st = floor(lp.y * 7.0) / 7.0;
      float stepLine = step(abs(lp.x - st * 0.48 - (seedB - 0.5) * 0.12), 0.014 + uKick * 0.010);
      mask = stepLine * exRect(lp, vec2(0.0), vec2(0.32, 0.26));
    } else if (patternId == 5) {
      float armLen = 0.22 + uKick * 0.04;
      float crossH = exRect(lp, vec2(0.0), vec2(armLen, 0.0045));
      float crossV = exRect(lp, vec2(0.0), vec2(0.0045, armLen));
      float centerCut = exRect(lp, vec2(0.0), vec2(0.09, 0.09));
      mask = max(crossH, crossV) * (1.0 - centerCut);
    } else if (patternId == 6) {
      vec2 gp = lp * 5.2;
      vec2 cid = floor(gp);
      float inBounds = exRect(lp, vec2(0.0), vec2(0.36, 0.36));
      float tileOn = step(0.84 - uKick * 0.06 - uSnare * 0.05, exHash(cid + vec2(phraseId, beatIdx)));
      float margin = step(abs(fract(gp.x) - 0.5), 0.24) * step(abs(fract(gp.y) - 0.5), 0.24);
      mask = inBounds * tileOn * margin;
    } else if (patternId == 7) {
      float span = 0.18 + uKick * 0.08;
      float pA = exRect(lp, vec2(-span, 0.06), vec2(0.016, 0.26));
      float pB = exRect(lp, vec2(span * 1.1, -0.06), vec2(0.014 + uSnare * 0.010, 0.22));
      mask = max(pA, pB);
    } else if (patternId == 8) {
      float m1 = max(abs(lp.x), abs(lp.y));
      float m2 = (abs(lp.x) + abs(lp.y)) * 0.70710678;
      float octDist = max(m1, m2);
      float rOut = 0.24 + uKick * 0.05;
      float thick = 0.014 + uSnare * 0.008;
      mask = step(rOut - thick, octDist) * step(octDist, rOut);
    } else if (patternId == 9) {
      float barTop = exRect(lp, vec2(-0.04, 0.08), vec2(0.22 + uSnare * 0.05, 0.013));
      float stem = exRect(lp, vec2(-0.10, -0.03), vec2(0.012, 0.14 + uKick * 0.04));
      float counter = exRect(lp, vec2(0.18, -0.14), vec2(0.038, 0.038));
      mask = max(max(barTop, stem), counter);
    } else if (patternId == 10) {
      float chev = abs(lp.x) * 0.8 + lp.y - 0.04;
      float lineHit = step(abs(chev), 0.014 + uKick * 0.010);
      mask = lineHit * exRect(lp, vec2(0.0), vec2(0.28, 0.18));
    } else {
      float ticks = step(0.82, fract(lp.x * 9.0 + exHash(vec2(floor(lp.x * 5.0), phraseId)) * 0.4));
      mask = ticks * exRect(lp, vec2(0.0, (seedC - 0.5) * 0.18), vec2(0.32 + uKick * 0.04, 0.022 + uSnare * 0.014));
    }

    float a = clamp(mask * uIntensity, 0.0, 1.0);
    outputColor = vec4(vec3(a), a);
  }
`;

export class ExclusionOverlayEffect extends Effect {
  constructor({ blendFunction = BlendFunction.EXCLUSION, opacity = 1 } = {}) {
    super("ExclusionOverlayEffect", FRAGMENT, {
      blendFunction,
      uniforms: new Map([
        ["uIntensity", new Uniform(0)],
        ["uBeatPhase", new Uniform(0)],
        ["uStep", new Uniform(0)],
        ["uBar", new Uniform(0)],
        ["uKick", new Uniform(0)],
        ["uSnare", new Uniform(0)],
      ]),
    });
    this.blendMode.opacity.value = opacity;
  }
}

export const ExclusionOverlay = wrapEffect(ExclusionOverlayEffect, {
  blendFunction: BlendFunction.EXCLUSION,
  opacity: 1,
});
