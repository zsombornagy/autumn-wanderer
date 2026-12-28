// The valley as data: the land's heights and the path (shaped on the GPU, render/assets.ts, and read back), the buildings and where they
// stand (village.ts, buildings.ts), the trees and rocks (nature.ts) and where they grow (placement.ts), what can be walked on and bumped into
// (collision.ts), the lamps and the rooms. Nothing here touches the GPU: the same World can be built in a test from any height field
import type { Vec3 } from '../math.js';
import { breathe } from '../breathe.js';
import { heightAt } from './terrain.js';
import { makeCourt } from './court.js';
import { makeBranch, makeBroadleaf, makeCedar, makeRock, makeSapling, makeShrub, makeUndergrowth, type TreeModel } from './nature.js';
import { PAGODA_YAW, makeLantern, makePier, makeStep, makeTorii } from './buildings.js';
import { place, ROCK_FLATNESS } from './placement.js';
import type { Path } from './path.js';
import type { Site } from './village.js';
import { buildHere, type Buildings, type MadePlan, type Shape } from './builders.js';
import { solidOf, toWorld, type Footing, type Parts, type Placement } from './parts.js';
import { Collision, type Obstacle, type Post } from './collision.js';
import { Mesh } from './mesh.js';

/** Where the pagoda stands, on its hill above the lake */
export const PAGODA: Vec3 = [-130, 46, -262];
/** The land the World is built on: heights (RES x RES, terrain.ts), the path, and the building sites chosen while it was shaped */
export interface Land {
  h: Float32Array;
  path: Path;
  sites: Site[];
}
/** Instances, 12 floats each: position + scale, quaternion, tint + fade; extra: per-instance values that are not drawn */
export interface Placed {
  n: number;
  inst: Float32Array;
  extra: Float32Array;
}

/** The species: five broadleaf trees (maples and ginkgos), three cedars, two shrubs, and what grows in the shade: two young cedars, a young maple, a tall bush */
const species = (): TreeModel[] => [
  makeBroadleaf(11, 0, 10, 1.15),
  makeBroadleaf(23, 0, 8, 1.3),
  makeBroadleaf(37, 0, 11.5, 1.05),
  makeBroadleaf(41, 1, 13, 0.92),
  makeBroadleaf(59, 1, 11, 1.0),
  makeCedar(61, 25),
  makeCedar(73, 30),
  makeCedar(89, 20),
  makeShrub(98),
  makeShrub(99),
  makeSapling(107, 2.6),
  makeSapling(113, 3.8),
  makeUndergrowth(127, 0, 3),
  makeUndergrowth(131, 3, 2.1),
];

export class World {
  readonly pagoda = PAGODA;
  /** what can be stood on and what is in the way */
  readonly collision = new Collision((x, z) => this.heightAt(x, z));
  readonly h: Float32Array;
  readonly path: Path;
  readonly sites: Site[];
  /** the buildings' plans (village.ts), indexed by Site.plan */
  plans: Omit<MadePlan, 'mesh'>[] = [];
  /** where the pier starts; lamps: position, radius, colour (7 floats each); rooms: centre xyz, yaw, half size xyz, 1 or 2 with paper windows (8 floats each) */
  pier: Vec3 = [0, 0, 0];
  lights = new Float32Array(0);
  rooms = new Float32Array(0);
  /** how many numbers of `lights`, from the start, belong to the stone lanterns: their light leaves only between ledge and roof */
  lanternLights = 0;
  /** what is drawn, as shapes and instances: tree species, rocks (detailed and simple), props (the pagoda, gates, steps, lanterns, the pier, buildings) */
  species: { model: TreeModel; at: Placed }[] = [];
  rocks: { hi: Shape; lo: Shape; at: Placed }[] = [];
  props: { shape: Shape; at: Placed }[] = [];
  /** where trees stand, 1024 x 1024 RG bytes, for the grass and the terrain */
  treeMap: Uint8Array = new Uint8Array(0);

  readonly #court = new Mesh();
  /** whether there is a flagstone of the pagoda's court at x, z */
  #flagged: (x: number, z: number) => boolean = () => false;

  private constructor(land: Land) {
    this.h = land.h;
    this.path = land.path;
    this.sites = land.sites;
  }
  /** Builds the valley on the land. tick lets the page draw its progress between the long steps; buildings: if they are already being made */
  static async build(land: Land, tick: (text: string, part: number) => Promise<void> = breathe, buildings?: Promise<Buildings>) {
    const w = new World(land),
      kinds = species(),
      rocks = ROCK_FLATNESS.map((f, k) => [makeRock(100 + k * 7, 5, f), makeRock(100 + k * 7, 3, f)]);
    const { pagoda, plans: village } = buildings ? await buildings : buildHere(),
      pier = makePier(),
      court = w.#court;
    w.plans = village.map(({ mesh: _, ...p }) => p);
    {
      // the ground before it, in its frame
      const at = { x: PAGODA[0], y: PAGODA[1], z: PAGODA[2], yaw: PAGODA_YAW },
        c = Math.cos(PAGODA_YAW),
        s = Math.sin(PAGODA_YAW),
        way = Array.from({ length: 60 }, (_, k): [number, number] => {
          const q = w.path.at(w.path.length - 0.6 * k),
            dx = q.x - at.x,
            dz = q.z - at.z;
          return [dx * c - dz * s, dx * s + dz * c];
        });
      const on = makeCourt(
        court,
        (x, z) => {
          const p = toWorld(at, [x, 0, z]);
          return heightAt(w.h, p[0], p[2]) - at.y;
        },
        way,
      );
      w.#flagged = (x, z) => {
        const [dx, dz] = [x - at.x, z - at.z];
        return Math.hypot(dx, dz) < 48 && !!on(dx * c - dz * s, dx * s + dz * c);
      };
    }
    const props: Shape[] = [
      pagoda.mesh,
      makeTorii(true),
      makeTorii(false),
      makeStep(),
      makeLantern(),
      pier.mesh,
      ...village.map(p => p.mesh),
      ...[7, 19, 31].map(makeBranch),
    ];
    await tick('Planting them', 0.5);
    const at = place(w.h, w.path, kinds, PAGODA, w.sites, village);
    w.pier = at.pier;
    w.treeMap = at.treeMap;
    for (let i = 0; i < at.colliders.length; i += 5) w.collision.addPost(...(at.colliders.slice(i, i + 5) as Post));
    for (let i = 0; i < at.obstacles.length; i += 4) w.collision.addObstacle(at.obstacles.slice(i, i + 4) as Obstacle);
    const lights = [...at.lights],
      rooms: number[] = [],
      [px, py, pz] = PAGODA;
    w.#build({ x: px, y: py, z: pz, yaw: PAGODA_YAW }, pagoda, lights, rooms);
    w.#build({ x: w.pier[0], y: w.pier[1], z: w.pier[2], yaw: 0 }, pier, lights, rooms);
    for (const s of w.sites) w.#build(s, village[s.plan], lights, rooms);
    w.lights = new Float32Array(lights);
    w.lanternLights = at.lights.length;
    w.rooms = new Float32Array(rooms);
    w.species = kinds.map((model, k) => ({ model, at: placed(at.trees[k], 13) }));
    w.rocks = rocks.map(([hi, lo], k) => ({ hi, lo, at: placed(at.rocks[k], 12) }));
    w.props = props.map((shape, k) => ({ shape, at: placed(at.props[k], 11) }));
    w.props.push({ shape: court, at: w.props[0].at });
    return w;
  }
  /** Lets the models go once they are on the graphics card: together some hundred MB, more than a phone allows a page */
  forget() {
    this.#court.clear();
    this.species = [];
    this.rocks = [];
    this.props = [];
  }
  /** A building into the world: its walls and floors into collision, its rooms and lamps onto the lists */
  #build(at: Placement, p: Omit<Parts, 'mesh'>, lights: number[], rooms: number[]) {
    for (const b of p.solids) this.collision.addWall(solidOf(at, b));
    for (const b of p.floors) this.collision.addFloor(solidOf(at, b));
    for (const b of p.rooms) rooms.push(...toWorld(at, b.c), at.yaw, ...b.h, p.paper ? 2 : 1);
    for (let i = 0; i < p.lights.length; i += 7)
      lights.push(...toWorld(at, [p.lights[i], p.lights[i + 1], p.lights[i + 2]]), ...p.lights.slice(i + 3, i + 7));
  }

  // ---------------------------------------------------------------- questions about a place
  heightAt(x: number, z: number) {
    return heightAt(this.h, x, z);
  }
  /** What a foot at x, z lands on: a floor, shallow water, the path or grass */
  footing(x: number, z: number, y = Infinity): Footing {
    const f = this.collision.floorAt(x, z, y),
      land = this.heightAt(x, z);
    if (f && f.top >= land - 0.01) return f.floor.footing ?? 'wood';
    if (land < 0.05) return 'water';
    if (this.#flagged(x, z)) return 'stone';
    const c = this.path.closest(x, z);
    return c.d < c.width ? 'path' : 'grass';
  }
  /** Is p inside one of the buildings' rooms, or within pad metres of one? */
  indoors(p: Vec3, pad = 0) {
    const R = this.rooms;
    for (let k = 0; k < R.length; k += 8) {
      const dx = p[0] - R[k],
        dz = p[2] - R[k + 2],
        c = Math.cos(R[k + 3]),
        s = Math.sin(R[k + 3]);
      if (Math.abs(c * dx - s * dz) < R[k + 4] + pad && Math.abs(s * dx + c * dz) < R[k + 6] + pad && Math.abs(p[1] - R[k + 1]) < R[k + 5])
        return true;
    }
    return false;
  }
}

/** Instances kept ready to copy: the first 11 of every comps floats (position + scale, quaternion, tint), the rest as extra */
function placed(v: number[], comps: number): Placed {
  const n = v.length / comps,
    inst = new Float32Array(n * 12),
    extra = new Float32Array(n * Math.max(1, comps - 11));
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 11; k++) inst[i * 12 + k] = v[i * comps + k];
    for (let k = 11; k < comps; k++) extra[i * (comps - 11) + k - 11] = v[i * comps + k];
  }
  return { n, inst, extra };
}
