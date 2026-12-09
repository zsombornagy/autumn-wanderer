// Input-independent game state: walking, clock, weather, camera and the cinematic tour
import { add, clamp, damp, len, lerp, mad, norm, sat, sstep, sub, type Vec2, type Vec3 } from '../math.js';
import { Environment, WEATHER, sunAt } from './environment.js';
import { Hero } from './hero.js';
import { People } from './people.js';
import { buildBodyInBackground } from './body.js';
import { GPU } from '../render/gl.js';
import { Renderer, VIEWS } from '../render/renderer.js';
import type { Camera } from '../render/frame.js';
import { World } from '../world/world.js';
import { quality } from '../quality.js';
/** One shot of the tour: length in seconds, where the wanderer starts, walking speed, time, weather, lightning [time, x, z], and the camera at local time 0..1 */
interface Shot { len: number; start: Vec2; walk?: number; head?: number; hour?: number; weather?: number; bolts?: Vec3[]; cam: (g: Game, t: number) => Camera }

/** Over-the-shoulder camera on a boom. In order of priority:
 *  1. never closer than MARGIN to terrain, decks, rocks, trunks or walls
 *  2. small bumps lift it, so looking up from a low angle slides along the ground
 *  3. anything bigger shortens the boom at once, and the boom grows back slowly */
const MARGIN = 0.34;
/** Walking and running speed, m/s */
const WALK = 2.1, RUN = 6.8;
class CameraRig {
  yaw = 0.1; pitch = -0.045; dist = 4.2; focus: Vec3 = [0, 0, 0]; boom = 4.2; lift = 0; t = 0; side = 0.6;
  reset(p: Vec3) { this.focus = add(p, [0, 1.45, 0]); this.boom = this.dist; this.lift = 0; }
  look(dx: number, dy: number) { this.yaw += dx * 0.0026; this.pitch = clamp(this.pitch - dy * 0.0026, -1.1, 0.75); }
  update(dt: number, hero: Hero, world: World): Camera {
    this.t += dt; const tgt = add(hero.pos, [0, 1.45, 0]), d = sub(tgt, this.focus); this.focus = len(d) > 8 ? tgt : mad(this.focus, d, damp(12, dt));
    // gliding, the camera rises behind the wanderer and looks down on it, over the trees rather than through them
    const { sin, cos, max, min } = Math, pitch = Math.max(-1.1, this.pitch - 0.32 * hero.glide), cp = cos(pitch), fw: Vec3 = [sin(this.yaw) * cp, sin(pitch), -cos(this.yaw) * cp], rt: Vec3 = [cos(this.yaw), 0, sin(this.yaw)], lifted = (q: Vec3, n: number): Vec3 => [q[0], q[1] + max(n, 0), q[2]];
    // the shoulder offset shrinks next to walls and trunks
    // found in 2 cm steps and slid in at up to 2.5 m/s, so that walking along a wall does not make it jump in notches
    let s = 0.62 * min(1, this.dist / 4); while (s > 0 && world.blocked(mad(this.focus, rt, s), MARGIN)) s -= 0.02; s = max(s, 0); this.side = s < this.side ? max(s, this.side - 2.5 * dt) : this.side + (s - this.side) * damp(4, dt);
    const root = mad(this.focus, rt, this.side), want = this.dist + hero.speed * 0.12 + 1.6 * hero.glide, need = (p: Vec3) => world.floorNear(p[0], p[2]) + MARGIN - p[1], at = (k: number) => mad(root, fw, -k), risen = (k: number) => { const q = at(k); return lifted(q, need(q)); };
    let free = 0.5;
    for (let k = 0.5; k <= want; k += 0.1) { const q = at(k), n = need(q); if (n > 1.1 || world.blocked(lifted(q, n), MARGIN, false)) break; free = k; }
    for (let k = free + 0.02; k < Math.min(free + 0.1, want); k += 0.02) { const q = at(k), n = need(q); if (n > 1.1 || world.blocked(lifted(q, n), MARGIN, false)) break; free = k; }      // then to 2 cm
    while (free > 0.6 && world.blocked(risen(free), MARGIN)) free -= 0.02;
    this.boom = free < this.boom ? free : this.boom + (free - this.boom) * damp(2.6, dt);
    let p = at(this.boom); const n = max(need(p), 0); this.lift = n > this.lift ? n : this.lift + (n - this.lift) * damp(5, dt); p[1] += this.lift;
    if (world.blocked(p, MARGIN - 0.06)) {                       // growing back may pass through a trunk: step over it, otherwise stay in front
      let found = false;
      for (let b = this.boom + 0.1; b < free + 0.1 && !found; b += 0.1) if (!world.blocked(risen(b), MARGIN - 0.06)) { this.boom = b; p = risen(b); found = true; }
      for (let b = this.boom - 0.1; b > 0 && !found; b -= 0.1) if (!world.blocked(risen(b), MARGIN - 0.06)) { this.boom = b; p = risen(b); found = true; }
    }
    const sway = 0.008 * (1 + sat(hero.speed / 5) * 2); p = add(p, [sin(this.t * 1.1) * sway, sin(this.t * 1.7 + 1) * sway, 0]); p[1] = max(p[1], world.floorNear(p[0], p[2]) + MARGIN - 0.02);
    return { pos: p, fwd: fw, fov: lerp(50, 57, sstep(2.5, 5.5, hero.speed)) * Math.PI / 180, focus: this.boom, dof: 0.1 };
  }
}

// ---------------------------------------------------------------- hand-keyed camera moves, each a function of its local time 0..1
const look = (p: Vec3, at: Vec3, fov: number, dof = 0): Camera => ({ pos: p, fwd: norm(sub(at, p)), fov: fov * Math.PI / 180, focus: len(sub(at, p)), dof });
const above = (g: Game, x: number, z: number, h: number): Vec3 => [x, Math.max(g.world.heightAt(x, z), 0) + h, z], ease = (t: number) => sstep(0, 1, t), slow = (t: number) => sstep(-0.1, 1.1, t);
const SHOTS: Shot[] = [
  { len: 9, start: [2.5, 176], walk: 1.55, cam: (g, t) => { const e = ease(t), h = g.hero.pos; return look(above(g, lerp(-1.5, 0.2, e), h[2] + lerp(3.4, 6.5, e), lerp(0.45, 2.1, e)), add(h, [0.5, lerp(1.15, 1.9, e), -6]), 46, 0.25 * (1 - e)); } },
  { len: 7, start: [-1, 150], walk: 1.55, cam: (g, t) => { const h = g.hero.pos; return look(add(h, [lerp(3, 2.2, t), lerp(0.9, 1.35, t), lerp(-2.6, -3.1, t)]), add(h, [0, 1.3, 0]), 36, 0.5); } },
  { len: 8, start: [-6, 100], cam: (g, t) => { const e = slow(t); return look(above(g, lerp(-15, 9, e), lerp(91, 81, e), lerp(1.5, 1.9, e)), [lerp(4, 14, e), lerp(5, 7, e), 44], 48); } },
  { len: 8, start: [-6, 100], cam: (g, t) => { const e = slow(t); return look([lerp(19, 8, e), lerp(1.3, 4.5, e), lerp(66, 14, e)], [lerp(0, -60, e), lerp(9, 24, e), lerp(-30, -180, e)], 46); } },
  { len: 8, start: [-196, -112], head: 0.2, walk: 1.6, cam: (g, t) => { const e = ease(t), p = g.world.pagoda, a = lerp(0.95, 0.35, e); return look(add(p, [Math.sin(a) * 62, lerp(3, 30, e), Math.cos(a) * 62]), add(p, [0, lerp(13, 17, e), 0]), 50); } },
  { len: 8, start: [-1, 158], walk: 1.6, hour: 15.2, weather: 3, bolts: [[1.6, -60, 330], [5.2, 40, 290]], cam: (g, t) => { const h = g.hero.pos; return look(add(h, [lerp(1.5, 0.9, t), lerp(0.9, 1.25, t), lerp(-3.6, -3, t)]), add(h, [0.1, 1.42, 0]), 44, 0.2); } },
  { len: 5, start: [-6, 100], hour: 16.9, weather: 3, bolts: [[1.1, 60, -150], [3.2, -40, -120]], cam: (g, t) => look(above(g, lerp(-12, -10, t), 92, 1.6), [8, 13, 44], 56) },
  { len: 8, start: [1, 172], walk: 1.55, hour: 4.3, cam: (g, t) => { const e = ease(t), h = g.hero.pos; return look(above(g, lerp(-2.4, -1, e), h[2] + 4.8, lerp(0.7, 1.6, e)), add(h, [1.2, lerp(2.2, 2.7, e), -6]), 52, 0.05); } },
  { len: 8, start: [-2, 152], walk: 1.5, hour: 12.5, weather: 1, cam: (g, t) => { const e = ease(t); return look(above(g, lerp(-5.5, -3.2, e), lerp(134, 131, e), lerp(2.6, 1.5, e)), add(g.hero.pos, [0, 1.2, 0]), 44, 0.12); } },
  { len: 9, start: [0, 140], walk: 5.4, cam: (g, t) => { const e = ease(t), a = lerp(-0.55, 0.45, e); return look(above(g, -20 + Math.sin(a) * 30, lerp(190, 140, e), lerp(24, 44, e)), [lerp(0, 10, e), lerp(8, 24, e), lerp(60, -120, e)], 52); } },
];
export const TOUR_LENGTH = SHOTS.reduce((a, s) => a + s.len, 0);

export class Game {
  /** keys held down, lower case */
  keys = new Set<string>(); touring = false; tourT = 0; shot = -1; held = 0;
  /** thumb stick, -1..1 on each axis, or null */
  stick: Vec2 | null = null;
  rig = new CameraRig(); onNotice: ((text: string) => void) | null = null; autoWalk = 0;
  camera: Camera = { pos: [0, 20, 150], fwd: [0, 0, -1], fov: 0.87, focus: 12, dof: 0 };
  private saved: { hour: number, weather: number, pos: Vec3, heading: number } | null = null;
  constructor(readonly world: World, readonly env: Environment, readonly hero: Hero, readonly renderer: Renderer, readonly people: People) { this.rig.reset(hero.pos); }

  ground = (x: number, z: number) => this.world.ground(x, z);
  strike(x: number, z: number) { this.env.lightning([x, Math.max(this.ground(x, z), 0), z]); }
  press(k: string) {
    const { env, renderer: r } = this, say = (s: string) => this.onNotice?.(s);
    if (k === 'q' || k === 'e') { env.shift(k === 'e' ? 1 / 6 : -1 / 6); this.held = 0; say(env.clock); }
    if (k === 't') say(env.nextTime());
    if (k === 'n') say(env.toggleNight());
    if (k === 'r') say(env.nextWeather());
    if (k === 'p') say(env.toggleClock());
    if (k === 'l') { const a = this.rig.yaw + 0.18, p = this.camera.pos; this.strike(p[0] + Math.sin(a) * 230, p[2] - Math.cos(a) * 230); }
    if (k === 'v') { r.debugView = (r.debugView + 1) % VIEWS.length; say('View: ' + VIEWS[r.debugView]); }
    if (k === 'c') this.tour(!this.touring);
    if (k === 'jump' && !this.touring) this.hero.jump();
    if (k === 'roll' && !this.touring) this.hero.roll();
  }
  tour(on: boolean) {
    if (on === this.touring) return; this.touring = on; this.tourT = 0; this.shot = -1; this.env.frozen = on;
    if (on) { this.saved = { hour: this.env.hour, weather: this.env.index, pos: [...this.hero.pos], heading: this.hero.heading }; return; }
    const s = this.saved; if (!s) return; this.env.setHour(s.hour); this.env.setWeather(s.weather); this.env.holdStorm = false; this.hero.teleport(s.pos[0], s.pos[2], s.heading); this.renderer.cut(); this.rig.reset(this.hero.pos);
  }
  update(dt: number) {
    const { env, hero, keys, rig } = this, back = keys.has('q'), fore = keys.has('e');
    if (back !== fore && !this.touring) { this.held += dt; if (this.held > 0.3) { env.shift((fore ? 1.1 : -1.1) * dt); this.onNotice?.(env.clock); } }          // tap for ten minutes, hold to run the clock
    env.update(dt, this.camera, this.ground);
    if (this.touring) this.#tourStep(dt);
    else {
      const has = (k: string) => +keys.has(k), f = has('w') - has('s'), r = has('d') - has('a'), c = Math.cos(rig.yaw), s = Math.sin(rig.yaw), k = Math.hypot(f, r), st = k ? null : this.stick, m = st ? Math.min(1, Math.hypot(st[0], st[1])) : 0;
      const v = this.autoWalk || (k ? (keys.has('shift') ? RUN : WALK) : m > 0.12 ? lerp(WALK * Math.min(1, m / 0.6), RUN, sstep(0.82, 0.98, m)) : 0);       // a thumb stick pushed to its edge runs
      const [F, R] = k ? [f / k, r / k] : st && m > 0.12 ? [st[1] / Math.hypot(st[0], st[1]), st[0] / Math.hypot(st[0], st[1])] : [1, 0]; hero.hold = keys.has('jump') && !this.touring; hero.update(dt, [(s * F + c * R) * v, (-c * F + s * R) * v], env, rig.yaw); this.camera = rig.update(dt, hero, this.world);
    }
    this.people.update(dt, env, this.camera.pos as Vec3, [hero.pos]);
    for (const w of this.people.walkers) {                                // nobody walks through anybody
      const p = w.body.pos, dx = hero.pos[0] - p[0], dz = hero.pos[2] - p[2], d = Math.hypot(dx, dz);
      if (d < 0.6 && d > 1e-4 && Math.abs(hero.pos[1] - p[1]) < 1.5) { hero.pos[0] = p[0] + dx / d * 0.6; hero.pos[2] = p[2] + dz / d * 0.6; }
    }
    hero.cape.write();
  }
  #tourStep(dt: number) {
    let t = this.tourT % TOUR_LENGTH, i = 0; while (i < SHOTS.length - 1 && t >= SHOTS[i].len) t -= SHOTS[i++].len;
    const s = SHOTS[i], { env, hero } = this;
    if (this.shot !== i) { this.shot = i; env.setHour(s.hour ?? 16.39); env.setWeather(s.weather ?? 0); env.holdStorm = true; this.renderer.cut(); hero.teleport(s.start[0], s.start[1], Math.PI + (s.head ?? 0)); for (let k = 0; k < 90; k++) this.#follow(s, 1 / 60); env.update(0, this.camera, this.ground); }
    for (const [when, x, z] of s.bolts ?? []) if (t < when && t + dt >= when) this.strike(x, z);
    this.#follow(s, dt); const c = this.camera = s.cam(this, t / s.len); c.pos[1] = Math.max(c.pos[1], this.ground(c.pos[0], c.pos[2]) + 0.35, 0.3); this.tourT += dt;
  }
  /** Walks along the path */
  #follow(s: Shot, dt: number) {
    let m: Vec2 = [0, 0];
    if (s.walk) {
      const P = this.world.path, n = P.length / 4, [x, , z] = this.hero.pos; let b = 0, bd = 1e9;
      for (let k = 0; k < n; k++) { const d = Math.hypot(P[k * 4] - x, P[k * 4 + 2] - z); if (d < bd) { bd = d; b = k; } }
      const q = Math.min(b + 3, n - 1) * 4, dx = P[q] - x, dz = P[q + 2] - z, l = Math.hypot(dx, dz); if (l > 0.5) m = [dx / l * s.walk, dz / l * s.walk];
    }
    this.hero.update(dt, m, this.env, null);
  }
}
/** Builds everything. onProgress(text, 0..1) */
export async function createGame(canvas: HTMLCanvasElement, onProgress: (text: string, part: number) => void, { light = false } = {}) {
  const gpu = new GPU(canvas, { light }), q = quality(gpu), env = new Environment(), world = new World(gpu, q), hero = new Hero(world, q.capeRate), renderer = new Renderer(gpu, q, world, env, hero);
  const body = buildBodyInBackground();
  await gpu.finish(p => onProgress('Compiling shaders', p * 0.1));
  await world.generate(sunAt(16.39), (text, p) => onProgress(text, 0.1 + p * 0.8));
  onProgress('Dressing the wanderer', 0.95); const people = new People(world); renderer.init(await body, people);
  onProgress('Lighting the lanterns', 0.99); hero.teleport(0.6, 146, Math.PI);
  return new Game(world, env, hero, renderer, people);
}
export { WEATHER };
