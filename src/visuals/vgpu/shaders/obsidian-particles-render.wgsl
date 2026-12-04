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

@group(0) @binding(0) var<uniform> params: ObsidianParams;
@group(0) @binding(1) var<storage, read> particles: array<Particle>;

struct VsOut {
  @builtin(position) position: vec4f,
  @location(0) localUv: vec2f,
  @location(1) headWeight: f32,
  @location(2) isAccentHead: f32,
};

fn buildBasis(eye: vec3f, lookTarget: vec3f) -> mat3x3f {
  let fwd = normalize(lookTarget - eye);
  let right = normalize(cross(fwd, vec3f(0.0, 1.0, 0.0)));
  let up = cross(right, fwd);
  return mat3x3f(right, up, fwd);
}

@vertex
fn vs_main(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> VsOut {
  var quad = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0)
  );

  let p = particles[iid];
  let worldPos = p.posAndPhase.xyz;
  let vel = p.velAndAccent.xyz;
  let headWeight = p.velAndAccent.w;

  let eye = params.camPos.xyz;
  let basis = buildBasis(eye, params.camTarget.xyz);
  let right = basis[0];
  let up = basis[1];
  let fwd = basis[2];

  let rel = worldPos - eye;
  let viewZ = dot(rel, fwd);
  var out: VsOut;

  if (viewZ <= 0.15) {
    out.position = vec4f(2.0, 2.0, 2.0, 1.0);
    out.localUv = vec2f(0.0);
    out.headWeight = 0.0;
    out.isAccentHead = 0.0;
    return out;
  }

  let viewX = dot(rel, right);
  let viewY = dot(rel, up);

  // Align razor-thin dash strictly along its geometric polyline tangent
  let speed = length(vel);
  var vDir = vec2f(dot(vel, right), dot(vel, up));
  if (length(vDir) < 0.005) {
    vDir = vec2f(1.0, 0.0);
  } else {
    vDir = normalize(vDir);
  }
  let vPerp = vec2f(-vDir.y, vDir.x);

  let q = quad[vid];
  let shardLen = 0.018 + min(0.038, speed * 0.011) + headWeight * 0.016;
  let shardThick = 0.0018;
  let corner = vDir * (q.x * shardLen) + vPerp * (q.y * shardThick);

  let aspect = params.resolution.z;
  let tanHalfFov = tan(params.camPos.w * 0.5);

  let vx = viewX + corner.x;
  let vy = viewY + corner.y;

  let ndcX = vx / (viewZ * tanHalfFov * aspect);
  let ndcY = vy / (viewZ * tanHalfFov);

  let trackId = iid % 8u;
  let slotInTrack = iid / 8u;
  let isLead = select(0.0, 1.0, (slotInTrack == 0u) && ((trackId % 3u) == 0u));

  out.position = vec4f(ndcX, ndcY, 0.5, 1.0);
  out.localUv = q;
  out.headWeight = headWeight;
  out.isAccentHead = isLead;
  return out;
}

@fragment
fn fs_main(fragIn: VsOut) -> @location(0) vec4f {
  // Razor-thin geometric track dash fading cleanly from lead head -> tail
  let taper = smoothstep(-1.0, 0.6, fragIn.localUv.x);
  let edge = step(abs(fragIn.localUv.y), 0.90);
  if (edge < 0.5) {
    discard;
  }

  let toonMix = params.resolution.w;
  let mono = mix(vec3f(0.62, 0.68, 0.78), vec3f(0.84, 0.88, 0.96), toonMix);
  let accentPop = params.accent.rgb * (0.4 + params.accent.w * 1.3);
  let col = mix(mono, accentPop, fragIn.isAccentHead * params.accent.w);

  let brightness = (0.04 + fragIn.headWeight * 0.28 + params.drums.z * 0.10) * taper * 0.42;
  return vec4f(col * brightness, 1.0);
}
