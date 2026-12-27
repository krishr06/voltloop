import http from 'node:http';
import { readFileSync } from 'node:fs';
import { randomInt, randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { Game, TICK_MS } from './game.js';

const MAX_PLAYERS = 5;
const REJOIN_MS = 20_000;
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I, L or O: easy to misread

const load = (name, type) => ({ type, body: readFileSync(new URL(`./public/${name}`, import.meta.url)) });
const files = {
  '/': load('index.html', 'text/html; charset=utf-8'),
  '/style.css': load('style.css', 'text/css; charset=utf-8'),
  '/client.js': load('client.js', 'text/javascript; charset=utf-8'),
};
const server = http.createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/healthz') return res.end('ok');
  const file = files[path];
  if (!file) return res.writeHead(404).end('Not found');
  res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-cache' }).end(file.body);
});

const rooms = new Map();
const send = (ws, msg) => { if (ws?.readyState === 1) ws.send(JSON.stringify(msg)); };

class Room {
  constructor(code) {
    this.code = code;
    this.game = new Game();
    this.members = new Map(); // player id -> { id, name, token, ws, dropTimer }
    this.host = 0;
    this.sent = this.game.own.slice();
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  broadcast(msg) {
    const data = JSON.stringify(msg);
    for (const m of this.members.values()) if (m.ws?.readyState === 1) m.ws.send(data);
  }

  sendRoster() {
    this.broadcast({
      t: 'room', code: this.code, phase: this.game.phase, host: this.host,
      players: [...this.members.values()].map((m) => ({ id: m.id, name: m.name, online: !!m.ws })),
    });
  }

  full() {
    const g = this.game;
    return {
      t: 'full', size: g.size, tick: TICK_MS, own: [...g.own],
      trails: [...g.players.values()].map((p) => [p.id, p.trail]), s: this.state(),
    };
  }

  state() {
    const g = this.game;
    return {
      phase: g.phase, left: g.ticksLeft * TICK_MS,
      p: [...g.players.values()].map((p) =>
        [p.id, p.x, p.y, p.dir, p.alive ? 1 : 0, p.kills, p.trail.length, p.trail.at(-1) ?? -1]),
    };
  }

  attach(member, ws) {
    clearTimeout(member.dropTimer);
    const old = member.ws;
    member.ws = ws;
    if (old && old !== ws) { old.member = null; old.close(4001, 'replaced'); }
    ws.room = this;
    ws.member = member;
    send(ws, { t: 'you', id: member.id, token: member.token, code: this.code });
    this.sendRoster();
    send(ws, this.full());
  }

  join(name, ws) {
    let id = 1;
    while (this.members.has(id)) id++;
    const member = { id, name, token: randomUUID(), ws: null };
    this.members.set(id, member);
    this.host ||= id;
    this.game.addPlayer(id);
    this.attach(member, ws);
  }

  drop(member) {
    member.ws = null;
    this.sendRoster();
    member.dropTimer = setTimeout(() => this.remove(member), REJOIN_MS);
  }

  remove(member) {
    clearTimeout(member.dropTimer);
    this.members.delete(member.id);
    this.game.removePlayer(member.id);
    if (!this.members.size) {
      clearInterval(this.timer);
      rooms.delete(this.code);
      return;
    }
    if (this.host === member.id) {
      const all = [...this.members.values()];
      this.host = (all.find((m) => m.ws) ?? all[0]).id;
    }
    this.sendRoster();
  }

  start() {
    this.game.start();
    this.sent = this.game.own.slice();
    this.sendRoster();
    this.broadcast(this.full());
  }

  tick() {
    const g = this.game, before = g.phase;
    if (before !== 'playing' && before !== 'countdown') return;
    g.step();
    const o = [];
    for (let c = 0; c < g.own.length; c++) {
      if (g.own[c] !== this.sent[c]) { this.sent[c] = g.own[c]; o.push(c, g.own[c]); }
    }
    this.broadcast({ t: 's', s: this.state(), o, ev: g.events });
    if (g.phase !== before) this.sendRoster();
  }
}

const newCode = () => {
  let code;
  do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
  while (rooms.has(code));
  return code;
};
const cleanName = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 14) : '') || 'Pilot';

function handle(ws, m) {
  if (!m || typeof m !== 'object') return;
  const { room, member } = ws;
  if (member) {
    if (m.t === 'd') room.game.steer(member.id, m.d);
    else if (m.t === 'start' && room.host === member.id && ['lobby', 'over'].includes(room.game.phase)) room.start();
    else if (m.t === 'leave') { ws.member = null; ws.room = null; room.remove(member); }
    return;
  }
  if (m.t === 'create') {
    const r = new Room(newCode());
    rooms.set(r.code, r);
    r.join(cleanName(m.name), ws);
  } else if (m.t === 'join') {
    const r = rooms.get(String(m.code ?? '').toUpperCase());
    if (!r) return send(ws, { t: 'error', msg: 'No room has that code. Check it with your friend.' });
    const back = m.token && [...r.members.values()].find((x) => x.token === m.token);
    if (back) return r.attach(back, ws);
    if (r.members.size >= MAX_PLAYERS) return send(ws, { t: 'error', msg: 'That room is full.' });
    r.join(cleanName(m.name), ws);
  }
}

const wss = new WebSocketServer({ server, maxPayload: 1024 });
wss.on('connection', (ws) => {
  ws.live = true;
  ws.on('pong', () => { ws.live = true; });
  ws.on('error', () => {});
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    handle(ws, m);
  });
  ws.on('close', () => { if (ws.member) ws.room.drop(ws.member); });
});
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.live) { ws.terminate(); continue; }
    ws.live = false;
    ws.ping();
  }
}, 15_000);

const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`Voltloop: http://localhost:${port}`));
