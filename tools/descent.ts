// Walks the wanderer down (or, UP=1, up) the pagoda's stairs without drawing, and prints how evenly the hips and the head move: the fastest drop, the largest change
// of speed from one frame to the next, and how far they bob about the slope. TRACE=1 prints every frame of the first walk. Run: as tools/capesim.ts
import { Character } from '../src/game/character.js';
import { Environment } from '../src/game/environment.js';
import { transform } from '../src/math.js';
import { B, REST } from '../src/game/body.js';
import { Collision } from '../src/world/collision.js';
import { solidOf } from '../src/world/parts.js';
import { PAGODA_STOREYS as P, makePagoda } from '../src/world/buildings.js';
const w = new Collision(() => 0),
  at = { x: 0, y: 0, z: 0, yaw: 0 },
  p = makePagoda(),
  up = !!process.env.UP;
for (const b of p.floors) w.addFloor(solidOf(at, b));
for (const b of p.solids) w.addWall(solidOf(at, b));
for (const g of [0, 3])
  for (const v of [0.9, 2.1, 5.6]) {
    const s = P.stairOf(g),
      x = (s.x0 + s.x1) / 2,
      dir = Math.sign(s.zS - s.zE) * (up ? -1 : 1),
      env = new Environment(),
      c = new Character(w),
      a = dir > 0 ? 0 : Math.PI,
      from = up ? s.zS : s.zE;
    env.dayLength = 0;
    env.autoWeather = false;
    c.teleport(x, from - dir * 0.5, a, (up ? s.A : s.B) + 0.1);
    const run = { hip: [] as number[], head: [] as number[], z: [] as number[] };
    for (let i = 0; i < 900; i++) {
      c.update(1 / 60, [0, dir * v], env, null);
      const t = (c.pos[2] - s.zS) / (s.zE - s.zS);
      if (t < 0.15 || t > 0.85) continue;
      const slope = s.A + (s.B - s.A) * t;
      run.hip.push(transform(c.skin, B.pelvis * 16, REST[B.pelvis])[1] - slope);
      run.head.push(transform(c.skin, B.head * 16, REST[B.head])[1] - slope);
      run.z.push(c.pos[2]);
      if (process.env.TRACE && g === 0 && v === 2.1)
        console.log(
          run.z.length,
          c.pos[2].toFixed(3),
          'body',
          (c.pos[1] - slope).toFixed(3),
          'hip',
          run.hip.at(-1)!.toFixed(3),
          'ground',
          c.hipGround.toFixed(3),
          'sink',
          c.sink.toFixed(3),
          c.planted.join(),
        );
    }
    const show = (q: number[]) => {
      const d = q.slice(1).map((y, i) => (y - q[i]) * 60);
      return `${(100 * (Math.max(...q) - Math.min(...q))).toFixed(1)} cm of bob, falls at ${Math.min(...d).toFixed(2)} m/s, jerk ${Math.max(...d.slice(1).map((u, i) => Math.abs(u - d[i]))).toFixed(2)}`;
    };
    console.log(`stair ${g}, ${v} m/s, ${run.z.length} frames: hips ${show(run.hip)}; head ${show(run.head)}`);
  }
