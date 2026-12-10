// The path through the valley, from the far end up to the pagoda: a polyline of points (x, y, z, half width), with its length measured
// along the ground. Everything that walks it, builds beside it or keeps clear of it asks this
import { clamp, lerp } from '../math.js';

/** The closest place on the path to a point: distance (ignoring height), metres along the path, and the path's height and half width there */
export interface Closest {
  d: number;
  s: number;
  y: number;
  width: number;
}
/** A place along the path: position, and the direction of the segment it is on (not normalised) */
export interface Along {
  x: number;
  z: number;
  dx: number;
  dz: number;
}

export class Path {
  /** x, y, z, half width per point */
  readonly points: Float32Array;
  /** number of points */
  readonly n: number;
  /** metres along the path at each point, ignoring height */
  readonly arc: Float64Array;
  constructor(points: Float32Array) {
    this.points = points;
    this.n = points.length / 4;
    this.arc = new Float64Array(Math.max(this.n, 1));
    const P = points;
    for (let i = 1; i < this.n; i++) this.arc[i] = this.arc[i - 1] + Math.hypot(P[i * 4] - P[i * 4 - 4], P[i * 4 + 2] - P[i * 4 - 2]);
  }
  /** Total length, m */
  get length() {
    return this.arc[this.n - 1];
  }

  /** Distance from x, z to the path, ignoring height. The fast version of closest(), for the many calls of placement */
  distance(x: number, z: number) {
    const P = this.points;
    let best = 1e9;
    for (let i = 0; i + 4 < P.length; i += 4) {
      const ax = P[i],
        az = P[i + 2],
        dx = P[i + 4] - ax,
        dz = P[i + 6] - az,
        t = clamp(((x - ax) * dx + (z - az) * dz) / Math.max(dx * dx + dz * dz, 1e-4), 0, 1);
      best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
    }
    return best;
  }
  closest(x: number, z: number): Closest {
    const P = this.points;
    let d = 1e9,
      s = 0,
      y = 0,
      width = 1;
    for (let i = 0; i + 1 < this.n; i++) {
      const ax = P[i * 4],
        az = P[i * 4 + 2],
        dx = P[i * 4 + 4] - ax,
        dz = P[i * 4 + 6] - az,
        t = clamp(((x - ax) * dx + (z - az) * dz) / Math.max(dx * dx + dz * dz, 1e-4), 0, 1),
        e = Math.hypot(x - ax - dx * t, z - az - dz * t);
      if (e < d) {
        d = e;
        s = this.arc[i] + t * (this.arc[i + 1] - this.arc[i]);
        y = lerp(P[i * 4 + 1], P[i * 4 + 5], t);
        width = P[i * 4 + 3];
      }
    }
    return { d, s, y, width };
  }
  /** The place s metres along the path, side metres to the right of the way it runs (towards the pagoda) */
  at(s: number, side = 0): Along {
    const P = this.points,
      a = this.arc;
    let i = 0;
    while (i < this.n - 2 && a[i + 1] < s) i++;
    const t = clamp((s - a[i]) / Math.max(a[i + 1] - a[i], 1e-4), 0, 1),
      dx = P[i * 4 + 4] - P[i * 4],
      dz = P[i * 4 + 6] - P[i * 4 + 2],
      l = Math.hypot(dx, dz) || 1;
    return { x: lerp(P[i * 4], P[i * 4 + 4], t) - (dz / l) * side, z: lerp(P[i * 4 + 2], P[i * 4 + 6], t) + (dx / l) * side, dx, dz };
  }
  /** Index of the point nearest to x, z */
  nearestPoint(x: number, z: number) {
    const P = this.points;
    let b = 0,
      bd = 1e9;
    for (let k = 0; k < this.n; k++) {
      const d = Math.hypot(P[k * 4] - x, P[k * 4 + 2] - z);
      if (d < bd) {
        bd = d;
        b = k;
      }
    }
    return b;
  }
}
