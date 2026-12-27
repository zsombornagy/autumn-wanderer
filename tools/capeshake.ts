// How much the spread cape trembles in a glide, without drawing: every point's jump in speed from one frame to the next, seen from the chest, for
// even frames and for the uneven ones a busy computer makes. Mean and the worst hundredth, m/s; WALK=2.1 walks at that speed instead; WHERE=1 maps it. Run like tools/capesim.ts
import { Character } from '../src/game/character.js';
import { Environment } from '../src/game/environment.js';
import { Collision } from '../src/world/collision.js';
import type { Cape } from '../src/game/cape.js';

/** some reproducible chance */
const chance = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const W = 27,
  WALK = Number(process.env.WALK ?? 0),
  r = chance(77),
  RHYTHMS: Record<string, () => number> = {
    '120 fps': () => 1 / 120,
    '60 fps': () => 1 / 60,
    '40 fps': () => 1 / 40,
    '120 fps, some frames missed': () => (r() < 0.3 ? 2 : 1) / 120,
    'uneven, 8 to 25 ms': () => 0.008 + 0.017 * r(),
  },
  world = new Collision(() => 0);
for (const [name, next] of Object.entries(RHYTHMS)) {
  const c = new Character(world, 240),
    env = new Environment(),
    cape = c.cape as Cape,
    n = cape.p.length,
    jumps: number[] = [],
    where = new Float32Array(n / 3);
  let frames = 0;
  env.dayLength = 0;
  env.autoWeather = false;
  c.teleport(0, 0, 0);
  let was: Float32Array | null = null,
    v: Float32Array | null = null;
  for (let t = 0; t < 10;) {
    const dt = next();
    if (!WALK) {
      if (t === 0) c.jump();
      if (c.flying && !c.hold) c.slopeY = 60;
      c.hold = c.flying;
    }
    env.update(dt, { pos: [0, 2, 0], fwd: [0, 0, 1] } as never, () => 0);
    c.update(dt, [0, WALK || 5.6], env, null);
    t += dt;
    if (t < 4) continue;
    // in the chest's own frame, whose matrix has columns x, y, z and the place
    const m = c.skin.subarray(32, 48),
      at = new Float32Array(n),
      speed = new Float32Array(n);
    for (let k = 0; k < n; k += 3) {
      const d = [cape.p[k] - m[12], cape.p[k + 1] - m[13], cape.p[k + 2] - m[14]];
      for (let a = 0; a < 3; a++) at[k + a] = d[0] * m[a * 4] + d[1] * m[a * 4 + 1] + d[2] * m[a * 4 + 2];
    }
    if (was) for (let k = 0; k < n; k++) speed[k] = (at[k] - was[k]) / dt;
    if (was && v) {
      frames++;
      for (let k = 0; k < n; k += 3) {
        const d = Math.hypot(speed[k] - v[k], speed[k + 1] - v[k + 1], speed[k + 2] - v[k + 2]);
        jumps.push(d);
        where[k / 3] += d;
      }
    }
    if (was) v = speed;
    was = at;
  }
  jumps.sort((a, b) => a - b);
  console.log(
    name.padEnd(30),
    (jumps.reduce((a, b) => a + b, 0) / jumps.length).toFixed(3),
    jumps[Math.floor(jumps.length * 0.99)].toFixed(3),
  );
  // a map of the cape: a number for every point, rows from the collar down, in hundredths of a m/s
  if (process.env.WHERE)
    for (let j = 0; j < where.length / W; j++)
      console.log(Array.from(where.subarray(j * W, (j + 1) * W), d => String(Math.round((d / frames) * 100)).padStart(4)).join(''));
}
