// The people of the valley: villagers, pilgrims and monks walking the path. Each has a stretch of path it goes up and down, keeping to its
// side, slowing for whoever is in the way, and stopping now and then at a wayside shrine to bow. They are animated by the same procedural
// walk as the wanderer (hero.ts), without cape, swords or footprints; far from the camera only their position is kept up
import { RNG, lerp, mix3, type Vec3 } from '../math.js';
import { Hero } from './hero.js';
import type { Environment } from './environment.js';
import type { World } from '../world/world.js';

/** Garment colours for hero_fs, linear: jacket, its woven pattern, trousers, sash and its pattern, scarf; and whether a straw hat is worn */
export interface Outfit { jacket: Vec3; pattern: Vec3; hakama: Vec3; sash: Vec3; sash2: Vec3; scarf: Vec3; hat: boolean }
/** The wanderer's own clothes */
export const WANDERER: Outfit = { jacket: [0.020, 0.030, 0.066], pattern: [0.22, 0.25, 0.32], hakama: [0.060, 0.052, 0.050], sash: [0.155, 0.020, 0.016], sash2: [0.34, 0.16, 0.045], scarf: [0.30, 0.255, 0.19], hat: true };

const DYES: Vec3[] = [[0.020, 0.030, 0.066], [0.09, 0.075, 0.05], [0.16, 0.13, 0.09], [0.05, 0.07, 0.05], [0.12, 0.035, 0.03], [0.22, 0.2, 0.17], [0.035, 0.035, 0.04], [0.10, 0.11, 0.13]];
const SASHES: Vec3[] = [[0.155, 0.020, 0.016], [0.05, 0.08, 0.15], [0.25, 0.2, 0.12], [0.03, 0.03, 0.03], [0.3, 0.12, 0.03]];

export class Walker {
  readonly body: Hero; readonly outfit: Outfit;
  /** where it is going along the path (metres from its far end), which way, and its stretch */
  s: number; dir: number; lane: number; speed: number; wait = 0; done = new Set<number>();
  /** drawn this frame: near enough to the camera */
  near = false;
  constructor(world: World, rng: RNG, readonly from: number, readonly to: number) {
    this.body = new Hero(world, 0, false);
    const monk = rng.f() < 0.2, j = monk ? [0.16, 0.13, 0.09] as Vec3 : DYES[Math.floor(rng.f() * DYES.length)];
    this.outfit = {
      jacket: j, pattern: mix3(j, [0.3, 0.3, 0.3], rng.r(0.15, 0.5)), hakama: monk ? [0.03, 0.03, 0.035] : DYES[Math.floor(rng.f() * DYES.length)],
      sash: SASHES[Math.floor(rng.f() * SASHES.length)], sash2: [rng.r(0.15, 0.35), rng.r(0.1, 0.2), rng.r(0.04, 0.1)], scarf: mix3([0.3, 0.255, 0.19], DYES[Math.floor(rng.f() * DYES.length)], rng.r(0, 0.8)), hat: !monk && rng.f() < 0.65,
    };
    this.s = rng.r(from, to); this.dir = rng.f() < 0.5 ? 1 : -1; this.lane = rng.r(0.5, 0.9); this.speed = rng.r(1.05, 1.45);
  }
}

export class People {
  readonly walkers: Walker[] = [];
  private readonly rng = new RNG(808); private readonly arc: number[] = [0]; private shrines: { x: number, z: number, s: number }[] = [];
  constructor(readonly world: World) {
    const P = world.path, n = P.length / 4;
    for (let i = 1; i < n; i++) this.arc.push(this.arc[i - 1] + Math.hypot(P[i * 4] - P[i * 4 - 4], P[i * 4 + 2] - P[i * 4 - 2]));
    const L = this.arc[n - 1];
    // a stretch each: the village gets most of them
    const stretches: [number, number, number][] = [[5, 150, 3], [215, 360, 6], [340, 520, 3], [500, L - 5, 3]];
    for (const [a, b, k] of stretches) for (let i = 0; i < k; i++) this.walkers.push(new Walker(world, this.rng, a, Math.min(b, L - 2)));
    // shrines and jizō by the path, to stop at
    for (const s of world.sites) if (s.plan === 3 || s.plan === 4) { const a = this.#nearest(s.x, s.z); if (a.d < 9) this.shrines.push({ x: s.x, z: s.z, s: a.s }); }
    for (const w of this.walkers) { const p = this.#at(w.s, w.dir * w.lane); w.body.teleport(p[0], p[2], w.dir > 0 ? 0 : Math.PI); }
  }
  /** a point s metres along the path, side metres to the right of the way of travel */
  #at(s: number, side: number): Vec3 {
    const P = this.world.path, a = this.arc; let i = 0; while (i < a.length - 2 && a[i + 1] < s) i++;
    const t = Math.min(Math.max((s - a[i]) / Math.max(a[i + 1] - a[i], 1e-4), 0), 1), dx = P[i * 4 + 4] - P[i * 4], dz = P[i * 4 + 6] - P[i * 4 + 2], l = Math.hypot(dx, dz) || 1;
    return [lerp(P[i * 4], P[i * 4 + 4], t) - dz / l * side, 0, lerp(P[i * 4 + 2], P[i * 4 + 6], t) + dx / l * side];
  }
  #nearest(x: number, z: number) {
    const P = this.world.path; let best = 1e9, s = 0;
    for (let i = 0; i + 1 < P.length / 4; i++) {
      const ax = P[i * 4], az = P[i * 4 + 2], dx = P[i * 4 + 4] - ax, dz = P[i * 4 + 6] - az, t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / Math.max(dx * dx + dz * dz, 1e-4), 0), 1), d = Math.hypot(x - ax - dx * t, z - az - dz * t);
      if (d < best) { best = d; s = this.arc[i] + t * (this.arc[i + 1] - this.arc[i]); }
    }
    return { d: best, s };
  }
  /** cam: where the camera is; others: positions to keep clear of (the wanderer) */
  update(dt: number, env: Environment, cam: Vec3, others: Vec3[]) {
    const W = this.walkers;
    for (const w of W) {
      const b = w.body, p = b.pos, d = Math.hypot(p[0] - cam[0], p[2] - cam[2]); w.near = d < 85;
      let move: [number, number] = [0, 0], pray = 0;
      if (w.wait > 0) {                                                       // standing: at a shrine, or turning round at the end of the stretch
        w.wait -= dt; const sh = this.shrines.find(q => Math.hypot(q.x - p[0], q.z - p[2]) < 7);
        if (sh && w.wait > 0.8) { pray = 1; const dx = sh.x - p[0], dz = sh.z - p[2], l = Math.hypot(dx, dz); move = [dx / l * 0.06, dz / l * 0.06]; }
      } else {
        w.s += w.dir * w.speed * dt;
        if (w.s > w.to || w.s < w.from) { w.dir = -w.dir; w.s = Math.min(Math.max(w.s, w.from), w.to); w.wait = this.rng.r(1.5, 5); w.done.clear(); }
        for (const [k, q] of this.shrines.entries()) if (!w.done.has(k) && Math.abs(q.s - w.s) < 1.5) { w.done.add(k); if (this.rng.f() < 0.45) w.wait = this.rng.r(4, 8); }
        // walk towards a point a little ahead, on its own side; slow down behind anyone close in front, step aside a little
        const t = this.#at(w.s + w.dir * 1.5, w.dir * w.lane); let dx = t[0] - p[0], dz = t[2] - p[2], l = Math.hypot(dx, dz);
        if (l > 0.05) { dx /= l; dz /= l; }
        let slow = 1, sx = 0, sz = 0;
        for (const o of [...others, ...W.filter(x => x !== w).map(x => x.body.pos)]) {
          const ox = o[0] - p[0], oz = o[2] - p[2], od = Math.hypot(ox, oz); if (od > 3 || od < 1e-3) continue;
          const ahead = (ox * dx + oz * dz) / od; if (ahead > 0.3) slow = Math.min(slow, Math.max(0.15, (od - 0.9) / 1.6));
          const push = Math.max(0, 1.6 - od) * 0.8; sx -= ox / od * push; sz -= oz / od * push;
        }
        const v = w.speed * slow * Math.min(1, l / 0.4); move = [dx * v + sx, dz * v + sz];
        if (l > 6) w.s = this.#nearest(p[0], p[2]).s;                          // pushed far off the path: pick it up from where it is
      }
      b.pray = pray;
      if (w.near) b.update(dt, move, env, null);
      else { const y = this.world.ground(p[0] + move[0] * dt, p[2] + move[1] * dt); b.teleport(p[0] + move[0] * dt, p[2] + move[1] * dt, Math.atan2(move[0], move[1]) || b.heading); b.pos[1] = y; }
    }
  }
}
