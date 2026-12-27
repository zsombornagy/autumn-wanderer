// Stonework, stone by stone: worn slabs for steps, edges and paving, the panels of a platform's sides, field stones laid without mortar
import { RNG, UP, add, cross, lerp, mad, mix3, mul, norm, qmul, qrot, quat, sub, vnoise, type Quat, type Vec3 } from '../math.js';
import { MAT, MOSSY, Mesh, TRIPLANAR, TRODDEN, rgba } from './mesh.js';

export const BARE = MAT.ROCK | TRIPLANAR,
  MOSSED = BARE | MOSSY;
const Z: Vec3 = [0, 0, 1];
/** Granite from one quarry, no two stones alike: some greyer, some browner, some darkened by water */
export const granite = (r: RNG, light = 1): Vec3 =>
  mul(mix3([0.78, 0.76, 0.71], r.f() < 0.5 ? [0.66, 0.68, 0.7] : [0.76, 0.69, 0.58], r.f()), light * r.r(0.74, 1.04));

/** A cut stone people have walked on for centuries: its edges rounded unevenly and chipped, most in the middle of the way (x = 0), where the
 *  tread is hollowed too. No underside */
export function wornStone(m: Mesh, c: Vec3, h: Vec3, q: Quat, color: Vec3, round: number) {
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
        m.add(add(c, qrot(q, o)), qrot(q, n), [o[0], o[2]], col, MOSSED | TRODDEN);
      }
    for (let j = 0; j + 1 < nd; j++)
      for (let i = 0; i + 1 < nb; i++) {
        const k = base + j * nb + i;
        if (s > 0) m.quad(k, k + 1, k + nb + 1, k + nb);
        else m.quad(k, k + nb, k + nb + 1, k + 1);
      }
  }
}

/** A field stone: a rounded block, its faces uneven. h: half size; square: from 2, a pebble, to 5 and more, a block; N: into how many squares a
 *  face is cut */
export function boulder(m: Mesh, r: RNG, at: Vec3, h: Vec3, q: Quat, color: Vec3, mossy: boolean, square = 5, N = 7) {
  const seed = r.r(0, 99),
    c = rgba(color),
    P = (a: number, s: number, u: number, v: number): Vec3 => {
      const d: Vec3 = [0, 0, 0];
      d[a] = s;
      d[(a + 1) % 3] = u;
      d[(a + 2) % 3] = v;
      // between a box and a ball, with lumps
      const l = (Math.abs(d[0]) ** square + Math.abs(d[1]) ** square + Math.abs(d[2]) ** square) ** (-1 / square),
        e = mul(d, l),
        k = 1 + 0.16 * vnoise(e[0] * 1.3 + seed, e[1] * 1.3, e[2] * 1.3) + 0.05 * vnoise(e[0] * 4 + seed, e[1] * 4, e[2] * 4);
      return add(at, qrot(q, [e[0] * k * h[0], e[1] * k * h[1], e[2] * k * h[2]]));
    };
  for (let a = 0; a < 3; a++)
    for (const s of [-1, 1]) {
      if (a === 1 && s < 0) continue; // the underside is in the ground
      const base = m.count,
        e = 0.02;
      for (let j = 0; j <= N; j++)
        for (let i = 0; i <= N; i++) {
          const u = (i / N) * 2 - 1,
            v = (j / N) * 2 - 1,
            n = norm(cross(sub(P(a, s, u + e, v), P(a, s, u - e, v)), sub(P(a, s, u, v + e), P(a, s, u, v - e))));
          m.add(P(a, s, u, v), mul(n, s), [u, v], c, mossy ? MOSSED : BARE);
        }
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++) {
          const k = base + j * (N + 1) + i;
          if (s > 0) m.quad(k, k + 1, k + N + 2, k + N + 1);
          else m.quad(k, k + N + 1, k + N + 2, k + 1);
        }
    }
}

/** One step or a stretch of edge: long slabs end to end along x, their top at c, none quite level or in line. h: half size of the whole */
export function slabs(m: Mesh, r: RNG, c: Vec3, h: Vec3, q: Quat, [shortest, longest]: [number, number], light = 1) {
  for (let x = -h[0]; x < h[0] - 0.01;) {
    let w = r.r(shortest, longest);
    if (h[0] - x - w < shortest * 0.7) w = h[0] - x;
    const at: Vec3 = [x + w / 2, -h[1] + r.r(-0.014, 0.004), r.r(-0.02, 0.02)];
    wornStone(
      m,
      add(c, qrot(q, at)),
      [w / 2 - 0.007, h[1], h[2]],
      qmul(q, qmul(quat(r.r(-0.012, 0.012), UP), quat(r.r(-0.008, 0.008), Z))),
      granite(r, light),
      r.r(0.018, 0.04),
    );
    x += w;
  }
}
/** Edge stones round a square terrace: half: to their outer edge; y: their top; wide, thick */
export function coping(m: Mesh, r: RNG, half: number, y: number, wide: number, thick: number, light = 1) {
  for (let s = 0; s < 4; s++) {
    const q = quat((s * Math.PI) / 2, UP);
    // each side runs on to one corner and stops short of the next one's
    slabs(m, r, qrot(q, [-wide / 2, y, half - wide / 2]), [half - wide / 2, thick / 2, wide / 2], q, [1.1, 2.3], light);
  }
}
/** Flagstones in courses along x, x0..x1, z0..z1, their top at y: sunk and tilted a little, a few cracked through */
export function paving(m: Mesh, r: RNG, [x0, x1, z0, z1]: [number, number, number, number], y: number) {
  const rows = Math.max(1, Math.round((z1 - z0) / 0.72)),
    d = (z1 - z0) / rows;
  for (let j = 0; j < rows; j++) {
    for (let x = x0 - r.r(0, 0.5); x < x1;) {
      const w = r.r(0.6, 1.45),
        a = Math.max(x, x0),
        b = x1 - (x + w) < 0.3 ? x1 : x + w,
        cut = b - a > 0.9 && r.f() < 0.14 ? lerp(a, b, r.r(0.3, 0.7)) : 0,
        color = granite(r, 0.93);
      for (const [e, f] of cut
        ? [
            [a, cut],
            [cut, b],
          ]
        : [[a, b]])
        m.box(
          [(e + f) / 2, y - 0.06 + r.r(-0.013, 0.004), z0 + (j + 0.5) * d],
          [(f - e) / 2 - (cut ? 0.003 : 0.008), 0.06, d / 2 - 0.008],
          qmul(quat(r.r(-0.006, 0.006), Z), qmul(quat(r.r(-0.007, 0.007), [1, 0, 0]), quat(r.r(-0.01, 0.01), UP))),
          { color, mat: MOSSED | TRODDEN, bevel: r.r(0.012, 0.03) },
        );
      x = b;
    }
  }
}
/** The sides of a square platform as old halls have them: panels of stone set between short posts, from y0 up to y1 under the coping */
export function panels(m: Mesh, r: RNG, half: number, y0: number, y1: number) {
  const n = Math.round(half / 0.75),
    step = (2 * half) / n,
    mid = (y0 + y1) / 2,
    tall = (y1 - y0) / 2;
  for (let s = 0; s < 4; s++) {
    const q = quat((s * Math.PI) / 2, UP);
    for (let k = 0; k <= n; k++) {
      const x = -half + k * step;
      if (k < n)
        m.box(qrot(q, [x + step / 2, mid, half - 0.07 + r.r(-0.008, 0.008)]), [step / 2 - 0.09, tall, 0.05], q, {
          color: granite(r, 0.85),
          mat: MOSSED,
          bevel: 0.01,
        });
      if (k > 0)
        m.box(qrot(q, [Math.min(x, half - 0.1), mid, half - 0.09]), [0.1, tall, 0.1], q, {
          color: granite(r, 0.95),
          mat: MOSSED,
          bevel: 0.018,
        });
    }
  }
}
