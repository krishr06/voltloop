import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, RULES } from '../game.js';
import { MAPS, SIZE } from '../maps.js';
import { dealLevels } from '../bots.js';

const EAST = 0, SOUTH = Math.PI / 2, WEST = Math.PI, NORTH = -Math.PI / 2;
function setup(...spots) {
  const g = new Game();
  spots.forEach(([x, y, angle], i) => g.place(g.addPlayer(i + 1), x, y, angle));
  g.phase = 'playing';
  g.solo = spots.length === 1;
  g.knockouts = 0;
  return g;
}
const go = (g, id, aim, steps) => { g.steer(id, aim); for (let i = 0; i < steps; i++) g.step(); };

test('closing a loop claims the wire and the inside', () => {
  const g = setup([50, 50, EAST]);
  go(g, 1, EAST, 20); go(g, 1, SOUTH, 20); go(g, 1, WEST, 20); go(g, 1, NORTH, 24);
  const p = g.players.get(1);
  assert.ok(p.alive);
  assert.equal(p.trail.length, 0);
  assert.equal(g.own[60 * SIZE + 60], 1);
});

test('with the strict rule, touching your own wire ends a solo round', (t) => {
  RULES.ownWireKnocksOut = true;
  t.after(() => { RULES.ownWireKnocksOut = false; });
  const g = setup([50, 50, EAST]);
  go(g, 1, EAST, 30); go(g, 1, SOUTH, 10); go(g, 1, WEST, 10);
  assert.ok(g.players.get(1).alive);
  go(g, 1, NORTH, 14);
  const p = g.players.get(1);
  assert.equal(p.alive, false);
  assert.equal(p.kills, 0);
  assert.equal(g.counts()[1], 0);
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 0);
});

test('crossing your own wire is safe by default', () => {
  const g = setup([64, 64, EAST]);
  const p = g.players.get(1);
  go(g, 1, EAST, 14);
  let touched = false;
  for (let i = 0; i < 40; i++) { go(g, 1, p.angle + 1, 1); touched ||= g.touches(p, p); }
  assert.ok(touched);
  assert.ok(p.alive);
});

test('cutting a rival wire scores a knockout', () => {
  const g = setup([40, 64, EAST], [55, 45, SOUTH]);
  for (let i = 0; i < 30; i++) g.step();
  assert.equal(g.players.get(1).alive, false);
  assert.equal(g.players.get(2).alive, true);
  assert.equal(g.players.get(2).kills, 1);
  assert.equal(g.phase, 'over'); // one player left
  assert.equal(g.winner, 2);
});

test('head-on in the open knocks out both', () => {
  const g = setup([40, 64, EAST], [80, 64, WEST]);
  for (let i = 0; i < 30; i++) g.step();
  assert.equal(g.players.get(1).alive, false);
  assert.equal(g.players.get(2).alive, false);
});

test('the edge holds a player in without knocking them out', () => {
  const g = setup([95, 64, EAST]);
  for (let i = 0; i < 60; i++) g.step();
  const p = g.players.get(1);
  assert.ok(p.alive);
  assert.ok(p.x - 64 <= MAPS[0].rim(0));
});

test('a round continues while two players are left', () => {
  const g = setup([40, 64, EAST], [55, 45, SOUTH], [40, 90, WEST]);
  for (let i = 0; i < 26; i++) g.step();
  assert.equal(g.living().length, 2);
  assert.equal(g.phase, 'playing');
});

test('owning every cell ends the round, on every map', () => {
  MAPS.forEach((map, i) => {
    const g = new Game(i);
    const p = g.addPlayer(1);
    g.place(p, 64, 64, 0);
    g.phase = 'playing';
    g.solo = true;
    g.step();
    assert.equal(g.phase, 'playing');
    // Fly the whole rim in one loop, starting and ending at a spoke of home land.
    for (let x = 64; x < 64 + map.rim(0) - 1; x++) g.disk(x, 64.5, 1.5, (c) => { if (map.arena[c]) g.own[c] = 1; });
    g.fillStrip();
    p.x = 64 + map.rim(0) - 2; p.y = 64;
    for (let n = 0; n < 2500 && g.phase === 'playing'; n++) {
      const a = Math.atan2(p.y - 64, p.x - 64);
      g.steer(1, a + 0.7);
      g.step();
    }
    assert.equal(g.counts()[1], map.area, map.name);
    assert.equal(g.winner, 1);
  });
});

test('riding the edge doubles speed', () => {
  const g = setup([64, 64, EAST]);
  const p = g.players.get(1);
  const travel = () => { const x = p.x, y = p.y; g.step(); return Math.hypot(p.x - x, p.y - y); };
  const open = travel();
  for (let i = 0; i < 80; i++) g.step();
  let edge = 0;
  for (let i = 0; i < 20; i++) { g.steer(1, Math.atan2(p.y - 64, p.x - 64) + 1.45); edge = travel(); }
  assert.ok(p.boost);
  assert.ok(edge / open > 1.8 && edge / open < 2.3, String(edge / open));
});

test('easy and medium bots always outnumber hard ones', () => {
  for (let n = 0; n <= 6; n++) for (let i = 0; i < 50; i++) {
    const levels = dealLevels(n), count = (l) => levels.filter((x) => x === l).length;
    assert.equal(levels.length, n);
    assert.equal(count('hard'), n >= 5 ? 1 : 0);
    assert.ok(Math.abs(count('easy') - count('medium')) <= 1);
    if (n >= 5) assert.ok(count('easy') > 1 && count('medium') > 1);
  }
});

test('with the strict rule, weaving is still safe', (t) => {
  RULES.ownWireKnocksOut = true;
  t.after(() => { RULES.ownWireKnocksOut = false; });
  const g = setup([30, 64, EAST]);
  for (let i = 0; i < 60; i++) go(g, 1, i % 12 < 6 ? 1.2 : -1.2, 1);
  assert.equal(g.players.get(1).alive, true);
});

test('taking the whole map knocks out every rival, leaving one standing', () => {
  const g = setup([64, 64, EAST], [40, 50, EAST], [40, 80, EAST]);
  g.own.set(g.map.arena); // arena cells are 1, which is also player 1's id
  g.step();
  assert.deepEqual(g.living().map((p) => p.id), [1]);
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 1);
});
