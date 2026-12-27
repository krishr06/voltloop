// Pure game rules: no networking or timers, so they can be tested directly.
export const SIZE = 64;
export const TICK_MS = 110;
export const ROUND_TICKS = Math.round(180_000 / TICK_MS);
export const COUNTDOWN_TICKS = Math.round(3_000 / TICK_MS);
export const RESPAWN_TICKS = Math.round(2_500 / TICK_MS);
const DX = [0, 1, 0, -1]; // up, right, down, left
const DY = [-1, 0, 1, 0];

export class Game {
  constructor(size = SIZE) {
    this.size = size;
    this.own = new Uint8Array(size * size);
    this.trail = new Uint8Array(size * size);
    this.players = new Map();
    this.phase = 'lobby';
    this.ticksLeft = 0;
    this.events = [];
  }

  addPlayer(id) {
    const p = { id, x: 0, y: 0, dir: 0, queue: [], alive: false, respawn: 0, kills: 0, trail: [] };
    this.players.set(id, p);
    if (this.phase === 'playing' || this.phase === 'countdown') this.spawn(p);
    return p;
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.wipe(p);
    this.players.delete(id);
  }

  start() {
    this.own.fill(0);
    this.trail.fill(0);
    for (const p of this.players.values()) {
      p.alive = false;
      p.kills = 0;
      p.trail = [];
    }
    for (const p of this.players.values()) this.spawn(p);
    this.phase = 'countdown';
    this.ticksLeft = COUNTDOWN_TICKS;
  }

  spawn(p) {
    const n = this.size;
    let best = null;
    for (let i = 0; i < 200; i++) {
      const x = 3 + Math.floor(Math.random() * (n - 6));
      const y = 3 + Math.floor(Math.random() * (n - 6));
      let score = 0;
      for (let yy = y - 2; yy <= y + 2; yy++) {
        for (let xx = x - 2; xx <= x + 2; xx++) {
          const c = yy * n + xx;
          if (this.trail[c]) score -= 1000;
          if (this.own[c]) score -= 20;
        }
      }
      let near = 24;
      for (const o of this.players.values()) {
        if (o !== p && o.alive) near = Math.min(near, Math.abs(o.x - x) + Math.abs(o.y - y));
      }
      score += near;
      if (!best || score > best.score) best = { x, y, score };
    }
    this.place(p, best.x, best.y);
  }

  place(p, x, y) {
    const n = this.size;
    for (let yy = y - 1; yy <= y + 1; yy++) {
      for (let xx = x - 1; xx <= x + 1; xx++) this.own[yy * n + xx] = p.id;
    }
    const cx = n / 2 - x, cy = n / 2 - y;
    p.dir = Math.abs(cx) > Math.abs(cy) ? (cx > 0 ? 1 : 3) : (cy > 0 ? 2 : 0);
    Object.assign(p, { x, y, queue: [], alive: true, trail: [] });
  }

  steer(id, dir) {
    const p = this.players.get(id);
    if (!p || !p.alive || ![0, 1, 2, 3].includes(dir)) return;
    const last = p.queue.length ? p.queue.at(-1) : p.dir;
    if (dir !== last && p.queue.length < 3) p.queue.push(dir);
  }

  clearTrail(p) {
    for (const c of p.trail) if (this.trail[c] === p.id) this.trail[c] = 0;
    p.trail = [];
  }

  wipe(p) {
    this.clearTrail(p);
    for (let c = 0; c < this.own.length; c++) if (this.own[c] === p.id) this.own[c] = 0;
  }

  kill(p, by) {
    if (!p.alive) return;
    this.wipe(p);
    p.alive = false;
    p.respawn = RESPAWN_TICKS;
    if (by && by !== p) by.kills++;
    this.events.push([p.id, by ? by.id : 0]);
  }

  step() {
    this.events = [];
    if (this.phase !== 'playing' && this.phase !== 'countdown') return;
    this.ticksLeft--;
    if (this.phase === 'countdown') {
      if (this.ticksLeft <= 0) {
        this.phase = 'playing';
        this.ticksLeft = ROUND_TICKS;
      }
      return;
    }

    const n = this.size;
    const live = [...this.players.values()].filter((p) => p.alive);
    const deaths = new Map(); // victim -> killer (null for a mutual crash)

    for (const p of live) {
      while (p.queue.length) {
        const d = p.queue.shift();
        if (d === p.dir || (p.trail.length && d === (p.dir + 2) % 4)) continue;
        p.dir = d;
        break;
      }
      const x = p.x + DX[p.dir], y = p.y + DY[p.dir];
      p.moved = x >= 0 && y >= 0 && x < n && y < n;
      if (p.moved) { p.x = x; p.y = y; }
    }

    // Cutting a trail, your own included.
    for (const p of live) {
      const hit = p.moved && this.players.get(this.trail[p.y * n + p.x]);
      if (hit) deaths.set(hit, p);
    }
    // Head-on: only a player standing on their own land survives.
    for (const a of live) {
      for (const b of live) {
        if (a === b || a.x !== b.x || a.y !== b.y || deaths.has(a)) continue;
        if (this.own[a.y * n + a.x] !== a.id) {
          deaths.set(a, this.own[b.y * n + b.x] === b.id ? b : null);
        }
      }
    }
    for (const [victim, by] of deaths) this.kill(victim, by);

    for (const p of live) {
      if (p.alive && p.trail.length && this.own[p.y * n + p.x] === p.id) this.capture(p);
    }

    const counts = this.counts();
    for (const p of live) {
      if (!p.alive) continue;
      if (!counts[p.id]) {
        this.kill(p, this.players.get(this.own[p.y * n + p.x]));
        continue;
      }
      const c = p.y * n + p.x;
      if (this.own[c] !== p.id && this.trail[c] !== p.id) {
        this.trail[c] = p.id;
        p.trail.push(c);
      }
    }

    for (const p of this.players.values()) {
      if (!p.alive && !live.includes(p) && --p.respawn <= 0) this.spawn(p);
    }
    if (this.ticksLeft <= 0) this.phase = 'over';
  }

  // The trail becomes land, then everything the outside can't reach does too.
  capture(p) {
    const n = this.size, own = this.own;
    for (const c of p.trail) own[c] = p.id;
    this.clearTrail(p);
    const outside = new Uint8Array(n * n);
    const stack = [];
    const visit = (c) => {
      if (!outside[c] && own[c] !== p.id) { outside[c] = 1; stack.push(c); }
    };
    for (let i = 0; i < n; i++) {
      visit(i); visit((n - 1) * n + i); visit(i * n); visit(i * n + n - 1);
    }
    while (stack.length) {
      const c = stack.pop(), x = c % n;
      if (x > 0) visit(c - 1);
      if (x < n - 1) visit(c + 1);
      if (c >= n) visit(c - n);
      if (c < n * (n - 1)) visit(c + n);
    }
    for (let c = 0; c < own.length; c++) if (!outside[c]) own[c] = p.id;
  }

  counts() {
    const out = new Array(256).fill(0);
    for (const o of this.own) out[o]++;
    return out;
  }
}
