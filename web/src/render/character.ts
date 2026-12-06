// The wanderer on the GPU: skinned body, a cheaper body for shadows, and the cape, whose vertices change every frame
import { simplify } from '../world/simplify.js';
import { Block, MESH, SKIN, type GPU, type Textures, type Uniforms } from './gl.js';
import type { MeshData } from '../world/mesh.js';
import type { Hero } from '../game/hero.js';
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
    G.use('hero', mat); g.bindVertexArray(this.body.vao); g.drawElements(g.TRIANGLES, this.body.count, g.UNSIGNED_INT, 0);
    G.use('cape', mat); this.#cape();
  }
  drawShadow(vp: Uniforms) {
    const G = this.gpu, g = G.g;
    G.use('shHero', {}, vp); g.bindVertexArray(this.shadow.vao); g.drawElements(g.TRIANGLES, this.shadow.count, g.UNSIGNED_INT, 0);
    G.use('shCape', {}, vp); this.#cape();
  }
}
