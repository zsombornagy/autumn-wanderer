import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Collision } from '../src/world/collision.js';
import { solidOf } from '../src/world/village.js';
import { PAGODA_FLOORS, PAGODA_YAW } from '../src/world/buildings.js';
import type { Vec3 } from '../src/math.js';

const flat = () => new Collision(() => 1);
const at = { x: 10, y: 1, z: 20, yaw: 0 };

test('ground is the terrain, or the highest floor above it', () => {
  const c = flat(); assert.equal(c.ground(10, 20), 1);
  c.addFloor(solidOf(at, { c: [0, 0.25, 0], h: [2, 0.25, 3] }));
  assert.equal(c.ground(10, 20), 1.5); assert.equal(c.ground(11.9, 22.9), 1.5); assert.equal(c.ground(12.1, 20), 1);
});
test('a turned floor is tested in its own frame', () => {
  const c = flat(); c.addFloor(solidOf({ ...at, yaw: Math.PI / 2 }, { c: [0, 0.5, 0], h: [3, 0.5, 0.5] }));
  assert.equal(c.ground(10, 22), 2, 'long side now runs along z'); assert.equal(c.ground(12, 20), 1);
});
test('the pagoda steps are a ramp down from the terrace', () => {
  const c = new Collision(() => 0), p = { x: 0, y: 40, z: 0, yaw: PAGODA_YAW };
  for (const b of PAGODA_FLOORS) c.addFloor(solidOf(p, b));
  const along = (d: number): [number, number] => [Math.sin(PAGODA_YAW) * d, Math.cos(PAGODA_YAW) * d];
  assert.ok(Math.abs(c.ground(...along(5)) - 40.92) < 1e-9, 'terrace');
  assert.ok(Math.abs(c.ground(...along(11)) - (40.94 - 0.1 * 0.75)) < 1e-6, 'top of the steps');
  assert.ok(Math.abs(c.ground(...along(13.3)) - (40.94 - 2.4 * 0.75)) < 1e-6, 'bottom of the steps');
  assert.equal(c.ground(...along(14)), 0, 'beyond them, the terrain');
});
test('collide() pushes out of walls between feet and head, and out of posts', () => {
  const c = flat(); c.addWall(solidOf(at, { c: [0, 1.5, 0], h: [0.1, 1.5, 2] })); c.addPost(0, 0, 0.5);
  const p: Vec3 = [10.2, 1, 20]; c.collide(p, 0.3); assert.ok(Math.abs(p[0] - 10.4) < 1e-9, `${p}`);
  const q: Vec3 = [0.6, 1, 0]; c.collide(q, 0.3); assert.ok(Math.abs(q[0] - 0.8) < 1e-9, `${q}`);
  const high: Vec3 = [10.2, 3.8, 20]; c.collide(high, 0.3); assert.equal(high[0], 10.2, 'above the wall: not in the way');
});
test('blocked() sees spheres, cylinders and walls', () => {
  const c = flat(); c.addObstacle([0, 1, 0, 1]); c.addObstacle([5, 3, 0, -0.5]); c.addWall(solidOf(at, { c: [0, 1.5, 0], h: [0.1, 1.5, 2] }));
  assert.ok(c.blocked([0, 1, 1.2], 0.3)); assert.ok(!c.blocked([0, 1, 1.4], 0.3));
  assert.ok(c.blocked([5, 2, 0.7], 0.3)); assert.ok(!c.blocked([5, 2, 0.7], 0.3, false), 'trunks can be ignored');
  assert.ok(c.blocked([10.3, 1, 20], 0.3)); assert.ok(!c.blocked([10.5, 1, 20], 0.3));
});
