// Pure game rules: no networking or timers, so they can be tested directly.
// Distances are in land cells. Gliders move freely; only land is stored on a grid.
import { MAPS, MID, SIZE } from './maps.js';
import { think } from './bots.js';

export const TICK_MS = 50;
const COUNTDOWN = 3000 / TICK_MS;
export const RULES = { ownWireKnocksOut: false }; // true: touching your own wire knocks you out
const SPEED = 0.85; // cells per move; a glider on the edge gets two moves per tick
const TURN = 0.25; // radians per move
const TOUCH = 0.9; // how close to a wire counts as touching it
const FRESH = 3; // length of wire right behind a glider that it can't touch
const CRASH = 2; // head-to-head distance
const HOME = 4; // radius of a new zone

function nearSegment(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len)) : 0;
  return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy) < TOUCH;
}

export class Game {
  constructor(map = 0) {
    this.own = new Uint8Array(SIZE * SIZE);
    this.players = new Map();
    this.phase = 'lobby';
    this.ticksLeft = 0;
    this.events = [];
    this.winner = 0;
    this.setMap(map);
  }

  setMap(i) {
    this.mapIndex = i;
    this.map = MAPS[i];
    this.reachable = this.map.arena.slice();
    for (const [c] of this.map.strip) this.reachable[c] = 0;
    this.own.fill(0);
  }

  cell(x, y) { return Math.floor(y) * SIZE + Math.floor(x); }
  centre(c) { return [(c % SIZE) + 0.5, Math.floor(c / SIZE) + 0.5]; }

  // Anyone added during a round watches until the next one.
  addPlayer(id, level) {
    const p = { id, x: MID, y: MID, angle: 0, aim: 0, alive: false, boost: false, kills: 0, best: 0, out: 0, trail: [], fresh: [] };
    if (level) p.bot = { level };
    this.players.set(id, p);
    return p;
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.wipe(p);
    this.players.delete(id);
  }

  start(map = this.mapIndex) {
    this.setMap(map);
    for (const p of this.players.values()) {
      Object.assign(p, { alive: false, kills: 0, best: 0, out: 0, trail: [], fresh: [] });
      if (p.bot) p.bot = { level: p.bot.level };
    }
    for (const p of this.players.values()) this.spawn(p);
    this.phase = 'countdown';
    this.ticksLeft = COUNTDOWN;
    this.solo = this.players.size === 1;
    this.knockouts = 0;
    this.winner = 0;
  }

  spawn(p) {
    let best = { x: MID, y: MID, near: -1 };
    for (let i = 0; i < 300; i++) {
      const x = Math.random() * SIZE, y = Math.random() * SIZE;
      if (!this.map.inside(x, y, HOME + 4)) continue;
      let near = Infinity;
      for (const o of this.players.values()) if (o.alive) near = Math.min(near, Math.hypot(o.x - x, o.y - y));
      if (near > best.near) best = { x, y, near };
    }
    this.place(p, best.x, best.y, Math.atan2(MID - best.y, MID - best.x));
  }

  place(p, x, y, angle) {
    this.disk(x, y, HOME, (c) => { if (this.map.arena[c]) this.own[c] = p.id; });
    this.fillStrip();
    Object.assign(p, { x, y, angle, aim: angle, alive: true, boost: false, trail: [], fresh: [] });
  }

  disk(x, y, r, visit) {
    for (let cy = Math.max(0, Math.floor(y - r)); cy <= Math.min(SIZE - 1, y + r); cy++) {
      for (let cx = Math.max(0, Math.floor(x - r)); cx <= Math.min(SIZE - 1, x + r); cx++) {
        if (Math.hypot(cx + 0.5 - x, cy + 0.5 - y) <= r) visit(cy * SIZE + cx);
      }
    }
  }

  // Gliders can't reach the outermost cells, so those follow their neighbour.
  // Without this nobody could ever own 100% of a map.
  fillStrip() {
    for (const [c, from] of this.map.strip) this.own[c] = this.own[from];
  }

  steer(id, aim) {
    const p = this.players.get(id);
    if (p?.alive && !p.bot && Number.isFinite(aim)) p.aim = aim;
  }

  wipe(p) {
    p.trail = [];
    p.fresh = [];
    for (let c = 0; c < this.own.length; c++) if (this.own[c] === p.id) this.own[c] = 0;
  }

  kill(p, by) {
    if (!p.alive) return;
    this.wipe(p);
    p.alive = false;
    p.boost = false;
    p.out = ++this.knockouts;
    if (by && by !== p) by.kills++;
    this.events.push([p.id, by ? by.id : 0]);
  }

  isHome(p) { return this.own[this.cell(p.x, p.y)] === p.id; }

  move(p) {
    const diff = Math.atan2(Math.sin(p.aim - p.angle), Math.cos(p.aim - p.angle));
    p.angle += Math.max(-TURN, Math.min(TURN, diff));
    p.x += Math.cos(p.angle) * SPEED;
    p.y += Math.sin(p.angle) * SPEED;
    // Slide along the edge of the map instead of leaving it.
    const a = Math.atan2(p.y - MID, p.x - MID), max = this.map.rim(a) - 1;
    const d = Math.hypot(p.x - MID, p.y - MID);
    if (d > max) {
      p.x = MID + Math.cos(a) * max;
      p.y = MID + Math.sin(a) * max;
    }
    p.boost = d > max - 0.4;
  }

  touches(p, owner, self = p === owner) {
    const t = owner.trail;
    let i = t.length - 1;
    if (self) {
      let skipped = i >= 0 ? Math.hypot(p.x - t[i][0], p.y - t[i][1]) : 0;
      while (i > 0 && skipped < FRESH) { skipped += Math.hypot(t[i][0] - t[i - 1][0], t[i][1] - t[i - 1][1]); i--; }
    }
    for (; i > 0; i--) if (nearSegment(p.x, p.y, t[i], t[i - 1])) return true;
    return false;
  }

  step() {
    this.events = [];
    if (this.phase === 'countdown' && --this.ticksLeft <= 0) this.phase = 'playing';
    else if (this.phase === 'playing') {
      const live = this.living();
      for (const p of live) {
        p.fresh = [];
        if (p.bot) think(this, p);
      }
      this.advance(live);
      const fast = this.living().filter((p) => p.boost);
      if (fast.length) this.advance(fast);
      this.checkEnd();
    }
  }

  living() { return [...this.players.values()].filter((p) => p.alive); }

  advance(movers) {
    const live = this.living();
    const deaths = new Map(); // victim -> killer (null for a mutual crash)
    for (const p of movers) this.move(p);

    for (const p of movers) {
      for (const owner of live) {
        if (p === owner && (!RULES.ownWireKnocksOut || this.isHome(p))) continue;
        if (this.touches(p, owner)) deaths.set(owner, p);
      }
    }
    // Head-on: only a player inside their own zone survives.
    for (const a of live) {
      for (const b of live) {
        if (a === b || deaths.has(a) || this.isHome(a) || Math.hypot(a.x - b.x, a.y - b.y) > CRASH) continue;
        deaths.set(a, this.isHome(b) ? b : null);
      }
    }
    for (const [victim, by] of deaths) this.kill(victim, by);

    for (const p of movers) if (p.alive && p.trail.length && this.isHome(p)) this.capture(p);

    const counts = this.counts();
    for (const p of live) {
      if (!p.alive) continue;
      p.best = Math.max(p.best, counts[p.id]);
      if (!counts[p.id]) this.kill(p, this.players.get(this.own[this.cell(p.x, p.y)]));
      else if (!this.isHome(p)) {
        const last = p.trail.at(-1);
        if (!last || Math.hypot(p.x - last[0], p.y - last[1]) > 0.2) {
          const point = [+p.x.toFixed(2), +p.y.toFixed(2)];
          p.trail.push(point);
          p.fresh.push(point);
        }
      }
    }
  }

  // Last one standing wins. Taking 100% of the map gets there too, because
  // rivals with no land left are knocked out. Alone, 100% is the only goal.
  checkEnd() {
    const live = this.living();
    const done = this.solo
      ? !live.length || this.counts()[live[0].id] === this.map.area
      : live.length <= 1;
    if (done) this.finish(live[0]?.id ?? 0);
  }

  finish(winner = 0) {
    this.winner = winner;
    this.phase = 'over';
  }

  // The wire becomes land, then so does everything the outside can't reach.
  capture(p) {
    const n = SIZE;
    const blocked = this.own.map((o) => (o === p.id ? 1 : 0));
    for (const [x, y] of [...p.trail, [p.x, p.y]]) this.disk(x, y, 1.1, (c) => { blocked[c] = 1; });
    p.trail = [];
    p.fresh = [];
    const outside = new Uint8Array(n * n);
    const stack = [];
    const visit = (c) => { if (!outside[c] && !blocked[c]) { outside[c] = 1; stack.push(c); } };
    visit(0); // a corner, always outside the map
    while (stack.length) {
      const c = stack.pop(), x = c % n;
      if (x > 0) visit(c - 1);
      if (x < n - 1) visit(c + 1);
      if (c >= n) visit(c - n);
      if (c < n * (n - 1)) visit(c + n);
    }
    for (let c = 0; c < n * n; c++) if (this.map.arena[c] && !outside[c]) this.own[c] = p.id;
    this.fillStrip();
  }

  counts() {
    const out = new Array(256).fill(0);
    for (const o of this.own) out[o]++;
    return out;
  }
}
