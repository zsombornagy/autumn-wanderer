import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Character } from '../src/game/character.js';
import { Environment } from '../src/game/environment.js';
import { Collision } from '../src/world/collision.js';
import { solidOf } from '../src/world/parts.js';
import { PAGODA_STOREYS as P, makePagoda } from '../src/world/buildings.js';

// The pagoda alone on flat land, unturned, so its own frame is the world's
const tower = () => {
  const c = new Collision(() => 0),
    at = { x: 0, y: 0, z: 0, yaw: 0 },
    p = makePagoda();
  for (const b of p.floors) c.addFloor(solidOf(at, b));
  for (const b of p.solids) c.addWall(solidOf(at, b));
  return c;
};
const env = new Environment();
/** Walks to each point in turn at walking pace; fails if one is not reached within 20 s */
function walk(c: Character, ...to: [number, number][]) {
  for (const [x, z] of to) {
    let t = 0;
    for (; t < 20; t += 1 / 60) {
      const dx = x - c.pos[0],
        dz = z - c.pos[2],
        d = Math.hypot(dx, dz);
      if (d < 0.2) break;
      c.update(1 / 60, [(dx / d) * Math.min(2.1, d * 3), (dz / d) * Math.min(2.1, d * 3)], env, null);
    }
    assert.ok(t < 20, `stuck at ${c.pos.map(v => v.toFixed(2))} on the way to ${x}, ${z}`);
  }
}
const near = (a: number, b: number, what: string, tol = 0.06) =>
  assert.ok(Math.abs(a - b) < tol, `${what}: ${a.toFixed(3)}, not ${b.toFixed(3)}`);

test('up the pagoda: in through the door, up every stair, out onto every balcony, then off the top in a glide', () => {
  const c = new Character(tower());
  c.teleport(0, 16, Math.PI);
  walk(c, [0, 9], [0, 6], [0, 3.6]);
  near(c.pos[1], P.floorOf(0), 'the hall');
  for (let g = 0; g < 4; g++) {
    const s = P.stairOf(g),
      x = (s.x0 + s.x1) / 2,
      hi = P.innerOf(g + 1);
    // to the foot of the stair (round the far side of the pillar from it in the storeys), and straight up
    if (g === 0) walk(c, [x, 3.95]);
    else
      walk(c, [-s.side * 0.0, -(P.innerOf(g) - 0.5)], [s.side * 0.8, -(P.innerOf(g) - 0.5)], [s.side * 0.8, s.zS + 0.55], [x, s.zS + 0.55]);
    walk(c, [x, s.zS - 0.3], [x, s.zE - 0.35]);
    near(c.pos[1], P.floorOf(g + 1), `storey ${g + 1}`);
    // along the back, out of the door onto the balcony, and the railing stops a walk
    const bw = P.outer(g + 1) + 0.95;
    walk(c, [-s.side * 0.8, -(hi - 0.5)], [-s.side * 0.8, 0.9], [0, hi - 0.4], [0, hi + 0.7]);
    near(c.pos[1], P.floorOf(g + 1), `balcony ${g + 1}`);
    for (let t = 0; t < 2; t += 1 / 60) c.update(1 / 60, [0, 2.1], env, null);
    assert.ok(c.pos[2] < bw, `walked through the railing to ${c.pos[2].toFixed(2)}`);
    walk(c, [0, hi - 0.4], [-s.side * 0.8, 0.9], [-s.side * 0.8, -(hi - 0.5)]);
  }
  // from the top balcony: a running jump over the railing, held into a glide, and down onto a roof or the ground
  const bw = P.outer(4) + 0.95,
    top = P.floorOf(4);
  walk(c, [-0.8, 0.9], [0, P.innerOf(4) - 0.4], [0, P.innerOf(4) + 0.7]);
  c.hold = true;
  c.jump();
  let glided = false;
  for (let t = 0; t < 12 && (t < 0.5 || c.flying); t += 1 / 60) {
    c.update(1 / 60, [0, 2.1], env, null);
    glided ||= c.gliding;
  }
  assert.ok(glided, 'opened the cape');
  assert.ok(c.pos[2] > bw + 2, `cleared the railing and the eaves: ${c.pos[2].toFixed(2)}`);
  assert.ok(c.pos[1] < top - 4, `came down: ${c.pos[1].toFixed(2)}`);
});
test('a jump on the stair meets the floor above, not goes through it', () => {
  const w = tower(),
    c = new Character(w),
    s = P.stairOf(1),
    x = (s.x0 + s.x1) / 2,
    z = s.zH + 0.4; // under the floor above, just before the opening
  c.teleport(x, z, Math.PI, P.floorOf(1) + (s.zS - z) * s.slope + 0.1);
  const y0 = c.pos[1];
  for (let t = 0; t < 0.3; t += 1 / 60) c.update(1 / 60, [0, 0], env, null);
  c.jump();
  let top = 0;
  for (let t = 0; t < 1.5; t += 1 / 60) {
    c.update(1 / 60, [0, 0], env, null);
    top = Math.max(top, c.pos[1]);
  }
  assert.ok(top < P.floorOf(2) - 1.7, `head through the floor: feet rose to ${top.toFixed(2)}`);
  near(c.pos[1], y0, 'back on the stair', 0.15);
});
test('the side of the terrace, too high to step onto, is in the way', () => {
  const c = new Character(tower());
  c.teleport(0, 14.5, Math.PI);
  c.teleport(-13, 0, Math.PI / 2);
  const y = c.pos[1];
  for (let t = 0; t < 3; t += 1 / 60) c.update(1 / 60, [2.1, 0], env, null);
  near(c.pos[1], y, 'still on the ground beside it', 0.01);
  assert.ok(c.pos[0] < -10.9 - 0.25, `walked into it: ${c.pos[0].toFixed(2)}`);
});
test('the hall stays the hall: the floors above are not its ground', () => {
  const w = tower();
  near(w.ground(0, 3, P.floorOf(0)), P.floorOf(0), 'standing in the hall');
  near(w.ground(0, 3, P.floorOf(2) + 0.1), P.floorOf(2), 'standing two storeys up');
});
