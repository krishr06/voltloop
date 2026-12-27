// Bot steering. Each level differs in how far it roams, how often it thinks,
// how far ahead it looks, and whether it hunts rival wires.
const LEVELS = {
  easy: { every: 8, roam: [7, 13], look: 6, noise: 0.35, hunt: 0, caution: 0 },
  medium: { every: 4, roam: [11, 20], look: 12, noise: 0.12, hunt: 14, caution: 0.9 },
  hard: { every: 2, roam: [14, 26], look: 18, noise: 0, hunt: 30, caution: 1.4 },
};
const between = ([a, b]) => a + Math.random() * (b - a);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Easy and medium share the seats evenly. One hard bot joins from 5 bots up,
// so there are always more easy and more medium bots than hard ones.
export function dealLevels(n) {
  const hard = n >= 5 ? 1 : 0;
  const pair = Math.random() < 0.5 ? ['easy', 'medium'] : ['medium', 'easy'];
  const levels = Array.from({ length: n }, (_, i) => (i < hard ? 'hard' : pair[i % 2]));
  return levels.map((l) => [Math.random(), l]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
}

export function think(game, p) {
  const b = p.bot, cfg = LEVELS[b.level];
  b.wait = (b.wait ?? 0) - 1;
  if (b.wait > 0) return;
  b.wait = cfg.every;
  const want = decide(game, p, b, cfg) + (Math.random() - 0.5) * 2 * cfg.noise;
  p.aim = safest(game, p, want, cfg);
}

function decide(game, p, b, cfg) {
  const at = [p.x, p.y], out = p.trail.length;
  const to = (t) => Math.atan2(t[1] - p.y, t[0] - p.x);
  const rivals = [...game.players.values()].filter((o) => o !== p && o.alive);
  const home = out ? wayHome(game, p) : at;

  if (out && cfg.caution) {
    let danger = Infinity;
    for (const o of rivals) for (let i = 0; i < out; i += 2) danger = Math.min(danger, dist([o.x, o.y], p.trail[i]));
    if (danger < dist(at, home) * cfg.caution) b.phase = 'home';
  }
  if (cfg.hunt && b.phase !== 'home') {
    let prey = null, near = cfg.hunt;
    for (const o of rivals) for (let i = 0; i < o.trail.length; i += 2) {
      const d = dist(at, o.trail[i]);
      if (d < near) { near = d; prey = o.trail[i]; }
    }
    if (prey) return to(prey);
  }

  if (!out) {
    if (b.phase !== 'go' || !b.goal || dist(at, b.goal) < 2 || game.own[game.cell(...b.goal)] === p.id) {
      b.goal = pickGoal(game, p);
      b.phase = 'go';
      b.reach = between(cfg.roam);
      b.side = Math.random() < 0.5 ? 1 : -1;
    }
    return to(b.goal);
  }
  if (b.phase === 'go') {
    if (out === 1 || b.heading === undefined) b.heading = p.angle;
    if (out < b.reach) return b.heading;
    b.phase = 'side';
  }
  if (b.phase === 'side') {
    if (out < b.reach * 1.9) return b.heading + b.side * Math.PI / 2;
    b.phase = 'home';
  }
  return to(home);
}

// The closest unclaimed spot from a random sample.
function pickGoal(game, p) {
  const free = [];
  for (let c = 0; c < game.own.length; c++) if (game.reachable[c] && game.own[c] !== p.id) free.push(c);
  p.bot.heading = undefined;
  let best = null;
  for (let i = 0; i < 10 && free.length; i++) {
    const spot = game.centre(free[Math.floor(Math.random() * free.length)]);
    if (!best || dist([p.x, p.y], spot) < dist([p.x, p.y], best)) best = spot;
  }
  return best ?? [p.x, p.y];
}

// Nearest own land that can be reached without crossing the bot's own wire.
function wayHome(game, p) {
  const at = [p.x, p.y], cells = [];
  let nearest = null;
  for (let c = 0; c < game.own.length; c++) {
    if (game.own[c] !== p.id) continue;
    const spot = game.centre(c);
    cells.push(spot);
    if (!nearest || dist(at, spot) < dist(at, nearest)) nearest = spot;
  }
  if (!nearest) return at;
  let best = nearest, cost = Infinity;
  for (let i = 0; i < 24; i++) {
    const spot = i ? cells[Math.floor(Math.random() * cells.length)] : nearest;
    const d = dist(at, spot);
    if (d >= cost) continue;
    let blocked = false;
    for (let s = 2; s < d && !blocked; s += 1.5) {
      blocked = game.touches({ x: p.x + (spot[0] - p.x) * s / d, y: p.y + (spot[1] - p.y) * s / d }, p, true);
    }
    if (d + (blocked ? 80 : 0) < cost) { cost = d + (blocked ? 80 : 0); best = spot; }
  }
  return best;
}

// Try headings near the wanted one and keep the first that stays clear.
function safest(game, p, want, cfg) {
  let best = want, longest = -1;
  for (const turn of [0, 0.4, -0.4, 0.8, -0.8, 1.3, -1.3, 1.9, -1.9, 2.6, -2.6]) {
    const ghost = { x: p.x, y: p.y, angle: p.angle, aim: want + turn };
    let ok = 0;
    for (; ok < cfg.look; ok++) {
      game.move(ghost);
      if (game.isHome({ ...ghost, id: p.id })) { ok = cfg.look; break; }
      if (p.trail.length && game.touches(ghost, p, true)) break;
      if (cfg.caution && ok < 6 && [...game.players.values()].some((o) =>
        o !== p && o.alive && Math.hypot(o.x - ghost.x, o.y - ghost.y) < 3)) break;
    }
    if (ok > longest) { longest = ok; best = want + turn; }
    if (ok >= cfg.look) break;
  }
  return best;
}
