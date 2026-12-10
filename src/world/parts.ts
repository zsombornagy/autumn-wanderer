// What a building is made of, in its own frame (x right, y up, z towards its front), and placing that in the world. The village's buildings,
// the pagoda and the pier are all described this way; the world turns the boxes into walls, floors and rooms, and the lamps into lights
import type { Vec3 } from '../math.js';
import type { Mesh } from './mesh.js';
import type { Solid } from './collision.js';

/** What a foot lands on: floors are wood unless they say otherwise; the land is grass, path or shallow water */
export type Footing = 'grass' | 'path' | 'wood' | 'stone' | 'water';
/** An axis-aligned box in the building's frame: centre, half size. As a floor, its top may slope down towards +z (ramps), m per m,
 *  and it may be stone instead of wood */
export interface Box {
  c: Vec3;
  h: Vec3;
  slope?: number;
  footing?: Footing;
}
export const box = (c: Vec3, h: Vec3, slope?: number): Box => (slope === undefined ? { c, h } : { c, h, slope });
/** The same box, of stone underfoot */
export const stone = (b: Box): Box => ({ ...b, footing: 'stone' });
/** The four boxes of something built the same on every side: b as on the front (+z), turned to the right, back and left */
export const allSides = (b: Box): Box[] => [
  b,
  { c: [b.c[2], b.c[1], -b.c[0]], h: [b.h[2], b.h[1], b.h[0]] },
  { c: [-b.c[0], b.c[1], -b.c[2]], h: b.h },
  { c: [-b.c[2], b.c[1], b.c[0]], h: [b.h[2], b.h[1], b.h[0]] },
];

/** A building, before it is placed */
export interface Parts {
  mesh: Mesh;
  /** what the wanderer and the camera bump into */
  solids: Box[];
  /** walkable tops: the top of each box is a floor */
  floors: Box[];
  /** inside: no rain, little sky. The front (+z) is open */
  rooms: Box[];
  /** lamps: x, y, z, radius, r, g, b */
  lights: number[];
  /** rocks to place with the other rocks: x, z, size */
  rocks: Vec3[];
}
export const parts = (mesh: Mesh, o: Partial<Omit<Parts, 'mesh'>> = {}): Parts => ({
  mesh,
  solids: o.solids ?? [],
  floors: o.floors ?? [],
  rooms: o.rooms ?? [],
  lights: o.lights ?? [],
  rocks: o.rocks ?? [],
});

/** Where something stands: position, and the angle its front (+z) faces */
export interface Placement {
  x: number;
  y: number;
  z: number;
  yaw: number;
}
/** A box of a building, placed in the world */
export function solidOf(at: Placement, b: Box): Solid {
  const c = Math.cos(at.yaw),
    s = Math.sin(at.yaw);
  return {
    x: at.x + b.c[0] * c + b.c[2] * s,
    z: at.z - b.c[0] * s + b.c[2] * c,
    c,
    s,
    hx: b.h[0],
    hz: b.h[2],
    y0: at.y + b.c[1] - b.h[1],
    y1: at.y + b.c[1] + b.h[1],
    slope: b.slope,
    footing: b.footing,
  };
}
/** A point of the building's frame in the world */
export const toWorld = (at: Placement, p: Vec3): Vec3 => {
  const c = Math.cos(at.yaw),
    s = Math.sin(at.yaw);
  return [at.x + p[0] * c + p[2] * s, at.y + p[1], at.z - p[0] * s + p[2] * c];
};
