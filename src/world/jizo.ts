// Stone Jizo by the wayside: small standing monks with the round head of a child, hands together, on a lotus. Carved long ago and worn by the rain:
// the faces are nearly gone, lichen sits on them, and somebody still gives them bibs and caps of red cloth. Sculpted like the Buddha (statue.ts)
import { RNG, UP, add, lerp, mix3, mul, qrot, quat, sat, sstep, vnoise, type Vec3 } from '../math.js';
import { MAT, Mesh, TRIPLANAR, rgba } from './mesh.js';
import { cone, ell, ridge, sculpt, smin, type Finish } from './statue.js';

/** Trunk, arms and sleeves without folds, what cloth lies on. The figure is 1 m high, facing +z; its robe starts at 0.13, the head is round 0.82 */
function bulk(p: Vec3): number {
  const [x, y, z] = p,
    q: Vec3 = [Math.abs(x), y, z],
    f: Vec3 = [x, y, z * 1.2];
  let d = cone(f, [0, 0.16, 0], [0, 0.58, 0], 0.142 + 0.016 * sstep(0.32, 0.13, y), 0.118);
  d = smin(d, cone(q, [0.03, 0.665, -0.005], [0.105, 0.615, 0], 0.056, 0.056), 0.06);
  d = smin(d, cone(q, [0.125, 0.6, 0], [0.152, 0.45, 0.03], 0.052, 0.052), 0.04);
  d = smin(d, cone(q, [0.152, 0.45, 0.035], [0.035, 0.45, 0.125], 0.05, 0.036), 0.035);
  // the sleeves hang down from the forearms
  return smin(d, ell(q, [0.108, 0.37, 0.085], [0.04, 0.14, 0.045]), 0.03);
}
const hands = (p: Vec3) => {
  const q: Vec3 = [Math.abs(p[0]), p[1], p[2]];
  // palms laid together, seen from in front a narrow leaf, from the side a broad one; the thumbs cross behind
  const fingers = cone(q, [0.009, 0.49, 0.158], [0.006, 0.545, 0.172], 0.0145, 0.0085),
    thumbs = cone(q, [0.018, 0.465, 0.135], [0.007, 0.505, 0.14], 0.009, 0.0065);
  return smin(ell(q, [0.009, 0.475, 0.15], [0.0135, 0.036, 0.026]), smin(fingers, thumbs, 0.008), 0.01);
};

/** The stone. seed: every one is worn differently */
function monk(p: Vec3, seed: number): number {
  const [x, y, z] = p,
    ax = Math.abs(x),
    q: Vec3 = [ax, y, z],
    n = vnoise(x * 13 + seed * 7, y * 13, z * 13),
    fine = vnoise(x * 42, y * 42 + seed * 3, z * 42),
    a = Math.atan2(x, z);
  // the lotus it stands on: two rows of broad petals round a drum
  const r = Math.hypot(x, z),
    petal = (k: number, off: number) => Math.abs(Math.cos(a * k + off)) ** 0.6;
  let base = Math.max(r - (0.152 + 0.03 * petal(4.5, 0) * Math.sin(sat((y - 0.052) / 0.075) * Math.PI) ** 0.5), Math.abs(y - 0.09) - 0.04);
  base = smin(base, Math.max(r - (0.17 + 0.022 * petal(4.5, 1.57) * sstep(0.0, 0.05, y)), Math.abs(y - 0.028) - 0.03), 0.012);
  // the robe: upright folds under the arms, its edge crossing over the chest, folds along the sleeves
  let d = bulk(p);
  d -= 0.007 * ridge(a * 3.4 + 0.25 * vnoise(x * 6, y * 3, 1.7)) * sstep(0.5, 0.36, y) * sstep(0.12, 0.2, y);
  d -= 0.005 * ridge((y + 0.5 * z) * 17 + 0.4 * n) * sstep(0.1, 0.13, ax) * sstep(0.24, 0.3, y) * sstep(0.62, 0.5, y);
  const hem = Math.abs(x * 0.9 + (0.66 - y) * 0.55 - 0.012);
  d += 0.006 * Math.exp(-((hem / 0.008) ** 2)) * sstep(0.03, 0.07, z) * sstep(0.5, 0.56, y);
  d = Math.max(d, 0.118 - y);
  d = smin(d, ell(q, [0.045, 0.138, 0.105], [0.026, 0.018, 0.038]), 0.008); // toes under the hem
  d = smin(d, hands(p), 0.007);
  d = smin(d, cone(p, [0, 0.66, 0], [0, 0.76, 0], 0.062, 0.056) + 0.002 * ridge(y * 45), 0.03);
  // the head, large and round, the features low on it as on a child
  let h = ell(p, [0, 0.832, -0.004], [0.1, 0.112, 0.105]);
  h = smin(h, ell(p, [0, 0.785, 0.018], [0.08, 0.068, 0.076]), 0.05);
  h = smin(h, ell(q, [0.046, 0.782, 0.055], [0.03, 0.028, 0.026]), 0.035);
  h = smin(h, ell(p, [0, 0.737, 0.066], [0.022, 0.014, 0.016]), 0.03);
  const arch = 0.838 + 0.01 * Math.sin(sat((ax - 0.008) / 0.062) * Math.PI);
  h -= 0.0035 * Math.exp(-(((y - arch) / 0.005) ** 2)) * sstep(0.074, 0.055, ax) * sstep(0.04, 0.07, z);
  h += 0.0065 * Math.exp(-(((y - 0.817) / 0.013) ** 2) - ((ax - 0.04) / 0.024) ** 2) * sstep(0.04, 0.07, z);
  h = smin(h, ell(q, [0.039, 0.812, 0.083], [0.0215, 0.0105, 0.0135]), 0.006);
  h +=
    0.0038 *
    Math.exp(-(((y - (0.8045 + 9 * (ax - 0.039) ** 2)) / 0.003) ** 2)) *
    sstep(0.024, 0.019, Math.abs(ax - 0.039)) *
    sstep(0.05, 0.08, z);
  h = smin(h, cone(p, [0, 0.832, 0.096], [0, 0.793, 0.108], 0.0065, 0.0115), 0.01);
  h = smin(h, ell(p, [0, 0.7645, 0.092], [0.022, 0.0125, 0.012]), 0.012);
  h += 0.0036 * Math.exp(-(((y - 0.7625 - 11 * ax * ax) / 0.0028) ** 2)) * sstep(0.029, 0.02, ax) * sstep(0.06, 0.085, z);
  let ear = ell(q, [0.101, 0.808, -0.006], [0.0125, 0.034, 0.02]);
  ear = smin(ear, cone(q, [0.1, 0.785, -0.002], [0.094, 0.735, 0.006], 0.01, 0.0115), 0.014);
  h = smin(h, ear, 0.006);
  d = smin(d, h, 0.012);
  d = smin(d, base, 0.006);
  // years of rain and frost: uneven all over, and here and there a flake has come off
  const flake = vnoise(x * 7 + seed * 5.1, y * 7, z * 7 + seed);
  return d + 0.0035 * n + 0.0014 * fine + 0.02 * sstep(0.55, 0.75, flake);
}
/** The bib: gathered on a cord round the neck, falling over the chest as far as the hands */
function bib(p: Vec3, seed: number): number {
  const [x, y, z] = p,
    a = Math.atan2(x, z + 0.02),
    fall = sat((0.69 - y) / 0.17),
    under = smin(bulk(p), cone(p, [0, 0.66, 0], [0, 0.7, 0], 0.066, 0.06), 0.04),
    fold =
      0.012 * fall * Math.sin(a * 7 + seed + 1.8 * vnoise(x * 5, seed, 2)) +
      0.004 * Math.sin(a * 23 + seed + 2 * vnoise(a * 2, seed, 1)) * (1 - 0.75 * fall),
    hem = 0.525 + 1.6 * x * x + 0.007 * Math.sin(a * 7 + seed) + 0.02 * vnoise(x * 4, seed * 3, 5);
  const cloth = Math.max(under - 0.013 - fold, hem - y, y - 0.692, Math.abs(a) - 1.35 - 0.25 * fall) * 0.8,
    cord = Math.hypot(Math.hypot(x, z * 1.05) - 0.068, y - 0.69 + 0.12 * (z + 0.02)) - 0.0085;
  return smin(cloth, cord, 0.008);
}
/** A knitted cap pulled down over the brow, its edge rolled, a little askew */
function cap(p: Vec3, seed: number): number {
  const [x, y, z] = p,
    a = Math.atan2(x, z),
    rim = 0.868 + 0.12 * x * Math.sin(seed * 9) - 0.22 * z * 0.4,
    skull = smin(
      ell(p, [0, 0.835, -0.006], [0.112, 0.122, 0.117]),
      ell(p, [0.02 * Math.sin(seed * 5), 0.945, -0.025], [0.05, 0.035, 0.05]),
      0.05,
    ),
    knit = 0.0016 * Math.cos(a * 34) + 0.0012 * Math.cos(y * 520),
    slack = 0.004 * vnoise(x * 16, y * 16, z * 16 + seed);
  const over = Math.max(skull - knit - slack, rim - y),
    roll = Math.max(Math.abs(y - rim - 0.012) - 0.013, skull - 0.007 - 0.0022 * Math.cos(a * 34));
  return smin(over, roll, 0.007);
}

/** The stone's colour: grey, darker and greener where it stays damp, pale lichen in patches where it is open */
const stone =
  (seed: number): Finish =>
  (p, open, n) => {
    const big = vnoise(p[0] * 5 + seed, p[1] * 5, p[2] * 5),
      mid = vnoise(p[0] * 19, p[1] * 19 + seed, p[2] * 19),
      grain = vnoise(p[0] * 170, p[1] * 170, p[2] * 170),
      damp = sat(sstep(0.75, 0.2, open) + 0.7 * sstep(0.3, 0.05, p[1] + 0.1 * mid) + 0.35 * sstep(0.1, 0.5, big) * sstep(0.2, -0.4, n[2])),
      lichen = sstep(0.32, 0.42, 0.55 * mid + 0.55 * big + 0.1 * grain) * sstep(0.4, 0.8, open),
      rain = sstep(0.25, 0.6, vnoise(p[0] * 26 + seed, p[1] * 2.5, p[2] * 26)) * (1 - Math.abs(n[1]));
    let c: Vec3 = mul([0.74, 0.73, 0.7], 1 + 0.14 * big + 0.1 * mid + 0.13 * grain);
    c = mix3(c, mul(c, 0.6), 0.6 * rain);
    c = mix3(c, [0.3, 0.33, 0.2], 0.72 * damp);
    return rgba(mix3(c, lerp(big, mid, 0.5) > 0.25 ? [1.0, 0.88, 0.5] : [1.05, 1.08, 0.95], 0.6 * lichen), 0.35 + 0.65 * open);
  };
/** Red cloth that has hung in the sun and the rain: faded on what looks up, dark and muddy towards the hem */
const cloth =
  (seed: number, fade: number): Finish =>
  (p, open, n) => {
    const spot = vnoise(p[0] * 12 + seed, p[1] * 12, p[2] * 12),
      k = sat(fade + 0.35 * sstep(0, 0.9, n[1]) + 0.25 * spot),
      c = mix3([0.4, 0.035, 0.03], [0.5, 0.17, 0.13], k);
    return rgba(mix3(c, [0.13, 0.08, 0.05], 0.55 * sstep(0.6, 0.52, p[1] + 0.03 * spot)), 0.3 + 0.7 * open);
  };

/** One Jizo standing at c, facing +z turned by facing, h m high */
export function jizo(m: Mesh, c: Vec3, facing: number, h: number, seed: number, wears: { bib: boolean; cap: boolean }) {
  const r = new RNG(seed),
    q = quat(facing, UP),
    place = (p: Vec3) => add(c, qrot(q, mul(p, h))),
    rock = MAT.ROCK | TRIPLANAR,
    red = MAT.CLOTH | TRIPLANAR,
    k = r.r(0, 9),
    fade = r.r(0, 0.6);
  const body = (p: Vec3) => monk(p, k);
  sculpt(m, body, [-0.22, -0.02, -0.21], [0.22, 0.72, 0.22], 0.0125, place, q, stone(k), rock);
  sculpt(m, body, [-0.125, 0.7075, -0.125], [0.125, 0.96, 0.13], 0.0065, place, q, stone(k), rock);
  if (wears.bib) sculpt(m, p => bib(p, k), [-0.24, 0.48, -0.12], [0.24, 0.72, 0.24], 0.011, place, q, cloth(k, fade), red);
  if (wears.cap) sculpt(m, p => cap(p, k), [-0.14, 0.82, -0.15], [0.14, 1.0, 0.14], 0.0075, place, q, cloth(k, fade), red);
}
