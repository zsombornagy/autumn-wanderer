// The wanderer on the GPU: skinned body, a cheaper body for shadows, and the cape, whose vertices change every frame
import { simplify } from '../world/simplify.js';
import { Block, MESH, SKIN, type GPU, type Textures, type Uniforms } from './gl.js';
import type { MeshData } from '../world/mesh.js';
import type { Hero } from '../game/hero.js';
import { WANDERER, type Outfit, type People } from '../game/people.js';
import type { Vec3 } from '../math.js';
import type { Quality } from '../quality.js';

interface Part { vao: WebGLVertexArrayObject; count: number }

export class Character {
  private skin!: Block;
  private body!: Part; private shadow!: Part;
  private capeVAO!: WebGLVertexArrayObject; private capeB!: WebGLBuffer; private prevB!: WebGLBuffer;

  constructor(private readonly gpu: GPU, private readonly q: Quality, readonly hero: Hero) {
    const r = (n: string, vs: string, fs?: string) => gpu.program(n, { vs, fs });
    r('hero', 'skin_vs', 'hero_fs'); r('cape', 'cape_vs', 'cloth_fs'); r('shHero', 'sh_skin_vs'); r('shCape', 'sh_cape_vs');
  }
  /** mesh: the skinned body (buildBody) */
  init(mesh: MeshData) {
    const G = this.gpu, g = G.g, { cape } = this.hero, vb = G.buffer('ARRAY_BUFFER', mesh.vertices);
    const part = (ix: Uint32Array): Part => { const vao = g.createVertexArray(); g.bindVertexArray(vao); G.attributes(vb, 48, SKIN); G.buffer('ELEMENT_ARRAY_BUFFER', ix); return { vao, count: ix.length }; };
    const simpler = (cell: number, strict: boolean) => part(simplify(mesh.vertices, 12, mesh.indices, cell, strict));
    this.skin = new Block(G, 'Skin', 1);
    this.body = this.q.heroCell ? simpler(this.q.heroCell, true) : part(mesh.indices); this.shadow = simpler(this.q.heroShadowCell, false);
    this.capeVAO = g.createVertexArray(); g.bindVertexArray(this.capeVAO);
    this.capeB = G.buffer('ARRAY_BUFFER', cape.vertices.byteLength, 'DYNAMIC_DRAW'); this.prevB = G.buffer('ARRAY_BUFFER', cape.previous.byteLength, 'DYNAMIC_DRAW');
    G.attributes(this.capeB, 40, MESH); G.attributes(this.prevB, 16, [[4, 4]]); G.buffer('ELEMENT_ARRAY_BUFFER', cape.indices); g.bindVertexArray(null);
  }
  /** Bone matrices and cape vertices of this frame */
  upload() {
    const g = this.gpu.g, { skin, cape } = this.hero;
    this.skin.f.set(skin); this.skin.upload();
    g.bindBuffer(g.ARRAY_BUFFER, this.capeB); g.bufferSubData(g.ARRAY_BUFFER, 0, cape.vertices); g.bindBuffer(g.ARRAY_BUFFER, this.prevB); g.bufferSubData(g.ARRAY_BUFFER, 0, cape.previous);
  }
  #cape() { const g = this.gpu.g; g.bindVertexArray(this.capeVAO); g.drawElements(g.TRIANGLES, this.hero.cape.indices.length, g.UNSIGNED_INT, 0); }
  draw(mat: Textures) {
    const G = this.gpu, g = G.g;
    this.skin.bind(); G.use('hero', mat, look(WANDERER)); g.bindVertexArray(this.body.vao); g.drawElements(g.TRIANGLES, this.body.count, g.UNSIGNED_INT, 0);
    G.use('cape', mat); this.#cape();
  }
  drawShadow(vp: Uniforms) {
    const G = this.gpu, g = G.g;
    this.skin.bind(); G.use('shHero', {}, vp); g.bindVertexArray(this.shadow.vao); g.drawElements(g.TRIANGLES, this.shadow.count, g.UNSIGNED_INT, 0);
    G.use('shCape', {}, vp); this.#cape();
  }
}

const look = (o: Outfit): Uniforms => ({ jacket: ['4f', [...o.jacket, 0]], pattern: ['4f', [...o.pattern, 0]], hakama: ['4f', [...o.hakama, 0]], sash: ['4f', [...o.sash, 0]], sash2: ['4f', [...o.sash2, 0]], scarf: ['4f', [...o.scarf, 0]] });

/** The people of the valley: the wanderer's body without the swords, with or without the hat, a simpler one further away. Each has its own bones */
export class Crowd {
  private parts!: { near: Part[], far: Part[] }; private blocks: Block[] = [];
  /** drawn this frame */
  private seen: number[] = []; people!: People;
  constructor(private readonly gpu: GPU) {
    gpu.program('npc', { vs: 'skin_vs', fs: 'hero_fs' }); gpu.program('shNpc', { vs: 'sh_skin_vs' });
  }
  /** Once the valley exists: the people walk its path */
  init(mesh: MeshData, people: People) {
    this.people = people; const G = this.gpu, g = G.g, vb = G.buffer('ARRAY_BUFFER', mesh.vertices), hat = mesh.hat ?? mesh.indices.length, swords = mesh.swords ?? mesh.indices.length;
    const part = (ix: Uint32Array, cell: number): Part => { const s = simplify(mesh.vertices, 12, ix, cell, true), vao = g.createVertexArray(); g.bindVertexArray(vao); G.attributes(vb, 48, SKIN); G.buffer('ELEMENT_ARRAY_BUFFER', s); return { vao, count: s.length }; };
    const bare = mesh.indices.subarray(0, hat), hatted = mesh.indices.subarray(0, swords);
    this.parts = { near: [part(bare, 0.011), part(hatted, 0.011)], far: [part(bare, 0.024), part(hatted, 0.024)] }; g.bindVertexArray(null);
    this.blocks = this.people.walkers.map(() => new Block(G, 'Skin', 1));
  }
  /** Bones of the people near the camera, and which of them are in view */
  upload(cam: Vec3, fwd: Vec3) {
    this.seen = [];
    this.people.walkers.forEach((w, k) => {
      if (!w.near) return; const p = w.body.pos, d = [p[0] - cam[0], p[1] + 0.9 - cam[1], p[2] - cam[2]], l = Math.hypot(d[0], d[1], d[2]);
      if (l > 80 || (l > 3 && (d[0] * fwd[0] + d[1] * fwd[1] + d[2] * fwd[2]) / l < 0.35)) return;
      this.blocks[k].f.set(w.body.skin); this.blocks[k].upload(); this.seen.push(k);
    });
  }
  #draw(k: number, far: boolean) { const g = this.gpu.g, w = this.people.walkers[k], P = (far ? this.parts.far : this.parts.near)[w.outfit.hat ? 1 : 0]; this.blocks[k].bind(); g.bindVertexArray(P.vao); g.drawElements(g.TRIANGLES, P.count, g.UNSIGNED_INT, 0); }
  draw(mat: Textures, cam: Vec3) {
    for (const k of this.seen) { const w = this.people.walkers[k], p = w.body.pos; this.gpu.use('npc', mat, look(w.outfit)); this.#draw(k, Math.hypot(p[0] - cam[0], p[2] - cam[2]) > 18); }
  }
  /** only into the nearer cascades */
  drawShadow(vp: Uniforms, cam: Vec3) {
    this.gpu.use('shNpc', {}, vp);
    for (const k of this.seen) { const p = this.people.walkers[k].body.pos; if (Math.hypot(p[0] - cam[0], p[2] - cam[2]) < 45) this.#draw(k, true); }
  }
}
