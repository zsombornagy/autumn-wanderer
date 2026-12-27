// One frame, in order: sky, grass, shadows, g-buffer, lighting, fog, water, composite, post. Each part lives in its own module;
// this one owns the frame constants and the render-size targets, and calls the parts in turn
import { LOOK } from './look.js';
import {
  UP,
  cross,
  dot,
  identity,
  len,
  lerp,
  matInverse,
  matMul,
  mul,
  norm,
  perspective,
  viewMatrix,
  vnoise,
  type Mat4,
  type Vec3,
  type Vec4,
} from '../math.js';
import { Block, type GPU, type Tex } from './gl.js';
import { sees, type Camera, type FrameView } from './frame.js';
import { Sky } from './sky.js';
import { Fog } from './fog.js';
import { NEAR, Shadows } from './shadows.js';
import { Scenery } from './scenery.js';
import { Terrain } from './terrain.js';
import { Grass } from './grass.js';
import { Characters } from './characters.js';
import type { People } from '../game/people.js';
import { Effects } from './effects.js';
import { Post } from './post.js';
import type { Environment } from '../game/environment.js';
import type { Character } from '../game/character.js';
import type { Quality } from '../quality.js';
import type { Assets } from './assets.js';
import type { MeshData } from '../world/mesh.js';

export const VIEWS = [
  'final',
  'albedo',
  'normals',
  'material',
  'depth',
  'motion',
  'occlusion',
  'lighting',
  'fog',
  'cascades',
  'clouds',
  'shadowmap',
  'sky',
];
/** What each view shows, in a line, for the panel shown while one is on */
export const VIEW_NOTES = [
  'the finished picture',
  'the colour of every surface, without light',
  'which way every surface faces, as a colour',
  'roughness, metal, translucency and wetness of every surface',
  'how far away each pixel is',
  'how far each pixel moved since the last frame (for anti-aliasing and blur)',
  'how much nearby shapes hide each point from the sky (ambient occlusion)',
  'sun, sky and lamps on every surface, before fog and the sky are added',
  'light scattered in the fog and the shafts of light through it',
  'which of the four shadow maps each pixel uses: nearer ones are sharper',
  'the cloud panorama, ray-marched a sixteenth at a time',
  'the shadow maps, as the sun sees the valley',
  'the sky table: its colour for every direction and height of the sun',
];
const MAX_LIGHTS = 32,
  MAX_ROOMS = 8;
/** The lamps given to the shaders: the most important ones, each fading in over a third of a second when it joins and out when it leaves */
class LampSet {
  private fade = new Map<number, number>();
  constructor(private readonly max: number) {}
  /** importance(offset) is 0 for a lamp out of view. Returns [offset, fade] pairs, at most max */
  update(list: Float32Array, dt: number, importance: (k: number) => number): [number, number][] {
    const want = new Set(nearest(list, 7, this.max - 4, k => -importance(k)).filter(k => importance(k) > 0.002)),
      step = Math.min(dt, 0.1) * 3;
    for (const k of want) if (!this.fade.has(k)) this.fade.set(k, 0);
    for (const [k, f] of this.fade) {
      const g = f + (want.has(k) ? step : -step);
      if (g <= 0) this.fade.delete(k);
      else this.fade.set(k, Math.min(g, 1));
    }
    return [...this.fade].sort((a, b) => b[1] - a[1]).slice(0, this.max);
  }
}
/** Offsets of the at most n entries of a list (stride floats each) with the smallest distance d(offset), nearest first */
function nearest(list: Float32Array, stride: number, n: number, d: (k: number) => number) {
  const all: [number, number][] = [];
  for (let k = 0; k < list.length; k += stride) all.push([d(k), k]);
  return all
    .sort((a, b) => a[0] - b[0])
    .slice(0, n)
    .map(([, k]) => k);
}
/** Low-discrepancy sequence for the sub-pixel jitter of temporal anti-aliasing */
const halton = (i: number, b: number) => {
  let f = 1,
    r = 0;
  for (; i > 0; i = Math.floor(i / b)) {
    f /= b;
    r += f * (i % b);
  }
  return r;
};

/** Render-size targets: depth, g-buffer (albedo, normal, material), motion, ambient occlusion, lit scene, composited HDR */
interface Targets {
  depth: Tex;
  depthCopy: Tex;
  g0: Tex;
  g1: Tex;
  g2: Tex;
  motion: Tex;
  ao: Tex;
  lit: Tex;
  litCopy: Tex;
  hdr: Tex;
}

export class Renderer {
  /** render size as a share of the output size */
  scale = 0.6;
  exposure = 1;
  debugView = 0;
  frame = 0;
  time = 0;
  /** frames since the view last jumped: until then the eye adapts at once. A new output size restarts the history, not the eye */
  sinceCut = 0;
  /** GPU time of a recent frame, where the browser can measure it */
  gpuMs = 0;
  private marks: { fence: WebGLSync; done: () => void }[] = [];
  outW = 0;
  outH = 0;
  rw = 0;
  rh = 0;
  stats = { instances: 0, nodes: 0, blades: 0 };
  /** profiling (test.html): called after each step of the frame */
  onMark: ((step: string) => void) | null = null;

  readonly sky: Sky;
  readonly fog: Fog;
  readonly shadows: Shadows;
  readonly scenery: Scenery;
  readonly terrain: Terrain;
  readonly grass: Grass;
  readonly characters: Characters;
  readonly effects: Effects;
  readonly post: Post;
  /** the wanderer, from init() */
  hero!: Character;
  private U!: Block;
  private t: Targets | null = null;
  private lamps = new LampSet(MAX_LIGHTS);
  private prev = { vp: identity() as Mat4, cam: [0, 0, 0] as Vec3, hero: [0, 0, 0] as Vec3, time: 0 };
  private shadowedDir: Vec3 = [0, 0, 0];
  private queries: WebGLQuery[] = [];
  private query: WebGLQuery | null = null;

  /** Registers every shader; call init() once they are compiled */
  constructor(
    readonly gpu: GPU,
    readonly q: Quality,
    readonly assets: Assets,
    readonly env: Environment,
  ) {
    this.sky = new Sky(gpu, q);
    this.fog = new Fog(gpu, q);
    this.shadows = new Shadows(gpu, q);
    this.scenery = new Scenery(gpu, q, assets);
    this.terrain = new Terrain(gpu, q, assets);
    this.grass = new Grass(gpu, q, assets);
    this.characters = new Characters(gpu, q);
    this.effects = new Effects(gpu, assets);
    this.post = new Post(gpu);
    gpu.program('ssao', { fs: 'ssao' });
    gpu.program('lighting', { fs: 'lighting' });
    gpu.program('composite', { fs: 'composite', defines: this.fog.defines });
    gpu.program('water', { vs: 'water_vs', fs: 'water_fs' });
    gpu.program('particles', { vs: 'leaf_part_vs', fs: 'leaf_part_fs' });
  }
  /** Call after the shaders are compiled and the world is generated. hero: the wanderer; body: its skinned mesh */
  init(hero: Character, body: MeshData, people: People) {
    this.hero = hero;
    this.U = new Block(this.gpu, 'Frame', 0);
    for (const part of [this.sky, this.fog, this.shadows, this.terrain, this.effects, this.post, this.scenery]) part.init();
    this.characters.init(hero, body, people);
  }
  resize(w: number, h: number, scale: number) {
    const G = this.gpu,
      nw = Math.max(64, Math.floor(w * scale) & ~1),
      nh = Math.max(64, Math.floor(h * scale) & ~1);
    if (w !== this.outW || h !== this.outH) {
      this.post.resize(w, h);
      this.effects.resize(w, h);
      this.outW = w;
      this.outH = h;
      this.frame = 0;
    }
    this.scale = scale;
    if (nw === this.rw && nh === this.rh) return;
    if (this.t) for (const x of Object.values(this.t)) G.free(x);
    const T = (f: Parameters<GPU['tex']>[0], a: number, b: number) => G.tex(f, a, b);
    this.rw = nw;
    this.rh = nh;
    this.t = {
      depth: T('DEPTH_COMPONENT32F', nw, nh),
      depthCopy: T('DEPTH_COMPONENT32F', nw, nh),
      g0: T('RGBA8', nw, nh),
      g1: T('RG16F', nw, nh),
      g2: T('RGBA8', nw, nh),
      motion: T('RG16F', nw, nh),
      ao: T('RG16F', nw >> 1, nh >> 1),
      lit: T('RGBA16F', nw, nh),
      litCopy: T('RGBA16F', nw, nh),
      hdr: T('RGBA16F', nw, nh),
    };
  }
  /** Forget the past: used on camera cuts, so sky, exposure and history start fresh instead of fading in */
  cut() {
    this.frame = 0;
    this.sinceCut = 0;
    this.sky.full = true;
  }

  render(cam: Camera, dt: number) {
    const G = this.gpu,
      g = G.g,
      { assets, env, sky, shadows, scenery, characters, U } = this,
      T = assets.tex,
      f = this.frame,
      t = this.t;
    if (!t) throw new Error('resize() before render()');
    this.time += dt;
    this.#beginTimer();
    const V = this.#constants(cam, dt),
      D = scenery.cull(V, shadows);
    this.terrain.cull(V);
    const cutNow = sky.full;
    g.disable(g.BLEND);
    g.disable(g.CULL_FACE);
    characters.upload(cam.pos, cam.fwd);
    this.onMark?.('cull + upload');

    // sky, clouds, ambient light
    if (!env.flashIsKey && dot(this.shadowedDir, env.keyDir) < Math.cos(0.0025)) {
      this.assets.updateSun(env.keyDir);
      this.shadowedDir = env.keyDir;
    }
    sky.update(f, T, i => {
      U.set('params', [i, NEAR, this.exposure, dt]);
      U.upload();
    });
    const sh = sky.ambient,
      skyT = { Sky: sky.view, Cl: sky.clouds, sh };
    this.onMark?.('sky + clouds');
    this.grass.update(V, cutNow);
    this.onMark?.('grass cull');

    shadows.draw((c, vp) => {
      scenery.drawShadow(D, c, vp);
      characters.drawShadow(c, vp, cam.pos);
    });
    this.onMark?.('shadows');

    // g-buffer
    G.target([t.g0, t.g1, t.g2, t.motion], t.depth);
    g.viewport(0, 0, this.rw, this.rh);
    G.depth(true, g.GEQUAL);
    g.clearColor(0, 0, 0, 0);
    g.clearDepth(0);
    g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
    characters.draw({ C: T.matColor, Nn: T.matNormal, noise: T.noise2D }, cam.pos);
    scenery.draw(D);
    this.onMark?.('g-buffer meshes');
    this.grass.draw(V);
    this.onMark?.('g-buffer grass');
    this.terrain.draw();
    scenery.drawImpostors(D);
    G.use('particles', { H: T.height });
    G.g.bindVertexArray(G.emptyVAO);
    G.g.drawArraysInstanced(G.g.TRIANGLES, 0, 12, 900);
    this.onMark?.('g-buffer terrain');

    // lighting and fog
    const gb = { D: t.depth, G0: t.g0, G1: t.g1, G2: t.g2 };
    G.pass('ssao', t.ao, { D: t.depth, Nt: t.g1 });
    this.onMark?.('ssao');
    G.pass('lighting', t.lit, {
      ...gb,
      ...skyT,
      AO: t.ao,
      SM: shadows.map,
      SH: T.sunHeight,
      noise: T.noise2D,
      treeT: T.treeMap,
      H: T.height,
    });
    this.onMark?.('lighting');
    this.fog.update(f, { SM: shadows.map, SH: T.sunHeight, noise: T.noise2D, N3: T.noise3D, sh, treeT: T.treeMap, H: T.height });
    this.onMark?.('fog');

    // water reads a copy of the lit scene
    G.copy(t.lit, t.litCopy);
    G.copy(t.depth, t.depthCopy, true);
    G.target([t.lit, t.motion], t.depth);
    g.viewport(0, 0, this.rw, this.rh);
    G.depth(true, g.GEQUAL);
    G.use('water', { ...skyT, Scene: t.litCopy, D: t.depthCopy, W: T.waves, SH: T.sunHeight, noise: T.noise2D, SM: shadows.map });
    G.quads(1);
    this.onMark?.('water');
    G.pass('composite', t.hdr, { ...skyT, Lit: t.lit, D: t.depth, Fx: this.fog.volume, noise: T.noise2D });
    if (env.strike) this.effects.bolt(env.strike, t.hdr, t.depth);
    this.onMark?.('composite');

    // post
    const { picture, ex } = this.post.process(f, cam, t),
      weather = this.effects.precipitation(env.now, t.depth, sh);
    this.onMark?.('post');
    const debug = this.debugView
      ? {
          mode: this.debugView,
          textures: { ...gb, Mo: t.motion, AO: t.ao, Lit: t.lit, Fx: this.fog.volume, Cl: sky.clouds, SM: shadows.map, Sky: sky.view },
        }
      : undefined;
    this.post.present(this.outW, this.outH, picture, ex, weather, debug);
    this.onMark?.('final');
    this.frame++;
    this.sinceCut++;
    this.#endTimer();
    this.stats = { instances: scenery.count, nodes: this.terrain.nodes, blades: this.grass.blades };
  }

  // ---------------------------------------------------------------- frame constants
  /** Camera, jitter, light, weather, lanterns and footprints into the frame uniforms; fits the shadow cascades; returns the view */
  #constants(cam: Camera, dt: number): FrameView {
    const { env, hero, U } = this,
      world = this.assets.world,
      wx = env.now,
      asp = this.outW / this.outH,
      view = viewMatrix(cam.pos, cam.fwd),
      nj = matMul(perspective(cam.fov, asp, NEAR), view),
      i = (this.frame % 32) + 1;
    const jx = ((halton(i, 2) - 0.5) * 2) / this.rw,
      jy = ((halton(i, 3) - 0.5) * 2) / this.rh,
      jm = identity();
    jm[12] = jx;
    jm[13] = jy;
    const vp = matMul(jm, nj),
      heroPos = hero.pos;
    if (this.frame === 0) this.prev = { vp: nj, cam: cam.pos, hero: heroPos, time: this.time };
    const p = this.prev,
      ty = Math.tan(cam.fov / 2),
      fwd = norm(cam.fwd),
      right = norm(cross(fwd, UP)),
      up = cross(right, fwd);
    U.set('viewProj', vp);
    U.set('viewProjNJ', nj);
    U.set('prevViewProjNJ', p.vp);
    U.set('invViewProj', matInverse(vp));
    U.set('view', view);
    U.set('camPos', [...cam.pos, this.time]);
    U.set('prevCamPos', [...p.cam, p.time]);
    U.set('camRight', mul(right, ty * asp));
    U.set('camUp', mul(up, ty));
    U.set('camFwd', fwd);
    U.set('sunDir', env.keyDir);
    U.set('sunColor', env.keyColor);
    U.set('skySun', [...env.sunDir, env.night]);
    U.set('moon', [...env.moon, lerp(3, 1.6, env.night)]);
    U.set('jitter', [jx, jy, 0, 0]);
    U.set('renderSize', [this.rw, this.rh, 1 / this.rw, 1 / this.rh]);
    U.set('outSize', [this.outW, this.outH, 1 / this.outW, 1 / this.outH]);
    U.set('wind', [Math.cos(env.windDir), Math.sin(env.windDir), wx.wind, 0]);
    U.set('player', [...heroPos, 0.7]);
    U.set('prevPlayer', [...p.hero, 0]);
    U.set('params', [this.frame, NEAR, this.exposure, dt]);
    U.set('post', [cam.focus, cam.dof, wx.fog, this.sinceCut]);
    U.set('weather', [wx.rain, 1 + (env.mist - 1) * (1 + 0.7 * LOOK.mist) + 1.1 * LOOK.mist, 0, env.wet]); // some lies on the lake all day
    U.set('look', [LOOK.darks, LOOK.colour, LOOK.green, LOOK.blue]);
    U.set('weather2', [wx.overcast, 0, len(env.wind), 0]);
    U.set('rainOff', env.rainOff);
    U.set('leafOff', [...env.leafOff, ...env.prevLeafOff]);
    const s = env.strike;
    U.set('flash', s ? [...norm([s.pos[0] - cam.pos[0], s.pos[1] + 260 - cam.pos[1], s.pos[2] - cam.pos[2]]), s.intensity] : [0, 0, 0, 0]);
    U.set('flashCol', env.flashColor);
    // frustum planes from the unjittered matrix
    const row = (r: number): Vec4 => [nj[r], nj[4 + r], nj[8 + r], nj[12 + r]],
      w = row(3),
      planes: Vec4[] = [];
    for (const [r, sgn] of [
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
    ]) {
      const a = row(r),
        b: Vec4 = [w[0] + sgn * a[0], w[1] + sgn * a[1], w[2] + sgn * a[2], w[3] + sgn * a[3]],
        l = Math.hypot(b[0], b[1], b[2]);
      planes.push([b[0] / l, b[1] / l, b[2] / l, b[3] / l]);
    }
    planes.push([...fwd, -dot(fwd, cam.pos) - NEAR]);
    // the lamps that matter most to this view, flickering, brighter at night (those in rooms, with a radius under 9 m, are dim by day), fading in and out instead of popping
    const L = world.lights,
      reach = lerp(1.5, 2.8, env.night),
      frustum = { planes } as FrameView;
    const lit = this.lamps.update(L, dt, k => {
      const r = L[k + 3] * reach;
      if (!sees(frustum, L[k], L[k + 1], L[k + 2], r)) return 0;
      const d2 = (L[k] - cam.pos[0]) ** 2 + (L[k + 1] - cam.pos[1]) ** 2 + (L[k + 2] - cam.pos[2]) ** 2;
      return ((L[k + 4] + L[k + 5] + L[k + 6]) * r * r) / (d2 + r * r);
    });
    lit.forEach(([k, fade], n) => {
      const f = (0.9 + 0.1 * vnoise(this.time * 5, L[k], L[k + 2])) * lerp(L[k + 3] < 9 ? 0.95 : 1.6, 2.1, env.night) * fade;
      U.set('lightPos', [L[k], L[k + 1], L[k + 2], L[k + 3] * reach], n);
      U.set('lightCol', [L[k + 4] * f, L[k + 5] * f, L[k + 6] * f, +(k < world.lanternLights)], n);
    });
    // the nearest rooms: indoors there is no rain and little sky
    const R = world.rooms,
      rooms = nearest(R, 8, MAX_ROOMS, k => (R[k] - cam.pos[0]) ** 2 + (R[k + 2] - cam.pos[2]) ** 2);
    rooms.forEach((k, n) => {
      U.set('roomA', R.subarray(k, k + 4), n);
      U.set('roomB', R.subarray(k + 4, k + 8), n);
    });
    U.setU('counts', [lit.length, 0, env.flashIsKey ? 1 : 0, rooms.length]);
    const { lx, ly, lz } = this.shadows.fit(U, this.frame, cam, fwd, ty, asp, env.keyDir);
    U.upload();
    this.prev = { vp: nj, cam: [...cam.pos], hero: [...heroPos], time: this.time };
    return { cam, fwd, right, up, ty, asp, cas: this.shadows.cas, lx, ly, lz, planes };
  }

  #beginTimer() {
    const t = this.gpu.timer,
      g = this.gpu.g;
    if (!t || this.queries.length > 4) {
      this.query = null;
      return;
    }
    this.query = g.createQuery();
    g.beginQuery(t.TIME_ELAPSED_EXT, this.query);
  }
  /** After a frame: done is called once the card has finished all of it, by a later look at `pending` */
  mark(done: () => void) {
    const { g } = this.gpu,
      fence = g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (fence) this.marks.push({ fence, done });
    g.flush(); // or it would only be sent off with the next frame
  }
  /** How many of the marked frames the card has not finished yet */
  get pending() {
    const { g } = this.gpu;
    while (this.marks.length && g.getSyncParameter(this.marks[0].fence, g.SYNC_STATUS) !== g.UNSIGNALED) {
      const { fence, done } = this.marks.shift()!;
      g.deleteSync(fence);
      done();
    }
    return this.marks.length;
  }
  #endTimer() {
    const t = this.gpu.timer,
      g = this.gpu.g;
    if (!t) return;
    if (this.query) {
      g.endQuery(t.TIME_ELAPSED_EXT);
      this.queries.push(this.query);
    }
    while (this.queries.length && g.getQueryParameter(this.queries[0], g.QUERY_RESULT_AVAILABLE)) {
      const q = this.queries.shift()!;
      if (!g.getParameter(t.GPU_DISJOINT_EXT)) this.gpuMs = g.getQueryParameter(q, g.QUERY_RESULT) / 1e6;
      g.deleteQuery(q);
    }
  }
}
