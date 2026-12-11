// Verlet cloth: 27 x 26 points, refined to 79 x 76 vertices for drawing
import { lerp, sstep, transform, vnoise, type Nums } from '../math.js';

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
  /** how close two layers of cloth may come where it folds over itself, m; and the size of the hash table that finds them */
  APART = 0.055,
  TABLE = 4096;

export class Cape {
  /** rest shape, relative to the chest bone */
  readonly rest = new Float32Array(N * 3);
  readonly conI: Uint16Array;
  readonly conF: Float32Array;
  /** positions now, one step ago, and at the start of this frame */
  readonly p: Float32Array;
  readonly q: Float32Array;
  readonly last: Float32Array;
  ready = false;
  readonly indices: Uint32Array;
  /** 40-byte drawing vertices, and the previous positions for motion vectors */
  readonly vertices = new Float32Array(RW * RH * 10);
  readonly previous = new Float32Array(RW * RH * 4);
  private readonly mid = new Float32Array(RW * H * 3);
  private readonly a = new Float32Array(RW * RH * 3);
  private readonly b = new Float32Array(RW * RH * 3);
  private readonly gust = new Float32Array(N);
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
          s = v * 1.12 * (1 - 0.16 * Math.abs(u - 0.5) ** 3 * 8),
          o = Math.min(s, 0.19),
          dn = Math.max(s - 0.19, 0);
        const rx = 0.098 + o * 0.86 + dn * 0.3,
          rz = 0.088 + o * 0.52 + dn * 0.32,
          wav = Math.sin(a * 7.5) * 0.07 * sstep(0.12, 0.8, v);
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
    this.p = rest.slice();
    this.q = rest.slice();
    this.last = rest.slice();
    const idx: number[] = [];
    for (let j = 0; j < RH - 1; j++)
      for (let i = 0; i < RW - 1; i++) {
        const a = j * RW + i;
        idx.push(a, a + RW, a + RW + 1, a, a + RW + 1, a + 1);
      }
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
  /** hold: the front edges held in the hands (world positions), and how firmly. carry: how much of the chest's motion since the last frame
   *  (its matrix then is in the second half of skin) the whole cloth simply follows, as in a roll, where it could never keep up on its own */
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
    carry = 0,
  ) {
    const { p, q, last, rest, conI, conF } = this,
      xf = (k: number) => transform(skin, co, [rest[k], rest[k + 1], rest[k + 2]]),
      first = xf(0);
    if (!this.ready || Math.hypot(first[0] - p[0], first[1] - p[1], first[2] - p[2]) > 2) {
      // start wide, outside the arms
      for (let i = 0; i < N; i++) {
        const k = 1 + 0.32 * sstep(0, 6, Math.floor(i / W)),
          o = i * 3;
        p.set(transform(skin, co, [rest[o] * k, rest[o + 1], rest[o + 2] * k]), o);
      }
      q.set(p);
      this.ready = true;
    }
    if (carry > 0) {
      const m = skin,
        a = co + skin.length / 2,
        b = co;
      for (const v of [p, q])
        for (let k = 0; k < N * 3; k += 3) {
          const x = v[k] - m[a + 12],
            y = v[k + 1] - m[a + 13],
            z = v[k + 2] - m[a + 14];
          const lx = m[a] * x + m[a + 1] * y + m[a + 2] * z,
            ly = m[a + 4] * x + m[a + 5] * y + m[a + 6] * z,
            lz = m[a + 8] * x + m[a + 9] * y + m[a + 10] * z;
          for (let c = 0; c < 3; c++)
            v[k + c] += (m[b + c] * lx + m[b + 4 + c] * ly + m[b + 8 + c] * lz + m[b + 12 + c] - v[k + c]) * carry;
        }
    }
    last.set(p);
    const C = this.#pack(caps);
    const sub = Math.max(1, Math.min(this.rate / 30, Math.round(dt * this.rate))),
      h = dt / sub,
      drag = Math.exp(-1.9 * h),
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
          const gu = gust[j * W + i];
          let rx = wind[0] * gu - mx / h,
            ry = wind[1] * gu - my / h,
            rz = wind[2] * gu - mz / h;
          const lim = Math.min(1, top / Math.max(Math.sqrt(rx * rx + ry * ry + rz * rz), 1e-3));
          rx *= lim;
          ry *= lim * 0.4;
          rz *= lim;
          const f = (rx * nx + ry * ny + rz * nz) * 1.55,
            hh = h * h;
          q[k] = x;
          q[k + 1] = y;
          q[k + 2] = z;
          p[k] = x + mx * drag + (nx * f + rx * 0.18) * hh;
          p[k + 1] = y + my * drag + (ny * f + ry * 0.18 - gravity) * hh;
          p[k + 2] = z + mz * drag + (nz * f + rz * 0.18) * hh;
        }
      const t = (s + 1) / sub;
      for (let k = 0; k < W * 3; k++) q[k] = p[k] = last[k] + (target[k] - last[k]) * t;
      for (let j = 1; j < 5; j++)
        for (let k = j * W * 3; k < (j + 1) * W * 3; k++) {
          const d = (target[k] - p[k]) * (0.5 - 0.1 * j);
          p[k] += d;
          q[k] += d * 0.8;
        } // keeps the collar on the shoulders
      for (let it = 0; it < 5; it++) {
        this.#constrain(p, conI, conF);
        if (it & 1 && s === sub - 1) this.#apart(p); // twice a frame: layers do not pass through each other in one
        this.#collide(p, q, C, ground + 0.03);
        if (hold) this.#hold(p, q, hold.left, hold.right, hold.k);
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
    for (let c = 0; c < I.length; c += 2) {
      const a = I[c],
        b = I[c + 1],
        dx = p[b] - p[a],
        dy = p[b + 1] - p[a + 1],
        dz = p[b + 2] - p[a + 2],
        l = Math.sqrt(dx * dx + dy * dy + dz * dz),
        w0 = a < W * 3 ? 0 : 1,
        w1 = b < W * 3 ? 0 : 1;
      if (l < 1e-6 || w0 + w1 === 0) continue;
      const e = (((l - F[c]) / l) * F[c + 1]) / (w0 + w1);
      if (w0) {
        p[a] += dx * e;
        p[a + 1] += dy * e;
        p[a + 2] += dz * e;
      }
      if (w1) {
        p[b] -= dx * e;
        p[b + 1] -= dy * e;
        p[b + 2] -= dz * e;
      }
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
  write() {
    const { a, b, vertices: f, previous } = this,
      u = new Uint32Array(f.buffer);
    this.#refine(this.p, a);
    this.#refine(this.last, b);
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
  }
}
