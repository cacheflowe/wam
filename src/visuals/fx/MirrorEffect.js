/**
 * MirrorEffect — Zero-extra-pass UV mirror post-processing effect supporting
 * horizontal (x), vertical (y), and 4-quadrant mirroring via `mainUv`.
 */
import { Effect } from "postprocessing";
import { wrapEffect } from "@react-three/postprocessing";
import { Uniform } from "three";

const FRAGMENT = /* glsl */ `
  uniform float uAxis;
  uniform float uFlip;

  void mainUv(inout vec2 uv) {
    if (uAxis < 0.5) return;
    bool mirrorX = (uAxis < 1.5) || (uAxis > 2.5);
    bool mirrorY = (uAxis > 1.5);
    if (mirrorX) {
      uv.x = uFlip < 0.5
        ? (uv.x > 0.5 ? 1.0 - uv.x : uv.x)
        : (uv.x < 0.5 ? 1.0 - uv.x : uv.x);
    }
    if (mirrorY) {
      uv.y = uFlip < 0.5
        ? (uv.y > 0.5 ? 1.0 - uv.y : uv.y)
        : (uv.y < 0.5 ? 1.0 - uv.y : uv.y);
    }
  }
`;

export class MirrorEffect extends Effect {
  constructor() {
    super("MirrorEffect", FRAGMENT, {
      uniforms: new Map([
        ["uAxis", new Uniform(0)],
        ["uFlip", new Uniform(0)],
      ]),
    });
  }
}

export const MirrorFx = wrapEffect(MirrorEffect);
