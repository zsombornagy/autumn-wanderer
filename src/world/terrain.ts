// The shape of the valley on the processor: the heights are generated on the GPU (render/assets.ts, gen_height_* in worldgen.glsl) and read
// back; here they are looked up, smoothly, for walking, placing trees and the camera. The path is laid out on the heights between two passes
import { clamp, lerp, norm, sstep, type Vec3 } from '../math.js';

/** World size in metres, and heights per side */
export const SIZE = 4096,
  RES = 2048;

function spline(i: number, f: number) {
  const g = 1 - f;
  return (i === 0 ? g * g * g : i === 1 ? 4 - 6 * f * f + 3 * f * f * f : i === 2 ? 4 - 6 * g * g + 3 * g * g * g : f * f * f) / 6;
}
/** Smooth cubic B-spline lookup: the same as heightAt() in the shaders */
export function heightAt(h: Float32Array, x: number, z: number) {
  const n = RES,
    sx = (x / SIZE + 0.5) * n - 0.5,
    sz = (z / SIZE + 0.5) * n - 0.5,
    ix = Math.floor(sx),
    iz = Math.floor(sz),
    fx = sx - ix,
    fz = sz - iz;
  let r = 0;
  for (let j = 0; j < 4; j++) {
    const row = clamp(iz + j - 1, 0, n - 1) * n;
    let s = 0;
    for (let i = 0; i < 4; i++) s += spline(i, fx) * h[row + clamp(ix + i - 1, 0, n - 1)];
    r += s * spline(j, fz);
  }
  return r;
}
export function normalAt(h: Float32Array, x: number, z: number): Vec3 {
  const e = 1.5;
  return norm([heightAt(h, x - e, z) - heightAt(h, x + e, z), 2 * e, heightAt(h, x, z - e) - heightAt(h, x, z + e)]);
}

/** The path from the far end of the valley up to the pagoda: x, y, z, half width per point. Heights follow the ground, smoothed */
export function layPath(h: Float32Array, pagoda: Vec3) {
  const c = [
    [30, 420],
    [12, 330],
    [5, 262],
    [1.5, 205],
    [-1, 160],
    [-5, 128],
    [-19, 106],
    [-58, 105],
    [-112, 100],
    [-160, 70],
    [-192, 20],
    [-205, -45],
    [-196, -112],
    [-172, -170],
    [-146, -212],
    [-130, -247],
  ];
  const p: number[][] = [];
  for (let k = 1; k < c.length - 2; k++)
    for (let s = 0; s < 14; s++) {
      // Catmull-Rom through the control points
      const t = s / 14,
        a = c[k - 1],
        b = c[k],
        d = c[k + 1],
        e = c[k + 2];
      p.push(
        [0, 1].map(
          i =>
            (b[i] * 2 +
              (d[i] - a[i]) * t +
              (a[i] * 2 - b[i] * 5 + d[i] * 4 - e[i]) * t * t +
              (b[i] * 3 - a[i] - d[i] * 3 + e[i]) * t * t * t) *
            0.5,
        ),
      );
    }
  const y = c[c.length - 2],
    z = c[c.length - 1];
  for (let s = 0; s <= 10; s++) p.push([y[0] + ((z[0] - y[0]) * s) / 10, y[1] + ((z[1] - y[1]) * s) / 10]);
  let hs = p.map(([x, z]) => Math.max(heightAt(h, x, z), 1.15));
  for (let k = 0; k < 26; k++) {
    const n = [...hs];
    for (let i = 1; i < hs.length - 1; i++) n[i] = (hs[i - 1] + 2 * hs[i] + hs[i + 1]) / 4;
    hs = n;
  }
  const last = hs.length - 1;
  hs[last] = pagoda[1];
  for (let i = 0; i < 9; i++) hs[last - i] = lerp(pagoda[1], hs[last - i], sstep(3, 9, i));
  return new Float32Array(p.flatMap(([x, z], i) => [x, hs[i], z, 1.75]));
}
