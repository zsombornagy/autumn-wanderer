// What can be stood on and what is in the way: the terrain, floors (decks, terraces, the floors of buildings), walls, tree trunks and
// other round posts for walking, and spheres and cylinders that the camera keeps clear of. Filled in once the valley is placed
import type { Footing } from './parts.js';
import { clamp, type Nums, type Vec3 } from '../math.js';
import { Grid } from './grid.js';

/** A box turned about the vertical: centre x, z, cos and sin of its yaw, half size, bottom and top. Its top may slope down
 *  towards its +z side by slope metres per metre (ramps) */
export interface Solid {
  x: number;
  z: number;
  c: number;
  s: number;
  hx: number;
  hz: number;
  y0: number;
  y1: number;
  slope?: number;
  footing?: Footing;
  /** only for the feet to find: a stair's treads, while the body goes up the ramp beneath them */
  tread?: boolean;
  /** the ramp up a stair, for the body but not the feet, which go on its treads */
  ramp?: boolean;
  /** the top of something low that is in the way (a bench, a pile of wood): to stand on for who comes from above; the thing itself is a wall */
  lid?: boolean;
}
/** The height of a floor's top at a point in its frame (lz along its own z), and of its bottom: a ramp is a slab sheared to its slope */
const topOf = (f: Solid, lz: number) => (f.slope ? f.y1 - f.slope * lz : f.y1);
/** A world point in a solid's frame: x, z */
export const local = (o: Solid, x: number, z: number): [number, number] => {
  const dx = x - o.x,
    dz = z - o.z;
  return [o.c * dx - o.s * dz, o.s * dx + o.c * dz];
};
/** Something round to walk round: x, z, radius at the ground, its foot and its top */
export type Post = [number, number, number, number, number];
/** For the camera: a sphere [x, y, z, radius], or a cylinder [x, top, z, -radius] standing on the ground */
export type Obstacle = [number, number, number, number];

/** What a character needs of the world: the height to stand at, and being pushed out of what it walks into */
export interface Surface {
  /** the height to stand at; y: where the feet are now, so that a floor high overhead (a storey above) is not taken for the ground */
  ground(x: number, z: number, y?: number, feet?: boolean): number;
  /** the same for a body, which spans narrow gaps */
  under?(x: number, z: number, y: number): number;
  collide(p: Vec3, r: number): void;
  /** the underside of the floor overhead, if there is one */
  ceiling?(x: number, z: number, y: number): number;
}

/** Moves p, a body of radius r, out of the box o if it is in it */
function push(o: Solid, p: Vec3, r: number) {
  const [lx, lz] = local(o, p[0], p[2]),
    qx = clamp(lx, -o.hx, o.hx),
    qz = clamp(lz, -o.hz, o.hz),
    dx = lx - qx,
    dz = lz - qz,
    d = Math.hypot(dx, dz);
  if (d >= r) return;
  let nx = lx,
    nz = lz;
  if (d > 1e-5) {
    nx = qx + (dx / d) * r;
    nz = qz + (dz / d) * r;
  } else if (o.hx - Math.abs(lx) < o.hz - Math.abs(lz))
    nx = (lx < 0 ? -1 : 1) * (o.hx + r); // inside: out through the nearest side
  else nz = (lz < 0 ? -1 : 1) * (o.hz + r);
  p[0] = o.x + o.c * nx + o.s * nz;
  p[2] = o.z - o.s * nx + o.c * nz;
}
/** How far above the feet a floor can be and still be stepped or jumped onto, m */
export const STEP_UP = 0.7;
/** Cell size of the grids, m */
const CELL = 8;
/** How far round a solid its cells reach: what is nearer a point than this is always found in the point's cell */
const PAD = 1.2;
/** Half a stride's width, in four directions */
const SPAN = [
  [0.2, 0],
  [0, 0.2],
  [0.14, 0.14],
  [0.14, -0.14],
];
/** What reaches no higher above the ground than this can be stood on, m */
const LOW = 1.1;

/** A wall at least this thick, half of it, m, stops the camera: the pagoda's heart pillar does, a house's posts do not */
const THICK = 0.27;
/** a slab lying overhead: the ceiling of a room that has no floor above it */
const overhead = (o: Solid) => o.hx > 1 && o.hz > 1 && o.y1 - o.y0 <= 1.7;

export class Collision implements Surface {
  /** round obstacles for walking: x, z, radius */
  private readonly posts = new Grid<Post>(CELL);
  private readonly obstacles = new Grid<Obstacle>(CELL);
  private readonly walls = new Grid<Solid>(CELL);
  private readonly floors = new Grid<Solid>(CELL);
  /** terrain: the height of the land at x, z */
  constructor(readonly terrain: (x: number, z: number) => number) {}

  /** a post, trunk or rock: radius r at the ground, foot (the middle of a rock) to top; a rock narrows above its middle like a dome */
  addPost(x: number, z: number, r: number, foot = -Infinity, top = Infinity) {
    this.posts.add(x, z, [x, z, r, foot, top]);
  }
  addObstacle(o: Obstacle) {
    this.obstacles.add(o[0], o[2], o, Math.abs(o[3]) + PAD);
  }
  addWall(o: Solid) {
    if (o.y1 - this.terrain(o.x, o.z) < LOW && Math.min(o.hx, o.hz) >= 0.15) this.addFloor({ ...o, lid: true });
    this.walls.add(o.x, o.z, o, Math.hypot(o.hx, o.hz) + PAD);
  }
  addFloor(o: Solid) {
    this.floors.add(o.x, o.z, o, Math.hypot(o.hx, o.hz) + PAD);
  }

  /** Walkable height: the terrain, or the highest floor at x, z. Given the height of the feet, floors more than a step above them do not count:
   *  in the pagoda's hall the floors of the storeys above are not the ground */
  ground(x: number, z: number, y = Infinity, feet = false) {
    return Math.max(this.terrain(x, z), this.floorAt(x, z, y, feet)?.top ?? -Infinity);
  }
  /** The same for a body rather than a point: a gap narrower than its feet are apart is spanned, not sunk into (between a veranda and a bench) */
  under(x: number, z: number, y: number) {
    let g = this.ground(x, z, y);
    for (const [dx, dz] of SPAN) {
      const a = this.ground(x + dx, z + dz, y);
      if (a > g) g = Math.max(g, Math.min(a, this.ground(x - dx, z - dz, y)));
    }
    return g;
  }
  /** The highest floor at x, z (no higher than a step, STEP_UP, above y), and the height of its top there; null over open land.
   *  feet: where a foot goes down, on a stair's treads rather than the ramp under them */
  floorAt(x: number, z: number, y = Infinity, feet = false): { floor: Solid; top: number } | null {
    let best: { floor: Solid; top: number } | null = null;
    for (const f of this.floors.at(x, z)) {
      if (feet ? f.ramp : f.tread) continue;
      const [lx, lz] = local(f, x, z);
      if (Math.abs(lx) > f.hx || Math.abs(lz) > f.hz) continue;
      const top = topOf(f, lz);
      if (top > y + STEP_UP) continue;
      if (!best || top > best.top) best = { floor: f, top };
    }
    return best;
  }
  /** Highest walkable surface within a hand's width, never below the water: what the camera has to stay above */
  floorNear(x: number, z: number, y = Infinity) {
    const e = 0.22;
    return Math.max(
      this.ground(x, z, y),
      this.ground(x + e, z, y),
      this.ground(x - e, z, y),
      this.ground(x, z + e, y),
      this.ground(x, z - e, y),
      0,
    );
  }

  /** Is a sphere of radius m at p inside a rock, a trunk (unless trunks is false, which leaves out thin columns and posts too), a lantern
   *  or a wall? */
  blocked(p: Nums, m: number, trunks = true) {
    for (const o of this.obstacles.at(p[0], p[2])) {
      const dx = p[0] - o[0],
        dy = p[1] - o[1],
        dz = p[2] - o[2];
      if (o[3] > 0) {
        if (dx * dx + dy * dy + dz * dz < (o[3] + m) ** 2) return true;
      } else if ((trunks || o[3] < -2) && p[1] < o[1] + m && dx * dx + dz * dz < (m - o[3]) ** 2) return true;
    }
    for (const o of this.walls.at(p[0], p[2])) {
      if (!trunks && o.hx < 0.35 && o.hz < 0.35) continue;
      const dy = Math.max(o.y0 - p[1], 0, p[1] - o.y1);
      if (dy >= m) continue;
      const [lx, lz] = local(o, p[0], p[2]),
        dx = Math.max(Math.abs(lx) - o.hx, 0),
        dz = Math.max(Math.abs(lz) - o.hz, 0);
      if (dx * dx + dy * dy + dz * dz < m * m) return true;
    }
    // and floors, from below or the side: the camera under a storey's floor stays under it
    for (const o of this.floors.at(p[0], p[2])) {
      if (o.tread || o.lid) continue;
      const [lx, lz] = local(o, p[0], p[2]),
        top = topOf(o, clamp(lz, -o.hz, o.hz)),
        dy = Math.max(top - (o.y1 - o.y0) - p[1], 0, p[1] - top),
        dx = Math.max(Math.abs(lx) - o.hx, 0),
        dz = Math.max(Math.abs(lz) - o.hz, 0);
      if (dx * dx + dy * dy + dz * dz < m * m) return true;
    }
    return false;
  }
  /** How far p is from the nearest wall, rock, lantern, or floor whose top is above `ground` (a floor at or below it is ground, which the
   *  camera keeps above in another way); thin things (columns, trunks, small lanterns) and low ones (railings, furniture) are left out. Exact up to a little under PAD, and never
   *  more than that: a distance for the camera to move by without going into anything */
  gap(p: Nums, ground: number) {
    let g = PAD - 0.05;
    for (const o of this.obstacles.at(p[0], p[2])) {
      const dx = p[0] - o[0],
        dy = p[1] - o[1],
        dz = p[2] - o[2];
      if (o[3] > 0.6) g = Math.min(g, Math.hypot(dx, dy, dz) - o[3]);
      else if (o[3] < -2) g = Math.min(g, Math.max(Math.hypot(dx, dz) + o[3], dy));
    }
    const box = (o: Solid, y0: number, y1: number) => {
      const [lx, lz] = local(o, p[0], p[2]),
        dx = Math.abs(lx) - o.hx,
        dy = Math.max(y0 - p[1], p[1] - y1),
        dz = Math.abs(lz) - o.hz,
        out = Math.hypot(Math.max(dx, 0), Math.max(dy, 0), Math.max(dz, 0));
      g = Math.min(g, out > 0 ? out : Math.max(dx, dy, dz));
    };
    for (const o of this.walls.at(p[0], p[2]))
      if (((o.hx >= THICK || o.hz >= THICK) && o.y1 - o.y0 > 1.7) || (overhead(o) && o.y0 > ground + 1)) box(o, o.y0, o.y1);
    for (const o of this.floors.at(p[0], p[2])) {
      if (o.tread || o.lid) continue;
      const [, lz] = local(o, p[0], p[2]),
        top = topOf(o, clamp(lz, -o.hz, o.hz));
      if (top > ground) box(o, top - (o.y1 - o.y0), top);
    }
    return g;
  }
  /** How far a sphere of radius r goes from a along the unit direction d, up to len, before it touches what gap() sees. Starting
   *  closer than r to something, the sphere starts as small as fits, and grows by `grow` for each metre it goes, up to r: by default not at
   *  all, so that a camera beside a head held close to a wall may stay as close to it, rather than come in to the head */
  cast(a: Vec3, d: Vec3, len: number, r: number, ground: number, grow = 0) {
    const r0 = Math.min(r, Math.max(this.gap(a, ground) - 0.02, 0.05));
    let t = 0;
    for (let i = 0; i < 64 && t < len; i++) {
      const g = this.gap([a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t], ground) - Math.min(r, r0 + grow * t);
      if (g < 0.005) return t;
      t += Math.max(g, 0.01);
    }
    return Math.min(t, len);
  }
  /** The underside of the lowest floor over someone at x, z whose feet are at y: what their head comes up against in a jump */
  ceiling(x: number, z: number, y: number) {
    let low = Infinity;
    for (const f of this.floors.at(x, z)) {
      if (f.tread || f.lid) continue;
      const [lx, lz] = local(f, x, z);
      if (Math.abs(lx) > f.hx || Math.abs(lz) > f.hz) continue;
      const under = topOf(f, lz) - (f.y1 - f.y0);
      if (under > y + 1.0) low = Math.min(low, under);
    }
    for (const o of this.walls.at(x, z)) {
      if (!overhead(o) || o.y0 <= y + 1.0) continue;
      const [lx, lz] = local(o, x, z);
      if (Math.abs(lx) <= o.hx && Math.abs(lz) <= o.hz) low = Math.min(low, o.y0);
    }
    return low;
  }
  /** Pushes someone standing at p, of radius r, out of the walls between their feet (above a step) and their head, out of floors too high
   *  to step onto (the side of a terrace, of a stair seen from beside it), and out of posts */
  collide(p: Vec3, r: number) {
    // twice: where two walls meet, being pushed out of one can put it into the other
    for (let pass = 0; pass < 2; pass++) {
      for (const o of this.walls.at(p[0], p[2])) if (o.y0 <= p[1] + 1.7 && o.y1 >= p[1] + 0.36) push(o, p, r);
      for (const o of this.floors.at(p[0], p[2])) {
        if (o.tread || o.lid) continue;
        const [, lz] = local(o, p[0], p[2]),
          top = topOf(o, clamp(lz, -o.hz, o.hz));
        if (top > p[1] + STEP_UP && top - (o.y1 - o.y0) < p[1] + 1.7) push(o, p, r);
      }
    }
    for (const c of this.posts.around(p[0], p[2])) {
      const dx = p[0] - c[0],
        dz = p[2] - c[1],
        l = Math.hypot(dx, dz),
        h = c[4] === Infinity ? 0 : (p[1] + 0.3 - c[3]) / (c[4] - c[3]), // the body's lower part, up the post: over 1 it is clear above it
        m = c[2] * Math.sqrt(Math.max(1 - Math.max(h, 0) ** 2, 0)) + r;
      if (h >= 1) continue;
      if (l < m && l > 1e-4) {
        p[0] = c[0] + (dx / l) * m;
        p[2] = c[1] + (dz / l) * m;
      }
    }
  }
}
