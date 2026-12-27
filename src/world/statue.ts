// The seated Buddha of the pagoda's hall and of the small shrine upstairs: sculpted as a distance field and meshed (surface nets), on a throne
// of lotus petals, before a halo of rays in a ring of flames. Gilt over dark lacquer, which shows in the folds and where the gold is worn
import {
  UP,
  add,
  clamp,
  cross,
  lerp,
  mix3,
  mul,
  norm,
  qmul,
  qrot,
  quat,
  sat,
  sstep,
  sub,
  vnoise,
  type Nums,
  type Quat,
  type Vec2,
  type Vec3,
} from '../math.js';
import { MAT, METAL, Mesh, TRIPLANAR, rgba } from './mesh.js';

const GOLD: Vec3 = [0.62, 0.42, 0.14],
  LACQUER: Vec3 = [0.12, 0.045, 0.02],
  /** metal, very slightly uneven (the finest-grained of the surfaces) */
  GILT = MAT.SNOW | METAL | TRIPLANAR;

export const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
/** A capsule from a to b, its radius from ra to rb */
export function cone(p: Nums, a: Nums, b: Nums, ra: number, rb: number) {
  const bx = b[0] - a[0],
    by = b[1] - a[1],
    bz = b[2] - a[2],
    px = p[0] - a[0],
    py = p[1] - a[1],
    pz = p[2] - a[2],
    t = sat((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz));
  const x = px - bx * t,
    y = py - by * t,
    z = pz - bz * t;
  return Math.sqrt(x * x + y * y + z * z) - lerp(ra, rb, t); // Math.hypot is several times slower
}
export function ell(p: Nums, c: Nums, r: Nums) {
  const x = (p[0] - c[0]) / r[0],
    y = (p[1] - c[1]) / r[1],
    z = (p[2] - c[2]) / r[2],
    k = Math.sqrt(x * x + y * y + z * z);
  if (k < 1e-5) return -Math.min(r[0], r[1], r[2]);
  const u = x / r[0],
    v = y / r[1],
    w = z / r[2];
  return ((k - 1) * k) / Math.sqrt(u * u + v * v + w * w);
}
/** Folds: ridges with rounded backs and sharp valleys, one per unit of t */
export const ridge = (t: number) => Math.abs(Math.sin(t * Math.PI)) ** 0.7;

/** The body in its robe, m: sitting on y = 0, facing +z, the shoulders at 0.68 */
function figure(p: Vec3): number {
  const [x, y, z] = p,
    ax = Math.abs(x);
  // crossed legs: broad knees, the shins one over the other
  let legs = cone([ax, y, z], [0.1, 0.12, 0.02], [0.4, 0.095, 0.2], 0.115, 0.088);
  legs = smin(legs, cone(p, [0.4, 0.09, 0.2], [-0.06, 0.1, 0.36], 0.085, 0.062), 0.05);
  legs = smin(legs, cone(p, [-0.4, 0.09, 0.2], [0.08, 0.135, 0.34], 0.085, 0.06), 0.045);
  // cloth between the knees and spread on the throne in front
  legs = smin(legs, ell(p, [0, 0.045, 0.2], [0.44, 0.06, 0.24]), 0.05);
  // folds round the knees, and fanning out from the middle in front
  const round = Math.hypot(ax - 0.42, (y - 0.09) * 1.2, z - 0.16);
  legs -= 0.007 * ridge(round * 21 + 0.3 * vnoise(x * 6, y * 6, z * 6)) * sstep(0.06, 0.14, round) * sstep(0.46, 0.3, round);
  legs -= 0.006 * ridge(Math.atan2(x, z - 0.02) * 5.5) * sstep(0.3, 0.4, z) * sstep(0.12, 0.04, y);
  // the trunk, upright, a little full at the belly
  let trunk = ell(p, [0, 0.33, 0.005], [0.185, 0.27, 0.14]);
  trunk = smin(trunk, ell(p, [0, 0.54, -0.005], [0.205, 0.17, 0.125]), 0.1);
  trunk = smin(trunk, cone([ax, y, z], [0.05, 0.67, -0.015], [0.205, 0.625, -0.01], 0.075, 0.08), 0.07);
  // the robe over the chest: folds hanging in curves from the shoulders, deeper towards the lap; its hem runs from the left shoulder down
  const drop = Math.hypot(x * 1.15 + 0.03, y - 0.78) + 0.02 * vnoise(x * 5, y * 5, 2.1),
    hem = y - (0.47 + 0.62 * x + 1.1 * x * x),
    robed = sstep(0.012, -0.012, hem) * sstep(-0.02, 0.05, z);
  trunk -= 0.0075 * robed + 0.0075 * ridge(drop * 19) * robed * sstep(0.12, 0.3, drop);
  trunk -= 0.0055 * ridge(x * 13 + 0.5 * vnoise(x * 4, y * 3, 7.7) + y * 2) * sstep(0, -0.06, z);
  // arms down to the hands in the lap, wide sleeves falling from the forearms
  const q: Vec3 = [ax, y, z];
  let arms = cone(q, [0.235, 0.615, -0.01], [0.3, 0.37, 0.05], 0.078, 0.068);
  arms = smin(arms, cone(q, [0.3, 0.37, 0.05], [0.1, 0.235, 0.27], 0.066, 0.042), 0.05);
  arms = smin(arms, cone(q, [0.3, 0.3, 0.06], [0.2, 0.17, 0.2], 0.05, 0.06), 0.07);
  arms -= 0.0065 * ridge((y + 0.55 * z - 0.25 * ax) * 17 + 0.4 * vnoise(ax * 7, y * 7, z * 7)) * sstep(0.62, 0.5, y);
  let d = smin(smin(trunk, legs, 0.06), arms, 0.022);
  // the hands, palm up one on the other, the thumbs' tips together
  let hands = ell(p, [0.012, 0.2, 0.3], [0.098, 0.02, 0.05]);
  hands = smin(hands, ell(p, [-0.012, 0.226, 0.298], [0.09, 0.018, 0.046]), 0.008);
  hands += 0.0022 * Math.cos(z * 330) * sstep(0.06, 0.03, ax);
  hands = smin(hands, cone(q, [0.085, 0.235, 0.29], [0.006, 0.272, 0.297], 0.013, 0.0095), 0.012);
  d = smin(d, hands, 0.012);
  // the neck, with its three lines
  return smin(
    d,
    cone(p, [0, 0.64, -0.012], [0, 0.86, -0.008], 0.07, 0.058) + 0.0022 * ridge(y * 42 + 3 * x * x) * sstep(0.68, 0.7, y),
    0.045,
  );
}
/** The head: a full, calm face with lowered lids, long ears, the hair in rows of curls up to the crown's knot */
function head(p: Vec3): number {
  const [x, y, z] = p,
    ax = Math.abs(x),
    q: Vec3 = [ax, y, z];
  let d = ell(p, [0, 0.918, 0.003], [0.083, 0.105, 0.096]);
  d = smin(d, ell(p, [0, 0.862, 0.026], [0.061, 0.066, 0.068]), 0.045);
  d = smin(d, ell(q, [0.04, 0.884, 0.058], [0.027, 0.034, 0.026]), 0.04); // cheeks
  d = smin(d, ell(p, [0, 0.814, 0.07], [0.02, 0.015, 0.017]), 0.03); // chin
  // brows in one long arch that runs down into the nose
  const arch = 0.934 + 0.012 * Math.sin(sat((ax - 0.008) / 0.062) * Math.PI) - 0.1 * Math.max(0, ax - 0.045);
  d -= 0.0035 * Math.exp(-(((y - arch) / 0.0042) ** 2)) * sstep(0.074, 0.06, ax) * sstep(0.03, 0.06, z);
  d += 0.0065 * Math.exp(-(((y - 0.916) / 0.012) ** 2) - ((ax - 0.036) / 0.021) ** 2) * sstep(0.04, 0.07, z); // the sockets
  d = smin(d, ell(q, [0.036, 0.911, 0.0845], [0.0205, 0.0088, 0.0125]), 0.004); // lids
  d +=
    0.0034 *
    Math.exp(-(((y - (0.9045 - 7 * (ax - 0.036) ** 2)) / 0.0027) ** 2)) *
    sstep(0.021, 0.017, Math.abs(ax - 0.036)) *
    sstep(0.05, 0.08, z); // the slit
  d = smin(d, cone(p, [0, 0.93, 0.094], [0, 0.888, 0.112], 0.0065, 0.0098), 0.009); // nose
  d = smin(d, ell(q, [0.0105, 0.884, 0.104], [0.0072, 0.006, 0.0095]), 0.005);
  const lip = Math.sin(sat(ax / 0.026) * Math.PI) * 0.0012;
  d = smin(d, ell(p, [0, 0.8645 + lip, 0.0925], [0.027, 0.0062, 0.0105]), 0.006);
  d = smin(d, ell(p, [0, 0.8525, 0.0905], [0.0205, 0.0072, 0.0112]), 0.006);
  d += 0.0032 * Math.exp(-(((y - 0.8588 - 7 * ax * ax) / 0.0026) ** 2)) * sstep(0.032, 0.02, ax) * sstep(0.07, 0.09, z);
  // long ears
  let ear = ell(q, [0.09, 0.903, -0.004], [0.0105, 0.033, 0.019]);
  ear = smin(ear, cone(q, [0.091, 0.88, 0], [0.087, 0.826, 0.008], 0.0085, 0.0105), 0.012);
  ear += 0.004 * Math.exp(-(((y - 0.905) / 0.02) ** 2) - ((z + 0.002) / 0.008) ** 2) * sstep(0.093, 0.098, ax);
  d = Math.min(d, ear);
  // hair: curls in staggered rows round the skull
  const top = Math.hypot(x, z + 0.01),
    line = 0.958 - 0.03 * sstep(0.055, 0.09, ax) - 0.05 * sstep(0.03, -0.04, z) - 0.03 * sstep(-0.02, -0.08, z);
  let hair = smin(ell(p, [0, 0.93, -0.006], [0.098, 0.107, 0.11]), ell(p, [0, 1.035, -0.012], [0.052, 0.042, 0.052]), 0.028);
  const up = y < 1.0 ? (y - 0.9) / 0.0165 : 6.06 + Math.max(0, 0.1 - top) / 0.0165,
    row = Math.floor(up),
    n = Math.max(6, Math.round((2 * Math.PI * Math.max(top, 0.012)) / 0.0175)),
    around = (Math.atan2(x, z + 0.01) / (2 * Math.PI)) * n + (row & 1) * 0.5,
    u = up - row - 0.5,
    v = around - Math.floor(around) - 0.5;
  hair -= 0.0062 * Math.sqrt(Math.max(0, 1 - (u * u + v * v) * 3.6));
  return Math.min(d, Math.max(hair, line - y));
}

const TETRA: Vec3[] = [
  [1, -1, -1],
  [-1, -1, 1],
  [-1, 1, -1],
  [1, 1, 1],
];
/** Colour and occlusion of a point of a sculpture: how open it is there (0 in a hollow, 1 on a ridge), and which way it faces */
export type Finish = (p: Vec3, open: number, n: Vec3) => number;
/** hollows keep their lacquer and their dust, ridges are rubbed bright */
const gilded: Finish = (p, open) => {
  const worn = sstep(0.2, 0.62, vnoise(p[0] * 9 + 4, p[1] * 9, p[2] * 9) + 0.35 * vnoise(p[0] * 31, p[1] * 31, p[2] * 31)),
    k = sat(sstep(0.35, 0.9, open) - 0.3 * worn);
  return rgba(mix3(LACQUER, GOLD, 0.25 + 0.75 * k), 0.35 + 0.65 * open);
};
/** The surface where f is zero, in cells of h m within lo..hi, put into m by place, turned by q */
export function sculpt(
  m: Mesh,
  f: (p: Vec3) => number,
  lo: Vec3,
  hi: Vec3,
  h: number,
  place: (p: Vec3) => Vec3,
  q: Quat,
  finish: Finish = gilded,
  mat: number = GILT,
) {
  const nx = Math.ceil((hi[0] - lo[0]) / h) + 1,
    ny = Math.ceil((hi[1] - lo[1]) / h) + 1,
    nz = Math.ceil((hi[2] - lo[2]) / h) + 1,
    at = (x: number, y: number, z: number) => (z * ny + y) * nx + x,
    d = new Float32Array(nx * ny * nz),
    ids = new Int32Array(nx * ny * nz).fill(-1),
    K = 4,
    reach = 0.5 * Math.sqrt(3) * (K - 1) * h * 1.25;
  for (let bz = 0; bz < nz; bz += K)
    for (let by = 0; by < ny; by += K)
      for (let bx = 0; bx < nx; bx += K) {
        const mid = f([lo[0] + (bx + 1.5) * h, lo[1] + (by + 1.5) * h, lo[2] + (bz + 1.5) * h]);
        for (let z = bz; z < Math.min(bz + K, nz); z++)
          for (let y = by; y < Math.min(by + K, ny); y++)
            for (let x = bx; x < Math.min(bx + K, nx); x++)
              d[at(x, y, z)] = Math.abs(mid) > reach ? mid : f([lo[0] + x * h, lo[1] + y * h, lo[2] + z * h]);
      }
  const e = h * 0.35;
  for (let z = 0; z < nz - 1; z++)
    for (let y = 0; y < ny - 1; y++)
      for (let x = 0; x < nx - 1; x++) {
        let sx = 0,
          sy = 0,
          sz = 0,
          n = 0;
        const v = (k: number) => d[at(x + (k & 1), y + ((k >> 1) & 1), z + (k >> 2))];
        for (let a = 0; a < 8; a++)
          for (const b of [a | 1, a | 2, a | 4]) {
            if (b === a) continue;
            const [va, vb] = [v(a), v(b)];
            if (va < 0 === vb < 0) continue;
            const t = va / (va - vb);
            sx += lerp(a & 1, b & 1, t);
            sy += lerp((a >> 1) & 1, (b >> 1) & 1, t);
            sz += lerp(a >> 2, b >> 2, t);
            n++;
          }
        if (!n) continue;
        const p: Vec3 = [lo[0] + (x + sx / n) * h, lo[1] + (y + sy / n) * h, lo[2] + (z + sz / n) * h],
          // the slope from four samples at the corners of a tetrahedron
          [f0, f1, f2, f3] = TETRA.map(([a, b, c]) => f([p[0] + a * e, p[1] + b * e, p[2] + c * e])),
          nn = norm([f0 - f1 - f2 + f3, -f0 - f1 + f2 + f3, -f0 + f1 - f2 + f3]),
          open = clamp(f(add(p, mul(nn, 0.022))) / 0.022, 0, 1);
        ids[at(x, y, z)] = m.add(place(p), qrot(q, nn), [0, 0], finish(p, open, nn), mat);
      }
  for (let z = 1; z < nz - 1; z++)
    for (let y = 1; y < ny - 1; y++)
      for (let x = 1; x < nx - 1; x++) {
        const o = d[at(x, y, z)] < 0;
        const join = (a: number, b: number, c: number, e: number, flip: boolean) => {
          const [i, j, k, l] = [ids[a], ids[b], ids[c], ids[e]];
          if (Math.min(i, j, k, l) < 0) return;
          if (flip) m.quad(i, l, k, j);
          else m.quad(i, j, k, l);
        };
        if (o !== d[at(x + 1, y, z)] < 0) join(at(x, y - 1, z - 1), at(x, y, z - 1), at(x, y, z), at(x, y - 1, z), !o);
        if (o !== d[at(x, y + 1, z)] < 0) join(at(x - 1, y, z - 1), at(x - 1, y, z), at(x, y, z), at(x, y, z - 1), !o);
        if (o !== d[at(x, y, z + 1)] < 0) join(at(x - 1, y - 1, z), at(x, y - 1, z), at(x, y, z), at(x - 1, y, z), !o);
      }
}

/** A petal of the throne: from its root at radius r, its tip `out` further out and `up` higher (or lower), w to each side; a raised rim */
function petal(
  m: Mesh,
  a: number,
  r: number,
  y: number,
  out: number,
  up: number,
  w: number,
  place: (p: Vec3) => Vec3,
  q: Quat,
  tone: number,
) {
  const N = 6,
    M = 8,
    turn = quat(a, UP),
    at = (i: number, j: number): Vec3 => {
      const u = (i / N) * 2 - 1,
        t = j / M,
        half = w * Math.sin(Math.PI * (0.17 + 0.83 * t)) ** 0.55 * (1 - 0.12 * t),
        swell = Math.sin(Math.PI * Math.min(1, t * 1.05)) * 0.35 + 0.65 * Math.sin((Math.PI / 2) * t);
      return qrot(turn, [
        u * half,
        y + up * t - 0.1 * Math.abs(up) * u * u,
        r + out * swell - 0.28 * w * u * u + 0.018 * Math.max(0, Math.abs(u) - 0.7),
      ]);
    },
    ids: number[] = [];
  for (let j = 0; j <= M; j++)
    for (let i = 0; i <= N; i++) {
      const du = sub(at(i + 0.4, j), at(i - 0.4, j)),
        dt = sub(at(i, Math.min(M, j + 0.4)), at(i, Math.max(0, j - 0.4))),
        n = mul(norm(cross(du, dt)), Math.sign(up)),
        rim = sstep(0.75, 1, Math.max(Math.abs((i / N) * 2 - 1), (j / M) * 1.02));
      ids.push(
        m.add(
          place(at(i, j)),
          qrot(q, n),
          [0, 0],
          rgba(mul(mix3(GOLD, LACQUER, 0.55 * (1 - j / M) ** 2), tone * (0.86 + 0.25 * rim)), 0.45 + (0.55 * j) / M),
          GILT,
        ),
      );
    }
  for (let j = 0; j < M; j++)
    for (let i = 0; i < N; i++) {
      const k = j * (N + 1) + i;
      // both sides, as it is a leaf of metal
      m.quad(ids[k], ids[k + 1], ids[k + N + 2], ids[k + N + 1]);
      m.quad(ids[k], ids[k + N + 1], ids[k + N + 2], ids[k + 1]);
    }
}

/** A seated Buddha on its throne at c, facing +z turned by `facing`, s times 1.6 m high. fine: the size of the sculpting's cells, 1 for the
 *  large figure one walks up to */
export function buddha(m: Mesh, c: Vec3, facing: number, s: number, fine = 1) {
  const q = quat(facing, UP),
    gilt = { color: GOLD, mat: GILT },
    place = (p: Vec3) => add(c, qrot(q, mul(p, s))),
    ring = (y: number, profile: Vec2[]) =>
      m.lathe(
        place([0, y, 0.12]),
        profile.map(([r, h]): Vec2 => [r * s, h * s]),
        48,
        { ...gilt, q },
      ),
    SEAT = 0.34;
  // the throne: a moulded foot, petals turned down, a waist, two rows of petals opening upwards, the seat in between
  ring(0, [
    [0.62, 0],
    [0.62, 0.035],
    [0.585, 0.05],
    [0.57, 0.075],
    [0.42, 0.1],
    [0.36, 0.13],
    [0.36, 0.165],
    [0.38, 0.26],
    [0.47, 0.315],
    [0.49, SEAT - 0.005],
    [0.47, SEAT + 0.008],
    [0, SEAT + 0.01],
  ]);
  const off = (p: Vec3) => place([p[0], p[1], p[2] + 0.12]),
    N = 16;
  for (let k = 0; k < N; k++) {
    const a = (k / N) * 2 * Math.PI,
      b = a + Math.PI / N,
      tone = 0.9 + 0.2 * (0.5 + 0.5 * vnoise(k * 3.1, s, 1));
    petal(m, a, 0.37, 0.135, 0.2, -0.075, 0.088, off, q, tone * 0.92);
    petal(m, b, 0.37, 0.165, 0.185, 0.19, 0.1, off, q, tone * 0.9);
    petal(m, a, 0.375, 0.165, 0.235, 0.135, 0.104, off, q, tone);
  }
  const lift = (p: Vec3) => place([p[0], p[1] + SEAT, p[2]]);
  sculpt(m, figure, [-0.54, -0.03, -0.2], [0.54, 0.83, 0.5], 0.0135 * fine, lift, q);
  sculpt(m, head, [-0.115, 0.765, -0.13], [0.115, 1.105, 0.135], 0.0038 * fine, lift, q);
  // the halo: two rings round the head with rays between them, a lotus behind the head, tongues of flame round the outside
  const hc: Vec3 = [0, SEAT + 0.9, -0.155],
    on = (r: number, a: number, z = 0): Vec3 => place([hc[0] + Math.sin(a) * r, hc[1] + Math.cos(a) * r, hc[2] + z]),
    loop = (r: number, w: number) => {
      const pts = Array.from({ length: 49 }, (_, i) => on(r, (i / 48) * 2 * Math.PI));
      m.tube(pts, new Array(49).fill(w * s), 8, gilt);
    };
  loop(0.15, 0.006);
  loop(0.265, 0.008);
  loop(0.285, 0.005);
  for (let k = 0; k < 48; k++) {
    const a = ((k + 0.5) / 48) * 2 * Math.PI;
    m.tube([on(0.15, a), on(0.21, a), on(0.265, a)], [0.0028 * s, 0.0036 * s, 0.002 * s], 5, gilt);
  }
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * 2 * Math.PI;
    m.box(on(0.09, a, 0.004), [0.02 * s, 0.05 * s, 0.004 * s], qmul(q, quat(-a, [0, 0, 1])), { ...gilt, bevel: 0.004 * s });
  }
  for (let k = 0; k < 40; k++) {
    const a = ((k + 0.5) / 40) * 2 * Math.PI,
      // higher towards the top, all licking upwards
      up = 0.5 + 0.5 * Math.cos(a),
      l = (0.045 + 0.075 * up * up) * (k % 2 ? 1 : 0.72),
      side = -Math.sign(Math.sin(a)) * 0.1 * Math.abs(Math.sin(a));
    m.tube(
      [on(0.285, a), on(0.285 + l * 0.45, a + side * 0.2), on(0.285 + l * 0.8, a + side * 0.75), on(0.285 + l, a + side * 1.5)],
      [0.013 * s, 0.0115 * s, 0.006 * s, 0.001 * s],
      6,
      gilt,
    );
  }
  // the stem that carries it, behind the back
  m.tube(
    [place([0, SEAT - 0.02, -0.17]), place([0, SEAT + 0.4, -0.185]), place([0, SEAT + 0.64, -0.158])],
    [0.02 * s, 0.017 * s, 0.013 * s],
    8,
    gilt,
  );
}
