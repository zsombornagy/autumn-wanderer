import { test } from 'node:test';
import assert from 'node:assert/strict';
import { People, seenFrom } from '../src/game/people.js';
import { PAGODA, World } from '../src/world/world.js';
import { chooseSites } from '../src/world/village.js';
import { Path } from '../src/world/path.js';
import { RES, layPath } from '../src/world/terrain.js';

test('a villager fades only when the camera is nearly inside them', () => {
  const feet: [number, number, number] = [0, 10, 0];
  assert.equal(seenFrom([0, 11.5, 3], feet), 1, 'a few steps away');
  assert.equal(seenFrom([0.9, 11.6, 0], feet), 1, 'close beside');
  assert.equal(seenFrom([0.2, 11.6, 0], feet), 0, 'inside the head');
  assert.equal(seenFrom([0, 11.85, 0.1], feet), 0, 'in the top of the head');
  const half = seenFrom([0.6, 11, 0], feet);
  assert.ok(half > 0 && half < 1, `${half}`);
});
test('every villager has a face of their own', async () => {
  const h = new Float32Array(RES * RES).fill(5),
    path = new Path(layPath(h, PAGODA)),
    { sites } = chooseSites(h, path, PAGODA),
    people = new People(await World.build({ h, path, sites }, async () => {})),
    faces = people.walkers.map(w => w.outfit.face);
  assert.equal(new Set(faces.map(f => JSON.stringify(f))).size, faces.length);
  for (const f of faces) {
    if (f.fem) assert.equal(f.beard, 0, 'no beards on the women');
    if (f.style === 1) assert.equal(f.fem, 0, 'shaved heads are monks');
    assert.ok(f.age >= 0 && f.age <= 1 && f.eyes > 0.9 && f.eyes < 1.1);
  }
  assert.ok(faces.some(f => f.fem) && faces.some(f => !f.fem), 'women and men');
});
