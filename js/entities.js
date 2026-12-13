// js/entities.js — the arena (procedural geometry + colliders), the host-authoritative simulation
// (troopers, Guardians, orbs, pickups, health, souls, score, win check), the snapshot-driven world view
// used by both players for rendering and local hit detection, and pooled bullets/particles.
import * as THREE from 'three';
import { CONFIG, teamSign, teamColor, laneY } from './config.js';
import { clamp, lerp, segSphere, segCapsuleY } from './physics.js';
import { M, TK, SRC, ANIM, SnapBuffer } from './net.js';
import { computeStats, tryBuy, trySell, onSpawnPlatform } from './shop.js';

const MAP = CONFIG.map, TR = CONFIG.trooper, WV = CONFIG.waves, SO = CONFIG.souls, GD = CONFIG.guardian, HC = CONFIG.hero, CL = CONFIG.net.claim;
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;
const dist2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

function mulberry(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ================================================================== procedural textures
function tex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function speckle(g, w, h, n, lo, hi, rng, alpha = 0.3) {
  for (let i = 0; i < n; i++) {
    const v = (lo + rng() * (hi - lo)) | 0;
    g.fillStyle = `rgba(${v},${v},${v},${alpha})`;
    g.fillRect(rng() * w, rng() * h, 1 + rng() * 2.5, 1 + rng() * 2.5);
  }
}
export function glowTexture() {
  return tex(64, 64, (g, w) => {
    const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, w);
  });
}
function facade(rng, base, litChance) {
  const cols = 3, rows = 2, lit = [];
  for (let i = 0; i < cols * rows; i++) lit.push(rng() < litChance ? (rng() < 0.7 ? '#ffcf87' : '#9fd6ff') : null);
  const panes = (g, w, h, emissive) => {
    const cw = w / cols, rh = h / rows;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = c * cw + cw * 0.22, y = r * rh + rh * 0.2, pw = cw * 0.56, ph = rh * 0.5, col = lit[r * cols + c];
      if (emissive) { if (col) { g.fillStyle = col; g.globalAlpha = 0.85; g.fillRect(x, y, pw, ph); g.globalAlpha = 1; g.fillStyle = '#000'; g.fillRect(x + pw / 2 - 1, y, 2, ph); } }
      else {
        g.fillStyle = '#14161d'; g.fillRect(x - 4, y - 4, pw + 8, ph + 8);
        g.fillStyle = col || '#0b0e15'; g.fillRect(x, y, pw, ph);
        g.fillStyle = '#14161d'; g.fillRect(x + pw / 2 - 1, y, 2, ph);
      }
    }
  };
  const map = tex(256, 256, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 900, 10, 90, rng, 0.18);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    for (let r = 0; r <= 2; r++) g.fillRect(0, r * (h / 2) - 3, w, 6);
    panes(g, w, h, false);
  });
  const emissive = tex(256, 256, (g, w, h) => { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); panes(g, w, h, true); });
  return new THREE.MeshLambertMaterial({ map, emissive: 0xffffff, emissiveMap: emissive, emissiveIntensity: 0.85 });
}

// ================================================================== static geometry batching
class Batch {
  constructor() { this.groups = new Map(); }
  g(mat) {
    let g = this.groups.get(mat);
    if (!g) { g = { pos: [], nor: [], uv: [], idx: [] }; this.groups.set(mat, g); }
    return g;
  }
  quad(g, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nx, ny, nz, u0, v0, u1, v1) {
    const i = g.pos.length / 3;
    g.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
    g.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    g.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    g.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  // Box with world-space UVs (s = texture repeats per metre). topMat lets roofs differ from walls.
  box(mat, x0, y0, z0, x1, y1, z1, s = 0.25, topMat = null) {
    const g = this.g(mat), t = topMat ? this.g(topMat) : g;
    this.quad(g, x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, 1, 0, 0, z1 * s, y0 * s, z0 * s, y1 * s);
    this.quad(g, x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, -1, 0, 0, z0 * s, y0 * s, z1 * s, y1 * s);
    this.quad(t, x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, 0, 1, 0, x0 * s, z1 * s, x1 * s, z0 * s);
    this.quad(g, x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, 0, -1, 0, x0 * s, z0 * s, x1 * s, z1 * s);
    this.quad(g, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, 0, 0, 1, x0 * s, y0 * s, x1 * s, y1 * s);
    this.quad(g, x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, 0, 0, -1, x1 * s, y0 * s, x0 * s, y1 * s);
  }
  // Wedge: top surface ya at z0 to yb at z1.
  ramp(mat, x0, z0, x1, z1, base, ya, yb, s = 0.25) {
    const g = this.g(mat), L = z1 - z0, nl = Math.hypot(L, ya - yb);
    this.quad(g, x0, yb, z1, x1, yb, z1, x1, ya, z0, x0, ya, z0, 0, L / nl, (ya - yb) / nl, x0 * s, z1 * s, x1 * s, z0 * s);
    this.quad(g, x1, base, z1, x1, base, z0, x1, ya, z0, x1, yb, z1, 1, 0, 0, z1 * s, base * s, z0 * s, Math.max(ya, yb) * s);
    this.quad(g, x0, base, z0, x0, base, z1, x0, yb, z1, x0, ya, z0, -1, 0, 0, z0 * s, base * s, z1 * s, Math.max(ya, yb) * s);
    if (yb > base + 0.01) this.quad(g, x0, base, z1, x1, base, z1, x1, yb, z1, x0, yb, z1, 0, 0, 1, x0 * s, base * s, x1 * s, yb * s);
    if (ya > base + 0.01) this.quad(g, x1, base, z0, x0, base, z0, x0, ya, z0, x1, ya, z0, 0, 0, -1, x1 * s, base * s, x0 * s, ya * s);
  }
  // Flat ground decal with 0..1 UVs.
  decal(mat, x, y, z, r) {
    this.quad(this.g(mat), x - r, y, z + r, x + r, y, z + r, x + r, y, z - r, x - r, y, z - r, 0, 1, 0, 0, 0, 1, 1);
  }
  build(scene) {
    for (const [mat, g] of this.groups) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.nor, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
      geo.setIndex(g.idx);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.matrixAutoUpdate = false;
      if (mat.transparent) mesh.renderOrder = 1;
      scene.add(mesh);
    }
  }
}

// ================================================================== the arena
// Stylised night-time street: fog, warm lamps, amber base at -Z, teal base at +Z. Mirrored across z = 0.
export function buildMap(scene, world) {
  const m = MAP, G = CONFIG.gfx, rng = mulberry(m.seed), batch = new Batch(), br = m.bridge, glow = glowTexture();
  const lam = o => new THREE.MeshLambertMaterial(o);
  const mats = {
    asphalt: lam({ map: tex(256, 256, (g, w, h) => { g.fillStyle = '#24262d'; g.fillRect(0, 0, w, h); speckle(g, w, h, 2600, 20, 110, rng, 0.25); g.strokeStyle = 'rgba(0,0,0,0.35)'; for (let i = 0; i < 5; i++) { g.beginPath(); let x = rng() * w, y = rng() * h; g.moveTo(x, y); for (let k = 0; k < 5; k++) { x += (rng() - 0.5) * 60; y += (rng() - 0.5) * 60; g.lineTo(x, y); } g.stroke(); } }) }),
    walk: lam({ map: tex(128, 128, (g, w, h) => { g.fillStyle = '#4a4c55'; g.fillRect(0, 0, w, h); speckle(g, w, h, 500, 40, 130, rng, 0.2); g.strokeStyle = '#2c2e36'; g.lineWidth = 3; g.strokeRect(0, 0, w / 2, h / 2); g.strokeRect(w / 2, 0, w / 2, h / 2); g.strokeRect(0, h / 2, w / 2, h / 2); g.strokeRect(w / 2, h / 2, w / 2, h / 2); }) }),
    concrete: lam({ map: tex(128, 128, (g, w, h) => { g.fillStyle = '#5b5e68'; g.fillRect(0, 0, w, h); speckle(g, w, h, 900, 30, 150, rng, 0.2); }) }),
    stairs: lam({ map: tex(64, 64, (g, w, h) => { g.fillStyle = '#565962'; g.fillRect(0, 0, w, h); g.fillStyle = '#2b2d35'; for (let i = 0; i < 4; i++) g.fillRect(0, i * 16, w, 4); g.fillStyle = '#8a8d96'; for (let i = 0; i < 4; i++) g.fillRect(0, i * 16 + 4, w, 2); }) }),
    crate: lam({ map: tex(128, 128, (g, w, h) => { g.fillStyle = '#6b4a2b'; g.fillRect(0, 0, w, h); g.fillStyle = '#4c3320'; for (let i = 0; i < 4; i++) g.fillRect(0, i * 32 + 29, w, 3); g.strokeStyle = '#3a2718'; g.lineWidth = 12; g.strokeRect(6, 6, w - 12, h - 12); g.beginPath(); g.moveTo(8, 8); g.lineTo(w - 8, h - 8); g.stroke(); speckle(g, w, h, 300, 20, 90, rng, 0.2); }) }),
    facades: [facade(rng, '#3a2f33', 0.45), facade(rng, '#2c3340', 0.35), facade(rng, '#3d3a34', 0.55)],
    roof: lam({ color: 0x1a1c24 }), metal: lam({ color: 0x2b2e38 }), car: lam({ color: 0x7c2f33 }), glass: lam({ color: 0x0e1420, emissive: 0x1a2c44 }),
    paint: lam({ color: 0xb9b49a }),
    lamp: new THREE.MeshBasicMaterial({ color: 0xffdca8 }),
    team: [new THREE.MeshBasicMaterial({ color: CONFIG.colors.amber }), new THREE.MeshBasicMaterial({ color: CONFIG.colors.teal })],
    pool: new THREE.MeshBasicMaterial({ map: glow, color: 0x6b4a26, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  };
  const solid = (mat, x0, y0, z0, x1, y1, z1, s, top, opts) => { world.addBox(x0, y0, z0, x1, y1, z1, opts); batch.box(mat, x0, y0, z0, x1, y1, z1, s, top); };
  const ramp = (mat, x0, z0, x1, z1, base, ya, yb, s) => { world.addRamp(x0, z0, x1, z1, base, ya, yb); batch.ramp(mat, x0, z0, x1, z1, base, ya, yb, s); };

  // ---- atmosphere and lights
  scene.background = new THREE.Color(G.sky);
  scene.fog = new THREE.FogExp2(G.sky, G.fogDensity);
  scene.add(new THREE.HemisphereLight(G.hemiSky, G.hemiGround, G.hemiIntensity));
  const moon = new THREE.DirectionalLight(G.moonColor, G.moonIntensity);
  moon.position.set(-40, 80, 30);
  scene.add(moon);
  const starPos = [];
  for (let i = 0; i < G.starCount; i++) {
    const a = rng() * Math.PI * 2, e = 0.12 + rng() * 1.3, r = 480;
    starPos.push(Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xcfd8ff, size: 1.6, sizeAttenuation: false, fog: false })));
  const moonSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xdfe6ff, fog: false, depthWrite: false }));
  moonSprite.position.set(-200, 330, 150); moonSprite.scale.set(60, 60, 1);
  scene.add(moonSprite);

  // ---- street, sidewalks, lane paint
  world.addBox(-m.outerHalf, -1, -m.laneEnd, m.outerHalf, 0, m.laneEnd);
  batch.box(mats.asphalt, -m.streetHalf, -1, -m.laneEnd, m.streetHalf, 0, m.laneEnd, 1 / 8);
  for (const sx of [-1, 1]) batch.box(mats.walk, sx > 0 ? m.streetHalf : -m.walkHalf, -1, -m.laneEnd, sx > 0 ? m.walkHalf : -m.streetHalf, 0.005, m.laneEnd, 1 / 4);
  for (let z = -54; z < 54; z += 6) if (Math.abs(z + 1.3) > 5) batch.box(mats.paint, -0.12, 0, z, 0.12, 0.012, z + 2.6);
  for (const sx of [-1, 1]) batch.box(mats.paint, sx * (m.streetHalf - 0.5) - 0.08, 0, -m.rampStart, sx * (m.streetHalf - 0.5) + 0.08, 0.012, m.rampStart);

  // ---- overpass bridge with railings, pillars and four stairways
  solid(mats.concrete, -m.walkHalf, br.y - br.thick, -br.half, m.walkHalf, br.y, br.half, 1 / 4);
  for (const sz of [-1, 1]) {
    const z0 = sz > 0 ? br.half - br.railThick : -br.half;
    solid(mats.metal, -br.stairInner, br.y, z0, br.stairInner, br.y + br.rail, z0 + br.railThick);
    batch.box(mats.lamp, -br.stairInner, br.y + br.rail, z0 + 0.1, br.stairInner, br.y + br.rail + 0.02, z0 + br.railThick - 0.1);
  }
  for (const sx of [-1, 1]) {
    const x0 = sx > 0 ? m.streetHalf : -m.streetHalf - 1;
    solid(mats.concrete, x0, 0, -br.pillar, x0 + 1, br.y - br.thick, br.pillar, 1 / 4);
    const a = sx > 0 ? br.stairInner : -m.walkHalf, b = sx > 0 ? m.walkHalf : -br.stairInner;
    ramp(mats.stairs, a, br.stairStart, b, br.stairEnd, 0, br.y, 0, 1 / 1.4);
    ramp(mats.stairs, a, -br.stairEnd, b, -br.stairStart, 0, 0, br.y, 1 / 1.4);
  }

  const map = { zip: [], lamps: [], guardian: [], shop: [] };
  const lampPts = [];

  for (const s of [-1, 1]) {
    const team = s > 0 ? 1 : 0, tm = mats.team[team];
    const zr = (a, b) => (s > 0 ? [a, b] : [-b, -a]);
    let z0, z1;

    // Guardian plaza and the ramp down into the lane
    [z0, z1] = zr(m.laneEnd, m.plazaEnd);
    solid(mats.walk, -m.walkHalf, -1, z0, m.walkHalf, m.plazaY, z1, 1 / 4);
    [z0, z1] = zr(m.rampStart, m.laneEnd);
    ramp(mats.stairs, -m.rampHalf, z0, m.rampHalf, z1, 0, s > 0 ? 0 : m.plazaY, s > 0 ? m.plazaY : 0, 1 / 1.4);
    for (const sx of [-1, 1]) batch.box(tm, sx > 0 ? m.rampHalf : -m.walkHalf, m.plazaY, s * m.laneEnd - 0.06, sx > 0 ? m.walkHalf : -m.rampHalf, m.plazaY + 0.05, s * m.laneEnd + 0.06);
    const gz = s * m.guardianZ;
    world.addBox(-1.3, m.plazaY, gz - 1.3, 1.3, m.plazaY + 4.4, gz + 1.3, { tag: 'guardian' });
    map.guardian.push({ x: 0, y: m.plazaY, z: gz });

    // spawn platform, the two side ramps back up to it, shop kiosk, back wall
    [z0, z1] = zr(m.plazaEnd, m.spawnEnd);
    solid(mats.concrete, -m.walkHalf, -1, z0, m.walkHalf, m.spawnY, z1, 1 / 4);
    batch.box(tm, -m.spawnHalf, m.spawnY, s * m.plazaEnd - 0.08, m.spawnHalf, m.spawnY + 0.06, s * m.plazaEnd + 0.08);
    [z0, z1] = zr(m.sideRampStart, m.plazaEnd);
    for (const sx of [-1, 1]) ramp(mats.stairs, sx > 0 ? m.streetHalf : -m.walkHalf, z0, sx > 0 ? m.walkHalf : -m.streetHalf, z1, -1, s > 0 ? m.plazaY : m.spawnY, s > 0 ? m.spawnY : m.plazaY, 1 / 1.4);
    [z0, z1] = zr(m.spawnEnd - 2.2, m.spawnEnd - 1);
    solid(mats.metal, -3, m.spawnY, z0, 3, m.spawnY + 1.1, z1);
    batch.box(tm, -3, m.spawnY + 1.1, z0, 3, m.spawnY + 1.16, z1);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 1.3), new THREE.MeshBasicMaterial({ map: tex(256, 76, (g, w, h) => {
      g.fillStyle = '#0c0f18'; g.fillRect(0, 0, w, h); g.strokeStyle = team ? CONFIG.colors.tealCss : CONFIG.colors.amberCss; g.lineWidth = 6; g.strokeRect(4, 4, w - 8, h - 8);
      g.fillStyle = team ? CONFIG.colors.tealCss : CONFIG.colors.amberCss; g.font = 'bold 46px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('SOUL SHOP  [B]', w / 2, h / 2 + 2);
    }) }));
    sign.position.set(0, m.spawnY + 3.4, s * (m.spawnEnd - 0.15)); sign.rotation.y = s > 0 ? Math.PI : 0;
    scene.add(sign);
    map.shop.push({ x: 0, y: m.spawnY, z: s * (m.spawnEnd - 2) });
    [z0, z1] = zr(m.spawnEnd, m.backWall);
    solid(mats.facades[1], -m.outerHalf, -1, z0, m.outerHalf, 26, z1, 1 / 6.4, mats.roof);
    world.addBox(-m.outerHalf, 26, z0, m.outerHalf, m.wallHeight, z1, { invisible: true });

    // side buildings (walls for wall jumps, low roofs to climb) and mantle-able facade ledges
    for (const side of ['right', 'left']) {
      const sx = side === 'right' ? 1 : -1, x0 = sx > 0 ? m.walkHalf : -m.outerHalf, x1 = sx > 0 ? m.outerHalf : -m.walkHalf;
      m.buildings[side].forEach((b, i) => {
        [z0, z1] = zr(b[0], b[1]);
        solid(mats.facades[(i + (sx > 0 ? 0 : 1)) % 3], x0, -1, z0, x1, b[2], z1, 1 / 6.4, mats.roof);
        if (b[2] < 6) batch.box(tm, sx > 0 ? x0 : x1 - 0.12, b[2], z0, sx > 0 ? x0 + 0.12 : x1, b[2] + 0.06, z1);
      });
      for (const l of m.ledges[side]) {
        [z0, z1] = zr(l[0], l[1]);
        const a = sx > 0 ? m.walkHalf - l[3] : -m.walkHalf, b = sx > 0 ? m.walkHalf : -m.walkHalf + l[3];
        solid(mats.metal, a, l[2] - 0.25, z0, b, l[2], z1);
        batch.box(mats.lamp, sx > 0 ? a : b - 0.06, l[2] - 0.2, z0, sx > 0 ? a + 0.06 : b, l[2] - 0.12, z1);
      }
    }

    // cover: car, crates, pillar
    for (const c of m.cover) {
      const cz = s * c.z, x = c.x;
      if (c.type === 'car') {
        solid(mats.car, x - 1, 0.25, cz - 2.2, x + 1, 0.95, cz + 2.2);
        solid(mats.glass, x - 0.85, 0.95, cz - 1.1, x + 0.85, 1.5, cz + 0.9);
        world.addBox(x - 1, 0, cz - 2.2, x + 1, 0.25, cz + 2.2);
        for (const wx of [-1, 1]) for (const wz of [-1.4, 1.4]) batch.box(mats.roof, x + wx * 0.85 - 0.18, 0, cz + wz - 0.35, x + wx * 0.85 + 0.18, 0.6, cz + wz + 0.35);
        for (const wx of [-0.6, 0.6]) batch.box(mats.lamp, x + wx - 0.18, 0.6, cz - s * 2.2 - 0.03, x + wx + 0.18, 0.78, cz - s * 2.2 + 0.03);
      } else if (c.type === 'crates') {
        solid(mats.crate, x - 1.2, 0, cz - 1.2, x + 1.2, 1.3, cz + 1.2, 1 / 1.3);
        solid(mats.crate, x - 0.65, 1.3, cz - 0.65, x + 0.65, 2.2, cz + 0.65, 1 / 0.9);
      } else {
        solid(mats.concrete, x - 0.6, 0, cz - 0.6, x + 0.6, 3.4, cz + 0.6, 1 / 4);
        batch.box(tm, x - 0.63, 2.6, cz - 0.63, x + 0.63, 2.75, cz + 0.63);
      }
    }

    // street lamps: glow, light pool on the ground, a few real point lights
    m.lamps.forEach((lz, i) => {
      for (const sx of [-1, 1]) {
        const x = sx * m.lampX, z = s * lz, hx = x - sx * 1.3;
        batch.box(mats.metal, x - 0.09, 0, z - 0.09, x + 0.09, m.lampHeight, z + 0.09);
        batch.box(mats.metal, Math.min(x, hx), m.lampHeight - 0.1, z - 0.06, Math.max(x, hx), m.lampHeight, z + 0.06);
        batch.box(mats.lamp, hx - 0.25, m.lampHeight - 0.22, z - 0.14, hx + 0.25, m.lampHeight - 0.1, z + 0.14);
        lampPts.push(hx, m.lampHeight - 0.2, z);
        batch.decal(mats.pool, hx, 0.03, z, 7.5);
        if ((i === 1 && sx > 0) || (i === 2 && sx < 0)) {
          const pl = new THREE.PointLight(G.lampColor, G.lampIntensity, G.lampDistance, 2);
          pl.position.set(hx, m.lampHeight - 0.6, z);
          scene.add(pl);
        }
      }
    });
    const bl = new THREE.PointLight(teamColor(team), G.baseLightIntensity, G.baseLightDistance, 2);
    bl.position.set(0, m.plazaY + 8, s * (m.guardianZ + 6));
    scene.add(bl);

    // zipline from the spawn platform down to the Guardian plaza
    const ZL = CONFIG.zipline;
    const ax = 0, ay = m.spawnY + ZL.startH, az = s * ZL.startZ, bx = 0, by = m.plazaY + ZL.endH, bz = s * ZL.endZ;
    const len = Math.hypot(bx - ax, by - ay, bz - az);
    map.zip[team] = { ax, ay, az, bx, by, bz, dx: (bx - ax) / len, dy: (by - ay) / len, dz: (bz - az) / len, len };
    for (const px of [-0.5, 0.5]) {
      batch.box(mats.metal, px - 0.08, m.spawnY, az - 0.08, px + 0.08, ay + 0.15, az + 0.08);
      batch.box(mats.metal, px - 0.08, m.plazaY, bz - 0.08, px + 0.08, by + 0.15, bz + 0.08);
    }
    batch.box(mats.metal, -0.6, ay + 0.05, az - 0.08, 0.6, ay + 0.2, az + 0.08);
    batch.box(mats.metal, -0.6, by + 0.05, bz - 0.08, 0.6, by + 0.2, bz + 0.08);
    const line = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, len, 5), tm);
    line.position.set(0, (ay + by) / 2, (az + bz) / 2);
    line.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, (by - ay) / len, (bz - az) / len));
    scene.add(line);
  }

  // invisible walls seal the arena
  world.addBox(m.outerHalf, -5, -m.backWall - 2, m.outerHalf + 1, m.wallHeight, m.backWall + 2, { invisible: true });
  world.addBox(-m.outerHalf - 1, -5, -m.backWall - 2, -m.outerHalf, m.wallHeight, m.backWall + 2, { invisible: true });

  batch.build(scene);
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(lampPts, 3));
  scene.add(new THREE.Points(lg, new THREE.PointsMaterial({ map: glow, color: 0xffb86a, size: 3.4, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
  map.glow = glow;
  return map;
}

// ================================================================== pooled bullets (instanced tracers)
export class Bullets {
  // ctx: { world, effects, view, particles, onHit(tk, id, head, x, y, z) }
  constructor(scene, ctx) {
    this.ctx = ctx; this.n = CONFIG.gfx.bulletPool;
    const geo = new THREE.BoxGeometry(0.055, 0.055, 1);
    geo.translate(0, 0, -0.5);
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }), this.n);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.mesh);
    this.list = [];
    this.dummy = new THREE.Object3D();
    this.colors = [new THREE.Color(0xffc980), new THREE.Color(0x8ff5e8)];
    this.H = { t: 0, tk: 0, id: 0, head: 0 };
    for (let i = 0; i < this.n; i++) {
      this.list.push({ on: false, show: 0, local: false, team: 0, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, speed: 0, range: 0, dist: 0, ox: 0, oy: 0, oz: 0 });
      this.mesh.setColorAt(i, this.colors[0]);
    }
    this.next = 0;
  }
  clear() { for (const b of this.list) { b.on = false; b.show = 0; } }

  // (x,y,z) is the logical origin; (ox,oy,oz) offsets the visible tracer to the gun muzzle and blends out.
  fire(local, team, x, y, z, dx, dy, dz, speed, range, ox = 0, oy = 0, oz = 0) {
    let b = null, idx = 0;
    for (let k = 0; k < this.n; k++) { const i = (this.next + k) % this.n; if (!this.list[i].on && this.list[i].show <= 0) { b = this.list[i]; idx = i; break; } }
    if (!b) { idx = this.next; b = this.list[idx]; }
    this.next = (idx + 1) % this.n;
    b.on = true; b.show = 2; b.local = local; b.team = team; b.x = x; b.y = y; b.z = z; b.dx = dx; b.dy = dy; b.dz = dz;
    b.speed = speed; b.range = range; b.dist = 0; b.ox = ox; b.oy = oy; b.oz = oz;
    this.mesh.setColorAt(idx, this.colors[team]);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  step(dt) {
    const c = this.ctx, w = c.world, H = this.H;
    for (let i = 0; i < this.n; i++) {
      const b = this.list[i];
      if (!b.on) continue;
      const len = Math.min(b.speed * dt, b.range - b.dist + 0.01);
      const ex = b.x + b.dx * len, ey = b.y + b.dy * len, ez = b.z + b.dz * len;
      let stop = 1, kind = 0;
      if (w.raycast(b.x, b.y, b.z, b.dx, b.dy, b.dz, len)) { stop = w.hit.t / len; kind = 1; }
      const tb = c.effects.segBarrier(b.x, b.y, b.z, ex, ey, ez, b.team);
      if (tb >= 0 && tb < stop) { stop = tb; kind = 1; }
      if (b.local && c.view.segNearest(b.x, b.y, b.z, ex, ey, ez, 0, 15, H) && H.t <= stop) { stop = H.t; kind = 2; }
      b.x += b.dx * len * stop; b.y += b.dy * len * stop; b.z += b.dz * len * stop; b.dist += len * stop;
      if (kind === 2) { b.on = false; c.particles.burst(b.x, b.y, b.z, 0xffffff, 5, 3, 0.2, 4); c.onHit(H.tk, H.id, H.head, b.x, b.y, b.z); }
      else if (kind === 1) { b.on = false; c.particles.burst(b.x, b.y, b.z, 0xffcf90, 4, 3, 0.25, 8); }
      else if (b.dist >= b.range) b.on = false;
    }
  }

  render() {
    const d = this.dummy, G = CONFIG.gfx;
    for (let i = 0; i < this.n; i++) {
      const b = this.list[i];
      if (b.on || b.show > 0) {
        if (!b.on) b.show--;
        const k = Math.max(0, 1 - b.dist / G.tracerConverge);
        const x = b.x + b.ox * k, y = b.y + b.oy * k, z = b.z + b.oz * k;
        d.position.set(x, y, z);
        d.lookAt(x + b.dx, y + b.dy, z + b.dz);
        d.scale.set(1, 1, Math.max(0.3, Math.min(G.tracerLength, b.dist)));
      } else { d.position.set(0, -500, 0); d.scale.set(0, 0, 0); }
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ================================================================== pooled particles (one draw call)
export class Particles {
  constructor(scene, glow) {
    const n = this.n = CONFIG.gfx.particlePool;
    this.pos = new Float32Array(n * 3); this.col = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3); this.base = new Float32Array(n * 3);
    this.life = new Float32Array(n); this.max = new Float32Array(n); this.grav = new Float32Array(n);
    for (let i = 0; i < n; i++) this.pos[i * 3 + 1] = -999;
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(this.geo, new THREE.PointsMaterial({ map: glow, size: 0.3, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.next = 0;
  }
  burst(x, y, z, color, count, speed, life, gravity) {
    const r = ((color >> 16) & 255) / 255, g = ((color >> 8) & 255) / 255, b = (color & 255) / 255;
    for (let k = 0; k < count; k++) {
      const i = this.next; this.next = (this.next + 1) % this.n;
      const a = Math.random() * Math.PI * 2, e = Math.random() * 2 - 1, h = Math.sqrt(1 - e * e), sp = speed * (0.35 + Math.random() * 0.65);
      this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
      this.vel[i * 3] = Math.cos(a) * h * sp; this.vel[i * 3 + 1] = e * sp; this.vel[i * 3 + 2] = Math.sin(a) * h * sp;
      this.base[i * 3] = r; this.base[i * 3 + 1] = g; this.base[i * 3 + 2] = b;
      this.life[i] = this.max[i] = life * (0.6 + Math.random() * 0.4); this.grav[i] = gravity;
    }
  }
  update(dt) {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      const j = i * 3;
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.pos[j + 1] = -999; this.col[j] = this.col[j + 1] = this.col[j + 2] = 0; continue; }
      this.vel[j + 1] -= this.grav[i] * dt;
      this.pos[j] += this.vel[j] * dt; this.pos[j + 1] += this.vel[j + 1] * dt; this.pos[j + 2] += this.vel[j + 2] * dt;
      const k = this.life[i] / this.max[i];
      this.col[j] = this.base[j] * k; this.col[j + 1] = this.base[j + 1] * k; this.col[j + 2] = this.base[j + 2] * k;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
  }
}

// ================================================================== host simulation (authoritative)
function newPlayer(idx, heroId) {
  const stats = computeStats(heroId, []), s = teamSign(idx);
  return {
    idx, team: idx, heroId, def: CONFIG.heroes[heroId], items: [], stats, hp: stats.maxHp, souls: SO.start, total: SO.start,
    kills: 0, secured: 0, denied: 0, dead: false, respawn: 0,
    x: 0, y: MAP.spawnY, z: s * (MAP.plazaEnd + 7), anim: 0,
    stun: 0, slow: 0, slowT: 0, vuln: 0, markT: 0, markBy: -1, markAcc: 0, markPct: 0,
    hotT: 0, hotRate: 0, adrenT: 0, adrenRate: 0, adrenLs: 0,
    lastCast: [-999, -999, -999, -999], castHits: [new Map(), new Map(), new Map(), new Map()],
    tokens: CL.burst, meleeT: -9, meleeN: 0, parryUntil: -9, parrySeen: -9, env: 0,
  };
}

export class HostSim {
  // emit(msg): deliver a reliable event to both players. world is used for line-of-sight.
  constructor(world, emit) {
    this.world = world; this.emit = emit;
    this.barrierTest = null;   // (ax,ay,az,bx,by,bz,shooterTeam) => blocked?
    this.reset(['ferro', 'ferro']);
  }

  reset(picks) {
    this.T = 0; this.seq = 0; this.ended = false; this.nextWave = WV.first; this.nextId = 1; this.firstBlood = false; this.envT = 0;
    this.troopers = []; this.orbs = []; this.pickups = [];
    this.players = picks.map((h, i) => newPlayer(i, h));
    this.guardians = [0, 1].map(team => ({ team, x: 0, y: MAP.plazaY, z: teamSign(team) * MAP.guardianZ, hp: GD.hp, vuln: false, stun: 0, slamCd: 0, slamT: -1, tk: -1, tid: 0, aggroT: 0, annT: -99, immT: -9 }));
  }

  setPlayerState(i, x, y, z, anim) {
    const p = this.players[i];
    p.x = x; p.y = y; p.z = z; p.anim = anim;
    if (anim & ANIM.PARRY) p.parrySeen = this.T;
  }

  // ---- client -> host messages (the host's own hero goes through the same path)
  onMessage(pi, m) {
    if (this.ended) return;
    switch (m[0]) {
      case M.HIT: this.onHit(pi, m); break;
      case M.CAST: this.onCast(pi, m); break;
      case M.PARRY: this.players[pi].parryUntil = this.T + CONFIG.parry.window; break;
      case M.BUY: this.onShop(pi, m[1], true); break;
      case M.SELL: this.onShop(pi, m[1], false); break;
    }
  }

  isParrying(p) {
    const g = CONFIG.net.parryGrace;
    return !p.dead && p.stun <= 0 && (this.T <= p.parryUntil + g || this.T - p.parrySeen <= g);
  }

  falloff(gun, d) {
    const a = gun.falloff[0], b = gun.falloff[1];
    return d <= a ? 1 : d >= b ? HC.falloffMin : 1 - (1 - HC.falloffMin) * ((d - a) / (b - a));
  }

  // Hit claim: [M.HIT, targetKind, targetId, source, headshot]. Light sanity checks, then apply.
  onHit(pi, m) {
    const p = this.players[pi], tk = m[1], id = m[2], src = m[3], head = m[4] ? 1 : 0;
    if (tk === TK.ORB) { if (!p.dead) this.onOrbClaim(p, id); return; }
    let target = null, extra = 0;
    if (tk === TK.HERO) { target = this.players[id]; if (!target || id === pi || target.dead) return; }
    else if (tk === TK.TROOPER) { target = this.troopers.find(t => t.id === id); if (!target || target.dead || target.team === p.team) return; }
    else if (tk === TK.GUARDIAN) { target = this.guardians[id]; if (!target || id === p.team || target.hp <= 0) return; extra = GD.radius; }
    else return;
    const d = tk === TK.GUARDIAN ? dist2(p, target) : dist3(p, target);
    let dmg = 0;
    if (src === SRC.GUN) {
      if (p.dead || p.stun > 0 || d > p.def.gun.range + CL.rangeSlack) return;          // range
      if (p.tokens < 1) return;                                                         // fire rate
      p.tokens -= 1;
      dmg = p.stats.damage * this.falloff(p.def.gun, Math.max(0, d - extra)) * (head ? HC.headshot : 1);
    } else if (src === SRC.LIGHT || src === SRC.HEAVY) {
      const ml = src === SRC.LIGHT ? CONFIG.melee.light : CONFIG.melee.heavy;
      if (p.dead || p.stun > 0 || d > ml.range + extra + CL.meleeSlack) return;
      if (this.T - p.meleeT > CL.meleeWindow) { p.meleeT = this.T; p.meleeN = 0; }
      if (++p.meleeN > CONFIG.melee.maxTargets + CL.meleeExtraHits) return;
      if (tk === TK.HERO && this.isParrying(target)) {
        // parried: attacker is stunned and takes extra damage
        p.stun = CONFIG.parry.stun; p.vuln = CONFIG.parry.stun; target.parryUntil = -9; target.parrySeen = -9;
        this.emit([M.PARRIED, p.idx, target.idx, -1]);
        return;
      }
      dmg = ml.damage;
    } else if (src >= SRC.ABILITY && src < SRC.ABILITY + 4) {
      const i = src - SRC.ABILITY, ab = p.def.abilities[i];
      if (this.T - p.lastCast[i] > CL.abilityWindow) return;                             // must follow a cast
      if (tk === TK.GUARDIAN) return;
      const key = tk * 100000 + id, n = (p.castHits[i].get(key) || 0) + 1;
      const max = ab.zone ? Math.ceil(ab.zone.dur / ab.zone.tick) + 1 : ab.count || 1;
      if (n > max) return;
      p.castHits[i].set(key, n);
      const base = ab.impact ? ab.impact.damage : ab.zone ? ab.zone.dps * ab.zone.tick : ab.damage || 0;
      dmg = base * (1 + p.stats.spirit * CONFIG.spirit.scale);
      if (tk === TK.HERO) {
        const slow = ab.zone ? ab.zone.slow : ab.slow;
        if (slow) { target.slow = slow; target.slowT = ab.zone ? ab.zone.tick + CONFIG.ability.zoneSlowLinger : ab.slowDur; }
        if (ab.impact && ab.impact.stun) target.stun = Math.max(target.stun, ab.impact.stun);
        if (ab.type === 'mark') { target.markT = ab.dur; target.markBy = pi; target.markAcc = 0; target.markPct = ab.pct; }
      }
      if (dmg <= 0) return;
    } else return;

    if (tk === TK.HERO) {
      const dealt = this.damageHero(target, dmg, pi, src, head);
      if (src === SRC.GUN) this.lifesteal(p, dealt, 1);
    } else if (tk === TK.TROOPER) {
      this.damageTrooper(target, dmg, pi, src, head);
      if (src === SRC.GUN) this.lifesteal(p, dmg, SO.lifestealVsUnits);
    } else this.damageGuardian(target, dmg, pi, head);
  }

  lifesteal(p, dealt, mult) {
    const ls = p.stats.lifesteal + (p.adrenT > 0 ? p.adrenLs : 0);
    if (ls > 0 && !p.dead) p.hp = Math.min(p.stats.maxHp, p.hp + dealt * ls * mult);
  }

  // Ability cast: [M.CAST, index, ox,oy,oz, dx,dy,dz]. Cooldown check, buffs, relay for visuals.
  onCast(pi, m) {
    const p = this.players[pi], i = m[1] | 0, ab = p.def.abilities[i];
    if (!ab || p.dead || p.stun > 0) return;
    if (this.T - p.lastCast[i] < ab.cd * (1 - p.stats.cdr) * CL.cooldownSlack) return;
    p.lastCast[i] = this.T; p.castHits[i].clear();
    if (ab.type === 'buff') {
      const sp = 1 + p.stats.spirit * CONFIG.spirit.scale;
      if (ab.heal) { p.hotT = ab.dur; p.hotRate = (ab.heal * sp) / ab.dur; }
      if (ab.fireRate || ab.lifesteal) { p.adrenT = ab.dur; p.adrenRate = ab.fireRate || 0; p.adrenLs = ab.lifesteal || 0; }
    }
    this.emit([M.CASTFX, pi, i, m[2], m[3], m[4], m[5], m[6], m[7]]);
  }

  onShop(pi, id, buy) {
    const p = this.players[pi];
    if (!p.dead && !onSpawnPlatform(p.team, p.x, p.y, p.z)) { this.emit([M.DENIED, pi, 'Shop only works on your spawn platform']); return; }
    const err = buy ? tryBuy(p, id) : trySell(p, id);
    if (err) { this.emit([M.DENIED, pi, err]); return; }
    const old = p.stats.maxHp;
    p.stats = computeStats(p.heroId, p.items);
    if (p.stats.maxHp > old && !p.dead) p.hp += p.stats.maxHp - old;
    p.hp = Math.min(p.hp, p.stats.maxHp);
    this.emit([M.INV, pi, ...p.items]);
  }

  giveSouls(p, n, reason, x, y, z) {
    if (n <= 0) return;
    p.souls += n; p.total += n;
    this.emit([M.SOULS, p.idx, n, reason, r1(x), r1(y), r1(z)]);
  }

  // ---- damage application
  damageHero(p, amount, by, src, head) {
    if (p.dead || this.ended || amount <= 0) return 0;
    if (p.vuln > 0) amount *= 1 + CONFIG.parry.vulnerability;
    p.hp -= amount;
    if (by >= 0) {
      if (p.markT > 0 && p.markBy === by && src !== SRC.MARK) p.markAcc += amount;
      const g = this.guardians[p.team];
      if (dist2(p, g) <= GD.protectRadius) g.aggroT = GD.aggroTime;     // Guardian turns on heroes that hurt its defender
      this.emit([M.DMG, TK.HERO, p.idx, Math.max(1, Math.round(amount)), head | (p.hp <= 0 ? 4 : 0), by, r1(p.x), r1(p.y + 1.7), r1(p.z)]);
    } else p.env += amount;
    if (p.hp <= 0) this.killHero(p, by, src);
    return amount;
  }

  killHero(p, by, src) {
    this.flushEnv(p);
    p.dead = true; p.hp = 0; p.respawn = HC.respawn;
    p.stun = 0; p.slowT = 0; p.vuln = 0; p.markT = 0; p.markAcc = 0; p.hotT = 0; p.adrenT = 0;
    const o = this.players[1 - p.idx];
    o.kills++;                                              // any death is a kill for the opponent
    this.emit([M.KILL, p.idx, by, src, this.players[0].kills, this.players[1].kills, this.firstBlood ? 0 : 1]);
    this.firstBlood = true;
    this.giveSouls(o, SO.heroKill + Math.floor(p.souls * SO.heroKillPct), 3, p.x, p.y + 1.5, p.z);
    if (o.kills >= CONFIG.win.kills) this.end(o.idx, 0);
  }

  damageTrooper(t, dmg, by, src, head) {
    if (t.dead) return;
    t.hp -= dmg;
    if (by >= 0) this.emit([M.DMG, TK.TROOPER, t.id, Math.max(1, Math.round(dmg)), head | (t.hp <= 0 ? 4 : 0), by, r1(t.x), r1(t.y + 1.9), r1(t.z)]);
    if (t.hp > 0) return;
    t.dead = true;
    const enemy = this.players[1 - t.team];
    if (!enemy.dead && dist3(enemy, t) <= SO.bountyRange) {
      const bounty = Math.round(SO.trooper + SO.perMinute * (this.T / 60));
      if (by === enemy.idx && (src === SRC.LIGHT || src === SRC.HEAVY)) this.giveSouls(enemy, bounty, 2, t.x, t.y + 1.5, t.z);   // melee finisher: all of it, now
      else {
        const half = Math.floor(bounty / 2);
        this.pickups.push({ id: this.nextId++, kind: 0, owner: enemy.idx, x: t.x, y: t.y + SO.dropHeight, z: t.z, amount: half, ttl: SO.pickupLife });
        this.orbs.push({ id: this.nextId++, owner: enemy.idx, x: t.x, y: t.y + SO.orbStart, z: t.z, amount: bounty - half, born: this.T, deny: null });
      }
    }
    if (t.type === 1) this.pickups.push({ id: this.nextId++, kind: 1, owner: enemy.idx, x: t.x + 0.8, y: t.y + SO.dropHeight, z: t.z, amount: 0, ttl: SO.pickupLife });
  }

  guardianResist() { return lerp(GD.resistStart, GD.resistEnd, clamp(this.T / GD.resistTime, 0, 1)); }

  damageGuardian(g, dmg, by, head) {
    if (g.hp <= 0 || this.ended) return;
    const immune = !g.vuln || (by >= 0 && dist2(this.players[by], g) > GD.range);
    if (immune) {
      if (by >= 0 && this.T - g.immT > 0.5) { g.immT = this.T; this.emit([M.DMG, TK.GUARDIAN, g.team, 0, 2, by, 0, r1(g.y + 5), r1(g.z)]); }
      return;
    }
    dmg *= 1 - this.guardianResist();
    g.hp -= dmg;
    if (by >= 0) this.emit([M.DMG, TK.GUARDIAN, g.team, Math.max(1, Math.round(dmg)), head, by, 0, r1(g.y + 4.5), r1(g.z)]);
    if (this.T - g.annT > GD.announceEvery) { g.annT = this.T; this.emit([M.ANN, 1, g.team]); }
    if (g.hp <= 0) { g.hp = 0; this.end(1 - g.team, 1); }
  }

  end(winner, reason) {
    if (this.ended) return;
    this.ended = true;
    const a = this.players[0], b = this.players[1];
    this.emit([M.END, winner, reason, r1(this.T), a.kills, a.total, a.secured, a.denied, b.kills, b.total, b.secured, b.denied]);
  }

  // ---- orbs: confirm by owner, deny by opponent, ties within the window go to the owner
  onOrbClaim(p, id) {
    const o = this.orbs.find(q => q.id === id);
    if (!o || this.T - o.born < SO.orbIntangible - CL.orbEarly) return;
    if (p.idx === o.owner) this.resolveOrb(o, 1, p);
    else if (!o.deny) o.deny = { by: p.idx, at: this.T };
  }
  resolveOrb(o, result, p) {
    const i = this.orbs.indexOf(o);
    if (i >= 0) this.orbs.splice(i, 1);
    if (result === 2) p.denied++; else p.secured++;
    this.emit([M.ORB, o.id, result, p.idx, o.amount, r1(o.x), r1(o.y), r1(o.z), o.owner]);
    this.giveSouls(p, o.amount, result === 2 ? 5 : result === 1 ? 4 : 0, o.x, o.y, o.z);
  }

  // ---- fixed step
  step(dt) {
    if (this.ended) return;
    this.T += dt;
    if (this.T >= this.nextWave) { this.spawnWave(); this.nextWave += WV.interval; }
    for (const p of this.players) this.stepPlayer(p, dt);
    this.stepTroopers(dt);
    this.stepGuardians(dt);
    for (let i = this.orbs.length - 1; i >= 0; i--) {
      const o = this.orbs[i], age = this.T - o.born;
      if (age < SO.orbRiseTime) o.y += SO.orbRise * dt;
      if (o.deny && this.T - o.deny.at >= CONFIG.net.orbTieWindow) this.resolveOrb(o, 2, this.players[o.deny.by]);
      else if (age >= SO.orbIntangible + SO.orbWindow + SO.orbGrace) this.resolveOrb(o, 0, this.players[o.owner]);
    }
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const k = this.pickups[i], p = this.players[k.owner];
      k.ttl -= dt;
      let gone = k.ttl <= 0;
      if (!gone && !p.dead && dist3(p, k) <= (k.kind ? TR.medPackRadius : SO.pickupRadius)) {
        gone = true;
        if (k.kind) p.hp = Math.min(p.stats.maxHp, p.hp + (p.stats.maxHp - p.hp) * TR.medPackHeal);
        else this.giveSouls(p, k.amount, 1, k.x, k.y + 0.6, k.z);
        this.emit([M.PICKUP, k.id, k.kind, k.owner, k.amount]);
      }
      if (gone) this.pickups.splice(i, 1);
    }
    this.envT += dt;
    if (this.envT >= CONFIG.hud.envDamageInterval) { this.envT = 0; for (const p of this.players) this.flushEnv(p); }
  }

  flushEnv(p) {
    if (p.env >= 1) this.emit([M.DMG, TK.HERO, p.idx, Math.round(p.env), 0, -1, r1(p.x), r1(p.y + 1.7), r1(p.z)]);
    p.env = 0;
  }

  stepPlayer(p, dt) {
    if (p.dead) {
      p.respawn -= dt;
      if (p.respawn <= 0) { p.dead = false; p.hp = p.stats.maxHp; p.respawn = 0; this.emit([M.RESPAWN, p.idx]); }
      return;
    }
    p.hp = Math.min(p.stats.maxHp, p.hp + p.stats.regen * dt);
    if (p.hotT > 0) { const d = Math.min(dt, p.hotT); p.hotT -= d; p.hp = Math.min(p.stats.maxHp, p.hp + p.hotRate * d); }
    if (p.stun > 0) p.stun -= dt;
    if (p.slowT > 0) p.slowT -= dt;
    if (p.vuln > 0) p.vuln -= dt;
    if (p.adrenT > 0) p.adrenT -= dt;
    p.tokens = Math.min(CL.burst, p.tokens + p.stats.rate * (p.adrenT > 0 ? 1 + p.adrenRate : 1) * CL.rateSlack * dt);
    if (p.markT > 0) {
      p.markT -= dt;
      if (p.markT <= 0) { const dmg = p.markAcc * p.markPct; p.markAcc = 0; if (dmg > 0) this.damageHero(p, dmg, p.markBy, SRC.MARK, 0); }
    }
  }

  spawnWave() {
    for (const team of [0, 1]) {
      const s = teamSign(team);
      for (let i = 0; i < WV.ranged; i++) this.addTrooper(team, 0, WV.lanes[i % WV.lanes.length], s * WV.spawnZ);
      for (let i = 0; i < WV.medics; i++) this.addTrooper(team, 1, (i - (WV.medics - 1) / 2) * 2, s * (WV.spawnZ + WV.medicBack));
    }
  }
  addTrooper(team, type, lx, z) {
    this.troopers.push({ id: this.nextId++, team, type, x: lx, y: laneY(z), z, lx, hp: type ? TR.medicHp : TR.hp, dead: false, tk: -1, tid: 0, think: Math.random() * TR.think, cd: Math.random() / TR.rate });
  }

  los(ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az, d = Math.hypot(dx, dy, dz);
    if (d < 0.5) return true;
    return !this.world.raycast(ax, ay, az, dx / d, dy / d, dz / d, d - 0.3);
  }

  // Troopers: enemy troopers first, then heroes in range, then the Guardian.
  stepTroopers(dt) {
    const ts = this.troopers;
    for (const t of ts) {
      if (t.dead) continue;
      const dir = t.team ? -1 : 1, foe = this.players[1 - t.team], gd = this.guardians[1 - t.team];
      t.think -= dt;
      if (t.think <= 0) {
        t.think = TR.think;
        t.tk = -1;
        let best = TR.range, bt = null;
        for (const o of ts) { if (o.team === t.team || o.dead) continue; const d = dist2(t, o); if (d < best) { best = d; bt = o; } }
        if (bt) { t.tk = TK.TROOPER; t.tid = bt.id; }
        else if (!foe.dead && dist3(t, foe) <= TR.range && this.los(t.x, t.y + TR.eye, t.z, foe.x, foe.y + HC.chest, foe.z)) { t.tk = TK.HERO; t.tid = foe.idx; }
        else if (gd.hp > 0 && dist2(t, gd) <= TR.guardianAcquire) { t.tk = TK.GUARDIAN; t.tid = gd.team; }
      }
      let target = null, hold = false;
      if (t.tk === TK.TROOPER) { target = ts.find(o => o.id === t.tid && !o.dead) || null; if (!target) { t.tk = -1; t.think = 0; } else hold = true; }
      else if (t.tk === TK.HERO) { target = foe; if (foe.dead) { t.tk = -1; target = null; } else hold = true; }
      else if (t.tk === TK.GUARDIAN) { target = gd; hold = dist2(t, gd) <= TR.guardianStandoff; }
      if (!hold) {
        t.z += dir * TR.speed * dt;
        t.x += clamp(t.lx - t.x, -TR.laneSteer * dt, TR.laneSteer * dt);
        const lim = MAP.guardianZ - TR.stopShort;
        t.z = clamp(t.z, -lim, lim);
      } else if (target) {
        t.cd -= dt;
        if (t.cd <= 0) {
          const dps = t.type ? TR.medic.dps : TR.dps;
          t.cd += 1 / TR.rate;
          const shot = dps / TR.rate;
          if (t.tk === TK.TROOPER) this.damageTrooper(target, shot, -1, SRC.TROOPER, 0);
          else if (t.tk === TK.GUARDIAN) this.damageGuardian(target, shot, -1, 0);
          else if (Math.random() < TR.heroHitChance && this.los(t.x, t.y + TR.eye, t.z, foe.x, foe.y + HC.chest, foe.z) &&
                   !(this.barrierTest && this.barrierTest(t.x, t.y + TR.eye, t.z, foe.x, foe.y + HC.chest, foe.z, t.team))) this.damageHero(foe, shot * TR.heroMult, -1, SRC.TROOPER, 0);
        }
      }
      if (t.type === 1) {
        // medic: heal the most hurt ally trooper nearby, and the friendly hero
        let worst = null, wf = 0.999;
        for (const o of ts) { if (o.team !== t.team || o.dead || o === t) continue; const f = o.hp / (o.type ? TR.medicHp : TR.hp); if (f < wf && dist2(t, o) <= TR.medic.radius) { wf = f; worst = o; } }
        if (worst) worst.hp = Math.min(worst.type ? TR.medicHp : TR.hp, worst.hp + TR.medic.heal * dt);
        const own = this.players[t.team];
        if (!own.dead && own.hp < own.stats.maxHp && dist3(t, own) <= TR.medic.radius) own.hp = Math.min(own.stats.maxHp, own.hp + TR.medic.heroHeal * dt);
      }
      t.y = laneY(t.z);
    }
    // keep troopers from stacking
    for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
      const a = ts[i], b = ts[j];
      if (a.dead || b.dead) continue;
      const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
      if (d < TR.separation && d > 1e-4) { const p = ((TR.separation - d) / d) * 0.5 * Math.min(1, dt * 8); a.x -= dx * p; a.z -= dz * p; b.x += dx * p; b.z += dz * p; }
    }
    for (let i = ts.length - 1; i >= 0; i--) if (ts[i].dead) ts.splice(i, 1);
  }

  stepGuardians(dt) {
    for (const g of this.guardians) {
      const foe = this.players[1 - g.team];
      const foeD = dist2(foe, g);
      g.vuln = (!foe.dead && foeD <= GD.vulnRadius) || this.troopers.some(t => t.team !== g.team && !t.dead && dist2(t, g) <= GD.vulnRadius);
      if (g.hp <= 0) { g.tk = -1; continue; }
      g.slamCd -= dt; g.aggroT -= dt;
      if (g.stun > 0) { g.stun -= dt; g.tk = -1; g.slamT = -1; continue; }
      const foeNear = !foe.dead && Math.abs(foe.y - g.y) < GD.slam.vertical;
      // telegraphed slam; can be parried
      if (g.slamT >= 0) {
        g.slamT -= dt;
        if (g.slamT <= 0) {
          g.slamT = -1; g.slamCd = GD.slam.cooldown;
          if (foeNear && foeD <= GD.slam.radius) {
            if (this.isParrying(foe)) { g.stun = GD.slam.parryStun; g.slamCd = GD.slam.parryLockout; foe.parryUntil = -9; foe.parrySeen = -9; this.emit([M.PARRIED, -1, foe.idx, g.team]); }
            else { this.damageHero(foe, GD.slam.damage, -1, SRC.SLAM, 0); if (!foe.dead) this.flushEnv(foe); }
          }
        }
        g.tk = -1;
        continue;
      }
      if (foeNear && foeD <= GD.slam.trigger && g.slamCd <= 0) { g.slamT = GD.slam.windup; g.tk = -1; continue; }
      // beam: closest enemy trooper or hero, unless an enemy hero is hurting the defender nearby
      const foeOk = !foe.dead && foeD <= GD.range && (foeD < GD.closeRange || this.los(g.x, g.y + GD.eye, g.z, foe.x, foe.y + HC.chest, foe.z));
      let tk = -1, tid = 0, target = null, best = GD.range;
      if (g.aggroT > 0 && foeOk) { tk = TK.HERO; tid = foe.idx; target = foe; }
      else {
        for (const t of this.troopers) { if (t.team === g.team || t.dead) continue; const d = dist2(t, g); if (d < best) { best = d; tk = TK.TROOPER; tid = t.id; target = t; } }
        if (foeOk && foeD < best) { tk = TK.HERO; tid = foe.idx; target = foe; }
      }
      g.tk = tk; g.tid = tid;
      if (target) {
        if (tk === TK.HERO) this.damageHero(foe, GD.dps * dt, -1, SRC.GUARDIAN, 0);
        else this.damageTrooper(target, GD.dps * dt, -1, SRC.GUARDIAN, 0);
      }
    }
  }

  // ---- compact world snapshot (20 Hz)
  // [SNAP, seq, T, nextWaveIn, hero x2 (12 each), guardian x2 (6 each), nT, troopers (6 each), nO, orbs (6 each), nP, pickups (6 each)]
  snapshot() {
    const a = [M.SNAP, ++this.seq, r3(this.T), r1(Math.max(0, this.nextWave - this.T))];
    for (const p of this.players) a.push(Math.ceil(p.hp), p.stats.maxHp, p.souls, p.total, p.kills, p.dead ? r1(p.respawn) : -1, p.stun > 0 ? r2(p.stun) : 0,
      p.slowT > 0 ? p.slow : 0, p.vuln > 0 ? 1 : 0, p.markT > 0 ? r1(p.markT) : 0, p.secured, p.denied);
    for (const g of this.guardians) a.push(Math.ceil(g.hp), g.vuln ? 1 : 0, g.tk, g.tid, g.stun > 0 ? 1 : 0, g.slamT >= 0 ? r2(1 - g.slamT / GD.slam.windup) : -1);
    a.push(this.troopers.length);
    for (const t of this.troopers) a.push(t.id, t.team | (t.type << 1), r2(t.x), r2(t.z), Math.ceil(t.hp), t.tk < 0 ? -1 : t.tk === TK.HERO ? t.tid : t.tk === TK.GUARDIAN ? 2 + t.tid : 10 + t.tid);
    a.push(this.orbs.length);
    for (const o of this.orbs) a.push(o.id, o.owner, r2(o.x), r2(o.y), r2(o.z), this.T - o.born >= SO.orbIntangible ? 1 : 0);
    a.push(this.pickups.length);
    for (const k of this.pickups) a.push(k.id, k.kind, k.owner, r2(k.x), r2(k.y), r2(k.z));
    return a;
  }
}

// ================================================================== world view (both players)
function parseSnap(a) {
  let i = 2;
  const s = { t: a[i++], wave: a[i++], heroes: [], guards: [], troopers: new Map(), orbs: [], pickups: [] };
  for (let k = 0; k < 2; k++) s.heroes.push({ hp: a[i++], maxHp: a[i++], souls: a[i++], total: a[i++], kills: a[i++], respawn: a[i++], stun: a[i++], slow: a[i++], vuln: a[i++], mark: a[i++], secured: a[i++], denied: a[i++] });
  for (let k = 0; k < 2; k++) s.guards.push({ hp: a[i++], vuln: a[i++], tk: a[i++], tid: a[i++], stun: a[i++], slam: a[i++] });
  let n = a[i++];
  while (n-- > 0) { const id = a[i++]; s.troopers.set(id, { id, bits: a[i++], x: a[i++], z: a[i++], hp: a[i++], tgt: a[i++] }); }
  n = a[i++];
  while (n-- > 0) s.orbs.push({ id: a[i++], owner: a[i++], x: a[i++], y: a[i++], z: a[i++], state: a[i++] });
  n = a[i++];
  while (n-- > 0) s.pickups.push({ id: a[i++], kind: a[i++], owner: a[i++], x: a[i++], y: a[i++], z: a[i++] });
  return s;
}

// Vertex-coloured trooper mesh (one draw call each). Faces -Z.
function trooperGeometry(team, type) {
  const pos = [], col = [], idx = [];
  const tc = new THREE.Color(teamColor(team)), body = new THREE.Color(type ? 0xd8dbe2 : 0x596070), dark = new THREE.Color(0x23262f), green = new THREE.Color(0x5dff7a);
  const shade = [0.8, 0.6, 1.0, 0.4, 0.7, 0.9];
  const add = (c, x0, y0, z0, x1, y1, z1, lit = false) => {
    const f = [[x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1], [x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0], [x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0],
      [x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1], [x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1], [x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0]];
    f.forEach((q, k) => {
      const i = pos.length / 3, s = lit ? 1 : shade[k];
      pos.push(...q);
      for (let v = 0; v < 4; v++) col.push(c.r * s, c.g * s, c.b * s);
      idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    });
  };
  add(dark, -0.33, 0, -0.13, -0.09, 0.7, 0.13); add(dark, 0.09, 0, -0.13, 0.33, 0.7, 0.13);
  add(body, -0.4, 0.7, -0.25, 0.4, 1.45, 0.25);
  add(tc, -0.46, 1.2, -0.2, -0.4, 1.45, 0.2, true); add(tc, 0.4, 1.2, -0.2, 0.46, 1.45, 0.2, true);
  add(tc, -0.3, 0.95, 0.25, 0.3, 1.3, 0.29, true);
  add(dark, -0.18, 1.45, -0.18, 0.18, 1.75, 0.18);
  add(tc, -0.15, 1.56, -0.21, 0.15, 1.64, -0.18, true);
  add(dark, 0.22, 1.05, -0.85, 0.36, 1.19, 0.1);
  if (type) { add(green, -0.22, 1.0, 0.29, 0.22, 1.12, 0.34, true); add(green, -0.06, 0.84, 0.29, 0.06, 1.28, 0.34, true); add(green, -0.12, 1.75, -0.12, 0.12, 1.83, 0.12, true); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

export class Bar {
  constructor(scene, w, color, h = 0.13) {
    this.w = w;
    this.bg = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x05060a, transparent: true, opacity: 0.7, depthWrite: false }));
    this.fg = new THREE.Sprite(new THREE.SpriteMaterial({ color, depthWrite: false }));
    this.bg.scale.set(w + 0.08, h + 0.08, 1); this.fg.scale.set(w, h, 1); this.fg.center.set(0, 0.5);
    this.bg.renderOrder = 5; this.fg.renderOrder = 6;
    scene.add(this.bg, this.fg);
  }
  set(x, y, z, frac, rx, rz) {
    this.bg.position.set(x, y, z);
    this.fg.position.set(x - rx * this.w / 2, y, z - rz * this.w / 2);
    this.fg.scale.x = Math.max(0.001, this.w * clamp(frac, 0, 1));
  }
  show(v) { this.bg.visible = v; this.fg.visible = v; }
}

function buildGuardian(scene, team, glowTex) {
  const g = new THREE.Group(), col = teamColor(team);
  const stone = new THREE.MeshLambertMaterial({ color: 0x565a68 }), dark = new THREE.MeshLambertMaterial({ color: 0x262832 }), glow = new THREE.MeshBasicMaterial({ color: col });
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  add(new THREE.CylinderGeometry(1.9, 2.2, 0.6, 8), dark, 0, 0.3, 0);
  add(new THREE.CylinderGeometry(0.9, 1.4, 3.2, 6), stone, 0, 2.2, 0);
  add(new THREE.BoxGeometry(2.6, 1.4, 1.6), stone, 0, 4.3, 0);
  add(new THREE.SphereGeometry(0.42, 12, 8), glow, 0, 4.3, -0.75);
  add(new THREE.BoxGeometry(0.95, 0.9, 0.95), dark, 0, 5.5, 0);
  const eye = add(new THREE.BoxGeometry(0.62, 0.16, 0.1), glow, 0, 5.55, -0.5);
  const armL = add(new THREE.BoxGeometry(0.62, 2.6, 0.62), stone, -1.75, 3.6, 0), armR = add(new THREE.BoxGeometry(0.62, 2.6, 0.62), stone, 1.75, 3.6, 0);
  add(new THREE.BoxGeometry(0.7, 0.2, 0.7), glow, -1.75, 2.25, 0); add(new THREE.BoxGeometry(0.7, 0.2, 0.7), glow, 1.75, 2.25, 0);
  const shield = add(new THREE.SphereGeometry(3.9, 18, 12), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.1, depthWrite: false, blending: THREE.AdditiveBlending }), 0, 3.3, 0);
  const ringGeo = new THREE.RingGeometry(0.9, 1, 48); ringGeo.rotateX(-Math.PI / 2);
  const ring = add(ringGeo, new THREE.MeshBasicMaterial({ color: CONFIG.colors.warn, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }), 0, 0.1, 0);
  const discGeo = new THREE.CircleGeometry(1, 40); discGeo.rotateX(-Math.PI / 2);
  const disc = add(discGeo, new THREE.MeshBasicMaterial({ color: CONFIG.colors.warn, transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }), 0, 0.08, 0);
  ring.visible = disc.visible = false;
  scene.add(g);
  const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true); beamGeo.rotateX(Math.PI / 2);
  const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending }));
  beam.visible = false; beam.frustumCulled = false;
  scene.add(beam);
  const flare = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: col, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  flare.scale.set(2.2, 2.2, 1); flare.visible = false;
  scene.add(flare);
  return { group: g, eye, armL, armR, shield, ring, disc, beam, flare };
}

export class WorldView {
  // ctx: { particles, bullets, sfx(name,x,y,z), heroPos(idx,out) }
  constructor(scene, map, ctx) {
    this.scene = scene; this.map = map; this.ctx = ctx;
    this.buf = new SnapBuffer(40); this.out = {};
    this.myTeam = 0; this.enemyHero = null;
    this.tmap = new Map(); this.troopers = []; this.free = [[], [], [], []];
    this.tgeo = [0, 1, 2, 3].map(k => trooperGeometry(k & 1, k >> 1));
    this.tmat = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.orbs = []; this.orbPool = []; this.pickPool = [];
    this.orbGeo = new THREE.SphereGeometry(0.42, 12, 8); this.pickGeo = new THREE.OctahedronGeometry(0.4); this.medGeo = new THREE.BoxGeometry(0.55, 0.55, 0.55);
    this.guardians = [0, 1].map(team => {
      const p = map.guardian[team], vis = buildGuardian(scene, team, map.glow);
      vis.group.position.set(p.x, p.y, p.z); vis.group.rotation.y = team ? 0 : Math.PI;
      return { team, x: p.x, y: p.y, z: p.z, hp: GD.hp, vuln: 0, tk: -1, tid: 0, stun: 0, slam: -1, prevSlam: -1, vis, bar: new Bar(scene, 5, teamColor(team), 0.28), tick: 0 };
    });
    this.defHero = { hp: 1, maxHp: 1, souls: 0, total: 0, kills: 0, respawn: -1, stun: 0, slow: 0, vuln: 0, mark: 0, secured: 0, denied: 0 };
    this.latest = null; this.time = 0; this.wave = WV.first;
    this.tp = { x: 0, y: 0, z: 0 }; this.tv = new THREE.Vector3();
    this.near = { t: 2, tk: 0, id: 0, head: 0 };
    this.nearCb = (tk, id, t, head) => { const o = this.near; if (t < o.t) { o.t = t; o.tk = tk; o.id = id; o.head = head; } };
  }

  reset(myTeam, picks) {
    this.myTeam = myTeam; this.buf.reset(); this.latest = null; this.time = 0; this.wave = WV.first;
    for (const tv of this.tmap.values()) this.release(tv, false);
    this.tmap.clear(); this.troopers.length = 0; this.orbs.length = 0;
    for (const o of this.orbPool) o.visible = false;
    for (const o of this.pickPool) o.mesh.visible = false;
    for (const g of this.guardians) { g.hp = GD.hp; g.tk = -1; g.slam = -1; g.prevSlam = -1; g.vuln = 0; g.stun = 0; g.vis.beam.visible = g.vis.flare.visible = false; g.vis.group.visible = true; }
    this.heroDefaults = picks.map(h => Object.assign({}, this.defHero, { hp: CONFIG.heroes[h].hp, maxHp: CONFIG.heroes[h].hp }));
  }

  push(snap, now) {
    const s = parseSnap(snap);
    if (this.buf.push(snap[1], snap[2], s, now)) { this.latest = s; this.time = s.t; this.wave = s.wave; return true; }
    return false;
  }
  hero(i) { return this.latest ? this.latest.heroes[i] : this.heroDefaults ? this.heroDefaults[i] : this.defHero; }

  addTrooper(t) {
    const team = t.bits & 1, type = t.bits >> 1, k = team | (type << 1);
    let tv = this.free[k].pop();
    if (!tv) {
      const mesh = new THREE.Mesh(this.tgeo[k], this.tmat);
      this.scene.add(mesh);
      tv = { mesh, bar: new Bar(this.scene, CONFIG.hud.barWidth, teamColor(team)), k };
    }
    tv.id = t.id; tv.team = team; tv.type = type; tv.x = t.x; tv.z = t.z; tv.y = laneY(t.z); tv.hp = t.hp; tv.maxHp = type ? TR.medicHp : TR.hp;
    tv.alive = true; tv.tgt = -1; tv.fireT = Math.random() / TR.rate; tv.yaw = team ? 0 : Math.PI; tv.bob = Math.random() * 6;
    tv.mesh.visible = true; tv.bar.show(true);
    this.tmap.set(t.id, tv);
    return tv;
  }
  release(tv, fx) {
    tv.alive = false; tv.mesh.visible = false; tv.bar.show(false);
    this.free[tv.k].push(tv);
    if (fx) { this.ctx.particles.burst(tv.x, tv.y + 1, tv.z, teamColor(tv.team), 22, 5, 0.6, 6); this.ctx.sfx('pop', tv.x, tv.y, tv.z); }
  }

  // Resolve a target code from the snapshot into a world position.
  targetPos(code, out) {
    if (code === 0 || code === 1) { this.ctx.heroPos(code, out); out.y += HC.chest; return true; }
    if (code === 2 || code === 3) { const g = this.guardians[code - 2]; out.x = g.x; out.y = g.y + 3.2; out.z = g.z; return true; }
    const t = this.tmap.get(code - 10);
    if (!t || !t.alive) return false;
    out.x = t.x; out.y = t.y + 1.1; out.z = t.z;
    return true;
  }

  update(now, dt, camera) {
    if (!this.buf.sample(now, CONFIG.net.interpDelay, this.out)) return;
    const a = this.out.a, b = this.out.b, k = this.out.k, c = this.ctx, tp = this.tp;
    const e = camera.matrixWorld.elements, rx = e[0], rz = e[2];

    // ---- troopers
    for (const tv of this.tmap.values()) tv.seen = false;
    for (const ta of a.troopers.values()) {
      const tv = this.tmap.get(ta.id) || this.addTrooper(ta), tb = b.troopers.get(ta.id) || ta;
      tv.x = lerp(ta.x, tb.x, k); tv.z = lerp(ta.z, tb.z, k); tv.y = laneY(tv.z); tv.hp = tb.hp; tv.tgt = tb.tgt; tv.seen = true;
    }
    this.troopers.length = 0;
    for (const tv of this.tmap.values()) {
      if (!tv.seen) { this.tmap.delete(tv.id); this.release(tv, true); continue; }
      this.troopers.push(tv);
      let want = tv.team ? 0 : Math.PI;
      const firing = tv.tgt >= 0 && this.targetPos(tv.tgt, tp);
      if (firing) want = Math.atan2(-(tp.x - tv.x), -(tp.z - tv.z));
      let d = (want - tv.yaw) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
      tv.yaw += d * Math.min(1, dt * 8);
      tv.bob += dt * (firing ? 0 : 9);
      tv.mesh.position.set(tv.x, tv.y + Math.abs(Math.sin(tv.bob)) * 0.08, tv.z); tv.mesh.rotation.y = tv.yaw;
      tv.bar.set(tv.x, tv.y + 2.15, tv.z, tv.hp / tv.maxHp, rx, rz);
      tv.fireT -= dt;
      if (firing && tv.fireT <= 0) {
        tv.fireT = 1 / TR.rate;
        const ox = tv.x, oy = tv.y + 1.15, oz = tv.z, dx = tp.x - ox, dy = tp.y - oy, dz = tp.z - oz, l = Math.hypot(dx, dy, dz) || 1;
        c.bullets.fire(false, tv.team, ox, oy, oz, dx / l, dy / l, dz / l, TR.tracerSpeed, l);
        c.sfx('tshot', ox, oy, oz);
      }
    }

    // ---- guardians
    const L = this.latest;
    for (const g of this.guardians) {
      const s = L.guards[g.team], v = g.vis;
      g.hp = s.hp; g.vuln = s.vuln; g.tk = s.tk; g.tid = s.tid; g.stun = s.stun; g.slam = s.slam;
      v.group.visible = g.hp > 0;
      g.bar.show(g.hp > 0);
      g.bar.set(g.x, g.y + 7.6, g.z, g.hp / GD.hp, rx, rz);
      v.shield.visible = !g.vuln && g.hp > 0;
      v.shield.material.opacity = 0.08 + 0.03 * Math.sin(now * 3);
      const code = g.tk < 0 ? -1 : g.tk === TK.HERO ? g.tid : 10 + g.tid;
      const beaming = g.hp > 0 && code >= 0 && this.targetPos(code, tp);
      v.beam.visible = v.flare.visible = !!beaming;
      if (beaming) {
        const ex = g.x, ey = g.y + GD.eye, ez = g.z + (g.team ? -0.6 : 0.6), len = Math.hypot(tp.x - ex, tp.y - ey, tp.z - ez);
        v.beam.position.set((ex + tp.x) / 2, (ey + tp.y) / 2, (ez + tp.z) / 2);
        v.beam.lookAt(tp.x, tp.y, tp.z);
        const w = 0.09 + 0.03 * Math.sin(now * 40);
        v.beam.scale.set(w, w, len);
        v.flare.position.set(tp.x, tp.y, tp.z);
        g.tick -= dt;
        if (g.tick <= 0) { g.tick = 0.12; c.particles.burst(tp.x, tp.y, tp.z, teamColor(g.team), 3, 3, 0.3, 2); c.sfx('gbeam', tp.x, tp.y, tp.z); }
      }
      const charging = g.slam >= 0;
      v.ring.visible = v.disc.visible = charging;
      if (charging) {
        const r = GD.slam.radius;
        v.ring.scale.set(r, 1, r); v.disc.scale.set(r * g.slam, 1, r * g.slam);
        v.armL.position.y = v.armR.position.y = 3.6 + g.slam * 1.6;
        if (g.prevSlam < 0) c.sfx('gwind', g.x, g.y, g.z);
      } else {
        v.armL.position.y = v.armR.position.y = Math.max(3.6, v.armL.position.y - dt * 14);
        if (g.prevSlam > 0.5) { c.particles.burst(g.x, g.y + 0.3, g.z, CONFIG.colors.warn, 40, 12, 0.6, 6); c.sfx('boom', g.x, g.y, g.z); }
      }
      g.prevSlam = g.slam;
      v.group.rotation.z = g.stun ? Math.sin(now * 20) * 0.03 : 0;
    }

    // ---- orbs (claimable by shooting) and pickups
    this.orbs.length = 0;
    let n = 0;
    for (const o of L.orbs) {
      let m = this.orbPool[n];
      if (!m) { m = new THREE.Mesh(this.orbGeo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); this.scene.add(m); this.orbPool.push(m); }
      n++;
      m.visible = true; m.material.color.setHex(teamColor(o.owner)); m.material.opacity = o.state ? 0.95 : 0.3;
      const sc = o.state ? 1 + 0.18 * Math.sin(now * 16) : 0.7;
      m.scale.set(sc, sc, sc); m.position.set(o.x, o.y, o.z);
      this.orbs.push(o);
    }
    for (; n < this.orbPool.length; n++) this.orbPool[n].visible = false;
    n = 0;
    for (const p of L.pickups) {
      let o = this.pickPool[n];
      if (!o) { o = { mesh: new THREE.Mesh(this.pickGeo, new THREE.MeshBasicMaterial({ transparent: true })) }; this.scene.add(o.mesh); this.pickPool.push(o); }
      n++;
      const m = o.mesh;
      m.geometry = p.kind ? this.medGeo : this.pickGeo;
      m.visible = true; m.material.color.setHex(p.kind ? CONFIG.colors.heal : teamColor(p.owner)); m.material.opacity = p.owner === this.myTeam ? 1 : 0.35;
      m.position.set(p.x, p.y + 0.15 * Math.sin(now * 3 + p.id), p.z); m.rotation.y = now * 2 + p.id;
    }
    for (; n < this.pickPool.length; n++) this.pickPool[n].mesh.visible = false;
  }

  // ---- local hit tests against what this client currently sees.
  // mask: 1 enemy hero, 2 enemy troopers, 4 enemy Guardian, 8 orbs. cb(tk, id, t, head)
  segAll(px, py, pz, qx, qy, qz, pad, mask, cb) {
    if (mask & 1) {
      const e = this.enemyHero;
      if (e && e.alive) {
        const th = segSphere(px, py, pz, qx, qy, qz, e.x, e.y + e.h - HC.headDrop, e.z, HC.headRadius + pad);
        const tb = segCapsuleY(px, py, pz, qx, qy, qz, e.x, e.y, e.z, e.h - HC.bodyTop, HC.radius + pad);
        if (th >= 0) cb(TK.HERO, e.idx, tb >= 0 ? Math.min(th, tb) : th, 1);
        else if (tb >= 0) cb(TK.HERO, e.idx, tb, 0);
      }
    }
    if (mask & 2) {
      for (const t of this.troopers) {
        if (!t.alive || t.team === this.myTeam) continue;
        const th = segSphere(px, py, pz, qx, qy, qz, t.x, t.y + TR.height - TR.headDrop, t.z, TR.headRadius + pad);
        const tb = segCapsuleY(px, py, pz, qx, qy, qz, t.x, t.y, t.z, TR.height - TR.bodyTop, TR.radius + pad);
        if (th >= 0) cb(TK.TROOPER, t.id, tb >= 0 ? Math.min(th, tb) : th, 1);
        else if (tb >= 0) cb(TK.TROOPER, t.id, tb, 0);
      }
    }
    if (mask & 4) {
      const g = this.guardians[1 - this.myTeam];
      if (g.hp > 0) { const t = segCapsuleY(px, py, pz, qx, qy, qz, g.x, g.y, g.z, GD.height, GD.radius + pad); if (t >= 0) cb(TK.GUARDIAN, g.team, t, 0); }
    }
    if (mask & 8) {
      for (const o of this.orbs) {
        if (!o.state) continue;
        const t = segSphere(px, py, pz, qx, qy, qz, o.x, o.y, o.z, SO.orbRadius + pad);
        if (t >= 0) cb(TK.ORB, o.id, t, 0);
      }
    }
  }
  segNearest(px, py, pz, qx, qy, qz, pad, mask, out) {
    const o = this.near;
    o.t = 2;
    this.segAll(px, py, pz, qx, qy, qz, pad, mask, this.nearCb);
    if (o.t > 1) return false;
    out.t = o.t; out.tk = o.tk; out.id = o.id; out.head = o.head;
    return true;
  }
}
