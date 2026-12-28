// The wanderer's body: shapes described as signed distance fields, turned into meshes with surface nets, then skinned to the skeleton.
// Shapes only: colours, patterns, stitching and wrinkles are painted per pixel by hero_fs, which tells the parts apart by `part`
import { add, dot, mad, mul, norm, qrot, quat, sat, sstep, sub, vnoise, lerp, type Nums, type Vec2, type Vec3 } from '../math.js';
import { ID, MAT, Mesh, TRIPLANAR, rgba, type MeshData } from '../world/mesh.js';

/** Bones */
export const B = {
  pelvis: 0,
  spine: 1,
  chest: 2,
  head: 3,
  thighL: 4,
  shinL: 5,
  footL: 6,
  thighR: 7,
  shinR: 8,
  footR: 9,
  uarmL: 10,
  foreL: 11,
  handL: 12,
  uarmR: 13,
  foreR: 14,
  handR: 15,
  fingersR: 16,
  tipsR: 17,
  thumbR: 18,
} as const;
/** Where each bone starts in the rest pose */
export const REST: Vec3[] = [
  [0, 0.98, 0],
  [0, 1.1, 0],
  [0, 1.28, 0],
  [0, 1.5, 0.005],
  [0.095, 0.94, 0],
  [0.105, 0.5, 0.012],
  [0.11, 0.085, 0],
  [-0.095, 0.94, 0],
  [-0.105, 0.5, 0.012],
  [-0.11, 0.085, 0],
  [0.185, 1.425, 0],
  [0.265, 1.165, -0.01],
  [0.325, 0.93, 0.03],
  [-0.185, 1.425, 0],
  [-0.265, 1.165, -0.01],
  [-0.325, 0.93, 0.03],
];
/** Where each bone ends: skin weights fall off with the distance to the segment between the two */
const END: Vec3[] = [
  [0, 1.1, 0],
  [0, 1.28, 0],
  [0, 1.48, 0],
  [0, 1.74, 0.01],
  REST[5],
  REST[6],
  [0.11, 0.03, 0.15],
  REST[8],
  REST[9],
  [-0.11, 0.03, 0.15],
  REST[11],
  REST[12],
  [0.35, 0.83, 0.05],
  REST[14],
  REST[15],
  [-0.35, 0.83, 0.05],
];

/** The shape of a hand at rest, s 1 left, -1 right: where the palm and the joints of the fingers and the thumb are, the way it points and
 *  the way the palm looks */
function handAt(s: number) {
  const wrist = REST[s > 0 ? B.handL : B.handR],
    dir = norm(sub(wrist, REST[s > 0 ? B.foreL : B.foreR])),
    palm = mad(wrist, dir, 0.048),
    fingers = [0.94, 1.06, 1.0, 0.8].map((len, k) => {
      const k1 = add(mad(palm, dir, 0.03 - 0.004 * Math.abs(k - 1.2)), [0, 0, (1.5 - k) * 0.0178]),
        k2 = add(k1, mul(add(mul(dir, 0.034), [-s * 0.006, 0, 0]), len)),
        k3 = add(k2, mul(add(mul(dir, 0.02), [-s * 0.013, 0, 0]), len)),
        k4 = add(k3, mul(add(mul(dir, 0.009), [-s * 0.017, 0, 0]), len));
      return [k1, k2, k3, k4];
    }),
    t0 = add(palm, [0, 0.018, 0.024]),
    t1 = add(mad(t0, dir, 0.03), [-s * 0.01, 0, 0.018]),
    t2 = add(mad(t1, dir, 0.026), [-s * 0.01, 0, 0.002]),
    inward: Vec3 = [-s, 0, 0];
  return { wrist, dir, palm, fingers, thumb: [t0, t1, t2], normal: norm(mad(inward, dir, -dot(inward, dir))) };
}
/** The right hand holds the hat in a gale, so its fingers bend: at the knuckles, at the next joint, and the thumb at its root */
export const GRIP = handAt(-1);
{
  const mid = (j: number) => mul(add(GRIP.fingers[1][j], GRIP.fingers[2][j]), 0.5);
  REST.push(mid(0), mid(1), GRIP.thumb[0]);
}
/** The straw hat: the middle of its brim, how it is tipped, the radius of the brim, and how steeply the straw rises from it */
export const HAT = { at: [0, 1.655, -0.008] as Vec3, tip: quat(0.1, [1, 0, 0]), r: 0.316, slope: 0.66 };

// ---------------------------------------------------------------- distance fields
const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
/** Capsule with a radius changing from ra to rb */
function cone(p: Nums, a: Nums, b: Nums, ra: number, rb: number) {
  const bx = b[0] - a[0],
    by = b[1] - a[1],
    bz = b[2] - a[2],
    px = p[0] - a[0],
    py = p[1] - a[1],
    pz = p[2] - a[2];
  const t = sat((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz));
  return Math.hypot(px - bx * t, py - by * t, pz - bz * t) - lerp(ra, rb, t);
}
/** Ellipsoid (approximate distance) */
function ell(p: Nums, c: Nums, r: Nums) {
  const qx = (p[0] - c[0]) / r[0],
    qy = (p[1] - c[1]) / r[1],
    qz = (p[2] - c[2]) / r[2],
    k = Math.hypot(qx, qy, qz);
  return k < 1e-5 ? -Math.min(r[0], r[1], r[2]) : ((k - 1) * k) / Math.hypot(qx / r[0], qy / r[1], qz / r[2]);
}
/** Big folds that change the silhouette */
const fold = (p: Nums, k: number) =>
  (vnoise(p[0] * 9, p[1] * 3.5, p[2] * 9) * 0.009 + Math.sin(p[1] * 34 + vnoise(p[0] * 7, p[1] * 7, p[2] * 7) * 5 + p[0] * 12) * 0.0028) *
  k;

// ---------------------------------------------------------------- meshing
/** Vertices of 48 bytes: as MeshData, plus four bone indices and four weights of 8 bits */
class Skinned {
  readonly f: number[] = [];
  readonly u: number[] = [];
  readonly i: number[] = [];
  get count() {
    return this.u.length / 4;
  }
  build(): MeshData {
    const n = this.count,
      vertices = new Float32Array(n * 12),
      u = new Uint32Array(vertices.buffer);
    let radius = 0;
    for (let k = 0; k < n; k++) {
      for (let j = 0; j < 8; j++) vertices[k * 12 + j] = this.f[k * 8 + j];
      for (let j = 0; j < 4; j++) u[k * 12 + 8 + j] = this.u[k * 4 + j];
      radius = Math.max(radius, Math.hypot(vertices[k * 12], vertices[k * 12 + 1], vertices[k * 12 + 2]));
    }
    return { vertices, indices: new Uint32Array(this.i), radius };
  }
  /** A mesh that follows one bone, or partly a second one: share(p) of it, 0..1 */
  rigid(m: Mesh, bone: number, second = 0, share: (p: Nums) => number = () => 0) {
    const b = this.count;
    for (const x of m.f.subarray(0, m.count * 8)) this.f.push(x);
    for (let k = 0; k < m.count; k++) {
      const w = Math.round(255 * share(m.f.slice(k * 8, k * 8 + 3)));
      this.u.push(m.u[k * 2], m.u[k * 2 + 1], bone | (second << 8), (255 - w) | (w << 8));
    }
    for (const x of m.i) this.i.push(x + b);
  }
  /** Meshes the surface sdf = 0 inside the box lo..hi with cells of size h, skinned to the given bones */
  net(
    lo: Vec3,
    hi: Vec3,
    h: number,
    bones: number[],
    mat: number,
    part: number,
    sdf: (p: Vec3) => number,
    uv: (p: Vec3) => Vec2 = () => [0, 0],
    weigh?: (p: Vec3) => [bone: number, weight: number][],
  ) {
    const nx = Math.floor(Math.fround((hi[0] - lo[0]) / h)) + 2,
      ny = Math.floor(Math.fround((hi[1] - lo[1]) / h)) + 2,
      nz = Math.floor(Math.fround((hi[2] - lo[2]) / h)) + 2;
    const I = (x: number, y: number, z: number) => (z * ny + y) * nx + x,
      d = new Float32Array(nx * ny * nz),
      idx = new Int32Array(nx * ny * nz).fill(-1);
    // the field is evaluated in blocks of 4 x 4 x 4 points: where the surface is far from a block's centre, every point in it is on the same side
    const K = 4,
      reach = ((2 * Math.sqrt(3) * (K - 1)) / 2) * h;
    for (let bz = 0; bz < nz; bz += K)
      for (let by = 0; by < ny; by += K)
        for (let bx = 0; bx < nx; bx += K) {
          const ex = Math.min(bx + K, nx),
            ey = Math.min(by + K, ny),
            ez = Math.min(bz + K, nz),
            mid = sdf([lo[0] + (bx + (K - 1) / 2) * h, lo[1] + (by + (K - 1) / 2) * h, lo[2] + (bz + (K - 1) / 2) * h]);
          const far = Math.abs(mid) > reach;
          for (let z = bz; z < ez; z++)
            for (let y = by; y < ey; y++)
              for (let x = bx; x < ex; x++) d[I(x, y, z)] = far ? mid : sdf([lo[0] + x * h, lo[1] + y * h, lo[2] + z * h]);
        }
    // corners of a cell, as offsets: x is bit 0, y bit 1, z bit 2
    const Y = nx,
      Z = nx * ny,
      corner = [0, 1, Y, Y + 1, Z, Z + 1, Z + Y, Z + Y + 1],
      inside = new Uint8Array(d.length);
    for (let i = 0; i < d.length; i++) inside[i] = d[i] < 0 ? 1 : 0;
    const c = new Float32Array(8),
      white = rgba([1, 1, 1]),
      material = (mat | (part << 16)) >>> 0,
      e = 0.004;
    // one vertex per cell the surface passes through: the average of where it crosses the cell's edges
    for (let z = 0; z < nz - 1; z++)
      for (let y = 0; y < ny - 1; y++)
        for (let x = 0, i = z * Z + y * Y; x < nx - 1; x++, i++) {
          let m = 0;
          for (let k = 0; k < 8; k++) m |= inside[i + corner[k]] << k;
          if (m === 0 || m === 255) continue;
          for (let k = 0; k < 8; k++) c[k] = d[i + corner[k]];
          let sx = 0,
            sy = 0,
            sz = 0,
            n = 0;
          for (let a = 0; a < 8; a++)
            for (let ax = 0; ax < 3; ax++) {
              const b = a | (1 << ax);
              if (b === a || ((m >> a) & 1) === ((m >> b) & 1)) continue;
              const t = c[a] / (c[a] - c[b]);
              sx += (a & 1) + (ax === 0 ? t : 0);
              sy += ((a >> 1) & 1) + (ax === 1 ? t : 0);
              sz += (a >> 2) + (ax === 2 ? t : 0);
              n++;
            }
          const p: Vec3 = [lo[0] + (x + sx / n) * h, lo[1] + (y + sy / n) * h, lo[2] + (z + sz / n) * h],
            grad = (p: Vec3) =>
              norm([
                sdf([p[0] + e, p[1], p[2]]) - sdf([p[0] - e, p[1], p[2]]),
                sdf([p[0], p[1] + e, p[2]]) - sdf([p[0], p[1] - e, p[2]]),
                sdf([p[0], p[1], p[2] + e]) - sdf([p[0], p[1], p[2] - e]),
              ]);
          // the average of the crossings lies off the surface by up to a quarter of a cell, which bends whatever is painted on it
          // (an eyelid, a lip line): two steps along the gradient put the vertex back on it, kept inside its own cell, since in a tight
          // crease (beside the nose) a vertex pushed into the next cell folds its triangles over and leaves a hole
          const c0 = [lo[0] + x * h, lo[1] + y * h, lo[2] + z * h];
          for (let k = 0; k < 2; k++) {
            const gk = grad(p),
              dk = Math.max(-h * 0.5, Math.min(h * 0.5, sdf(p)));
            for (let a = 0; a < 3; a++) p[a] = Math.max(c0[a], Math.min(c0[a] + h, p[a] - gk[a] * dk));
          }
          const g = grad(p);
          // weights fall off with the fifth power of the distance to each bone; the four strongest are kept
          const w = (
              weigh?.(p) ??
              bones.map((b): [number, number] => {
                const a = REST[b],
                  q = END[b],
                  ab = sub(q, a),
                  ap = sub(p, a),
                  t = sat((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2]));
                return [b, 1 / Math.pow(Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t) + 0.02, 5)];
              })
            )
              .sort((a, b) => b[1] - a[1])
              .slice(0, 4),
            ws = w.reduce((s, x) => s + x[1], 0);
          let bi = 0,
            wi = 0;
          w.forEach(([b, x], k) => {
            bi |= b << (8 * k);
            wi |= Math.floor((x / ws) * 255 + 0.5) << (8 * k);
          });
          idx[i] = this.count;
          const t = uv(p);
          this.f.push(p[0], p[1], p[2], g[0], g[1], g[2], t[0], t[1]);
          this.u.push(white, material, bi >>> 0, wi >>> 0);
        }
    // one quad per cell edge the surface crosses
    const quad = (i0: number, i1: number, i2: number, i3: number, flip: boolean) => {
      const a = idx[i0],
        b = idx[i1],
        c = idx[i2],
        e = idx[i3];
      if (a < 0 || b < 0 || c < 0 || e < 0) return;
      if (flip) this.i.push(a, c, b, a, e, c);
      else this.i.push(a, b, c, a, c, e);
    };
    for (let z = 1; z < nz - 1; z++)
      for (let y = 1; y < ny - 1; y++)
        for (let x = 1, i = z * Z + y * Y + 1; x < nx - 1; x++, i++) {
          const a = inside[i],
            out = !a;
          if (a !== inside[i + 1]) quad(i - Y - Z, i - Z, i, i - Y, out);
          if (a !== inside[i + Y]) quad(i - 1 - Z, i - 1, i, i - Z, out);
          if (a !== inside[i + Z]) quad(i - 1 - Y, i - Y, i, i - 1, out);
        }
  }
}

/** Builds the whole body: about 110 000 vertices */
/** What the wanderer carries on the sash: a small cloth bag on the left, a coil of rope on the right */
function carried(m: Skinned) {
  const cloth = MAT.CLOTH,
    bag = new Mesh(),
    coil = new Mesh(),
    cord = { color: [0.45, 0.05, 0.03], mat: cloth, uv: [0.2, 3] as Vec2 },
    hemp = { color: [0.33, 0.24, 0.13], mat: cloth, uv: [0.2, 3] as Vec2 },
    // hangs from the sash, the lower half swinging with the thigh rather than through it
    swing = (p: Nums) => 0.55 * sstep(0.98, 0.84, p[1]);
  // the bag: full below, drawn together at the neck, with the frill of cloth above the string
  const at: Vec3 = [0.137, 0.8, 0.152],
    lean = quat(0.1, [0.3, 0, -1]);
  bag.lathe(
    at,
    [
      [0.001, 0],
      [0.03, 0.003],
      [0.05, 0.018],
      [0.057, 0.042],
      [0.05, 0.07],
      [0.032, 0.091],
      [0.016, 0.103],
      [0.014, 0.108],
      [0.02, 0.118],
      [0.03, 0.131],
      [0.024, 0.129],
      [0.01, 0.114],
    ],
    18,
    { color: [0.2, 0.15, 0.085], mat: cloth, q: lean, uv: [0.4, 1.6] },
  );
  // gathers: the cloth creased towards the neck, and flatter against the body than it is wide
  for (let k = 0; k < bag.count * 8; k += 8) {
    const x = bag.f[k] - at[0],
      y = bag.f[k + 1] - at[1],
      z = bag.f[k + 2] - at[2],
      g = 1 + 0.11 * Math.sin(Math.atan2(z, x) * 7 + 1) * sstep(0.03, 0.1, y);
    bag.f[k] = at[0] + x * g;
    bag.f[k + 2] = at[2] + z * g * 0.78;
  }
  const loop = (c: Vec3, rx: number, rz: number, r: number, look: typeof cord, into: Mesh) => {
    const pts: Vec3[] = [];
    for (let k = 0; k <= 14; k++) pts.push(add(c, [Math.cos((k / 14) * 2 * Math.PI) * rx, 0, Math.sin((k / 14) * 2 * Math.PI) * rz]));
    into.tube(pts, new Array(15).fill(r), 5, look);
  };
  const neck: Vec3 = add(at, qrot(lean, [0, 0.106, 0]));
  loop(neck, 0.016, 0.013, 0.0042, cord, bag);
  bag.tube([neck, [0.132, 0.96, 0.153], [0.128, 1.0, 0.152], [0.124, 1.04, 0.142]], new Array(4).fill(0.0036), 5, cord);
  for (const s of [-1, 1])
    bag.tube(
      [add(neck, [0, 0, 0.012]), add(neck, [s * 0.012, -0.02, 0.028]), add(neck, [s * 0.016, -0.055, 0.045])],
      [0.0034, 0.0034, 0.0052],
      5,
      cord,
    );
  // the toggle that keeps the cord from slipping through the sash
  bag.box([0.125, 1.083, 0.137], [0.013, 0.009, 0.008], ID, { color: [0.62, 0.55, 0.42], mat: MAT.PLASTER, bevel: 0.004 });
  m.rigid(bag, B.pelvis, B.thighL, swing);
  // the coil: a few long loops, not quite on top of each other, bound round the middle and hung from the sash
  for (let k = 0; k < 5; k++) {
    const pts: Vec3[] = [],
      rx = 0.05 + 0.005 * Math.sin(k * 2.3),
      ry = 0.088 + 0.009 * Math.sin(k * 1.7 + 1);
    for (let j = 0; j <= 22; j++) {
      const t = (j / 22) * 2 * Math.PI,
        x = Math.sin(t) * rx * (1 + 0.25 * Math.cos(t)),
        out = 0.011 * (k % 2) + 0.004 * Math.sin(t * 2 + k);
      // the plane of the coil lies against the hip: out to the side and to the front
      pts.push([-0.183 - out * 0.8 + x * 0.6, 0.895 - Math.cos(t + Math.PI) * -ry + 0.004 * Math.sin(k * 3), 0.112 + out * 0.6 + x * 0.8]);
    }
    coil.tube(pts, new Array(23).fill(0.0068), 5, hemp);
  }
  for (let k = 0; k < 4; k++) loop([-0.187, 0.972 - k * 0.011, 0.115], 0.019, 0.021, 0.0062, hemp, coil);
  coil.tube(
    [
      [-0.187, 0.97, 0.115],
      [-0.18, 1.01, 0.118],
      [-0.166, 1.045, 0.108],
    ],
    [0.0062, 0.0062, 0.0062],
    5,
    hemp,
  );
  m.rigid(coil, B.pelvis, B.thighR, swing);
}

export function buildBody(): MeshData {
  const m = new Skinned(),
    CL = MAT.CLOTH | TRIPLANAR;
  // 1 jacket
  m.net([-0.3, 0.94, -0.22], [0.3, 1.56, 0.24], 0.0065, [B.pelvis, B.spine, B.chest, B.uarmL, B.uarmR], CL, 1, p => {
    let d = ell(p, [0, 1.3, -0.008], [0.188, 0.2, 0.12]);
    d = smin(d, ell(p, [0, 1.08, 0], [0.15, 0.2, 0.112]), 0.11);
    d = smin(d, cone(p, [-0.172, 1.408, -0.014], [0.172, 1.408, -0.014], 0.064, 0.064), 0.08);
    d = smin(d, cone(p, [0, 1.42, -0.015], [0, 1.505, -0.012], 0.078, 0.062), 0.05);
    // raised lapels, soft overhang above the sash
    if (p[2] > 0.02) {
      const e = p[1] > 1.285 ? Math.abs(Math.abs(p[0]) - (p[1] - 1.285) * 0.46) : Math.abs(p[0] + (p[1] - 1.285) * 0.46);
      d -= 0.0055 * (1 - sstep(0.014, 0.024, e));
    }
    d -= 0.013 * Math.exp(-Math.pow((p[1] - 1.125) * 17, 2));
    return Math.max(d + fold(p, 1), 0.965 - p[1]);
  });
  // 3 sash with a knot at the side
  m.net([-0.23, 0.96, -0.2], [0.23, 1.14, 0.24], 0.0085, [B.pelvis, B.spine], CL, 3, p => {
    const r = (Math.hypot(p[0] / 0.18, p[2] / 0.142) - 1) * 0.15,
      a = Math.max(Math.abs(r) - 0.013, Math.abs(p[1] - 1.045) - 0.052) - 0.004;
    const k = Math.min(
      ell(p, [-0.085, 1.045, 0.14], [0.034, 0.026, 0.022]),
      cone(p, [-0.085, 1.04, 0.145], [-0.125, 0.975, 0.15], 0.013, 0.022),
      cone(p, [-0.08, 1.04, 0.147], [-0.072, 0.968, 0.162], 0.013, 0.021),
    );
    return smin(a, k, 0.012);
  });
  // 8 scarf: a loose double wrap, over which the rolled cloak goes
  m.net([-0.17, 1.42, -0.17], [0.17, 1.6, 0.19], 0.0075, [B.chest, B.head], CL, 8, p => {
    const ring = (y: number, tilt: number, R: number, r: number, z: number) => {
      const qx = p[0],
        qy = p[1] - (y + tilt * p[2]),
        qz = p[2] - z,
        l = Math.hypot(qx, qz * 0.93),
        an = Math.atan2(qx, qz);
      return Math.hypot(l - R, qy * 0.86) - r * (1 + 0.16 * Math.sin(an * 3 + y * 40) + 0.08 * Math.sin(an * 7));
    };
    return smin(ring(1.482, -0.3, 0.094, 0.034, 0.0), ring(1.5, -0.16, 0.082, 0.025, -0.002), 0.012) * 0.85;
  });
  for (const s of [1, -1]) {
    const L = s > 0,
      u = L ? B.uarmL : B.uarmR,
      f = L ? B.foreL : B.foreR,
      h = L ? B.handL : B.handR,
      a = REST[u],
      b = REST[f],
      c = REST[h];
    const dir = norm(sub(c, b)),
      drop = norm([s * 0.15, -1, -0.15]),
      end = mad(c, dir, -0.045);
    const lo = [0, 1, 2].map(i => Math.min(a[i], b[i], c[i]) - 0.17) as Vec3,
      hi = [0, 1, 2].map(i => Math.max(a[i], b[i], c[i]) + 0.15) as Vec3;
    const b2 = mad(b, drop, 0.05),
      e2 = mad(end, drop, 0.07),
      h0 = mad(b, dir, 0.06),
      h1 = add(mad(end, dir, 0.1), mul(drop, 0.035)),
      // the sleeve goes on from the slope of the jacket's shoulder, rather than standing up from it
      top = add(a, [-s * 0.016, -0.014, -0.004]);
    // 2 wide sleeves
    m.net(
      lo,
      hi,
      0.0085,
      [B.chest, u, f],
      CL,
      2,
      p => {
        let d = cone(p, top, b, 0.063, 0.071);
        d = smin(d, cone(p, b, end, 0.068, 0.078), 0.05);
        d = smin(d, cone(p, b2, e2, 0.036, 0.062), 0.06);
        d = Math.max(d, (p[0] - end[0]) * dir[0] + (p[1] - end[1]) * dir[1] + (p[2] - end[2]) * dir[2] - 0.002);
        d = Math.max(d, -cone(p, h0, h1, 0.02, 0.078));
        return d + fold(p, 1.2);
      },
      p => [Math.max(0, -((p[0] - end[0]) * dir[0] + (p[1] - end[1]) * dir[1] + (p[2] - end[2]) * dir[2])), 0],
    );
    // 5 hands: relaxed, slightly curled fingers
    const { palm: pl, fingers, thumb } = handAt(s),
      wrist = mad(c, dir, -0.12),
      [t0, t1, t2] = thumb,
      dThumb = (p: Nums) => Math.min(cone(p, t0, t1, 0.013, 0.0102), cone(p, t1, t2, 0.0102, 0.008)),
      dFingers = (p: Nums, k: number) => {
        const [k1, k2, k3, k4] = fingers[k];
        return Math.min(cone(p, k1, k2, 0.01, 0.0088), cone(p, k2, k3, 0.009, 0.008), cone(p, k3, k4, 0.008, 0.0068));
      },
      dPalm = (p: Nums) => ell(p, pl, [0.0185, 0.046, 0.036]),
      along = (p: Nums) => dot(sub(p, c), dir);
    m.net(
      sub(c, [0.12, 0.18, 0.11]),
      add(c, [0.12, 0.13, 0.15]),
      0.0052,
      [f, h],
      MAT.CLOTH,
      5,
      p => {
        let d = cone(p, wrist, c, 0.034, 0.0245);
        d = smin(d, dPalm(p), 0.022);
        for (let k = 0; k < 4; k++) d = smin(d, dFingers(p, k), 0.005);
        return smin(d, dThumb(p), 0.01);
      },
      p => [along(p), 0],
      L
        ? undefined
        : p => {
            // the thumb where it is nearer than the rest of the hand; the fingers from the knuckles on
            const t = along(p),
              rest = Math.min(dPalm(p), ...[0, 1, 2, 3].map(k => dFingers(p, k))),
              th = sstep(-0.004, 0.007, rest - dThumb(p)) * sstep(0.028, 0.05, t),
              fi = (1 - th) * sstep(0.068, 0.088, t),
              tips = sstep(0.105, 0.119, t),
              fo = sstep(0.018, -0.03, t);
            return [
              [f, fo],
              [h, Math.max(0, 1 - fo - fi - th)],
              [B.fingersR, fi * (1 - tips)],
              [B.tipsR, fi * tips],
              [B.thumbR, th],
            ];
          },
    );
  }
  // 4 hakama: two wide pleated legs that melt into one skirt below the sash
  m.net([-0.32, 0.13, -0.26], [0.32, 1.05, 0.27], 0.008, [B.pelvis, B.thighL, B.shinL, B.thighR, B.shinR], CL, 4, p => {
    const y = p[1],
      tt = sat((1.0 - y) / 0.85);
    const leg = (s: number, inset: number) => {
      const qx = p[0] - s * lerp(0.087, 0.12, tt),
        qy = p[2] - 0.004,
        an = Math.atan2(qy, qx * s),
        r = lerp(0.1, 0.15, Math.pow(tt, 0.95)) * (1 + 0.09 * Math.abs(Math.sin(an)));
      // knife pleats: steep on one side, flat on the other
      const ph = an * 1.75 + 0.3 + 0.1 * vnoise(an, y * 3, s),
        saw = ph - Math.floor(ph),
        pleat = (saw < 0.82 ? saw / 0.82 : (1 - saw) / 0.18) * lerp(0.003, 0.024, tt) + vnoise(an * 2, y * 5, s) * 0.008;
      return (Math.hypot(qx, qy) - r + pleat + inset) * 0.75;
    };
    const k = 0.004 + 0.15 * sstep(0.6, 0.92, y),
      hem = 0.155 + 0.008 * Math.sin(Math.atan2(p[2], Math.abs(p[0]) - 0.12) * 3),
      l = leg(1, 0),
      r = leg(-1, 0);
    // hollow inside, below the knees: the legs again, 2.5 cm thinner
    const d = Math.max(smin(l, r, k), hem - y, y - 1.02),
      inner = Math.max(Math.min(l, r) + 0.025 * 0.75, y - 0.42);
    return Math.max(d, -inner);
  });
  // 6 feet
  for (const s of [1, -1]) {
    const f = s > 0 ? B.footL : B.footR,
      sh = s > 0 ? B.shinL : B.shinR,
      a = REST[f],
      o = (x: number, y: number, z: number): Vec3 => [a[0] + x, a[1] + y, a[2] + z];
    const c0 = o(-s * 0.004, 0.44, -0.004),
      c1 = o(0, -0.01, -0.012),
      c2 = o(0, -0.04, -0.038),
      c3 = o(0, -0.047, 0.115),
      e0 = o(-s * 0.018, -0.046, 0.128),
      e1 = o(s * 0.016, -0.048, 0.116);
    m.net(o(-0.085, -0.1, -0.1), o(0.095, 0.5, 0.23), 0.0068, [sh, f], CL, 6, p => {
      let d = cone(p, c0, c1, 0.068, 0.036);
      d = smin(d, cone(p, c2, c3, 0.034, 0.029), 0.035);
      d = smin(d, ell(p, e0, [0.021, 0.022, 0.044]), 0.012);
      d = smin(d, ell(p, e1, [0.033, 0.021, 0.046]), 0.01);
      // the sole: a rounded box
      const qx = p[0] - a[0],
        qy = p[1] - 0.012,
        qz = p[2] - 0.05,
        bx = Math.abs(qx) - 0.036 - 0.006 * sstep(-0.05, 0.08, qz),
        by = Math.abs(qy) - 0.009,
        bz = Math.abs(qz) - 0.118;
      return Math.min(d, Math.hypot(Math.max(bx, 0), Math.max(by, 0), Math.max(bz, 0)) + Math.min(Math.max(bx, by, bz), 0) - 0.01);
    });
  }
  // 7 head
  m.net([-0.13, 1.4, -0.18], [0.13, 1.82, 0.16], 0.0056, [B.chest, B.head], MAT.CLOTH, 7, p => {
    const q: Vec3 = [Math.abs(p[0]), p[1], p[2]];
    // a simple, soft head, on purpose: a round skull, a face of a few broad forms (cheeks, a mouth over the teeth, a chin), a small
    // soft nose and a gentle brow. The eyes, brows and mouth are painted on (paintHead); built as shapes they came close enough to a
    // real face to look wrong in every detail
    let d = ell(p, [0, 1.664, -0.024], [0.08, 0.086, 0.102]);
    d = smin(d, ell(p, [0, 1.608, 0.006], [0.057, 0.06, 0.072]), 0.03); // cheeks
    d = smin(d, cone(q, [0.051, 1.586, -0.008], [0.013, 1.549, 0.066], 0.016, 0.016), 0.03); // jaw, narrowing to the chin
    d = smin(d, ell(p, [0, 1.549, 0.072], [0.02, 0.016, 0.016]), 0.016); // chin
    d = smin(d, ell(p, [0, 1.58, 0.058], [0.03, 0.028, 0.028]), 0.024); // the mouth's curve over the teeth
    d = smin(d, cone(p, [0, 1.42, -0.018], [0, 1.57, -0.014], 0.052, 0.047), 0.03); // neck
    d = smin(d, cone(q, [0.008, 1.661, 0.075], [0.048, 1.659, 0.058], 0.011, 0.008), 0.026); // brow
    d = smin(d, cone(p, [0, 1.648, 0.079], [0, 1.608, 0.094], 0.008, 0.0115), 0.016); // nose
    d = smin(d, ell(p, [0, 1.6055, 0.093], [0.0125, 0.0095, 0.0105]), 0.012); // its tip
    d = smin(d, ell(q, [0.079, 1.632, -0.012], [0.006, 0.025, 0.015]), 0.006); // ears
    return smin(d, cone(p, [0, 1.7, -0.1], [0, 1.705, -0.137], 0.022, 0.03), 0.015); // a topknot or a bun
  });
  // straw hat (kasa)
  const hat = new Mesh(),
    { tip: hq, at: hc } = HAT,
    pr: Vec2[] = [];
  for (let k = 0; k <= 14; k++) {
    const t = k / 14;
    pr.push([0.315 * (1 - t) + 0.002, 0.178 * Math.pow(t, 0.86) + 0.01 * Math.sin(t * Math.PI)]);
  }
  hat.lathe(hc, pr, 56, { color: [1.0, 0.93, 0.8], mat: MAT.STRAW, q: hq, uv: [1, 1.15] });
  hat.lathe(
    hc,
    [...pr].reverse().map((v): Vec2 => [v[0], v[1] - 0.007]),
    56,
    { color: [0.55, 0.48, 0.4], mat: MAT.STRAW, q: hq, uv: [1, 1.15] },
  );
  const rim: Vec3[] = [];
  for (let k = 0; k <= 56; k++) {
    const a = (k / 56) * 2 * Math.PI;
    rim.push(add(hc, qrot(hq, [Math.cos(a) * HAT.r, 0, Math.sin(a) * HAT.r])));
  }
  hat.tube(rim, new Array(57).fill(0.0065), 6, { color: [0.7, 0.6, 0.45], mat: MAT.STRAW });
  hat.tube([add(hc, [0, 0.17, -0.017]), add(hc, [0, 0.19, -0.019])], [0.012, 0.005], 8, { color: [0.5, 0.1, 0.05], mat: MAT.CLOTH });
  for (const s of [-1, 1])
    hat.tube(
      [
        [s * 0.105, 1.7, 0.0],
        [s * 0.084, 1.6, 0.025],
        [s * 0.05, 1.535, 0.055],
        [0, 1.512, 0.068],
      ],
      [0.004, 0.004, 0.004, 0.004],
      5,
      { color: [0.45, 0.04, 0.03], mat: MAT.CLOTH },
    );
  const hatAt = m.i.length;
  m.rigid(hat, B.head);
  const kitAt = m.i.length;
  carried(m);
  return { ...m.build(), hat: hatAt, kit: kitAt };
}

/** Builds the body in a worker (js/body-worker.js, next to this bundle), or here if workers are not available */
export function buildBodyInBackground() {
  return new Promise<MeshData>(done => {
    const here = () => done(buildBody());
    try {
      const w = new Worker(new URL('./body-worker.js', import.meta.url), { type: 'module' });
      w.onmessage = e => {
        done(e.data as MeshData);
        w.terminate();
      };
      w.onerror = e => {
        e.preventDefault();
        w.terminate();
        here();
      };
    } catch {
      here();
    }
  });
}
