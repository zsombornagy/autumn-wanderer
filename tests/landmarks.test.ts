import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Character } from '../src/game/character.js';
import { Environment } from '../src/game/environment.js';
import { KEYED, landmarks } from '../src/game/landmarks.js';
import { PAGODA_STOREYS as P } from '../src/world/buildings.js';
import { Path } from '../src/world/path.js';
import { RES, layPath } from '../src/world/terrain.js';
import { chooseSites } from '../src/world/village.js';
import { PAGODA, World } from '../src/world/world.js';

test('every landmark is somewhere to stand: free of walls, on the right floor', async () => {
  const h = new Float32Array(RES * RES).fill(5),
    path = new Path(layPath(h, PAGODA)),
    w = await World.build({ h, path, sites: chooseSites(h, path, PAGODA).sites }, async () => {}),
    list = landmarks(w),
    env = new Environment(),
    c = new Character(w.collision);
  assert.ok(list.length >= w.sites.length + KEYED - 3, `${list.length} landmarks`);
  assert.equal(new Set(list.map(l => l.name)).size, list.length, 'two have the same name');
  for (const l of list) {
    c.teleport(l.x, l.z, l.heading, l.y);
    const y = c.pos[1];
    for (let t = 0; t < 0.5; t += 1 / 60) c.update(1 / 60, [0, 0], env, null);
    const off = Math.hypot(c.pos[0] - l.x, c.pos[2] - l.z);
    assert.ok(off < 0.5, `${l.name}: pushed ${off.toFixed(2)} m aside`);
    assert.ok(Math.abs(c.pos[1] - y) < 0.3, `${l.name}: from ${y.toFixed(2)} to ${c.pos[1].toFixed(2)}`);
    const f = /storey (\d)/.exec(l.name);
    if (f) assert.ok(Math.abs(c.pos[1] - PAGODA[1] - P.floorOf(+f[1] - 1)) < 0.1, `${l.name}: at ${(c.pos[1] - PAGODA[1]).toFixed(2)}`);
  }
});
