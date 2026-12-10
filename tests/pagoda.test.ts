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
      x = (s.x0 + s.x1) / 2;
    // up the right flight to the landing, across it, and up the left flight
    walk(c, [x, s.zS - 0.2], [x, s.zL - 0.5], [-x, s.zL - 0.5], [-x, s.zE - 0.1], [-x, s.zE + 0.5]);
    near(c.pos[1], P.floorOf(g + 1), `storey ${g + 1}`);
    // out of the door onto the balcony, and the railing stops a walk
    const hi = P.innerOf(g + 1),
      bw = P.outer(g + 1) + 0.95;
    walk(c, [0, hi - 0.4], [0, hi + 0.7]);
    near(c.pos[1], P.floorOf(g + 1), `balcony ${g + 1}`);
    for (let t = 0; t < 2; t += 1 / 60) c.update(1 / 60, [0, 2.1], env, null);
    assert.ok(c.pos[2] < bw, `walked through the railing to ${c.pos[2].toFixed(2)}`);
    walk(c, [0, hi - 0.4]);
  }
  // from the top balcony: a running jump over the railing, held into a glide, and down onto a roof or the ground
  const bw = P.outer(4) + 0.95,
    top = P.floorOf(4);
  walk(c, [0, P.innerOf(4) + 0.7]);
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
test('the hall stays the hall: the floors above are not its ground', () => {
  const w = tower();
  near(w.ground(0, 3, P.floorOf(0)), P.floorOf(0), 'standing in the hall');
  near(w.ground(0, 3, P.floorOf(2) + 0.1), P.floorOf(2), 'standing two storeys up');
});
