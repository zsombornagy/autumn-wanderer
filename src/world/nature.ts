// Trees, shrubs and rocks: grown from a seed. Every species has three levels of detail
import {
  RNG,
  UP,
  add,
  cross,
  dot,
  fbm,
  len,
  lerp,
  mad,
  mix3,
  mul,
  norm,
  qrot,
  quat,
  sat,
  sstep,
  sub,
  vnoise,
  type Vec2,
  type Vec3,
} from '../math.js';
import { MAT, MOSSY, Mesh, TRIPLANAR, rgba } from './mesh.js';

/** Foliage atlas layer: 0 maple, 1 ginkgo, 2 cedar, 3 shrub */
export type Kind = 0 | 1 | 2 | 3;
export interface TreeModel {
  wood: Mesh[];
  leaf: Mesh[];
  kind: Kind;
  /** crown radius, height */ size: Vec2;
}

const LEAF = 0x10000;
/** floor(f * n) with the rounding of 32-bit floats, as the Mac version computed it (f * n can round up to n) */
export const pick = (f: number, n: number) => Math.floor(Math.fround(f * n));
/** Fisher-Yates, the same order as the Mac version */
function shuffle<T>(a: T[], r: RNG) {
  for (let k = a.length - 1; k > 0; k--) {
    const j = pick(r.f(), k + 1) % (k + 1),
      t = a[k];
    a[k] = a[j];
    a[j] = t;
  }
}

/** A leaf card: position, direction it grows in, normal, size, shade, ambient occlusion */
interface Card {
  p: Vec3;
  d: Vec3;
  n: Vec3;
  s: number;
  shade: number;
  ao: number;
}
function emitCards(cards: Card[], kind: Kind, crown: Vec3, crownR: Vec3, every: number, scale: number, seed: number) {
  const m = new Mesh(),
    r = new RNG(seed),
    droop = kind === 2 ? 0.16 : 0.1;
  for (let k = 0; k < cards.length; k += every) {
    const c = cards[k],
      d = norm(c.d);
    let sd = cross(d, c.n);
    if (len(sd) < 0.01) sd = cross(d, [0.3, 0.5, 0.8]);
    sd = norm(sd);
    const n = norm(cross(sd, d)),
      s = c.s * scale,
      col = rgba([c.shade, c.shade * r.r(0.86, 1.06), c.shade], c.ao),
      flip = r.f() < 0.5,
      ids: number[] = [];
    for (const [x, y] of [
      [-0.5, 0],
      [0.5, 0],
      [0.5, 1],
      [-0.5, 1],
    ]) {
      const p = add(add(add(mad(c.p, sd, x * s), mul(d, y * s - s * 0.08)), mul(UP, -y * y * s * droop)), mul(n, Math.abs(x) * -0.12 * s));
      const rel = sub(p, crown),
        o = norm([rel[0] / crownR[0], rel[1] / crownR[1], rel[2] / crownR[2]]);
      const bn = norm(add(add(mul(o, kind === 2 ? 0.65 : 0.85), mul(n, dot(n, o) < 0 ? -0.35 : 0.35)), mul(UP, 0.12)));
      ids.push(m.add(p, bn, [flip ? 0.5 - x : 0.5 + x, 1 - y], col, kind | LEAF));
    }
    m.quad(ids[0], ids[1], ids[2], ids[3]);
  }
  return m;
}
const lods = () => [new Mesh(), new Mesh(), new Mesh()];

/** Roots that show round the foot of a trunk of radius rad, running out and down into the ground. A random sequence of their own, so that
 *  the tree above stays as it was */
function roots(wood: Mesh[], seed: number, rad: number, color: Vec3) {
  const r = new RNG(seed + 500),
    n = 5 + pick(r.f(), 3),
    turn = r.r(0, 6.28);
  for (let k = 0; k < n; k++) {
    let a = turn + ((k + r.r(-0.3, 0.3)) / n) * 6.283;
    const L = rad * r.r(3.2, 5.5),
      thick = rad * r.r(0.2, 0.34),
      bend = r.r(-0.35, 0.35),
      pts: Vec3[] = [],
      rr: number[] = [];
    let x = Math.cos(a) * rad * 0.3,
      z = Math.sin(a) * rad * 0.3;
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      // off the trunk in a steep curve, then along the ground, in and out of it
      pts.push([x, rad * 1.7 * Math.exp(-t * 6.5) + thick * 0.35 * Math.sin(t * 7 + k) - t * t * thick * 1.7 + 0.03, z]);
      rr.push(thick * (1 - 0.72 * t) * (i ? 1 : 0.4)); // its end hidden in the trunk
      a += bend * 0.3 + r.r(-0.16, 0.16);
      x += (Math.cos(a) * L) / 6;
      z += (Math.sin(a) * L) / 6;
    }
    wood[0].tube(pts, rr, 7, { color, mat: MAT.BARK, uv: [1, 0.5] });
    wood[1].tube([pts[0], pts[2], pts[4]], [rr[0], rr[2], rr[4]], 4, { color, mat: MAT.BARK, uv: [1, 0.5] });
  }
}
/** A branch brought down by the wind, lying along x: bare, forked, broken off at the thick end, mossy above */
export function makeBranch(seed: number): Mesh {
  const m = new Mesh(),
    r = new RNG(seed),
    color: Vec3 = [0.72, 0.64, 0.56],
    mat = MAT.BARK | MOSSY;
  const limb = (p0: Vec3, a0: number, L: number, rad: number, depth: number) => {
    const pts: Vec3[] = [],
      rr: number[] = [];
    let p = p0,
      a = a0;
    for (let i = 0; i <= 5; i++) {
      const t = i / 5;
      pts.push(p);
      rr.push(rad * (1 - 0.78 * t));
      if (i > 0 && i < 5 && depth < 2 && r.f() < (depth ? 0.5 : 0.85))
        limb(p, a + (i % 2 ? 1 : -1) * r.r(0.45, 0.95), L * r.r(0.3, 0.5) * (1 - 0.4 * t), rad * (1 - 0.7 * t) * 0.62, depth + 1);
      a += r.r(-0.22, 0.22);
      p = add(p, [(Math.cos(a) * L) / 5, r.r(-0.02, 0.035) * L * (depth ? 1.4 : 0.5), (Math.sin(a) * L) / 5]);
      p[1] = Math.max(p[1], rad * 0.3);
    }
    m.tube(pts, rr, depth ? 4 : 7, { color, mat, uv: [1, 0.7] });
  };
  limb([-0.9, 0.05, 0], 0, 1.9, 0.055, 0);
  return m;
}

/** Maple (kind 0) or ginkgo (kind 1): branches grown recursively, leaves at the twig ends */
export function makeBroadleaf(seed: number, kind: 0 | 1, H: number, spread: number): TreeModel {
  const r = new RNG(seed),
    cards: Card[] = [],
    wood = lods(),
    color: Vec3 = kind === 0 ? [0.82, 0.76, 0.72] : [1.05, 1.0, 0.92],
    ends: [Vec3, Vec3][] = [],
    mat = MAT.BARK;
  function grow(p0: Vec3, d0: Vec3, rad: number, length: number, depth: number) {
    const segs = depth === 0 ? 9 : depth === 1 ? 7 : 4,
      endR = rad * (depth >= 3 ? 0.3 : 0.55),
      pts = [p0],
      rr = [rad * (depth === 0 ? 1.55 : 1)],
      kids: [Vec3, Vec3, number][] = [];
    let p = p0,
      d = norm(d0);
    for (let k = 1; k <= segs; k++) {
      const t = k / segs;
      d = norm(add(mad(d, r.dir(), depth === 0 ? 0.13 : 0.24), mul(UP, depth === 0 ? 0.05 : depth === 1 ? 0.045 : 0.02)));
      if (depth > 0) d = norm([d[0], d[1] * 0.93, d[2]]);
      p = mad(p, d, length / segs);
      pts.push(p);
      rr.push(lerp(rad, endR, t) + (depth === 0 ? rad * 0.55 * Math.exp(-t * 14) : 0));
      if (t > (depth === 0 ? 0.42 : 0.28)) kids.push([p, d, lerp(rad, endR, t)]);
    }
    const sides = [12, 8, 5, 4][Math.min(depth, 3)],
      h = segs >> 1;
    wood[0].tube(pts, rr, sides, { color, mat, uv: [depth === 0 ? 2 : 1, depth === 0 ? 0.35 : 0.5] });
    if (depth <= 2) wood[1].tube(pts, rr, Math.max(sides >> 1, 3), { color, mat, uv: [1, 0.5] });
    if (depth <= 1) wood[2].tube([pts[0], pts[h], pts[segs]], [rr[0], rr[h], rr[segs]], 3, { color, mat });
    if (depth >= 2) for (const [q, dd] of kids) ends.push([q, dd]);
    if (depth < 3) {
      const n = depth === 0 ? 8 : depth === 1 ? 6 : 4;
      let az = r.r(0, 6.28);
      for (let c = 0; c < n; c++) {
        const k = kids[Math.min(kids.length - 1, Math.floor((c * kids.length) / n))];
        az += 2.4 + r.r(-0.4, 0.4);
        const side = norm(cross(k[1], Math.abs(k[1][1]) < 0.9 ? UP : [1, 0, 0])),
          o = qrot(quat(az, k[1]), side),
          a = depth === 0 ? r.r(0.75, 1.15) : r.r(0.5, 0.95);
        let nd = add(mul(k[1], Math.cos(a)), mul(o, Math.sin(a)));
        if (depth === 0) nd = norm([nd[0] * spread, nd[1] + 0.12, nd[2] * spread]);
        grow(k[0], nd, k[2] * r.r(0.5, 0.68), length * (depth === 0 ? r.r(0.55, 0.78) * spread : r.r(0.45, 0.66)), depth + 1);
      }
      if (depth === 0) grow(p, d, endR * 0.8, length * 0.5, 1);
    }
  }
  grow([0, -0.3, 0], norm([r.r(-0.12, 0.12), 1, r.r(-0.12, 0.12)]), H * 0.026, H * 0.58, 0);
  roots(wood, seed, H * 0.026 * 1.55, color);
  const lo: Vec3 = [1e9, 1e9, 1e9],
    hi: Vec3 = [-1e9, -1e9, -1e9];
  for (const [e] of ends)
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], e[i]);
      hi[i] = Math.max(hi[i], e[i]);
    }
  const cc: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2 - (hi[1] - lo[1]) * 0.18, (lo[2] + hi[2]) / 2],
    cr: Vec3 = [(hi[0] - lo[0]) / 2 + 0.5, (hi[1] - lo[1]) / 2 + 0.5, (hi[2] - lo[2]) / 2 + 0.5];
  const per = Math.max(1, Math.floor(3400 / Math.max(ends.length, 1)) + 1);
  for (const [e0, e1] of ends)
    for (let k = 0; k < per; k++) {
      const o = norm(sub(e0, cc)),
        p = mad(e0, r.dir(), 0.38),
        d = norm(add(add(add(mul(e1, 0.7), mul(r.dir(), 0.9)), mul(o, 0.5)), [0, -0.12, 0]));
      const q = sub(p, cc),
        rel = Math.hypot(q[0] / cr[0], q[1] / cr[1], q[2] / cr[2]),
        n = norm(add(add(mul(UP, 0.8), mul(o, 0.5)), mul(r.dir(), 0.75)));
      const s = r.r(0.6, 0.95) * (H / 10) * (kind === 1 ? 0.85 : 1),
        shade = r.r(0.7, 1.0);
      cards.push({ p, d, n, s, shade, ao: lerp(0.28, 1, sstep(0.3, 0.95, rel)) * lerp(0.7, 1, sstep(lo[1], hi[1], p[1])) });
    }
  shuffle(cards, r);
  const e = (every: number, scale: number) => emitCards(cards, kind, cc, cr, every, scale, seed);
  return {
    wood,
    leaf: [e(1, 1), e(3, 1.55), e(14, 3.0)],
    kind,
    size: [Math.max(Math.abs(lo[0]), hi[0], Math.abs(lo[2]), hi[2]) + 1, hi[1] + 1],
  };
}

/** Cedar: a straight trunk with drooping branches in a spiral, covered in needle sprays */
export function makeCedar(seed: number, H: number): TreeModel {
  const r = new RNG(seed),
    wood = lods(),
    cards: Card[] = [],
    pts: Vec3[] = [],
    rr: number[] = [],
    color: Vec3 = [1.1, 0.8, 0.66],
    mat = MAT.BARK;
  let p: Vec3 = [0, -0.4, 0],
    d: Vec3 = [0, 1, 0];
  for (let k = 0; k <= 12; k++) {
    const t = k / 12;
    pts.push(p);
    rr.push(H * 0.0165 * (1 - t * 0.95) + H * 0.011 * Math.exp(-t * 20));
    d = norm(add(mad(d, r.dir(), 0.022), mul(UP, 0.1)));
    p = mad(p, d, H / 12);
  }
  wood[0].tube(pts, rr, 12, { color, mat, uv: [2, 0.28] });
  wood[1].tube(pts, rr, 6, { color, mat, uv: [1, 0.28] });
  wood[2].tube([pts[0], pts[6], pts[12]], [rr[0], rr[6], rr[12]], 3, { color, mat });
  roots(wood, seed, H * 0.0275, color);
  const at = (t: number) => {
    const x = t * 12,
      k = Math.min(Math.floor(x), 11);
    return mix3(pts[k], pts[k + 1], x - k);
  };
  let t = r.r(0.15, 0.24),
    az = 0;
  const t0 = t,
    wide = H * r.r(0.17, 0.215);
  while (t < 0.985) {
    const u = (t - t0) / (1 - t0),
      L = wide * (Math.pow(1 - u, 0.8) * 0.94 + 0.06) * (0.55 + 0.45 * sstep(0, 0.14, u)) * r.r(0.72, 1.12);
    az += 2.4 + r.r(-0.35, 0.35);
    const o: Vec3 = [Math.cos(az), 0, Math.sin(az)],
      b = at(t),
      q: Vec3[] = [],
      qr: number[] = [],
      rise = lerp(-0.22, 0.55, u);
    for (let k = 0; k <= 4; k++) {
      const s = k / 4;
      q.push(add(mad(b, o, L * s), [0, L * (rise * s - 0.3 * s * s + 0.12 * s * s * s), 0]));
      qr.push(Math.max(0.012, L * 0.014 * (1 - s * 0.85)));
    }
    wood[0].tube(q, qr, 4, { color: mul(color, 0.8), mat });
    const n = Math.max(4, Math.floor(Math.fround(L * 3.6)));
    for (let k = 0; k < n; k++) {
      const s = (k + 0.55) / n,
        kk = Math.min(Math.floor(s * 4), 3),
        pp = mix3(q[kk], q[kk + 1], s * 4 - kk),
        dd = norm(sub(q[kk + 1], q[kk])),
        sd = mul(norm(cross(dd, UP)), k % 2 === 0 ? 1 : -1);
      for (let j = 0; j < 2; j++) {
        const a = r.r(0.5, 1.0),
          b2 = r.r(0.15, 0.85) * (j === 0 ? 1 : -0.6),
          c = r.r(-0.32, 0.12),
          dr = norm(add(add(mul(dd, a), mul(sd, b2)), mul(UP, c)));
        const nn = norm(mad(UP, r.dir(), 0.55)),
          size = (r.r(0.85, 1.3) * (0.62 + 0.38 * (1 - u)) * H) / 20,
          shade = r.r(0.62, 1.0);
        cards.push({ p: pp, d: dr, n: nn, s: size, shade, ao: lerp(0.26, 1, sstep(0.1, 0.95, s)) });
      }
    }
    t += r.r(0.0065, 0.0125) * (1 + 0.25 * (1 - u));
  }
  for (let k = 0; k < 6; k++)
    cards.push({ p: at(0.97), d: norm(mad(UP, r.dir(), 0.25)), n: [Math.cos(k), 0, Math.sin(k)], s: H * 0.055, shade: 0.95, ao: 1 });
  shuffle(cards, r);
  const e = (every: number, scale: number) => emitCards(cards, 2, [0, H * 0.42, 0], [wide, H * 0.75, wide], every, scale, seed);
  return { wood, leaf: [e(1, 1), e(4, 1.8), e(13, 3.0)], kind: 2, size: [wide * 1.2, H + 0.9] };
}

/** A round shrub: a few twigs inside a ball of leaves */
export function makeShrub(seed: number): TreeModel {
  const r = new RNG(seed),
    cards: Card[] = [],
    wood = lods(),
    cc: Vec3 = [0, 0.35, 0],
    cr: Vec3 = [0.95, 0.75, 0.95];
  wood.forEach((w, l) => {
    const q = new RNG(seed + 3);
    for (let k = 0; k < (l === 0 ? 9 : 3); k++) {
      const a = q.r(0, 6.28),
        b: Vec3 = [Math.cos(a) * 0.5, 0.75, Math.sin(a) * 0.5];
      w.tube([[0, -0.15, 0], mul(b, 0.55), b], [0.035, 0.022, 0.01], 4, { color: [0.8, 0.75, 0.7], mat: MAT.BARK });
    }
  });
  for (let k = 0; k < 420; k++) {
    const d = r.dir();
    d[1] = Math.abs(d[1]) * 0.95 - 0.1;
    const rad = Math.pow(r.f(), 0.33) * (0.82 + 0.2 * vnoise(d[0] * 2.2 + seed, d[1] * 2.2 + seed, d[2] * 2.2 + seed)),
      p = add(cc, [d[0] * cr[0] * rad, d[1] * cr[1] * rad, d[2] * cr[2] * rad]);
    const dd = norm(add(mad(d, r.dir(), 0.6), mul(UP, 0.25))),
      n = norm(mad(d, r.dir(), 0.7)),
      s = r.r(0.3, 0.5),
      shade = r.r(0.65, 1);
    cards.push({ p, d: dd, n, s, shade, ao: lerp(0.22, 1, sstep(0.45, 0.95, rad)) * lerp(0.55, 1, sat(p[1])) });
  }
  const e = (every: number, scale: number) => emitCards(cards, 3, cc, cr, every, scale, seed);
  return { wood, leaf: [e(1, 1), e(4, 1.8), e(12, 2.8)], kind: 3, size: [1.25, 1.5] };
}

/** A boulder: a subdivided icosahedron cut by random planes, then roughened. flat squashes it vertically */
export function makeRock(seed: number, subdiv: number, flat: number) {
  const m = new Mesh(),
    rng = new RNG(seed),
    t = (1 + Math.sqrt(5)) / 2;
  const p: Vec3[] = (
    [
      [-1, t, 0],
      [1, t, 0],
      [-1, -t, 0],
      [1, -t, 0],
      [0, -1, t],
      [0, 1, t],
      [0, -1, -t],
      [0, 1, -t],
      [t, 0, -1],
      [t, 0, 1],
      [-t, 0, -1],
      [-t, 0, 1],
    ] as Vec3[]
  ).map(v => norm(v));
  let f = [
    0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3,
    8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1,
  ];
  for (let s = 0; s < subdiv; s++) {
    const cache = new Map<number, number>(),
      nf: number[] = [];
    const mid = (a: number, b: number) => {
      const k = Math.min(a, b) * 1048576 + Math.max(a, b),
        c = cache.get(k);
      if (c !== undefined) return c;
      p.push(norm(add(p[a], p[b])));
      cache.set(k, p.length - 1);
      return p.length - 1;
    };
    for (let k = 0; k < f.length; k += 3) {
      const a = f[k],
        b = f[k + 1],
        c = f[k + 2],
        x = mid(a, b),
        y = mid(b, c),
        z = mid(c, a);
      nf.push(a, x, z, b, y, x, c, z, y, x, y, z);
    }
    f = nf;
  }
  const planes: [Vec3, number][] = [];
  for (let k = 0; k < 15; k++) {
    const d = rng.dir();
    planes.push([d, rng.r(0.62, 0.95)]);
  }
  const off = mul(rng.dir(), 50),
    sx = rng.r(0.85, 1.3),
    sz = rng.r(0.75, 1.05);
  const pts = p.map(d => {
    let r = 1.15;
    for (const [n, k] of planes) {
      const c = dot(d, n);
      if (c > 0.05) {
        const x = k / c,
          h = Math.max(0.05 - Math.abs(r - x), 0) / 0.05;
        r = Math.min(r, x) - h * h * 0.0125;
      }
    }
    r +=
      fbm(d[0] * 1.6 + off[0], d[1] * 1.6 + off[1], d[2] * 1.6 + off[2], 4) * 0.22 +
      fbm(d[0] * 6 + off[0], d[1] * 6 + off[1], d[2] * 6 + off[2], 3) * 0.065;
    return [d[0] * r * sx, d[1] * r * flat, d[2] * r * sz] as Vec3;
  });
  const n = pts.map((): Vec3 => [0, 0, 0]);
  for (let k = 0; k < f.length; k += 3) {
    const a = f[k],
      b = f[k + 1],
      c = f[k + 2],
      x = cross(sub(pts[b], pts[a]), sub(pts[c], pts[a]));
    for (const i of [a, b, c]) {
      n[i][0] += x[0];
      n[i][1] += x[1];
      n[i][2] += x[2];
    }
  }
  pts.forEach((q, k) =>
    m.add(q, norm(n[k]), [0, 0], rgba([1, 1, 1], lerp(0.45, 1, sstep(-0.6, 0.15, q[1] / flat))), MAT.ROCK | TRIPLANAR | MOSSY),
  );
  m.i.push(...f);
  return m;
}
