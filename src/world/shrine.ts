// The woodwork of the shrine: the offering box and the steps before the hall, and the small wayside shrine
import { vnoise, RNG, add, cross, mul, norm, quat, sub, type Quat, type Vec2, type Vec3 } from '../math.js';
import { shide } from './buildings.js';
import { sprigs } from './homestead.js';
import { EMISSIVE, MAT, METAL, MOSSY, Mesh, SKIN, TRIPLANAR, rgba } from './mesh.js';

const X: Vec3 = [1, 0, 0],
  WOOD = MAT.WOOD,
  grey: Vec3 = [0.4, 0.31, 0.22],
  dark: Vec3 = [0.17, 0.11, 0.07],
  bronze = { color: [0.42, 0.31, 0.13] as Vec3, mat: WOOD | METAL };

/** A board or beam: centre, half size, turned by q */
const beam = (m: Mesh, c: Vec3, h: Vec3, color: Vec3 = grey, q?: Quat, bevel = 0.006) => m.box(c, h, q, { color, mat: WOOD, bevel });
/** A round-headed nail or a boss, its head towards the front */
const boss = (m: Mesh, c: Vec3, r: number) =>
  m.lathe(
    c,
    [
      [r, 0],
      [r * 0.92, r * 0.3],
      [r * 0.55, r * 0.6],
      [0, r * 0.72],
    ],
    10,
    { ...bronze, q: quat(Math.PI / 2, X) },
  );

/** An offering box: boards between corner posts bound with bronze, and a grating of bars that slope inwards, for the coins. c: middle of its foot */
export function offeringBox(m: Mesh, c: Vec3, hw = 0.62, h = 0.62, hd = 0.3) {
  const at = (x: number, y: number, z: number): Vec3 => [c[0] + x, c[1] + y, c[2] + z];
  for (const x of [-1, 1]) {
    beam(m, at(x * (hw - 0.12), 0.03, 0), [0.05, 0.03, hd + 0.05], dark); // the feet it stands on
    for (const z of [-1, 1]) {
      beam(m, at(x * hw, 0.06 + (h - 0.06) / 2, z * hd), [0.036, (h - 0.06) / 2, 0.036], grey);
      for (const y of [0.13, h - 0.07]) m.box(at(x * hw, y, z * hd), [0.0385, 0.028, 0.0385], undefined, { ...bronze, bevel: 0.004 });
    }
  }
  const low = 0.09,
    top = h - 0.045,
    boards = 3,
    each = (top - low) / boards;
  for (let k = 0; k < boards; k++) {
    const y = low + each * (k + 0.5),
      tone = mul(grey, [0.94, 1.06, 0.88][k]);
    for (const s of [-1, 1]) {
      beam(m, at(0, y, s * (hd - 0.004)), [hw - 0.034, each / 2 - 0.0025, 0.014], tone);
      beam(m, at(s * (hw - 0.004), y, 0), [0.014, each / 2 - 0.0025, hd - 0.034], tone);
    }
  }
  for (const y of [0.085, h - 0.02])
    for (const s of [-1, 1]) {
      beam(m, at(0, y, s * (hd + 0.006)), [hw + 0.05, 0.024, 0.032], mul(grey, 0.85));
      beam(m, at(s * (hw + 0.006), y, 0), [0.032, 0.0235, hd - 0.02], mul(grey, 0.85));
    }
  m.box(at(0, h - 0.24, 0), [hw - 0.03, 0.004, hd - 0.03], undefined, {
    color: [0.012, 0.01, 0.008],
    mat: MAT.PLASTER | METAL | TRIPLANAR,
  }); // darkness inside
  const bars = 9;
  for (let k = 0; k < bars; k++) {
    const z = -hd + 0.05 + ((2 * hd - 0.1) * k) / (bars - 1);
    beam(m, at(0, h - 0.022 - 0.05 * (1 - Math.abs(z) / hd), z), [hw - 0.036, 0.009, 0.009], mul(grey, 0.9), quat(Math.PI / 4, X), 0.003);
  }
  // on the front two crests and the nails of the boards
  for (const s of [-1, 1]) {
    m.lathe(
      at(s * 0.3, h * 0.52, hd + 0.01),
      [
        [0.085, 0],
        [0.085, 0.008],
        [0.07, 0.012],
        [0.066, 0.006],
        [0, 0.006],
      ],
      28,
      { ...bronze, q: quat(Math.PI / 2, X) },
    );
    // a flower: eight petals round a heart
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      boss(m, at(s * 0.3 + Math.cos(a) * 0.043, h * 0.52 + Math.sin(a) * 0.043, hd + 0.015), 0.0165);
    }
    boss(m, at(s * 0.3, h * 0.52, hd + 0.015), 0.021);
    for (let k = 0; k < boards; k++) boss(m, at(s * (hw - 0.07), low + each * (k + 0.5), hd + 0.01), 0.011);
  }
}

/** A post with an onion-shaped bronze cap, as on bridges and shrine stairs, from y0 up to about y1 */
export function cappedPost(m: Mesh, x: number, z: number, y0: number, y1: number, r: number, color: Vec3) {
  m.lathe(
    [x, y0, z],
    [
      [r, 0],
      [r, y1 - y0],
    ],
    18,
    { color, mat: WOOD, uv: [0.8, 0.5] },
  );
  const cap = (
    [
      [1.12, 0],
      [1.12, 0.35],
      [1.22, 0.42],
      [1.12, 0.5],
      [1.12, 1.0],
      [1.25, 1.1],
      [0.8, 1.35],
      [0.72, 1.5],
      [1.1, 1.85],
      [1.12, 2.25],
      [0.8, 2.7],
      [0.25, 3.05],
      [0, 3.4],
    ] as Vec2[]
  ).map(([a, b]): Vec2 => [a * r, b * r]);
  m.lathe([x, y1 - 0.5 * r, z], cap, 18, bronze);
}

/** Wooden steps up to a veranda whose floor is at y1 and ends at z0, from the ground at y0: treads let into the cheeks, a rail on capped posts */
export function shrineSteps(m: Mesh, y0: number, y1: number, z0: number, hw: number, treads: number, deep: number) {
  const rise = (y1 - y0) / (treads + 1),
    far = z0 + treads * deep;
  for (let k = 0; k < treads; k++) {
    const y = y0 + rise * (k + 1),
      z = far - deep * (k + 0.5);
    beam(m, [0, y - 0.028, z], [hw, 0.028, deep / 2 + 0.018], mul(grey, k % 2 ? 0.95 : 1.05), undefined, 0.01);
    beam(m, [0, y - 0.056 - (rise - 0.056) / 2, z - deep / 2 + 0.03], [hw - 0.02, (rise - 0.056) / 2, 0.012], mul(grey, 0.6));
  }
  const slope = Math.atan2(y1 - y0, far - z0 + deep * 0.4),
    run = Math.hypot(y1 - y0, far - z0 + deep * 0.4) / 2;
  for (const s of [-1, 1]) {
    beam(
      m,
      [s * (hw + 0.03), (y0 + y1) / 2 - 0.05, (z0 + far + deep * 0.4) / 2 - 0.03],
      [0.034, 0.12, run],
      mul(grey, 0.8),
      quat(slope, X),
      0.01,
    );
    const x = s * (hw + 0.03);
    cappedPost(m, x, far + 0.02, y0, y0 + 0.98, 0.052, mul(grey, 0.9));
    cappedPost(m, x, z0 - 0.06, y1, y1 + 0.72, 0.048, mul(grey, 0.9));
    const from: Vec3 = [x, y0 + 0.82, far + 0.02],
      to: Vec3 = [x, y1 + 0.58, z0 - 0.06];
    m.tube([from, to], [0.03, 0.03], 12, { color: mul(grey, 0.95), mat: WOOD });
    m.tube([add(from, [0, -0.3, 0]), add(to, [0, -0.28, 0])], [0.018, 0.018], 10, { color: mul(grey, 0.85), mat: WOOD });
  }
}

/** The small shrine by the wayside, on its stone: posts and tie beams, a double door, a veranda with a rail, and a roof of bark whose front
 *  sweeps further out than its back */
export function waysideShrine(m: Mesh, y: number) {
  const W = 0.29,
    D = 0.23,
    H = 0.5,
    wood = grey,
    r = new RNG(5);
  // sill, veranda round three sides on short posts
  for (const s of [-1, 1]) {
    beam(m, [0, y + 0.03, s * D], [W + 0.06, 0.028, 0.026], dark);
    beam(m, [s * W, y + 0.032, 0], [0.026, 0.028, D + 0.06], dark);
  }
  for (let k = 0; k < 5; k++)
    beam(m, [0, y + 0.085, -0.06 + k * 0.106], [W + 0.13, 0.011, 0.051], mul(wood, 0.85 + 0.07 * (k % 3)), undefined, 0.003);
  for (const x of [-1, 1])
    for (const z of [0.4]) {
      beam(m, [x * (W + 0.1), y + 0.036, z - 0.03], [0.018, 0.036, 0.018], dark);
      cappedPost(m, x * (W + 0.11), z - 0.02, y + 0.095, y + 0.2, 0.013, wood);
      for (const h of [0.135, 0.18]) {
        beam(m, [x * (W + 0.11), y + h, 0.18], [0.006, 0.007, 0.2], wood, undefined, 0.002);
        beam(m, [x * (W + 0.03), y + h, z - 0.02], [0.08, 0.007, 0.006], wood, undefined, 0.002);
      }
    }
  // body: round posts, boards between them, beams with their ends showing
  for (const x of [-W, W])
    for (const z of [-D, D])
      m.lathe(
        [x, y + 0.09, z],
        [
          [0.027, 0],
          [0.026, H],
        ],
        14,
        { color: wood, mat: WOOD, uv: [0.8, 0.5] },
      );
  for (let k = 0; k < 4; k++) {
    const h = y + 0.15 + k * 0.115;
    beam(m, [0, h, -D], [W, 0.056, 0.01], mul(wood, 0.8 + 0.08 * (k % 2)));
    for (const s of [-1, 1]) beam(m, [s * W, h, 0], [0.01, 0.056, D], mul(wood, 0.88 - 0.08 * (k % 2)));
  }
  for (const h of [0.13, H + 0.02])
    for (const s of [-1, 1]) {
      beam(m, [0, y + h, s * D], [W + 0.07, 0.022, 0.032], mul(wood, 0.95));
      beam(m, [s * W, y + h + 0.002, 0], [0.032, 0.021, D + 0.07], mul(wood, 0.95));
    }
  // the doors: a frame, two leaves of a panel in a frame with a cross rail, hinges and a lock
  beam(m, [0, y + 0.325, D - 0.006], [W - 0.02, 0.18, 0.006], [0.03, 0.022, 0.016]);
  for (const s of [-1, 1]) {
    const x = s * 0.126;
    beam(m, [x, y + 0.325, D + 0.004], [0.105, 0.165, 0.006], mul(wood, 0.72));
    for (const e of [-1, 1]) {
      beam(m, [x + e * 0.108, y + 0.325, D + 0.012], [0.014, 0.17, 0.011], wood, undefined, 0.003);
      beam(m, [x, y + 0.325 + e * 0.157, D + 0.011], [0.096, 0.013, 0.01], wood, undefined, 0.003);
      m.box([x + s * 0.075, y + 0.325 + e * 0.105, D + 0.0235], [0.045, 0.007, 0.002], undefined, { ...bronze, bevel: 0.001 });
    }
    beam(m, [x, y + 0.34, D + 0.011], [0.096, 0.01, 0.009], wood, undefined, 0.003);
    boss(m, [s * 0.03, y + 0.3, D + 0.024], 0.01);
  }
  m.box([0, y + 0.3, D + 0.03], [0.05, 0.006, 0.005], undefined, { ...bronze, bevel: 0.002 });
  // roof: courses of bark following a sweep, the front one longer; a dark eave under each, boards along the gables
  const top = y + H + 0.36,
    hx = W + 0.17,
    sweep = (t: number, front: boolean): Vec2 => (front ? [t * 0.56, -0.34 * t + 0.085 * t * t] : [-t * 0.4, -0.33 * t + 0.05 * t * t]);
  for (const front of [true, false]) {
    const n = front ? 9 : 7,
      s = front ? 1 : -1;
    for (let k = 0; k < n; k++) {
      const a = sweep(k / n, front),
        b = sweep((k + 1.35) / n, front),
        tilt = Math.atan2(a[1] - b[1], Math.abs(b[0] - a[0])) * s,
        len = Math.hypot(b[0] - a[0], b[1] - a[1]) / 2;
      // each course in pieces of bark of their own, some lifted, moss on a few, more of it low down
      let x = -hx;
      while (x < hx - 0.01) {
        const w = Math.min(r.r(0.09, 0.19), hx - x),
          end = hx - x - w < 0.05 ? hx - x : w,
          lift = r.r(0, 0.007);
        m.box(
          [x + end / 2, top + (a[1] + b[1]) / 2 + 0.01 + lift, (a[0] + b[0]) / 2],
          [end / 2 - 0.001, 0.012, len + r.r(-0.006, 0.004)],
          quat(tilt, X),
          {
            color: mul([0.2, 0.155, 0.115], r.r(0.7, 1.15)),
            // in patches that go on from board to board
            mat:
              vnoise((x + end / 2) * 1.9, (k / n) * 2.3 + s * 5, 4.2) + 0.3 * r.r(-0.5, 0.5) > 0.32 - (0.5 * k) / n
                ? MAT.THATCH | MOSSY
                : MAT.THATCH,
            bevel: 0.005,
            uvScale: 1.6,
          },
        );
        x += end;
      }
      for (const e of [-1, 1])
        beam(
          m,
          [e * (hx - 0.012), top + (a[1] + b[1]) / 2 - 0.022, (a[0] + b[0]) / 2],
          [0.013, 0.03, len],
          mul(wood, 0.8),
          quat(tilt, X),
          0.003,
        );
    }
    const e = sweep(1, front);
    beam(m, [0, top + e[1] - 0.025, e[0] - s * 0.03], [hx - 0.02, 0.012, 0.012], mul(wood, 0.8));
    for (let k = 0; k < 9; k++) {
      const a = sweep(0.35, front),
        tilt = Math.atan2(a[1] - e[1], Math.abs(e[0] - a[0])) * s;
      beam(
        m,
        [-hx + 0.05 + (k * (2 * hx - 0.1)) / 8, top + (a[1] + e[1]) / 2 - 0.032, (a[0] + e[0]) / 2],
        [0.008, 0.009, Math.hypot(e[0] - a[0], e[1] - a[1]) / 2],
        wood,
        quat(tilt, X),
        0.002,
      );
    }
  }
  // gable walls, a strut in each
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++)
      beam(m, [s * W, y + H + 0.065 + k * 0.062, 0], [0.009, 0.031, D * (1 - k * 0.24)], mul(wood, 0.75 + 0.06 * (k % 2)));
    beam(m, [s * (W + 0.014), y + H + 0.17, 0], [0.012, 0.13, 0.018], wood);
  }
  // the ridge with its billets, and the crossed boards at both ends
  beam(m, [0, top + 0.036, 0], [hx + 0.03, 0.022, 0.03], dark);
  for (const x of [-0.2, 0, 0.2])
    m.tube(
      [
        [x, top + 0.076, -0.085],
        [x, top + 0.076, 0.085],
      ],
      [0.017, 0.017],
      12,
      { color: mul(wood, 0.9), mat: WOOD },
    );
  for (const x of [-1, 1])
    for (const s of [-1, 1])
      beam(m, [x * (hx - 0.03) + s * 0.006, top + 0.1, s * 0.045], [0.0055, 0.115, 0.013], mul(wood, 0.95), quat(s * 0.62, X), 0.002);
  // before the door: flasks, a dish with fruit; a straw rope with paper across
  for (const s of [-1, 1])
    m.lathe(
      [s * 0.17, y + 0.096, 0.31],
      [
        [0.022, 0],
        [0.03, 0.014],
        [0.031, 0.032],
        [0.012, 0.052],
        [0.01, 0.066],
        [0.015, 0.074],
        [0, 0.07],
      ],
      16,
      { color: [0.85, 0.83, 0.78], mat: MAT.PLASTER | METAL | TRIPLANAR },
    );
  m.lathe(
    [0, y + 0.096, 0.32],
    [
      [0.025, 0],
      [0.03, 0.008],
      [0.062, 0.018],
      [0.058, 0.02],
      [0, 0.012],
    ],
    20,
    { color: [0.3, 0.05, 0.035], mat: WOOD | METAL },
  );
  for (const [x, z] of [
    [-0.022, 0.31],
    [0.024, 0.315],
    [0.002, 0.342],
  ])
    m.lathe(
      [x, y + 0.108, z],
      [
        [0.008, 0],
        [0.021, 0.01],
        [0.022, 0.022],
        [0.012, 0.034],
        [0, 0.034],
      ],
      14,
      { color: [0.8, 0.27, 0.05], mat: MAT.CLOTH },
    );
  const rope: Vec3[] = [],
    thick: number[] = [];
  for (let k = 0; k <= 16; k++) {
    const x = k / 8 - 1;
    rope.push([x * (W + 0.05), y + H - 0.02 - 0.05 * (1 - x * x), D + 0.05]);
    thick.push(0.009 + 0.009 * (1 - x * x));
  }
  m.tube(rope, thick, 10, { color: [1, 0.95, 0.8], mat: MAT.STRAW, uv: [0.2, 2] });
  for (const x of [-0.17, 0, 0.17]) shide(m, [x, y + H - 0.05, D + 0.055], 0.16);
}

const red: Vec3 = [0.3, 0.035, 0.022],
  porcelain = { color: [0.78, 0.78, 0.74] as Vec3, mat: WOOD | SKIN },
  turned = (m: Mesh, c: Vec3, prof: Vec2[], look: { color: Vec3; mat: number; q?: Quat }, sides = 24) => m.lathe(c, prof, sides, look);
export { turned };

/** A stand of the altar: a thick top that juts out, posts, and a front of framed panels; x from -hw to hw, y0 to y1, z0 (the wall) to z1 */
function tier(m: Mesh, hw: number, y0: number, y1: number, z0: number, z1: number, panels: number, color: Vec3) {
  const cz = (z0 + z1) / 2,
    hd = (z1 - z0) / 2,
    h = (y1 - y0) / 2;
  beam(m, [0, y1 - 0.024, cz + 0.02], [hw + 0.05, 0.024, hd + 0.03], mul(color, 1.12), undefined, 0.01);
  beam(m, [0, y1 - 0.066, cz + 0.005], [hw + 0.015, 0.018, hd + 0.005], mul(color, 0.8));
  beam(m, [0, y0 + 0.035, cz + 0.01], [hw + 0.03, 0.035, hd + 0.015], mul(color, 0.85), undefined, 0.01);
  beam(m, [0, y0 + h, cz - 0.03], [hw - 0.02, h - 0.03, hd - 0.04], mul(color, 0.42));
  for (let k = 0; k <= panels; k++) beam(m, [-hw + (2 * hw * k) / panels, y0 + h, z1 - 0.03], [0.032, h - 0.03, 0.032], color);
  for (const s of [-1, 1]) beam(m, [s * hw, y0 + h, z0 + 0.06], [0.03, h - 0.03, 0.03], color);
  // in each panel a red board, and on it a flower of bronze
  for (let k = 0; k < panels; k++) {
    const x = -hw + (2 * hw * (k + 0.5)) / panels,
      w = hw / panels - 0.075,
      t = h - 0.115;
    if (t < 0.03) continue;
    beam(m, [x, y0 + h - 0.01, z1 - 0.058], [w, t, 0.008], red, undefined, 0.004);
    for (const s of [-1, 1]) {
      beam(m, [x, y0 + h - 0.01 + s * t, z1 - 0.045], [w + 0.012, 0.01, 0.01], mul(color, 0.95), undefined, 0.003);
      beam(m, [x + s * w, y0 + h - 0.01, z1 - 0.045], [0.01, t, 0.01], mul(color, 0.95), undefined, 0.003);
    }
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * 2 * Math.PI;
      boss(m, [x + Math.cos(a) * 0.024, y0 + h - 0.01 + Math.sin(a) * 0.024, z1 - 0.051], 0.0125);
    }
    boss(m, [x, y0 + h - 0.01, z1 - 0.05], 0.013);
  }
  // bronze at the corners of the top
  for (const s of [-1, 1]) m.box([s * (hw + 0.012), y1 - 0.024, z1 + 0.012], [0.041, 0.026, 0.041], undefined, { ...bronze, bevel: 0.006 });
}
/** A candlestick with a wide drip pan, a candle burnt down a little, and its flame. at: middle of its foot */
export function candle(m: Mesh, at: Vec3, tall: number) {
  turned(
    m,
    at,
    [
      [0, 0],
      [0.062, 0],
      [0.064, 0.008],
      [0.05, 0.018],
      [0.024, 0.034],
      [0.014, 0.06],
      [0.013, 0.09],
      [0.022, 0.105],
      [0.022, 0.118],
      [0.012, 0.133],
      [0.0105, 0.17],
      [0.0105, tall - 0.06],
      [0.014, tall - 0.04],
      [0.02, tall - 0.028],
      [0.012, tall - 0.014],
      [0.03, tall - 0.004],
      [0.052, tall + 0.006],
      [0.055, tall + 0.012],
      [0.05, tall + 0.011],
      [0.014, tall + 0.002],
      [0.014, tall + 0.02],
      [0, tall + 0.02],
    ],
    bronze,
  );
  const top = add(at, [0, tall + 0.012, 0]);
  turned(
    m,
    top,
    [
      [0.0145, 0],
      [0.0135, 0.03],
      [0.0155, 0.07],
      [0.0175, 0.095],
      [0.0165, 0.101],
      [0.009, 0.097],
      [0, 0.096],
    ],
    { color: [0.75, 0.68, 0.52], mat: WOOD | SKIN },
    14,
  );
  for (const [a, l] of [
    [0.4, 0.045],
    [2.3, 0.028],
    [4.4, 0.06],
  ]) {
    const [x, z] = [Math.cos(a) * 0.0165, Math.sin(a) * 0.0165];
    m.tube(
      [add(top, [x, 0.098, z]), add(top, [x, 0.098 - l * 0.6, z]), add(top, [x * 0.97, 0.098 - l, z * 0.97])],
      [0.002, 0.0028, 0.0036],
      6,
      {
        color: [0.78, 0.71, 0.55],
        mat: WOOD | SKIN,
      },
    );
  }
  m.tube([add(top, [0, 0.094, 0]), add(top, [0.001, 0.108, 0])], [0.0016, 0.0012], 5, { color: [0.02, 0.015, 0.01], mat: WOOD });
  turned(
    m,
    add(top, [0.001, 0.1, 0]),
    [
      [0, 0],
      [0.0055, 0.007],
      [0.0085, 0.018],
      [0.007, 0.032],
      [0.0035, 0.046],
      [0, 0.058],
    ],
    { color: [1.0, 0.75, 0.4], mat: WOOD | EMISSIVE },
    10,
  );
}
/** An offering stand (sanbo) of white wood: a tray with cut corners on a box with a round hole in its front, and what lies on it */
export function stand(m: Mesh, c: Vec3, what: 'rice' | 'sake' | 'fruit', seed: number) {
  const pale: Vec3 = [0.68, 0.53, 0.36],
    r = new RNG(seed),
    y = 0.15;
  m.box(add(c, [0, y / 2, 0]), [0.068, y / 2, 0.068], undefined, { color: pale, mat: WOOD, bevel: 0.005 });
  m.lathe(
    add(c, [0, y * 0.5, 0.0685]),
    [
      [0.027, 0],
      [0.024, 0.0015],
      [0, 0.0015],
    ],
    20,
    { color: mul(pale, 0.13), mat: WOOD, q: quat(Math.PI / 2, X) },
  );
  m.box(add(c, [0, y + 0.006, 0]), [0.108, 0.006, 0.108], undefined, { color: mul(pale, 1.05), mat: WOOD, bevel: 0.003 });
  for (const s of [-1, 1]) {
    m.box(add(c, [0, y + 0.024, s * 0.107]), [0.092, 0.018, 0.004], undefined, { color: pale, mat: WOOD, bevel: 0.002 });
    m.box(add(c, [s * 0.107, y + 0.024, 0]), [0.004, 0.018, 0.092], undefined, { color: mul(pale, 0.95), mat: WOOD, bevel: 0.002 });
    for (const t of [-1, 1])
      m.box(add(c, [s * 0.099, y + 0.024, t * 0.099]), [0.0125, 0.018, 0.0035], quat((s * t * Math.PI) / 4, [0, 1, 0]), {
        color: pale,
        mat: WOOD,
        bevel: 0.002,
      });
  }
  // a sheet of white paper under it, a corner over the edge
  m.box(add(c, [0, y + 0.014, 0]), [0.075, 0.001, 0.075], quat(0.785, [0, 1, 0]), { color: [0.8, 0.79, 0.75], mat: MAT.PLASTER, bevel: 0 });
  const top = add(c, [0, y + 0.015, 0]);
  if (what === 'rice') {
    turned(
      m,
      top,
      [
        [0.026, 0],
        [0.028, 0.008],
        [0.058, 0.026],
        [0.066, 0.036],
        [0.063, 0.037],
        [0.05, 0.028],
        [0, 0.026],
      ],
      porcelain,
    );
    for (let k = 0; k < 420; k++) {
      const a = r.r(0, 6.283),
        d = 0.058 * Math.sqrt(r.f()),
        b = r.r(0, 6.283),
        p = add(top, [Math.cos(a) * d, 0.032 + 0.034 * (1 - (d / 0.058) ** 1.6) + r.r(0, 0.002), Math.sin(a) * d]);
      m.tube([p, add(p, [Math.cos(b) * 0.005, r.r(-0.001, 0.002), Math.sin(b) * 0.005])], [0.0017, 0.0014], 4, {
        color: mul([0.8, 0.77, 0.68], r.r(0.85, 1.1)),
        mat: WOOD | SKIN,
      });
    }
    turned(
      m,
      add(top, [0, 0.03, 0]),
      [
        [0.056, 0],
        [0.044, 0.016],
        [0.022, 0.029],
        [0, 0.033],
      ],
      { color: [0.7, 0.66, 0.56], mat: WOOD | SKIN },
    );
  } else if (what === 'sake')
    for (const s of [-1, 1])
      turned(
        m,
        add(top, [s * 0.043, 0, 0]),
        [
          [0, 0],
          [0.024, 0],
          [0.031, 0.02],
          [0.036, 0.05],
          [0.033, 0.078],
          [0.02, 0.102],
          [0.0105, 0.12],
          [0.01, 0.14],
          [0.014, 0.154],
          [0.017, 0.157],
          [0.012, 0.158],
          [0.004, 0.162],
          [0.006, 0.171],
          [0, 0.178],
        ],
        porcelain,
      );
  else
    for (let k = 0; k < 6; k++) {
      const a = (k / 5) * 2 * Math.PI,
        R = r.r(0.03, 0.034),
        at = add(top, k < 5 ? [Math.cos(a) * 0.049, 0, Math.sin(a) * 0.049] : [0, 0.04, 0]);
      turned(
        m,
        at,
        [
          [0, 0.004],
          [R * 0.6, 0],
          [R, R * 0.6],
          [R * 0.96, R * 1.1],
          [R * 0.6, R * 1.52],
          [R * 0.15, R * 1.5],
          [0, R * 1.44],
        ],
        { color: mul([0.72, 0.21, 0.03], r.r(0.8, 1.15)), mat: WOOD | SKIN },
        18,
      );
      for (let i = 0; i < 4; i++) {
        const b = i * 1.571 + a;
        m.box(add(at, [Math.cos(b) * 0.009, R * 1.52, Math.sin(b) * 0.009]), [0.01, 0.0012, 0.006], quat(-b, [0, 1, 0]), {
          color: [0.13, 0.12, 0.045],
          mat: WOOD,
          bevel: 0.001,
        });
      }
    }
}
/** The mirror of the shrine: polished bronze with a raised rim, on a stand of carved clouds. c: middle of its foot */
function mirror(m: Mesh, c: Vec3, R: number) {
  const at = add(c, [0, R + 0.1, 0]),
    q = quat(Math.PI / 2 - 0.07, X);
  turned(
    m,
    at,
    [
      [0, -0.014],
      [R * 0.9, -0.014],
      [R, -0.009],
      [R, 0.009],
      [R * 0.97, 0.013],
      [R * 0.91, 0.011],
      [R * 0.89, 0.005],
      [R * 0.45, 0.008],
      [0, 0.009],
    ],
    { color: [0.8, 0.7, 0.46], mat: WOOD | METAL | SKIN, q },
    56,
  );
  const cloud = { color: [0.12, 0.06, 0.035] as Vec3, mat: WOOD };
  beam(m, add(c, [0, 0.014, 0]), [R * 0.95, 0.014, 0.065], cloud.color, undefined, 0.006);
  // curls of cloud that rise on both sides and roll up under the disc
  for (const s of [-1, 1])
    for (const [x0, turns, r0, up, z] of [
      [0.62, 1.6, 0.052, 0.085, 0.022],
      [0.28, 1.5, 0.044, 0.07, 0.034],
      [0.84, 1.3, 0.034, 0.05, 0.01],
    ]) {
      const line: Vec3[] = [],
        w: number[] = [];
      for (let k = 0; k <= 26; k++) {
        const t = k / 26,
          a = -1.4 + t * turns * 2 * Math.PI,
          d = r0 * (1 - 0.8 * t);
        line.push(add(c, [s * (R * x0 + Math.cos(a) * d), up + Math.sin(a) * d, z]));
        w.push(0.013 * (1 - 0.35 * t));
      }
      m.tube([add(c, [s * R * x0 * 0.7, 0.02, z]), ...line], [0.014, ...w], 8, cloud);
    }
  for (const s of [-1, 1])
    m.tube(
      [add(c, [s * R * 0.3, 0.02, -0.01]), add(c, [s * R * 0.62, 0.1, -0.012]), add(c, [s * R * 0.86, 0.1 + R * 0.55, -0.016])],
      [0.016, 0.014, 0.008],
      8,
      cloud,
    );
}
/** A curtain along x from x0 to x1, hung from y: gathered into folds, taken up in the middle with a cord; crests of white */
function curtain(m: Mesh, x0: number, x1: number, y: number, long: number, z: number, color: Vec3) {
  const N = 280,
    ROWS = 34,
    w = x1 - x0,
    at = (i: number, j: number): Vec3 => {
      const u = i / N,
        v = j / ROWS,
        near = Math.abs(u - 0.5) * 2,
        h = long * (0.42 + 0.58 * near ** 1.5),
        deep = 0.012 + 0.02 * v;
      return [
        x0 + w * (u + 0.012 * v * Math.sin(u * 31)),
        y - h * v,
        z + deep * Math.sin(u * 92 + 1.4 * Math.sin(u * 13) + 3 * v * (u - 0.5)) + 0.02 * v,
      ];
    },
    ids: number[][] = [];
  for (let j = 0; j <= ROWS; j++) {
    const row: number[] = [];
    for (let i = 0; i <= N; i++) {
      const p = at(i, j),
        a = sub(at(i + 0.5, j), at(i - 0.5, j)),
        b = sub(at(i, j - 0.5), at(i, j + 0.5)),
        band = j >= ROWS - 2 ? 1 : 0,
        // a flower crest on every fifth of its width
        u = (((i / N) * 5) % 1) - 0.5,
        v = (j / ROWS - 0.5) * 1.1 * (long / (w / 5)),
        d = Math.hypot(u, v),
        crest = d < 0.24 * (0.8 + 0.2 * Math.cos(5 * Math.atan2(v, u))) && d > 0.05;
      row.push(
        m.add(
          p,
          norm(cross(a, b)),
          [(i / N) * w * 2, (j / ROWS) * long * 2],
          rgba(band ? [0.5, 0.36, 0.12] : crest ? [0.66, 0.62, 0.55] : color),
          MAT.CLOTH,
        ),
      );
    }
    ids.push(row);
  }
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < N; i++) m.quad(ids[j][i], ids[j + 1][i], ids[j + 1][i + 1], ids[j][i + 1]);
  m.tube(
    [
      [x0 - 0.05, y + 0.005, z],
      [x1 + 0.05, y + 0.005, z],
    ],
    [0.02, 0.02],
    12,
    { color: dark, mat: WOOD },
  );
  for (const x of [x0 - 0.05, x1 + 0.05]) m.box([x, y + 0.005, z], [0.02, 0.026, 0.026], undefined, { ...bronze, bevel: 0.008 });
  // the cord that takes it up, and its tassels
  const cx = (x0 + x1) / 2,
    foot = y - long * 0.42;
  for (const s of [-1, 1]) {
    m.tube(
      [
        [cx, y, z + 0.035],
        [cx + s * 0.012, foot, z + 0.06],
        [cx + s * 0.035, foot - 0.12, z + 0.055],
      ],
      [0.006, 0.006, 0.006],
      8,
      { color: [0.5, 0.05, 0.03], mat: MAT.CLOTH },
    );
    turned(
      m,
      [cx + s * 0.035, foot - 0.23, z + 0.055],
      [
        [0.02, 0],
        [0.018, 0.05],
        [0.013, 0.085],
        [0.017, 0.1],
        [0.009, 0.115],
        [0, 0.118],
      ],
      { color: [0.46, 0.045, 0.03], mat: MAT.CLOTH },
      14,
    );
  }
}

/** The altar of the hall, against the wall at z, on the floor at y: two stands; on the upper one the closed inner shrine with the mirror before it and
 *  evergreen in vases; on the lower one the offerings between two candles; a curtain above */
export function altar(m: Mesh, y: number, z: number) {
  const wood: Vec3 = [0.3, 0.2, 0.12];
  tier(m, 1.42, y, y + 0.52, z + 0.05, z + 1.22, 5, wood);
  tier(m, 1.05, y + 0.52, y + 0.9, z + 0.05, z + 0.68, 4, mul(wood, 1.1));
  // the inner shrine: a little house with a door of two leaves, a step and a roof with a gable to the front
  const b = y + 0.9,
    f = z + 0.4,
    H = 0.74;
  beam(m, [0, b + 0.03, z + 0.24], [0.44, 0.03, 0.2], mul(wood, 0.9), undefined, 0.008);
  beam(m, [0, b + H / 2 + 0.06, z + 0.2], [0.34, H / 2, 0.14], mul(wood, 0.6));
  for (const s of [-1, 1]) {
    m.tube(
      [
        [s * 0.36, b + 0.06, f],
        [s * 0.36, b + H + 0.06, f],
      ],
      [0.024, 0.023],
      14,
      { color: mul(wood, 1.15), mat: WOOD },
    );
    for (const t of [0.1, H])
      m.tube(
        [
          [s * 0.36, b + t, f],
          [s * 0.36, b + t + 0.035, f],
        ],
        [0.026, 0.026],
        14,
        bronze,
      );
    // a leaf of the door: frame, three panels, a ring
    const x = s * 0.155,
      h = H / 2 - 0.07;
    beam(m, [x, b + 0.1 + h, f - 0.045], [0.15, h, 0.008], mul(wood, 0.8), undefined, 0.002);
    for (const t of [-1, 1]) beam(m, [x + t * 0.135, b + 0.1 + h, f - 0.034], [0.015, h, 0.009], mul(wood, 1.2), undefined, 0.003);
    for (const t of [0, 0.36, 0.7, 1])
      beam(m, [x, b + 0.112 + (2 * h - 0.024) * t, f - 0.034], [0.122, 0.012, 0.0085], mul(wood, 1.2), undefined, 0.003);
    boss(m, [s * 0.026, b + 0.1 + h, f - 0.025], 0.012);
    m.tube(
      Array.from({ length: 15 }, (_, k): Vec3 => [
        s * 0.026 + 0.017 * Math.sin((k / 14) * 6.2832),
        b + 0.083 + h + 0.017 * Math.cos((k / 14) * 6.2832),
        f - 0.018,
      ]),
      new Array(15).fill(0.0026),
      6,
      bronze,
    );
    for (const t of [0.2, 0.8])
      m.box([s * 0.28, b + 0.1 + 2 * h * t, f - 0.0235], [0.02, 0.013, 0.002], undefined, { ...bronze, bevel: 0.001 });
    // the roof: boards that fall in a curve to the sides, thick at the edge
    for (let k = 0; k < 7; k++) {
      const p = (t: number): Vec2 => [s * 0.56 * t, b + H + 0.36 - 0.3 * t ** 0.72],
        [x0, y0] = p(k / 7),
        [x1, y1] = p((k + 1) / 7);
      beam(
        m,
        [(x0 + x1) / 2, (y0 + y1) / 2, z + 0.26],
        [Math.hypot(x1 - x0, y1 - y0) / 2 + 0.008, 0.016, 0.26],
        mul(wood, 0.75 + 0.08 * (k % 2)),
        quat(Math.atan2(y1 - y0, x1 - x0), [0, 0, 1]),
        0.004,
      );
    }
    beam(m, [s * 0.2, b + H + 0.13, f + 0.02], [0.2, 0.022, 0.02], red);
  }
  beam(m, [0, b + H + 0.075, f], [0.44, 0.026, 0.026], red, undefined, 0.006);
  beam(m, [0, b + H + 0.25, z + 0.3], [0.035, 0.1, 0.02], mul(wood, 1.1));
  boss(m, [0, b + H + 0.22, z + 0.33], 0.028);
  m.tube(
    [
      [0, b + H + 0.385, z - 0.0 + 0.02],
      [0, b + H + 0.385, z + 0.55],
    ],
    [0.03, 0.03],
    12,
    { color: mul(wood, 0.8), mat: WOOD },
  );
  m.lathe(
    [0, b + H + 0.385, z + 0.55],
    [
      [0.032, -0.03],
      [0.033, 0.002],
      [0.02, 0.008],
      [0, 0.009],
    ],
    16,
    { ...bronze, q: quat(Math.PI / 2, X) },
  );
  mirror(m, [0, b, z + 0.57], 0.155);
  for (const s of [-1, 1]) {
    sprigs(m, [s * 0.78, b, z + 0.44], 40 + s);
    candle(m, [s * 1.12, y + 0.52, z + 1.0], 0.34);
    // paper streamers on a wand
    const x = s * 0.55;
    m.tube(
      [
        [x, b, z + 0.46],
        [x, b + 0.4, z + 0.46],
      ],
      [0.006, 0.005],
      8,
      { color: [0.6, 0.47, 0.3], mat: WOOD },
    );
    m.box([x, b + 0.012, z + 0.46], [0.04, 0.012, 0.04], undefined, { color: wood, mat: WOOD, bevel: 0.004 });
    for (const g of [-1, 1])
      for (let k = 0; k < 4; k++)
        m.box(
          [x + g * (0.018 + k * 0.012), b + 0.365 - k * 0.055, z + 0.468 + 0.004 * k],
          [0.02, 0.031, 0.0008],
          quat(g * 0.22, [0, 0, 1]),
          { color: [0.78, 0.77, 0.73], mat: MAT.PLASTER, bevel: 0 },
        );
  }
  const o = y + 0.52;
  stand(m, [0, o, z + 0.98], 'rice', 3);
  stand(m, [-0.36, o, z + 0.96], 'sake', 4);
  stand(m, [0.37, o, z + 0.97], 'fruit', 5);
  stand(m, [-0.74, o, z + 0.98], 'fruit', 8);
  stand(m, [0.75, o, z + 0.96], 'sake', 9);
  curtain(m, -1.55, 1.55, y + 2.62, 0.62, z + 0.62, [0.14, 0.03, 0.1]);
}

/** The bell before the hall: a hollow globe with a slit, hung from the beam at y1, and the thick rope one shakes it by, down to y0, plaited of three colours */
export function shrineBell(m: Mesh, y: number, y1: number, y0: number, z: number) {
  const R = 0.17,
    brass = { color: [0.6, 0.42, 0.15] as Vec3, mat: WOOD | METAL };
  turned(
    m,
    [0, y, z],
    Array.from({ length: 27 }, (_, k): Vec2 => {
      const a = -Math.PI / 2 + (k / 26) * Math.PI,
        e = Math.abs(Math.sin(a));
      return [R * Math.cos(a) * (e < 0.09 ? 1.1 : e < 0.16 ? 1.03 : 1), R * 0.96 * Math.sin(a)];
    }),
    brass,
    48,
  );
  // the slit under it, from one round hole to the other
  const slit = { color: [0.012, 0.009, 0.006] as Vec3, mat: WOOD },
    skin = (a: number): Vec3 => [Math.sin(a) * R * 1.003, y - Math.cos(a) * R * 0.963, z];
  m.tube(
    Array.from({ length: 21 }, (_, k) => skin(-0.95 + (k / 20) * 1.9)),
    new Array(21).fill(0.007),
    6,
    slit,
  );
  for (const s of [-1, 1])
    m.lathe(
      skin(s * 0.98),
      [
        [0.022, -0.003],
        [0.02, 0.002],
        [0, 0.002],
      ],
      16,
      { ...slit, q: quat(Math.PI - s * 0.98 * -1, [0, 0, 1]) },
    );
  // the ears it hangs by, a ring and the iron from the beam
  m.box([0, y + R * 0.98, z], [0.022, 0.03, 0.012], undefined, { ...brass, bevel: 0.006 });
  m.tube(
    Array.from({ length: 19 }, (_, k): Vec3 => [
      0.034 * Math.sin((k / 18) * 6.2832),
      y + R + 0.045 + 0.034 * Math.cos((k / 18) * 6.2832),
      z,
    ]),
    new Array(19).fill(0.0065),
    8,
    { color: [0.09, 0.08, 0.075], mat: WOOD | METAL },
  );
  m.tube(
    [
      [0, y + R + 0.075, z],
      [0, y1, z],
    ],
    [0.008, 0.008],
    8,
    { color: [0.09, 0.08, 0.075], mat: WOOD | METAL },
  );
  // the rope
  const top = y - R * 0.9,
    long = top - y0,
    colours: Vec3[] = [
      [0.42, 0.045, 0.03],
      [0.66, 0.61, 0.52],
      [0.42, 0.045, 0.03],
    ],
    sway = (t: number) => 0.02 * Math.sin(t * 2.2) * t;
  colours.forEach((color, s) => {
    const n = 90;
    m.tube(
      Array.from({ length: n + 1 }, (_, k): Vec3 => {
        const t = k / n,
          a = t * long * 17 + (s * 2 * Math.PI) / 3;
        return [0.021 * Math.cos(a) + sway(t), top - t * long, z + 0.021 * Math.sin(a)];
      }),
      Array.from({ length: n + 1 }, () => 0.023),
      9,
      { color, mat: MAT.CLOTH, uv: [0.5, 3] },
    );
  });
  // bound at its top, a turned grip above the end, and the tassel
  const x = sway(1);
  turned(
    m,
    [0, top - 0.09, z],
    [
      [0.05, 0],
      [0.054, 0.01],
      [0.054, 0.08],
      [0.045, 0.1],
      [0, 0.1],
    ],
    { color: [0.4, 0.29, 0.17], mat: WOOD },
  );
  turned(
    m,
    [x, y0 - 0.02, z],
    [
      [0, 0],
      [0.045, 0],
      [0.054, 0.012],
      [0.054, 0.12],
      [0.045, 0.135],
      [0.03, 0.136],
    ],
    { color: [0.4, 0.29, 0.17], mat: WOOD },
  );
  const r = new RNG(12);
  for (let k = 0; k < 70; k++) {
    const a = r.r(0, 6.283),
      d = 0.04 * Math.sqrt(r.f());
    m.tube(
      [
        [x + Math.cos(a) * d, y0 - 0.01, z + Math.sin(a) * d],
        [x + Math.cos(a) * d * 1.4, y0 - 0.1, z + Math.sin(a) * d * 1.4],
        [x + Math.cos(a) * d * 1.5, y0 - r.r(0.17, 0.23), z + Math.sin(a) * d * 1.5],
      ],
      [0.005, 0.0055, 0.003],
      5,
      { color: mul(colours[k % 3], r.r(0.7, 1.05)), mat: MAT.CLOTH },
    );
  }
}

/** The sacred rope across the front, from (-hw, y, z) to (hw, y, z): three strands of rice straw twisted together, thick in the middle, sagging, with
 *  tufts of straw and folded white paper hanging from it */
export function sacredRope(m: Mesh, hw: number, y: number, z: number, sag: number) {
  const r = new RNG(31),
    n = 150,
    mid = (t: number): Vec3 => [(2 * t - 1) * hw, y - sag * (1 - (2 * t - 1) ** 2), z],
    thick = (t: number) => 0.035 + 0.1 * (1 - (2 * t - 1) ** 2),
    straw: Vec3 = [0.62, 0.49, 0.26];
  for (let s = 0; s < 3; s++) {
    const turn = (t: number) => t * 2 * hw * 5.2 + (s * 2 * Math.PI) / 3,
      at = (t: number, far: number): Vec3 => add(mid(t), [0, Math.cos(turn(t)) * thick(t) * far, Math.sin(turn(t)) * thick(t) * far]);
    m.tube(
      Array.from({ length: n + 1 }, (_, k) => at(k / n, 0.5)),
      Array.from({ length: n + 1 }, (_, k) => thick(k / n) * 0.56),
      14,
      { color: mul(straw, [1.25, 1.1, 1.35][s]), mat: MAT.THATCH, uv: [0.5, 1.1] },
    );
    // stalks that have worked loose
    for (let k = 0; k < 110; k++) {
      const t = r.r(0.02, 0.96),
        a = at(t, 1.0),
        b = at(t + 0.012, 1.02),
        out = norm(sub(a, mid(t)));
      m.tube([a, b, add(add(b, mul(out, r.r(0.005, 0.045))), [r.r(0.02, 0.07), r.r(-0.03, 0.01), 0])], [0.0016, 0.0018, 0.0006], 4, {
        color: mul(straw, r.r(0.7, 1.6)),
        mat: MAT.STRAW,
      });
    }
  }
  for (const u of [-0.62, -0.32, 0.32, 0.62]) {
    const c = mid((u + 1) / 2),
      under = c[1] - thick((u + 1) / 2) * 0.9;
    for (let k = 0; k < 60; k++) {
      const a = r.r(0, 6.283),
        d = 0.032 * Math.sqrt(r.f()),
        l = r.r(0.26, 0.36);
      m.tube(
        [
          [c[0] + Math.cos(a) * d * 0.5, under + 0.03, z + Math.sin(a) * d * 0.5],
          [c[0] + Math.cos(a) * d, under - 0.08, z + Math.sin(a) * d],
          [c[0] + Math.cos(a) * d * 2, under - l, z + Math.sin(a) * d * 2],
        ],
        [0.003, 0.003, 0.0016],
        4,
        { color: mul(straw, r.r(0.8, 1.5)), mat: MAT.STRAW },
      );
    }
    m.lathe(
      [c[0], under - 0.09, z],
      [
        [0.034, 0],
        [0.037, 0.012],
        [0.034, 0.024],
      ],
      14,
      { color: mul(straw, 0.6), mat: MAT.STRAW, uv: [2, 1] },
    );
  }
}
