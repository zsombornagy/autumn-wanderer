// Verlet cloth: 27 x 26 points, refined to 79 x 76 vertices for drawing
import { lerp, sat, sstep, transform, vnoise } from './math.js';

const W = 27, H = 26, SUB = 3, RW = (W - 1) * SUB + 1, RH = (H - 1) * SUB + 1, N = W * H, CLOTH = 8;

export class Cape {
  /** rate: simulation steps per second */
  constructor(rate = 240) {
    this.rate = rate;
    const rest = this.rest = new Float32Array(N * 3), cons = [];
    for (let j = 0, k = 0; j < H; j++) for (let i = 0; i < W; i++, k += 3) {
      const u = i / (W - 1), v = j / (H - 1), a = (u - 0.5) * 4.7, s = v * 1.12 * (1 - 0.16 * Math.abs(u - 0.5) ** 3 * 8), o = Math.min(s, 0.19), dn = Math.max(s - 0.19, 0);
      const rx = 0.098 + o * 0.86 + dn * 0.30, rz = 0.088 + o * 0.52 + dn * 0.32, wav = Math.sin(a * 7.5) * 0.07 * sstep(0.12, 0.8, v);
      rest[k] = Math.sin(a) * (rx + wav); rest[k + 1] = 1.512 - o * 0.42 - dn * 0.93; rest[k + 2] = -Math.cos(a) * (rz + wav) - 0.014;
    }
    const join = (a, b, stiff) => cons.push([a * 3, b * 3, Math.hypot(rest[a * 3] - rest[b * 3], rest[a * 3 + 1] - rest[b * 3 + 1], rest[a * 3 + 2] - rest[b * 3 + 2]), stiff]);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const k = j * W + i;
      if (i + 1 < W) join(k, k + 1, 1);
      if (j + 1 < H) join(k, k + W, 1);
      if (i + 1 < W && j + 1 < H) { join(k, k + W + 1, 0.5); join(k + 1, k + W, 0.5); }
      if (i + 2 < W) join(k, k + 2, 0.22);
      if (j + 2 < H) join(k, k + 2 * W, 0.5);
      if (j + 5 < H) join(k, k + 5 * W, 0.22);
    }
    this.conI = new Uint16Array(cons.flatMap(c => [c[0], c[1]])); this.conF = new Float32Array(cons.flatMap(c => [c[2], c[3]]));
    this.p = rest.slice(); this.q = rest.slice(); this.last = rest.slice(); this.ready = false;
    const idx = [];
    for (let j = 0; j < RH - 1; j++) for (let i = 0; i < RW - 1; i++) { const a = j * RW + i; idx.push(a, a + RW, a + RW + 1, a, a + RW + 1, a + 1); }
    this.indices = new Uint32Array(idx); this.vertices = new Float32Array(RW * RH * 10); this.previous = new Float32Array(RW * RH * 4);
    this.mid = new Float32Array(RW * H * 3); this.a = new Float32Array(RW * RH * 3); this.b = new Float32Array(RW * RH * 3);
  }

  /** caps: [ax, ay, az, bx, by, bz, radius] body capsules. chest: matrix at offset co */
  step(dt, skin, co, caps, wind, time, ground) {
    const { p, q, last, rest, conI, conF } = this, xf = k => transform(skin, co, [rest[k], rest[k + 1], rest[k + 2]]), first = xf(0);
    if (!this.ready || Math.hypot(first[0] - p[0], first[1] - p[1], first[2] - p[2]) > 2) {          // start wide, outside the arms
      for (let i = 0; i < N; i++) { const k = 1 + 0.32 * sstep(0, 6, Math.floor(i / W)), o = i * 3; p.set(transform(skin, co, [rest[o] * k, rest[o + 1], rest[o + 2] * k]), o); }
      q.set(p); this.ready = true;
    }
    last.set(p);
    const sub = Math.max(1, Math.min(this.rate / 30, Math.round(dt * this.rate))), h = dt / sub, drag = Math.exp(-1.9 * h), top = 3.3 + Math.max(0, Math.hypot(...wind) - 3.4) * 0.22;
    const target = new Float32Array(W * 5 * 3); for (let i = 0; i < W * 5; i++) target.set(xf(i * 3), i * 3);
    for (let s = 0; s < sub; s++) {
      for (let j = 1; j < H; j++) for (let i = 0; i < W; i++) {
        const k = (j * W + i) * 3, a = k - W * 3, b = j + 1 < H ? k + W * 3 : k, c = i > 0 ? k - 3 : k, d = i + 1 < W ? k + 3 : k;
        const ux = p[d] - p[c], uy = p[d + 1] - p[c + 1], uz = p[d + 2] - p[c + 2], vx = p[b] - p[a], vy = p[b + 1] - p[a + 1], vz = p[b + 2] - p[a + 2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz);
        if (l > 1e-6) { nx /= l; ny /= l; nz /= l; } else { nx = 0; ny = 0; nz = 1; }
        const x = p[k], y = p[k + 1], z = p[k + 2], mx = x - q[k], my = y - q[k + 1], mz = z - q[k + 2];
        const gust = 0.75 + 0.55 * vnoise(x * 0.9 - time * 2.2, y * 1.4, z * 0.9 + time * 1.5) + 0.35 * vnoise(x * 3.5 + time * 4, y * 3.5, z * 3.5);
        let rx = wind[0] * gust - mx / h, ry = wind[1] * gust - my / h, rz = wind[2] * gust - mz / h; const lim = Math.min(1, top / Math.max(Math.hypot(rx, ry, rz), 1e-3)); rx *= lim; ry *= lim * 0.4; rz *= lim;
        const f = (rx * nx + ry * ny + rz * nz) * 1.55, hh = h * h;
        q[k] = x; q[k + 1] = y; q[k + 2] = z;
        p[k] = x + mx * drag + (nx * f + rx * 0.18) * hh; p[k + 1] = y + my * drag + (ny * f + ry * 0.18 - 9.81) * hh; p[k + 2] = z + mz * drag + (nz * f + rz * 0.18) * hh;
      }
      const t = (s + 1) / sub;
      for (let k = 0; k < W * 3; k++) q[k] = p[k] = last[k] + (target[k] - last[k]) * t;
      for (let j = 1; j < 5; j++) for (let k = j * W * 3; k < (j + 1) * W * 3; k++) { const d = (target[k] - p[k]) * (0.5 - 0.1 * j); p[k] += d; q[k] += d * 0.8; }      // keeps the collar on the shoulders
      for (let it = 0; it < 5; it++) { this.#constrain(p, conI, conF); this.#collide(p, q, caps, ground + 0.03); }
    }
  }
  #constrain(p, I, F) {
    for (let c = 0; c < I.length; c += 2) {
      const a = I[c], b = I[c + 1], dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2], l = Math.sqrt(dx * dx + dy * dy + dz * dz), w0 = a < W * 3 ? 0 : 1, w1 = b < W * 3 ? 0 : 1;
      if (l < 1e-6 || w0 + w1 === 0) continue;
      const e = (l - F[c]) / l * F[c + 1] / (w0 + w1);
      if (w0) { p[a] += dx * e; p[a + 1] += dy * e; p[a + 2] += dz * e; }
      if (w1) { p[b] -= dx * e; p[b + 1] -= dy * e; p[b + 2] -= dz * e; }
    }
  }
  #collide(p, q, caps, floor) {
    for (let k = W * 3; k < N * 3; k += 3) {
      for (const c of caps) {
        const ax = c[3] - c[0], ay = c[4] - c[1], az = c[5] - c[2], px = p[k] - c[0], py = p[k + 1] - c[1], pz = p[k + 2] - c[2], t = sat((px * ax + py * ay + pz * az) / (ax * ax + ay * ay + az * az));
        const ox = px - ax * t, oy = py - ay * t, oz = pz - az * t, l2 = ox * ox + oy * oy + oz * oz;
        if (l2 >= c[6] * c[6] || l2 < 1e-10) continue;
        const l = Math.sqrt(l2), m = (c[6] - l) / l;
        p[k] += ox * m; p[k + 1] += oy * m; p[k + 2] += oz * m;
        for (let a = 0; a < 3; a++) q[k + a] += (p[k + a] - q[k + a]) * 0.25;
      }
      if (p[k + 1] < floor) p[k + 1] = floor;
    }
  }

  /** Bicubic (Catmull-Rom) refinement: smooth silhouettes without simulating more points */
  #refine(src, out) {
    const { mid } = this, w = t => [-0.5 * t + t * t - 0.5 * t ** 3, 1 - 2.5 * t * t + 1.5 * t ** 3, 0.5 * t + 2 * t * t - 1.5 * t ** 3, -0.5 * t * t + 0.5 * t ** 3];
    const pass = (from, to, n, m, stepIn, stepOut, lines, lineIn, lineOut) => {
      for (let x = 0; x < m; x++) {
        const i = Math.min(Math.floor(x / SUB), n - 2), k = w((x - i * SUB) / SUB);
        for (let r = 0; r < lines; r++) for (let c = 0; c < 3; c++) {
          const at = q => from[r * lineIn + q * stepIn + c], v = q => q < 0 ? at(0) * 2 - at(1) : q > n - 1 ? at(n - 1) * 2 - at(n - 2) : at(q);
          to[r * lineOut + x * stepOut + c] = v(i - 1) * k[0] + v(i) * k[1] + v(i + 1) * k[2] + v(i + 2) * k[3];
        }
      }
    };
    pass(src, mid, W, RW, 3, 3, H, W * 3, RW * 3); pass(mid, out, H, RH, RW * 3, RW * 3, RW, 3, 3);
  }
  write() {
    const { a, b, vertices: f, previous } = this, u = new Uint32Array(f.buffer); this.#refine(this.p, a); this.#refine(this.last, b);
    for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) {
      const i = y * RW + x, k = i * 3, o = i * 10, l = (y * RW + Math.max(x - 1, 0)) * 3, r = (y * RW + Math.min(x + 1, RW - 1)) * 3, t = (Math.max(y - 1, 0) * RW + x) * 3, d = (Math.min(y + 1, RH - 1) * RW + x) * 3;
      const ux = a[r] - a[l], uy = a[r + 1] - a[l + 1], uz = a[r + 2] - a[l + 2], vx = a[d] - a[t], vy = a[d + 1] - a[t + 1], vz = a[d + 2] - a[t + 2];
      const nx = vy * uz - vz * uy, ny = vz * ux - vx * uz, nz = vx * uy - vy * ux, n = 1 / Math.max(Math.hypot(nx, ny, nz), 1e-9), v = y / (RH - 1), c = (p, q) => Math.round(lerp(p, q, v) * 255);
      f[o] = a[k]; f[o + 1] = a[k + 1]; f[o + 2] = a[k + 2]; f[o + 3] = nx * n; f[o + 4] = ny * n; f[o + 5] = nz * n; f[o + 6] = x / (RW - 1) * 4.2; f[o + 7] = v * 4;
      u[o + 8] = (c(0.29, 0.19) | c(0.021, 0.016) << 8 | c(0.015, 0.014) << 16 | 255 << 24) >>> 0; u[o + 9] = CLOTH;
      previous[i * 4] = b[k]; previous[i * 4 + 1] = b[k + 1]; previous[i * 4 + 2] = b[k + 2]; previous[i * 4 + 3] = 1;
    }
  }
}
