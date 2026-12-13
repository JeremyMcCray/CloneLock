// js/heroes.js — hero models, the locally-controlled hero (movement, stamina, gun, melee, parry,
// abilities), the interpolated remote hero, and ability effects built from a few data-driven primitives:
// projectile, area, mobility, barrier, buff, beam and mark.
import * as THREE from 'three';
import { CONFIG, teamColor, teamSign } from './config.js';
import { clamp, lerp, angLerp, segBoxLocal } from './physics.js';
import { M, TK, SRC, ANIM, FXT, SnapBuffer } from './net.js';
import { computeStats } from './shop.js';

const MV = CONFIG.move, HC = CONFIG.hero, ME = CONFIG.melee, ZL = CONFIG.zipline, ST = CONFIG.stamina, AB = CONFIG.ability;
const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100, r3 = v => Math.round(v * 1000) / 1000;

// ------------------------------------------------------------------ models
function box(w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

// Procedural hero built from primitives. Faces -Z at yaw 0; origin at the feet.
export function buildHeroModel(heroId, team) {
  const L = CONFIG.heroes[heroId].look, w = L.w;
  // a little self-illumination keeps heroes readable in the dark street
  const mBody = new THREE.MeshLambertMaterial({ color: L.body, emissive: L.body, emissiveIntensity: 0.3 });
  const mDark = new THREE.MeshLambertMaterial({ color: L.dark, emissive: L.dark, emissiveIntensity: 0.45 });
  const mGlow = new THREE.MeshBasicMaterial({ color: teamColor(team) });
  const group = new THREE.Group(), rig = new THREE.Group();
  group.add(rig);
  const upper = new THREE.Group();
  upper.position.y = 0.95;
  rig.add(upper);
  upper.add(box(0.62 * w, 0.62, 0.34 * w, mBody, 0, 0.36, 0));
  upper.add(box(0.52 * w, 0.14, 0.36 * w, mDark, 0, 0.02, 0));
  upper.add(box(0.3 * w, 0.1, 0.05, mGlow, 0, 0.47, -0.18 * w));
  upper.add(box(0.34 * w, 0.28, 0.05, mGlow, 0, 0.36, 0.18 * w));
  const head = new THREE.Group();
  head.position.y = 0.84;
  upper.add(head);
  if (L.head === 'helm') {
    head.add(box(0.38, 0.34, 0.4, mDark));
    head.add(box(0.3, 0.07, 0.05, mGlow, 0, 0.02, -0.21));
  } else if (L.head === 'visor') {
    head.add(new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 8), mBody));
    head.add(box(0.3, 0.08, 0.08, mGlow, 0, 0.02, -0.15));
    head.add(box(0.03, 0.3, 0.03, mDark, 0.14, 0.25, 0.05));
  } else {
    const hood = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.46, 6), mBody);
    hood.position.y = 0.06;
    head.add(hood);
    head.add(box(0.2, 0.06, 0.06, mGlow, 0, -0.04, -0.16));
  }
  const armL = new THREE.Group(), armR = new THREE.Group();
  armL.position.set(-0.4 * w, 0.6, 0); armR.position.set(0.4 * w, 0.6, 0);
  armL.add(box(0.17 * w, 0.6, 0.17 * w, mBody, 0, -0.28, 0));
  armR.add(box(0.17 * w, 0.6, 0.17 * w, mBody, 0, -0.28, 0));
  if (L.head === 'helm') { armL.add(box(0.3, 0.2, 0.36, mDark, 0, 0.03, 0)); armR.add(box(0.3, 0.2, 0.36, mDark, 0, 0.03, 0)); }
  upper.add(armL, armR);
  const gun = new THREE.Group();
  gun.position.set(0, -0.6, 0);
  gun.add(box(L.gunThick, L.gunLen, L.gunThick * 1.5, mDark, 0, -L.gunLen / 2 + 0.15, 0));
  gun.add(box(L.gunThick * 0.6, 0.08, L.gunThick * 0.6, mGlow, 0, -L.gunLen + 0.13, 0));
  armR.add(gun);
  if (L.head === 'hood') upper.add(box(0.14, 0.55, 0.04, mGlow, 0.12, 0.5, 0.21));
  if (L.head === 'visor') upper.add(box(0.5, 0.75, 0.04, mDark, 0, 0.22, 0.2));
  const legL = new THREE.Group(), legR = new THREE.Group();
  legL.position.set(-0.16 * w, 0.95, 0); legR.position.set(0.16 * w, 0.95, 0);
  legL.add(box(0.22 * w, 0.92, 0.24 * w, mDark, 0, -0.47, 0));
  legR.add(box(0.22 * w, 0.92, 0.24 * w, mDark, 0, -0.47, 0));
  rig.add(legL, legR);
  const parry = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.05, 6, 20), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  parry.position.set(0, 1.2, -0.5); parry.visible = false;
  rig.add(parry);
  const stun = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.04, 5, 14), new THREE.MeshBasicMaterial({ color: 0xffe066 }));
  stun.rotation.x = Math.PI / 2; stun.position.y = 2.15; stun.visible = false;
  group.add(stun);
  const mark = new THREE.Mesh(new THREE.OctahedronGeometry(0.2), new THREE.MeshBasicMaterial({ color: 0xff3355 }));
  mark.position.y = 2.5; mark.visible = false;
  group.add(mark);
  return { group, rig, upper, head, armL, armR, legL, legR, parry, stun, mark, phase: 0, crouch: 0, meleeT: 0 };
}

// s: { speed, anim, pitch, dead, stun, mark, time }
export function animateHero(m, s, dt) {
  const a = s.anim, k = Math.min(1, dt * 16);
  m.phase += s.speed * dt * 1.7;
  const run = Math.min(1, s.speed / 6), sw = Math.sin(m.phase) * 0.75 * run;
  const low = a & (ANIM.CROUCH | ANIM.SLIDE) ? 1 : 0;
  m.crouch += (low - m.crouch) * k;
  m.rig.scale.y = 1 - 0.36 * m.crouch;
  if (a & ANIM.AIR) { m.legL.rotation.x += (0.5 - m.legL.rotation.x) * k; m.legR.rotation.x += (-0.25 - m.legR.rotation.x) * k; }
  else { m.legL.rotation.x = sw; m.legR.rotation.x = -sw; }
  const lean = a & ANIM.DASH ? -0.4 : a & ANIM.SLIDE ? 0.45 : a & ANIM.LUNGE ? -0.5 : -0.06 * run;
  m.upper.rotation.x += (lean - m.upper.rotation.x) * k;
  const p = s.pitch;
  let rx = Math.PI / 2 + p, rz = 0, lx = Math.PI / 2 + p - 0.12, lz = 0.55;
  if (a & ANIM.RELOAD) { rx = 0.9; lx = 1.0 + Math.sin(s.time * 18) * 0.15; lz = 0.7; }
  if (a & ANIM.ZIP) { rx = Math.PI; lx = Math.PI; lz = 0; }
  if (a & ANIM.PARRY) { rx = 2.0; rz = -0.8; lx = 2.0; lz = 0.8; }
  if (a & ANIM.WIND) rx = Math.PI * 1.15;
  if (a & ANIM.LUNGE) rx = Math.PI * 0.45;
  if (a & ANIM.LIGHT) { m.meleeT += dt; lx = Math.PI * 0.95 - Math.min(1, m.meleeT / 0.2) * 2.2; lz = -0.1; } else m.meleeT = 0;
  m.armR.rotation.x += (rx - m.armR.rotation.x) * k; m.armR.rotation.z += (rz - m.armR.rotation.z) * k;
  m.armL.rotation.x += (lx - m.armL.rotation.x) * k; m.armL.rotation.z += (lz - m.armL.rotation.z) * k;
  m.parry.visible = !!(a & ANIM.PARRY);
  m.stun.visible = !!s.stun && !s.dead;
  if (m.stun.visible) m.stun.rotation.z += dt * 7;
  m.mark.visible = !!s.mark && !s.dead;
  if (m.mark.visible) m.mark.rotation.y += dt * 3;
  const fall = s.dead ? -1.45 : 0;
  m.rig.rotation.x += (fall - m.rig.rotation.x) * Math.min(1, dt * 8);
  m.rig.position.y = s.dead ? 0.25 : 0;
}

// ------------------------------------------------------------------ remote hero (interpolated from state packets)
// Packet: [M.HS, seq, t, x, y, z, vx, vy, vz, yaw, pitch, anim, stamina, ...shots(dx,dy,dz)]
export class RemoteHero {
  constructor(heroId, team, idx, scene) {
    this.heroId = heroId; this.team = team; this.idx = idx; this.scene = scene;
    this.model = buildHeroModel(heroId, team);
    scene.add(this.model.group);
    this.buf = new SnapBuffer(30);
    this.x = 0; this.y = 0; this.z = 0; this.yaw = 0; this.pitch = 0; this.anim = 0; this.speed = 0;
    this.h = HC.height; this.alive = true; this.fixed = false; this.out = {};
  }
  place(x, y, z, yaw) { this.x = x; this.y = y; this.z = z; this.yaw = yaw; this.fixed = true; this.anim = 0; this.speed = 0; }
  push(m, now, onShot) {
    if (!this.buf.push(m[1], m[2], m, now)) return false;
    this.fixed = false;
    for (let i = 13; i + 2 < m.length; i += 3) onShot(this, m[i], m[i + 1], m[i + 2]);
    return true;
  }
  update(now, dt, hs, time) {
    if (!this.fixed && this.buf.sample(now, CONFIG.net.interpDelay, this.out)) {
      const a = this.out.a, b = this.out.b, k = this.out.k;
      this.x = lerp(a[3], b[3], k); this.y = lerp(a[4], b[4], k); this.z = lerp(a[5], b[5], k);
      this.yaw = angLerp(a[9], b[9], k); this.pitch = lerp(a[10], b[10], k);
      this.anim = b[11]; this.speed = Math.hypot(b[6], b[8]);
    }
    this.alive = !(hs.respawn >= 0);
    this.h = this.anim & (ANIM.CROUCH | ANIM.SLIDE) ? HC.crouchHeight : HC.height;
    const g = this.model.group;
    g.position.set(this.x, this.y, this.z); g.rotation.y = this.yaw;
    animateHero(this.model, { speed: this.speed, anim: this.anim, pitch: this.pitch, dead: !this.alive, stun: hs.stun > 0, mark: hs.mark > 0, time }, dt);
  }
  muzzle(out) { return muzzleOf(this, out); }
  dispose() { this.scene.remove(this.model.group); }
}

function muzzleOf(o, out) {
  const s = Math.sin(o.yaw), c = Math.cos(o.yaw), up = HC.muzzleUp * (o.h / HC.height);
  out.x = o.x + c * HC.muzzleRight - s * HC.muzzleFwd;
  out.y = o.y + up;
  out.z = o.z - s * HC.muzzleRight - c * HC.muzzleFwd;
  return out;
}

// ------------------------------------------------------------------ local hero
// ctx: { scene, world, map, view, bullets, effects, particles, aim{ox,oy,oz,dx,dy,dz}, send(msg), sfx(name), hitFx(head), note(text) }
export class LocalHero {
  constructor(heroId, team, idx, ctx) {
    this.heroId = heroId; this.def = CONFIG.heroes[heroId]; this.team = team; this.idx = idx; this.ctx = ctx;
    this.model = buildHeroModel(heroId, team);
    ctx.scene.add(this.model.group);
    this.r = HC.radius; this.h = HC.height;
    this.items = []; this.stats = computeStats(heroId, []);
    this.unlocked = [false, false, false, false]; this.points = 0;
    this.cd = [0, 0, 0, 0];
    this.seq = 0; this.shots = []; this.time = 0;
    this.tmp = { x: 0, y: 0, z: 0 };
    this.tmpW = { x: 0, z: -1, has: false };
    this.spawn();
  }

  spawn() {
    const m = CONFIG.map, s = teamSign(this.team);
    this.x = 0; this.y = m.spawnY + 0.02; this.z = s * (m.plazaEnd + (m.spawnEnd - m.plazaEnd) * 0.55);
    this.px = this.x; this.py = this.y; this.pz = this.z;
    this.vx = 0; this.vy = 0; this.vz = 0;
    this.yaw = this.team ? 0 : Math.PI; this.pitch = -0.08;
    this.h = HC.height; this.grounded = false; this.slopeK = 0;
    this.wallHit = false; this.wallNx = 0; this.wallNz = 0; this.wallTop = 0; this.wallInv = false; this.ceilHit = false;
    this.airT = 0; this.coyote = 0; this.jumpBuf = 0; this.jumpHold = 0; this.airJumped = false; this.wallUsed = false; this.wallT = 0;
    this.dashT = 0; this.dashEndT = 0; this.dashDx = 0; this.dashDz = -1; this.dashSp = MV.dashSpeed;
    this.sliding = false; this.crouching = false;
    this.mantle = null; this.zip = null; this.zipCd = 0; this.leap = null; this.charge = null;
    this.stamina = this.stats.stamina;
    this.ammo = this.stats.mag; this.reloadT = 0; this.fireCd = 0; this.flashT = 0;
    this.melee = null; this.qDown = false; this.qT = 0;
    this.parryT = 0; this.parryCd = 0; this.parryOk = false;
    this.rateBuff = 0; this.rateBuffT = 0;
    this.dead = false; this.stunned = false; this.anim = 0;
  }

  setItems(items) {
    this.items = items.slice();
    this.stats = computeStats(this.heroId, this.items);
    if (this.ammo > this.stats.mag) this.ammo = this.stats.mag;
  }
  die() { this.dead = true; this.zip = null; this.mantle = null; this.charge = null; this.melee = null; this.leap = null; this.sliding = false; this.dashT = 0; this.reloadT = 0; this.parryT = 0; }
  respawn() { this.spawn(); }
  knockOff() { if (this.zip) { this.zip = null; this.zipCd = ZL.knockRegrab; this.vy = 0; } }
  refundBullet() { this.ammo = Math.min(this.stats.mag, this.ammo + 1); }
  parrySuccess() { this.parryOk = true; this.parryCd = 0; this.parryT = Math.min(this.parryT, CONFIG.parry.successRecover); }
  unlockPoints(total) {
    let n = 0;
    for (const v of CONFIG.unlocks) if (total >= v) n++;
    for (let i = 0; i < 3; i++) if (this.unlocked[i]) n--;
    return Math.max(0, n);
  }
  onPlatform() {
    const m = CONFIG.map, zz = this.team ? this.z : -this.z;
    return zz >= m.plazaEnd - 0.5 && this.y >= m.spawnY - 1.2;
  }

  look(dx, dy) {
    this.yaw -= dx * CONFIG.camera.sens;
    this.pitch = clamp(this.pitch - dy * CONFIG.camera.sens, -CONFIG.camera.pitchLimit, CONFIG.camera.pitchLimit);
  }
  muzzle(out) { return muzzleOf(this, out); }

  // ---- one fixed simulation step. hs = this hero's host-owned state (hp, stun, slow, total souls...)
  step(dt, inp, hs) {
    const st = this.stats;
    this.px = this.x; this.py = this.y; this.pz = this.z;
    this.time += dt;
    for (let i = 0; i < 4; i++) if (this.cd[i] > 0) this.cd[i] = Math.max(0, this.cd[i] - dt);
    this.fireCd = Math.max(this.fireCd - dt, -dt);
    if (this.parryCd > 0) this.parryCd -= dt;
    if (this.rateBuffT > 0) this.rateBuffT -= dt;
    if (this.wallT > 0) this.wallT -= dt;
    if (this.dashEndT > 0) this.dashEndT -= dt;
    if (this.jumpBuf > 0) this.jumpBuf -= dt;
    if (this.zipCd > 0) this.zipCd -= dt;
    if (this.flashT > 0) this.flashT -= dt;
    this.stamina = Math.min(st.stamina, this.stamina + dt / ST.rechargeTime);
    this.unlocked[3] = hs.total >= CONFIG.ultUnlock;
    this.points = this.unlockPoints(hs.total);
    if (this.dead) { this.anim = 0; this.vx = this.vy = this.vz = 0; return; }
    const stunned = hs.stun > 0;
    this.stunned = stunned;
    if (stunned) { this.charge = null; this.melee = null; this.qDown = false; this.dashT = 0; this.sliding = false; this.zip = null; this.parryT = 0; }
    const slow = hs.slow > 0 ? 1 - hs.slow : 1;
    if (this.mantle) this.stepMantle(dt);
    else if (this.zip) this.stepZip(dt, inp);
    else this.stepMove(dt, inp, stunned, slow);
    if (!stunned) this.stepCombat(dt, inp);
    if (this.y < CONFIG.physics.killY) this.spawn();
    let a = 0;
    if (this.crouching) a |= ANIM.CROUCH;
    if (this.sliding) a |= ANIM.SLIDE;
    if (this.dashT > 0) a |= ANIM.DASH;
    if (!this.grounded && !this.mantle) a |= ANIM.AIR;
    if (this.melee) a |= this.melee.heavy ? (this.melee.phase === 'wind' ? ANIM.WIND : ANIM.LUNGE) : ANIM.LIGHT;
    if (this.parryT > 0) a |= ANIM.PARRY;
    if (this.reloadT > 0) a |= ANIM.RELOAD;
    if (this.zip) a |= ANIM.ZIP;
    if (this.charge) a |= ANIM.CHARGE;
    this.anim = a;
  }

  wish(inp, out) {
    let ix = 0, iz = 0;
    if (inp.down('fwd')) iz++;
    if (inp.down('back')) iz--;
    if (inp.down('right')) ix++;
    if (inp.down('left')) ix--;
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    let wx = -sy * iz + cy * ix, wz = -cy * iz - sy * ix;
    const l = Math.hypot(wx, wz);
    out.has = l > 0;
    out.x = l > 0 ? wx / l : -sy; out.z = l > 0 ? wz / l : -cy;   // falls back to facing direction
    return out;
  }

  startDash(dx, dz, speed, time) {
    this.dashT = time; this.dashSp = speed; this.dashDx = dx; this.dashDz = dz; this.dashEndT = 0; this.sliding = false;
    if (!this.grounded) this.vy = Math.max(this.vy, MV.airDashLift);
    this.ctx.sfx('dash');
    this.ctx.particles.burst(this.x, this.y + 0.9, this.z, teamColor(this.team), 8, 3, 0.35, 0);
  }

  jumped() { this.grounded = false; this.coyote = 0; this.jumpBuf = 0; this.sliding = false; }

  stepMove(dt, inp, stunned, slow) {
    const c = this.ctx, st = this.stats, w = c.world;
    const W = this.wish(inp, this.tmpW);
    const has = W.has && !stunned, wx = W.x, wz = W.z;
    const crouchHeld = !stunned && inp.down('crouch');
    const lunge = !!this.melee && this.melee.phase === 'lunge';
    let base = st.speed * slow;
    if (this.charge) base *= MV.chargeSlow;
    if (this.parryT > 0) base *= MV.parrySlow;
    if (this.melee && this.melee.phase === 'wind') base *= MV.windSlow;
    const hsp = Math.hypot(this.vx, this.vz);

    // dash: 1 stamina, ground or air
    if (!stunned && inp.pressed('dash') && this.dashT <= 0 && !this.leap && !this.charge && !lunge && this.stamina >= ST.dashCost) {
      this.stamina -= ST.dashCost;
      this.startDash(wx, wz, MV.dashSpeed, MV.dashTime);
    }

    // slide: hold crouch on a slope or at the end of a dash (free)
    const onSlope = this.grounded && Math.abs(this.slopeK) > MV.slideSlopeMin;
    if (this.sliding) {
      if (!crouchHeld || (!onSlope && hsp < MV.slideMinSpeed)) this.sliding = false;
    } else if (crouchHeld && this.grounded && !lunge && !this.leap && (onSlope || this.dashT > 0 || this.dashEndT > 0)) {
      this.sliding = true;
      if (this.dashT > 0 || this.dashEndT > 0) {
        const sp = Math.max(hsp, MV.slideStartSpeed);
        this.vx = this.dashDx * sp; this.vz = this.dashDz * sp;
        this.dashT = 0; this.dashEndT = 0;
      }
      c.sfx('slide');
    }
    if (crouchHeld || this.sliding) this.h = HC.crouchHeight;
    else if (this.h < HC.height && !w.overlap(this.x, this.y + 0.03, this.z, this.r * 0.95, HC.height)) this.h = HC.height;
    this.crouching = this.h < HC.height;

    // jump / dash-jump / wall jump / double jump
    if (!stunned && inp.pressed('jump')) this.jumpBuf = MV.jumpBuffer;
    if (this.jumpBuf > 0 && !this.leap) {
      const dashing = this.dashT > 0;
      const late = (dashing && this.dashT <= MV.dashJumpWindow) || this.dashEndT > 0;
      if (this.grounded || this.coyote > 0) {
        if (late && this.stamina >= ST.dashJumpCost) {
          this.stamina -= ST.dashJumpCost;
          this.vx = this.dashDx * MV.dashJumpSpeed; this.vz = this.dashDz * MV.dashJumpSpeed; this.vy = MV.dashJumpVel;
          this.dashT = 0; this.dashEndT = 0; this.jumped(); c.sfx('dashjump');
        } else if (!dashing || late) {
          this.vy = MV.jumpVel; this.dashT = 0; this.jumped(); c.sfx('jump');
        }
      } else if (this.wallT > 0 && !this.wallUsed) {
        this.wallUsed = true; this.wallT = 0; this.jumpBuf = 0; this.dashT = 0;
        this.vy = MV.wallJumpUp;
        this.vx = this.wallNx * MV.wallJumpPush + this.vx * MV.wallJumpCarry; this.vz = this.wallNz * MV.wallJumpPush + this.vz * MV.wallJumpCarry;
        c.sfx('jump');
      } else if (!this.wallUsed && hsp > 4 && w.raycast(this.x, this.y + 0.9, this.z, this.vx / hsp, 0, this.vz / hsp, this.r + hsp * (this.jumpBuf - 0.02))) {
        // about to touch a wall: keep the press buffered so it becomes a free wall jump, not a double jump
      } else if (!this.airJumped && !dashing && this.stamina >= ST.doubleJumpCost) {
        this.stamina -= ST.doubleJumpCost; this.airJumped = true; this.jumpBuf = 0;
        this.vy = MV.doubleJumpVel;
        if (has) { const sp = Math.max(hsp * MV.doubleJumpCarry, base); this.vx = wx * sp; this.vz = wz * sp; }
        c.sfx('djump');
        c.particles.burst(this.x, this.y, this.z, 0xffffff, 8, 2.5, 0.3, 0);
      }
    }

    // horizontal velocity
    if (this.dashT > 0) {
      this.dashT -= dt;
      this.vx = this.dashDx * this.dashSp; this.vz = this.dashDz * this.dashSp;
      if (this.dashT <= 0) {
        const k = Math.min(this.dashSp, MV.dashExitSpeed);
        this.vx = this.dashDx * k; this.vz = this.dashDz * k; this.dashEndT = MV.dashEndWindow;
      }
    } else if (this.leap || lunge) {
      // scripted motion
    } else if (this.sliding) {
      const f = Math.max(0, 1 - MV.slideFriction * dt);
      this.vx *= f; this.vz *= f;
      if (this.grounded && this.slopeK) this.vz -= (this.slopeK / Math.hypot(1, this.slopeK)) * MV.slideGravity * dt;
      if (has) { this.vx += wx * MV.slideSteer * dt; this.vz += wz * MV.slideSteer * dt; }
    } else if (this.grounded) {
      const sp = has ? base * (this.crouching ? MV.crouchMult : 1) : 0;
      const ax = wx * sp - this.vx, az = wz * sp - this.vz, al = Math.hypot(ax, az), stp = MV.groundAccel * dt;
      if (al <= stp) { this.vx = wx * sp; this.vz = wz * sp; } else { this.vx += (ax / al) * stp; this.vz += (az / al) * stp; }
    } else if (has) {
      const cur = this.vx * wx + this.vz * wz, add = clamp(base - cur, 0, MV.airAccel * dt);
      this.vx += wx * add; this.vz += wz * add;
    }

    this.vy = Math.max(this.vy - MV.gravity * (this.dashT > 0 ? MV.dashGravity : 1) * dt, -MV.terminal);
    const was = this.grounded;
    w.move(this, dt);
    if (this.grounded) {
      if (!was && this.airT > 0.3) c.sfx('land');
      this.airT = 0; this.coyote = MV.coyote; this.airJumped = false; this.wallUsed = false;
      if (this.leap) this.landLeap();
    } else {
      this.airT += dt; this.coyote -= dt;
      if (this.leap) { this.leap.t += dt; if (this.leap.t > this.leap.max) this.leap = null; }
    }
    if (this.wallHit && !this.wallInv) this.wallT = MV.wallJumpWindow;
    if (!this.grounded && this.wallHit && !this.wallInv && has && !this.leap && this.vy < MV.mantleMaxUpVel &&
        wx * this.wallNx + wz * this.wallNz < MV.mantleFacing) this.tryMantle();

    // zipline: hold jump near your own line
    if (!stunned && inp.down('jump')) {
      this.jumpHold += dt;
      if (this.jumpHold >= ZL.holdTime && !this.zip && !this.leap && !this.mantle && this.zipCd <= 0) {
        const z = c.map.zip[this.team];
        const ax = this.x - z.ax, ay = this.y + ZL.grabHeight - z.ay, az = this.z - z.az;
        const s = clamp(ax * z.dx + ay * z.dy + az * z.dz, 0, z.len);
        const d = Math.hypot(ax - z.dx * s, ay - z.dy * s, az - z.dz * s);
        if (d < ZL.grabRadius && s < z.len - ZL.endMargin) {
          this.zip = { s }; this.dashT = 0; this.sliding = false; this.melee = null; this.vy = 0;
          c.sfx('zip');
        }
      }
    } else this.jumpHold = 0;
  }

  tryMantle() {
    const rise = this.wallTop - this.y;
    if (rise <= CONFIG.physics.stepHeight || rise > MV.mantleHeight) return;
    const w = this.ctx.world;
    for (const reach of MV.mantleReach) {
      const tx = this.x - this.wallNx * (this.r + reach), tz = this.z - this.wallNz * (this.r + reach);
      const ty = w.groundBelow(tx, tz, this.wallTop + 0.5);
      if (ty === -Infinity || Math.abs(ty - this.wallTop) > MV.mantleTolerance) continue;
      if (w.overlap(tx, ty + 0.03, tz, this.r * 0.95, HC.crouchHeight)) continue;
      this.mantle = { t: 0, sx: this.x, sy: this.y, sz: this.z, tx, ty, tz };
      this.vx = this.vy = this.vz = 0; this.dashT = 0; this.sliding = false;
      this.ctx.sfx('mantle');
      return;
    }
  }

  stepMantle(dt) {
    const m = this.mantle;
    m.t += dt / MV.mantleTime;
    const k = Math.min(1, m.t), u = Math.min(1, k / 0.6), f = Math.max(0, (k - 0.6) / 0.4);
    this.x = lerp(m.sx, m.tx, f); this.z = lerp(m.sz, m.tz, f); this.y = lerp(m.sy, m.ty, u);
    if (k >= 1) { this.mantle = null; this.grounded = true; this.airT = 0; this.airJumped = false; this.wallUsed = false; this.vy = 0; }
  }

  stepZip(dt, inp) {
    const z = this.ctx.map.zip[this.team], zp = this.zip;
    zp.s += ZL.speed * dt;
    const s = Math.min(zp.s, z.len);
    this.x = z.ax + z.dx * s; this.y = z.ay + z.dy * s - ZL.hang; this.z = z.az + z.dz * s;
    this.vx = z.dx * ZL.speed; this.vy = z.dy * ZL.speed; this.vz = z.dz * ZL.speed;
    this.grounded = false; this.airJumped = false; this.h = HC.height; this.crouching = false; this.sliding = false;
    if (zp.s >= z.len || inp.pressed('crouch')) {
      this.zip = null; this.zipCd = ZL.regrab;
      this.vx = z.dx * ZL.exitSpeed; this.vz = z.dz * ZL.exitSpeed; this.vy = 0;
    }
  }

  // ---- weapons, melee, parry, abilities
  stepCombat(dt, inp) {
    const c = this.ctx, st = this.stats;
    if (this.reloadT > 0) { this.reloadT -= dt; if (this.reloadT <= 0) { this.ammo = st.mag; c.sfx('reloaded'); } }

    // parry: 0.7 s window, whiff = 4 s cooldown
    if (this.parryT > 0) {
      this.parryT -= dt;
      if (this.parryT <= 0 && !this.parryOk) this.parryCd = CONFIG.parry.whiffCooldown;
    } else if (inp.pressed('parry') && this.parryCd <= 0 && !this.melee && !this.charge && !this.mantle) {
      this.parryT = CONFIG.parry.window; this.parryOk = false; this.qDown = false;
      c.send([M.PARRY]); c.sfx('parry');
    }

    // melee: tap = light, hold = heavy
    if (this.melee) this.stepMelee(dt);
    else if (this.parryT <= 0 && !this.charge && !this.mantle && !this.zip) {
      if (inp.pressed('melee')) { this.qDown = true; this.qT = 0; }
      if (this.qDown) {
        this.qT += dt;
        if (!inp.down('melee')) { this.qDown = false; this.melee = { heavy: false, phase: 'swing', t: 0, hit: false }; c.sfx('swing'); }
        else if (this.qT >= ME.holdTime) { this.qDown = false; this.melee = { heavy: true, phase: 'wind', t: this.qT, hit: false }; c.sfx('windup'); }
      }
    }

    // gun
    const busy = this.melee || this.parryT > 0 || this.charge || this.mantle || this.qDown;
    if (inp.pressed('reload') && this.reloadT <= 0 && this.ammo < st.mag && !this.charge) this.startReload();
    if (!busy && this.reloadT <= 0 && inp.down('fire') && this.fireCd <= 0) {
      if (this.ammo > 0 || this.sliding) this.fire();
      else this.startReload();
    }

    // beam charge
    if (this.charge) {
      this.charge.t -= dt;
      if (this.charge.t <= 0) { const i = this.charge.i; this.charge = null; c.effects.fireBeam(this, i, c.aim, this.muzzle(this.tmp)); }
    }

    for (let i = 0; i < 4; i++) if (inp.pressed('ab' + (i + 1))) this.tryAbility(i, inp);
  }

  startReload() {
    if (this.reloadT > 0 || this.ammo >= this.stats.mag) return;
    this.reloadT = this.def.gun.reload;
    this.ctx.sfx('reload');
  }

  fire() {
    const c = this.ctx, gun = this.def.gun, a = c.aim;
    const sp = gun.spread * (this.grounded ? 1 : MV.airSpread);
    let dx = a.dx + (Math.random() - 0.5) * 2 * sp, dy = a.dy + (Math.random() - 0.5) * 2 * sp, dz = a.dz + (Math.random() - 0.5) * 2 * sp;
    const l = Math.hypot(dx, dy, dz);
    dx /= l; dy /= l; dz /= l;
    const mz = this.muzzle(this.tmp);
    c.bullets.fire(true, this.team, a.ox, a.oy, a.oz, dx, dy, dz, gun.speed, gun.range, mz.x - a.ox, mz.y - a.oy, mz.z - a.oz);
    c.particles.burst(mz.x, mz.y, mz.z, 0xffe2a8, 3, 2, 0.08, 0);
    if (!this.sliding) this.ammo--;            // shooting while sliding is free
    this.shots.push(r3(dx), r3(dy), r3(dz));
    const rate = this.stats.rate * (this.rateBuffT > 0 ? 1 + this.rateBuff : 1);
    this.fireCd += 1 / rate;
    this.pitch = clamp(this.pitch + gun.recoil, -CONFIG.camera.pitchLimit, CONFIG.camera.pitchLimit);
    this.flashT = 0.05;
    c.sfx('shot_' + this.heroId);
    if (this.ammo <= 0) this.startReload();
  }

  stepMelee(dt) {
    const m = this.melee;
    m.t += dt;
    if (!m.heavy) {
      if (!m.hit && m.t >= ME.light.hitTime) { m.hit = true; this.meleeHits(ME.light, SRC.LIGHT); }
      if (m.t >= ME.light.duration) this.melee = null;
    } else if (m.phase === 'wind') {
      if (m.t >= ME.heavy.windup) { m.phase = 'lunge'; m.t = 0; this.ctx.sfx('swing'); }
    } else if (m.phase === 'lunge') {
      this.vx = -Math.sin(this.yaw) * ME.heavy.lungeSpeed; this.vz = -Math.cos(this.yaw) * ME.heavy.lungeSpeed;
      if (this.meleeHits(ME.heavy, SRC.HEAVY)) m.hit = true;
      if (m.hit || m.t >= ME.heavy.lungeTime) { m.phase = 'rec'; m.t = 0; this.vx *= 0.25; this.vz *= 0.25; }
    } else if (m.t >= ME.heavy.recover) this.melee = null;
  }

  // Local melee hit detection against what this client sees; returns true if anything was claimed.
  meleeHits(cfg, src) {
    const c = this.ctx, v = c.view, fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const reach = (tx, ty, tz, extra) => {
      const dx = tx - this.x, dz = tz - this.z, d = Math.hypot(dx, dz);
      if (d > cfg.range + extra || Math.abs(ty - this.y) > ME.vertical) return false;
      return d < ME.pointBlank + extra || (dx * fx + dz * fz) / d >= ME.cone;
    };
    let any = false, n = 0;
    const e = v.enemyHero;
    if (e && e.alive && reach(e.x, e.y, e.z, 0)) { c.send([M.HIT, TK.HERO, e.idx, src, 0]); any = true; }
    for (const t of v.troopers) {
      if (n >= ME.maxTargets) break;
      if (t.alive && t.team !== this.team && reach(t.x, t.y, t.z, ME.unitPad)) { c.send([M.HIT, TK.TROOPER, t.id, src, 0]); any = true; n++; }
    }
    const g = v.guardians[1 - this.team];
    if (g.hp > 0 && reach(g.x, g.y, g.z, CONFIG.guardian.radius)) { c.send([M.HIT, TK.GUARDIAN, g.team, src, 0]); any = true; }
    if (any) { c.hitFx(false); c.sfx('melee'); }
    return any;
  }

  tryAbility(i, inp) {
    const c = this.ctx, ab = this.def.abilities[i];
    if (!this.unlocked[i]) {
      if (i < 3 && this.points > 0) { this.unlocked[i] = true; this.points--; c.sfx('unlock'); c.note(ab.name + ' unlocked'); }
      else c.note(i === 3 ? 'Ultimate unlocks at ' + CONFIG.ultUnlock + ' total souls' : 'No ability point available yet');
      return;
    }
    if (this.cd[i] > 0 || this.charge || this.mantle || this.parryT > 0 || this.melee || this.leap || this.zip) return;
    const a = c.aim;
    let ox = this.x, oy = this.y, oz = this.z;
    if (ab.type === 'projectile' || ab.type === 'mark') { ox = a.ox; oy = a.oy; oz = a.oz; }
    if (ab.type === 'mobility') {
      if (ab.mode === 'blink') this.blink(ab);
      else if (ab.mode === 'dash') {
        const W = this.wish(inp, this.tmpW);
        this.startDash(W.x, W.z, ab.speed, ab.range / ab.speed);
        if (ab.reload) { this.ammo = this.stats.mag; this.reloadT = 0; }
      } else this.startLeap(ab, i);
    } else if (ab.type === 'beam') this.charge = { i, t: ab.charge };
    else if (ab.type === 'buff' && ab.fireRate) { this.rateBuff = ab.fireRate; this.rateBuffT = ab.dur; }
    // the cast must reach the host before any hit claims it produces
    c.send([M.CAST, i, r2(ox), r2(oy), r2(oz), r3(a.dx), r3(a.dy), r3(a.dz)]);
    c.effects.cast(this, i, ox, oy, oz, a.dx, a.dy, a.dz, true);
    this.cd[i] = ab.cd * (1 - this.stats.cdr);
  }

  blink(ab) {
    const c = this.ctx, w = c.world, a = c.aim, cy = this.y + 1.0;
    let dist = ab.range;
    if (w.raycast(this.x, cy, this.z, a.dx, a.dy, a.dz, ab.range + this.r)) dist = Math.max(0, w.hit.t - this.r - 0.15);
    for (let d = dist; d > 0.4; d -= MV.blinkStep) {
      const nx = this.x + a.dx * d, nz = this.z + a.dz * d;
      let ny = this.y + a.dy * d;
      const g = w.groundBelow(nx, nz, ny + 1.2);
      if (g > -Infinity && ny < g) ny = g;
      if (!w.overlap(nx, ny + 0.03, nz, this.r, this.h)) {
        this.x = nx; this.y = ny; this.z = nz; this.px = nx; this.py = ny; this.pz = nz;
        this.zip = null; this.mantle = null;
        break;
      }
    }
    c.particles.burst(this.x, this.y + 1, this.z, teamColor(this.team), 16, 4, 0.4, 0);
  }

  startLeap(ab, i) {
    const c = this.ctx, w = c.world, a = c.aim, max = ab.range + CONFIG.camera.distance;
    const t = w.raycast(a.ox, a.oy, a.oz, a.dx, a.dy, a.dz, max) ? Math.max(0, w.hit.t - 0.3) : max;
    let hx = a.ox + a.dx * t - this.x, hz = a.oz + a.dz * t - this.z;
    const ty0 = a.oy + a.dy * t, hd = Math.hypot(hx, hz);
    if (hd > ab.range) { hx *= ab.range / hd; hz *= ab.range / hd; }
    const g = w.groundBelow(this.x + hx, this.z + hz, Math.max(ty0, this.y) + 3);
    const ty = g > -Infinity ? g : this.y, T = ab.flight;
    this.vx = hx / T; this.vz = hz / T; this.vy = (ty - this.y + 0.5 * MV.gravity * T * T) / T;
    this.grounded = false; this.coyote = 0; this.dashT = 0; this.sliding = false;
    this.leap = { i, t: 0, max: T + MV.leapTimeout };
  }
  landLeap() {
    const i = this.leap.i;
    this.leap = null; this.vx *= 0.2; this.vz *= 0.2;
    this.ctx.effects.impact(this, i, this.x, this.y, this.z);
  }

  // state packet for the other player and the host
  packet(t) {
    const a = [M.HS, ++this.seq, r3(t), r2(this.x), r2(this.y), r2(this.z), r1(this.vx), r1(this.vy), r1(this.vz), r3(this.yaw), r3(this.pitch), this.anim, r1(this.stamina)];
    for (let i = 0; i < this.shots.length; i++) a.push(this.shots[i]);
    this.shots.length = 0;
    return a;
  }

  // interpolated render transform
  render(alpha, dt, hs, pos) {
    pos.x = lerp(this.px, this.x, alpha); pos.y = lerp(this.py, this.y, alpha); pos.z = lerp(this.pz, this.z, alpha);
    const g = this.model.group;
    g.position.set(pos.x, pos.y, pos.z); g.rotation.y = this.yaw;
    animateHero(this.model, { speed: this.grounded ? Math.hypot(this.vx, this.vz) : 0, anim: this.anim, pitch: this.pitch, dead: this.dead,
      stun: this.stunned, mark: hs.mark > 0, time: this.time }, dt);
  }
  dispose() { this.ctx.scene.remove(this.model.group); }
}

// ------------------------------------------------------------------ ability effects
let GEO = null;
function geos() {
  if (GEO) return GEO;
  const ring = new THREE.RingGeometry(0.88, 1, 44); ring.rotateX(-Math.PI / 2);
  const disc = new THREE.CircleGeometry(1, 36); disc.rotateX(-Math.PI / 2);
  const beam = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true); beam.rotateX(Math.PI / 2);
  GEO = { proj: new THREE.SphereGeometry(1, 8, 6), ring, disc, beam, wall: new THREE.BoxGeometry(1, 1, 1) };
  return GEO;
}

export class Effects {
  constructor(ctx) {
    this.c = ctx;
    this.proj = []; this.zones = []; this.barriers = []; this.rings = []; this.beams = []; this.auras = [];
    this.pools = {}; this.H = { t: 0, tk: 0, id: 0, head: 0 };
    this.v = new THREE.Vector3();
  }

  mesh(kind, color, opacity) {
    const pool = this.pools[kind] || (this.pools[kind] = []);
    let m = null;
    for (const p of pool) if (!p.visible) { m = p; break; }
    if (!m) {
      m = new THREE.Mesh(geos()[kind], new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
      this.c.scene.add(m); pool.push(m);
    }
    m.visible = true; m.material.color.setHex(color); m.material.opacity = opacity;
    m.rotation.set(0, 0, 0); m.scale.set(1, 1, 1);
    return m;
  }

  clear() {
    for (const k in this.pools) for (const m of this.pools[k]) m.visible = false;
    this.proj.length = this.zones.length = this.barriers.length = this.rings.length = this.beams.length = this.auras.length = 0;
  }

  // Run ability `i` of `who` (LocalHero or RemoteHero). local = this client owns the hit detection.
  cast(who, i, ox, oy, oz, dx, dy, dz, local) {
    const c = this.c, ab = CONFIG.heroes[who.heroId].abilities[i], team = who.team, col = teamColor(team), src = SRC.ABILITY + i;
    switch (ab.type) {
      case 'area':
        this.ring(ox, oy + 0.1, oz, ab.radius, col, 0.5);
        c.particles.burst(ox, oy + 0.3, oz, col, 26, 9, 0.5, 6);
        c.sfx('quake', ox, oy, oz);
        if (local) this.areaClaims(who, ox, oy, oz, ab.radius, src);
        break;
      case 'barrier': {
        const yaw = Math.atan2(-dx, -dz);
        const m = this.mesh('wall', col, 0.32);
        const b = { team, x: ox - Math.sin(yaw) * ab.offset, y: oy, z: oz - Math.cos(yaw) * ab.offset, yaw, w: ab.width, h: ab.height, thick: ab.thick, t: ab.dur, mesh: m };
        m.position.set(b.x, b.y + b.h / 2, b.z); m.rotation.y = yaw; m.scale.set(b.w, b.h, 0.12);
        this.barriers.push(b);
        c.sfx('barrier', ox, oy, oz);
        break;
      }
      case 'buff':
        this.auras.push({ who, t: ab.dur, col: ab.heal ? CONFIG.colors.heal : col, acc: 0 });
        c.sfx('buff', ox, oy, oz);
        break;
      case 'beam':
        this.auras.push({ who, t: ab.charge, col: 0xffffff, acc: 0 });
        c.sfx('charge', ox, oy, oz);
        break;
      case 'mobility':
        c.particles.burst(ox, oy + 1, oz, col, 14, 4, 0.4, 0);
        c.sfx(ab.mode === 'leap' ? 'leap' : 'blink', ox, oy, oz);
        break;
      case 'projectile':
      case 'mark': {
        const n = ab.count || 1;
        for (let k = 0; k < n; k++) {
          let ddx = dx, ddz = dz;
          if (n > 1) {
            const ang = (k / (n - 1) - 0.5) * ab.spread, s = Math.sin(ang), co = Math.cos(ang);
            ddx = dx * co - dz * s; ddz = dx * s + dz * co;
          }
          const size = ab.pierce ? 0.3 : ab.arc ? 0.3 : ab.type === 'mark' ? 0.35 : 0.14;
          const mesh = this.mesh('proj', ab.type === 'mark' ? 0xff3355 : col, 0.95);
          this.proj.push({ team, local, src, ai: i, heroId: who.heroId, x: ox, y: oy, z: oz, vx: ddx * ab.speed, vy: dy * ab.speed + (ab.arc ? ab.loft : 0), vz: ddz * ab.speed,
            g: ab.arc ? ab.gravity : 0, life: ab.arc ? 5 : ab.range / ab.speed, r: ab.radius, pierce: !!ab.pierce, zone: ab.zone || null,
            heroOnly: ab.type === 'mark', hits: new Set(), mesh, size, long: ab.arc ? 1 : ab.pierce ? 7 : 3.5, col });
        }
        c.sfx(ab.type === 'mark' ? 'mark' : 'cast', ox, oy, oz);
        break;
      }
    }
  }

  ring(x, y, z, radius, col, dur) {
    const m = this.mesh('ring', col, 0.9);
    m.position.set(x, y, z);
    this.rings.push({ mesh: m, t: 0, dur, radius });
  }

  zone(x, y, z, zc, team, local, src) {
    const col = teamColor(team), m = this.mesh('disc', col, 0.2);
    m.position.set(x, y + 0.07, z); m.scale.set(zc.radius, 1, zc.radius);
    this.zones.push({ x, y, z, r: zc.radius, t: zc.dur, tick: zc.tick, acc: zc.tick, team, local, src, mesh: m, col });
    this.ring(x, y + 0.1, z, zc.radius, col, 0.4);
    this.c.sfx('zone', x, y, z);
  }

  // Claims against every enemy hero/trooper inside a flat radius (local caster only).
  areaClaims(who, x, y, z, radius, src) {
    const c = this.c, v = c.view;
    let any = false;
    const e = v.enemyHero;
    if (e && e.alive && Math.hypot(e.x - x, e.z - z) <= radius + HC.radius && Math.abs(e.y - y) < AB.areaVertical) { c.send([M.HIT, TK.HERO, e.idx, src, 0]); any = true; }
    for (const t of v.troopers) {
      if (t.alive && t.team !== who.team && Math.hypot(t.x - x, t.z - z) <= radius + CONFIG.trooper.radius && Math.abs(t.y - y) < AB.areaVertical) { c.send([M.HIT, TK.TROOPER, t.id, src, 0]); any = true; }
    }
    if (any) c.hitFx(false);
  }

  // Leap landing (local): damage + stun claims, then tell the other client to draw it.
  impact(who, i, x, y, z) {
    const ab = CONFIG.heroes[who.heroId].abilities[i], rad = ab.impact.radius;
    this.impactFx(x, y, z, rad, who.team);
    this.areaClaims(who, x, y, z, rad, SRC.ABILITY + i);
    this.c.send([M.FX, FXT.IMPACT, r2(x), r2(y), r2(z), rad, who.team]);
  }
  impactFx(x, y, z, rad, team) {
    const col = teamColor(team);
    this.ring(x, y + 0.1, z, rad, col, 0.55);
    this.c.particles.burst(x, y + 0.4, z, col, 40, 11, 0.7, 8);
    this.c.sfx('boom', x, y, z);
  }

  // Charged beam release (local): pierces every enemy on the line, stops at world geometry.
  fireBeam(who, i, aim, mz) {
    const c = this.c, ab = CONFIG.heroes[who.heroId].abilities[i], w = c.world;
    let len = ab.range;
    if (w.raycast(aim.ox, aim.oy, aim.oz, aim.dx, aim.dy, aim.dz, ab.range)) len = w.hit.t;
    const ex = aim.ox + aim.dx * len, ey = aim.oy + aim.dy * len, ez = aim.oz + aim.dz * len;
    let any = false;
    c.view.segAll(aim.ox, aim.oy, aim.oz, ex, ey, ez, ab.width, 3, (tk, id) => { c.send([M.HIT, tk, id, SRC.ABILITY + i, 0]); any = true; });
    if (any) c.hitFx(false);
    this.beamFx(mz.x, mz.y, mz.z, ex, ey, ez, who.team);
    c.send([M.FX, FXT.BEAM, r2(mz.x), r2(mz.y), r2(mz.z), r2(ex), r2(ey), r2(ez), who.team]);
  }
  beamFx(ax, ay, az, bx, by, bz, team) {
    const m = this.mesh('beam', 0xfff2c0, 1), len = Math.hypot(bx - ax, by - ay, bz - az);
    m.position.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    m.lookAt(bx, by, bz);
    m.scale.set(0.45, 0.45, len);
    this.beams.push({ mesh: m, t: 0.4, w: 0.45 });
    this.c.particles.burst(bx, by, bz, teamColor(team), 30, 8, 0.6, 4);
    this.c.sfx('beam', ax, ay, az);
  }

  // Cosmetic events relayed from the other client.
  remoteFx(m) {
    if (m[1] === FXT.ZONE) {
      const hero = CONFIG.heroes[m[6]], ab = hero && hero.abilities[m[5]];
      if (ab && ab.zone) this.zone(m[2], m[3], m[4], ab.zone, m[7], false, 0);
      for (const p of this.proj) if (!p.local && p.zone) p.life = 0;
    } else if (m[1] === FXT.IMPACT) this.impactFx(m[2], m[3], m[4], m[5], m[6]);
    else if (m[1] === FXT.BEAM) this.beamFx(m[2], m[3], m[4], m[5], m[6], m[7], m[8]);
  }

  // Fraction along P->Q where an enemy barrier (relative to `team`) blocks, or -1.
  segBarrier(px, py, pz, qx, qy, qz, team) {
    let best = -1;
    for (const b of this.barriers) {
      if (b.team === team) continue;
      const s = Math.sin(b.yaw), c = Math.cos(b.yaw);
      const ax = px - b.x, az = pz - b.z, bx = qx - b.x, bz = qz - b.z;
      const t = segBoxLocal(ax * c - az * s, py - b.y, -ax * s - az * c, bx * c - bz * s, qy - b.y, -bx * s - bz * c,
        -b.w / 2, 0, -b.thick / 2, b.w / 2, b.h, b.thick / 2);
      if (t >= 0 && (best < 0 || t < best)) best = t;
    }
    return best;
  }

  step(dt) {
    const c = this.c, w = c.world, H = this.H;
    // projectiles
    for (let i = this.proj.length - 1; i >= 0; i--) {
      const p = this.proj[i];
      p.vy -= p.g * dt;
      const sx = p.x, sy = p.y, sz = p.z;
      let ex = sx + p.vx * dt, ey = sy + p.vy * dt, ez = sz + p.vz * dt;
      const len = Math.hypot(ex - sx, ey - sy, ez - sz) || 1e-6;
      let stop = 1, hitSomething = false;
      if (w.raycast(sx, sy, sz, (ex - sx) / len, (ey - sy) / len, (ez - sz) / len, len)) { stop = w.hit.t / len; hitSomething = true; }
      const tb = this.segBarrier(sx, sy, sz, ex, ey, ez, p.team);
      if (tb >= 0 && tb < stop) { stop = tb; hitSomething = true; }
      if (p.local) {
        const mask = p.heroOnly ? 1 : 3;
        if (p.pierce) {
          c.view.segAll(sx, sy, sz, ex, ey, ez, p.r, mask, (tk, id, t) => {
            const key = tk * 100000 + id;
            if (t > stop || p.hits.has(key)) return;
            p.hits.add(key);
            c.send([M.HIT, tk, id, p.src, 0]); c.hitFx(false);
          });
        } else if (c.view.segNearest(sx, sy, sz, ex, ey, ez, p.r, mask, H) && H.t <= stop) {
          stop = H.t; hitSomething = true;
          if (!p.zone) { c.send([M.HIT, H.tk, H.id, p.src, 0]); c.hitFx(false); }
        }
      }
      p.x = sx + (ex - sx) * stop; p.y = sy + (ey - sy) * stop; p.z = sz + (ez - sz) * stop;
      p.life -= dt;
      if (hitSomething || p.life <= 0) {
        if (p.zone && p.local) {
          const g = w.groundBelow(p.x, p.z, p.y + 0.6), gy = g > -Infinity ? g : p.y;
          this.zone(p.x, gy, p.z, p.zone, p.team, true, p.src);
          c.send([M.FX, FXT.ZONE, r2(p.x), r2(gy), r2(p.z), p.ai, p.heroId, p.team]);
        }
        c.particles.burst(p.x, p.y, p.z, p.col, 10, 4, 0.35, 3);
        p.mesh.visible = false;
        this.proj.splice(i, 1);
        continue;
      }
      p.mesh.position.set(p.x, p.y, p.z);
      p.mesh.lookAt(p.x + p.vx, p.y + p.vy, p.z + p.vz);
      p.mesh.scale.set(p.size, p.size, p.size * p.long);
    }
    // lingering zones
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i];
      z.t -= dt; z.acc += dt;
      z.mesh.material.opacity = 0.16 + 0.08 * Math.sin(z.t * 9);
      if (z.acc >= z.tick) {
        z.acc -= z.tick;
        c.particles.burst(z.x + (Math.random() - 0.5) * z.r, z.y + 0.2, z.z + (Math.random() - 0.5) * z.r, z.col, 4, 2, 0.6, -2);
        if (z.local) {
          const v = c.view, e = v.enemyHero;
          if (e && e.alive && Math.hypot(e.x - z.x, e.z - z.z) <= z.r && Math.abs(e.y - z.y) < AB.zoneVertical) c.send([M.HIT, TK.HERO, e.idx, z.src, 0]);
          for (const t of v.troopers) if (t.alive && t.team !== z.team && Math.hypot(t.x - z.x, t.z - z.z) <= z.r && Math.abs(t.y - z.y) < AB.zoneVertical) c.send([M.HIT, TK.TROOPER, t.id, z.src, 0]);
        }
      }
      if (z.t <= 0) { z.mesh.visible = false; this.zones.splice(i, 1); }
    }
    for (let i = this.barriers.length - 1; i >= 0; i--) {
      const b = this.barriers[i];
      b.t -= dt;
      b.mesh.material.opacity = Math.min(0.32, b.t * 0.8) + 0.04 * Math.sin(b.t * 30);
      if (b.t <= 0) { b.mesh.visible = false; this.barriers.splice(i, 1); }
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.t += dt;
      const k = Math.min(1, r.t / r.dur), s = 0.3 + (r.radius - 0.3) * (1 - (1 - k) * (1 - k));
      r.mesh.scale.set(s, 1, s); r.mesh.material.opacity = 0.9 * (1 - k);
      if (k >= 1) { r.mesh.visible = false; this.rings.splice(i, 1); }
    }
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.t -= dt;
      const k = Math.max(0, b.t / 0.4);
      b.mesh.scale.x = b.mesh.scale.y = b.w * k; b.mesh.material.opacity = k;
      if (b.t <= 0) { b.mesh.visible = false; this.beams.splice(i, 1); }
    }
    for (let i = this.auras.length - 1; i >= 0; i--) {
      const a = this.auras[i];
      a.t -= dt; a.acc += dt;
      if (a.acc >= 0.06) { a.acc = 0; c.particles.burst(a.who.x + (Math.random() - 0.5) * 0.8, a.who.y + Math.random() * 1.8, a.who.z + (Math.random() - 0.5) * 0.8, a.col, 1, 0.6, 0.5, -3); }
      if (a.t <= 0) this.auras.splice(i, 1);
    }
  }
}
