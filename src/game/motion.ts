// How the characters move: gait, jumping, gliding and rolling. Shared by the movement (character.ts) and the animation (pose.ts)
import { lerp, sat } from '../math.js';

/** Walking and running speed of the wanderer, m/s */
export const WALK = 2.1,
  RUN = 6.8;
/** Length of a full gait cycle, two steps: a walk at 2.1 m/s takes about 150 steps a minute, unhurried. Runners mostly lengthen their stride to go faster: about 2.5 m at a jog, 3.35 m at a sprint */
export const stride = (v: number, run: number) => lerp(lerp(0.62, 1.66, sat(v / 2)), lerp(2.5, 3.35, sat((v - 3) / 2.6)), run);
/** Jumping: gravity (a little more than real, so that jumps feel quick), take-off speed standing and running, crouch before take-off */
export const GRAVITY = 17,
  LIFT = 4.7,
  LIFT_RUN = 4.4,
  CROUCH = 0.15,
  CROUCH_RUN = 0.04;
/** From the feet to the top of the head (with the hat), m: how close a jump can come to a ceiling */
export const HEAD = 1.75;
/** Gliding on the cape: steady sink rate and forward speed, m/s, and how far the body tips forward, radians */
export const SINK = 1.7,
  GLIDE = 7.5,
  GLIDE_TILT = 1.2;
/** Rolling: how long a forward roll takes, s, and its speed, m/s */
export const ROLL = 0.72,
  ROLL_SPEED = 5.2;
