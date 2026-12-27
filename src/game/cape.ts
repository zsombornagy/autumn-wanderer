// The cloak as a wing, which it is only while gliding: Verlet cloth of 27 x 26 points, refined to 79 x 76 vertices for drawing, with corded front edges and
// the rope that ties it, both laid along it. On the ground it is rolled up (bundle.ts): out of the roll it comes, and back into it it goes
import { clamp, lerp, sstep, transform, vnoise, type Nums } from '../math.js';
import { B } from './body.js';
import { Bundle } from './bundle.js';

/** A body capsule: [ax, ay, az, bx, by, bz, radius] */
export type Capsule = number[];
/** Catmull-Rom weights for each refined column or row: the first source point and four weights */
interface Weights {
  I: Int32Array;
  K: Float32Array;
}

/** HELD: the row of the front edges that the hands hold when gliding */
const HELD = 18,
  W = 27,
  H = 26,
  SUB = 3,
  RW = (W - 1) * SUB + 1,
  RH = (H - 1) * SUB + 1,
  N = W * H,
  CLOTH = 8,
  /** marks the cord and the rope for cloth_fs, which paints the cape's pattern on everything else */
  TRIM = 1 << 16,
  /** the hem is weighted: how much of the pull of the wind and of its neighbours the last rows feel, from the hem up */
  HEAVY = [0.42, 0.5, 0.75],
  /** how close two layers of cloth may come where it folds over itself, m; and the size of the hash table that finds them */
  APART = 0.055,
  TABLE = 4096,
  /** the cord round the edge: sides and radius, m */
  CORD = 5,
  CORD_R = 0.0065,
  /** the rope: two strands of 5 sides wound round each other, along this refined row over the shoulders, then across the chest */
  TIE = 6,
  OVER = RW,
  FRONT = 31,
  STRAND = 5,
  STRAND_R = 0.0062,
  /** the knot and the two ends that hang from it: points along each */
  END = 9,
  /** vertices of the cord down both front edges, and of the rope. The hem has none: it is torn (cloth_fs) */
  EDGE = 2 * RH,
  EXTRA = EDGE * CORD + 2 * (OVER + FRONT) * STRAND + 2 * END * STRAND;

/** Points this many columns and rows apart keep at least ROUND of the distance they were sewn at, and YOKE of it over the shoulders. The cloth is heavy and folds round: were it
 *  to fold flat, one layer could slip between the points of the other in a fast move, and lie through it from then on */
const SPANS = [
    [3, 0],
    [5, 0],
    [8, 0],
    [13, 0],
    [0, 4],
    [0, 8],
    [4, 4],
    [4, -4],
    [8, 8],
    [8, -8],
  ],
  ROUND = 0.8,
  YOKE = 0.9;

/** The folds in the cloth as it was sewn, m out from the smooth shape: they start under the rope at the shoulders, no two alike in width or depth, and lean */
function pleat(u: number, v: number) {
  const turn = 2 * Math.PI,
    at = 5.2 * u + 0.2 * Math.sin(turn * (1.3 * u + 0.1)) + 0.45 * v * Math.sin(turn * (0.9 * u + 0.3)),
    deep = 0.062 * (1 + 0.5 * Math.sin(turn * 1.7 * u + 1));
  return Math.sin(turn * at) * deep * (0.55 * sstep(0.03, 0.3, v) + 0.45 * sstep(0.2, 0.9, v));
}

/** where the chest's matrix is among the bones */
const CHEST = B.chest * 16;

const byte = (c: Nums) => ((255 << 24) | (Math.round(c[2] * 255) << 16) | (Math.round(c[1] * 255) << 8) | Math.round(c[0] * 255)) >>> 0,
  EDGING = byte([0.3, 0.2, 0.075]),
  ROPE = byte([0.33, 0.24, 0.13]),
  norm3 = (v: Nums): Nums => {
    const l = 1 / Math.max(Math.hypot(v[0], v[1], v[2]), 1e-9);
    return [v[0] * l, v[1] * l, v[2] * l];
  };

/** How much longer or shorter than the rest the cloth is at each place along the hem: worn, mended, never cut straight */
const uneven = (u: number) => 1 + 0.03 * Math.sin(u * 7.3 + 0.6) + 0.018 * Math.sin(u * 19 + 2);

/** how far round to the back the cloth is gathered as it falls into shape, a share of the way */
const GATHER = 0.4;
/** how much of a push out of the body is only a move, and no speed */
const STILL = 0.95;

export class Cape {
  readonly bundle = new Bundle(TRIM);
  /** 0 rolled up, 1 spread out; and in the last frame */
  open = 0;
  private was = 0;
  /** rest shape, relative to the chest bone */
  readonly rest = new Float32Array(N * 3);
  readonly conI: Uint16Array;
  readonly conF: Float32Array;
  /** the pairs of SPANS, and the least distance of each, squared */
  private readonly spanI: Uint16Array;
  private readonly spanF: Float32Array;
  /** positions now, one step ago, and at the start of this frame */
  readonly p: Float32Array;
  readonly q: Float32Array;
  readonly last: Float32Array;
  ready = false;
  /** time not yet stepped through, s; the steps so far; the body's capsules and the hands in the last frame */
  private debt = 0;
  private steps = 0;
  private capsWere: Capsule[] | null = null;
  private heldWere: { left: Nums; right: Nums } | null = null;
  /** first the cape's triangles, `spread` indices of them, then the roll's */
  readonly indices: Uint32Array;
  readonly spread: number;
  /** 40-byte drawing vertices, and the previous positions for motion vectors */
  readonly vertices = new Float32Array((RW * RH + EXTRA + this.bundle.count) * 10);
  readonly previous = new Float32Array((RW * RH + EXTRA + this.bundle.count) * 4);
  private readonly mid = new Float32Array(RW * H * 3);
  private readonly a = new Float32Array(RW * RH * 3);
  private readonly b = new Float32Array(RW * RH * 3);
  private readonly gust = new Float32Array(N);
  /** 1 for a point of ordinary weight, less for a heavy one, 0 for the collar, which does not move by itself */
  private readonly light = new Float32Array(N).fill(1);
  /** the chest's matrix in this frame and the last, for the rope across it */
  private readonly chest = new Float32Array(32);
  private readonly across: Weights;
  private readonly down: Weights;
  private readonly colour: Uint32Array;
  private caps: Float32Array | null = null;
  /** the spatial hash for #apart: the first point in each bucket, and the next in the same bucket after each point */
  readonly #head = new Int32Array(TABLE);
  readonly #next = new Int32Array(N);

  /** rate: simulation steps per second */
  constructor(readonly rate = 240) {
    const rest = this.rest,
      cons: [number, number, number, number][] = [];
    for (let j = 0, k = 0; j < H; j++)
      for (let i = 0; i < W; i++, k += 3) {
        const u = i / (W - 1),
          v = j / (H - 1),
          a = (u - 0.5) * 4.7,
          s = v * 1.12 * (1 - 0.16 * Math.abs(u - 0.5) ** 3 * 8) * uneven(u),
          o = Math.min(s, 0.19),
          dn = Math.max(s - 0.19, 0);
        const rx = 0.098 + o * 0.86 + dn * 0.24,
          rz = 0.088 + o * 0.52 + dn * 0.26,
          wav = pleat(u, v);
        rest[k] = Math.sin(a) * (rx + wav);
        rest[k + 1] = 1.512 - o * 0.42 - dn * 0.93;
        rest[k + 2] = -Math.cos(a) * (rz + wav) - 0.014;
      }
    const join = (a: number, b: number, stiff: number) =>
      cons.push([
        a * 3,
        b * 3,
        Math.hypot(rest[a * 3] - rest[b * 3], rest[a * 3 + 1] - rest[b * 3 + 1], rest[a * 3 + 2] - rest[b * 3 + 2]),
        stiff,
      ]);
    for (let j = 0; j < H; j++)
      for (let i = 0; i < W; i++) {
        const k = j * W + i;
        if (i + 1 < W) join(k, k + 1, 1);
        if (j + 1 < H) join(k, k + W, 1);
        if (i + 1 < W && j + 1 < H) {
          join(k, k + W + 1, 0.5);
          join(k + 1, k + W, 0.5);
        }
        if (i + 2 < W) join(k, k + 2, 0.22);
        if (j + 2 < H) join(k, k + 2 * W, 0.5);
        if (j + 5 < H) join(k, k + 5 * W, 0.22);
      }
    this.conI = new Uint16Array(cons.flatMap(c => [c[0], c[1]]));
    this.conF = new Float32Array(cons.flatMap(c => [c[2], c[3]]));
    const spans: number[] = [],
      least: number[] = [];
    for (const [di, dj] of SPANS)
      for (let j = Math.max(0, -dj); j < H && j + dj < H; j++)
        for (let i = 0; i + di < W; i++) {
          const a = (j * W + i) * 3,
            b = ((j + dj) * W + i + di) * 3,
            d = Math.hypot(rest[a] - rest[b], rest[a + 1] - rest[b + 1], rest[a + 2] - rest[b + 2]) * (j < 5 ? YOKE : ROUND);
          spans.push(a, b);
          least.push(d * d);
        }
    this.spanI = new Uint16Array(spans);
    this.spanF = new Float32Array(least);
    this.light.fill(0, 0, W);
    HEAVY.forEach((k, r) => this.light.fill(k, (H - 1 - r) * W, (H - r) * W));
    this.p = rest.slice();
    this.q = rest.slice();
    this.last = rest.slice();
    const idx: number[] = [];
    for (let j = 0; j < RH - 1; j++)
      for (let i = 0; i < RW - 1; i++) {
        const a = j * RW + i;
        idx.push(a, a + RW, a + RW + 1, a, a + RW + 1, a + 1);
      }
    const tube = (at: number, points: number, sides: number, closed = false) => {
      for (let j = 0; j < (closed ? points : points - 1); j++)
        for (let s = 0; s < sides; s++) {
          const a = at + j * sides,
            b = at + ((j + 1) % points) * sides,
            t = (s + 1) % sides;
          idx.push(a + s, b + s, b + t, a + s, b + t, a + t);
        }
      return at + points * sides;
    };
    let at = tube(tube(RW * RH, RH, CORD), RH, CORD);
    for (let k = 0; k < 2; k++) at = tube(at, OVER + FRONT, STRAND, true);
    for (let k = 0; k < 2; k++) at = tube(at, END, STRAND);
    this.spread = idx.length;
    for (const i of this.bundle.indices(at)) idx.push(i);
    this.indices = new Uint32Array(idx);
    // Catmull-Rom weights for each refined column and row, and the cloth colour of each refined row
    const weights = (n: number, m: number): Weights => {
      const I = new Int32Array(m),
        K = new Float32Array(m * 4);
      for (let x = 0; x < m; x++) {
        const i = Math.min(Math.floor(x / SUB), n - 2),
          t = (x - i * SUB) / SUB;
        I[x] = i;
        K.set(
          [
            -0.5 * t + t * t - 0.5 * t ** 3,
            1 - 2.5 * t * t + 1.5 * t ** 3,
            0.5 * t + 2 * t * t - 1.5 * t ** 3,
            -0.5 * t * t + 0.5 * t ** 3,
          ],
          x * 4,
        );
      }
      return { I, K };
    };
    this.across = weights(W, RW);
    this.down = weights(H, RH);
    this.colour = Uint32Array.from({ length: RH }, (_, y) => {
      const v = y / (RH - 1),
        c = (p: number, q: number) => Math.round(lerp(p, q, v) * 255);
      return (c(0.29, 0.19) | (c(0.021, 0.016) << 8) | (c(0.015, 0.014) << 16) | (255 << 24)) >>> 0;
    });
  }

  /** caps: [ax, ay, az, bx, by, bz, radius] body capsules. chest: matrix at offset co */
  /** hold: the front edges held in the hands (world positions), and how firmly. */
  step(
    dt: number,
    skin: Float32Array,
    co: number,
    caps: Capsule[],
    wind: Nums,
    time: number,
    ground: number,
    gravity = 9.81,
    hold?: { left: Nums; right: Nums; k: number },
  ) {
    const { p, q, last, rest, conI, conF } = this,
      xf = (k: number) => transform(skin, co, [rest[k], rest[k + 1], rest[k + 2]]),
      first = xf(0);
    if (!this.ready || Math.hypot(first[0] - p[0], first[1] - p[1], first[2] - p[2]) > 2) {
      // start gathered behind the arms, which are in front in a jump and then spread over it: around them, it could end up lying on them
      for (let i = 0; i < N; i++) {
        const o = i * 3,
          below = sstep(1, 6, Math.floor(i / W)),
          r = Math.hypot(rest[o], rest[o + 2]) * (1 + 0.32 * below),
          a = Math.atan2(rest[o], -rest[o + 2]) * (1 - GATHER * below);
        p.set(transform(skin, co, [Math.sin(a) * r, rest[o + 1], -Math.cos(a) * r]), o);
      }
      q.set(p);
      this.ready = true;
      this.debt = 0;
      this.capsWere = this.heldWere = null;
    }
    last.set(p);
    this.chest.set(skin.subarray(co, co + 16));
    this.chest.set(skin.subarray(co + skin.length / 2, co + skin.length / 2 + 16), 16);
    // Steps of one length, however long the frame was: the cloth's stiffness depends on it, and it trembles when it changes. What a frame is
    // longer or shorter than its steps, the cape is carried along with the wanderer, all of it alike, which the cloth does not feel
    const h = 1 / this.rate,
      sub = Math.max(0, Math.min(this.rate / 30, Math.round((dt + this.debt) * this.rate))),
      over = dt - sub * h;
    this.debt = clamp(this.debt + over, -h, h);
    const base = p.slice(0, W * 3),
      speed = [0, 1, 2].map(a => (this.chest[12 + a] - this.chest[28 + a]) / dt);
    for (let a = 0; a < 3; a++) {
      const by = speed[a] * over;
      for (let k = a; k < N * 3; k += 3) {
        p[k] += by;
        q[k] += by;
      }
      for (let k = a; k < W * 3; k += 3) base[k] += by;
    }
    const were = this.capsWere ?? caps,
      heldWere = this.heldWere ?? hold,
      between = (a: Nums, b: Nums, t: number) => Array.from(b, (x, i) => a[i] + (x - a[i]) * t);
    this.capsWere = caps;
    this.heldWere = hold ?? null;
    const drag = Math.exp(-1.9 * h),
      top = 3.3 + Math.max(0, Math.hypot(wind[0], wind[1], wind[2]) - 3.4) * 0.22;
    const target = new Float32Array(W * 5 * 3);
    for (let i = 0; i < W * 5; i++) target.set(xf(i * 3), i * 3);
    // the gusts change slowly: work them out once per frame, not in every substep
    const gust = this.gust;
    for (let i = W, k = W * 3; i < N; i++, k += 3) {
      const x = p[k],
        y = p[k + 1],
        z = p[k + 2];
      gust[i] =
        0.75 + 0.55 * vnoise(x * 0.9 - time * 2.2, y * 1.4, z * 0.9 + time * 1.5) + 0.35 * vnoise(x * 3.5 + time * 4, y * 3.5, z * 3.5);
    }
    for (let s = 0; s < sub; s++) {
      for (let j = 1; j < H; j++)
        for (let i = 0; i < W; i++) {
          const k = (j * W + i) * 3,
            a = k - W * 3,
            b = j + 1 < H ? k + W * 3 : k,
            c = i > 0 ? k - 3 : k,
            d = i + 1 < W ? k + 3 : k;
          const ux = p[d] - p[c],
            uy = p[d + 1] - p[c + 1],
            uz = p[d + 2] - p[c + 2],
            vx = p[b] - p[a],
            vy = p[b + 1] - p[a + 1],
            vz = p[b + 2] - p[a + 2];
          let nx = uy * vz - uz * vy,
            ny = uz * vx - ux * vz,
            nz = ux * vy - uy * vx;
          const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
          if (l > 1e-6) {
            nx /= l;
            ny /= l;
            nz /= l;
          } else {
            nx = 0;
            ny = 0;
            nz = 1;
          }
          const x = p[k],
            y = p[k + 1],
            z = p[k + 2],
            mx = x - q[k],
            my = y - q[k + 1],
            mz = z - q[k + 2];
          const gu = gust[j * W + i],
            wt = this.light[j * W + i];
          let rx = wind[0] * gu - mx / h,
            ry = wind[1] * gu - my / h,
            rz = wind[2] * gu - mz / h;
          const lim = Math.min(1, top / Math.max(Math.sqrt(rx * rx + ry * ry + rz * rz), 1e-3));
          rx *= lim;
          ry *= lim * 0.4;
          rz *= lim;
          const f = (rx * nx + ry * ny + rz * nz) * 1.4 * wt,
            by = 0.18 * wt,
            hh = h * h;
          q[k] = x;
          q[k + 1] = y;
          q[k + 2] = z;
          p[k] = x + mx * drag + (nx * f + rx * by) * hh;
          p[k + 1] = y + my * drag + (ny * f + ry * by - gravity) * hh;
          p[k + 2] = z + mz * drag + (nz * f + rz * by) * hh;
        }
      // the body and the hands move through the frame with the steps
      const t = (s + 1) / sub,
        C = this.#pack(caps.map((c, i) => between(were[i], c, t) as Capsule)),
        left = hold && heldWere && between(heldWere.left, hold.left, t),
        right = hold && heldWere && between(heldWere.right, hold.right, t),
        apart = ++this.steps % 2 === 0;
      for (let k = 0; k < W * 3; k++) q[k] = p[k] = base[k] + (target[k] - base[k]) * t;
      for (let j = 1; j < 5; j++)
        for (let k = j * W * 3; k < (j + 1) * W * 3; k++) {
          const d = (target[k] - p[k]) * (0.5 - 0.1 * j);
          p[k] += d;
          q[k] += d * 0.8;
        } // keeps the collar on the shoulders
      for (let it = 0; it < 5; it++) {
        this.#constrain(p, conI, conF);
        this.#round(p);
        if (it === 3 && apart) this.#apart(p); // every other step: layers do not pass through each other in one
        this.#collide(p, q, C, ground + 0.03);
        if (hold && left && right) this.#hold(p, q, left, right, hold.k);
      }
    }
  }
  /** Keeps the cloth from passing through itself where it folds: points closer than APART that are not close in the cloth itself (their
   *  rest positions are further apart than that) push each other apart. Found through a spatial hash, so each point meets only its neighbours */
  #apart(p: Float32Array) {
    const head = this.#head,
      next = this.#next,
      rest = this.rest,
      inv = 1 / APART,
      cell = (x: number, y: number, z: number) =>
        ((Math.floor(x * inv) * 73856093) ^ (Math.floor(y * inv) * 19349663) ^ (Math.floor(z * inv) * 83492791)) & (TABLE - 1);
    head.fill(-1);
    for (let i = W; i < N; i++) {
      const h = cell(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
      next[i] = head[h];
      head[h] = i;
    }
    for (let i = W; i < N; i++) {
      const a = i * 3;
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++)
            for (let j = head[cell(p[a] + dx * APART, p[a + 1] + dy * APART, p[a + 2] + dz * APART)]; j >= 0; j = next[j]) {
              if (j <= i) continue;
              const b = j * 3,
                x = p[b] - p[a],
                y = p[b + 1] - p[a + 1],
                z = p[b + 2] - p[a + 2],
                d2 = x * x + y * y + z * z;
              if (d2 >= APART * APART || d2 < 1e-10) continue;
              const rx = rest[b] - rest[a],
                ry = rest[b + 1] - rest[a + 1],
                rz = rest[b + 2] - rest[a + 2];
              if (rx * rx + ry * ry + rz * rz < 4 * APART * APART) continue; // neighbours in the cloth: its own springs keep them
              const d = Math.sqrt(d2),
                k = (APART - d) / d / 2;
              p[a] -= x * k;
              p[a + 1] -= y * k;
              p[a + 2] -= z * k;
              p[b] += x * k;
              p[b + 1] += y * k;
              p[b + 2] += z * k;
            }
    }
  }
  /** Pulls one point of each front edge to a hand: the first column hangs on the right side, the last on the left */
  #hold(p: Float32Array, q: Float32Array, left: Nums, right: Nums, k: number) {
    for (const [i, to] of [
      [HELD * W, right],
      [HELD * W + W - 1, left],
    ] as const)
      for (let c = 0; c < 3; c++) {
        const o = i * 3 + c,
          d = (to[c] - p[o]) * k;
        p[o] += d;
        q[o] += d * 0.8;
      }
  }
  #constrain(p: Float32Array, I: Uint16Array, F: Float32Array) {
    const light = this.light;
    for (let c = 0; c < I.length; c += 2) {
      const a = I[c],
        b = I[c + 1],
        dx = p[b] - p[a],
        dy = p[b + 1] - p[a + 1],
        dz = p[b + 2] - p[a + 2],
        l = Math.sqrt(dx * dx + dy * dy + dz * dz),
        w0 = light[a / 3],
        w1 = light[b / 3];
      if (l < 1e-6 || w0 + w1 === 0) continue;
      const e = (((l - F[c]) / l) * F[c + 1]) / (w0 + w1);
      p[a] += dx * e * w0;
      p[a + 1] += dy * e * w0;
      p[a + 2] += dz * e * w0;
      p[b] -= dx * e * w1;
      p[b + 1] -= dy * e * w1;
      p[b + 2] -= dz * e * w1;
    }
  }
  /** Holds the pairs of SPANS at their least distance: pushed apart when closer, free otherwise */
  #round(p: Float32Array) {
    const { spanI: I, spanF: F, light } = this;
    for (let c = 0; c < F.length; c++) {
      const a = I[c * 2],
        b = I[c * 2 + 1],
        dx = p[b] - p[a],
        dy = p[b + 1] - p[a + 1],
        dz = p[b + 2] - p[a + 2],
        d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= F[c] || d2 < 1e-10) continue;
      const w0 = light[a / 3],
        w1 = light[b / 3];
      if (w0 + w1 === 0) continue;
      const e = ((1 - Math.sqrt(F[c] / d2)) * 0.3) / (w0 + w1);
      p[a] += dx * e * w0;
      p[a + 1] += dy * e * w0;
      p[a + 2] += dz * e * w0;
      p[b] -= dx * e * w1;
      p[b + 1] -= dy * e * w1;
      p[b + 2] -= dz * e * w1;
    }
  }
  /* Capsules in a flat array with a bounding sphere each: most points are far from most capsules, and the sphere test is cheap */
  #pack(caps: Capsule[]) {
    const C = (this.caps ??= new Float32Array(caps.length * 12));
    let o = 0;
    for (const c of caps) {
      const ax = c[3] - c[0],
        ay = c[4] - c[1],
        az = c[5] - c[2],
        R = Math.sqrt(ax * ax + ay * ay + az * az) / 2 + c[6];
      C[o] = c[0];
      C[o + 1] = c[1];
      C[o + 2] = c[2];
      C[o + 3] = ax;
      C[o + 4] = ay;
      C[o + 5] = az;
      C[o + 6] = c[6];
      C[o + 7] = 1 / Math.max(ax * ax + ay * ay + az * az, 1e-12);
      C[o + 8] = c[0] + ax / 2;
      C[o + 9] = c[1] + ay / 2;
      C[o + 10] = c[2] + az / 2;
      C[o + 11] = R * R;
      o += 12;
    }
    return C;
  }
  #collide(p: Float32Array, q: Float32Array, C: Float32Array, floor: number) {
    for (let k = W * 3; k < N * 3; k += 3) {
      for (let o = 0; o < C.length; o += 12) {
        const sx = p[k] - C[o + 8],
          sy = p[k + 1] - C[o + 9],
          sz = p[k + 2] - C[o + 10];
        if (sx * sx + sy * sy + sz * sz >= C[o + 11]) continue;
        const ax = C[o + 3],
          ay = C[o + 4],
          az = C[o + 5],
          px = p[k] - C[o],
          py = p[k + 1] - C[o + 1],
          pz = p[k + 2] - C[o + 2];
        const t = Math.min(1, Math.max(0, (px * ax + py * ay + pz * az) * C[o + 7])),
          r = C[o + 6];
        const ox = px - ax * t,
          oy = py - ay * t,
          oz = pz - az * t,
          l2 = ox * ox + oy * oy + oz * oz;
        if (l2 >= r * r || l2 < 1e-10) continue;
        const l = Math.sqrt(l2),
          m = (r - l) / l;
        p[k] += ox * m;
        p[k + 1] += oy * m;
        p[k + 2] += oz * m;
        // moved out, not thrown out: the push itself is no speed, or the cloth would bounce on the arms and tremble
        q[k] += ox * m * STILL;
        q[k + 1] += oy * m * STILL;
        q[k + 2] += oz * m * STILL;
        q[k] += (p[k] - q[k]) * 0.25;
        q[k + 1] += (p[k + 1] - q[k + 1]) * 0.25;
        q[k + 2] += (p[k + 2] - q[k + 2]) * 0.25;
      }
      if (p[k + 1] < floor) p[k + 1] = floor;
    }
  }

  /** Bicubic (Catmull-Rom) refinement: smooth silhouettes without simulating more points */
  #refine(src: Float32Array, out: Float32Array) {
    const pass = (
      from: Float32Array,
      to: Float32Array,
      n: number,
      m: number,
      stepIn: number,
      stepOut: number,
      lines: number,
      lineIn: number,
      lineOut: number,
      { I, K }: Weights,
    ) => {
      for (let x = 0; x < m; x++) {
        const i = I[x],
          k0 = K[x * 4],
          k1 = K[x * 4 + 1],
          k2 = K[x * 4 + 2],
          k3 = K[x * 4 + 3];
        for (let r = 0; r < lines; r++)
          for (let c = 0; c < 3; c++) {
            const B = r * lineIn + c,
              p1 = from[B + i * stepIn],
              p2 = from[B + (i + 1) * stepIn];
            const p0 = i > 0 ? from[B + (i - 1) * stepIn] : from[B] * 2 - from[B + stepIn],
              p3 = i + 2 < n ? from[B + (i + 2) * stepIn] : from[B + (n - 1) * stepIn] * 2 - from[B + (n - 2) * stepIn];
            to[r * lineOut + x * stepOut + c] = p0 * k0 + p1 * k1 + p2 * k2 + p3 * k3;
          }
      }
    };
    pass(src, this.mid, W, RW, 3, 3, H, W * 3, RW * 3, this.across);
    pass(this.mid, out, H, RH, RW * 3, RW * 3, RW, 3, 3, this.down);
  }
  /** skin: the bones as in step(), for the roll */
  write(skin: Float32Array) {
    const { a, b, vertices: f, previous, open, was } = this,
      u = new Uint32Array(f.buffer);
    this.was = open;
    this.bundle.write(skin, f, u, previous, RW * RH + EXTRA, 1 - open, 1 - was);
    if (open <= 0) return;
    this.#refine(this.p, a);
    this.#refine(this.last, b);
    this.#unroll(a, skin, CHEST, open);
    this.#unroll(b, skin, CHEST + skin.length / 2, was);
    for (let y = 0; y < RH; y++)
      for (let x = 0; x < RW; x++) {
        const i = y * RW + x,
          k = i * 3,
          o = i * 10,
          l = (y * RW + Math.max(x - 1, 0)) * 3,
          r = (y * RW + Math.min(x + 1, RW - 1)) * 3,
          t = (Math.max(y - 1, 0) * RW + x) * 3,
          d = (Math.min(y + 1, RH - 1) * RW + x) * 3;
        const ux = a[r] - a[l],
          uy = a[r + 1] - a[l + 1],
          uz = a[r + 2] - a[l + 2],
          vx = a[d] - a[t],
          vy = a[d + 1] - a[t + 1],
          vz = a[d + 2] - a[t + 2];
        const nx = vy * uz - vz * uy,
          ny = vz * ux - vx * uz,
          nz = vx * uy - vy * ux,
          n = 1 / Math.max(Math.sqrt(nx * nx + ny * ny + nz * nz), 1e-9),
          v = y / (RH - 1);
        f[o] = a[k];
        f[o + 1] = a[k + 1];
        f[o + 2] = a[k + 2];
        f[o + 3] = nx * n;
        f[o + 4] = ny * n;
        f[o + 5] = nz * n;
        f[o + 6] = (x / (RW - 1)) * 4.2;
        f[o + 7] = v * 4;
        u[o + 8] = this.colour[y];
        u[o + 9] = CLOTH;
        previous[i * 4] = b[k];
        previous[i * 4 + 1] = b[k + 1];
        previous[i * 4 + 2] = b[k + 2];
        previous[i * 4 + 3] = 1;
      }
    this.#trim(u);
  }
  /** Half open, the cloth is still partly in the mouth of the roll: the collar leaves it first, the hem last */
  #unroll(v: Float32Array, skin: Float32Array, chest: number, open: number) {
    if (open >= 1) return;
    for (let x = 0; x < RW; x++) {
      const m = transform(skin, chest, this.bundle.mouth(x / (RW - 1)));
      for (let y = 0; y < RH; y++) {
        const e = sstep(0, 1, open * 1.7 - (0.7 * y) / (RH - 1)),
          o = (y * RW + x) * 3;
        for (let c = 0; c < 3; c++) v[o + c] = lerp(m[c], v[o + c], e);
      }
    }
  }
  /** The cord sewn into the edge and the rope that ties the cape: tubes along points of the cloth, so they go wherever it goes */
  #trim(u: Uint32Array) {
    const { a, b, chest, vertices: f, previous, open } = this;
    let o = RW * RH;
    // one ring of a tube: centre now and in the last frame, the direction out of the cloth, the direction of the tube
    const ring = (c: Nums, was: Nums, out: Nums, along: Nums, sides: number, width: number, length: number, colour: number) => {
      const r = width * open;
      const n = norm3(out),
        s = norm3([along[1] * n[2] - along[2] * n[1], along[2] * n[0] - along[0] * n[2], along[0] * n[1] - along[1] * n[0]]);
      for (let k = 0; k < sides; k++, o++) {
        const t = (k / sides) * 2 * Math.PI,
          x = Math.cos(t),
          y = Math.sin(t);
        for (let i = 0; i < 3; i++) {
          const d = n[i] * x + s[i] * y;
          f[o * 10 + i] = c[i] + d * r;
          f[o * 10 + 3 + i] = d;
          previous[o * 4 + i] = was[i] + d * r;
        }
        previous[o * 4 + 3] = 1;
        f[o * 10 + 6] = k / sides;
        f[o * 10 + 7] = length;
        u[o * 10 + 8] = colour;
        u[o * 10 + 9] = CLOTH | TRIM;
      }
    };
    const point = (v: Float32Array, i: number): Nums => [v[i * 3], v[i * 3 + 1], v[i * 3 + 2]],
      normal = (i: number): Nums => [f[i * 10 + 3], f[i * 10 + 4], f[i * 10 + 5]],
      less = (p: Nums, q: Nums): Nums => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
    // down each front edge
    for (let j = 0; j < EDGE; j++) {
      const side = j < RH ? 0 : 1,
        edge = (y: number) => Math.min(Math.max(y, 0), RH - 1) * RW + side * (RW - 1),
        y = j - side * RH,
        i = edge(y);
      ring(point(a, i), point(b, i), normal(i), less(point(a, edge(y + 1)), point(a, edge(y - 1))), CORD, CORD_R, j * 0.05, EDGING);
    }
    // the rope: over the shoulders just outside the cloth, then from one front edge to the other in a shallow curve below the scarf
    const count = OVER + FRONT,
      row = TIE * RW,
      path = (v: Float32Array, m: number) => {
        const line: Nums[] = [],
          low = transform(chest, m, [0, 1.3, 0.185]);
        for (let j = 0; j < OVER; j++) {
          const i = row + j,
            p = point(v, i),
            n = normal(i);
          line.push([p[0] - n[0] * 0.011, p[1] - n[1] * 0.011, p[2] - n[2] * 0.011]); // the normals point in, at the wearer
        }
        const from = line[OVER - 1],
          to = line[0];
        for (let j = 1; j <= FRONT; j++) {
          const t = j / (FRONT + 1),
            x = (1 - t) * (1 - t),
            y = 2 * t * (1 - t),
            z = t * t;
          line.push([from[0] * x + low[0] * y + to[0] * z, from[1] * x + low[1] * y + to[1] * z, from[2] * x + low[2] * y + to[2] * z]);
        }
        return line;
      },
      now = path(a, 0),
      was = path(b, 16),
      front: Nums = [chest[8], chest[9], chest[10]];
    for (let k = 0; k < 2; k++)
      for (let j = 0; j < count; j++) {
        const along = norm3(less(now[(j + 1) % count], now[(j + count - 1) % count])),
          n = j < OVER ? normal(row + j) : front,
          s = [along[1] * n[2] - along[2] * n[1], along[2] * n[0] - along[0] * n[2], along[0] * n[1] - along[1] * n[0]],
          // whole turns, so that the ends of the loop meet
          turn = (j / count) * 2 * Math.PI * 16 + k * Math.PI,
          x = Math.cos(turn) * STRAND_R * 0.8,
          y = Math.sin(turn) * STRAND_R * 0.8,
          off = [n[0] * x + s[0] * y, n[1] * x + s[1] * y, n[2] * x + s[2] * y];
        ring(
          [now[j][0] + off[0], now[j][1] + off[1], now[j][2] + off[2]],
          [was[j][0] + off[0], was[j][1] + off[1], was[j][2] + off[2]],
          n,
          along,
          STRAND,
          STRAND_R,
          j * 0.1,
          ROPE,
        );
      }
    // the knot, and its two ends hanging down the chest, each with a tuft
    const mid = OVER + (FRONT - 1) / 2,
      side: Nums = [chest[0], chest[1], chest[2]],
      up: Nums = [chest[4], chest[5], chest[6]];
    for (const k of [-1, 1])
      for (let j = 0; j < END; j++) {
        const t = j / (END - 1),
          fall = 0.11 * t + (k > 0 ? 0.02 * t : 0),
          lean = k * (0.008 + 0.022 * t),
          r = j === 0 ? 0.002 : t < 0.3 ? 0.0125 : t < 0.68 ? 0.0062 : t < 0.99 ? 0.0085 + 0.006 * (t - 0.68) : 0.003,
          off = [0, 1, 2].map(i => side[i] * lean - up[i] * (fall - 0.012) + front[i] * (0.006 + 0.012 * t));
        ring(
          [now[mid][0] + off[0], now[mid][1] + off[1], now[mid][2] + off[2]],
          [was[mid][0] + off[0], was[mid][1] + off[1], was[mid][2] + off[2]],
          front,
          [-up[0], -up[1], -up[2]],
          STRAND,
          r,
          j * 0.1,
          ROPE,
        );
      }
  }
}
