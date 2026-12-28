import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseSites, plans } from '../src/world/village.js';
import { Path } from '../src/world/path.js';
import { Character } from '../src/game/character.js';
import { Environment } from '../src/game/environment.js';
import { Collision } from '../src/world/collision.js';
import { solidOf } from '../src/world/parts.js';
import { RES } from '../src/world/terrain.js';

test('every plan is complete: a mesh, lamps in sevens, walls within its footprint, at most 8 rooms', () => {
  for (const p of plans()) {
    assert.ok(p.mesh.count > 0, p.kind);
    assert.equal(p.lights.length % 7, 0, p.kind);
    assert.ok(p.rooms.length <= 8, p.kind);
    for (let k = 0; k < p.mesh.count * 8; k += 8) {
      const l = Math.hypot(p.mesh.f[k + 3], p.mesh.f[k + 4], p.mesh.f[k + 5]);
      assert.ok(l > 0.5 && l < 2, `${p.kind}: a normal of length ${l} at ${p.mesh.f.slice(k, k + 3)}, which would flicker white`);
    }
    for (const b of [...p.solids, ...p.floors])
      assert.ok(Math.hypot(b.c[0], b.c[2]) <= p.radius * 1.6, `${p.kind}: a box at ${b.c} lies outside radius ${p.radius}`);
  }
  assert.deepEqual([...new Set(plans().map(p => p.kind))].sort(), ['garden', 'gate', 'hall', 'hokora', 'house', 'jizo', 'ruin']);
});
test('sites keep clear of each other and of the path, and each gets a pad', () => {
  const h = new Float32Array(RES * RES).fill(5),
    pts: number[] = [];
  for (let k = 0; k <= 200; k++) pts.push(0, 5, 400 - k * 4, 1.75);
  const path = new Path(new Float32Array(pts)),
    { sites, pads } = chooseSites(h, path, [-130, 46, -262]),
    P = plans();
  assert.ok(sites.length > 20, `${sites.length} sites`);
  assert.equal(pads.filter((r, i) => i % 5 === 2 && r > 0).length, sites.length);
  assert.ok(pads.length > sites.length * 5, 'ways trodden to the houses');
  for (const [i, a] of sites.entries()) {
    assert.ok(path.distance(a.x, a.z) > P[a.plan].radius, `${P[a.plan].kind} on the path`);
    for (const b of sites.slice(i + 1))
      assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > P[a.plan].radius + P[b.plan].radius, 'two sites overlap');
  }
});
test('the way into a house has no gap in its floor, and its open doors are in the way beside it', () => {
  for (const p of plans().filter(p => p.kind === 'house')) {
    const floor = (z: number) =>
        Math.max(...p.floors.filter(b => Math.abs(b.c[0]) <= b.h[0] && Math.abs(z - b.c[2]) <= b.h[2]).map(b => b.c[1] + b.h[1])),
      front = Math.max(...p.floors.map(b => b.c[2] + b.h[2]));
    for (let z = 0; z < front; z += 0.005) assert.ok(floor(z) > 0.2, `a gap at z ${z.toFixed(3)}`);
    const wall = (x: number) =>
      p.solids.some(b => Math.abs(b.c[1] - 1.5) < b.h[1] && Math.abs(x - b.c[0]) <= b.h[0] && Math.abs(b.c[2] - 3) < 0.6 && b.h[2] < 0.2);
    assert.ok(!wall(0) && wall(1) && wall(-1), 'the doors');
  }
});
test('nobody trembles between the veranda and what stands before it', () => {
  const env = new Environment(),
    p = plans()[9],
    w = new Collision(() => 0),
    at = { x: 0, y: 0, z: 0, yaw: 0 };
  env.dayLength = 0;
  env.autoWeather = false;
  for (const b of p.floors) w.addFloor(solidOf(at, b));
  for (const b of p.solids) w.addWall(solidOf(at, b));
  // the bench, and the tub at the end of the veranda (tools/shake.ts tries all places)
  for (const [x, z, degrees] of [
    [-2.69, 1.56, 68],
    [-1.99, 2.26, 68],
    [-1.29, 4.04, 113],
  ]) {
    const c = new Character(w),
      a = (degrees * Math.PI) / 180;
    c.teleport(x, z, a);
    let y = c.pos[1],
      way = 0,
      turns = 0;
    for (let k = 0; k < 210; k++) {
      c.update(1 / 60, [Math.sin(a) * 2.1, Math.cos(a) * 2.1], env, null);
      const d = c.pos[1] - y;
      if (d * way < 0 && Math.abs(d) > 0.003) turns++;
      if (Math.abs(d) > 0.003) way = d;
      y = c.pos[1];
    }
    assert.ok(turns < 8, `up and down ${turns} times from ${x}, ${z}`);
  }
});
