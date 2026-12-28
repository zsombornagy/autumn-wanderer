import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compact, simplify } from '../src/world/simplify.js';
import { MAT, Mesh } from '../src/world/mesh.js';

test('simplify merges what is close, spares a material, and compact keeps the shape', () => {
  const m = new Mesh();
  m.box([0, 0, 0], [1, 0.2, 0.2], undefined, { color: [1, 0, 0], mat: MAT.ROCK, bevel: 0.005 });
  m.box([0, 2, 0], [0.01, 0.01, 0.01], undefined, { color: [1, 0, 0], mat: MAT.ROCK, bevel: 0.002 }); // a speck, that goes
  const first = m.i.length;
  m.box([0, 1, 0], [0.1, 0.1, 0.01], undefined, { color: [0, 0, 1], mat: MAT.CLOTH, bevel: 0.002 });
  const d = m.build(),
    less = simplify(d.vertices, 10, d.indices, 0.05, true, MAT.CLOTH);
  assert.ok(less.length < d.indices.length, 'smaller');
  assert.deepEqual(less.slice(less.length - (d.indices.length - first)), d.indices.slice(first), 'the cloth as it was');
  const c = compact(d.vertices, 10, less),
    a = new Uint32Array(d.vertices.buffer),
    b = new Uint32Array(c.vertices.buffer);
  assert.equal(c.indices.length, less.length);
  assert.equal(new Set(less).size, c.vertices.length / 10, 'only what is used');
  c.indices.forEach((v, k) => assert.deepEqual(b.slice(v * 10, v * 10 + 10), a.slice(less[k] * 10, less[k] * 10 + 10)));
});
