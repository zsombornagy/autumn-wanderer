// The game: the valley, the clock and weather, the wanderer under the player's control, the people of the valley, the camera and the
// tour, updated once per frame. createGame() builds it all
import { Environment, GOLDEN_HOUR, WEATHER, sunAt } from './environment.js';
import { Character } from './character.js';
import { People } from './people.js';
import { CameraRig } from './camera.js';
import { Tour } from './tour.js';
import { START, type Landmark } from './landmarks.js';
import { steer, type Action } from './input.js';
import { buildBodyInBackground } from './body.js';
import { GPU } from '../render/gl.js';
import { Renderer, VIEWS } from '../render/renderer.js';
import type { Camera } from '../render/frame.js';
import type { World } from '../world/world.js';
import { Assets } from '../render/assets.js';
import { quality } from '../quality.js';
import type { Vec2 } from '../math.js';

export class Game {
  /** actions held down */
  readonly held = new Set<Action>();
  /** thumb stick, -1..1 on each axis, or null */
  stick: Vec2 | null = null;
  /** the menu is open: the clock and the weather wait (the tour behind the menu keeps its own) */
  paused = false;
  /** the test page walks the wanderer straight ahead at this speed */
  autoWalk = 0;
  readonly rig = new CameraRig();
  readonly film = new Tour();
  /** messages for the player: the time, the weather */
  onNotice: ((text: string) => void) | null = null;
  camera: Camera = { pos: [0, 20, 150], fwd: [0, 0, -1], fov: 0.87, focus: 12, dof: 0 };
  /** how long earlier or later has been held, s */
  private clockHeld = 0;
  constructor(
    readonly world: World,
    readonly env: Environment,
    readonly hero: Character,
    readonly renderer: Renderer,
    readonly people: People,
  ) {
    this.rig.reset(hero.pos);
  }

  get touring() {
    return this.film.playing;
  }
  tour(on: boolean) {
    this.film.play(this, on);
  }
  /** Puts the wanderer at a landmark, the camera behind it; ends the tour */
  goTo({ name, x, z, y, heading }: Landmark) {
    this.tour(false);
    this.hero.teleport(x, z, heading, y);
    this.rig.reset(this.hero.pos);
    this.rig.yaw = Math.PI - heading;
    this.rig.pitch = -0.045;
    this.renderer.cut();
    this.onNotice?.(name);
  }
  ground = (x: number, z: number) => this.world.collision.ground(x, z);
  strike(x: number, z: number) {
    this.env.lightning([x, Math.max(this.ground(x, z), 0), z]);
  }

  /** An action pressed once */
  press(k: Action) {
    const { env, renderer: r } = this,
      say = (s: string) => this.onNotice?.(s);
    switch (k) {
      case 'earlier':
      case 'later':
        env.shift(k === 'later' ? 1 / 6 : -1 / 6);
        this.clockHeld = 0;
        say(env.clock);
        break;
      case 'nextTime':
        say(env.nextTime());
        break;
      case 'night':
        say(env.toggleNight());
        break;
      case 'weather':
        say(env.nextWeather());
        break;
      case 'clock':
        say(env.toggleClock());
        break;
      case 'lightning': {
        const a = this.rig.yaw + 0.18,
          p = this.camera.pos;
        this.strike(p[0] + Math.sin(a) * 230, p[2] - Math.cos(a) * 230);
        break;
      }
      case 'view':
      case 'viewBack':
        r.debugView = (r.debugView + (k === 'view' ? 1 : VIEWS.length - 1)) % VIEWS.length;
        break;
      case 'viewFinal':
        r.debugView = 0;
        break;
      case 'tour':
        this.tour(!this.touring);
        break;
      case 'jump':
        if (!this.touring) this.hero.jump();
        break;
    }
  }
  update(dt: number) {
    const { env, hero, held, rig } = this,
      back = held.has('earlier'),
      fore = held.has('later');
    if (back !== fore && !this.touring) {
      this.clockHeld += dt;
      if (this.clockHeld > 0.3) {
        env.shift((fore ? 1.1 : -1.1) * dt);
        this.onNotice?.(env.clock);
      }
    } // tap for ten minutes, hold to run the clock
    env.frozen = this.touring || this.paused;
    env.update(dt, this.camera, this.ground);
    if (this.touring) this.camera = this.film.step(this, dt);
    else {
      hero.hold = held.has('jump');
      hero.indoors = this.world.indoors([hero.pos[0], hero.pos[1] + 1.2, hero.pos[2]]);
      hero.cramped = hero.indoors || this.world.indoors([hero.pos[0], hero.pos[1] + 1.2, hero.pos[2]], 1.8); // on a balcony too
      hero.update(dt, steer(held, this.stick, rig.yaw, this.autoWalk), env, rig.yaw);
      this.camera = rig.update(dt, hero, this.world.collision);
    }
    // people step round the wanderer, and round the camera when it is down among them
    const cam = this.camera.pos,
      low = cam[1] - this.world.collision.ground(cam[0], cam[2], cam[1]) < 2.6;
    this.people.update(dt, env, cam, low ? [hero.pos, cam] : [hero.pos]);
    for (const w of this.people.walkers) {
      // nobody walks through anybody
      const p = w.body.pos,
        dx = hero.pos[0] - p[0],
        dz = hero.pos[2] - p[2],
        d = Math.hypot(dx, dz);
      if (d < 0.6 && d > 1e-4 && Math.abs(hero.pos[1] - p[1]) < 1.5) {
        hero.pos[0] = p[0] + (dx / d) * 0.6;
        hero.pos[2] = p[2] + (dz / d) * 0.6;
      }
    }
    hero.cape?.write(hero.skin);
  }
}

/** Builds everything. onProgress(text, 0..1) */
export async function createGame(canvas: HTMLCanvasElement, onProgress: (text: string, part: number) => void, { light = false } = {}) {
  const gpu = new GPU(canvas, { light }),
    q = quality(gpu),
    env = new Environment(),
    assets = new Assets(gpu, q),
    renderer = new Renderer(gpu, q, assets, env);
  if (q.oneByOne) {
    onProgress('Building the houses', 0);
    await assets.built();
  }
  const body = buildBodyInBackground();
  await gpu.finish(p => onProgress('Compiling shaders', p * 0.1));
  const world = await assets.generate(sunAt(GOLDEN_HOUR), (text, p) => onProgress(text, 0.1 + p * 0.8)),
    hero = new Character(world.collision, q.capeRate);
  onProgress('Dressing the wanderer', 0.95);
  const people = new People(world);
  renderer.init(hero, await body, people);
  onProgress('Lighting the lanterns', 0.99);
  if (q.oneByOne) await gpu.settled();
  hero.teleport(START.x, START.z, START.heading);
  return new Game(world, env, hero, renderer, people);
}
export { WEATHER };
