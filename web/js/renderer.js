// One frame, in the same order as the Metal version: sky, grass, shadows, g-buffer, lighting, fog, water, composite, post
import { Block, GPU, INSTANCE, MESH, SKIN } from './gl.js';
import { UP, cross, dot, identity, len, lerp, mad, matInverse, matMul, mul, norm, ortho, perspective, viewMatrix, vnoise } from './math.js';

const MAX_LIGHTS = 16, MAX_STEPS = 48, NEAR = 0.1, SPLITS = [9, 34, 110, 330], MAX_INSTANCES = 60000;
// spacing, inner and outer radius, fade widths, segments, kind (0 grass, 1 pampas, 2 spider lily)
const RINGS = [
  { s: 0.085, r0: 0, r1: 15, f0: 0, f1: 4, seg: 6, kind: 0 }, { s: 0.14, r0: 11, r1: 38, f0: 4, f1: 8, seg: 4, kind: 0 },
  { s: 0.30, r0: 30, r1: 95, f0: 8, f1: 18, seg: 3, kind: 0 }, { s: 0.72, r0: 77, r1: 235, f0: 18, f1: 55, seg: 2, kind: 0 },
  { s: 0.42, r0: 0, r1: 120, f0: 0, f1: 30, seg: 8, kind: 1 }, { s: 0.30, r0: 0, r1: 55, f0: 0, f1: 15, seg: 8, kind: 2 },
];
export const VIEWS = ['final', 'albedo', 'normals', 'material', 'depth', 'motion', 'occlusion', 'lighting', 'fog', 'cascades', 'clouds', 'shadowmap', 'sky'];
const halton = (i, b) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / b)) { f /= b; r += f * (i % b); } return r; };

// The fog volume is written 8 slices per draw (4 on devices with fewer draw buffers). Every draw sums up all slices in front of it, which is cheaper than a pass per slice
let FROXEL = [160, 96, 64], SHADOW = 2048, GROUP = 8, OUTS = [];       // set once for the device
const integrate = () => `#version 300 es
precision highp float; precision highp int;
${GPU.block('Frame', 'u')}
uniform highp sampler3D U_s; uniform int U_slice;
${OUTS.map(i => `layout(location = ${i}) out vec4 p${i};`).join(' ')}
float zAt(float s) { return 0.4 * pow(420.0 / 0.4, s); }
void main() {
  vec2 uv = gl_FragCoord.xy / vec2(${FROXEL[0]}.0, ${FROXEL[1]}.0);
  float l = length(u.camFwd.xyz + u.camRight.xyz * (uv.x * 2.0 - 1.0) + u.camUp.xyz * (1.0 - uv.y * 2.0)), near = 0.0;
  vec4 r[${GROUP}]; vec3 L = vec3(0.0); float T = 1.0;
  for (int k = 0; k < U_slice + ${GROUP}; k++) {
    float z = zAt(float(k + 1) / ${FROXEL[2]}.0); vec4 c = texelFetch(U_s, ivec3(gl_FragCoord.xy, k), 0); float st = exp(-c.a * (z - near) * l); near = z;
    L += T * c.rgb * (1.0 - st) / max(c.a, 1e-7); T *= st; if (k >= U_slice) r[k - U_slice] = vec4(L, T);
  }
  ${OUTS.map(i => `p${i} = r[${i}];`).join(' ')}
}`;
/** The translated shaders carry the full fog resolution as numbers */
const fogSize = src => {
  const out = src.replaceAll('vec2(160.0, 96.0)', `vec2(${FROXEL[0]}.0, ${FROXEL[1]}.0)`).replaceAll('vec3(160.0, 96.0, 64.0)', `vec3(${FROXEL.map(x => x + '.0').join(', ')})`);
  if (out === src && FROXEL[0] !== 160) throw new Error('fog size changed: update the patch'); return out;
};
/** Turns a kernel that writes one slice into a pass that writes GROUP of them */
const grouped = src => {
  const out = src.replace('layout(location = 0) out vec4 o_0;', `${OUTS.map(i => `layout(location = ${i}) out vec4 p${i};`).join(' ')} vec4 o_0; int slice_;`).replaceAll('uint(U_slice)', 'uint(slice_)').replace('void main() {', 'void kernel_() {');
  if (!out.includes('uint(slice_)') || !out.includes('void kernel_()')) throw new Error('froxel_inject changed: update the patch');
  return `${out}\nvoid main() { ${OUTS.map(i => `slice_ = U_slice + ${i}; kernel_(); p${i} = o_0;`).join(' ')} }`;
};
// Clouds: 1/16 of the panorama is computed per frame in a small texture, then moved to its place in the big one
const BAYER = [0, 10, 2, 8, 5, 15, 7, 13, 1, 11, 3, 9, 4, 14, 6, 12];
const SCATTER = `#version 300 es
precision highp float; precision highp int;
uniform highp sampler2D U_s; uniform ivec2 U_cell; out vec4 o;
void main() { ivec2 p = ivec2(gl_FragCoord.xy); if ((p & 3) != U_cell) discard; o = texelFetch(U_s, p >> 2, 0); }`;

export class Renderer {
  scale = 0.6; exposure = 1; debugView = 0; frame = 0; time = 0; gpuMs = 0; outW = 0; outH = 0; rw = 0; rh = 0; stats = {};

  constructor(gpu, world, env) {
    this.gpu = gpu; this.world = world; this.env = env; this.hero = null; this.shadowedDir = [0, 0, 0]; this.queries = [];
    SHADOW = gpu.light ? 1024 : 2048; FROXEL = gpu.light ? [80, 64, 64] : [160, 96, 64]; GROUP = gpu.targets >= 8 ? 8 : 4; OUTS = Array.from({ length: GROUP }, (_, i) => i);
    if (gpu.light) for (const ring of RINGS) if (!ring.kind) ring.s *= 1.5;       // less than half the blades, each one wider
    const G = gpu, k = n => G.program(n, { fs: n }), r = (n, vs, fs, more) => G.program(n, { vs, fs, ...more });
    for (const n of ['atm_transmittance', 'atm_multiscatter', 'atm_skyview', 'sky_sh', 'ssao', 'lighting', 'taa', 'dof', 'bloom_down', 'bloom_up', 'auto_exposure']) k(n);
    k('render_clouds'); G.program('scatter', { raw: { fs: SCATTER, textures: [{ name: 's', kind: 'texture2d', samplers: [] }] } });
    G.program('froxel_inject', { fs: 'froxel_inject', patchFs: s => grouped(fogSize(s)) });
    G.program('composite', { fs: 'composite', patchFs: fogSize });
    G.program('integrate', { raw: { fs: integrate(), textures: [{ name: 's', kind: 'texture3d', samplers: [] }] } });
    r('terrain', 'terrain_vs', 'terrain_fs'); r('mesh', 'mesh_vs', 'mesh_fs'); r('tree', 'tree_vs', 'mesh_fade_fs'); r('leaf', 'tree_vs', 'leaf_fs');
    r('impostor', 'imp_vs', 'imp_fs'); r('particles', 'leaf_part_vs', 'leaf_part_fs'); r('hero', 'skin_vs', 'hero_fs'); r('cape', 'cape_vs', 'cloth_fs');
    r('water', 'water_vs', 'water_fs'); r('precip', 'precip_vs', 'precip_fs'); r('splash', 'splash_vs', 'splash_fs'); r('bolt', 'bolt_vs', 'bolt_fs'); r('bake', 'bake_vs', 'bake_fs');
    r('shMesh', 'sh_mesh_vs'); r('shTree', 'sh_tree_vs'); r('shLeaf', 'sh_tree_vs', 'sh_leaf_fs'); r('shHero', 'sh_skin_vs'); r('shCape', 'sh_cape_vs');
    // the canvas is the only target whose first row is at the bottom
    const upright = s => s.replace('gl_Position.y = -gl_Position.y;', '');
    r('final', 'fs_vs', 'final_fs', { patch: upright }); r('debug', 'fs_vs', 'debug_fs', { patch: upright });
    // transform feedback cannot drop candidates, so culled blades have no height and leave the vertex shader at once
    const early = s => s.replace('void main() {', 'void main() {\nif (a1.x <= 0.0) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }');
    r('grass', 'grass_vs', 'grass_fs', { patch: early }); r('plume', 'grass_vs', 'plume_fs', { patch: early }); r('grassCull', 'grass_cull', undefined, { feedback: ['tfA', 'tfB'] });
  }

  /** Call after the shaders are compiled and the world is generated */
  init() {
    const G = this.gpu, g = G.g;
    this.U = new Block(G, 'Frame', 0); this.skin = new Block(G, 'Skin', 1);
    this.shadow = G.tex('DEPTH_COMPONENT32F', SHADOW, SHADOW, { layers: 4 });
    this.trans = G.tex('RGBA16F', 256, 64); this.multi = G.tex('RGBA16F', 32, 32); this.skyV = G.tex('RGBA16F', 256, 192); const cw = G.light ? 2048 : 3072; this.cloudMap = G.tex('RGBA16F', cw, cw / 4); this.cloudTile = G.tex('RGBA16F', cw / 4, cw / 16);
    this.fx = [0, 1].map(() => G.tex('RGBA16F', FROXEL[0], FROXEL[1], { depth: FROXEL[2] })); this.fxI = G.tex('RGBA16F', FROXEL[0], FROXEL[1], { depth: FROXEL[2] });
    this.sh = [0, 1].map(() => G.tex('RGBA32F', 9, 1)); this.exp = [0, 1].map(() => G.tex('RGBA32F', 1, 1));
    this.noPrecip = G.tex('RGBA16F', 1, 1); G.target([this.noPrecip]); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT);
    G.pass('atm_transmittance', this.trans); G.pass('atm_multiscatter', this.multi, { T: this.trans });

    const ix = [];
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) { const a = y * 33 + x; ix.push(...((x + y) % 2 === 0 ? [a, a + 33, a + 34, a, a + 34, a + 1] : [a, a + 33, a + 1, a + 1, a + 33, a + 34])); }
    this.grid = { vao: g.createVertexArray(), count: ix.length, nodes: g.createBuffer() };
    g.bindVertexArray(this.grid.vao); G.attributes(this.grid.nodes, 16, [[0, 4]], 1); G.buffer('ELEMENT_ARRAY_BUFFER', new Uint16Array(ix));
    this.inst = { data: new Float32Array(MAX_INSTANCES * 12), n: 0, b: g.createBuffer() };
    this.impVAO = g.createVertexArray(); this.boltVAO = g.createVertexArray(); this.boltB = g.createBuffer();
    for (const ring of RINGS) {
      ring.cells = 2 * (Math.ceil(ring.r1 / ring.s) * 2 + 2) ** 2 >> 1; ring.vao = g.createVertexArray(); ring.b = g.createBuffer(); ring.tf = g.createTransformFeedback(); ring.cap = 0; ring.n = 0;
    }
    g.bindVertexArray(null); this.#bakeImpostors();
  }
  setHero(hero) {
    const G = this.gpu, g = G.g, h = this.hero = hero; h.vao = g.createVertexArray(); g.bindVertexArray(h.vao);
    G.attributes(G.buffer('ARRAY_BUFFER', h.mesh.vertices), 48, SKIN); G.buffer('ELEMENT_ARRAY_BUFFER', h.mesh.indices);
    h.capeVAO = g.createVertexArray(); g.bindVertexArray(h.capeVAO); h.capeB = G.buffer('ARRAY_BUFFER', h.cape.vertices.byteLength, 'DYNAMIC_DRAW'); h.prevB = G.buffer('ARRAY_BUFFER', h.cape.previous.byteLength, 'DYNAMIC_DRAW');
    G.attributes(h.capeB, 40, MESH); G.attributes(h.prevB, 16, [[4, 4]]); G.buffer('ELEMENT_ARRAY_BUFFER', h.cape.indices); g.bindVertexArray(null);
  }
  #bakeImpostors() {
    const G = this.gpu, g = G.g, T = this.world.tex, M = this.world.models, size = [2048, 256 * M.length], d = G.tex('DEPTH_COMPONENT32F', ...size);
    this.impA = G.tex('RGBA8', ...size, { mips: 6 }); this.impB = G.tex('RGBA8', ...size, { mips: 6 });
    G.target([this.impA, this.impB], d); this.#depth(true, g.GEQUAL); g.clearColor(0, 0, 0, 0); g.clearDepth(0); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
    G.use('bake', { C: T.matColor, F0: T.fol0, F1: T.fol1 });
    M.forEach((m, row) => {
      const s = Math.max(m.w * 2, m.h);
      for (let k = 0; k < 8; k++) {
        const a = k / 8 * 2 * Math.PI, dir = [Math.cos(a), 0, Math.sin(a)]; g.viewport(k * 256, row * 256, 256, 256);
        G.uniforms({ vp: ['m4', matMul(ortho(s / 2, s / 2, 0.1, 200), viewMatrix([dir[0] * 100, s / 2, dir[2] * 100], mul(dir, -1)))] });
        for (const x of [m.wood[0], m.leaf[0]]) { g.bindVertexArray(x.vao); g.drawElements(g.TRIANGLES, x.count, g.UNSIGNED_INT, 0); }
      }
    });
    G.mipmaps(this.impA); G.mipmaps(this.impB); G.free(d);
  }
  resize(w, h, scale) {
    const G = this.gpu, T = (f, a, b) => G.tex(f, a, b), nw = Math.max(64, Math.floor(w * scale) & ~1), nh = Math.max(64, Math.floor(h * scale) & ~1);
    if (w !== this.outW || h !== this.outH) {
      [...(this.hist ?? []), this.dofT, this.precip, ...(this.bd ?? []), ...(this.bu ?? [])].forEach(x => G.free(x));
      this.outW = w; this.outH = h; this.hist = [T('RGBA16F', w, h), T('RGBA16F', w, h)]; this.dofT = T('RGBA16F', w, h); this.precip = T('RGBA16F', w, h); this.bd = []; this.bu = [];
      for (let i = 1; i <= 7; i++) { const s = [Math.max(2, w >> i), Math.max(2, h >> i)]; this.bd.push(T('RGBA16F', ...s)); this.bu.push(T('RGBA16F', ...s)); }
      this.frame = 0;
    }
    this.scale = scale;
    if (nw === this.rw && nh === this.rh) return;
    for (const n of ['depth', 'depthCopy', 'g0', 'g1', 'g2', 'motion', 'ao', 'lit', 'litCopy', 'hdr']) G.free(this[n]);
    this.rw = nw; this.rh = nh; this.depth = T('DEPTH_COMPONENT32F', nw, nh); this.depthCopy = T('DEPTH_COMPONENT32F', nw, nh); this.g0 = T('RGBA8', nw, nh); this.g1 = T('RG16F', nw, nh); this.g2 = T('RGBA8', nw, nh);
    this.motion = T('RG16F', nw, nh); this.ao = T('RG16F', nw >> 1, nh >> 1); this.lit = T('RGBA16F', nw, nh); this.litCopy = T('RGBA16F', nw, nh); this.hdr = T('RGBA16F', nw, nh);
  }
  /** Forget the past: used on camera cuts, so sky, exposure and history start fresh instead of fading in */
  cut() { this.frame = 0; this.fullSky = true; }
  fullSky = true;
  #depth(write, func) { const g = this.gpu.g; g.enable(g.DEPTH_TEST); g.depthMask(write); g.depthFunc(func); }

  /** Light mode redraws the nearest shadow cascade every frame and one of the others in turn. Each keeps the matrix it was drawn with */
  #due(c) { return !this.gpu.light || this.allCascades || c === 0 || c === [1, 2, 1, 3][this.frame & 3]; }
  cas = []; keyDir = [0, 1, 0];

  // ---------------------------------------------------------------- frame constants
  #constants(cam, dt) {
    const { env, hero, world, U } = this, wx = env.now, asp = this.outW / this.outH, view = viewMatrix(cam.pos, cam.fwd), nj = matMul(perspective(cam.fov, asp, NEAR), view), i = this.frame % 32 + 1;
    const jx = (halton(i, 2) - 0.5) * 2 / this.rw, jy = (halton(i, 3) - 0.5) * 2 / this.rh, jm = identity(); jm[12] = jx; jm[13] = jy;
    const vp = matMul(jm, nj), heroPos = hero?.pos ?? [0, -100, 0];
    if (this.frame === 0) this.prev = { vp: nj, cam: cam.pos, hero: heroPos, time: this.time };
    const p = this.prev, ty = Math.tan(cam.fov / 2), fwd = norm(cam.fwd), right = norm(cross(fwd, UP)), up = cross(right, fwd);
    U.set('viewProj', vp); U.set('viewProjNJ', nj); U.set('prevViewProjNJ', p.vp); U.set('invViewProj', matInverse(vp)); U.set('view', view);
    U.set('camPos', [...cam.pos, this.time]); U.set('prevCamPos', [...p.cam, p.time]); U.set('camRight', mul(right, ty * asp)); U.set('camUp', mul(up, ty)); U.set('camFwd', fwd);
    U.set('sunDir', env.keyDir); U.set('sunColor', env.keyColor); U.set('skySun', [...env.sunDir, env.night]); U.set('moon', [...env.moon, lerp(14, 1.6, env.night)]);
    U.set('jitter', [jx, jy, 0, 0]); U.set('renderSize', [this.rw, this.rh, 1 / this.rw, 1 / this.rh]); U.set('outSize', [this.outW, this.outH, 1 / this.outW, 1 / this.outH]);
    U.set('wind', [Math.cos(env.windDir), Math.sin(env.windDir), wx.wind, 0]); U.set('player', [...heroPos, 0.7]); U.set('prevPlayer', [...p.hero, 0]);
    U.set('params', [this.frame, NEAR, this.exposure, dt]); U.set('post', [cam.focus, cam.dof, wx.fog, 0]);
    U.set('weather', [wx.rain, wx.snow, env.snowCover, env.wet]); U.set('weather2', [wx.overcast, 0, len(env.wind), 0]); U.set('rainOff', env.rainOff); U.set('snowOff', env.snowOff); U.set('leafOff', [...env.leafOff, ...env.prevLeafOff]);
    const s = env.strike; U.set('flash', s ? [...norm([s.pos[0] - cam.pos[0], s.pos[1] + 260 - cam.pos[1], s.pos[2] - cam.pos[2]]), s.intensity] : [0, 0, 0, 0]); U.set('flashCol', env.flashColor);
    const L = world.lights, near = [];
    for (let k = 0; k < L.length; k += 7) near.push([(L[k] - cam.pos[0]) ** 2 + (L[k + 1] - cam.pos[1]) ** 2 + (L[k + 2] - cam.pos[2]) ** 2, k]);
    near.sort((a, b) => a[0] - b[0]); near.length = Math.min(near.length, MAX_LIGHTS);
    near.forEach(([, k], n) => {
      const f = (0.9 + 0.1 * vnoise(this.time * 5, L[k], L[k + 2])) * lerp(1, 0.3, env.night);
      U.set('lightPos', [L[k], L[k + 1], L[k + 2], L[k + 3] * lerp(1, 1.7, env.night)], n); U.set('lightCol', [L[k + 4] * f, L[k + 5] * f, L[k + 6] * f, 0], n);
    });
    const steps = hero?.steps ?? []; steps.slice(0, MAX_STEPS).forEach((v, n) => U.set('steps', v, n)); U.setU('counts', [near.length, steps.length, env.flashIsKey ? 1 : 0, 0]);

    this.allCascades = this.frame === 0 || dot(env.keyDir, this.keyDir) < 0.9999; this.keyDir = [...env.keyDir];
    // cascades: bounding spheres of the view slices, snapped to shadow texels
    const lz = env.keyDir, lx = norm(cross(UP, lz)), ly = cross(lz, lx), K = Math.sqrt(1 + ty * ty * (1 + asp * asp)), cas = [];
    for (let c = 0; c < 4; c++) {
      const n = c === 0 ? NEAR : SPLITS[c - 1] * 0.9, f = SPLITS[c], m = Math.min((n + f) / 2 * K * K, f), rad = Math.sqrt((f - m) ** 2 + f * f * (K * K - 1)), tex = 2 * rad / SHADOW;
      const q = mad(cam.pos, fwd, m), x = Math.round(dot(q, lx) / tex) * tex, y = Math.round(dot(q, ly) / tex) * tex, z = dot(q, lz), ctr = [0, 1, 2].map(a => lx[a] * x + ly[a] * y + lz[a] * z), back = rad * 1.4 + 90;
      if (this.#due(c)) this.cas[c] = { ctr, tex, vp: matMul(ortho(rad, rad, 0, back + rad + 30), viewMatrix(mad(ctr, lz, back), mul(lz, -1))) }; cas.push(this.cas[c]); U.set('cascadeVP', cas[c].vp, c);
    }
    U.set('cascadeSplit', SPLITS); U.set('cascadeTexel', cas.map(c => c.tex)); U.upload();
    this.prev = { vp: nj, cam: [...cam.pos], hero: [...heroPos], time: this.time };
    const row = r => [nj[r], nj[4 + r], nj[8 + r], nj[12 + r]], w = row(3), planes = [];
    for (const [r, sgn] of [[0, 1], [0, -1], [1, 1], [1, -1]]) { const a = row(r).map((v, n) => w[n] + sgn * v), l = Math.hypot(a[0], a[1], a[2]); planes.push(a.map(v => v / l)); }
    planes.push([...fwd, -dot(fwd, cam.pos) - NEAR]);
    return { cam, fwd, right, up, ty, asp, cas, lx, ly, lz, planes };
  }

  // ---------------------------------------------------------------- culling
  #push(src, i, fade) {
    const I = this.inst; if (I.n >= MAX_INSTANCES) return;
    const o = I.n++ * 12, s = i * 12, d = I.data; for (let k = 0; k < 11; k++) d[o + k] = src[s + k]; d[o + 11] = fade;
  }
  #cull(V) {
    const { world, inst } = this, cp = V.cam.pos, P = V.planes, out = { wood: [], leaf: [], imp: [], mesh: [], shWood: [[], [], [], []], shLeaf: [[], [], [], []], shMesh: [[], [], [], []] }, zoom = V.ty / Math.tan(25 * Math.PI / 180);
    inst.n = 0;
    const visible = (x, y, z, r) => { for (let k = 0; k < 5; k++) { const p = P[k]; if (p[0] * x + p[1] * y + p[2] * z + p[3] < -r) return false; } return true; };
    const due = [0, 1, 2, 3].map(q => this.#due(q));
    const inCascade = (q, x, y, z, r) => {
      if (!due[q]) return false;
      const c = V.cas[q], h = c.tex * SHADOW / 2, dx = x - c.ctr[0], dy = y - c.ctr[1], dz = z - c.ctr[2], R = h + r, l = dx * V.lz[0] + dy * V.lz[1] + dz * V.lz[2];
      return Math.abs(dx * V.lx[0] + dy * V.lx[1] + dz * V.lx[2]) < R && Math.abs(dx * V.ly[0] + dy * V.ly[1] + dz * V.ly[2]) < R && l > -h - r - 20 && l < h * 1.4 + 90 + r;
    };
    /** Writes one run of instances; pick returns the fade value or null */
    const run = (a, list, pick) => { const off = inst.n; for (const i of list) { const f = pick(i); if (f !== null) this.#push(a, i, f); } return { off, n: inst.n - off }; };
    const emit = (to, mesh, r) => { if (r.n) to.push({ mesh, ...r }); };

    world.models.forEach((m, k) => {
      const big = m.kind !== 3, r0 = (big ? (m.kind === 2 ? 48 : 64) : 22) / zoom, r1 = (big ? (m.kind === 2 ? 135 : 170) : 60) / zoom, b0 = big ? 6 : 3, b1 = big ? 16 : 8, rMax = big ? 1700 : 300, { n, inst: a, extra } = m.trees;
      const seen = [], sh = [[], [], [], []], D = this.dist ??= new Float32Array(40000);
      for (let i = 0; i < n; i++) {
        const x = a[i * 12], y = a[i * 12 + 1], z = a[i * 12 + 2], d = D[i] = Math.sqrt((x - cp[0]) ** 2 + (y - cp[1]) ** 2 + (z - cp[2]) ** 2); if (d > rMax) continue;
        const h = extra[i * 2 + 1], R = Math.max(h * 0.55, extra[i * 2] * 1.2);
        if (visible(x, y + h / 2, z, R)) seen.push(i);
        if (d < 420) for (let q = 0; q < (big ? 4 : 3); q++) if (inCascade(q, x, y + h / 2, z, R)) sh[q].push(i);
      }
      const l0 = run(a, seen, i => D[i] < r0 ? (D[i] > r0 - b0 ? (r0 - D[i]) / b0 : 0) : null);
      const l1 = run(a, seen, i => D[i] > r0 - b0 && D[i] < r1 ? (D[i] < r0 ? -(r0 - D[i]) / b0 : D[i] > r1 - b1 ? (r1 - D[i]) / b1 : 0) : null);
      const l2 = run(a, seen, i => D[i] > r1 - b1 ? (D[i] < r1 ? -(r1 - D[i]) / b1 : 0) : null);
      [l0, l1].forEach((r, q) => { emit(out.wood, m.wood[q], r); emit(out.leaf, m.leaf[q], r); }); if (l2.n) out.imp.push({ k, ...l2 });
      sh.forEach((s, q) => { const r = run(a, s, () => 0), lod = q < 3 ? 1 : 2; emit(out.shWood[q], m.wood[lod], r); emit(out.shLeaf[q], m.leaf[lod], r); });
    });
    for (const { hi, lo, at } of world.rocks) {
      const near = [], far = [], sh = [[], [], [], []];
      for (let i = 0; i < at.n; i++) {
        const a = at.inst, x = a[i * 12], y = a[i * 12 + 1], z = a[i * 12 + 2], R = at.extra[i], d = Math.sqrt((x - cp[0]) ** 2 + (y - cp[1]) ** 2 + (z - cp[2]) ** 2); if (d > R * 230 + 12) continue;
        if (visible(x, y, z, R)) (d < R * 16 ? near : far).push(i);
        for (let q = 0; q < 4; q++) if (R > V.cas[q].tex * 5 && inCascade(q, x, y, z, R)) sh[q].push(i);
      }
      emit(out.mesh, hi, run(at.inst, near, () => 0)); emit(out.mesh, lo, run(at.inst, far, () => 0)); sh.forEach((s, q) => emit(out.shMesh[q], lo, run(at.inst, s, () => 0)));
    }
    for (const { mesh, at } of world.props) {
      const see = [], sh = [[], [], [], []];
      for (let i = 0; i < at.n; i++) {
        const a = at.inst, x = a[i * 12], y = a[i * 12 + 1], z = a[i * 12 + 2], R = mesh.radius * a[i * 12 + 3]; if (Math.sqrt((x - cp[0]) ** 2 + (y - cp[1]) ** 2 + (z - cp[2]) ** 2) > R * 260) continue;
        if (visible(x, y, z, R)) see.push(i);
        for (let q = 0; q < 4; q++) if (R > V.cas[q].tex * 4 && inCascade(q, x, y, z, R)) sh[q].push(i);
      }
      emit(out.mesh, mesh, run(at.inst, see, () => 0)); sh.forEach((s, q) => emit(out.shMesh[q], mesh, run(at.inst, s, () => 0)));
    }
    const g = this.gpu.g; g.bindBuffer(g.ARRAY_BUFFER, inst.b); g.bufferData(g.ARRAY_BUFFER, inst.data.subarray(0, Math.max(12, inst.n * 12)), g.STREAM_DRAW);

    // terrain quadtree, front to back
    const nodes = [], visit = (x, z, s, l) => {
      const R = 44 * 2 ** l, cx = x + s / 2, cz = z + s / 2, hc = world.heightAt(cx, cz); if (!visible(cx, hc, cz, s * 0.72 + (l > 2 ? s * 0.45 : 8))) return;
      const dx = Math.max(Math.abs(cp[0] - cx) - s / 2, 0), dz = Math.max(Math.abs(cp[2] - cz) - s / 2, 0), dy = l < 4 ? Math.max(Math.abs(cp[1] - hc) - s * 0.8 - 4, 0) : 0;
      if (l > 0 && Math.hypot(dx, dy, dz) < R / 2) for (let a = 0; a < 4; a++) visit(x + (a & 1) * s / 2, z + (a >> 1) * s / 2, s / 2, l - 1); else nodes.push([x, z, s, R]);
    };
    visit(-2048, -2048, 4096, 8); nodes.sort((a, b) => Math.hypot(a[0] - cp[0], a[1] - cp[2]) - Math.hypot(b[0] - cp[0], b[1] - cp[2])); out.nodes = nodes.length;
    g.bindBuffer(g.ARRAY_BUFFER, this.grid.nodes); g.bufferData(g.ARRAY_BUFFER, new Float32Array(nodes.flat()), g.STREAM_DRAW);
    return out;
  }
  #draw(list) {
    const G = this.gpu, g = G.g;
    for (const d of list) { g.bindVertexArray(d.mesh.vao); G.attributes(this.inst.b, 48, INSTANCE, 1, d.off * 48); g.drawElementsInstanced(g.TRIANGLES, d.mesh.count, g.UNSIGNED_INT, 0, d.n); }
  }

  // ---------------------------------------------------------------- grass
  #grass(V) {
    const G = this.gpu, g = G.g, T = this.world.tex, p = V.cam.pos, { fwd, right, up, ty, asp } = V;
    G.use('grassCull', { H: T.height, Nt: T.normal, noise: T.noise2D, ctrlT: T.ctrl, treeT: T.treeMap }); G.uniforms({ 'fr.planes[0]': ['4f', new Float32Array([...V.planes.flat(), 0, 0, 0, 0])] });
    g.enable(g.RASTERIZER_DISCARD); g.bindVertexArray(G.emptyVAO);
    RINGS.forEach((r, id) => {
      const n = Math.ceil(r.r1 / r.s) * 2 + 2, ox = Math.floor(p[0] / r.s) - n / 2, oz = Math.floor(p[2] / r.s) - n / 2;
      // bounding rectangle of the visible wedge
      let lo = [p[0], p[2]], hi = [p[0], p[2]];
      for (const sx of [-1, 0, 1]) for (const sy of [-1, 1]) {
        const d = [0, 1, 2].map(k => fwd[k] + right[k] * sx * ty * asp + up[k] * sy * ty), L = Math.hypot(d[0], d[2]); if (L < 1e-3) continue;
        const q = [p[0] + d[0] / L * r.r1 * 1.18, p[2] + d[2] / L * r.r1 * 1.18]; lo = lo.map((v, k) => Math.min(v, q[k])); hi = hi.map((v, k) => Math.max(v, q[k]));
      }
      if (Math.abs(fwd[1]) > 0.55) { lo = [p[0] - r.r1, p[2] - r.r1]; hi = [p[0] + r.r1, p[2] + r.r1]; }
      const x0 = Math.max(ox, Math.floor(lo[0] / r.s) - 8), z0 = Math.max(oz, Math.floor(lo[1] / r.s) - 8), w = Math.min(ox + n, Math.ceil(hi[0] / r.s) + 8) - x0, h = Math.min(oz + n, Math.ceil(hi[1] / r.s) + 8) - z0;
      r.n = w > 0 && h > 0 ? w * h : 0; if (!r.n) return;
      if (r.n > r.cap) {
        r.cap = Math.ceil(r.n * 1.15); g.bindBuffer(g.ARRAY_BUFFER, r.b); g.bufferData(g.ARRAY_BUFFER, r.cap * 32, g.DYNAMIC_COPY); g.bindVertexArray(r.vao); G.attributes(r.b, 32, [[0, 4], [1, 4]], 1); g.bindVertexArray(G.emptyVAO); g.bindBuffer(g.ARRAY_BUFFER, null);
      }
      G.uniforms({ outSize: ['3i', [w, h, 1]], 'r.grid': ['4f', [x0, z0, r.s, r.kind]], 'r.range': ['4f', [r.r0, r.r1, r.f0, r.f1]], 'r.ids': ['4ui', [id, 0x7fffffff, 0, 0]] });
      g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, r.tf); g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER, 0, r.b); g.beginTransformFeedback(g.POINTS); g.drawArrays(g.POINTS, 0, r.n); g.endTransformFeedback(); g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    });
    g.bindTransformFeedback(g.TRANSFORM_FEEDBACK, null); g.disable(g.RASTERIZER_DISCARD);
  }

  // ---------------------------------------------------------------- the frame
  render(cam, dt) {
    const G = this.gpu, g = G.g, { world, env, hero } = this, T = world.tex, wx = env.now, f = this.frame; this.time += dt; this.#beginTimer();
    const V = this.#constants(cam, dt), D = this.#cull(V), quad = n => { g.bindVertexArray(G.emptyVAO); g.drawArraysInstanced(g.TRIANGLES, 0, 6, n); };
    g.disable(g.BLEND); g.disable(g.CULL_FACE);
    if (hero) { this.skin.f.set(hero.skin); this.skin.upload(); g.bindBuffer(g.ARRAY_BUFFER, hero.capeB); g.bufferSubData(g.ARRAY_BUFFER, 0, hero.cape.vertices); g.bindBuffer(g.ARRAY_BUFFER, hero.prevB); g.bufferSubData(g.ARRAY_BUFFER, 0, hero.cape.previous); }

    this.onMark?.('cull + upload');
    // sky, clouds, ambient light
    if (!env.flashIsKey && dot(this.shadowedDir, env.keyDir) < Math.cos(0.0025)) { world.updateSun(env.keyDir); this.shadowedDir = env.keyDir; }
    if (!G.light || this.fullSky || f & 1) { G.pass('atm_skyview', this.skyV, { T: this.trans, MS: this.multi }); this.#clouds(f); }
    const sh = this.sh[f & 1], clouds = this.cloudMap; G.pass('sky_sh', sh, { sh: this.sh[~f & 1], S: this.skyV, C: clouds });
    this.onMark?.('sky + clouds');
    this.#grass(V);

    this.onMark?.('grass cull');
    // shadows
    for (let c = 0; c < 4; c++) {
      if (!this.#due(c)) continue;
      G.target([], [this.shadow, c]); g.viewport(0, 0, SHADOW, SHADOW); this.#depth(true, g.GREATER); g.clearDepth(0); g.clear(g.DEPTH_BUFFER_BIT); g.enable(g.POLYGON_OFFSET_FILL); g.polygonOffset(-1.6, -0.5); const vp = { vp: ['m4', V.cas[c].vp] };
      G.use('shMesh', {}, vp); this.#draw(D.shMesh[c]); G.use('shTree', { noise: T.noise2D }, vp); this.#draw(D.shWood[c]); G.use('shLeaf', { noise: T.noise2D, F0: T.fol0 }, vp); this.#draw(D.shLeaf[c]);
      if (hero && c < 3) { G.use('shHero', {}, vp); g.bindVertexArray(hero.vao); g.drawElements(g.TRIANGLES, hero.mesh.indices.length, g.UNSIGNED_INT, 0); G.use('shCape', {}, vp); g.bindVertexArray(hero.capeVAO); g.drawElements(g.TRIANGLES, hero.cape.indices.length, g.UNSIGNED_INT, 0); }
      g.disable(g.POLYGON_OFFSET_FILL);
    }

    this.onMark?.('shadows');
    // g-buffer
    G.target([this.g0, this.g1, this.g2, this.motion], this.depth); g.viewport(0, 0, this.rw, this.rh); this.#depth(true, g.GEQUAL); g.clearColor(0, 0, 0, 0); g.clearDepth(0); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
    const mat = { C: T.matColor, Nn: T.matNormal, noise: T.noise2D };
    if (hero) { G.use('hero', mat); g.bindVertexArray(hero.vao); g.drawElements(g.TRIANGLES, hero.mesh.indices.length, g.UNSIGNED_INT, 0); G.use('cape', mat); g.bindVertexArray(hero.capeVAO); g.drawElements(g.TRIANGLES, hero.cape.indices.length, g.UNSIGNED_INT, 0); }
    G.use('mesh', mat); this.#draw(D.mesh); G.use('tree', mat); this.#draw(D.wood); G.use('leaf', { noise: T.noise2D, F0: T.fol0, F1: T.fol1 }); this.#draw(D.leaf);
    this.onMark?.('g-buffer meshes');
    for (const r of RINGS) {
      if (!r.n) continue;
      G.use(r.kind ? 'plume' : 'grass', { noise: T.noise2D, Nt: T.normal }, { seg: ['4ui', [r.seg, 0, 0, 0]] }); g.bindVertexArray(r.vao); g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, r.seg * 2 + (r.kind ? 2 : 1), r.n);
    }
    this.onMark?.('g-buffer grass');
    G.use('terrain', { ...mat, H: T.height, Nt: T.normal, ctrlT: T.ctrl, treeT: T.treeMap }); g.bindVertexArray(this.grid.vao); if (D.nodes) g.drawElementsInstanced(g.TRIANGLES, this.grid.count, g.UNSIGNED_SHORT, 0, D.nodes);
    G.use('impostor', { A: this.impA, B: this.impB, noise: T.noise2D }, { rows: ['1f', world.models.length] });
    for (const d of D.imp) { const m = world.models[d.k]; G.uniforms({ dim: ['4f', [m.w, m.h, d.k, m.kind]] }); g.bindVertexArray(this.impVAO); G.attributes(this.inst.b, 48, this.#impAttribs, 1, d.off * 48); g.drawArraysInstanced(g.TRIANGLES, 0, 6, d.n); }
    G.use('particles', { H: T.height }); quad(900);

    this.onMark?.('g-buffer terrain');
    // lighting, fog volume
    const gb = { D: this.depth, G0: this.g0, G1: this.g1, G2: this.g2 }, sky = { Sky: this.skyV, Cl: clouds, sh };
    G.pass('ssao', this.ao, { D: this.depth, Nt: this.g1 });
    this.onMark?.('ssao');
    G.pass('lighting', this.lit, { ...gb, ...sky, AO: this.ao, SM: this.shadow, SH: T.sunHeight, noise: T.noise2D });
    this.onMark?.('lighting');
    const slices = (x, z) => OUTS.map(i => [x, z + i]);
    for (let z = 0; z < FROXEL[2]; z += GROUP) G.pass('froxel_inject', slices(this.fx[f & 1], z), { hist: this.fx[~f & 1], SM: this.shadow, SH: T.sunHeight, noise: T.noise2D, N3: T.noise3D, sh });
    this.onMark?.('fog inject');
    for (let z = 0; z < FROXEL[2]; z += GROUP) G.pass('integrate', slices(this.fxI, z), { s: this.fx[f & 1] });

    this.onMark?.('fog integrate');
    // water reads a copy of the lit scene
    this.#copy(this.lit, this.litCopy, g.COLOR_BUFFER_BIT); this.#copy(this.depth, this.depthCopy, g.DEPTH_BUFFER_BIT);
    G.target([this.lit, this.motion], this.depth); g.viewport(0, 0, this.rw, this.rh); this.#depth(true, g.GEQUAL);
    G.use('water', { ...sky, Scene: this.litCopy, D: this.depthCopy, W: T.waves, SH: T.sunHeight, noise: T.noise2D, SM: this.shadow }); quad(1);
    this.onMark?.('water');
    G.pass('composite', this.hdr, { ...sky, Lit: this.lit, D: this.depth, Fx: this.fxI, noise: T.noise2D });
    if (env.strike) this.#bolt(env.strike);

    this.onMark?.('composite');
    // post
    const H = this.hist[f & 1]; G.pass('taa', H, { Cur: this.hdr, Hist: this.hist[~f & 1], Mot: this.motion, D: this.depth });
    let src = H; if (cam.dof > 0.001) { G.pass('dof', this.dofT, { s: H, D: this.depth }); src = this.dofT; }
    this.onMark?.('taa + dof');
    const { bd, bu } = this, last = bd.length - 1;
    bd.forEach((x, i) => G.pass('bloom_down', x, { s: i ? bd[i - 1] : src }, { first: ['1f', i ? 0 : 1] }));
    for (let i = last - 1; i >= 0; i--) G.pass('bloom_up', bu[i], { lo: i === last - 1 ? bd[last] : bu[i + 1], hi: bd[i] });
    const ex = this.exp[f & 1]; G.pass('auto_exposure', ex, { s: bd[4], e: this.exp[~f & 1] });
    const falling = Math.max(wx.rain, wx.snow) > 0.01; if (falling) this.#precipitation(wx, sh);

    this.onMark?.('bloom + exposure');
    g.bindFramebuffer(g.FRAMEBUFFER, null); g.viewport(0, 0, this.outW, this.outH); g.disable(g.DEPTH_TEST); g.bindVertexArray(G.emptyVAO);
    if (this.debugView) G.use('debug', { ...gb, Mo: this.motion, AO: this.ao, Lit: this.lit, Fx: this.fxI, Cl: clouds, SM: this.shadow, Sky: this.skyV, ex }, { mode: ['1ui', this.debugView] });
    else G.use('final', { s: src, bl: bu[0], wx: falling ? this.precip : this.noPrecip, ex });
    g.drawArrays(g.TRIANGLES, 0, 3); this.onMark?.('final'); this.frame++; this.#endTimer(); this.stats = { instances: this.inst.n, nodes: D.nodes, blades: RINGS.reduce((a, r) => a + r.n, 0) };
  }
  // impostors read only the instance buffer, so their attributes start at location 0
  #impAttribs = [[0, 4], [1, 4], [2, 4]];

  /** One texel of every 4x4 block per frame; after a cut the whole map at once */
  #clouds(f) {
    const G = this.gpu, T = this.world.tex, all = this.fullSky, step = G.light ? f >> 1 : f, params = i => { this.U.set('params', [i, NEAR, this.exposure, 0]); this.U.upload(); };
    for (let i = all ? 0 : step; i < (all ? 16 : step + 1); i++) {
      if (i !== f) params(i);
      const k = BAYER[i & 15];
      G.pass('render_clouds', this.cloudTile, { N: T.noise3D, N2: T.noise2D, S: this.skyV, T: this.trans }, { outSize: ['3i', [this.cloudMap.w, this.cloudMap.h, 1]] });
      G.pass('scatter', this.cloudMap, { s: this.cloudTile }, { cell: ['2i', [k & 3, k >> 2]] });
    }
    if (all || step !== f) params(f);
    this.fullSky = false;
  }
  #copy(a, b, bit) {
    const G = this.gpu, g = G.g, depth = bit === g.DEPTH_BUFFER_BIT, fa = depth ? G.target([], a) : G.target([a]), fb = depth ? G.target([], b) : G.target([b]);
    g.bindFramebuffer(g.READ_FRAMEBUFFER, fa); g.bindFramebuffer(g.DRAW_FRAMEBUFFER, fb); g.blitFramebuffer(0, 0, a.w, a.h, 0, 0, b.w, b.h, bit, g.NEAREST);
  }
  #blendOver() { const g = this.gpu.g; g.enable(g.BLEND); g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA); }
  #bolt(s) {
    const G = this.gpu, g = G.g, n = Math.min(s.segments.length / 8, 4096); G.target([this.hdr], this.depth); g.viewport(0, 0, this.rw, this.rh); this.#depth(false, g.GEQUAL); this.#blendOver(); G.use('bolt', {}, { p: ['4f', [s.intensity, s.reveal, s.pos[1], 0]] });
    g.bindVertexArray(this.boltVAO); g.bindBuffer(g.ARRAY_BUFFER, this.boltB); g.bufferData(g.ARRAY_BUFFER, new Float32Array(s.segments), g.STREAM_DRAW); G.attributes(this.boltB, 32, [[0, 4], [1, 4]], 1); g.drawArraysInstanced(g.TRIANGLES, 0, 6, n); g.disable(g.BLEND); g.depthMask(true);
  }
  #precipitation(wx, sh) {
    const G = this.gpu, g = G.g, D = this.depth; G.target([this.precip]); g.viewport(0, 0, this.outW, this.outH); g.disable(g.DEPTH_TEST); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT); this.#blendOver(); g.bindVertexArray(G.emptyVAO);
    if (wx.rain > 0.01) { G.use('splash', { D, sh, H: this.world.tex.height }); g.drawArraysInstanced(g.TRIANGLES, 0, 6, 2600); }
    for (const [kind, amount, n] of [[0, wx.rain, 26000], [1, wx.snow, 30000]]) if (amount > 0.01) { G.use('precip', { D, sh }, { p: ['4f', [9000, kind, 0, 0]] }); g.drawArraysInstanced(g.TRIANGLES, 0, 6, n); }
    g.disable(g.BLEND);
  }
  #beginTimer() { const t = this.gpu.timer, g = this.gpu.g; if (!t || this.queries.length > 4) { this.query = null; return; } this.query = g.createQuery(); g.beginQuery(t.TIME_ELAPSED_EXT, this.query); }
  #endTimer() {
    const t = this.gpu.timer, g = this.gpu.g; if (this.query) { g.endQuery(t.TIME_ELAPSED_EXT); this.queries.push(this.query); }
    while (this.queries.length && g.getQueryParameter(this.queries[0], g.QUERY_RESULT_AVAILABLE)) { const q = this.queries.shift(); if (!g.getParameter(t.GPU_DISJOINT_EXT)) this.gpuMs = g.getQueryParameter(q, g.QUERY_RESULT) / 1e6; g.deleteQuery(q); }
  }
}
