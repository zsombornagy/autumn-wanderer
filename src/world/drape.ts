// Cloth hung over a pole, as it really falls: points joined by threads settle under their weight, gathered a little along the pole, so that the
// folds run down from where it is held and the hem swings. Worked out once, while the houses are built
import { RNG, cross, norm, vnoise, type Vec3 } from '../math.js';
import { FLUTTER, MAT, type Mesh, rgba } from './mesh.js';

/** One piece: points in columns (across) and rows (down from the pole). where: a point's place in the cloth laid flat, across and down from the
 *  pole, m, or null where there is no cloth. side: 1 falls in front of the pole, -1 behind */
interface Piece {
  cols: number;
  rows: number;
  side: 1 | -1;
  where: (i: number, j: number) => [number, number] | null;
  id: Int32Array;
  /** 1 if its columns run the way x does, -1 if against it */
  run: 1 | -1;
}
/** Part of a piece drawn in a colour of its own: columns and rows from, to; how far it stands off the cloth */
export interface Part {
  piece: number;
  i: [number, number];
  j: [number, number];
  color: Vec3;
  lift: number;
}

export class Drape {
  private x: number[] = [];
  private flat: [number, number][] = [];
  private held: boolean[] = [];
  private threads: number[] = [];
  private lengths: number[] = [];
  private pull: number[] = [];
  private pairs: number[] = [];
  readonly pieces: Piece[] = [];

  /** The pole runs along x through c, thick r. gather: how much shorter the cloth is pushed together on it, 0.1 a tenth */
  constructor(
    private c: Vec3,
    private r: number,
    private gather: number,
    private seed: number,
  ) {}
  /** Where a point of the cloth is held on the pole, as far across as u: pushed together unevenly, so that some folds are deep */
  #on(u: number) {
    return this.c[0] + u * (1 - this.gather) + 0.8 * this.gather * 0.16 * vnoise(u * 8 + this.seed, this.seed * 0.7, 2.5);
  }
  add(cols: number, rows: number, side: 1 | -1, where: Piece['where']): number {
    const id = new Int32Array((cols + 1) * (rows + 1)).fill(-1),
      at = (i: number, j: number) => (i < 0 || j < 0 || i > cols || j > rows ? -1 : id[j * (cols + 1) + i]),
      join = (a: number, b: number, k: number) => {
        if (a < 0 || b < 0) return;
        const p = this.flat[a],
          q = this.flat[b];
        this.threads.push(a, b);
        this.lengths.push(Math.hypot(p[0] - q[0], p[1] - q[1]));
        this.pull.push(k);
      };
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const w = where(i, j);
        if (!w) continue;
        id[j * (cols + 1) + i] = this.flat.length;
        this.flat.push(w);
        this.held.push(j === 0);
        const push = 0.022 * vnoise(w[0] * 14 + this.seed, w[1] * 2, this.seed + side);
        this.x.push(
          this.#on(w[0]),
          this.c[1] + this.r * (j ? 0.6 : 1) - w[1],
          this.c[2] + side * (j ? this.r + 0.012 + push * Math.min(1, j / 4) : this.r * 0.35),
        );
      }
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= cols; i++) {
        const a = at(i, j);
        join(a, at(i + 1, j), 1);
        join(a, at(i, j + 1), 1);
        join(a, at(i + 1, j + 1), 0.35);
        join(at(i + 1, j), at(i, j + 1), 0.35);
        join(a, at(i + 2, j), 0.05); // it does not like to be bent
        join(a, at(i, j + 2), 0.09);
      }
    const [a, b] = [at(0, 0), at(1, 0)];
    return this.pieces.push({ cols, rows, side, where, id, run: this.flat[b][0] > this.flat[a][0] ? 1 : -1 }) - 1;
  }
  /** A point of a piece; -1 if there is none */
  at(piece: number, i: number, j: number) {
    const p = this.pieces[piece];
    return i < 0 || j < 0 || i > p.cols || j > p.rows ? -1 : p.id[j * (p.cols + 1) + i];
  }
  /** Sewn together: two points kept within a finger's width */
  sew(a: number, b: number) {
    if (a < 0 || b < 0) return;
    this.threads.push(a, b);
    this.lengths.push(0.008);
    this.pull.push(0.6);
  }
  /** a hangs in front of b, never through it */
  apart(a: number, b: number) {
    if (a >= 0 && b >= 0) this.pairs.push(a, b);
  }
  settle(steps = 80) {
    const { pull, pairs, held } = this,
      x = Float64Array.from(this.x),
      threads = Int32Array.from(this.threads),
      lengths = Float64Array.from(this.lengths),
      old = x.slice(),
      n = held.length,
      dt = 1 / 50;
    for (let s = 0; s < steps; s++) {
      // a breath of wind that dies down, stronger here than there
      const air = 0.9 * (1 - s / steps) + 0.25;
      for (let k = 0; k < n; k++) {
        if (held[k]) continue;
        const o = k * 3,
          [u, v] = this.flat[k];
        for (let q = 0; q < 3; q++) {
          const now = x[o + q],
            g = q === 1 ? -9.8 : q === 2 ? air * vnoise(u * 5 + this.seed, v * 2.5, this.seed * 1.3 + s * 0.01) : 0;
          x[o + q] = now + (now - old[o + q]) * 0.94 + g * dt * dt;
          old[o + q] = now;
        }
      }
      for (let round = 0; round < 10; round++) {
        for (let k = 0; k < lengths.length; k++) {
          const a = threads[k * 2] * 3,
            b = threads[k * 2 + 1] * 3,
            dx = x[b] - x[a],
            dy = x[b + 1] - x[a + 1],
            dz = x[b + 2] - x[a + 2],
            d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6,
            ha = held[a / 3],
            hb = held[b / 3];
          if (ha && hb) continue;
          const e = (((d - lengths[k]) / d) * pull[k]) / (ha || hb ? 1 : 2);
          if (!ha) {
            x[a] += dx * e;
            x[a + 1] += dy * e;
            x[a + 2] += dz * e;
          }
          if (!hb) {
            x[b] -= dx * e;
            x[b + 1] -= dy * e;
            x[b + 2] -= dz * e;
          }
        }
        for (let k = 0; k < pairs.length; k += 2) {
          const a = pairs[k] * 3 + 2,
            b = pairs[k + 1] * 3 + 2,
            e = 0.012 - (x[a] - x[b]);
          if (e > 0) {
            x[a] += e / 2;
            x[b] -= e / 2;
          }
        }
      }
    }
    this.x = Array.from(x);
  }
  #p(piece: number, i: number, j: number): Vec3 {
    const k = this.at(piece, i, j) * 3;
    return [this.x[k], this.x[k + 1], this.x[k + 2]];
  }
  /** Draws a part of a piece, between its points twice as fine, outside and inside. The crests of the folds and the hems are worn paler */
  draw(m: Mesh, { piece, i: [i0, i1], j: [j0, j1], color, lift }: Part) {
    const F = 2,
      P = this.pieces[piece],
      ok = (i: number, j: number) => this.at(piece, i, j) >= 0,
      cr = (t: number) => [
        ((2 - t) * t - 1) * t * 0.5,
        ((3 * t - 5) * t * t + 2) * 0.5,
        ((4 - 3 * t) * t + 1) * t * 0.5,
        (t - 1) * t * t * 0.5,
      ],
      whole = (i: number, j: number) =>
        i >= i0 && j >= j0 && i < i1 && j < j1 && ok(i, j) && ok(i + 1, j) && ok(i, j + 1) && ok(i + 1, j + 1),
      /** the square of cloth that holds a point, or at a border one of those that touch it */
      cell = (s: number, t: number): [number, number] | null => {
        const a = Math.floor(s),
          b = Math.floor(t);
        for (const i of s === a ? [a, a - 1] : [a]) for (const j of t === b ? [b, b - 1] : [b]) if (whole(i, j)) return [i, j];
        return null;
      },
      /** in the square i, j; the points round it bend it, those that are missing do not */
      where = (s: number, t: number, [i, j]: [number, number]): Vec3 => {
        const a = cr(Math.max(0, Math.min(1, s - i))),
          b = cr(Math.max(0, Math.min(1, t - j))),
          o: Vec3 = [0, 0, 0];
        for (let q = -1; q <= 2; q++)
          for (let r = -1; r <= 2; r++) {
            const I = Math.max(i, Math.min(i + 1, i + q)),
              J = Math.max(j, Math.min(j + 1, j + r)),
              p = ok(i + q, j + r)
                ? this.#p(piece, i + q, j + r)
                : ok(I, j + r)
                  ? this.#p(piece, I, j + r)
                  : ok(i + q, J)
                    ? this.#p(piece, i + q, J)
                    : this.#p(piece, I, J),
              w = a[q + 1] * b[r + 1];
            for (let k = 0; k < 3; k++) o[k] += p[k] * w;
          }
        return o;
      };
    const W = (i1 - i0) * F,
      H = (j1 - j0) * F,
      top = this.c[1] + this.r;
    for (const face of [1, -1]) {
      const out = P.side * P.run * face;
      if (face < 0 && lift > 0.0025) continue; // what is sewn on has no inside
      const ids = new Int32Array((W + 1) * (H + 1)).fill(-1);
      for (let b = 0; b <= H; b++)
        for (let a = 0; a <= W; a++) {
          const s = i0 + a / F,
            t = j0 + b / F,
            home = cell(s, t);
          if (!home) continue;
          const e = 0.35,
            to = (s: number, t: number) => where(s, t, cell(s, t) ?? home),
            p = to(s, t),
            l = to(Math.max(i0, s - e), t),
            r = to(Math.min(i1, s + e), t),
            u = to(s, Math.max(j0, t - e)),
            d = to(s, Math.min(j1, t + e)),
            across: Vec3 = [r[0] - l[0], r[1] - l[1], r[2] - l[2]],
            down: Vec3 = [d[0] - u[0], d[1] - u[1], d[2] - u[2]],
            c = cross(down, across),
            n = norm([c[0] * out, c[1] * out, c[2] * out]),
            crest = Math.max(-1, Math.min(1, ((p[2] - (l[2] + r[2]) / 2) * P.side) / 0.0035)),
            hem = Math.max(0, 1 - (P.rows - t) / 1.2),
            k = face < 0 ? 0.55 : 1 + 0.22 * crest + 0.18 * hem + 0.1 * vnoise(p[0] * 9, p[1] * 7, this.seed),
            f = lift + 0.001; // each face a little to its own side
          ids[b * (W + 1) + a] = m.add(
            [p[0] + n[0] * f, p[1] + n[1] * f, p[2] + n[2] * f],
            n,
            [(this.c[0] + s * 0.03 * 2) * 1.0, Math.max(0, top - p[1])],
            rgba([color[0] * k, color[1] * k, color[2] * k], face < 0 ? 0.6 : 1 - 0.25 * Math.max(0, -crest)),
            MAT.CLOTH | FLUTTER,
          );
        }
      for (let b = 0; b < H; b++)
        for (let a = 0; a < W; a++) {
          const k = [ids[b * (W + 1) + a], ids[b * (W + 1) + a + 1], ids[(b + 1) * (W + 1) + a + 1], ids[(b + 1) * (W + 1) + a]];
          if (k.some(v => v < 0) || !whole(i0 + Math.floor(a / F), j0 + Math.floor(b / F))) continue;
          if (P.run * P.side * face > 0) m.quad(k[0], k[1], k[2], k[3]);
          else m.quad(k[0], k[3], k[2], k[1]);
        }
    }
  }
}

/** A work jacket, washed, the pole through its sleeves: s 1 for a grown-up's. Patched where it has worn through */
export function hangJacket(m: Mesh, c: Vec3, r: number, s: number, color: Vec3, seed: number) {
  const cell = 0.032 * Math.max(s, 0.75),
    d = new Drape(c, r, 0.13, seed),
    body = Math.round((0.3 * s) / cell),
    arm = Math.round((0.33 * s) / cell),
    long = Math.round((0.92 * s) / cell),
    cuff = Math.round((0.4 * s) / cell),
    rnd = new RNG(seed),
    // the front edge: open at the neck, nearly closed at the hem
    edge = (v: number) => s * (0.07 * Math.max(0, 1 - v / (0.42 * s)) + 0.004);
  const back = d.add(2 * (body + arm), long, -1, (i, j) => {
    const k = i - body - arm;
    return Math.abs(k) > body && j > cuff ? null : [k * cell, j * cell];
  });
  const fronts = ([-1, 1] as const).map(g =>
    d.add(body + arm, long, 1, (i, j) => {
      if (i > body && j > cuff) return null;
      const v = j * cell,
        e = edge(v);
      return [g * (i >= body ? i * cell : e + (i / body) * (body * cell - e)), v];
    }),
  );
  fronts.forEach((f, q) => {
    const g = q ? 1 : -1,
      B = (i: number, j: number) => d.at(back, body + arm + g * i, j);
    for (let j = 1; j <= long; j++) {
      if (j > cuff) d.sew(d.at(f, body, j), B(body, j)); // the sides
      for (let i = 0; i <= body + arm; i++) d.apart(d.at(f, i, j), B(i, j));
    }
    for (let i = body + 1; i <= body + arm; i++) d.sew(d.at(f, i, cuff), B(i, cuff)); // under the arms
  });
  // the two fronts tied together at the waist
  for (const j of [Math.round(long * 0.55), Math.round(long * 0.6)]) d.sew(d.at(fronts[0], 0, j), d.at(fronts[1], 0, j));
  d.settle();
  const all = body + arm,
    dark: Vec3 = [color[0] * 0.38, color[1] * 0.38, color[2] * 0.42];
  d.draw(m, { piece: back, i: [0, 2 * all], j: [0, long], color, lift: 0 });
  for (const f of fronts) {
    d.draw(m, { piece: f, i: [0, all], j: [0, long], color, lift: 0 });
    d.draw(m, { piece: f, i: [0, 2], j: [0, long], color: dark, lift: 0.005 + 0.002 * f }); // the collar
  }
  // patches of other cloth
  for (let k = 0; k < 3; k++) {
    const i = 3 + Math.floor(rnd.f() * (body - 6)),
      j = 4 + Math.floor(rnd.f() * (long - 12)),
      w = 3 + Math.floor(rnd.f() * 2),
      h = 3 + Math.floor(rnd.f() * 4),
      t = rnd.r(0.55, 1.7),
      own: Vec3 = [color[0] * t, color[1] * t, color[2] * t * 1.05];
    if (i + w <= body && j + h <= long)
      d.draw(m, { piece: k % 2 ? fronts[0] : fronts[1], i: [i, i + w], j: [j, j + h], color: own, lift: 0.004 });
  }
}

/** A length of cloth over the pole, hanging lower in front; bands: stripes near its end */
export function hangCloth(m: Mesh, c: Vec3, r: number, wide: number, long: number, color: Vec3, band: Vec3 | null, seed: number) {
  const cell = 0.03,
    d = new Drape(c, r, 0.17, seed),
    n = Math.max(4, Math.round(wide / cell)),
    rows = Math.round(long / cell),
    less = Math.round(rows * 0.72),
    where = (i: number, j: number): [number, number] => [(i - n / 2) * cell, j * cell],
    back = d.add(n, less, -1, where),
    front = d.add(n, rows, 1, where);
  for (let j = 1; j <= less; j++) for (let i = 0; i <= n; i++) d.apart(d.at(front, i, j), d.at(back, i, j));
  d.settle();
  d.draw(m, { piece: back, i: [0, n], j: [0, less], color, lift: 0 });
  d.draw(m, { piece: front, i: [0, n], j: [0, rows], color, lift: 0 });
  if (band)
    for (const [a, b] of [
      [rows - 5, rows - 3],
      [rows - 2, rows - 1],
    ])
      d.draw(m, { piece: front, i: [0, n], j: [a, b], color: band, lift: 0.0026 });
}
