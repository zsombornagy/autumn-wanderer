import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CameraRig } from '../src/game/camera.js';
import { Character } from '../src/game/character.js';
import { Collision } from '../src/world/collision.js';

test('the wheel zooms in and out alike: smoothly, and as fast one way as the other', () => {
  const world = new Collision(() => 0),
    hero = new Character(world),
    rig = new CameraRig();
  hero.teleport(0, 0, Math.PI);
  rig.reset(hero.pos);
  const run = (to: number) => {
    const from = rig.boom,
      was = [from];
    rig.dist = to;
    for (let i = 0; i < 90; i++) {
      rig.update(1 / 60, hero, world);
      was.push(rig.boom);
    }
    const steps = was.slice(1).map((b, i) => Math.abs(b - was[i]));
    return { most: Math.max(...steps), half: was.findIndex(b => Math.abs(b - from) > Math.abs(to - from) / 2), end: rig.boom };
  };
  run(4);
  const out = run(7),
    back = run(4);
  assert.ok(Math.abs(out.end - 7) < 0.05 && Math.abs(back.end - 4) < 0.05, `ends at ${out.end}, ${back.end}`);
  assert.ok(out.most < 0.5 && back.most < 0.5, `a jump of ${out.most}, ${back.most} m in one frame`);
  assert.ok(Math.abs(out.half - back.half) <= 1, `half way after ${out.half} frames out, ${back.half} in`);
});
