'use strict';
const $ = (id) => document.getElementById(id);
const COLORS = ['', '#ffb238', '#3fd6c1', '#ff5f8a', '#9d86ff', '#a6dc46'];
const store = {
  get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { /* storage blocked */ } },
};

let ws, me = 0, room = null, phase = '', left = 0;
let size = 64, tickMs = 110, own = new Uint8Array(size * size), counts = [];
let retry = 0;
const units = new Map(); // id -> { x, y, fx, fy, tx, ty, at, dir, angle, alive, kills, trail }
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
  notice('');
  $('error').textContent = msg;
  screens();
}

function receive(m) {
  if (m.t === 'error') goHome(m.msg);
  else if (m.t === 'you') {
    me = m.id;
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
    size = m.size; tickMs = m.tick;
    own = Uint8Array.from(m.own);
    units.clear();
    apply(m.s);
    for (const [id, t] of m.trails) if (units.has(id)) units.get(id).trail = t;
    refresh();
  } else if (m.t === 's') {
    for (let i = 0; i < m.o.length; i += 2) own[m.o[i]] = m.o[i + 1];
    apply(m.s);
    for (const [victim, by] of m.ev) knockedOut(victim, by);
    refresh();
  }
}

function apply(s) {
  phase = s.phase; left = s.left;
  const now = performance.now();
  for (const [id, x, y, dir, alive, kills, len, last] of s.p) {
    let u = units.get(id);
    if (!u) units.set(id, u = { x, y, trail: [], angle: dir * Math.PI / 2, alive: false });
    const jump = !u.alive || Math.abs(u.x - x) + Math.abs(u.y - y) > 3;
    if (jump && alive) { u.x = x; u.y = y; u.angle = dir * Math.PI / 2; }
    u.fx = u.x; u.fy = u.y; u.tx = x; u.ty = y; u.at = now;
    u.dir = dir; u.alive = !!alive; u.kills = kills;
    if (!len) u.trail = [];
    else if (len === u.trail.length + 1) u.trail.push(last);
  }
}

/* ---------- interface ---------- */
const nameOf = (id) => room?.players.find((p) => p.id === id)?.name ?? 'Someone';
const percent = (id) => `${((counts[id] || 0) / own.length * 100).toFixed(1)}%`;
const inRound = () => phase === 'playing' || phase === 'countdown';

function notice(text) { $('notice').textContent = text; $('notice').hidden = !text; }

function row(p, value) {
  const li = document.createElement('li');
  const chip = document.createElement('i'), name = document.createElement('span'), b = document.createElement('b');
  chip.className = 'chip';
  chip.style.background = COLORS[p.id];
  name.textContent = p.name + (p.online ? '' : ' (away)');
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
  const order = over ? ranked() : room.players;
  if (over) {
    notice('');
    const top = order[0], tie = order[1] && counts[top.id] === counts[order[1].id];
    $('lobbyTitle').textContent = tie ? "It's a tie" : top.id === me ? 'You win the round' : `${top.name} wins the round`;
  } else $('lobbyTitle').textContent = 'Room code';
  $('bigCode').textContent = room.code;
  $('roster').replaceChildren(...order.map((p) => row(p, over
    ? `${percent(p.id)}, ${units.get(p.id)?.kills ?? 0} KO`
    : [p.id === room.host && 'host', p.id === me && 'you'].filter(Boolean).join(', '))));
  const host = room.host === me;
  $('start').hidden = !host;
  $('start').textContent = over ? 'Play again' : room.players.length > 1 ? 'Start round' : 'Practise alone';
  $('waiting').textContent = host ? '' : `Waiting for ${nameOf(room.host)} to start.`;
}

function countLand() {
  counts = new Array(8).fill(0);
  for (const o of own) counts[o]++;
}

function refresh() {
  countLand();
  if (!room || !inRound()) return;
  const secs = Math.max(0, Math.ceil(left / 1000));
  $('clock').textContent = phase === 'countdown' ? '3:00' : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  $('scores').replaceChildren(...ranked().map((p) => row(p, percent(p.id))));
  if (phase === 'countdown') notice(`Starting in ${Math.max(1, secs)}`);
  else notice(units.get(me)?.alive === false ? 'Wire cut. Back in a moment' : '');
  drawMap();
}

function knockedOut(victim, by) {
  const u = units.get(victim);
  if (u) bursts.push({ x: u.x, y: u.y, color: COLORS[victim], at: performance.now() });
  const line = document.createElement('div');
  line.textContent = by === victim ? `${nameOf(victim)} crossed their own wire`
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
$('leave').onclick = () => { tell({ t: 'leave' }); history.replaceState(null, '', '/'); goHome(); };
$('copy').onclick = async () => {
  const link = `${location.origin}/?room=${room.code}`;
  try { await navigator.clipboard.writeText(link); $('copy').textContent = 'Link copied'; }
  catch { prompt('Copy this link', link); }
  setTimeout(() => { $('copy').textContent = 'Copy invite link'; }, 1800);
};

/* ---------- steering ---------- */
const KEYS = { ArrowUp: 0, KeyW: 0, ArrowRight: 1, KeyD: 1, ArrowDown: 2, KeyS: 2, ArrowLeft: 3, KeyA: 3 };
addEventListener('keydown', (e) => {
  if (!(e.code in KEYS) || !inRound()) return;
  e.preventDefault();
  if (!e.repeat) tell({ t: 'd', d: KEYS[e.code] });
});
let touch = null;
const arena = $('arena');
arena.addEventListener('pointerdown', (e) => { touch = { x: e.clientX, y: e.clientY }; });
arena.addEventListener('pointermove', (e) => {
  if (!touch) return;
  const dx = e.clientX - touch.x, dy = e.clientY - touch.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
  tell({ t: 'd', d: Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0) });
  touch = { x: e.clientX, y: e.clientY };
});
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => { touch = null; });

/* ---------- drawing ---------- */
const g = arena.getContext('2d');
let W = 0, H = 0, cell = 24, dpr = 1, tiles = [];
const cam = { x: 32, y: 32 };

function resize() {
  dpr = Math.min(devicePixelRatio || 1, 2);
  W = arena.width = Math.round(innerWidth * dpr);
  H = arena.height = Math.round(innerHeight * dpr);
  cell = Math.round(Math.max(18 * dpr, Math.min(40 * dpr, Math.max(W, H) / 38)));
  tiles = COLORS.map((c, i) => (i ? makeTile(c, i) : null));
}

// Each zone has its own circuit motif, so colour is never the only cue.
function makeTile(color, id) {
  const t = document.createElement('canvas'), s = cell, k = t.getContext('2d');
  t.width = t.height = s;
  k.fillStyle = '#171326'; k.fillRect(0, 0, s, s);
  k.globalAlpha = .5; k.fillStyle = color; k.fillRect(0, 0, s, s);
  k.globalAlpha = .75; k.strokeStyle = color; k.lineWidth = Math.max(1, s * .07);
  const line = (...p) => { k.beginPath(); for (let i = 0; i < p.length; i += 2) k.lineTo(p[i] * s, p[i + 1] * s); k.stroke(); };
  if (id === 1) line(0, 1, 1, 0);
  else if (id === 2) { k.beginPath(); k.arc(s / 2, s / 2, s * .2, 0, 7); k.stroke(); }
  else if (id === 3) { line(.5, .25, .5, .75); line(.25, .5, .75, .5); }
  else if (id === 4) line(0, .5, 1, .5);
  else line(0, .65, .5, .35, 1, .65);
  return t;
}

const mapCanvas = $('map'), mg = mapCanvas.getContext('2d');
const RGB = COLORS.map((c) => (c ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : [30, 26, 46]));
function drawMap() {
  if (mapCanvas.width !== size) mapCanvas.width = mapCanvas.height = size;
  const img = mg.createImageData(size, size);
  for (let i = 0; i < own.length; i++) {
    const c = RGB[own[i]], f = own[i] ? .65 : 1;
    img.data.set([c[0] * f, c[1] * f, c[2] * f, 255], i * 4);
  }
  mg.putImageData(img, 0, 0);
  for (const [id, u] of units) {
    if (!u.alive) continue;
    mg.fillStyle = id === me ? '#fff' : COLORS[id];
    mg.fillRect(u.tx - 1, u.ty - 1, 3, 3);
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  for (const u of units.values()) {
    const a = Math.min(1, (now - u.at) / tickMs);
    u.x = u.fx + (u.tx - u.fx) * a;
    u.y = u.fy + (u.ty - u.fy) * a;
    const turn = u.dir * Math.PI / 2 - u.angle;
    u.angle += Math.atan2(Math.sin(turn), Math.cos(turn)) * .35;
  }
  const mine = units.get(me);
  if (mine?.alive) { cam.x = mine.x; cam.y = mine.y; }
  const ox = Math.round(W / 2 - (cam.x + .5) * cell), oy = Math.round(H / 2 - (cam.y + .5) * cell);

  g.fillStyle = '#12101c';
  g.fillRect(0, 0, W, H);
  const x0 = Math.max(0, Math.floor(-ox / cell)), x1 = Math.min(size, Math.ceil((W - ox) / cell));
  const y0 = Math.max(0, Math.floor(-oy / cell)), y1 = Math.min(size, Math.ceil((H - oy) / cell));
  g.fillStyle = '#1e1a2e';
  g.fillRect(ox, oy, size * cell, size * cell);
  g.fillStyle = '#3a3355';
  const dot = Math.max(2, Math.round(cell * .09));
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const o = own[y * size + x];
    if (o) g.drawImage(tiles[o], ox + x * cell, oy + y * cell);
    else g.fillRect(ox + x * cell, oy + y * cell, dot, dot);
  }

  // Bright outline wherever a zone ends.
  const e = Math.max(2, Math.round(cell * .13));
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * size + x, o = own[i];
    if (!o) continue;
    const px = ox + x * cell, py = oy + y * cell;
    g.fillStyle = COLORS[o];
    if (y === 0 || own[i - size] !== o) g.fillRect(px, py, cell, e);
    if (y === size - 1 || own[i + size] !== o) g.fillRect(px, py + cell - e, cell, e);
    if (x === 0 || own[i - 1] !== o) g.fillRect(px, py, e, cell);
    if (x === size - 1 || own[i + 1] !== o) g.fillRect(px + cell - e, py, e, cell);
  }
  g.strokeStyle = '#6b608f';
  g.lineWidth = e;
  g.strokeRect(ox - e / 2, oy - e / 2, size * cell + e, size * cell + e);

  const mid = (v) => (v + .5) * cell;
  g.lineJoin = g.lineCap = 'round';
  for (const [id, u] of units) {
    if (!u.alive || !u.trail.length) continue;
    g.beginPath();
    const head = u.ty * size + u.tx;
    for (const c of u.trail) if (c !== head) g.lineTo(ox + mid(c % size), oy + mid(Math.floor(c / size)));
    g.lineTo(ox + mid(u.x), oy + mid(u.y));
    g.strokeStyle = COLORS[id];
    g.globalAlpha = .3; g.lineWidth = cell * .85; g.stroke();
    g.globalAlpha = 1; g.lineWidth = cell * .36; g.stroke();
    g.strokeStyle = '#fff'; g.lineWidth = cell * .1; g.stroke();
  }

  for (const [id, u] of units) if (u.alive) glider(id, u, ox + mid(u.x), oy + mid(u.y));

  for (let i = bursts.length - 1; i >= 0; i--) {
    const b = bursts[i], a = (now - b.at) / 500;
    if (a >= 1) { bursts.splice(i, 1); continue; }
    g.globalAlpha = 1 - Math.max(0, a);
    g.strokeStyle = b.color; g.lineWidth = cell * .2;
    g.beginPath(); g.arc(ox + mid(b.x), oy + mid(b.y), cell * (.5 + Math.max(0, a) * 2.5), 0, 7); g.stroke();
    g.globalAlpha = 1;
  }
}

function glider(id, u, x, y) {
  const r = cell * .78;
  g.save();
  g.translate(x, y);
  g.rotate(u.angle);
  g.beginPath();
  g.moveTo(0, -r); g.lineTo(r * .8, r * .75); g.lineTo(0, r * .35); g.lineTo(-r * .8, r * .75); g.closePath();
  g.fillStyle = COLORS[id]; g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = Math.max(2, cell * .1); g.stroke();
  g.fillStyle = '#12101c';
  g.beginPath(); g.arc(0, -r * .05, r * .2, 0, 7); g.fill();
  g.restore();
  g.font = `700 ${13 * dpr}px "Avenir Next", "Segoe UI", sans-serif`;
  g.textAlign = 'center';
  g.lineWidth = 3 * dpr; g.strokeStyle = '#12101c'; g.fillStyle = '#fff';
  const label = nameOf(id);
  g.strokeText(label, x, y - r - 6 * dpr);
  g.fillText(label, x, y - r - 6 * dpr);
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
