import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseSites, plans } from '../src/world/village.js';
import { Path } from '../src/world/path.js';
import { RES } from '../src/world/terrain.js';

test('every plan is complete: a mesh, lamps in sevens, walls within its footprint, at most 8 rooms', () => {
  for (const p of plans()) {
    assert.ok(p.mesh.count > 0, p.kind);
    assert.equal(p.lights.length % 7, 0, p.kind);
    assert.ok(p.rooms.length <= 8, p.kind);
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
