import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Cape } from '../src/game/cape.js';
import { B } from '../src/game/body.js';
import { BONES, Character } from '../src/game/character.js';
import { Environment } from '../src/game/environment.js';
import { Collision } from '../src/world/collision.js';
import { pierced } from '../tools/pierce.js';

/** A chest standing still at the origin, this frame and the last */
const skin = () => {
  const m = new Float32Array(BONES * 32);
  for (let o = 0; o < m.length; o += 16) for (const k of [0, 5, 10, 15]) m[o + k] = 1;
  return m;
};
const settle = (wind: number[], seconds: number) => {
  const c = new Cape(240),
    s = skin();
  for (let k = 0; k < seconds * 60; k++) c.step(1 / 60, s, B.chest * 16, [[0, 0.9, 0, 0, 1.4, 0, 0.17]], wind, k / 60, 0);
  c.open = 1;
  c.write(s);
  c.write(s);
  return c;
};
const hem = (c: Cape) => {
  const p = c.p.subarray(-27 * 3);
  let y = 0,
    z = 0;
  for (let k = 0; k < 27; k++) {
    y += p[k * 3 + 1] / 27;
    z += p[k * 3 + 2] / 27;
  }
  return { y, z };
};

test('the cape hangs from the shoulders in still air, and does not stretch', () => {
  const c = settle([0, 0, 0], 4),
    { y } = hem(c);
  assert.ok(y > 0.35 && y < 0.7, `the hem hangs at ${y.toFixed(2)} m`);
  let worst = 0;
  for (let k = 0; k < c.conF.length; k += 2) {
    if (c.conF[k + 1] < 1) continue; // the threads of the cloth, not its stiffness
    const [a, b] = [c.conI[k], c.conI[k + 1]];
    worst = Math.max(worst, Math.hypot(c.p[a] - c.p[b], c.p[a + 1] - c.p[b + 1], c.p[a + 2] - c.p[b + 2]) / c.conF[k]);
  }
  assert.ok(worst < 1.25, `a thread is stretched ${worst.toFixed(2)} times`);
});
test('wind lifts the weighted hem, but does not blow it out flat', () => {
  const still = hem(settle([0, 0, 0], 3)),
    blown = hem(settle([0, 0, -6], 3));
  assert.ok(blown.z < still.z - 0.08, 'carried downwind');
  assert.ok(blown.y > still.y && blown.y < 1.3, `the hem at ${blown.y.toFixed(2)} m`);
});
test('every vertex of the cloth, the cord, the rope and the roll is drawn, near the cape, and faces somewhere', () => {
  const c = settle([1, 0, -2], 2),
    n = c.vertices.length / 10,
    used = new Set(c.indices);
  assert.equal(used.size, n);
  for (let k = 0; k < n; k++) {
    const v = c.vertices.subarray(k * 10, k * 10 + 6),
      l = Math.hypot(v[3], v[4], v[5]);
    assert.ok(Math.hypot(v[0], v[1] - 1, v[2]) < 2, `vertex ${k} at ${v.subarray(0, 3)}`);
    assert.ok(Math.abs(l - 1) < 0.02, `vertex ${k} has a normal of length ${l}`);
    const q = c.previous.subarray(k * 4, k * 4 + 3);
    assert.ok(Math.hypot(v[0] - q[0], v[1] - q[1], v[2] - q[2]) < 0.2, `vertex ${k} jumped`);
  }
});
test('on the ground the cloak is rolled up on the jacket, and only a glide opens it', () => {
  const env = new Environment(),
    c = new Character(new Collision(() => 0), 240),
    cape = c.cape!,
    frame = (move: [number, number]) => {
      env.update(1 / 60, { pos: [0, 2, 0], fwd: [0, 0, 1] } as never, () => 0);
      c.update(1 / 60, move, env, null);
      cape.write(c.skin);
    };
  env.dayLength = 0;
  env.autoWeather = false;
  c.teleport(0, 0, 0);
  for (let k = 0; k < 120; k++) frame([0, 5.6]);
  assert.equal(cape.open, 0);
  const first = cape.vertices.length / 10 - cape.bundle.count;
  for (let k = first; k < cape.vertices.length / 10; k++) {
    const v = cape.vertices.subarray(k * 10, k * 10 + 3);
    assert.ok(Math.hypot(v[0] - c.pos[0], v[2] - c.pos[2]) < 0.55 && v[1] > 0.85 && v[1] < 1.65, `the roll reaches ${v}`);
  }
  c.jump();
  let sum = 0,
    n = 0;
  for (let k = 0; k < 420; k++) {
    if (c.flying && !c.hold) c.slopeY = 60; // from the top of a tower
    c.hold = c.flying;
    frame([Math.sin(k * 0.012) * 4, 4]);
    if (cape.open < 1) continue;
    n++;
    sum += pierced(cape.p).length;
  }
  assert.ok(n > 200, `open for ${n} frames`);
  assert.ok(cape.vertices.every(Number.isFinite) && cape.previous.every(Number.isFinite));
  assert.ok(sum / n < 6, `${(sum / n).toFixed(1)} threads pass through the cloth in a frame`);
});
