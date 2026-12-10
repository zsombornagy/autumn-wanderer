// Cheaper versions of a mesh for shadows and distance: vertices that fall into the same small cell are merged, triangles that collapse are dropped

/** f: interleaved vertices, stride in floats (12 = skinned). strict keeps materials and facing apart, so the result can be shaded */
export function simplify(f: Float32Array, stride: number, indices: ArrayLike<number>, cell: number, strict: boolean): Uint32Array {
  const u = new Uint32Array(f.buffer, f.byteOffset, f.length),
    n = f.length / stride,
    rep = new Uint32Array(n),
    seen = new Map<number, number>(),
    k = 1 / cell;
  for (let i = 0; i < n; i++) {
    const o = i * stride;
    let key = ((Math.round(f[o] * k) & 1023) * 1024 + (Math.round(f[o + 1] * k) & 1023)) * 1024 + (Math.round(f[o + 2] * k) & 1023);
    if (strict) {
      const x = f[o + 3],
        y = f[o + 4],
        z = f[o + 5],
        ax = Math.abs(x),
        ay = Math.abs(y),
        az = Math.abs(z),
        side = ax > ay && ax > az ? (x > 0 ? 0 : 1) : ay > az ? (y > 0 ? 2 : 3) : z > 0 ? 4 : 5;
      key = (key * 8 + side) * 256 + (u[o + 9] & 255);
    }
    if (stride === 12) key = key * 32 + (u[o + 10] & 31); // the first bone is the strongest
    const r = seen.get(key);
    if (r === undefined) {
      seen.set(key, i);
      rep[i] = i;
    } else rep[i] = r;
  }
  const out = new Uint32Array(indices.length);
  let m = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = rep[indices[t]],
      b = rep[indices[t + 1]],
      c = rep[indices[t + 2]];
    if (a !== b && b !== c && a !== c) {
      out[m++] = a;
      out[m++] = b;
      out[m++] = c;
    }
  }
  return out.slice(0, m);
}
