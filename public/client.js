'use strict';
const $ = (id) => document.getElementById(id);
const COLORS = ['', '#f28c0f', '#0aa596', '#ec3b74', '#7a55e8', '#6aa51c',
  '#2b7de0', '#cf3329', '#94603a', '#c23fc4', '#bd9b00', '#5b6b82']; // 1-5 people, 6-11 bots;
const store = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { /* storage blocked */ } },
};

let ws, me = 0, room = null, phase = '', left = 0, maps = [];
let size = 128, tickMs = 50, area = 1, own = new Uint8Array(size * size), counts = [];
let zones = [], arenaPath = null; // smooth outlines, in land cells
let retry = 0;
const units = new Map(); // id -> { x, y, fx, fy, tx, ty, at, heading, angle, alive, kills, trail }
const bursts = [];

/* ---------- connection ---------- */
function connect(first) {
  $('error').textContent = '';
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
  ws = sock;
  sock.onopen = () => { retry = 0; sock.send(JSON.stringify(first)); };
  sock.onmessage = (e) => { if (ws === sock) receive(JSON.parse(e.data)); };
  sock.onclose = (e) => {
    if (ws !== sock) return;
    if (e.code === 4001) return goHome('This room was opened in another tab.');
    const token = store.get('token'), code = store.get('room');
    if (token && code && retry < 8) {
      retry++;
      notice('Reconnecting…');
      setTimeout(() => { if (ws === sock) connect({ t: 'join', code, token, name: $('name').value }); }, 600 * retry);
    } else goHome('The connection to the server was lost.');
  };
}
const tell = (m) => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };

function goHome(msg = '') {
  store.set('token', null);
  store.set('room', null);
  const old = ws;
  ws = null;
  old?.close();
  room = null; me = 0; phase = ''; retry = 0;
  units.clear();
  own.fill(0);
  zones = [];
  notice('');
  $('error').textContent = msg;
  screens();
}

function receive(m) {
  if (m.t === 'error') goHome(m.msg);
  else if (m.t === 'you') {
    me = m.id;
    maps = m.maps;
    buildSetup(m.maxBots);
    store.set('token', m.token);
    store.set('room', m.code);
    history.replaceState(null, '', `?room=${m.code}`);
    notice('');
  } else if (m.t === 'room') {
    room = m;
    phase = m.phase;
    for (const id of units.keys()) if (!m.players.some((p) => p.id === id)) units.delete(id);
    screens();
  } else if (m.t === 'full') {
    size = m.size; tickMs = m.tick; area = m.area;
    arenaPath = new Path2D();
    maps[m.map].rim.forEach((r, i) => arenaPath.lineTo(size / 2 + Math.cos(i * Math.PI / 90) * r, size / 2 + Math.sin(i * Math.PI / 90) * r));
    arenaPath.closePath();
    own = Uint8Array.from(m.own);
    traceZones();
    units.clear();
    apply(m.s);
    for (const [id, t] of m.trails) if (units.has(id)) units.get(id).trail = t;
    refresh();
  } else if (m.t === 's') {
    for (let i = 0; i < m.o.length; i += 2) own[m.o[i]] = m.o[i + 1];
    if (m.o.length) traceZones();
    apply(m.s);
    for (const [victim, by] of m.ev) knockedOut(victim, by);
    refresh();
  }
}

function apply(s) {
  phase = s.phase; left = s.left;
  const now = performance.now();
  for (const [id, x, y, heading, alive, kills, len, fresh, best, out] of s.p) {
    let u = units.get(id);
    if (!u) units.set(id, u = { x, y, trail: [], angle: heading, alive: false });
    const jump = !u.alive || Math.abs(u.x - x) + Math.abs(u.y - y) > 8;
    if (jump && alive) { u.x = x; u.y = y; u.angle = heading; }
    u.fx = u.x; u.fy = u.y; u.tx = x; u.ty = y; u.at = now;
    u.heading = heading; u.alive = !!alive; u.boost = alive === 2; u.kills = kills; u.best = best; u.out = out;
    if (len === fresh.length) u.trail = fresh;
    else if (len > u.trail.length) u.trail.push(...fresh);
  }
}

/* ---------- interface ---------- */
const nameOf = (id) => room?.players.find((p) => p.id === id)?.name ?? 'Someone';
const share = (cells) => `${(Math.floor(cells / area * 1000) / 10).toFixed(1)}%`; // rounds down: 100% means all of it
const percent = (id) => share(counts[id] || 0);
const living = () => room.players.filter((p) => units.get(p.id)?.alive);
const inRound = () => phase === 'playing' || phase === 'countdown';

function notice(text) { $('notice').textContent = text; $('notice').hidden = !text; }

function row(p, value) {
  const li = document.createElement('li');
  const chip = document.createElement('i'), name = document.createElement('span'), b = document.createElement('b');
  chip.className = 'chip';
  chip.style.background = COLORS[p.id];
  name.textContent = p.name + (p.level ? ` (${p.level})` : '') + (p.online ? '' : ' (away)');
  b.textContent = value;
  if (p.id === me) li.className = 'me';
  li.append(chip, name, b);
  return li;
}
const ranked = () => [...room.players].sort((a, b) => (counts[b.id] || 0) - (counts[a.id] || 0));

function screens() {
  $('home').hidden = !!room;
  $('lobby').hidden = !room || inRound();
  $('hud').hidden = !room || !inRound();
  if (!room || inRound()) return;
  const over = phase === 'over';
  countLand();
  const place = (p) => { const u = units.get(p.id); return p.id === room.winner ? 1e6 : u?.alive ? 1e5 : u?.out ?? 0; };
  const order = over ? [...room.players].sort((a, b) => place(b) - place(a)) : room.players.filter((p) => !p.level);
  if (over) {
    notice('');
    $('lobbyTitle').textContent = room.winner === me ? 'You win the round'
      : room.winner ? `${nameOf(room.winner)} wins the round` : 'Round over, no winner';
  } else $('lobbyTitle').textContent = 'Room code';
  $('bigCode').textContent = room.code;
  $('roster').replaceChildren(...order.map((p) => row(p, over
    ? `best ${share(units.get(p.id)?.best ?? 0)}, ${units.get(p.id)?.kills ?? 0} KO`
    : [p.id === room.host && 'host', p.id === me && 'you'].filter(Boolean).join(', '))));
  const host = room.host === me;
  $('start').hidden = !host;
  $('start').textContent = over ? 'Play again' : room.players.length > 1 || room.setup.bots ? 'Start round' : 'Practise alone';
  $('setup').hidden = !host;
  $('bots').value = room.setup.bots;
  for (const b of $('maps').children) b.setAttribute('aria-pressed', +b.dataset.map === room.setup.map);
  const n = room.setup.bots;
  $('waiting').textContent = host ? '' : `Map: ${maps[room.setup.map]?.name ?? 'random'}, ${n === 1 ? '1 bot' : `${n} bots`}. Waiting for ${nameOf(room.host)} to start.`;
}

function buildSetup(maxBots) {
  $('bots').replaceChildren(...Array.from({ length: maxBots + 1 }, (_, i) => new Option(i ? `${i} (${i < 5 ? 'easy and medium' : 'easy, medium and 1 hard'})` : 'No bots', i)));
  $('maps').replaceChildren(...[-1, ...maps.keys()].map((i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.map = i;
    const points = i < 0 ? '' : maps[i].rim.map((r, k) => `${64 + r * Math.cos(k * Math.PI / 90)},${64 + r * Math.sin(k * Math.PI / 90)}`).join(' ');
    b.innerHTML = `<svg viewBox="0 0 128 128" aria-hidden="true">${i < 0 ? '<text x="64" y="90">?</text>' : `<polygon points="${points}"/>`}</svg>`;
    b.append(i < 0 ? 'Random' : maps[i].name);
    b.onclick = () => tell({ t: 'setup', map: i });
    return b;
  }));
}
$('bots').onchange = () => tell({ t: 'setup', bots: +$('bots').value });

function countLand() {
  counts = new Array(COLORS.length).fill(0);
  for (const o of own) counts[o]++;
}

function refresh() {
  countLand();
  if (!room || !inRound()) return;
  const secs = Math.max(0, Math.ceil(left / 1000));
  const alive = living(), watched = spectated();
  $('clock').textContent = `${alive.length} left`;
  $('scores').replaceChildren(...ranked().filter((p, i) => p.id === me || (i < 6 && alive.includes(p)))
    .map((p) => row(p, alive.includes(p) ? percent(p.id) : 'out')));
  $('end').hidden = room.host !== me || phase !== 'playing' || alive.some((p) => !p.level);
  if (phase === 'countdown') notice(`Starting in ${Math.max(1, secs)}`);
  else notice(watched ? `You're out. Watching ${nameOf(watched)}` : '');
  drawMap();
}

// Once out, follow whoever holds the most land.
function spectated() {
  if (!room || units.get(me)?.alive) return 0;
  return ranked().find((p) => units.get(p.id)?.alive)?.id ?? 0;
}

function knockedOut(victim, by) {
  const u = units.get(victim);
  if (u) bursts.push({ x: u.x, y: u.y, color: COLORS[victim], at: performance.now() });
  const line = document.createElement('div');
  line.textContent = by === victim ? `${nameOf(victim)} touched their own wire`
    : by ? `${nameOf(by)} cut off ${nameOf(victim)}` : `${nameOf(victim)} crashed`;
  $('feed').append(line);
  while ($('feed').children.length > 4) $('feed').firstChild.remove();
  setTimeout(() => line.remove(), 4000);
}

function enter(first) {
  try { localStorage.setItem('name', $('name').value); } catch { /* storage blocked */ }
  connect({ ...first, name: $('name').value });
}
$('create').onclick = () => enter({ t: 'create' });
$('form').onsubmit = (e) => {
  e.preventDefault();
  const code = $('code').value.trim().toUpperCase();
  if (code.length !== 4) { $('error').textContent = 'Room codes have 4 letters.'; $('code').focus(); return; }
  enter({ t: 'join', code });
};
$('start').onclick = () => tell({ t: 'start' });
$('end').onclick = () => tell({ t: 'end' });
$('leave').onclick = () => { tell({ t: 'leave' }); history.replaceState(null, '', '/'); goHome(); };
$('copy').onclick = async () => {
  const link = `${location.origin}/?room=${room.code}`;
  try { await navigator.clipboard.writeText(link); $('copy').textContent = 'Link copied'; }
  catch { prompt('Copy this link', link); }
  setTimeout(() => { $('copy').textContent = 'Copy invite link'; }, 1800);
};

/* ---------- steering ---------- */
let aim = null, sentAim = null;
setInterval(() => {
  if (!inRound() || aim === null || aim === sentAim) return;
  tell({ t: 'a', a: +aim.toFixed(3) });
  sentAim = aim;
}, 40);

const KEYS = { ArrowUp: [0, -1], KeyW: [0, -1], ArrowRight: [1, 0], KeyD: [1, 0], ArrowDown: [0, 1], KeyS: [0, 1], ArrowLeft: [-1, 0], KeyA: [-1, 0] };
const held = new Set();
addEventListener('keydown', (e) => {
  if (!(e.code in KEYS) || !inRound()) return;
  e.preventDefault();
  held.add(e.code);
  keyAim();
});
addEventListener('keyup', (e) => { if (held.delete(e.code)) keyAim(); });
addEventListener('blur', () => held.clear());
function keyAim() {
  let x = 0, y = 0;
  for (const k of held) { x += KEYS[k][0]; y += KEYS[k][1]; }
  if (x || y) aim = Math.atan2(y, x);
}

// Mouse: fly towards the pointer. Touch: drag anywhere, like a joystick.
const arena = $('arena');
let touch = null;
arena.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') touch = { x: e.clientX, y: e.clientY }; });
arena.addEventListener('pointermove', (e) => {
  const from = e.pointerType === 'mouse' ? { x: innerWidth / 2, y: innerHeight / 2 } : touch;
  if (!from) return;
  const dx = e.clientX - from.x, dy = e.clientY - from.y, d = Math.hypot(dx, dy);
  if (d < 14) return;
  aim = Math.atan2(dy, dx);
  if (touch && d > 50) touch = { x: e.clientX - dx / d * 50, y: e.clientY - dy / d * 50 };
});
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { touch = null; });

/* ---------- zone outlines ---------- */
// Walk the edge of each zone, then relax the corners into smooth curves.
function traceZones() {
  const edges = COLORS.map(() => new Map()); // corner -> next corners
  const n = size, V = n + 1;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, o = own[i];
    if (!o) continue;
    const a = y * V + x, b = a + 1, d = a + V, c = d + 1;
    const add = (from, to) => { const l = edges[o].get(from); l ? l.push(to) : edges[o].set(from, [to]); };
    if (y === 0 || own[i - n] !== o) add(a, b);
    if (x === n - 1 || own[i + 1] !== o) add(b, c);
    if (y === n - 1 || own[i + n] !== o) add(c, d);
    if (x === 0 || own[i - 1] !== o) add(d, a);
  }
  zones = edges.map((map) => {
    const path = new Path2D();
    while (map.size) {
      const start = map.keys().next().value;
      let at = start, loop = [];
      do {
        loop.push([at % V, Math.floor(at / V)]);
        const next = map.get(at), to = next.pop();
        if (!next.length) map.delete(at);
        at = to;
      } while (at !== start);
      for (let pass = 0; pass < 4; pass++) {
        const l = loop.length;
        loop = loop.map((p, i) => {
          const q = loop[(i + l - 1) % l], r = loop[(i + 1) % l];
          return [(q[0] + 2 * p[0] + r[0]) / 4, (q[1] + 2 * p[1] + r[1]) / 4];
        });
      }
      const l = loop.length, mid = (i) => [(loop[i % l][0] + loop[(i + 1) % l][0]) / 2, (loop[i % l][1] + loop[(i + 1) % l][1]) / 2];
      path.moveTo(...mid(0));
      for (let i = 1; i <= l; i++) path.quadraticCurveTo(...loop[i % l], ...mid(i));
      path.closePath();
    }
    return path;
  });
}

/* ---------- drawing ---------- */
const g = arena.getContext('2d');
let W = 0, H = 0, cell = 12, dpr = 1, motifs, dots;
const cam = { x: 64, y: 64 };

function resize() {
  dpr = Math.min(devicePixelRatio || 1, 2);
  W = arena.width = Math.round(innerWidth * dpr);
  H = arena.height = Math.round(innerHeight * dpr);
  cell = Math.max(10 * dpr, Math.min(20 * dpr, Math.max(W, H) / 76));
}

function tile(cells, draw) {
  const t = document.createElement('canvas'), k = t.getContext('2d');
  t.width = t.height = 96;
  draw(k);
  const pattern = g.createPattern(t, 'repeat');
  pattern.setTransform(new DOMMatrix().scale(cells / 96));
  return pattern;
}
dots = tile(4, (k) => { k.fillStyle = '#c9d2ee'; k.beginPath(); k.arc(48, 48, 6, 0, 7); k.fill(); });
// Each zone has its own motif, so colour is never the only cue.
motifs = COLORS.map((color, id) => id && tile(4, (k) => {
  k.fillStyle = color; k.fillRect(0, 0, 96, 96);
  k.fillStyle = 'rgba(255,255,255,.42)'; k.fillRect(0, 0, 96, 96);
  k.strokeStyle = color; k.lineWidth = 8; k.globalAlpha = .6; k.lineCap = 'round';
  k.beginPath();
  const kind = (id - 1) % 5 + 1;
  if (kind === 1) for (const o of [-96, 0, 96]) { k.moveTo(o - 9, 105); k.lineTo(o + 105, -9); }
  else if (kind === 2) k.arc(48, 48, 20, 0, 7);
  else if (kind === 3) { k.moveTo(48, 28); k.lineTo(48, 68); k.moveTo(28, 48); k.lineTo(68, 48); }
  else if (kind === 4) for (let x = -4; x <= 100; x += 4) k.lineTo(x, 48 + 16 * Math.sin(x / 96 * 2 * Math.PI));
  else { k.moveTo(48, 26); k.lineTo(68, 62); k.lineTo(28, 62); k.closePath(); }
  k.stroke();
}));

const mapCanvas = $('map'), mg = mapCanvas.getContext('2d');
function drawMap() {
  const px = 256;
  if (mapCanvas.width !== px) mapCanvas.width = mapCanvas.height = px;
  mg.setTransform(1, 0, 0, 1, 0, 0);
  mg.clearRect(0, 0, px, px);
  mg.scale(px / size, px / size);
  mg.fillStyle = '#fff'; mg.fill(arenaPath);
  zones.forEach((z, id) => { if (id) { mg.fillStyle = COLORS[id]; mg.fill(z); } });
  mg.strokeStyle = '#8e9bc9'; mg.lineWidth = 1.5; mg.stroke(arenaPath);
  for (const [id, u] of units) {
    if (!u.alive) continue;
    mg.beginPath(); mg.arc(u.tx, u.ty, id === me ? 4 : 3, 0, 7);
    mg.fillStyle = id === me ? '#1d2447' : COLORS[id]; mg.fill();
    mg.strokeStyle = '#fff'; mg.stroke();
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  for (const u of units.values()) {
    const a = Math.min(1, (now - u.at) / (tickMs * 1.6)); // a little slack hides network jitter
    u.x = u.fx + (u.tx - u.fx) * a;
    u.y = u.fy + (u.ty - u.fy) * a;
    const turn = u.heading - u.angle;
    u.angle += Math.atan2(Math.sin(turn), Math.cos(turn)) * .3;
  }
  const mine = units.get(me), target = mine?.alive ? mine : units.get(spectated());
  if (target) {
    const ease = target === mine ? 1 : .08;
    cam.x += (target.x - cam.x) * ease; cam.y += (target.y - cam.y) * ease;
  }

  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#cdd5ee';
  g.fillRect(0, 0, W, H);
  if (!arenaPath) return;
  g.setTransform(cell, 0, 0, cell, W / 2 - cam.x * cell, H / 2 - cam.y * cell);
  g.lineJoin = g.lineCap = 'round';
  g.fillStyle = '#f3f6ff'; g.fill(arenaPath);
  g.fillStyle = dots; g.fill(arenaPath);

  g.save();
  g.clip(arenaPath);
  zones.forEach((z, id) => {
    if (!id) return;
    g.fillStyle = motifs[id]; g.fill(z);
    g.strokeStyle = COLORS[id]; g.lineWidth = .45; g.stroke(z);
  });
  g.restore();
  g.strokeStyle = '#8e9bc9'; g.lineWidth = .7; g.stroke(arenaPath);

  for (const [id, u] of units) {
    if (!u.alive || !u.trail.length) continue;
    g.beginPath();
    for (let i = 0; i < Math.max(1, u.trail.length - 2); i++) g.lineTo(...u.trail[i]);
    g.lineTo(u.x, u.y);
    g.strokeStyle = COLORS[id];
    g.globalAlpha = .28; g.lineWidth = 1.9; g.stroke();
    g.globalAlpha = 1; g.lineWidth = .9; g.stroke();
    g.strokeStyle = '#fff'; g.lineWidth = .25; g.stroke();
  }
  for (const [id, u] of units) if (u.alive) glider(id, u);

  for (let i = bursts.length - 1; i >= 0; i--) {
    const b = bursts[i], a = Math.max(0, (now - b.at) / 500);
    if (a >= 1) { bursts.splice(i, 1); continue; }
    g.globalAlpha = 1 - a;
    g.strokeStyle = b.color; g.lineWidth = .5;
    g.beginPath(); g.arc(b.x, b.y, 1 + a * 6, 0, 7); g.stroke();
    g.globalAlpha = 1;
  }
}

function glider(id, u) {
  g.save();
  g.translate(u.x, u.y);
  g.save();
  g.rotate(u.angle);
  if (u.boost) { // double speed on the edge
    g.strokeStyle = COLORS[id]; g.lineWidth = .35;
    g.beginPath();
    for (const y of [-1.5, 0, 1.5]) { g.moveTo(-2.2, y); g.lineTo(-4.6, y); }
    g.stroke();
  }
  g.beginPath();
  g.moveTo(1.9, 0);
  g.quadraticCurveTo(.4, 1.1, -1.4, 1.6);
  g.quadraticCurveTo(-.7, 0, -1.4, -1.6);
  g.quadraticCurveTo(.4, -1.1, 1.9, 0);
  g.closePath();
  g.strokeStyle = '#1d2447'; g.lineWidth = .7; g.stroke();
  g.fillStyle = COLORS[id]; g.fill();
  g.fillStyle = '#fff';
  g.beginPath(); g.arc(.2, 0, .42, 0, 7); g.fill();
  g.restore();
  g.scale(dpr / cell, dpr / cell);
  g.font = '700 13px "Avenir Next", "Segoe UI", sans-serif';
  g.textAlign = 'center';
  g.lineWidth = 4; g.strokeStyle = '#fff'; g.fillStyle = '#1d2447';
  const y = -2.4 * cell / dpr - 4;
  g.strokeText(nameOf(id), 0, y);
  g.fillText(nameOf(id), 0, y);
  g.restore();
}

/* ---------- start-up ---------- */
addEventListener('resize', resize);
resize();
try { $('name').value = localStorage.getItem('name') || ''; } catch { /* storage blocked */ }
const invited = (new URLSearchParams(location.search).get('room') || '').toUpperCase().slice(0, 4);
$('code').value = invited;
if (store.get('token') && store.get('room') && (!invited || invited === store.get('room'))) {
  connect({ t: 'join', code: store.get('room'), token: store.get('token'), name: $('name').value });
}
requestAnimationFrame(frame);
