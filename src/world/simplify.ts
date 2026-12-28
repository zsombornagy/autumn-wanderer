// Cheaper versions of a mesh for shadows and distance: vertices that fall into the same small cell are merged, triangles that collapse are dropped

/** f: interleaved vertices, stride in floats (12 = skinned). strict keeps materials and facing apart, so the result can be shaded.
 *  spare: a material that is left as it is */
export function simplify(
  f: Float32Array,
  stride: number,
  indices: ArrayLike<number>,
  cell: number,
  strict: boolean,
  spare = -1,
): Uint32Array {
  const u = new Uint32Array(f.buffer, f.byteOffset, f.length),
    n = f.length / stride,
    rep = new Uint32Array(n),
    // a table of its own rather than a Map, which needs some hundred MB for the pagoda: the key of each vertex, and where the first with it is
    keys = new Float64Array(n),
    size = 2 ** Math.ceil(Math.log2(n * 1.6 + 2)),
    table = new Int32Array(size).fill(-1),
    k = 1 / cell;
  for (let i = 0; i < n; i++) {
    const o = i * stride;
    if ((u[o + 9] & 255) === spare) {
      rep[i] = i;
      continue;
    }
    let key = ((Math.round(f[o] * k) & 4095) * 4096 + (Math.round(f[o + 1] * k) & 4095)) * 4096 + (Math.round(f[o + 2] * k) & 4095);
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
    keys[i] = key;
    let s = (Math.imul(key % 4294967291, 0x9e3779b1) ^ Math.imul(key / 1048576, 0x85ebca6b)) >>> 0;
    s = (s ^ (s >>> 15)) & (size - 1);
    while (table[s] >= 0 && keys[table[s]] !== key) s = (s + 1) & (size - 1);
    if (table[s] < 0) table[s] = i;
    rep[i] = table[s];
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

/** Only the vertices that the indices use, in the order they are used */
export function compact(f: Float32Array, stride: number, indices: Uint32Array) {
  const u = new Uint32Array(f.buffer, f.byteOffset, f.length),
    at = new Uint32Array(f.length / stride), // 1 more than the new place, 0: not used yet
    order = new Uint32Array(at.length);
  let n = 0;
  const ix = indices.map(i => {
      if (!at[i]) {
        order[n] = i;
        at[i] = ++n;
      }
      return at[i] - 1;
    }),
    vertices = new Float32Array(n * stride),
    v = new Uint32Array(vertices.buffer); // colours and materials are not numbers to a float: copied as bits
  for (let k = 0; k < n; k++) for (let j = 0; j < stride; j++) v[k * stride + j] = u[order[k] * stride + j];
  return { vertices, indices: ix };
}
