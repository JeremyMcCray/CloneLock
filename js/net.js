// js/net.js — peer-to-peer transport over PeerJS (WebRTC data channels), protocol constants,
// room codes, ping, reconnect helpers and the snapshot interpolation buffer.
// Global `Peer` comes from the PeerJS script tag in index.html.
import { CONFIG } from './config.js';

const N = CONFIG.net;

// ---- message ids (first element of every packet array)
export const M = {
  // session
  HELLO: 1, SYNC: 2, FULL: 3, PING: 4, PONG: 5, PICK: 6, READY: 7, LOBBY: 8, COUNTDOWN: 9, START: 10, END: 11, REMATCH: 12, BYE: 13,
  // unreliable state
  HS: 20, SNAP: 21,
  // client -> host reliable
  HIT: 30, CAST: 31, FX: 32, PARRY: 33, BUY: 34, SELL: 35,
  // host -> clients reliable
  DMG: 40, KILL: 41, RESPAWN: 42, SOULS: 43, ORB: 44, INV: 45, PARRIED: 46, ANN: 47, CASTFX: 48, PICKUP: 49, DENIED: 50,
};
// target kinds, damage sources, animation bits, cosmetic fx types — shared protocol enums
export const TK = { HERO: 0, TROOPER: 1, GUARDIAN: 2, ORB: 3 };
export const SRC = { GUN: 0, LIGHT: 1, HEAVY: 2, ABILITY: 10, TROOPER: 50, GUARDIAN: 51, SLAM: 52, MARK: 53 };
export const ANIM = { CROUCH: 1, DASH: 2, AIR: 4, LIGHT: 8, WIND: 16, LUNGE: 32, PARRY: 64, RELOAD: 128, ZIP: 256, CHARGE: 512, SLIDE: 1024 };
export const FXT = { ZONE: 1, IMPACT: 2, BEAM: 3 };
export const PHASE = { LOBBY: 0, SELECT: 1, COUNTDOWN: 2, MATCH: 3, END: 4 };

const nowS = () => performance.now() / 1000;

export function makeCode() {
  let s = '';
  for (let i = 0; i < N.codeLength; i++) s += N.codeAlphabet[Math.floor(Math.random() * N.codeAlphabet.length)];
  return s;
}
export function cleanCode(str) {
  const s = String(str || '').toUpperCase().replace(/[^A-Z]/g, '');
  return s.length === N.codeLength ? s : '';
}

// Handlers: onHosting(code), onOpen(), onClose(), onMessage(msg), onUnavailable(), onFull(), onError(type)
export class Net {
  constructor(handlers) {
    this.h = handlers;
    this.peer = null; this.conn = null; this.st = null;
    this.isHost = false; this.code = '';
    this.rtt = 0; this.lastRecv = 0; this.pingAcc = 0; this.dialT = 0;
  }

  get open() { return !!(this.conn && this.conn.open); }
  sinceRecv() { return nowS() - this.lastRecv; }

  peerOptions() {
    return {
      host: N.host, port: N.port, path: N.path, key: N.key, secure: N.secure, debug: N.debug,
      config: { iceServers: N.iceServers.filter(s => s && s.urls && s.urls.length) },
    };
  }

  // ---- host: register "midduel-CODE" and wait for one guest
  host(attempt = 0) {
    this.isHost = true;
    this.code = makeCode();
    const peer = this.peer = new Peer(N.idPrefix + this.code, this.peerOptions());
    peer.on('open', () => { if (this.peer === peer) this.h.onHosting(this.code); });
    peer.on('connection', c => { if (this.peer === peer) this.incoming(c); });
    peer.on('disconnected', () => this.resignal(peer));
    peer.on('error', e => {
      if (this.peer !== peer) return;
      if (e.type === 'unavailable-id' && attempt < 6 && !this.conn) { try { peer.destroy(); } catch (x) {} this.host(attempt + 1); return; }
      this.h.onError(e.type || 'error');
    });
  }

  incoming(c) {
    const cur = this.conn;
    const alive = cur && cur.open && this.sinceRecv() < N.staleTime;
    if (alive && c.peer !== cur.peer) {
      // third connection: tell it the match is full, then drop it
      c.on('open', () => { try { c.send([M.FULL]); } catch (x) {} setTimeout(() => { try { c.close(); } catch (x) {} }, 700); });
      return;
    }
    if (cur) { this.conn = null; this.st = null; try { cur.close(); } catch (x) {} }
    this.attach(c);
  }

  // ---- guest: random peer id, dial the host
  join(code) {
    this.isHost = false; this.code = code;
    this.guestPeer();
  }
  guestPeer() {
    const peer = this.peer = new Peer(this.peerOptions());
    peer.on('open', () => { if (this.peer === peer) this.dial(); });
    peer.on('disconnected', () => this.resignal(peer));
    peer.on('error', e => {
      if (this.peer !== peer) return;
      if (e.type === 'peer-unavailable') this.h.onUnavailable(); else this.h.onError(e.type || 'error');
    });
  }
  dial() {
    if (!this.peer || this.peer.destroyed || !this.peer.open) return;
    this.dialT = nowS();
    const c = this.peer.connect(N.idPrefix + this.code, { reliable: true, serialization: 'json' });
    if (c) this.attach(c);
  }
  // Called repeatedly by the guest while the match is frozen waiting for the host.
  // force: also replace a connection that is open but has gone silent.
  retry(force) {
    if (this.isHost) return;
    const c = this.conn;
    if (c && c.open && !force) return;
    if (c && !c.open && nowS() - this.dialT < 6) return;      // still negotiating
    if (c) { this.conn = null; this.st = null; try { c.close(); } catch (x) {} }
    if (!this.peer || this.peer.destroyed) { this.guestPeer(); return; }
    if (this.peer.disconnected) { try { this.peer.reconnect(); } catch (x) {} return; }
    this.dial();
  }

  resignal(peer) {
    // signalling socket dropped; the WebRTC link (if any) is unaffected. Re-register so the code keeps working.
    setTimeout(() => { if (this.peer === peer && !peer.destroyed && peer.disconnected) { try { peer.reconnect(); } catch (x) {} } }, 1500);
  }

  attach(c) {
    this.conn = c;
    const opened = () => {
      if (this.conn !== c) return;
      this.lastRecv = nowS();
      this.openStateChannel(c);
      this.h.onOpen();
    };
    c.on('open', opened);
    c.on('data', d => { if (this.conn === c) this.recv(d); });
    c.on('close', () => { if (this.conn === c) { this.conn = null; this.st = null; this.h.onClose(); } });
    c.on('error', () => {});
    if (c.open) opened();
  }

  // A second, pre-negotiated channel on the same RTCPeerConnection: unordered, no retransmits.
  // State packets go here so a lost packet never stalls newer ones. Falls back to the reliable channel.
  openStateChannel(c) {
    this.st = null;
    try {
      const ch = c.peerConnection.createDataChannel('st', { negotiated: true, id: N.stateChannelId, ordered: false, maxRetransmits: 0 });
      ch.onmessage = e => {
        if (this.conn !== c) return;
        let m; try { m = JSON.parse(e.data); } catch (x) { return; }
        this.lastRecv = nowS();
        this.h.onMessage(m);
      };
      this.st = ch;
    } catch (x) { this.st = null; }
  }

  recv(m) {
    this.lastRecv = nowS();
    if (!Array.isArray(m)) return;
    if (m[0] === M.PING) { this.sendEvent([M.PONG, m[1]]); return; }
    if (m[0] === M.PONG) { const r = performance.now() - m[1]; this.rtt = this.rtt ? this.rtt * 0.8 + r * 0.2 : r; return; }
    if (m[0] === M.FULL) { this.h.onFull(); return; }
    this.h.onMessage(m);
  }

  sendEvent(m) {
    if (this.conn && this.conn.open) { try { this.conn.send(m); } catch (x) {} }
  }
  sendState(m) {
    const st = this.st;
    if (st && st.readyState === 'open') { try { st.send(JSON.stringify(m)); return; } catch (x) {} }
    this.sendEvent(m);
  }

  tick(dt) {
    this.pingAcc += dt;
    if (this.pingAcc >= N.pingInterval) { this.pingAcc = 0; if (this.open) this.sendEvent([M.PING, performance.now()]); }
  }

  destroy() {
    const p = this.peer;
    this.peer = null; this.conn = null; this.st = null; this.rtt = 0;
    if (p) { try { p.destroy(); } catch (x) {} }
  }
}

// Interpolation buffer for numbered state packets. Drops stale packets and maps the sender's clock to ours.
export class SnapBuffer {
  constructor(max = 40) { this.max = max; this.reset(); }
  reset() { this.buf = []; this.offset = null; this.lastSeq = -1; }
  push(seq, t, data, localNow) {
    if (seq <= this.lastSeq) return false;
    this.lastSeq = seq;
    const off = t - localNow;
    if (this.offset === null || Math.abs(off - this.offset) > 0.4) this.offset = off;
    else this.offset += (off - this.offset) * 0.08;
    this.buf.push({ t, d: data });
    if (this.buf.length > this.max) this.buf.shift();
    return true;
  }
  // Fills out.a / out.b / out.k for render time (localNow - delay). False when empty.
  sample(localNow, delay, out) {
    const n = this.buf.length;
    if (!n) return false;
    const rt = localNow + this.offset - delay;
    let i = n - 1;
    while (i > 0 && this.buf[i].t > rt) i--;
    const a = this.buf[i], b = this.buf[Math.min(i + 1, n - 1)];
    out.a = a.d; out.b = b.d;
    out.k = b.t > a.t ? Math.min(1, Math.max(0, (rt - a.t) / (b.t - a.t))) : 0;
    return true;
  }
  latest() { return this.buf.length ? this.buf[this.buf.length - 1].d : null; }
}
