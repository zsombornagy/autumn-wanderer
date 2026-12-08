// The wanderer: locomotion and fully procedural animation. There are no keyframes:
// feet are planted by a gait function, legs and arms are solved with two-bone IK
import { UP, add, clamp, cross, damp, dot, fromTo, len, lerp, mad, mix3, mul, norm, qchain, qmul, qrot, quat, sat, slerp, sstep, sub, transform, vnoise, wrapAngle, writeRigid } from '../math.js';
import { Cape, type Capsule } from './cape.js';
import { REST, SWORD } from './body.js';
import type { Environment } from './environment.js';
import type { World } from '../world/world.js';
import type { Quat, Vec3 } from '../math.js';

/** A foot in the body frame: position, toe pitch, and how firmly it stands (1 planted, 0 swinging) */
interface Foot { p: Vec3; pitch: number; planted: number }
/** A footprint: world position and the heading at the time */
export type Step = [number, number, number, number];

const BONES = 24, MAX_STEPS = 48, TAU = 2 * Math.PI, X: Vec3 = [1, 0, 0], Z: Vec3 = [0, 0, 1];
const off = (a: number, b: number) => sub(REST[a], REST[b]), rx = (a: number) => quat(a, X), ry = (a: number) => quat(a, UP), rz = (a: number) => quat(a, Z);
const THIGH = len(off(5, 4)), SHIN = len(off(6, 5));
/** The middle of the right palm in the rest pose, where it holds the sword */
const PALM: Vec3 = [-0.337, 0.875, 0.04];

/** Returns joint and end position. Close to full reach the target is eased in, which avoids knee snapping */
function ik(a: Vec3, target: Vec3, l1: number, l2: number, pole: Vec3): [joint: Vec3, end: Vec3] {
  const v = sub(target, a), D = len(v), full = l1 + l2, soft = full * 0.955, rest = full * 0.998 - soft, L = D > soft ? soft + rest * (1 - Math.exp(-(D - soft) / rest)) : D, d = mul(v, 1 / Math.max(D, 1e-5));
  const ca = (l1 * l1 + L * L - l2 * l2) / (2 * l1 * L), sa = Math.sqrt(Math.max(0, 1 - ca * ca)), pn = norm(mad(pole, d, -dot(pole, d)));
  return [add(mad(a, d, l1 * ca), mul(pn, l1 * sa)), mad(a, d, L)];
}
/** Length of one full cycle (two steps) */
/** Length of a full gait cycle, two steps. Runners mostly lengthen their stride to go faster: about 2.5 m at a jog, 3.35 m at a sprint */
const stride = (v: number, run: number) => lerp(lerp(0.62, 1.5, sat(v / 1.75)), lerp(2.5, 3.35, sat((v - 3) / 2.6)), run);
/** Jumping: gravity (a little more than real, so that jumps feel quick), take-off speed standing and running, crouch before take-off */
const GRAVITY = 17, LIFT = 4.7, LIFT_RUN = 4.4, CROUCH = 0.15, CROUCH_RUN = 0.04;
/** Gliding on the cape: steady sink rate and forward speed, m/s, and how far the body tips forward, radians */
const SINK = 1.7, GLIDE = 7.5, GLIDE_TILT = 1.2;
/** Rolling: how long a forward roll takes, s, and its speed, m/s */
const ROLL = 0.72, ROLL_SPEED = 5.2;
/** Sword: drawing it out of the scabbard, the wind-up, the cut itself and the recovery, s; idle time before it goes back, and sheathing */
const DRAW = 0.22, WIND = 0.1, CUT = 0.16, RECOVER = 0.3, SHEATHE_AFTER = 2.8, SHEATHE = 0.55;
/** How long a point of the sword's trail lasts, s */
export const TRAIL = 0.15;
/** Each cut is an arc of the right hand around the chest, through three directions (body frame: x the body's left, z forward).
 *  The blade points outwards along the radius and its edge leads; each ends out to the side, where it can be seen from behind, and holds there a moment. 0 is the draw cut out of the scabbard; then 1, 2, 3 in turn */
const CUTS: Vec3[][] = [[[0.8, -0.45, 0.4], [0, -0.1, 1], [-0.95, 0.2, 0.15]], [[-0.6, 0.7, 0.4], [0, 0.15, 1], [0.75, -0.6, 0.15]],
  [[-0.9, 0, 0.35], [0, -0.05, 1], [0.95, -0.15, 0.15]], [[0.65, -0.6, 0.45], [0, 0, 1], [-0.7, 0.7, 0.15]]].map(c => c.map(v => norm(v)));
/** Where the right hand holds the sword: the palm, which way the blade points, its edge, how much the arm follows (k), and whether it is in hand */
interface Grip { palm: Vec3; b: Vec3; e: Vec3; k: number; held: boolean }
/** The rotation taking a1 to b1, and a2 as close as it can to b2 */
function align(a1: Vec3, a2: Vec3, b1: Vec3, b2: Vec3): Quat {
  const n = norm(b1), q1 = fromTo(norm(a1), n), flat = (v: Vec3) => norm(mad(v, n, -dot(v, n))), x = flat(qrot(q1, a2)), y = flat(b2);
  return qmul(quat(Math.atan2(dot(cross(x, y), n), dot(x, y)), n), q1);
}
const blend = (a: Grip, b: Grip, t: number): Grip => {
  const bb = norm(mix3(a.b, b.b, t)), e = norm(mad(mix3(a.e, b.e, t), bb, -dot(mix3(a.e, b.e, t), bb)));
  return { palm: mix3(a.palm, b.palm, t), b: bb, e, k: lerp(a.k, b.k, t), held: t < 0.5 ? a.held : b.held };
};

export class Hero {
  heading = Math.PI; speed = 0; phase = 0; time = 0; steps: Step[] = [];
  /** bone matrices this frame, then last frame */
  readonly skin = new Float32Array(BONES * 32);
  readonly cape: Cape;
  pos: Vec3; slopeY: number;
  turn = 0; lastHeading = Math.PI; fade = 0; run = 0; accel = 0; lastSpeed = 0; gaze = 0; hatHold = 0; bow = 0; side = 0; planted = [false, false]; fresh = true;
  /** jump: time since the key (-1: none), in the air, vertical speed, airborne blend, crouch, landing impact, how much of a running leap, leading leg (1 left, -1 right) */
  prep = -1; flying = false; vy = 0; air = 0; crouch = 0; impact = 0; leap = 0; lead = 1;
  /** glide: jump held down (set by the game), gliding now, its blend, height of the feet above the ground */
  hold = false; gliding = false; glide = 0; height = 0;
  /** roll: time since it began (-1: none), and whether it still has to turn to the way the player steers */
  rollT = -1; rollTurn = false;
  /** sword: what it is doing and for how long, which cut, whether it is out, another cut asked for, time since the last one, the grip last frame */
  act: 'none' | 'draw' | 'cut' | 'sheathe' = 'none'; actT = 0; cut = 0; drawn = false; queued = false; idle = 0; grip: Grip = { palm: [0, 1, 0], b: [0, 0, 1], e: [0, -1, 0], k: 0, held: false }; from = this.grip;
  /** the blade during a cut, for its trail: [base xyz, tip xyz, time] samples, newest last */
  trail: number[][] = [];

  /** Put it in the world with teleport() once the ground exists */
  constructor(readonly world: World, capeRate: number) { this.cape = new Cape(capeRate); this.pos = [0, 0, 0]; this.slopeY = 0; }
  teleport(x: number, z: number, heading: number) { this.pos = [x, this.world.ground(x, z), z]; this.slopeY = this.pos[1]; this.heading = this.lastHeading = heading; this.speed = 0; this.turn = 0; this.steps = []; this.fresh = true; this.prep = -1; this.flying = false; this.vy = 0; this.air = 0; this.crouch = 0; this.impact = 0; this.gliding = false; this.glide = 0; this.height = 0; this.rollT = -1; this.act = 'none'; this.drawn = false; this.queued = false; this.grip.k = 0; this.grip.held = false; this.trail = []; }
  jump() { if (!this.flying && this.prep < 0 && this.rollT < 0) this.prep = 0; }
  roll() { if (!this.flying && this.prep < 0 && this.rollT < 0) { this.rollT = 0; this.rollTurn = true; } }
  /** A cut: the first draws the sword with it, more presses chain cuts. Not in the air or in a roll */
  slash() {
    if (this.flying || this.rollT >= 0) return;
    if (this.act === 'none') this.#start(this.drawn ? 'cut' : 'draw'); else this.queued = true;
  }
  #start(act: 'draw' | 'cut' | 'sheathe') { this.from = this.grip; this.act = act; this.actT = 0; this.queued = false; if (act === 'draw') this.cut = 0; else if (act === 'cut') this.cut = this.cut % 3 + 1; if (act !== 'sheathe') this.drawn = true; }
  /** The sword's timeline: chained cuts start as soon as the one before has struck, an idle sword goes back into its scabbard */
  #swordStep(dt: number) {
    this.actT += dt; const t = this.actT, len = this.act === 'draw' ? DRAW + 0.05 + CUT + RECOVER : this.act === 'cut' ? WIND + CUT + RECOVER : SHEATHE, struck = len - RECOVER + 0.06;
    if ((this.act === 'draw' || this.act === 'cut') && this.queued && t >= struck) this.#start('cut');
    else if (this.act !== 'none' && t >= len) { if (this.act === 'sheathe') this.drawn = false; this.act = 'none'; this.idle = 0; if (this.queued) this.#start(this.drawn ? 'cut' : 'draw'); }
    else if (this.act === 'none' && this.drawn && (this.idle += dt) > SHEATHE_AFTER && !this.flying && this.rollT < 0) this.#start('sheathe');
  }
  /** The right hand's grip this frame, in the body frame: keyframes, eased, between the scabbard (S), the blade just out of it (O),
   *  the arcs of the cuts and the guard, held out in front (G). hip and qP place the scabbard */
  #gripPose(hip: Vec3, qP: Quat): Grip {
    const S: Grip = { palm: add(hip, qrot(qP, sub(SWORD.grip, REST[0]))), b: qrot(qP, SWORD.dir), e: qrot(qP, SWORD.edge), k: 1, held: true };
    const O: Grip = { ...S, palm: mad(S.palm, S.b, -0.6) }, G: Grip = { palm: add(hip, [-0.1, 0.1, 0.42]), b: norm([0.08, 0.42, 0.9]), e: norm([0, -0.9, 0.42]), k: 1, held: true };
    const C = add(hip, [-0.06, 0.32, 0.14]), arc = (c: number, u: number): Grip => {
      const [a, m, z] = CUTS[c], dir = (v: number) => v < 0.5 ? norm(mix3(a, m, v * 2)) : norm(mix3(m, z, v * 2 - 1)), r = dir(u), e = sub(dir(Math.min(1, u + 0.02)), dir(Math.max(0, u - 0.02)));
      return { palm: mad(C, r, 0.48), b: r, e: norm(mad(e, r, -dot(e, r))), k: 1, held: true };
    };
    const go = (a: Grip, b: Grip) => (f: number) => blend(a, b, f), from = this.from, c = this.cut;
    const keys: [number, (f: number) => Grip, boolean][] = this.act === 'draw' ? [[0.1, go(from, S), false], [0.12, go(S, O), true], [0.05, go(O, arc(0, 0)), true], [CUT, f => arc(0, f), true], [RECOVER, f => blend(arc(0, 1), G, sstep(0.3, 1, f)), true]]
      : this.act === 'cut' ? [[WIND, go(from, arc(c, 0)), true], [CUT, f => arc(c, f), true], [RECOVER, f => blend(arc(c, 1), G, sstep(0.3, 1, f)), true]]
      : this.act === 'sheathe' ? [[0.2, go(from, O), true], [0.2, go(O, S), true], [0.15, go(S, { ...S, k: 0 }), false]]
      : [[1, () => this.drawn ? G : { ...S, k: 0, held: false }, this.drawn]];
    let t = this.actT, g = keys[keys.length - 1][1](1), held = keys[keys.length - 1][2];
    for (const [d, f, h] of keys) { if (t < d) { g = f(sstep(0, 1, t / d)); held = h; break; } t -= d; }
    return this.grip = { ...g, held };
  }
  /** True while a cut is under way: the wanderer slows down to strike */
  get striking() { return this.act === 'draw' || this.act === 'cut' && this.actT < WIND + CUT + 0.1; }

  /** move: desired velocity [x, z]. lookYaw: where the player looks, the head follows */
  update(dt: number, move: [number, number], env: Environment, lookYaw: number | null) {
    const w = this.world, want = Math.hypot(move[0], move[1]); this.time += dt;
    // a roll turns at once to where the player steers, then hardly at all, and keeps its speed until it comes up
    if (this.rollT >= 0) {
      if (this.rollTurn) { if (want > 0.05) this.heading = this.lastHeading = Math.atan2(move[0], move[1]); this.speed = Math.max(this.speed, ROLL_SPEED * 0.8); this.rollTurn = false; }
      if ((this.rollT += dt) >= ROLL) this.rollT = -1;
    }
    this.#swordStep(dt);
    const rolling = this.rollT >= 0 && this.rollT < ROLL * 0.8;
    const grip = this.flying ? (this.gliding ? 0.5 : 0.12) : rolling ? 0.15 : 1;             // a jump steers only a little, a glide banks into turns
    if (want > 0.05) this.heading += wrapAngle(Math.atan2(move[0], move[1]) - this.heading) * damp(lerp(8, 5.5, this.run) * grip, dt);
    const goal = this.gliding ? GLIDE * (want > 0.05 ? 1 : 0.85) : rolling ? ROLL_SPEED : this.striking ? Math.min(want, 1.2) : want;      // a glide keeps going forward, a cut slows to a step
    this.speed += (goal - this.speed) * damp(rolling ? 10 : (goal > this.speed ? 3.6 : 5.5) * grip, dt);
    const old = this.pos, np = mad(old, [Math.sin(this.heading), 0, Math.cos(this.heading)], this.speed * dt); w.collide(np, 0.3);
    const gy = w.ground(np[0], np[2]), span = Math.max(Math.hypot(np[0] - old[0], np[2] - old[2]), 1e-4);
    const deep = !this.flying && gy < -0.75 && gy < old[1], steep = this.flying ? gy > old[1] + 0.3 : (gy - old[1]) / span > 1.5 && gy - old[1] > 0.35, far = Math.hypot(np[0], np[2] + 60) > 620;
    if (deep || steep || far) { np[0] = old[0]; np[2] = old[2]; this.speed *= 0.5; }
    const real = dt > 0 ? Math.hypot(np[0] - old[0], np[2] - old[2]) / dt : 0;
    const lookAhead = mad(np, [Math.sin(this.heading), 0, Math.cos(this.heading)], this.speed * 0.8);       // where it will be in a moment: room to glide is ahead, not below
    this.#jumpStep(dt, w.ground(np[0], np[2]), w.ground(lookAhead[0], lookAhead[2]));
    if (!this.flying) this.slopeY += (gy - this.slopeY) * damp(14, dt); this.pos = [np[0], this.slopeY, np[2]];
    const dh = wrapAngle(this.heading - this.lastHeading); this.lastHeading = this.heading;
    if (dt > 0) { this.turn += (dh / dt - this.turn) * damp(6, dt); this.accel += ((this.speed - this.lastSpeed) / dt - this.accel) * damp(6, dt); } this.lastSpeed = this.speed;

    // turning on the spot makes the feet step too
    const v = Math.max(Math.min(real, this.speed + 0.5), Math.min(0.75, Math.abs(this.turn) * 0.22)); this.fade += (sstep(0.08, 0.85, v) - this.fade) * damp(8, dt); this.run = sstep(2.6, 4.6, v);
    if (!this.flying) { this.phase += v / stride(v, this.run) * dt; this.phase -= Math.floor(this.phase); }
    // slow layers: gaze, reaction to the weather
    let lk = 0; if (lookYaw !== null) { lk = wrapAngle(Math.PI - lookYaw - this.heading); lk = Math.abs(lk) > 2.2 ? 0 : clamp(lk, -0.75, 0.75); } this.gaze += (lk - this.gaze) * damp(3, dt);
    const wx = env.now, wind = env.wind; this.hatHold += (sstep(1.8, 2.3, wx.wind) - this.hatHold) * damp(2.2, dt); this.bow += (Math.max(wx.rain * 0.16, wx.snow * 0.14) + sstep(1.6, 2.6, wx.wind) * 0.1 - this.bow) * damp(1.5, dt);
    const c = Math.cos(this.heading), s = Math.sin(this.heading), wl: Vec3 = [wind[0] * c - wind[2] * s, 0, wind[0] * s + wind[2] * c], l = len(wl), gust = 1 + 0.35 * vnoise(this.time * 0.8, 3, 5);      // wind in the body frame
    this.side += (clamp((wl[0] - wl[0] / Math.max(l, 0.1) * 3.4 * Math.min(1, l / 3.4)) * 0.03, -0.16, 0.16) * gust - this.side) * damp(3, dt);
    const brace = clamp(-wl[2] * 0.013 * sstep(1.5, 2.4, wx.wind), -0.05, 0.14) * gust;

    this.skin.copyWithin(BONES * 16, 0, BONES * 16); this.#pose(v, brace); if (this.fresh) { this.skin.copyWithin(BONES * 16, 0, BONES * 16); this.fresh = false; }
    const P = (b: number, q: Vec3) => transform(this.skin, b * 16, q), cap = (a: Vec3, b: Vec3, r: number): Capsule => [...a, ...b, r], limb = (a: number, b: number, r: number) => cap(P(a, REST[a]), P(a, REST[b]), r);
    const caps = [cap(P(0, [0, 0.95, 0]), P(1, [0, 1.15, 0]), 0.178), cap(P(1, [0, 1.15, 0]), P(2, [0, 1.36, -0.01]), 0.17), cap(P(2, [-0.15, 1.402, -0.012]), P(2, [0.15, 1.402, -0.012]), 0.082),
      limb(4, 5, 0.168), limb(5, 6, 0.168), limb(7, 8, 0.168), limb(8, 9, 0.168), limb(10, 11, 0.102), limb(11, 12, 0.102), limb(13, 14, 0.102), limb(14, 15, 0.102),
      cap(P(0, [0.185, 1.045, 0.1]), P(0, [0.31, 0.64, -0.42]), 0.055), cap(P(0, [0.175, 1.075, 0.12]), P(0, [0.28, 0.82, -0.2]), 0.055)];
    if (dt > 0) this.cape.step(Math.min(dt, 0.05), this.skin, 32, caps, wind, this.time, w.ground(this.pos[0], this.pos[2]), this.flying ? lerp(GRAVITY, 9.81, this.glide) : 9.81, this.#capePins(), this.rollT < 0 ? 0 : 0.85 * sstep(0, 0.12, this.rollT / ROLL) * (1 - sstep(0.8, 1, this.rollT / ROLL)));      // in a jump the cloth falls with the body
  }

  /** While gliding the cape's front edges are held in the hands, a wing between the arms */
  #capePins() { return this.glide < 0.01 ? undefined : { left: transform(this.skin, 12 * 16, add(REST[12], [0, -0.07, 0])), right: transform(this.skin, 15 * 16, add(REST[15], [0, -0.07, 0])), k: this.glide }; }

  /** Crouch, take-off, flight and landing. slopeY is the height of the feet in the air */
  #jumpStep(dt: number, gy: number, ahead: number) {
    if (this.prep >= 0 && (this.prep += dt) >= lerp(CROUCH, CROUCH_RUN, this.run)) {
      this.prep = -1; this.flying = true; this.leap = sstep(0.2, 0.8, this.run); this.vy = lerp(LIFT, LIFT_RUN, this.leap);
      this.lead = this.planted[0] ? -1 : 1;                                                       // the foot on the ground pushes off, the other leads
    }
    if (this.flying) {
      // held down, the cape opens once there is room below it, at least 1.2 m here or a moment ahead. Over deep water it always does, and levels out a metre above it until there is land to come down on
      const wet = gy < -0.75; this.gliding = (this.hold || wet) && (this.gliding || this.vy < 0.5 && (wet || this.slopeY - Math.min(gy, ahead) > 1.2));
      if (this.gliding) { this.vy += (-SINK * (wet ? sstep(0.9, 2.2, this.slopeY) : 1) - this.vy) * damp(4, dt); this.slopeY += this.vy * dt; }
      else { this.slopeY += this.vy * dt - GRAVITY * dt * dt / 2; this.vy -= GRAVITY * dt; }
      this.height = this.slopeY - gy;
      if (this.vy <= 0 && this.slopeY <= gy) {
        this.flying = false; this.gliding = false; this.height = 0; this.impact = Math.max(this.impact, clamp(-this.vy / 7, 0.35, 1)); this.slopeY = gy;
        this.phase = this.lead > 0 ? 0.02 : 0.52;                                                // a running landing goes on with the leading foot
        const qH = ry(this.heading); for (const s of [1, -1]) this.steps.push([...add(this.pos, qrot(qH, [s * 0.1, 0, s === this.lead ? 0.12 : -0.1])), this.heading]);
        while (this.steps.length > MAX_STEPS) this.steps.shift();
      }
    }
    this.air += (+this.flying - this.air) * damp(16, dt);
    this.glide += (+this.gliding - this.glide) * damp(this.gliding ? 4 : 7, dt);
    this.impact *= Math.exp(-dt * 4.5);
    const want = Math.max(this.prep >= 0 ? sstep(0, lerp(CROUCH, CROUCH_RUN, this.run), this.prep) * lerp(1, 0.35, this.run) : 0, this.impact * lerp(1, 0.6, this.leap));
    this.crouch += (want - this.crouch) * damp(want > this.crouch || this.flying ? 30 : 9, dt);                    // the legs push off at once
  }

  /** Foot path in the body frame. During stance it moves back at exactly walking speed, so it never slides. A fast walk lands the foot a little
   *  further back, within the leg's reach, or the hips would have to drop into every step */
  #foot(ph0: number, s: number, v: number): Foot {
    const { run, fade } = this, ph = ph0 - Math.floor(ph0), duty = lerp(0.61, 0.28, run), sl = stride(v, run) * duty, z0 = sl * lerp(lerp(0.42, 0.37, sstep(1.75, 2.8, v)), 0.36, run), z1 = z0 - sl, strike = lerp(-0.34, -0.12, run), lift = lerp(0.92, 1.1, run);
    let z: number, y = 0, pitch: number, pl = 1;
    if (ph < duty) { const t = ph / duty; z = lerp(z0, z1, t); pitch = strike * (1 - sstep(0, 0.16, t)) + lift * lerp(sstep(0.5, 1.02, t) ** 1.35, Math.max(0, (t - 0.4) / 0.6) ** 1.2, run); }   // a runner's heel is still rising as the toe leaves
    else {
      // walking: a low arc. Running: the foot carries on back after push-off while the heel folds up, the knee drives forward,
      // and the foot reaches past its landing spot and sweeps back to meet the ground nearly at rest
      const t = (ph - duty) / (1 - duty), m = -sl / duty * (1 - duty) * lerp(0.75, 1, run), t2 = t * t, t3 = t2 * t; pl = 0;
      z = (2 * t3 - 3 * t2 + 1) * z1 + (t3 - 2 * t2 + t) * m + (3 * t2 - 2 * t3) * z0 + (t3 - t2) * m;                        // leaves and meets the ground at (nearly) its speed
      const early = (k: number) => 1 - (1 - t) ** k;                                                                          // fast at first, but never a jump
      const walkY = 0.045 * Math.max(0, Math.sin(Math.PI * t ** 0.85)) ** 1.2, runY = 0.48 * Math.sin(Math.PI * early(1.9)) ** 1.6 + 0.1 * Math.sin(Math.PI * t) ** 0.8 * sstep(0.3, 0.65, t);
      y = lerp(walkY, runY, run); pitch = lerp(lift + 0.6 * run * Math.sin(Math.PI * early(1.6)), strike, sstep(lerp(0.08, 0.45, run), 0.92, t));
    }
    const w = lerp(0.105, lerp(0.078, 0.045, run), fade); return { p: [s * w, y * fade, z * fade + (1 - fade) * (s > 0 ? 0.055 : -0.045)], pitch: pitch * fade, planted: Math.max(pl, 1 - fade) };
  }

  #pose(v: number, brace: number) {
    const { run, phase, time, turn, gaze, world: w, pos } = this, { sin, cos, max, min } = Math, qH = ry(this.heading), amp = this.fade, idle = 1 - amp, duty = lerp(0.61, 0.27, run);
    const breath = sin(time * 1.55) * lerp(1, 1.6, run), shift = sin(time * 0.42) * idle, fL = this.#foot(phase, 1, v), fR = this.#foot(phase + 0.5, -1, v);
    const { air, crouch, leap, lead } = this, ground = 1 - air;
    const gnd = (p: Vec3, dz = 0) => { const q = add(pos, qrot(qH, [p[0], 0, p[2] + dz])); return clamp(w.ground(q[0], q[2]) - pos[1], -0.4, 0.4) * ground; }, gL = gnd(fL.p), gR = gnd(fR.p); fL.p[1] += gL; fR.p[1] += gR;
    // in the air: knees tuck at the top of the arc and the feet reach for the ground before landing. A running leap splits the legs
    const tuck = this.flying ? 1 - (this.vy / lerp(LIFT, LIFT_RUN, leap)) ** 2 : 0;
    if (air > 0.001) for (const [f, s] of [[fL, 1], [fR, -1]] as const) {
      const front = s === lead, standing: Foot = { p: [s * 0.1, 0.06 + 0.3 * tuck, 0.06 + 0.06 * tuck], pitch: 0.45 - 0.5 * tuck, planted: 0 };
      const leaping: Foot = front ? { p: [s * 0.08, 0.16 + 0.12 * tuck, 0.58 - 0.12 * (1 - tuck)], pitch: -0.3, planted: 0 } : { p: [s * 0.08, 0.3 + 0.12 * tuck, -0.6], pitch: 1.1, planted: 0 };
      const t = mix3(standing.p, leaping.p, leap); f.p = mix3(f.p, t, air); f.pitch = lerp(f.pitch, lerp(standing.pitch, leaping.pitch, leap), air); f.planted *= ground;
    }
    // gliding: the body tips forward (tilt), legs together and trailing with the toes pointed, the feet a little out of reach so the knees straighten. Near the ground it flares upright and the feet come under it
    const { glide } = this, tilt = glide * sstep(0.12, 0.9, this.height), flare = glide > 0.001 ? 1 - tilt / glide : 0;
    if (glide > 0.001) for (const [f, s] of [[fL, 1], [fR, -1]] as const) { f.p = mix3(f.p, [s * 0.1, lerp(-0.12, 0.08, flare), lerp(-0.2, 0.16, flare)], glide); f.pitch = lerp(f.pitch, lerp(0.9, 0, flare), glide); }
    // rolling: curl into a ball (curl) and turn over once forward (spin), about a point at the middle of the ball
    const r = this.rollT < 0 ? 1 : this.rollT / ROLL, curl = sstep(0, 0.22, r) * (1 - sstep(0.7, 1, r)), spin = TAU * sstep(0.1, 0.84, r);
    if (curl > 0.001) for (const [f, s] of [[fL, 1], [fR, -1]] as const) { f.p = mix3(f.p, [s * 0.11, 0.14, 0.16], curl); f.pitch = lerp(f.pitch, 0.7, curl); f.planted *= 1 - curl; }
    [fL, fR].forEach((f, i) => {
      const pl = f.planted > 0.5 && amp > 0.4; if (pl && !this.planted[i]) { this.steps.push([...add(pos, qrot(qH, [f.p[0], f.p[1], f.p[2] - 0.02])), this.heading]); if (this.steps.length > MAX_STEPS) this.steps.shift(); } this.planted[i] = pl;
    });
    // pelvis: vaults over the planted leg when walking, drops into it when running
    const mid = (phase - duty * 0.5) * 2 * TAU, bobW = 0.021 * cos(mid) - 0.034, bobR = -0.05 * cos(mid) - 0.08, side1 = cos((phase - duty * 0.5) * TAU);
    const hip: Vec3 = [side1 * lerp(0.026, 0.012, run) * amp * ground + shift * 0.028, 0.98 - crouch * 0.24 - curl * 0.42 + lerp(bobW, bobR, run) * amp * ground - idle * 0.012 + min(gL, gR) * 0.8 + (max(gL, gR) - min(gL, gR)) * 0.1 + breath * 0.0015, -0.01 * idle];
    const lean = (0.015 + 0.035 * amp + 0.22 * run + clamp(this.accel * 0.03, -0.1, 0.16) * ground + brace + crouch * lerp(0.3, 0.12, run) + air * lerp(0.12 * tuck, 0.08, leap)) * (1 - 0.7 * this.glide) + curl * 1.05, roll = clamp(-turn * lerp(0.03, 0.06, run) * amp, -0.2, 0.2) - this.side;
    const tw = cos(phase * TAU) * lerp(0.11, 0.17, run) * amp, list = side1 * lerp(0.05, 0.035, run) * amp + shift * 0.045;
    // the sword: the chest turns after the hand and leans into a cut
    const g = this.#gripPose(hip, qchain(ry(-tw), rx(lean * 0.35 + 0.03 * run), rz(roll * 0.4 + list))), sTw = g.k * clamp((g.palm[0] - hip[0]) * 0.9, -0.5, 0.5), sLean = this.act === 'cut' || this.act === 'draw' ? 0.12 * g.k : 0;
    const qP = qchain(ry(-tw), rx(lean * 0.35 + 0.03 * run), rz(roll * 0.4 + list)), qS = qchain(ry(-tw * 0.2 + sTw * 0.4), rx(lean * 0.75 + sLean * 0.5), rz(roll * 0.8 - list * 0.4));
    const qC = qchain(ry(tw * 1.05 + gaze * 0.18 + sTw * 0.6), rx(lean * 1.05 + sLean - 0.02 + breath * 0.009 + 0.012 * cos(mid) * amp), rz(roll - list * 0.7));
    // the head stays level, leads into turns and follows the camera
    const qN = qchain(ry(gaze * 0.75 + clamp(turn * 0.1, -0.35, 0.35) + sin(time * 0.31) * 0.16 * idle), rx(0.05 + curl * 0.55 - tilt * GLIDE_TILT * 0.75 + lean * 0.3 + this.bow + sin(time * 0.5) * 0.02 - 0.01 * cos(mid) * amp), rz(roll * 0.35));
    const ankle = (f: Foot, s: number): [Vec3, Quat] => {
      const slope = f.planted > 0.5 ? -Math.atan2(gnd(f.p, 0.1) - gnd(f.p, -0.08), 0.18) : 0, pivot: Vec3 = [0, -0.072, f.pitch > 0 ? 0.115 : -0.045];
      return [add(add(f.p, [0, 0.085, 0]), sub(pivot, qrot(rx(f.pitch), pivot))), qmul(rx(f.pitch + slope * 0.8), ry(s * (0.09 + 0.1 * idle)))];
    }, aL = ankle(fL, 1), aR = ankle(fR, -1);
    // never ask a planted leg for more than its length. A foot coming down takes its share of the weight before it is planted, so the hips
    // sink into the step over the last few centimetres instead of dropping in one frame at heel strike
    for (const [f, a, t, g] of [[fL, aL[0], 4, gL], [fR, aR[0], 7, gR]] as const) {
      const load = f.planted > 0.5 ? 1 : (1 - sstep(0.02, 0.16, f.p[1] - g)) * (1 - air); if (load < 0.001) continue;
      const h = add(hip, qrot(qP, off(t, 0))), dx = a[0] - h[0], dz = a[2] - h[2], r = (THIGH + SHIN) * 0.992, top = a[1] + Math.sqrt(max(0.05, r * r - dx * dx - dz * dz)); if (h[1] > top) hip[1] -= (h[1] - top) * 0.85 * load;
    }
    const P: Vec3[] = [], Q: Quat[] = [], child = (b: number, parent: number, q: Quat) => add(P[parent], qrot(q, off(b, parent)));
    P[0] = hip; Q[0] = qP; P[1] = child(1, 0, qP); Q[1] = qS; P[2] = child(2, 1, qS); Q[2] = qC; P[3] = child(3, 2, qC); Q[3] = qN;
    const aim = (a: number, b: number, from: Vec3, to: Vec3) => fromTo(norm(off(b, a)), norm(sub(to, from)));
    for (const [t, a, s] of [[4, aL, 1], [7, aR, -1]] as const) { P[t] = child(t, 0, qP); const [k, e] = ik(P[t], a[0], THIGH, SHIN, [s * (0.1 + 0.1 * idle), 0.1, 1]); P[t + 1] = k; P[t + 2] = e; Q[t] = aim(t, t + 1, P[t], k); Q[t + 1] = aim(t + 1, t + 2, k, e); Q[t + 2] = a[1]; }
    // arms: pendulum swing against the legs, the forearm lags behind. Then goals: left hand on the sword, right hand on the hat in a storm
    for (const [u, s] of [[10, 1], [13, -1]] as const) {
      const ph = phase * TAU + (s > 0 ? Math.PI : 0), sw = cos(ph), lag = cos(ph - 0.55), swingG = sw * lerp(0.4, 0.8, run) * amp + lerp(0.04, -0.12, run) + breath * 0.008 * idle - crouch * 0.9 * (1 - air);
      // in the air: both arms come up from a standing jump, a leap swings them against the legs
      const swingA = lerp(1.15 - 0.35 * tuck, s === lead ? -0.7 : 1.0, leap), swing = lerp(lerp(lerp(swingG, swingA, air), 0.25, glide), 0.75, curl), el = lerp(lerp(lerp(0.16 + 0.1 * amp, 1.5, run) + lerp(0.2, 0.28, run) * lag * amp, lerp(0.5, 1.1, leap), air), 1.25, curl), spread = s * 1.2 * glide;      // gliding: arms out to the sides, holding the cape open
      const qu = qchain(qC, rx(-swing), rz(s * (-0.06 + 0.1 * run) * (1 - glide) * (1 - curl) + spread + s * 0.18 * curl)), qf = qchain(qu, rx(-max(0.08, lerp(el, 0.12, glide))), rz(-s * (0.1 + 0.4 * run) * (1 - glide)));
      P[u] = child(u, 2, qC); P[u][1] += 0.004 * breath * idle; P[u + 1] = child(u + 1, u, qu); P[u + 2] = child(u + 2, u + 1, qf); Q[u] = qu; Q[u + 1] = qf; Q[u + 2] = qmul(qf, rx(-0.06 * lag * amp));
      const down = norm(off(u + 2, u + 1)), reach = (target: Vec3, hand: Quat, pole: Vec3, k: number) => {
        if (k < 0.001) return;
        const [j, e] = ik(P[u], mix3(P[u + 2], target, k), len(off(u + 1, u)), len(off(u + 2, u + 1)), mix3(sub(P[u + 1], P[u]), pole, k)); P[u + 1] = j; P[u + 2] = e; Q[u] = aim(u, u + 1, P[u], j); Q[u + 1] = aim(u + 1, u + 2, j, e); Q[u + 2] = slerp(Q[u + 2], hand, k);
      };
      if (s > 0) reach(add(P[0], qrot(qP, sub([0.205, 1.135, 0.085], REST[0]))), qmul(qP, fromTo(down, norm([-0.22, -0.62, 0.62]))), qrot(qC, [0.3, -0.75, -0.6]), sstep(0.75, 0.15, run) * 0.96 * (1 - air) * (1 - crouch * 0.6) * (1 - glide) * (1 - curl));
      else {
        reach(add(P[3], qrot(qN, sub([-0.205, 1.605, 0.185], REST[3]))), qmul(qN, fromTo(down, norm([0.1, 0.8, 0.4]))), qrot(qC, [-0.75, -0.75, 0.35]), this.hatHold * (1 - 0.75 * run) * (1 - glide) * (1 - curl) * (1 - g.k));
        // the sword hand: the fist closes round the grip, fingers towards the edge and the thumb along the blade
        reach(mad(g.palm, g.e, -0.075), align(down, Z, g.e, g.b), qrot(qC, [-0.6, -0.6, -0.4]), g.k * (1 - curl) * (1 - glide));
      }
    }
    // gliding tips the whole body forward about the chest, and banks it into turns; a roll turns it over about the middle of the ball.
    // Rolling, the lowest joint is kept a hand's width above the ground, so the back and shoulders roll along it, and the hat's crown just above it
    const qT = qmul(rz(clamp(-turn * 0.3, -0.5, 0.5) * tilt), rx(tilt * GLIDE_TILT + spin)), pivot: Vec3 = this.rollT >= 0 ? [0, 0.52, 0.08] : [0, 1.05, 0];
    const at = P.slice(0, 16).map(p => add(pivot, qrot(qT, sub(p, pivot)))), hat = add(pivot, qrot(qT, sub(add(P[3], qrot(Q[3], [0, 0.3, 0.04])), pivot))), rest = (Math.max(0.11 - Math.min(...at.map(p => p[1])), 0.03 - hat[1])) * sstep(0, 0.18, r) * (1 - sstep(0.82, 1, r));
    for (let b = 0; b < 16; b++) writeRigid(this.skin, b * 16, qmul(qH, qmul(qT, Q[b])), add(pos, qrot(qH, add(at[b], [0, rest, 0]))), REST[b]);
    // the sword in hand follows the palm; sheathed, it is part of the pelvis
    if (g.held) writeRigid(this.skin, 16 * 16, qmul(qH, qmul(qT, align(SWORD.dir, SWORD.edge, g.b, g.e))), transform(this.skin, 15 * 16, PALM), SWORD.grip);
    else this.skin.copyWithin(16 * 16, 0, 16);
    // the trail: the outer two thirds of the blade, while it is cutting
    const t = this.actT, slicing = g.held && (this.act === 'draw' ? t > DRAW + 0.05 && t < DRAW + 0.05 + CUT + 0.03 : this.act === 'cut' && t > WIND && t < WIND + CUT + 0.03);
    if (slicing) this.trail.push([...transform(this.skin, 16 * 16, mad(SWORD.grip, SWORD.dir, 0.3)), ...transform(this.skin, 16 * 16, SWORD.tip), this.time]);
    this.trail = this.trail.filter(s => this.time - s[6] < TRAIL);
  }
}
