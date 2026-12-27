import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGODA, World } from '../src/world/world.js';
import { PAGODA_STOREYS, PAGODA_YAW, makePagoda } from '../src/world/buildings.js';
import { chooseSites } from '../src/world/village.js';
import { Path } from '../src/world/path.js';
import { RES, layPath } from '../src/world/terrain.js';

// The GPU shapes the real land; any height field will do for the World. Here: a plain at 5 m
const valley = async () => {
  const h = new Float32Array(RES * RES).fill(5),
    path = new Path(layPath(h, PAGODA)),
    { sites } = chooseSites(h, path, PAGODA);
  return World.build({ h, path, sites }, async () => {});
};
const along = (d: number): [number, number] => [PAGODA[0] + Math.sin(PAGODA_YAW) * d, PAGODA[2] + Math.cos(PAGODA_YAW) * d];

test('a whole valley is built without the GPU', async () => {
  const w = await valley();
  assert.ok(w.sites.length > 20, `${w.sites.length} sites`);
  assert.equal(w.species.length, 14);
  assert.ok(w.species.reduce((n, s) => n + s.at.n, 0) > 1000, 'trees');
  assert.equal(w.props[0].at.n, 1, 'one pagoda');
  assert.ok(w.lights.length > 0 && w.lights.length % 7 === 0);
  assert.ok(w.rooms.length > 0 && w.rooms.length % 8 === 0);
  assert.equal(w.treeMap.length, 1024 * 1024 * 4);
});
test('what a foot lands on, and being indoors', async () => {
  const w = await valley(),
    mid = w.path.at(w.path.length / 2);
  assert.equal(w.footing(...along(2.5), PAGODA[1] + 1.9), 'wood', 'the pagoda hall');
  assert.equal(w.footing(...along(9), PAGODA[1] + 1), 'stone', 'its terrace');
  const court = Array.from({ length: 30 }, (_, k) => w.footing(...along(13 + k * 0.13)));
  assert.ok(court.filter(f => f === 'stone').length > 20, 'flagstones before the steps');
  assert.equal(w.footing(mid.x, mid.z), 'path');
  const [x, z] = along(2.5);
  assert.ok(w.indoors([x, PAGODA[1] + 3, z]), 'in the hall');
  assert.ok(!w.indoors([along(12)[0], PAGODA[1] + 1, along(12)[1]]), 'before the pagoda');
});
test('the pagoda is indoors all the way up its stairs', () => {
  const { rooms } = makePagoda();
  for (let g = 0; g < 4; g++) {
    const s = PAGODA_STOREYS.stairOf(g);
    for (let k = 0; k <= 50; k++) {
      const p = [(s.x0 + s.x1) / 2, s.A + ((s.B - s.A) * k) / 50 + 1.2, s.zS + ((s.zE - s.zS) * k) / 50];
      assert.ok(
        rooms.some(r => p.every((v, a) => Math.abs(v - r.c[a]) < r.h[a] + 0.02)),
        `stair ${g}, ${k * 2}% of the way up`,
      );
    }
  }
});
