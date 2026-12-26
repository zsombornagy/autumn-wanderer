// Puts the cape through every way of moving, without drawing, and counts where it passes through itself: threads of the cloth that pierce a
// face of it elsewhere. For each motion: the share of frames with any, the mean and the most in a frame, the longest time they last, and where
// on the cape they sit (u across from the right front edge to the left, v down from the collar). Run: see the README (tools)
import { Character } from '../src/game/character.js';
import { Environment, WEATHER } from '../src/game/environment.js';
import { Collision } from '../src/world/collision.js';
import type { Cape } from '../src/game/cape.js';
import { pierced } from './pierce.js';

const W = 27,
  H = 26,
  world = new Collision(() => 0);

type Move = (t: number, c: Character) => [number, number];
const go = (v: number, a: number): [number, number] => [Math.sin(a) * v, Math.cos(a) * v],
  every = (t: number, s: number) => t % s < 1 / 60;
const MOTIONS: [name: string, weather: number, move: Move][] = [
  ['stands', 0, () => [0, 0]],
  ['stands in a storm', 3, () => [0, 0]],
  ['walks', 0, () => go(2.1, 0)],
  ['walks, windy', 1, () => go(2.1, 1)],
  ['runs', 0, () => go(5.6, 0)],
  ['runs and stops', 0, t => (t % 4 < 2 ? go(5.6, 0) : [0, 0])],
  ['runs in circles', 0, t => go(5.6, t * 1.6)],
  ['runs, turns back', 0, t => go(5.6, Math.floor(t / 1.5) * Math.PI)],
  ['runs in a storm', 3, t => go(5.6, Math.floor(t / 2) * 1.3)],
  ['walks to and fro', 0, t => (t % 3 < 2 ? go(2.1, Math.floor(t / 3) * 2.4) : [0, 0])],
  ['jumps running', 0, (t, c) => (every(t, 1.7) && c.jump(), go(5.6, t * 0.4))],
  ['jumps on the spot', 0, (t, c) => (every(t, 1.7) && c.jump(), [0, 0])],
  ['rolls', 0, (t, c) => (every(t, 2.2) && c.roll(), go(5.6, Math.floor(t / 2.2) * 1.1))],
  ['rolls, then stands', 0, (t, c) => (every(t, 4) && c.roll(), t % 4 < 1.2 ? go(5.6, Math.floor(t / 4) * 1.1) : [0, 0])],
  [
    'glides',
    0,
    (t, c) => {
      if (t === 0) c.jump();
      if (c.flying && !c.hold) c.slopeY = 60; // from the top of a tower
      c.hold = c.flying;
      return go(5.6, Math.sin(t * 0.7) * 0.8);
    },
  ],
];
const secs = +(process.argv[2] ?? 16),
  rate = +(process.argv[3] ?? 240),
  only = process.argv[4]?.split('|');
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
    ms = 0;
  const where = new Map<string, number>();
  for (let k = 0; k < secs * 60; k++) {
    const t = k / 60;
    env.update(1 / 60, { pos: [0, 2, 0], fwd: [0, 0, 1] } as never, () => 0);
    const at = performance.now();
    c.update(1 / 60, move(t, c), env, null);
    ms += performance.now() - at;
    if (k < 60) continue;
    const x = pierced(cape.p);
    frames++;
    sum += x.length;
    most = Math.max(most, x.length);
    run = x.length ? run + 1 : 0;
    longest = Math.max(longest, run);
    if (x.length) bad++;
    for (const [a] of x) {
      const w = `u ${((a % W) / (W - 1)).toFixed(1)} v ${(Math.floor(a / W) / (H - 1)).toFixed(1)}`;
      where.set(w, (where.get(w) ?? 0) + 1);
    }
  }
  all += sum / frames;
  console.log(
    `${name.padEnd(20)} ${((bad / frames) * 100).toFixed(0).padStart(3)} % of frames, mean ${(sum / frames).toFixed(1).padStart(5)}, most ${String(most).padStart(3)}, longest ${(longest / 60).toFixed(1).padStart(4)} s, ${(ms / secs / 60).toFixed(2)} ms   ` +
      [...where]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([w]) => w)
        .join(', '),
  );
}
console.log(`mean over all: ${(all / chosen.length).toFixed(2)}`);
