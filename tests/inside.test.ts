import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CameraRig } from '../src/game/camera.js';
import type { Cape } from '../src/game/cape.js';
import { Character } from '../src/game/character.js';
import { Environment } from '../src/game/environment.js';
import { PAGODA_STOREYS as P, makePagoda } from '../src/world/buildings.js';
import { Collision } from '../src/world/collision.js';
import { solidOf } from '../src/world/parts.js';

test('in the pagoda the camera stays out of the heart pillar and under the top ceiling', () => {
  const c = new Collision(() => 0),
    at = { x: 0, y: 0, z: 0, yaw: 0 },
    p = makePagoda();
  for (const b of p.floors) c.addFloor(solidOf(at, b));
  for (const b of p.solids) c.addWall(solidOf(at, b));
  for (const f of [0, 1, 4])
    for (const pitch of [-1.1, -0.5, 0.2]) {
      const hero = new Character(c),
        rig = new CameraRig();
      hero.teleport(1.1, 0.9, 0, P.floorOf(f) + 0.1);
      hero.indoors = hero.cramped = true;
      rig.reset(hero.pos);
      rig.inside = 1;
      rig.pitch = pitch;
      for (let i = 0; i < 330; i++) {
        rig.yaw += 0.02;
        const [x, y, z] = rig.update(1 / 60, hero, c).pos;
        assert.ok(Math.hypot(x, z) > 0.36, `in the pillar on storey ${f + 1}, looking ${rig.yaw.toFixed(2)}, ${pitch}`);
        if (f === 4) assert.ok(y < P.floorOf(4) + 2.9, `in the ceiling at ${y.toFixed(2)}, looking ${rig.yaw.toFixed(2)}, ${pitch}`);
      }
    }
});
test('the spread cape does not tremble when frames come unevenly', () => {
  const c = new Character(new Collision(() => 0), 240),
    env = new Environment(),
    { p } = c.cape as Cape;
  env.autoWeather = false;
  c.teleport(0, 0, 0);
  let was: number[] = [],
    v: number[] = [],
    sum = 0,
    n = 0;
  for (let k = 0; k < 420; k++) {
    // 120 frames a second, every third one missed
    const dt = (k % 3 ? 1 : 2) / 120;
    if (k === 0) c.jump();
    if (c.flying && !c.hold) c.slopeY = 60;
    c.hold = c.flying;
    c.update(dt, [0, 5.6], env, null);
    const at = Array.from(p, (x, i) => x - c.skin[32 + 12 + (i % 3)]),
      speed = at.map((x, i) => (x - (was[i] ?? x)) / dt);
    if (k > 300) for (let i = 0; i < at.length; i++) ((sum += Math.abs(speed[i] - v[i])), n++);
    [was, v] = [at, speed];
  }
  assert.ok(sum / n < 0.14, `jumps of ${(sum / n).toFixed(3)} m/s from frame to frame`);
});
