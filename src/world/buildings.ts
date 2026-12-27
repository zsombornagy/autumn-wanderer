// Buildings, from boxes, lathes and tubes: torii gates, the pagoda, stone lanterns, path steps and the pier
import {
  sat,
  RNG,
  UP,
  add,
  vnoise,
  cross,
  dot,
  sstep,
  len,
  lerp,
  mul,
  qmul,
  norm,
  qrot,
  quat,
  sub,
  type Nums,
  type Quat,
  type Vec3,
} from '../math.js';
import { DAYLIT, EMISSIVE, FLUTTER, LATTICE, MAT, METAL, MOSSY, Mesh, PAINTED, PAPER, SKIN, TRIPLANAR, rgba } from './mesh.js';
import { MOSSED, coping, granite, panels, paving, slabs, wornStone } from './masonry.js';
import { furnish, hallFurniture } from './furniture.js';
import { buddha } from './statue.js';
import { brackets, nailCover, tiledRoof, underRafters, type Roof } from './timber.js';
import { allSides, box, parts, stone, turnedSides, type Box, type Parts } from './parts.js';

const vermilion: Vec3 = [0.36, 0.075, 0.036],
  darkWood: Vec3 = [0.085, 0.052, 0.034],
  plaster: Vec3 = [0.7, 0.66, 0.57],
  ink: Vec3 = [0.045, 0.045, 0.05];
const WOOD = MAT.WOOD,
  PAINT = MAT.WOOD | PAINTED,
  STONE = MAT.MASONRY | TRIPLANAR,
  STONEM = STONE | MOSSY,
  CARVED = MAT.ROCK | TRIPLANAR | MOSSY;
const Z: Vec3 = [0, 0, 1];

/** A paper lantern hanging from y0 on a cord, its body from y1, radius r */
export function chochin(m: Mesh, x: number, z: number, y0: number, y1: number, r: number) {
  const h = r * 2.6,
    frame: Vec3 = [0.1, 0.065, 0.042];
  m.tube(
    [
      [x, y0, z],
      [x, y1 + h, z],
    ],
    [0.008, 0.008],
    5,
    { color: frame, mat: WOOD },
  );
  m.lathe(
    [x, y1, z],
    [
      [r * 0.71, 0],
      [r * 0.7, h * 0.02],
    ],
    16,
    { color: frame, mat: WOOD },
  );
  // paper over bamboo hoops, a flame low in the middle: brightest there, and a dark line at every hoop
  const HOOPS = 13,
    wide = (t: number) => r * (0.7 + 0.32 * Math.sin(Math.PI * t) ** 0.6);
  for (let k = 0; k < HOOPS; k++) {
    const a = k / HOOPS,
      b = (k + 1) / HOOPS,
      lit = 0.3 + 0.7 * Math.exp(-(((a + b) / 2 - 0.4) ** 2) / 0.09),
      out = wide((a + b) / 2) + r * 0.022;
    m.lathe(
      [x, y1, z],
      [
        [wide(a), h * a],
        [out, h * (a * 0.72 + b * 0.28)],
        [out, h * (a * 0.28 + b * 0.72)],
        [wide(b), h * b],
      ],
      24,
      { color: [0.66 * lit, 0.36 * lit ** 1.25, 0.14 * lit ** 1.6], mat: WOOD | EMISSIVE },
    );
    if (k)
      m.lathe(
        [x, y1 + h * a, z],
        [
          [wide(a) - 0.002, -h * 0.006],
          [wide(a) + 0.0035, 0],
          [wide(a) - 0.002, h * 0.006],
        ],
        24,
        { color: [0.3, 0.13, 0.05], mat: WOOD | EMISSIVE },
      );
  }
  for (const y of [y1 - 0.01, y1 + h - 0.03])
    m.lathe(
      [x, y, z],
      [
        [r * 0.7, 0],
        [r * 0.7, 0.04],
      ],
      16,
      { color: frame, mat: WOOD },
    );
}

/** A beam that curves up towards both ends: the lintels of a torii */
function curvedBeam(m: Mesh, y: number, half: number, h: number, d: number, lift: number, color: Vec3, mat: number, slant: number) {
  const N = 20,
    c = rgba(color);
  let prev: Vec3[] = [];
  for (let k = 0; k <= N; k++) {
    const x = (k / N) * 2 - 1,
      yy = y + lift * Math.pow(Math.abs(x), 2.6),
      X = x * half;
    const cur: Vec3[] = [
      [X, yy - h, -d * 0.82],
      [X, yy - h, d * 0.82],
      [X + slant * x, yy + h, d],
      [X + slant * x, yy + h, -d],
    ];
    if (k > 0)
      for (let s = 0; s < 4; s++) {
        const t = (s + 1) % 4,
          a = prev[s],
          b = cur[s],
          e = cur[t],
          f = prev[t],
          n = norm(cross(sub(e, a), sub(b, a)));
        const L = (half / N) * 2,
          u0 = (k - 1) * L * 0.5,
          W = len(sub(f, a)) * 0.5;
        const i0 = m.add(a, n, [0, u0], c, mat),
          i1 = m.add(b, n, [0, u0 + L * 0.5], c, mat),
          i2 = m.add(e, n, [W, u0 + L * 0.5], c, mat),
          i3 = m.add(f, n, [W, u0], c, mat);
        m.quad(i0, i3, i2, i1);
      }
    else m.face([cur[0], cur[1], cur[2], cur[3]], color, mat);
    if (k === N) m.face([cur[3], cur[2], cur[1], cur[0]], color, mat);
    prev = cur;
  }
}

/** Torii gate, pillars 9.2 m tall. fourLegged adds the support posts of gates that stand in water */
export function makeTorii(fourLegged: boolean) {
  const m = new Mesh(),
    W = 4.3,
    H = 9.2,
    wood = { mat: PAINT };
  for (const sx of [-1, 1]) {
    const lean = quat(sx * 0.025, Z);
    m.lathe(
      [sx * W, -3.4, 0],
      [
        [0.64, 0],
        [0.6, 3.4],
        [0.55, 8],
        [0.5, H + 3.0],
      ],
      28,
      { color: vermilion, mat: PAINT, q: lean, uv: [1, 0.4] },
    );
    m.lathe(
      [sx * W, -3.4, 0],
      [
        [0.69, 0],
        [0.69, 4.5],
        [0.6, 4.6],
      ],
      28,
      { color: ink, mat: PAINT, q: lean, uv: [1, 0.4] },
    );
    m.lathe(
      [sx * (W - 0.2), H - 0.72, 0],
      [
        [0.5, 0],
        [0.68, 0.06],
        [0.68, 0.28],
        [0.5, 0.34],
      ],
      28,
      { color: ink, mat: PAINT },
    );
    // the pillar goes on through its cap into the lintel, which curves up away from it
    m.lathe(
      [sx * (W - 0.2), H - 0.45, 0],
      [
        [0.35, 0],
        [0.35, 0.6],
      ],
      20,
      { color: vermilion, mat: PAINT, uv: [1, 0.4] },
    );
    if (fourLegged) {
      for (const sz of [-1, 1]) {
        m.lathe(
          [sx * W, -3.4, sz * 2.5],
          [
            [0.4, 0],
            [0.37, 7.9],
          ],
          20,
          { color: vermilion, mat: PAINT, q: quat(-sz * 0.03, [1, 0, 0]), uv: [1, 0.4] },
        );
        m.lathe(
          [sx * W, -3.4, sz * 2.5],
          [
            [0.45, 0],
            [0.45, 4.4],
            [0.38, 4.45],
          ],
          20,
          { color: ink, mat: PAINT, uv: [1, 0.4] },
        );
        m.box([sx * W, 4.62, sz * 2.28], [0.52, 0.1, 0.52], undefined, { color: ink, ...wood });
      }
      for (const y of [1.9, 3.7]) m.box([sx * W, y, 0], [0.14, 0.24, 3.0], undefined, { color: vermilion, ...wood });
    }
  }
  m.box([0, H - 2.25, 0], [W + 1.55, 0.36, 0.19], undefined, { color: vermilion, ...wood }); // nuki
  for (const sx of [-1, 1]) {
    m.box([sx * (W + 0.75), H - 1.95, 0], [0.22, 0.09, 0.26], undefined, { color: ink, ...wood });
    m.box([sx * (W - 0.8), H - 1.95, 0], [0.22, 0.09, 0.26], undefined, { color: ink, ...wood });
  }
  m.box([0, H - 1.2, 0], [0.48, 0.72, 0.14], undefined, { color: ink, ...wood }); // name plaque
  m.box([0, H - 1.2, 0.15], [0.36, 0.58, 0.02], undefined, { color: [0.62, 0.42, 0.14], mat: WOOD | METAL });
  curvedBeam(m, H + 0.02, W + 2.0, 0.34, 0.46, 0.55, vermilion, PAINT, 0.2);
  curvedBeam(m, H + 0.56, W + 2.45, 0.21, 0.66, 0.66, ink, PAINT, 0.25);
  // sacred rope with paper streamers
  const pts: Vec3[] = [],
    rad: number[] = [];
  for (let k = 0; k <= 36; k++) {
    const x = k / 18 - 1;
    pts.push([x * (W - 0.45), H - 2.75 - 0.85 * (1 - x * x), 0.22]);
    rad.push(0.07 + 0.11 * (1 - x * x));
  }
  m.tube(pts, rad, 10, { color: [1, 0.95, 0.8], mat: MAT.STRAW, uv: [0.2, 0.5] });
  for (const x of [-0.62, -0.22, 0.22, 0.62]) shide(m, [x * (W - 0.45) - 0.07, H - 2.85 - 0.85 * (1 - x * x), 0.3], 1.0);
  return m;
}

const gold: Vec3 = [0.66, 0.48, 0.18];
/** The pagoda's turn about the vertical */
export const PAGODA_YAW = 0.12;
/** The pagoda's ground storey: walls from the plinth (PLINTH) to the ceiling, outer and inner half width, the wooden floor, the doorway */
const PLINTH = 1.5,
  CEIL = 5.8,
  OUT = 4.88,
  IN = 4.58,
  FLOOR = 1.8,
  DOOR = 1.4,
  DOOR_TOP = 4.1;
/** Five-storey pagoda, about 36 m tall, on a stone terrace; the ground storey is a hall that can be entered through its front doors */
export function makePagoda(): Parts {
  const m = new Mesh(),
    solids: Box[] = [],
    G = WOOD | METAL;
  m.box([0, -1.4, 0], [10.5, 2.1, 10.5], undefined, { color: [1, 1, 1], mat: STONEM, bevel: 0.12 });
  // the terrace: flagstones on a bed of earth, long edge stones round them, the hall's plinth of panels between posts, six worn steps between cheeks
  const r = new RNG(61),
    K = 10.4,
    P = 7.2;
  m.box([0, 0.7, 0], [K + 0.3, 0.14, K + 0.3], undefined, { color: [0.6, 0.58, 0.52], mat: STONEM, bevel: 0.05 });
  coping(m, r, 10.9, 0.92, 0.5, 0.26);
  paving(m, r, [-K, K, P, K], 0.92);
  paving(m, r, [-K, K, -K, -P], 0.92);
  for (const s of [-1, 1]) paving(m, r, [Math.min(s * P, s * K), Math.max(s * P, s * K), -P, P], 0.92);
  m.box([0, 1.08, 0], [P - 0.1, 0.36, P - 0.1], undefined, { color: [0.6, 0.58, 0.52], mat: STONEM, bevel: 0.05 });
  panels(m, r, P - 0.04, 0.88, 1.36);
  coping(m, r, P, 1.5, 0.6, 0.15);
  paving(m, r, [-6.6, 6.6, 5.1, 6.6], 1.5);
  paving(m, r, [-6.6, 6.6, -6.6, -5.1], 1.5);
  for (const s of [-1, 1]) paving(m, r, [Math.min(s * 5.1, s * 6.6), Math.max(s * 5.1, s * 6.6), -5.1, 5.1], 1.5);
  for (let k = 0; k < 6; k++) slabs(m, r, [0, 0.94 - k * 0.3, 11.0 + k * 0.4], [2.6, 0.19, 0.42], quat(0, UP), [1.3, 2.6]);
  for (const s of [-1, 1])
    m.box([s * 2.78, 0.2, 12.12], [0.17, 0.2, 1.55], quat(Math.atan2(0.3, 0.4), [1, 0, 0]), {
      color: granite(r),
      mat: MOSSED,
      bevel: 0.03,
    });
  let y = 1.5,
    hw = 5.0;
  for (let f = 0; f < 5; f++) {
    const h = f === 0 ? 4.3 : 3.0,
      last = f === 4,
      over: Roof = { y: y + h + 0.72, eave: hw + 3.7 - f * 0.12, top: last ? 0.35 : hw - 0.75, rise: last ? 3.5 : 1.85, lift: 0.95 };
    // the storeys' walls, floors, stairs and the walls round the roofs: pagodaStoreys
    for (let s = 0; s < 4; s++) {
      const q = quat((s * Math.PI) / 2, UP),
        T = (p: Nums) => add(qrot(q, p), [0, y, 0]),
        box = (c: Nums, size: Nums, o: { color: Nums; mat: number; bevel?: number; ao?: number }) => m.box(T(c), size, q, o);
      for (let c = 0; c < 3; c++)
        m.lathe(
          T([((c / 3) * 2 - 1) * hw, 0, hw]),
          [
            [0.24, 0],
            [0.23, h],
          ],
          16,
          { color: vermilion, mat: PAINT, uv: [0.8, 0.4] },
        );
      // parts that meet at a corner: on odd sides they stop short, or are 5 mm thinner so their faces stay inside the even side's, never on them
      const odd = s % 2,
        thin = odd * 0.005;
      for (const yy of [0.16, h * 0.62, h - 0.2])
        if (f > 0 && s === 0 && yy < 2.4) {
          // the beams below the lintel stop either side of the door out to the balcony
          for (const d of [-1, 1])
            box([d * (DOOR_W + (hw - DOOR_W) / 2), yy, hw], [(hw - DOOR_W) / 2, 0.14 - thin, 0.13], { color: vermilion, mat: PAINT });
        } else box([0, yy, hw], [hw, 0.14 - thin, 0.13], { color: vermilion, mat: PAINT });
      // doors and latticed windows
      const dh = h * 0.28;
      const entrance = f === 0 && s === 0;
      for (const d of [-1, 1]) {
        if (f > 0 && s === 0) continue; // an open doorway onto the balcony
        if (entrance) {
          // swung open, into the hall
          m.box(
            [d * (DOOR - 0.06), PLINTH + (FLOOR - PLINTH + DOOR_TOP - PLINTH) / 2 - 0.02, IN - DOOR / 2],
            [0.05, (DOOR_TOP - FLOOR) / 2 - 0.02, DOOR / 2 - 0.02],
            undefined,
            { color: darkWood, mat: WOOD },
          );
          for (let r = 0; r < 4; r++)
            m.box([d * (DOOR - 0.12), FLOOR + 0.2 + r * 0.6, IN - DOOR / 2], [0.015, 0.035, DOOR / 2 - 0.08], undefined, {
              color: [0.55, 0.38, 0.13],
              mat: WOOD | METAL,
              bevel: 0.006,
            });
          continue;
        }
        box([(d * hw) / 6.4, dh + 0.25, hw + 0.02], [hw / 6.8, dh, 0.06], { color: darkWood, mat: WOOD });
        for (let r = 0; r < 4; r++)
          box([(d * hw) / 6.4, 0.45 + r * dh * 0.55, hw + 0.085], [hw / 7.4, 0.035, 0.02], {
            color: [0.55, 0.38, 0.13],
            mat: WOOD | METAL,
            bevel: 0.006,
          });
      }
      // From afar the bars are thinner than a pixel and would flicker against the glow: the panel also draws them, antialiased (u counts bars, v is
      // the bar's half-width in those units), and the real bars dither away once a pixel is wider than about half of one
      for (const d of [-1, 1]) {
        const c: Vec3 = [d * hw * 0.667, dh + 0.25, hw - 0.02],
          pitch = hw / 22.5,
          first = m.count,
          o = T(c),
          ax = qrot(q, [1, 0, 0]);
        box(c, [hw / 4.4, dh * 0.8, 0.03], { color: [0.6, 0.29, 0.085], mat: WOOD | EMISSIVE | LATTICE, bevel: 0.004 });
        for (let k = first; k < m.count; k++) {
          const p = m.f.slice(k * 8, k * 8 + 3);
          m.f[k * 8 + 6] = dot(sub(p, o), ax) / pitch;
          m.f[k * 8 + 7] = 0.032 / pitch;
        }
        const inner = innerOf(f),
          w = hw / 4.4,
          t = dh * 0.8,
          frame = { color: mul(darkWood, 1.4), mat: WOOD, bevel: 0.008 };
        // its frame stands before the wall, the bars in it
        for (const e of [-1, 1]) {
          box([c[0] + e * (w + 0.03), c[1], hw + 0.045], [0.055, t + 0.08, 0.05], { color: vermilion, mat: PAINT, bevel: 0.01 });
          box([c[0], c[1] + e * (t + 0.03), hw + 0.045], [w, 0.055, 0.047], { color: vermilion, mat: PAINT, bevel: 0.01 });
        }
        // the same window from inside, on the inner face of the wall: paper behind a lattice
        box([c[0], c[1], inner - 0.01], [w, t, 0.012], { color: [0.9, 0.84, 0.7], mat: MAT.CLOTH | DAYLIT, bevel: 0.003 });
        for (const e of [-1, 1]) {
          box([c[0] + e * w, c[1], inner - 0.025], [0.05, t + 0.05, 0.035], frame);
          box([c[0], c[1] + e * t, inner - 0.025], [w, 0.05, 0.033], frame);
          box([c[0], c[1] + e * t * 0.36, inner - 0.022], [w, 0.016, 0.022], frame);
        }
        for (let b = -4; b <= 4; b++) box([c[0] + b * pitch, c[1], inner - 0.022], [0.02, t, 0.026], frame);
        for (let b = 0; b < 11; b++)
          box([c[0] + (b - 5) * pitch, dh + 0.25, hw + 0.035], [0.032, dh * 0.82, 0.022], {
            color: [0.07, 0.1, 0.065],
            mat: WOOD | LATTICE,
            bevel: 0.008,
          });
      }
      // the brackets under the eaves, from the heads of the posts to the beam under the rafters
      const reach = 0.4,
        posts = [0, 1, 2, 3].map(c => ((c / 3) * 2 - 1) * hw);
      brackets(m, T, q, posts, hw, h, underRafters(over, hw + 3 * reach) - y, 3, reach, vermilion, odd * 0.004);
      for (const x of posts) for (const yy of [0.16, h * 0.62, h - 0.2]) nailCover(m, T([x, yy, hw + 0.235]), qrot(q, Z), 0.075);
      // balcony with railing
      const bw = hw + (f === 0 ? 1.6 : 0.95);
      box([0, 0.02, bw - 0.45], [odd ? bw - 0.952 : bw, 0.09, 0.5], { color: mul(darkWood, 1.6), mat: WOOD });
      // odd rails sit above the post tops and inside the rail they cross
      if (f > 0 || s !== 0)
        for (const r of [0.38, 0.8])
          box([0, r + odd * 0.002, bw - 0.06], [bw + 0.18, 0.045 - odd * 0.004, 0.045 - thin], {
            color: vermilion,
            mat: PAINT,
            bevel: 0.012,
          });
      for (let p = 0; p < 9; p++) {
        if (f === 0 && s === 0 && Math.abs(p - 4) < 2) continue;
        const x = ((p / 8) * 2 - 1) * (bw - 0.06);
        if (!odd || p % 8) box([x, 0.41, bw - 0.06], [0.05, 0.41, 0.05], { color: vermilion, mat: PAINT, bevel: 0.01 });
        if (p === 0)
          m.lathe(
            T([x, 0.84, bw - 0.06]),
            [
              [0.06, 0],
              [0.1, 0.08],
              [0.07, 0.18],
              [0, 0.27],
            ],
            10,
            { color: [0.6, 0.45, 0.18], mat: WOOD | METAL },
          );
      }
    }
    tiledRoof(m, over, vermilion);
    y += h + (last ? 4.1 : 2.45);
    hw -= 0.48;
  }
  // sōrin finial with nine rings
  m.box([0, y + 0.2, 0], [0.65, 0.38, 0.65], undefined, { color: mul(gold, 0.8), mat: G, bevel: 0.05 });
  m.lathe(
    [0, y + 0.55, 0],
    [
      [0.6, 0],
      [0.5, 0.3],
      [0.12, 0.5],
      [0.09, 8.4],
      [0, 8.7],
    ],
    16,
    { color: gold, mat: G },
  );
  for (let k = 0; k < 9; k++) {
    const r = 0.62 - k * 0.032;
    m.lathe(
      [0, y + 1.5 + k * 0.58, 0],
      [
        [r - 0.08, 0],
        [r, 0.05],
        [r, 0.14],
        [r - 0.08, 0.19],
        [r - 0.08, 0],
      ],
      20,
      { color: gold, mat: G },
    );
    for (let a = 0; a < 4; a++)
      m.box([0, y + 1.6 + k * 0.58, 0], [r - 0.04, 0.03 - a * 0.004, 0.03], quat((a * Math.PI) / 4, UP), {
        color: gold,
        mat: G,
        bevel: 0.005,
      });
  }
  m.lathe(
    [0, y + 7.6, 0],
    [
      [0, 0],
      [0.25, 0.14],
      [0.3, 0.35],
      [0.16, 0.6],
      [0, 0.85],
    ],
    16,
    { color: gold, mat: G },
  );
  const hall = pagodaHall(m),
    up = pagodaStoreys(m);
  return parts(m, {
    solids: [...solids, ...hall.solids, ...up.solids],
    floors: [...hall.floors, ...up.floors],
    rooms: [...hall.rooms, ...up.rooms],
    paper: true,
    lights: [...hall.lights, ...up.lights],
  });
}

/** The pagoda's ground storey as a hall: the walls with the doorway, a wooden floor, the heart pillar that runs up the tower, an altar with a
 *  seated Buddha between candles, two paper lanterns; and the steps up the plinth. Draws into m, returns what to walk on and bump into */
function pagodaHall(m: Mesh) {
  const wall = { color: plaster, mat: MAT.PLASTER, bevel: 0.02, uvScale: 0.3, ao: 0.85 },
    T = (CEIL - PLINTH) / 2,
    cy = PLINTH + T,
    side = (OUT - DOOR) / 2;
  const walls = [
    box([0, cy, -(OUT + IN) / 2], [OUT, T, (OUT - IN) / 2]),
    ...[-1, 1].map(s => box([(s * (OUT + IN)) / 2, cy, 0], [(OUT - IN) / 2, T, IN])), // between the back and the front, whose ends cover the corners
    ...[-1, 1].map(s => box([s * (DOOR + side), cy, (OUT + IN) / 2], [side, T, (OUT - IN) / 2])),
    box([0, (DOOR_TOP + CEIL) / 2, (OUT + IN) / 2], [DOOR, (CEIL - DOOR_TOP) / 2, (OUT - IN) / 2]),
  ];
  let ceiling: Box[] = [],
    offerings: Box[] = [];
  const altar = box([0, FLOOR + 0.35, 0], [1.6, 0.35, 1.6]),
    pillar = box([0, (FLOOR + TOP) / 2, 0], [0.34, (TOP - FLOOR) / 2, 0.34]);
  {
    const bare = m.count;
    for (const b of walls) m.box(b.c, b.h, undefined, wall);
    weathered(m, bare, 0, STOREYS[1].y);
    ceiling = hallBeams(m);
    m.box([0, (PLINTH + FLOOR) / 2, 0], [IN, (FLOOR - PLINTH) / 2, IN], undefined, { color: [0.3, 0.21, 0.13], mat: WOOD, uvScale: 0.45 }); // boards
    framed(m, IN, FLOOR, [FLOOR + 0.07, PLINTH + 2.58, CEIL, TOP - 0.12], 5.0, DOOR + 0.1, DOOR_TOP);
    cornice(m, IN, TOP - 0.03, 0.26);
    m.box([0, (PLINTH + FLOOR) / 2, (OUT + IN) / 2], [DOOR, (FLOOR - PLINTH) / 2, (OUT - IN) / 2], undefined, {
      color: darkWood,
      mat: WOOD,
    });
    m.lathe(
      [0, FLOOR, 0],
      [
        [0.36, 0],
        [0.32, 0.12],
        [0.3, TOP - FLOOR],
      ],
      16,
      { color: vermilion, mat: PAINT, uv: [0.8, 0.4] },
    ); // heart pillar
    // the altar: a lacquered dais round the heart pillar, gilt at its edges; the Buddha sits on a lotus facing the door, a halo behind
    m.box(altar.c, altar.h, undefined, { color: [0.05, 0.03, 0.025], mat: WOOD, bevel: 0.02 });
    m.box([0, FLOOR + 0.66, 0], [1.64, 0.045, 1.64], undefined, { color: [0.13, 0.025, 0.015], mat: WOOD, bevel: 0.015 }); // a red lacquer top
    for (const y of [FLOOR + 0.045, FLOOR + 0.615, FLOOR + 0.7])
      for (const b of allSides(box([0, y, 1.645], [1.655, 0.012, 0.012])))
        m.box(b.c, b.h, undefined, { color: gold, mat: WOOD | METAL, bevel: 0.004 });
    const top = FLOOR + 0.705;
    buddha(m, [0, top, 0.86], 0, 1.18);
    offerings = hallFurniture(m, FLOOR, 2.25, top, CEIL - 0.26);
    for (const x of [-2.6, 2.6]) chochin(m, x, 2.4, CEIL - 0.2, CEIL - 1.25, 0.2);
    for (const [z, top] of [
      [7.4, 1.31],
      [7.8, 1.12],
    ])
      slabs(m, new RNG(71 + z), [0, top, z], [1.6, (top - 0.9) / 2, 0.21], quat(0, UP), [1.0, 1.9]); // steps up the plinth
  }
  // the plinth stands 0.58 m above the terrace: steps up its front, a ramp to walk; the hall's floor is a step above the plinth
  return {
    solids: [
      ...walls,
      ...ceiling,
      altar,
      ...offerings,
      pillar,
      box([0, 1.1, 0], [7.2, 0.4, 7.2]),
      ...allSides(box([0, PLINTH + 0.55, 6.54], [6.7, 0.4, 0.08])).slice(1),
    ],
    floors: [
      ...[
        box([0, 0.46, 0], [10.9, 0.46, 10.9]),
        box([0, -0.4975, 12.15], [2.6, 0.5, 1.25], 0.75),
        box([0, 1.1, 0], [7.2, 0.4, 7.2]),
        box([0, 1.21 - 0.3, 7.6], [1.6, 0.3, 0.4], 0.725),
      ].map(stone),
      box([0, (PLINTH + FLOOR) / 2, 0], [IN, (FLOOR - PLINTH) / 2, IN]),
      box([0, (PLINTH + FLOOR) / 2, (OUT + IN) / 2], [DOOR, (FLOOR - PLINTH) / 2, (OUT - IN) / 2]),
    ],
    rooms: [box([0, (FLOOR + floorOf(1) - 0.02) / 2, 0], [IN, (floorOf(1) - 0.02 - FLOOR) / 2, IN])],
    lights: [
      ...[-2.6, 2.6].flatMap(x => [x, CEIL - 1.0, 2.4, 8.9, 1.0 * 5.5, 0.7 * 5.5, 0.38 * 5.5]),
      ...[-1.55, 1.55].flatMap(x => [x, FLOOR + 1.35, 1.9, 5, 1.0 * 2.5, 0.6 * 2.5, 0.25 * 2.5]),
    ],
  };
}

// ---- the storeys above the hall: rooms reached by stairs, each with a door out onto its balcony

/** Each storey of the pagoda: the height it stands at, the half width of its outer wall line, and its walls' height */
const STOREYS = (() => {
  const s: { y: number; hw: number; h: number }[] = [];
  let y = PLINTH,
    hw = 5.0;
  for (let f = 0; f < 5; f++) {
    const h = f === 0 ? 4.3 : 3.0;
    s.push({ y, hw, h });
    y += h + (f === 4 ? 4.1 : 2.45);
    hw -= 0.48;
  }
  return s;
})();
/** Walls of the upper storeys: thickness; their doorway out to the balcony: half width and height */
const WALL = 0.22,
  DOOR_W = 0.75,
  DOOR_H = 2.1;
/** The height of a storey's floor, and the half width inside its walls */
const floorOf = (f: number) => (f === 0 ? FLOOR : STOREYS[f].y + 0.11),
  innerOf = (f: number) => (f === 0 ? IN : STOREYS[f].hw - 0.12 - WALL);
/** The top of the hall, open to the underside of the first storey's floor */
const TOP = floorOf(1) - 0.2;
/** The stair from storey g up to the next: one straight flight along a side wall (side -1 the left, 1 the right, turn about), rising
 *  towards the back from zS to zE, from floor A to floor B: from x0 to x1, inside the walls of the storey above so that it arrives on its
 *  floor. As steep as a ladder-like temple stair where the room is short; zH: where the floor above must be open, for the head */
function stairOf(g: number) {
  const side = g % 2 ? 1 : -1,
    up = innerOf(g + 1),
    A = floorOf(g),
    B = floorOf(g + 1),
    W = 1.35,
    zE = -(up - 0.9),
    slope = Math.max(1.0, (B - A) / (innerOf(g) - 0.9 - zE)),
    run = (B - A) / slope,
    zS = zE + run,
    xs = [side * (up - 0.05), side * (up - 0.05 - W)];
  return {
    side,
    A,
    B,
    W,
    slope,
    run,
    zS,
    zE,
    zH: g === 0 ? zS - Math.max(0.3, (B - A - 2) / slope - 2.4) : zS - (B - 0.2 - 3.2 - A) / slope,
    x0: Math.min(...xs),
    x1: Math.max(...xs),
  };
}
type Stair = ReturnType<typeof stairOf>;
/** For the tests: the height of each storey's floor, the half width inside its walls, its outer wall line, and the stairs between them */
export const PAGODA_STOREYS = { floorOf, innerOf, stairOf, outer: (f: number) => STOREYS[f].hw };
/** A rectangle x0..x1, z0..z1 as a slab whose top is at y */
const slabOf = (x0: number, x1: number, z0: number, z1: number, y: number, t = 0.12) =>
  box([(x0 + x1) / 2, y - t / 2, (z0 + z1) / 2], [(x1 - x0) / 2, t / 2, (z1 - z0) / 2]);
/** A square floor -E..E with a rectangular hole (a stairwell) cut out of it: up to four slabs */
function holed(E: number, y: number, hole: [x0: number, x1: number, z0: number, z1: number] | null, t = 0.12) {
  if (!hole) return [slabOf(-E, E, -E, E, y, t)];
  const [x0, x1, z0, z1] = hole;
  return [slabOf(-E, x0, -E, E, y, t), slabOf(x1, E, -E, E, y, t), slabOf(x0, x1, z1, E, y, t), slabOf(x0, x1, -E, z0, y, t)].filter(
    b => b.h[0] > 0.01 && b.h[2] > 0.01,
  );
}
/** The opening in the floor above a stair (zH on): wherever there would be less than 3.2 m over the treads, room for the head and the camera
 *  behind it; over the hall's tall stair, all but its foot, so that a camera a couple of metres behind the head never meets the floor's edge */
const wellOf = (s: Stair): [number, number, number, number] => [s.x0, s.x1, s.zE, s.zH];
/** Four walls round -hi..hi, WALL thick (its back and front run the full width, so no two faces meet in a plane), from y0 to y1; with a
 *  doorway in the front up to doorTop, or none */
function wallsRound(hi: number, y0: number, y1: number, doorTop: number | null, w = WALL) {
  const H = (y1 - y0) / 2,
    m = (y0 + y1) / 2,
    o = hi + w / 2,
    sideW = (hi + w - DOOR_W) / 2;
  return [
    box([0, m, -o], [hi + w, H, w / 2]),
    box([-o, m, 0], [w / 2, H, hi]),
    box([o, m, 0], [w / 2, H, hi]),
    ...(doorTop === null
      ? [box([0, m, o], [hi + w, H, w / 2])]
      : [
          box([-(DOOR_W + sideW), m, o], [sideW, H, w / 2]),
          box([DOOR_W + sideW, m, o], [sideW, H, w / 2]),
          box([0, (doorTop + y1) / 2, o], [DOOR_W, (y1 - doorTop) / 2, w / 2]),
        ]),
  ];
}
/** A stair: wooden treads between two open stringers. No balustrade round the opening it comes up through: it stood in the air in the
 *  way of the walk up, and the opening is left open as in a farmhouse loft.
 *  To walk on: a ramp for the body and the treads for the feet (collision.ts) */
function stairs(m: Mesh, s: Stair) {
  const wood = { color: mul(darkWood, 1.5), mat: WOOD },
    dark = { color: darkWood, mat: WOOD },
    X: Vec3 = [1, 0, 0],
    rise = s.B - s.A,
    n = Math.round(rise / 0.2),
    r = rise / n,
    g = s.run / n,
    xc = (s.x0 + s.x1) / 2,
    tilt = Math.atan2(rise, s.run),
    L = Math.hypot(s.run, rise),
    floors: Box[] = [{ ...box([xc, (s.A + s.B) / 2 - 0.1, (s.zS + s.zE) / 2], [s.W / 2, 0.1, s.run / 2], s.slope), ramp: true }],
    rng = new RNG(Math.round(s.A * 100)),
    solids: Box[] = [];
  for (let k = 1; k <= n; k++) {
    // each tread spans the nosing line, half a going before it and half after, so a foot on it is never far from the ramp
    const z0 = s.zS - (k - 0.5) * g,
      z1 = Math.max(s.zS - (k + 0.5) * g, s.zE),
      y = s.A + k * r,
      t = box([xc, y - 0.025, (z0 + z1) / 2], [s.W / 2 - 0.07, 0.025, (z0 - z1) / 2]);
    // what is walked on is the box; what is drawn is a board of its own: its own tone, a little skew, thicker or thinner, a few worn
    // pale in the middle
    const worn = rng.f() < 0.2,
      tone = rng.r(0.72, 1.2) * (worn ? 1.18 : 1),
      th = rng.r(0.02, 0.032);
    m.box(
      [xc + rng.r(-0.03, 0.03), y - th, t.c[2] + rng.r(-0.015, 0.015)],
      [t.h[0] - rng.r(0, 0.04), th, t.h[2] - rng.r(0, 0.02)],
      qmul(quat(rng.r(-0.025, 0.025), UP), quat(rng.r(-0.012, 0.012), [0, 0, 1])),
      { ...wood, color: mul(wood.color, tone), bevel: rng.r(0.004, 0.012) },
    );
    floors.push({ ...t, tread: true });
  }
  // open stringers, no handrails: nothing to catch on, getting on or off
  for (const x of [s.x0, s.x1]) {
    const e = x === s.x0 ? 1 : -1;
    m.box([x + e * 0.045, (s.A + s.B) / 2 - 0.1, (s.zS + s.zE) / 2], [0.04, 0.14, L / 2], quat(tilt, X), dark);
  }
  return { floors, solids };
}
/** The timbers that show in the plaster of a room, hi half its width: posts in the corners and beside the windows, rails at the given heights;
 *  in the front they leave the doorway open, `gap` to each side and up to doorTop. hw: the storey's
 *  outer wall line, on which their places depend */
function framed(m: Mesh, hi: number, floor: number, rails: number[], hw: number, gap: number, doorTop: number) {
  const wood = { color: mul(darkWood, 1.7), mat: WOOD, bevel: 0.008 },
    top = rails[rails.length - 1],
    mid = (floor + top) / 2,
    beside = hw * (0.667 - 1 / 4.4) - 0.13;
  for (let s = 0; s < 4; s++) {
    const q = quat((s * Math.PI) / 2, UP),
      odd = s % 2, // where two sides meet, one stops short of the other
      put = (c: Vec3, h: Vec3) => m.box(qrot(q, c), h, q, wood);
    for (const d of [-1, 1]) {
      if (!odd) put([d * (hi - 0.05), mid, hi - 0.05], [0.05, (top - floor) / 2, 0.05]);
      if (s || beside > gap + 0.2) put([d * beside, mid, hi - 0.018], [0.055, (top - floor) / 2, 0.02]);
    }
    for (const y of rails) {
      const w = hi - 0.1;
      if (s === 0 && y < doorTop + 0.1) for (const d of [-1, 1]) put([(d * (w + gap)) / 2, y, hi - 0.024], [(w - gap) / 2, 0.055, 0.026]);
      else put([0, y, hi - 0.024], [w, 0.055, 0.026]);
    }
    if (s) continue;
    for (const d of [-1, 1]) put([d * gap, (floor + doorTop) / 2, hi - 0.03], [0.07, (doorTop - floor) / 2, 0.034]);
    put([0, doorTop + 0.07, hi - 0.03], [gap + 0.07, 0.07, 0.036]);
  }
}
/** A board all round a room under the floor above, which stops short of the walls: `deep` from the wall inwards */
function cornice(m: Mesh, hi: number, y: number, deep: number) {
  allSides(box([0, y, hi - deep / 2], [hi, 0.05, deep / 2])).forEach((b, i) =>
    // two run through, two lie between them
    m.box(b.c, i % 2 ? [b.h[0], b.h[1], b.h[2] - deep] : b.h, undefined, { color: mul(darkWood, 1.7), mat: WOOD, bevel: 0.01 }),
  );
}
/** The hall has no ceiling: it is open up to the first storey's floor, crossed by tie beams at the height of its walls' top, the lanterns
 *  hanging from the outer two */
function hallBeams(m: Mesh): Box[] {
  for (const x of [-2.6, -1.3, 1.3, 2.6]) m.box([x, CEIL - 0.16, 0], [0.08, 0.1, IN], undefined, { color: vermilion, mat: PAINT });
  return [];
}
/** A hanging scroll on the side wall, its foot at y: paper in a silk mount between two rods, on it one circle in a single stroke of the brush */
function scroll(m: Mesh, X: (u: number) => number, a: number, y: number, z: number) {
  const W = 0.3,
    H = 1.0,
    silk = rgba([0.1, 0.13, 0.14]),
    paper = rgba([0.8, 0.74, 0.6]),
    brush = rgba([0.018, 0.017, 0.02]),
    n: Vec3 = [-a, 0, 0],
    sheet = (w: number, y0: number, y1: number, u: number, col: number) => {
      const N = 12,
        id = (j: number, d: number) =>
          m.add(
            [X(u + 0.012 * Math.sin((j / N) * 7 + 1)), lerp(y0, y1, j / N), z + d * w],
            n,
            [d * w, lerp(y0, y1, j / N)],
            col,
            MAT.CLOTH,
          );
      for (let j = 0; j < N; j++) {
        const q = [id(j, -1), id(j, 1), id(j + 1, 1), id(j + 1, -1)] as const;
        if (a > 0) m.quad(...q);
        else m.quad(q[3], q[2], q[1], q[0]);
      }
    };
  sheet(W, y, y + H, 0.03, silk);
  sheet(W - 0.055, y + 0.17, y + H - 0.2, 0.034, paper);
  // the stroke: full where the brush came down, thinning and splitting into hairs as it ran dry, not quite closed
  const cy = y + 0.5,
    ring: number[][] = [];
  for (const hair of [-1, -0.5, 0, 0.5, 1]) {
    const row: number[] = [];
    for (let i = 0; i <= 60; i++) {
      const t = i / 60,
        w = 0.03 * (0.35 + 0.65 * Math.exp(-t * 1.7)) * sstep(0, 0.03, t),
        dry = sstep(0.6 + 0.35 * (0.5 + 0.5 * vnoise(hair * 7, 3, 1)), 1.02, t),
        g = -0.5 + t * 5.95 + 3.4;
      for (const e of [-1, 1]) {
        const r = 0.148 * (1 + 0.05 * Math.sin(g * 2 + 1)) + w * (hair * 0.8 + e * 0.24 * (1 - dry));
        row.push(m.add([X(0.052), cy - Math.cos(g) * r * 1.02, z + a * Math.sin(g) * r], n, [0, 0], brush, WOOD | SKIN));
      }
    }
    ring.push(row);
  }
  for (const row of ring)
    for (let i = 0; i + 3 < row.length; i += 2) {
      m.quad(row[i], row[i + 1], row[i + 3], row[i + 2]);
      m.quad(row[i], row[i + 2], row[i + 3], row[i + 1]);
    }
  m.box([X(0.05), cy - 0.21, z + a * 0.13], [0.003, 0.014, 0.013], undefined, {
    color: [0.45, 0.03, 0.02],
    mat: WOOD | SKIN,
    bevel: 0.002,
  }); // the seal
  for (const [h, w] of [
    [0, W + 0.035],
    [H, W + 0.01],
  ])
    m.tube(
      [
        [X(0.035), y + h, z - w],
        [X(0.035), y + h, z + w],
      ],
      [0.017, 0.017],
      12,
      { color: [0.05, 0.03, 0.025], mat: WOOD },
    );
  m.tube(
    [
      [X(0.03), y + H, z - 0.2],
      [X(0.015), y + H + 0.12, z],
      [X(0.03), y + H, z + 0.2],
    ],
    [0.004, 0.004, 0.004],
    5,
    { color: [0.3, 0.2, 0.1], mat: MAT.STRAW },
  );
}
/** The outside of a storey's walls, drawn since vertex `from`: centuries of rain and smoke have turned the lime ochre and grey-brown, darkest under the
 *  eaves. Inside they stay light */
function weathered(m: Mesh, from: number, y: number, top: number) {
  for (let k = from; k < m.count; k++) {
    const [px, py, pz, nx, , nz] = m.f.slice(k * 8, k * 8 + 6);
    if (px * nx + pz * nz < 0.5) continue; // faces the room, up or down
    const c = m.u[k * 2],
      t = sat((py - y) / (top - y)),
      n = vnoise(px * 0.9 + 7, py * 0.7, pz * 0.9),
      dark = 0.74 + 0.16 * n - 0.2 * t ** 3 - 0.08 * (1 - t) ** 3,
      by = [dark, dark * 0.86, dark * 0.66];
    m.u[k * 2] = ((c & 0xff000000) | by.reduce((v, f, i) => v | (Math.round(((c >>> (8 * i)) & 255) * f) << (8 * i)), 0)) >>> 0;
  }
}
/** The four storeys above the hall, and the hall's stair up to the first: walls with a door onto the balcony, floors open over the stair
 *  from below, the heart pillar running up through them, a lantern in each; walkable balconies behind railings that a jump clears, and roofs
 *  to land on. Draws into m */
function pagodaStoreys(m: Mesh) {
  const wall = { color: plaster, mat: MAT.PLASTER, bevel: 0.02, uvScale: 0.3, ao: 0.85 },
    boards = { color: [0.3, 0.21, 0.13] as Vec3, mat: WOOD, uvScale: 0.45 },
    solids: Box[] = [],
    floors: Box[] = [],
    rooms: Box[] = [],
    lights: number[] = [];
  // above the hall's ceiling, up to the first storey's floor: the stair goes up through it
  const first = m.count;
  for (const b of wallsRound(IN, CEIL, STOREYS[1].y - 0.07, null, OUT - IN)) {
    m.box(b.c, b.h, undefined, wall);
    solids.push(b);
  }
  weathered(m, first, 0, STOREYS[1].y);
  for (let f = 0; f < 5; f++) {
    if (f < 4) {
      const st = stairs(m, stairOf(f));
      floors.push(...st.floors);
      solids.push(...st.solids);
    }
    if (f === 0) continue;
    const { y, hw } = STOREYS[f],
      FL = floorOf(f),
      hi = innerOf(f),
      top = f < 4 ? STOREYS[f + 1].y - 0.07 : y + 3.0,
      below = stairOf(f - 1),
      // the floor reaches just inside the outer wall line (the balcony boards begin there), open over the stair coming up from below
      slab = holed(hw - 0.13, FL, wellOf(below), 0.2);
    for (const b of slab) m.box(b.c, b.h, undefined, boards);
    floors.push(...slab); // not walls as well: a floor too high to step onto is in the way already (collision.ts), and a wall would stop the step up off the stair
    const bare = m.count;
    for (const b of wallsRound(hi, y, top, FL + DOOR_H)) {
      m.box(b.c, b.h, undefined, wall);
      solids.push(b);
    }
    weathered(m, bare, y, top);
    if (f === 4) {
      const ceil = slabOf(-hi, hi, -hi, hi, top + 0.12);
      m.box(ceil.c, ceil.h, undefined, { color: mul(darkWood, 1.3), mat: WOOD });
      solids.push(ceil);
    }
    framed(m, hi, FL, [FL + 0.07, y + 1.95, y + 3.55, top - 0.1], hw, DOOR_W + 0.08, FL + DOOR_H);
    if (f < 4) cornice(m, hi, floorOf(f + 1) - 0.23, 0.36);
    // the heart pillar, through every storey
    m.lathe(
      [0, FL, 0],
      [
        [0.3, 0],
        [0.28, top - FL],
      ],
      16,
      { color: vermilion, mat: PAINT, uv: [0.8, 0.4] },
    );
    solids.push(box([0, (FL + top) / 2, 0], [0.28, (top - FL) / 2, 0.28]));
    // what the room is for, beside the stair coming up; a paper lantern over it
    const a = below.side,
      lz = (below.zH + hi) / 2 + 0.1;
    const set = furnish(m, f, a, hi, FL, (below.zH + 0.3 + hi - 0.1) / 2),
      hung = f % 2 ? lz : lz - 1.0; // clear of the scroll and of the bell
    solids.push(...set.solids);
    chochin(m, a * (hi - 1.0), hung, y + 3.0, FL + 2.1, 0.16);
    lights.push(a * (hi - 1.0), FL + 2.25, hung, 7.5, 1.0 * 3, 0.7 * 3, 0.38 * 3, ...set.lights);
    if (f === 2) scroll(m, u => a * (hi - u), a, FL + 0.68, below.zH - 0.75);
    // indoors all the way up to the next floor: on the stair, too, there is no rain or wind
    const roomTop = f < 4 ? floorOf(f + 1) - 0.02 : top;
    rooms.push(box([0, (FL + roomTop) / 2, 0], [hi, (roomTop - FL) / 2, hi]));
    // the balcony: boards from the wall out to the railing; the railing stops a walk but not a jump
    const bw = hw + 0.95;
    // (from under the wall, so there is no gap between the boards and the floor inside)
    floors.push(...allSides(box([0, FL - 0.09, (hw - 0.3 + bw + 0.05) / 2], [bw + 0.05, 0.09, (bw + 0.05 - (hw - 0.3)) / 2])));
    solids.push(...allSides(box([0, FL + 0.21, bw - 0.06], [bw + 0.18, 0.21, 0.07])));
  }
  // the roofs: walls for the camera round the outside of the storey, and their tiles to land on, in two straight pieces a side
  for (let f = 0; f < 5; f++) {
    const { y, hw, h } = STOREYS[f],
      last = f === 4,
      eave = hw + 3.7 - f * 0.12,
      inner = last ? 0.35 : hw - 0.75,
      rise = last ? 3.5 : 1.85,
      Y = y + h + 0.72,
      out = hw - 0.12,
      r = (v: number) => lerp(eave, inner, v),
      ht = (v: number) => Y + rise * (0.45 * v + 0.55 * v * v),
      vIn = last ? 0.9 : (eave - out - 0.02) / (eave - inner);
    solids.push(...allSides(box([0, y + h + 1.0, (out + eave - 0.4) / 2], [eave - 0.4, 0.6, (eave - 0.4 - out) / 2])));
    for (const [v0, v1] of [
      [0, vIn / 2],
      [vIn / 2, vIn],
    ]) {
      const r0 = r(v0),
        r1 = r(v1),
        h0 = ht(v0),
        h1 = ht(v1);
      floors.push(...turnedSides(stone(box([0, (h0 + h1) / 2 - 0.1, (r0 + r1) / 2], [r1, 0.1, (r0 - r1) / 2], (h1 - h0) / (r0 - r1)))));
    }
  }
  return { solids, floors, rooms, lights };
}

/** A shide: a strip of white paper cut from alternate sides and folded over, so that each panel hangs in front of the last and a step to the side.
 *  Hung from a sacred rope at top, facing +z; s: its length, m. No two are folded alike, and the older ones have yellowed */
export function shide(m: Mesh, top: Vec3, s: number) {
  const r = new RNG(Math.round(Math.abs(top[0] * 977 + top[1] * 131 + top[2] * 37) * 10) + 1),
    N = 4,
    w = 0.17 * s,
    h = 0.29 * s,
    step = 0.095 * s,
    age = r.r(0, 1),
    way = r.f() < 0.5 ? 1 : -1,
    R = 4;
  let [x, y, z] = top;
  // the twist of paper it hangs from the rope by
  m.box([x, y - 0.03 * s, z], [0.018 * s, 0.05 * s, 0.006 * s], undefined, {
    color: [0.5, 0.47, 0.38],
    mat: MAT.PLASTER | PAPER,
    bevel: 0.002 * s,
  });
  y -= 0.06 * s;
  for (let k = 0; k < N; k++) {
    const lean = r.r(-0.09, 0.09) + 0.05 * way,
      curl = r.r(-0.05, 0.05) * s,
      out = (0.022 + 0.012 * k) * s,
      tilt = r.r(-0.3, 0.3),
      tone = r.r(0.88, 1.02) * lerp(1, 0.86, age),
      [x0, y0, z0] = [x, y, z],
      // each panel stands off a little at its fold and hangs back; its free edge curls
      at = (u: number, t: number): Vec3 => [
        x0 + (u - 0.5) * w * Math.cos(tilt) + lean * h * t * 0.5,
        y0 - h * t + lean * (u - 0.5) * w,
        z0 + out * Math.sin(Math.PI * Math.min(1, t * 1.15)) + (u - 0.5) * w * Math.sin(tilt) + curl * (2 * u - 1) ** 2 * t,
      ];
    for (const side of [1, -1]) {
      const base = m.count;
      for (let j = 0; j <= R; j++)
        for (let i = 0; i <= 2; i++) {
          const [u, t] = [i / 2, j / R],
            n = mul(norm(cross(sub(at(u + 0.2, t), at(u - 0.2, t)), sub(at(u, t - 0.1), at(u, t + 0.1)))), side),
            // the crease where it is folded over is darker, and dirt has run to the lower edge
            shade = tone * (1 - 0.28 * Math.exp(-t * 9) - 0.12 * age * t),
            p = at(u, t);
          m.add(
            [p[0], p[1], p[2] + side * 0.0012],
            n,
            [u, top[1] - p[1]],
            rgba([0.68 * shade, 0.655 * shade, 0.56 * shade * lerp(1, 0.86, age)], 1 - 0.4 * Math.exp(-t * 8)),
            MAT.CLOTH | FLUTTER,
          );
        }
      for (let j = 0; j < R; j++)
        for (let i = 0; i < 2; i++) {
          const k = base + j * 3 + i;
          if (side > 0) m.quad(k, k + 3, k + 4, k + 1);
          else m.quad(k, k + 1, k + 4, k + 3);
        }
    }
    const end = at(0.5, 1);
    x = end[0] + step * way * (k % 2 ? -1 : 1);
    y = end[1] + 0.055 * s;
    z += 0.012 * s;
  }
}

/** A cloth panel hung from its top edge, x0 to x1 at height y, h deep, facing +z: both sides, in rows so that it can bend in the wind */
export function curtain(m: Mesh, x0: number, x1: number, y: number, z: number, h: number, color: Vec3) {
  const c = rgba(color),
    w = x1 - x0,
    cols = Math.max(2, Math.ceil(Math.abs(w) / 0.035)),
    rows = 9,
    seed = x0 * 3.7 + y + z * 1.3,
    // soft folds that start at the top and open downwards
    at = (i: number, j: number): Vec3 => {
      const u = i / cols,
        v = j / rows,
        k = u * Math.abs(w);
      return [
        x0 + w * u + 0.012 * v * Math.sin(k * 9 + seed),
        y - h * v - 0.008 * v * Math.sin(k * 14 + seed * 2),
        z + (0.004 + 0.02 * v) * (Math.sin(k * 27 + seed + v) + 0.6 * Math.sin(k * 43 + seed * 3 - v * 2)),
      ];
    };
  for (const side of [1, -1]) {
    const base = m.count;
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const p = at(i, j),
          n = mul(norm(cross(sub(at(i + 0.5, j), at(i - 0.5, j)), sub(at(i, j - 0.5), at(i, j + 0.5)))), side * Math.sign(w));
        m.add(add(p, mul(n, 0.002)), n, [(i / cols) * Math.abs(w) * 2, (h * j) / rows], c, MAT.CLOTH | FLUTTER);
      }
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const k = base + j * (cols + 1) + i;
        if (side > 0) m.quad(k, k + cols + 1, k + cols + 2, k + 1);
        else m.quad(k, k + 1, k + cols + 2, k + cols + 1);
      }
  }
}

/** Hexagonal stone lantern with a glowing paper window */
export function makeLantern() {
  const m = new Mesh(),
    color: Vec3 = [0.95, 0.94, 0.9],
    phase = Math.PI / 6,
    stone = { color, mat: CARVED },
    facets = { ...stone, smooth: false, phase };
  m.lathe(
    [0, -0.4, 0],
    [
      [0.46, 0],
      [0.46, 0.52],
      [0.4, 0.6],
      [0, 0.6],
    ],
    6,
    facets,
  );
  m.lathe(
    [0, 0.18, 0],
    [
      [0.24, 0],
      [0.17, 0.1],
      [0.155, 0.42],
      [0.19, 0.46],
      [0.19, 0.52],
      [0.155, 0.56],
      [0.17, 0.88],
      [0.24, 0.96],
    ],
    18,
    stone,
  );
  m.lathe(
    [0, 1.12, 0],
    [
      [0.16, 0],
      [0.42, 0.14],
      [0.42, 0.24],
      [0.3, 0.26],
      [0, 0.26],
    ],
    6,
    facets,
  );
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3 + phase;
    m.box([Math.cos(a) * 0.25, 1.57, Math.sin(a) * 0.25], [0.045, 0.21, 0.045], quat(-a, UP), { ...stone, bevel: 0.01 });
  }
  // oiled paper round a small flame: brightest a little above it, amber towards the top and the bottom, behind a wooden lattice
  const ROWS = 9;
  for (let r = 0; r < ROWS; r++) {
    const first = m.count;
    m.lathe(
      [0, 1.38 + (0.38 * r) / ROWS, 0],
      [
        [0.19, 0],
        [0.19, 0.38 / ROWS],
      ],
      6,
      { color: [1, 1, 1], mat: WOOD | EMISSIVE, smooth: false, phase },
    );
    for (let k = first; k < m.count; k++) {
      const t = (m.f[k * 8 + 1] - 1.38) / 0.38,
        glow = Math.exp(-(((t - 0.36) / 0.34) ** 2));
      m.u[k * 2] = rgba([0.34 + 0.5 * glow, 0.1 + 0.27 * glow, 0.018 + 0.082 * glow]);
    }
  }
  const bar = { color: [0.16, 0.1, 0.06] as Vec3, mat: WOOD, bevel: 0.002 };
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3 + phase + Math.PI / 6,
      far = 0.19 * Math.cos(Math.PI / 6) + 0.006,
      at = (x: number, y: number): Vec3 => [Math.cos(a) * far - Math.sin(a) * x, y, Math.sin(a) * far + Math.cos(a) * x],
      q = quat(-a, UP);
    for (const x of [-0.045, 0, 0.045]) m.box(at(x, 1.57), [0.0035, 0.19, 0.004], q, bar);
    for (const y of [1.395, 1.48, 1.57, 1.66, 1.745]) m.box(at(0, y), [0.0035, 0.004, 0.09], q, bar);
  }
  m.lathe(
    [0, 1.76, 0],
    [
      [0, 0],
      [0.5, 0.02],
      [0.56, 0.12],
      [0.38, 0.2],
      [0.2, 0.34],
      [0.12, 0.42],
    ],
    6,
    facets,
  );
  m.lathe(
    [0, 2.16, 0],
    [
      [0.08, 0],
      [0.14, 0.04],
      [0.13, 0.14],
      [0, 0.3],
    ],
    12,
    stone,
  );
  return m;
}
/** One stone step of the stairs where the path is steep */
export function makeStep() {
  // not one slab but a few stones of their own lengths, set side by side, none quite level, square or in line with the next
  const m = new Mesh(),
    r = new RNG(17);
  let x = -2.0;
  while (x < 1.95) {
    const w = Math.min(r.r(0.7, 1.5), 2.0 - x),
      y = r.r(-0.03, 0.015),
      d = 0.34 + r.r(-0.04, 0.03),
      q = qmul(quat(r.r(-0.04, 0.04), UP), quat(r.r(-0.015, 0.015), [0, 0, 1]));
    wornStone(
      m,
      [x + w / 2, -0.24 + y, r.r(-0.03, 0.03)],
      [w / 2 - 0.012, 0.26, d],
      q,
      mul([0.95, 0.95, 0.92], r.r(0.82, 1.08)),
      r.r(0.03, 0.05),
    );
    x += w;
  }
  return m;
}
/** Wooden pier reaching towards the torii in the lake */
/** The pier, from its landward end (the origin) out over the water towards -z; its deck is walkable */
export function makePier(): Parts {
  const m = new Mesh(),
    r = new RNG(5),
    c: Vec3 = [0.36, 0.27, 0.19];
  for (let k = 0; k < 52; k++) {
    const x = r.r(-0.03, 0.03),
      y = 0.62 + r.r(-0.008, 0.008),
      w = 1.15 + r.r(-0.05, 0.05),
      q: Quat = quat(r.r(-0.012, 0.012), UP);
    m.box([x, y, -k * 0.272], [w, 0.03, 0.126], q, { color: mul(c, r.r(0.7, 1.15)), mat: WOOD, bevel: 0.008 });
  }
  for (const s of [-1, 1]) {
    m.box([s * 0.9, 0.52, -6.9], [0.08, 0.08, 7.1], undefined, { color: mul(c, 0.7), mat: WOOD });
    for (let k = 0; k < 6; k++) {
      const z = -k * 2.75 - 0.2;
      m.lathe(
        [s * 1.08, -3, z],
        [
          [0.13, 0],
          [0.12, 4.25],
          [0.09, 4.3],
          [0, 4.3],
        ],
        12,
        { color: mul(c, 0.72), mat: WOOD, uv: [0.5, 0.4] },
      );
      if (k < 5) {
        const p: Vec3[] = [];
        for (let j = 0; j <= 10; j++) {
          const t = j / 10;
          p.push([s * 1.08, 1.12 - 0.2 * (1 - Math.pow(2 * t - 1, 2)), z - t * 2.75]);
        }
        m.tube(p, new Array(11).fill(0.022), 6, { color: [1, 0.9, 0.75], mat: MAT.STRAW, uv: [0.1, 1] });
      }
    }
  }
  return parts(m, { floors: [box([0, 0.325, -6.9], [1.15, 0.325, 7.1])] });
}
