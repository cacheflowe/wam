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

fn rot2(p: vec2f, a: f32) -> vec2f {
  let c = cos(a);
  let s = sin(a);
  return vec2f(p.x * c - p.y * s, p.x * s + p.y * c);
}

fn sdBox(p: vec3f, b: vec3f) -> f32 {
  let q = abs(p) - b;
  return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0);
}

fn sdOctFrame(p: vec3f, ext: vec3f, bevel: f32) -> f32 {
  return sdBox(p, ext) - bevel;
}

struct Hit {
  dist: f32,
  matId: f32, // 0 = obsidian blade, 1 = refractive smoked glass core, 2 = rare accent slit
};

fn minHit(a: Hit, b: Hit) -> Hit {
  if (a.dist < b.dist) {
    return a;
  }
  return b;
}

// Clean, sparse minimalist architectural smoked-glass centerpiece (4 bold sculptural forms)
fn mapGlassCore(p: vec3f) -> f32 {
  let t = params.camTarget.w;
  let bass = params.synth.x;
  let pad = params.synth.y;
  let kick = params.drums.x;
  let barPhase = params.rhythm.y;
  let barSnap = params.rhythm.w;

  var q = p - vec3f(0.0, 1.85, 0.0);
  let slowRot = 0.78539816 * 0.5 + barPhase * 0.25 + t * 0.06;
  let xzRot = rot2(q.xz, slowRot);
  q.x = xzRot.x;
  q.z = xzRot.y;

  let breathe = 1.0 + kick * 0.12 + bass * 0.06;

  // 1. Tall central beveled smoked-glass monolith
  let monolith = sdOctFrame(q, vec3f(0.32, 1.32, 0.16) * breathe, 0.024);

  // 2. Intersecting 45 deg diagonal smoked-glass plate
  var q1 = q - vec3f(0.28 + bass * 0.18, -0.10, 0.0);
  let xy1 = rot2(q1.xy, 0.78539816);
  q1.x = xy1.x;
  q1.y = xy1.y;
  let diagPlate = sdOctFrame(q1, vec3f(1.12, 0.34, 0.065), 0.016);

  // 3. One wide, open architectural glass frame/portal rotated in 45 deg increments
  var q2 = q;
  let xz2 = rot2(q2.xz, 0.78539816 * (floor(barSnap % 4.0) + 1.0) + pad * 0.35);
  q2.x = xz2.x;
  q2.z = xz2.y;
  let frameOuter = sdOctFrame(q2, vec3f(1.38, 1.38, 0.075), 0.016);
  let frameHole = sdOctFrame(q2, vec3f(1.16, 1.16, 0.25), 0.010);
  let openPortal = max(frameOuter, -frameHole);

  // 4. Asymmetric floating smoked-glass cantilever bar
  var q3 = q - vec3f(-0.82, 0.42 + pad * 0.18, 0.58);
  let yz3 = rot2(q3.yz, 0.78539816);
  q3.y = yz3.x;
  q3.z = yz3.y;
  let cantilever = sdOctFrame(q3, vec3f(0.11, 0.88, 0.11), 0.015);

  return min(min(monolith, diagPlate), min(openPortal, cantilever));
}

// Sharp 45/90/180 razor-thin architectural obsidian planes & blades
fn mapArchitecture(p: vec3f) -> Hit {
  let center = vec3f(0.0, 1.85, 0.0);
  let q = p - center;

  let beatStep = floor(params.rhythm.z / 4.0);
  let barSnap = params.rhythm.w;
  let kickOut = params.drums.x * 0.55;
  let snareSnap = floor(params.drums.y * 2.0 + 0.5) * 0.78539816; // 45 deg quantization

  var res = Hit(1000.0, 0.0);

  // Blade 0: tall central vertical monolith fin
  var p0 = q;
  let xz0 = rot2(p0.xz, 0.78539816 * floor(barSnap % 4.0) + snareSnap * 0.5);
  p0.x = xz0.x;
  p0.z = xz0.y;
  p0.x -= (1.55 + kickOut);
  res = minHit(res, Hit(sdBox(p0, vec3f(0.24, 1.85, 0.024)), 0.0));

  // Blade 1: opposing 90 deg counter-plane
  var p1 = q;
  let xz1 = rot2(p1.xz, -0.78539816 * 2.0 + beatStep * 0.78539816);
  p1.x = xz1.x;
  p1.z = xz1.y;
  p1.z += (1.68 + kickOut * 0.8);
  res = minHit(res, Hit(sdBox(p1, vec3f(1.45, 0.64, 0.018)), 0.0));

  // Blade 2: 45 deg diagonal slicing plate
  var p2 = q;
  let xy2 = rot2(p2.xy, 0.78539816);
  p2.x = xy2.x;
  p2.y = xy2.y;
  p2.z -= (1.58 + params.synth.x * 0.45);
  res = minHit(res, Hit(sdBox(p2, vec3f(1.55, 0.032, 0.48)), 0.0));

  // Blade 3: narrow vertical spire bar
  var p3 = q + vec3f(-1.62 - kickOut * 0.7, 0.35, 1.05);
  let xz3 = rot2(p3.xz, 0.78539816);
  p3.x = xz3.x;
  p3.z = xz3.y;
  res = minHit(res, Hit(sdBox(p3, vec3f(0.045, 2.15, 0.045)), 0.0));

  // Blade 4: cantilevered horizontal dark shelf
  var p4 = q - vec3f(1.25, -1.05 - kickOut * 0.45, -1.32);
  let xz4 = rot2(p4.xz, 1.5707963 * (barSnap % 2.0));
  p4.x = xz4.x;
  p4.z = xz4.y;
  res = minHit(res, Hit(sdBox(p4, vec3f(1.55, 0.022, 0.38)), 0.0));

  // Blade 5: rear 45 deg razor wing
  var p5 = q - vec3f(-0.45, 0.55, -1.85 - kickOut * 0.6);
  let yz5 = rot2(p5.yz, 0.78539816);
  p5.y = yz5.x;
  p5.z = yz5.y;
  res = minHit(res, Hit(sdBox(p5, vec3f(1.05, 0.58, 0.02)), 0.0));

  // Rare Accent Slit (matId = 2.0) — razor thin architectural filament
  var p6 = q - vec3f(1.75 + kickOut * 0.5, 0.15, 0.55);
  let xy6 = rot2(p6.xy, 0.78539816 * select(0.0, 1.0, (u32(barSnap) % 2u) == 1u));
  p6.x = xy6.x;
  p6.y = xy6.y;
  res = minHit(res, Hit(sdBox(p6, vec3f(0.016, 1.35, 0.02)), 2.0));

  return res;
}

fn mapScene(p: vec3f) -> Hit {
  let arch = mapArchitecture(p);
  let glassDist = mapGlassCore(p);
  return minHit(arch, Hit(glassDist, 1.0));
}

fn mapSolid(p: vec3f) -> f32 {
  return mapArchitecture(p).dist;
}

fn calcNormal(p: vec3f) -> vec3f {
  let e = vec2f(0.001, -0.001);
  return normalize(
    e.xyy * mapScene(p + e.xyy).dist +
    e.yyx * mapScene(p + e.yyx).dist +
    e.yxy * mapScene(p + e.yxy).dist +
    e.xxx * mapScene(p + e.xxx).dist
  );
}

fn calcSolidNormal(p: vec3f) -> vec3f {
  let e = vec2f(0.001, -0.001);
  return normalize(
    e.xyy * mapSolid(p + e.xyy) +
    e.yyx * mapSolid(p + e.yyx) +
    e.yxy * mapSolid(p + e.yxy) +
    e.xxx * mapSolid(p + e.xxx)
  );
}

fn calcSoftShadow(ro: vec3f, rd: vec3f, tMin: f32, tMax: f32, k: f32) -> f32 {
  var res = 1.0;
  var t = tMin;
  for (var i = 0; i < 24; i++) {
    let h = mapSolid(ro + rd * t);
    if (h < 0.0008) {
      return 0.02;
    }
    res = min(res, k * h / t);
    t += clamp(h, 0.03, 0.35);
    if (t > tMax) {
      break;
    }
  }
  return clamp(res, 0.02, 1.0);
}

fn calcAO(pos: vec3f, nor: vec3f) -> f32 {
  var occ = 0.0;
  var sca = 1.0;
  for (var i = 0; i < 5; i++) {
    let h = 0.04 + 0.12 * f32(i);
    let d = mapScene(pos + nor * h).dist;
    occ += (h - d) * sca;
    sca *= 0.65;
  }
  return clamp(1.0 - 1.55 * occ, 0.08, 1.0);
}

fn envMap(rd: vec3f, l1Dir: vec3f, l2Dir: vec3f) -> vec3f {
  let slit1 = pow(clamp(dot(rd, normalize(l1Dir)), 0.0, 1.0), 42.0) * 2.8;
  let slit2 = pow(clamp(dot(rd, normalize(l2Dir)), 0.0, 1.0), 34.0) * 1.9;
  let horizonBand = smoothstep(0.04, 0.0, abs(rd.y - 0.12)) * 0.24;
  let orthoBand = smoothstep(0.03, 0.0, abs(rd.x + rd.y * 0.5)) * 0.12;
  return vec3f(0.001, 0.0014, 0.0026)
    + vec3f(0.95, 0.97, 1.0) * (slit1 + horizonBand)
    + vec3f(0.65, 0.78, 0.95) * (slit2 + orthoBand);
}

fn shadeObsidianSurface(pos: vec3f, nor: vec3f, rd: vec3f, matId: f32, l1Pos: vec3f, l2Pos: vec3f) -> vec3f {
  let toonMix = params.resolution.w;
  let ao = calcAO(pos, nor);
  let v = -rd;

  let toL1 = l1Pos - pos;
  let l1Dist = length(toL1);
  let l1 = toL1 / max(l1Dist, 0.001);
  let sh1 = calcSoftShadow(pos + nor * 0.008, l1, 0.04, min(10.0, l1Dist), 14.0);
  let att1 = 22.0 / (1.0 + l1Dist * l1Dist * 0.22);

  let toL2 = l2Pos - pos;
  let l2Dist = length(toL2);
  let l2 = toL2 / max(l2Dist, 0.001);
  let sh2 = calcSoftShadow(pos + nor * 0.008, l2, 0.04, min(10.0, l2Dist), 12.0);
  let att2 = 16.0 / (1.0 + l2Dist * l2Dist * 0.26);

  let h1 = normalize(l1 + v);
  let h2 = normalize(l2 + v);
  let ndv = max(dot(nor, v), 0.0);
  let fresnel = 0.07 + 0.93 * pow(1.0 - ndv, 4.5);

  let diff1 = max(dot(nor, l1), 0.0) * sh1 * att1;
  let diff2 = max(dot(nor, l2), 0.0) * sh2 * att2;
  let spec1 = pow(max(dot(nor, h1), 0.0), 150.0) * sh1 * att1 * 1.45;
  let spec2 = pow(max(dot(nor, h2), 0.0), 120.0) * sh2 * att2 * 1.1;

  let reflDir = reflect(rd, nor);
  let reflCol = envMap(reflDir, l1, l2);

  let baseAlbedo = vec3f(0.012, 0.014, 0.02);
  var glossy = baseAlbedo * (diff1 * 0.05 + diff2 * 0.04 + 0.02) * ao
    + vec3f(spec1 + spec2) * vec3f(0.95, 0.97, 1.0)
    + reflCol * fresnel * (0.7 + 0.3 * ao);

  let band1 = smoothstep(0.18, 0.22, max(dot(nor, l1), 0.0) * sh1);
  let band2 = smoothstep(0.55, 0.60, max(dot(nor, h1), 0.0) * sh1);
  let rim = smoothstep(0.42, 0.14, ndv);
  var toon = vec3f(0.008, 0.01, 0.014)
    + vec3f(0.06, 0.07, 0.09) * band1
    + vec3f(0.7, 0.74, 0.82) * band2
    + vec3f(0.88, 0.92, 1.0) * rim * 0.72;

  var out = mix(glossy, toon, toonMix);

  if (matId > 1.5) {
    let popPower = 0.12 + params.accent.w * 3.4;
    out += params.accent.rgb * popPower;
  }

  return out;
}

@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let ndc = vec2f(uv.x * 2.0 - 1.0, (1.0 - uv.y) * 2.0 - 1.0);
  let aspect = params.resolution.z;
  let tanHalfFov = tan(params.camPos.w * 0.5);

  let eye = params.camPos.xyz;
  let fwd = normalize(params.camTarget.xyz - eye);
  let right = normalize(cross(fwd, vec3f(0.0, 1.0, 0.0)));
  let up = cross(right, fwd);
  let rd = normalize(fwd + right * (ndc.x * aspect * tanHalfFov) + up * (ndc.y * tanHalfFov));

  let beatAngle = params.rhythm.x * 1.5707963 + params.rhythm.y * 6.2831853 + params.camTarget.w * 0.35;
  let l1Pos = vec3f(cos(beatAngle) * 4.4, 3.4 + params.drums.x * 1.4, sin(beatAngle) * 4.4);
  let l2Pos = vec3f(-cos(beatAngle * 0.7) * 3.9, 0.5 + params.drums.y * 1.8, -sin(beatAngle * 0.7) * 4.1);

  var col = envMap(rd, l1Pos - vec3f(0.0, 1.85, 0.0), l2Pos - vec3f(0.0, 1.85, 0.0)) * 0.05;

  // Tightened primary march to eliminate surface grazing/stepping artifacts
  var t = 0.1;
  var hit = Hit(-1.0, -1.0);
  for (var i = 0; i < 104; i++) {
    let p = eye + rd * t;
    let d = mapScene(p);
    if (d.dist < 0.0009) {
      hit = Hit(t, d.matId);
      break;
    }
    t += max(d.dist * 0.78, 0.0012);
    if (t > 24.0) {
      break;
    }
  }

  if (hit.dist > 0.0) {
    let pos = eye + rd * hit.dist;
    let nor = calcNormal(pos);

    if (hit.matId > 0.5 && hit.matId < 1.5) {
      // Iterative architectural smoked-glass structure with crisp dual specular + clean refraction
      let toonMix = params.resolution.w;
      let ao = calcAO(pos, nor);
      let refl = reflect(rd, nor);
      let refrR = refract(rd, nor, 1.0 / 1.44);
      let refrG = refract(rd, nor, 1.0 / 1.49);
      let refrB = refract(rd, nor, 1.0 / 1.54);

      // Step cleanly past glass surface before sampling obsidian blades behind it
      let refrStart = pos - nor * 0.025;
      var bgCol = envMap(refrG, l1Pos - pos, l2Pos - pos) * 0.45;
      var tr = 0.06;
      for (var j = 0; j < 26; j++) {
        let rp = refrStart + refrG * tr;
        let sd = mapSolid(rp);
        if (sd < 0.0025) {
          let sn = calcSolidNormal(rp);
          bgCol = shadeObsidianSurface(rp, sn, refrG, 0.0, l1Pos, l2Pos);
          break;
        }
        tr += max(sd * 0.85, 0.045);
        if (tr > 9.0) {
          break;
        }
      }

      // Clean chromatic dispersion across RGB IORs
      let dispR = envMap(refrR, l1Pos - pos, l2Pos - pos).r;
      let dispB = envMap(refrB, l1Pos - pos, l2Pos - pos).b;
      let refracted = vec3f(
        mix(bgCol.r, dispR, 0.25),
        bgCol.g,
        mix(bgCol.b, dispB, 0.38)
      );

      let toL1 = normalize(l1Pos - pos);
      let toL2 = normalize(l2Pos - pos);
      let h1 = normalize(toL1 - rd);
      let h2 = normalize(toL2 - rd);
      let glassSpec = pow(max(dot(nor, h1), 0.0), 180.0) * 1.9 + pow(max(dot(nor, h2), 0.0), 140.0) * 1.25;

      let ndv = max(dot(nor, -rd), 0.0);
      let f0 = 0.085;
      let fresnel = f0 + (1.0 - f0) * pow(1.0 - ndv, 4.2);
      let reflCol = envMap(refl, l1Pos - pos, l2Pos - pos) * (1.2 + params.drums.x * 0.45);

      let smokedGlass = refracted * exp(-vec3f(1.15, 1.02, 0.90) * (0.42 + (1.0 - ao) * 0.55))
        + reflCol * fresnel * ao
        + vec3f(glassSpec) * vec3f(0.96, 0.98, 1.0)
        + params.accent.rgb * (params.accent.w * 0.3 * fresnel);

      let toonRim = smoothstep(0.38, 0.11, ndv);
      let toonFace = smoothstep(0.45, 0.52, max(dot(nor, h1), 0.0));
      let toonCore = vec3f(0.005, 0.007, 0.012)
        + vec3f(0.04, 0.045, 0.06) * ao
        + vec3f(0.95, 0.97, 1.0) * (toonRim * 1.1 + toonFace * 0.45);

      col = mix(smokedGlass, toonCore, toonMix);
    } else {
      col = shadeObsidianSurface(pos, nor, rd, hit.matId, l1Pos, l2Pos);
    }

    let fog = exp(-0.004 * hit.dist * hit.dist);
    col = mix(vec3f(0.001, 0.0014, 0.0026), col, fog);
  }

  return vec4f(max(col, vec3f(0.0)), 1.0);
}
