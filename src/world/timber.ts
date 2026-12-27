// The carpentry of the great roofs, on the pagoda and the hall: roofs of round and flat tiles on two rows of rafters, and the brackets that carry them
import { UP, add, cross, dot, lerp, mad, mul, norm, qrot, quat, sub, type Quat, type Vec2, type Vec3 } from '../math.js';
import { MAT, METAL, Mesh, PAINTED, rgba } from './mesh.js';

const WOOD = MAT.WOOD,
  PAINT = MAT.WOOD | PAINTED,
  TILE = MAT.TILE,
  /** how far apart the round tiles run, m: as in the texture of the flat ones between them (worldgen.glsl), 8 to 2.2 m */
  PITCH = 2.2 / 8,
  tileGrey: Vec3 = [0.92, 0.89, 0.84],
  bronze: Vec3 = [0.42, 0.31, 0.13],
  ochre: Vec3 = [0.6, 0.46, 0.2];

/** A hipped roof with upturned corners: eave and top are its half widths there, y the height of the eave, rise to the top, lift of the corners */
export interface Roof {
  y: number;
  eave: number;
  top: number;
  rise: number;
  lift: number;
}
/** The roof's surface on side s: u from corner to corner (-1..1), v up from the eave (0..1), dy above it */
function surface({ y, eave, top, rise, lift }: Roof) {
  return (s: number, u: number, v: number, dy: number): Vec3 => {
    const w = lerp(eave, top, v) + 0.5 * lift * Math.abs(u) ** 5 * (1 - v) * (1 - v),
      yy = y + rise * (0.45 * v + 0.55 * v * v) + lift * Math.abs(u) ** 3.2 * (1 - v) ** 2 + dy,
      a = (s * Math.PI) / 2,
      px = u * w;
    return [px * Math.cos(a) + w * Math.sin(a), yy, -px * Math.sin(a) + w * Math.cos(a)];
  };
}
/** How far under the tiles the soffit, the flying rafters and the lower rafters lie, m */
const SOFFIT = 0.2,
  FLYING = 0.265,
  LOWER = 0.39;
/** The height of the underside of the lower rafters in the middle of a side, w out from the axis */
export const underRafters = (r: Roof, w: number) => {
  const v = (r.eave - w) / (r.eave - r.top);
  return r.y + r.rise * (0.45 * v + 0.55 * v * v) - LOWER - 0.055;
};

/** The upper half of a tube, for a round tile seen from above */
function roll(m: Mesh, line: Vec3[], r: number, u: number, v: number[], color: number) {
  const base = m.count,
    SIDES = 5;
  line.forEach((p, k) => {
    const along = norm(sub(line[Math.min(k + 1, line.length - 1)], line[Math.max(k - 1, 0)])),
      side = norm(cross(along, UP)),
      up = cross(side, along);
    for (let s = 0; s <= SIDES; s++) {
      const a = (s / SIDES) * Math.PI,
        n = add(mul(side, Math.cos(a)), mul(up, Math.sin(a)));
      m.add(mad(p, n, r), n, [u, v[k]], color, TILE);
    }
  });
  for (let k = 0; k + 1 < line.length; k++)
    for (let s = 0; s < SIDES; s++) {
      const a = base + k * (SIDES + 1) + s;
      m.quad(a, a + SIDES + 1, a + SIDES + 2, a + 1);
    }
}
/** The turn that takes +y to the direction n */
function facing(n: Vec3): Quat {
  const axis = cross(UP, n),
    l = Math.hypot(...axis);
  return l < 1e-6 ? [0, 0, 0, 1] : quat(Math.atan2(l, dot(UP, n)), mul(axis, 1 / l));
}

/** A round bar and the cap on the end of one, with no more sides than such small things need: there are thousands */
function round(m: Mesh, line: Vec3[], r: number, sides: number, color: Vec3, mat: number) {
  const base = m.count,
    c = rgba(color, 0.85);
  let arc = 0;
  line.forEach((p, k) => {
    const along = norm(sub(line[Math.min(k + 1, line.length - 1)], line[Math.max(k - 1, 0)])),
      side = norm(cross(along, UP)),
      up = cross(side, along);
    if (k) arc += Math.hypot(...sub(p, line[k - 1]));
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * 2 * Math.PI,
        n = add(mul(side, Math.cos(a)), mul(up, Math.sin(a)));
      m.add(mad(p, n, r), n, [(s / sides) * 0.2, arc * 0.5], c, mat);
    }
  });
  for (let k = 0; k + 1 < line.length; k++)
    for (let s = 0; s < sides; s++) {
      const a = base + k * (sides + 1) + s;
      m.quad(a, a + sides + 1, a + sides + 2, a + 1);
    }
}
function cap(m: Mesh, c: Vec3, prof: Vec2[], sides: number, color: Vec3, mat: number, out: Vec3) {
  const x = norm(cross(UP, out)),
    y = cross(out, x),
    col = rgba(color);
  let before: number[] = [];
  prof.forEach(([r, h], k) => {
    const [r0, h0] = prof[Math.max(k - 1, 0)],
      [r1, h1] = prof[Math.min(k + 1, prof.length - 1)],
      slope = norm([h1 - h0, r0 - r1, 0]),
      row: number[] = [];
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * 2 * Math.PI,
        d = add(mul(x, Math.cos(a)), mul(y, Math.sin(a)));
      row.push(
        m.add(add(mad(c, d, r), mul(out, h)), norm(add(mul(d, slope[0]), mul(out, slope[1]))), [(s / sides) * 0.3, h + r], col, mat),
      );
    }
    if (k) for (let s = 0; s < sides; s++) m.quad(before[s], before[s + 1], row[s + 1], row[s]);
    before = row;
  });
}

export function tiledRoof(m: Mesh, roof: Roof, paint: Vec3) {
  const { eave, top } = roof,
    P = surface(roof),
    NU = 28,
    NV = 10,
    grey = rgba(tileGrey);
  /** u of the line that runs straight down the slope, c from the middle of the side */
  const straight = (c: number, v: number) => c / lerp(eave, top, v);
  for (let s = 0; s < 4; s++) {
    const out = norm(sub(P(s, 0, 0, 0), P(s, 0, 1, 0))),
      flatOut = norm([out[0], 0, out[2]]);
    for (const [dy, under] of [
      [0, false],
      [-SOFFIT, true],
    ] as const) {
      const base = m.count;
      for (let j = 0; j <= NV; j++)
        for (let k = 0; k <= NU; k++) {
          const u = (k / NU) * 2 - 1,
            v = j / NV,
            e = 0.01,
            du = sub(P(s, Math.min(u + e, 1), v, dy), P(s, Math.max(u - e, -1), v, dy)),
            dv = sub(P(s, u, v + e, dy), P(s, u, v - e, dy));
          let n = norm(cross(du, dv));
          if (n[1] < 0 !== under) n = mul(n, -1);
          const w = lerp(eave, top, v);
          m.add(
            P(s, u, v, dy),
            n,
            under ? [u * w * 0.5, v * 2] : [(u * w) / 2.2, (-v * (eave - top)) / 1.75],
            under ? rgba([0.17, 0.085, 0.05], lerp(0.7, 0.2, v)) : grey,
            under ? WOOD : TILE,
          );
        }
      const w = NU + 1;
      for (let j = 0; j < NV; j++)
        for (let k = 0; k < NU; k++) {
          const a = base + j * w + k;
          if (under) m.quad(a, a + w, a + w + 1, a + 1);
          else m.quad(a, a + 1, a + w + 1, a + w);
        }
    }
    // the edge: two boards one over the other, the lower set back, and the lips of the flat tiles hanging over them
    for (let k = 0; k < NU; k++) {
      const u0 = (k / NU) * 2 - 1,
        u1 = ((k + 1) / NU) * 2 - 1,
        edge = (v: number, lo: number, hi: number, color: Vec3, mat: number) =>
          m.face([P(s, u0, v, lo), P(s, u1, v, lo), P(s, u1, v, hi), P(s, u0, v, hi)], color, mat);
      edge(0.012, -0.215, -0.13, mul(paint, 0.62), PAINT);
      edge(0.004, -0.13, -0.045, [0.15, 0.09, 0.055], WOOD);
      edge(-0.004, -0.045, 0.015, [0.07, 0.072, 0.075], WOOD);
      m.face([P(s, u0, 0.012, -0.13), P(s, u1, 0.012, -0.13), P(s, u1, 0.004, -0.13), P(s, u0, 0.004, -0.13)], [0.06, 0.04, 0.03], WOOD);
    }
    // the round tiles, each row up to the ridge of the hip, and the end tile of each with its raised rim and boss
    const rows = Math.floor(eave / PITCH - 0.6);
    for (let k = -rows - 1; k <= rows; k++) {
      const c = (k + 0.5) * PITCH,
        ends = Math.min(1, (eave - Math.abs(c)) / (eave - top)) - 0.01;
      if (ends < 0.02) continue;
      const n = Math.max(2, Math.ceil(ends * 6)),
        vs = Array.from({ length: n + 1 }, (_, i) => -0.008 + (ends + 0.008) * (i / n)),
        line = vs.map(v => P(s, Math.max(-1, Math.min(1, straight(c, v))), v, 0.012));
      roll(
        m,
        line,
        0.072,
        c / 2.2,
        vs.map(v => (-v * (eave - top)) / 1.75),
        grey,
      );
      cap(
        m,
        line[0],
        [
          [0.078, -0.03],
          [0.079, 0.008],
          [0.064, 0.011],
          [0.056, 0.002],
          [0.03, 0.004],
          [0, 0.014],
        ],
        10,
        [0.105, 0.107, 0.112],
        WOOD,
        norm(add(flatOut, [0, -0.12, 0])),
      );
    }
    // two rows of rafters: round ones from the wall to over the brackets, square ones flying out over them to the edge, their ends ochre
    const pitch = 0.33,
      nr = Math.floor(eave / pitch - 0.8);
    for (let k = -nr; k <= nr; k++) {
      const c = k * pitch,
        ends = Math.min(0.9, (eave - Math.abs(c)) / (eave - top)) - 0.03,
        on = (v: number, dy: number) => P(s, Math.max(-1, Math.min(1, straight(c, v))), v, dy);
      for (const [v0, v1, dy, w, square] of [
        [0.02, 0.4, -FLYING, 0.038, true],
        [0.24, 0.86, -LOWER, 0.05, false],
      ] as const) {
        const far = Math.min(v1, ends);
        if (far - v0 < 0.05) continue;
        const pts = [0, 0.5, 1].map(t => on(lerp(v0, far, t), dy)),
          tip = norm(sub(pts[0], pts[1])),
          tint = mul(paint, 0.72 + 0.12 * Math.sin(k * 7.7 + s));
        if (square) {
          for (let i = 0; i < 2; i++) {
            const d = sub(pts[i + 1], pts[i]),
              l = Math.hypot(...d),
              dir = mul(d, 1 / l),
              side = mul(norm(cross(dir, UP)), w),
              up = mul(norm(cross(side, dir)), w * 1.25),
              q = [pts[i], pts[i + 1]].map(p => [
                add(sub(p, side), up),
                sub(sub(p, side), up),
                add(sub(p, up), side),
                add(add(p, side), up),
              ]);
            for (let e = 0; e < 3; e++) m.face([q[1][e], q[1][e + 1], q[0][e + 1], q[0][e]], tint, PAINT, [0.1, l * 0.6], 0.7);
          }
          m.box(add(pts[0], mul(tip, 0.012)), [w + 0.004, w * 1.25 + 0.004, 0.014], turnTo(tip), { color: ochre, mat: WOOD, bevel: 0.004 });
        } else {
          round(m, pts, w, 7, tint, PAINT);
          cap(
            m,
            pts[0],
            [
              [w + 0.003, -0.01],
              [w + 0.003, 0.012],
              [0, 0.014],
            ],
            8,
            ochre,
            WOOD,
            tip,
          );
        }
      }
    }
    // the beam the flying rafters rest on
    const bar = Array.from({ length: 15 }, (_, k) => P(s, (k / 7 - 1) * 0.995, 0.255, -FLYING - 0.06));
    m.tube(bar, new Array(15).fill(0.045), 8, { color: mul(paint, 0.8), mat: PAINT, uv: [0.3, 0.5] });
    // the ridge along the hip: courses of flat tiles, a round one along the top, and at its foot the mask that keeps evil away
    const hip = (lo: number, dy: number) => Array.from({ length: 13 }, (_, k) => P(s, 1, lo + (0.99 - lo) * (k / 12), dy));
    const down = norm(sub(P(s, 1, 0, 0), P(s, 1, 0.08, 0))),
      flat = norm([down[0], 0, down[2]]),
      wide = cross(UP, flat);
    for (let c = 0; c < 4; c++) {
      const h = 0.05 + c * 0.055,
        w = 0.15 - c * 0.012,
        line = hip(0.045, h);
      for (const g of [-1, 1])
        for (let k = 0; k + 1 < line.length; k++) {
          const [a, b] = [line[k], line[k + 1]],
            lip = mul(wide, g * w),
            lift: Vec3 = [0, 0.04, 0],
            quad: [Vec3, Vec3, Vec3, Vec3] = [add(a, lip), add(b, lip), add(add(b, lip), lift), add(add(a, lip), lift)];
          m.face(g < 0 ? [quad[1], quad[0], quad[3], quad[2]] : quad, [0.12, 0.122, 0.128], WOOD, [1, 0.1]);
          const inner = mul(wide, g * (w - 0.03)),
            step: [Vec3, Vec3, Vec3, Vec3] = [
              add(add(a, lip), lift),
              add(add(b, lip), lift),
              add(add(b, inner), lift),
              add(add(a, inner), lift),
            ];
          m.face(g < 0 ? [step[1], step[0], step[3], step[2]] : step, [0.1, 0.102, 0.108], WOOD, [1, 0.1]);
        }
    }
    m.tube(hip(0.03, 0.29), new Array(13).fill(0.085), 12, { color: [0.13, 0.132, 0.138], mat: WOOD, uv: [0.3, 0.5] });
    mask(m, P(s, 1, 0.03, 0.2), flat, wide);
    // the corner rafter, its end capped with bronze, and the wind bell with its clapper and the leaf that catches the wind
    const beam = [0.03, 0.3, 0.6, 0.86].map(v => P(s, 1, v, -0.36));
    m.tube(beam, [0.085, 0.095, 0.1, 0.1], 8, { color: mul(paint, 0.8), mat: PAINT, uv: [0.4, 0.5] });
    m.lathe(
      beam[0],
      [
        [0.093, -0.14],
        [0.097, 0],
        [0.08, 0.015],
        [0.02, 0.025],
        [0, 0.04],
      ],
      12,
      { color: bronze, mat: WOOD | METAL, q: facing(norm(sub(beam[0], beam[1]))) },
    );
    const at = add(beam[0], [0, -0.09, 0]),
      metal = { color: bronze, mat: WOOD | METAL };
    m.tube([at, add(at, [0, -0.16, 0])], [0.007, 0.007], 5, metal);
    m.lathe(
      add(at, [0, -0.5, 0]),
      [
        [0.122, -0.02],
        [0.13, 0],
        [0.115, 0.05],
        [0.105, 0.16],
        [0.1, 0.26],
        [0.075, 0.315],
        [0.03, 0.335],
        [0.02, 0.36],
        [0, 0.365],
      ],
      20,
      metal,
    );
    m.lathe(
      add(at, [0, -0.5, 0]),
      [
        [0, 0.03],
        [0.1, 0.028],
        [0.112, -0.018],
        [0.122, -0.02],
      ],
      20,
      { color: [0.03, 0.025, 0.02], mat: WOOD },
    );
    m.tube([add(at, [0, -0.45, 0]), add(at, [0, -0.68, 0])], [0.004, 0.004], 4, metal);
    m.box(add(at, [0, -0.75, 0]), [0.055, 0.07, 0.004], quat(s * 0.9 + 0.4, UP), { ...metal, bevel: 0.002 });
  }
}
/** The turn that takes +z to the horizontal-ish direction d and keeps y up */
function turnTo(d: Vec3): Quat {
  const yaw = quat(Math.atan2(d[0], d[2]), UP),
    pitch = quat(-Math.asin(Math.max(-1, Math.min(1, d[1]))), [1, 0, 0]);
  return times(yaw, pitch);
}
const times = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];

/** The demon tile at the end of a ridge: a shield with curled feet, brows, eyes, a nose, tusks and two horns. c: its middle; out: where it looks */
function mask(m: Mesh, c: Vec3, out: Vec3, wide: Vec3) {
  const look = { color: [0.125, 0.127, 0.132] as Vec3, mat: WOOD },
    at = (x: number, y: number, z: number): Vec3 => add(add(add(c, mul(wide, x)), [0, y, 0]), mul(out, z)),
    q = facing(out);
  m.lathe(
    at(0, 0.02, -0.02),
    [
      [0.235, -0.03],
      [0.24, 0.02],
      [0.215, 0.045],
      [0.195, 0.03],
      [0.12, 0.055],
      [0, 0.075],
    ],
    24,
    { ...look, q },
  );
  for (const g of [-1, 1]) {
    m.tube(
      [at(g * 0.02, 0.05, 0.075), at(g * 0.07, 0.1, 0.085), at(g * 0.14, 0.1, 0.055), at(g * 0.17, 0.06, 0.03)],
      [0.02, 0.026, 0.022, 0.01],
      8,
      look,
    );
    m.lathe(
      at(g * 0.075, 0.045, 0.045),
      [
        [0.034, 0],
        [0.028, 0.02],
        [0, 0.03],
      ],
      12,
      { ...look, q },
    );
    m.tube([at(g * 0.045, -0.085, 0.06), at(g * 0.06, -0.06, 0.09), at(g * 0.055, -0.02, 0.1)], [0.014, 0.013, 0.003], 7, look);
    m.tube([at(g * 0.1, 0.17, 0), at(g * 0.15, 0.26, 0.02), at(g * 0.13, 0.36, 0.05)], [0.034, 0.024, 0.004], 9, look);
    const curl: Vec3[] = [],
      r: number[] = [];
    for (let k = 0; k <= 16; k++) {
      const t = k / 16,
        a = -Math.PI / 2 - t * 7.5,
        d = 0.075 * (1 - 0.75 * t);
      curl.push(at(g * (0.24 - Math.cos(a) * d), -0.15 + Math.sin(a) * d + 0.02, 0));
      r.push(0.03 * (1 - 0.4 * t));
    }
    m.tube([at(g * 0.1, -0.2, 0), ...curl], [0.034, ...r], 8, look);
  }
  m.lathe(
    at(0, 0, 0.055),
    [
      [0.036, 0],
      [0.032, 0.03],
      [0.014, 0.05],
      [0, 0.054],
    ],
    12,
    { ...look, q },
  );
  m.tube([at(-0.1, -0.08, 0.05), at(0, -0.1, 0.075), at(0.1, -0.08, 0.05)], [0.012, 0.018, 0.012], 8, look);
}

/** Where a side of a building stands: turned by q, its foot at y */
export type Side = (p: Vec3) => Vec3;
/** A bracket arm along dir, its underside rounded up towards its ends. c: its middle; half its length; h, w: half its height and width */
function arm(m: Mesh, c: Vec3, dir: Vec3, half: number, h: number, w: number, color: Vec3) {
  const side = mul(norm(cross(dir, UP)), w),
    N = 7,
    low = (t: number) => -h + 1.35 * h * Math.max(0, (Math.abs(t) - 0.62) / 0.38) ** 2,
    pt = (t: number, y: number, g: number): Vec3 => add(add(mad(c, dir, half * t), mul(side, g)), [0, y, 0]);
  for (let k = 0; k < N; k++) {
    const [a, b] = [(k / N) * 2 - 1, ((k + 1) / N) * 2 - 1];
    m.face([pt(a, low(a), 1), pt(b, low(b), 1), pt(b, h, 1), pt(a, h, 1)], color, PAINT, [0.1, 0.1], 0.8);
    m.face([pt(b, low(b), -1), pt(a, low(a), -1), pt(a, h, -1), pt(b, h, -1)], color, PAINT, [0.1, 0.1], 0.8);
    m.face([pt(a, low(a), -1), pt(b, low(b), -1), pt(b, low(b), 1), pt(a, low(a), 1)], mul(color, 0.8), PAINT, [0.1, 0.1], 0.65);
  }
  m.face([pt(-1, h, 1), pt(1, h, 1), pt(1, h, -1), pt(-1, h, -1)], color, PAINT, [0.1, 1], 0.6);
  for (const g of [-1, 1]) {
    const e: [Vec3, Vec3, Vec3, Vec3] = [pt(g, low(g), g), pt(g, low(g), -g), pt(g, h, -g), pt(g, h, g)];
    m.face(e, ochre, WOOD, [0.2, 0.1]);
  }
}
/** A bearing block: square, its lower half cut in towards its foot. c: the middle of its foot; r: half its width; h: its height */
function bearing(m: Mesh, c: Vec3, r: number, h: number, x: Vec3, z: Vec3, color: Vec3) {
  const rim = (y: number, w: number) =>
      [
        [-1, 1],
        [1, 1],
        [1, -1],
        [-1, -1],
      ].map(([a, b]): Vec3 => add(add(add(c, mul(x, a * w)), mul(z, b * w)), [0, y, 0])),
    levels = [rim(0, r * 0.7), rim(h * 0.2, r * 0.76), rim(h * 0.45, r), rim(h, r)];
  for (let l = 0; l < 3; l++)
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      m.face([levels[l][k], levels[l][n], levels[l + 1][n], levels[l + 1][k]], color, PAINT, [0.15, 0.1], l < 2 ? 0.7 : 0.9);
    }
  m.face([levels[3][0], levels[3][1], levels[3][2], levels[3][3]], color, PAINT, [0.15, 0.15], 0.5);
  m.face([levels[0][3], levels[0][2], levels[0][1], levels[0][0]], mul(color, 0.6), PAINT, [0.15, 0.15], 0.5);
}
/** The brackets along one side of a building, from the heads of the posts (at xs, y0) out to the beam under the rafters, `steps` steps out: on each post
 *  a great block, arms along the wall and out from it, small blocks at their ends, a slanting tail beam; between the posts struts; and the beam itself.
 *  T places the side, q turns it; hw: where its posts stand; lifted: a hair higher on every other side, so that nothing lies in one plane at the corners */
export function brackets(
  m: Mesh,
  T: Side,
  q: Quat,
  xs: number[],
  hw: number,
  y0: number,
  y1: number,
  steps: number,
  reach: number,
  paint: Vec3,
  lifted: number,
) {
  const X = qrot(q, [1, 0, 0]),
    O = qrot(q, [0, 0, 1]),
    rise = (y1 - y0 - 0.1) / steps,
    yOf = (t: number) => y0 + 0.02 + rise * t + lifted,
    ah = rise * 0.27,
    bh = rise * 0.4,
    dark = mul(paint, 0.88);
  for (const x of xs) {
    const corner = Math.abs(Math.abs(x) - hw) < 0.01;
    bearing(m, T([x, y0 - 0.12 + lifted, hw]), 0.2 - lifted, 0.2, X, O, mul(paint, 0.9));
    for (let t = 0; t < steps; t++) {
      const y = yOf(t) + ah + 0.06;
      // out from the wall, longer with each step
      arm(m, T([x, y - 0.012, hw + (t + 1) * reach * 0.5 - 0.1]), O, (t + 1) * reach * 0.5 + 0.2, ah * 0.96, 0.062, dark);
      // along the wall, under each step a longer one
      for (let l = 0; l <= t; l++) {
        const half = 0.36 + 0.13 * (t - l),
          at = T([x, y, hw + l * reach]);
        arm(m, at, X, half, ah, 0.066, paint);
        for (const e of [-1, 0, 1])
          bearing(m, T([x + e * (half - 0.09), y + ah, hw + l * reach]), 0.085 - lifted, bh, X, O, mul(paint, 1.06));
      }
      bearing(m, T([x, y + ah, hw + (t + 1) * reach]), 0.088, bh, X, O, mul(paint, 1.06));
    }
    // the tail beam, slanting down and out, its end cut and painted; at a corner also along the diagonal
    const from = T([x, y1 - 0.02 + lifted, hw + 0.1]),
      to = T([x, y0 + rise * (steps - 1) * 0.72 + lifted, hw + reach * (steps + 0.55)]);
    if (steps > 1) {
      const ways: [Vec3, Vec3][] = [[from, to]];
      if (corner && x > 0)
        ways.push([
          T([x + 0.05, y1 - 0.02, hw + 0.05]),
          T([x + reach * (steps + 0.7), y0 + rise * (steps - 1) * 0.72, hw + reach * (steps + 0.7)]),
        ]);
      for (const [a, b] of ways) {
        const d = sub(b, a),
          dir = norm(d),
          c = mul(add(a, b), 0.5);
        m.box(c, [0.058, 0.075, Math.hypot(...d) / 2], turnTo(dir), { color: dark, mat: PAINT, bevel: 0.008, ao: 0.8 });
        m.box(mad(b, dir, 0.008), [0.062, 0.079, 0.012], turnTo(dir), { color: ochre, mat: WOOD, bevel: 0.004 });
      }
    }
  }
  // between the posts: a strut, wide at its foot like the legs of a frog, with a block on it
  for (let k = 0; k + 1 < xs.length; k++) {
    const x = (xs[k] + xs[k + 1]) / 2,
      tall = rise * 0.85,
      N = 9;
    for (const g of [-1, 1])
      for (let i = 0; i < N; i++) {
        const c = (t: number): Vec2 => [g * (0.05 + 0.4 * t ** 2.2), tall * (1 - t) ** 0.8],
          [a, b] = [c(i / N), c((i + 1) / N)],
          w = 0.035 + 0.05 * Math.sin((i / N) * Math.PI);
        m.box(
          T([x + (a[0] + b[0]) / 2, y0 + (a[1] + b[1]) / 2 + 0.02, hw + 0.03]),
          [Math.hypot(b[0] - a[0], b[1] - a[1]) / 2 + 0.012, w, i % 2 ? 0.05 : 0.047],
          times(q, quat(Math.atan2(b[1] - a[1], b[0] - a[0]), [0, 0, 1])),
          {
            color: paint,
            mat: PAINT,
            bevel: 0.006,
          },
        );
      }
    bearing(m, T([x, y0 + tall, hw + 0.03]), 0.1, bh * 1.2, X, O, mul(paint, 1.06));
    m.lathe(
      T([x, y0 + tall * 0.42, hw + 0.045]),
      [
        [0.075, 0],
        [0.068, 0.02],
        [0.03, 0.026],
        [0, 0.04],
      ],
      12,
      { color: ochre, mat: WOOD, q: facing(O) },
    );
  }
  // beams that run from cluster to cluster: against the wall, and out under the rafters
  const long = hw + reach * steps + 0.42;
  m.box(T([0, y1 - 0.075 + lifted, hw]), [hw - lifted * 20, 0.07, 0.075 - lifted / 2], q, {
    color: paint,
    mat: PAINT,
    bevel: 0.01,
    ao: 0.8,
  });
  m.box(T([0, y1 - 0.045 + lifted, hw + reach * steps]), [long, 0.06, 0.07], q, { color: paint, mat: PAINT, bevel: 0.012, ao: 0.85 });
  for (const g of [-1, 1])
    m.box(T([g * (long + 0.008), y1 - 0.045 + lifted, hw + reach * steps]), [0.012, 0.064, 0.074], q, {
      color: ochre,
      mat: WOOD,
      bevel: 0.004,
    });
}
/** A bronze cover over the nails where a beam crosses a post: six petals round a knob. c on the face of the beam, out where it looks */
export function nailCover(m: Mesh, c: Vec3, out: Vec3, r: number) {
  const prof = [
    [1, 0],
    [0.9, 0.12],
    [0.6, 0.16],
    [0.34, 0.14],
    [0.26, 0.4],
    [0, 0.56],
  ].map(([a, b]): Vec2 => [a * r, b * r]);
  cap(m, c, prof, 8, mul(bronze, 1.1), WOOD | METAL, out);
}
