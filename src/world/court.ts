// The ground before the pagoda, which nobody has swept for a while: old flagstones sunk into the earth, fewer and fewer of them down the path,
// moss and grass in their joints and along the foot of the terrace, and the maples' leaves, blown together wherever something stops them.
// All in the pagoda's own frame, the steps down to +z
import { RNG, UP, add, clamp, lerp, mix3, mul, norm, qmul, qrot, quat, sstep, vnoise, type Quat, type Vec3 } from '../math.js';
import { FLESH, leaf } from './homestead.js';
import { MOSSED, boulder, granite } from './masonry.js';
import { MAT, TRIPLANAR, TRODDEN, rgba, type Mesh } from './mesh.js';

/** Half the width of the terrace and of the hall's plinth on it, and how high they are; the steps: half as wide, where the lowest ends */
const TERRACE = 10.9,
  TOP = 0.93,
  PLINTH = 7.2,
  STEPS = 2.6,
  FOOT = 12.64;
/** The paved court: half its width, and how far out it goes; then half the width of the paved way */
export const COURT = { wide: 6, to: 17.6, way: 1.35, along: 27 };
/** the maples that stand to either side (placement.ts), and what they shed: 0 crimson to 1 gold */
const MAPLES: [x: number, z: number, hue: number][] = [
  [-17.8, 11.4, 0.12],
  [15, 13.9, 0.45],
];

interface Slab {
  x: number;
  z: number;
  hx: number;
  hz: number;
  yaw: number;
  y: number;
}

/** ground: the height of the earth at x, z; way: points of the path, from the pagoda outwards, evenly spaced. Returns what tells whether there is a flagstone at a place */
export function makeCourt(m: Mesh, ground: (x: number, z: number) => number, way: [x: number, z: number][]) {
  const r = new RNG(911),
    slabs: Slab[] = [],
    X: Vec3 = [1, 0, 0],
    Z: Vec3 = [0, 0, 1],
    /** lying as the ground does */
    lie = (x: number, z: number): Quat =>
      qmul(
        quat(-Math.atan2(ground(x, z + 0.4) - ground(x, z - 0.4), 0.8) + r.r(-0.014, 0.014), X),
        quat(Math.atan2(ground(x + 0.4, z) - ground(x - 0.4, z), 0.8) + r.r(-0.014, 0.014), Z),
      ),
    stone = (x: number, z: number, hx: number, hz: number, yaw: number) => {
      // sunk by its own weight, some more than others, some lifted by a root
      const y = ground(x, z) + 0.022 + 0.018 * vnoise(x * 0.7, 3, z * 0.7) + r.r(-0.012, 0.008);
      m.box([x, y - 0.08, z], [hx, 0.08, hz], qmul(lie(x, z), quat(yaw, UP)), {
        color: granite(r, 0.86),
        mat: MOSSED | TRODDEN,
        bevel: r.r(0.018, 0.045),
      });
      slabs.push({ x, z, hx, hz, yaw, y });
    },
    /** a course of stones across the way at a point of it; lost: the chance that one is missing, at u from the middle */
    course = (at: Vec3, yaw: number, half: number, deep: number, lost: (u: number) => number) => {
      const c = Math.cos(yaw),
        s = Math.sin(yaw);
      for (let u = -half - r.r(0, 0.5); u < half;) {
        const w = r.r(0.5, 1.25),
          a = Math.max(u, -half + r.r(-0.12, 0.12)),
          b = Math.min(u + w, half + r.r(-0.12, 0.12)),
          mid = (a + b) / 2,
          x = at[0] + mid * c,
          z = at[2] - mid * s;
        u += w;
        if (b - a < 0.24) continue;
        if (r.f() > lost(mid)) stone(x, z, (b - a) / 2 - r.r(0.012, 0.03), deep / 2 - r.r(0.012, 0.03), yaw + r.r(-0.025, 0.025));
        else if (r.f() < 0.5) {
          // what is left of it: a corner, a few cobbles
          for (let k = 0; k < 3; k++) {
            const [px, pz] = [x + r.r(-0.35, 0.35), z + r.r(-0.25, 0.25)],
              h = r.r(0.06, 0.13);
            boulder(m, r, [px, ground(px, pz), pz], [h * r.r(1, 1.5), h * 0.4, h], quat(r.r(0, 6), UP), granite(r, 0.8), true, 3.4, 4);
          }
        }
      }
    };
  // the court, from the lowest step out
  const D = 0.62;
  for (let z = FOOT + 0.02 + D / 2; z < COURT.to; z += D)
    course(
      [0, 0, z],
      0,
      COURT.wide,
      D,
      u => 0.03 + 0.75 * sstep(3.4, 6.2, Math.abs(u)) + 0.6 * sstep(15.6, COURT.to, z) * sstep(1.2, 2.6, Math.abs(u)),
    );
  // and the way on, down the path, until the earth has it back
  let gone = 0;
  for (let i = 1; i + 1 < way.length; i++) {
    const [x, z] = way[i],
      [ax, az] = way[i - 1],
      [bx, bz] = way[i + 1];
    if (z < COURT.to + 0.1) continue;
    gone += Math.hypot(x - ax, z - az);
    if (gone > COURT.along) break;
    const lost = sstep(5, COURT.along, gone);
    course(
      [x, 0, z],
      Math.atan2(bx - ax, bz - az),
      COURT.way,
      Math.hypot(x - ax, z - az),
      u => 0.05 + 0.85 * lost + 0.25 * sstep(0.6, 1.3, Math.abs(u)),
    );
  }

  /** The flagstone at x, z, if there is one */
  const on = (x: number, z: number) =>
    slabs.find(s => {
      const dx = x - s.x,
        dz = z - s.z,
        c = Math.cos(s.yaw),
        n = Math.sin(s.yaw);
      return Math.abs(dx * c - dz * n) < s.hx && Math.abs(dx * n + dz * c) < s.hz;
    });
  /** The top of whatever lies at x, z */
  const top = (x: number, z: number) => {
    const e = Math.max(Math.abs(x), Math.abs(z));
    if (e < PLINTH) return 1.5;
    if (e < TERRACE) return TOP;
    if (Math.abs(x) < STEPS && z > 0 && z < FOOT) return 0.94 - 0.3 * Math.max(0, Math.ceil((z - 11.42) / 0.4));
    return Math.max(ground(x, z), on(x, z)?.y ?? -9);
  };
  /** How far outside the terrace and its steps, m */
  const off = (x: number, z: number) => {
    const from = (hx: number, z0: number, z1: number) => Math.hypot(Math.max(Math.abs(x) - hx, 0), Math.max(z0 - z, z - z1, 0));
    return Math.min(from(TERRACE, -TERRACE, TERRACE), from(STEPS + 0.35, 0, FOOT));
  };

  // moss: cushions along the foot of the walls, and between the stones where nobody treads
  const cushion = (x: number, z: number, R: number) => {
    const y = top(x, z) - 0.012,
      tall = R * r.r(0.16, 0.3),
      seed = r.r(0, 99),
      c = rgba(mul(mix3([0.75, 0.95, 0.5], [1.05, 1.0, 0.55], r.f()), r.r(0.75, 1.05))),
      rows = 4,
      n = 10,
      base = m.count,
      P = (j: number, i: number): Vec3 => {
        const a = (i / n) * 2 * Math.PI,
          t = j / rows,
          q = R * t * (1 + 0.32 * vnoise(Math.cos(a) * 1.3 + seed, Math.sin(a) * 1.3, 1));
        return [x + Math.cos(a) * q, y + tall * (1 - t * t) - 0.02 * t, z + Math.sin(a) * q];
      };
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= n; i++) {
        const p = P(j, i),
          t = j / rows;
        m.add(p, norm([((p[0] - x) / R) * t * 0.9, 1, ((p[2] - z) / R) * t * 0.9]), [p[0], p[2]], c, MAT.MOSS | TRIPLANAR);
      }
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < n; i++) {
        const k = base + j * (n + 1) + i;
        m.quad(k, k + 1, k + n + 2, k + n + 1);
      }
  };
  /** a tuft of grass, some of it dry */
  const tuft = (x: number, z: number, l: number) => {
    const y = ground(x, z) - 0.01,
      dry = r.f();
    for (let k = 5 + Math.floor(r.r(0, 5)); k > 0; k--) {
      const a = r.r(0, 6.28),
        out = r.r(0.15, 0.75);
      leaf(
        m,
        [x + Math.cos(a) * 0.02, y, z + Math.sin(a) * 0.02],
        norm([Math.cos(a) * out, 1, Math.sin(a) * out]),
        norm([Math.cos(a), 0.4, Math.sin(a)]),
        l * r.r(0.55, 1.1),
        0.0055,
        mul(mix3([0.13, 0.19, 0.035], [0.42, 0.33, 0.14], clamp(dry + r.r(-0.3, 0.3), 0, 1)), r.r(0.8, 1.15)),
      );
    }
  };
  for (let k = 0; k < 230; k++) {
    // round the terrace's foot, most of it in front
    const side = r.f() < 0.55 ? 0 : 1 + Math.floor(r.r(0, 3)),
      t = r.r(-TERRACE, TERRACE),
      d = TERRACE + 0.02 + 0.28 * r.f() ** 2,
      [x, , z] = qrot(quat((side * Math.PI) / 2, UP), [t, 0, d]);
    if (Math.abs(x) < STEPS + 0.4 && z > 0) continue;
    if (vnoise(x * 0.5, 7, z * 0.5) < -0.25) continue;
    if (r.f() < 0.72) cushion(x, z, r.r(0.07, 0.3));
    else tuft(x, z, r.r(0.1, 0.32));
  }
  for (const s of slabs) {
    // in the joints: at the stone's corners and along its edges, more the further from where people walk
    const wild = sstep(0.7, 3.5, Math.abs(s.x)) * sstep(COURT.to + 3, COURT.to, s.z) + sstep(COURT.to, COURT.to + 8, s.z) * 0.8;
    for (let k = 0; k < 3; k++) {
      if (r.f() > 0.12 + 0.5 * wild) continue;
      const e = r.f() < 0.5,
        u = e ? s.hx + 0.02 : r.r(-s.hx, s.hx),
        v = e ? r.r(-s.hz, s.hz) : s.hz + 0.02,
        c = Math.cos(s.yaw),
        n = Math.sin(s.yaw),
        x = s.x + u * c + v * n,
        z = s.z - u * n + v * c;
      if (r.f() < 0.5) cushion(x, z, r.r(0.04, 0.05 + 0.12 * wild));
      else tuft(x, z, r.r(0.05, 0.1 + 0.16 * wild));
    }
  }

  // the leaves: a few everywhere, drifts at the foot of whatever stands in the wind's way
  for (let k = 0, left = 10000; k < 170000 && left > 0; k++) {
    const x = r.r(-17, 17),
      z = r.r(-4, 21),
      e = Math.max(Math.abs(x), Math.abs(z)),
      near = (d: number, far: number) => Math.exp(-Math.max(d, 0) / far);
    if (e < 5.2) continue;
    let k_ = 0.08;
    if (e >= PLINTH && e < TERRACE) k_ += 0.95 * near(e - PLINTH, 0.4);
    else if (e >= TERRACE) {
      k_ += 0.95 * near(off(x, z), 0.45);
      if (Math.abs(x) < STEPS && z < FOOT)
        k_ = 0.2 + 0.8 * near(((((z - 11.42) % 0.4) + 0.4) % 0.4) - 0.02, 0.07) * sstep(0.8, 2.4, Math.abs(x)); // against the risers
    }
    let hue = 0.3,
      share = 0;
    for (const [tx, tz, h] of MAPLES) {
      const w = Math.exp(-(((x - tx) ** 2 + (z - tz) ** 2) / 64));
      hue = lerp(hue, h, w / (w + share + 1e-3));
      share += w;
    }
    k_ = (k_ + 0.45 * share) * (0.45 + 0.9 * sstep(-0.35, 0.35, vnoise(x * 0.45, 11, z * 0.45)));
    // the feet of those who come have cleared the middle a little
    if (r.f() > k_ * lerp(0.35, 1, sstep(0.5, 1.6, Math.abs(x)))) continue;
    left--;
    maple(m, r, [x, top(x, z) + r.r(0.004, 0.016), z], hue);
  }
  return on;
}

/** A maple leaf lying on the ground: seven lobes round the end of its stalk, curled as it dries, seen from above only */
function maple(m: Mesh, r: RNG, p: Vec3, hue: number) {
  const s = r.r(0.032, 0.058),
    q = qmul(quat(r.r(0, 6.28), UP), quat(r.r(-0.35, 0.35), [1, 0, 0])),
    h = clamp(hue + r.r(-0.3, 0.3), 0, 1),
    fresh = h < 0.5 ? mix3([0.4, 0.026, 0.016], [0.62, 0.17, 0.024], h * 2) : mix3([0.62, 0.17, 0.024], [0.7, 0.42, 0.055], h * 2 - 1),
    c = mul(mix3(fresh, [0.2, 0.098, 0.042], sstep(0.6, 1, r.f())), r.r(0.65, 1.2)),
    edge = rgba(mul(c, 0.85)),
    curl = r.r(0.1, 0.55),
    mid = m.add(add(p, [0, 0.003, 0]), qrot(q, UP), [0, 0], rgba(mul(c, 1.25)), FLESH),
    rim: number[] = [];
  for (let k = 0; k <= 12; k++) {
    const a = (k / 12 - 0.5) * 4.9,
      tip = k % 2 === 0,
      l = s * (tip ? 1 - 0.55 * Math.abs(k / 6 - 1) ** 1.6 : 0.42),
      o: Vec3 = [Math.sin(a) * l, tip ? curl * l * 0.7 : 0, Math.cos(a) * l];
    rim.push(m.add(add(p, qrot(q, o)), qrot(q, norm([-Math.sin(a) * curl, 1, -Math.cos(a) * curl])), [0, 0], edge, FLESH));
  }
  for (let k = 0; k < 12; k++) m.tri(mid, rim[k], rim[k + 1]);
}
