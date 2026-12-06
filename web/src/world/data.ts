// Reads world.bin.gz, written by the Mac version (Sources/WebExport.swift)
import type { Vec3 } from '../math.js';

interface Section { name: string; kind: string; at: number; len: number; n: number; bytes: number; comps: number; step: number }
export interface ModelMeta { kind: number; w: number; h: number }
export interface WorldMeta { sections: Section[]; models: ModelMeta[]; props: unknown[]; pier: Vec3; pagoda: Vec3 }
/** 40-byte vertices (48 when skinned), as the shaders read them */
export interface MeshData { vertices: Float32Array; indices: Uint32Array; radius: number }
export type WorldData = Awaited<ReturnType<typeof loadWorld>>;

const unzig = (z: number) => (z >>> 1) ^ -(z & 1);

export async function loadWorld(url: string, onProgress?: (part: number) => void) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not load ${url}: ${res.status}`);
  const total = +(res.headers.get('content-length') ?? 0) || 0;
  let seen = 0;
  if (!res.body) throw new Error(`no body in ${url}`);
  const counted = res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, c) { seen += chunk.byteLength; if (total) onProgress?.(Math.min(1, seen / total)); c.enqueue(chunk); },
  }));
  // some servers already unpack .gz files on the way: look at the first bytes instead of trusting headers
  const raw = new Uint8Array(await new Response(counted).arrayBuffer());
  const gz = raw[0] === 0x1f && raw[1] === 0x8b;
  const buf = gz ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : raw.buffer;

  const headLen = new DataView(buf).getUint32(0, true);
  const meta: WorldMeta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, headLen)));
  const base = 4 + headLen, sections = new Map(meta.sections.map(s => [s.name, s]));
  const section = (name: string) => { const s = sections.get(name); if (!s) throw new Error(`world file has no ${name}`); return s; };
  const bytes = (s: Section) => new Uint8Array(buf, base + s.at, s.len);

  function ints(name: string) {
    const s = section(name), b = bytes(s), n = s.n, out = new Int32Array(n);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      let z = b[i];
      for (let k = 1; k < s.bytes; k++) z |= b[k * n + i] << (8 * k);
      prev = (prev + unzig(z)) | 0; out[i] = prev;
    }
    return out;
  }
  /** Interleaved floats; the file stores all x, then all y, ... */
  function floats(name: string) {
    const s = section(name), v = ints(name), c = s.comps, n = v.length / c, out = new Float32Array(v.length);
    for (let k = 0; k < c; k++) for (let i = 0; i < n; i++) out[i * c + k] = v[k * n + i] * s.step;
    return out;
  }
  function height() {
    const s = section('height'), b = bytes(s), N = Math.sqrt(s.n), q = new Int32Array(s.n), out = new Float32Array(s.n);
    for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
      const r = unzig(b[i] | b[s.n + i] << 8 | b[2 * s.n + i] << 16);
      q[i] = r + (x ? q[i - 1] : 0) + (y ? q[i - N] : 0) - (x && y ? q[i - N - 1] : 0);
      out[i] = q[i] * s.step;
    }
    return out;
  }
  /** 40-byte vertices: position, normal, uv as floats, then colour and material. Skinned meshes add bones and weights */
  function mesh(name: string, skinned = false): MeshData {
    const p = floats(name + '.p'), nr = floats(name + '.n'), t = floats(name + '.t'), m = ints(name + '.m'), idx = ints(name + '.i');
    const col = [0, 1, 2, 3].map(k => ints(`${name}.c${k}`)), n = m.length, W = skinned ? 12 : 10;
    const f = new Float32Array(n * W), u = new Uint32Array(f.buffer);
    let radius = 0;
    for (let i = 0; i < n; i++) {
      const o = i * W;
      f[o] = p[i * 3]; f[o + 1] = p[i * 3 + 1]; f[o + 2] = p[i * 3 + 2];
      f[o + 3] = nr[i * 3]; f[o + 4] = nr[i * 3 + 1]; f[o + 5] = nr[i * 3 + 2];
      f[o + 6] = t[i * 2]; f[o + 7] = t[i * 2 + 1];
      u[o + 8] = col[0][i] | col[1][i] << 8 | col[2][i] << 16 | col[3][i] << 24; u[o + 9] = m[i];
      radius = Math.max(radius, Math.hypot(f[o], f[o + 1], f[o + 2]));
    }
    if (skinned) for (let k = 0; k < 4; k++) {
      const b = ints(`${name}.b${k}`), w = ints(`${name}.w${k}`);
      for (let i = 0; i < n; i++) { u[i * W + 10] |= b[i] << (8 * k); u[i * W + 11] |= w[i] << (8 * k); }
    }
    return { vertices: f, indices: new Uint32Array(idx), radius };
  }
  return { meta, floats, height, mesh, u8: (name: string) => bytes(section(name)) };
}
