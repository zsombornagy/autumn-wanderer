// Vectors are plain arrays, matrices are column-major Float32Arrays (same layout as Metal and GLSL)
export const lerp = (a, b, t) => a + (b - a) * t;
export const sat = x => Math.min(Math.max(x, 0), 1);
export const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
export const sstep = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
export const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const mad = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = a => Math.hypot(a[0], a[1], a[2]);
export const norm = a => mul(a, 1 / Math.max(len(a), 1e-12));
export const UP = [0, 1, 0];

// ---------------------------------------------------------------- matrices
export const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
export function matMul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
export function matInverse(m) {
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
export function perspective(fovy, aspect, near) {
  const f = 1 / Math.tan(fovy / 2);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, 0, -1, 0, 0, near, 0]);
}
export function viewMatrix(eye, fwd) {
  const z = mul(norm(fwd), -1), x = norm(cross(UP, z)), y = cross(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
}
/** Orthographic, reverse-Z: near -> 1, far -> 0 */
export const ortho = (hw, hh, n, f) => new Float32Array([1 / hw, 0, 0, 0, 0, 1 / hh, 0, 0, 0, 0, 1 / (f - n), 0, 0, 0, f / (f - n), 1]);

// ---------------------------------------------------------------- noise and random numbers (same lattice hash as the Swift version)
function hash3(x, y, z) {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
  return (h >>> 8) / 16777216;
}
export function vnoise(px, py, pz) {
  const x = Math.floor(px), y = Math.floor(py), z = Math.floor(pz), fx = px - x, fy = py - y, fz = pz - z;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const a = lerp(lerp(hash3(x, y, z), hash3(x + 1, y, z), u), lerp(hash3(x, y + 1, z), hash3(x + 1, y + 1, z), u), v);
  const b = lerp(lerp(hash3(x, y, z + 1), hash3(x + 1, y, z + 1), u), lerp(hash3(x, y + 1, z + 1), hash3(x + 1, y + 1, z + 1), u), v);
  return lerp(a, b, w) * 2 - 1;
}
export class RNG {
  constructor(seed) { this.s = seed >>> 0; }
  f() {
    this.s = (this.s + 0x6D2B79F5) >>> 0;
    let t = this.s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  r(a, b) { return a + (b - a) * this.f(); }
  dir() { const z = this.r(-1, 1), a = this.r(0, 2 * Math.PI), s = Math.sqrt(Math.max(0, 1 - z * z)); return [Math.cos(a) * s, z, Math.sin(a) * s]; }
}

// ---------------------------------------------------------------- quaternions [x, y, z, w]
export const quat = (angle, axis) => { const s = Math.sin(angle / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)]; };
export const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
export const qchain = (...q) => q.reduce(qmul);
export function qrot(q, v) {
  const tx = 2 * (q[1] * v[2] - q[2] * v[1]), ty = 2 * (q[2] * v[0] - q[0] * v[2]), tz = 2 * (q[0] * v[1] - q[1] * v[0]);
  return [v[0] + q[3] * tx + q[1] * tz - q[2] * ty, v[1] + q[3] * ty + q[2] * tx - q[0] * tz, v[2] + q[3] * tz + q[0] * ty - q[1] * tx];
}
const qnorm = q => { const l = Math.hypot(...q); return q.map(x => x / l); };
/** Shortest rotation between two unit vectors */
export function fromTo(a, b) { const d = dot(a, b); return d < -0.9999 ? quat(Math.PI, [1, 0, 0]) : qnorm([...cross(a, b), 1 + d]); }
export function slerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = 1;
  if (d < 0) { d = -d; s = -1; }
  if (d > 0.9995) return qnorm(a.map((x, i) => lerp(x, b[i] * s, t)));
  const o = Math.acos(d), n = Math.sin(o), ka = Math.sin((1 - t) * o) / n, kb = Math.sin(t * o) / n * s;
  return a.map((x, i) => x * ka + b[i] * kb);
}
/** Writes the matrix of x -> q * (x - pivot) + t at offset o */
export function writeRigid(m, o, q, t, pivot) {
  const [x, y, z, w] = q, r = qrot(q, pivot);
  m[o] = 1 - 2 * (y * y + z * z); m[o + 1] = 2 * (x * y + z * w); m[o + 2] = 2 * (x * z - y * w); m[o + 3] = 0;
  m[o + 4] = 2 * (x * y - z * w); m[o + 5] = 1 - 2 * (x * x + z * z); m[o + 6] = 2 * (y * z + x * w); m[o + 7] = 0;
  m[o + 8] = 2 * (x * z + y * w); m[o + 9] = 2 * (y * z - x * w); m[o + 10] = 1 - 2 * (x * x + y * y); m[o + 11] = 0;
  m[o + 12] = t[0] - r[0]; m[o + 13] = t[1] - r[1]; m[o + 14] = t[2] - r[2]; m[o + 15] = 1;
}
export const transform = (m, o, v) => [0, 1, 2].map(r => m[o + r] * v[0] + m[o + 4 + r] * v[1] + m[o + 8 + r] * v[2] + m[o + 12 + r]);

/** Lets the page breathe between two steps. Timers are limited to one per second in background tabs, messages are not */
const channel = new MessageChannel(), waiting = []; channel.port1.onmessage = () => waiting.shift()?.();
export const breathe = () => new Promise(r => { waiting.push(r); channel.port2.postMessage(0); });
