// Vectors are plain arrays, matrices are column-major Float32Arrays (same layout as GLSL)
export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Vec4 = [number, number, number, number];
/** [x, y, z, w] */
export type Quat = Vec4;
/** any readable run of numbers: a tuple, an array or a typed array */
export type Nums = ArrayLike<number>;
export type Mat4 = Float32Array;
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const sat = (x: number) => Math.min(Math.max(x, 0), 1);
export const clamp = (x: number, a: number, b: number) => Math.min(Math.max(x, a), b);
export const sstep = (a: number, b: number, x: number) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export const add = (a: Nums, b: Nums): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Nums, b: Nums): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: Nums, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const mad = (a: Nums, b: Nums, k: number): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const mix3 = (a: Nums, b: Nums, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const dot = (a: Nums, b: Nums) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Nums, b: Nums): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: Nums) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: Nums): Vec3 => mul(a, 1 / Math.max(len(a), 1e-12));
export const UP: Readonly<Vec3> = [0, 1, 0];

// ---------------------------------------------------------------- matrices
export const identity = (): Mat4 => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
export function matMul(a: Nums, b: Nums): Mat4 {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
export function matInverse(m: Nums): Mat4 {
  const a = Array.from({ length: 4 }, (_, r) => [m[r], m[4 + r], m[8 + r], m[12 + r], +(r === 0), +(r === 1), +(r === 2), +(r === 3)]);
  for (let c = 0; c < 4; c++) {
    let p = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]];
    const k = 1 / a[c][c];
    for (let j = 0; j < 8; j++) a[c][j] *= k;
    for (let r = 0; r < 4; r++) if (r !== c) { const f = a[r][c]; for (let j = 0; j < 8; j++) a[r][j] -= f * a[c][j]; }
  }
  const o = new Float32Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) o[c * 4 + r] = a[r][4 + c];
  return o;
}
/** Reverse-Z projection with an infinite far plane */
export function perspective(fovy: number, aspect: number, near: number): Mat4 {
  const f = 1 / Math.tan(fovy / 2);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, 0, -1, 0, 0, near, 0]);
}
export function viewMatrix(eye: Nums, fwd: Nums): Mat4 {
  const z = mul(norm(fwd), -1), x = norm(cross(UP, z)), y = cross(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
}
/** Orthographic, reverse-Z: near -> 1, far -> 0 */
export const ortho = (hw: number, hh: number, n: number, f: number): Mat4 => new Float32Array([1 / hw, 0, 0, 0, 0, 1 / hh, 0, 0, 0, 0, 1 / (f - n), 0, 0, 0, f / (f - n), 1]);

// ---------------------------------------------------------------- noise and random numbers (the same lattice hash as the shaders)
function hash3(x: number, y: number, z: number) {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
  return (h >>> 8) / 16777216;
}
export function vnoise(px: number, py: number, pz: number) {
  const x = Math.floor(px), y = Math.floor(py), z = Math.floor(pz), fx = px - x, fy = py - y, fz = pz - z;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const a = lerp(lerp(hash3(x, y, z), hash3(x + 1, y, z), u), lerp(hash3(x, y + 1, z), hash3(x + 1, y + 1, z), u), v);
  const b = lerp(lerp(hash3(x, y, z + 1), hash3(x + 1, y, z + 1), u), lerp(hash3(x, y + 1, z + 1), hash3(x + 1, y + 1, z + 1), u), v);
  return lerp(a, b, w) * 2 - 1;
}
/** Fractal value noise: o octaves */
export function fbm(x: number, y: number, z: number, o: number) {
  let s = 0, a = 0.5;
  for (let k = 0; k < o; k++) { s += a * vnoise(x, y, z); x = x * 2.03 + 7.7; y = y * 2.03 + 7.7; z = z * 2.03 + 7.7; a *= 0.5; }
  return s;
}

/** High 32 bits of the product of two unsigned 32-bit numbers */
function mulHi(a: number, b: number) {
  const a0 = a & 0xffff, a1 = a >>> 16, b0 = b & 0xffff, b1 = b >>> 16, m1 = a1 * b0, m2 = a0 * b1;
  const mid = ((a0 * b0) >>> 16) + (m1 & 0xffff) + (m2 & 0xffff);
  return (a1 * b1 + (m1 >>> 16) + (m2 >>> 16) + (mid >>> 16)) >>> 0;
}
/** SplitMix64, kept in two 32-bit halves: the same numbers as the Mac version had, so the valley comes out the same */
export class RNG {
  private hi: number; private lo: number;
  constructor(seed: number) {
    // seed * 0x9E3779B97F4A7C15 + 0x1234567, as 64-bit integers (seeds are small and not negative)
    const lo = Math.imul(seed, 0x7F4A7C15) >>> 0, hi = (mulHi(seed, 0x7F4A7C15) + Math.imul(seed, 0x9E3779B9)) >>> 0, l = lo + 0x1234567;
    this.lo = l >>> 0; this.hi = (hi + (l > 0xffffffff ? 1 : 0)) >>> 0;
  }
  /** The top 32 bits of the next 64-bit number */
  next() {
    let l = this.lo + 0x7F4A7C15; this.lo = l >>> 0; this.hi = (this.hi + 0x9E3779B9 + (l > 0xffffffff ? 1 : 0)) >>> 0;
    let h = this.hi; l = this.lo;
    // z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9
    l = (l ^ ((l >>> 30) | (h << 2))) >>> 0; h = (h ^ (h >>> 30)) >>> 0;
    [h, l] = [(mulHi(l, 0x1CE4E5B9) + Math.imul(l, 0xBF58476D) + Math.imul(h, 0x1CE4E5B9)) >>> 0, Math.imul(l, 0x1CE4E5B9) >>> 0];
    // z = (z ^ (z >> 27)) * 0x94D049BB133111EB
    l = (l ^ ((l >>> 27) | (h << 5))) >>> 0; h = (h ^ (h >>> 27)) >>> 0;
    [h, l] = [(mulHi(l, 0x133111EB) + Math.imul(l, 0x94D049BB) + Math.imul(h, 0x133111EB)) >>> 0, Math.imul(l, 0x133111EB) >>> 0];
    // z ^ (z >> 31): only the high half is needed
    return (h ^ (h >>> 31)) >>> 0;
  }
  /** 0 <= f < 1, in steps of 2^-24 */
  f() { return (this.next() >>> 8) / 16777216; }
  r(a: number, b: number) { return a + (b - a) * this.f(); }
  dir(): Vec3 { const z = this.r(-1, 1), a = this.r(0, 2 * Math.PI), s = Math.sqrt(Math.max(0, 1 - z * z)); return [Math.cos(a) * s, z, Math.sin(a) * s]; }
}

// ---------------------------------------------------------------- quaternions [x, y, z, w]
export const quat = (angle: number, axis: Nums): Quat => { const s = Math.sin(angle / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)]; };
export const qmul = (a: Nums, b: Nums): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
export const qchain = (...q: Quat[]): Quat => q.reduce(qmul);
export function qrot(q: Nums, v: Nums): Vec3 {
  const tx = 2 * (q[1] * v[2] - q[2] * v[1]), ty = 2 * (q[2] * v[0] - q[0] * v[2]), tz = 2 * (q[0] * v[1] - q[1] * v[0]);
  return [v[0] + q[3] * tx + q[1] * tz - q[2] * ty, v[1] + q[3] * ty + q[2] * tx - q[0] * tz, v[2] + q[3] * tz + q[0] * ty - q[1] * tx];
}
const qnorm = (q: Quat): Quat => { const l = Math.hypot(...q); return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; };
/** Shortest rotation between two unit vectors */
export function fromTo(a: Nums, b: Nums): Quat { const d = dot(a, b); return d < -0.9999 ? quat(Math.PI, [1, 0, 0]) : qnorm([...cross(a, b), 1 + d]); }
export function slerp(a: Quat, b: Quat, t: number): Quat {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = 1;
  if (d < 0) { d = -d; s = -1; }
  if (d > 0.9995) return qnorm([lerp(a[0], b[0] * s, t), lerp(a[1], b[1] * s, t), lerp(a[2], b[2] * s, t), lerp(a[3], b[3] * s, t)]);
  const o = Math.acos(d), n = Math.sin(o), ka = Math.sin((1 - t) * o) / n, kb = Math.sin(t * o) / n * s;
  return [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb, a[3] * ka + b[3] * kb];
}
/** Writes the matrix of x -> q * (x - pivot) + t at offset o */
export function writeRigid(m: Float32Array, o: number, q: Nums, t: Nums, pivot: Nums) {
  const x = q[0], y = q[1], z = q[2], w = q[3], r = qrot(q, pivot);
  m[o] = 1 - 2 * (y * y + z * z); m[o + 1] = 2 * (x * y + z * w); m[o + 2] = 2 * (x * z - y * w); m[o + 3] = 0;
  m[o + 4] = 2 * (x * y - z * w); m[o + 5] = 1 - 2 * (x * x + z * z); m[o + 6] = 2 * (y * z + x * w); m[o + 7] = 0;
  m[o + 8] = 2 * (x * z + y * w); m[o + 9] = 2 * (y * z - x * w); m[o + 10] = 1 - 2 * (x * x + y * y); m[o + 11] = 0;
  m[o + 12] = t[0] - r[0]; m[o + 13] = t[1] - r[1]; m[o + 14] = t[2] - r[2]; m[o + 15] = 1;
}
export const transform = (m: Nums, o: number, v: Nums): Vec3 => [
  m[o] * v[0] + m[o + 4] * v[1] + m[o + 8] * v[2] + m[o + 12], m[o + 1] * v[0] + m[o + 5] * v[1] + m[o + 9] * v[2] + m[o + 13], m[o + 2] * v[0] + m[o + 6] * v[1] + m[o + 10] * v[2] + m[o + 14]];

/** Lets the page breathe between two steps. Timers are limited to one per second in background tabs, messages are not */
const channel = new MessageChannel(), waiting: (() => void)[] = []; channel.port1.onmessage = () => waiting.shift()?.();
export const breathe = () => new Promise<void>(r => { waiting.push(r); channel.port2.postMessage(0); });
