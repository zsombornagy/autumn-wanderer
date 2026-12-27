// Where everything stands: trees, shrubs, rocks, the buildings along the path. Also what the camera and the wanderer bump into,
// and the tree map (shade under the crowns, and which colour of leaves lies on the ground there)
import { COURT } from './court.js';
import { RNG, UP, add, fbm, fromTo, lerp, mix3, mul, norm, qmul, quat, sat, sstep, type Nums, type Quat, type Vec3 } from '../math.js';
import { heightAt, normalAt, SIZE } from './terrain.js';
import type { Path } from './path.js';
import { pick, type TreeModel } from './nature.js';
import type { Plan, Site } from './village.js';
import { toWorld } from './parts.js';
import { PAGODA_YAW } from './buildings.js';
import { Grid } from './grid.js';

/** Instances: position, scale, rotation, tint (11 floats), then extra values per kind */
/** How flat each of the rock shapes is, high over wide */
export const ROCK_FLATNESS = [0.75, 0.6, 0.95, 0.5, 1.2, 0.7];
export interface Layout {
  /** per species: 11 floats + crown radius, height */
  trees: number[][];
  /** per rock shape: 11 floats + radius */
  rocks: number[][];
  /** pagoda, gate in the lake, small gates, steps, lanterns, pier, then one list per building plan, then fallen branches: 11 floats each */
  props: number[][];
  /** position, radius, colour per lantern */
  lights: number[];
  /** round obstacles for walking: x, z, radius */
  colliders: number[];
  /** for the camera: a sphere x, y, z, radius or a cylinder x, top, z, -radius */
  obstacles: number[];
  /** 1024 x 1024: shade, colour of the fallen leaves (0 crimson to 1 gold), how thick they lie, unused */
  treeMap: Uint8Array;
  pier: Vec3;
}
/** Shapes of fallen branches (nature.ts makeBranch) */
export const BRANCHES = 3;
export const TORII: Vec3 = [13, 0, 44];

export function place(
  h: Float32Array,
  way: Path,
  models: TreeModel[],
  pagoda: Vec3,
  sites: Site[] = [],
  village: Omit<Plan, 'mesh'>[] = [],
): Layout {
  /** on a building's ground, or within margin of it */
  const built = (x: number, z: number, margin: number) => sites.some(s => Math.hypot(x - s.x, z - s.z) < village[s.plan].radius + margin);
  const path = way.points,
    rng = new RNG(2024),
    ground = (x: number, z: number) => heightAt(h, x, z),
    awayFromPagoda = (x: number, z: number) => Math.hypot(x - pagoda[0], z - pagoda[2]);
  const trees: number[][] = models.map(() => []),
    rocks: number[][] = [[], [], [], [], [], []],
    colliders: number[] = [],
    obstacles: number[] = [];
  const ao = new Float32Array(1024 * 1024),
    kindMap = new Float32Array(1024 * 1024).fill(0.2),
    fall = new Float32Array(1024 * 1024);
  const placed = (out: number[], pos: Nums, s: number, q: Nums, tint: Nums) =>
    out.push(pos[0], pos[1], pos[2], s, q[0], q[1], q[2], q[3], tint[0], tint[1], tint[2]);
  const yaw = (a: number): Quat => quat(a, UP),
    white: Vec3 = [1, 1, 1];
  /** Shade and leaf colour on the ground around a tree or rock */
  function paint(px: number, pz: number, r: number, k: number, gold: number, leaves = 0) {
    const s = SIZE / 1024,
      cx = (px / SIZE + 0.5) * 1024,
      cz = (pz / SIZE + 0.5) * 1024,
      n = Math.floor(r / s) + 1;
    for (let y = -n; y <= n; y++)
      for (let x = -n; x <= n; x++) {
        const X = Math.trunc(cx) + x,
          Y = Math.trunc(cz) + y;
        if (X < 0 || Y < 0 || X > 1023 || Y > 1023) continue;
        const d = Math.hypot(X + 0.5 - cx, Y + 0.5 - cz) * s,
          w = k * (1 - sstep(r * 0.35, r, d)),
          i = Y * 1024 + X;
        if (w > 0.05) kindMap[i] = lerp(kindMap[i], gold, w);
        if (leaves) fall[i] = 1 - (1 - fall[i]) * (1 - leaves * (1 - sstep(r * 0.45, r, d)));
        else ao[i] = 1 - (1 - ao[i]) * (1 - w);
      }
  }
  function addTree(m: number, x: number, z: number, s: number, tint: Nums) {
    const y = ground(x, z),
      [w, ht] = models[m].size;
    placed(trees[m], [x, y - 0.05, z], s, yaw(rng.r(0, 6.28)), tint);
    trees[m].push(w * s * 1.12, ht * s * 1.22); // its bounds, for the largest stretch the shader gives it (treeShape, trees.glsl)
    paint(x, z, w * s * (m >= 8 ? 0.9 : 1.05), m >= 8 ? 0.3 : m >= 5 ? 0.85 : 0.75, m < 3 ? 0.08 : m < 5 ? 0.95 : 0.45);
    // what maples and ginkgos have shed, in their own colour, further out than the crown and a little downwind
    if (m < 5) paint(x + 0.8, z + 0.5, w * s * 1.55, 0.9, sat((tint[1] / tint[0] - 0.06) * 1.6), 0.96);
    if (m < 8) {
      colliders.push(x, z, 0.032 * ht * s * 0.6 + 0.25, y - 3 * ht * s, y + ht * s); // a trunk hardly narrows
      obstacles.push(x, y + ht * s * 0.8, z, -(0.032 * ht * s * 0.6 + 0.05));
    }
  }
  // crimson, scarlet, orange, the odd one gone dull bronze or still yellow; ginkgos butter-yellow to amber
  const maple = (): Vec3 => {
    const t = rng.f();
    return t < 0.18
      ? mix3([0.45, 0.03, 0.03], [0.6, 0.05, 0.04], rng.f())
      : t < 0.6
        ? mix3([0.62, 0.052, 0.018], [0.8, 0.13, 0.022], rng.f())
        : t < 0.85
          ? mix3([0.86, 0.23, 0.028], [0.88, 0.38, 0.045], rng.f())
          : t < 0.93
            ? mix3([0.5, 0.25, 0.08], [0.6, 0.32, 0.1], rng.f())
            : mix3([0.85, 0.55, 0.06], [0.9, 0.48, 0.05], rng.f());
  };
  const ginkgo = () => mix3([0.95, 0.66, 0.06], [0.8, 0.52, 0.09], rng.f()),
    cedar = () => mix3([0.115, 0.135, 0.044], [0.185, 0.178, 0.054], rng.f());
  const shrub = (): Vec3 => {
    const t = rng.f();
    return t < 0.6 ? mix3([0.16, 0.21, 0.06], [0.26, 0.26, 0.07], rng.f()) : t < 0.85 ? [0.55, 0.13, 0.04] : [0.62, 0.36, 0.07];
  };

  // hand-placed trees that frame the opening shot and the pagoda
  const framing: [number, number, number, number, Vec3][] = [
    [0, -13, 139, 1.12, [0.74, 0.085, 0.018]],
    [1, -21, 152, 1.15, [0.82, 0.16, 0.022]],
    [2, -27, 132, 1.0, [0.66, 0.055, 0.018]],
    [3, 17, 121, 1.0, [0.92, 0.6, 0.065]],
    [1, 25, 135, 1.1, [0.86, 0.25, 0.03]],
    [4, 31, 117, 1.05, [0.88, 0.63, 0.085]],
    [0, 12, 176, 0.95, [0.72, 0.08, 0.018]],
    [2, -13, 185, 0.95, [0.84, 0.2, 0.025]],
    [0, -152, -262, 1.0, [0.74, 0.085, 0.018]],
    [3, -110, -280, 1.0, [0.92, 0.6, 0.065]],
    [1, -108, -250, 1.1, [0.8, 0.13, 0.022]],
    [2, -146, -288, 1.0, [0.84, 0.2, 0.025]],
  ];
  for (const t of framing) addTree(...t);
  // the forest: conifers on the slopes, maples and ginkgos in the valley, kept apart by a grid of taken spots
  const taken = new Grid<Vec3>(16),
    take = (x: number, z: number, r: number) => taken.add(x, z, [x, z, r]);
  const free = (x: number, z: number, r: number) => {
    for (const o of taken.around(x, z)) if (Math.hypot(o[0] - x, o[1] - z) < o[2] + r) return false;
    return true;
  };
  for (const t of framing) take(t[1], t[2], 3.5);
  for (const s of sites) take(s.x, s.z, village[s.plan].radius + 2.5); // a little yard round every building
  let conifers = 0;
  for (let tries = 1; tries <= 170000; tries++) {
    const R = tries < 26000 ? 520 : 1500,
      a = rng.r(0, 6.283),
      rad = Math.sqrt(rng.f()) * R,
      x = Math.cos(a) * rad,
      z = Math.sin(a) * rad - 60,
      y = ground(x, z);
    if (y < 1.7 || y > 330 || normalAt(h, x, z)[1] < 0.74) continue;
    const pd = rad < 560 ? way.distance(x, z) : 1e9;
    if (pd < 5.5 || awayFromPagoda(x, z) < 30) continue;
    if (Math.abs(x) < 34 && z > 60 && z < 215) continue; // keep the opening view clear
    if (x > -160 && x < 60 && z > -225 && z < 110 && y < 8 && pd > 14 && fbm(x / 40, 0, z / 40, 2) < 0.12) continue;
    const f1 = fbm(x / 130, 3, z / 130, 3),
      f2 = fbm(x / 70, 9, z / 70, 3),
      vis = awayFromPagoda(x, z) < 75 && z > -300,
      alt = vis ? 0 : sstep(30, 85, y + f2 * 45);
    if (vis && rng.f() < 0.5) continue;
    if (rng.f() < alt || (f1 > 0.22 && !vis)) {
      if ((f1 < -0.18 + 0.1 * (1 - alt) && alt > 0.3) || (alt < 0.3 && f1 < 0.2) || !free(x, z, 1.9) || conifers > 16000) continue;
      conifers++;
      take(x, z, 1.9);
      const m = 5 + pick(rng.f(), 3),
        s = rng.r(0.7, 1.2) * lerp(1, 0.72, sstep(180, 320, y));
      addTree(m, x, z, s, cedar());
    } else if (f2 > -0.04 && rad < 800) {
      if (!free(x, z, 3.6)) continue;
      take(x, z, 3.6);
      if (fbm(x / 55, 20, z / 55, 2) > 0.1) {
        const m = 3 + pick(rng.f(), 2),
          s = rng.r(0.75, 1.15);
        addTree(m, x, z, s, ginkgo());
      } else {
        const m = pick(rng.f(), 3),
          s = rng.r(0.75, 1.2);
        addTree(m, x, z, s, maple());
      }
    }
  }
  for (let k = 0; k < 9000; k++) {
    const a = rng.r(0, 6.283),
      rad = Math.sqrt(rng.f()) * 420,
      x = Math.cos(a) * rad,
      z = Math.sin(a) * rad - 40,
      y = ground(x, z);
    if (
      y < 1.5 ||
      y > 90 ||
      fbm(x / 16, 40, z / 16, 2) < 0.17 ||
      way.distance(x, z) < 3.6 ||
      normalAt(h, x, z)[1] < 0.75 ||
      awayFromPagoda(x, z) < 20 ||
      built(x, z, 1.2)
    )
      continue;
    const m = 8 + pick(rng.f(), 2),
      s = rng.r(0.55, 1.35);
    addTree(m, x, z, s, shrub());
  }

  // rocks: boulders, shore stones, gravel by the path
  function addRock(x: number, z: number, s: number, sink: number, mine = false) {
    if (!mine && built(x, z, s + 0.3)) return;
    const k = pick(rng.f(), 6),
      q = qmul(fromTo(UP, norm(add(normalAt(h, x, z), UP))), yaw(rng.r(0, 6.28))),
      v = rng.r(0.75, 1.1),
      y = ground(x, z) - s * sink;
    placed(rocks[k], [x, y, z], s, q, [v, v * 0.985, v * 0.96]);
    rocks[k].push(s * 1.7);
    if (s > 0.2) obstacles.push(x, y, z, s * 1.12);
    if (s > 0.45) {
      // a dome as high as the rock: a jump or a glide clears it, and alongside it narrows as it rises, as the stone does
      colliders.push(x, z, s * 0.95, y, y + s * ROCK_FLATNESS[k] * 0.98);
      paint(x, z, s * 2.2, 0.35, 0.3);
    }
  }
  for (const [x, z, s] of [
    [7.5, 128, 1.35],
    [9.6, 126.5, 0.75],
    [-8.5, 121, 0.8],
    [6.6, 133, 0.42],
    [-31, 96, 1.7],
    [24, 86, 1.9],
    [27, 89, 0.9],
    [33, 80, 1.3],
    [-7, 90, 0.7],
  ])
    addRock(x, z, s, 0.22);
  for (let k = 0; k < 16000; k++) {
    const a = rng.r(0, 6.283),
      rad = Math.sqrt(rng.f()) * 560,
      x = Math.cos(a) * rad,
      z = Math.sin(a) * rad - 50,
      y = ground(x, z);
    if (y < -2.5 || awayFromPagoda(x, z) < 19) continue;
    const c = fbm(x / 24, 60, z / 24, 2),
      pd = way.distance(x, z);
    if (y < 1.4) {
      if (c < 0.02 || rng.f() < 0.35) continue;
      const s = Math.pow(rng.f(), 4) * 1.7 + 0.1;
      if (pd < 2.6 + s) continue;
      addRock(x, z, s, 0.25);
    } else {
      if (c < 0.2) continue;
      const s = Math.pow(rng.f(), 5) * 2.9 + 0.12;
      if (pd < 2.3 + s * 1.3) continue;
      addRock(x, z, s, 0.3);
    }
  }
  for (let i = 0; i + 4 < path.length; i += 4)
    for (let k = 0; k < 5; k++) {
      const s = rng.f() < 0.5 ? -1 : 1,
        dx = path[i + 4] - path[i],
        dz = path[i + 6] - path[i + 2],
        l = Math.hypot(dx, dz),
        o = s * rng.r(1.5, 2.5),
        t = rng.f();
      addRock(lerp(path[i], path[i + 4], t) - (dz / l) * o, lerp(path[i + 2], path[i + 6], t) + (dx / l) * o, rng.r(0.05, 0.17), 0.3);
    }

  // buildings: the pagoda, the gate in the lake; small gates and stone steps where the path is steep, lanterns along it
  const props: number[][] = [[], [], [], [], [], [], ...village.map(() => []), ...Array.from({ length: BRANCHES }, () => [])],
    [pagodaAt, gateAt, small, steps, lanterns, pierAt] = props;
  for (const s of sites) {
    placed(props[6 + s.plan], [s.x, s.y, s.z], 1, yaw(s.yaw), white);
    for (const [x, z, r] of village[s.plan].rocks) {
      const p = toWorld(s, [x, 0, z]);
      addRock(p[0], p[2], r, 0.3, true);
    }
  }
  placed(pagodaAt, pagoda, 1, yaw(PAGODA_YAW), white); // its walls and floors come with it (buildings.ts)
  placed(gateAt, TORII, 1.25, yaw(0.14), white);
  let acc = 0,
    since = 99,
    count = 0;
  for (let i = 4; i + 4 < path.length; i += 4) {
    const ax = path[i - 4],
      ay = path[i - 3],
      az = path[i - 2],
      bx = path[i],
      by = path[i + 1],
      bz = path[i + 2],
      L = Math.hypot(bx - ax, bz - az);
    if (L < 0.01) continue;
    const ang = Math.atan2(bx - ax, bz - az);
    since += L;
    if ((by - ay) / L > 0.16) {
      const n = Math.max(1, Math.floor(Math.fround(L / 0.62)));
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n,
          x = lerp(ax, bx, t),
          z = lerp(az, bz, t),
          // turned end for end or not, off line a little, some settled lower, tinted warmer or greener: no two alike
          sx = rng.r(-0.12, 0.12),
          q = qmul(yaw(ang + rng.r(-0.06, 0.06) + (rng.f() < 0.5 ? Math.PI : 0)), quat(rng.r(-0.02, 0.02), [1, 0, 0])),
          v = rng.r(0.78, 1.08),
          hue = rng.r(-0.05, 0.05);
        placed(steps, [x + Math.cos(ang) * sx, ground(x, z) + 0.07 - rng.r(0, 0.04), z - Math.sin(ang) * sx], 1, q, [
          v * (1 + hue),
          v,
          v * (1 - hue * 1.5),
        ]);
      }
      if (since > 7.5 && awayFromPagoda(bx, bz) > 19) {
        since = 0;
        placed(small, [bx, ground(bx, bz) + 0.1, bz], 0.46, yaw(ang), white);
        const ox = Math.cos(ang) * 4.3 * 0.46,
          oz = -Math.sin(ang) * 4.3 * 0.46;
        const gy = ground(bx, bz);
        colliders.push(bx + ox, bz + oz, 0.45, gy - 1, gy + 4.3, bx - ox, bz - oz, 0.45, gy - 1, gy + 4.3);
      }
    }
    acc += L;
    if (acc > 23) {
      acc = 0;
      count++;
      const s = count % 2 === 0 ? 1 : -1,
        x = bx + Math.cos(ang) * 2.9 * s,
        z = bz - Math.sin(ang) * 2.9 * s,
        q = yaw(ang + rng.r(-0.1, 0.1));
      if (built(x, z, 0.8)) continue;
      placed(lanterns, [x, ground(x, z), z], 1, qmul(q, quat(rng.r(-0.03, 0.03), [1, 0, 0])), white);
    }
  }
  for (const [x, z] of [
    [3.4, 134],
    [-9.6, 107.5],
  ])
    placed(lanterns, [x, ground(x, z), z], 1, yaw(0.2), white);
  for (const s of [-1, 1]) placed(lanterns, [pagoda[0] + s * 4.5, pagoda[1], pagoda[2] + 15.5], 1.15, yaw(0), white);
  const lights: number[] = [];
  for (let i = 0; i < lanterns.length; i += 11) {
    const [x, y, z, s] = lanterns.slice(i, i + 4);
    lights.push(x, y + 1.57 * s, z, 9, ...mul([1.0, 0.46, 0.14], 9));
    colliders.push(x, z, 0.5, y - 1, y + 2.4 * s);
    obstacles.push(x, y + 2.15 * s, z, -0.42 * s);
  }
  // the pier starts where the beach below the opening meadow meets the water
  let pz = 110;
  while (ground(-6, pz) > 0.5 && pz > 40) pz -= 0.5;
  const pier: Vec3 = [-6, 0, pz + 1.2];
  placed(pierAt, pier, 1, yaw(0), white);

  // branches brought down by the wind, under and around the trees near the path. Random numbers of their own: nothing else moves
  const wind = new RNG(77);
  trees.forEach((t, m) => {
    if (m >= 8) return; // shrubs drop none
    for (let i = 0; i < t.length; i += 13) {
      const chance = wind.f(),
        a = wind.r(0, 6.283),
        d = wind.r(0.25, 1.1) * t[i + 11],
        s = wind.r(0.55, 1.25),
        turn = wind.r(0, 6.283),
        k = pick(wind.f(), BRANCHES),
        v = wind.r(0.75, 1.1),
        x = t[i] + Math.cos(a) * d,
        z = t[i + 2] + Math.sin(a) * d;
      if (chance > 0.4 || Math.hypot(x, z + 60) > 420 || way.distance(x, z) < 2.1 + s * 0.5 || ground(x, z) < 1.3 || built(x, z, 1))
        continue;
      const q = qmul(fromTo(UP, normalAt(h, x, z)), yaw(turn));
      placed(props[6 + village.length + k], [x, ground(x, z) - 0.01, z], s, q, [v, v * 0.97, v * 0.93]);
    }
  });

  // the pagoda stands in its grove: great cedars behind it and at its sides, a maple leaning in on either side of the way up. Planted last, so that
  // nothing else moves
  for (const [m, dx, dz, s, tint] of [
    [5, -19, -6, 1.12, [0.13, 0.145, 0.045]],
    [6, -17.5, -17, 1.2, [0.15, 0.155, 0.05]],
    [7, -7, -21.5, 1.25, [0.125, 0.14, 0.045]],
    [5, 5, -20, 1.15, [0.16, 0.16, 0.05]],
    [6, 16, -18, 1.22, [0.135, 0.15, 0.046]],
    [7, 20, -7, 1.1, [0.15, 0.15, 0.05]],
    [5, 21.5, 4, 1.05, [0.13, 0.145, 0.045]],
    [6, -22, 5, 1.08, [0.145, 0.15, 0.048]],
    [1, -16.5, 13.5, 1.0, [0.78, 0.1, 0.02]],
    [0, 16.5, 12, 0.95, [0.86, 0.27, 0.03]],
  ] as [number, number, number, number, Vec3][])
    addTree(m, pagoda[0] + dx, pagoda[2] + dz, s, tint);

  // what grows between the trunks, in thickets with open ground between them: young cedars near old ones, young maples and tall bushes where more
  // light comes in. Random numbers of their own
  const thicket = new RNG(919),
    YOUNG = 10; // the first of them among the species (world.ts)
  for (let k = 0; k < 150000; k++) {
    const a = thicket.r(0, 6.283),
      rad = Math.sqrt(thicket.f()) * 400,
      x = Math.cos(a) * rad,
      z = Math.sin(a) * rad - 50,
      luck = thicket.f(),
      what = thicket.f(),
      size = thicket.r(0.45, 1.25),
      turn = thicket.r(0, 6.283),
      hue = thicket.f(),
      mix = thicket.f(),
      y = ground(x, z),
      shaded = ao[Math.trunc((z / SIZE + 0.5) * 1024) * 1024 + Math.trunc((x / SIZE + 0.5) * 1024)],
      dense = sstep(-0.08, 0.22, fbm(x / 13, 83, z / 13, 2)) * sstep(0.1, 0.45, shaded);
    if (y < 1.7 || y > 120 || luck > 0.75 * dense + 0.012) continue;
    if (Math.abs(x) < 26 && z > 70 && z < 215) continue; // the opening view
    if (normalAt(h, x, z)[1] < 0.74 || awayFromPagoda(x, z) < 21) continue;
    // cedars where cedars are: the same slopes as in the forest above
    const slope = fbm(x / 130, 3, z / 130, 3) > 0.12,
      m = YOUNG + (slope ? (what < 0.42 ? 0 : what < 0.62 ? 1 : what < 0.72 ? 2 : 3) : what < 0.1 ? 0 : what < 0.55 ? 2 : 3),
      [w, ht] = models[m].size;
    if (way.distance(x, z) < 2.6 + w * size || built(x, z, 1.4 + w * size)) continue;
    const tint: Vec3 =
      m < YOUNG + 2
        ? mix3([0.12, 0.15, 0.045], [0.21, 0.21, 0.06], mix)
        : m === YOUNG + 2
          ? hue < 0.55
            ? mix3([0.62, 0.07, 0.02], [0.84, 0.24, 0.03], mix)
            : hue < 0.8
              ? mix3([0.85, 0.42, 0.05], [0.86, 0.56, 0.08], mix)
              : mix3([0.26, 0.28, 0.06], [0.42, 0.33, 0.07], mix)
          : hue < 0.72
            ? mix3([0.11, 0.16, 0.045], [0.22, 0.24, 0.06], mix)
            : hue < 0.9
              ? mix3([0.4, 0.33, 0.07], [0.5, 0.3, 0.07], mix)
              : [0.5, 0.12, 0.045];
    placed(trees[m], [x, y - 0.05, z], size, yaw(turn), tint);
    trees[m].push(w * size * 1.12, ht * size * 1.22);
  }

  // the path's edge: here and there a clump, a few half-buried stones with low shrubs around them, and gaps between
  const edge = new RNG(733);
  for (let i = 4; i + 4 < path.length; i += 4)
    for (const side of [-1, 1]) {
      const dx = path[i + 4] - path[i],
        dz = path[i + 6] - path[i + 2],
        l = Math.max(Math.hypot(dx, dz), 0.01),
        t = edge.f(),
        off = side * edge.r(2.5, 3.7),
        cx = lerp(path[i], path[i + 4], t) - (dz / l) * off,
        cz = lerp(path[i + 2], path[i + 6], t) + (dx / l) * off,
        luck = edge.f();
      if (luck > 0.16 + 0.75 * sstep(0.0, 0.25, fbm(cx / 13, 83, cz / 13, 2)) || awayFromPagoda(cx, cz) < 20) continue;
      const n = 2 + pick(edge.f(), 4);
      for (let k = 0; k < n; k++) {
        const a = edge.r(0, 6.283),
          d = 1.0 * Math.sqrt(edge.f()),
          x = cx + Math.cos(a) * d,
          z = cz + Math.sin(a) * d,
          what = edge.f(),
          size = edge.f(),
          hue = edge.f(),
          up = normalAt(h, x, z);
        if (ground(x, z) < 1.6 || up[1] < 0.74 || built(x, z, 1)) continue;
        if (what < 0.55) {
          const r = 0.12 + 0.3 * size * size;
          if (way.distance(x, z) > 2.0 + r) addRock(x, z, r, 0.42);
        } else if (way.distance(x, z) > 2.7)
          addTree(
            8 + pick(edge.f(), 2),
            x,
            z,
            0.28 + 0.3 * size,
            hue < 0.7 ? mix3([0.15, 0.2, 0.055], [0.27, 0.26, 0.07], hue / 0.7) : [0.5, 0.17, 0.045],
          );
      }
    }

  const treeMap = new Uint8Array(1024 * 1024 * 4);
  for (let i = 0; i < 1024 * 1024; i++) {
    treeMap[i * 4] = Math.trunc(Math.fround(sat(ao[i]) * 255));
    treeMap[i * 4 + 1] = Math.trunc(Math.fround(sat(kindMap[i]) * 255));
    treeMap[i * 4 + 2] = Math.round(sat(fall[i]) * 255);
    // round the pagoda nobody sweeps: 1 where moss, leaves and grass come back, half where the ground is paved (court.ts)
    const x = (((i % 1024) + 0.5) / 1024 - 0.5) * SIZE - pagoda[0],
      z = ((Math.floor(i / 1024) + 0.5) / 1024 - 0.5) * SIZE - pagoda[2];
    if (Math.abs(x) < 24 && Math.abs(z) < 24) {
      const wild = 1 - sstep(19, 23, Math.hypot(x, z)),
        // the terrace and its steps stand on it
        built = sstep(12.2, 11.4, Math.max(Math.abs(x - z * PAGODA_YAW), Math.abs(z + x * PAGODA_YAW))),
        paved = sstep(COURT.wide + 1, COURT.wide - 0.5, Math.abs(x - z * PAGODA_YAW)) * sstep(12, 13, z) * sstep(COURT.to + 1, COURT.to, z);
      treeMap[i * 4 + 3] = Math.round(255 * wild * (1 - 0.5 * Math.max(paved, built)));
    }
  }
  return { trees, rocks, props, lights, colliders, obstacles, treeMap, pier };
}
