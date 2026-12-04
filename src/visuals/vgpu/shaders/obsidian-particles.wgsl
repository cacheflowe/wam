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

struct Particle {
  posAndPhase: vec4f,
  velAndAccent: vec4f,
};

struct TrackSample {
  pos: vec3f,
  tangent: vec3f,
};

@group(0) @binding(0) var<uniform> params: ObsidianParams;
@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;

fn rotXZ(p: vec3f, a: f32) -> vec3f {
  let c = cos(a);
  let s = sin(a);
  return vec3f(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
}

fn evalLoop4(p0: vec3f, p1: vec3f, p2: vec3f, p3: vec3f, u: f32) -> TrackSample {
  let scaled = fract(u) * 4.0;
  let seg = u32(floor(scaled)) % 4u;
  let f = fract(scaled);

  var a = p0;
  var b = p1;
  switch seg {
    case 1u: { a = p1; b = p2; }
    case 2u: { a = p2; b = p3; }
    case 3u: { a = p3; b = p0; }
    default: {}
  }
  let delta = b - a;
  let len = max(0.0001, length(delta));
  return TrackSample(mix(a, b, f), delta / len);
}

fn evalLoop6(p0: vec3f, p1: vec3f, p2: vec3f, p3: vec3f, p4: vec3f, p5: vec3f, u: f32) -> TrackSample {
  let scaled = fract(u) * 6.0;
  let seg = u32(floor(scaled)) % 6u;
  let f = fract(scaled);

  var a = p0;
  var b = p1;
  switch seg {
    case 1u: { a = p1; b = p2; }
    case 2u: { a = p2; b = p3; }
    case 3u: { a = p3; b = p4; }
    case 4u: { a = p4; b = p5; }
    case 5u: { a = p5; b = p0; }
    default: {}
  }
  let delta = b - a;
  let len = max(0.0001, length(delta));
  return TrackSample(mix(a, b, f), delta / len);
}

// 8 distinct geometric 90/45-degree closed poly-line tracks around (0, 1.85, 0)
fn sampleTrack(trackId: u32, u: f32, scale: f32, barSnap: f32) -> TrackSample {
  let planeTwist = floor(barSnap % 4.0) * 0.78539816;
  var s: TrackSample;

  switch trackId % 8u {
    case 0u: {
      // Wide horizontal architectural square perimeter
      let r = 2.45 * scale;
      s = evalLoop4(
        vec3f(-r, 0.35, -r), vec3f(r, 0.35, -r),
        vec3f(r, 0.35, r), vec3f(-r, 0.35, r), u
      );
    }
    case 1u: {
      // Counter-rotating lower horizontal square
      let r = 2.05 * scale;
      s = evalLoop4(
        vec3f(r, -0.85, -r), vec3f(-r, -0.85, -r),
        vec3f(-r, -0.85, r), vec3f(r, -0.85, r), u
      );
    }
    case 2u: {
      // 45 deg tilted diamond circuit in XY plane
      let r = 2.35 * scale;
      s = evalLoop4(
        vec3f(0.0, r, 0.45), vec3f(r, 0.0, 0.45),
        vec3f(0.0, -r, 0.45), vec3f(-r, 0.0, 0.45), u
      );
    }
    case 3u: {
      // 45 deg diamond circuit in YZ depth plane
      let r = 2.15 * scale;
      s = evalLoop4(
        vec3f(-0.45, r, 0.0), vec3f(-0.45, 0.0, r),
        vec3f(-0.45, -r, 0.0), vec3f(-0.45, 0.0, -r), u
      );
    }
    case 4u: {
      // 6-segment architectural stepped Z-frame loop
      let x = 2.3 * scale;
      let y = 1.35 * scale;
      let z = 1.15 * scale;
      s = evalLoop6(
        vec3f(-x, -y, z), vec3f(0.0, -y, z),
        vec3f(0.0, y, z), vec3f(x, y, -z),
        vec3f(0.0, y, -z), vec3f(0.0, -y, -z), u
      );
    }
    case 5u: {
      // Opposing 6-segment cantilevered L-bracket path
      let x = 1.9 * scale;
      let y = 1.55 * scale;
      let z = 1.45 * scale;
      s = evalLoop6(
        vec3f(x, -y * 0.6, -z), vec3f(x, y, -z),
        vec3f(-x * 0.5, y, -z), vec3f(-x * 0.5, y, z),
        vec3f(x, -y * 0.2, z), vec3f(x, -y * 0.6, z), u
      );
    }
    case 6u: {
      // Tall narrow vertical monolith circuit (right offset)
      let h = 2.25 * scale;
      let w = 0.52 * scale;
      s = evalLoop4(
        vec3f(1.55, -h, -w), vec3f(1.55, h, -w),
        vec3f(1.55, h, w), vec3f(1.55, -h, w), u
      );
    }
    default: {
      // Tall narrow vertical monolith circuit (left diagonal offset)
      let h = 2.1 * scale;
      let w = 0.48 * scale;
      s = evalLoop4(
        vec3f(-1.62, h, -w), vec3f(-1.62, -h, -w),
        vec3f(-1.62, -h, w), vec3f(-1.62, h, w), u
      );
    }
  }

  let rotatedPos = rotXZ(s.pos, planeTwist) + vec3f(0.0, 1.85, 0.0);
  let rotatedTan = rotXZ(s.tangent, planeTwist);
  return TrackSample(rotatedPos, normalize(rotatedTan));
}

@compute @workgroup_size(64)
fn cs_main(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  let total = arrayLength(&particles);
  if (idx >= total) {
    return;
  }

  var p = particles[idx];
  var phase = p.posAndPhase.w;
  let headWeight = p.velAndAccent.w;

  let trackId = idx % 8u;
  let slotInTrack = idx / 8u;

  let dt = clamp(params.drums.w, 0.001, 0.05);
  let kick = params.drums.x;
  let snare = params.drums.y;
  let hihat = params.drums.z;
  let bass = params.synth.x;

  // Cohesive track advance speed + rhythmic surges along path
  let dirSign = select(1.0, -1.0, (trackId % 2u) == 1u);
  let baseRate = 0.065 + bass * 0.055 + kick * 0.085 + hihat * 0.04;
  phase = fract(phase + dirSign * baseRate * dt);

  let scale = 1.0 + kick * 0.14 + snare * 0.06;
  let samp = sampleTrack(trackId, phase, scale, params.rhythm.w);

  // Tight orthogonal micro-ribbon offset across convoy lane so members form crisp geometric lines
  let laneIndex = f32(slotInTrack % 3u) - 1.0;
  let sideAxis = normalize(cross(samp.tangent, vec3f(0.0, 1.0, 0.35)));
  let finalPos = samp.pos + sideAxis * (laneIndex * 0.028);

  let speedMag = baseRate * 14.0;
  p.posAndPhase = vec4f(finalPos, phase);
  p.velAndAccent = vec4f(samp.tangent * dirSign * speedMag, headWeight);
  particles[idx] = p;
}
