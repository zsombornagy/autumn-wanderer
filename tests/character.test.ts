import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Character } from '../src/game/character.js';
import { Environment } from '../src/game/environment.js';
import { Collision } from '../src/world/collision.js';
import { solidOf } from '../src/world/parts.js';
import { dot, matInverse, norm, qrot, sub, transform, type Vec3 } from '../src/math.js';
import { B, GRIP, HAT, REST } from '../src/game/body.js';

const world = () => new Collision(() => 2);
const run = (c: Character, seconds: number, move: [number, number], env = new Environment()) => {
  for (let t = 0; t < seconds; t += 1 / 60) c.update(1 / 60, move, env, null);
};
const foot = (c: Character, b: number) => transform(c.skin, b * 16, REST[b]);

test('walks at the speed it is asked for, and stands on the ground', () => {
  const c = new Character(world());
  c.teleport(0, 0, 0);
  run(c, 3, [0, 2]);
  assert.ok(Math.abs(c.speed - 2) < 0.05, `speed ${c.speed}`);
  assert.ok(c.pos[2] > 4.5, `went ${c.pos[2]} m`);
  assert.equal(c.pos[1], 2);
  for (const b of [B.footL, B.footR]) {
    const y = foot(c, b)[1];
    assert.ok(y > 1.95 && y < 2.6, `foot at ${y}`);
  }
  assert.ok(c.skin.every(Number.isFinite));
});
test('a jump leaves the ground and comes back down', () => {
  const c = new Character(world());
  c.teleport(0, 0, 0);
  run(c, 0.5, [0, 0]);
  c.jump();
  let top = 0;
  for (let t = 0; t < 1.5; t += 1 / 60) {
    c.update(1 / 60, [0, 0], new Environment(), null);
    top = Math.max(top, c.slopeY);
  }
  assert.ok(top > 2.5, `rose to ${top}`);
  assert.equal(c.flying, false);
  assert.equal(c.pos[1], 2);
});
test('a roll goes forward and ends upright', () => {
  const c = new Character(world());
  c.teleport(0, 0, 0);
  c.roll();
  run(c, 1, [0, 0]);
  assert.equal(c.rollT, -1);
  assert.ok(c.pos[2] > 2, `rolled ${c.pos[2]} m`);
});
test('walls stop it', () => {
  const w = world();
  w.addWall(solidOf({ x: 0, y: 2, z: 3, yaw: 0 }, { c: [0, 1.5, 0], h: [3, 1.5, 0.1] }));
  const c = new Character(w);
  c.teleport(0, 0, 0);
  run(c, 4, [0, 2]);
  assert.ok(c.pos[2] < 2.9 && c.pos[2] > 2.5, `stopped at ${c.pos[2]}`);
});
test('the wanderer has a cape, the people of the valley do not', () => {
  assert.ok(new Character(world(), 240).cape);
  assert.equal(new Character(world()).cape, null);
});
test('walking off a high edge falls, rather than sinking to the ground at once', () => {
  const w = new Collision(() => 0);
  w.addFloor(solidOf({ x: 0, y: 0, z: 0, yaw: 0 }, { c: [0, 2.5, 0], h: [3, 2.5, 3] }));
  const c = new Character(w);
  c.teleport(0, 2, 0);
  let t = 0;
  while (!c.flying && t < 3) {
    c.update(1 / 60, [0, 2], new Environment(), null);
    t += 1 / 60;
  }
  assert.ok(c.flying, 'never left the edge');
  for (let k = 0; k < 12; k++) c.update(1 / 60, [0, 2], new Environment(), null);
  assert.ok(c.pos[1] > 3.5, `dropped ${(5 - c.pos[1]).toFixed(2)} m in a fifth of a second`);
  for (let k = 0; k < 120; k++) c.update(1 / 60, [0, 0], new Environment(), null);
  assert.ok(!c.flying && Math.abs(c.pos[1]) < 1e-6, `landed at ${c.pos[1]}`);
});
test('in a gale the right hand goes up to the hat without wringing the wrist, and holds the brim between the fingers and the thumb', () => {
  for (const speed of [0, 2.1, 5.6]) {
    const c = new Character(world()),
      env = new Environment(),
      at = (b: number, p: ArrayLike<number>) => transform(c.skin, b * 16, p),
      hand = () => sub(at(B.handR, REST[B.handR]), c.pos);
    env.dayLength = 0;
    env.autoWeather = false;
    env.setWeather(1);
    c.teleport(0, 0, 0);
    let bent = 0,
      jump = 0,
      was: Vec3 | null = null;
    for (let k = 0; k < 420; k++) {
      env.update(1 / 60, { pos: [0, 2, 0], fwd: [0, 0, 1] } as never, () => 0);
      c.update(1 / 60, [0, speed], env, null);
      const w = at(B.handR, REST[B.handR]),
        fore = norm(sub(w, at(B.foreR, REST[B.foreR]))),
        palm = norm(sub(at(B.handR, REST[B.fingersR]), w)),
        now = hand();
      bent = Math.max(bent, (Math.acos(dot(fore, palm)) * 180) / Math.PI);
      if (was) jump = Math.max(jump, Math.hypot(...sub(now, was)));
      was = now;
    }
    assert.ok(bent < 60, `the wrist bends ${bent.toFixed(0)} degrees at ${speed} m/s`);
    assert.ok(jump < 0.09, `the hand jumps ${jump.toFixed(2)} m in a frame at ${speed} m/s`);
    // seen from the hat: how high above the edge of the brim, along the straw's slope
    const head = matInverse(c.skin.slice(B.head * 16, B.head * 16 + 16)),
      [x, y, z, w] = HAT.tip,
      over = (p: Vec3) => {
        const q = qrot([-x, -y, -z, w], sub(transform(head, 0, p), HAT.at)),
          inside = HAT.r - Math.hypot(q[0], q[2]);
        return { inside, height: q[1] - inside * Math.tan(HAT.slope) };
      };
    for (const f of GRIP.fingers) {
      const { inside, height } = over(at(B.tipsR, f[3]));
      assert.ok(inside > 0.01 && height > -0.004 && height < 0.03, `a finger tip ${height.toFixed(3)} m over the straw`);
    }
    const thumb = over(at(B.thumbR, GRIP.thumb[2]));
    assert.ok(thumb.inside > 0 && thumb.height < -0.012 && thumb.height > -0.06, `the thumb ${thumb.height.toFixed(3)} m over the straw`);
  }
});
test('who has no hat does not reach for it', () => {
  const c = new Character(world()),
    env = new Environment();
  c.hatted = false;
  env.autoWeather = false;
  env.setWeather(1);
  c.teleport(0, 0, 0);
  for (let k = 0; k < 420; k++) {
    env.update(1 / 60, { pos: [0, 2, 0], fwd: [0, 0, 1] } as never, () => 0);
    c.update(1 / 60, [0, 0], env, null);
  }
  assert.ok(transform(c.skin, B.handR * 16, REST[B.handR])[1] < 2 + 1.1);
});
