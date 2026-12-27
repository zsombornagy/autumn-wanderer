// The furniture of the pagoda: what stands before the Buddha in the hall, and in each storey above it a set of its own along one wall: a library of
// sutras, a room to sit in, a household shrine, and the bell. Every set is built with the wall behind it at z = 0, the room towards +z, the
// floor at y = 0 and its middle at x = 0; `furnish` turns it to its wall
import { RNG, UP, add, cross, lerp, mad, mix3, mul, norm, quat, sstep, sub, vnoise, type Quat, type Vec2, type Vec3 } from '../math.js';
import { put, sprigs } from './homestead.js';
import { EMISSIVE, MAT, METAL, Mesh, SKIN, TRIPLANAR, rgba } from './mesh.js';
import { box, type Box } from './parts.js';
import { candle, stand, turned } from './shrine.js';
import { buddha } from './statue.js';

const WOOD = MAT.WOOD,
  X: Vec3 = [1, 0, 0],
  Z: Vec3 = [0, 0, 1],
  LACQUER: Vec3 = [0.03, 0.021, 0.019],
  RED: Vec3 = [0.26, 0.032, 0.018],
  TEAK: Vec3 = [0.21, 0.115, 0.062],
  PAPER: Vec3 = [0.72, 0.64, 0.48],
  INK: Vec3 = [0.02, 0.018, 0.02],
  gilt = { color: [0.72, 0.5, 0.17] as Vec3, mat: WOOD | METAL },
  bronze = { color: [0.3, 0.22, 0.11] as Vec3, mat: WOOD | METAL },
  iron = { color: [0.075, 0.068, 0.062] as Vec3, mat: WOOD | METAL };

/** A board or a beam: its middle, half size, colour; turned by q */
const board = (m: Mesh, c: Vec3, h: Vec3, color: Vec3, q?: Quat, bevel = 0.005) => m.box(c, h, q, { color, mat: WOOD, bevel });
/** A thin gilt line: a bar without a texture of its own */
const line = (m: Mesh, c: Vec3, h: Vec3, q?: Quat) => m.box(c, h, q, { ...gilt, bevel: 0.0015 });
/** A ring of wire round the axis `n` (x, y or z) */
function ring(m: Mesh, c: Vec3, R: number, r: number, n: 0 | 1 | 2, style: { color: Vec3; mat: number }) {
  m.tube(
    Array.from({ length: 19 }, (_, k): Vec3 => {
      const a = (k / 18) * 2 * Math.PI,
        p: Vec3 = [0, 0, 0];
      p[(n + 1) % 3] = Math.cos(a) * R;
      p[(n + 2) % 3] = Math.sin(a) * R;
      return add(c, p);
    }),
    new Array(19).fill(r),
    6,
    style,
  );
}
/** A rope of three strands along `line` */
export function rope(m: Mesh, line: Vec3[], r: number, color: Vec3) {
  const runs = line.slice(1).map((p, k) => Math.hypot(...sub(p, line[k]))),
    long = runs.reduce((a, b) => a + b, 0),
    n = Math.max(4, Math.round(long / (r * 1.7))),
    at = (d: number): [Vec3, Vec3] => {
      let k = 0;
      while (k < runs.length - 1 && d > runs[k]) d -= runs[k++];
      const w = norm(sub(line[k + 1], line[k]));
      return [mad(line[k], w, d), w];
    };
  for (let s = 0; s < 3; s++)
    m.tube(
      Array.from({ length: n + 1 }, (_, k): Vec3 => {
        const [p, w] = at((k / n) * long),
          x = norm(cross(w, Math.abs(w[1]) < 0.9 ? UP : X)),
          y = cross(w, x),
          a = (k * r * 1.7) / (r * 1.5) + (s * 2 * Math.PI) / 3;
        return add(p, add(mul(x, Math.cos(a) * r * 0.5), mul(y, Math.sin(a) * r * 0.5)));
      }),
      new Array(n + 1).fill(r * 0.56),
      5,
      { color: mul(color, 0.92 + 0.08 * s), mat: MAT.CLOTH, uv: [0.2, 9] },
    );
}
/** A sheet of points at(u, v), u and v 0..1, nu by nv squares, seen from both sides; what colour it has where */
function sheet(
  m: Mesh,
  nu: number,
  nv: number,
  at: (u: number, v: number) => Vec3,
  color: (u: number, v: number) => Vec3,
  mat: number,
  scale: Vec2,
  both = true,
) {
  const e = 0.01,
    base = m.count,
    // the way it faces, from the points around, within its edges; where a whole edge is one point (a pole), from just beside it
    facing = (u: number, v: number): Vec3 => {
      const lo = (x: number) => Math.max(0, x - e),
        hi = (x: number) => Math.min(1, x + e),
        n = cross(sub(at(hi(u), v), at(lo(u), v)), sub(at(u, hi(v)), at(u, lo(v))));
      return Math.hypot(...n) > 1e-9 ? norm(n) : facing(u, v < 0.5 ? v + e : v - e);
    };
  for (const f of both ? [1, -1] : [1])
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        const u = i / nu,
          v = j / nv,
          n = facing(u, v);
        m.add(mad(at(u, v), n, f * 0.0006), mul(n, f), [u * scale[0], v * scale[1]], rgba(color(u, v)), mat);
      }
  const w = nu + 1,
    half = w * (nv + 1);
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const k = base + j * w + i;
      m.quad(k, k + 1, k + w + 1, k + w);
      if (both) m.quad(half + k, half + k + w, half + k + w + 1, half + k + 1);
    }
}
/** Writing: columns of characters from right to left, each a few strokes of the brush. at(x, y): the place x to the right and y down, in metres,
 *  just above the paper; n: which way the paper faces */
function writing(
  m: Mesh,
  at: (x: number, y: number) => Vec3,
  n: (x: number) => Vec3,
  wide: number,
  high: number,
  size: number,
  seed: number,
) {
  const r = new RNG(seed),
    cols = Math.floor(wide / (size * 1.55)),
    rows = Math.floor(high / (size * 1.18)),
    col = rgba(INK);
  for (let c = 0; c < cols; c++) {
    const end = r.f() < 0.18 ? Math.floor(r.r(0.3, 0.9) * rows) : rows;
    for (let k = 0; k < end; k++) {
      const x = wide - (c + 0.5) * size * 1.55,
        y = (k + 0.5) * size * 1.18,
        up = n(x);
      for (let s = 0, S = 3 + Math.floor(r.f() * 4); s < S; s++) {
        const flat = r.f() < 0.55,
          l = size * r.r(0.18, 0.44),
          a = flat ? r.r(-0.18, 0.05) : 1.57 + r.r(-0.5, 0.5),
          w = size * r.r(0.035, 0.075),
          o: Vec2 = [x + size * r.r(-0.2, 0.2), y + size * r.r(-0.34, 0.34)],
          d: Vec2 = [Math.cos(a), Math.sin(a)],
          p = (t: number, g: number) =>
            m.add(at(o[0] + d[0] * l * t - d[1] * g, o[1] + d[1] * l * t + d[0] * g), up, [0, 0], col, WOOD | SKIN);
        m.quad(p(-1, w * 0.6), p(1, w), p(1, -w * 0.5), p(-1, -w));
      }
    }
  }
}
/** A square cushion filled with cotton: drawn in along its sides, tufted in the middle, corded along its seam, a tassel at each corner */
function cushion(m: Mesh, c: Vec3, w: number, color: Vec3, seed: number, turn = 0) {
  const N = 30,
    q = quat(turn, UP),
    top = (u: number, v: number): Vec3 => {
      const x = u * 2 - 1,
        z = v * 2 - 1,
        full = Math.max(0, (1 - x * x) * (1 - z * z)),
        d = Math.hypot(x, z),
        crease = 0.05 * Math.sin(Math.atan2(z, x) * 11 + seed) * Math.exp(-d * 3.4) * sstep(0, 0.12, d);
      return [
        x * w * (1 - 0.055 * (1 - z * z)),
        0.026 + 0.062 * full ** 0.36 * (1 + crease + 0.13 * vnoise(x * 2.2 + seed, z * 2.2, seed)) - 0.03 * Math.exp(-((d / 0.13) ** 2)),
        z * w * (1 - 0.055 * (1 - x * x)),
      ];
    },
    part = new Mesh();
  sheet(
    part,
    N,
    N,
    (u, v) => top(v, u),
    (u, v) => {
      const e = Math.max(Math.abs(u * 2 - 1), Math.abs(v * 2 - 1));
      return mul(color, 0.82 + 0.25 * (1 - e ** 6) + 0.1 * vnoise(u * 9, v * 9, seed));
    },
    MAT.CLOTH,
    [w * 9, w * 9],
    false,
  );
  // the seam and what is under it
  const edge = Array.from({ length: 81 }, (_, k): Vec3 => {
    const t = (k % 80) / 20,
      s = Math.floor(t),
      f = t - s;
    return [top(f, 0), top(1, f), top(1 - f, 1), top(0, 1 - f)][s];
  });
  part.tube(edge, new Array(81).fill(0.0065), 7, { color: mul(color, 0.55), mat: MAT.CLOTH, uv: [0.3, 8] });
  part.tube(
    edge.map(p => [p[0] * 0.965, 0.012, p[2] * 0.965]),
    new Array(81).fill(0.016),
    7,
    { color: mul(color, 0.6), mat: MAT.CLOTH, uv: [0.6, 8] },
  );
  turned(
    part,
    [0, 0.054, 0],
    [
      [0.012, 0],
      [0.011, 0.006],
      [0, 0.009],
    ],
    { color: mul(color, 0.5), mat: MAT.CLOTH },
    12,
  );
  const r = new RNG(seed);
  for (const [x, z] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ])
    for (let k = 0; k < 9; k++) {
      const a = Math.atan2(z, x) + r.r(-0.55, 0.55),
        l = r.r(0.045, 0.07),
        from: Vec3 = [x * w * 0.99, 0.024, z * w * 0.99];
      part.tube(
        [from, add(from, [Math.cos(a) * l * 0.5, 0.004, Math.sin(a) * l * 0.5]), add(from, [Math.cos(a) * l, -0.02, Math.sin(a) * l])],
        [0.0028, 0.0026, 0.0018],
        4,
        { color: mul(color, r.r(0.45, 0.8)), mat: MAT.CLOTH },
      );
    }
  put(m, part, c, q);
}
/** The round, high cushion one sits on to meditate: pleated all round, flat on top */
function zafu(m: Mesh, c: Vec3, R: number, color: Vec3, seed: number) {
  const PLEATS = 30;
  sheet(
    m,
    PLEATS * 6,
    16,
    (u, v) => {
      const a = -u * 2 * Math.PI,
        b = v * Math.PI, // over the top (0) to the floor (pi)
        side = Math.sin(b) ** 0.55,
        fold = Math.abs(Math.sin((a * PLEATS) / 2)) ** 0.6 - 0.6,
        r = R * side * (1 + 0.035 * fold * side) * (1 + 0.02 * vnoise(Math.cos(a) * 2, seed, Math.sin(a) * 2));
      return [c[0] + Math.cos(a) * r, c[1] + 0.075 + 0.075 * Math.sign(Math.cos(b)) * Math.abs(Math.cos(b)) ** 0.6, c[2] + Math.sin(a) * r];
    },
    (u, v) => mul(color, 0.55 + 0.6 * Math.abs(Math.sin(u * Math.PI * PLEATS)) ** 0.7 * (1 - 0.4 * v)),
    MAT.CLOTH,
    [5, 1.6],
    false,
  );
}
/** A rolled up scroll that lies along `axis`: a silk back, paper at its ends, the knobs of its rod and the ribbon that ties it */
function scrollRoll(m: Mesh, c: Vec3, half: number, r: number, q: Quat, silk: Vec3, ribbon: Vec3) {
  const knob: Vec2[] = [
      [0, -half - 0.03],
      [0.009, -half - 0.029],
      [0.0115, -half - 0.02],
      [0.0085, -half - 0.008],
      [0.0085, -half],
    ],
    other = knob.map(([a, b]): Vec2 => [a, -b]).reverse();
  for (const p of [knob, other]) m.lathe(c, p, 10, { color: LACQUER, mat: WOOD | SKIN, q });
  for (const s of [-1, 1] as const) {
    const end: Vec2[] = [
      [0.0085, half - 0.003],
      [r * 0.5, half],
      [r * 0.93, half],
    ];
    m.lathe(c, s > 0 ? end.map(([a, b]): Vec2 => [a, b]).reverse() : end.map(([a, b]): Vec2 => [a, -b]), 14, {
      color: mul(PAPER, 0.8),
      mat: MAT.CLOTH,
      q,
    });
  }
  m.lathe(
    c,
    [
      [r * 0.93, -half],
      [r, -half + 0.002],
      [r, half - 0.002],
      [r * 0.93, half],
    ],
    14,
    { color: silk, mat: MAT.CLOTH, q, uv: [1.2, 5] },
  );
  for (const t of [-0.006, 0.004])
    m.lathe(
      c,
      [
        [r, t - 0.004],
        [r + 0.0022, t - 0.003],
        [r + 0.0022, t + 0.003],
        [r, t + 0.004],
      ],
      14,
      { color: ribbon, mat: MAT.CLOTH, q },
    );
}
/** A folded sutra book: cloth over boards, the edges of its pages, a paper slip with the title. c: middle of its underside */
function book(m: Mesh, c: Vec3, h: Vec3, turn: number, cloth: Vec3) {
  const q = quat(turn, UP);
  for (const y of [0.0016, h[1] * 2 - 0.0016])
    m.box(add(c, [0, y, 0]), [h[0], 0.0016, h[2]], q, { color: cloth, mat: MAT.CLOTH, bevel: 0.0007, uvScale: 9 });
  m.box(add(c, [0, h[1], 0]), [h[0] - 0.003, h[1] - 0.003, h[2] - 0.003], q, { color: mul(PAPER, 0.8), mat: WOOD | SKIN, bevel: 0.0005 });
  const side = [Math.cos(turn), -Math.sin(turn)];
  m.box(add(c, [-side[0] * h[0] * 0.45, h[1] * 2 + 0.0004, -side[1] * h[0] * 0.45]), [h[0] * 0.13, 0.0005, h[2] * 0.62], q, {
    color: PAPER,
    mat: WOOD | SKIN,
    bevel: 0.0002,
  });
}
const CLOTHS: Vec3[] = [
  [0.07, 0.1, 0.22],
  [0.3, 0.05, 0.035],
  [0.08, 0.15, 0.09],
  [0.36, 0.22, 0.06],
  [0.17, 0.08, 0.17],
];
function books(m: Mesh, c: Vec3, n: number, r: RNG, w = 0.055, d = 0.13) {
  let y = c[1];
  for (let k = 0; k < n; k++) {
    const h = r.r(0.007, 0.014);
    book(
      m,
      [c[0] + r.r(-0.006, 0.006), y, c[2] + r.r(-0.008, 0.008)],
      [w, h, d],
      r.r(-0.09, 0.09),
      mul(CLOTHS[Math.floor(r.f() * 5)], r.r(0.7, 1.2)),
    );
    y += h * 2 + 0.0008;
  }
}
/** A lacquered box for sutras, its lid tied down with a silk cord. c: middle of its foot */
function sutraBox(m: Mesh, c: Vec3, h: Vec3, color: Vec3, cord: Vec3) {
  board(m, add(c, [0, h[1] * 0.78, 0]), [h[0], h[1] * 0.78, h[2]], color, undefined, 0.004);
  board(m, add(c, [0, h[1] * 1.78, 0]), [h[0] + 0.004, h[1] * 0.22, h[2] + 0.004], mul(color, 1.25), undefined, 0.006);
  line(m, add(c, [0, h[1] * 1.56, 0]), [h[0] + 0.0052, 0.0016, h[2] + 0.0052]);
  const t = h[1] * 2 + 0.003,
    f = h[2] + 0.007;
  for (const s of [-1, 1])
    m.tube(
      [
        [s * 0.007, 0.01, f],
        [s * 0.008, t - 0.01, f],
        [s * 0.008, t, f - 0.008],
        [s * 0.008, t, 0],
      ].map(p => add(c, p)),
      [0.003, 0.003, 0.003, 0.003],
      6,
      { color: cord, mat: MAT.CLOTH },
    );
  for (const s of [-1, 1])
    m.tube(
      [
        [0, t * 0.62, f + 0.003],
        [s * 0.02, t * 0.62 + 0.012, f + 0.006],
        [s * 0.03, t * 0.62 - 0.004, f + 0.006],
        [s * 0.008, t * 0.62 - 0.006, f + 0.005],
        [s * 0.022, t * 0.62 - 0.05, f + 0.003],
      ].map(p => add(c, p)),
      new Array(5).fill(0.0028),
      6,
      { color: cord, mat: MAT.CLOTH },
    );
}
/** A low table of lacquer: a top with a gilt line round it, an apron cut in a curve, legs that swing out and in again */
function table(m: Mesh, c: Vec3, hw: number, high: number, hd: number, color: Vec3) {
  board(m, add(c, [0, high - 0.014, 0]), [hw, 0.014, hd], color, undefined, 0.006);
  line(m, add(c, [0, high - 0.014, 0]), [hw + 0.0012, 0.0025, hd + 0.0012]);
  board(m, add(c, [0, high - 0.036, 0]), [hw - 0.025, 0.009, hd - 0.025], mul(color, 0.8));
  for (const s of [-1, 1]) {
    const N = 24,
      apron = (g: number, z: number, along: number, turnX: boolean) => {
        for (let k = 0; k < N; k++) {
          const t = ((k + 0.5) / N) * 2 - 1,
            d = 0.014 + 0.03 * Math.abs(t) ** 2.4 + 0.007 * Math.cos(t * 9.4),
            p: Vec3 = turnX ? [g * z, high - 0.045 - d, t * along] : [t * along, high - 0.045 - d, g * z];
          m.box(add(c, p), turnX ? [0.006, d, along / N] : [along / N, d, 0.006], undefined, { color, mat: WOOD | SKIN, bevel: 0 });
        }
      };
    apron(s, hd - 0.034, hw - 0.05, false);
    apron(s, hw - 0.034, hd - 0.05, true);
    for (const t of [-1, 1]) {
      const x = s * (hw - 0.04),
        z = t * (hd - 0.04),
        out = (o: number, y: number): Vec3 => add(c, [x + s * o, y, z + t * o]);
      m.tube(
        [
          out(0, high - 0.045),
          out(0.012, high * 0.72),
          out(0.002, high * 0.4),
          out(-0.006, high * 0.14),
          out(0.012, 0.012),
          out(0.018, 0.004),
        ],
        [0.021, 0.022, 0.015, 0.012, 0.015, 0.01],
        10,
        { color, mat: WOOD | SKIN },
      );
      turned(m, out(0, high - 0.075), [[0.0235, 0], [0.0245, 0.004], [0.0235, 0.008]], gilt, 14); // prettier-ignore
    }
  }
}
/** A burner for incense on three legs, with ears and a pierced lid; or an open one with ash and three sticks burning in it */
function burner(m: Mesh, c: Vec3, s: number, lid: boolean) {
  const p = (r: number, y: number): Vec2 => [r * s, y * s];
  turned(
    m,
    c,
    [p(0, 0.03), p(0.055, 0.032), p(0.088, 0.055), p(0.096, 0.085), p(0.084, 0.115), p(0.076, 0.128), p(0.09, 0.14), p(0.092, 0.147), p(0.078, 0.147), p(0.072, 0.132), p(0, 0.13)], // prettier-ignore
    bronze,
    36,
  );
  for (let k = 0; k < 3; k++) {
    const a = k * 2.094 + 1.57,
      o = (r: number, y: number): Vec3 => add(c, [Math.cos(a) * r * s, y * s, Math.sin(a) * r * s]);
    m.tube([o(0.06, 0.05), o(0.083, 0.03), o(0.074, 0.012), o(0.08, 0)], [0.019 * s, 0.017 * s, 0.01 * s, 0.013 * s], 10, bronze);
  }
  for (const g of [-1, 1])
    m.tube(
      [
        [0.08, 0.105],
        [0.112, 0.115],
        [0.118, 0.16],
        [0.1, 0.172],
        [0.086, 0.142],
      ].map(([x, y]) => add(c, [g * x * s, y * s, 0])),
      new Array(5).fill(0.0065 * s),
      8,
      bronze,
    );
  if (lid) {
    turned(m, c, [p(0.082, 0.146), p(0.08, 0.158), p(0.055, 0.186), p(0.02, 0.198), p(0.012, 0.204), p(0.02, 0.216), p(0.014, 0.23), p(0, 0.238)], bronze, 30); // prettier-ignore
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * 6.2832;
      m.box(add(c, [Math.cos(a) * 0.069 * s, 0.172 * s, Math.sin(a) * 0.069 * s]), [0.006 * s, 0.0015, 0.012 * s], quat(-a, UP), {
        color: [0.01, 0.008, 0.006],
        mat: WOOD,
        bevel: 0,
      });
    }
    return;
  }
  turned(m, c, [p(0.075, 0.136), p(0.04, 0.142), p(0, 0.144)], { color: [0.42, 0.4, 0.37], mat: MAT.SOIL }, 24);
  for (const [x, z, h] of [
    [-0.018, 0.004, 0.19],
    [0.004, -0.012, 0.165],
    [0.02, 0.01, 0.2],
  ]) {
    const foot = add(c, [x * s, 0.14 * s, z * s]),
      top = add(foot, [x * 0.3, h, z * 0.3]);
    m.tube([foot, top], [0.0016, 0.0016], 5, { color: [0.2, 0.1, 0.045], mat: WOOD });
    m.tube([top, mad(top, UP, 0.005)], [0.0021, 0.0016], 5, { color: [1, 0.32, 0.07], mat: WOOD | EMISSIVE });
  }
}
/** A petal from p towards `dir`, bent back towards its tip, l long and w wide, its hollow side facing `n`; seen from both sides */
function petal(m: Mesh, p: Vec3, dir: Vec3, n: Vec3, l: number, w: number, style: { color: Vec3; mat: number }) {
  const side = norm(cross(dir, n));
  sheet(
    m,
    4,
    6,
    (u, v) => {
      const x = (u * 2 - 1) * w * Math.sin(Math.PI * Math.min(0.98, 0.1 + 0.88 * v ** 0.8)) ** 0.75;
      return add(mad(mad(p, dir, l * v), side, x), mul(n, (x * x) / w / 1.6 - l * 0.22 * v * v + l * 0.1 * v));
    },
    (_, v) => mul(style.color, 0.65 + 0.45 * v),
    style.mat,
    [0.1, 0.1],
  );
}
/** Gilt lotus in a bronze vase, as it stands before a Buddha: a flower, a bud and leaves */
function lotus(m: Mesh, c: Vec3, s: number, turn: number) {
  const p = (r: number, y: number): Vec2 => [r * s, y * s];
  turned(m, c, [p(0, 0), p(0.045, 0), p(0.047, 0.008), p(0.026, 0.024), p(0.022, 0.04), p(0.05, 0.075), p(0.052, 0.105), p(0.026, 0.145), p(0.02, 0.175), p(0.038, 0.205), p(0.034, 0.206), p(0.012, 0.18), p(0, 0.18)], bronze, 28); // prettier-ignore
  const stem = (a: number, out: number, h: number) => {
    const top = add(c, [Math.cos(a) * out * s, h * s, Math.sin(a) * out * s]);
    m.tube([add(c, [0, 0.17 * s, 0]), add(c, [Math.cos(a) * out * 0.35 * s, lerp(0.17, h, 0.6) * s, Math.sin(a) * out * 0.35 * s]), top], [0.0042 * s, 0.0036 * s, 0.003 * s], 7, gilt); // prettier-ignore
    return top;
  };
  const flower = stem(turn, 0.03, 0.47);
  for (const [n, tilt, l] of [
    [9, 0.35, 0.082],
    [8, 0.85, 0.08],
    [6, 1.25, 0.07],
  ])
    for (let k = 0; k < n; k++) {
      const a = ((k + (n % 2) * 0.5) / n) * 2 * Math.PI,
        o: Vec3 = [Math.cos(a), 0, Math.sin(a)];
      petal(m, add(flower, mul(o, 0.008 * s)), norm(add(mul(o, Math.cos(tilt)), mul(UP, Math.sin(tilt)))), norm(add(mul(o, -Math.sin(tilt)), mul(UP, Math.cos(tilt)))), l * s, 0.024 * s, gilt); // prettier-ignore
    }
  const bud = stem(turn + 2.3, 0.1, 0.4);
  turned(m, bud, [p(0, 0), p(0.014, 0.008), p(0.02, 0.026), p(0.013, 0.05), p(0, 0.068)], gilt, 14);
  for (const [a, out, h, R] of [
    [turn + 1.1, 0.11, 0.3, 0.06],
    [turn + 3.6, 0.12, 0.26, 0.068],
    [turn + 5.0, 0.09, 0.35, 0.05],
  ]) {
    const top = stem(a, out, h);
    sheet(
      m,
      24,
      5,
      (u, v) => {
        const b = -u * 2 * Math.PI,
          r = R * s * v * (1 + 0.05 * Math.sin(b * 5));
        return add(top, [Math.cos(b) * r, s * (0.02 * v * v + 0.008 * v * Math.sin(b * 5 + a)), Math.sin(b) * r]);
      },
      (_, v) => mul(gilt.color, 0.55 + 0.4 * v),
      gilt.mat,
      [0.2, 0.1],
    );
  }
}
/** A singing bowl on its cushion, and the stick to strike it */
function bowl(m: Mesh, c: Vec3, R: number, silk: Vec3) {
  turned(
    m,
    c,
    [
      [0, 0],
      [R * 0.95, 0.002],
      [R * 1.12, R * 0.17],
      [R * 1.02, R * 0.36],
      [R * 0.5, R * 0.4],
      [0, R * 0.38],
    ],
    { color: silk, mat: MAT.CLOTH },
    32,
  );
  const b = add(c, [0, R * 0.38, 0]);
  turned(
    m,
    b,
    [
      [0, 0],
      [R * 0.45, 0.002],
      [R * 0.82, R * 0.28],
      [R * 0.9, R * 0.7],
      [R * 0.86, R * 1.05],
      [R * 0.93, R * 1.12],
      [R * 0.92, R * 1.15],
      [R * 0.8, R * 1.1],
      [R * 0.82, R * 0.7],
      [R * 0.7, R * 0.3],
      [0, R * 0.12],
    ],
    { color: [0.5, 0.36, 0.14], mat: WOOD | METAL },
    40,
  );
  const from = add(c, [R * 1.35, 0.012, R * 0.8]),
    to = add(c, [R * 0.7, 0.012, R * 1.75]);
  m.tube([from, to], [0.006, 0.005], 8, { color: TEAK, mat: WOOD });
  m.tube([mad(from, sub(to, from), -0.02), mad(from, sub(to, from), 0.42)], [0.0105, 0.0095], 10, { color: RED, mat: MAT.CLOTH });
}
/** The wooden fish that keeps time with the chanting: a hollow round body with a slit for its mouth, scales, a handle of two tails; its beater */
function woodenFish(m: Mesh, c: Vec3, R: number) {
  cushion(m, c, R * 1.35, [0.26, 0.09, 0.04], 5, 0.2);
  const at = add(c, [0, 0.075 + R * 0.72, 0]),
    red: Vec3 = [0.24, 0.05, 0.025],
    body = (u: number, v: number): Vec3 => {
      const a = -u * 2 * Math.PI,
        b = v * Math.PI,
        x = Math.sin(b) * Math.cos(a),
        z = Math.sin(b) * Math.sin(a),
        y = Math.cos(b),
        // the mouth: a groove round the front, wide in the middle
        cut = z > -0.2 ? Math.exp(-(((y + 0.24) / 0.055) ** 2)) * sstep(-0.2, 0.25, z) : 0,
        scale = 0.012 * Math.max(0, Math.sin(a * 14) * Math.sin(b * 16)) * sstep(0.1, -0.4, z);
      return add(at, mul([x * 1.08, y * 0.82, z], R * (1 - 0.2 * cut + scale)));
    };
  sheet(
    m,
    72,
    44,
    body,
    (u, v) => {
      const b = v * Math.PI,
        z = -Math.sin(b) * Math.sin(u * 2 * Math.PI),
        dark = Math.exp(-(((Math.cos(b) + 0.24) / 0.05) ** 2)) * sstep(-0.1, 0.25, z);
      return mul(red, 1 - 0.93 * dark);
    },
    WOOD | SKIN,
    [1, 1],
    false,
  );
  for (const s of [-1, 1]) {
    m.tube([add(at, [s * R * 0.5, R * 0.6, 0]), add(at, [s * R * 0.42, R * 0.98, 0]), add(at, [0, R * 1.12, 0])], [R * 0.15, R * 0.13, R * 0.1], 12, { color: mul(red, 1.1), mat: WOOD | SKIN }); // prettier-ignore
    turned(m, add(at, [s * R * 0.62, R * 0.12, R * 0.78]), [[0.017, -0.01], [0.015, 0.006], [0, 0.01]], { ...gilt, q: quat(Math.PI / 2, X) }, 14); // prettier-ignore
  }
  const a = add(c, [-R * 1.1, 0.1, R * 1.25]),
    b = add(c, [R * 0.85, 0.105, R * 1.45]);
  m.tube([a, b], [0.007, 0.006], 8, { color: TEAK, mat: WOOD });
  turned(m, a, [[0, -0.032], [0.02, -0.024], [0.029, 0], [0.022, 0.024], [0, 0.032]], { color: RED, mat: MAT.CLOTH }, 18); // prettier-ignore
}
/** A standing lamp: a frame of lacquer papered on its four sides, a flame low inside */
function paperLamp(m: Mesh, c: Vec3, w: number, high: number) {
  const y0 = 0.09;
  board(m, add(c, [0, 0.014, 0]), [w + 0.016, 0.014, w + 0.016], LACQUER);
  board(m, add(c, [0, y0 - 0.006, 0]), [w, 0.007, w], LACQUER);
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) board(m, add(c, [s * w, high / 2, t * w]), [0.008, high / 2, 0.008], LACQUER, undefined, 0.002);
    for (const y of [y0 + 0.004, high * 0.52, high - 0.01]) {
      board(m, add(c, [s * w, y, 0]), [0.006, 0.006, w], LACQUER, undefined, 0.002);
      board(m, add(c, [0, y, s * w]), [w, 0.006, 0.006], LACQUER, undefined, 0.002);
    }
  }
  for (let k = 0; k < 4; k++) {
    const q = (k * Math.PI) / 2,
      [C, S] = [Math.cos(q), Math.sin(q)];
    sheet(
      m,
      8,
      14,
      (u, v) => {
        const x = (u * 2 - 1) * (w - 0.004),
          z = w - 0.002;
        return add(c, [C * x + S * z, lerp(y0, high - 0.012, v), -S * x + C * z]);
      },
      (u, v) => {
        const d = Math.hypot((u - 0.5) * 0.9, (v - 0.3) * 1.5);
        return mix3([0.98, 0.72, 0.36], [0.42, 0.17, 0.045], Math.min(1, d * 1.5));
      },
      WOOD | EMISSIVE,
      [1, 1],
      false,
    );
  }
  ring(m, add(c, [0, high + 0.04, 0]), 0.045, 0.004, 0, iron);
}

/** The scriptures: shelves full of boxes, books and scrolls over a row of drawers, and a low desk where one lies open, unrolled to the floor */
function library(m: Mesh, r: RNG): Box[] {
  const W = 1.02,
    D = 0.22,
    H = 1.84,
    zc = 0.03 + D,
    wood = TEAK,
    shelves = [0.42, 0.79, 1.13, 1.46];
  board(m, [0, H / 2, 0.035], [W, H / 2 - 0.02, 0.008], mul(wood, 0.45));
  board(m, [0, 0.045, zc], [W + 0.02, 0.045, D + 0.012], mul(wood, 0.75), undefined, 0.01);
  board(m, [0, H, zc], [W + 0.05, 0.022, D + 0.035], mul(wood, 1.15), undefined, 0.01);
  board(m, [0, H - 0.05, zc + D - 0.012], [W, 0.03, 0.012], wood);
  const bays = [-W, -W / 3, W / 3, W];
  for (const x of bays)
    for (const z of [zc - D + 0.025, zc + D - 0.022]) board(m, [x, H / 2, z], [0.023, H / 2 - 0.01, 0.022], wood, undefined, 0.006);
  for (const y of shelves) {
    board(m, [0, y - 0.011, zc - 0.005], [W - 0.01, 0.011, D - 0.02], mul(wood, 1.05));
    for (const x of bays) for (const s of [-1, 1]) if (Math.abs(x + s * 0.045) < W) m.box([x + s * 0.034, y - 0.034, zc + D - 0.018], [0.012, 0.012, 0.007], quat(0.785, Z), { color: mul(wood, 0.8), mat: WOOD, bevel: 0.002 }); // prettier-ignore
  }
  // iron at the corners
  for (const s of [-1, 1])
    for (const y of [0.13, 0.4, 1.7]) m.box([s * W, y, zc + D + 0.001], [0.026, 0.02, 0.0025], undefined, { ...iron, bevel: 0.001 });
  for (let b = 0; b < 3; b++) {
    const x0 = bays[b] + 0.03,
      x1 = bays[b + 1] - 0.03,
      cx = (x0 + x1) / 2,
      hw = (x1 - x0) / 2;
    // two drawers, each with a plate, a ring and nails
    for (const s of [-1, 1]) {
      const x = cx + s * (hw / 2 + 0.002),
        w = hw / 2 - 0.006;
      board(m, [x, 0.245, zc + D - 0.02], [w, 0.135, 0.014], mul(wood, r.r(1.15, 1.5)));
      board(m, [x, 0.245, zc + D - 0.008], [w - 0.022, 0.113, 0.005], mul(wood, r.r(1.0, 1.25)), undefined, 0.004);
      m.lathe([x, 0.255, zc + D - 0.003], [[0.024, 0], [0.022, 0.003], [0.006, 0.0045], [0, 0.009]], 18, { ...iron, q: quat(Math.PI / 2, X) }); // prettier-ignore
      ring(m, [x, 0.236, zc + D + 0.007], 0.019, 0.0028, 2, iron);
    }
    // boxes, books and scrolls, each bay its own mixture
    shelves.forEach((y, row) => {
      const z = zc - 0.005,
        kind = (row + b * 2) % 3;
      if (kind === 0) {
        const n = 2;
        for (let k = 0; k < n; k++) {
          const w = hw / n - 0.014,
            h = r.r(0.055, 0.085),
            x = x0 + (k * 2 + 1) * (hw / n),
            red = r.f() < 0.4;
          sutraBox(
            m,
            [x, y, z + r.r(-0.01, 0.015)],
            [w, h, 0.14],
            red ? mul(RED, 0.8) : LACQUER,
            red ? [0.5, 0.36, 0.12] : [0.42, 0.06, 0.035],
          );
          if (h < 0.072 && row < 3) books(m, [x, y + h * 2 + 0.006, z], 3, r, 0.05, 0.115);
        }
      } else if (kind === 1) {
        for (let k = 0; k < 4; k++)
          books(m, [x0 + 0.075 + k * ((2 * hw - 0.15) / 3), y, z + r.r(-0.01, 0.03)], 4 + Math.floor(r.f() * 6), r);
      } else {
        // scrolls in a heap, their ends to the front
        const R = 0.03,
          n = Math.floor((2 * hw) / (R * 2.04));
        for (let up = 0; up < 3; up++)
          for (let k = 0; k < n - up; k++) {
            if (up === 2 && r.f() < 0.45) continue;
            scrollRoll(
              m,
              [x0 + R + 0.008 + (k + up / 2) * R * 2.04, y + R + up * R * 1.76, z + r.r(-0.012, 0.022)],
              0.145,
              R * r.r(0.9, 0.99),
              quat(Math.PI / 2, X),
              mul(CLOTHS[Math.floor(r.f() * 5)], r.r(0.8, 1.4)),
              mul(CLOTHS[Math.floor(r.f() * 5)], 1.6),
            );
          }
      }
    });
  }
  sutraBox(m, [-0.6, H + 0.022, zc], [0.26, 0.07, 0.13], LACQUER, [0.45, 0.08, 0.04]);
  books(m, [0.05, H + 0.022, zc + 0.02], 7, r, 0.06, 0.13);
  for (const [x, y, t] of [
    [0.52, 0.036, 0.1],
    [0.52, 0.036, 0.36],
    [0.53, 0.1, 0.22],
  ])
    scrollRoll(
      m,
      [x, H + 0.022 + y, zc + t - 0.22],
      0.19,
      0.035,
      quat(Math.PI / 2, Z),
      mul(CLOTHS[(y > 0.05 ? 1 : 0) + (t > 0.3 ? 3 : 0)], 1.2),
      [0.6, 0.5, 0.3],
    );
  // the desk
  const z = 0.98,
    T = 0.31,
    hw = 0.5,
    hd = 0.2;
  board(m, [0, T - 0.015, z], [hw, 0.015, hd], mul(wood, 1.1), undefined, 0.006);
  for (const s of [-1, 1]) {
    board(m, [s * (hw - 0.075), T / 2 - 0.02, z], [0.014, T / 2 - 0.02, hd - 0.035], wood);
    board(m, [s * (hw - 0.075), 0.014, z], [0.02, 0.014, hd - 0.01], mul(wood, 0.85), undefined, 0.006);
    board(m, [0, T - 0.05, z + s * (hd - 0.045)], [hw - 0.09, 0.02, 0.008], mul(wood, 0.9));
  }
  board(m, [0, 0.12, z], [hw - 0.075, 0.018, 0.009], mul(wood, 0.8));
  // the scroll: from its roll on the desk over the edge, down and out along the floor to the other roll. d: how far along it
  const ROLL = 0.02,
    S0 = -0.3,
    over = hw + 0.012 - S0,
    drop = T - 0.016,
    long = over + drop + 0.42,
    half = 0.125,
    along = (d: number): [Vec2, Vec2] => {
      // rounded where it bends over the edge and where it meets the floor
      const R = 0.02,
        a = over - R,
        b = a + (R * Math.PI) / 2,
        c = b + drop - 2 * R,
        e = c + (R * Math.PI) / 2;
      if (d < a)
        return [
          [S0 + d, T + 0.0015],
          [0, 1],
        ];
      if (d < b) {
        const t = (d - a) / R;
        return [
          [S0 + a + Math.sin(t) * R, T + 0.0015 - R + Math.cos(t) * R],
          [Math.sin(t), Math.cos(t)],
        ];
      }
      if (d < c)
        return [
          [S0 + over, T + 0.0015 - R - (d - b)],
          [1, 0],
        ];
      if (d < e) {
        const t = (d - c) / R;
        return [
          [S0 + over + R - Math.cos(t) * R, T + 0.0015 - R - (c - b) - Math.sin(t) * R],
          [Math.cos(t), Math.sin(t)],
        ];
      }
      return [
        [S0 + over + R + (d - e), T + 0.0015 - 2 * R - (c - b)],
        [0, 1],
      ];
    },
    cz = z + 0.035,
    on = (d: number, y: number, lift: number): Vec3 => {
      const [p, n] = along(d);
      return [p[0] + n[0] * lift, p[1] + n[1] * lift + 0.003 * vnoise(d * 9, y * 9, 2) * (n[1] > 0.9 ? 1 : 0) + 0.003, cz + y];
    };
  sheet(
    m,
    110,
    4,
    (u, v) => on(u * long, (0.5 - v) * -2 * half, 0),
    (u, v) => mul(PAPER, (Math.abs(v - 0.5) > 0.4 ? 0.7 : 1) * (0.95 + 0.07 * vnoise(u * 20, v * 5, 1))),
    MAT.CLOTH,
    [long * 3, half * 6],
  );
  writing(
    m,
    (x, y) => on(0.05 + x, y - half + 0.022, 0.0022),
    x => {
      const n = along(0.05 + x)[1];
      return [n[0], n[1], 0];
    },
    long - 0.12,
    half * 2 - 0.044,
    0.0165,
    7,
  );
  const lie = quat(Math.PI / 2, X);
  scrollRoll(m, [S0 - 0.004, T + ROLL + 0.002, cz], half, ROLL + 0.004, lie, mul(PAPER, 0.9), PAPER);
  const last = along(long)[0];
  scrollRoll(m, [last[0], last[1] + 0.028, cz], half, 0.03, lie, [0.08, 0.12, 0.2], [0.5, 0.36, 0.12]);
  // what one writes with: the ink stone with ink in its hollow, a stick of ink, brushes on their rest, water; a book on the floor beside
  m.box([-0.41, T + 0.01, z + 0.06], [0.036, 0.01, 0.058], undefined, { color: [0.045, 0.045, 0.05], mat: MAT.ROCK, bevel: 0.004 });
  m.box([-0.41, T + 0.0204, z + 0.045], [0.026, 0.0006, 0.034], undefined, {
    color: [0.012, 0.012, 0.014],
    mat: WOOD | METAL | SKIN,
    bevel: 0,
  });
  board(m, [-0.355, T + 0.006, z + 0.075], [0.007, 0.006, 0.03], [0.03, 0.026, 0.026], quat(0.2, UP), 0.002);
  turned(m, [-0.42, T, z - 0.12], [[0, 0], [0.017, 0], [0.026, 0.014], [0.024, 0.03], [0.009, 0.038], [0.009, 0.043], [0, 0.04]], { color: [0.3, 0.42, 0.5], mat: WOOD | SKIN }, 22); // prettier-ignore
  for (const [x, t] of [
    [0.1, 0],
    [0.16, 0.18],
  ]) {
    const a: Vec3 = [x - 0.11, T + 0.018, z - 0.135 + t * 0.12],
      b: Vec3 = [x + 0.1, T + 0.008, z - 0.15 + t * 0.2],
      d = norm(sub(b, a));
    m.tube([a, b], [0.0042, 0.0046], 8, { color: [0.42, 0.3, 0.14], mat: WOOD });
    m.tube([a, mad(a, d, -0.012), mad(a, d, -0.03), mad(a, d, -0.045)], [0.0045, 0.0062, 0.0048, 0.0006], 8, {
      color: INK,
      mat: WOOD | SKIN,
    });
  }
  board(m, [0.03, T + 0.007, z - 0.13], [0.008, 0.007, 0.03], LACQUER, undefined, 0.003);
  books(m, [-0.74, 0, z + 0.02], 6, r, 0.065, 0.14);
  books(m, [-0.76, 0, z - 0.32], 9, r, 0.065, 0.14);
  cushion(m, [0, 0, z + 0.52], 0.28, [0.3, 0.05, 0.045], 3, 0.06);
  paperLamp(m, [-1.05, 0, z + 0.05], 0.105, 0.62);
  return [box([0, H / 2, zc], [W + 0.03, H / 2, D + 0.03]), box([0, T / 2, z], [hw, T / 2, hd])];
}

/** Straw mats, three side by side, their edges bound in dark cloth */
function mats(m: Mesh, x0: number, x1: number, z0: number, z1: number, n: number) {
  const w = (x1 - x0) / n;
  for (let k = 0; k < n; k++) {
    const a = x0 + k * w + 0.002,
      b = a + w - 0.004,
      bind = 0.032;
    sheet(
      m,
      16,
      24,
      (u, v) => [lerp(a, b, u), 0.017 + 0.0012 * vnoise(u * 3 + k * 7, v * 5, 3), lerp(z0, z1, v)],
      (u, v) => {
        const at = Math.min(u, 1 - u) * (b - a),
          worn = 0.86 + 0.2 * vnoise(u * 4 + k * 5, v * 6, 2);
        return at < 0.001 ? [0, 0, 0] : mul([0.5, 0.42, 0.2], worn * (0.93 + 0.1 * vnoise(k * 9, 1, 1)));
      },
      MAT.CLOTH,
      [(b - a) * 5, (z1 - z0) * 14],
    );
    for (const x of [a + bind / 2, b - bind / 2])
      m.box([x, 0.0102, (z0 + z1) / 2], [bind / 2, 0.0092, (z1 - z0) / 2], undefined, {
        color: [0.03, 0.045, 0.04],
        mat: MAT.CLOTH,
        bevel: 0.003,
        uvScale: 9,
      });
    for (const z of [z0, z1])
      m.box([(a + b) / 2, 0.0085, z], [(b - a) / 2 - bind, 0.008, 0.002], undefined, {
        color: [0.36, 0.29, 0.13],
        mat: MAT.STRAW,
        bevel: 0,
      });
  }
}
/** A place to sit still: three cushions on straw mats, before a low table with incense and a twig; the singing bowl and the wooden fish beside it */
function meditation(m: Mesh): Box[] {
  mats(m, -1.29, 1.29, 0.09, 1.5, 3);
  const y = 0.018;
  for (const x of [-0.85, 0, 0.85]) {
    cushion(m, [x, y, 1.12], 0.31, [0.075, 0.12, 0.3], 20 + x * 7, x * 0.05);
    zafu(m, [x + 0.01, y + 0.068, 1.1], 0.175, [0.24, 0.17, 0.11], 3 + x);
  }
  table(m, [0, y, 0.34], 0.56, 0.33, 0.17, LACQUER);
  const t = y + 0.33;
  burner(m, [0, t, 0.36], 0.95, false);
  sprigs(m, [0.36, t, 0.33], 77);
  candle(m, [-0.36, t, 0.33], 0.2);
  books(m, [-0.18, t, 0.36], 2, new RNG(4), 0.05, 0.11);
  bowl(m, [-0.95, y, 0.42], 0.13, [0.36, 0.05, 0.035]);
  woodenFish(m, [0.88, y, 0.52], 0.15);
  paperLamp(m, [1.17, y, 0.21], 0.09, 0.56);
  return [box([0, t / 2, 0.34], [0.56, t / 2, 0.17])];
}

/** A cloth of brocade that hangs in a point over the front of a table: gold diamonds on red, a gold hem */
function altarCloth(m: Mesh, c: Vec3, hw: number, long: number, size = 0.062) {
  sheet(
    m,
    72,
    36,
    (u, v) => {
      const x = (u * 2 - 1) * hw,
        reach = long * (1 - 0.94 * Math.abs(u * 2 - 1));
      return add(c, [x, -v * reach, 0.004 + 0.006 * v * Math.sin(u * 26)]);
    },
    (u, v) => {
      const x = (u * 2 - 1) * hw,
        y = v * long * (1 - 0.94 * Math.abs(u * 2 - 1)),
        hem = v > 0.93 || y > long * (1 - 0.94 * Math.abs(u * 2 - 1)) - 0.014,
        a = Math.abs(((x / size + 0.5 + 20) % 1) - 0.5) + Math.abs(((y / size + 20) % 1) - 0.5);
      return hem || (a > 0.4 && a < 0.56) || a < 0.13 ? [0.56, 0.38, 0.12] : [0.3, 0.028, 0.03];
    },
    MAT.CLOTH,
    [hw * 12, long * 12],
  );
}
/** The household shrine: a cabinet of black lacquer with gilt inside, its folding doors open, a small Buddha among gilt pillars; before it a table with
 *  its cloth, lotus, candles and incense */
function shrine(m: Mesh): Box[] {
  const W = 0.56,
    D = 0.3,
    zc = 0.03 + D,
    f = zc + D,
    Y = 0.52,
    TOP = 1.5;
  // the lower part: a plinth, a frame, two sliding doors with gilt pulls
  board(m, [0, 0.035, zc + 0.01], [W + 0.03, 0.035, D + 0.02], LACQUER, undefined, 0.01);
  board(m, [0, 0.27, zc - 0.01], [W, 0.2, D - 0.01], mul(LACQUER, 0.8));
  board(m, [0, Y - 0.025, zc + 0.012], [W + 0.035, 0.025, D + 0.025], LACQUER, undefined, 0.01);
  line(m, [0, Y - 0.025, zc + 0.012], [W + 0.0365, 0.0035, D + 0.0265]);
  line(m, [0, 0.075, zc + 0.002], [W + 0.004, 0.003, D + 0.004]);
  for (const s of [-1, 1]) {
    board(m, [s * (W - 0.02), 0.27, f - 0.012], [0.022, 0.2, 0.016], LACQUER);
    board(m, [s * 0.265, 0.275, f - 0.016 - (s > 0 ? 0.008 : 0)], [0.262, 0.175, 0.008], [0.045, 0.028, 0.024]);
    for (const t of [-1, 1]) {
      line(m, [s * 0.265, 0.275 + t * 0.14, f - 0.0072 - (s > 0 ? 0.008 : 0)], [0.225, 0.0016, 0.0012]);
      line(m, [s * 0.265 + t * 0.225, 0.275, f - 0.0072 - (s > 0 ? 0.008 : 0)], [0.0016, 0.14, 0.0012]);
    }
    m.lathe([s * 0.085, 0.28, f - 0.008], [[0.019, 0], [0.018, 0.003], [0.013, 0.003], [0.011, 0.0005], [0, 0.0005]], 18, { ...gilt, q: quat(Math.PI / 2, X) }); // prettier-ignore
  }
  // the upper part: sides and back, gilt within
  board(m, [0, (Y + TOP) / 2, 0.045], [W - 0.02, (TOP - Y) / 2, 0.012], LACQUER);
  for (let k = 0; k < 7; k++)
    m.box([-0.45 + k * 0.15, (Y + TOP) / 2, 0.0605], [0.0745, (TOP - Y) / 2 - 0.004, 0.003], undefined, { ...gilt, color: mul(gilt.color, 0.62 + 0.09 * (k % 3)), bevel: 0.0015 }); // prettier-ignore
  for (const s of [-1, 1]) {
    board(m, [s * (W - 0.018), (Y + TOP) / 2, zc], [0.018, (TOP - Y) / 2, D - 0.01], LACQUER);
    m.box([s * (W - 0.0385), (Y + TOP) / 2, zc], [0.0025, (TOP - Y) / 2 - 0.004, D - 0.03], undefined, {
      ...gilt,
      color: mul(gilt.color, 0.6),
      bevel: 0.001,
    });
    // pillars with a foot and a capital, a small lantern beside each
    for (const [x, z] of [
      [0.47, f - 0.04],
      [0.36, 0.13],
    ])
      turned(m, [s * x, Y, z], [[0.027, 0], [0.027, 0.012], [0.019, 0.022], [0.0155, 0.034], [0.0155, 0.8], [0.02, 0.812], [0.017, 0.822], [0.027, 0.845], [0.027, TOP - Y - 0.03]], gilt, 20); // prettier-ignore
    const lamp: Vec3 = [s * 0.35, TOP - 0.22, f - 0.13];
    m.tube([[lamp[0], TOP - 0.05, lamp[2]], add(lamp, [0, 0.055, 0])], [0.0018, 0.0018], 5, gilt);
    turned(m, lamp, [[0, -0.05], [0.012, -0.045], [0.008, -0.034], [0.026, -0.03], [0.026, 0.012], [0.042, 0.018], [0.03, 0.03], [0.01, 0.042], [0, 0.056]], gilt, 6); // prettier-ignore
    turned(m, lamp, [[0.0268, -0.026], [0.0272, -0.01], [0.0268, 0.008]], { color: [1, 0.6, 0.22], mat: WOOD | EMISSIVE }, 18); // prettier-ignore
    // the doors, each of two leaves folded back: black outside, panels and a lattice within
    const hinge: Vec3 = [s * (W + 0.002), (Y + TOP) / 2, f];
    let at = hinge;
    for (const [turn, w] of [
      [s * 0.5, 0.125],
      [s * 1.15, 0.125],
    ]) {
      // a leaf goes on from its hinge, outwards and to the front
      const d: Vec3 = [Math.sin(turn), 0, Math.cos(turn)],
        q = quat(Math.atan2(-d[2], d[0]), UP),
        inside: Vec3 = norm(cross(d, UP)), // towards the middle for one side, away for the other
        n = mul(inside, s > 0 ? -1 : 1),
        c = mad(at, d, w),
        h = (TOP - Y) / 2 - 0.012;
      board(m, c, [w - 0.003, h, 0.007], LACQUER, q, 0.003);
      for (const g of [-1, 1]) {
        const o = mad(c, n, g * 0.0085);
        if (g > 0)
          m.box(add(o, [0, -h * 0.36, 0]), [w - 0.022, h * 0.56, 0.0015], q, { ...gilt, color: mul(gilt.color, 0.7), bevel: 0.0005 });
        for (const t of [-1, -0.36 + 0.6, 1]) line(m, add(o, [0, t * (h - 0.014), 0]), [w - 0.014, 0.004, 0.0022], q);
        for (const t of [-1, 1]) line(m, mad(o, d, t * (w - 0.014)), [0.004, h - 0.014, 0.0022], q);
        for (let k = -3; k <= 3; k++) line(m, add(mad(o, d, (k / 4) * (w - 0.014)), [0, h * 0.62, 0]), [0.0014, h * 0.36, 0.0014], q);
        for (let k = 1; k < 5; k++) line(m, add(o, [0, h * (0.26 + k * 0.147), 0]), [w - 0.016, 0.0014, 0.0014], q);
      }
      at = mad(c, d, w);
    }
  }
  // a frieze of carved clouds under the lintel, and the crown in steps
  board(m, [0, TOP - 0.025, f - 0.03], [W - 0.03, 0.022, 0.014], LACQUER);
  for (let k = -4; k <= 4; k++)
    for (const s of [-1, 1]) {
      const pts: Vec3[] = [];
      for (let i = 0; i <= 18; i++) {
        const a = (i / 18) * 8.6,
          R = 0.03 * (1 - i / 21);
        pts.push([k * 0.108 + s * (0.026 + Math.cos(a) * R), TOP - 0.072 - 0.012 * Math.cos(k) + Math.sin(a) * R, f - 0.026]);
      }
      m.tube(pts, pts.map((_, i) => 0.0055 * (1 - i / 34)), 6, gilt); // prettier-ignore
    }
  [
    [0.02, 0.022],
    [0.05, 0.02],
    [0.085, 0.026],
  ].reduce((y, [out, h], k) => {
    board(m, [0, y + h, zc + out / 2], [W + out, h, D + out / 2], k === 1 ? RED : LACQUER, undefined, 0.008);
    line(m, [0, y + 0.003, zc + out / 2], [W + out + 0.001, 0.0022, D + out / 2 + 0.001]);
    return y + h * 2;
  }, TOP);
  // the steps inside and who sits on them
  board(m, [0, Y + 0.02, 0.27], [0.33, 0.02, 0.19], RED, undefined, 0.005);
  line(m, [0, Y + 0.036, 0.27], [0.331, 0.0025, 0.191]);
  buddha(m, [0, Y + 0.04, 0.25], 0, 0.47, 2);
  // the table before it
  const z = 0.86,
    T = 0.44;
  table(m, [0, 0, z], 0.44, T, 0.15, RED);
  altarCloth(m, [0, T - 0.002, z + 0.152], 0.34, 0.3);
  burner(m, [0, T, z + 0.02], 0.62, true);
  for (const s of [-1, 1]) {
    candle(m, [s * 0.2, T, z + 0.03], 0.15);
    lotus(m, [s * 0.35, T, z], 0.62, s > 0 ? 0.6 : 2.6);
  }
  cushion(m, [0, 0, 1.36], 0.33, [0.34, 0.045, 0.05], 9, 0.04);
  bowl(m, [0.55, 0, 1.2], 0.085, [0.1, 0.12, 0.24]);
  return [box([0, 0.85, zc], [W + 0.06, 0.85, D + 0.06]), box([0, T / 2, z], [0.44, T / 2, 0.15])];
}

/** The great bell in its frame, and the beam on ropes that strikes it */
function greatBell(m: Mesh): Box[] {
  const z = 0.82,
    FOOT = 0.72,
    metal = { color: [0.15, 0.17, 0.12] as Vec3, mat: MAT.PLASTER | METAL | TRIPLANAR },
    // its outline from the lip up: radius over height
    outline: Vec2[] = [
      [0.33, 0],
      [0.345, 0.012],
      [0.345, 0.05],
      [0.328, 0.062],
      [0.32, 0.11],
      [0.322, 0.116],
      [0.322, 0.128],
      [0.316, 0.134],
      [0.3, 0.3],
      [0.304, 0.306],
      [0.304, 0.318],
      [0.301, 0.324],
      [0.304, 0.33],
      [0.304, 0.342],
      [0.298, 0.348],
      [0.284, 0.54],
      [0.288, 0.546],
      [0.288, 0.558],
      [0.282, 0.564],
      [0.268, 0.72],
      [0.272, 0.727],
      [0.27, 0.742],
      [0.24, 0.785],
      [0.16, 0.822],
      [0.07, 0.836],
      [0, 0.838],
    ],
    c: Vec3 = [0, FOOT, z],
    radius = (y: number) => {
      const k = outline.findIndex(p => p[1] > y),
        [a, b] = [outline[k - 1], outline[k]];
      return lerp(a[0], b[0], (y - a[1]) / (b[1] - a[1]));
    };
  turned(m, c, outline, metal, 64);
  turned(m, c, [[0.33, 0], [0.285, 0.004], [0.27, 0.2], [0.25, 0.6], [0, 0.75]].reverse() as Vec2[], { ...metal, color: mul(metal.color, 0.35) }, 48); // prettier-ignore
  // straps from top to bottom in pairs, and between them near the top fields of bosses
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    for (const o of [-0.075, 0.075])
      m.tube(
        Array.from({ length: 12 }, (_, i): Vec3 => {
          const y = 0.135 + (i / 11) * 0.585,
            r = radius(y) + 0.001;
          return add(c, [Math.sin(a + o) * r, y, Math.cos(a + o) * r]);
        }),
        new Array(12).fill(0.0045),
        6,
        metal,
      );
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 3; j++) {
        const b = a + Math.PI / 4 + (i - 1.5) * 0.27,
          y = 0.595 + j * 0.043,
          out: Vec3 = [Math.sin(b), 0, Math.cos(b)],
          q = quat(b, UP);
        const part = new Mesh();
        turned(part, [0, 0, 0], [[0.0155, 0], [0.015, 0.005], [0.0085, 0.008], [0.0105, 0.016], [0.007, 0.023], [0, 0.025]], { ...metal, q: quat(Math.PI / 2, X) }, 12); // prettier-ignore
        put(m, part, add(c, add(mul(out, radius(y) - 0.002), [0, y, 0])), q);
      }
    // where the beam strikes: a lotus, front and back
    if (k % 2) continue;
    const out: Vec3 = [Math.sin(a), 0, Math.cos(a)],
      seat = add(c, add(mul(out, radius(0.224) + 0.001), [0, 0.224, 0])),
      side: Vec3 = [Math.cos(a), 0, -Math.sin(a)];
    for (let i = 0; i < 10; i++) {
      const b = (i / 10) * 2 * Math.PI,
        d = add(mul(side, Math.cos(b)), mul(UP, Math.sin(b)));
      petal(m, mad(seat, d, 0.02), d, out, 0.044, 0.0145, metal);
    }
    const part = new Mesh();
    turned(part, [0, 0, 0], [[0.03, 0], [0.03, 0.007], [0.025, 0.01], [0, 0.011]], { ...metal, q: quat(Math.PI / 2, X) }, 24); // prettier-ignore
    put(m, part, seat, quat(a, UP));
  }
  // the loop it hangs by: a dragon with a head at either end, a jewel between
  const top = FOOT + 0.83;
  m.tube(
    Array.from({ length: 17 }, (_, k): Vec3 => {
      const t = (k / 16) * Math.PI;
      return [Math.cos(t) * 0.085, top + 0.005 + Math.sin(t) * 0.12, z];
    }),
    Array.from({ length: 17 }, (_, k) => 0.021 + 0.004 * Math.cos((k / 16) * 25)),
    12,
    metal,
  );
  for (const s of [-1, 1]) {
    const h: Vec3 = [s * 0.095, top + 0.012, z];
    m.tube([add(h, [-s * 0.012, 0.03, 0]), add(h, [s * 0.012, 0.014, 0]), add(h, [s * 0.04, 0.0, 0]), add(h, [s * 0.066, 0.004, 0])], [0.026, 0.031, 0.022, 0.012], 12, metal); // prettier-ignore
    for (const g of [-1, 1]) {
      m.tube([add(h, [s * 0.0, 0.035, g * 0.016]), add(h, [-s * 0.03, 0.06, g * 0.026])], [0.007, 0.002], 6, metal);
      turned(m, add(h, [s * 0.022, 0.024, g * 0.019]), [[0, -0.007], [0.007, 0], [0, 0.007]], metal, 10); // prettier-ignore
    }
  }
  // the frame: sills, posts that lean in, two beams through them held with wedges
  const old = mul(TEAK, 0.9),
    TIE = 1.98,
    lean = 0.035;
  for (const s of [-1, 1]) {
    board(m, [s * 0.66, 0.05, z], [0.075, 0.05, 0.36], mul(old, 0.8), undefined, 0.014);
    board(m, [s * (0.66 - lean / 2), 1.11, z], [0.062, 1.03, 0.062], old, quat(s * (lean / 2.06), Z), 0.012);
    for (const g of [-1, 1]) {
      board(m, [s * 0.655, 0.27, z + g * 0.17], [0.028, 0.235, 0.028], mul(old, 0.9), quat(-g * 0.62, X), 0.007);
      m.box([s * 0.722, TIE, z + g * 0.02], [0.018, 0.034, 0.008], undefined, { color: mul(old, 1.5), mat: WOOD, bevel: 0.002 });
    }
    m.box([s * 0.6605, 0.112, z], [0.068, 0.012, 0.068], undefined, { ...iron, bevel: 0.003 });
    // the crossbeam's ends, shod with iron
    m.box([s * 0.815, TIE + 0.15, z], [0.022, 0.066, 0.066], undefined, { ...iron, bevel: 0.006 });
  }
  board(m, [0, TIE, z], [0.77, 0.045, 0.03], mul(old, 1.1), undefined, 0.007);
  board(m, [0, TIE + 0.15, z], [0.82, 0.06, 0.06], old, undefined, 0.014);
  // hook, ring and the iron through the beam
  m.tube(
    [
      [0, TIE + 0.1, z],
      [0, top + 0.21, z],
      [0.03, top + 0.17, z],
      [0.022, top + 0.115, z],
      [-0.012, top + 0.1, z],
      [-0.034, top + 0.125, z],
    ],
    [0.013, 0.013, 0.013, 0.013, 0.011, 0.007],
    10,
    iron,
  );
  m.box([0, TIE + 0.213, z], [0.035, 0.005, 0.035], undefined, { ...iron, bevel: 0.002 });
  // arms to the front, a crossbar on them and the beam that strikes, slung from two ropes
  const y = FOOT + 0.224,
    z0 = z + radius(0.224) + 0.1,
    z1 = z0 + 0.66,
    R = 0.052;
  for (const s of [-1, 1]) {
    board(m, [s * 0.2, TIE + 0.075 + 0.02, z + 0.5], [0.028, 0.03, 0.62], mul(old, 1.05), undefined, 0.006);
    // a brace back down to the beam
    board(m, [s * 0.2, TIE + 0.005, z + 0.17], [0.018, 0.018, 0.13], old, quat(0.45, X), 0.004);
  }
  for (const t of [z0 + 0.12, z1 - 0.12]) {
    board(m, [0, TIE + 0.147, t], [0.25, 0.022, 0.022], mul(old, 0.95), undefined, 0.005);
    for (const s of [-1, 1])
      rope(m, [[s * 0.1, TIE + 0.17, t], [s * 0.1, TIE + 0.12, t + 0.024], [s * (R + 0.008), y + 0.02, t]], 0.0095, [0.4, 0.3, 0.17]); // prettier-ignore
    for (const o of [-0.012, 0, 0.012]) ring(m, [0, y, t + o], R + 0.005, 0.0072, 2, { color: [0.4, 0.3, 0.17], mat: MAT.CLOTH });
  }
  m.tube([[0, y, z0], [0, y, z0 + 0.3], [0, y, z1]], [R * 0.94, R, R * 0.97], 18, { color: mul(TEAK, 1.5), mat: WOOD, uv: [0.35, 0.6] }); // prettier-ignore
  for (const [at, s] of [
    [z0, -1],
    [z1, 1],
  ])
    m.lathe([0, y, at], [[R * 0.96, s * -0.004], [R * 0.86, s * 0.006], [0, s * 0.008]].map(p => p as Vec2), 18, { color: mul(TEAK, 2.1), mat: WOOD, q: quat(Math.PI / 2, X) }); // prettier-ignore
  turned(m, [0, y, z0 + 0.035], [[R * 0.96, -0.02], [R * 1.05, -0.018], [R * 1.05, 0.018], [R * 0.98, 0.02]], { ...iron, q: quat(Math.PI / 2, X) }, 24); // prettier-ignore
  // the rope one pulls it back by
  m.tube([[0, y - R, z1 - 0.12], [0.004, y - 0.2, z1 - 0.115], [0, y - 0.42, z1 - 0.12]], [0.009, 0.009, 0.011], 8, { color: [0.42, 0.05, 0.03], mat: MAT.CLOTH, uv: [0.4, 5] }); // prettier-ignore
  turned(m, [0, y - 0.53, z1 - 0.12], [[0.024, 0], [0.021, 0.06], [0.013, 0.095], [0.019, 0.11], [0.01, 0.125]], { color: [0.4, 0.045, 0.03], mat: MAT.CLOTH }, 14); // prettier-ignore
  return [
    ...[-1, 1].map(s => box([s * 0.65, 1.1, z], [0.08, 1.1, 0.12])),
    box([0, FOOT + 0.4, z], [0.35, 0.5, 0.35]),
    box([0, y, (z0 + z1) / 2], [0.07, 0.3, 0.36]),
  ];
}

/** What each upper storey is for, set out along its side wall (side a, hi from the middle), about z = zc: 1 a sutra library, 2 a room to
 *  sit in, 3 a small shrine, 4 the bell. Draws into m; returns what to bump into, and the lights it brings */
export function furnish(m: Mesh, f: number, a: number, hi: number, FL: number, zc: number): { solids: Box[]; lights: number[] } {
  const part = new Mesh(),
    solids = [() => library(part, new RNG(61)), () => meditation(part), () => shrine(part), () => greatBell(part)][f - 1](),
    at = (p: Vec3): Vec3 => [a * (hi - p[2]), FL + p[1], zc + a * p[0]],
    glow: Vec3 | null = f === 1 ? [-1.05, 0.4, 1.25] : f === 2 ? [0.95, 0.5, 0.62] : f === 3 ? [0, 0.85, 1.05] : null;
  put(m, part, [a * hi, FL, zc], quat((-a * Math.PI) / 2, UP));
  return {
    solids: solids.map(b => box(at(b.c as Vec3), [b.h[2], b.h[1], b.h[0]])),
    lights: glow ? [...at(glow), 3.2, 1.0 * 1.3, 0.62 * 1.3, 0.28 * 1.3] : [],
  };
}

/** A temple banner of silk, hung from y: a pointed head, a body of coloured fields framed in gold, tails; moved a little by a draught */
function banner(m: Mesh, c: Vec3, long: number, color: Vec3, other: Vec3) {
  const w = 0.13,
    gold: Vec3 = [0.55, 0.38, 0.12];
  m.tube([add(c, [0, 0, 0]), add(c, [0, -0.06, 0])], [0.004, 0.004], 6, gilt);
  sheet(
    m,
    14,
    90,
    (u, v) => {
      const x = u * 2 - 1,
        y = v * long,
        head = sstep(0, 0.13, y) * 0.96 + 0.04;
      return add(c, [x * w * head, -0.06 - y, 0.016 * Math.sin(y * 4.2 + x * 0.7) * v + 0.006 * Math.sin(x * 5 + y * 9)]);
    },
    (u, v) => {
      const y = v * long,
        x = Math.abs(u * 2 - 1);
      if (x > 0.84 || y < 0.13) return gold;
      const k = (y - 0.13) / 0.2,
        t = k % 1;
      return t < 0.09 ? gold : Math.floor(k) % 2 ? other : color;
    },
    MAT.CLOTH,
    [2, long * 7],
  );
  for (const [x, l] of [
    [-0.085, 0.4],
    [0, 0.5],
    [0.085, 0.42],
  ])
    sheet(
      m,
      3,
      14,
      (u, v) => add(c, [x + (u - 0.5) * 0.06, -0.06 - long - v * l, 0.016 * Math.sin(long * 4.2) + 0.02 * v * Math.sin(v * 5 + x * 30)]),
      () => (x ? other : color),
      MAT.CLOTH,
      [0.5, l * 7],
    );
}
/** Before the great Buddha of the hall, on its floor at y: a table of offerings at z, lotus on the altar's corners, candles as tall as a child, cushions,
 *  and banners from the beams at y1. Returns what to bump into */
export function hallFurniture(m: Mesh, y: number, z: number, altarTop: number, y1: number): Box[] {
  const T = 0.62;
  table(m, [0, y, z], 0.82, T, 0.2, RED);
  altarCloth(m, [0, y + T - 0.002, z + 0.202], 0.6, 0.42, 0.11);
  burner(m, [0, y + T, z], 1.05, false);
  for (const s of [-1, 1]) {
    stand(m, [s * 0.32, y + T, z], s < 0 ? 'fruit' : 'rice', 30 + s);
    lotus(m, [s * 0.66, y + T, z], 0.85, s > 0 ? 0.5 : 2.5);
    lotus(m, [s * 1.36, altarTop, 1.36], 1.7, s > 0 ? 0.9 : 2.2);
    candle(m, [s * 1.9, y, 1.9], 1.14);
    // the visitors' cushions wait by the walls, so that the way in and round the altar is free
    for (const k of [0, 1])
      cushion(m, [s * (2.35 + k * 0.85), y, z + 1.55], 0.34, [0.34, 0.045, 0.045], 40 + s + k * 5, s * 0.05 + k * 0.07);
    for (const [x, d] of [
      [1.3, 2.9],
      [2.6, 0.6],
    ])
      banner(m, [s * x, y1, d], 1.0, s > 0 ? [0.36, 0.05, 0.035] : [0.07, 0.12, 0.27], s > 0 ? [0.09, 0.2, 0.12] : [0.4, 0.2, 0.05]);
  }
  // the priest's, close before the table
  cushion(m, [0, y, z + 0.56], 0.34, [0.19, 0.06, 0.2], 41);
  bowl(m, [0.56, y, z + 0.38], 0.15, [0.4, 0.06, 0.04]);
  woodenFish(m, [-0.58, y, z + 0.38], 0.17);
  return [box([0, y + T / 2, z], [0.82, T / 2, 0.2])];
}
