import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RNG,
  UP,
  fromTo,
  identity,
  matInverse,
  matMul,
  perspective,
  qmul,
  qrot,
  quat,
  slerp,
  transform,
  viewMatrix,
  writeRigid,
  type Nums,
} from '../src/math.js';

const near = (a: Nums, b: Nums, eps = 1e-5) => {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < eps, `[${i}] ${a[i]} != ${b[i]}`);
};

test('quat(a, UP) turns local x towards -z, as the hero frame expects', () => {
  near(qrot(quat(Math.PI / 2, UP), [1, 0, 0]), [0, 0, -1]);
  near(qrot(quat(Math.PI / 2, UP), [0, 0, 1]), [1, 0, 0]);
});
test('qmul composes: (a b) v = a (b v)', () => {
  const a = quat(0.7, [0, 0.6, 0.8]),
    b = quat(-1.3, [1, 0, 0]),
    v = [0.3, -2, 5];
  near(qrot(qmul(a, b), v), qrot(a, qrot(b, v)));
});
test('fromTo maps one direction onto another, also opposite ones', () => {
  near(qrot(fromTo([1, 0, 0], [0, 1, 0]), [1, 0, 0]), [0, 1, 0]);
  near(qrot(fromTo([0, 0, 1], [0, 0, -1]), [0, 0, 1]), [0, 0, -1]);
});
test('slerp hits both ends', () => {
  const a = quat(0.2, UP),
    b = quat(1.4, [1, 0, 0]);
  near(slerp(a, b, 0), a);
  near(slerp(a, b, 1), b);
});
test('matInverse inverts', () => {
  const m = matMul(perspective(0.9, 1.6, 0.1), viewMatrix([3, 4, 5], [0.2, -0.1, -1])),
    i = matMul(m, matInverse(m));
  near(i, identity(), 1e-4);
});
test('writeRigid rotates about the pivot and moves it to t', () => {
  const m = new Float32Array(16),
    q = quat(1.1, [0, 0, 1]),
    pivot = [1, 2, 3],
    t = [5, 6, 7];
  writeRigid(m, 0, q, t, pivot);
  near(transform(m, 0, pivot), t);
  near(transform(m, 0, [2, 2, 3]), [t[0] + qrot(q, [1, 0, 0])[0], t[1] + qrot(q, [1, 0, 0])[1], t[2] + qrot(q, [1, 0, 0])[2]]);
});
test('RNG is the same sequence every time (the valley depends on it)', () => {
  const a = new RNG(2024),
    b = new RNG(2024),
    xs = Array.from({ length: 5 }, () => a.next());
  assert.deepEqual(
    xs,
    Array.from({ length: 5 }, () => b.next()),
  );
  assert.deepEqual(xs, SEQUENCE_2024);
  for (let i = 0; i < 1000; i++) {
    const f = a.f();
    assert.ok(f >= 0 && f < 1);
  }
});
/** The first numbers of RNG(2024), as the valley was built with */
const SEQUENCE_2024 = [2378296388, 2778900977, 3043245124, 3802000121, 2294587122];
