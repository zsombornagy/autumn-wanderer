// Finds where the cape passes through itself, for capesim.ts and the tests
const W = 27,
  H = 26;

/** The grid points beside each piercing: a thread (a, b) through a triangle that does not touch it */
export function pierced(p: Float32Array): [number, number][] {
  const S = 0.09,
    cells = new Map<number, number[]>(),
    key = (x: number, y: number, z: number) => (x + 512) * 1048576 + (y + 512) * 1024 + z + 512,
    found: [number, number][] = [],
    tri: [number, number, number][] = [];
  for (let j = 0; j < H - 1; j++)
    for (let i = 0; i < W - 1; i++) {
      const a = j * W + i;
      tri.push([a, a + W, a + W + 1], [a, a + W + 1, a + 1]);
    }
  tri.forEach((t, n) => {
    const lo = [0, 1, 2].map(c => Math.floor(Math.min(...t.map(v => p[v * 3 + c])) / S)),
      hi = [0, 1, 2].map(c => Math.floor(Math.max(...t.map(v => p[v * 3 + c])) / S));
    for (let x = lo[0]; x <= hi[0]; x++)
      for (let y = lo[1]; y <= hi[1]; y++)
        for (let z = lo[2]; z <= hi[2]; z++) {
          const k = key(x, y, z),
            l = cells.get(k);
          if (l) l.push(n);
          else cells.set(k, [n]);
        }
  });
  const edge = (a: number, b: number) => {
    const o = [p[a * 3], p[a * 3 + 1], p[a * 3 + 2]],
      d = [p[b * 3] - o[0], p[b * 3 + 1] - o[1], p[b * 3 + 2] - o[2]],
      seen = new Set<number>();
    for (let s = 0; s <= 2; s++)
      for (const n of cells.get(
        key(Math.floor((o[0] + (d[0] * s) / 2) / S), Math.floor((o[1] + (d[1] * s) / 2) / S), Math.floor((o[2] + (d[2] * s) / 2) / S)),
      ) ?? [])
        seen.add(n);
    for (const n of seen) {
      const t = tri[n];
      if (t.some(v => v === a || v === b)) continue;
      const [A, B, C] = t.map(v => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]),
        u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]],
        v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]],
        h = [d[1] * v[2] - d[2] * v[1], d[2] * v[0] - d[0] * v[2], d[0] * v[1] - d[1] * v[0]],
        det = u[0] * h[0] + u[1] * h[1] + u[2] * h[2];
      if (Math.abs(det) < 1e-12) continue;
      const s = [o[0] - A[0], o[1] - A[1], o[2] - A[2]],
        x = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
      if (x < 0 || x > 1) continue;
      const q = [s[1] * u[2] - s[2] * u[1], s[2] * u[0] - s[0] * u[2], s[0] * u[1] - s[1] * u[0]],
        y = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det,
        r = (v[0] * q[0] + v[1] * q[1] + v[2] * q[2]) / det;
      if (y >= 0 && x + y <= 1 && r >= 0 && r <= 1) found.push([a, t[0]]);
    }
  };
  for (let j = 1; j < H; j++)
    for (let i = 0; i < W; i++) {
      const a = j * W + i;
      if (i + 1 < W) edge(a, a + 1);
      if (j + 1 < H) edge(a, a + W);
    }
  return found;
}
