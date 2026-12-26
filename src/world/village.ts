// The settled valley: farmhouses you can walk into, a shrine hall, wayside shrines, rows of stone jizō, temple ruins and dry stone gardens.
// Each kind of building is a Plan: one mesh, drawn instanced like the other props, and what the game needs to know about it in its own
// frame (x right, y up, z towards the front door, which faces the path): walls to bump into, floors to stand on, rooms that keep out
// the rain and most of the sky, lamps, and rocks to place. chooseSites() finds flat ground for them along the path before the terrain is finished,
// so that their pads can be levelled and cleared of grass
import { RNG, UP, add, clamp, lerp, mul, norm, quat, sstep, type Vec2, type Vec3 } from '../math.js';
import { EMISSIVE, MAT, METAL, MOSSY, Mesh, PAINTED, TRIPLANAR, TRODDEN } from './mesh.js';
import { heightAt } from './terrain.js';
import type { Path } from './path.js';
import { chochin, curtain, roof, shide } from './buildings.js';
import {
  bales,
  basket,
  bench,
  choppingBlock,
  firewood,
  footing,
  hungHat,
  jar,
  ladder,
  nets,
  persimmons,
  pole,
  radishes,
  sandals,
  sheaves,
  stoneAt,
  strawCape,
  thatchRoof,
  tools,
  tub,
  washing,
} from './homestead.js';
import { box, parts, stone, type Box, type Parts, type Placement } from './parts.js';

/** The kinds of building */
export type Kind = 'house' | 'hall' | 'hokora' | 'jizo' | 'ruin' | 'gate' | 'garden';
export interface Plan extends Parts {
  /** what it is called in the list of landmarks */
  name: string;
  kind: Kind;
  /** footprint radius, and how far around the centre grass is cleared */
  radius: number;
  clear: number;
}
/** Where a building stands: which plan, position (y: its pad's height), and the angle its front faces */
export interface Site extends Placement {
  plan: number;
}

const vermilion: Vec3 = [0.62, 0.085, 0.028],
  darkWood: Vec3 = [0.1, 0.065, 0.042],
  wood: Vec3 = [0.34, 0.24, 0.15],
  plaster: Vec3 = [0.8, 0.76, 0.67];
const charred: Vec3 = [0.055, 0.045, 0.04],
  paper: Vec3 = [0.92, 0.88, 0.78];
const WOOD = MAT.WOOD,
  STONE = MAT.MASONRY | TRIPLANAR,
  STONEM = STONE | MOSSY,
  CARVED = MAT.ROCK | TRIPLANAR | MOSSY,
  X: Vec3 = [1, 0, 0];
const B = box;

/** A triangle, seen from both sides */
function tri2(m: Mesh, a: Vec3, b: Vec3, c: Vec3, color: Vec3, mat: number) {
  m.face([a, b, c, c], color, mat);
  m.face([c, b, a, a], color, mat);
}
/** A gable roof whose ridge runs along x: half length hx, eaves at ±hz and height y0, ridge at y1, thatch thickness t */
function gable(m: Mesh, hx: number, hz: number, y0: number, y1: number, t: number, color: Vec3, mat: number, under: Vec3) {
  const a = Math.atan2(y1 - y0, hz),
    L = Math.hypot(hz, y1 - y0) / 2 + t * 0.4;
  for (const s of [1, -1]) {
    const q = quat(s * a, X),
      n: Vec3 = [0, Math.cos(a), s * Math.sin(a)],
      mid: Vec3 = [0, (y0 + y1) / 2, (s * hz) / 2];
    m.box(add(mid, mul(n, t / 2)), [hx, t / 2, L], q, { color, mat, bevel: t * 0.3, uvScale: 2.2 });
    if (t > 0.2)
      for (let k = 1; k <= 2; k++) {
        // the thatch is cut in steps at the eaves
        const e = add(mid, add(mul(n, t / 2 - k * 0.07), [0, -Math.sin(a) * (L - 0.25 * k), s * Math.cos(a) * (L - 0.25 * k)]));
        m.box(e, [hx + 0.02 * k, t / 2, 0.25], q, { color: mul(color, 1 - 0.12 * k), mat, bevel: t * 0.25, uvScale: 2.2 });
      }
    m.box(add(mid, mul(n, -0.03)), [hx - 0.05, 0.03, L - 0.05], q, { color: under, mat: WOOD, bevel: 0.01 });
  }
  m.box([0, y1 + t * 0.75, 0], [hx + 0.08, t * 0.45, t * 0.9], undefined, { color: mul(color, 0.7), mat, bevel: t * 0.3 });
}
/** Latticed paper panel in the plane z = 0 of the given offset: lower half wood boards, upper half paper with bars */
function shoji(m: Mesh, c: Vec3, hw: number, hh: number, rot = 0) {
  const q = quat(rot, UP),
    T = (p: Vec3) => add(c, [p[0] * Math.cos(rot) + p[2] * Math.sin(rot), p[1], -p[0] * Math.sin(rot) + p[2] * Math.cos(rot)]);
  m.box(c, [hw, hh, 0.02], q, { color: paper, mat: MAT.CLOTH, bevel: 0.004, uvScale: 2.5 });
  const nx = Math.max(2, Math.round(hw / 0.22)),
    ny = Math.max(2, Math.round(hh / 0.2));
  for (let k = 0; k <= nx; k++) m.box(T([-hw + (k * 2 * hw) / nx, 0, 0]), [0.016, hh, 0.04], q, { color: wood, mat: WOOD, bevel: 0.004 });
  for (let k = 0; k <= ny; k++) m.box(T([0, -hh + (k * 2 * hh) / ny, 0]), [hw, 0.014, 0.038], q, { color: wood, mat: WOOD, bevel: 0.004 });
}
/** A paper lantern hanging on a cord from y0, its bottom at y1 */
const post = (m: Mesh, x: number, z: number, y0: number, y1: number, r: number, color: Vec3) =>
  m.box([x, (y0 + y1) / 2, z], [r, (y1 - y0) / 2, r], undefined, { color, mat: WOOD, bevel: r * 0.25 });

// ---------------------------------------------------------------- the farmhouse: one room with a hearth, raised floor, thatched gable roof
/** Who lives in a farmhouse shows in what stands about it. Every house in the valley is a different one */
interface Home {
  seed: number;
  /** the roof has sunk and grown moss and been mended */
  old: boolean;
  /** the side of the door the lantern hangs on: the yard is laid out from it */
  lamp: 1 | -1;
  /** on the rack in front */
  rack: 'washing' | 'rice' | 'radishes' | 'nets' | 'none';
  /** against the side walls, away from the lantern and next to it: firewood (its height, m), rice bales (rows), or jars (how many) */
  far: ['wood' | 'bales' | 'jars', number];
  near: ['wood' | 'bales' | 'jars', number];
  /** at the front corner away from the lantern */
  corner: 'block' | 'bench' | 'none';
  /** under the eave: fruit drying, tools leaning, and what hangs on the wall by the lantern */
  fruit: boolean;
  tools: boolean;
  wall: 'hat' | 'cape';
  tub: boolean;
  ladder: boolean;
  /** the curtain in the door */
  dye: Vec3;
}
const indigo: Vec3 = [0.07, 0.11, 0.22],
  HOMES: Home[] = [
    // tidy, with the washing out
    {
      seed: 3,
      old: false,
      lamp: 1,
      rack: 'washing',
      far: ['wood', 1.25],
      near: ['jars', 3],
      corner: 'block',
      fruit: true,
      tools: true,
      wall: 'hat',
      tub: true,
      ladder: false,
      dye: indigo,
    },
    // an old one, the rice harvest hung up, the roof being mended
    {
      seed: 17,
      old: true,
      lamp: -1,
      rack: 'rice',
      far: ['wood', 0.9],
      near: ['jars', 2],
      corner: 'none',
      fruit: true,
      tools: true,
      wall: 'hat',
      tub: true,
      ladder: true,
      dye: [0.3, 0.09, 0.07],
    },
    // radishes drying, rice bales in store
    {
      seed: 29,
      old: false,
      lamp: -1,
      rack: 'radishes',
      far: ['bales', 3],
      near: ['wood', 0.75],
      corner: 'bench',
      fruit: false,
      tools: true,
      wall: 'cape',
      tub: true,
      ladder: false,
      dye: [0.16, 0.19, 0.1],
    },
    // a fisher's
    {
      seed: 41,
      old: true,
      lamp: 1,
      rack: 'nets',
      far: ['jars', 4],
      near: ['wood', 0.6],
      corner: 'bench',
      fruit: false,
      tools: false,
      wall: 'cape',
      tub: true,
      ladder: false,
      dye: [0.09, 0.17, 0.2],
    },
    // a large family: more washing, persimmons
    {
      seed: 53,
      old: false,
      lamp: 1,
      rack: 'washing',
      far: ['bales', 2],
      near: ['jars', 4],
      corner: 'none',
      fruit: true,
      tools: false,
      wall: 'cape',
      tub: false,
      ladder: false,
      dye: [0.42, 0.26, 0.09],
    },
    // a woodcutter's: wood on both sides, nothing in front
    {
      seed: 67,
      old: true,
      lamp: -1,
      rack: 'none',
      far: ['wood', 1.55],
      near: ['wood', 1.2],
      corner: 'block',
      fruit: false,
      tools: true,
      wall: 'hat',
      tub: true,
      ladder: true,
      dye: [0.2, 0.17, 0.15],
    },
  ];
export function makeHouse(home: Home): Parts {
  const { seed, old } = home;
  const m = new Mesh(),
    r = new RNG(seed),
    W = 3.5,
    D = 2.75,
    F = 0.5,
    TOP = 3.0,
    RIDGE = 5.3,
    door = 1.5;
  // stone footing, floor, veranda and a step stone
  m.box([0, -0.3, 0], [W + 0.12, 0.55, D + 0.12], undefined, { color: [0.85, 0.83, 0.8], mat: STONEM, bevel: 0.06 });
  m.box([0, F - 0.1, 0], [W, 0.1, D], undefined, { color: darkWood, mat: WOOD, bevel: 0.01 });
  m.box([0, F - 0.1, D + 0.47], [W + 0.1, 0.05, 0.45], undefined, { color: mul(wood, 0.75), mat: WOOD, bevel: 0.01 });
  for (const x of [-W, -1.2, 1.2, W]) {
    // round posts, no two quite upright, each on its own stone
    pole(
      m,
      [x, 0.05, D + 0.85],
      [x + r.r(-0.03, 0.03), TOP + 0.02, D + 0.85 + r.r(-0.03, 0.03)],
      r.r(0.07, 0.085),
      mul(wood, r.r(0.6, 0.8)),
      10,
    );
    stoneAt(m, [x, 0.0, D + 0.85], 0.19, x + seed);
  }
  m.box([0, TOP + 0.05, D + 0.85], [W + 0.35, 0.075, 0.06], undefined, { color: mul(wood, 0.6), mat: WOOD, bevel: 0.012 }); // the beam on them
  footing(m, W + 0.16, D + 0.16, seed + 1);
  m.box([0, 0.12, D + 1.25], [0.75, 0.13, 0.3], undefined, { color: [0.9, 0.88, 0.84], mat: CARVED | TRODDEN, bevel: 0.05 });
  // frame
  for (const x of [-W, -W / 2, 0, W / 2, W])
    for (const z of [-D, D]) if (!(z === D && Math.abs(x) < door)) post(m, x, z, F, TOP, 0.09, darkWood);
  for (const s of [-1, 1]) for (const z of [-D / 3, D / 3]) post(m, s * W, z, F, TOP, 0.09, darkWood);
  for (const z of [-D, D]) m.box([0, TOP, z], [W + 0.1, 0.11, 0.1], undefined, { color: darkWood, mat: WOOD });
  for (const s of [-1, 1]) m.box([s * W, TOP, 0], [0.1, 0.11, D + 0.1], undefined, { color: darkWood, mat: WOOD });
  for (const x of [-W / 2, 0, W / 2]) m.box([x, TOP + 0.05, 0], [0.08, 0.1, D + 0.24], undefined, { color: darkWood, mat: WOOD }); // tie beams, their ends through the wall plate
  m.box([0, RIDGE - 0.2, 0], [W + 0.4, 0.1, 0.1], undefined, { color: darkWood, mat: WOOD });
  for (const x of [-W / 2, W / 2])
    m.box([x, (TOP + RIDGE) / 2, 0], [0.06, (RIDGE - TOP) / 2 - 0.05, 0.06], undefined, { color: darkWood, mat: WOOD });
  for (const z of [-D, D])
    m.box([0, TOP + 0.24, z], [W, 0.15, 0.04], undefined, { color: mul(plaster, 0.8), mat: MAT.PLASTER, bevel: 0.005 }); // up to the thatch
  // the gables: a collar beam, struts and a slatted opening that lets the smoke out
  for (const s of [-1, 1]) {
    const gx = s * (W + 0.03);
    m.box([gx, TOP + 1.05, 0], [0.05, 0.07, 1.35], undefined, { color: darkWood, mat: WOOD });
    for (const z of [-0.95, 0.95]) m.box([gx, TOP + 0.55, z], [0.045, 0.5, 0.055], undefined, { color: darkWood, mat: WOOD });
    m.box([gx + s * 0.012, TOP + 1.45, 0], [0.03, 0.32, 0.36], undefined, { color: [0.03, 0.025, 0.02], mat: WOOD });
    for (let k = -3; k <= 3; k++)
      m.box([gx + s * 0.03, TOP + 1.45, k * 0.11], [0.02, 0.33, 0.018], undefined, { color: mul(wood, 0.7), mat: WOOD, bevel: 0.004 });
    for (const y of [1.12, 1.78]) m.box([gx + s * 0.02, TOP + y, 0], [0.04, 0.025, 0.42], undefined, { color: darkWood, mat: WOOD });
  }
  // walls: boards below, plaster above; a window in each side, the back closed, the front open between sliding paper doors
  const wall = (c: Vec3, hw: number, rot: number, window: boolean) => {
    const q = quat(rot, UP),
      T = (x: number, y: number): Vec3 => add(c, [x * Math.cos(rot), y, -x * Math.sin(rot)]);
    m.box(T(0, F + 0.45), [hw, 0.45, 0.05], q, { color: mul(wood, 0.8), mat: WOOD, bevel: 0.005 });
    if (!window) {
      m.box(T(0, (F + 0.9 + TOP) / 2), [hw, (TOP - F - 0.9) / 2, 0.045], q, {
        color: plaster,
        mat: MAT.PLASTER,
        bevel: 0.005,
        uvScale: 0.3,
      });
      return;
    }
    const w0 = 0.75,
      y0 = F + 1.0,
      y1 = F + 1.8;
    for (const s of [-1, 1])
      m.box(T((s * (hw + w0)) / 2, (F + 0.9 + TOP) / 2), [(hw - w0) / 2, (TOP - F - 0.9) / 2, 0.045], q, {
        color: plaster,
        mat: MAT.PLASTER,
        bevel: 0.005,
        uvScale: 0.3,
      });
    m.box(T(0, (F + 0.9 + y0) / 2), [w0, (y0 - F - 0.9) / 2, 0.045], q, { color: plaster, mat: MAT.PLASTER, bevel: 0.005 });
    m.box(T(0, (y1 + TOP) / 2), [w0, (TOP - y1) / 2, 0.045], q, { color: plaster, mat: MAT.PLASTER, bevel: 0.005 });
    shoji(m, T(0, (y0 + y1) / 2), w0, (y1 - y0) / 2, rot);
  };
  wall([0, 0, -D], W, 0, false);
  wall([-W, 0, 0], D, Math.PI / 2, true);
  wall([W, 0, 0], D, Math.PI / 2, true);
  for (const s of [-1, 1]) {
    const hw = (W - door) / 2,
      x = s * (door + hw);
    m.box([x, F + 0.45, D], [hw, 0.45, 0.05], undefined, { color: mul(wood, 0.8), mat: WOOD, bevel: 0.005 });
    m.box([x, (F + 0.9 + TOP) / 2, D], [hw, (TOP - F - 0.9) / 2, 0.045], undefined, {
      color: plaster,
      mat: MAT.PLASTER,
      bevel: 0.005,
      uvScale: 0.3,
    });
    shoji(m, [s * (door + 0.02), F + 1.05, D + 0.09], 0.72, 0.95); // a door slid open
  }
  m.box([0, 2.55, D], [door, 0.09, 0.08], undefined, { color: darkWood, mat: WOOD });
  m.box([0, (2.64 + TOP) / 2, D], [door, (TOP - 2.64) / 2, 0.045], undefined, { color: plaster, mat: MAT.PLASTER, bevel: 0.005 });
  // a short curtain over the door, the gables and the thatch
  // the curtain hangs from a rod in front of the lintel, well clear of the doors slid open behind it
  m.tube(
    [
      [-door - 0.05, 2.5, D + 0.22],
      [door + 0.05, 2.5, D + 0.22],
    ],
    [0.015, 0.015],
    6,
    { color: darkWood, mat: WOOD },
  );
  for (let k = 0; k < 3; k++)
    curtain(m, (k - 1) * door * 0.66 - door * 0.31, (k - 1) * door * 0.66 + door * 0.31, 2.49, D + 0.22, 0.46, home.dye);
  for (const s of [-1, 1])
    tri2(m, [s * W, TOP + 0.1, -D - 0.05], [s * W, TOP + 0.1, D + 0.05], [s * W, RIDGE - 0.1, 0], plaster, MAT.PLASTER);
  thatchRoof(m, {
    hx: W + 0.75,
    hz: D + 1.1,
    y0: TOP - 0.25,
    y1: RIDGE,
    t: 0.46,
    color: old ? [0.5, 0.42, 0.28] : [0.62, 0.52, 0.34],
    sag: old ? 0.2 : 0.05,
    moss: old ? 0.8 : 0.22,
    mend: old ? [1.5, 0.52, 0.75, 0.2] : null,
    seed,
  });
  // inside: tatami, a sunken hearth with a kettle, a paper lamp, a chest, a low table with cushions
  const mat = (x: number, z: number, along: boolean) => {
    const h: Vec3 = along ? [0.45, 0.02, 0.9] : [0.9, 0.02, 0.45];
    m.box([x, F + 0.02, z], h, undefined, { color: [0.6, 0.58, 0.36], mat: MAT.STRAW, bevel: 0.006, uvScale: 1.5 });
    for (const s of [-1, 1])
      m.box(
        along ? [x + s * 0.43, F + 0.025, z] : [x, F + 0.025, z + s * 0.43],
        along ? [0.025, 0.02, 0.9] : [0.9, 0.02, 0.025],
        undefined,
        { color: [0.05, 0.05, 0.06], mat: MAT.CLOTH, bevel: 0.004 },
      );
  };
  for (const [x, z, a] of [
    [-2.7, -1.4, true],
    [-2.7, 0.45, true],
    [-1.35, -1.85, false],
    [1.35, -1.85, false],
    [2.7, -1.4, true],
    [2.7, 0.45, true],
  ] as const)
    mat(x, z, a);
  const hz = -0.35;
  for (const s of [-1, 1]) {
    m.box([0, F + 0.035, hz + s * 0.51], [0.57, 0.045, 0.06], undefined, { color: darkWood, mat: WOOD, bevel: 0.01 });
    m.box([s * 0.51, F + 0.035, hz], [0.06, 0.043, 0.45], undefined, { color: darkWood, mat: WOOD, bevel: 0.01 });
  }
  m.box([0, F + 0.01, hz], [0.46, 0.04, 0.46], undefined, { color: [0.3, 0.29, 0.28], mat: MAT.SOIL, bevel: 0.02 });
  for (let k = 0; k < 14; k++)
    m.box([r.r(-0.18, 0.18), F + 0.045, hz + r.r(-0.18, 0.18)], [r.r(0.012, 0.025), 0.012, r.r(0.012, 0.025)], quat(r.r(0, 3), UP), {
      color: mul([1.0, 0.3, 0.05], r.r(0.5, 1)),
      mat: WOOD | EMISSIVE,
      bevel: 0.006,
    });
  for (const a of [0.4, 2.3])
    m.box([Math.cos(a) * 0.1, F + 0.07, hz + Math.sin(a) * 0.1], [0.2, 0.03, 0.03], quat(a, UP), {
      color: charred,
      mat: WOOD,
      bevel: 0.015,
    });
  m.tube(
    [
      [0, TOP, hz],
      [0, 1.25, hz],
    ],
    [0.012, 0.012],
    6,
    { color: darkWood, mat: WOOD },
  );
  m.lathe(
    [0, 0.92, hz],
    [
      [0.05, 0],
      [0.17, 0.04],
      [0.19, 0.14],
      [0.14, 0.26],
      [0.05, 0.3],
      [0, 0.33],
    ],
    14,
    { color: [0.08, 0.075, 0.07], mat: WOOD | METAL },
  );
  const ax = -2.9,
    az = -2.2;
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ])
    post(m, ax + sx * 0.17, az + sz * 0.17, F, F + 0.75, 0.018, darkWood);
  m.box([ax, F + 0.5, az], [0.16, 0.22, 0.16], undefined, { color: [1.0, 0.66, 0.34], mat: WOOD | EMISSIVE, bevel: 0.005 });
  for (const x of [-W / 2, W / 2]) chochin(m, x, 0.6, TOP - 0.05, TOP - 0.52, 0.16); // two paper lanterns on the tie beams, clear of a hat
  const ex = home.lamp * (door + 0.45),
    ez = D + 0.95;
  chochin(m, ex, ez, 2.84, 2.2, 0.15); // one outside, under the eave beside the door, above the heads of passers-by
  const bx = 2.95,
    bz = 2.2;
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ])
    post(m, bx + sx * 0.15, bz + sz * 0.15, F, F + 0.7, 0.016, darkWood);
  m.box([bx, F + 0.47, bz], [0.14, 0.2, 0.14], undefined, { color: [1.0, 0.66, 0.34], mat: WOOD | EMISSIVE, bevel: 0.005 });
  m.box([2.4, F + 0.55, -D + 0.3], [0.75, 0.55, 0.25], undefined, { color: mul(darkWood, 1.4), mat: WOOD, bevel: 0.01 });
  for (let k = 0; k < 4; k++)
    m.box([2.4, F + 0.2 + k * 0.27, -D + 0.56], [0.7, 0.008, 0.01], undefined, {
      color: [0.3, 0.22, 0.1],
      mat: WOOD | METAL,
      bevel: 0.002,
    });
  m.box([1.9, F + 0.3, 0.9], [0.45, 0.025, 0.3], undefined, { color: mul(darkWood, 1.6), mat: WOOD, bevel: 0.01 });
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ])
    post(m, 1.9 + sx * 0.4, 0.9 + sz * 0.25, F, F + 0.28, 0.025, darkWood);
  for (const z of [0.25, 1.55])
    m.box([1.9, F + 0.04, z], [0.28, 0.04, 0.28], undefined, { color: [0.36, 0.06, 0.05], mat: MAT.CLOTH, bevel: 0.02 });
  // a shelf along the back wall with jars and bowls, bedding folded under it, a basket, a hat on the wall
  m.box([-0.6, F + 1.32, -D + 0.2], [1.0, 0.018, 0.14], undefined, { color: mul(wood, 0.7), mat: WOOD, bevel: 0.005 });
  for (const x of [-1.45, 0.25])
    m.box([x, F + 1.24, -D + 0.17], [0.02, 0.07, 0.1], undefined, { color: darkWood, mat: WOOD, bevel: 0.005 });
  for (const [x, q, h, c] of [
    [-1.4, 0.09, 0.22, [0.33, 0.2, 0.12]],
    [-1.15, 0.075, 0.17, [0.42, 0.36, 0.28]],
    [-0.25, 0.1, 0.25, [0.26, 0.17, 0.11]],
    [0.2, 0.08, 0.16, [0.3, 0.33, 0.27]],
  ] as [number, number, number, Vec3][])
    jar(m, [x, F + 1.34, -D + 0.2], q, h, c, x < -1.3 || x > 0);
  for (let k = 0; k < 4; k++)
    m.lathe(
      [-0.72, F + 1.34 + k * 0.022, -D + 0.2],
      [
        [0.03, 0],
        [0.065, 0.045],
        [0.06, 0.045],
        [0, 0.012],
      ] as Vec2[],
      12,
      { color: [0.36, 0.05, 0.035], mat: WOOD | METAL },
    );
  for (let k = 0; k < 3; k++)
    m.box([-0.75 + r.r(-0.02, 0.02), F + 0.09 + k * 0.1, -D + 0.42], [0.48, 0.05, 0.3], undefined, {
      color: (
        [
          [0.12, 0.16, 0.27],
          [0.66, 0.61, 0.52],
          [0.3, 0.13, 0.1],
          [0.2, 0.24, 0.14],
        ] as Vec3[]
      )[(k + seed) % 4],
      mat: MAT.CLOTH,
      bevel: 0.04,
      uvScale: 2,
    });
  basket(m, [0.75, F, -D + 0.5], 0.2, 0.2, 0, seed);
  jar(m, [1.35, F, -D + 0.4], 0.19, 0.42, [0.3, 0.18, 0.11], false);
  // outside. e: the side of the door the lantern hangs on; the persimmons dry on the other, with a hat and tools below, clear of the way in
  const e = home.lamp,
    front = D + 0.06,
    veranda = F - 0.05;
  if (home.fruit) persimmons(m, -e * 2.55 - 0.6, -e * 2.55 + 0.6, 2.76, D + 0.5, seed + 2);
  if (home.wall === 'hat') hungHat(m, e * 2.75, F + 1.75, front);
  else strawCape(m, e * 2.75, F + 1.95, front, seed + 9);
  if (home.tools) tools(m, -e * 3.0 - 0.3, veranda, front, seed + 3);
  const t = new RNG(seed + 4), // what stands on the veranda, and how the sandals were left
    full = home.fruit ? 15 : 0;
  basket(m, [e * t.r(2.35, 2.65), veranda, D + 0.42], t.r(0.18, 0.23), t.r(0.15, 0.21), full, seed + 4);
  if (t.f() < 0.7) basket(m, [e * t.r(3.0, 3.15), veranda, D + 0.36], t.r(0.13, 0.17), t.r(0.2, 0.28), 0, seed + 5);
  if (!home.tools) jar(m, [-e * 2.9, veranda, D + 0.35], 0.17, 0.36, [0.26, 0.2, 0.16], true);
  sandals(m, t.r(0.2, 0.45), 0.25, D + t.r(1.16, 1.3), Math.PI + t.r(-0.2, 0.2), [0.4, 0.05, 0.04]);
  if (t.f() < 0.75) sandals(m, t.r(-0.4, -0.15), 0.25, D + t.r(1.16, 1.3), Math.PI + t.r(-0.4, 0.4), [0.06, 0.07, 0.12]);
  const yard: Box[] = [],
    against = (g: number, [what, much]: Home['far'], k: number) => {
      if (what === 'wood') yard.push(firewood(m, g, W + 0.2, -2.35, much > 1 ? -0.75 : -1.05, much, k));
      else if (what === 'bales') yard.push(bales(m, g, W + 0.16, -2.4, -1.1, much, k));
      else {
        const j = new RNG(k);
        let z = -2.0;
        for (let n = 0; n < much; n++) {
          const q = j.r(0.15, 0.25);
          jar(m, [g * (W + 0.55 + j.r(-0.05, 0.05)), 0, z], q, q * 2.1, n % 2 ? [0.3, 0.25, 0.2] : [0.36, 0.22, 0.14], j.f() < 0.6);
          yard.push(B([g * (W + 0.55), q, z], [q, q, q]));
          z += q + 0.27;
        }
      }
    };
  against(-e, home.far, seed + 6);
  against(e, home.near, seed + 7);
  if (home.tub) yard.push(tub(m, -e * (W + 0.55), -0.02, D + 0.1, 0.31, 0.6));
  if (home.ladder) ladder(m, [-e * (W + 1.05), -0.05, 1.35], [-e * (W + 0.13), 3.0, 1.35]); // left from mending the roof
  const x0 = e > 0 ? 2.05 : -4.35,
    rack = { washing, rice: sheaves, radishes, nets, none: () => [] as Box[] }[home.rack];
  yard.push(...rack(m, x0, x0 + 2.3, D + 2.1, seed + 7));
  if (home.corner === 'block') yard.push(choppingBlock(m, -e * 3.6, D + 1.75, seed + 8));
  if (home.corner === 'bench') yard.push(bench(m, -e * 2.7, D + 1.35, seed + 8));
  return parts(m, {
    solids: [
      ...yard,
      B([0, 1.8, -D], [W + 0.1, 1.3, 0.12]),
      B([-W, 1.8, 0], [0.12, 1.3, D + 0.1]),
      B([W, 1.8, 0], [0.12, 1.3, D + 0.1]),
      ...[-1, 1].map(s => B([s * (door + (W - door) / 2), 1.8, D], [(W - door) / 2 + 0.1, 1.3, 0.12])),
      B([0, 2.85, D], [door, 0.25, 0.12]),
      B([0, 4.2, 0], [W + 0.8, 1.2, D + 1.1]),
      B([0, F + 0.6, hz], [0.2, 0.45, 0.2]),
      B([2.4, F + 0.55, -D + 0.3], [0.75, 0.55, 0.25]),
      ...[-W, -1.2, 1.2, W].map(x => B([x, 1.3, D + 0.85], [0.08, 1.6, 0.08])),
    ],
    floors: [
      B([0, F / 2, 0], [W, F / 2, D]),
      B([0, (F - 0.05) / 2, D + 0.47], [W + 0.1, (F - 0.05) / 2, 0.45]),
      B([0, 0.125, D + 1.25], [0.75, 0.125, 0.3]),
    ],
    rooms: [B([0, (F + RIDGE) / 2, 0], [W, (RIDGE - F) / 2 + 0.2, D])],
    lights: [
      ax,
      F + 0.55,
      az,
      6.5,
      1.0 * 4,
      0.58 * 4,
      0.26 * 4,
      0,
      F + 0.35,
      hz,
      5,
      1.0 * 3,
      0.36 * 3,
      0.1 * 3,
      bx,
      F + 0.5,
      bz,
      6,
      1.0 * 3.5,
      0.6 * 3.5,
      0.28 * 3.5,
      ...[-W / 2, W / 2].flatMap(x => [x, TOP - 0.3, 0.6, 7.5, 1.0 * 4, 0.7 * 4, 0.38 * 4]),
      ex,
      2.4,
      ez,
      8.5,
      1.0 * 4.5,
      0.6 * 4.5,
      0.28 * 4.5,
    ],
  });
}

// ---------------------------------------------------------------- the shrine hall: open at the front, an altar at the back
export function makeHall(): Parts {
  const m = new Mesh(),
    W = 3.5,
    F = 0.9,
    TOP = 4.0;
  m.box([0, -0.4, 0], [4.7, 0.7, 4.7], undefined, { color: [0.9, 0.88, 0.85], mat: STONEM, bevel: 0.08 });
  m.box([0, F - 0.08, 0], [4.25, 0.08, 4.25], undefined, { color: mul(wood, 0.8), mat: WOOD, bevel: 0.01 });
  for (const [x, z] of [
    [-4.1, -4.1],
    [4.1, -4.1],
    [4.1, 4.1],
    [-4.1, 4.1],
  ])
    post(m, x, z, 0.3, F, 0.08, darkWood);
  for (const x of [-1, 1]) m.box([x * 0.6, 0.5, 4.45], [0.03, 0.4, 0.2], undefined, { color: darkWood, mat: WOOD });
  m.box([0, 0.6, 4.45], [1.2, 0.04, 0.17], undefined, { color: mul(wood, 0.8), mat: WOOD, bevel: 0.01 });
  const xs = [-W, -W / 3, W / 3, W];
  for (const x of xs)
    for (const z of xs)
      if (Math.abs(x) === W || Math.abs(z) === W)
        m.lathe(
          [x, F, z],
          [
            [0.17, 0],
            [0.16, TOP - F],
          ],
          14,
          { color: vermilion, mat: MAT.WOOD | PAINTED, uv: [0.8, 0.4] },
        );
  for (const s of [-1, 1]) {
    m.box([0, TOP, s * W], [W + 0.2, 0.14, 0.12], undefined, { color: vermilion, mat: MAT.WOOD | PAINTED });
    m.box([s * W, TOP - 0.005, 0], [0.12, 0.135, W + 0.2], undefined, { color: vermilion, mat: MAT.WOOD | PAINTED });
    m.box([0, F + 0.3, s * W], [W, 0.06, 0.08], undefined, { color: vermilion, mat: MAT.WOOD | PAINTED });
    m.box([s * W, F + 0.3 - 0.002, 0], [0.08, 0.058, W], undefined, { color: vermilion, mat: MAT.WOOD | PAINTED });
  }
  // plaster and board walls on three sides, a railing round the veranda
  const wallH = (TOP - F) / 2,
    side = (c: Vec3, h: Vec3) => {
      m.box(c, h, undefined, { color: plaster, mat: MAT.PLASTER, bevel: 0.005, uvScale: 0.3 });
    };
  side([0, F + wallH, -W], [W, wallH, 0.05]);
  side([-W, F + wallH, 0], [0.05, wallH, W]);
  side([W, F + wallH, 0], [0.05, wallH, W]);
  for (const s of [-1, 1])
    m.box([s * 4.15, F + 0.4, 0], [0.04, 0.04, 4.15], undefined, { color: vermilion, mat: MAT.WOOD | PAINTED, bevel: 0.01 });
  m.box([0, F + 0.4, -4.15], [4.15, 0.04, 0.04], undefined, { color: vermilion, mat: MAT.WOOD | PAINTED, bevel: 0.01 });
  // ceiling, roof, the sacred rope across the front with its bell
  m.box([0, TOP + 0.16, 0], [W + 0.1, 0.03, W + 0.1], undefined, { color: mul(darkWood, 1.3), mat: WOOD, bevel: 0.005 });
  roof(m, TOP + 0.45, 5.6, 0.7, 3.1, 0.85);
  const pts: Vec3[] = [],
    rad: number[] = [];
  for (let k = 0; k <= 30; k++) {
    const x = k / 15 - 1;
    pts.push([x * (W - 0.3), TOP - 0.35 - 0.4 * (1 - x * x), W + 0.25]);
    rad.push(0.05 + 0.08 * (1 - x * x));
  }
  m.tube(pts, rad, 10, { color: [1, 0.95, 0.8], mat: MAT.STRAW, uv: [0.2, 0.5] });
  m.lathe(
    [0, TOP - 1.25, W + 0.4],
    [
      [0, 0],
      [0.12, 0.05],
      [0.17, 0.2],
      [0.13, 0.33],
      [0, 0.37],
    ],
    14,
    { color: [0.62, 0.46, 0.18], mat: WOOD | METAL },
  );
  m.tube(
    [
      [0, TOP - 0.9, W + 0.4],
      [0, F + 0.9, W + 0.42],
    ],
    [0.025, 0.03],
    8,
    { color: [0.75, 0.1, 0.06], mat: MAT.CLOTH },
  );
  m.box([0, F + 0.3, W + 0.5], [0.6, 0.3, 0.3], undefined, { color: mul(wood, 0.9), mat: WOOD, bevel: 0.02 }); // offering box
  for (let k = 0; k < 7; k++)
    m.box([-0.5 + k / 6, F + 0.6, W + 0.5], [0.03, 0.015, 0.29], undefined, { color: darkWood, mat: WOOD, bevel: 0.005 });
  // altar: steps, a mirror on a stand, candles, two white paper lanterns at the front
  for (let k = 0; k < 3; k++)
    m.box([0, F + 0.15 + k * 0.3, -W + 0.75 - k * 0.2], [1.5 - k * 0.3, 0.15, 0.55 - k * 0.1], undefined, {
      color: k === 2 ? mul(darkWood, 1.5) : [0.42, 0.06, 0.03],
      mat: WOOD,
      bevel: 0.01,
    });
  m.lathe(
    [0, F + 1.5, -W + 0.4],
    [
      [0, 0],
      [0.26, 0],
      [0.26, 0.03],
      [0, 0.03],
    ],
    24,
    { color: [0.75, 0.62, 0.35], mat: WOOD | METAL, q: quat(Math.PI / 2, X) },
  );
  m.box([0, F + 1.1, -W + 0.37], [0.04, 0.25, 0.04], undefined, { color: darkWood, mat: WOOD });
  for (const s of [-1, 1]) {
    m.lathe(
      [s * 0.9, F + 0.9, -W + 0.75],
      [
        [0.06, 0],
        [0.04, 0.05],
        [0.025, 0.45],
        [0.06, 0.48],
      ],
      10,
      { color: [0.35, 0.27, 0.1], mat: WOOD | METAL },
    );
    m.lathe(
      [s * 0.9, F + 1.38, -W + 0.75],
      [
        [0.025, 0],
        [0.025, 0.12],
        [0, 0.17],
      ],
      8,
      { color: [1.0, 0.75, 0.4], mat: WOOD | EMISSIVE },
    );
    m.box([s * 0.55, F + 0.95, -W + 0.6], [0.09, 0.2, 0.09], undefined, { color: [0.12, 0.3, 0.08], mat: MAT.CLOTH, bevel: 0.04 });
    m.tube(
      [
        [s * 2.4, TOP, W + 0.25],
        [s * 2.4, TOP - 0.35, W + 0.25],
      ],
      [0.01, 0.01],
      5,
      { color: darkWood, mat: WOOD },
    );
    m.lathe(
      [s * 2.4, TOP - 1.05, W + 0.25],
      [
        [0.0, 0],
        [0.16, 0.02],
        [0.22, 0.2],
        [0.22, 0.5],
        [0.16, 0.68],
        [0, 0.7],
      ],
      16,
      { color: [1.0, 0.84, 0.6], mat: WOOD | EMISSIVE },
    );
    m.lathe(
      [s * 2.4, TOP - 1.09, W + 0.25],
      [
        [0.15, 0],
        [0.15, 0.05],
      ],
      16,
      { color: darkWood, mat: WOOD },
    );
    m.lathe(
      [s * 2.4, TOP - 0.35, W + 0.25],
      [
        [0.15, 0],
        [0.15, 0.05],
      ],
      16,
      { color: darkWood, mat: WOOD },
    );
  }
  for (const x of [-1.6, 1.6]) chochin(m, x, -0.4, TOP + 0.13, TOP - 0.95, 0.2);
  return parts(m, {
    solids: [
      B([0, 2.5, -W], [W + 0.2, 1.6, 0.15]),
      B([-W, 2.5, 0], [0.15, 1.6, W + 0.2]),
      B([W, 2.5, 0], [0.15, 1.6, W + 0.2]),
      ...[-W / 3, W / 3].map(x => B([x, 2.5, W], [0.18, 1.6, 0.18])),
      B([0, 5.8, 0], [5.4, 1.6, 5.4]),
      B([0, F + 0.45, -W + 0.6], [1.5, 0.45, 0.7]),
      B([0, F + 0.3, W + 0.5], [0.62, 0.3, 0.32]),
      ...[-1, 1].map(s => B([s * 4.15, F + 0.4, 0], [0.06, 0.4, 4.15])),
      B([0, F + 0.4, -4.15], [4.15, 0.4, 0.06]),
    ],
    floors: [stone(B([0, 0.15, 0], [4.7, 0.15, 4.7])), B([0, F / 2, 0], [4.25, F / 2, 4.25]), stone(B([0, 0.31, 4.45], [1.2, 0.31, 0.2]))],
    rooms: [B([0, (F + TOP) / 2 + 0.1, 0], [W, (TOP - F) / 2 + 0.25, W])],
    lights: [
      0,
      F + 1.45,
      -W + 1.2,
      6,
      1.0 * 3.5,
      0.62 * 3.5,
      0.3 * 3.5,
      ...[-1.6, 1.6].flatMap(x => [x, TOP - 0.7, -0.4, 7.5, 1.0 * 4, 0.7 * 4, 0.38 * 4]),
      -2.4,
      TOP - 0.75,
      W + 0.25,
      7,
      1.0 * 3,
      0.7 * 3,
      0.4 * 3,
      2.4,
      TOP - 0.75,
      W + 0.25,
      7,
      1.0 * 3,
      0.7 * 3,
      0.4 * 3,
    ],
  });
}

// ---------------------------------------------------------------- a wayside shrine on a stone base
export function makeHokora(): Parts {
  const m = new Mesh(),
    copper: Vec3 = [0.22, 0.42, 0.36];
  m.box([0, 0.2, 0], [0.55, 0.32, 0.45], undefined, { color: [0.92, 0.9, 0.86], mat: CARVED, bevel: 0.05 });
  m.box([0, 0.55, 0], [0.48, 0.04, 0.4], undefined, { color: [0.95, 0.93, 0.9], mat: CARVED, bevel: 0.02 });
  m.box([0, 0.85, 0], [0.3, 0.28, 0.26], undefined, { color: mul(wood, 0.9), mat: WOOD, bevel: 0.01 });
  m.box([0, 0.85, 0.265], [0.22, 0.22, 0.01], undefined, { color: darkWood, mat: WOOD, bevel: 0.004 });
  for (const s of [-1, 1]) m.box([s * 0.11, 0.85, 0.28], [0.005, 0.2, 0.006], undefined, { color: [0.6, 0.45, 0.15], mat: WOOD | METAL });
  gable(m, 0.42, 0.42, 1.1, 1.42, 0.05, copper, MAT.TILE, darkWood);
  for (const s of [-1, 1]) tri2(m, [s * 0.3, 1.12, -0.27], [s * 0.3, 1.12, 0.27], [s * 0.3, 1.38, 0], mul(wood, 0.9), WOOD);
  for (let k = 0; k < 2; k++)
    m.lathe(
      [k ? 0.18 : -0.18, 0.59, 0.32],
      [
        [0.03, 0],
        [0.04, 0.05],
        [0.03, 0.06],
      ],
      8,
      { color: [0.85, 0.83, 0.78], mat: MAT.TILE },
    );
  m.box([0, 0.63, 0.33], [0.06, 0.03, 0.04], undefined, { color: [0.86, 0.4, 0.12], mat: MAT.CLOTH, bevel: 0.02 }); // an offering
  for (const x of [-0.14, 0.1]) shide(m, [x, 1.08, 0.3], 0.26);
  return parts(m, { solids: [B([0, 0.7, 0], [0.6, 0.75, 0.5])] });
}

// ---------------------------------------------------------------- stone jizō in red bibs, a row of them on a ledge
export function makeJizo(seed: number): Parts {
  const m = new Mesh(),
    r = new RNG(seed),
    n = 5;
  m.box([0, 0.05, 0], [n * 0.25 + 0.15, 0.12, 0.3], undefined, { color: [0.88, 0.86, 0.82], mat: CARVED, bevel: 0.04 });
  for (let k = 0; k < n; k++) {
    const x = (k - (n - 1) / 2) * 0.5,
      s = r.r(0.75, 1.1),
      c: Vec3 = [x, 0.17, r.r(-0.04, 0.04)],
      v = r.r(0.8, 1);
    m.lathe(
      c,
      [
        [0, 0],
        [0.15, 0],
        [0.16, 0.08],
        [0.15, 0.3],
        [0.12, 0.42],
        [0.09, 0.45],
        [0.105, 0.5],
        [0.11, 0.58],
        [0.08, 0.66],
        [0, 0.69],
      ].map(([a, b]) => [a * s, b * s] as Vec2),
      12,
      { color: [v, v, v * 0.97], mat: CARVED },
    );
    m.lathe(
      add(c, [0, 0.43 * s, 0]),
      [
        [0.095 * s, 0],
        [0.17 * s, -0.08 * s],
        [0.15 * s, -0.13 * s],
      ],
      12,
      { color: [0.62, 0.06, 0.04], mat: MAT.CLOTH },
    );
    if (r.f() < 0.5)
      m.lathe(
        add(c, [0, 0.62 * s, -0.005]),
        [
          [0.115 * s, 0],
          [0.1 * s, 0.09 * s],
          [0, 0.12 * s],
        ],
        12,
        { color: [0.62, 0.06, 0.04], mat: MAT.CLOTH },
      );
  }
  return parts(m, { solids: [B([0, 0.4, 0], [n * 0.25 + 0.15, 0.45, 0.3])] });
}

// ---------------------------------------------------------------- the burnt temple: a plinth of loose stones, pillar bases, charred stumps, a broken wall
export function makeRuin(seed: number): Parts {
  const m = new Mesh(),
    r = new RNG(seed),
    W = 4.4,
    D = 3.4,
    H = 0.5,
    solids: Box[] = [];
  for (let x = -W + 0.45; x < W; x += 0.9)
    for (let z = -D + 0.45; z < D; z += 0.9) {
      const edge = Math.abs(x) > W - 1 || Math.abs(z) > D - 1;
      if (r.f() < (edge ? 0.16 : 0.05)) continue;
      const y = H - 0.25 - (edge ? r.r(0, 0.12) : r.r(0, 0.03)),
        v = r.r(0.75, 1);
      m.box([x + r.r(-0.03, 0.03), y - 0.35, z + r.r(-0.03, 0.03)], [0.44, 0.6, 0.44], quat(r.r(-0.04, 0.04), UP), {
        color: [v, v * 0.98, v * 0.94],
        mat: STONEM,
        bevel: 0.05,
      });
    }
  for (let k = 0; k < 2; k++)
    m.box([0, 0.12 + k * 0.2 - 0.25, D + 0.4 + (1 - k) * 0.35], [1.0, 0.25, 0.25], undefined, {
      color: [0.86, 0.85, 0.82],
      mat: STONEM,
      bevel: 0.05,
    });
  for (const x of [-3.3, -1.1, 1.1, 3.3])
    for (const z of [-2.2, 0, 2.2]) {
      m.lathe(
        [x, H - 0.02, z],
        [
          [0.3, 0],
          [0.3, 0.06],
          [0.24, 0.12],
          [0, 0.13],
        ],
        10,
        { color: [0.9, 0.88, 0.84], mat: CARVED },
      );
      const h = r.f() < 0.45 ? 0 : r.r(0.25, 2.6);
      if (!h) continue;
      m.lathe(
        [x, H + 0.1, z],
        [
          [0.17, 0],
          [0.16, h * 0.85],
          [0.08, h],
          [0, h + 0.05],
        ],
        9,
        { color: mul(charred, r.r(0.8, 1.4)), mat: WOOD, smooth: false },
      );
      if (h > 0.4) solids.push(B([x, H + h / 2, z], [0.18, h / 2 + 0.05, 0.18]));
    }
  m.box([0.6, H + 0.18, 0.9], [2.6, 0.16, 0.16], quat(0.5, UP), { color: charred, mat: WOOD, bevel: 0.04 }); // a fallen beam
  for (let k = 0; k < 14; k++)
    m.box([r.r(-2, 3), H + 0.04, r.r(0.4, 2.8)], [r.r(0.1, 0.17), 0.02, r.r(0.12, 0.2)], quat(r.r(0, 6), UP), {
      color: [0.42, 0.42, 0.45],
      mat: MAT.TILE,
      bevel: 0.01,
    });
  // the wall behind it: courses of stones, broken off unevenly
  let top = 2.2;
  for (let x = -W - 0.8; x < W + 0.8; x += 0.55) {
    top = clamp(top + r.r(-0.45, 0.4), 0.3, 2.4);
    if (r.f() < 0.08) top = 0.15;
    for (let y = 0; y < top; y += 0.38) {
      const v = r.r(0.7, 0.95),
        w = r.r(0.25, 0.32);
      m.box(
        [x + r.r(-0.05, 0.05) + (Math.round(y / 0.38) % 2) * 0.14, y + 0.19 - 0.15, -D - 1.3 + r.r(-0.04, 0.04)],
        [w, 0.18, 0.3],
        quat(r.r(-0.05, 0.05), UP),
        { color: [v, v, v * 0.96], mat: STONEM, bevel: 0.05 },
      );
    }
    if (top > 0.4) solids.push(B([x, top / 2, -D - 1.3], [0.3, top / 2, 0.32]));
  }
  return parts(m, {
    solids: [...solids, B([0.6, H + 0.18, 0.9], [0.4, 0.2, 0.4])],
    floors: [stone(B([0, H / 2, 0], [W, H / 2, D])), stone(B([0, 0.17, D + 0.55], [1.0, 0.17, 0.4]))],
    rocks: [
      [-W - 0.8, D + 0.6, 0.55],
      [W + 1.2, -D + 0.3, 0.8],
      [W + 0.4, D + 0.9, 0.35],
    ],
  });
}

// ---------------------------------------------------------------- a ruined gateway: two stone posts, the fallen lintel, stretches of wall
export function makeGateRuin(seed: number): Parts {
  const m = new Mesh(),
    r = new RNG(seed),
    solids: Box[] = [];
  for (const s of [-1, 1]) {
    const h = s < 0 ? 2.9 : 1.6;
    m.box([s * 1.4, h / 2 - 0.2, 0], [0.32, h / 2 + 0.2, 0.32], quat(s * 0.03, X), { color: [0.85, 0.84, 0.8], mat: STONEM, bevel: 0.06 });
    solids.push(B([s * 1.4, h / 2, 0], [0.35, h / 2, 0.35]));
    let top = 1.6;
    for (let x = 1.9; x < 6.5; x += 0.55) {
      top = clamp(top + r.r(-0.4, 0.3), 0.2, 1.9);
      for (let y = 0; y < top; y += 0.38) {
        const v = r.r(0.68, 0.92);
        m.box(
          [s * (x + (Math.round(y / 0.38) % 2) * 0.14), y + 0.04, r.r(-0.04, 0.04)],
          [r.r(0.25, 0.31), 0.18, 0.28],
          quat(r.r(-0.05, 0.05), UP),
          { color: [v, v, v * 0.96], mat: STONEM, bevel: 0.05 },
        );
      }
      if (top > 0.4) solids.push(B([s * x, top / 2, 0], [0.3, top / 2, 0.3]));
    }
  }
  m.box([0.4, 0.25, 1.3], [1.9, 0.25, 0.28], quat(0.25, UP), { color: [0.82, 0.8, 0.76], mat: STONEM, bevel: 0.06 });
  solids.push(B([0.4, 0.25, 1.3], [0.5, 0.25, 0.5]));
  return parts(m, {
    solids,
    rocks: [
      [-2.2, 1.6, 0.5],
      [3.1, -1.2, 0.4],
    ],
  });
}

// ---------------------------------------------------------------- a dry garden: raked gravel in a stone border, rocks in moss, ripples round them
export function makeGarden(seed: number): Parts {
  const m = new Mesh(),
    r = new RNG(seed),
    W = 5.0,
    D = 3.4,
    G = 0.07,
    rocks: Vec3[] = [
      [-2.6, -0.9, 0.95],
      [-1.75, -0.15, 0.62],
      [1.4, 0.7, 1.1],
      [2.35, 1.35, 0.6],
      [0.3, -1.6, 0.7],
    ];
  for (const [x, z, h] of [
    [0, -D - 0.13, W + 0.26],
    [0, D + 0.13, W + 0.26],
  ] as const)
    m.box([x, 0.04, z], [h, 0.1, 0.13], undefined, { color: [0.86, 0.85, 0.82], mat: STONE, bevel: 0.03 });
  for (const s of [-1, 1])
    m.box([s * (W + 0.13), 0.04, 0], [0.13, 0.1, D], undefined, { color: [0.86, 0.85, 0.82], mat: STONE, bevel: 0.03 });
  // the gravel: rings round each rock, straight furrows elsewhere
  const S = 0.0625,
    nx = Math.round((2 * W) / S),
    nz = Math.round((2 * D) / S),
    base = m.count;
  const height = (x: number, z: number) => {
    let best = 1e9,
      ring = 0;
    for (const [rx, rz, s] of rocks) {
      const d = Math.hypot(x - rx, z - rz) - s * 1.15;
      if (d < best) {
        best = d;
        ring = d;
      }
    }
    const t = sstep(0.95, 0.6, best),
      wave = lerp(Math.cos((z / 0.25) * 2 * Math.PI), Math.cos((ring / 0.25) * 2 * Math.PI), t);
    return G + 0.012 * wave * sstep(0, 0.12, W - Math.abs(x)) * sstep(0, 0.12, D - Math.abs(z)) - 0.04 * sstep(0.15, -0.2, best);
  };
  for (let j = 0; j <= nz; j++)
    for (let i = 0; i <= nx; i++) {
      const x = -W + i * S,
        z = -D + j * S,
        e = 0.02,
        h = height(x, z),
        n = norm([height(x - e, z) - height(x + e, z), 2 * e, height(x, z - e) - height(x, z + e)]),
        v = 0.9 + 0.08 * r.f();
      m.add(
        [x, h, z],
        n,
        [x * 0.8, z * 0.8],
        ((0xff << 24) | (Math.round(0.84 * v * 255) << 16) | (Math.round(0.86 * v * 255) << 8) | Math.round(0.88 * v * 255)) >>> 0,
        MAT.PEBBLE,
      );
    }
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const a = base + j * (nx + 1) + i;
      m.quad(a, a + nx + 1, a + nx + 2, a + 1);
    }
  // moss islands under the rocks
  for (const [x, z, s] of rocks)
    m.lathe(
      [x, 0.02, z],
      [
        [s * 1.15, 0],
        [s * 0.9, 0.06],
        [s * 0.4, 0.1],
        [0, 0.11],
      ],
      18,
      { color: [0.17, 0.26, 0.06], mat: MAT.MOSS },
    );
  // a bench to sit and look from
  m.box([0, 0.42, D + 1.0], [1.6, 0.04, 0.22], undefined, { color: mul(wood, 0.8), mat: WOOD, bevel: 0.01 });
  for (const s of [-1, 1])
    m.box([s * 1.3, 0.2, D + 1.0], [0.08, 0.2, 0.18], undefined, { color: [0.85, 0.84, 0.8], mat: CARVED, bevel: 0.03 });
  return parts(m, {
    floors: [{ ...B([0, G / 2, 0], [W, G / 2, D]), footing: 'path' }],
    solids: [B([0, 0.25, D + 1.0], [1.65, 0.22, 0.25])],
    rocks: rocks.map(([x, z, s]) => [x, z, s] as Vec3),
  });
}

/** Every building plan, in the order sites refer to them: its name and kind, footprint radius and the radius cleared of grass, known before it is built
 *  (sites are chosen before the meshes are made), and how to build it */
const PLANS: { name: string; kind: Kind; radius: number; clear: number; build: () => Parts }[] = [
  { name: 'House with washing and persimmons', kind: 'house', radius: 5.6, clear: 6.2, build: () => makeHouse(HOMES[0]) },
  { name: 'House with the rice harvest', kind: 'house', radius: 5.6, clear: 6.2, build: () => makeHouse(HOMES[1]) },
  { name: 'The village hall', kind: 'hall', radius: 6.6, clear: 6.8, build: makeHall },
  { name: 'Wayside shrine', kind: 'hokora', radius: 0.9, clear: 1.1, build: makeHokora },
  { name: 'Jizo statues', kind: 'jizo', radius: 1.6, clear: 1.8, build: () => makeJizo(5) },
  { name: 'Burnt ruin', kind: 'ruin', radius: 6.4, clear: 5.2, build: () => makeRuin(9) },
  { name: 'Ruined gate', kind: 'gate', radius: 6.6, clear: 0, build: () => makeGateRuin(13) },
  { name: 'Stone garden', kind: 'garden', radius: 6.2, clear: 6.4, build: () => makeGarden(21) },
  { name: 'Stone garden', kind: 'garden', radius: 6.2, clear: 6.4, build: () => makeGarden(31) },
  ...HOMES.slice(2).map((home, k) => ({
    name: ['House with the radishes', 'The fisher’s house', 'The large family’s house', 'The woodcutter’s house'][k],
    kind: 'house' as const,
    radius: 5.6,
    clear: 6.2,
    build: () => makeHouse(home),
  })),
];
export const plans = (): Plan[] => PLANS.map(({ name, kind, radius, clear, build }) => ({ ...build(), name, kind, radius, clear }));
/** The kind of building a site has, without building it */
export const kindOf = (site: Site) => PLANS[site.plan].kind;
const HOUSE = [0, 1, 9, 10, 11, 12],
  HALL = 2,
  HOKORA = 3,
  JIZO = 4,
  RUIN = 5,
  GATE = 6,
  GARDEN = [7, 8];
const RADIUS = PLANS.map(p => p.radius),
  CLEAR = PLANS.map(p => p.clear);

/** Where along the path (metres from its far end) each building is wanted, on which side (0: either), and how far from the path at most */
const WANTED: [plan: number, at: number, side: number, far: number][] = [
  [HOKORA, 22, 1, 3],
  [HALL, 52, -1, 14],
  [GARDEN[0], 58, 1, 14],
  [HOUSE[0], 92, 0, 12],
  [JIZO, 118, -1, 3],
  [HOUSE[3], 244, 1, 10],
  [HOUSE[2], 262, -1, 10],
  [HOKORA, 274, 1, 3],
  [HOUSE[1], 288, 1, 12],
  [HOUSE[4], 302, -1, 10],
  [GARDEN[1], 318, 1, 12],
  [HOUSE[5], 334, -1, 12],
  [JIZO, 360, 1, 3],
  [RUIN, 415, 0, 22],
  [GATE, 455, 0, 18],
  [HOKORA, 505, -1, 3],
  [JIZO, 540, 1, 3],
  [HOUSE[1], 590, 0, 14],
  [RUIN, 640, 0, 24],
  [GARDEN[0], 690, 0, 16],
  [HOKORA, 712, 1, 3],
];

/** Picks flat ground for every wanted building, before the terrain is finished: h are the heights so far, path as laid. Returns the sites, their pads
 *  (x, z, flat radius (0: not levelled), height, then the radius cleared of grass) */
export function chooseSites(h: Float32Array, path: Path, pagoda: Vec3, seed = 7): { sites: Site[]; pads: number[] } {
  const rng = new RNG(seed),
    sites: Site[] = [];
  /** the ground as the terrain pass will shape it: blended into the path's height near the path */
  const ground = (x: number, z: number) => {
    const p = path.closest(x, z),
      f = 1 - sstep(p.width * 0.8, p.width * 0.8 + 11, p.d),
      k = f * f * (3 - 2 * f);
    return lerp(heightAt(h, x, z), p.y, k);
  };
  const fits = (x: number, z: number, R: number, small: boolean) => {
    if (Math.hypot(x - pagoda[0], z - pagoda[2]) < 30 + R || (Math.abs(x) < 40 && z > 55 && z < 222) || Math.hypot(x - 13, z - 44) < 20 + R)
      return null;
    for (const s of sites) if (Math.hypot(s.x - x, s.z - z) < R + RADIUS[s.plan] + 2.5) return null;
    const c = path.closest(x, z);
    if (c.d < R + c.width + (small ? 0.6 : 1.5)) return null;
    let lo = 1e9,
      hi = -1e9;
    for (let k = 0; k < 9; k++) {
      const a = (k * Math.PI) / 4,
        q = k === 8 ? 0 : R;
      const y = ground(x + Math.cos(a) * q, z + Math.sin(a) * q);
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
    if (lo < 2 || hi - lo > (small ? 0.9 : 2.2)) return null;
    return small ? ground(x, z) : (lo + hi) / 2;
  };
  const put = (p: number, x: number, z: number, y: number, face: [number, number]) =>
    sites.push({ plan: p, x, y, z, yaw: Math.atan2(face[0] - x, face[1] - z) });
  for (const [p, s0, side, far] of WANTED) {
    const R = RADIUS[p],
      small = R < 2;
    let done = false;
    for (let k = 0; k < 40 && !done; k++) {
      const s = s0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 2.5,
        a = path.at(s),
        l = Math.hypot(a.dx, a.dz),
        nx = -a.dz / l,
        nz = a.dx / l;
      for (const sd of side ? [side] : [1, -1])
        for (let o = R + 2.2; o <= R + 2.2 + far && !done; o += 1.5) {
          const x = a.x + nx * o * sd,
            z = a.z + nz * o * sd,
            y = fits(x, z, R, small);
          if (y !== null) {
            put(p, x, z, y, [a.x, a.z]);
            done = true;
          }
        }
    }
  }
  // further ruins and shrines out in the hills, off the path
  for (let tries = 0, extra = 0; tries < 4000 && extra < 9; tries++) {
    const p = [RUIN, GATE, GATE, HOKORA, JIZO, RUIN, GATE, HOKORA, GARDEN[1]][extra],
      R = RADIUS[p],
      a = rng.r(0, 6.283),
      d = rng.r(60, 380),
      x = Math.cos(a) * d - 40,
      z = Math.sin(a) * d - 40;
    if (path.distance(x, z) < 25) continue;
    const y = fits(x, z, R, R < 2);
    if (y === null || y > 70) continue;
    put(p, x, z, y, [x + rng.r(-1, 1), z + rng.r(-1, 1)]);
    extra++;
  }
  const pads: number[] = [];
  for (const s of sites) pads.push(s.x, s.z, RADIUS[s.plan] * 1.05, s.y, CLEAR[s.plan]);
  // the way trodden from each house's door to the path: a radius of 0 levels nothing, it only wears off the grass
  // and the ground where people work in front of it: round the rack, and round the block or the bench
  for (const s of sites)
    if (kindOf(s) === 'house')
      for (const [x, z, r] of [
        [3.2, 4.9, 1.3],
        [-3.2, 4.4, 1.2],
      ])
        pads.push(s.x + x * Math.cos(s.yaw) + z * Math.sin(s.yaw), s.z - x * Math.sin(s.yaw) + z * Math.cos(s.yaw), 0, 0, r);
  for (const s of sites)
    if (kindOf(s) === 'house')
      for (let d = 6; d < 24; d += 1.1) {
        const wander = 0.5 * Math.sin(d * 0.9 + s.x),
          x = s.x + Math.sin(s.yaw) * d + Math.cos(s.yaw) * wander,
          z = s.z + Math.cos(s.yaw) * d - Math.sin(s.yaw) * wander,
          c = path.closest(x, z);
        if (c.d < c.width * 0.8) break;
        pads.push(x, z, 0, 0, 1.05);
      }
  return { sites, pads };
}
