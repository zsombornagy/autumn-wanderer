// The burnt temple: what is left of a small hall years after the fire. The earthen floor behind its kerb of field stones, two pillars at the
// back that still carry a beam with the charred rafters hanging down from it, a corner of plastered wall with its laths showing, the roof
// lying in the middle as a heap of timbers, ash and broken tiles; and in front of it, tipped over in the ash, the temple's bell
import {
  RNG,
  UP,
  add,
  clamp,
  cross,
  len,
  lerp,
  mad,
  mix3,
  mul,
  norm,
  quat,
  qrot,
  sstep,
  sub,
  vnoise,
  type Quat,
  type Vec2,
  type Vec3,
} from '../math.js';
import { CHARRED, MAT, Mesh, TRIPLANAR, rgba } from './mesh.js';
import { BARE, boulder, wornStone } from './masonry.js';
import { box, parts, stone, type Box, type Parts } from './parts.js';

const EARTH = MAT.SOIL | TRIPLANAR,
  /** half the floor's width and depth, and its height */ W = 4.3,
  D = 3.3,
  H = 0.42;

/** A timber the fire has eaten: from a to b, rounded or square (1), its surface uneven, the ends splintered. burnt: how much of it is char at
 *  each end, 0 (weathered wood) to 1; frayed: how far the splinters of each end reach, m */
function timber(m: Mesh, r: RNG, a: Vec3, b: Vec3, rad: Vec2, { square = 0, burnt = [1, 1] as Vec2, frayed = [0.04, 0.2] as Vec2 } = {}) {
  const sides = 14,
    axis = sub(b, a),
    L = len(axis),
    t = mul(axis, 1 / L),
    x = norm(cross(t, Math.abs(t[1]) < 0.9 ? UP : [1, 0, 0])),
    y = cross(t, x),
    rings = Math.max(3, Math.ceil(L / 0.09)),
    seed = r.r(0, 90),
    base = m.count,
    pts: Vec3[] = [],
    uvs: Vec2[] = [],
    col: number[] = [];
  const sag = r.r(-0.012, 0.012) * L;
  // splinters: how far each side reaches beyond the end
  const ends = [0, 1].map(e =>
    Array.from(
      { length: sides },
      (_, s) => frayed[e] * (0.15 + 0.85 * Math.abs(vnoise(s * 1.3, seed + e * 7, 2)) ** 0.7 * (s % 2 ? 1 : 0.45)),
    ),
  );
  for (let k = 0; k <= rings; k++) {
    const u = k / rings,
      worn = lerp(burnt[0], burnt[1], u);
    for (let s = 0; s < sides; s++) {
      const an = (s / sides) * 2 * Math.PI,
        c = Math.cos(an),
        d = Math.sin(an),
        // a square section with softened corners, or a round one
        box = 1 / Math.max(Math.abs(c), Math.abs(d)),
        shape = lerp(1, Math.min(box, 1.28), square),
        eaten = 1 - worn * (0.1 + 0.16 * vnoise(c * 1.5 + seed, d * 1.5, u * L * 2.2) + 0.07 * vnoise(c * 4 + seed, d * 4, u * L * 9)),
        thin = 1 - 0.45 * sstep(1 - 0.22 / L, 1, u) * worn * +(frayed[1] > 0.08),
        R = lerp(rad[0], rad[1], u) * shape * eaten * thin;
      let along = u * L;
      if (k === 0) along -= ends[0][s];
      if (k === rings) along += ends[1][s];
      pts.push(add(add(a, mul(t, along)), add(mul(add(mul(x, c), mul(y, d)), R), [0, -sag * 4 * u * (1 - u), 0])));
      uvs.push([(s / sides) * 2 * Math.PI * rad[0], along]);
      col.push(clamp(worn + 0.35 * vnoise(c + seed, d, u * L * 1.3), 0, 1));
    }
  }
  const at = (k: number, s: number) => k * sides + (((s % sides) + sides) % sides),
    mat = MAT.WOOD | CHARRED;
  for (let k = 0; k <= rings; k++)
    for (let s = 0; s <= sides; s++) {
      const i = at(k, s),
        n = norm(cross(sub(pts[at(k, s + 1)], pts[at(k, s - 1)]), sub(pts[at(Math.min(k + 1, rings), s)], pts[at(Math.max(k - 1, 0), s)])));
      m.add(pts[i], n, s === sides ? [2 * Math.PI * rad[0], uvs[i][1]] : uvs[i], rgba([col[i], 1, 1]), mat);
    }
  const w = sides + 1;
  for (let k = 0; k < rings; k++)
    for (let s = 0; s < sides; s++) m.quad(base + k * w + s, base + k * w + s + 1, base + (k + 1) * w + s + 1, base + (k + 1) * w + s);
  // the broken ends, hollow towards the heart
  for (const e of [0, 1]) {
    const k = e ? rings : 0,
      heart = m.add(add(e ? b : a, mul(t, e ? -0.02 : 0.02)), mul(t, e ? 1 : -1), [0, e * L], rgba([1, 1, 1]), mat),
      ring = Array.from({ length: sides }, (_, s) =>
        m.add(pts[at(k, s)], mul(t, e ? 1 : -1), uvs[at(k, s)], rgba([col[at(k, s)], 1, 1]), mat),
      );
    for (let s = 0; s < sides; s++) e ? m.tri(heart, ring[s], ring[(s + 1) % sides]) : m.tri(heart, ring[(s + 1) % sides], ring[s]);
  }
}

/** A roof tile, whole or a piece of one: a shallow trough of fired clay. at: its middle; q: how it lies */
function tile(m: Mesh, r: RNG, at: Vec3, q: Quat) {
  const whole = r.f() < 0.5,
    w = 0.13,
    l = whole ? 0.15 : r.r(0.07, 0.13),
    from = whole ? 0 : r.r(0, 0.45),
    to = whole ? 1 : r.r(from + 0.35, 1),
    skew = whole ? 0 : r.r(-0.05, 0.05),
    v = r.r(0.75, 1.25),
    c = rgba([0.3 * v, 0.305 * v, 0.315 * v]),
    T = 0.017,
    N = 5,
    over: number[][] = [];
  const put = (u: number, z: number, up: number): [Vec3, Vec3] => {
    const x = (u - 0.5) * 2;
    return [[x * w, 0.055 * x * x + up * T, z + skew * x], norm([-0.35 * x * up, up || 1, 0])];
  };
  for (const up of [1, 0])
    for (const e of [-1, 1]) {
      const row: number[] = [];
      for (let k = 0; k <= N; k++) {
        const [p, n] = put(lerp(from, to, k / N), e * l, up);
        row.push(m.add(add(at, qrot(q, p)), qrot(q, up ? n : mul(n, -1)), [0, 0], c, BARE));
      }
      over.push(row);
    }
  const [t0, t1, b0, b1] = over;
  for (let k = 0; k < N; k++) {
    m.quad(t0[k], t1[k], t1[k + 1], t0[k + 1]);
    m.quad(b0[k], b0[k + 1], b1[k + 1], b1[k]);
  }
  // the edges, with corners of their own
  const rim = [...t0.map((i, k) => [i, b0[k]]), ...t1.map((i, k) => [i, b1[k]]).reverse()];
  for (let k = 0; k < rim.length; k++) {
    const [a, b] = rim[k],
      [d, e] = rim[(k + 1) % rim.length],
      P = (i: number): Vec3 => [m.f[i * 8], m.f[i * 8 + 1], m.f[i * 8 + 2]];
    m.face([P(a), P(d), P(e), P(b)], [0.2 * v, 0.19 * v, 0.18 * v], BARE);
  }
}

/** The ash and rubble on the floor: its height over the floor's at x, z */
const heap = (x: number, z: number) =>
  0.5 * Math.exp(-((x - 0.1) ** 2 / 2.6 + (z + 0.5) ** 2 / 1.1)) * (1 + 0.5 * vnoise(x * 1.4, 3, z * 1.4)) +
  0.16 * Math.exp(-((x - 2) ** 2 + (z - 1.2) ** 2) / 0.8) +
  0.05 * vnoise(x * 2.3, 9, z * 2.3) +
  0.018 * vnoise(x * 9, 4, z * 9);

export function makeRuin(seed: number): Parts {
  const m = new Mesh(),
    r = new RNG(seed),
    solids: Box[] = [],
    B = box,
    floor = (x: number, z: number) => H + Math.max(heap(x, z), -0.05);

  // ---- the floor: beaten earth, black with ash round the heap, paler and overgrown towards the edges
  {
    const nx = 60,
      nz = 46,
      base = m.count,
      P = (i: number, j: number): Vec3 => {
        const x = lerp(-W + 0.12, W - 0.12, i / nx),
          z = lerp(-D + 0.12, D - 0.12, j / nz);
        return [x, floor(x, z) - 0.03, z];
      };
    for (let j = 0; j <= nz; j++)
      for (let i = 0; i <= nx; i++) {
        const p = P(i, j),
          n = norm(cross(sub(P(i, j + 1), P(i, j - 1)), sub(P(i + 1, j), P(i - 1, j)))),
          ash = clamp(1.35 * Math.exp(-(p[0] ** 2 / 12 + (p[2] + 0.2) ** 2 / 6)) + 0.35 * vnoise(p[0] * 1.7, 5, p[2] * 1.7), 0, 1),
          pale = sstep(0.25, 0.6, vnoise(p[0] * 3.1, 8, p[2] * 3.1)) * ash;
        m.add(p, n, [p[0], p[2]], rgba(mix3(mix3([0.95, 0.9, 0.8], [0.3, 0.29, 0.29], ash), [1, 1, 1], 0.6 * pale)), EARTH);
      }
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const a = base + j * (nx + 1) + i;
        m.quad(a, a + nx + 1, a + nx + 2, a + 1);
      }
  }
  // what the wind has carried in lies in drifts on it, leaves in the corners and against the stones, and black rubble round the heap
  for (const [mat, lift, tint, near] of [
    [MAT.SOIL | TRIPLANAR, 0.028, [0.85, 0.8, 0.75], 0],
    [MAT.PEBBLE | TRIPLANAR, 0.022, [0.2, 0.19, 0.185], 1],
  ] as [number, number, Vec3, number][]) {
    const nx = 96,
      nz = 74,
      base = m.count,
      P = (i: number, j: number): Vec3 => {
        const x = lerp(-W + 0.1, W - 0.1, i / nx),
          z = lerp(-D + 0.1, D - 0.1, j / nz),
          edge = Math.max(sstep(W - 1.3, W - 0.2, Math.abs(x)), sstep(D - 1.2, D - 0.2, Math.abs(z))),
          pile = Math.exp(-(x ** 2 / 7 + (z + 0.2) ** 2 / 3.2)),
          k = vnoise(x * 1.1 + near * 9, 2, z * 1.1) + 0.5 * vnoise(x * 3.7, 6 + near, z * 3.7) + 0.35 * vnoise(x * 11, 3, z * 11 + near);
        return [x, floor(x, z) - 0.03 + lift * Math.min(1, 1.5 * k + (near ? 2.2 * pile - 0.95 : 1.5 * edge - 0.5 - 1.5 * pile)), z];
      };
    for (let j = 0; j <= nz; j++)
      for (let i = 0; i <= nx; i++) {
        const p = P(i, j);
        m.add(p, norm(cross(sub(P(i, j + 1), P(i, j - 1)), sub(P(i + 1, j), P(i - 1, j)))), [p[0], p[2]], rgba(tint), mat);
      }
    for (let j = 0; j < nz; j++)
      for (let i = 0; i < nx; i++) {
        const a = base + j * (nx + 1) + i;
        m.quad(a, a + nx + 1, a + nx + 2, a + 1);
      }
  }
  for (let k = 0; k < 170; k++) {
    const x = r.r(-W + 0.4, W - 0.4),
      z = r.r(-D + 0.4, D - 0.4),
      y = floor(x, z) - 0.02;
    if (r.f() < 0.45) {
      // charred splinters
      const a = r.r(0, 6.283),
        l = r.r(0.06, 0.3);
      timber(m, r, [x, y + 0.012, z], [x + Math.cos(a) * l, y + r.r(0.005, 0.04), z + Math.sin(a) * l], [r.r(0.008, 0.024), 0.008], {
        square: 0.9,
        burnt: [1, r.r(0.4, 1)],
        frayed: [0.02, 0.05],
      });
    } else {
      const s = r.r(0.018, 0.065);
      boulder(
        m,
        r,
        [x, y + s * 0.2, z],
        [s, s * r.r(0.5, 0.8), s * r.r(0.7, 1.1)],
        quat(r.r(0, 6), UP),
        mul([0.5, 0.48, 0.44], r.r(0.5, 1.1)),
        false,
        3,
        3,
      );
    }
  }
  // ---- the kerb: long field stones, some sunk, some pushed out by the frost, two gone
  const kerb = (from: Vec3, to: Vec3, out: Vec3) => {
    const L = len(sub(to, from)),
      dir = norm(sub(to, from));
    for (let s = 0; s < L;) {
      const l = Math.min(r.r(0.38, 0.95), L - s + 0.1),
        v = r.r(0.5, 0.78),
        at = add(mad(from, dir, s + l / 2), mul(out, r.r(-0.05, 0.06)));
      if (r.f() > 0.05) {
        const h = 0.3 + r.r(-0.05, 0.03);
        boulder(
          m,
          r,
          [at[0], H - h * 0.72 - r.r(0, 0.05), at[2]],
          [l / 2 + 0.01, h, r.r(0.19, 0.27)],
          quat(Math.atan2(-dir[2], dir[0]) + r.r(-0.08, 0.08), UP),
          [v, v * 0.98, v * 0.93],
          r.f() < 0.45,
        );
      }
      s += l;
    }
  };
  kerb([-W, 0, D], [W, 0, D], [0, 0, 1]);
  kerb([W, 0, -D], [-W, 0, -D], [0, 0, -1]);
  kerb([W, 0, D], [W, 0, -D], [1, 0, 0]);
  kerb([-W, 0, -D], [-W, 0, D], [-1, 0, 0]);
  // two broad steps, worn hollow and out of true
  wornStone(m, [-0.5, 0.02, D + 0.72], [0.95, 0.12, 0.3], quat(0.06, UP), [0.62, 0.6, 0.55], 0.05);
  wornStone(m, [-0.42, 0.13, D + 0.38], [0.88, 0.14, 0.26], quat(-0.03, UP), [0.58, 0.58, 0.54], 0.05);

  // ---- pillars on their round stones: two still stand full height at the back, the others burnt off
  const TOP = H + 2.75,
    stand: Record<string, number> = {
      '0,0': TOP - H,
      '1,0': TOP - H,
      '2,0': 1.7,
      '3,0': 0.5,
      '0,1': 1.25,
      '3,1': 0.8,
      '0,2': 0.35,
      '1,2': 0.22,
      '2,2': 0.6,
    };
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 3; j++) {
      const x = -3.3 + i * 2.2,
        z = -2.35 + j * 2.3;
      if (i > 0 && i < 3 && j === 1) continue; // under the heap
      boulder(
        m,
        r,
        [x + r.r(-0.03, 0.03), H - 0.02, z],
        [r.r(0.28, 0.36), r.r(0.07, 0.1), r.r(0.26, 0.34)],
        quat(r.r(0, 6), UP),
        mul([0.6, 0.58, 0.53], r.r(0.8, 1.1)),
        r.f() < 0.4,
        3.2,
      );
      const h = stand[`${i},${j}`];
      if (!h) continue;
      const full = h > 2.5,
        lean: Vec3 = [r.r(-0.03, 0.03) * h, 0, r.r(-0.03, 0.03) * h];
      timber(m, r, [x, H + 0.03, z], add([x, H + h, z], lean), [0.16, full ? 0.15 : 0.13], {
        burnt: full ? [0.55, 1] : [0.7, 1],
        frayed: [0, full ? 0.03 : 0.3],
      });
      if (h > 0.4) solids.push(B([x, H + h / 2, z], [0.17, h / 2 + 0.05, 0.17]));
    }
  // the corner pillar in front has gone over, against the kerb
  timber(m, r, [3.25, H + 0.1, 2.1], [4.75, 0.2, 4.6], [0.16, 0.12], { burnt: [1, 0.45], frayed: [0.25, 0.05] });
  solids.push(B([4.0, 0.35, 3.3], [0.35, 0.35, 0.5]));

  // ---- the beam the two pillars carry, burnt off on the right, a tie beam under it, and the rafters that came down with the roof
  timber(m, r, [-4.15, TOP + 0.13, -2.35], [0.35, TOP + 0.05, -2.33], [0.14, 0.11], { square: 0.8, burnt: [0.5, 1], frayed: [0.03, 0.4] });
  timber(m, r, [-3.3, TOP - 0.55, -2.35], [-1.1, TOP - 0.58, -2.35], [0.09, 0.08], { square: 1, burnt: [0.6, 1], frayed: [0, 0] });
  for (const [x, foot, z, snap] of [
    [-3.85, -4.05, 0.45, 1],
    [-3.1, -2.75, 0.75, 1],
    [-2.45, -2.6, -0.2, 0.62],
    [-1.75, -1.2, 0.85, 1],
    [-0.95, -0.75, -0.3, 0.5],
    [-0.3, 0.35, 0.6, 1],
  ]) {
    const a: Vec3 = [x, TOP + 0.24, -2.55],
      b: Vec3 = [foot, floor(clamp(foot, -W, W), z) + 0.02, z];
    // the snapped ones hang on by what is left at the top
    timber(m, r, a, snap < 1 ? add(mul(a, 1 - snap), mul(b, snap)) : b, [0.062, 0.05], {
      square: 0.9,
      burnt: [0.75, 1],
      frayed: [0.03, snap < 1 ? 0.35 : 0.06],
    });
  }
  solids.push(B([-1.9, H + 0.5, -0.4], [2.0, 0.5, 0.75]));

  // ---- the heap: the ridge beam across it, purlins and rafters every way, and the tiles that lay on them
  timber(m, r, [-1.9, floor(-1.9, 0.5) + 0.1, 0.75], [2.75, H + 0.95, -1.75], [0.17, 0.14], {
    square: 0.5,
    burnt: [1, 0.7],
    frayed: [0.3, 0.12],
  });
  timber(m, r, [2.3, H + 0.02, 0.3], [0.2, H + 0.85, -1.9], [0.12, 0.1], { square: 0.7, burnt: [0.8, 1], frayed: [0.1, 0.3] });
  for (let k = 0; k < 15; k++) {
    const x = r.r(-1.9, 2.4),
      z = r.r(-1.7, 0.9),
      a = r.r(0, Math.PI),
      l = r.r(0.4, 1.15),
      e: Vec3 = [Math.cos(a) * l, 0, Math.sin(a) * l],
      y = (s: number) => floor(x + e[0] * s, z + e[2] * s) + 0.04 + r.r(0, 0.1);
    timber(m, r, [x - e[0], y(-1), z - e[2]], [x + e[0], y(1), z + e[2]], [r.r(0.035, 0.07), r.r(0.03, 0.06)], {
      square: 0.9,
      burnt: [1, r.r(0.6, 1)],
      frayed: [r.r(0.03, 0.15), r.r(0.05, 0.25)],
    });
  }
  solids.push(B([0.4, H + 0.3, -0.7], [1.7, 0.35, 0.75]));
  for (let k = 0; k < 340; k++) {
    // most slid off the front of the heap; a few whole ones went further
    const far = r.f() < 0.12,
      a = r.r(0, 2 * Math.PI),
      d = Math.sqrt(r.f()) * (far ? 2.6 : 1.5),
      x = clamp(0.35 + Math.cos(a) * d * 1.45, -W + 0.5, W - 0.5),
      z = clamp(0.1 + Math.sin(a) * d * 0.95, -D + 0.5, D - 0.4),
      y = floor(x, z) + (far ? 0 : 0.05 * r.f()),
      slope: Vec3 = [floor(x - 0.1, z) - floor(x + 0.1, z), 0.2, floor(x, z - 0.1) - floor(x, z + 0.1)],
      tip = norm(add(norm(slope), [r.r(-0.35, 0.35), 0, r.r(-0.35, 0.35)])),
      half = norm(add(tip, UP)),
      turnUp = cross(UP, half),
      to: Quat = [turnUp[0], turnUp[1], turnUp[2], half[1]],
      s = quat(r.r(0, 2 * Math.PI), UP),
      // to * s
      q: Quat = [
        to[3] * s[0] + to[0] * s[3] + to[1] * s[2] - to[2] * s[1],
        to[3] * s[1] - to[0] * s[2] + to[1] * s[3] + to[2] * s[0],
        to[3] * s[2] + to[0] * s[1] - to[1] * s[0] + to[2] * s[3],
        to[3] * s[3] - to[0] * s[0] - to[1] * s[1] - to[2] * s[2],
      ];
    tile(m, r, [x, y, z], q);
  }

  // ---- the corner of wall between the standing pillars: plaster over split bamboo, blackened upwards, broken away along the top
  {
    const x0 = -3.16,
      x1 = -1.24,
      nx = 40,
      ny = 30,
      z = -2.35,
      top = (x: number) => H + 0.35 + 1.55 * sstep(x1 + 0.1, x0 + 0.5, x) + 0.28 * vnoise(x * 3.2, 2, 1) + 0.09 * vnoise(x * 13, 2, 5),
      soot = (x: number, y: number): Vec3 => {
        const s = sstep(H + 0.05, H + 1.25, y + 0.5 * vnoise(x * 1.8, y * 0.9, 4)) * 0.93,
          edge = sstep(0.16, 0.0, top(x) - y);
        return mix3([0.62, 0.57, 0.48], [0.07, 0.062, 0.058], clamp(s + 0.5 * edge, 0, 0.96));
      };
    for (const side of [1, -1]) {
      const base = m.count;
      for (let j = 0; j <= ny; j++)
        for (let i = 0; i <= nx; i++) {
          const x = lerp(x0, x1, i / nx),
            y = lerp(H - 0.02, top(x), j / ny);
          m.add(
            [x, y, z + side * (0.045 - 0.02 * sstep(0.1, 0, top(x) - y))],
            [0, 0, side],
            [x * 0.5, y * 0.5],
            rgba(soot(x, y)),
            MAT.PLASTER,
          );
        }
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const a = base + j * (nx + 1) + i;
          side > 0 ? m.quad(a, a + 1, a + nx + 2, a + nx + 1) : m.quad(a, a + nx + 1, a + nx + 2, a + 1);
        }
    }
    for (let i = 0; i < nx; i++) {
      const a = lerp(x0, x1, i / nx),
        b = lerp(x0, x1, (i + 1) / nx);
      m.face([[a, top(a), z + 0.026], [b, top(b), z + 0.026], [b, top(b), z - 0.026], [a, top(a), z - 0.026]], [0.16, 0.12, 0.085], EARTH); // prettier-ignore
    }
    // the laths that stick out of it
    for (let x = x0 + 0.05; x < x1; x += r.r(0.055, 0.085)) {
      if (r.f() < 0.2) continue;
      const y = top(x);
      timber(
        m,
        r,
        [x, y - 0.12, z],
        [x + r.r(-0.03, 0.03), Math.min(y + r.r(0.08, 0.6), TOP - 0.7), z + r.r(-0.02, 0.05)],
        [0.011, 0.007],
        { burnt: [0.45, 1], frayed: [0, 0.05] },
      );
    }
    for (let y = H + 0.75; y < TOP - 0.8; y += 0.24) {
      const reach = r.r(0.3, 1);
      timber(m, r, [x0, y, z + 0.012], [lerp(x0, x1, reach), y + r.r(-0.05, 0.03), z + 0.012], [0.012, 0.009], {
        burnt: [0.5, 1],
        frayed: [0, 0.06],
      });
    }
    solids.push(B([(x0 + x1) / 2, H + 0.9, z], [(x1 - x0) / 2, 0.9, 0.08]));
    // pieces of it on the floor
    for (let k = 0; k < 16; k++) {
      const x = r.r(-3.6, -0.6),
        pz = r.r(-2.1, -1.2);
      m.box(
        [x, floor(x, pz) + 0.015, pz],
        [r.r(0.05, 0.16), 0.022, r.r(0.04, 0.12)],
        quat(r.r(0, 6), norm([r.r(-0.2, 0.2), 1, r.r(-0.2, 0.2)])),
        {
          color: soot(x, H + r.r(0.2, 1.4)),
          mat: MAT.PLASTER,
          bevel: 0.01,
        },
      );
    }
  }

  // ---- the bell, green with age, on its side where the belfry's beam let it go
  {
    const q = quat(1.27, norm([0.75, 0, -0.55])),
      at: Vec3 = [1.95, floor(1.95, 1.75) + 0.3, 1.75],
      bronze = { mat: MAT.ROCK | TRIPLANAR, q },
      P = (rad: number, a: number, y: number): Vec3 => add(at, qrot(q, [Math.cos(a) * rad, y, Math.sin(a) * rad])),
      out = (y: number) => 0.335 + 0.05 * (1 - y / 0.95) ** 2.2;
    const prof: Vec2[] = [[0.31, 0], [0.392, 0], [0.396, 0.05], [0.378, 0.075], [out(0.14), 0.14], [out(0.3), 0.3], [out(0.5), 0.5], [out(0.72), 0.72], [0.325, 0.84], [0.28, 0.915], [0.18, 0.955], [0, 0.97]]; // prettier-ignore
    m.lathe(at, prof, 40, { ...bronze, color: [0.21, 0.27, 0.225] });
    m.lathe(at, [[0, 0.86], [0.2, 0.84], [0.28, 0.72], [0.3, 0.3], [0.31, 0]], 30, { ...bronze, color: [0.05, 0.055, 0.05] }); // prettier-ignore
    // bands round it and down it, the rows of bosses near its top, the lotus it is struck on
    for (const y of [0.13, 0.31, 0.36, 0.6, 0.82])
      m.lathe(at, [[out(y) + 0.001, y - 0.011], [out(y) + 0.011, y - 0.006], [out(y) + 0.011, y + 0.006], [out(y) + 0.001, y + 0.011]], 40, { ...bronze, color: [0.25, 0.3, 0.24] }); // prettier-ignore
    for (let k = 0; k < 4; k++) {
      const a0 = (k * Math.PI) / 2 + 0.4;
      for (const s of [-0.09, 0.09])
        m.tube([0.13, 0.35, 0.6, 0.82].map(y => P(out(y) + 0.002, a0 + s, y)), [0.009, 0.009, 0.009, 0.009], 6, { color: [0.25, 0.3, 0.24], mat: bronze.mat }); // prettier-ignore
      for (let u = 0; u < 4; u++)
        for (let v = 0; v < 3; v++) {
          const a = a0 + 0.3 + u * 0.3,
            y = 0.645 + v * 0.062;
          m.tube([P(out(y) - 0.005, a, y), P(out(y) + 0.02, a, y), P(out(y) + 0.028, a, y)], [0.016, 0.014, 0.004], 7, { color: [0.24, 0.29, 0.23], mat: bronze.mat }); // prettier-ignore
        }
    }
    m.lathe(P(out(0.22), 0.4 + Math.PI / 4 + 1.2, 0.22), [[0.075, -0.005], [0.07, 0.014], [0.03, 0.02], [0, 0.02]], 16, { ...bronze, color: [0.27, 0.31, 0.24], q: ((): Quat => { const d = norm(sub(P(1, 0.4 + Math.PI / 4 + 1.2, 0.22), P(0, 0, 0.22))), h = norm(add(d, UP)), c = cross(UP, h); return [c[0], c[1], c[2], h[1]]; })() }); // prettier-ignore
    // the loop it hung by, still with a length of burnt beam
    m.tube(Array.from({ length: 11 }, (_, k) => P(0.115 * Math.cos((k / 10) * Math.PI), 0.7, 0.955 + 0.13 * Math.sin((k / 10) * Math.PI))), new Array(11).fill(0.026), 8, { color: [0.23, 0.28, 0.225], mat: bronze.mat }); // prettier-ignore
    solids.push(B([2.1, H + 0.35, 1.9], [0.5, 0.4, 0.45]));
  }

  // ---- behind it the garden wall, field stones without mortar, most of it down
  let top = 1.3;
  for (let x = -W - 1; x < W + 1;) {
    top = clamp(top + r.r(-0.4, 0.32), 0.15, 1.5);
    const w = r.r(0.24, 0.42);
    for (let y = 0; y < top;) {
      const h = r.r(0.11, 0.19),
        v = r.r(0.45, 0.75);
      boulder(
        m,
        r,
        [x + r.r(-0.06, 0.06), y + h - 0.12, -D - 1.5 + r.r(-0.07, 0.07)],
        [w * r.r(0.95, 1.2), h * 1.12, r.r(0.24, 0.34)],
        quat(r.r(-0.14, 0.14), norm([r.r(-0.1, 0.1), 1, r.r(-0.1, 0.1)])),
        [v, v * 0.985, v * 0.94],
        r.f() < 0.5,
      );
      y += h * 1.9;
    }
    if (top > 0.4) solids.push(B([x, top / 2, -D - 1.5], [w, top / 2, 0.32]));
    x += w * 1.95;
  }
  return parts(m, {
    solids,
    floors: [
      { ...B([0, H / 2, 0], [W, H / 2, D]), footing: 'path' },
      stone(B([-0.42, 0.13, D + 0.42], [0.9, 0.14, 0.3])),
      stone(B([-0.5, 0.02, D + 0.75], [0.95, 0.12, 0.3])),
    ],
    rocks: [
      [-W - 0.9, D + 0.5, 0.45],
      [W + 1.3, -D + 0.2, 0.7],
      [W + 0.3, D + 1.4, 0.3],
      [-1.8, -D - 0.8, 0.28],
      [2.6, -D - 0.75, 0.35],
      [1.1, -D - 2.2, 0.3],
    ],
    // what has come up in it since, where the walls keep the wind off
    ferns: [
      [-3.7, H, -2.75, 0.9],
      [-2.4, H, -1.95, 0.6],
      [3.6, H, -2.6, 1.0],
      [2.9, H, -1.9, 0.65],
      [3.75, H, 0.6, 0.7],
      [-3.75, H, 1.9, 0.75],
      [0.9, H, 2.75, 0.55],
      [-W - 0.45, 0, -0.6, 1.0],
      [W + 0.5, 0, 1.3, 0.95],
      [1.7, 0, D + 0.55, 0.8],
      [-2.6, 0, D + 0.5, 1.05],
      [-3.6, 0, -D - 0.75, 1.1],
      [0.2, 0, -D - 0.7, 0.9],
    ],
  });
}
