// Finds z-fighting in the building meshes: triangles of different parts that lie in the same plane, face the same way and overlap.
// Each part is one box/lathe/tube/face call, named by its line in buildings.ts.
//   npx esbuild tools/zfight.ts --bundle --platform=node --format=esm --sourcemap --outfile=/tmp/zfight.mjs && node --enable-source-maps /tmp/zfight.mjs [max gap, m]
// Faces hidden inside another part are reported too: check the ones listed before moving geometry around.
import { Mesh } from '../src/world/mesh.js';
import * as B from '../src/world/buildings.js';
import { readFileSync } from 'node:fs';

// the pagoda's local box() helper is not the caller worth naming
const helper = String(
  readFileSync('src/world/buildings.ts', 'utf8')
    .split('\n')
    .findIndex(l => l.includes('box = (c: Nums')) + 1,
); // run from the repository root

type V = number[];
const part: number[] = [],
  site: string[] = [];
let depth = 0,
  id = 0;
for (const k of ['box', 'lathe', 'tube', 'face'] as const) {
  const f = (Mesh.prototype as any)[k];
  (Mesh.prototype as any)[k] = function (this: Mesh, ...a: unknown[]) {
    const top = depth++ === 0,
      n0 = this.i.length;
    if (top)
      site[++id] =
        new Error()
          .stack!.split('\n')
          .map(l => /buildings\.ts:(\d+)/.exec(l)?.[1])
          .find(n => n && n !== helper) ?? '?';
    try {
      return f.apply(this, a);
    } finally {
      depth--;
      if (top) for (let j = n0 / 3; j < this.i.length / 3; j++) part[j] = id;
    }
  };
}
const sub = (a: V, b: V) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const area = (P: V[]) =>
  P.reduce((s, p, i) => {
    const q = P[(i + 1) % P.length];
    return s + p[0] * q[1] - q[0] * p[1];
  }, 0) / 2;
/** Keeps the part of a convex polygon left of a→b */
function clip(P: V[], a: V, b: V) {
  const o: V[] = [],
    side = (p: V) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  P.forEach((p, i) => {
    const q = P[(i + 1) % P.length],
      sp = side(p),
      sq = side(q);
    if (sp >= 0) o.push(p);
    if (sp * sq < 0) {
      const t = sp / (sp - sq);
      o.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  });
  return o;
}

const GAP = +(process.argv[2] ?? 0.0015);
const makers: [string, () => Mesh][] = [
  ['torii', () => B.makeTorii(false)],
  ['torii, four legs', () => B.makeTorii(true)],
  ['pagoda', () => B.makePagoda().mesh],
  ['lantern', B.makeLantern],
  ['step', B.makeStep],
  ['pier', () => B.makePier().mesh],
];
let worst = 0;
for (const [name, make] of makers) {
  part.length = 0;
  id = 0;
  const m = make(),
    P = (v: number) => [m.f[v * 8], m.f[v * 8 + 1], m.f[v * 8 + 2]];
  const tris: { p: V[]; n: V; d: number; part: number }[] = [];
  for (let t = 0; t < m.i.length / 3; t++) {
    const p = [P(m.i[t * 3]), P(m.i[t * 3 + 1]), P(m.i[t * 3 + 2])],
      c = cross(sub(p[1], p[0]), sub(p[2], p[0])),
      l = Math.hypot(...c);
    if (l > 1e-9) {
      const n = c.map(x => x / l);
      tris.push({ p, n, d: dot(n, p[0]), part: part[t] });
    }
  }
  // bucket by rounded normal and plane distance, then compare neighbouring buckets only
  const key = (n: V, d: number) => n.map(x => Math.round(x * 50)).join() + '/' + d,
    cell = (d: number) => Math.floor(d / (GAP * 2));
  const buckets = new Map<string, number[]>();
  tris.forEach((t, i) => {
    const k = key(t.n, cell(t.d));
    buckets.set(k, [...(buckets.get(k) ?? []), i]);
  });
  const groups = new Map<string, { area: number; gap: number; at: V; n: V }>();
  tris.forEach((t, i) => {
    for (const dc of [-1, 0, 1])
      for (const j of buckets.get(key(t.n, cell(t.d) + dc)) ?? []) {
        const u = tris[j];
        if (j <= i || u.part === t.part || dot(t.n, u.n) < 0.9995 || Math.abs(t.d - u.d) > GAP) continue;
        const e1 = cross(t.n, Math.abs(t.n[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0]),
          l1 = Math.hypot(...e1),
          E1 = e1.map(x => x / l1),
          E2 = cross(t.n, E1),
          flat = (p: V) => [dot(p, E1), dot(p, E2)];
        const A = t.p.map(flat),
          Bt = u.p.map(flat);
        if (area(A) < 0) A.reverse();
        if (area(Bt) < 0) Bt.reverse();
        let C = A;
        for (let k = 0; k < 3 && C.length > 2; k++) C = clip(C, Bt[k], Bt[(k + 1) % 3]);
        const a = C.length > 2 ? area(C) : 0;
        if (a < 1e-4) continue;
        const g = [site[t.part], site[u.part]].sort((x, y) => +x - +y).join(' & '),
          e = groups.get(g) ?? { area: 0, gap: 0, at: t.p[0], n: t.n };
        e.area += a;
        e.gap = Math.max(e.gap, Math.abs(t.d - u.d));
        groups.set(g, e);
      }
  });
  const total = [...groups.values()].reduce((s, e) => s + e.area, 0);
  worst = Math.max(worst, total);
  console.log(`${name}: ${tris.length} triangles, ${total.toFixed(3)} m² in shared planes`);
  for (const [g, e] of [...groups].sort((a, b) => b[1].area - a[1].area))
    console.log(
      `  buildings.ts lines ${g}: ${e.area.toFixed(3)} m², ${(e.gap * 1000).toFixed(1)} mm apart, at ${e.at.map(x => x.toFixed(2))} facing ${e.n.map(x => x.toFixed(2))}`,
    );
}
process.exit(worst > 0 ? 1 : 0);
