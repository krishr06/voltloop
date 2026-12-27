import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, RESPAWN_TICKS } from '../game.js';

function setup(...spots) {
  const g = new Game(20);
  spots.forEach(([x, y, dir], i) => {
    const p = g.addPlayer(i + 1);
    g.place(p, x, y);
    p.dir = dir;
  });
  g.phase = 'playing';
  g.ticksLeft = 9999;
  return g;
}
const go = (g, id, dir, steps) => { g.steer(id, dir); for (let i = 0; i < steps; i++) g.step(); };

test('closing a loop claims the trail and the inside', () => {
  const g = setup([5, 5, 1]);
  go(g, 1, 1, 5); go(g, 1, 2, 5); go(g, 1, 3, 5); go(g, 1, 0, 5);
  assert.equal(g.own[8 * 20 + 8], 1);
  assert.equal(g.players.get(1).trail.length, 0);
  assert.ok(g.trail.every((c) => c === 0));
  assert.ok(g.players.get(1).alive);
});

test('crossing your own trail knocks you out, then you respawn', () => {
  const g = setup([5, 5, 1]);
  go(g, 1, 1, 6); go(g, 1, 2, 2); go(g, 1, 3, 2); go(g, 1, 0, 2);
  const p = g.players.get(1);
  assert.equal(p.alive, false);
  assert.equal(p.kills, 0);
  assert.equal(g.counts()[1], 0);
  for (let i = 0; i < RESPAWN_TICKS; i++) g.step();
  assert.equal(p.alive, true);
  assert.equal(g.counts()[1], 9);
});

test('cutting a rival trail scores a knockout', () => {
  const g = setup([3, 10, 1], [8, 4, 2]);
  for (let i = 0; i < 6; i++) g.step();
  assert.equal(g.players.get(1).alive, false);
  assert.equal(g.players.get(2).alive, true);
  assert.equal(g.players.get(2).kills, 1);
});

test('head-on in the open knocks out both', () => {
  const g = setup([4, 10, 1], [14, 10, 3]);
  for (let i = 0; i < 5; i++) g.step();
  assert.equal(g.players.get(1).alive, false);
  assert.equal(g.players.get(2).alive, false);
});

test('the wall stops a player without knocking them out', () => {
  const g = setup([15, 10, 1]);
  for (let i = 0; i < 12; i++) g.step();
  assert.equal(g.players.get(1).x, 19);
  assert.equal(g.players.get(1).alive, true);
});

test('reversing into your own trail is ignored', () => {
  const g = setup([5, 5, 1]);
  go(g, 1, 1, 4); go(g, 1, 3, 1);
  assert.equal(g.players.get(1).x, 10);
  assert.equal(g.players.get(1).alive, true);
});
