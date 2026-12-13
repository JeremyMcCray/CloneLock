// js/config.js — every tunable number in the game lives here.
// Units: metres, seconds, radians. Team 0 = amber (host, -Z side), team 1 = teal (guest, +Z side).

export const CONFIG = {
  protocol: 3,
  tickRate: 60,          // fixed simulation step (Hz)
  maxSteps: 12,          // max catch-up steps per pump

  // ---------------------------------------------------------------- networking
  net: {
    // PeerJS signalling server (defaults = PeerJS public cloud). Swap for your own server here.
    host: '0.peerjs.com', port: 443, path: '/', key: 'peerjs', secure: true, debug: 0,
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: '', username: '', credential: '' },   // <- TURN slot: fill in urls/username/credential to enable
    ],
    idPrefix: 'midduel-', codeLength: 5, codeAlphabet: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
    stateChannelId: 77,     // negotiated unreliable/unordered data channel for state packets
    heroHz: 30, snapHz: 20, interpDelay: 0.1,
    pingInterval: 0.5,
    stallTime: 1,           // guest shows "Host tabbed out" after this long without packets
    timeoutTime: 4,         // connection considered lost
    staleTime: 2,           // host lets a new peer replace a guest that has been silent this long
    reconnectWait: 30, retryInterval: 2.5,
    countdown: 5,
    parryGrace: 0.15, orbTieWindow: 0.06,
    claim: { rangeSlack: 10, rateSlack: 1.35, burst: 5, cooldownSlack: 0.85, abilityWindow: 9, meleeSlack: 4, meleeWindow: 0.3, meleeExtraHits: 2, orbEarly: 0.15 },
  },

  // ---------------------------------------------------------------- rendering
  gfx: {
    maxPixelRatio: 1.25, antialias: true, fov: 74, near: 0.1, far: 700,
    sky: 0x0a0e1a, fogDensity: 0.0105,
    hemiSky: 0x6f86c8, hemiGround: 0x2a2a38, hemiIntensity: 2.1,
    moonColor: 0x9fb4ff, moonIntensity: 0.9,
    lampColor: 0xffb46a, lampIntensity: 130, lampDistance: 26,
    baseLightIntensity: 110, baseLightDistance: 32,
    starCount: 350, particlePool: 480, bulletPool: 96, floaterPool: 30,
    tracerLength: 5, tracerConverge: 14,
  },
  colors: { amber: 0xffa53a, teal: 0x2fd6c4, amberCss: '#ffa53a', tealCss: '#2fd6c4', warn: 0xff4b3a, heal: 0x7dff8a },

  camera: { distance: 4.3, shoulder: 0.95, height: 1.55, crouchHeight: 1.0, lift: 0.32, sens: 0.0022,
            pitchLimit: 1.45, pad: 0.25, minDistance: 0.6, aimStart: 0.25, ease: 8, eyeEase: 0.25 },

  keys: {
    fwd: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
    jump: ['Space'], dash: ['ShiftLeft', 'ShiftRight'], crouch: ['ControlLeft', 'ControlRight', 'KeyC'],
    melee: ['KeyQ'], parry: ['KeyF'], reload: ['KeyR'],
    ab1: ['Digit1'], ab2: ['Digit2'], ab3: ['Digit3'], ab4: ['Digit4'],
    shop: ['KeyB'], board: ['Tab'], menu: ['Escape'],
  },

  // ---------------------------------------------------------------- map (mirrored across z = 0)
  map: {
    guardianZ: 70, streetHalf: 9, walkHalf: 13, outerHalf: 21,
    laneEnd: 64, rampStart: 58, rampHalf: 6, plazaY: 1.5, plazaEnd: 96,
    spawnY: 7, spawnEnd: 110, spawnHalf: 9, sideRampStart: 84, backWall: 112,
    bridge: { half: 3, y: 5, thick: 0.5, rail: 0.9, railThick: 0.25, stairStart: 3, stairEnd: 13, stairInner: 10, pillar: 0.5 },
    wallHeight: 60,
    lamps: [12, 28, 44, 58], lampHeight: 6, lampX: 9.6,
    // [zStart, zEnd, height] per side of the street; low roofs can be climbed
    buildings: {
      right: [[0, 16, 14], [16, 30, 3.4], [30, 46, 12], [46, 64, 4.2], [64, 112, 16]],
      left:  [[0, 16, 14], [16, 32, 11], [32, 48, 3.6], [48, 64, 13], [64, 112, 16]],
    },
    // [zStart, zEnd, height, depth] mantle-able facade ledges
    ledges: {
      right: [[19, 27, 2.0, 1.2], [33, 43, 2.4, 1.0]],
      left:  [[18, 30, 2.3, 1.0], [50, 62, 2.1, 1.2]],
    },
    cover: [{ type: 'car', x: 6.3, z: 20 }, { type: 'crates', x: -6.8, z: 31 }, { type: 'pillar', x: 6.0, z: 43 }],
    seed: 1337,
  },
  zipline: { startZ: 97, endZ: 75, startH: 3.3, endH: 3.5, speed: 22, grabRadius: 3.2, holdTime: 0.18, hang: 2.05, exitSpeed: 8,
              grabHeight: 1.7, endMargin: 2, regrab: 0.8, knockRegrab: 1 },

  // ---------------------------------------------------------------- physics and movement
  physics: { stepHeight: 0.45, snapDown: 0.4, support: 0.75, killY: -30 },
  move: {
    gravity: 26, terminal: 45, jumpVel: 8.6, doubleJumpVel: 8.8, coyote: 0.1, jumpBuffer: 0.14,
    groundAccel: 60, airAccel: 22, crouchMult: 0.5,
    dashSpeed: 21, dashTime: 0.26, dashGravity: 0.25, airDashLift: 1.5, dashExitSpeed: 11, dashEndWindow: 0.22,
    dashJumpWindow: 0.13, dashJumpSpeed: 17, dashJumpVel: 7.6,
    slideFriction: 0.9, slideGravity: 16, slideSteer: 6, slideMinSpeed: 3.5, slideSlopeMin: 0.12, slideStartSpeed: 10,
    wallJumpPush: 8.5, wallJumpUp: 8.8, wallJumpWindow: 0.18, wallJumpCarry: 0.4, doubleJumpCarry: 0.9,
    mantleHeight: 2.0, mantleTime: 0.32, mantleMaxUpVel: 7, mantleReach: [0.3, 0.06], mantleFacing: -0.3, mantleTolerance: 0.6,
    blinkStep: 0.5, leapTimeout: 1.2, airSpread: 1.6,
    chargeSlow: 0.45, parrySlow: 0.5, windSlow: 0.6,
  },
  stamina: { bars: 3, rechargeTime: 5, dashCost: 1, doubleJumpCost: 1, dashJumpCost: 1 },

  // ---------------------------------------------------------------- shared hero rules
  hero: {
    radius: 0.4, height: 1.8, crouchHeight: 1.15, bodyTop: 0.35, headRadius: 0.27, headDrop: 0.2,
    regen: 2, respawn: 10, headshot: 1.65, falloffMin: 0.5, chest: 1.1,
    muzzleRight: 0.35, muzzleUp: 1.45, muzzleFwd: 0.6,
  },
  melee: {
    holdTime: 0.2, cone: 0.45, vertical: 2.2, maxTargets: 3, pointBlank: 0.7, unitPad: 0.3,
    light: { damage: 60, range: 3.2, hitTime: 0.12, duration: 0.42 },
    heavy: { damage: 120, range: 3.4, windup: 0.6, lungeSpeed: 15, lungeTime: 0.28, recover: 0.35 },
  },
  parry: { window: 0.7, stun: 2.75, vulnerability: 0.25, whiffCooldown: 4, successRecover: 0.2 },
  spirit: { scale: 0.015 },                 // ability power multiplier per point of Spirit Power
  ability: { areaVertical: 3, zoneVertical: 2.5, zoneSlowLinger: 0.3 },
  unlocks: [0, 500, 1500], ultUnlock: 3000,  // total souls earned
  win: { kills: 2 },

  // ---------------------------------------------------------------- hero roster
  heroOrder: ['ferro', 'lumen', 'vesper'],
  heroes: {
    ferro: {
      name: 'Ferro', role: 'Bruiser', blurb: 'Slow, heavy and very hard to move off the lane.',
      hp: 850, speed: 6.5,
      look: { body: 0x6c6f7a, dark: 0x2b2d36, w: 1.3, gunLen: 0.8, gunThick: 0.2, head: 'helm' },
      gun: { name: 'Auto-cannon', damage: 34, rate: 3.5, mag: 14, reload: 2.8, falloff: [15, 40], speed: 230, range: 110, spread: 0.012, recoil: 0.012 },
      abilities: [
        { name: 'Quake', icon: '≋', type: 'area', cd: 12, radius: 6, damage: 80, slow: 0.35, slowDur: 2,
          desc: 'Ground slam: 80 damage in 6 m and a 35% slow for 2 s.' },
        { name: 'Bulwark', icon: '▮', type: 'barrier', cd: 22, width: 4, height: 3, dur: 3, offset: 1.6, thick: 0.3,
          desc: 'Frontal 4 m barrier that blocks enemy bullets for 3 s.' },
        { name: 'Mend', icon: '✚', type: 'buff', cd: 30, dur: 4, heal: 180,
          desc: 'Heal 180 over 4 s.' },
        { name: 'Anvil Drop', icon: '▼', type: 'mobility', mode: 'leap', cd: 100, range: 18, flight: 0.75,
          impact: { radius: 6, damage: 200, stun: 1 }, ult: true,
          desc: 'Leap up to 18 m: 200 damage in 6 m and a 1 s stun.' },
      ],
    },
    lumen: {
      name: 'Lumen', role: 'Marksman', blurb: 'Fragile long-range rifle with a devastating charged beam.',
      hp: 600, speed: 7,
      look: { body: 0xd9d4c4, dark: 0x3a3f58, w: 0.95, gunLen: 1.15, gunThick: 0.1, head: 'visor' },
      gun: { name: 'Semi-auto rifle', damage: 48, rate: 2.2, mag: 10, reload: 2.4, falloff: [30, 70], speed: 300, range: 140, spread: 0.003, recoil: 0.018 },
      abilities: [
        { name: 'Lance', icon: '➤', type: 'projectile', cd: 9, damage: 100, range: 40, speed: 110, radius: 0.5, pierce: true,
          desc: 'Piercing line skillshot: 100 damage out to 40 m.' },
        { name: 'Flare', icon: '✹', type: 'projectile', cd: 16, range: 60, speed: 20, loft: 5, gravity: 20, arc: true, radius: 0.3,
          zone: { radius: 5, dur: 4, dps: 30, slow: 0.3, tick: 0.5 },
          desc: 'Lobbed 5 m zone for 4 s: 30 damage/s and a 30% slow.' },
        { name: 'Slipstream', icon: '⇝', type: 'mobility', mode: 'blink', cd: 18, range: 10,
          desc: 'Blink 10 m toward your crosshair. Costs no stamina.' },
        { name: 'Daybreak', icon: '☀', type: 'beam', cd: 90, charge: 1.2, range: 60, width: 0.7, damage: 320, ult: true,
          desc: 'Charge 1.2 s, then fire a narrow 60 m beam for 320 damage.' },
      ],
    },
    vesper: {
      name: 'Vesper', role: 'Skirmisher', blurb: 'Fast close-range duelist who wins with movement.',
      hp: 650, speed: 7.5,
      look: { body: 0x4a3d66, dark: 0x1d1a2b, w: 1.0, gunLen: 0.5, gunThick: 0.12, head: 'hood' },
      gun: { name: 'SMG', damage: 13, rate: 11, mag: 32, reload: 2.0, falloff: [15, 40], speed: 220, range: 100, spread: 0.02, recoil: 0.006 },
      abilities: [
        { name: 'Fan of Knives', icon: '⟁', type: 'projectile', cd: 8, damage: 22, range: 12, speed: 55, radius: 0.3, count: 5, spread: 0.7,
          desc: 'Five blades in a cone, 22 damage each, 12 m.' },
        { name: 'Quickstep', icon: '»', type: 'mobility', mode: 'dash', cd: 12, range: 8, speed: 32, reload: true,
          desc: '8 m dash that instantly reloads. Costs no stamina.' },
        { name: 'Adrenaline', icon: '♥', type: 'buff', cd: 26, dur: 5, fireRate: 0.25, lifesteal: 0.2,
          desc: '+25% fire rate and 20% bullet lifesteal for 5 s.' },
        { name: 'Reckoning', icon: '✜', type: 'mark', cd: 95, range: 45, speed: 90, radius: 0.45, dur: 4, pct: 0.4, ult: true,
          desc: 'Skillshot mark for 4 s: when it ends they take 40% of the damage you dealt.' },
      ],
    },
  },

  // ---------------------------------------------------------------- troopers and souls
  waves: { first: 10, interval: 30, ranged: 3, medics: 1, spawnZ: 61, lanes: [-2.6, 0, 2.6], medicBack: 3 },
  trooper: {
    hp: 300, medicHp: 350, speed: 5.5, range: 25, dps: 30, rate: 3,
    heroMult: 0.6, heroHitChance: 0.75, guardianStandoff: 20, guardianAcquire: 32,
    radius: 0.55, height: 1.75, headRadius: 0.3, headDrop: 0.15, bodyTop: 0.3, eye: 1.4, think: 0.25, separation: 1.3,
    laneSteer: 2, stopShort: 4, tracerSpeed: 160,
    medic: { dps: 12, heal: 22, heroHeal: 12, radius: 12 },
    medPackHeal: 0.1, medPackRadius: 2.5,
  },
  souls: {
    start: 0, trooper: 100, perMinute: 2, bountyRange: 42,
    pickupRadius: 4, pickupLife: 18,
    orbRise: 2.2, orbRiseTime: 1.2, orbIntangible: 0.45, orbWindow: 1.0, orbGrace: 0.2, orbRadius: 0.7, orbStart: 1.4, dropHeight: 0.5,
    heroKill: 300, heroKillPct: 0.1, lifestealVsUnits: 0.35,
  },

  // ---------------------------------------------------------------- guardian
  guardian: {
    hp: 5500, dps: 116, range: 34, vulnRadius: 24, protectRadius: 15, aggroTime: 3,
    radius: 1.5, height: 6.5, eye: 5.3, closeRange: 8,
    resistStart: 0.5, resistEnd: -0.5, resistTime: 720, announceEvery: 15,
    slam: { trigger: 5, radius: 6, vertical: 4.5, windup: 1.0, damage: 240, cooldown: 3, parryStun: 2, parryLockout: 5 },
  },

  // ---------------------------------------------------------------- shop
  shop: { tiers: [800, 1600, 3200], slots: 9, sellRate: 0.5, maxCdr: 0.4 },
  // stats: weapon (+dmg %), fireRate (%), ammo (%), lifesteal (%), maxHp, regen, stamina (bars), spirit, cdr (%)
  items: [
    { id: 'w1', cat: 'Weapon', tier: 1, name: 'Hollow Rounds',   stats: { weapon: 0.12, ammo: 0.2 },           desc: '+12% weapon damage, +20% ammo' },
    { id: 'w2', cat: 'Weapon', tier: 1, name: 'Hair Trigger',    stats: { fireRate: 0.1 },                     desc: '+10% fire rate' },
    { id: 'w3', cat: 'Weapon', tier: 2, name: 'Leech Rifling',   stats: { lifesteal: 0.12, weapon: 0.08 },     desc: '12% bullet lifesteal, +8% weapon damage' },
    { id: 'w4', cat: 'Weapon', tier: 3, name: 'Overclock Barrel', stats: { weapon: 0.25, fireRate: 0.15, ammo: 0.3 }, desc: '+25% weapon damage, +15% fire rate, +30% ammo' },
    { id: 'v1', cat: 'Vitality', tier: 1, name: 'Iron Lung',     stats: { maxHp: 125 },                        desc: '+125 max health' },
    { id: 'v2', cat: 'Vitality', tier: 1, name: 'Field Dressing', stats: { regen: 3, maxHp: 50 },              desc: '+3 health regen, +50 max health' },
    { id: 'v3', cat: 'Vitality', tier: 2, name: 'Second Wind',   stats: { stamina: 1, maxHp: 100 },            desc: '+1 stamina bar, +100 max health' },
    { id: 'v4', cat: 'Vitality', tier: 3, name: 'Colossus Plating', stats: { maxHp: 400, regen: 4 },           desc: '+400 max health, +4 health regen' },
    { id: 's1', cat: 'Spirit', tier: 1, name: 'Ember Charm',     stats: { spirit: 8 },                         desc: '+8 Spirit Power' },
    { id: 's2', cat: 'Spirit', tier: 1, name: 'Quick Sigil',     stats: { cdr: 0.08, spirit: 4 },              desc: '8% cooldown reduction, +4 Spirit Power' },
    { id: 's3', cat: 'Spirit', tier: 2, name: 'Echo Coil',       stats: { spirit: 16, cdr: 0.1 },              desc: '+16 Spirit Power, 10% cooldown reduction' },
    { id: 's4', cat: 'Spirit', tier: 3, name: 'Stormheart',      stats: { spirit: 35, cdr: 0.15 },             desc: '+35 Spirit Power, 15% cooldown reduction' },
  ],

  // ---------------------------------------------------------------- hud / audio
  hud: { announceTime: 2.6, floaterTime: 0.9, hitMarkerTime: 0.16, lowHealth: 0.35, barWidth: 1.5, heroBarWidth: 1.8, envDamageInterval: 0.25, menuDebounce: 0.3 },
  audio: { master: 0.32, falloff: 60 },
  solo: { enemyHero: 'ferro', dummyZ: 66, dummyX: 2.5 },
};

// Derived helpers shared by several modules.
export const DT = 1 / CONFIG.tickRate;
export const teamSign = team => (team ? 1 : -1);
export const teamColor = team => (team ? CONFIG.colors.teal : CONFIG.colors.amber);
export const teamCss = team => (team ? CONFIG.colors.tealCss : CONFIG.colors.amberCss);

// Height of the trooper lane (street, ramp, plaza) at a given z.
export function laneY(z) {
  const m = CONFIG.map, a = Math.abs(z);
  if (a <= m.rampStart) return 0;
  if (a >= m.laneEnd) return m.plazaY;
  return (m.plazaY * (a - m.rampStart)) / (m.laneEnd - m.rampStart);
}
