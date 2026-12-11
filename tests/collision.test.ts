import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Collision } from '../src/world/collision.js';
import { solidOf } from '../src/world/parts.js';
import { PAGODA_YAW, makePagoda } from '../src/world/buildings.js';
import type { Vec3 } from '../src/math.js';

const flat = () => new Collision(() => 1);
const at = { x: 10, y: 1, z: 20, yaw: 0 };

test('ground is the terrain, or the highest floor above it', () => {
  const c = flat();
  assert.equal(c.ground(10, 20), 1);
  c.addFloor(solidOf(at, { c: [0, 0.25, 0], h: [2, 0.25, 3] }));
  assert.equal(c.ground(10, 20), 1.5);
  assert.equal(c.ground(11.9, 22.9), 1.5);
  assert.equal(c.ground(12.1, 20), 1);
});
test('a turned floor is tested in its own frame', () => {
  const c = flat();
  c.addFloor(solidOf({ ...at, yaw: Math.PI / 2 }, { c: [0, 0.5, 0], h: [3, 0.5, 0.5] }));
  assert.equal(c.ground(10, 22), 2, 'long side now runs along z');
  assert.equal(c.ground(12, 20), 1);
});
const pagoda = () => {
  const c = new Collision(() => 0),
    at = { x: 0, y: 40, z: 0, yaw: PAGODA_YAW },
    p = makePagoda();
  for (const b of p.floors) c.addFloor(solidOf(at, b));
  for (const b of p.solids) c.addWall(solidOf(at, b));
  return {
    c,
    along: (d: number, side = 0): [number, number] => [
      Math.sin(PAGODA_YAW) * d + Math.cos(PAGODA_YAW) * side,
      Math.cos(PAGODA_YAW) * d - Math.sin(PAGODA_YAW) * side,
    ],
  };
};
test('the pagoda: terrace, steps down its front, steps up the plinth, the hall floor', () => {
  const { c, along } = pagoda();
  // standing on the terrace: the roofs overhead are not the ground
  const g = (d: number) => c.ground(...along(d), 41);
  assert.ok(Math.abs(g(9) - 40.92) < 1e-9, 'terrace');
  assert.ok(Math.abs(g(11) - (40.94 - 0.1 * 0.75)) < 1e-6, 'top of the steps');
  assert.ok(Math.abs(g(13.3) - (40.94 - 2.4 * 0.75)) < 1e-6, 'bottom of the steps');
  assert.equal(g(14), 0, 'beyond them, the terrain');
  assert.ok(Math.abs(g(7.6) - 41.21) < 1e-6, 'halfway up the plinth steps');
  assert.ok(Math.abs(g(6) - 41.5) < 1e-6, 'plinth');
  assert.ok(Math.abs(c.ground(...along(2), 41.5) - 41.8) < 1e-6, 'the hall');
});
test('the pagoda hall: in through the doorway, not through the walls', () => {
  const { c, along } = pagoda(),
    walkIn = (side: number) => {
      const [x, z] = along(6, side),
        p: [number, number, number] = [x, 41.5, z];
      for (let k = 0; k < 40; k++) {
        const [dx, dz] = along(-0.1);
        p[0] += dx;
        p[2] += dz;
        p[1] = c.ground(p[0], p[2], p[1]);
        c.collide(p, 0.3);
      }
      return p[0] * Math.sin(PAGODA_YAW) + p[2] * Math.cos(PAGODA_YAW); // how far along the axis it got
    };
  assert.ok(walkIn(0) < 3, 'through the door, into the hall');
  assert.ok(walkIn(3) > 4.8, 'stopped by the wall beside the door');
});
test('collide() pushes out of walls between feet and head, and out of posts', () => {
  const c = flat();
  c.addWall(solidOf(at, { c: [0, 1.5, 0], h: [0.1, 1.5, 2] }));
  c.addPost(0, 0, 0.5);
  const p: Vec3 = [10.2, 1, 20];
  c.collide(p, 0.3);
  assert.ok(Math.abs(p[0] - 10.4) < 1e-9, `${p}`);
  const q: Vec3 = [0.6, 1, 0];
  c.collide(q, 0.3);
  assert.ok(Math.abs(q[0] - 0.8) < 1e-9, `${q}`);
  const high: Vec3 = [10.2, 3.8, 20];
  c.collide(high, 0.3);
  assert.equal(high[0], 10.2, 'above the wall: not in the way');
});
test('a rock is a dome: walked round at its foot, closer round its shoulder, jumped or glided over above it', () => {
  const c = flat();
  c.addPost(0, 0, 1, 0, 1.2); // its middle at the ground, its top 1.2 m up
  const foot: Vec3 = [1.1, 0, 0],
    shoulder: Vec3 = [1.1, 0.7, 0],
    over: Vec3 = [0.2, 1.0, 0];
  c.collide(foot, 0.3);
  assert.ok(foot[0] > 1.25, `pushed out at its foot: ${foot}`);
  c.collide(shoulder, 0.3);
  assert.equal(shoulder[0], 1.1, 'up by its shoulder it is narrower: no push');
  c.collide(over, 0.3);
  assert.deepEqual(over, [0.2, 1.0, 0], 'over the top: nothing in the way');
});
test('blocked() sees spheres, cylinders and walls', () => {
  const c = flat();
  c.addObstacle([0, 1, 0, 1]);
  c.addObstacle([5, 3, 0, -0.5]);
  c.addWall(solidOf(at, { c: [0, 1.5, 0], h: [0.1, 1.5, 2] }));
  assert.ok(c.blocked([0, 1, 1.2], 0.3));
  assert.ok(!c.blocked([0, 1, 1.4], 0.3));
  assert.ok(c.blocked([5, 2, 0.7], 0.3));
  assert.ok(!c.blocked([5, 2, 0.7], 0.3, false), 'trunks can be ignored');
  assert.ok(c.blocked([10.3, 1, 20], 0.3));
  assert.ok(!c.blocked([10.5, 1, 20], 0.3));
});
