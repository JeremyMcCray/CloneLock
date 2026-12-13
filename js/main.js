// js/main.js — bootstrap, match flow (lobby -> hero select -> countdown -> match -> end), fixed 60 Hz
// step driven by an inline Web Worker timer, interpolated rendering, camera, and the glue between
// the local hero, the host simulation and the network.
import * as THREE from 'three';
import { CONFIG, DT, teamSign, teamCss, teamColor } from './config.js';
import { World, clamp, lerp } from './physics.js';
import { Input } from './input.js';
import { Net, M, TK, SRC, PHASE, cleanCode } from './net.js';
import { buildMap, HostSim, WorldView, Bullets, Particles, Bar } from './entities.js';
import { LocalHero, RemoteHero, Effects } from './heroes.js';
import { ShopUI } from './shop.js';
import { HUD, Screens, Sfx } from './hud.js';

const N = CONFIG.net, CAM = CONFIG.camera, MAP = CONFIG.map;
const SOLO = new URLSearchParams(location.search).get('solo') === '1';
const nowS = () => performance.now() / 1000;

// ------------------------------------------------------------------ renderer and world
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: CONFIG.gfx.antialias, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, CONFIG.gfx.maxPixelRatio));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(CONFIG.gfx.fov, 1, CONFIG.gfx.near, CONFIG.gfx.far);
camera.rotation.order = 'YXZ';
const world = new World();
const map = buildMap(scene, world);
const particles = new Particles(scene, map.glow);
const sfx = new Sfx(), hud = new HUD(), input = new Input(canvas);
const aim = { ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: -1 };
const v3 = new THREE.Vector3(), mouse = { x: 0, y: 0 }, tmpA = { x: 0, y: 0, z: 0 }, renderPos = { x: 0, y: 0, z: 0 }, rig = { x: 0, y: 0, z: 0, dist: 0 };

const G = {
  phase: PHASE.LOBBY, isHost: false, solo: false, me: 0, linked: false,
  picks: [CONFIG.heroOrder[0], CONFIG.heroOrder[0]], ready: [false, false], rematch: [false, false], items: [[], []],
  hero: null, foe: null, sim: null, inArena: false,
  frozen: false, lost: false, lostT: 0, retryT: 0, helloT: 0,
  countEnd: 0, lastCount: -1, lastEnd: null,
  shop: false, menu: false, menuT: 0, expectUnlock: false,
  hsAcc: 0, snapAcc: 0, camDist: CAM.distance, eye: CAM.height, kills: [0, 0],
};

// Positional volume for world sounds.
function playAt(name, x, y, z) {
  if (x === undefined || !G.hero) { sfx.play(name, 1); return; }
  const d = Math.hypot(x - G.hero.x, y - G.hero.y, z - G.hero.z);
  sfx.play(name, Math.pow(clamp(1 - d / CONFIG.audio.falloff, 0, 1), 1.5));
}
function heroPos(idx, out) {
  const h = idx === G.me ? G.hero : G.foe;
  if (h) { out.x = h.x; out.y = h.y; out.z = h.z; } else { out.x = 0; out.y = 0; out.z = 0; }
  return out;
}

const fxCtx = {
  scene, world, map, particles, aim, view: null, bullets: null, effects: null,
  send: m => toHost(m),
  sfx: playAt,
  hitFx: head => { hud.hitMarker(head); sfx.play(head ? 'head' : 'hit'); },
  note: t => hud.note(t),
};
const view = new WorldView(scene, map, { particles, bullets: null, sfx: playAt, heroPos });
const effects = new Effects(fxCtx);
const bullets = new Bullets(scene, { world, effects, view, particles, onHit: onBulletHit });
fxCtx.view = view; fxCtx.bullets = bullets; fxCtx.effects = effects; view.ctx.bullets = bullets;
const foeBar = new Bar(scene, CONFIG.hud.heroBarWidth, 0xff5a4a, 0.16);
foeBar.show(false);

// ------------------------------------------------------------------ authority plumbing
// Client -> host. The host's own hero uses the same path as the guest's, minus the network hop.
function toHost(m) {
  if (G.isHost) hostHandle(G.me, m); else net.sendEvent(m);
}
function hostHandle(pi, m) {
  if (m[0] === M.FX) { if (pi === G.me) net.sendEvent(m); else effects.remoteFx(m); return; }
  if (G.phase !== PHASE.MATCH || G.frozen || !G.sim) return;
  G.sim.onMessage(pi, m);
}
// Host -> both players (reliable events).
function emit(m) {
  handleEvent(m);
  if (net.open) net.sendEvent(m);
}

function onBulletHit(tk, id, head) {
  toHost([M.HIT, tk, id, SRC.GUN, head]);
  if (tk !== TK.ORB) { hud.hitMarker(head); sfx.play(head ? 'head' : 'hit'); }
}
function remoteShot(hero, dx, dy, dz) {
  const gun = CONFIG.heroes[hero.heroId].gun, mz = hero.muzzle(tmpA);
  bullets.fire(false, hero.team, mz.x, mz.y, mz.z, dx, dy, dz, gun.speed, gun.range);
  playAt('shot_' + hero.heroId, mz.x, mz.y, mz.z);
}

// ------------------------------------------------------------------ events from the host simulation
function handleEvent(m) {
  if (!G.inArena) return;
  switch (m[0]) {
    case M.DMG: {
      const tk = m[1], id = m[2], fl = m[4], by = m[5];
      if (by === G.me) {
        if (fl & 2) hud.floater(m[6], m[7], m[8], 'IMMUNE', 'immune');
        else hud.floater(m[6], m[7], m[8], String(m[3]), fl & 1 ? 'crit' : 'dmg');
      }
      if (tk === TK.HERO && id === G.me) { hud.hurtFlash(); sfx.play('hurt'); if (by >= 0 && G.hero) G.hero.knockOff(); }
      break;
    }
    case M.KILL: {
      G.kills[0] = m[4]; G.kills[1] = m[5];
      if (m[1] === G.me) { if (G.hero) G.hero.die(); sfx.play('death'); closeShop(false); hud.announce(m[6] ? 'First blood' : 'You were killed', '#ff6a5a'); }
      else { sfx.play('kill'); hud.announce(m[6] ? 'First blood' : 'Enemy eliminated', teamCss(G.me)); }
      break;
    }
    case M.RESPAWN:
      if (m[1] === G.me) { G.hero.respawn(); sfx.play('respawn'); openShop(true); }
      else if (G.solo) placeDummy();
      break;
    case M.SOULS:
      if (m[1] === G.me) { hud.floater(m[4], m[5], m[6], '+' + m[2], 'soul'); sfx.play('soul'); }
      break;
    case M.ORB: {
      const res = m[2], by = m[3];
      particles.burst(m[5], m[6], m[7], res === 2 ? CONFIG.colors.warn : teamColor(m[8]), 16, 4, 0.5, 0);
      if (by === G.me && res) { G.hero.refundBullet(); sfx.play(res === 1 ? 'orb' : 'deny'); hud.note(res === 1 ? 'Orb confirmed' : 'Orb denied — souls stolen'); }
      else if (m[8] === G.me && res === 2) { sfx.play('deny', 0.6); hud.note('Your orb was denied'); }
      break;
    }
    case M.INV:
      G.items[m[1]] = m.slice(2);
      if (m[1] === G.me) { G.hero.setItems(G.items[G.me]); sfx.play('buy'); shop.flash('Done.'); }
      break;
    case M.PARRIED: {
      const who = m[2] === G.me ? G.hero : G.foe;
      if (who) particles.burst(who.x, who.y + 1.2, who.z, 0xffffff, 26, 7, 0.4, 0);
      if (m[2] === G.me) { G.hero.parrySuccess(); sfx.play('parried'); hud.announce(m[1] < 0 ? 'Guardian parried' : 'Parry!', '#ffffff'); }
      else if (m[1] === G.me) { sfx.play('parried'); hud.announce('Parried — you are stunned', '#ff6a5a'); }
      else playAt('parried', who.x, who.y, who.z);
      break;
    }
    case M.ANN:
      if (m[1] === 1 && m[2] === G.me) { hud.announce('Your Guardian is under attack', '#ff6a5a'); sfx.play('announce'); }
      break;
    case M.CASTFX:
      if (m[1] !== G.me && G.foe) effects.cast(G.foe, m[2], m[3], m[4], m[5], m[6], m[7], m[8], false);
      break;
    case M.FX: effects.remoteFx(m); break;
    case M.PICKUP:
      if (m[3] === G.me) { sfx.play('pickup'); if (m[2]) hud.note('Med pack: +10% of missing health'); }
      break;
    case M.DENIED:
      if (m[1] === G.me) { hud.note(m[2]); shop.flash(m[2]); sfx.play('nope'); }
      break;
    case M.END: onEnd(m); break;
  }
}

function onEnd(m) {
  G.phase = PHASE.END; G.lastEnd = m; G.rematch = [false, false];
  closeShop(false); G.menu = false; screens.showMenu(false);
  input.enabled = false; releasePointer();
  hud.board(false);
  const stat = i => ({ kills: m[4 + i * 4], total: m[5 + i * 4], secured: m[6 + i * 4], denied: m[7 + i * 4] });
  const win = m[1] === G.me;
  screens.showEnd({ win, reason: m[2], time: m[3], me: stat(G.me), foe: stat(1 - G.me) });
  sfx.play(win ? 'win' : 'lose');
}

// ------------------------------------------------------------------ arena lifecycle
function disposeModel(h) {
  if (!h) return;
  h.model.group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  h.dispose();
}
function placeDummy() {
  const z = CONFIG.solo.dummyZ;
  G.foe.place(CONFIG.solo.dummyX, MAP.plazaY, z, 0);
  if (G.sim) G.sim.setPlayerState(1, CONFIG.solo.dummyX, MAP.plazaY, z, 0);
}
function enterArena() {
  disposeModel(G.hero); disposeModel(G.foe);
  G.items = [[], []]; G.kills = [0, 0]; G.lastEnd = null;
  view.reset(G.me, G.picks); effects.clear(); bullets.clear(); hud.clearFloaters();
  G.hero = new LocalHero(G.picks[G.me], G.me, G.me, fxCtx);
  G.foe = new RemoteHero(G.picks[1 - G.me], 1 - G.me, 1 - G.me, scene);
  G.foe.place(0, MAP.spawnY, teamSign(1 - G.me) * (MAP.plazaEnd + 7), G.me ? Math.PI : 0);
  view.enemyHero = G.foe;
  if (G.isHost) {
    if (!G.sim) { G.sim = new HostSim(world, emit); G.sim.barrierTest = (ax, ay, az, bx, by, bz, team) => effects.segBarrier(ax, ay, az, bx, by, bz, team) >= 0; }
    G.sim.reset(G.picks);
    if (G.solo) placeDummy();
    view.push(G.sim.snapshot(), nowS());
  }
  hud.setHero(G.picks[G.me], G.me); hud.show(true);
  G.inArena = true; G.hsAcc = 0; G.snapAcc = 0; G.shop = false; G.menu = false; G.camDist = CAM.distance;
  shop.close(); screens.hideAll(); input.capture = true;
}
function leaveArena() {
  disposeModel(G.hero); disposeModel(G.foe);
  G.hero = null; G.foe = null; view.enemyHero = null; G.inArena = false;
  view.reset(G.me, G.picks); effects.clear(); bullets.clear(); hud.clearFloaters();
  hud.show(false); hud.board(false); foeBar.show(false);
  G.shop = false; G.menu = false; shop.close(); screens.showMenu(false);
  input.capture = false; input.enabled = false; releasePointer();
}

// ------------------------------------------------------------------ flow: select -> countdown -> match
function selectState() { return { picks: G.picks, ready: G.ready, me: G.me, solo: G.solo }; }
function enterSelect() {
  if (G.inArena) leaveArena();
  G.phase = PHASE.SELECT;
  screens.showSelect(selectState());
}
function lobbyMsg() { return [M.LOBBY, G.picks[0], G.picks[1], G.ready[0] ? 1 : 0, G.ready[1] ? 1 : 0]; }
function applyLobby(m) {
  G.picks = [m[1], m[2]]; G.ready = [!!m[3], !!m[4]];
  if (G.phase !== PHASE.SELECT) enterSelect(); else screens.showSelect(selectState());
}
function hostLobby() {
  const m = lobbyMsg();
  net.sendEvent(m); applyLobby(m);
  if (G.ready[0] && G.ready[1]) hostCountdown();
}
function hostCountdown() {
  const m = [M.COUNTDOWN, N.countdown, G.picks[0], G.picks[1]];
  net.sendEvent(m); applyCountdown(m);
}
function applyCountdown(m) {
  G.picks = [m[2], m[3]];
  enterArena();
  G.phase = PHASE.COUNTDOWN;
  G.countEnd = nowS() + m[1] - (G.isHost ? 0 : net.rtt / 2000);
  G.lastCount = -1;
}
function hostStart() {
  net.sendEvent([M.START]); applyStart();
}
function applyStart() {
  if (G.phase === PHASE.MATCH) return;
  G.phase = PHASE.MATCH;
  screens.hideCountdown();
  sfx.play('go'); hud.announce('Fight', teamCss(G.me));
}

// Host: (re)send the full session state to a guest that just connected or reconnected.
function hostSync() {
  G.linked = true; G.lost = false; G.frozen = false;
  if (G.phase === PHASE.LOBBY) { G.ready = [false, false]; G.phase = PHASE.SELECT; screens.showSelect(selectState()); }
  net.sendEvent([M.SYNC, G.phase, G.picks[0], G.picks[1], G.ready[0] ? 1 : 0, G.ready[1] ? 1 : 0,
    G.phase === PHASE.COUNTDOWN ? Math.max(0, G.countEnd - nowS()) : 0, G.items[0].join(','), G.items[1].join(',')]);
  if (G.phase === PHASE.END && G.lastEnd) net.sendEvent(G.lastEnd);
}
// Guest: adopt whatever the host says the session looks like.
function applySync(m) {
  G.linked = true; G.isHost = false; G.me = 1; G.lost = false; G.frozen = false;
  const ph = m[1], picks = [m[2], m[3]];
  const same = G.inArena && G.hero && G.hero.heroId === picks[1] && G.foe.heroId === picks[0];
  G.picks = picks; G.ready = [!!m[4], !!m[5]];
  if (ph === PHASE.SELECT) { enterSelect(); return; }
  if (!same) enterArena();
  if (ph === PHASE.COUNTDOWN) { G.phase = PHASE.COUNTDOWN; G.countEnd = nowS() + m[6]; G.lastCount = -1; return; }
  G.items = [m[7] ? m[7].split(',') : [], m[8] ? m[8].split(',') : []];
  G.hero.setItems(G.items[1]);
  if (ph === PHASE.MATCH) { G.phase = PHASE.MATCH; screens.hideAll(); }
}

function toLobby(msg) {
  net.destroy();
  if (G.inArena) leaveArena();
  G.phase = PHASE.LOBBY; G.linked = false; G.lost = false; G.frozen = false; G.isHost = false; G.solo = false; G.ready = [false, false];
  hud.overlay(null);
  if (SOLO) startSolo(); else screens.showLobby(msg || '');
}
function startSolo() {
  G.solo = true; G.isHost = true; G.me = 0; G.linked = false;
  G.picks = [G.picks[0], CONFIG.solo.enemyHero]; G.ready = [false, true];
  enterSelect();
}

// ------------------------------------------------------------------ network
const net = new Net({
  onHosting(code) { screens.lobbyHosting(code, location.href.split('#')[0].split('?')[0] + '#' + code); },
  onOpen() { if (!net.isHost) net.sendEvent([M.HELLO, CONFIG.protocol]); },
  onClose() { /* the monitor notices and starts the reconnect window */ },
  onMessage(m) { onNet(m); },
  onUnavailable() { if (!G.linked) { net.destroy(); screens.showLobby('No match found with that code.'); } },
  onFull() { G.linked = false; toLobby('Match full'); },
  onError(type) {
    if (G.linked || G.phase !== PHASE.LOBBY) return;
    if (type === 'browser-incompatible') { net.destroy(); screens.showLobby('This browser does not support WebRTC data channels.'); return; }
    // PeerJS reports the error first and only then decides whether the peer survives (it reconnects on its own if it can).
    setTimeout(() => {
      if (G.linked || G.phase !== PHASE.LOBBY || !net.peer) return;
      if (net.peer.destroyed) { net.destroy(); screens.showLobby('Could not reach the signalling server. Check your connection and try again.'); }
    }, 100);
  },
});

function onNet(m) {
  if (!Array.isArray(m)) return;
  const t = m[0];
  if (t === M.HS) {
    if (G.inArena && G.foe && G.foe.push(m, nowS(), remoteShot) && G.isHost && G.sim) G.sim.setPlayerState(1, m[3], m[4], m[5], m[11]);
    return;
  }
  if (t === M.BYE) { if (G.linked) toLobby('Your opponent left the match.'); return; }
  if (G.isHost) {
    switch (t) {
      case M.HELLO: hostSync(); break;
      case M.PICK: if (G.phase === PHASE.SELECT && !G.ready[1] && CONFIG.heroes[m[1]]) { G.picks[1] = m[1]; hostLobby(); } break;
      case M.READY: if (G.phase === PHASE.SELECT) { G.ready[1] = !!m[1]; hostLobby(); } break;
      case M.REMATCH: if (G.phase === PHASE.END) { G.rematch[1] = true; hostRematch(); } break;
      default: hostHandle(1, m);
    }
    return;
  }
  switch (t) {
    case M.SNAP: if (G.inArena) view.push(m, nowS()); break;
    case M.SYNC: applySync(m); break;
    case M.LOBBY: applyLobby(m); break;
    case M.COUNTDOWN: applyCountdown(m); break;
    case M.START: applyStart(); break;
    case M.REMATCH: screens.setRematch(!!m[2], !!m[1]); break;
    default: handleEvent(m);
  }
}

function hostRematch() {
  if (G.rematch[0] && (G.rematch[1] || G.solo)) {
    G.rematch = [false, false]; G.ready = [false, G.solo];
    G.phase = PHASE.SELECT;       // applyLobby() will tear the arena down on both sides
    if (G.inArena) leaveArena();
    const m = lobbyMsg();
    net.sendEvent(m); screens.showSelect(selectState());
    return;
  }
  net.sendEvent([M.REMATCH, G.rematch[0] ? 1 : 0, G.rematch[1] ? 1 : 0]);
  screens.setRematch(G.rematch[0], G.rematch[1]);
}

// Watches the link: "Host tabbed out", the 30 s reconnect window, automatic retries, timeout to lobby.
function monitor(dt) {
  net.tick(dt);
  if (G.solo || !G.linked) return;
  const since = net.sinceRecv();
  if (G.helloT > 0) G.helloT -= dt;
  if (!G.lost) {
    if (!net.open || since > N.timeoutTime) {
      G.lost = true; G.lostT = 0; G.retryT = net.open ? N.retryInterval : 0.5; G.frozen = true;
      closeShop(false); G.menu = false; screens.showMenu(false);
    }
    return;
  }
  G.lostT += dt;
  if (net.open && since < 0.6) {
    // data is flowing again on the link: resynchronise instead of redialling
    if (G.isHost) hostSync();
    else if (G.helloT <= 0) { G.helloT = 1; net.sendEvent([M.HELLO, CONFIG.protocol]); }
  } else if (!G.isHost) {
    G.retryT -= dt;
    if (G.retryT <= 0) { G.retryT = N.retryInterval; net.retry(true); }
  }
  if (G.lostT >= N.reconnectWait) toLobby('Opponent disconnected.');
}

// ------------------------------------------------------------------ UI: screens, shop, menu, pointer lock
const screens = new Screens({
  create() {
    sfx.unlock(); sfx.play('click');
    if (typeof Peer === 'undefined') { screens.showLobby('PeerJS failed to load. Check your connection and reload.'); return; }
    G.isHost = true; G.me = 0; G.solo = false;
    screens.lobbyStatus('Creating match…', true);
    net.host();
  },
  join(raw) {
    sfx.unlock(); sfx.play('click');
    const code = cleanCode(raw);
    if (!code) { screens.showLobby('Enter the 5-letter room code.'); return; }
    if (typeof Peer === 'undefined') { screens.showLobby('PeerJS failed to load. Check your connection and reload.'); return; }
    G.isHost = false; G.me = 1; G.solo = false;
    screens.lobbyStatus('Joining ' + code + '…', true, code);
    net.join(code);
  },
  cancel() { net.destroy(); G.linked = false; G.isHost = false; screens.showLobby(''); },
  pick(id) {
    sfx.unlock(); sfx.play('click');
    if (G.phase !== PHASE.SELECT || G.ready[G.me]) return;
    if (G.isHost) { G.picks[0] = id; hostLobby(); } else net.sendEvent([M.PICK, id]);
  },
  ready() {
    sfx.unlock(); sfx.play('click');
    if (G.phase !== PHASE.SELECT) return;
    if (G.isHost) { G.ready[0] = !G.ready[0]; hostLobby(); } else net.sendEvent([M.READY, G.ready[1] ? 0 : 1]);
  },
  rematch() {
    sfx.play('click');
    if (G.phase !== PHASE.END) return;
    if (G.isHost) { G.rematch[0] = true; hostRematch(); } else { net.sendEvent([M.REMATCH]); screens.setRematch(true, false); }
  },
  leave() {
    sfx.play('click');
    if (G.solo) { toLobby(''); return; }
    net.sendEvent([M.BYE]);
    setTimeout(() => toLobby(''), 150);
  },
  resume() { closeMenu(); },
});

const shop = new ShopUI(document.getElementById('shop'), {
  buy: id => toHost([M.BUY, id]),
  sell: id => toHost([M.SELL, id]),
  close: () => closeShop(true),
});

function releasePointer() { if (input.locked) { G.expectUnlock = true; input.unlock(); } }
function openShop(auto) {
  if (G.shop || !G.hero || G.phase !== PHASE.MATCH || G.lost) return;
  if (!G.hero.dead && !G.hero.onPlatform()) { if (!auto) hud.note('The shop only works on your spawn platform'); return; }
  G.shop = true; G.menu = false; screens.showMenu(false);
  shop.open();
  releasePointer();
}
function closeShop(relock) {
  if (!G.shop) return;
  G.shop = false; shop.close();
  if (relock && G.phase === PHASE.MATCH) input.lock();
}
function openMenu() { G.menu = true; G.menuT = nowS(); screens.showMenu(true); }
function closeMenu() { G.menu = false; screens.showMenu(false); if (G.phase === PHASE.MATCH || G.phase === PHASE.COUNTDOWN) input.lock(); }

input.onLock = locked => {
  if (!locked && !G.expectUnlock && G.inArena && G.phase === PHASE.MATCH && !G.shop && !G.lost) openMenu();
  G.expectUnlock = false;
};
input.onAction = (a, down) => {
  sfx.unlock();
  if (!G.inArena) return;
  if (a === 'board') { hud.board(down && G.phase === PHASE.MATCH, down ? boardRows() : null); return; }
  if (!down) return;
  if (a === 'shop' && G.phase === PHASE.MATCH) { if (G.shop) closeShop(true); else openShop(false); }
  else if (a === 'menu') {
    if (G.shop) closeShop(true);
    else if (G.menu) { if (nowS() - G.menuT > CONFIG.hud.menuDebounce) closeMenu(); }
    else if (G.phase === PHASE.MATCH && !input.locked) openMenu();
  }
};
canvas.addEventListener('click', () => {
  sfx.unlock();
  if (G.inArena && (G.phase === PHASE.MATCH || G.phase === PHASE.COUNTDOWN) && !G.shop && !G.menu && !G.lost) input.lock();
});
addEventListener('beforeunload', e => { if (G.phase === PHASE.MATCH && !G.solo && G.linked) { e.preventDefault(); e.returnValue = ''; } });

function boardRows() {
  return [G.me, 1 - G.me].map(i => {
    const s = view.hero(i);
    return { me: i === G.me, team: i, hero: CONFIG.heroes[G.picks[i]].name, kills: s.kills, souls: s.souls, total: s.total, secured: s.secured, denied: s.denied, items: G.items[i].length };
  });
}

function overlayText() {
  if (G.lost) return `Opponent disconnected, waiting ${Math.max(0, Math.ceil(N.reconnectWait - G.lostT))} s`;
  if (!G.inArena) return null;
  if (!G.solo && !G.isHost && (G.phase === PHASE.MATCH || G.phase === PHASE.COUNTDOWN) && net.sinceRecv() > N.stallTime) return 'Host tabbed out';
  if (G.phase === PHASE.MATCH && !input.locked && !G.shop && !G.menu) return 'Click to play';
  return null;
}

// ------------------------------------------------------------------ camera rig and aim
// Third-person over-the-shoulder boom with collision. Also yields the aim ray used by the simulation.
function computeRig(x, y, z, out) {
  const h = G.hero, sy = Math.sin(h.yaw), cy = Math.cos(h.yaw), cp = Math.cos(h.pitch), sp = Math.sin(h.pitch);
  const fx = -sy * cp, fy = sp, fz = -cy * cp, rx = cy, rz = -sy;
  const py = y + G.eye;
  let sh = CAM.shoulder;
  if (world.raycast(x, py, z, rx, 0, rz, sh + CAM.pad)) sh = Math.max(0, world.hit.t - CAM.pad);
  const tx = x + rx * sh, ty = py + CAM.lift, tz = z + rz * sh;
  let dist = CAM.distance;
  if (world.raycast(tx, ty, tz, -fx, -fy, -fz, dist + CAM.pad)) dist = Math.max(CAM.minDistance, world.hit.t - CAM.pad);
  out.x = tx; out.y = ty; out.z = tz; out.dist = dist; out.fx = fx; out.fy = fy; out.fz = fz;
  return out;
}
function computeAim() {
  const h = G.hero, r = computeRig(h.x, h.y, h.z, rig);
  // start just in front of the shoulder so shots never hit things between camera and hero
  aim.dx = r.fx; aim.dy = r.fy; aim.dz = r.fz;
  aim.ox = r.x + r.fx * CAM.aimStart; aim.oy = r.y + r.fy * CAM.aimStart; aim.oz = r.z + r.fz * CAM.aimStart;
}

// ------------------------------------------------------------------ fixed step (60 Hz)
function step() {
  const t = nowS();
  monitor(DT);
  if (G.phase === PHASE.COUNTDOWN) {
    const left = Math.max(0, Math.ceil(G.countEnd - t));
    if (left !== G.lastCount) { G.lastCount = left; screens.showCountdown(left); sfx.play('count'); }
    if (G.isHost && t >= G.countEnd) hostStart();
  }
  if (G.inArena && G.hero) {
    const live = (G.phase === PHASE.MATCH || G.phase === PHASE.COUNTDOWN) && !G.frozen;
    const active = live && G.phase === PHASE.MATCH;
    input.enabled = active && input.locked && !G.shop && !G.menu;
    if (live) {
      G.eye += ((G.hero.crouching ? CAM.crouchHeight : CAM.height) - G.eye) * CAM.eyeEase;
      computeAim();
      G.hero.step(DT, input, view.hero(G.me));
      effects.step(DT);
      bullets.step(DT);
      if (G.isHost && active) {
        const h = G.hero;
        G.sim.setPlayerState(G.me, h.x, h.y, h.z, h.anim);
        G.sim.step(DT);
      }
      G.hsAcc += DT;
      if (G.hsAcc >= 1 / N.heroHz) {
        G.hsAcc -= 1 / N.heroHz;
        if (net.open) net.sendState(G.hero.packet(t)); else G.hero.shots.length = 0;
      }
      if (G.isHost && G.sim) {
        G.snapAcc += DT;
        if (G.snapAcc >= 1 / N.snapHz) {
          G.snapAcc -= 1 / N.snapHz;
          const s = G.sim.snapshot();
          view.push(s, t);
          if (net.open) net.sendState(s);
        }
      }
    }
  }
  input.endStep();
}

// The step is pumped from an inline Web Worker timer (keeps running when the tab is hidden)
// and from every animation frame; whichever fires first runs the pending steps.
let last = performance.now(), acc = 0;
function pump() {
  const now = performance.now();
  acc += Math.min(0.25, (now - last) / 1000);
  last = now;
  let n = 0;
  while (acc >= DT && n < CONFIG.maxSteps) { step(); acc -= DT; n++; }
  if (acc > DT) acc = DT;
}
try {
  const src = `setInterval(function(){postMessage(0)}, ${1000 / CONFIG.tickRate});`;
  const worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
  worker.onmessage = pump;
} catch (e) { setInterval(pump, 1000 / CONFIG.tickRate); }

// ------------------------------------------------------------------ rendering
const hudData = { kills: G.kills, guardians: null, cds: null, cdMax: [1, 1, 1, 1], unlocked: null };
function updateHud() {
  const me = view.hero(G.me), h = G.hero, d = hudData;
  d.hp = me.hp; d.maxHp = me.maxHp; d.souls = me.souls;
  d.ammo = h.ammo; d.mag = h.stats.mag; d.reload = h.reloadT; d.sliding = h.sliding;
  d.stamina = h.stamina; d.staminaMax = h.stats.stamina;
  d.cds = h.cd; d.unlocked = h.unlocked; d.points = h.points;
  for (let i = 0; i < 4; i++) d.cdMax[i] = h.def.abilities[i].cd * (1 - h.stats.cdr);
  d.kills = view.latest ? [view.latest.heroes[G.me].kills, view.latest.heroes[1 - G.me].kills] : G.kills;
  d.time = view.time; d.wave = view.wave; d.ping = net.rtt; d.solo = G.solo;
  d.guardians = view.guardians;
  d.respawn = h.dead ? Math.max(0, me.respawn) : -1;
  d.stun = me.stun; d.slow = me.slow; d.mark = me.mark; d.charge = !!h.charge; d.parryCd = h.parryCd;
  hud.update(d);
  if (G.shop) shop.update(me.souls, G.items[G.me]);
}

let lastFrame = performance.now(), menuT = 0;
function frame() {
  requestAnimationFrame(frame);
  pump();
  const nowMs = performance.now(), fdt = Math.min(0.1, (nowMs - lastFrame) / 1000), t = nowMs / 1000;
  lastFrame = nowMs;
  const w = window.innerWidth, hgt = window.innerHeight;
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(hgt * renderer.getPixelRatio())) {
    renderer.setSize(w, hgt, false);
    camera.aspect = w / hgt; camera.updateProjectionMatrix();
  }
  if (G.inArena && G.hero) {
    const h = G.hero;
    input.takeMouse(mouse);
    if (input.locked && !G.shop && !G.menu && !G.frozen) h.look(mouse.x, mouse.y);
    const me = view.hero(G.me), fs = view.hero(1 - G.me);
    h.render(clamp(acc / DT, 0, 1), fdt, me, renderPos);
    G.foe.update(t, fdt, fs, t);
    const r = computeRig(renderPos.x, renderPos.y, renderPos.z, rig);
    G.camDist = r.dist < G.camDist ? r.dist : G.camDist + (r.dist - G.camDist) * Math.min(1, fdt * CAM.ease);
    camera.position.set(r.x - r.fx * G.camDist, r.y - r.fy * G.camDist, r.z - r.fz * G.camDist);
    camera.rotation.set(h.pitch, h.yaw, 0);
    camera.updateMatrixWorld();
    view.update(t, fdt, camera);
    const e = camera.matrixWorld.elements;
    foeBar.show(G.foe.alive);
    if (G.foe.alive) foeBar.set(G.foe.x, G.foe.y + G.foe.h + 0.5, G.foe.z, fs.hp / fs.maxHp, e[0], e[2]);
    bullets.render();
    updateHud();
  } else {
    // slow flyover behind the menus
    menuT += fdt;
    camera.position.set(Math.sin(menuT * 0.11) * 9, 13 + Math.sin(menuT * 0.07) * 3, Math.cos(menuT * 0.05) * 46);
    camera.lookAt(0, 3, 0);
  }
  particles.update(fdt);
  hud.tick(fdt, camera, v3, w, hgt);
  hud.overlay(overlayText());
  renderer.render(scene, camera);
}

// ------------------------------------------------------------------ boot
addEventListener('pointerdown', () => sfx.unlock(), { once: false });
window.__duel = { G, CONFIG, net, view, input, world, PHASE };   // handy in the console when testing
if (SOLO) startSolo();
else {
  screens.showLobby('');
  const code = cleanCode(location.hash.slice(1));
  if (code) screens.cb.join(code);
}
requestAnimationFrame(frame);
