// The wanderer's body: shapes described as signed distance fields, turned into meshes with surface nets, then skinned to the skeleton.
// Shapes only: colours, patterns, stitching and wrinkles are painted per pixel by hero_fs, which tells the parts apart by `part`
import { UP, add, cross, mad, mul, norm, qrot, quat, sat, sstep, sub, vnoise, lerp, type Nums, type Vec2, type Vec3 } from '../math.js';
import { MAT, METAL, Mesh, TRIPLANAR, rgba, type MeshData } from '../world/mesh.js';

/** Bones */
export const B = { pelvis: 0, spine: 1, chest: 2, head: 3, thighL: 4, shinL: 5, footL: 6, thighR: 7, shinR: 8, footR: 9, uarmL: 10, foreL: 11, handL: 12, uarmR: 13, foreR: 14, handR: 15, sword: 16 } as const;
/** The katana in the rest pose, sheathed at the left hip: where the right hand grips it, which way the blade points (to the tip) and its edge.
 *  The hilt and blade follow their own bone, which copies the pelvis while sheathed */
const KATANA = (() => { const off: Vec3 = [0.185, 1.045, 0.10], d = norm([0.17, -0.60, -0.78]), x = norm(cross(d, UP)), y = cross(x, d); return { off, d, y, guard: mad(off, d, -0.004) }; })();
export const SWORD = { grip: mad(KATANA.guard, KATANA.d, -0.075), dir: KATANA.d, edge: mul(KATANA.y, -1), tip: add(mad(KATANA.off, KATANA.d, 0.72 * 15 / 16), mul(KATANA.y, 0.06 * (15 / 16) ** 2 * 0.72 * 1.3)) };
/** Where each bone starts in the rest pose */
export const REST: Vec3[] = [[0, 0.98, 0], [0, 1.1, 0], [0, 1.28, 0], [0, 1.5, 0.005], [0.095, 0.94, 0], [0.105, 0.5, 0.012], [0.11, 0.085, 0], [-0.095, 0.94, 0], [-0.105, 0.5, 0.012], [-0.11, 0.085, 0],
  [0.185, 1.425, 0], [0.265, 1.165, -0.01], [0.325, 0.93, 0.03], [-0.185, 1.425, 0], [-0.265, 1.165, -0.01], [-0.325, 0.93, 0.03]];
/** Where each bone ends: skin weights fall off with the distance to the segment between the two */
const END: Vec3[] = [[0, 1.10, 0], [0, 1.28, 0], [0, 1.48, 0], [0, 1.74, 0.01], REST[5], REST[6], [0.11, 0.03, 0.15], REST[8], REST[9], [-0.11, 0.03, 0.15], REST[11], REST[12], [0.35, 0.83, 0.05], REST[14], REST[15], [-0.35, 0.83, 0.05]];

// ---------------------------------------------------------------- distance fields
const smin = (a: number, b: number, k: number) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
/** Capsule with a radius changing from ra to rb */
function cone(p: Nums, a: Nums, b: Nums, ra: number, rb: number) {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], px = p[0] - a[0], py = p[1] - a[1], pz = p[2] - a[2];
  const t = sat((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz));
  return Math.hypot(px - bx * t, py - by * t, pz - bz * t) - lerp(ra, rb, t);
}
/** Ellipsoid (approximate distance) */
function ell(p: Nums, c: Nums, r: Nums) {
  const qx = (p[0] - c[0]) / r[0], qy = (p[1] - c[1]) / r[1], qz = (p[2] - c[2]) / r[2], k = Math.hypot(qx, qy, qz);
  return k < 1e-5 ? -Math.min(r[0], r[1], r[2]) : (k - 1) * k / Math.hypot(qx / r[0], qy / r[1], qz / r[2]);
}
/** Big folds that change the silhouette */
const fold = (p: Nums, k: number) => (vnoise(p[0] * 9, p[1] * 3.5, p[2] * 9) * 0.009 + Math.sin(p[1] * 34 + vnoise(p[0] * 7, p[1] * 7, p[2] * 7) * 5 + p[0] * 12) * 0.0028) * k;

// ---------------------------------------------------------------- meshing
/** Vertices of 48 bytes: as MeshData, plus four bone indices and four weights of 8 bits */
class Skinned {
  readonly f: number[] = []; readonly u: number[] = []; readonly i: number[] = [];
  get count() { return this.u.length / 4; }
  build(): MeshData {
    const n = this.count, vertices = new Float32Array(n * 12), u = new Uint32Array(vertices.buffer); let radius = 0;
    for (let k = 0; k < n; k++) {
      for (let j = 0; j < 8; j++) vertices[k * 12 + j] = this.f[k * 8 + j];
      for (let j = 0; j < 4; j++) u[k * 12 + 8 + j] = this.u[k * 4 + j];
      radius = Math.max(radius, Math.hypot(vertices[k * 12], vertices[k * 12 + 1], vertices[k * 12 + 2]));
    }
    return { vertices, indices: new Uint32Array(this.i), radius };
  }
  /** A rigid mesh that follows one bone */
  rigid(m: Mesh, bone: number) {
    const b = this.count; this.f.push(...m.f);
    for (let k = 0; k < m.count; k++) this.u.push(m.u[k * 2], m.u[k * 2 + 1], bone, 255);
    for (const x of m.i) this.i.push(x + b);
  }
  /** Meshes the surface sdf = 0 inside the box lo..hi with cells of size h, skinned to the given bones */
  net(lo: Vec3, hi: Vec3, h: number, bones: number[], mat: number, part: number, sdf: (p: Vec3) => number, uv: (p: Vec3) => Vec2 = () => [0, 0]) {
    const nx = Math.floor(Math.fround((hi[0] - lo[0]) / h)) + 2, ny = Math.floor(Math.fround((hi[1] - lo[1]) / h)) + 2, nz = Math.floor(Math.fround((hi[2] - lo[2]) / h)) + 2;
    const I = (x: number, y: number, z: number) => (z * ny + y) * nx + x, d = new Float32Array(nx * ny * nz), idx = new Int32Array(nx * ny * nz).fill(-1);
    // the field is evaluated in blocks of 4 x 4 x 4 points: where the surface is far from a block's centre, every point in it is on the same side
    const K = 4, reach = 2 * Math.sqrt(3) * (K - 1) / 2 * h;
    for (let bz = 0; bz < nz; bz += K) for (let by = 0; by < ny; by += K) for (let bx = 0; bx < nx; bx += K) {
      const ex = Math.min(bx + K, nx), ey = Math.min(by + K, ny), ez = Math.min(bz + K, nz), mid = sdf([lo[0] + (bx + (K - 1) / 2) * h, lo[1] + (by + (K - 1) / 2) * h, lo[2] + (bz + (K - 1) / 2) * h]);
      const far = Math.abs(mid) > reach;
      for (let z = bz; z < ez; z++) for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) d[I(x, y, z)] = far ? mid : sdf([lo[0] + x * h, lo[1] + y * h, lo[2] + z * h]);
    }
    // corners of a cell, as offsets: x is bit 0, y bit 1, z bit 2
    const Y = nx, Z = nx * ny, corner = [0, 1, Y, Y + 1, Z, Z + 1, Z + Y, Z + Y + 1], inside = new Uint8Array(d.length);
    for (let i = 0; i < d.length; i++) inside[i] = d[i] < 0 ? 1 : 0;
    const c = new Float32Array(8), white = rgba([1, 1, 1]), material = (mat | part << 16) >>> 0, e = 0.004;
    // one vertex per cell the surface passes through: the average of where it crosses the cell's edges
    for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0, i = z * Z + y * Y; x < nx - 1; x++, i++) {
      let m = 0;
      for (let k = 0; k < 8; k++) m |= inside[i + corner[k]] << k;
      if (m === 0 || m === 255) continue;
      for (let k = 0; k < 8; k++) c[k] = d[i + corner[k]];
      let sx = 0, sy = 0, sz = 0, n = 0;
      for (let a = 0; a < 8; a++) for (let ax = 0; ax < 3; ax++) {
        const b = a | (1 << ax); if (b === a || (m >> a & 1) === (m >> b & 1)) continue;
        const t = c[a] / (c[a] - c[b]); sx += (a & 1) + (ax === 0 ? t : 0); sy += (a >> 1 & 1) + (ax === 1 ? t : 0); sz += (a >> 2) + (ax === 2 ? t : 0); n++;
      }
      const p: Vec3 = [lo[0] + (x + sx / n) * h, lo[1] + (y + sy / n) * h, lo[2] + (z + sz / n) * h];
      const g = norm([sdf([p[0] + e, p[1], p[2]]) - sdf([p[0] - e, p[1], p[2]]), sdf([p[0], p[1] + e, p[2]]) - sdf([p[0], p[1] - e, p[2]]), sdf([p[0], p[1], p[2] + e]) - sdf([p[0], p[1], p[2] - e])]);
      // weights fall off with the fifth power of the distance to each bone; the four strongest are kept
      const w = bones.map(b => {
        const a = REST[b], q = END[b], ab = sub(q, a), ap = sub(p, a), t = sat((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2]));
        return [b, 1 / Math.pow(Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t) + 0.02, 5)];
      }).sort((a, b) => b[1] - a[1]).slice(0, 4), ws = w.reduce((s, x) => s + x[1], 0);
      let bi = 0, wi = 0; w.forEach(([b, x], k) => { bi |= b << (8 * k); wi |= Math.floor(x / ws * 255 + 0.5) << (8 * k); });
      idx[i] = this.count; const t = uv(p);
      this.f.push(p[0], p[1], p[2], g[0], g[1], g[2], t[0], t[1]); this.u.push(white, material, bi >>> 0, wi >>> 0);
    }
    // one quad per cell edge the surface crosses
    const quad = (i0: number, i1: number, i2: number, i3: number, flip: boolean) => {
      const a = idx[i0], b = idx[i1], c = idx[i2], e = idx[i3]; if (a < 0 || b < 0 || c < 0 || e < 0) return;
      if (flip) this.i.push(a, c, b, a, e, c); else this.i.push(a, b, c, a, c, e);
    };
    for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1, i = z * Z + y * Y + 1; x < nx - 1; x++, i++) {
      const a = inside[i], out = !a;
      if (a !== inside[i + 1]) quad(i - Y - Z, i - Z, i, i - Y, out);
      if (a !== inside[i + Y]) quad(i - 1 - Z, i - 1, i, i - Z, out);
      if (a !== inside[i + Z]) quad(i - 1 - Y, i - Y, i, i - 1, out);
    }
  }
}

/** Builds the whole body: about 110 000 vertices */
export function buildBody(): MeshData {
  const m = new Skinned(), CL = MAT.CLOTH | TRIPLANAR, X: Vec3 = [1, 0, 0];
  // 1 jacket
  m.net([-0.30, 0.94, -0.22], [0.30, 1.56, 0.24], 0.0065, [B.pelvis, B.spine, B.chest, B.uarmL, B.uarmR], CL, 1, p => {
    let d = ell(p, [0, 1.30, -0.008], [0.188, 0.20, 0.120]); d = smin(d, ell(p, [0, 1.08, 0], [0.150, 0.20, 0.112]), 0.11);
    d = smin(d, cone(p, [-0.172, 1.408, -0.014], [0.172, 1.408, -0.014], 0.064, 0.064), 0.08); d = smin(d, cone(p, [0, 1.42, -0.015], [0, 1.505, -0.012], 0.078, 0.062), 0.05);
    // raised lapels, soft overhang above the sash
    if (p[2] > 0.02) { const e = p[1] > 1.285 ? Math.abs(Math.abs(p[0]) - (p[1] - 1.285) * 0.46) : Math.abs(p[0] + (p[1] - 1.285) * 0.46); d -= 0.0055 * (1 - sstep(0.014, 0.024, e)); }
    d -= 0.013 * Math.exp(-Math.pow((p[1] - 1.125) * 17, 2)); return Math.max(d + fold(p, 1), 0.965 - p[1]);
  });
  // 3 sash with a knot at the side
  m.net([-0.23, 0.96, -0.20], [0.23, 1.14, 0.24], 0.0085, [B.pelvis, B.spine], CL, 3, p => {
    const r = (Math.hypot(p[0] / 0.180, p[2] / 0.142) - 1) * 0.15, a = Math.max(Math.abs(r) - 0.013, Math.abs(p[1] - 1.045) - 0.052) - 0.004;
    const k = Math.min(ell(p, [-0.085, 1.045, 0.140], [0.034, 0.026, 0.022]), cone(p, [-0.085, 1.04, 0.145], [-0.125, 0.975, 0.150], 0.013, 0.022), cone(p, [-0.080, 1.04, 0.147], [-0.072, 0.968, 0.162], 0.013, 0.021));
    return smin(a, k, 0.012);
  });
  // 8 scarf: a loose double wrap that hides the collar of the cape
  m.net([-0.17, 1.42, -0.17], [0.17, 1.60, 0.19], 0.0075, [B.chest, B.head], CL, 8, p => {
    const ring = (y: number, tilt: number, R: number, r: number, z: number) => {
      const qx = p[0], qy = p[1] - (y + tilt * p[2]), qz = p[2] - z, l = Math.hypot(qx, qz * 0.93), an = Math.atan2(qx, qz);
      return Math.hypot(l - R, qy * 0.86) - r * (1 + 0.16 * Math.sin(an * 3 + y * 40) + 0.08 * Math.sin(an * 7));
    };
    return smin(ring(1.492, -0.30, 0.094, 0.034, 0.000), ring(1.528, -0.16, 0.083, 0.027, -0.002), 0.012) * 0.85;
  });
  for (const s of [1, -1]) {
    const L = s > 0, u = L ? B.uarmL : B.uarmR, f = L ? B.foreL : B.foreR, h = L ? B.handL : B.handR, a = REST[u], b = REST[f], c = REST[h];
    const dir = norm(sub(c, b)), drop = norm([s * 0.15, -1, -0.15]), end = mad(c, dir, -0.045);
    const lo = [0, 1, 2].map(i => Math.min(a[i], b[i], c[i]) - 0.17) as Vec3, hi = [0, 1, 2].map(i => Math.max(a[i], b[i], c[i]) + 0.15) as Vec3;
    const b2 = mad(b, drop, 0.05), e2 = mad(end, drop, 0.070), h0 = mad(b, dir, 0.06), h1 = add(mad(end, dir, 0.1), mul(drop, 0.035));
    // 2 wide sleeves
    m.net(lo, hi, 0.0085, [B.chest, u, f], CL, 2, p => {
      let d = cone(p, a, b, 0.074, 0.070); d = smin(d, cone(p, b, end, 0.068, 0.078), 0.05); d = smin(d, cone(p, b2, e2, 0.036, 0.062), 0.06);
      d = Math.max(d, (p[0] - end[0]) * dir[0] + (p[1] - end[1]) * dir[1] + (p[2] - end[2]) * dir[2] - 0.002); d = Math.max(d, -cone(p, h0, h1, 0.02, 0.078));
      return d + fold(p, 1.2);
    }, p => [Math.max(0, -((p[0] - end[0]) * dir[0] + (p[1] - end[1]) * dir[1] + (p[2] - end[2]) * dir[2])), 0]);
    // 5 hands: relaxed, slightly curled fingers
    const pl = mad(c, dir, 0.048), wrist = mad(c, dir, -0.12), fingers = [0.94, 1.06, 1.0, 0.80].map((len, k) => {
      const k1 = add(mad(pl, dir, 0.030 - 0.004 * Math.abs(k - 1.2)), [0, 0, (1.5 - k) * 0.0178]);
      const k2 = add(k1, mul(add(mul(dir, 0.034), [-s * 0.006, 0, 0]), len)), k3 = add(k2, mul(add(mul(dir, 0.020), [-s * 0.013, 0, 0]), len)), k4 = add(k3, mul(add(mul(dir, 0.009), [-s * 0.017, 0, 0]), len));
      return [k1, k2, k3, k4];
    });
    const t0 = add(pl, [0, 0.018, 0.024]), t1 = add(mad(t0, dir, 0.030), [-s * 0.010, 0, 0.018]), t2 = add(mad(t1, dir, 0.026), [-s * 0.010, 0, 0.002]);
    m.net(sub(c, [0.12, 0.18, 0.11]), add(c, [0.12, 0.13, 0.15]), 0.0052, [f, h], MAT.CLOTH, 5, p => {
      let d = cone(p, wrist, c, 0.034, 0.0245); d = smin(d, ell(p, pl, [0.0185, 0.046, 0.036]), 0.022);
      for (const [k1, k2, k3, k4] of fingers) d = smin(d, Math.min(cone(p, k1, k2, 0.0100, 0.0088), cone(p, k2, k3, 0.0090, 0.0080), cone(p, k3, k4, 0.0080, 0.0068)), 0.005);
      return smin(d, Math.min(cone(p, t0, t1, 0.0130, 0.0102), cone(p, t1, t2, 0.0102, 0.0080)), 0.010);
    }, p => [(p[0] - c[0]) * dir[0] + (p[1] - c[1]) * dir[1] + (p[2] - c[2]) * dir[2], 0]);
  }
  // 4 hakama: two wide pleated legs that melt into one skirt below the sash
  m.net([-0.32, 0.13, -0.26], [0.32, 1.05, 0.27], 0.0080, [B.pelvis, B.thighL, B.shinL, B.thighR, B.shinR], CL, 4, p => {
    const y = p[1], tt = sat((1.0 - y) / 0.85);
    const leg = (s: number, inset: number) => {
      const qx = p[0] - s * lerp(0.087, 0.120, tt), qy = p[2] - 0.004, an = Math.atan2(qy, qx * s), r = lerp(0.100, 0.150, Math.pow(tt, 0.95)) * (1 + 0.09 * Math.abs(Math.sin(an)));
      // knife pleats: steep on one side, flat on the other
      const ph = an * 1.75 + 0.3 + 0.10 * vnoise(an, y * 3, s), saw = ph - Math.floor(ph), pleat = (saw < 0.82 ? saw / 0.82 : (1 - saw) / 0.18) * lerp(0.003, 0.024, tt) + vnoise(an * 2, y * 5, s) * 0.008;
      return (Math.hypot(qx, qy) - r + pleat + inset) * 0.75;
    };
    const k = 0.004 + 0.15 * sstep(0.60, 0.92, y), hem = 0.155 + 0.008 * Math.sin(Math.atan2(p[2], Math.abs(p[0]) - 0.12) * 3), l = leg(1, 0), r = leg(-1, 0);
    // hollow inside, below the knees: the legs again, 2.5 cm thinner
    const d = Math.max(smin(l, r, k), hem - y, y - 1.02), inner = Math.max(Math.min(l, r) + 0.025 * 0.75, y - 0.42);
    return Math.max(d, -inner);
  });
  // 6 feet
  for (const s of [1, -1]) {
    const f = s > 0 ? B.footL : B.footR, sh = s > 0 ? B.shinL : B.shinR, a = REST[f], o = (x: number, y: number, z: number): Vec3 => [a[0] + x, a[1] + y, a[2] + z];
    const c0 = o(-s * 0.004, 0.44, -0.004), c1 = o(0, -0.01, -0.012), c2 = o(0, -0.040, -0.038), c3 = o(0, -0.047, 0.115), e0 = o(-s * 0.018, -0.046, 0.128), e1 = o(s * 0.016, -0.048, 0.116);
    m.net(o(-0.085, -0.10, -0.10), o(0.095, 0.50, 0.23), 0.0068, [sh, f], CL, 6, p => {
      let d = cone(p, c0, c1, 0.068, 0.036); d = smin(d, cone(p, c2, c3, 0.034, 0.029), 0.035); d = smin(d, ell(p, e0, [0.021, 0.022, 0.044]), 0.012); d = smin(d, ell(p, e1, [0.033, 0.021, 0.046]), 0.010);
      // the sole: a rounded box
      const qx = p[0] - a[0], qy = p[1] - 0.012, qz = p[2] - 0.05, bx = Math.abs(qx) - 0.036 - 0.006 * sstep(-0.05, 0.08, qz), by = Math.abs(qy) - 0.009, bz = Math.abs(qz) - 0.118;
      return Math.min(d, Math.hypot(Math.max(bx, 0), Math.max(by, 0), Math.max(bz, 0)) + Math.min(Math.max(bx, by, bz), 0) - 0.010);
    });
  }
  // 7 head
  m.net([-0.13, 1.40, -0.18], [0.13, 1.82, 0.16], 0.0056, [B.chest, B.head], MAT.CLOTH, 7, p => {
    const q: Vec3 = [Math.abs(p[0]), p[1], p[2]];
    let d = ell(p, [0, 1.668, -0.014], [0.076, 0.098, 0.097]); d = smin(d, ell(p, [0, 1.600, 0.022], [0.057, 0.070, 0.064]), 0.045);
    d = smin(d, cone(q, [0.052, 1.585, -0.005], [0.018, 1.540, 0.066], 0.020, 0.017), 0.030);                      // jaw and chin
    d = smin(d, ell(q, [0.043, 1.618, 0.058], [0.022, 0.016, 0.018]), 0.022);                                       // cheekbones
    d = smin(d, cone(p, [0, 1.42, -0.018], [0, 1.57, -0.014], 0.056, 0.050), 0.03);
    d = smin(d, cone(q, [0.006, 1.6635, 0.079], [0.044, 1.6600, 0.062], 0.011, 0.009), 0.014);                      // brow
    d = Math.max(d, -ell(q, [0.032, 1.641, 0.099], [0.021, 0.013, 0.018])); d = smin(d, ell(q, [0.032, 1.640, 0.068], [0.0165, 0.0125, 0.0155]), 0.004);   // socket and eyeball
    d = smin(d, cone(p, [0, 1.652, 0.084], [0, 1.612, 0.103], 0.0075, 0.0105), 0.013); d = smin(d, ell(q, [0.011, 1.607, 0.094], [0.0085, 0.0070, 0.0090]), 0.007);   // nose
    d = smin(d, cone(q, [0, 1.5755, 0.0855], [0.017, 1.5725, 0.0785], 0.0062, 0.0045), 0.006); d = smin(d, cone(q, [0, 1.5655, 0.0845], [0.014, 1.5675, 0.0785], 0.0068, 0.0048), 0.005);   // lips
    d = smin(d, ell(q, [0.079, 1.632, -0.010], [0.009, 0.029, 0.017]), 0.007);                                     // ears
    return smin(d, cone(p, [0, 1.70, -0.10], [0, 1.705, -0.137], 0.022, 0.030), 0.015);
  });
  // straw hat (kasa)
  const hat = new Mesh(), hq = quat(0.10, X), hc: Vec3 = [0, 1.655, -0.008], pr: Vec2[] = [];
  for (let k = 0; k <= 14; k++) { const t = k / 14; pr.push([0.315 * (1 - t) + 0.002, 0.178 * Math.pow(t, 0.86) + 0.010 * Math.sin(t * Math.PI)]); }
  hat.lathe(hc, pr, 56, { color: [1.0, 0.93, 0.80], mat: MAT.STRAW, q: hq, uv: [1, 1.15] });
  hat.lathe(hc, [...pr].reverse().map((v): Vec2 => [v[0], v[1] - 0.007]), 56, { color: [0.55, 0.48, 0.40], mat: MAT.STRAW, q: hq, uv: [1, 1.15] });
  const rim: Vec3[] = []; for (let k = 0; k <= 56; k++) { const a = k / 56 * 2 * Math.PI; rim.push(add(hc, qrot(hq, [Math.cos(a) * 0.316, 0, Math.sin(a) * 0.316]))); }
  hat.tube(rim, new Array(57).fill(0.0065), 6, { color: [0.7, 0.6, 0.45], mat: MAT.STRAW });
  hat.tube([add(hc, [0, 0.17, -0.017]), add(hc, [0, 0.19, -0.019])], [0.012, 0.005], 8, { color: [0.5, 0.1, 0.05], mat: MAT.CLOTH });
  for (const s of [-1, 1]) hat.tube([[s * 0.105, 1.70, 0.0], [s * 0.084, 1.60, 0.025], [s * 0.05, 1.535, 0.055], [0, 1.512, 0.068]], [0.004, 0.004, 0.004, 0.004], 5, { color: [0.45, 0.04, 0.03], mat: MAT.CLOTH });
  m.rigid(hat, B.head);
  // katana and wakizashi worn at the left hip, edge up
  for (const [length, off, roll] of [[0.72, [0.185, 1.045, 0.10], 0], [0.44, [0.170, 1.075, 0.125], 0.10]] as const) {
    const k = new Mesh(), d = norm([0.17 + roll, -0.60, -0.78]), x = norm(cross(d, UP)), y = cross(x, d), pts: Vec3[] = [], rr: number[] = [], brass: Vec3 = [0.34, 0.25, 0.11];
    for (let j = 0; j <= 16; j++) { const t = j / 16; pts.push(add(mad(off, d, t * length), mul(y, 0.06 * t * t * length * 1.3))); rr.push(0.0165 * (t > 0.97 ? 0.7 : 1)); }
    k.tube(pts, rr, 12, { color: [0.035, 0.030, 0.034], mat: MAT.WOOD }); k.tube([mad(pts[0], d, 0.12), mad(pts[0], d, 0.17)], [0.0195, 0.0195], 12, { color: [0.45, 0.32, 0.10], mat: MAT.CLOTH });
    if (roll === 0) m.rigid(k, B.pelvis);
    // the katana's hilt and blade can be drawn: they get the sword bone. The blade follows the scabbard's curve inside it, edge on the outside
    const katana = roll === 0, h = katana ? new Mesh() : k, g = mad(off, d, -0.004);
    if (katana) {
      const at = (t: number, w: number, th: number): Vec3 => add(pts[Math.round(t * 16)], add(mul(y, w), mul(x, th)));
      const steel = { color: [0.62, 0.64, 0.68], mat: MAT.WOOD | METAL };
      // it stops 4.5 cm short of the scabbard's open end, so no steel shows there while sheathed
      const w = (t: number) => 0.0135 * (t > 0.85 ? 1 - (t - 0.85) / 0.0875 * 0.9 : 1);
      for (let j = 0; j < 15; j++) {
        const t0 = j / 16, t1 = (j + 1) / 16, w0 = w(t0), w1 = w(t1);
        // spine (+y side, 3 mm thick) and edge (-y side, a sharp line): four long faces
        const s0 = at(t0, w0, 0), s1 = at(t1, w1, 0), e0 = at(t0, -w0, 0), e1 = at(t1, -w1, 0), a0 = at(t0, w0 * 0.3, 0.003), a1 = at(t1, w1 * 0.3, 0.003), b0 = at(t0, w0 * 0.3, -0.003), b1 = at(t1, w1 * 0.3, -0.003);
        for (const [p0, p1, q0, q1] of [[s0, s1, a0, a1], [a0, a1, e0, e1], [e0, e1, b0, b1], [b0, b1, s0, s1]]) h.face([p0, q0, q1, p1], steel.color, steel.mat);
      }
    } k.tube([mad(g, d, -0.004), mad(g, d, -0.0039), mad(g, d, 0.0039), mad(g, d, 0.004)], [0.001, 0.040, 0.040, 0.001], 24, { color: brass, mat: MAT.WOOD | METAL });
    const hl = length * 0.36, hp: Vec3[] = [], hr: number[] = [];
    for (let j = 0; j <= 28; j++) { const t = j / 28; hp.push(add(mad(g, d, -(0.005 + t * hl)), mul(y, -0.02 * t * t))); hr.push(0.0155 + 0.0022 * Math.abs(Math.sin(t * 34))); }
    h.tube(hp, hr, 10, { color: [0.10, 0.085, 0.10], mat: MAT.CLOTH }); h.tube([hp[28], mad(hp[28], d, -0.014)], [0.0185, 0.012], 10, { color: brass, mat: MAT.WOOD | METAL });
    if (katana) m.rigid(h, B.sword); else m.rigid(k, B.pelvis);
  }
  return m.build();
}

/** Builds the body in a worker (js/body-worker.js, next to this bundle), or here if workers are not available */
export function buildBodyInBackground() {
  return new Promise<MeshData>(done => {
    const here = () => done(buildBody());
    try {
      const w = new Worker(new URL('./body-worker.js', import.meta.url), { type: 'module' });
      w.onmessage = e => { done(e.data as MeshData); w.terminate(); };
      w.onerror = e => { e.preventDefault(); w.terminate(); here(); };
    } catch { here(); }
  });
}
