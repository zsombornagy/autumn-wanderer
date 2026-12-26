// Buildings, from boxes, lathes and tubes: torii gates, the pagoda, stone lanterns, path steps and the pier
import {
  RNG,
  UP,
  add,
  mad,
  vnoise,
  cross,
  dot,
  fromTo,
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
  type Vec2,
  type Vec3,
} from '../math.js';
import { DAYLIT, EMISSIVE, FLUTTER, LATTICE, MAT, METAL, MOSSY, Mesh, PAINTED, TRIPLANAR, TRODDEN, rgba } from './mesh.js';
import { allSides, box, parts, stone, turnedSides, type Box, type Parts } from './parts.js';

const vermilion: Vec3 = [0.5, 0.1, 0.045],
  darkWood: Vec3 = [0.085, 0.052, 0.034],
  plaster: Vec3 = [0.7, 0.66, 0.57],
  ink: Vec3 = [0.045, 0.045, 0.05];
const WOOD = MAT.WOOD,
  PAINT = MAT.WOOD | PAINTED,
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
      m.box(mul(add(a, b), 0.5), [0.045, 0.06, len(d) / 2], q, { color: mul(vermilion, 0.8), mat: PAINT, bevel: 0.008, ao: 0.6 });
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
        box(c, [hw / 4.4, dh * 0.8, 0.03], { color: [0.95, 0.5, 0.16], mat: WOOD | EMISSIVE | LATTICE, bevel: 0.004 });
        for (let k = first; k < m.count; k++) {
          const p = m.f.slice(k * 8, k * 8 + 3);
          m.f[k * 8 + 6] = dot(sub(p, o), ax) / pitch;
          m.f[k * 8 + 7] = 0.045 / pitch;
        }
        // the same window from inside, on the inner face of the wall: paper behind a lattice
        const inner = innerOf(f),
          w = hw / 4.4,
          t = dh * 0.8,
          frame = { color: mul(darkWood, 1.4), mat: WOOD, bevel: 0.008 };
        box([c[0], c[1], inner - 0.01], [w, t, 0.012], { color: [0.9, 0.84, 0.7], mat: MAT.CLOTH | DAYLIT, bevel: 0.003 });
        for (const e of [-1, 1]) {
          box([c[0] + e * w, c[1], inner - 0.025], [0.05, t + 0.05, 0.035], frame);
          box([c[0], c[1] + e * t, inner - 0.025], [w, 0.05, 0.033], frame);
          box([c[0], c[1] + e * t * 0.36, inner - 0.022], [w, 0.016, 0.022], frame);
        }
        for (let b = -4; b <= 4; b++) box([c[0] + b * pitch, c[1], inner - 0.022], [0.02, t, 0.026], frame);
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
            mat: PAINT,
            ao: 0.75,
          });
          box([x, h - 0.02 + t * 0.27, hw + 0.25 + t * 0.36], [0.1 - thin, 0.08 - thin, 0.4], {
            color: mul(vermilion, 0.9),
            mat: PAINT,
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
  const hall = pagodaHall(m),
    up = pagodaStoreys(m);
  return parts(m, {
    solids: [...solids, ...hall.solids, ...up.solids],
    floors: [...hall.floors, ...up.floors],
    rooms: [...hall.rooms, ...up.rooms],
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
  let ceiling: Box[] = [];
  const altar = box([0, FLOOR + 0.35, 0], [1.6, 0.35, 1.6]),
    pillar = box([0, (FLOOR + TOP) / 2, 0], [0.34, (TOP - FLOOR) / 2, 0.34]);
  {
    for (const b of walls) m.box(b.c, b.h, undefined, wall);
    ceiling = hallBeams(m);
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
        [0.3, TOP - FLOOR],
      ],
      16,
      { color: vermilion, mat: PAINT, uv: [0.8, 0.4] },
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
      ...ceiling,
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
/** The hall has no ceiling: it is open up to the first storey's floor, crossed by tie beams at the height of its walls' top, the lanterns
 *  hanging from the outer two */
function hallBeams(m: Mesh): Box[] {
  for (const x of [-2.6, -1.3, 1.3, 2.6]) m.box([x, CEIL - 0.16, 0], [0.08, 0.1, IN], undefined, { color: vermilion, mat: PAINT });
  return [];
}
/** What each upper storey is for, set out along its side wall (side a), between z0 and z1, in the 1.45 m beside the stairwell:
 *  1 a sutra library, 2 a meditation room, 3 a small shrine, 4 the bell. Draws into m; returns what to bump into */
function furnish(m: Mesh, f: number, a: number, hi: number, FL: number, z0: number, z1: number): Box[] {
  const X = (u: number) => a * (hi - u), // u: how far in from the wall
    zc = (z0 + z1) / 2,
    lacquer = { color: [0.05, 0.03, 0.025] as Vec3, mat: WOOD, bevel: 0.01 },
    teak = { color: [0.2, 0.11, 0.06] as Vec3, mat: WOOD, bevel: 0.01 },
    paper = { color: [0.86, 0.8, 0.66] as Vec3, mat: MAT.CLOTH },
    gilt = { color: gold, mat: WOOD | METAL },
    bronze = { color: [0.22, 0.15, 0.08] as Vec3, mat: METAL },
    cushion = (u: number, z: number, color: Vec3) =>
      m.box([X(u), FL + 0.045, z], [0.27, 0.045, 0.27], undefined, { color, mat: MAT.CLOTH, bevel: 0.035 }),
    flame = (x: number, y: number, z: number) => {
      m.lathe(
        [x, y, z],
        [
          [0.022, 0],
          [0.022, 0.12],
          [0, 0.125],
        ],
        8,
        { color: [0.95, 0.9, 0.8], mat: WOOD },
      );
      m.lathe(
        [x, y + 0.13, z],
        [
          [0, 0],
          [0.012, 0.015],
          [0.008, 0.045],
          [0, 0.065],
        ],
        8,
        { color: [1.0, 0.62, 0.22], mat: WOOD | EMISSIVE },
      );
    };
  if (f === 1) {
    // sutras: a tall chest of drawers against the wall, scrolls on top, and a low reading desk with one unrolled
    const chest = box([X(0.25), FL + 0.8, zc], [0.25, 0.8, 1.0]);
    m.box(chest.c, chest.h, undefined, teak);
    for (let r = 0; r < 4; r++)
      for (let c = 0; c < 5; c++) {
        const y = FL + 0.22 + r * 0.38,
          z = zc - 0.8 + c * 0.4;
        m.box([X(0.505), y, z], [0.008, 0.16, 0.18], undefined, { ...teak, color: [0.3, 0.17, 0.09] });
        m.box([X(0.515), y, z], [0.008, 0.015, 0.03], undefined, gilt);
      }
    for (const dz of [-0.5, -0.2, 0.15, 0.6])
      m.tube(
        [
          [X(0.06), FL + 1.645, zc + dz],
          [X(0.44), FL + 1.645, zc + dz],
        ],
        [0.04, 0.04],
        8,
        paper,
      );
    m.box([X(0.95), FL + 0.29, zc], [0.22, 0.02, 0.45], undefined, teak);
    for (const [du, dz] of [
      [-0.18, -0.4],
      [0.18, -0.4],
      [-0.18, 0.4],
      [0.18, 0.4],
    ])
      m.box([X(0.95 + du), FL + 0.135, zc + dz], [0.025, 0.135, 0.025], undefined, teak);
    m.box([X(0.95), FL + 0.313, zc], [0.15, 0.003, 0.3], undefined, paper);
    for (const dz of [-0.3, 0.3])
      m.tube(
        [
          [X(0.8), FL + 0.33, zc + dz],
          [X(1.1), FL + 0.33, zc + dz],
        ],
        [0.022, 0.022],
        8,
        { color: [0.3, 0.1, 0.06], mat: WOOD },
      );
    cushion(1.35, zc, [0.36, 0.06, 0.05]);
    return [chest];
  }
  if (f === 2) {
    // meditation: cushions in a row facing the wall, a scroll hung on it, incense burning on a low table below
    for (const dz of [-0.8, 0, 0.8]) {
      cushion(1.05, zc + dz, [0.07, 0.09, 0.2]);
      m.lathe(
        [X(1.05), FL + 0.09, zc + dz],
        [
          [0.17, 0],
          [0.19, 0.05],
          [0.15, 0.11],
          [0, 0.13],
        ],
        14,
        { color: [0.03, 0.03, 0.035], mat: MAT.CLOTH },
      );
    }
    const table = box([X(0.28), FL + 0.3, zc], [0.2, 0.3, 0.5]);
    m.box(table.c, table.h, undefined, lacquer);
    m.lathe(
      [X(0.28), FL + 0.6, zc],
      [
        [0.05, 0],
        [0.1, 0.02],
        [0.11, 0.08],
        [0.09, 0.12],
        [0.1, 0.13],
        [0, 0.11],
      ],
      14,
      bronze,
    );
    for (const dz of [-0.02, 0.03]) {
      m.tube(
        [
          [X(0.28), FL + 0.68, zc + dz],
          [X(0.28 + dz), FL + 0.9, zc + dz],
        ],
        [0.003, 0.003],
        4,
        { color: [0.4, 0.2, 0.1], mat: WOOD },
      );
      m.box([X(0.28 + dz), FL + 0.905, zc + dz], [0.004, 0.006, 0.004], undefined, { color: [1, 0.4, 0.1], mat: WOOD | EMISSIVE });
    }
    m.box([X(0.012), FL + 1.55, zc], [0.006, 0.62, 0.29], undefined, { color: [0.12, 0.15, 0.17], mat: MAT.CLOTH });
    m.box([X(0.02), FL + 1.58, zc], [0.004, 0.46, 0.21], undefined, paper);
    for (let k = 0; k < 4; k++)
      m.box([X(0.024), FL + 1.86 - k * 0.16, zc], [0.003, 0.05, 0.035 + 0.015 * (k % 2)], undefined, {
        color: [0.04, 0.04, 0.045],
        mat: MAT.CLOTH,
      });
    m.tube(
      [
        [X(0.03), FL + 0.92, zc - 0.33],
        [X(0.03), FL + 0.92, zc + 0.33],
      ],
      [0.018, 0.018],
      8,
      lacquer,
    );
    return [table];
  }
  if (f === 3) {
    // a household shrine: a black lacquer cabinet, open, a small gilt Buddha inside between candles, two cushions before it
    const stand = box([X(0.35), FL + 0.72, zc], [0.3, 0.72, 0.55]);
    m.box([X(0.35), FL + 0.25, zc], [0.3, 0.25, 0.55], undefined, lacquer);
    m.box([X(0.35), FL + 0.505, zc], [0.31, 0.012, 0.56], undefined, gilt);
    m.box([X(0.08), FL + 0.97, zc], [0.03, 0.455, 0.49], undefined, lacquer); // back
    for (const s of [-1, 1]) {
      m.box([X(0.35), FL + 0.97, zc + s * 0.47], [0.27, 0.46, 0.03], undefined, lacquer);
      m.box([X(0.75), FL + 0.97, zc + s * 0.62], [0.2, 0.44, 0.015], quat(s * a * 0.5, UP), { ...lacquer, color: [0.3, 0.06, 0.03] }); // doors, open
    }
    m.box([X(0.35), FL + 1.45, zc], [0.33, 0.03, 0.56], undefined, lacquer);
    m.box([X(0.35), FL + 1.415, zc], [0.31, 0.008, 0.43], undefined, gilt);
    const b: Vec3 = [X(0.3), FL + 0.52, zc];
    m.lathe(
      b,
      [
        [0.16, 0],
        [0.18, 0.05],
        [0.12, 0.08],
      ],
      14,
      gilt,
    );
    m.lathe(
      add(b, [0, 0.08, 0]),
      [
        [0.14, 0],
        [0.12, 0.08],
        [0.11, 0.18],
        [0.07, 0.27],
        [0, 0.29],
      ],
      14,
      gilt,
    );
    m.lathe(
      add(b, [0, 0.34, 0]),
      [
        [0, 0],
        [0.055, 0.01],
        [0.06, 0.06],
        [0.045, 0.11],
        [0, 0.15],
      ],
      12,
      gilt,
    );
    for (let k = 0; k < 14; k++) {
      const t = (k / 13 - 0.5) * Math.PI * 1.5;
      m.box(add(b, [a * 0.13, 0.42 + Math.cos(t) * 0.2, Math.sin(t) * 0.2]), [0.006, 0.03, 0.008], quat(-t, [1, 0, 0]), gilt);
    }
    for (const s of [-1, 1]) flame(X(0.55), FL + 0.5, zc + s * 0.38);
    m.lathe(
      [X(0.55), FL + 0.5, zc],
      [
        [0.06, 0],
        [0.09, 0.05],
        [0, 0.06],
      ],
      12,
      bronze,
    );
    for (const dz of [-0.35, 0.35]) cushion(1.15, zc + dz, [0.36, 0.06, 0.05]);
    return [stand];
  }
  // the bell: bronze, hung from a frame, and the wooden mallet that strikes it
  const posts = [-0.7, 0.7].map(dz => box([X(0.7), FL + 1.05, zc + dz], [0.06, 1.05, 0.06])),
    bell: Vec3 = [X(0.7), FL + 1.05, zc];
  for (const p of posts) m.box(p.c, p.h, undefined, teak);
  m.box([X(0.7), FL + 2.05, zc], [0.08, 0.08, 0.9], undefined, teak);
  m.lathe(
    bell,
    [
      [0.33, 0],
      [0.34, 0.04],
      [0.3, 0.12],
      [0.26, 0.4],
      [0.25, 0.62],
      [0.2, 0.76],
      [0.08, 0.81],
      [0, 0.82],
    ],
    20,
    bronze,
  );
  for (let k = 0; k < 3; k++)
    m.lathe(
      add(bell, [0, 0.2 + k * 0.2, 0]),
      [
        [0.27 - k * 0.012, 0],
        [0.275 - k * 0.012, 0.015],
        [0.265 - k * 0.012, 0.03],
      ],
      20,
      bronze,
    );
  m.tube([add(bell, [0, 0.8, 0]), add(bell, [0, 0.93, 0])], [0.03, 0.03], 6, bronze);
  m.tube(
    [
      [X(0.12), FL, zc + 0.95],
      [X(0.2), FL + 0.85, zc + 0.85],
    ],
    [0.022, 0.022],
    6,
    teak,
  );
  m.lathe(
    [X(0.2), FL + 0.82, zc + 0.85],
    [
      [0, 0],
      [0.07, 0.01],
      [0.07, 0.2],
      [0, 0.21],
    ],
    10,
    teak,
  );
  return [...posts, box(add(bell, [0, 0.45, 0]), [0.34, 0.45, 0.34])];
}
/** The four storeys above the hall, and the hall's stair up to the first: walls with a door onto the balcony, floors open over the stair
 *  from below, the heart pillar running up through them, a lantern in each; walkable balconies behind railings that a jump clears, and roofs
 *  to land on. Draws into m */
function pagodaStoreys(m: Mesh) {
  const wall = { color: plaster, mat: MAT.PLASTER, bevel: 0.02, uvScale: 0.3, ao: 0.85 },
    boards = { color: [0.3, 0.21, 0.13] as Vec3, mat: WOOD, uvScale: 2 },
    solids: Box[] = [],
    floors: Box[] = [],
    rooms: Box[] = [],
    lights: number[] = [];
  // above the hall's ceiling, up to the first storey's floor: the stair goes up through it
  for (const b of wallsRound(IN, CEIL, STOREYS[1].y - 0.07, null, OUT - IN)) {
    m.box(b.c, b.h, undefined, wall);
    solids.push(b);
  }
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
    for (const b of wallsRound(hi, y, top, FL + DOOR_H)) {
      m.box(b.c, b.h, undefined, wall);
      solids.push(b);
    }
    if (f === 4) {
      const ceil = slabOf(-hi, hi, -hi, hi, top + 0.12);
      m.box(ceil.c, ceil.h, undefined, { color: mul(darkWood, 1.3), mat: WOOD });
      solids.push(ceil);
    }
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
    solids.push(...furnish(m, f, a, hi, FL, below.zH + 0.3, hi - 0.1));
    chochin(m, a * (hi - 1.0), lz, y + 3.0, FL + 2.1, 0.16);
    lights.push(a * (hi - 1.0), FL + 2.25, lz, 7.5, 1.0 * 3, 0.7 * 3, 0.38 * 3);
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

/** A shide: a strip of white paper cut and folded into a zigzag, hung from a sacred rope. top: where it hangs from, facing +z; s: its
 *  length, m. One strip, both sides, so it reads as folded paper and not as a few loose squares */
export function shide(m: Mesh, top: Vec3, s: number) {
  const w = 0.13 * s,
    a = 0.17 * s,
    b = 0.09 * s,
    d = 0.1 * s,
    line: [number, number][] = [
      [0, 0],
      [0, a],
      [d, a + b],
      [d, 2 * a + b],
      [0, 2 * a + 2 * b],
      [0, 3 * a + 2 * b],
      [d, 3 * a + 3 * b],
      [d, 4 * a + 3 * b],
    ],
    paper = rgba([0.86, 0.85, 0.8]);
  for (const side of [1, -1]) {
    const base = m.count;
    for (const [x, y] of line)
      for (const e of [-1, 1])
        m.add(
          [top[0] + x + (e * w) / 2, top[1] - y, top[2] + side * 0.002],
          [0, 0.2, side],
          [e * 0.5 + 0.5, y],
          paper,
          MAT.CLOTH | FLUTTER,
        );
    for (let k = 0; k + 1 < line.length; k++) {
      const i = base + k * 2;
      if (side > 0) m.quad(i, i + 2, i + 3, i + 1);
      else m.quad(i, i + 1, i + 3, i + 2);
    }
  }
}

/** A cloth panel hung from its top edge, x0 to x1 at height y, h deep, facing +z: both sides, in rows so that it can bend in the wind */
export function curtain(m: Mesh, x0: number, x1: number, y: number, z: number, h: number, color: Vec3) {
  const c = rgba(color),
    rows = 5;
  for (const side of [1, -1]) {
    const base = m.count;
    for (let j = 0; j <= rows; j++)
      for (const x of [x0, x1])
        m.add([x, y - (h * j) / rows, z + side * 0.003], [0, 0, side], [(x - x0) * 2, (h * j) / rows], c, MAT.CLOTH | FLUTTER);
    for (let j = 0; j < rows; j++) {
      const i = base + j * 2;
      if (side > 0) m.quad(i, i + 2, i + 3, i + 1);
      else m.quad(i, i + 1, i + 3, i + 2);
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
/** A cut stone people have walked on for centuries: its edges rounded unevenly and chipped, most in the middle of the way (x = 0), where the
 *  tread is hollowed too. No underside */
function wornStone(m: Mesh, c: Vec3, h: Vec3, q: Quat, color: Vec3, round: number) {
  const col = rgba(color);
  /** points along an axis: close together where the edge rounds off */
  const along = (half: number, n: number) => {
    const e = Math.min(0.1, half * 0.5),
      out = [-half, -half + e * 0.25, -half + e * 0.6];
    for (let k = 0; k <= n; k++) out.push(lerp(-half + e, half - e, k / n));
    return [...out, half - e * 0.6, half - e * 0.25, half];
  };
  const axes = [along(h[0], Math.max(2, Math.round(h[0] * 6))), along(h[1], 1), along(h[2], 3)];
  const at = (p: Vec3): [Vec3, Vec3] => {
    const X = p[0] + c[0],
      way = Math.exp(-((X / 1.0) ** 2)),
      R = Math.min(0.1, Math.max(0.012, round + 0.035 * way + 0.03 * vnoise(X * 5, p[1] * 4 + c[1] * 90, Math.sign(p[2]) * 3 + p[2] * 2))),
      inner = p.map((v, k) => Math.min(Math.max(v, -h[k] + R), h[k] - R)) as Vec3,
      n = norm(sub(p, inner)),
      s = mad(inner, n, R);
    // hollowed where feet land, a little rough everywhere
    if (p[1] > 0) s[1] -= (0.026 * way * (0.7 + 0.3 * Math.cos((p[2] / h[2]) * 1.5)) + 0.006 * vnoise(X * 4, 3, p[2] * 6)) * (p[1] / h[1]);
    return [s, n];
  };
  for (const [a, s] of [
    [1, 1],
    [0, 1],
    [0, -1],
    [2, 1],
    [2, -1],
  ]) {
    const b = (a + 1) % 3,
      d = (a + 2) % 3,
      base = m.count,
      nb = axes[b].length,
      nd = axes[d].length;
    for (const v of axes[d])
      for (const w of axes[b]) {
        const p: Vec3 = [0, 0, 0];
        p[a] = s * h[a];
        p[b] = w;
        p[d] = v;
        const [o, n] = at(p);
        m.add(add(c, qrot(q, o)), qrot(q, n), [o[0], o[2]], col, CARVED | TRODDEN);
      }
    for (let j = 0; j + 1 < nd; j++)
      for (let i = 0; i + 1 < nb; i++) {
        const k = base + j * nb + i;
        if (s > 0) m.quad(k, k + 1, k + nb + 1, k + nb);
        else m.quad(k, k + nb, k + nb + 1, k + 1);
      }
  }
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
