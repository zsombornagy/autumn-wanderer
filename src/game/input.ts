// What the player can do, independent of keys, buttons or touch (main.ts and touch.ts map those to actions)
import { lerp, sstep, type Vec2 } from '../math.js';
import { RUN, WALK } from './motion.js';

/** Held down: moving, running, gliding (jump), turning the clock (earlier, later). Pressed once: the rest, and jump and roll */
export type Action =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'run'
  | 'jump'
  | 'roll'
  | 'earlier'
  | 'later'
  | 'nextTime'
  | 'night'
  | 'weather'
  | 'clock'
  | 'lightning'
  | 'view'
  | 'viewBack'
  | 'viewFinal'
  | 'tour';

/** Wanted velocity [x, z] from the held actions or a thumb stick (-1..1 on each axis), relative to where the camera looks. A stick pushed to its edge runs.
 *  speed, if given, replaces the speed (the test page walks this way) */
export function steer(held: ReadonlySet<Action>, stick: Vec2 | null, yaw: number, speed = 0): Vec2 {
  const has = (k: Action) => +held.has(k),
    f = has('forward') - has('back'),
    r = has('right') - has('left'),
    c = Math.cos(yaw),
    s = Math.sin(yaw),
    k = Math.hypot(f, r),
    st = k ? null : stick,
    m = st ? Math.min(1, Math.hypot(st[0], st[1])) : 0;
  const v = speed || (k ? (held.has('run') ? RUN : WALK) : m > 0.12 ? lerp(WALK * Math.min(1, m / 0.6), RUN, sstep(0.82, 0.98, m)) : 0);
  const [F, R] = k ? [f / k, r / k] : st && m > 0.12 ? [st[1] / Math.hypot(st[0], st[1]), st[0] / Math.hypot(st[0], st[1])] : [1, 0];
  return [(s * F + c * R) * v, (-c * F + s * R) * v];
}
