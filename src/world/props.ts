// The small things of a household, each modelled here once in its own frame (y up, standing on 0 unless said) and then put wherever it is needed:
// buckets, a flat basket, an axe, a bench, a chest of drawers, a travelling chest, a low table, bowls, pots, pears, sweet potatoes
import { UP, mad, mul, norm, qrot, quat, vnoise, type Quat, type Vec2, type Vec3 } from '../math.js';
import { ID, MAT, METAL, Mesh, SKIN, TRIPLANAR, rgba } from './mesh.js';

const WOOD = MAT.WOOD,
  X: Vec3 = [1, 0, 0],
  oak: Vec3 = [0.44, 0.31, 0.19],
  dark: Vec3 = [0.3, 0.19, 0.11],
  iron: Vec3 = [0.14, 0.135, 0.13],
  brass: Vec3 = [0.5, 0.36, 0.15],
  hoop: Vec3 = [0.36, 0.28, 0.15],
  glaze = MAT.ROCK | SKIN;

/** Staves round a bottom, r0 wide there and r1 at the brim, h high, two hoops of twisted bamboo round them */
function staved(m: Mesh, r0: number, r1: number, h: number, hoops: number[]) {
  const N = 17,
    t = 0.013,
    at = (r: number, a: number, y: number): Vec3 => [Math.cos(a) * r, y, Math.sin(a) * r];
  for (let k = 0; k < N; k++) {
    // no two staves are as wide, as high or as brown as each other; between them runs a thin dark joint
    const w = (j: number) => ((j + 0.22 * vnoise((j % N) * 3.7, 1.3, h * 9)) / N) * 2 * Math.PI,
      a = w(k) + 0.012,
      b = w(k + 1) - 0.012,
      top = h * (1 - 0.012 * Math.abs(vnoise(k * 5.1, 7, h))),
      col = rgba(mul(oak, 0.82 + 0.3 * (0.5 + 0.5 * vnoise(k * 2.9, 3, h * 5)))),
      S = 3,
      u = k * 0.173;
    const strip = (lo: (a: number) => Vec3, hi: (a: number) => Vec3, n: (a: number) => Vec3, v: number, out: boolean) => {
      const base = m.count;
      for (let i = 0; i <= S; i++) {
        const x = a + ((b - a) * i) / S;
        m.add(lo(x), n(x), [u + (x - a) * r1, 0], col, MAT.TIMBER);
        m.add(hi(x), n(x), [u + (x - a) * r1, v], col, MAT.TIMBER);
      }
      for (let i = 0; i < S; i++) {
        const j = base + i * 2;
        if (out) m.quad(j, j + 1, j + 3, j + 2);
        else m.quad(j, j + 2, j + 3, j + 1);
      }
    };
    const n = (x: number): Vec3 => [Math.cos(x), 0, Math.sin(x)];
    strip(
      x => at(r0, x, 0),
      x => at(r1, x, top),
      n,
      h,
      true,
    );
    strip(
      x => at(r0 - t, x, 0.02),
      x => at(r1 - t, x, top),
      x => mul(n(x), -1),
      h,
      false,
    );
    strip(
      x => at(r1, x, top),
      x => at(r1 - t, x, top),
      () => UP as Vec3,
      t,
      true,
    );
  }
  m.lathe(
    [0, 0, 0],
    [
      [r0 - t * 0.5, 0.022],
      [0, 0.022],
    ],
    24,
    { color: mul(oak, 0.6), mat: WOOD },
  );
  for (const y of hoops) {
    const r = r0 + ((r1 - r0) * y) / h + 0.003;
    for (const s of [0, 1]) {
      const pts = Array.from({ length: 49 }, (_, i): Vec3 => {
        const a = (i / 48) * 2 * Math.PI;
        return at(r + 0.002 * Math.sin(a * 14 + s * Math.PI), a, y + 0.005 * Math.cos(a * 14 + s * Math.PI));
      });
      m.tube(pts, new Array(49).fill(0.0048), 6, { color: mul(hoop, s ? 0.85 : 1), mat: MAT.STRAW, uv: [0.2, 4] });
    }
  }
}
/** A round thing turned or thrown, from its profile */
const turned = (m: Mesh, prof: Vec2[], color: Vec3, mat: number, sides = 28, y = 0) =>
  m.lathe([0, y, 0], prof, sides, { color, mat, uv: [1.2, 1.2] });
/** A chest: boards on a frame, iron on its corners */
function corners(m: Mesh, c: Vec3, h: Vec3, w: number) {
  for (const x of [-1, 1])
    for (const y of [-1, 1])
      m.box(
        [c[0] + x * (h[0] - w / 2 + 0.002), c[1] + y * (h[1] - w / 2 + 0.002), c[2] + h[2] + 0.001],
        [w / 2, w / 2, 0.0025],
        undefined,
        {
          color: iron,
          mat: WOOD | METAL,
          bevel: 0.001,
        },
      );
}
function fruit(m: Mesh, c: Vec3, r: number) {
  m.lathe(
    [c[0], c[1] - r, c[2]],
    [
      [0, r * 0.1],
      [r * 0.4, 0],
      [r * 0.86, r * 0.42],
      [r, r],
      [r * 0.84, r * 1.62],
      [r * 0.4, r * 1.96],
      [r * 0.1, r * 1.88],
      [0, r * 1.84],
    ],
    16,
    { color: [0.4, 0.27, 0.07], mat: WOOD | SKIN },
  );
  m.tube([[c[0], c[1] + r * 0.85, c[2]] as Vec3, [c[0] + r * 0.12, c[1] + r * 1.35, c[2]] as Vec3], [0.0022, 0.0028], 5, {
    color: [0.12, 0.075, 0.04],
    mat: WOOD,
  });
}

const MAKE: Record<string, (m: Mesh) => void> = {
  wooden_bucket_01(m) {
    staved(m, 0.135, 0.168, 0.29, [0.06, 0.22]);
    // two staves stand up and carry the bar it is lifted by
    for (const s of [-1, 1]) m.box([s * 0.166, 0.3, 0], [0.008, 0.075, 0.026], undefined, { color: oak, mat: MAT.TIMBER, bevel: 0.004 });
    m.tube([[-0.19, 0.345, 0] as Vec3, [0, 0.352, 0] as Vec3, [0.19, 0.345, 0] as Vec3], [0.011, 0.013, 0.011], 10, {
      color: mul(oak, 0.85),
      mat: WOOD,
    });
  },
  wooden_bucket_02(m) {
    staved(m, 0.27, 0.305, 0.35, [0.05, 0.11, 0.27]);
    for (const s of [-1, 1])
      m.box([s * 0.312, 0.245, 0], [0.012, 0.018, 0.07], undefined, { color: mul(oak, 0.7), mat: MAT.TIMBER, bevel: 0.005 });
  },
  wicker_basket_01(m) {
    // flat and oval: stakes that rise from the bottom, weavers going in front of one and behind the next, a bound rim
    const N = 38,
      e = (a: number, r: number, y: number): Vec3 => [Math.cos(a) * r * 0.19, y, Math.sin(a) * r * 0.145],
      cane: Vec3 = [0.42, 0.29, 0.14];
    for (let j = 0; j < 9; j++) {
      const y = 0.008 + j * 0.0115,
        r = 0.86 + 0.14 * Math.sqrt(j / 8),
        pts = Array.from({ length: N * 2 + 1 }, (_, i) =>
          e((i / (N * 2)) * 2 * Math.PI, r + 0.022 * Math.sin(((i + (j % 2) * 2) * Math.PI) / 2), y),
        );
      m.tube(pts, new Array(pts.length).fill(0.0058), 5, {
        color: mul(cane, 0.8 + 0.3 * Math.abs(vnoise(j * 3.1, 2, 5))),
        mat: MAT.STRAW,
        uv: [0.1, 0.8],
      });
    }
    for (let i = 0; i < N; i++) {
      const a = ((i + 0.25) / N) * 2 * Math.PI;
      m.tube([e(a, 0.85, 0), e(a, 0.95, 0.045), e(a, 1, 0.105)], [0.004, 0.004, 0.0035], 5, { color: mul(cane, 0.75), mat: WOOD });
    }
    for (let k = 0; k < 11; k++) {
      const z = (k / 10 - 0.5) * 1.7,
        x = Math.sqrt(1 - z * z * 0.98) * 0.86;
      m.box([0, 0.006 + 0.003 * (k % 2), z * 0.145], [x * 0.19, 0.002, 0.0095], undefined, {
        color: mul(cane, 0.7 + 0.05 * (k % 3)),
        mat: MAT.STRAW,
        bevel: 0.001,
      });
    }
    for (const s of [0, 1]) {
      const pts = Array.from({ length: 91 }, (_, i) => {
        const a = (i / 90) * 2 * Math.PI;
        return e(a, 1.01 + 0.02 * Math.sin(a * 24 + s * Math.PI), 0.11 + 0.004 * Math.cos(a * 24 + s * Math.PI));
      });
      m.tube(pts, new Array(91).fill(0.0062), 6, { color: mul(cane, s ? 0.95 : 1.15), mat: MAT.STRAW, uv: [0.1, 0.8] });
    }
  },
  wooden_axe_02(m) {
    // it stands on the end of its handle, 0.28 under the origin; the head at 0.36, its edge towards +z
    const N = 14,
      pts = Array.from({ length: N }, (_, i): Vec3 => {
        const t = i / (N - 1);
        return [0, -0.28 + 0.7 * t, 0.012 * Math.sin(t * 5.2) - 0.012 * (1 - t) ** 6];
      });
    m.tube(
      pts,
      pts.map((_, i) => 0.0165 - 0.003 * Math.sin((i / (N - 1)) * Math.PI) + (i < 2 ? 0.004 : 0)),
      10,
      { color: [0.46, 0.33, 0.2], mat: WOOD, uv: [0.12, 0.7] },
    );
    // the iron: a poll, cheeks that thin out, and a bright ground edge that sweeps out downwards. Rows from the back to the edge: z, half height, half thickness
    const rows = [
        [-0.032, 0.024, 0.017],
        [0, 0.026, 0.021],
        [0.03, 0.025, 0.015],
        [0.08, 0.034, 0.009],
        [0.13, 0.047, 0.005],
        [0.152, 0.052, 0.0035],
        [0.166, 0.054, 0.0004],
      ],
      ring = ([z, h, t]: number[], k: number): Vec3[] => {
        const drop = 0.012 * Math.max(0, k - 2) * 0.6;
        return [
          [-t, 0.362 - h - drop, z],
          [t, 0.362 - h - drop, z],
          [t, 0.362 + h * 0.8, z],
          [-t, 0.362 + h * 0.8, z],
        ];
      };
    for (let k = 0; k + 1 < rows.length; k++) {
      const a = ring(rows[k], k),
        b = ring(rows[k + 1], k + 1),
        c: Vec3 = k > 3 ? [0.42, 0.41, 0.4] : iron;
      for (let i = 0; i < 4; i++) m.face([a[i], a[(i + 1) % 4], b[(i + 1) % 4], b[i]], c, WOOD | METAL);
    }
    const back = ring(rows[0], 0);
    m.face([back[3], back[2], back[1], back[0]], iron, WOOD | METAL);
  },
  wooden_stool_02(m) {
    m.box([0, 0.163, 0], [0.132, 0.019, 0.091], undefined, { color: oak, mat: MAT.TIMBER, bevel: 0.004, uvScale: 2 });
    for (const s of [-1, 1])
      m.box([s * 0.09, 0.072, 0], [0.012, 0.074, 0.074], undefined, { color: mul(oak, 0.85), mat: MAT.TIMBER, bevel: 0.004, uvScale: 2 });
    m.box([0, 0.075, 0], [0.088, 0.014, 0.008], undefined, { color: mul(oak, 0.75), mat: MAT.TIMBER, bevel: 0.003, uvScale: 2 });
  },
  ceramic_pot(m) {
    turned(
      m,
      [
        [0, 0],
        [0.13, 0],
        [0.2, 0.06],
        [0.245, 0.17],
        [0.225, 0.27],
        [0.17, 0.315],
        [0.165, 0.33],
        [0.19, 0.345],
        [0.178, 0.35],
        [0.15, 0.325],
        [0.14, 0.27],
      ],
      [0.12, 0.085, 0.06],
      glaze,
      32,
    );
    // its lid, with a knob, and an ear on either side
    turned(
      m,
      [
        [0.172, 0.335],
        [0.12, 0.358],
        [0.03, 0.366],
        [0.022, 0.376],
        [0.032, 0.392],
        [0, 0.398],
      ],
      [0.15, 0.1, 0.065],
      glaze,
    );
    for (const s of [-1, 1])
      m.tube(
        Array.from({ length: 9 }, (_, i): Vec3 => {
          const a = (i / 8 - 0.5) * 2.6;
          return [s * (0.2 + 0.1 * Math.cos(a)), 0.235, 0.075 * Math.sin(a)];
        }),
        new Array(9).fill(0.014),
        8,
        { color: [0.12, 0.085, 0.06], mat: glaze },
      );
  },
  chinese_tea_table(m) {
    const T = 0.42;
    m.box([0, 0.48, 0], [T, 0.018, T], undefined, { color: dark, mat: WOOD, bevel: 0.007, uvScale: 1 });
    for (const [x, z] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      // cabriole legs: out at the knee, in above a small turned-out foot
      m.tube(
        [0.462, 0.4, 0.3, 0.16, 0.05, 0.012].map((y, i): Vec3 => {
          const o = [0.345, 0.372, 0.362, 0.342, 0.345, 0.362][i];
          return [x * o, y, z * o];
        }),
        [0.034, 0.036, 0.028, 0.019, 0.018, 0.026],
        10,
        { color: dark, mat: WOOD, uv: [0.2, 0.7] },
      );
    }
    for (const s of [-1, 1]) {
      m.box([0, 0.435, s * 0.355], [0.33, 0.028, 0.01], undefined, { color: mul(dark, 0.85), mat: MAT.TIMBER, bevel: 0.004 });
      m.box([s * 0.355, 0.435, 0], [0.01, 0.028, 0.33], undefined, { color: mul(dark, 0.85), mat: MAT.TIMBER, bevel: 0.004 });
    }
  },
  vintage_wooden_drawer_01_body(m) {
    const w = 0.858,
      h = 1.09,
      d = 0.42,
      t = 0.022,
      o = { color: [0.5, 0.33, 0.2] as Vec3, mat: WOOD, bevel: 0.006, uvScale: 1 };
    for (const s of [-1, 1]) m.box([s * (w - t), h / 2 + 0.03, 0], [t, h / 2 - 0.03, d], undefined, o);
    m.box([0, h - t, 0], [w, t, d + 0.012], undefined, o);
    m.box([0, 0.09, 0], [w - t, 0.035, d - 0.01], undefined, o);
    m.box([0, h / 2, -d + 0.012], [w - t, h / 2 - 0.05, 0.01], undefined, { ...o, color: mul(o.color, 0.5) });
    m.box([0, 0.552, d - 0.02], [w - t, 0.012, 0.02], undefined, { ...o, color: mul(o.color, 0.8) });
    for (const x of [-0.277, 0.277]) m.box([x, 0.56, d - 0.02], [0.013, 0.43, 0.02], undefined, { ...o, color: mul(o.color, 0.8) });
    for (const x of [-1, 1]) for (const z of [-1, 1]) m.box([x * (w - 0.05), 0.03, z * (d - 0.05)], [0.045, 0.03, 0.045], undefined, o);
    corners(m, [0, h / 2 + 0.03, d], [w, h / 2 - 0.03, 0], 0.075);
  },
  wooden_crate_01(m) {
    const o = { color: [0.42, 0.28, 0.17] as Vec3, mat: WOOD, bevel: 0.006, uvScale: 1.2 };
    m.box([0, 0.15, 0], [0.35, 0.148, 0.19], undefined, o);
    corners(m, [0, 0.15, 0.19], [0.35, 0.148, 0], 0.07);
    // battens round it, and a rope handle at either end
    for (const x of [-0.2, 0.2]) m.box([x, 0.15, 0], [0.022, 0.15, 0.197], undefined, { ...o, color: mul(o.color, 0.75) });
    for (const s of [-1, 1])
      m.tube(
        Array.from({ length: 9 }, (_, i): Vec3 => {
          const a = (i / 8) * Math.PI;
          return [s * (0.352 + 0.045 * Math.sin(a)), 0.215 - 0.035 * Math.sin(a), 0.07 * Math.cos(a)];
        }),
        new Array(9).fill(0.009),
        7,
        { color: [0.42, 0.34, 0.2], mat: MAT.STRAW, uv: [0.3, 5] },
      );
  },
  wooden_crate_01_lid(m) {
    m.box([0, 0.318, 0], [0.36, 0.018, 0.2], undefined, { color: [0.45, 0.3, 0.18], mat: WOOD, bevel: 0.007, uvScale: 1.2 });
    corners(m, [0, 0.318, 0.2], [0.36, 0.018, 0], 0.034);
  },
  wooden_crate_01_latch(m) {
    m.box([0, 0.275, 0.199], [0.022, 0.05, 0.004], undefined, { color: brass, mat: WOOD | METAL, bevel: 0.002 });
    m.box([0, 0.25, 0.206], [0.014, 0.016, 0.006], undefined, { color: mul(brass, 0.7), mat: WOOD | METAL, bevel: 0.003 });
  },
  brass_pot_02(m) {
    turned(
      m,
      [
        [0, 0],
        [0.1, 0.003],
        [0.135, 0.03],
        [0.15, 0.1],
        [0.166, 0.107],
        [0.164, 0.111],
        [0.146, 0.106],
        [0.13, 0.036],
        [0.095, 0.01],
        [0, 0.008],
      ],
      brass,
      WOOD | METAL,
      36,
    );
  },
  wooden_bowl_02(m) {
    turned(
      m,
      [
        [0.03, 0],
        [0.032, 0.008],
        [0.05, 0.022],
        [0.064, 0.05],
        [0.066, 0.072],
        [0.0625, 0.0725],
        [0.058, 0.05],
        [0.04, 0.024],
        [0, 0.016],
      ],
      [0.5, 0.33, 0.2],
      MAT.TIMBER,
    );
  },
  ceramic_vase_01(m) {
    turned(
      m,
      [
        [0, 0],
        [0.055, 0],
        [0.088, 0.07],
        [0.1, 0.16],
        [0.075, 0.25],
        [0.034, 0.315],
        [0.03, 0.36],
        [0.045, 0.398],
        [0.038, 0.4],
        [0.024, 0.36],
        [0.02, 0.3],
      ],
      [0.42, 0.42, 0.4],
      glaze,
    );
  },
  sweet_potato(m) {
    const P: [number, number, number, number][] = [
      [0.004, -0.05, 0, 0.004],
      [0, -0.038, 0.002, 0.014],
      [-0.003, -0.015, 0, 0.026],
      [0.002, 0.012, -0.002, 0.027],
      [0.004, 0.034, 0, 0.016],
      [0, 0.05, 0.003, 0.004],
    ];
    m.tube(
      P.map((p): Vec3 => [p[0], p[1], p[2]]),
      P.map(p => p[3]),
      12,
      { color: [0.15, 0.05, 0.055], mat: MAT.SOIL | TRIPLANAR },
    );
    m.tube(
      P.map((p): Vec3 => [p[0], p[1], p[2]]),
      P.map(p => p[3] + 0.0006),
      12,
      { color: [0.135, 0.042, 0.048], mat: WOOD | SKIN },
    );
  },
  wooden_cutting_board(m) {
    m.box([0, 0.03, 0], [0.22, 0.011, 0.12], undefined, { color: [0.62, 0.47, 0.3], mat: MAT.TIMBER, bevel: 0.004, uvScale: 1.5 });
    for (const x of [-0.14, 0.14])
      m.box([x, 0.01, 0], [0.014, 0.01, 0.11], undefined, { color: [0.5, 0.37, 0.23], mat: MAT.TIMBER, bevel: 0.003 });
  },
};
// the six drawers, each a front with two brass handles and the box behind it
for (let k = 0; k < 6; k++)
  MAKE[`vintage_wooden_drawer_01_drawer0${k + 1}`] = m => {
    const c: Vec3 = [((k % 3) - 1) * 0.553, k < 3 ? 0.775 : 0.346, 0.405];
    m.box([c[0], c[1], c[2] + 0.012], [0.252, 0.203, 0.013], undefined, {
      color: [0.53, 0.35, 0.21],
      mat: WOOD,
      bevel: 0.006,
      uvScale: 1.1,
    });
    m.box([c[0], c[1] - 0.02, c[2] - 0.3], [0.235, 0.16, 0.29], undefined, { color: [0.3, 0.22, 0.14], mat: WOOD, bevel: 0.004 });
    corners(m, [c[0], c[1], c[2] + 0.025], [0.252, 0.203, 0], 0.045);
    m.lathe(
      [c[0], c[1] + 0.03, c[2] + 0.025],
      [
        [0.034, 0],
        [0.03, 0.004],
        [0, 0.005],
      ],
      18,
      { color: iron, mat: WOOD | METAL, q: quat(Math.PI / 2, X) },
    );
    m.tube(
      Array.from({ length: 11 }, (_, i): Vec3 => {
        const a = Math.PI + (i / 10) * Math.PI;
        return [c[0] + 0.05 * Math.cos(a), c[1] + 0.03 + 0.04 * Math.sin(a), c[2] + 0.038];
      }),
      new Array(11).fill(0.0042),
      7,
      { color: brass, mat: WOOD | METAL },
    );
  };
// pears of the round kind, each its middle where the houses expect it
for (const [name, c, r] of [
  ['a', [-0.049, 0.021, -0.01], 0.023],
  ['b', [-0.006, 0.022, -0.061], 0.023],
  ['c', [-0.027, 0.029, 0.03], 0.022],
  ['d', [0.02, 0.022, 0.0], 0.024],
  ['e', [0.014, 0.028, 0.044], 0.0215],
] as [string, Vec3, number][])
  MAKE[`food_pears_asian_01_${name}`] = m => fruit(m, c, r);

const MADE = new Map<string, Mesh>();
/** Puts one at c: turned by q, so many times its own size (a number, or one for each of its own axes), tinted. Parts it has not are left out */
export function prop(m: Mesh, name: string, c: Vec3, q: Quat = [...ID], s: number | Vec3 = 1, tint: Vec3 = [1, 1, 1]) {
  if (!MAKE[name]) return;
  if (!MADE.has(name)) {
    const d = new Mesh();
    MAKE[name](d);
    MADE.set(name, d);
  }
  const d = MADE.get(name)!,
    [sx, sy, sz] = typeof s === 'number' ? [s, s, s] : s,
    base = m.count;
  for (let k = 0; k < d.count; k++) {
    const f = d.f.slice(k * 8, k * 8 + 8),
      col = d.u[k * 2],
      rgb = [0, 8, 16].map((b, i) => (((col >>> b) & 255) / 255) * tint[i]);
    m.add(
      mad(c, qrot(q, [f[0] * sx, f[1] * sy, f[2] * sz]), 1),
      norm(qrot(q, [f[3] / sx, f[4] / sy, f[5] / sz])),
      [f[6], f[7]],
      rgba(rgb, (col >>> 24) / 255),
      d.u[k * 2 + 1],
    );
  }
  for (const i of d.i) m.i.push(base + i);
}
