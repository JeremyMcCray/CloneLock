// js/physics.js — lightweight custom physics: vertical capsule vs axis-aligned boxes and ramps,
// gravity-free integration (the hero controller owns gravity), slopes, step-up, raycasts and
// segment tests against capsules/spheres for hit detection. No rendering code in here.
import { CONFIG } from './config.js';

const P = CONFIG.physics;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export function angLerp(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export class World {
  constructor() {
    this.boxes = [];
    this.hit = { t: 0, box: null, nx: 0, ny: 1, nz: 0 };
  }

  // Solid axis-aligned box. opts.invisible: arena seal (no wall jump / mantle, ignored by rays).
  addBox(x0, y0, z0, x1, y1, z1, opts = {}) {
    const b = { x0, y0, z0, x1, y1, z1, ramp: false, ya: y1, yb: y1, k: 0, invisible: !!opts.invisible, tag: opts.tag || '' };
    this.boxes.push(b);
    return b;
  }

  // Solid wedge: footprint [x0,x1]x[z0,z1], bottom at `base`, top surface ya at z0 rising/falling to yb at z1.
  addRamp(x0, z0, x1, z1, base, ya, yb, opts = {}) {
    const b = this.addBox(x0, base, z0, x1, Math.max(ya, yb), z1, opts);
    b.ramp = true; b.ya = ya; b.yb = yb; b.k = (yb - ya) / (z1 - z0);
    return b;
  }

  topAt(b, z) {
    if (!b.ramp) return b.y1;
    return b.ya + b.k * (clamp(z, b.z0, b.z1) - b.z0);
  }

  // Ray vs world. Returns true and fills this.hit when something is hit before maxT.
  raycast(ox, oy, oz, dx, dy, dz, maxT) {
    let best = maxT, found = null, bAxis = -1, bSign = 0;
    const boxes = this.boxes;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (b.invisible) continue;
      let t0 = 0, t1 = best, axis = -1, sign = 0;
      if (Math.abs(dx) < 1e-9) { if (ox < b.x0 || ox > b.x1) continue; }
      else {
        const inv = 1 / dx; let ta = (b.x0 - ox) * inv, tb = (b.x1 - ox) * inv, s = -1;
        if (ta > tb) { const q = ta; ta = tb; tb = q; s = 1; }
        if (ta > t0) { t0 = ta; axis = 0; sign = s; }
        if (tb < t1) t1 = tb;
        if (t0 > t1) continue;
      }
      if (Math.abs(dy) < 1e-9) { if (oy < b.y0 || oy > b.y1) continue; }
      else {
        const inv = 1 / dy; let ta = (b.y0 - oy) * inv, tb = (b.y1 - oy) * inv, s = -1;
        if (ta > tb) { const q = ta; ta = tb; tb = q; s = 1; }
        if (ta > t0) { t0 = ta; axis = 1; sign = s; }
        if (tb < t1) t1 = tb;
        if (t0 > t1) continue;
      }
      if (Math.abs(dz) < 1e-9) { if (oz < b.z0 || oz > b.z1) continue; }
      else {
        const inv = 1 / dz; let ta = (b.z0 - oz) * inv, tb = (b.z1 - oz) * inv, s = -1;
        if (ta > tb) { const q = ta; ta = tb; tb = q; s = 1; }
        if (ta > t0) { t0 = ta; axis = 2; sign = s; }
        if (tb < t1) t1 = tb;
        if (t0 > t1) continue;
      }
      if (b.ramp) {
        // Inside the bounding slab the solid part is everything below the sloped top plane.
        const f0 = oy + dy * t0 - (b.ya + b.k * (oz + dz * t0 - b.z0));
        if (f0 > 1e-6) {
          const df = dy - b.k * dz;
          if (df >= -1e-9) continue;
          const tc = t0 - f0 / df;
          if (tc > t1) continue;
          t0 = tc; axis = 3;
        }
      }
      if (t0 < best) { best = t0; found = b; bAxis = axis; bSign = sign; }
    }
    if (!found) return false;
    const h = this.hit;
    h.t = best; h.box = found; h.nx = 0; h.ny = 0; h.nz = 0;
    if (bAxis === 0) h.nx = bSign; else if (bAxis === 1) h.ny = bSign; else if (bAxis === 2) h.nz = bSign;
    else if (bAxis === 3) { const l = Math.hypot(1, found.k); h.ny = 1 / l; h.nz = -found.k / l; }
    else h.ny = 1;
    return true;
  }

  // Integrate a capsule body (x,y,z = feet centre) and resolve collisions with sub-steps.
  // Body fields: x,y,z,vx,vy,vz,r,h,grounded,slopeK, plus outputs wallHit/wallNx/wallNz/wallTop/wallInv/ceilHit.
  move(b, dt) {
    const was = b.grounded;
    const hd = Math.hypot(b.vx, b.vz) * dt, vd = Math.abs(b.vy) * dt;
    const n = Math.max(1, Math.ceil(hd / (b.r * 0.6)), Math.ceil(vd / 0.2));
    const s = dt / n;
    b.wallHit = false; b.ceilHit = false;
    for (let i = 0; i < n; i++) {
      b.x += b.vx * s; b.y += b.vy * s; b.z += b.vz * s;
      this.collide(b);
    }
    if (was && !b.grounded && b.vy <= 0.01) this.snapDown(b);
  }

  collide(b) {
    const r = b.r, r2 = r * r, sup2 = r2 * P.support * P.support, boxes = this.boxes;
    let ground = -Infinity, gk = 0;
    for (let i = 0; i < boxes.length; i++) {
      const c = boxes[i];
      if (b.x + r <= c.x0 || b.x - r >= c.x1 || b.z + r <= c.z0 || b.z - r >= c.z1) continue;
      if (b.y + b.h <= c.y0 || b.y > c.y1 + 0.05) continue;
      const cx = clamp(b.x, c.x0, c.x1), cz = clamp(b.z, c.z0, c.z1);
      const dx = b.x - cx, dz = b.z - cz, d2 = dx * dx + dz * dz;
      if (d2 >= r2) continue;
      const top = c.ramp ? c.ya + c.k * (cz - c.z0) : c.y1;
      const depth = top - b.y;
      if (depth < -0.05) continue;
      if (depth <= P.stepHeight) {
        // walkable top: stand on it once enough of the capsule is over the footprint.
        // Until then the rounded foot may overlap the lip, so low steps never act as walls.
        if (d2 <= sup2 && top > ground) { ground = top; gk = c.k; }
        continue;
      }
      if (c.y0 >= b.y + b.h * 0.55 && d2 <= sup2) {
        // ceiling
        if (b.vy > 0) { b.y = c.y0 - b.h; b.vy = 0; b.ceilHit = true; }
        continue;
      }
      // wall: push out horizontally
      let nx, nz;
      if (d2 > 1e-10) {
        const d = Math.sqrt(d2), p = r - d;
        nx = dx / d; nz = dz / d; b.x += nx * p; b.z += nz * p;
      } else {
        const pl = b.x - c.x0, pr = c.x1 - b.x, pn = b.z - c.z0, pf = c.z1 - b.z, m = Math.min(pl, pr, pn, pf);
        if (m === pl) { nx = -1; nz = 0; b.x = c.x0 - r; }
        else if (m === pr) { nx = 1; nz = 0; b.x = c.x1 + r; }
        else if (m === pn) { nx = 0; nz = -1; b.z = c.z0 - r; }
        else { nx = 0; nz = 1; b.z = c.z1 + r; }
      }
      const vn = b.vx * nx + b.vz * nz;
      if (vn < 0) { b.vx -= vn * nx; b.vz -= vn * nz; }
      b.wallHit = true; b.wallNx = nx; b.wallNz = nz; b.wallTop = top; b.wallInv = c.invisible;
    }
    if (ground > -Infinity) {
      if (b.y < ground) b.y = ground;
      if (b.vy <= 0.5) { b.grounded = true; b.slopeK = gk; if (b.vy < 0) b.vy = 0; }
      else b.grounded = false;
    } else b.grounded = false;
  }

  // Keep a walking body glued to stairs and down-slopes.
  snapDown(b) {
    const sup2 = b.r * b.r * P.support * P.support, boxes = this.boxes;
    let best = -Infinity, k = 0;
    for (let i = 0; i < boxes.length; i++) {
      const c = boxes[i];
      const cx = clamp(b.x, c.x0, c.x1), cz = clamp(b.z, c.z0, c.z1);
      const dx = b.x - cx, dz = b.z - cz;
      if (dx * dx + dz * dz > sup2) continue;
      const top = c.ramp ? c.ya + c.k * (cz - c.z0) : c.y1;
      if (top <= b.y + 0.05 && top >= b.y - P.snapDown && top > best) { best = top; k = c.k; }
    }
    if (best > -Infinity) { b.y = best; b.vy = 0; b.grounded = true; b.slopeK = k; }
  }

  // Would a capsule at this position intersect solid geometry?
  overlap(x, y, z, r, h) {
    const r2 = r * r, boxes = this.boxes;
    for (let i = 0; i < boxes.length; i++) {
      const c = boxes[i];
      if (x + r <= c.x0 || x - r >= c.x1 || z + r <= c.z0 || z - r >= c.z1) continue;
      if (y + h <= c.y0) continue;
      const cx = clamp(x, c.x0, c.x1), cz = clamp(z, c.z0, c.z1);
      const dx = x - cx, dz = z - cz;
      if (dx * dx + dz * dz >= r2) continue;
      const top = c.ramp ? c.ya + c.k * (cz - c.z0) : c.y1;
      if (y < top - 0.02) return true;
    }
    return false;
  }

  // Highest walkable surface at (x,z) that is not above y. -Infinity when there is none.
  groundBelow(x, z, y) {
    let best = -Infinity; const boxes = this.boxes;
    for (let i = 0; i < boxes.length; i++) {
      const c = boxes[i];
      if (c.invisible || x < c.x0 || x > c.x1 || z < c.z0 || z > c.z1) continue;
      const top = c.ramp ? c.ya + c.k * (z - c.z0) : c.y1;
      if (top <= y + 0.05 && top > best) best = top;
    }
    return best;
  }
}

// ---- segment tests (segment P->Q). Return the fraction t in [0,1] of first contact, or -1.

export function segSphere(px, py, pz, qx, qy, qz, cx, cy, cz, R) {
  const dx = qx - px, dy = qy - py, dz = qz - pz, fx = px - cx, fy = py - cy, fz = pz - cz;
  const c = fx * fx + fy * fy + fz * fz - R * R;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy + dz * dz;
  if (a < 1e-12) return -1;
  const b = 2 * (fx * dx + fy * dy + fz * dz), disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : -1;
}

// Vertical capsule with feet at (cx,cy,cz), total height H and radius R.
export function segCapsuleY(px, py, pz, qx, qy, qz, cx, cy, cz, H, R) {
  const lo = cy + R, hi = cy + Math.max(H - R, R);
  const dx = qx - px, dz = qz - pz, dy = qy - py, fx = px - cx, fz = pz - cz;
  const a = dx * dx + dz * dz, c = fx * fx + fz * fz - R * R;
  if (c <= 0) {
    if (py >= lo && py <= hi) return 0;
  } else if (a > 1e-12) {
    const b = 2 * (fx * dx + fz * dz), disc = b * b - 4 * a * c;
    if (disc < 0) return -1;
    const t = (-b - Math.sqrt(disc)) / (2 * a);
    if (t >= 0 && t <= 1) { const y = py + dy * t; if (y >= lo && y <= hi) return t; }
  } else return -1;
  const t1 = segSphere(px, py, pz, qx, qy, qz, cx, lo, cz, R);
  const t2 = segSphere(px, py, pz, qx, qy, qz, cx, hi, cz, R);
  if (t1 < 0) return t2;
  if (t2 < 0) return t1;
  return Math.min(t1, t2);
}

// Segment vs axis-aligned box given as centre-relative half extents (used for barriers in local space).
export function segBoxLocal(px, py, pz, qx, qy, qz, x0, y0, z0, x1, y1, z1) {
  let t0 = 0, t1 = 1;
  const o = [px, py, pz], d = [qx - px, qy - py, qz - pz], lo = [x0, y0, z0], hi = [x1, y1, z1];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) { if (o[i] < lo[i] || o[i] > hi[i]) return -1; continue; }
    let ta = (lo[i] - o[i]) / d[i], tb = (hi[i] - o[i]) / d[i];
    if (ta > tb) { const q = ta; ta = tb; tb = q; }
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    if (t0 > t1) return -1;
  }
  return t0;
}
