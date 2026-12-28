// Thin layer over WebGL 2: programs built from the shaders in src/shaders, textures, full-screen passes
import { blockLayout, shader, type Defines, type ShaderTexture } from './shaders.js';
import type { Nums } from '../math.js';

/** The name of a WebGL constant, such as 'RGBA16F' or 'ARRAY_BUFFER' */
export type GLName = {
  [K in keyof WebGL2RenderingContext]: WebGL2RenderingContext[K] extends number ? K : never;
}[keyof WebGL2RenderingContext];
export interface Tex {
  t: WebGLTexture;
  target: number;
  w: number;
  h: number;
  format: GLName;
  layers: number;
  mips: number;
  id: number;
}
/** A texture, or one layer and mip level of it */
export type Slice = Tex | [Tex, number?, number?];
export type Textures = Record<string, Tex | undefined>;
/** gl.uniform{type}v, or m4 for a matrix */
export type UniformType = '1f' | '2f' | '3f' | '4f' | '1i' | '2i' | '3i' | '4i' | '1ui' | '2ui' | '3ui' | '4ui' | 'm4';
export type Uniforms = Record<string, [UniformType, number | Nums]>;
export type Attribs = [location: number, components: number, integer?: boolean][];
export interface ProgramSpec {
  /** entry points in src/shaders; a kernel needs only fs */
  vs?: string;
  fs?: string;
  /** transform feedback outputs */
  feedback?: string[];
  defines?: Defines;
}
/** Extensions missing from TypeScript's DOM types */
export interface EXT_clip_control {
  clipControlEXT(origin: number, depth: number): void;
  readonly LOWER_LEFT_EXT: number;
  readonly ZERO_TO_ONE_EXT: number;
}
export interface EXT_disjoint_timer_query_webgl2 {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}
interface Unit {
  name: string;
  unit: number;
  sampler: WebGLSampler;
}
interface Program {
  key: string;
  p: WebGLProgram;
  parts: WebGLShader[];
  textures: ShaderTexture[];
  ready: boolean;
  loc: Map<string, WebGLUniformLocation | null>;
  units: Unit[];
}

const FULLSCREEN = `#version 300 es
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
const EMPTY = `#version 300 es
precision mediump float; void main() {}`;

export class GPU {
  readonly g: WebGL2RenderingContext;
  /** phone mode: fewer blades, smaller textures, less work per frame */
  readonly light: boolean;
  /** ?plain: buildings in a simple shader, to find out what a device cannot take */
  readonly plain: boolean;
  /** 32-bit float textures can be filtered */
  readonly linear: boolean;
  /** render targets a pass can write at once */
  readonly targets: number;
  readonly parallel: KHR_parallel_shader_compile | null;
  readonly aniso: EXT_texture_filter_anisotropic | null;
  readonly clip: EXT_clip_control | null;
  readonly timer: EXT_disjoint_timer_query_webgl2 | null;
  readonly programs = new Map<string, Program>();
  readonly fbos = new Map<string, WebGLFramebuffer>();
  readonly emptyVAO: WebGLVertexArrayObject;
  readonly samplers: ReturnType<GPU['makeSamplers']>;
  ids = 0;
  cur: Program | null = null;

  /** light: fewer blades, smaller textures. The URL switches ?noclip ?nolinear ?mrt4 ?light test what weaker devices get */
  constructor(canvas: HTMLCanvasElement, { light = false } = {}) {
    const q = new URLSearchParams(location.search);
    this.light = light || q.has('light');
    this.plain = q.has('plain');
    const g = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    if (!g) throw new Error('This browser has no WebGL 2.');
    this.g = g;
    if (!g.getExtension('EXT_color_buffer_float')) throw new Error('This graphics driver lacks EXT_color_buffer_float.');
    this.linear = !q.has('nolinear') && !!g.getExtension('OES_texture_float_linear');
    this.targets = q.has('mrt4') ? 4 : Math.min(8, g.getParameter(g.MAX_DRAW_BUFFERS), g.getParameter(g.MAX_COLOR_ATTACHMENTS));
    g.getExtension('EXT_float_blend');
    this.parallel = g.getExtension('KHR_parallel_shader_compile');
    this.aniso = g.getExtension('EXT_texture_filter_anisotropic');
    this.clip = q.has('noclip') ? null : (g.getExtension('EXT_clip_control') as EXT_clip_control | null); // ?noclip tests the fallback
    if (this.clip) this.clip.clipControlEXT(this.clip.LOWER_LEFT_EXT, this.clip.ZERO_TO_ONE_EXT);
    // `flat` values of a triangle from its first corner, as Metal and Direct3D have it. From the last, WebGL's own rule, Safari writes the whole
    // index list anew for every draw: some MB a frame for the buildings. The corners agree but for the shade of some leaves and embers
    if (!q.has('lastvertex')) {
      const pv = g.getExtension('WEBGL_provoking_vertex') as {
        provokingVertexWEBGL(mode: number): void;
        FIRST_VERTEX_CONVENTION_WEBGL: number;
      } | null;
      pv?.provokingVertexWEBGL(pv.FIRST_VERTEX_CONVENTION_WEBGL);
    }
    this.timer = g.getExtension('EXT_disjoint_timer_query_webgl2') as EXT_disjoint_timer_query_webgl2 | null;
    this.emptyVAO = g.createVertexArray();
    this.samplers = this.makeSamplers();
    g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
    g.disable(g.DITHER);
    if (q.has('without')) this.#without(new Set(q.get('without')!.split(',')));
  }
  /** ?without=solid,mesh: draws nothing with these programs, to find out which of them a device cannot take */
  #without(keys: Set<string>) {
    const g = this.g as unknown as Record<string, (...a: unknown[]) => void>;
    for (const k of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const draw = g[k].bind(this.g);
      g[k] = (...a) => {
        if (!keys.has(this.cur?.key ?? '')) draw(...a);
      };
    }
  }
  private makeSamplers() {
    const g = this.g;
    const make = (min: number, mag: number, s: number, t: number, extra?: (o: WebGLSampler) => void) => {
      const o = g.createSampler();
      g.samplerParameteri(o, g.TEXTURE_MIN_FILTER, min);
      g.samplerParameteri(o, g.TEXTURE_MAG_FILTER, mag);
      g.samplerParameteri(o, g.TEXTURE_WRAP_S, s);
      g.samplerParameteri(o, g.TEXTURE_WRAP_T, t);
      g.samplerParameteri(o, g.TEXTURE_WRAP_R, t);
      extra?.(o);
      return o;
    };
    const E = g.CLAMP_TO_EDGE,
      R = g.REPEAT,
      TRI = g.LINEAR_MIPMAP_LINEAR;
    return {
      sLinRep: make(TRI, g.LINEAR, R, R, o => {
        if (this.aniso) g.samplerParameterf(o, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      }),
      sLin: make(TRI, g.LINEAR, E, E),
      sLinRepU: make(TRI, g.LINEAR, R, E),
      sNear: make(g.NEAREST, g.NEAREST, E, E),
      compare: make(g.LINEAR, g.LINEAR, E, E, o => {
        g.samplerParameteri(o, g.TEXTURE_COMPARE_MODE, g.COMPARE_REF_TO_TEXTURE);
        g.samplerParameteri(o, g.TEXTURE_COMPARE_FUNC, g.GEQUAL);
      }),
    };
  }

  // ---------------------------------------------------------------- programs
  /** Starts compiling. vs / fs are entry points in src/shaders; a kernel needs only fs. Defines apply to both */
  program(key: string, { vs, fs, feedback, defines = {} }: ProgramSpec) {
    const g = this.g,
      p = g.createProgram(),
      all = { NO_CLIP_CONTROL: !this.clip, NO_FLOAT_FILTER: !this.linear, PLAIN: this.plain, ...defines };
    const V = vs ? shader(vs, all) : undefined,
      F = fs ? shader(fs, all) : undefined;
    const parts = (
      [
        [g.VERTEX_SHADER, V?.src ?? FULLSCREEN],
        [g.FRAGMENT_SHADER, F?.src ?? EMPTY],
      ] as const
    ).map(([type, src]) => {
      const s = g.createShader(type);
      if (!s) throw new Error('WebGL context lost');
      g.shaderSource(s, src);
      g.compileShader(s);
      g.attachShader(p, s);
      return s;
    });
    if (feedback) g.transformFeedbackVaryings(p, feedback, g.INTERLEAVED_ATTRIBS);
    g.linkProgram(p);
    const textures = new Map<string, ShaderTexture>();
    for (const t of [...(V?.textures ?? []), ...(F?.textures ?? [])]) if (!textures.get(t.name)?.sampler) textures.set(t.name, t);
    this.programs.set(key, { key, p, parts, textures: [...textures.values()], ready: false, loc: new Map(), units: [] });
  }
  async finish(onProgress?: (part: number) => void) {
    const all = [...this.programs.values()];
    for (let left = all; left.length;) {
      const par = this.parallel;
      left = par ? left.filter(o => !this.g.getProgramParameter(o.p, par.COMPLETION_STATUS_KHR)) : [];
      onProgress?.(1 - left.length / all.length);
      if (left.length) await new Promise(r => setTimeout(r, 30));
    }
    for (const o of all) this.#link(o);
  }
  #link(o: Program) {
    const g = this.g;
    if (o.ready) return;
    if (!g.getProgramParameter(o.p, g.LINK_STATUS)) {
      const logs = o.parts
        .map(s => g.getShaderInfoLog(s))
        .filter(Boolean)
        .join('\n');
      throw new Error(`shader ${o.key}: ${g.getProgramInfoLog(o.p)}\n${logs}`.slice(0, 1500));
    }
    g.useProgram(o.p);
    for (const [name, unit] of [
      ['FrameBlock', 0],
      ['SkinBlock', 1],
    ] as const) {
      const i = g.getUniformBlockIndex(o.p, name);
      if (i !== g.INVALID_INDEX) g.uniformBlockBinding(o.p, i, unit);
    }
    let unit = 0;
    o.units = [];
    for (const t of o.textures) {
      const slot = (n: string, s: WebGLSampler) => {
        const l = g.getUniformLocation(o.p, n);
        if (l) {
          g.uniform1i(l, unit);
          o.units.push({ name: t.name, unit: unit++, sampler: s });
        }
      };
      slot('U_' + t.name, this.samplers[(t.sampler ?? 'sNear') as keyof GPU['samplers']]);
      if (t.depthArray) slot(`U_${t.name}_c`, this.samplers.compare);
    }
    o.ready = true;
  }
  use(key: string, textures: Textures = {}, uniforms: Uniforms = {}) {
    const g = this.g,
      o = this.programs.get(key);
    if (!o) throw new Error('no program ' + key);
    this.#link(o);
    g.useProgram(o.p);
    this.cur = o;
    this.textures(textures, true);
    this.uniforms(uniforms);
    return o;
  }
  textures(t: Textures, strict = false) {
    const g = this.g,
      o = this.cur;
    if (!o) throw new Error('no program in use');
    for (const u of o.units) {
      const x = t[u.name];
      if (!x) {
        if (strict) throw new Error(`${o.key}: texture ${u.name} missing`);
        continue;
      }
      const s = !this.linear && x.format.endsWith('32F') && u.sampler !== this.samplers.compare ? this.samplers.sNear : u.sampler,
        b = (this.bound[u.unit] ??= { t: null, s: null });
      if (b.t !== x.t) {
        if (this.active !== u.unit) {
          g.activeTexture(g.TEXTURE0 + u.unit);
          this.active = u.unit;
        }
        g.bindTexture(x.target, x.t);
        b.t = x.t;
      }
      if (b.s !== s) {
        g.bindSampler(u.unit, s);
        b.s = s;
      }
    }
  }
  /* What each texture unit holds, so passes skip binding what is already bound: every WebGL call is costly in browsers
   * that hand it to another process. Anything that binds a texture outside textures() goes through unit0(). */
  bound: { t: WebGLTexture | null; s: WebGLSampler | null }[] = [];
  active = -1;
  unit0(x: { target: number; t: WebGLTexture }) {
    const g = this.g;
    g.activeTexture(g.TEXTURE0);
    this.active = 0;
    g.bindTexture(x.target, x.t);
    (this.bound[0] ??= { t: null, s: null }).t = x.t;
  }
  /** { name: ['4f', value] }: the type is the suffix of gl.uniform */
  uniforms(list: Uniforms) {
    const g = this.g,
      o = this.cur;
    if (!o) throw new Error('no program in use');
    for (const [n, [type, v]] of Object.entries(list)) {
      if (!o.loc.has(n)) o.loc.set(n, g.getUniformLocation(o.p, 'U_' + n));
      const l = o.loc.get(n);
      if (!l) continue;
      const a: Iterable<number> = typeof v === 'number' ? [v] : Array.from(v);
      if (type === 'm4') g.uniformMatrix4fv(l, false, a);
      else if (type.endsWith('ui')) (g[`uniform${type as '1ui'}v`] as (l: WebGLUniformLocation, v: Iterable<number>) => void).call(g, l, a);
      else (g[`uniform${type as '1f'}v`] as (l: WebGLUniformLocation, v: Iterable<number>) => void).call(g, l, a);
    }
  }

  // ---------------------------------------------------------------- textures and targets
  tex(format: GLName, w: number, h: number, { depth = 0, layers = 0, mips = 1 } = {}): Tex {
    const g = this.g,
      target = depth ? g.TEXTURE_3D : layers ? g.TEXTURE_2D_ARRAY : g.TEXTURE_2D,
      t = g.createTexture();
    this.unit0({ target, t });
    if (depth || layers) g.texStorage3D(target, mips, g[format], w, h, depth || layers);
    else g.texStorage2D(target, mips, g[format], w, h);
    return { t, target, w, h, format, layers: depth || layers, mips, id: ++this.ids };
  }
  upload(x: Tex, format: GLName, type: GLName, data: ArrayBufferView) {
    const g = this.g;
    this.unit0(x);
    g.texSubImage2D(x.target, 0, 0, 0, x.w, x.h, g[format], g[type], data);
  }
  mipmaps(x: Tex) {
    const g = this.g;
    this.unit0(x);
    g.generateMipmap(x.target);
  }
  free(x: Tex | null | undefined) {
    if (!x) return;
    for (const [k, f] of this.fbos)
      if (k.split('|').some(p => p.split(':')[0] === String(x.id))) {
        this.g.deleteFramebuffer(f);
        this.fbos.delete(k);
      }
    for (const b of this.bound) if (b?.t === x.t) b.t = null;
    this.g.deleteTexture(x.t);
  }
  /** Framebuffer for colour textures (or [texture, layer, level]) and an optional depth texture */
  target(colors: Slice[], depth: Slice | null = null) {
    const g = this.g,
      norm = (c: Slice): [Tex, number?, number?] => (Array.isArray(c) ? c : [c, 0, 0]),
      list = colors.map(norm),
      d = depth ? norm(depth) : null;
    const key = [...list, ...(d ? [d] : [])].map(([x, l, m]) => `${x.id}:${l ?? 0}:${m ?? 0}`).join('|') + (d ? '|d' : '');
    let f = this.fbos.get(key);
    if (f) {
      g.bindFramebuffer(g.FRAMEBUFFER, f);
      return f;
    }
    f = g.createFramebuffer();
    g.bindFramebuffer(g.FRAMEBUFFER, f);
    const attach = (at: number, [x, l = 0, m = 0]: [Tex, number?, number?]) =>
      x.target === g.TEXTURE_2D
        ? g.framebufferTexture2D(g.FRAMEBUFFER, at, g.TEXTURE_2D, x.t, m)
        : g.framebufferTextureLayer(g.FRAMEBUFFER, at, x.t, m, l);
    list.forEach((c, i) => attach(g.COLOR_ATTACHMENT0 + i, c));
    if (d) attach(g.DEPTH_ATTACHMENT, d);
    g.drawBuffers(list.length ? list.map((_, i) => g.COLOR_ATTACHMENT0 + i) : [g.NONE]);
    const s = g.checkFramebufferStatus(g.FRAMEBUFFER);
    if (s !== g.FRAMEBUFFER_COMPLETE) throw new Error(`framebuffer ${list.map(c => c[0].format)} + ${d?.[0].format}: 0x${s.toString(16)}`);
    this.fbos.set(key, f);
    return f;
  }
  /** Runs a former compute kernel over a whole target. out: texture, or [texture, layer, level], or a list of those */
  pass(key: string, out: Slice | Slice[], textures: Textures = {}, uniforms: Uniforms = {}) {
    const g = this.g,
      list: Slice[] = Array.isArray(out) && (Array.isArray(out[0]) || typeof out[1] === 'object') ? (out as Slice[]) : [out as Slice];
    const [x, layer = 0, level = 0] = Array.isArray(list[0]) ? list[0] : [list[0]],
      w = Math.max(1, x.w >> level),
      h = Math.max(1, x.h >> level);
    this.target(list);
    g.viewport(0, 0, w, h);
    g.disable(g.DEPTH_TEST);
    this.use(key, textures, { outSize: ['3i', [w, h, x.layers]], slice: ['1i', layer], ...uniforms });
    g.bindVertexArray(this.emptyVAO);
    g.drawArrays(g.TRIANGLES, 0, 3);
  }

  // ---------------------------------------------------------------- state
  /** Depth test on, with the given compare function and depth writes on or off */
  depth(write: boolean, func: number) {
    const g = this.g;
    g.enable(g.DEPTH_TEST);
    g.depthMask(write);
    g.depthFunc(func);
  }
  /** Premultiplied alpha blending; turn it off with g.disable(g.BLEND) */
  blendOver() {
    const g = this.g;
    g.enable(g.BLEND);
    g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
  }
  /** n instanced quads with no vertex data: the vertex shader builds them */
  quads(n: number) {
    const g = this.g;
    g.bindVertexArray(this.emptyVAO);
    g.drawArraysInstanced(g.TRIANGLES, 0, 6, n);
  }
  /** Copies one texture into another of the same kind, colour or depth */
  copy(a: Tex, b: Tex, depth = false) {
    const g = this.g,
      fa = depth ? this.target([], a) : this.target([a]),
      fb = depth ? this.target([], b) : this.target([b]);
    g.bindFramebuffer(g.READ_FRAMEBUFFER, fa);
    g.bindFramebuffer(g.DRAW_FRAMEBUFFER, fb);
    g.blitFramebuffer(0, 0, a.w, a.h, 0, 0, b.w, b.h, depth ? g.DEPTH_BUFFER_BIT : g.COLOR_BUFFER_BIT, g.NEAREST);
  }

  // ---------------------------------------------------------------- vertex data
  /** locs: [[location, components, integer?], ...] in memory order, all four bytes per component */
  attributes(buffer: WebGLBuffer, stride: number, locs: Attribs, divisor = 0, offset = 0) {
    const g = this.g;
    g.bindBuffer(g.ARRAY_BUFFER, buffer);
    for (const [loc, n, int] of locs) {
      g.enableVertexAttribArray(loc);
      if (int) g.vertexAttribIPointer(loc, n, g.UNSIGNED_INT, stride, offset);
      else g.vertexAttribPointer(loc, n, g.FLOAT, false, stride, offset);
      g.vertexAttribDivisor(loc, divisor);
      offset += n * 4;
    }
  }
  /** Until the card has done all it was given: only then does the browser let go of its copies of what was uploaded */
  async settled() {
    const g = this.g,
      s = g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0);
    g.flush();
    for (let k = 0; s && k < 100 && g.getSyncParameter(s, g.SYNC_STATUS) === g.UNSIGNALED; k++) await new Promise(r => setTimeout(r, 20));
    if (s) g.deleteSync(s);
  }
  buffer(target: GLName, data: AllowSharedBufferSource | number, usage: GLName = 'STATIC_DRAW') {
    const g = this.g,
      b = g.createBuffer();
    g.bindBuffer(g[target], b);
    if (typeof data === 'number') g.bufferData(g[target], data, g[usage]);
    else g.bufferData(g[target], data, g[usage]);
    return b;
  }
}

export const MESH: Attribs = [
  [0, 4],
  [1, 4],
  [2, 1, true],
  [3, 1, true],
];
export const SKIN: Attribs = [...MESH, [4, 1, true], [5, 1, true]];
export const INSTANCE: Attribs = [
  [4, 4],
  [5, 4],
  [6, 4],
];

/** CPU copy of a std140 block that holds only 16-byte aligned members */
export class Block {
  readonly at: Record<string, number>;
  readonly f: Float32Array;
  readonly u: Uint32Array;
  readonly b: WebGLBuffer;
  constructor(
    readonly gpu: GPU,
    name: string,
    readonly unit: number,
  ) {
    const { at, size } = blockLayout(name + 'Block');
    this.at = at;
    this.f = new Float32Array(size);
    this.u = new Uint32Array(this.f.buffer);
    this.b = gpu.buffer('UNIFORM_BUFFER', this.f.byteLength, 'DYNAMIC_DRAW');
  }
  set(m: string, v: Nums, index = 0) {
    this.f.set(v as ArrayLike<number>, this.at[m] + index * v.length);
  }
  setU(m: string, v: Nums) {
    this.u.set(v, this.at[m]);
  }
  upload() {
    const g = this.gpu.g;
    g.bindBuffer(g.UNIFORM_BUFFER, this.b);
    g.bufferSubData(g.UNIFORM_BUFFER, 0, this.f);
    this.bind();
  }
  bind() {
    this.gpu.g.bindBufferBase(this.gpu.g.UNIFORM_BUFFER, this.unit, this.b);
  }
}
