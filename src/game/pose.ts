// Procedural animation: the pose of the skeleton each frame, from the character's state. There are no keyframes: feet follow a gait
// function that plants them on the ground, legs and arms are solved with two-bone IK, and the body leans, twists and bobs with the step
import {
  UP,
  add,
  clamp,
  cross,
  fromTo,
  len,
  lerp,
  mad,
  mix3,
  mul,
  norm,
  qchain,
  qmul,
  qrot,
  quat,
  slerp,
  sstep,
  sub,
  writeRigid,
  dot,
  vnoise,
} from '../math.js';
import { B, GRIP, HAT, REST } from './body.js';
import { GLIDE_TILT, LIFT, LIFT_RUN, ROLL, stride } from './motion.js';
import type { Character } from './character.js';
import type { Quat, Vec3 } from '../math.js';

/** A foot in the body frame: position, toe pitch, and how firmly it stands (1 planted, 0 swinging) */
interface Foot {
  p: Vec3;
  pitch: number;
  planted: number;
}

const TAU = 2 * Math.PI,
  X: Vec3 = [1, 0, 0],
  Z: Vec3 = [0, 0, 1];
const off = (a: number, b: number) => sub(REST[a], REST[b]),
  rx = (a: number) => quat(a, X),
  ry = (a: number) => quat(a, UP),
  rz = (a: number) => quat(a, Z);
const THIGH = len(off(5, 4)),
  SHIN = len(off(6, 5));

/** Returns joint and end position. Close to full reach the target is eased in, which avoids knee snapping */
function ik(a: Vec3, target: Vec3, l1: number, l2: number, pole: Vec3): [joint: Vec3, end: Vec3] {
  const v = sub(target, a),
    D = len(v),
    full = l1 + l2,
    soft = full * 0.955,
    rest = full * 0.998 - soft,
    L = D > soft ? soft + rest * (1 - Math.exp(-(D - soft) / rest)) : D,
    d = mul(v, 1 / Math.max(D, 1e-5));
  const ca = (l1 * l1 + L * L - l2 * l2) / (2 * l1 * L),
    sa = Math.sqrt(Math.max(0, 1 - ca * ca)),
    pn = norm(mad(pole, d, -dot(pole, d)));
  return [add(mad(a, d, l1 * ca), mul(pn, l1 * sa)), mad(a, d, L)];
}
const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
/** The grip on the brim: where along it from the right towards the front, and how much steeper than the straw the hand stands, radians;
 *  then how far the fingers bend at the knuckles and the next joint, and the thumb at its root */
const GRASP = { round: 0.3, steep: 0.44, knuckles: 0.16, tips: -0.06, thumb: 0.55 },
  FOLD = norm(cross(GRIP.dir, GRIP.normal));
/** The right hand on the brim of the hat, for a head at p turned by q: the fingers over the straw, the thumb under it, the edge in between.
 *  facing: how far the head is turned; the hand stays at the wanderer's right while the round hat turns in it */
function onBrim(p: Vec3, q: Quat, facing: number): { wrist: Vec3; hand: Quat } {
  const a = GRASP.round - facing,
    turn = qmul(q, HAT.tip),
    out: Vec3 = [-Math.cos(a), 0, Math.sin(a)],
    dirIn = (along: number, above: number) => qrot(turn, add(mul(out, -along), [0, above, 0])),
    pitch = HAT.slope + GRASP.steep,
    d = dirIn(Math.cos(pitch), Math.sin(pitch)),
    n = dirIn(Math.sin(pitch), -Math.cos(pitch)),
    first = fromTo(GRIP.dir, d),
    hand = qmul(fromTo(qrot(first, GRIP.normal), n), first),
    edge = add(p, add(qrot(q, sub(HAT.at, REST[3])), qrot(turn, mul(out, HAT.r))));
  return { wrist: mad(mad(edge, d, -0.073), n, -0.025), hand };
}
/** Bends the fingers and the thumb of the right hand by k of what the grip needs */
function curlFingers(P: Vec3[], Q: Quat[], k: number) {
  const bend = (b: number, parent: number, angle: number) => {
    P[b] = add(P[parent], qrot(Q[parent], off(b, parent)));
    Q[b] = qmul(Q[parent], quat(angle * k, FOLD));
  };
  bend(B.fingersR, B.handR, GRASP.knuckles);
  bend(B.tipsR, B.fingersR, GRASP.tips);
  bend(B.thumbR, B.handR, GRASP.thumb);
}
/** Foot path in the body frame. During stance it moves back at exactly walking speed, so it never slides. A fast walk lands the foot a little
 *  further back, within the leg's reach, or the hips would have to drop into every step */
function foot(c: Character, ph0: number, s: number, v: number): Foot {
  const { run, fade } = c,
    ph = ph0 - Math.floor(ph0),
    duty = lerp(0.61, 0.28, run),
    sl = stride(v, run) * c.stepScale * duty,
    // going up, each foot lands further ahead, on a higher tread, and is lifted off before it is left far below the hips; going down, behind
    z0 = sl * (lerp(lerp(0.42, 0.37, sstep(1.75, 2.8, v)), 0.36, run) + 0.25 * clamp(c.climb, -1, 1)),
    z1 = z0 - sl,
    strike = lerp(-0.34, -0.12, run),
    lift = lerp(0.92, 1.1, run);
  let z: number,
    y = 0,
    pitch: number,
    pl = 1;
  if (ph < duty) {
    const t = ph / duty;
    z = lerp(z0, z1, t);
    pitch = strike * (1 - sstep(0, 0.16, t)) + lift * lerp(sstep(0.5, 1.02, t) ** 1.35, Math.max(0, (t - 0.4) / 0.6) ** 1.2, run);
  } // a runner's heel is still rising as the toe leaves
  else {
    // walking: a low arc. Running: the foot carries on back after push-off while the heel folds up, the knee drives forward,
    // and the foot reaches past its landing spot and sweeps back to meet the ground nearly at rest
    const t = (ph - duty) / (1 - duty),
      m = (-sl / duty) * (1 - duty) * lerp(0.8, 1, run),
      t2 = t * t,
      t3 = t2 * t;
    pl = 0;
    z = (2 * t3 - 3 * t2 + 1) * z1 + (t3 - 2 * t2 + t) * m + (3 * t2 - 2 * t3) * z0 + (t3 - t2) * m; // leaves and meets the ground at (nearly) its speed
    const early = (k: number) => 1 - (1 - t) ** k; // fast at first, but never a jump
    const walkY = 0.045 * Math.max(0, Math.sin(Math.PI * t ** 1.08)) ** 1.1, // no hovering before the heel comes down: it carries on to the ground
      runY = 0.48 * Math.sin(Math.PI * early(1.9)) ** 1.6 + 0.1 * Math.sin(Math.PI * t) ** 0.8 * sstep(0.3, 0.65, t);
    y = lerp(walkY, runY, run);
    pitch = lerp(lift + 0.6 * run * Math.sin(Math.PI * early(1.6)), strike, sstep(lerp(0.08, 0.45, run), 0.92, t));
  }
  const w = lerp(0.105, lerp(0.078, 0.045, run), fade);
  return { p: [s * w, y * fade, z * fade + (1 - fade) * (s > 0 ? 0.055 : -0.045)], pitch: pitch * fade, planted: Math.max(pl, 1 - fade) };
}

/** Poses the skeleton for this frame into c.skin. v: the pace the legs show (on a slope more than the speed over the ground; the steps are shorter), brace: leaning into a headwind */
export function pose(c: Character, v: number, brace: number) {
  const { run, phase, time, turn, gaze, world: w, pos } = c,
    { sin, cos, max, min } = Math,
    qH = ry(c.heading),
    amp = c.fade,
    idle = 1 - amp,
    duty = lerp(0.61, 0.27, run);
  const breath = sin(time * 1.55) * lerp(1, 1.6, run),
    shift = sin(time * 0.42) * idle,
    fL = foot(c, phase, 1, v),
    fR = foot(c, phase + 0.5, -1, v);
  const { air, crouch, leap, lead } = c,
    ground = 1 - air;
  const gnd = (p: Vec3, dz = 0) => {
      const q = add(pos, qrot(qH, [p[0], 0, p[2] + dz]));
      return clamp(w.ground(q[0], q[2], pos[1], true) - pos[1], -0.4, 0.4) * ground;
    },
    gL = gnd(fL.p),
    gR = gnd(fR.p);
  fL.p[1] += gL;
  fR.p[1] += gR;
  // in the air: knees tuck at the top of the arc and the feet reach for the ground before landing. A running leap splits the legs
  const tuck = c.flying ? 1 - (c.vy / lerp(LIFT, LIFT_RUN, leap)) ** 2 : 0;
  if (air > 0.001)
    for (const [f, s] of [
      [fL, 1],
      [fR, -1],
    ] as const) {
      const front = s === lead,
        standing: Foot = { p: [s * 0.1, 0.06 + 0.3 * tuck, 0.06 + 0.06 * tuck], pitch: 0.45 - 0.5 * tuck, planted: 0 };
      const leaping: Foot = front
        ? { p: [s * 0.08, 0.16 + 0.12 * tuck, 0.58 - 0.12 * (1 - tuck)], pitch: -0.3, planted: 0 }
        : { p: [s * 0.08, 0.3 + 0.12 * tuck, -0.6], pitch: 1.1, planted: 0 };
      const t = mix3(standing.p, leaping.p, leap);
      f.p = mix3(f.p, t, air);
      f.pitch = lerp(f.pitch, lerp(standing.pitch, leaping.pitch, leap), air);
      f.planted *= ground;
    }
  // gliding: the body tips forward (tilt), legs together and trailing with the toes pointed, the feet a little out of reach so the knees straighten. Near the ground it flares upright and the feet come under it
  const { glide } = c,
    tilt = glide * sstep(0.12, 0.9, c.height),
    flare = glide > 0.001 ? 1 - tilt / glide : 0;
  if (glide > 0.001)
    for (const [f, s] of [
      [fL, 1],
      [fR, -1],
    ] as const) {
      f.p = mix3(f.p, [s * 0.1, lerp(-0.12, 0.08, flare), lerp(-0.2, 0.16, flare)], glide);
      f.pitch = lerp(f.pitch, lerp(0.9, 0, flare), glide);
    }
  // rolling: curl into a ball (curl) and turn over once forward (spin), about a point at the middle of the ball
  const r = c.rollT < 0 ? 1 : c.rollT / ROLL,
    curl = sstep(0, 0.22, r) * (1 - sstep(0.7, 1, r)),
    spin = TAU * sstep(0.1, 0.84, r);
  if (curl > 0.001)
    for (const [f, s] of [
      [fL, 1],
      [fR, -1],
    ] as const) {
      f.p = mix3(f.p, [s * 0.11, 0.14, 0.16], curl);
      f.pitch = lerp(f.pitch, 0.7, curl);
      f.planted *= 1 - curl;
    }
  [fL, fR].forEach((f, i) => {
    c.planted[i] = f.planted > 0.5 && amp > 0.4;
  });
  // the hips follow the ground under the feet: on uneven ground, the lower foot; up or down a steady slope or a stair, where one foot is
  // always higher than the other, their middle, which is where the body already is. Eased, so a foot crossing onto the next tread does not
  // jerk them a tread's height
  const steady = sstep(0.25, 0.6, Math.abs(c.climb)),
    hg = lerp(min(gL, gR) * 0.8 + (max(gL, gR) - min(gL, gR)) * 0.1, (gL + gR) * 0.5 * 0.6, steady);
  c.hipGround = c.fresh ? hg : c.hipGround + (hg - c.hipGround) * (1 - Math.exp(-c.dt * lerp(30, 3, steady)));
  // pelvis: vaults over the planted leg when walking, drops into it when running
  const mid = (phase - duty * 0.5) * 2 * TAU,
    bobW = 0.018 * cos(mid) - 0.03,
    bobR = -0.028 * cos(mid) - 0.075,
    side1 = cos((phase - duty * 0.5) * TAU);
  const hip: Vec3 = [
    side1 * lerp(0.026, 0.012, run) * amp * ground + shift * 0.028,
    0.98 -
      crouch * 0.24 -
      curl * 0.42 +
      lerp(bobW, bobR, run) * amp * ground -
      0.01 * amp * (1 - run) * ground - // the knees a little soft, but the leg nearly straight over the planted foot: lower, and the walk looks crouched
      idle * 0.012 +
      c.hipGround +
      breath * 0.0015,
    -0.01 * idle -
      // the body is slowest over the planted foot and quickest between steps, not carried along at an even speed
      lerp(0.012, 0.007, run) * Math.sin(mid) * amp * ground,
  ];
  const lean =
      (0.015 +
        0.035 * amp +
        0.22 * run +
        clamp(c.accel * 0.03, -0.1, 0.16) * ground +
        brace +
        crouch * lerp(0.3, 0.12, run) +
        air * lerp(0.12 * tuck, 0.08, leap)) *
        (1 - 0.7 * c.glide) +
      curl * 1.05,
    roll = clamp(-turn * lerp(0.03, 0.06, run) * amp, -0.2, 0.2) - c.side;
  // no two steps alike: the swing of hips, shoulders and arms wanders a little from step to step, and now and then a walker glances
  // aside; a body moving like a metronome reads as a machine
  const vary = 1 + 0.2 * vnoise(time * 0.83, 3.1, 0.7),
    glance = vnoise(time * 0.19, 7.7, 2.3),
    look = Math.sign(glance) * sstep(0.35, 0.7, Math.abs(glance)) * 0.42 * amp * (1 - run);
  const tw = cos(phase * TAU) * lerp(0.11, 0.17, run) * amp * vary,
    list = side1 * lerp(0.05, 0.035, run) * amp * vary + shift * 0.045;
  const qP = qchain(ry(-tw), rx(lean * 0.35 + 0.03 * run), rz(roll * 0.4 + list)),
    qS = qchain(ry(-tw * 0.2), rx(lean * 0.75), rz(roll * 0.8 - list * 0.4));
  const qC = qchain(ry(tw * 1.05 + gaze * 0.18), rx(lean * 1.05 - 0.02 + breath * 0.009 + 0.012 * cos(mid) * amp), rz(roll - list * 0.7));
  // the head stays level, leads into turns and follows the camera
  const facing = gaze * 0.75 + clamp(turn * 0.1, -0.35, 0.35) + sin(time * 0.31) * 0.16 * idle + look - tw * 0.35;
  const qN = qchain(
    ry(facing),
    rx(
      0.05 +
        curl * 0.55 -
        tilt * GLIDE_TILT * 0.75 +
        lean * 0.3 +
        c.bow +
        sin(time * 0.5) * 0.02 -
        0.022 * cos(mid) * amp +
        0.03 * vnoise(time * 0.27, 1.3, 5.1) * amp,
    ),
    rz(roll * 0.35 + list * 0.45),
  );
  const ankle = (f: Foot, s: number): [Vec3, Quat] => {
      const slope = f.planted > 0.5 ? -Math.atan2(gnd(f.p, 0.1) - gnd(f.p, -0.08), 0.18) : 0,
        pivot: Vec3 = [0, -0.072, f.pitch > 0 ? 0.115 : -0.045];
      return [
        add(add(f.p, [0, 0.085, 0]), sub(pivot, qrot(rx(f.pitch), pivot))),
        qmul(rx(f.pitch + slope * 0.8), ry(s * (0.09 + 0.1 * idle))),
      ];
    },
    aL = ankle(fL, 1),
    aR = ankle(fR, -1);
  // never ask a planted leg for more than its length. A foot coming down takes its share of the weight before it is planted, so the hips
  // sink into the step over the last few centimetres instead of dropping in one frame at heel strike
  // the hips drop as far as a leg needs at once, but rise again over a few frames: when the back foot leaves the ground while running they
  // would otherwise jump up 4 cm in one frame, and the head would bob twice in every step
  const free = hip[1];
  for (const [f, a, t, g] of [
    [fL, aL[0], 4, gL],
    [fR, aR[0], 7, gR],
  ] as const) {
    const load = f.planted > 0.5 ? 1 : (1 - sstep(0.02, 0.16, f.p[1] - g)) * (1 - air);
    if (load < 0.001) continue;
    const h = add(hip, qrot(qP, off(t, 0))),
      dx = a[0] - h[0],
      dz = a[2] - h[2],
      r = (THIGH + SHIN) * 0.992,
      top = a[1] + Math.sqrt(max(0.05, r * r - dx * dx - dz * dz));
    if (h[1] > top) hip[1] -= (h[1] - top) * 0.85 * load;
  }
  const want = free - hip[1];
  c.sink = c.fresh
    ? want
    : want > c.sink
      ? c.sink + (want - c.sink) * (1 - Math.exp(-c.dt * lerp(30, 16, steady)))
      : // on a stair the hips stay as low as the last step needed them, knees bent, rather than spring up only to drop again with the next
        c.sink + (want - c.sink) * (1 - Math.exp(-c.dt * lerp(10, 0.5, steady)));
  hip[1] = free - c.sink;
  const P: Vec3[] = [],
    Q: Quat[] = [],
    child = (b: number, parent: number, q: Quat) => add(P[parent], qrot(q, off(b, parent)));
  P[0] = hip;
  Q[0] = qP;
  P[1] = child(1, 0, qP);
  Q[1] = qS;
  P[2] = child(2, 1, qS);
  Q[2] = qC;
  P[3] = child(3, 2, qC);
  Q[3] = qN;
  const aim = (a: number, b: number, from: Vec3, to: Vec3) => fromTo(norm(off(b, a)), norm(sub(to, from)));
  for (const [t, a, s] of [
    [4, aL, 1],
    [7, aR, -1],
  ] as const) {
    P[t] = child(t, 0, qP);
    const [k, e] = ik(P[t], a[0], THIGH, SHIN, [s * (0.1 + 0.1 * idle), 0.1, 1]);
    P[t + 1] = k;
    P[t + 2] = e;
    Q[t] = aim(t, t + 1, P[t], k);
    Q[t + 1] = aim(t + 1, t + 2, k, e);
    Q[t + 2] = a[1];
  }
  // arms: pendulum swing against the legs, the forearm lags behind. Then a goal: the right hand holds the hat in a gale
  for (const [u, s] of [
    [10, 1],
    [13, -1],
  ] as const) {
    const ph = phase * TAU + (s > 0 ? Math.PI : 0),
      sw = cos(ph),
      lag = cos(ph - 0.55),
      swingG =
        sw * lerp(0.4, 0.8, run) * amp * (vary + 0.12 * s * vnoise(time * 0.6, 9.2, 4.4)) +
        lerp(0.04, -0.12, run) +
        breath * 0.008 * idle -
        crouch * 0.9 * (1 - air);
    // in the air: both arms come up from a standing jump, a leap swings them against the legs
    const swingA = lerp(1.15 - 0.35 * tuck, s === lead ? -0.7 : 1.0, leap),
      swing = lerp(lerp(lerp(swingG, swingA, air), 0.25, glide), 0.75, curl),
      el = lerp(lerp(lerp(0.16 + 0.1 * amp, 1.5, run) + lerp(0.2, 0.28, run) * lag * amp, lerp(0.5, 1.1, leap), air), 1.25, curl),
      spread = s * 1.2 * glide; // gliding: arms out to the sides, holding the cape open
    const qu = qchain(qC, rx(-swing), rz(s * (-0.035 + 0.085 * run) * (1 - glide) * (1 - curl) + spread + s * 0.18 * curl)),
      qf = qchain(qu, rx(-max(0.08, lerp(el, 0.12, glide))), rz(-s * (0.03 + 0.47 * run) * (1 - glide))); // walking, the hands hang by the thighs
    P[u] = child(u, 2, qC);
    P[u][1] += 0.004 * breath * idle;
    P[u + 1] = child(u + 1, u, qu);
    P[u + 2] = child(u + 2, u + 1, qf);
    Q[u] = qu;
    Q[u + 1] = qf;
    Q[u + 2] = qmul(qf, rx(-0.06 * lag * amp));
    // running or walking, the hand stays where it is on the hat while the rest of the body bobs
    const k = s < 0 ? c.hatHold * (1 - glide) * (1 - curl) : 0;
    if (s < 0) curlFingers(P, Q, k);
    if (k < 0.001) continue;
    const hold = onBrim(P[3], qN, facing),
      [j, e] = ik(
        P[u],
        mix3(P[u + 2], hold.wrist, k),
        len(off(u + 1, u)),
        len(off(u + 2, u + 1)),
        mix3(sub(P[u + 1], P[u]), qrot(qC, [-0.85, -0.6, -0.1]), k),
      ),
      up = norm(sub(j, P[u])),
      fore = norm(sub(e, j)),
      bend = norm(cross(up, fore)),
      // an arm swung overhead leaves open how far it is turned about its own length: the upper arm turns so that the elbow bends the way
      // elbows do, and the forearm follows the hand, so that the wrist is only bent and never wrung
      turned = (a: number, b: number, to: Vec3, q: Quat) => qmul(fromTo(qrot(q, norm(off(b, a))), to), q),
      hinged = (a: number, b: number, to: Vec3) => {
        const q = fromTo(norm(off(b, a)), to),
          x = qrot(q, [-1, 0, 0]);
        return qmul(fromTo(norm(mad(x, to, -dot(x, to))), norm(mad(bend, to, -dot(bend, to)))), q);
      },
      wrist = qmul(conj(Q[u + 1]), Q[u + 2]);
    Q[u] = slerp(turned(u, u + 1, up, Q[u]), hinged(u, u + 1, up), k);
    Q[u + 1] = slerp(
      turned(u + 1, u + 2, fore, Q[u + 1]),
      slerp(hinged(u + 1, u + 2, fore), turned(u + 1, u + 2, fore, hold.hand), 0.75),
      k,
    );
    Q[u + 2] = qmul(Q[u + 1], slerp(wrist, qmul(conj(Q[u + 1]), hold.hand), k));
    P[u + 1] = j;
    P[u + 2] = e;
    curlFingers(P, Q, k);
  }
  // gliding tips the whole body forward about the chest, and banks it into turns; a roll turns it over about the middle of the ball.
  // Rolling, the lowest joint is kept a hand's width above the ground, so the back and shoulders roll along it, and the hat's crown just above it
  const qT = qmul(rz(clamp(-turn * 0.3, -0.5, 0.5) * tilt), rx(tilt * GLIDE_TILT + spin)),
    pivot: Vec3 = c.rollT >= 0 ? [0, 0.52, 0.08] : [0, 1.05, 0];
  const at = P.map(p => add(pivot, qrot(qT, sub(p, pivot)))),
    hat = add(pivot, qrot(qT, sub(add(P[3], qrot(Q[3], [0, 0.3, 0.04])), pivot))),
    rest =
      Math.max(0.11 - Math.min(...at.slice(0, B.fingersR).map(p => p[1])), 0.03 - hat[1]) * sstep(0, 0.18, r) * (1 - sstep(0.82, 1, r));
  for (let b = 0; b < P.length; b++)
    writeRigid(c.skin, b * 16, qmul(qH, qmul(qT, Q[b])), add(pos, qrot(qH, add(at[b], [0, rest, 0]))), REST[b]);
}
