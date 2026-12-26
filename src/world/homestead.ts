// What makes a farmhouse look lived in: a thatched roof laid in bundles over round rafters, and what stands about in the yard and hangs under the
// eaves. Each function draws into the mesh m, in the building's own frame; things to bump into come back as boxes
import {
  RNG,
  UP,
  add,
  cross,
  lerp,
  mad,
  mix3,
  mul,
  norm,
  qmul,
  qrot,
  quat,
  sat,
  sub,
  vnoise,
  type Quat,
  type Vec2,
  type Vec3,
} from '../math.js';
import { MAT, METAL, Mesh, rgba } from './mesh.js';
import { curtain } from './buildings.js';
import { makeRock } from './nature.js';
import { box, type Box } from './parts.js';

const WOOD = MAT.WOOD,
  X: Vec3 = [1, 0, 0],
  Z: Vec3 = [0, 0, 1],
  bamboo: Vec3 = [0.6, 0.52, 0.3],
  oldWood: Vec3 = [0.3, 0.22, 0.15],
  rope: Vec3 = [0.42, 0.34, 0.2],
  iron: Vec3 = [0.1, 0.1, 0.105];

/** Another mesh, turned, scaled and moved to c */
function put(m: Mesh, part: Mesh, c: Vec3, q: Quat = [0, 0, 0, 1], s = 1, tint: Vec3 | null = null) {
  const base = m.count;
  for (let k = 0; k < part.count; k++) {
    const f = part.f.slice(k * 8, k * 8 + 8);
    m.add(
      add(c, qrot(q, [f[0] * s, f[1] * s, f[2] * s])),
      qrot(q, [f[3], f[4], f[5]]),
      [f[6], f[7]],
      tint ? rgba(tint, (part.u[k * 2] >>> 24) / 255) : part.u[k * 2],
      part.u[k * 2 + 1],
    );
  }
  for (const i of part.i) m.i.push(base + i);
}
/** A flat round end, facing n */
function disc(m: Mesh, c: Vec3, n: Readonly<Vec3>, r: number, sides: number, color: Vec3, mat: number) {
  const a = norm(cross(n, Math.abs(n[1]) < 0.9 ? UP : X)),
    b = cross(n, a),
    col = rgba(color),
    mid = m.add(c, n, [0.12, 0.12], col, mat);
  for (let k = 0; k <= sides; k++) {
    const t = (k / sides) * 2 * Math.PI,
      e = add(mul(a, Math.cos(t)), mul(b, Math.sin(t)));
    m.add(mad(c, e, r), n, [0.12 + Math.cos(t) * Math.min(r * 0.6, 0.09), 0.12 + Math.sin(t) * r * 0.6], col, mat);
    if (k) m.tri(mid, mid + k, mid + k + 1);
  }
}
/** A round pole from a to b, its ends closed */
export function pole(m: Mesh, a: Vec3, b: Vec3, r: number, color: Vec3, sides = 7, mat: number = WOOD, end: Vec3 = color) {
  const d = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
  m.tube([a, b], [r, r * 0.92], sides, { color, mat, uv: [r * 5, 0.6] });
  disc(m, a, mul(d, -1), r, sides, end, WOOD);
  disc(m, b, d, r * 0.92, sides, end, WOOD);
}
/** A pointed wisp of straw, seen from both sides, shaded as if it lay in a surface facing n */
function wisp(m: Mesh, p: Vec3, dir: Vec3, len: number, w: number, n: Vec3, color: Vec3) {
  const s = mul(norm(cross(dir, n)), w),
    c = rgba(color),
    a = m.add(add(p, s), n, [0, 0], c, MAT.STRAW),
    b = m.add(add(p, mul(s, -1)), n, [0.03, 0], c, MAT.STRAW),
    t = m.add(mad(p, dir, len), n, [0.015, len * 0.4], c, MAT.STRAW);
  m.tri(a, b, t);
  m.tri(b, a, t);
}

export interface Thatch {
  /** half length along the ridge (x), eaves at ±hz and height y0, ridge at y1 (all on the underside), thickness */
  hx: number;
  hz: number;
  y0: number;
  y1: number;
  t: number;
  color: Vec3;
  /** how far the middle of the ridge has sunk, m */
  sag: number;
  /** how much moss has grown on it, 0..1 */
  moss: number;
  /** a mend in newer straw on the front slope: x, distance down the slope (0..1), half width, half height (0..1), or null */
  mend: [number, number, number, number] | null;
  seed: number;
}
/** A gable roof of thatch: courses of bundles that overlap like shingles, uneven, ragged along the eaves and the gables, on round rafters and
 *  battens tied with rope, with a ridge of bark and bundles held down by crossed poles */
export function thatchRoof(m: Mesh, o: Thatch) {
  const { hx, hz, y0, y1, t, color, seed } = o,
    r = new RNG(seed),
    L = Math.hypot(hz, y1 - y0),
    a = Math.atan2(y1 - y0, hz),
    NX = 84,
    NV = 34,
    off = seed * 7.3;
  const sunk = (x: number, v: number) => o.sag * (1 - (x / hx) ** 2) * (1 - 0.75 * v) + 0.02 * vnoise(x * 0.8, off, v);
  for (const s of [1, -1]) {
    const n: Vec3 = [0, Math.cos(a), s * Math.sin(a)],
      down: Vec3 = [0, -Math.sin(a), s * Math.cos(a)];
    /** a point on the underside, v from the ridge (0) to the eave (1) */
    const under = (x: number, v: number): Vec3 => [x, lerp(y1, y0, v) - sunk(x, v), s * hz * v];
    /** which course of bundles, and how far down it */
    const course = (x: number, v: number) =>
      v * 8 + 0.16 * vnoise(x * 0.9, off + s * 9, 3) + 0.2 * vnoise(x * 5, off, s * 4 + Math.floor(v * 8) * 3.3);
    const thick = (x: number, v: number) => {
      const c = course(x, v),
        f = c - Math.floor(c),
        bundle = vnoise(x * 4.2 + Math.floor(c) * 3.7, off + s, Math.floor(c) * 1.9);
      return (
        t * (0.9 + 0.16 * Math.sin(Math.PI * Math.min(v * 1.1, 1))) +
        0.055 * (f - 0.5) +
        0.035 * bundle +
        0.045 * vnoise(x * 0.7, v * 3, off + s * 5) -
        0.1 * sat((v - 0.965) / 0.035) ** 2 // rounded off at the eave
      );
    };
    const verge = (v: number, k: number) => hx + 0.05 * vnoise(v * 9, off + s * 2, k) + 0.03 * vnoise(v * 31, off, k);
    const tone = (x: number, v: number, f: number): Vec3 => {
      const c = course(x, v),
        k = Math.floor(c),
        b = 0.86 + 0.2 * vnoise(x * 3.1 + k * 5.3, k * 2.7, off) + 0.13 * vnoise(x * 13, k * 4.1, off + s);
      let col = mix3(color, [0.37, 0.325, 0.255], sat(0.35 + 0.5 * vnoise(x * 0.6, v * 2.4, off + 40))); // greyed by the weather, unevenly
      const [mx, mv, mw, mh] = o.mend ?? [0, 0, 0, 0];
      if (o.mend && s > 0) {
        const e = Math.max(Math.abs(x - mx) / mw, Math.abs(v - mv) / mh) + 0.18 * vnoise(x * 6, v * 20, 5);
        if (e < 1) col = [0.78, 0.63, 0.33];
      }
      const moss = o.moss * sat(0.2 + 1.6 * vnoise(x * 0.9, v * 4, off + 80) + 0.5 * v - (s > 0 ? 0.25 : 0));
      return mul(mix3(col, [0.2, 0.26, 0.08], moss), b * (0.86 + 0.2 * (c - k)) * f);
    };
    // the surface
    const at = (i: number, j: number): { p: Vec3; x: number; v: number } => {
      const v = j / NV,
        u = (i / NX) * 2 - 1,
        x = u * verge(v, Math.sign(u));
      return { p: mad(under(x, v), n, thick(x, v)), x, v };
    };
    const base = m.count,
      P = Array.from({ length: NV + 1 }, (_, j) => Array.from({ length: NX + 1 }, (_, i) => at(i, j)));
    for (let j = 0; j <= NV; j++)
      for (let i = 0; i <= NX; i++) {
        const { p, x, v } = P[j][i],
          du = sub(P[j][Math.min(i + 1, NX)].p, P[j][Math.max(i - 1, 0)].p),
          dv = sub(P[Math.min(j + 1, NV)][i].p, P[Math.max(j - 1, 0)][i].p),
          nn = mul(norm(cross(dv, du)), s);
        m.add(p, nn, [x * 0.6, v * L * 0.13 + 0.07 * vnoise(x * 2, v * 3, off)], rgba(tone(x, v, 1)), MAT.STRAW);
      }
    for (let j = 0; j < NV; j++)
      for (let i = 0; i < NX; i++) {
        const k = base + j * (NX + 1) + i;
        if (s > 0) m.quad(k, k + NX + 1, k + NX + 2, k + 1);
        else m.quad(k, k + 1, k + NX + 2, k + NX + 1);
      }
    // the cut face along the eave, slanting back underneath, and the faces at the gables: straw seen end on, darker below
    const strip = (top: (k: number) => Vec3, bottom: (k: number) => Vec3, N: number, nn: Vec3, flip: boolean, span: number) => {
      const b = m.count,
        rows = 4;
      for (let j = 0; j <= rows; j++)
        for (let k = 0; k <= N; k++) {
          const q = mix3(top(k), bottom(k), j / rows),
            f = (0.78 - 0.4 * (j / rows)) * (0.9 + 0.25 * vnoise(k * 0.9, j * 2.1, off + s));
          m.add(q, nn, [(k / N) * span, (j / rows) * 0.09], rgba(mul(color, f)), MAT.STRAW);
        }
      for (let j = 0; j < rows; j++)
        for (let k = 0; k < N; k++) {
          const q = b + j * (N + 1) + k;
          if (flip) m.quad(q, q + 1, q + N + 2, q + N + 1);
          else m.quad(q, q + N + 1, q + N + 2, q + 1);
        }
    };
    const facing = norm(add(down, mul(n, -0.35)));
    strip(
      i => at(i, NV).p,
      i => under(at(i, NV).x, 0.955),
      NX,
      facing,
      s < 0,
      hx * 1.2,
    );
    for (const g of [1, -1])
      strip(
        j => at(g > 0 ? NX : 0, j).p,
        j => under(g * verge(j / NV, g) * 0.985, Math.min(j / NV, 0.955)),
        NV,
        [g, 0, 0],
        g * s > 0,
        L * 0.6,
      );
    // loose ends: along the eave, out at the gables, and lifting here and there from the courses
    for (let x = -hx; x < hx; x += r.r(0.012, 0.03)) {
      const p = mix3(mad(under(x, 1), n, thick(x, 1)), under(x, 0.955), r.f() ** 1.4),
        d = norm(add(add(mul(down, 1), [r.r(-0.35, 0.35), -r.r(0, 0.7), 0]), mul(n, r.r(-0.1, 0.25))));
      wisp(m, mad(p, down, -0.02), d, r.r(0.05, 0.13) * (r.f() < 0.06 ? 1.9 : 1), r.r(0.005, 0.012), facing, mul(color, r.r(0.45, 1.05)));
    }
    for (const g of [1, -1])
      for (let v = 0.02; v < 0.99; v += r.r(0.004, 0.009)) {
        const x = g * verge(v, g),
          p = mix3(mad(under(x, v), n, thick(x, v)), under(x, v), r.f());
        wisp(
          m,
          [p[0] - g * 0.02, p[1], p[2]],
          norm([g, -r.r(0, 0.5), s * r.r(-0.1, 0.7)]),
          r.r(0.04, 0.11),
          r.r(0.005, 0.011),
          norm([g, 0.4, 0]),
          mul(color, r.r(0.45, 1)),
        );
      }
    for (let k = 0; k < 900; k++) {
      const x = r.r(-hx, hx) * 0.98,
        v = r.r(0.06, 0.97),
        c = course(x, v),
        d = norm(add(down, add(mul(n, r.r(0.02, 0.22)), [r.r(-0.25, 0.25), 0, 0])));
      if (c - Math.floor(c) < 0.55) continue; // from the butts of a course, not its middle
      wisp(m, mad(under(x, v), n, thick(x, v) - 0.008), d, r.r(0.06, 0.16), r.r(0.005, 0.012), n, mul(tone(x, v, 1), r.r(0.9, 1.45)));
    }
    // underneath: the thatch between round rafters and split bamboo battens, sooty
    const ub = m.count,
      dark: Vec3 = mul(color, 0.42);
    for (let j = 0; j <= 6; j++)
      for (let i = 0; i <= 12; i++) {
        const x = ((i / 12) * 2 - 1) * hx * 0.985,
          v = (j / 6) * 0.955;
        m.add(under(x, v), mul(n, -1), [x * 0.6, v * L * 0.13], rgba(dark), MAT.STRAW);
      }
    for (let j = 0; j < 6; j++)
      for (let i = 0; i < 12; i++) {
        const k = ub + j * 13 + i;
        if (s > 0) m.quad(k, k + 1, k + 14, k + 13);
        else m.quad(k, k + 13, k + 14, k + 1);
      }
    for (let k = 0; k <= 10; k++) {
      const v = 0.05 + (k / 10) * 0.87;
      m.tube(
        [-1, -0.5, 0, 0.5, 1].map(x => mad(under(x * hx * 0.97, v), n, -0.012)),
        [0.017, 0.017, 0.017, 0.017, 0.017],
        5,
        { color: mul(bamboo, r.r(0.4, 0.6)), mat: WOOD, uv: [0.1, 0.4] },
      );
    }
    for (let k = 0; k <= 14; k++) {
      const x = ((k / 14) * 2 - 1) * (hx - 0.16) + r.r(-0.04, 0.04),
        q = r.r(0.036, 0.048),
        end = r.r(0.955, 0.985);
      pole(
        m,
        mad(under(x, 0.0), n, -0.03 - q),
        mad(under(x + r.r(-0.04, 0.04), end), n, -0.03 - q),
        q,
        mul(oldWood, r.r(0.45, 0.7)),
        7,
        WOOD,
        [0.42, 0.33, 0.22],
      );
    }
  }
  // the ridge: a roll of bundles and bark, tied down over three poles, with pairs of crossed poles astride it
  const top = (x: number) => y1 + t * 0.92 - sunk(x, 0),
    pts: Vec3[] = [],
    rr: number[] = [];
  for (let k = 0; k <= 26; k++) {
    const x = ((k / 26) * 2 - 1) * (hx + 0.1);
    pts.push([x, top(x) - 0.03, 0]);
    rr.push(t * 0.5 + 0.02 * vnoise(x * 3, off, 7));
  }
  m.tube(pts, rr, 14, { color: mul(color, 0.62), mat: MAT.STRAW, uv: [0.6, 0.5] });
  for (const g of [0, 26]) {
    const nx: Vec3 = [g ? 1 : -1, 0, 0];
    disc(m, pts[g], nx, rr[g], 14, mul(color, 0.5), MAT.STRAW);
    for (let k = 0; k < 90; k++) {
      const b = r.r(0, 6.283),
        q = rr[g] * Math.sqrt(r.f());
      wisp(
        m,
        add(pts[g], [-nx[0] * 0.01, Math.sin(b) * q, Math.cos(b) * q]),
        norm([nx[0], r.r(-0.6, 0.3), r.r(-0.4, 0.4)]),
        r.r(0.04, 0.12),
        0.009,
        nx,
        mul(color, r.r(0.4, 0.9)),
      );
    }
  }
  for (const [y, z] of [
    [t * 0.53, 0],
    [t * 0.36, 0.2],
    [t * 0.36, -0.2],
  ])
    m.tube(
      pts.filter((_, k) => k % 2 === 0).map(p => add(p, [0, y, z])),
      pts.filter((_, k) => k % 2 === 0).map(() => 0.028),
      6,
      { color: mul(bamboo, 0.8), mat: WOOD, uv: [0.15, 0.5] },
    );
  for (let k = 0; k < 7; k++) {
    const x = ((k + 0.5) / 7) * 2 * hx - hx + r.r(-0.08, 0.08),
      y = top(x);
    for (const s of [1, -1]) {
      const v = 0.3 + r.r(-0.02, 0.02),
        foot: Vec3 = [x + s * 0.05, lerp(y1, y0, v) - sunk(x, v) + Math.cos(a) * (t + 0.09), s * (hz * v + Math.sin(a) * (t + 0.09))],
        head: Vec3 = [x + s * 0.05, y + t * 0.5 + 0.16, -s * 0.2];
      pole(m, foot, head, 0.038, mul(oldWood, r.r(0.8, 1.1)), 6, WOOD, [0.5, 0.42, 0.3]);
    }
    m.box([x, y + t * 0.5 + 0.04, 0], [0.1, 0.022, 0.03], undefined, { color: rope, mat: MAT.STRAW, bevel: 0.01 });
  }
}

/** Split firewood stacked against a side wall: g the side (1 or -1), wall its x, z0 to z1 along it, h high, on two bearers, a mat over it */
export function firewood(m: Mesh, g: number, wall: number, z0: number, z1: number, h: number, seed: number): Box {
  const r = new RNG(seed),
    d = 0.118;
  for (const x of [0.12, 0.36]) pole(m, [g * (wall + x), 0.03, z0], [g * (wall + x), 0.03, z1], 0.04, mul(oldWood, 0.8));
  let row = 0;
  for (let y = 0.13; y < h; y += d * 0.86, row++)
    for (let z = z0 + 0.07 + (row % 2) * d * 0.5; z < z1 - 0.05; z += d) {
      if (y > h * 0.8 && r.f() < 0.35) continue; // some already burnt
      const q = r.r(0.047, 0.068),
        c: Vec3 = [g * wall, y + r.r(-0.012, 0.012), z + r.r(-0.015, 0.015)],
        split = r.f() < 0.6,
        pale = mix3([0.62, 0.45, 0.27], [0.46, 0.33, 0.2], r.f());
      pole(
        m,
        add(c, [g * r.r(0, 0.05), 0, 0]),
        add(c, [g * r.r(0.42, 0.52), r.r(-0.01, 0.01), r.r(-0.015, 0.015)]),
        split ? q * 1.08 : q,
        split ? mul(pale, 0.75) : [0.62, 0.52, 0.44],
        split ? 5 : 8,
        split ? WOOD : MAT.BARK,
        pale,
      );
    }
  const mid = (z0 + z1) / 2;
  for (let k = 0; k < 5; k++)
    m.box(
      [g * (wall + 0.27), h + 0.07 + r.r(0, 0.02), lerp(z0, z1, (k + 0.5) / 5)],
      [0.33, 0.012, (z1 - z0) / 10 + 0.02],
      quat(-g * 0.12, Z),
      {
        color: mul(oldWood, r.r(0.8, 1.3)),
        mat: WOOD,
        bevel: 0.004,
      },
    );
  for (const z of [z0 + 0.25, mid + 0.1, z1 - 0.2]) stoneAt(m, [g * (wall + 0.25), h + 0.13, z], 0.085, seed + z);
  return box([g * (wall + 0.26), h / 2, mid], [0.3, h / 2 + 0.05, (z1 - z0) / 2]);
}
/** A small field stone */
const STONES = new Map<number, Mesh>();
export function stoneAt(m: Mesh, c: Vec3, s: number, seed: number) {
  const k = Math.abs(Math.floor(seed * 7)) % 4;
  if (!STONES.has(k)) STONES.set(k, makeRock(300 + k * 11, 1, 0.62));
  put(m, STONES.get(k)!, c, quat(seed * 2.7, UP), s, mul([0.82, 0.8, 0.76], 0.85 + 0.25 * vnoise(seed * 3.1, 1, 2)));
}
/** An axe driven into wood at c: the edge buried in it, the head standing on it, the handle rising away at a slant towards yaw */
function axe(m: Mesh, c: Vec3, yaw: number) {
  // its own frame: y up the handle, x from the back of the head to the edge, which points down into the wood
  const q = qmul(quat(yaw, UP), quat(-0.95, Z)),
    eye = add(c, qrot(quat(yaw, UP), [-0.064, 0.066, 0])),
    P = (x: number, y: number, z: number): Vec3 => add(eye, qrot(q, [x, y, z]));
  pole(m, P(0, -0.045, 0), P(0, 0.6, 0), 0.0155, [0.5, 0.38, 0.24], 7);
  // a wedge: thick at the back, thin at the edge, which is a little longer than the back
  const back = [P(-0.035, -0.027, -0.017), P(-0.035, 0.027, -0.017), P(-0.035, 0.027, 0.017), P(-0.035, -0.027, 0.017)],
    edge = [P(0.11, -0.05, -0.0015), P(0.11, 0.036, -0.0015), P(0.11, 0.036, 0.0015), P(0.11, -0.05, 0.0015)],
    mat = WOOD | METAL;
  m.face([back[3], back[2], back[1], back[0]], iron, mat);
  m.face([back[0], back[1], edge[1], edge[0]], iron, mat);
  m.face([back[2], back[3], edge[3], edge[2]], iron, mat);
  m.face([back[1], back[2], edge[2], edge[1]], iron, mat);
  m.face([back[3], back[0], edge[0], edge[3]], iron, mat);
}
/** A stump to split wood on, an axe in it, split pieces and chips round it */
export function choppingBlock(m: Mesh, x: number, z: number, seed: number): Box {
  const r = new RNG(seed),
    H = 0.42;
  m.tube(
    [
      [x, -0.1, z],
      [x, 0.06, z],
      [x, H, z],
    ],
    [0.3, 0.25, 0.235],
    12,
    { color: [0.75, 0.66, 0.58], mat: MAT.BARK, uv: [1, 0.6] },
  );
  disc(m, [x, H, z], UP, 0.235, 12, [0.55, 0.42, 0.27], WOOD);
  axe(m, [x, H, z], r.r(0, 6.283));
  for (let k = 0; k < 9; k++) {
    const b = r.r(0, 6.283),
      d = r.r(0.42, 0.95),
      p: Vec3 = [x + Math.cos(b) * d, 0.045, z + Math.sin(b) * d],
      t = r.r(0, 3.14);
    pole(m, p, add(p, [Math.cos(t) * 0.4, r.r(0, 0.05), Math.sin(t) * 0.4]), 0.055, [0.5, 0.37, 0.23], 3, WOOD, [0.6, 0.45, 0.28]);
  }
  for (let k = 0; k < 60; k++) {
    const b = r.r(0, 6.283),
      d = 0.25 + 0.8 * r.f() ** 1.5;
    m.box([x + Math.cos(b) * d, 0.012, z + Math.sin(b) * d], [r.r(0.012, 0.04), 0.005, r.r(0.008, 0.018)], quat(r.r(0, 6), UP), {
      color: mul([0.66, 0.5, 0.31], r.r(0.7, 1.1)),
      mat: WOOD,
      bevel: 0.002,
    });
  }
  return box([x, H / 2, z], [0.22, H / 2, 0.22]);
}
/** A tub of rainwater under the eave: staves, two hoops, the water, a ladle across it */
export function tub(m: Mesh, x: number, y: number, z: number, R: number, H: number): Box {
  m.lathe(
    [x, y, z],
    [
      [R * 0.88, 0],
      [R, H],
      [R * 0.92, H],
      [R * 0.9, H - 0.07],
    ],
    18,
    { color: [0.44, 0.33, 0.22], mat: WOOD, uv: [3, 0.6] },
  );
  for (const k of [0.18, 0.76])
    m.lathe(
      [x, y + H * k, z],
      [
        [R * (0.89 + 0.12 * k), 0],
        [R * (0.93 + 0.12 * k), 0.012],
        [R * (0.93 + 0.12 * k), 0.032],
        [R * (0.89 + 0.12 * k), 0.045],
      ],
      18,
      { color: mul(bamboo, 0.7), mat: MAT.STRAW },
    );
  disc(m, [x, y + H - 0.06, z], UP, R * 0.91, 18, [0.03, 0.04, 0.045], WOOD | METAL);
  pole(m, [x - R * 1.15, y + H + 0.02, z + 0.06], [x + R * 0.7, y + H + 0.02, z - 0.05], 0.011, bamboo, 5);
  m.lathe(
    [x + R * 0.72, y + H - 0.02, z - 0.055],
    [
      [0.05, 0],
      [0.055, 0.075],
      [0.047, 0.075],
      [0.045, 0.02],
      [0, 0.02],
    ],
    10,
    { color: bamboo, mat: WOOD },
  );
  return box([x, y + H / 2, z], [R, H / 2, R]);
}
const persimmon = (m: Mesh, c: Vec3, s: number, k: number) => {
  m.lathe(
    [c[0], c[1] - s * 0.8, c[2]],
    [
      [0, 0],
      [s * 0.75, s * 0.3],
      [s, s * 0.85],
      [s * 0.7, s * 1.4],
      [0, s * 1.5],
    ],
    8,
    { color: mul([0.86, 0.27, 0.035], k), mat: MAT.PLASTER, uv: [0.1, 0.4] },
  );
  m.box([c[0], c[1] + s * 0.72, c[2]], [s * 0.42, s * 0.07, s * 0.42], quat(c[0] * 40, UP), {
    color: [0.2, 0.17, 0.06],
    mat: WOOD,
    bevel: 0.002,
  });
};
/** A woven basket, with persimmons in it or empty */
export function basket(m: Mesh, c: Vec3, R: number, H: number, fruit: number, seed: number) {
  const r = new RNG(seed);
  m.lathe(
    c,
    [
      [R * 0.72, 0],
      [R * 0.95, H * 0.5],
      [R, H],
      [R * 0.92, H],
      [R * 0.86, H * 0.5],
      [R * 0.6, 0.03],
      [0, 0.03],
    ],
    16,
    { color: [0.62, 0.5, 0.3], mat: MAT.STRAW, uv: [0.35, 1.8] },
  );
  m.lathe(
    [c[0], c[1] + H - 0.015, c[2]],
    [
      [R * 0.9, 0],
      [R * 1.05, 0.0],
      [R * 1.05, 0.03],
      [R * 0.9, 0.03],
    ],
    16,
    { color: mul(bamboo, 0.75), mat: MAT.STRAW },
  );
  for (let k = 0; k < fruit; k++) {
    const b = k * 2.4,
      q = R * 0.72 * Math.sqrt((k + 0.4) / fruit);
    persimmon(
      m,
      [c[0] + Math.cos(b) * q, c[1] + H * 0.92 + 0.05 * (1 - q / R) + r.r(-0.01, 0.015), c[2] + Math.sin(b) * q],
      r.r(0.036, 0.044),
      r.r(0.8, 1.1),
    );
  }
}
/** A stoneware jar, dark glaze run down from the shoulder, a wooden lid or a cloth tied over it */
export function jar(m: Mesh, c: Vec3, R: number, H: number, color: Vec3, tied: boolean) {
  const prof = (s: number, k0: number, k1: number): Vec2[] =>
    (
      [
        [0.62, 0],
        [0.9, 0.32],
        [1, 0.6],
        [0.86, 0.82],
        [0.6, 0.93],
        [0.64, 1],
      ] as Vec2[]
    )
      .slice(k0, k1)
      .map(([x, y]) => [x * R * s, y * H]);
  m.lathe(c, prof(1, 0, 6), 18, { color, mat: MAT.PLASTER, uv: [0.6, 0.6] });
  m.lathe(c, prof(1.012, 2, 6), 18, { color: mul(color, 0.45), mat: WOOD | METAL });
  if (tied)
    m.lathe(
      [c[0], c[1] + H * 0.93, c[2]],
      [
        [R * 0.8, -0.03],
        [R * 0.66, 0.02],
        [R * 0.66, H * 0.09],
        [0, H * 0.12],
      ],
      14,
      { color: [0.62, 0.57, 0.46], mat: MAT.CLOTH, uv: [2, 2] },
    );
  else
    m.lathe(
      [c[0], c[1] + H, c[2]],
      [
        [R * 0.72, 0],
        [R * 0.72, 0.025],
        [0, 0.025],
      ] as Vec2[],
      14,
      { color: oldWood, mat: WOOD },
    );
}
/** Persimmons peeled and hung to dry on strings from a bamboo under the eave, x0 to x1 */
export function persimmons(m: Mesh, x0: number, x1: number, y: number, z: number, seed: number) {
  const r = new RNG(seed),
    n = Math.round((x1 - x0) / 0.17);
  pole(m, [x0 - 0.2, y, z], [x1 + 0.2, y, z], 0.018, bamboo, 6);
  for (let k = 0; k < n; k++) {
    const x = lerp(x0, x1, (k + 0.5) / n) + r.r(-0.02, 0.02),
      count = 5 + Math.floor(r.f() * 3),
      gap = r.r(0.088, 0.1),
      dz = r.r(-0.015, 0.015);
    m.tube(
      [
        [x, y, z],
        [x, y - gap * count - 0.04, z + dz],
      ],
      [0.005, 0.005],
      4,
      { color: rope, mat: MAT.STRAW },
    );
    for (let i = 0; i < count; i++)
      persimmon(m, [x + r.r(-0.008, 0.008), y - 0.09 - i * gap, z + (dz * i) / count], r.r(0.031, 0.039), r.r(0.55, 1.05)); // the older, the darker
  }
}
/** A drying rack: a pole on two pairs of crossed bamboos, along x from x0 to x1 */
function rack(m: Mesh, x0: number, x1: number, y: number, z: number): Box[] {
  for (const x of [x0, x1])
    for (const s of [1, -1])
      pole(m, [x + s * 0.02, -0.1, z + s * 0.36], [x - s * 0.02, y + 0.2, z - s * 0.09], 0.022, mul(bamboo, 0.85), 6);
  pole(m, [x0 - 0.3, y + 0.04, z], [x1 + 0.3, y + 0.02, z], 0.02, bamboo, 6);
  return [x0, x1].map(x => box([x, y / 2, z], [0.06, y / 2, 0.2]));
}
/** The washing: a work jacket with its sleeves along the pole, a cloth, a child's jacket; which hangs where, and its colours, by the seed */
export function washing(m: Mesh, x0: number, x1: number, z: number, seed: number): Box[] {
  const y = 1.72,
    solids = rack(m, x0, x1, y, z),
    w = x1 - x0;
  const jacket = (x: number, s: number, color: Vec3) => {
    for (const g of [-1, 1])
      curtain(m, x + (g < 0 ? -0.62 : 0.27) * s, x + (g < 0 ? -0.27 : 0.62) * s, y + 0.045, z, 0.4 * s, mul(color, 0.93));
    curtain(m, x - 0.275 * s, x + 0.275 * s, y + 0.05, z, 0.92 * s, color);
    curtain(m, x - 0.05 * s, x + 0.05 * s, y + 0.054, z + 0.008, 0.9 * s, mul(color, 0.45)); // the collar, down the front
  };
  const r = new RNG(seed),
    dye: Vec3[] = [
      [0.075, 0.115, 0.23],
      [0.5, 0.26, 0.1],
      [0.2, 0.23, 0.13],
      [0.42, 0.13, 0.1],
      [0.36, 0.33, 0.3],
    ],
    first = Math.floor(r.f() * dye.length),
    other = (first + 1 + Math.floor(r.f() * (dye.length - 1))) % dye.length,
    at = r.f() < 0.5 ? (t: number) => t : (t: number) => 1 - t;
  jacket(x0 + w * at(0.28), 1, dye[first]);
  const [a, b] = [at(0.55), at(0.7)].sort((p, q) => p - q);
  curtain(m, x0 + w * a, x0 + w * b, y + 0.05, z, r.r(0.55, 0.8), [0.78, 0.74, 0.66]);
  jacket(x0 + w * at(0.87), 0.62, dye[other]);
  return solids;
}
/** The rice harvest hung up to dry: sheaves astride the poles of a rack */
export function sheaves(m: Mesh, x0: number, x1: number, z: number, seed: number): Box[] {
  const r = new RNG(seed),
    y = 1.35;
  rack(m, x0, x1, y, z);
  const n = Math.round((x1 - x0) / 0.145);
  for (let k = 0; k < n; k++) {
    const x = lerp(x0 + 0.08, x1 - 0.08, k / (n - 1)) + r.r(-0.015, 0.015),
      gold = mix3([0.68, 0.52, 0.22], [0.52, 0.43, 0.2], r.f());
    for (const s of [1, -1]) {
      const l = r.r(0.68, 0.8),
        q = s * r.r(0.17, 0.25),
        P = (t: number): Vec3 => [x, y + 0.09 - l * t, z + q * Math.sqrt(t)];
      m.tube([P(0), P(0.12), P(0.45), P(0.8), P(1)], [0.035, 0.05, 0.066, 0.075, 0.05], 7, {
        color: gold,
        mat: MAT.STRAW,
        uv: [0.25, 0.3],
      });
      for (let i = 0; i < 16; i++)
        wisp(
          m,
          add(P(r.r(0.72, 0.99)), [r.r(-0.06, 0.06), 0, r.r(-0.05, 0.05)]),
          norm([r.r(-0.3, 0.3), -1, s * r.r(-0.1, 0.45)]),
          r.r(0.1, 0.24),
          0.008,
          [0, 0.2, s],
          mul(gold, r.r(0.8, 1.25)),
        );
    }
    m.box([x, y + 0.06, z], [0.055, 0.02, 0.07], undefined, { color: mul(gold, 0.6), mat: MAT.STRAW, bevel: 0.008 });
  }
  return [box([(x0 + x1) / 2, 0.75, z], [(x1 - x0) / 2, 0.7, 0.2])];
}
/** Radishes hung over the pole of a rack to dry, tied in pairs by their leaves */
export function radishes(m: Mesh, x0: number, x1: number, z: number, seed: number): Box[] {
  const r = new RNG(seed),
    y = 1.62,
    n = Math.round((x1 - x0 - 0.1) / 0.105),
    solids = rack(m, x0, x1, y, z);
  for (let k = 0; k < n; k++) {
    if (r.f() < 0.07) continue; // one taken for the pot
    const x = lerp(x0 + 0.1, x1 - 0.1, k / (n - 1));
    for (const s of [1, -1]) {
      const l = r.r(0.34, 0.48),
        top: Vec3 = [x + r.r(-0.01, 0.01), y - 0.1, z + s * 0.055],
        P = (t: number): Vec3 => [top[0] + r.r(-0.004, 0.004), top[1] - l * t, top[2] + s * 0.03 * t],
        fat = r.r(0.03, 0.04),
        white: Vec3 = mul([0.86, 0.83, 0.72], r.r(0.82, 1.05));
      m.tube([P(0), P(0.08), P(0.4), P(0.8), P(1)], [0.018, fat, fat * 1.05, fat * 0.7, 0.004], 8, {
        color: white,
        mat: MAT.PLASTER,
        uv: [0.1, 0.3],
      });
      m.tube([[x, y + 0.065, z], [x, y + 0.01, z + s * 0.045], top], [0.012, 0.016, 0.017], 5, {
        color: [0.3, 0.36, 0.13],
        mat: MAT.STRAW,
      });
      for (let i = 0; i < 5; i++)
        wisp(
          m,
          add(top, [r.r(-0.02, 0.02), 0.05, 0]),
          norm([r.r(-0.6, 0.6), -1, s * r.r(0.2, 0.8)]),
          r.r(0.08, 0.16),
          0.014,
          [0, 0.3, s],
          mul([0.25, 0.32, 0.1], r.r(0.7, 1.2)),
        );
    }
  }
  return solids;
}
/** Fishing nets hung up to dry: a mesh of cord between the poles of a rack, sagging in the middle, with floats along its foot */
export function nets(m: Mesh, x0: number, x1: number, z: number, seed: number): Box[] {
  const r = new RNG(seed),
    y = 1.66,
    cols = 17,
    rows = 9,
    solids = rack(m, x0, x1, y, z),
    cord = { color: [0.3, 0.27, 0.2] as Vec3, mat: MAT.STRAW },
    P = (i: number, j: number): Vec3 => {
      const u = i / cols,
        v = j / rows,
        gather = Math.sin(u * 9 + seed) * 0.05;
      return [
        lerp(x0 + 0.05, x1 - 0.05, u) + gather * v,
        y + 0.03 - v * (1.05 + 0.16 * Math.sin(u * 7 + seed)),
        z + 0.03 + Math.sin(u * 14 + seed) * 0.06 * v,
      ];
    };
  // the cords run aslant both ways, as a knotted net hangs
  for (const s of [1, -1])
    for (let i = -rows; i <= cols + rows; i++) {
      const line: Vec3[] = [];
      for (let j = 0; j <= rows; j++) if (i + s * j >= 0 && i + s * j <= cols) line.push(P(i + s * j, j));
      if (line.length > 1) m.tube(line, new Array(line.length).fill(0.0045), 3, cord);
    }
  m.tube(
    Array.from({ length: cols + 1 }, (_, i) => P(i, rows)),
    new Array(cols + 1).fill(0.008),
    5,
    cord,
  );
  for (let i = 1; i < cols; i += 2) {
    const c = P(i, rows);
    m.box(c, [0.045, 0.018, 0.026], quat(r.r(-0.3, 0.3), Z), { color: mul([0.55, 0.4, 0.24], r.r(0.8, 1.15)), mat: WOOD, bevel: 0.01 });
  }
  return solids;
}
/** Bales of rice, bound with rope, stacked against the side wall g (±1) between z0 and z1: `rows` high */
export function bales(m: Mesh, g: number, wall: number, z0: number, z1: number, rows: number, seed: number): Box {
  const r = new RNG(seed),
    R = 0.2,
    L = 0.33,
    n = Math.max(1, Math.floor((z1 - z0) / (R * 2.05)));
  for (const x of [0.12, 0.55]) pole(m, [g * (wall + x), 0.04, z0], [g * (wall + x), 0.04, z1], 0.045, mul(oldWood, 0.8));
  for (let j = 0; j < rows; j++)
    for (let k = 0; k < n - j; k++) {
      const gold = mul([0.62, 0.5, 0.27], r.r(0.8, 1.12)),
        c: Vec3 = [g * (wall + L + 0.03 + r.r(0, 0.04)), 0.08 + R + j * R * 1.74, z0 + R + (k + j / 2) * R * 2.05],
        E = (t: number): Vec3 => [c[0] + g * L * t, c[1], c[2]];
      m.tube([E(-1), E(-0.93), E(-0.5), E(0), E(0.5), E(0.93), E(1)], [R * 0.8, R * 0.97, R, R * 1.02, R, R * 0.97, R * 0.8], 14, {
        color: gold,
        mat: MAT.STRAW,
        uv: [1.2, 0.8],
      });
      for (const s of [-1, 1]) disc(m, E(s), [g * s, 0, 0], R * 0.8, 14, mul(gold, 0.75), MAT.STRAW);
      for (const t of [-0.6, 0, 0.6])
        m.tube(
          Array.from({ length: 13 }, (_, i): Vec3 =>
            add(E(t), [0, Math.cos((i / 12) * 6.2832) * R * 1.03, Math.sin((i / 12) * 6.2832) * R * 1.03]),
          ),
          new Array(13).fill(0.012),
          5,
          { color: rope, mat: MAT.STRAW },
        );
      for (let i = 0; i < 10; i++) {
        const b = r.r(0, 6.283);
        wisp(
          m,
          add(E(1), [0, Math.cos(b) * R * 0.7, Math.sin(b) * R * 0.7]),
          norm([g, Math.cos(b) * 0.7 - 0.2, Math.sin(b) * 0.7]),
          r.r(0.04, 0.1),
          0.006,
          [g, 0.3, 0],
          gold,
        );
      }
    }
  const top = 0.08 + R * 2 + (rows - 1) * R * 1.74;
  return box([g * (wall + L), top / 2, (z0 + z1) / 2], [L + 0.05, top / 2, (z1 - z0) / 2]);
}
/** A rain cape of straw hung on a wall that faces +z: layers of long stalks from a yoke */
export function strawCape(m: Mesh, x: number, y: number, z: number, seed: number) {
  const r = new RNG(seed);
  pole(m, [x - 0.24, y + 0.02, z + 0.03], [x + 0.24, y + 0.02, z + 0.03], 0.012, oldWood, 6);
  for (let layer = 0; layer < 4; layer++)
    for (let k = 0; k < 46; k++) {
      const u = (k / 45) * 2 - 1,
        wide = 0.2 + layer * 0.045,
        top: Vec3 = [x + u * wide, y - layer * 0.17 - u * u * 0.05, z + 0.1 - layer * 0.012 - u * u * 0.04];
      wisp(
        m,
        top,
        norm([u * 0.22 + r.r(-0.06, 0.06), -1, r.r(-0.02, 0.06)]),
        r.r(0.3, 0.42),
        0.011,
        [u * 0.6, 0.15, 1],
        mul([0.5, 0.4, 0.22], r.r(0.6, 1.15)),
      );
    }
  m.tube(
    [
      [x - 0.2, y + 0.01, z + 0.07],
      [x, y + 0.035, z + 0.12],
      [x + 0.2, y + 0.01, z + 0.07],
    ],
    [0.02, 0.026, 0.02],
    7,
    { color: mul(rope, 0.8), mat: MAT.STRAW },
  );
}
/** A bench: a thick plank on two blocks, with a teapot and two cups on it */
export function bench(m: Mesh, x: number, z: number, seed: number): Box {
  const r = new RNG(seed);
  for (const s of [-1, 1])
    m.box([x + s * 0.48, 0.17, z], [0.05, 0.2, 0.15], undefined, { color: mul(oldWood, 1.2), mat: WOOD, bevel: 0.01 });
  m.box([x, 0.395, z], [0.68, 0.028, 0.19], undefined, { color: mul(oldWood, 1.7), mat: WOOD, bevel: 0.01 });
  const t: Vec3 = [x + r.r(-0.2, 0.2), 0.423, z];
  m.lathe(
    t,
    [
      [0.045, 0],
      [0.075, 0.03],
      [0.07, 0.07],
      [0.035, 0.09],
      [0.012, 0.098],
      [0.012, 0.112],
      [0, 0.114],
    ],
    14,
    { color: [0.1, 0.09, 0.085], mat: WOOD | METAL },
  );
  m.tube([add(t, [0.065, 0.04, 0]), add(t, [0.1, 0.06, 0]), add(t, [0.115, 0.085, 0])], [0.013, 0.01, 0.008], 6, {
    color: [0.1, 0.09, 0.085],
    mat: WOOD | METAL,
  });
  m.tube(
    [add(t, [-0.06, 0.07, 0]), add(t, [-0.04, 0.14, 0]), add(t, [0.04, 0.14, 0]), add(t, [0.06, 0.07, 0])],
    new Array(4).fill(0.005),
    5,
    { color: bamboo, mat: WOOD },
  );
  for (const s of [-1, 1])
    m.lathe(
      add(t, [s * 0.24, 0, 0.05]),
      [
        [0.02, 0],
        [0.032, 0.02],
        [0.034, 0.055],
        [0.029, 0.055],
        [0.026, 0.02],
        [0, 0.015],
      ],
      12,
      { color: [0.62, 0.6, 0.52], mat: MAT.PLASTER, uv: [0.2, 0.4] },
    );
  return box([x, 0.21, z], [0.68, 0.21, 0.19]);
}
/** A broom, a hoe and a rake leaning on a wall whose face is at z (they stand in front of it), from x on */
export function tools(m: Mesh, x: number, y: number, z: number, seed: number) {
  const r = new RNG(seed),
    lean = (dx: number, h: number, foot: number): [Vec3, Vec3] => [
      [x + dx, y, z + foot],
      [x + dx + r.r(-0.12, 0.12), y + h, z + 0.03],
    ];
  // the broom stands on its handle: twigs up, as they are kept
  const [a, b] = lean(0, 1.15, 0.22);
  pole(m, a, b, 0.014, bamboo, 6);
  for (let k = 0; k < 46; k++) {
    const d = norm([r.r(-0.24, 0.24), 1, r.r(-0.05, 0.2)]);
    m.tube([mad(b, UP, -0.12), mad(b, d, r.r(0.3, 0.46))], [0.006, 0.002], 3, { color: mul([0.4, 0.29, 0.17], r.r(0.7, 1.2)), mat: WOOD });
  }
  m.box(mad(b, UP, -0.03), [0.035, 0.03, 0.035], undefined, { color: rope, mat: MAT.STRAW, bevel: 0.01 });
  const [c, d] = lean(0.3, 1.35, 0.3);
  pole(m, c, d, 0.016, [0.46, 0.35, 0.22], 6);
  m.box(add(c, [0, 0.05, 0.1]), [0.065, 0.012, 0.14], quat(0.5, X), { color: iron, mat: WOOD | METAL, bevel: 0.004 });
  const [e, f] = lean(0.58, 1.5, 0.26);
  pole(m, e, f, 0.013, bamboo, 6);
  for (let k = 0; k < 8; k++) {
    const t = (k / 7) * 2 - 1;
    pole(m, mad(f, UP, -0.05), add(f, [t * 0.2, 0.26 - t * t * 0.05, 0.02]), 0.006, mul(bamboo, 0.8), 4);
  }
}
/** A pair of straw sandals side by side, toes along yaw */
export function sandals(m: Mesh, x: number, y: number, z: number, yaw: number, strap: Vec3) {
  const q = quat(yaw, UP);
  for (const s of [-1, 1]) {
    const c = add([x, y + 0.012, z], qrot(q, [s * 0.062, 0, s * 0.012])),
      t = qmul(q, quat(s * 0.07, UP));
    m.box(c, [0.042, 0.012, 0.118], t, { color: [0.66, 0.54, 0.32], mat: MAT.STRAW, bevel: 0.01, uvScale: 1.5 });
    for (const g of [-1, 1])
      m.tube(
        [
          [0, 0.012, 0.06],
          [g * 0.026, 0.04, 0.01],
          [g * 0.038, 0.01, -0.045],
        ].map(p => add(c, qrot(t, p as Vec3))),
        [0.006, 0.008, 0.006],
        5,
        { color: strap, mat: MAT.CLOTH },
      );
  }
}
/** A straw hat hung on a wall that faces +z */
export function hungHat(m: Mesh, x: number, y: number, z: number) {
  m.lathe(
    [x, y, z],
    [
      [0.27, 0],
      [0.265, 0.018],
      [0.14, 0.085],
      [0.03, 0.15],
      [0, 0.155],
    ],
    20,
    { color: [0.6, 0.48, 0.28], mat: MAT.STRAW, q: quat(Math.PI / 2 - 0.12, X), uv: [1, 0.9] },
  );
}
/** A bamboo ladder from its foot at a to its top at b, set sideways along z */
export function ladder(m: Mesh, a: Vec3, b: Vec3) {
  for (const s of [-0.19, 0.19]) pole(m, add(a, [0, 0, s]), add(b, [0, 0, s * 0.85]), 0.024, bamboo, 6);
  const n = 9;
  for (let k = 1; k < n; k++) {
    const p = mix3(a, b, k / n);
    pole(m, add(p, [0, 0, -0.23]), add(p, [0, 0, 0.23]), 0.014, mul(bamboo, 0.85), 5);
  }
}
/** Field stones along the foot of the walls, half sunk, moss on their tops: x0..x1 along a line at z, or along x if side */
export function footing(m: Mesh, hx: number, hz: number, seed: number) {
  const r = new RNG(seed);
  for (const [ax, az, bx, bz] of [
    [-hx, -hz, hx, -hz],
    [hx, -hz, hx, hz],
    [-hx, -hz, -hx, hz],
  ]) {
    const L = Math.hypot(bx - ax, bz - az);
    for (let d = 0; d < L;) {
      const s = r.r(0.12, 0.24),
        t = (d + s) / L;
      stoneAt(
        m,
        [lerp(ax, bx, t) + r.r(-0.03, 0.05) * Math.sign(ax + bx || 1), s * 0.25, lerp(az, bz, t) + r.r(-0.04, 0.04)],
        s,
        r.r(0, 90),
      );
      d += s * r.r(1.5, 2);
    }
  }
}
