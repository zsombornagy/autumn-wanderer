// The camera that follows the wanderer: over the shoulder, on a boom that shortens and lifts so that it never goes into the ground,
// a wall or a trunk, with a little handheld sway
import { add, clamp, damp, len, lerp, mad, sat, sstep, sub, type Vec3 } from '../math.js';
import type { Camera } from '../render/frame.js';
import type { Character } from './character.js';
import type { Collision } from '../world/collision.js';

/** Over-the-shoulder camera on a boom. In order of priority:
 *  1. never closer than MARGIN to terrain, decks, rocks, trunks or walls
 *  2. small bumps lift it, so looking up from a low angle slides along the ground
 *  3. anything bigger shortens the boom at once, and the boom grows back slowly */
const MARGIN = 0.34;
export class CameraRig {
  yaw = 0.1;
  pitch = -0.045;
  dist = 4.2;
  focus: Vec3 = [0, 0, 0];
  boom = 4.2;
  lift = 0;
  t = 0;
  side = 0.6;
  reset(p: Vec3) {
    this.focus = add(p, [0, 1.45, 0]);
    this.boom = this.dist;
    this.lift = 0;
  }
  look(dx: number, dy: number) {
    this.yaw += dx * 0.0026;
    this.pitch = clamp(this.pitch - dy * 0.0026, -1.1, 0.75);
  }
  update(dt: number, hero: Character, world: Collision): Camera {
    this.t += dt;
    const tgt = add(hero.pos, [0, 1.45, 0]),
      d = sub(tgt, this.focus);
    this.focus = len(d) > 8 ? tgt : mad(this.focus, d, damp(12, dt));
    // gliding, the camera rises behind the wanderer and looks down on it, over the trees rather than through them
    const { sin, cos, max, min } = Math,
      pitch = Math.max(-1.1, this.pitch - 0.32 * hero.glide),
      cp = cos(pitch),
      fw: Vec3 = [sin(this.yaw) * cp, sin(pitch), -cos(this.yaw) * cp],
      rt: Vec3 = [cos(this.yaw), 0, sin(this.yaw)],
      lifted = (q: Vec3, n: number): Vec3 => [q[0], q[1] + max(n, 0), q[2]];
    // the shoulder offset shrinks next to walls and trunks
    // found in 2 cm steps and slid in at up to 2.5 m/s, so that walking along a wall does not make it jump in notches
    let s = 0.62 * min(1, this.dist / 4);
    while (s > 0 && world.blocked(mad(this.focus, rt, s), MARGIN)) s -= 0.02;
    s = max(s, 0);
    this.side = s < this.side ? max(s, this.side - 2.5 * dt) : this.side + (s - this.side) * damp(4, dt);
    const root = mad(this.focus, rt, this.side),
      want = this.dist + hero.speed * 0.12 + 1.6 * hero.glide,
      need = (p: Vec3) => world.floorNear(p[0], p[2], this.focus[1]) + MARGIN - p[1], // floors overhead (a storey above) do not count
      at = (k: number) => mad(root, fw, -k),
      risen = (k: number) => {
        const q = at(k);
        return lifted(q, need(q));
      };
    let free = 0.5;
    for (let k = 0.5; k <= want; k += 0.1) {
      const q = at(k),
        n = need(q);
      if (n > 1.1 || world.blocked(lifted(q, n), MARGIN, false)) break;
      free = k;
    }
    for (let k = free + 0.02; k < Math.min(free + 0.1, want); k += 0.02) {
      const q = at(k),
        n = need(q);
      if (n > 1.1 || world.blocked(lifted(q, n), MARGIN, false)) break;
      free = k;
    } // then to 2 cm
    while (free > 0.6 && world.blocked(risen(free), MARGIN)) free -= 0.02;
    this.boom = free < this.boom ? free : this.boom + (free - this.boom) * damp(2.6, dt);
    let p = at(this.boom);
    const n = max(need(p), 0);
    this.lift = n > this.lift ? n : this.lift + (n - this.lift) * damp(5, dt);
    p[1] += this.lift;
    if (world.blocked(p, MARGIN - 0.06)) {
      // growing back may pass through a trunk: step over it, otherwise stay in front
      let found = false;
      for (let b = this.boom + 0.1; b < free + 0.1 && !found; b += 0.1)
        if (!world.blocked(risen(b), MARGIN - 0.06)) {
          this.boom = b;
          p = risen(b);
          found = true;
        }
      for (let b = this.boom - 0.1; b > 0 && !found; b -= 0.1)
        if (!world.blocked(risen(b), MARGIN - 0.06)) {
          this.boom = b;
          p = risen(b);
          found = true;
        }
    }
    const sway = 0.008 * (1 + sat(hero.speed / 5) * 2);
    p = add(p, [sin(this.t * 1.1) * sway, sin(this.t * 1.7 + 1) * sway, 0]);
    p[1] = max(p[1], world.floorNear(p[0], p[2], this.focus[1]) + MARGIN - 0.02);
    return { pos: p, fwd: fw, fov: (lerp(50, 57, sstep(2.5, 5.5, hero.speed)) * Math.PI) / 180, focus: this.boom, dof: 0.1 };
  }
}
