import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Character } from '../src/game/character.js';
import { Environment } from '../src/game/environment.js';
import { Collision } from '../src/world/collision.js';
import { solidOf } from '../src/world/parts.js';
import { transform } from '../src/math.js';
import { B, REST } from '../src/game/body.js';

const world = () => new Collision(() => 2);
const run = (c: Character, seconds: number, move: [number, number], env = new Environment()) => {
  for (let t = 0; t < seconds; t += 1 / 60) c.update(1 / 60, move, env, null);
};
const foot = (c: Character, b: number) => transform(c.skin, b * 16, REST[b]);

test('walks at the speed it is asked for, and stands on the ground', () => {
  const c = new Character(world());
  c.teleport(0, 0, 0);
  run(c, 3, [0, 2]);
  assert.ok(Math.abs(c.speed - 2) < 0.05, `speed ${c.speed}`);
  assert.ok(c.pos[2] > 4.5, `went ${c.pos[2]} m`);
  assert.equal(c.pos[1], 2);
  for (const b of [B.footL, B.footR]) {
    const y = foot(c, b)[1];
    assert.ok(y > 1.95 && y < 2.6, `foot at ${y}`);
  }
  assert.ok(c.skin.every(Number.isFinite));
});
test('a jump leaves the ground and comes back down', () => {
  const c = new Character(world());
  c.teleport(0, 0, 0);
  run(c, 0.5, [0, 0]);
  c.jump();
  let top = 0;
  for (let t = 0; t < 1.5; t += 1 / 60) {
    c.update(1 / 60, [0, 0], new Environment(), null);
    top = Math.max(top, c.slopeY);
  }
  assert.ok(top > 2.5, `rose to ${top}`);
  assert.equal(c.flying, false);
  assert.equal(c.pos[1], 2);
});
test('a roll goes forward and ends upright', () => {
  const c = new Character(world());
  c.teleport(0, 0, 0);
  c.roll();
  run(c, 1, [0, 0]);
  assert.equal(c.rollT, -1);
  assert.ok(c.pos[2] > 2, `rolled ${c.pos[2]} m`);
});
test('walls stop it', () => {
  const w = world();
  w.addWall(solidOf({ x: 0, y: 2, z: 3, yaw: 0 }, { c: [0, 1.5, 0], h: [3, 1.5, 0.1] }));
  const c = new Character(w);
  c.teleport(0, 0, 0);
  run(c, 4, [0, 2]);
  assert.ok(c.pos[2] < 2.9 && c.pos[2] > 2.5, `stopped at ${c.pos[2]}`);
});
test('the wanderer has a cape, the people of the valley do not', () => {
  assert.ok(new Character(world(), 240).cape);
  assert.equal(new Character(world()).cape, null);
});
test('walking off a high edge falls, rather than sinking to the ground at once', () => {
  const w = new Collision(() => 0);
  w.addFloor(solidOf({ x: 0, y: 0, z: 0, yaw: 0 }, { c: [0, 2.5, 0], h: [3, 2.5, 3] }));
  const c = new Character(w);
  c.teleport(0, 2, 0);
  let t = 0;
  while (!c.flying && t < 3) {
    c.update(1 / 60, [0, 2], new Environment(), null);
    t += 1 / 60;
  }
  assert.ok(c.flying, 'never left the edge');
  for (let k = 0; k < 12; k++) c.update(1 / 60, [0, 2], new Environment(), null);
  assert.ok(c.pos[1] > 3.5, `dropped ${(5 - c.pos[1]).toFixed(2)} m in a fifth of a second`);
  for (let k = 0; k < 120; k++) c.update(1 / 60, [0, 0], new Environment(), null);
  assert.ok(!c.flying && Math.abs(c.pos[1]) < 1e-6, `landed at ${c.pos[1]}`);
});
