// Pushes the wanderer into everything that stands about the houses, from all sides, without drawing, and reports where they tremble (up and down or
// to and fro) or get stuck: a gap between two things too narrow for them, a floor they are pushed onto and off again. Run: as tools/capesim.ts
import { Character } from '../src/game/character.js';
import { Environment } from '../src/game/environment.js';
import { Collision } from '../src/world/collision.js';
import { solidOf } from '../src/world/parts.js';
import { plans } from '../src/world/village.js';

const only = process.argv[2]?.split(',').map(Number),
  WAYS = 16,
  TIME = 3.5;
let found = 0;
plans().forEach((p, n) => {
  if (only && !only.includes(n)) return;
  const w = new Collision(() => 0),
    at = { x: 0, y: 0, z: 0, yaw: 0 };
  for (const b of p.floors) w.addFloor(solidOf(at, b));
  for (const b of p.solids) w.addWall(solidOf(at, b));
  for (const [x, z, s] of p.rocks ?? []) w.addPost(x, z, s * 0.9, 0, s * 0.8);
  const env = new Environment(),
    places = new Map<string, { n: number; up: number; side: number; stuck: number; from: string }>(),
    // a target every 0.7 m wherever there is something to walk into
    reach = Math.ceil(p.radius) + 1;
  env.dayLength = 0;
  env.autoWeather = false;
  for (let tx = -reach; tx <= reach; tx += 0.7)
    for (let tz = -reach; tz <= reach; tz += 0.7) {
      const near = [...p.solids, ...p.floors].some(
        b => Math.abs(tx - b.c[0]) < b.h[0] + 0.6 && Math.abs(tz - b.c[2]) < b.h[2] + 0.6 && b.c[1] - b.h[1] < 1.7,
      );
      if (!near) continue;
      for (let k = 0; k < WAYS; k++) {
        const a = (k / WAYS) * 2 * Math.PI,
          c = new Character(w),
          x0 = tx - Math.sin(a) * 1.4,
          z0 = tz - Math.cos(a) * 1.4,
          free: [number, number, number] = [x0, w.ground(x0, z0), z0];
        w.collide(free, 0.3);
        if (Math.hypot(free[0] - x0, free[2] - z0) > 0.01) continue; // starts in something
        c.teleport(x0, z0, a);
        let turns = 0,
          sides = 0,
          last = [0, 0, 0],
          was = [...c.pos];
        const path: number[][] = [];
        for (let t = 0; t < TIME; t += 1 / 60) {
          c.update(1 / 60, [Math.sin(a) * 2.1, Math.cos(a) * 2.1], env, null);
          const d = c.pos.map((v, i) => v - was[i]);
          was = [...c.pos];
          path.push(was);
          if (d[1] * last[1] < 0 && Math.min(Math.abs(d[1]), Math.abs(last[1])) > 0.003) turns++;
          if (d[0] * last[0] + d[2] * last[2] < 0 && Math.hypot(d[0], d[2]) > 0.006) sides++;
          if (Math.abs(d[1]) > 0.003) last[1] = d[1];
          last = [d[0], last[1], d[2]];
        }
        if (turns < 8 && sides < 12) continue;
        const e = path[path.length - 1],
          key = `${(Math.round(e[0] * 2) / 2).toFixed(1)}, ${(Math.round(e[2] * 2) / 2).toFixed(1)}`,
          v = places.get(key) ?? {
            n: 0,
            up: 0,
            side: 0,
            stuck: 0,
            from: `${x0.toFixed(2)},${z0.toFixed(2)} heading ${((a * 180) / Math.PI).toFixed(0)}`,
          };
        v.n++;
        v.up = Math.max(v.up, turns);
        v.side = Math.max(v.side, sides);
        places.set(key, v);
        found++;
      }
    }
  for (const [k, v] of [...places].sort((a, b) => b[1].n - a[1].n).slice(0, 8))
    console.log(
      `${n} ${p.kind.padEnd(7)} at ${k.padEnd(11)} ${String(v.n).padStart(3)} ways, turns up/down ${v.up}, to/fro ${v.side}; from ${v.from}`,
    );
});
console.log(found ? `${found} walks tremble` : 'nobody trembles');
