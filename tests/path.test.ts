import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Path } from '../src/world/path.js';

/** An L: 10 m north (-z), then 10 m east, half width 2 */
const L = () => new Path(new Float32Array([0, 1, 0, 2, 0, 2, -10, 2, 10, 3, -10, 2]));

test('length is measured along the ground', () => {
  assert.equal(L().length, 20);
  assert.deepEqual([...L().arc], [0, 10, 20]);
});
test('at() walks along it, and side is to the right of the way it runs', () => {
  const p = L();
  assert.deepEqual([p.at(5).x, p.at(5).z], [0, -5]);
  assert.deepEqual([p.at(15).x, p.at(15).z], [5, -10]);
  const r = p.at(5, 1);
  assert.ok(Math.abs(r.x - 1) < 1e-9 && Math.abs(r.z + 5) < 1e-9, 'facing -z, right is +x');
  assert.deepEqual([p.at(-3).x, p.at(-3).z], [0, 0], 'clamped at the start');
  assert.deepEqual([p.at(99).x, p.at(99).z], [10, -10], 'clamped at the end');
});
test('closest() gives the distance, the place along it, its height and width', () => {
  const c = L().closest(3, -4);
  assert.equal(c.d, 3);
  assert.equal(c.s, 4);
  assert.ok(Math.abs(c.y - 1.4) < 1e-6);
  assert.equal(c.width, 2);
  assert.equal(L().distance(3, -4), 3);
  assert.equal(L().closest(4, -13).s, 14);
});
test('nearestPoint() picks a point of the polyline', () => {
  assert.equal(L().nearestPoint(1, -9), 1);
  assert.equal(L().nearestPoint(9, -11), 2);
});
