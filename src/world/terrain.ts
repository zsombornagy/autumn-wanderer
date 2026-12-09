// The shape of the valley: generated on the GPU (gen_height_* in src/shaders/worldgen.glsl), then read back for everything the
// processor needs to know about it (walking, placing trees, the camera). The path is laid out between two of the passes
import { clamp, lerp, norm, sstep, type Vec3 } from '../math.js';
import type { GPU, Tex } from '../render/gl.js';

/** World size in metres, and heights per side */
export const SIZE = 4096, RES = 2048;
export const TERRAIN_KERNELS = ['gen_height_base', 'gen_height_erode', 'gen_height_final', 'gen_normals'];

function spline(i: number, f: number) {
  const g = 1 - f;
  return (i === 0 ? g * g * g : i === 1 ? 4 - 6 * f * f + 3 * f * f * f : i === 2 ? 4 - 6 * g * g + 3 * g * g * g : f * f * f) / 6;
}
/** Smooth cubic B-spline lookup: the same as heightAt() in the shaders */
export function heightAt(h: Float32Array, x: number, z: number) {
  const n = RES, sx = (x / SIZE + 0.5) * n - 0.5, sz = (z / SIZE + 0.5) * n - 0.5, ix = Math.floor(sx), iz = Math.floor(sz), fx = sx - ix, fz = sz - iz;
  let r = 0;
  for (let j = 0; j < 4; j++) {
    const row = clamp(iz + j - 1, 0, n - 1) * n; let s = 0;
    for (let i = 0; i < 4; i++) s += spline(i, fx) * h[row + clamp(ix + i - 1, 0, n - 1)];
    r += s * spline(j, fz);
  }
  return r;
}
export function normalAt(h: Float32Array, x: number, z: number): Vec3 {
  const e = 1.5; return norm([heightAt(h, x - e, z) - heightAt(h, x + e, z), 2 * e, heightAt(h, x, z - e) - heightAt(h, x, z + e)]);
}

/** The path from the far end of the valley up to the pagoda: x, y, z, half width per point. Heights follow the ground, smoothed */
function layPath(h: Float32Array, pagoda: Vec3) {
  const c = [[30, 420], [12, 330], [5, 262], [1.5, 205], [-1, 160], [-5, 128], [-19, 106], [-58, 105], [-112, 100], [-160, 70], [-192, 20], [-205, -45], [-196, -112], [-172, -170], [-146, -212], [-130, -247]];
  const p: number[][] = [];
  for (let k = 1; k < c.length - 2; k++) for (let s = 0; s < 14; s++) {         // Catmull-Rom through the control points
    const t = s / 14, a = c[k - 1], b = c[k], d = c[k + 1], e = c[k + 2];
    p.push([0, 1].map(i => (b[i] * 2 + (d[i] - a[i]) * t + (a[i] * 2 - b[i] * 5 + d[i] * 4 - e[i]) * t * t + (b[i] * 3 - a[i] - d[i] * 3 + e[i]) * t * t * t) * 0.5));
  }
  const y = c[c.length - 2], z = c[c.length - 1];
  for (let s = 0; s <= 10; s++) p.push([y[0] + (z[0] - y[0]) * s / 10, y[1] + (z[1] - y[1]) * s / 10]);
  let hs = p.map(([x, z]) => Math.max(heightAt(h, x, z), 1.15));
  for (let k = 0; k < 26; k++) { const n = [...hs]; for (let i = 1; i < hs.length - 1; i++) n[i] = (hs[i - 1] + 2 * hs[i] + hs[i + 1]) / 4; hs = n; }
  const last = hs.length - 1; hs[last] = pagoda[1];
  for (let i = 0; i < 9; i++) hs[last - i] = lerp(pagoda[1], hs[last - i], sstep(3, 9, i));
  return new Float32Array(p.flatMap(([x, z], i) => [x, hs[i], z, 1.75]));
}
/** Distance from x, z to the path, ignoring height */
export function pathDist(path: Float32Array, x: number, z: number) {
  let best = 1e9;
  for (let i = 0; i + 4 < path.length; i += 4) {
    const ax = path[i], az = path[i + 2], dx = path[i + 4] - ax, dz = path[i + 6] - az, t = clamp(((x - ax) * dx + (z - az) * dz) / Math.max(dx * dx + dz * dz, 1e-4), 0, 1);
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

/** Reads a single-channel float texture back. In strips, since the readable format has four channels */
function read(G: GPU, x: Tex) {
  const g = G.g, out = new Float32Array(x.w * x.h), rows = 256, strip = new Float32Array(x.w * rows * 4);
  G.target([x]);
  for (let y = 0; y < x.h; y += rows) {
    g.readPixels(0, y, x.w, rows, g.RGBA, g.FLOAT, strip);
    for (let i = 0; i < x.w * rows; i++) out[y * x.w + i] = strip[i * 4];
  }
  return out;
}

export interface Terrain {
  /** heights, RES x RES, and the path: x, y, z, half width per point */
  h: Float32Array; path: Float32Array;
  height: Tex; normal: Tex;
  /** r: path surface, g: closeness to the path, a: building pads (no grass) */
  ctrl: Tex;
}
/** Raises the terrain: hills, the mountain ring (lower where the sun sets), the pagoda hill and the lake; gullies; then the path and the pagoda's pad */
/** pads(heights so far, path): building pads to level, x, z, flat radius, height, radius cleared of grass, after the pagoda's own */
export function shapeTerrain(G: GPU, sunDir: Vec3, pagoda: Vec3, pads: (h: Float32Array, path: Float32Array) => number[] = () => []): Terrain {
  const a = G.tex('R32F', RES, RES), b = G.tex('R32F', RES, RES), az = norm([sunDir[0], sunDir[2], 0]);
  G.pass('gen_height_base', a, {}, { 'g.sunAz': ['4f', [az[0], az[1], 0, 0]] });
  G.pass('gen_height_erode', b, { src: a });
  const pre = read(G, b), path = layPath(pre, pagoda), n = path.length / 4, P = [pagoda[0], pagoda[2], 17, pagoda[1], 17, ...pads(pre, path)], np = P.length / 5;
  const pathTex = G.tex('RGBA32F', n, 1), padTex = G.tex('RGBA32F', np * 2, 1), padData = new Float32Array(np * 8);
  for (let i = 0; i < np; i++) padData.set([P[i * 5], P[i * 5 + 1], P[i * 5 + 2], P[i * 5 + 3], P[i * 5 + 4], 0, 0, 0], i * 8);
  G.upload(pathTex, 'RGBA', 'FLOAT', path); G.upload(padTex, 'RGBA', 'FLOAT', padData);
  const height = G.tex('R32F', RES, RES), ctrl = G.tex('RGBA8', RES, RES), normal = G.tex('RG16F', RES, RES);
  G.pass('gen_height_final', [height, ctrl], { src: b, path: pathTex, pads: padTex }, { n: ['1ui', n], nPads: ['1ui', np] });
  G.pass('gen_normals', normal, { h: height });
  const h = read(G, height);
  for (const x of [a, b, pathTex, padTex]) G.free(x);
  return { h, path, height, normal, ctrl };
}
