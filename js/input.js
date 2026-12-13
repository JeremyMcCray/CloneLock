// js/input.js — keyboard, mouse and Pointer Lock. Gameplay code polls actions; UI keys use onAction.
import { CONFIG } from './config.js';

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.held = new Set();      // actions currently held
    this.edge = new Set();      // actions pressed since the last sim step
    this.mdx = 0; this.mdy = 0;
    this.locked = false;
    this.enabled = false;       // gameplay polling on/off (UI open, frozen, countdown...)
    this.capture = false;       // swallow browser shortcuts while in the arena
    this.onAction = null;       // (action, isDown) for UI-level keys
    this.onLock = null;         // (locked)
    this.map = {};
    for (const [action, codes] of Object.entries(CONFIG.keys)) for (const c of codes) this.map[c] = action;

    addEventListener('keydown', e => this.key(e, true));
    addEventListener('keyup', e => this.key(e, false));
    addEventListener('blur', () => this.held.clear());
    canvas.addEventListener('mousedown', e => {
      if (e.button !== 0) return;
      if (this.locked) { this.held.add('fire'); this.edge.add('fire'); }
    });
    addEventListener('mouseup', e => { if (e.button === 0) this.held.delete('fire'); });
    addEventListener('mousemove', e => {
      if (!this.locked) return;
      this.mdx += e.movementX || 0; this.mdy += e.movementY || 0;
    });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked) { this.held.clear(); this.mdx = this.mdy = 0; }
      if (this.onLock) this.onLock(this.locked);
    });
    document.addEventListener('pointerlockerror', () => { this.locked = false; });
  }

  key(e, isDown) {
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const action = this.map[e.code];
    if (this.capture && (action || e.ctrlKey) && e.code !== 'F5' && e.code !== 'F12') e.preventDefault();
    if (!action) return;
    if (isDown) {
      if (e.repeat) return;
      this.held.add(action); this.edge.add(action);
    } else this.held.delete(action);
    if (this.onAction) this.onAction(action, isDown);
  }

  down(a) { return this.enabled && this.held.has(a); }
  pressed(a) { return this.enabled && this.edge.has(a); }
  endStep() { this.edge.clear(); }

  takeMouse(out) { out.x = this.mdx; out.y = this.mdy; this.mdx = 0; this.mdy = 0; return out; }

  lock() {
    if (this.locked) return;
    try {
      const p = this.canvas.requestPointerLock();
      if (p && p.catch) p.catch(() => {});
    } catch (err) { /* needs a user gesture; the click hint covers it */ }
  }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }
}
