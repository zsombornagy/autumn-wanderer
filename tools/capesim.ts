// Puts the cape through every way of gliding, without drawing, and counts where it passes through itself: threads of the cloth that pierce a
// face of it elsewhere. For each motion: the share of frames with any, the mean and the most in a frame, the longest time they last, and where
// on the cape they sit (u across from the right front edge to the left, v down from the collar); and the share of frames in which
// the cloth lies over a forearm, instead of behind it: the sleeve then pokes out of it. Run: see the README (tools)
import { cross, dot, mix3, sub, transform, type Vec3 } from '../src/math.js';
import { B, REST } from '../src/game/body.js';
import { Character } from '../src/game/character.js';
import { Environment, WEATHER } from '../src/game/environment.js';
import { Collision } from '../src/world/collision.js';
import type { Cape } from '../src/game/cape.js';
import { pierced } from './pierce.js';

const W = 27,
  H = 26,
  world = new Collision(() => 0);

type Move = (t: number, c: Character) => [number, number];
const go = (v: number, a: number): [number, number] => [Math.sin(a) * v, Math.cos(a) * v];
/** from the top of a tower; start: when it jumps, late: how long after that the cape is held open, s */
const glide =
  (way: (t: number) => [number, number], start = 0, late = 0): Move =>
  (t, c) => {
    if (Math.abs(t - start) < 1e-6) c.jump();
    if (c.flying && !c.hold) c.slopeY = Math.max(c.slopeY, 60);
    c.hold = c.flying && t >= start + late;
    return way(t);
  };
const MOTIONS: [name: string, weather: number, move: Move][] = [
  ['glides', 0, glide(t => go(5.6, Math.sin(t * 0.7) * 0.8))],
  ['glides straight', 0, glide(() => go(5.6, 0))],
  ['runs, then glides', 0, glide(() => go(5.6, 0), 1)],
  ['runs on, then glides', 0, glide(() => go(5.6, 0), 1.25)],
  ['walks, then glides', 0, glide(() => go(2.1, 0), 1)],
  ['runs, falls, then glides', 0, glide(() => go(6.8, 0), 25 / 60, 25 / 60)],
  ['runs, falls longer', 0, glide(() => go(5.6, 0), 0.5, 0.8)],
  ['walks, falls, then glides', 0, glide(() => go(2.1, 0), 0.5, 0.5)],
  ['glides in circles', 0, glide(t => go(5.6, t * 1.2))],
  ['glides, windy', 1, glide(t => go(5.6, t * 0.5))],
  ['glides in a storm', 3, glide(t => go(5.6, Math.floor(t / 3) * 1.3))],
];
const secs = +(process.argv[2] ?? 6),
  rate = +(process.argv[3] ?? 240),
  only = process.argv[4]?.split('|');
/** how many faces of the cloth lie on the forearms, seen from the back */
function onArms(skin: Float32Array, p: Float32Array) {
  let n = 0;
  const up = sub(transform(skin, B.chest * 16, [0, 0.1, -0.3]), transform(skin, B.chest * 16, [0, 0, 0]));
  for (const f of [B.foreL, B.foreR])
    for (const t of [0.1, 0.5]) {
      const a = transform(skin, f * 16, mix3(REST[f], REST[f + 1], t)),
        d = up;
      for (let j = 0; j < H - 1; j++)
        for (let i = 0; i < W - 1; i++) {
          const at = (x: number, y: number) => [...p.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)] as Vec3,
            [o, r, q, t] = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
          for (const [x, y, z] of [
            [o, r, q],
            [r, t, q],
          ]) {
            const e = sub(y, x),
              f = sub(z, x),
              h = cross(d, f),
              k = dot(e, h),
              g = sub(a, x),
              u = dot(g, h) / k,
              c = cross(g, e),
              v = dot(d, c) / k,
              w = dot(f, c) / k;
            if (u >= 0 && v >= 0 && u + v <= 1 && w > 0 && w <= 1) n++;
          }
        }
    }
  return n;
}
let all = 0;
const chosen = MOTIONS.filter(m => !only || only.includes(m[0]));
for (const [name, weather, move] of chosen) {
  const env = new Environment(),
    c = new Character(world, rate),
    cape = c.cape as Cape;
  env.dayLength = 0;
  env.autoWeather = false;
  env.setWeather(weather % WEATHER.length);
  env.holdStorm = true;
  c.teleport(0, 0, 0);
  let frames = 0,
    bad = 0,
    sum = 0,
    most = 0,
    run = 0,
    longest = 0,
    ms = 0,
    over = 0,
    roll = 0,
    hem = 0,
    through = 0;
  const where = new Map<string, number>();
  for (let k = 0; k < secs * 60; k++) {
    const t = k / 60;
    env.update(1 / 60, { pos: [0, 2, 0], fwd: [0, 0, 1] } as never, () => 0);
    const at = performance.now();
    c.update(1 / 60, move(t, c), env, null);
    ms += performance.now() - at;
    cape.write(c.skin);
    if (cape.open < 1) continue;
    // how far it is blown up: the middle of the back , and the hem, both m above where they rest; and whether anything is above the shoulders
    const up = (i: number, j: number) =>
      cape.p[(j * W + i) * 3 + 1] - cape.p[(W >> 1) * 3 + 1] - (cape.rest[(j * W + i) * 3 + 1] - cape.rest[(W >> 1) * 3 + 1]);
    roll = Math.max(roll, up(W >> 1, 8));
    let high = 0;
    for (let i = 0; i < W; i++) {
      high += up(i, H - 1) / W;
      if (cape.p[((H - 1) * W + i) * 3 + 1] > cape.p[(W >> 1) * 3 + 1]) over += 1 / W;
    }
    hem = Math.max(hem, high);
    const x = pierced(cape.p);
    frames++;
    sum += x.length;
    most = Math.max(most, x.length);
    run = x.length ? run + 1 : 0;
    longest = Math.max(longest, run);
    if (x.length) bad++;
    if (onArms(c.skin, cape.p)) through++;
    for (const [a] of x) {
      const w = `u ${((a % W) / (W - 1)).toFixed(1)} v ${(Math.floor(a / W) / (H - 1)).toFixed(1)}`;
      where.set(w, (where.get(w) ?? 0) + 1);
    }
  }
  all += sum / frames;
  console.log(
    `${name.padEnd(20)} back up ${roll.toFixed(2)} m, hem up ${hem.toFixed(2)} m at most; hem above the shoulders ${((over / frames) * 100).toFixed(1)} %`,
  );
  console.log(
    `${name.padEnd(20)} ${((bad / frames) * 100).toFixed(0).padStart(3)} % of frames, mean ${(sum / frames).toFixed(1).padStart(5)}, most ${String(most).padStart(3)}, longest ${(longest / 60).toFixed(1).padStart(4)} s, over an arm ${((through / frames) * 100).toFixed(0)} %, ${(ms / secs / 60).toFixed(2)} ms   ` +
      [...where]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([w]) => w)
        .join(', '),
  );
}
console.log(`mean over all: ${(all / chosen.length).toFixed(2)}`);
