// Thin layer over WebGL 2: programs built from the translated Metal shaders, textures, full-screen passes
import { shaders, layouts } from '../shaders.js';

const FULLSCREEN = `#version 300 es
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
const EMPTY = `#version 300 es
precision mediump float; void main() {}`;
const GLSL = { F4: 'vec4', float4: 'vec4', uint4: 'uvec4', float4x4: 'mat4' };

// Many phones cannot filter 32-bit float textures. The terrain heights then blend four texels by hand
const BILINEAR = `float bilinear_(highp sampler2D s, vec2 uv) {
  ivec2 m = textureSize(s, 0) - 1; vec2 p = uv * vec2(m + 1) - 0.5, f = fract(p); ivec2 i = ivec2(floor(p)), a = clamp(i, ivec2(0), m), b = clamp(i + 1, ivec2(0), m);
  return mix(mix(texelFetch(s, a, 0).x, texelFetch(s, ivec2(b.x, a.y), 0).x, f.x), mix(texelFetch(s, ivec2(a.x, b.y), 0).x, texelFetch(s, b, 0).x, f.x), f.y);
}
`;
const byHand = src => {
  const out = src.replace(/textureLod\((h|SH), (worldToUV\([\w.]+\)|vec2\(p\d\.x, p\d\.y\)), 0\.0\)\.x/g, 'bilinear_($1, $2)');
  if (/textureLod\((h|SH), (worldToUV|vec2\(p\d)/.test(out)) throw new Error('height lookup changed: update the fallback');
  return out === src ? src : out.replace(/(?=float (heightAt|heightBilinear|terrainSun)\()/, BILINEAR);
};

export class GPU {
  /** light: fewer blades, smaller textures. The URL switches ?noclip ?nolinear ?mrt4 ?light test what weaker devices get */
  constructor(canvas, { light = false } = {}) {
    const q = new URLSearchParams(location.search); this.light = light || q.has('light');
    const g = this.g = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!g) throw new Error('This browser has no WebGL 2.');
    if (!g.getExtension('EXT_color_buffer_float')) throw new Error('This graphics driver lacks EXT_color_buffer_float.');
    this.linear = !q.has('nolinear') && !!g.getExtension('OES_texture_float_linear');
    this.targets = q.has('mrt4') ? 4 : Math.min(8, g.getParameter(g.MAX_DRAW_BUFFERS), g.getParameter(g.MAX_COLOR_ATTACHMENTS));
    g.getExtension('EXT_float_blend');
    this.parallel = g.getExtension('KHR_parallel_shader_compile');
    this.aniso = g.getExtension('EXT_texture_filter_anisotropic');
    this.clip = q.has('noclip') ? null : g.getExtension('EXT_clip_control');       // ?noclip tests the fallback
    if (this.clip) this.clip.clipControlEXT(this.clip.LOWER_LEFT_EXT, this.clip.ZERO_TO_ONE_EXT);
    this.timer = g.getExtension('EXT_disjoint_timer_query_webgl2');
    this.programs = new Map(); this.fbos = new Map(); this.ids = 0;
    this.emptyVAO = g.createVertexArray();
    this.samplers = this.#makeSamplers();
    g.pixelStorei(g.UNPACK_ALIGNMENT, 1); g.disable(g.DITHER);
  }
  #makeSamplers() {
    const g = this.g;
    const make = (min, mag, s, t, extra) => {
      const o = g.createSampler();
      g.samplerParameteri(o, g.TEXTURE_MIN_FILTER, min); g.samplerParameteri(o, g.TEXTURE_MAG_FILTER, mag);
      g.samplerParameteri(o, g.TEXTURE_WRAP_S, s); g.samplerParameteri(o, g.TEXTURE_WRAP_T, t); g.samplerParameteri(o, g.TEXTURE_WRAP_R, t);
      extra?.(o); return o;
    };
    const E = g.CLAMP_TO_EDGE, R = g.REPEAT, TRI = g.LINEAR_MIPMAP_LINEAR;
    return {
      sLinRep: make(TRI, g.LINEAR, R, R, o => this.aniso && g.samplerParameterf(o, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8)),
      sLin: make(TRI, g.LINEAR, E, E), sLinRepU: make(TRI, g.LINEAR, R, E), sNear: make(g.NEAREST, g.NEAREST, E, E),
      compare: make(g.LINEAR, g.LINEAR, E, E, o => {
        g.samplerParameteri(o, g.TEXTURE_COMPARE_MODE, g.COMPARE_REF_TO_TEXTURE); g.samplerParameteri(o, g.TEXTURE_COMPARE_FUNC, g.GEQUAL);
      }),
    };
  }

  // ---------------------------------------------------------------- programs
  /** Source of a uniform block for hand-written passes */
  static block(name, instance) {
    return `layout(std140) uniform ${name}Block { ${layouts[name].map(([m, t, a]) => `${GLSL[t]} ${m}${a ? `[${a}]` : ''};`).join(' ')} } ${instance};`;
  }
  /** Starts compiling. vs / fs are names of translated shaders; a kernel needs only fs */
  program(key, { vs, fs, feedback, patch, patchFs, raw }) {
    const g = this.g, p = g.createProgram(), V = vs && shaders[vs], F = fs && shaders[fs];
    const fix = s => this.clip ? s : s.replace('#version 300 es\n', '#version 300 es\n#define NO_CLIP_CONTROL\n');
    let vsrc = raw?.vs ?? V?.src ?? FULLSCREEN;
    if (patch) vsrc = patch(vsrc);
    let fsrc = raw?.fs ?? F?.src ?? EMPTY;
    if (patchFs) fsrc = patchFs(fsrc);
    if (!this.linear) { vsrc = byHand(vsrc); fsrc = byHand(fsrc); }
    const parts = [[g.VERTEX_SHADER, fix(vsrc)], [g.FRAGMENT_SHADER, fsrc]].map(([type, src]) => {
      const s = g.createShader(type); g.shaderSource(s, src); g.compileShader(s); g.attachShader(p, s); return s;
    });
    if (feedback) g.transformFeedbackVaryings(p, feedback, g.INTERLEAVED_ATTRIBS);
    g.linkProgram(p);
    const textures = new Map();
    for (const t of [...(V?.textures ?? []), ...(F?.textures ?? []), ...(raw?.textures ?? [])]) textures.set(t.name, textures.get(t.name)?.samplers.length ? textures.get(t.name) : t);
    this.programs.set(key, { key, p, parts, textures: [...textures.values()], ready: false, loc: new Map() });
  }
  async finish(onProgress) {
    const all = [...this.programs.values()];
    for (let left = all; left.length;) {
      if (this.parallel) left = left.filter(o => !this.g.getProgramParameter(o.p, this.parallel.COMPLETION_STATUS_KHR)); else left = [];
      onProgress?.(1 - left.length / all.length);
      if (left.length) await new Promise(r => setTimeout(r, 30));
    }
    for (const o of all) this.#link(o);
  }
  #link(o) {
    const g = this.g;
    if (o.ready) return;
    if (!g.getProgramParameter(o.p, g.LINK_STATUS)) {
      const logs = o.parts.map(s => g.getShaderInfoLog(s)).filter(Boolean).join('\n');
      throw new Error(`shader ${o.key}: ${g.getProgramInfoLog(o.p)}\n${logs}`.slice(0, 1500));
    }
    g.useProgram(o.p);
    for (const [name, unit] of [['FrameBlock', 0], ['SkinBlock', 1]]) {
      const i = g.getUniformBlockIndex(o.p, name);
      if (i !== g.INVALID_INDEX) g.uniformBlockBinding(o.p, i, unit);
    }
    let unit = 0; o.units = [];
    for (const t of o.textures) {
      const slot = (n, s) => { const l = g.getUniformLocation(o.p, n); if (l) { g.uniform1i(l, unit); o.units.push({ name: t.name, unit: unit++, sampler: s }); } };
      slot('U_' + t.name, this.samplers[t.samplers[0] ?? 'sNear']);
      if (t.kind === 'depth2d_array') slot(`U_${t.name}_c`, this.samplers.compare);
    }
    o.ready = true;
  }
  use(key, textures = {}, uniforms = {}) {
    const g = this.g, o = this.programs.get(key);
    if (!o) throw new Error('no program ' + key);
    this.#link(o); g.useProgram(o.p); this.cur = o;
    this.textures(textures, true); this.uniforms(uniforms); return o;
  }
  textures(t, strict = false) {
    const g = this.g;
    for (const u of this.cur.units) {
      const x = t[u.name];
      if (!x) { if (strict) throw new Error(`${this.cur.key}: texture ${u.name} missing`); continue; }
      const s = !this.linear && x.format.endsWith('32F') && u.sampler !== this.samplers.compare ? this.samplers.sNear : u.sampler, b = this.bound[u.unit] ??= { t: null, s: null };
      if (b.t !== x.t) { if (this.active !== u.unit) { g.activeTexture(g.TEXTURE0 + u.unit); this.active = u.unit; } g.bindTexture(x.target, x.t); b.t = x.t; }
      if (b.s !== s) { g.bindSampler(u.unit, s); b.s = s; }
    }
  }
  /* What each texture unit holds, so passes skip binding what is already bound: every WebGL call is costly in browsers
   * that hand it to another process. Anything that binds a texture outside textures() goes through unit0(). */
  bound = []; active = -1;
  unit0(x) { const g = this.g; g.activeTexture(g.TEXTURE0); this.active = 0; g.bindTexture(x.target, x.t); (this.bound[0] ??= { t: null, s: null }).t = x.t; }
  /** { name: ['4f', value] }: the type is the suffix of gl.uniform */
  uniforms(list) {
    const g = this.g, o = this.cur;
    for (const [n, [type, v]] of Object.entries(list)) {
      if (!o.loc.has(n)) o.loc.set(n, g.getUniformLocation(o.p, 'U_' + n));
      const l = o.loc.get(n); if (!l) continue;
      if (type === 'm4') g.uniformMatrix4fv(l, false, v); else g[`uniform${type}v`](l, Array.isArray(v) || ArrayBuffer.isView(v) ? v : [v]);
    }
  }

  // ---------------------------------------------------------------- textures and targets
  tex(format, w, h, { depth = 0, layers = 0, mips = 1 } = {}) {
    const g = this.g, target = depth ? g.TEXTURE_3D : layers ? g.TEXTURE_2D_ARRAY : g.TEXTURE_2D, t = g.createTexture();
    this.unit0({ target, t });
    if (depth || layers) g.texStorage3D(target, mips, g[format], w, h, depth || layers); else g.texStorage2D(target, mips, g[format], w, h);
    return { t, target, w, h, format, layers: depth || layers, mips, id: ++this.ids };
  }
  upload(x, format, type, data) {
    const g = this.g; this.unit0(x);
    g.texSubImage2D(x.target, 0, 0, 0, x.w, x.h, g[format], g[type], data);
  }
  mipmaps(x) { const g = this.g; this.unit0(x); g.generateMipmap(x.target); }
  free(x) {
    if (!x) return;
    for (const [k, f] of this.fbos) if (k.split('|').some(p => p.split(':')[0] === String(x.id))) { this.g.deleteFramebuffer(f); this.fbos.delete(k); }
    for (const b of this.bound) if (b?.t === x.t) b.t = null;
    this.g.deleteTexture(x.t);
  }
  /** Framebuffer for colour textures (or [texture, layer, level]) and an optional depth texture */
  target(colors, depth = null) {
    const g = this.g, norm = c => Array.isArray(c) ? c : [c, 0, 0], list = colors.map(norm), d = depth && norm(depth);
    const key = [...list, ...(d ? [d] : [])].map(([x, l, m]) => `${x.id}:${l ?? 0}:${m ?? 0}`).join('|') + (d ? '|d' : '');
    let f = this.fbos.get(key);
    if (f) { g.bindFramebuffer(g.FRAMEBUFFER, f); return f; }
    f = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, f);
    const attach = (at, [x, l = 0, m = 0]) => x.target === g.TEXTURE_2D
      ? g.framebufferTexture2D(g.FRAMEBUFFER, at, g.TEXTURE_2D, x.t, m) : g.framebufferTextureLayer(g.FRAMEBUFFER, at, x.t, m, l);
    list.forEach((c, i) => attach(g.COLOR_ATTACHMENT0 + i, c));
    if (d) attach(g.DEPTH_ATTACHMENT, d);
    g.drawBuffers(list.length ? list.map((_, i) => g.COLOR_ATTACHMENT0 + i) : [g.NONE]);
    const s = g.checkFramebufferStatus(g.FRAMEBUFFER);
    if (s !== g.FRAMEBUFFER_COMPLETE) throw new Error(`framebuffer ${list.map(c => c[0].format)} + ${d?.[0].format}: 0x${s.toString(16)}`);
    this.fbos.set(key, f); return f;
  }
  /** Runs a former compute kernel over a whole target. out: texture, or [texture, layer, level], or a list of those */
  pass(key, out, textures = {}, uniforms = {}) {
    const g = this.g, list = Array.isArray(out) && (Array.isArray(out[0]) || typeof out[1] === 'object') ? out : [out];
    const [x, layer = 0, level = 0] = Array.isArray(list[0]) ? list[0] : [list[0]], w = Math.max(1, x.w >> level), h = Math.max(1, x.h >> level);
    this.target(list); g.viewport(0, 0, w, h); g.disable(g.DEPTH_TEST);
    this.use(key, textures, { outSize: ['3i', [w, h, x.layers]], slice: ['1i', layer], ...uniforms });
    g.bindVertexArray(this.emptyVAO); g.drawArrays(g.TRIANGLES, 0, 3);
  }

  // ---------------------------------------------------------------- vertex data
  /** locs: [[location, components, integer?], ...] in memory order, all four bytes per component */
  attributes(buffer, stride, locs, divisor = 0, offset = 0) {
    const g = this.g; g.bindBuffer(g.ARRAY_BUFFER, buffer);
    for (const [loc, n, int] of locs) {
      g.enableVertexAttribArray(loc);
      if (int) g.vertexAttribIPointer(loc, n, g.UNSIGNED_INT, stride, offset); else g.vertexAttribPointer(loc, n, g.FLOAT, false, stride, offset);
      g.vertexAttribDivisor(loc, divisor); offset += n * 4;
    }
  }
  buffer(target, data, usage = 'STATIC_DRAW') { const g = this.g, b = g.createBuffer(); g.bindBuffer(g[target], b); g.bufferData(g[target], data, g[usage]); return b; }
}

export const MESH = [[0, 4], [1, 4], [2, 1, true], [3, 1, true]];
export const SKIN = [...MESH, [4, 1, true], [5, 1, true]];
export const INSTANCE = [[4, 4], [5, 4], [6, 4]];

/** CPU copy of a std140 block that holds only 16-byte aligned members */
export class Block {
  constructor(gpu, name, unit) {
    this.gpu = gpu; this.unit = unit; this.at = {};
    let o = 0;
    for (const [m, t, a] of layouts[name]) { this.at[m] = o; o += (t === 'float4x4' ? 16 : 4) * (a ?? 1); }
    this.f = new Float32Array(o); this.u = new Uint32Array(this.f.buffer); this.b = gpu.buffer('UNIFORM_BUFFER', this.f.byteLength, 'DYNAMIC_DRAW');
  }
  set(m, v, index = 0) { this.f.set(v, this.at[m] + index * v.length); }
  setU(m, v) { this.u.set(v, this.at[m]); }
  upload() { const g = this.gpu.g; g.bindBuffer(g.UNIFORM_BUFFER, this.b); g.bufferSubData(g.UNIFORM_BUFFER, 0, this.f); g.bindBufferBase(g.UNIFORM_BUFFER, this.unit, this.b); }
}
