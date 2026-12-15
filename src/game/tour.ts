// The cinematic tour: hand-keyed camera moves through the valley, each with its own time of day, weather and lightning, while the
// wanderer walks the path by itself. It plays behind the menu, and on C
import { add, len, lerp, norm, sstep, sub, type Vec2, type Vec3 } from '../math.js';
import type { Camera } from '../render/frame.js';
import type { Game } from './game.js';
import { GOLDEN_HOUR } from './environment.js';

/** One shot of the tour: length in seconds, where the wanderer starts, walking speed, time, weather, lightning [time, x, z], and the camera at local time 0..1 */
interface Shot {
  len: number;
  start: Vec2;
  walk?: number;
  head?: number;
  hour?: number;
  weather?: number;
  bolts?: Vec3[];
  cam: (g: Game, t: number) => Camera;
}

/** Each camera move is a function of its local time 0..1 */
const look = (p: Vec3, at: Vec3, fov: number, dof = 0): Camera => ({
  pos: p,
  fwd: norm(sub(at, p)),
  fov: (fov * Math.PI) / 180,
  focus: len(sub(at, p)),
  dof,
});
const above = (g: Game, x: number, z: number, h: number): Vec3 => [x, Math.max(g.world.heightAt(x, z), 0) + h, z],
  ease = (t: number) => sstep(0, 1, t),
  slow = (t: number) => sstep(-0.1, 1.1, t);
const SHOTS: Shot[] = [
  {
    len: 9,
    start: [2.5, 176],
    walk: 1.55,
    cam: (g, t) => {
      const e = ease(t),
        h = g.hero.pos;
      return look(
        above(g, lerp(-1.5, 0.2, e), h[2] + lerp(3.4, 6.5, e), lerp(0.45, 2.1, e)),
        add(h, [0.5, lerp(1.15, 1.9, e), -6]),
        46,
        0.25 * (1 - e),
      );
    },
  },
  {
    len: 7,
    start: [-1, 150],
    walk: 1.55,
    cam: (g, t) => {
      const h = g.hero.pos;
      return look(add(h, [lerp(3, 2.2, t), lerp(0.9, 1.35, t), lerp(-2.6, -3.1, t)]), add(h, [0, 1.3, 0]), 36, 0.5);
    },
  },
  {
    len: 8,
    start: [-6, 100],
    cam: (g, t) => {
      const e = slow(t);
      return look(above(g, lerp(-15, 9, e), lerp(91, 81, e), lerp(1.5, 1.9, e)), [lerp(4, 14, e), lerp(5, 7, e), 44], 48);
    },
  },
  {
    len: 8,
    start: [-6, 100],
    cam: (_g, t) => {
      const e = slow(t);
      return look([lerp(19, 8, e), lerp(1.3, 4.5, e), lerp(66, 14, e)], [lerp(0, -60, e), lerp(9, 24, e), lerp(-30, -180, e)], 46);
    },
  },
  {
    len: 8,
    start: [-196, -112],
    head: 0.2,
    walk: 1.6,
    cam: (g, t) => {
      const e = ease(t),
        p = g.world.pagoda,
        a = lerp(0.95, 0.35, e);
      return look(add(p, [Math.sin(a) * 62, lerp(3, 30, e), Math.cos(a) * 62]), add(p, [0, lerp(13, 17, e), 0]), 50);
    },
  },
  {
    len: 8,
    start: [-1, 158],
    walk: 1.6,
    hour: 15.2,
    weather: 3,
    bolts: [
      [1.6, -60, 330],
      [5.2, 40, 290],
    ],
    cam: (g, t) => {
      const h = g.hero.pos;
      return look(add(h, [lerp(1.5, 0.9, t), lerp(0.9, 1.25, t), lerp(-3.6, -3, t)]), add(h, [0.1, 1.42, 0]), 44, 0.2);
    },
  },
  {
    len: 5,
    start: [-6, 100],
    hour: 16.9,
    weather: 3,
    bolts: [
      [1.1, 60, -150],
      [3.2, -40, -120],
    ],
    cam: (g, t) => look(above(g, lerp(-12, -10, t), 92, 1.6), [8, 13, 44], 56),
  },
  {
    len: 8,
    start: [1, 172],
    walk: 1.55,
    hour: 4.3,
    cam: (g, t) => {
      const e = ease(t),
        h = g.hero.pos;
      return look(above(g, lerp(-2.4, -1, e), h[2] + 4.8, lerp(0.7, 1.6, e)), add(h, [1.2, lerp(2.2, 2.7, e), -6]), 52, 0.05);
    },
  },
  {
    len: 8,
    start: [-2, 152],
    walk: 1.5,
    hour: 12.5,
    weather: 1,
    cam: (g, t) => {
      const e = ease(t);
      return look(above(g, lerp(-5.5, -3.2, e), lerp(134, 131, e), lerp(2.6, 1.5, e)), add(g.hero.pos, [0, 1.2, 0]), 44, 0.12);
    },
  },
  {
    len: 9,
    start: [0, 140],
    walk: 5.4,
    cam: (g, t) => {
      const e = ease(t),
        a = lerp(-0.55, 0.45, e);
      return look(
        above(g, -20 + Math.sin(a) * 30, lerp(190, 140, e), lerp(24, 44, e)),
        [lerp(0, 10, e), lerp(8, 24, e), lerp(60, -120, e)],
        52,
      );
    },
  },
];
const TOUR_LENGTH = SHOTS.reduce((a, s) => a + s.len, 0);

export class Tour {
  playing = false;
  /** seconds since the tour began */
  t = 0;
  private shot = -1;
  /** what the player had before the tour, given back after it */
  private saved: { hour: number; weather: number; pos: Vec3; heading: number } | null = null;

  /** Starts or stops the tour. It sets its own time and weather; stopping puts the wanderer, the clock and the weather back */
  play(g: Game, on: boolean) {
    if (on === this.playing) return;
    this.playing = on;
    this.t = 0;
    this.shot = -1;
    const { env, hero } = g;
    if (on) {
      this.saved = { hour: env.hour, weather: env.index, pos: [...hero.pos], heading: hero.heading };
      return;
    }
    const s = this.saved;
    if (!s) return;
    env.setHour(s.hour);
    env.setWeather(s.weather);
    env.holdStorm = false;
    hero.teleport(s.pos[0], s.pos[2], s.heading);
    g.renderer.cut();
    g.rig.reset(hero.pos);
  }
  /** Advances the tour; returns the camera */
  step(g: Game, dt: number): Camera {
    let t = this.t % TOUR_LENGTH,
      i = 0;
    while (i < SHOTS.length - 1 && t >= SHOTS[i].len) t -= SHOTS[i++].len;
    const s = SHOTS[i],
      { env, hero } = g;
    if (this.shot !== i) {
      // a cut: set the scene, and let the wanderer walk for a moment so that the shot starts mid-stride
      this.shot = i;
      env.setHour(s.hour ?? GOLDEN_HOUR);
      env.setWeather(s.weather ?? 0);
      env.holdStorm = true;
      g.renderer.cut();
      hero.teleport(s.start[0], s.start[1], Math.PI + (s.head ?? 0));
      for (let k = 0; k < 90; k++) this.#walk(g, s, 1 / 60);
      env.update(0, g.camera, g.ground);
    }
    for (const [when, x, z] of s.bolts ?? []) if (t < when && t + dt >= when) g.strike(x, z);
    this.#walk(g, s, dt);
    const c = s.cam(g, t / s.len);
    c.pos[1] = Math.max(c.pos[1], g.ground(c.pos[0], c.pos[2]) + 0.35, 0.3);
    this.t += dt;
    return c;
  }
  /** The wanderer walks along the path, towards a point a little ahead */
  #walk(g: Game, s: Shot, dt: number) {
    let m: Vec2 = [0, 0];
    if (s.walk) {
      const path = g.world.path,
        P = path.points,
        [x, , z] = g.hero.pos;
      const q = Math.min(path.nearestPoint(x, z) + 3, path.n - 1) * 4,
        dx = P[q] - x,
        dz = P[q + 2] - z,
        l = Math.hypot(dx, dz);
      if (l > 0.5) m = [(dx / l) * s.walk, (dz / l) * s.walk];
    }
    g.hero.update(dt, m, g.env, null);
  }
}
