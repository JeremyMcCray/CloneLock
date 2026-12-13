// js/hud.js — in-match HUD, menu screens (lobby, hero select, countdown, end, pause menu) and
// all audio, synthesised with WebAudio. Pure DOM; the 3D scene never depends on this file.
import { CONFIG, teamCss } from './config.js';

const $ = id => document.getElementById(id);
const H = CONFIG.hud;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
const fmtTime = t => { t = Math.max(0, Math.floor(t)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };

// ================================================================== HUD
export class HUD {
  constructor() {
    this.root = $('hud');
    this.hpFill = $('hp-fill'); this.hpText = $('hp-text'); this.souls = $('souls');
    this.ammo = $('ammo'); this.ammoSub = $('ammo-sub');
    this.stamina = $('stamina'); this.score = $('score'); this.clock = $('clock'); this.wave = $('wave'); this.ping = $('ping');
    this.gFill = [$('g0-fill'), $('g1-fill')]; this.gText = [$('g0-text'), $('g1-text')]; this.gBox = [$('g0'), $('g1')];
    this.respawn = $('respawn'); this.announceEl = $('announce'); this.noteEl = $('note');
    this.hit = $('hitmark'); this.vignette = $('vignette'); this.hurt = $('hurt'); this.overlayEl = $('overlay'); this.status = $('status');
    this.abRoot = $('abilities'); this.unlock = $('unlock-hint'); this.boardEl = $('board'); this.floatRoot = $('floaters');
    this.abs = []; this.pips = [];
    for (let i = 0; i < 4; i++) {
      const a = el('div', 'ab');
      const sweep = el('div', 'ab-sweep'), icon = el('div', 'ab-icon'), key = el('div', 'ab-key', String(i + 1)), cd = el('div', 'ab-cd'), name = el('div', 'ab-name');
      a.append(icon, sweep, cd, key, name);
      this.abRoot.append(a);
      this.abs.push({ a, sweep, icon, cd, name });
    }
    this.floats = [];
    for (let i = 0; i < CONFIG.gfx.floaterPool; i++) {
      const e = el('div', 'floater');
      this.floatRoot.append(e);
      this.floats.push({ e, t: 0, x: 0, y: 0, z: 0, on: false });
    }
    this.fNext = 0; this.annT = 0; this.noteT = 0; this.hitT = 0; this.hurtT = 0;
    this.cache = {};
  }

  show(v) { this.root.classList.toggle('hidden', !v); }

  setHero(heroId, team) {
    const def = CONFIG.heroes[heroId];
    this.root.style.setProperty('--team', teamCss(team));
    def.abilities.forEach((ab, i) => { this.abs[i].icon.textContent = ab.icon; this.abs[i].name.textContent = ab.name; this.abs[i].a.title = ab.desc; });
    this.cache = {};
  }

  set(key, node, text) { if (this.cache[key] !== text) { this.cache[key] = text; node.textContent = text; } }

  // d: see main.js updateHud()
  update(d) {
    const f = Math.max(0, d.hp / d.maxHp);
    this.hpFill.style.transform = `scaleX(${f.toFixed(3)})`;
    this.hpFill.classList.toggle('low', f < H.lowHealth);
    this.set('hp', this.hpText, Math.max(0, d.hp) + ' / ' + d.maxHp);
    this.set('souls', this.souls, String(d.souls));
    this.set('ammo', this.ammo, d.reload > 0 ? 'RELOAD' : String(d.ammo));
    this.set('ammosub', this.ammoSub, d.reload > 0 ? d.reload.toFixed(1) + ' s' : '/ ' + d.mag + (d.sliding ? '  FREE' : ''));
    // stamina pips under the crosshair
    if (this.pips.length !== d.staminaMax) {
      this.stamina.innerHTML = ''; this.pips = [];
      for (let i = 0; i < d.staminaMax; i++) { const p = el('div', 'pip'), q = el('div', 'pip-fill'); p.append(q); this.stamina.append(p); this.pips.push(q); }
    }
    for (let i = 0; i < this.pips.length; i++) {
      const v = Math.min(1, Math.max(0, d.stamina - i));
      this.pips[i].style.transform = `scaleX(${v.toFixed(2)})`;
      this.pips[i].classList.toggle('full', v >= 1);
    }
    // abilities with cooldown sweeps
    for (let i = 0; i < 4; i++) {
      const s = this.abs[i], locked = !d.unlocked[i], cd = d.cds[i];
      s.a.classList.toggle('locked', locked);
      s.a.classList.toggle('can-unlock', locked && i < 3 && d.points > 0);
      s.a.classList.toggle('ready', !locked && cd <= 0);
      const k = locked ? 0 : Math.min(1, cd / d.cdMax[i]);
      const deg = Math.round(k * 360);
      if (s.deg !== deg) { s.deg = deg; s.sweep.style.background = `conic-gradient(rgba(5,7,12,0.78) ${deg}deg, transparent ${deg}deg)`; }
      this.set('cd' + i, s.cd, locked ? (i === 3 ? String(CONFIG.ultUnlock) : '🔒') : cd > 0 ? (cd >= 10 ? String(Math.ceil(cd)) : cd.toFixed(1)) : '');
    }
    this.unlock.classList.toggle('hidden', d.points <= 0);
    this.set('score', this.score, `${d.kills[0]} - ${d.kills[1]}, first to ${CONFIG.win.kills}`);
    this.set('clock', this.clock, fmtTime(d.time));
    this.set('wave', this.wave, 'Next wave ' + fmtTime(Math.ceil(d.wave)));
    this.set('ping', this.ping, d.solo ? 'solo' : Math.round(d.ping) + ' ms');
    for (let t = 0; t < 2; t++) {
      const g = d.guardians[t], gf = Math.max(0, g.hp / CONFIG.guardian.hp);
      this.gFill[t].style.transform = `scaleX(${gf.toFixed(3)})`;
      this.set('g' + t, this.gText[t], String(Math.max(0, g.hp)));
      this.gBox[t].classList.toggle('immune', !g.vuln);
    }
    if (d.respawn >= 0) { this.respawn.classList.remove('hidden'); this.set('resp', this.respawn, 'Respawning in ' + Math.ceil(d.respawn)); }
    else this.respawn.classList.add('hidden');
    let st = '';
    if (d.stun > 0) st = 'STUNNED';
    else if (d.charge) st = 'CHARGING';
    else if (d.mark > 0) st = 'MARKED ' + d.mark.toFixed(1);
    else if (d.slow > 0) st = 'SLOWED';
    else if (d.parryCd > 0) st = 'Parry ' + d.parryCd.toFixed(1);
    this.set('status', this.status, st);
    this.vignette.style.opacity = d.respawn >= 0 ? 0.9 : f < H.lowHealth ? (0.35 + 0.65 * (1 - f / H.lowHealth)).toFixed(2) : 0;
  }

  announce(text, color) {
    this.announceEl.textContent = text;
    this.announceEl.style.color = color || '#fff';
    this.announceEl.classList.remove('pop'); void this.announceEl.offsetWidth; this.announceEl.classList.add('pop');
    this.annT = H.announceTime;
  }
  note(text) { this.noteEl.textContent = text; this.noteT = 2.2; }
  hitMarker(head) { this.hit.className = head ? 'show head' : 'show'; this.hitT = H.hitMarkerTime; }
  hurtFlash() { this.hurt.style.opacity = 0.5; this.hurtT = 0.25; }
  overlay(text) {
    if (!text) { this.overlayEl.classList.add('hidden'); return; }
    this.overlayEl.classList.remove('hidden');
    if (this.overlayEl.textContent !== text) this.overlayEl.textContent = text;
  }

  // floating world-anchored text: damage numbers and soul pop-ups
  floater(x, y, z, text, cls) {
    const f = this.floats[this.fNext];
    this.fNext = (this.fNext + 1) % this.floats.length;
    f.on = true; f.t = 0; f.x = x + (Math.random() - 0.5) * 0.5; f.y = y; f.z = z + (Math.random() - 0.5) * 0.5;
    f.e.textContent = text; f.e.className = 'floater ' + (cls || '');
    f.e.style.display = 'block';
  }

  tick(dt, camera, v3, w, h) {
    if (this.annT > 0) { this.annT -= dt; if (this.annT <= 0) this.announceEl.textContent = ''; }
    if (this.noteT > 0) { this.noteT -= dt; if (this.noteT <= 0) this.noteEl.textContent = ''; }
    if (this.hitT > 0) { this.hitT -= dt; if (this.hitT <= 0) this.hit.className = ''; }
    if (this.hurtT > 0) { this.hurtT -= dt; this.hurt.style.opacity = Math.max(0, this.hurtT * 2).toFixed(2); }
    for (const f of this.floats) {
      if (!f.on) continue;
      f.t += dt;
      if (f.t >= H.floaterTime) { f.on = false; f.e.style.display = 'none'; continue; }
      v3.set(f.x, f.y + f.t * 1.4, f.z).project(camera);
      if (v3.z > 1 || v3.z < -1) { f.e.style.display = 'none'; continue; }
      f.e.style.display = 'block';
      f.e.style.transform = `translate(${((v3.x * 0.5 + 0.5) * w).toFixed(0)}px, ${((-v3.y * 0.5 + 0.5) * h).toFixed(0)}px) translate(-50%, -50%)`;
      f.e.style.opacity = (1 - Math.max(0, f.t / H.floaterTime - 0.5) * 2).toFixed(2);
    }
  }
  clearFloaters() { for (const f of this.floats) { f.on = false; f.e.style.display = 'none'; } this.announceEl.textContent = ''; this.noteEl.textContent = ''; }

  // rows: [{ name, hero, team, kills, souls, total, secured, denied, items, me }]
  board(show, rows) {
    this.boardEl.classList.toggle('hidden', !show);
    if (!show || !rows) return;
    let h = '<table><tr><th></th><th>Hero</th><th>Kills</th><th>Souls</th><th>Earned</th><th>Orbs secured</th><th>Orbs denied</th><th>Items</th></tr>';
    for (const r of rows) h += `<tr style="color:${teamCss(r.team)}"><td>${r.me ? 'You' : 'Enemy'}</td><td>${r.hero}</td><td>${r.kills}</td><td>${r.souls}</td><td>${r.total}</td><td>${r.secured}</td><td>${r.denied}</td><td>${r.items}</td></tr>`;
    this.boardEl.innerHTML = h + '</table>';
  }
}

// ================================================================== screens
// cb: { create(), join(code), cancel(), pick(heroId), ready(), rematch(), leave(), resume() }
export class Screens {
  constructor(cb) {
    this.cb = cb;
    this.lobby = $('lobby'); this.select = $('select'); this.count = $('countdown'); this.end = $('end'); this.menu = $('menu');
    this.lobbyMsg = $('lobby-msg'); this.hostBox = $('host-box'); this.codeEl = $('room-code'); this.linkEl = $('invite-link');
    this.joinInput = $('join-code'); this.lobbyBtns = $('lobby-buttons');
    $('btn-create').addEventListener('click', () => cb.create());
    $('btn-join').addEventListener('click', () => cb.join(this.joinInput.value));
    this.joinInput.addEventListener('keydown', e => { if (e.key === 'Enter') cb.join(this.joinInput.value); });
    $('btn-cancel').addEventListener('click', () => cb.cancel());
    $('btn-copy').addEventListener('click', () => this.copyLink());
    $('btn-ready').addEventListener('click', () => cb.ready());
    $('btn-rematch').addEventListener('click', () => cb.rematch());
    $('btn-end-leave').addEventListener('click', () => cb.leave());
    $('btn-resume').addEventListener('click', () => cb.resume());
    $('btn-leave').addEventListener('click', () => cb.leave());
    $('btn-select-leave').addEventListener('click', () => cb.leave());
    this.cards = {};
    const row = $('hero-cards');
    for (const id of CONFIG.heroOrder) {
      const h = CONFIG.heroes[id], c = el('button', 'hero-card');
      c.append(el('div', 'hc-name', h.name), el('div', 'hc-role', h.role), el('div', 'hc-stats', `${h.hp} HP · ${h.speed} m/s`),
        el('div', 'hc-gun', `${h.gun.name}: ${h.gun.damage} dmg, ${h.gun.rate}/s, ${h.gun.mag} rounds`), el('div', 'hc-blurb', h.blurb));
      const ul = el('ul', 'hc-abs');
      h.abilities.forEach((ab, i) => { const li = el('li', ab.ult ? 'ult' : ''); li.append(el('b', '', `${i + 1}. ${ab.name} `), el('span', '', ab.desc)); ul.append(li); });
      c.append(ul);
      c.addEventListener('click', () => cb.pick(id));
      row.append(c);
      this.cards[id] = c;
    }
  }

  hideAll() { for (const s of [this.lobby, this.select, this.count, this.end, this.menu]) s.classList.add('hidden'); }

  showLobby(msg) {
    this.hideAll();
    this.lobby.classList.remove('hidden');
    this.hostBox.classList.add('hidden'); this.lobbyBtns.classList.remove('hidden');
    this.lobbyMsg.textContent = msg || '';
  }
  lobbyStatus(msg, busy, code) {
    this.lobbyMsg.textContent = msg || '';
    this.lobbyBtns.classList.toggle('hidden', !!busy);
    if (busy) { this.hostBox.classList.remove('hidden'); this.codeEl.textContent = code || '·····'; this.linkEl.value = ''; $('host-extra').classList.add('hidden'); }
  }
  lobbyHosting(code, link) {
    this.lobbyBtns.classList.add('hidden'); this.hostBox.classList.remove('hidden'); $('host-extra').classList.remove('hidden');
    this.codeEl.textContent = code; this.linkEl.value = link;
    this.lobbyMsg.textContent = 'Waiting for your opponent to join…';
  }
  copyLink() {
    const done = () => { this.lobbyMsg.textContent = 'Invite link copied.'; };
    const fallback = () => { this.linkEl.select(); try { document.execCommand('copy'); done(); } catch (e) { this.lobbyMsg.textContent = 'Select the link and copy it manually.'; } };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(this.linkEl.value).then(done, fallback); else fallback();
  }

  // s: { picks:[a,b], ready:[a,b], me, solo }
  showSelect(s) {
    this.hideAll();
    this.select.classList.remove('hidden');
    for (const id of CONFIG.heroOrder) {
      const c = this.cards[id];
      c.classList.toggle('mine', s.picks[s.me] === id);
      c.classList.toggle('theirs', !s.solo && s.picks[1 - s.me] === id);
      c.style.setProperty('--mine', teamCss(s.me)); c.style.setProperty('--theirs', teamCss(1 - s.me));
      c.disabled = s.ready[s.me];
    }
    $('select-team').textContent = s.me === 0 ? 'You are AMBER (host)' : 'You are TEAL (guest)';
    $('select-team').style.color = teamCss(s.me);
    $('btn-ready').textContent = s.ready[s.me] ? 'Cancel ready' : 'Ready';
    $('btn-ready').classList.toggle('on', s.ready[s.me]);
    $('select-status').textContent = s.solo ? 'Solo test: the enemy hero stands idle at its Guardian.' :
      (s.ready[1 - s.me] ? 'Opponent is ready' : 'Opponent is choosing') + ' · ' + CONFIG.heroes[s.picks[1 - s.me]].name;
  }

  showCountdown(n) {
    this.hideAll();
    this.count.classList.remove('hidden');
    this.count.textContent = n > 0 ? String(n) : 'FIGHT';
  }
  hideCountdown() { this.count.classList.add('hidden'); }

  // d: { win, reason, time, me:{kills,total,secured,denied}, foe:{...} }
  showEnd(d) {
    this.hideAll();
    this.end.classList.remove('hidden');
    const t = $('end-title');
    t.textContent = d.win ? 'VICTORY' : 'DEFEAT'; t.className = d.win ? 'win' : 'lose';
    $('end-reason').textContent = d.reason === 1 ? (d.win ? 'Enemy Guardian destroyed' : 'Your Guardian was destroyed') : (d.win ? 'You reached 2 kills' : 'Opponent reached 2 kills');
    const row = (label, a, b) => `<tr><td>${label}</td><td>${a}</td><td>${b}</td></tr>`;
    $('end-stats').innerHTML = '<tr><th></th><th>You</th><th>Opponent</th></tr>' + row('Kills', d.me.kills, d.foe.kills) + row('Souls earned', d.me.total, d.foe.total) +
      row('Orbs secured', d.me.secured, d.foe.secured) + row('Orbs denied', d.me.denied, d.foe.denied) + `<tr><td>Match time</td><td colspan="2">${fmtTime(d.time)}</td></tr>`;
    this.setRematch(false, false);
  }
  setRematch(mine, theirs) {
    $('btn-rematch').textContent = mine ? 'Waiting for opponent…' : 'Rematch';
    $('btn-rematch').disabled = mine;
    $('end-status').textContent = theirs && !mine ? 'Opponent wants a rematch' : '';
  }

  showMenu(v) { this.menu.classList.toggle('hidden', !v); }
}

// ================================================================== synthesised audio
export class Sfx {
  constructor() { this.ctx = null; this.out = null; this.noiseBuf = null; this.last = {}; }

  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.out = this.ctx.createGain(); this.out.gain.value = CONFIG.audio.master;
        this.out.connect(this.ctx.destination);
        const n = this.ctx.sampleRate, buf = this.ctx.createBuffer(1, n, n), d = buf.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
        this.noiseBuf = buf;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    } catch (e) { this.ctx = null; }
  }

  tone(type, f0, f1, dur, vol, delay = 0) {
    const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.out);
    o.start(t); o.stop(t + dur + 0.02);
  }
  noise(dur, vol, f0, f1, type = 'lowpass', delay = 0) {
    const c = this.ctx, t = c.currentTime + delay, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noiseBuf; s.loop = true;
    f.type = type; f.Q.value = type === 'bandpass' ? 2.5 : 0.8;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    g.gain.setValueAtTime(Math.max(0.0002, vol), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.out);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }

  play(name, v = 1) {
    if (!this.ctx || this.ctx.state !== 'running' || v <= 0.02) return;
    const now = this.ctx.currentTime;
    if (now - (this.last[name] || 0) < 0.03) return;
    this.last[name] = now;
    const T = (a, b, c, d, e, f) => this.tone(a, b, c, d, e * v, f), N = (a, b, c, d, e, f) => this.noise(a, b * v, c, d, e, f);
    switch (name) {
      case 'shot_ferro': N(0.16, 0.7, 1400, 180); T('square', 150, 45, 0.14, 0.35); break;
      case 'shot_lumen': T('sawtooth', 1100, 180, 0.11, 0.3); N(0.08, 0.45, 4200, 700); break;
      case 'shot_vesper': N(0.05, 0.4, 3000, 1100); T('square', 330, 110, 0.05, 0.16); break;
      case 'tshot': T('square', 520, 240, 0.045, 0.07); break;
      case 'hit': T('triangle', 1250, 900, 0.045, 0.3); break;
      case 'head': T('sine', 2000, 1500, 0.1, 0.4); T('triangle', 1250, 900, 0.045, 0.2); break;
      case 'hurt': N(0.1, 0.35, 700, 200); break;
      case 'melee': N(0.12, 0.7, 500, 90); T('sine', 120, 50, 0.12, 0.5); break;
      case 'swing': N(0.16, 0.3, 500, 2400, 'bandpass'); break;
      case 'windup': T('sawtooth', 90, 240, 0.4, 0.12); break;
      case 'parry': T('square', 880, 1320, 0.08, 0.12); N(0.08, 0.15, 3000, 6000, 'bandpass'); break;
      case 'parried': T('square', 1560, 1480, 0.35, 0.22); T('square', 2340, 2200, 0.3, 0.14); N(0.12, 0.5, 5000, 2000, 'bandpass'); break;
      case 'jump': T('sine', 260, 420, 0.09, 0.12); break;
      case 'djump': T('sine', 380, 760, 0.12, 0.16); N(0.1, 0.12, 1200, 3000, 'bandpass'); break;
      case 'dash': N(0.2, 0.35, 700, 3200, 'bandpass'); break;
      case 'dashjump': N(0.25, 0.35, 900, 4000, 'bandpass'); T('sine', 300, 700, 0.16, 0.14); break;
      case 'slide': N(0.3, 0.18, 2400, 500, 'bandpass'); break;
      case 'land': N(0.08, 0.3, 300, 80); break;
      case 'mantle': N(0.12, 0.15, 600, 1500, 'bandpass'); break;
      case 'zip': T('sawtooth', 500, 900, 0.5, 0.08); N(0.5, 0.12, 2500, 4000, 'bandpass'); break;
      case 'reload': T('square', 700, 500, 0.03, 0.1); T('square', 500, 380, 0.03, 0.1, 0.12); break;
      case 'reloaded': T('square', 600, 900, 0.04, 0.12); break;
      case 'unlock': T('triangle', 520, 520, 0.1, 0.2); T('triangle', 780, 780, 0.1, 0.2, 0.09); T('triangle', 1040, 1040, 0.16, 0.2, 0.18); break;
      case 'cast': N(0.2, 0.3, 800, 3600, 'bandpass'); T('triangle', 500, 1100, 0.15, 0.14); break;
      case 'mark': T('sawtooth', 240, 120, 0.3, 0.2); T('square', 960, 480, 0.25, 0.08); break;
      case 'quake': N(0.5, 0.9, 400, 50); T('sine', 90, 35, 0.5, 0.7); break;
      case 'boom': N(0.6, 1.0, 900, 40); T('sine', 110, 30, 0.6, 0.8); break;
      case 'barrier': T('sine', 300, 600, 0.25, 0.2); T('sine', 450, 900, 0.25, 0.12); break;
      case 'buff': T('sine', 440, 880, 0.3, 0.18); T('sine', 660, 1320, 0.3, 0.1, 0.05); break;
      case 'charge': T('sawtooth', 120, 900, 1.15, 0.14); break;
      case 'beam': N(0.5, 0.8, 6000, 300); T('sawtooth', 1400, 90, 0.5, 0.35); break;
      case 'blink': N(0.18, 0.3, 4000, 600, 'bandpass'); T('sine', 1200, 300, 0.15, 0.15); break;
      case 'leap': N(0.3, 0.3, 300, 1500, 'bandpass'); break;
      case 'zone': N(0.4, 0.3, 1500, 300); break;
      case 'pop': N(0.15, 0.3, 1200, 200); T('square', 220, 70, 0.12, 0.12); break;
      case 'gbeam': T('sawtooth', 180, 170, 0.12, 0.09); break;
      case 'gwind': T('sawtooth', 60, 220, 0.9, 0.3); break;
      case 'soul': T('sine', 880, 1320, 0.1, 0.16); break;
      case 'orb': T('sine', 990, 990, 0.07, 0.2); T('sine', 1480, 1480, 0.12, 0.2, 0.07); break;
      case 'deny': T('square', 700, 350, 0.16, 0.16); T('square', 350, 180, 0.18, 0.14, 0.12); break;
      case 'death': T('sawtooth', 300, 40, 0.8, 0.35); N(0.6, 0.4, 800, 60); break;
      case 'kill': T('triangle', 660, 660, 0.1, 0.25); T('triangle', 990, 990, 0.25, 0.25, 0.1); break;
      case 'respawn': T('sine', 330, 660, 0.3, 0.2); break;
      case 'click': T('square', 900, 700, 0.03, 0.08); break;
      case 'count': T('square', 660, 660, 0.09, 0.15); break;
      case 'go': T('square', 990, 990, 0.3, 0.2); break;
      case 'announce': T('triangle', 392, 392, 0.14, 0.2); T('triangle', 587, 587, 0.22, 0.2, 0.13); break;
      case 'win': [523, 659, 784, 1047].forEach((f, i) => T('triangle', f, f, 0.3, 0.25, i * 0.15)); break;
      case 'lose': [392, 330, 262, 196].forEach((f, i) => T('sawtooth', f, f * 0.97, 0.35, 0.16, i * 0.2)); break;
      case 'buy': T('sine', 700, 1050, 0.08, 0.2); T('sine', 1050, 1400, 0.1, 0.2, 0.07); break;
      case 'nope': T('square', 200, 150, 0.12, 0.12); break;
      case 'pickup': T('sine', 660, 990, 0.08, 0.14); break;
    }
  }
}
