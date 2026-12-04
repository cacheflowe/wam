/**
 * ClusterPhysics — Pure-JS 3D center-clustered physics simulation for
 * minimalist, razor-thin architectural cuboids (blades, planes, bars, plates).
 *
 * - Central gravity continuously draws all bodies toward `center` in 360° void space.
 * - Pairwise soft-sphere packing keeps bodies clustered tightly without overlap.
 * - Musical instrument triggers fire outward radial blasts, shear impulses,
 *   45°/90°/180° rotational snaps, and restrained color accents on a small subset.
 */

export const SNAP_STEP = Math.PI / 4; // 45 deg
export const CLUSTER_ROLES = Object.freeze(["kick", "snare", "hihat", "bass", "pad", "sampler"]);
const KINDS = ["blade", "plane", "bar", "plate"];

function fract(v) {
  return v - Math.floor(v);
}

function pseudoRand(seed) {
  return fract(Math.sin(seed * 127.1 + 311.7) * 43758.5453123);
}

export function quantizeAngle(rad, step = SNAP_STEP) {
  return Math.round(rad / step) * step;
}

export class ClusterPhysics {
  constructor({
    count = 30,
    center = [0, 1.85, 0],
    floorY = null,
    gravity = 11.8,
    damping = 4.6,
    repulsion = 24,
  } = {}) {
    this.center = [...center];
    this.floorY = floorY;
    this.gravity = gravity;
    this.damping = damping;
    this.repulsion = repulsion;
    this.bodies = [];
    this._accentCursor = 0;

    for (let i = 0; i < count; i++) {
      const a1 = pseudoRand(i + 1) * Math.PI * 2;
      const a2 = (pseudoRand(i + 41) - 0.5) * Math.PI * 0.9;
      const r = 0.4 + pseudoRand(i + 97) * 1.4;
      const kind = KINDS[i % KINDS.length];
      const role = CLUSTER_ROLES[i % CLUSTER_ROLES.length];
      // Only a small curated subset (~16%) can ever light up with instrument color pops
      const isAccent = i % 6 === 0;

      // Thin razor-sharp architectural cuboids (no bulky cubes or extruded prisms)
      const baseScale =
        kind === "blade"
          ? [0.16 + pseudoRand(i + 3) * 0.22, 1.15 + pseudoRand(i + 5) * 1.1, 0.03]
          : kind === "plane"
            ? [0.78 + pseudoRand(i + 7) * 0.68, 0.68 + pseudoRand(i + 9) * 0.62, 0.018]
            : kind === "bar"
              ? [0.048 + pseudoRand(i + 11) * 0.032, 1.25 + pseudoRand(i + 13) * 1.1, 0.048 + pseudoRand(i + 11) * 0.032]
              : [0.52 + pseudoRand(i + 15) * 0.42, 0.2 + pseudoRand(i + 16) * 0.18, 0.034];

      const radius = Math.max(baseScale[0], baseScale[1], baseScale[2]) * 0.36;
      const rx = quantizeAngle(pseudoRand(i + 17) * Math.PI, SNAP_STEP * 2);
      const ry = quantizeAngle(pseudoRand(i + 19) * Math.PI * 2, SNAP_STEP);
      const rz = quantizeAngle(pseudoRand(i + 23) * Math.PI, SNAP_STEP * 2);

      const initY = this.center[1] + Math.sin(a2) * r;
      this.bodies.push({
        index: i,
        kind,
        role,
        isAccent,
        pos: [
          this.center[0] + Math.cos(a1) * Math.cos(a2) * r,
          typeof this.floorY === "number" ? Math.max(this.floorY + radius * 0.6, initY) : initY,
          this.center[2] + Math.sin(a1) * Math.cos(a2) * r,
        ],
        vel: [0, 0, 0],
        rot: [rx, ry, rz],
        targetRot: [rx, ry, rz],
        baseScale,
        scale: [...baseScale],
        scaleVel: [0, 0, 0],
        radius,
        mass: 0.65 + radius * 0.45,
        flash: 0,
        colorFlash: 0,
        popColor: null,
      });
    }
  }

  _fireColorAccent(color, maxCount = 1) {
    if (!color) return;
    const accentBodies = this.bodies.filter((b) => b.isAccent);
    if (!accentBodies.length) return;
    for (let k = 0; k < maxCount; k++) {
      const target = accentBodies[(this._accentCursor + k) % accentBodies.length];
      target.colorFlash = 1;
      target.popColor = color;
    }
    this._accentCursor = (this._accentCursor + 1) % accentBodies.length;
  }

  applyImpulse(role, { strength = 1, pitch = 0.5, accent = false, color = null, step = 0 } = {}) {
    const mult = accent ? 1.38 : 1;
    const mag = Math.max(0.15, Number(strength) || 0.8) * mult;
    const [cx, cy, cz] = this.center;

    if (role === "kick" || role === "snare" || role === "sampler" || (role === "bass" && accent)) {
      this._fireColorAccent(color, accent ? 2 : 1);
    }

    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i];
      const dx = b.pos[0] - cx;
      const dy = b.pos[1] - cy;
      const dz = b.pos[2] - cz;
      const len = Math.hypot(dx, dy, dz) || 0.001;
      const nx = dx / len;
      const ny = dy / len;
      const nz = dz / len;
      const matchesRole = b.role === role;

      if (role === "kick") {
        const push = (matchesRole ? 9.5 : 4.2) * mag / b.mass;
        b.vel[0] += nx * push;
        b.vel[1] += ny * push;
        b.vel[2] += nz * push;
        if (matchesRole) {
          b.scale[1] *= 0.86;
          b.scale[0] *= 1.12;
          b.flash = 1;
        }
      } else if (role === "snare") {
        if (matchesRole || i % 3 === 0) {
          const sign = (i + step) % 2 === 0 ? 1 : -1;
          b.targetRot[1] += sign * (matchesRole ? Math.PI / 2 : SNAP_STEP);
          if (matchesRole) b.targetRot[2] += sign * SNAP_STEP;
          b.vel[0] += sign * (matchesRole ? 6.4 : 2.8) * mag;
          b.vel[2] += (nz >= 0 ? 1 : -1) * 2.2 * mag;
          b.flash = Math.max(b.flash, matchesRole ? 1 : 0.65);
        }
      } else if (role === "hihat") {
        if (matchesRole || b.kind === "plane") {
          const dir = (i + step) % 2 === 0 ? 1 : -1;
          b.targetRot[0] += dir * SNAP_STEP;
          b.vel[1] += 1.4 * mag * dir;
          b.flash = Math.max(b.flash, 0.85 * mag);
        }
      } else if (role === "bass") {
        if (matchesRole || i % 4 === 1) {
          const stretch = 1 + (0.25 + pitch * 0.65) * mag;
          const axis = step % 3;
          b.scale[axis] = b.baseScale[axis] * stretch;
          b.vel[0] += nx * 2.6 * mag;
          b.vel[2] += nz * 2.6 * mag;
          b.flash = Math.max(b.flash, 0.78 * mag);
        }
      } else if (role === "pad") {
        const swirl = 2.6 * mag / b.mass;
        b.vel[0] += -nz * swirl;
        b.vel[2] += nx * swirl;
        if (matchesRole) {
          b.targetRot[1] += accent ? Math.PI : SNAP_STEP;
          b.flash = Math.max(b.flash, 0.8);
        }
      } else {
        if (matchesRole || i % 5 === step % 5) {
          const push = 4.6 * mag / b.mass;
          b.vel[0] += nx * push;
          b.vel[1] += ny * push * 0.7 + 1.4 * mag;
          b.vel[2] += nz * push;
          b.targetRot[2] += Math.PI / 2;
          b.flash = 1;
        }
      }
    }
  }

  step(deltaSec, { downbeatPulse = 0 } = {}) {
    const dt = Math.max(0, Math.min(0.05, deltaSec || 0));
    if (dt === 0) return;

    const [cx, cy, cz] = this.center;
    const damp = Math.exp(-this.damping * dt);
    const rotSpring = Math.min(1, dt * 14);
    const scaleSpring = Math.min(1, dt * 11);
    const flashDecay = Math.exp(-dt * 8.5);
    const colorDecay = Math.exp(-dt * 10);
    const n = this.bodies.length;

    // 1. Central inward gravity (+ gentle downbeat tighten)
    const g = this.gravity * (1 + downbeatPulse * 0.35);
    for (let i = 0; i < n; i++) {
      const b = this.bodies[i];
      b.vel[0] += (cx - b.pos[0]) * g * dt;
      b.vel[1] += (cy - b.pos[1]) * g * dt;
      b.vel[2] += (cz - b.pos[2]) * g * dt;
    }

    // 2. Pairwise elastic packing repulsion so thin cuboids cluster edge-to-edge cleanly
    for (let i = 0; i < n; i++) {
      const a = this.bodies[i];
      for (let j = i + 1; j < n; j++) {
        const b = this.bodies[j];
        const dx = b.pos[0] - a.pos[0];
        const dy = b.pos[1] - a.pos[1];
        const dz = b.pos[2] - a.pos[2];
        const minDist = (a.radius + b.radius) * 0.92;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq >= minDist * minDist) continue;

        const dist = Math.sqrt(distSq) || 0.001;
        const overlap = (minDist - dist) / minDist;
        const force = overlap * this.repulsion * dt;
        const nx = dx / dist;
        const ny = dy / dist;
        const nz = dz / dist;

        a.vel[0] -= nx * force;
        a.vel[1] -= ny * force;
        a.vel[2] -= nz * force;
        b.vel[0] += nx * force;
        b.vel[1] += ny * force;
        b.vel[2] += nz * force;
      }
    }

    // 3. Integrate position, optional floor bounce, damping, quantized rotation & scale recovery
    for (let i = 0; i < n; i++) {
      const b = this.bodies[i];
      b.vel[0] *= damp;
      b.vel[1] *= damp;
      b.vel[2] *= damp;

      b.pos[0] += b.vel[0] * dt;
      b.pos[1] += b.vel[1] * dt;
      b.pos[2] += b.vel[2] * dt;

      if (typeof this.floorY === "number") {
        const minY = this.floorY + b.radius * 0.55;
        if (b.pos[1] < minY) {
          b.pos[1] = minY;
          if (b.vel[1] < 0) b.vel[1] *= -0.45;
        }
      }

      for (let k = 0; k < 3; k++) {
        b.rot[k] += (b.targetRot[k] - b.rot[k]) * rotSpring;
        b.scale[k] += (b.baseScale[k] - b.scale[k]) * scaleSpring;
      }

      b.flash *= flashDecay;
      b.colorFlash *= colorDecay;
      if (b.flash < 1e-3) b.flash = 0;
      if (b.colorFlash < 1e-3) b.colorFlash = 0;
    }
  }
}
