// Volumetric fog in a camera-aligned volume ("froxels"): light scattered in each cell, then summed front to back.
// The volume is written several slices per draw: every draw sums up all slices in front of it, which is cheaper than a pass per slice
import { GPU, type Tex, type Slice, type Textures } from './gl.js';
import type { Quality } from '../quality.js';

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const outputs = (n: number) => range(n).map(i => `layout(location = ${i}) out vec4 p${i};`).join(' ');

/** Sums the scattered light and transmittance of every slice up to each of the group's slices */
const integrate = ([w, h, d]: number[], group: number) => `#version 300 es
precision highp float; precision highp int;
${GPU.block('Frame', 'u')}
uniform highp sampler3D U_s; uniform int U_slice;
${outputs(group)}
float zAt(float s) { return 0.4 * pow(420.0 / 0.4, s); }
void main() {
  vec2 uv = gl_FragCoord.xy / vec2(${w}.0, ${h}.0);
  float l = length(u.camFwd.xyz + u.camRight.xyz * (uv.x * 2.0 - 1.0) + u.camUp.xyz * (1.0 - uv.y * 2.0)), near = 0.0;
  vec4 r[${group}]; vec3 L = vec3(0.0); float T = 1.0;
  for (int k = 0; k < U_slice + ${group}; k++) {
    float z = zAt(float(k + 1) / ${d}.0); vec4 c = texelFetch(U_s, ivec3(gl_FragCoord.xy, k), 0); float st = exp(-c.a * (z - near) * l); near = z;
    L += T * c.rgb * (1.0 - st) / max(c.a, 1e-7); T *= st; if (k >= U_slice) r[k - U_slice] = vec4(L, T);
  }
  ${range(group).map(i => `p${i} = r[${i}];`).join(' ')}
}`;
/** Turns a kernel that writes one slice into a pass that writes a group of them */
const grouped = (src: string, group: number) => {
  const out = src.replace('layout(location = 0) out vec4 o_0;', `${outputs(group)} vec4 o_0; int slice_;`).replaceAll('uint(U_slice)', 'uint(slice_)').replace('void main() {', 'void kernel_() {');
  if (!out.includes('uint(slice_)') || !out.includes('void kernel_()')) throw new Error('froxel_inject changed: update the patch');
  return `${out}\nvoid main() { ${range(group).map(i => `slice_ = U_slice + ${i}; kernel_(); p${i} = o_0;`).join(' ')} }`;
};

export class Fog {
  /** the summed volume that the composite pass reads */
  volume!: Tex;
  private cells: Tex[] = [];

  constructor(private readonly gpu: GPU, private readonly q: Quality) {
    gpu.program('froxel_inject', { fs: 'froxel_inject', patchFs: s => grouped(this.sized(s), q.fogGroup) });
    gpu.program('integrate', { raw: { fs: integrate(q.fogCells, q.fogGroup), textures: [{ name: 's', kind: 'texture3d', samplers: [] }] } });
  }
  /** The translated shaders carry the full fog resolution as numbers: other shaders that read the volume need this too */
  readonly sized = (src: string) => {
    const [w, h, d] = this.q.fogCells, out = src.replaceAll('vec2(160.0, 96.0)', `vec2(${w}.0, ${h}.0)`).replaceAll('vec3(160.0, 96.0, 64.0)', `vec3(${w}.0, ${h}.0, ${d}.0)`);
    if (out === src && w !== 160) throw new Error('fog size changed: update the patch');
    return out;
  };
  init() {
    const [w, h, d] = this.q.fogCells;
    this.cells = [0, 1].map(() => this.gpu.tex('RGBA16F', w, h, { depth: d })); this.volume = this.gpu.tex('RGBA16F', w, h, { depth: d });
  }
  /** Renews the volume every q.every frames. The light in each cell blends with the previous renewal */
  update(frame: number, textures: Textures) {
    const G = this.gpu, { every, fogCells, fogGroup } = this.q, n = Math.floor(frame / every);
    if (frame >= every && frame % every !== 0) return;
    const slices = (x: Tex, z: number) => range(fogGroup).map((i): Slice => [x, z + i]), cur = this.cells[n & 1];
    for (let z = 0; z < fogCells[2]; z += fogGroup) G.pass('froxel_inject', slices(cur, z), { ...textures, hist: this.cells[~n & 1] });
    for (let z = 0; z < fogCells[2]; z += fogGroup) G.pass('integrate', slices(this.volume, z), { s: cur });
  }
}
