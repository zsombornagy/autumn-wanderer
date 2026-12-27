// A character of the valley, the wanderer or one of its people: where it is and how it moves (walking, running, jumping, gliding on the
// cape, rolling), driven by a wanted velocity. Its pose each frame comes from pose.ts, its cape from cape.ts
import { add, clamp, damp, lerp, len, mad, mul, norm, sstep, sub, transform, vnoise, wrapAngle } from '../math.js';
import { Cape, type Capsule } from './cape.js';
import { REST } from './body.js';
import { pose } from './pose.js';
import { CROUCH, CROUCH_RUN, GLIDE, GRAVITY, LIFT, LIFT_RUN, HEAD, ROLL, ROLL_SPEED, SINK, stride } from './motion.js';
import type { Environment } from './environment.js';
import type { Surface } from '../world/collision.js';
import type { Vec3 } from '../math.js';

/** Bones of the skeleton (body.ts) */
export const BONES = 24;

export class Character {
  heading = Math.PI;
  speed = 0;
  phase = 0;
  time = 0;
  /** bone matrices this frame, then last frame */
  readonly skin = new Float32Array(BONES * 32);
  /** the wanderer's cape; the people of the valley have none */
  readonly cape: Cape | null;
  pos: Vec3;
  slopeY: number;
  turn = 0;
  lastHeading = Math.PI;
  fade = 0;
  run = 0;
  accel = 0;
  lastSpeed = 0;
  gaze = 0;
  /** the wind is strong enough that a hand is wanted on the hat */
  holding = false;
  hatHold = 0;
  /** whether there is a hat to hold */
  hatted = true;
  /** set from outside: is it indoors, out of the wind? */
  indoors = false;
  /** set from outside: indoors or just outside, on a balcony or under the eaves: the camera keeps close */
  cramped = false;
  #out = 1;
  #lastGy = 0;
  bow = 0;
  side = 0;
  planted = [false, false];
  fresh = true;
  /** jump: time since the key (-1: none), in the air, vertical speed, airborne blend, crouch, landing impact, how much of a running leap, leading leg (1 left, -1 right) */
  prep = -1;
  flying = false;
  vy = 0;
  air = 0;
  crouch = 0;
  impact = 0;
  leap = 0;
  lead = 1;
  /** glide: jump held down (set by the game), gliding now, its blend, height of the feet above the ground */
  hold = false;
  gliding = false;
  glide = 0;
  height = 0;
  /** roll: time since it began (-1: none), and whether it still has to turn to the way the player steers */
  rollT = -1;
  rollTurn = false;

  /** bowing, 0..1 (people at a shrine) */
  pray = 0;
  /** how far the hips are lowered so that no planted leg overstretches: taken at once, given back gently; and this frame's dt */
  sink = 0;
  /** how far the hips are lowered or raised for the ground under the feet (pose.ts), eased */
  hipGround = 0;
  /** the slope of the way ahead, rise over run, eased: positive going up */
  climb = 0;
  /** steps are this much shorter on steep ground; and no two stretches of walking alike, the stride drifts a few per cent longer and
   *  shorter, the steps slower or quicker with it, so the speed stays the same. Slowly enough that a planted foot never visibly slides */
  get stepScale() {
    return (1 + 0.07 * vnoise(this.time * 0.45, 5.3, 1.9)) / (1 + 1.6 * Math.abs(this.climb));
  }
  /** and the way is taken more slowly, nearly as much slower as the steps are shorter, so the steps come only a little quicker on a stair
   *  than on the level, as real ones do (at a level speed the shorter steps went by at two and a half times the pace) */
  get slopeSlow() {
    return 1 / (1 + 1.5 * Math.abs(this.climb));
  }
  dt = 0;
  /** Put it in the world with teleport() once the ground exists. capeRate: cape simulation steps per second, or 0 for no cape */
  constructor(
    readonly world: Surface,
    capeRate = 0,
  ) {
    this.cape = capeRate ? new Cape(capeRate) : null;
    this.pos = [0, 0, 0];
    this.slopeY = 0;
  }
  /** y: about where the feet should be, to choose between floors above each other (the pagoda's storeys); otherwise the highest */
  teleport(x: number, z: number, heading: number, y = Infinity) {
    this.pos = [x, this.world.ground(x, z, y), z];
    this.slopeY = this.pos[1];
    this.heading = this.lastHeading = heading;
    this.speed = 0;
    this.turn = 0;
    this.fresh = true;
    this.prep = -1;
    this.flying = false;
    this.vy = 0;
    this.air = 0;
    this.crouch = 0;
    this.impact = 0;
    this.gliding = false;
    this.glide = 0;
    this.height = 0;
    this.rollT = -1;
  }
  jump() {
    if (!this.flying && this.prep < 0 && this.rollT < 0) this.prep = 0;
  }
  roll() {
    if (!this.flying && this.prep < 0 && this.rollT < 0) {
      this.rollT = 0;
      this.rollTurn = true;
    }
  }

  /** move: desired velocity [x, z]. lookYaw: where the player looks, the head follows */
  update(dt: number, move: [number, number], env: Environment, lookYaw: number | null) {
    const w = this.world,
      want = Math.hypot(move[0], move[1]);
    this.time += dt;
    // a roll turns at once to where the player steers, then hardly at all, and keeps its speed until it comes up
    if (this.rollT >= 0) {
      if (this.rollTurn) {
        if (want > 0.05) this.heading = this.lastHeading = Math.atan2(move[0], move[1]);
        this.speed = Math.max(this.speed, ROLL_SPEED * 0.8);
        this.rollTurn = false;
      }
      if ((this.rollT += dt) >= ROLL) this.rollT = -1;
    }
    const rolling = this.rollT >= 0 && this.rollT < ROLL * 0.8;
    const grip = this.flying ? (this.gliding ? 0.5 : 0.12) : rolling ? 0.15 : 1; // a jump steers only a little, a glide banks into turns
    if (want > 0.05) this.heading += wrapAngle(Math.atan2(move[0], move[1]) - this.heading) * damp(lerp(8, 5.5, this.run) * grip, dt);
    const goal = this.gliding ? GLIDE * (want > 0.05 ? 1 : 0.85) : rolling ? ROLL_SPEED : want * (this.flying ? 1 : this.slopeSlow); // a glide keeps going forward
    this.speed += (goal - this.speed) * damp(rolling ? 10 : (goal > this.speed ? 3.6 : 5.5) * grip, dt);
    const old = this.pos,
      np = mad(old, [Math.sin(this.heading), 0, Math.cos(this.heading)], this.speed * dt);
    w.collide(np, 0.3);
    // between two things too close together for the body, being pushed out of one puts it into the other: stay, rather than be thrown to and fro
    const free: Vec3 = [...np];
    w.collide(free, 0.3);
    if (Math.hypot(free[0] - np[0], free[2] - np[2]) > 0.004) {
      const back: Vec3 = [...old];
      w.collide(back, 0.3);
      if (Math.hypot(back[0] - old[0], back[2] - old[2]) < 0.02) [np[0], np[2]] = [old[0], old[2]];
    }
    const gy = w.under?.(np[0], np[2], old[1]) ?? w.ground(np[0], np[2], old[1]),
      span = Math.max(Math.hypot(np[0] - old[0], np[2] - old[2]), 1e-4);
    const deep = !this.flying && gy < -0.75 && gy < old[1],
      steep = this.flying ? gy > old[1] + 0.3 : (gy - old[1]) / span > 1.5 && gy - old[1] > 0.35,
      far = Math.hypot(np[0], np[2] + 60) > 620;
    if (deep || steep || far) {
      np[0] = old[0];
      np[2] = old[2];
      this.speed *= 0.5;
    }
    const real = dt > 0 ? Math.hypot(np[0] - old[0], np[2] - old[2]) / dt : 0;
    const lookAhead = mad(np, [Math.sin(this.heading), 0, Math.cos(this.heading)], this.speed * 0.8); // where it will be in a moment: room to glide is ahead, not below
    this.#jumpStep(dt, gy, w.ground(lookAhead[0], lookAhead[2], old[1]), w.ceiling?.(np[0], np[2], old[1]) ?? Infinity);
    const edge = this.#lastGy - gy > 0.3; // the ground fell away at once, not down a slope
    this.#lastGy = gy;
    if (!this.flying && edge && gy < this.slopeY - 0.5 && !this.fresh) {
      // off an edge (a balcony, a roof, a ledge): fall, rather than sink to the ground below in a moment, and a glide can open on the way
      this.flying = true;
      this.vy = 0;
      this.leap = 0;
      this.lead = this.planted[0] ? -1 : 1;
    }
    if (!this.flying) this.slopeY += (gy - this.slopeY) * damp(14, dt);
    this.pos = [np[0], this.slopeY, np[2]];
    const dh = wrapAngle(this.heading - this.lastHeading);
    this.lastHeading = this.heading;
    if (dt > 0) {
      this.turn += (dh / dt - this.turn) * damp(6, dt);
      this.accel += ((this.speed - this.lastSpeed) / dt - this.accel) * damp(6, dt);
    }
    this.lastSpeed = this.speed;

    // turning on the spot makes the feet step too
    const v = Math.max(Math.min(real, this.speed + 0.5), Math.min(0.75, Math.abs(this.turn) * 0.22));
    this.fade += (sstep(0.08, 0.85, v) - this.fade) * damp(8, dt);
    // the gait is chosen by the pace meant, not the slowed one: a run up a stair is still a run, with a runner's steps, only shorter
    const pace = v / this.slopeSlow;
    this.run = sstep(2.6, 4.6, pace);
    // how steep the way ahead is, up or down (a stair, a hillside): steps get shorter and land further forward going up, so the foot left
    // behind is never far below the hips (on a stair as steep as a ladder, a level stride would leave it three treads down)
    if (!this.flying) {
      const [sx, sz] = [Math.sin(this.heading) * 0.35, Math.cos(this.heading) * 0.35],
        y = this.pos[1],
        g = (w.ground(np[0] + sx, np[2] + sz, y) - w.ground(np[0] - sx, np[2] - sz, y)) / 0.7;
      this.climb += (clamp(g, -1.5, 1.5) - this.climb) * damp(6, dt);
    }
    if (!this.flying) {
      this.phase += (v / (stride(pace, this.run) * this.stepScale)) * dt;
      this.phase -= Math.floor(this.phase);
    }
    // slow layers: gaze, reaction to the weather
    let lk = 0;
    if (lookYaw !== null) {
      lk = wrapAngle(Math.PI - lookYaw - this.heading);
      lk = Math.abs(lk) > 2.2 ? 0 : clamp(lk, -0.75, 0.75);
    }
    this.gaze += (lk - this.gaze) * damp(3, dt);
    // indoors there is no wind to hold the hat against or lean into, and no rain
    this.#out += (+!this.indoors - this.#out) * damp(3, dt);
    const wx = env.now,
      out = this.#out,
      wind = mul(env.wind, out),
      gale = wx.wind * out;
    // the hand goes up to the hat or it does not: once there it stays until the wind has dropped, and never hovers halfway
    this.holding = this.hatted && gale > (this.holding ? 1.75 : 2.1);
    this.hatHold += (+this.holding - this.hatHold) * damp(2.2, dt);
    this.bow += (Math.max(wx.rain * 0.16 * out, this.pray * 0.45) + sstep(1.6, 2.6, gale) * 0.1 - this.bow) * damp(1.5, dt);
    const c = Math.cos(this.heading),
      s = Math.sin(this.heading),
      wl: Vec3 = [wind[0] * c - wind[2] * s, 0, wind[0] * s + wind[2] * c],
      l = len(wl),
      gust = 1 + 0.35 * vnoise(this.time * 0.8, 3, 5); // wind in the body frame
    this.side +=
      (clamp((wl[0] - (wl[0] / Math.max(l, 0.1)) * 3.4 * Math.min(1, l / 3.4)) * 0.03, -0.16, 0.16) * gust - this.side) * damp(3, dt);
    const brace = clamp(-wl[2] * 0.013 * sstep(1.5, 2.4, gale), -0.05, 0.14) * gust;

    this.dt = dt;
    this.skin.copyWithin(BONES * 16, 0, BONES * 16);
    pose(this, pace, brace);
    if (this.fresh) {
      this.skin.copyWithin(BONES * 16, 0, BONES * 16);
      this.fresh = false;
    }
    const cape = this.cape;
    if (!cape) return;
    cape.open = sstep(0.03, 0.7, this.glide);
    // rolled up on the back. In the air it already falls into shape, unseen, before the arms spread it
    if (cape.open <= 0 && !this.flying) {
      cape.ready = false;
      return;
    }
    const P = (b: number, q: Vec3) => transform(this.skin, b * 16, q),
      cap = (a: Vec3, b: Vec3, r: number): Capsule => [...a, ...b, r],
      limb = (a: number, b: number, r: number) => cap(P(a, REST[a]), P(a, REST[b]), r),
      // from the wrist on, as far again as a hand is long
      hand = (a: number, from: number, r: number) => cap(P(a, REST[a]), P(a, mad(REST[a], norm(sub(REST[a], REST[from])), 0.12)), r);
    const caps = [
      cap(P(0, [0, 0.95, 0]), P(1, [0, 1.15, 0]), 0.178),
      cap(P(1, [0, 1.15, 0]), P(2, [0, 1.36, -0.01]), 0.17),
      cap(P(2, [-0.15, 1.402, -0.012]), P(2, [0.15, 1.402, -0.012]), 0.082),
      limb(4, 5, 0.168),
      limb(5, 6, 0.168),
      limb(7, 8, 0.168),
      limb(8, 9, 0.168),
      limb(10, 11, 0.102),
      limb(11, 12, 0.115),
      limb(13, 14, 0.102),
      limb(14, 15, 0.115),
      hand(12, 11, 0.105),
      hand(15, 14, 0.105),
    ];
    if (dt > 0)
      cape.step(
        Math.min(dt, 0.05),
        this.skin,
        32,
        caps,
        wind,
        this.time,
        w.ground(this.pos[0], this.pos[2], this.pos[1]),
        9.81,
        this.#capePins(),
      );
  }

  /** While gliding the cape's front edges are held in the hands, a wing between the arms */
  #capePins() {
    return this.glide < 0.01
      ? undefined
      : {
          left: transform(this.skin, 12 * 16, add(REST[12], [0, -0.07, 0])),
          right: transform(this.skin, 15 * 16, add(REST[15], [0, -0.07, 0])),
          k: this.glide,
        };
  }

  /** Crouch, take-off, flight and landing. slopeY is the height of the feet in the air */
  #jumpStep(dt: number, gy: number, ahead: number, ceiling: number) {
    if (this.prep >= 0 && (this.prep += dt) >= lerp(CROUCH, CROUCH_RUN, this.run)) {
      this.prep = -1;
      this.flying = true;
      this.leap = sstep(0.2, 0.8, this.run);
      this.vy = lerp(LIFT, LIFT_RUN, this.leap);
      this.lead = this.planted[0] ? -1 : 1; // the foot on the ground pushes off, the other leads
    }
    if (this.flying) {
      // held down, the cape opens once there is room below it, at least 1.2 m here or a moment ahead. Over deep water it always does, and levels out a metre above it until there is land to come down on
      const wet = gy < -0.75;
      this.gliding = (this.hold || wet) && (this.gliding || (this.vy < 0.5 && (wet || this.slopeY - Math.min(gy, ahead) > 1.2)));
      if (this.gliding) {
        this.vy += (-SINK * (wet ? sstep(0.9, 2.2, this.slopeY) : 1) - this.vy) * damp(4, dt);
        this.slopeY += this.vy * dt;
      } else {
        this.slopeY += this.vy * dt - (GRAVITY * dt * dt) / 2;
        this.vy -= GRAVITY * dt;
      }
      if (this.slopeY + HEAD > ceiling) {
        // the head meets the floor above: no further up
        this.slopeY = Math.max(ceiling - HEAD, gy);
        this.vy = Math.min(this.vy, 0);
      }
      this.height = this.slopeY - gy;
      if (this.vy <= 0 && this.slopeY <= gy) {
        this.flying = false;
        this.gliding = false;
        this.height = 0;
        this.impact = Math.max(this.impact, clamp(-this.vy / 7, 0.35, 1));
        this.slopeY = gy;
        this.phase = this.lead > 0 ? 0.02 : 0.52; // a running landing goes on with the leading foot
      }
    }
    this.air += (+this.flying - this.air) * damp(16, dt);
    this.glide += (+this.gliding - this.glide) * damp(this.gliding ? 4 : 7, dt);
    this.impact *= Math.exp(-dt * 4.5);
    const want = Math.max(
      this.prep >= 0 ? sstep(0, lerp(CROUCH, CROUCH_RUN, this.run), this.prep) * lerp(1, 0.35, this.run) : 0,
      this.impact * lerp(1, 0.6, this.leap),
    );
    this.crouch += (want - this.crouch) * damp(want > this.crouch || this.flying ? 30 : 9, dt); // the legs push off at once
  }
}
