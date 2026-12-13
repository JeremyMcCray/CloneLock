// js/shop.js — item data helpers, stat calculation shared by host and clients,
// host-side purchase rules, and the shop panel UI.
import { CONFIG } from './config.js';

const S = CONFIG.shop;
const byId = new Map(CONFIG.items.map(it => [it.id, it]));

export const itemById = id => byId.get(id) || null;
export const itemCost = it => S.tiers[it.tier - 1];

// Final hero stats from the base hero plus owned items.
export function computeStats(heroId, items) {
  const h = CONFIG.heroes[heroId];
  const s = { maxHp: h.hp, regen: CONFIG.hero.regen, weapon: 0, fireRate: 0, ammo: 0, lifesteal: 0, spirit: 0, cdr: 0,
              stamina: CONFIG.stamina.bars, speed: h.speed };
  for (const id of items) {
    const it = byId.get(id);
    if (!it) continue;
    for (const k in it.stats) s[k] += it.stats[k];
  }
  s.cdr = Math.min(s.cdr, S.maxCdr);
  s.mag = Math.round(h.gun.mag * (1 + s.ammo));
  s.rate = h.gun.rate * (1 + s.fireRate);
  s.damage = h.gun.damage * (1 + s.weapon);
  return s;
}

// Host-side rules. `p` needs { souls, items }. Returns '' on success or a reason string.
export function tryBuy(p, id) {
  const it = byId.get(id);
  if (!it) return 'Unknown item';
  if (p.items.includes(id)) return 'Already owned';
  if (p.items.length >= S.slots) return 'Inventory full';
  const cost = itemCost(it);
  if (p.souls < cost) return 'Not enough souls';
  p.souls -= cost;
  p.items.push(id);
  return '';
}
export function trySell(p, id) {
  const i = p.items.indexOf(id), it = byId.get(id);
  if (i < 0 || !it) return 'Not owned';
  p.items.splice(i, 1);
  p.souls += Math.floor(itemCost(it) * S.sellRate);
  return '';
}

// Is a position on the given team's spawn platform (where the shop works)?
export function onSpawnPlatform(team, x, y, z) {
  const m = CONFIG.map, zz = team ? z : -z;
  return zz >= m.plazaEnd - 0.5 && zz <= m.backWall && Math.abs(x) <= m.walkHalf + 0.5 && y >= m.spawnY - 1.2;
}

export class ShopUI {
  // cb: { buy(id), sell(id), close() }
  constructor(root, cb) {
    this.root = root; this.cb = cb; this.isOpen = false;
    this.souls = 0; this.items = []; this.sig = '';
    root.innerHTML = '';
    const head = el('div', 'shop-head');
    this.title = el('div', 'shop-title', 'SHOP');
    this.soulEl = el('div', 'shop-souls', '0');
    const close = el('button', 'btn small', 'Close [B]');
    close.addEventListener('click', () => cb.close());
    head.append(this.title, this.soulEl, close);
    this.cols = el('div', 'shop-cols');
    this.cards = new Map();
    for (const cat of ['Weapon', 'Vitality', 'Spirit']) {
      const col = el('div', 'shop-col cat-' + cat.toLowerCase());
      col.append(el('div', 'shop-cat', cat));
      for (const it of CONFIG.items.filter(i => i.cat === cat).sort((a, b) => a.tier - b.tier)) {
        const card = el('button', 'shop-item');
        card.append(el('div', 'si-tier', 'T' + it.tier), el('div', 'si-name', it.name), el('div', 'si-desc', it.desc),
          el('div', 'si-cost', String(itemCost(it))));
        card.addEventListener('click', () => cb.buy(it.id));
        this.cards.set(it.id, card);
        col.append(card);
      }
      this.cols.append(col);
    }
    this.inv = el('div', 'shop-inv');
    this.note = el('div', 'shop-note', 'Click an item to buy. Click an owned item below to sell for 50%. The match does not pause.');
    root.append(head, this.cols, el('div', 'shop-cat', 'Inventory'), this.inv, this.note);
  }

  open() { this.isOpen = true; this.root.classList.remove('hidden'); this.sig = ''; }
  close() { this.isOpen = false; this.root.classList.add('hidden'); }
  flash(text) { this.note.textContent = text; }

  update(souls, items) {
    const sig = souls + '|' + items.join(',');
    if (sig === this.sig) return;
    this.sig = sig; this.souls = souls; this.items = items;
    this.soulEl.textContent = souls + ' souls';
    for (const [id, card] of this.cards) {
      const it = byId.get(id), owned = items.includes(id);
      card.classList.toggle('owned', owned);
      card.classList.toggle('poor', !owned && souls < itemCost(it));
      card.disabled = owned;
    }
    this.inv.innerHTML = '';
    for (let i = 0; i < S.slots; i++) {
      const id = items[i], it = id && byId.get(id);
      const slot = el('button', 'inv-slot' + (it ? ' full cat-' + it.cat.toLowerCase() : ''), it ? it.name : '');
      if (it) {
        slot.title = 'Sell for ' + Math.floor(itemCost(it) * S.sellRate);
        slot.addEventListener('click', () => this.cb.sell(id));
      } else slot.disabled = true;
      this.inv.append(slot);
    }
  }
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
