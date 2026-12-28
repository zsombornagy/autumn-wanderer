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
  /** the middle of the clump it belongs to, which it is lit as a part of */
  c?: Vec3;
}
function emitCards(cards: Card[], kind: Kind, crown: Vec3, crownR: Vec3, every: number, scale: number, seed: number) {
  const m = new Mesh(),
    r = new RNG(seed),
    droop = kind === 2 ? 0.24 : 0.1;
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
      ids: number[] = [],
      // near by a cedar's spray bends over along its length, in three pieces
      rows = kind === 2 && every === 1 ? [0, 0.4, 0.72, 1] : [0, 1];
    for (const [x, y] of rows.flatMap(y => [
      [-0.5, y],
      [0.5, y],
    ])) {
      const p = add(
        add(add(mad(c.p, sd, x * s * (kind === 2 ? 0.78 : 1)), mul(d, y * s - s * 0.08)), mul(UP, -y * y * s * droop)),
        mul(n, Math.abs(x) * -0.12 * s),
      );
      const rel = sub(p, crown),
        o = norm([rel[0] / crownR[0], rel[1] / crownR[1], rel[2] / crownR[2]]);
      const puff = c.c && norm(sub(p, c.c));
      const bn = puff
        ? norm(add(add(mul(puff, 0.75), mul(o, 0.4)), mul(UP, 0.12)))
        : norm(add(add(mul(o, kind === 2 ? 0.65 : 0.85), mul(n, dot(n, o) < 0 ? -0.35 : 0.35)), mul(UP, 0.12)));
      ids.push(m.add(p, bn, [flip ? 0.5 - x : 0.5 + x, 1 - y], col, kind | LEAF));
    }
    for (let k = 0; k + 1 < rows.length; k++) m.quad(ids[2 * k], ids[2 * k + 1], ids[2 * k + 3], ids[2 * k + 2]);
  }
  return m;
}
const lods = () => [new Mesh(), new Mesh(), new Mesh()];

/** The foot of a trunk of radius rad: it swells and splits into ridges that run out as roots, twist, fork and dive into the ground. One
 *  surface, so no root looks stuck on; thinner roots go on from the ends of the ridges. A random sequence of their own, so that the tree
 *  above stays as it was */
function roots(wood: Mesh[], seed: number, rad: number, color: Vec3, mat: number) {
  const r = new RNG(seed + 500),
    n = 6 + pick(r.f(), 4),
    turn = r.r(0, 6.28),
    ridges = Array.from({ length: n }, (_, k) => ({
      a: turn + ((k + r.r(-0.36, 0.36)) / n) * 6.283,
      long: rad * r.r(0.9, 3),
      wide: r.r(0.16, 0.3),
      bend: r.r(-0.35, 0.35),
      high: r.r(0.75, 1.3),
    })),
    top = rad * 2.6,
    shape = (a: number, v: number): Vec3 => {
      let out = 0,
        lift = 0;
      for (const q of ridges) {
        const off = Math.atan2(Math.sin(a - q.a - q.bend * v * v), Math.cos(a - q.a - q.bend * v * v)),
          w = q.wide * lerp(1.5, 0.62, v),
          k = Math.exp(-((off / w) ** 2));
        out = Math.max(out, k * q.long * Math.pow(v, 2.8) + k * rad * 0.2 * sstep(0.05, 0.5, v));
        lift = Math.max(lift, k * q.high);
      }
      const R = rad * (0.56 + 0.34 * Math.pow(v, 1.4)) + out,
        lump = 1 + 0.1 * v * (vnoise(Math.cos(a) * 2.3 + seed, v * 3.1, Math.sin(a) * 2.3) * 2 - 1),
        // between the ridges the wood goes under sooner than along them
        y = top * Math.pow(1 - v, 1.9) * (0.72 + 0.28 * lift) + rad * (0.2 * lift - 0.34 * v);
      return [Math.cos(a) * R * lump, y, Math.sin(a) * R * lump];
    },
    skirt = (m: Mesh, around: number, down: number) => {
      const base = m.count,
        col = rgba(color),
        flags = mat | TRIPLANAR | MOSSY;
      for (let j = 0; j <= down; j++)
        for (let i = 0; i <= around; i++) {
          const a = (i / around) * 2 * Math.PI,
            v = j / down,
            e = 0.012,
            p = shape(a, v),
            du = sub(shape(a + e * 3, v), shape(a - e * 3, v)),
            dv = sub(shape(a, Math.min(v + e, 1)), shape(a, Math.max(v - e, 0)));
          m.add(p, norm(cross(du, dv)), [i / 8, p[1]], col, flags);
        }
      for (let j = 0; j < down; j++)
        for (let i = 0; i < around; i++) {
          const a = base + j * (around + 1) + i;
          m.quad(a, a + 1, a + around + 2, a + around + 1);
        }
    };
  skirt(wood[0], 72, 14);
  skirt(wood[1], 26, 5);
  const run = (a: number, x: number, z: number, L: number, thick: number, fork: boolean) => {
    const pts: Vec3[] = [],
      rr: number[] = [],
      N = 9,
      wave = r.r(0, 6.28);
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      pts.push([x, thick * (0.45 + 0.55 * Math.sin(t * 8 + wave) * (0.4 + t)) - t * t * thick * 2.2, z]);
      rr.push(thick * (1 - 0.75 * t) * r.r(0.78, 1.2));
      if (fork && (i === 3 || i === 5) && r.f() < 0.6)
        run(a + (r.f() < 0.5 ? 1 : -1) * r.r(0.5, 1), x, z, L * r.r(0.4, 0.6), thick * (0.75 - 0.5 * t), false);
      a += r.r(-0.34, 0.34);
      x += (Math.cos(a) * L) / N;
      z += (Math.sin(a) * L) / N;
    }
    wood[0].tube(pts, rr, 7, { color, mat: mat | MOSSY, uv: [1, 0.9] });
  };
  for (const q of ridges) {
    const a = q.a + q.bend * 0.7,
      R = rad * 1.05 + q.long * 0.62;
    run(a, Math.cos(a) * R, Math.sin(a) * R, rad * r.r(2, 4.2), rad * r.r(0.1, 0.19), true);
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
  roots(wood, seed, H * 0.026 * 1.55, color, MAT.BARK);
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

/** Cedar (sugi): a straight trunk, bare below but for the stubs of dead branches, and a full, rounded crown: branches that sink and turn up at
 *  their ends, each with a few thick clumps of sprays like foxtails, close enough to hide the trunk */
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
    rr.push(H * 0.0145 * (1 - t * 0.95) + H * 0.009 * Math.exp(-t * 20));
    d = norm(add(mad(d, r.dir(), 0.022), mul(UP, 0.1)));
    p = mad(p, d, H / 12);
  }
  wood[0].tube(pts, rr, 12, { color, mat, uv: [2, 0.28] });
  wood[1].tube(pts, rr, 6, { color, mat, uv: [1, 0.28] });
  wood[2].tube([pts[0], pts[6], pts[12]], [rr[0], rr[6], rr[12]], 3, { color, mat });
  roots(wood, seed, H * 0.0235, color, MAT.BARK);
  const at = (t: number) => {
    const x = t * 12,
      k = Math.min(Math.floor(x), 11);
    return mix3(pts[k], pts[k + 1], x - k);
  };
  const t0 = r.r(0.24, 0.34),
    wide = H * r.r(0.145, 0.175),
    /** how wide the crown is at u, from its foot to its tip: fullest low down, round above, never a spike */
    girth = (u: number) => wide * (0.62 + 0.38 * sstep(0, 0.22, u)) * Math.pow(Math.max(0, 1 - Math.pow(u, 1.45)), 0.8);
  // dead stubs below the crown
  for (let k = 0; k < 11; k++) {
    const t = r.r(0.1, t0 + 0.05),
      a = r.r(0, 6.283),
      L = r.r(0.25, 1.5),
      b = at(t),
      o: Vec3 = [Math.cos(a), r.r(-0.35, 0.1), Math.sin(a)];
    wood[0].tube([b, mad(b, o, L * 0.6), add(mad(b, o, L), [0, -0.12 * L, 0])], [0.028, 0.017, 0.006], 4, {
      color: [0.75, 0.68, 0.6],
      mat,
    });
  }
  /** a clump of sprays round c, R across, that points along dir: a ball of them, denser towards the light */
  const clump = (c: Vec3, dir: Vec3, R: number, n: number, dark: number) => {
    const tone = r.r(0.72, 1.06);
    for (let k = 0; k < n; k++) {
      const y = 1 - (1.72 * (k + 0.5)) / n, // from the top round to well under the middle
        a = k * 2.4 + r.r(-0.3, 0.3),
        w = Math.sqrt(Math.max(0, 1 - y * y)),
        o = norm(add([Math.cos(a) * w, y * 0.9 + 0.1, Math.sin(a) * w], mul(dir, 0.55))),
        from: Vec3 = add(mad(c, o, R * 0.12), mul(dir, -R * 0.2)),
        grows = norm(add(add(add(mul(o, 0.8), mul(dir, 0.5)), mul(UP, 0.3)), mul(r.dir(), 0.22))),
        side = norm(cross(grows, Math.abs(grows[1]) > 0.85 ? dir : UP));
      cards.push({
        p: from,
        d: grows,
        n: norm(add(cross(side, grows), mul(r.dir(), 0.5))),
        s: R * r.r(1.05, 1.45),
        shade: tone * r.r(0.85, 1.12) * lerp(0.72, 1.08, sstep(-0.6, 0.8, y)),
        ao: dark * lerp(0.4, 1, sstep(-0.7, 0.65, y)),
        c: mad(c, UP, -R * 0.25),
      });
    }
  };
  let t = t0,
    az = r.r(0, 6.28);
  while (t < 0.965) {
    const u = (t - t0) / (1 - t0),
      L = girth(u) * r.r(0.74, 1.14);
    az += 2.4 + r.r(-0.4, 0.4);
    const o: Vec3 = [Math.cos(az), 0, Math.sin(az)],
      b = at(t),
      q: Vec3[] = [],
      qr: number[] = [],
      rise = lerp(-0.3, 0.5, u);
    for (let k = 0; k <= 5; k++) {
      const s = k / 5;
      q.push(add(mad(b, o, L * s), [0, L * (rise * s - 0.42 * s * s + 0.46 * s * s * s), 0]));
      qr.push(Math.max(0.01, L * 0.015 * (1 - s * 0.85)));
    }
    wood[0].tube(q, qr, 4, { color: mul(color, 0.7), mat });
    // the clumps: the largest at the end, smaller ones behind it to both sides
    const big = (0.6 + 0.13 * L) * r.r(0.85, 1.15),
      n = Math.max(1, Math.round(L / 1.05)),
      side: Vec3 = [-o[2], 0, o[0]];
    for (let k = 0; k < n; k++) {
      const s = 1 - (k / n) * 0.8,
        i = Math.min(Math.floor(s * 5), 4),
        on = mix3(q[i], q[i + 1], s * 5 - i),
        dir = norm(sub(q[i + 1], q[i])),
        out = k ? (k % 2 ? 1 : -1) * L * r.r(0.1, 0.26) * s : 0,
        R = big * (k ? r.r(0.72, 0.95) : 1);
      clump(
        add(on, add(mul(side, out), [0, R * 0.12, 0])),
        norm(add(dir, mul(side, out * 0.6))),
        R,
        k ? 13 : 19,
        lerp(0.36, 1, sstep(0.3, 0.95, s)),
      );
    }
    t += r.r(0.007, 0.0125) * (25 / H) * (1 + 0.35 * u);
  }
  // the top: a blunt dome of upright clumps, not a spike
  for (let k = 0; k < 5; k++) {
    const a = k * 2.4;
    clump(add(at(0.955 + 0.012 * k), [Math.cos(a) * 0.28, 0, Math.sin(a) * 0.28]), [0, 1, 0], H * 0.024, 9, 1);
  }
  shuffle(cards, r);
  const e = (every: number, scale: number) => emitCards(cards, 2, [0, H * 0.55, 0], [wide, H * 0.5, wide], every, scale, seed);
  return { wood, leaf: [e(1, 1), e(2, 1.25), e(6, 1.95)], kind: 2, size: [wide * 1.3, H + 0.9] };
}

/** A young cedar in the shade of the old ones: a thin stem with whorls of drooping sprays down to the ground */
export function makeSapling(seed: number, H: number): TreeModel {
  const r = new RNG(seed),
    wood = lods(),
    cards: Card[] = [],
    lean: Vec3 = [r.r(-0.06, 0.06), 1, r.r(-0.06, 0.06)],
    wide = H * 0.3;
  wood.forEach((w, l) =>
    w.tube([[0, -0.15, 0], mul(lean, H * 0.5), mul(lean, H)], [H * 0.011, H * 0.007, 0.004], l ? 3 : 6, {
      color: [1.0, 0.75, 0.6],
      mat: MAT.BARK,
    }),
  );
  let az = 0;
  for (let t = 0.07; t < 0.96; t += r.r(0.035, 0.06)) {
    const n = 4,
      L = wide * (1 - t) ** 0.8 * (0.6 + 0.4 * sstep(0, 0.25, t)) + 0.08;
    for (let k = 0; k < n; k++) {
      az += (2 * Math.PI) / n + r.r(-0.35, 0.35);
      const o: Vec3 = [Math.cos(az), 0, Math.sin(az)],
        b = mul(lean, H * t),
        l = L * r.r(0.65, 1.2),
        shade = r.r(0.7, 1.05);
      if (r.f() < 0.5)
        wood[0].tube([b, add(mad(b, o, l * 0.8), [0, -0.12 * l, 0])], [0.008, 0.003], 3, { color: [0.7, 0.55, 0.42], mat: MAT.BARK });
      for (const s of [0.15, 0.5]) {
        const d = norm(add(o, [r.r(-0.35, 0.35), lerp(-0.25, 0.5, t) + r.r(-0.2, 0.2), r.r(-0.35, 0.35)]));
        cards.push({
          p: add(mad(b, o, l * s), [0, -0.1 * l * s, 0]),
          d,
          n: norm(mad(UP, r.dir(), 0.55)),
          s: l * r.r(0.75, 1.05) + 0.1,
          shade: shade * lerp(0.8, 1.05, t),
          ao: lerp(0.5, 1, sat(s + t * 0.4)),
        });
      }
    }
  }
  for (let k = 0; k < 4; k++)
    cards.push({ p: mul(lean, H * 0.9), d: norm(mad(UP, r.dir(), 0.3)), n: [Math.cos(k), 0, Math.sin(k)], s: H * 0.14, shade: 1, ao: 1 });
  shuffle(cards, r);
  const e = (every: number, scale: number) => emitCards(cards, 2, [0, H * 0.4, 0], [wide, H * 0.6, wide], every, scale, seed);
  return { wood, leaf: [e(1, 1), e(2, 1.3), e(5, 1.9)], kind: 2, size: [wide * 1.3, H * 1.05] };
}
/** What grows between the trunks: thin stems from one foot that lean out and arch over, their leaves lying in tiers towards the light.
 *  kind 0: a young maple; 3: a bush as tall as a person */
export function makeUndergrowth(seed: number, kind: 0 | 3, H: number): TreeModel {
  const r = new RNG(seed),
    wood = lods(),
    cards: Card[] = [],
    stems = kind === 0 ? 4 : 8,
    look = { color: (kind === 0 ? [0.72, 0.62, 0.52] : [0.6, 0.52, 0.42]) as Vec3, mat: MAT.BARK },
    cc: Vec3 = [0, H * 0.6, 0],
    R = H * (kind === 0 ? 0.55 : 0.6);
  for (let k = 0; k < stems; k++) {
    const az = (k / stems) * 6.283 + r.r(-0.5, 0.5),
      o: Vec3 = [Math.cos(az), 0, Math.sin(az)],
      tall = H * r.r(0.65, 1),
      out = tall * r.r(0.22, 0.6),
      at = (t: number): Vec3 => add(mul(o, out * t ** 1.5), [0, tall * (t - 0.14 * t ** 4) - 0.1, 0]),
      line = [0, 0.25, 0.5, 0.75, 1].map(at);
    wood[0].tube(
      line,
      [0.02, 0.016, 0.012, 0.008, 0.004].map(w => (w * H) / 2.4),
      5,
      look,
    );
    for (const l of [1, 2]) wood[l].tube([line[0], line[2], line[4]], [0.018, 0.012, 0.005], 3, look);
    for (let j = 0; j < (kind === 0 ? 7 : 5); j++) {
      const t = r.r(kind === 0 ? 0.35 : 0.22, 1),
        b = at(t),
        a = az + r.r(-1.9, 1.9),
        w: Vec3 = [Math.cos(a), r.r(0, 0.35), Math.sin(a)],
        l = H * r.r(0.12, 0.3),
        end = mad(b, w, l),
        shade = r.r(0.68, 1.05);
      wood[0].tube([b, mad(b, w, l * 0.5), add(end, [0, -0.04, 0])], [0.007, 0.005, 0.002], 3, look);
      for (let i = 0; i < (kind === 0 ? 9 : 8); i++) {
        const s = r.r(0.25, 1.1),
          p = add(mad(b, w, l * s), [r.r(-0.14, 0.14), r.r(-0.05, 0.07), r.r(-0.14, 0.14)]);
        cards.push({
          p,
          d: norm(add(w, [r.r(-0.8, 0.8), r.r(-0.3, 0.15), r.r(-0.8, 0.8)])),
          n: norm(mad(UP, r.dir(), kind === 0 ? 0.35 : 0.6)),
          s: r.r(0.26, 0.42) * (H / 2.4) * (kind === 0 ? 0.9 : 1),
          shade: shade * r.r(0.85, 1.1),
          ao: lerp(0.5, 1, sat(p[1] / H)),
        });
      }
    }
  }
  shuffle(cards, r);
  const e = (every: number, scale: number) => emitCards(cards, kind, cc, [R, H * 0.6, R], every, scale, seed);
  return { wood, leaf: [e(1, 1), e(2, 1.35), e(5, 2)], kind, size: [R * 1.4, H * 1.1] };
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
  m.faces(f);
  return m;
}

/** Every second leaf card (four vertices each), larger by as much as leaves the shade about as deep. For shadows on phones */
export function fewerLeaves(m: Mesh, grow = 1.35) {
  const out = new Mesh();
  for (let k = 0; k + 4 <= m.count; k += 8) {
    const at = (j: number, a: number) => m.f[(k + j) * 8 + a],
      mid = [0, 1, 2].map(a => (at(0, a) + at(1, a) + at(2, a) + at(3, a)) / 4),
      base = out.count;
    for (let j = 0; j < 4; j++)
      out.add(
        mid.map((c, a) => c + (at(j, a) - c) * grow),
        [at(j, 3), at(j, 4), at(j, 5)],
        [at(j, 6), at(j, 7)],
        m.u[(k + j) * 2],
        m.u[(k + j) * 2 + 1],
      );
    out.quad(base, base + 1, base + 3, base + 2);
  }
  return out;
}
