// What a frame is drawn from: the camera, the view and the shadow cascades
import type { Mat4, Vec3, Vec4 } from '../math.js';

/** Position, direction, vertical field of view (radians), focus distance and depth of field strength */
export interface Camera {
  pos: Vec3;
  fwd: Vec3;
  fov: number;
  focus: number;
  dof: number;
}
/** One shadow cascade: centre, size of a shadow texel, view-projection */
export interface Cascade {
  ctr: Vec3;
  tex: number;
  vp: Mat4;
}
export interface FrameView {
  cam: Camera;
  /** camera axes, and the tangent of half the vertical field of view */
  fwd: Vec3;
  right: Vec3;
  up: Vec3;
  ty: number;
  asp: number;
  cas: Cascade[];
  /** axes of the light's view: across, up, towards the light */
  lx: Vec3;
  ly: Vec3;
  lz: Vec3;
  /** left, right, bottom, top and near planes, pointing inwards */
  planes: Vec4[];
}
/** Is a sphere at least partly inside the view? */
export function sees(V: FrameView, x: number, y: number, z: number, r: number) {
  for (let k = 0; k < 5; k++) {
    const p = V.planes[k];
    if (p[0] * x + p[1] * y + p[2] * z + p[3] < -r) return false;
  }
  return true;
}
