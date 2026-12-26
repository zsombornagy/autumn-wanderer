// The camera that follows the wanderer: over the shoulder, on a boom that shortens and lifts so that it never goes into the ground,
// a wall or a trunk, with a little handheld sway
import { add, clamp, damp, len, lerp, mad, mul, norm, sat, sstep, sub, type Vec3 } from '../math.js';
import type { Camera } from '../render/frame.js';
import type { Character } from './character.js';
import { STEP_UP, type Collision } from '../world/collision.js';

/** Over-the-shoulder camera on a boom. In order of priority:
 *  1. never closer than MARGIN to terrain, decks, rocks, trunks or walls
 *  2. small bumps lift it, so looking up from a low angle slides along the ground
 *  3. anything bigger shortens the boom at once, and the boom grows back slowly */
const MARGIN = 0.34;
export class CameraRig {
  yaw = 0.1;
  pitch = -0.045;
  /** how far the player wants the camera, and that eased: the wheel moves in notches, the camera does not */
  dist = 4.2;
  zoom = 4.2;
  focus: Vec3 = [0, 0, 0];
  boom = 4.2;
  lift = 0;
  t = 0;
  side = 0.6;
  /** 0 outdoors, 1 indoors or on a balcony, eased: a shorter boom there */
  inside = 0;
  /** how far the boom's root is raised over the head, indoors */
  rise = 0;
  goalSide = 0;
  goalRise = 0;
  reset(p: Vec3) {
    this.focus = add(p, [0, 1.45, 0]);
    this.boom = this.zoom = this.dist;
    this.lift = 0;
    this.rise = 0;
  }
  look(dx: number, dy: number) {
    this.yaw += dx * 0.0026;
    this.pitch = clamp(this.pitch - dy * 0.0026, -1.1, 0.75);
  }
  update(dt: number, hero: Character, world: Collision): Camera {
    this.t += dt;
    this.inside += (+hero.cramped - this.inside) * damp(2, dt);
    const zoomed = (this.dist - this.zoom) * damp(8, dt);
    this.zoom += zoomed;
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
    // what the boom looks for is a sphere cast: walls, rocks and the floors overhead, measured continuously, so that turning or walking
    // along a wall changes the distance smoothly rather than in notches; thin columns and trunks are let through (they pass in front).
    // Floors no higher than the head are ground: the boom lifts over those instead
    const ground = this.focus[1] - STEP_UP;
    // the shoulder offset: over the right shoulder, as far as there is room on that side
    const S = 0.62 * min(1, this.zoom / 4),
      want0 = lerp(this.zoom, 2.1, this.inside) + hero.speed * 0.12 + 1.6 * hero.glide,
      roomR = world.cast(this.focus, rt, S, MARGIN, ground),
      roomL = world.cast(this.focus, mul(rt, -1), S, MARGIN, ground);
    let goalSide = roomR,
      goalRise = 0;
    // indoors, where the boom is cut short (on a stair beside the opening above, the edge of the floor right behind the head), it may
    // move to the other shoulder or behind the head, or rise as high as is clear overhead whichever reaches furthest back and still sees
    // the wanderer; raised, it looks down. The choice holds unless another is clearly better
    if (this.inside > 0.01) {
      const reach = (side: number, r: number) => {
        const b0 = mad(this.focus, rt, side);
        if (r !== 0 && world.cast(b0, [0, Math.sign(r), 0], Math.abs(r), MARGIN, ground) < Math.abs(r)) return -1;
        const q = add(b0, [0, r, 0]),
          b = min(world.cast(q, [-fw[0], -fw[1], -fw[2]], want0, MARGIN, ground), want0),
          c = mad(q, fw, -b),
          to = sub(this.focus, c),
          l = len(to);
        if (l > 0.3 && world.cast(c, mul(to, 1 / l), l, 0.12, ground) < l - 0.3) return -1;
        return b - 0.9 * Math.abs(r) - 0.25 * (side < 0 ? 1 : side === 0 ? 0.5 : 0);
      };
      let best = -Infinity;
      for (const side of [roomR, 0, -roomL])
        for (const r of [0, 0.5, 1, -0.5]) {
          const v = reach(side, r) + (Math.abs(side - this.goalSide) < 0.05 && r === this.goalRise ? 0.3 : 0);
          if (v > best) {
            best = v;
            goalSide = side;
            goalRise = r;
          }
        }
    }
    this.goalSide = goalSide;
    this.goalRise = goalRise;
    // eased towards, but never further out than there is room: in at once against a wall
    this.side += (goalSide - this.side) * damp(this.inside > 0.01 ? 3 : 4, dt);
    this.side = clamp(this.side, -roomL, roomR);
    this.rise += (goalRise - this.rise) * damp(3, dt);
    const base = mad(this.focus, rt, this.side);
    // no higher than the floor overhead allows, nor lower than the one underfoot (the edge of an opening beside it does not count: that would
    // drop it at once)
    this.rise = clamp(
      this.rise,
      world.floorNear(base[0], base[2], ground) + MARGIN - base[1],
      world.ceiling(base[0], base[2], base[1] - 1) - MARGIN - base[1],
    );
    const root = add(base, [0, this.rise, 0]),
      back: Vec3 = [-fw[0], -fw[1], -fw[2]],
      want = want0,
      need = (p: Vec3) => world.floorNear(p[0], p[2], ground) + MARGIN + 0.02 - p[1],
      at = (k: number) => mad(root, fw, -k),
      risen = (k: number) => {
        const q = at(k);
        return lifted(q, need(q));
      };
    // hard: where the camera would touch; soft: where it would touch were the boom turned 17° either way (the way a corner comes at it, as
    // the view turns or the wanderer walks past), so that it slows into a wall rather than
    // stopping at it all at once; and out again no faster than 1.5 m/s. And where the land itself rises too high behind to slide up over
    let free = world.cast(root, back, want, MARGIN, ground);
    for (let k = 0.5; k <= free; k += 0.1)
      if (need(at(k)) > 1.1) {
        free = max(k - 0.1, 0.4);
        break;
      }
    const turned = (a: number): Vec3 => [back[0] * cos(a) - back[2] * sin(a), back[1], back[0] * sin(a) + back[2] * cos(a)],
      soft = min(
        free,
        min(world.cast(root, turned(0.3), want, MARGIN, ground), world.cast(root, turned(-0.3), want, MARGIN, ground)) + 0.3,
      );
    // zooming out moves it as fast as zooming in; the slow way out below is for coming away from a wall
    if (zoomed > 0 && this.boom < soft) this.boom = min(this.boom + zoomed * (1 - this.inside), soft);
    this.boom =
      soft < this.boom
        ? min(max(soft, this.boom - 6 * dt), free)
        : min(this.boom + (soft - this.boom) * damp(2.6, dt), this.boom + 1.5 * dt);
    let p = at(this.boom);
    const n = max(need(p), 0);
    this.lift += (n - this.lift) * damp(n > this.lift ? 14 : 5, dt); // the floor clamp below keeps it out of the ground meanwhile
    p[1] += this.lift;
    if (this.inside < 0.5 && world.blocked(p, MARGIN - 0.06)) {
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
    // under the floor overhead, and above the one underfoot
    p[1] = min(p[1], world.ceiling(p[0], p[2], this.focus[1] - 2.2) - MARGIN);
    p[1] = max(p[1], world.floorNear(p[0], p[2], ground) + MARGIN - 0.02);
    // looking at the head from a raised root: down by as much
    const view = Math.abs(this.rise) > 0.01 ? norm(add(mul(fw, max(this.boom, 2)), [0, -this.rise, 0])) : fw; // tilted gently, even close in
    return { pos: p, fwd: view, fov: (lerp(50, 57, sstep(2.5, 5.5, hero.speed)) * Math.PI) / 180, focus: this.boom, dof: 0.1 };
  }
}
