// Buildings, from boxes, lathes and tubes: torii gates, the pagoda, stone lanterns, path steps and the pier
import {
  RNG,
  UP,
  add,
  cross,
  dot,
  fromTo,
  len,
  lerp,
  mul,
  norm,
  qrot,
  quat,
  sub,
  type Nums,
  type Quat,
  type Vec2,
  type Vec3,
} from '../math.js';
import { EMISSIVE, LATTICE, MAT, METAL, MOSSY, Mesh, SKIN, TRIPLANAR, rgba } from './mesh.js';
import { allSides, box, parts, stone, type Box, type Parts } from './parts.js';

const vermilion: Vec3 = [0.62, 0.085, 0.028],
  darkWood: Vec3 = [0.085, 0.052, 0.034],
  plaster: Vec3 = [0.78, 0.74, 0.65],
  ink: Vec3 = [0.045, 0.045, 0.05];
const WOOD = MAT.WOOD,
  STONE = MAT.MASONRY | TRIPLANAR,
  STONEM = STONE | MOSSY,
  TILE = MAT.TILE,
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
      [0, 0],
      [r * 0.72, h * 0.03],
      [r, h * 0.28],
      [r, h * 0.72],
      [r * 0.72, h * 0.97],
      [0, h],
    ],
    16,
    { color: [1.0, 0.84, 0.6], mat: WOOD | EMISSIVE },
  );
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
    wood = { mat: WOOD };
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
      { color: vermilion, mat: WOOD, q: lean, uv: [1, 0.4] },
    );
    m.lathe(
      [sx * W, -3.4, 0],
      [
        [0.69, 0],
        [0.69, 4.5],
        [0.6, 4.6],
      ],
      28,
      { color: ink, mat: WOOD, q: lean, uv: [1, 0.4] },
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
      { color: ink, mat: WOOD },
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
          { color: vermilion, mat: WOOD, q: quat(-sz * 0.03, [1, 0, 0]), uv: [1, 0.4] },
        );
        m.lathe(
          [sx * W, -3.4, sz * 2.5],
          [
            [0.45, 0],
            [0.45, 4.4],
            [0.38, 4.45],
          ],
          20,
          { color: ink, mat: WOOD, uv: [1, 0.4] },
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
  curvedBeam(m, H + 0.02, W + 2.0, 0.34, 0.46, 0.55, vermilion, WOOD, 0.2);
  curvedBeam(m, H + 0.56, W + 2.45, 0.21, 0.66, 0.66, ink, WOOD, 0.25);
  // sacred rope with paper streamers
  const pts: Vec3[] = [],
    rad: number[] = [];
  for (let k = 0; k <= 36; k++) {
    const x = k / 18 - 1;
    pts.push([x * (W - 0.45), H - 2.75 - 0.85 * (1 - x * x), 0.22]);
    rad.push(0.07 + 0.11 * (1 - x * x));
  }
  m.tube(pts, rad, 10, { color: [1, 0.95, 0.8], mat: MAT.STRAW, uv: [0.2, 0.5] });
  for (const x of [-0.62, -0.22, 0.22, 0.62]) {
    let y = H - 2.95 - 0.85 * (1 - x * x);
    for (let z = 0; z < 4; z++) {
      m.box([x * (W - 0.45) + (z % 2 === 0 ? 0.07 : -0.07), y - 0.14, 0.24 + (z % 2) * 0.008], [0.11, 0.16, 0.006], undefined, {
        color: [0.8, 0.78, 0.72],
        mat: MAT.CLOTH | SKIN,
        bevel: 0.002,
      });
      y -= 0.25;
    }
  }
  return m;
}

/** A hipped roof with upturned corners, tiles on top and rafters under the eaves */
export function roof(m: Mesh, y: number, eave: number, top: number, rise: number, lift: number) {
  const NU = 28,
    NV = 10;
  const P = (s: number, u: number, v: number, dy: number): Vec3 => {
    const w = lerp(eave, top, v) + 0.5 * lift * Math.pow(Math.abs(u), 5) * (1 - v) * (1 - v),
      yy = y + rise * (0.45 * v + 0.55 * v * v) + lift * Math.pow(Math.abs(u), 3.2) * Math.pow(1 - v, 2) + dy;
    const a = (s * Math.PI) / 2,
      px = u * w,
      pz = w;
    return [px * Math.cos(a) + pz * Math.sin(a), yy, -px * Math.sin(a) + pz * Math.cos(a)];
  };
  for (let s = 0; s < 4; s++) {
    for (const [dy, under] of [
      [0, false],
      [-0.26, true],
    ] as const) {
      const base = m.count;
      for (let j = 0; j <= NV; j++)
        for (let k = 0; k <= NU; k++) {
          const u = (k / NU) * 2 - 1,
            v = (j / NV) * (under ? 0.75 : 1),
            e = 0.01,
            p = P(s, u, v, dy);
          const du = sub(P(s, Math.min(u + e, 1), v, dy), P(s, Math.max(u - e, -1), v, dy)),
            dv = sub(P(s, u, v + e, dy), P(s, u, v - e, dy));
          let n = norm(cross(du, dv));
          if (n[1] < 0 !== under) n = mul(n, -1);
          const w = lerp(eave, top, v);
          m.add(
            p,
            n,
            under ? [u * w * 0.5, v * 2] : [(u * w) / 2.2, (-v * (eave - top)) / 1.75],
            rgba(under ? [0.3, 0.065, 0.03] : [1, 1, 1], under ? lerp(0.75, 0.25, v) : 1),
            under ? WOOD : TILE,
          );
        }
      const w = NU + 1;
      for (let j = 0; j < NV; j++)
        for (let k = 0; k < NU; k++) {
          const a = base + j * w + k;
          if (under) m.quad(a, a + w, a + w + 1, a + 1);
          else m.quad(a, a + 1, a + w + 1, a + w);
        }
    }
    // eave fascia, rafters and hip ridge
    for (let k = 0; k < NU; k++) {
      const u0 = (k / NU) * 2 - 1,
        u1 = ((k + 1) / NU) * 2 - 1;
      m.face([P(s, u0, 0, -0.26), P(s, u1, 0, -0.26), P(s, u1, 0, 0.04), P(s, u0, 0, 0.04)], [0.13, 0.12, 0.12], WOOD);
    }
    const nr = Math.floor(Math.fround(eave * 5));
    for (let k = 0; k < nr; k++) {
      const u = ((k + 0.5) / nr) * 1.9 - 0.95,
        a = P(s, u, 0.02, -0.33),
        b = P(s, u, 0.62, -0.33),
        d = sub(b, a),
        q = fromTo(Z, norm(d));
      m.box(mul(add(a, b), 0.5), [0.045, 0.06, len(d) / 2], q, { color: mul(vermilion, 0.8), mat: WOOD, bevel: 0.008, ao: 0.6 });
      m.box(a, [0.052, 0.066, 0.02], q, { color: [0.8, 0.66, 0.34], mat: WOOD, bevel: 0.005 });
    }
    const pts: Vec3[] = [],
      r: number[] = [];
    for (let k = 0; k <= 12; k++) {
      pts.push(P(s, 1, k / 12, 0.1));
      r.push(0.15);
    }
    m.tube(pts, r, 8, { color: [0.8, 0.8, 0.85], mat: TILE });
    m.lathe(
      add(pts[0], [0, -0.1, 0]),
      (
        [
          [0, 0.42],
          [0.16, 0.3],
          [0.2, 0.1],
          [0.14, -0.05],
        ] as Vec2[]
      ).reverse(),
      10,
      { color: [0.7, 0.7, 0.75], mat: TILE },
    );
    // wind bell
    m.lathe(
      add(P(s, 1, 0, -0.4), [0, -0.4, 0]),
      [
        [0.13, 0],
        [0.11, 0.2],
        [0.03, 0.3],
        [0.01, 0.45],
      ],
      10,
      { color: [0.42, 0.33, 0.14], mat: WOOD | METAL },
    );
  }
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
  m.box([0, 0.78, 0], [10.9, 0.14, 10.9], undefined, { color: [1.0, 0.98, 0.94], mat: STONE, bevel: 0.05 });
  m.box([0, 1.1, 0], [7.2, 0.4, 7.2], undefined, { color: [1, 1, 1], mat: STONE, bevel: 0.08 });
  for (let k = 0; k < 6; k++)
    m.box([0, 0.78 - k * 0.3, 11.0 + k * 0.4], [2.6, 0.16, 0.42], undefined, { color: [0.95, 0.95, 0.92], mat: STONEM, bevel: 0.03 });
  let y = 1.5,
    hw = 5.0;
  for (let f = 0; f < 5; f++) {
    const h = f === 0 ? 4.3 : 3.0,
      ev = hw + 3.7 - f * 0.12;
    if (f > 0) {
      m.box([0, y + h / 2, 0], [hw - 0.12, h / 2, hw - 0.12], undefined, {
        color: plaster,
        mat: MAT.CLOTH,
        bevel: 0.02,
        uvScale: 0.3,
        ao: 0.85,
      });
      solids.push(box([0, y + h / 2, 0], [hw - 0.12, h / 2, hw - 0.12]));
    }
    solids.push(box([0, y + h + 1.0, 0], [ev - 0.4, 0.6, ev - 0.4])); // the roof, for the camera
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
          { color: vermilion, mat: WOOD, uv: [0.8, 0.4] },
        );
      // parts that meet at a corner: on odd sides they stop short, or are 5 mm thinner so their faces stay inside the even side's, never on them
      const odd = s % 2,
        thin = odd * 0.005;
      for (const yy of [0.16, h * 0.62, h - 0.2]) box([0, yy, hw], [hw, 0.14 - thin, 0.13], { color: vermilion, mat: WOOD });
      // doors and latticed windows
      const dh = h * 0.28;
      const entrance = f === 0 && s === 0;
      for (const d of [-1, 1]) {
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
        box(c, [hw / 4.4, dh * 0.8, 0.03], { color: [0.95, 0.5, 0.16], mat: WOOD | EMISSIVE | LATTICE, bevel: 0.004 });
        for (let k = first; k < m.count; k++) {
          const p = m.f.slice(k * 8, k * 8 + 3);
          m.f[k * 8 + 6] = dot(sub(p, o), ax) / pitch;
          m.f[k * 8 + 7] = 0.045 / pitch;
        }
        for (let b = 0; b < 11; b++)
          box([c[0] + (b - 5) * pitch, dh + 0.25, hw + 0.05], [0.045, dh * 0.82, 0.045], {
            color: [0.07, 0.1, 0.065],
            mat: WOOD | LATTICE,
            bevel: 0.008,
          });
      }
      // bracket clusters (tokyō) under the eaves
      for (let c = 0; c < 4; c++) {
        const x = ((c / 3) * 2 - 1) * hw;
        for (let t = 0; t < 3; t++) {
          box([x, h + 0.1 + t * 0.27, hw + 0.12 + t * 0.42], [0.52 + t * 0.1, 0.085 - thin, 0.11], {
            color: vermilion,
            mat: WOOD,
            ao: 0.75,
          });
          box([x, h - 0.02 + t * 0.27, hw + 0.25 + t * 0.36], [0.1 - thin, 0.08 - thin, 0.4], {
            color: mul(vermilion, 0.9),
            mat: WOOD,
            ao: 0.7,
          });
          for (const e of [-1, 0, 1])
            box([x + e * (0.42 + t * 0.1), h + 0.21 + t * 0.27, hw + 0.12 + t * 0.42], [0.11 - thin, 0.055 - thin, 0.13 - thin], {
              color: [0.75, 0.62, 0.36],
              mat: WOOD,
              ao: 0.75,
            });
        }
      }
      // balcony with railing
      const bw = hw + (f === 0 ? 1.6 : 0.95);
      box([0, 0.02, bw - 0.45], [odd ? bw - 0.952 : bw, 0.09, 0.5], { color: mul(darkWood, 1.6), mat: WOOD });
      // odd rails sit above the post tops and inside the rail they cross
      if (f > 0 || s !== 0)
        for (const r of [0.38, 0.8])
          box([0, r + odd * 0.002, bw - 0.06], [bw + 0.18, 0.045 - odd * 0.004, 0.045 - thin], {
            color: vermilion,
            mat: WOOD,
            bevel: 0.012,
          });
      for (let p = 0; p < 9; p++) {
        if (f === 0 && s === 0 && Math.abs(p - 4) < 2) continue;
        const x = ((p / 8) * 2 - 1) * (bw - 0.06);
        if (!odd || p % 8) box([x, 0.41, bw - 0.06], [0.05, 0.41, 0.05], { color: vermilion, mat: WOOD, bevel: 0.01 });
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
    const last = f === 4;
    roof(m, y + h + 0.72, ev, last ? 0.35 : hw - 0.75, last ? 3.5 : 1.85, 0.95);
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
  const hall = pagodaHall(m);
  return parts(m, { ...hall, solids: [...solids, ...hall.solids] });
}

/** The pagoda's ground storey as a hall: the walls with the doorway, a wooden floor, the heart pillar that runs up the tower, an altar with a
 *  seated Buddha between candles, two paper lanterns; and the steps up the plinth. Draws into m, returns what to walk on and bump into */
function pagodaHall(m: Mesh) {
  const wall = { color: plaster, mat: MAT.CLOTH, bevel: 0.02, uvScale: 0.3, ao: 0.85 },
    T = (CEIL - PLINTH) / 2,
    cy = PLINTH + T,
    side = (OUT - DOOR) / 2;
  const walls = [
    box([0, cy, -(OUT + IN) / 2], [OUT, T, (OUT - IN) / 2]),
    ...[-1, 1].map(s => box([(s * (OUT + IN)) / 2, cy, 0], [(OUT - IN) / 2, T, OUT])),
    ...[-1, 1].map(s => box([s * (DOOR + side), cy, (OUT + IN) / 2], [side, T, (OUT - IN) / 2])),
    box([0, (DOOR_TOP + CEIL) / 2, (OUT + IN) / 2], [DOOR, (CEIL - DOOR_TOP) / 2, (OUT - IN) / 2]),
  ];
  const altar = box([0, FLOOR + 0.35, 0], [1.6, 0.35, 1.6]),
    pillar = box([0, (FLOOR + CEIL) / 2, 0], [0.34, (CEIL - FLOOR) / 2, 0.34]);
  {
    for (const b of walls) m.box(b.c, b.h, undefined, wall);
    m.box([0, CEIL - 0.06, 0], [IN, 0.06, IN], undefined, { color: mul(darkWood, 1.3), mat: WOOD }); // ceiling
    for (let k = -4; k <= 4; k++) m.box([k * 1.0, CEIL - 0.16, 0], [0.07, 0.07, IN], undefined, { color: vermilion, mat: WOOD }); // its beams
    m.box([0, (PLINTH + FLOOR) / 2, 0], [IN, (FLOOR - PLINTH) / 2, IN], undefined, { color: [0.3, 0.21, 0.13], mat: WOOD, uvScale: 2 }); // boards
    m.box([0, (PLINTH + FLOOR) / 2, (OUT + IN) / 2], [DOOR, (FLOOR - PLINTH) / 2, (OUT - IN) / 2], undefined, {
      color: darkWood,
      mat: WOOD,
    });
    m.lathe(
      [0, FLOOR, 0],
      [
        [0.36, 0],
        [0.32, 0.12],
        [0.3, CEIL - FLOOR],
      ],
      16,
      { color: vermilion, mat: WOOD, uv: [0.8, 0.4] },
    ); // heart pillar
    // the altar: a lacquered dais round the heart pillar, gilt at its edges; the Buddha sits on a lotus facing the door, a halo behind
    m.box(altar.c, altar.h, undefined, { color: [0.05, 0.03, 0.025], mat: WOOD, bevel: 0.02 });
    for (const y of [FLOOR + 0.04, FLOOR + 0.68])
      m.box([0, y, 0], [1.64, 0.035, 1.64], undefined, { color: gold, mat: WOOD | METAL, bevel: 0.01 });
    const top = FLOOR + 0.7,
      bz = 0.95;
    m.lathe(
      [0, top, bz],
      [
        [0.62, 0],
        [0.7, 0.1],
        [0.62, 0.2],
        [0.48, 0.24],
      ],
      16,
      { color: gold, mat: WOOD | METAL },
    ); // lotus
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      m.box([Math.sin(a) * 0.62, top + 0.17, bz + Math.cos(a) * 0.62], [0.16, 0.08, 0.04], quat(a, UP), {
        color: gold,
        mat: WOOD | METAL,
        bevel: 0.03,
      });
    }
    m.lathe(
      [0, top + 0.24, bz],
      [
        [0.52, 0],
        [0.55, 0.08],
        [0.48, 0.18],
        [0.3, 0.24],
        [0, 0.26],
      ],
      16,
      { color: gold, mat: WOOD | METAL },
    ); // folded legs
    m.lathe(
      [0, top + 0.4, bz],
      [
        [0.3, 0],
        [0.33, 0.2],
        [0.3, 0.45],
        [0.2, 0.62],
        [0.09, 0.7],
        [0, 0.72],
      ],
      16,
      { color: gold, mat: WOOD | METAL },
    ); // body
    m.lathe(
      [0, top + 1.1, bz],
      [
        [0, 0],
        [0.13, 0.03],
        [0.15, 0.14],
        [0.13, 0.27],
        [0.08, 0.33],
        [0.05, 0.4],
        [0, 0.42],
      ],
      16,
      { color: gold, mat: WOOD | METAL },
    ); // head
    m.lathe(
      [0, top + 0.5, bz],
      [
        [0.18, 0],
        [0.14, 0.04],
      ],
      16,
      { color: gold, mat: WOOD | METAL },
    ); // hands in the lap
    for (let k = 0; k < 28; k++) {
      const a = (k / 28 - 0.5) * Math.PI * 1.7,
        l = k % 2 ? 0.3 : 0.42;
      m.box([Math.sin(a) * (0.22 + l / 2), top + 1.2 + Math.cos(a) * (0.22 + l / 2), bz - 0.3], [0.025, l / 2, 0.012], quat(-a, Z), {
        color: mul(gold, 0.9),
        mat: WOOD | METAL,
        bevel: 0.006,
      });
    } // halo of rays
    for (const s of [-1, 1]) {
      // candles on tall stands
      const x = s * 1.9,
        z = 1.9;
      m.lathe(
        [x, FLOOR, z],
        [
          [0.16, 0],
          [0.12, 0.05],
          [0.03, 0.1],
          [0.03, 1.0],
          [0.1, 1.04],
          [0.1, 1.07],
        ],
        10,
        { color: [0.12, 0.09, 0.05], mat: WOOD | METAL },
      );
      m.lathe(
        [x, FLOOR + 1.07, z],
        [
          [0.035, 0],
          [0.035, 0.16],
          [0, 0.17],
        ],
        8,
        { color: [0.95, 0.9, 0.8], mat: WOOD },
      );
      m.lathe(
        [x, FLOOR + 1.24, z],
        [
          [0, 0],
          [0.018, 0.02],
          [0.012, 0.06],
          [0, 0.09],
        ],
        8,
        { color: [1.0, 0.62, 0.22], mat: WOOD | EMISSIVE },
      );
    }
    for (const x of [-2.6, 2.6]) chochin(m, x, 2.4, CEIL - 0.2, CEIL - 1.25, 0.2);
    for (const [z, top] of [
      [7.4, 1.31],
      [7.8, 1.12],
    ])
      m.box([0, (0.92 + top) / 2, z], [1.6, (top - 0.92) / 2, 0.2], undefined, { color: [0.95, 0.95, 0.92], mat: STONEM, bevel: 0.03 }); // steps up the plinth
    for (const x of [-0.8, 0.8])
      m.box([x, FLOOR + 0.05, 2.7], [0.32, 0.05, 0.32], undefined, { color: [0.36, 0.06, 0.05], mat: MAT.CLOTH, bevel: 0.03 }); // cushions
  }
  // the plinth stands 0.58 m above the terrace: steps up its front, a ramp to walk; the hall's floor is a step above the plinth
  return {
    solids: [
      ...walls,
      altar,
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
    rooms: [box([0, (FLOOR + CEIL) / 2, 0], [IN, (CEIL - FLOOR) / 2, IN])],
    lights: [
      ...[-2.6, 2.6].flatMap(x => [x, CEIL - 1.0, 2.4, 6.5, 1.0 * 4, 0.7 * 4, 0.38 * 4]),
      ...[-1.55, 1.55].flatMap(x => [x, FLOOR + 1.35, 1.9, 5, 1.0 * 2.5, 0.6 * 2.5, 0.25 * 2.5]),
    ],
  };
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
  m.lathe(
    [0, 1.38, 0],
    [
      [0.19, 0],
      [0.19, 0.38],
    ],
    6,
    { color: [1.0, 0.5, 0.15], mat: WOOD | EMISSIVE, smooth: false, phase },
  );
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
  const m = new Mesh();
  m.box([0, -0.24, 0], [2.0, 0.26, 0.34], undefined, { color: [0.95, 0.95, 0.92], mat: CARVED, bevel: 0.035 });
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
