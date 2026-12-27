// The characters on the GPU: the wanderer (skinned body, a cheaper body for shadows, and the cloak, whose vertices change every frame) and
// the people of the valley (the same body with or without the hat, simpler further away, each with its own bones and clothes)
import { simplify } from '../world/simplify.js';
import { Block, MESH, SKIN, type GPU, type Textures, type Uniforms } from './gl.js';
import type { MeshData } from '../world/mesh.js';
import type { Character } from '../game/character.js';
import { WANDERER, seenFrom, type Outfit, type People } from '../game/people.js';
import type { Vec3 } from '../math.js';
import type { Quality } from '../quality.js';

interface Part {
  vao: WebGLVertexArrayObject;
  count: number;
}
/** The people: simplified body meshes, used up to this distance from the camera, and beyond it; drawn up to MAX_DIST, shadows up to SHADOW_DIST */
const NEAR_CELL = 0.011,
  FAR_CELL = 0.024,
  FAR = 18,
  MAX_DIST = 80,
  SHADOW_DIST = 45;

/** Garment colours and the face, as hero_fs and skin_vs read them */
const look = (o: Outfit, seen = 1): Uniforms => ({
  seen: ['1f', [seen]],
  jacket: ['4f', [...o.jacket, 0]],
  pattern: ['4f', [...o.pattern, 0]],
  hakama: ['4f', [...o.hakama, 0]],
  sash: ['4f', [...o.sash, 0]],
  sash2: ['4f', [...o.sash2, 0]],
  scarf: ['4f', [...o.scarf, 0]],
  skin: ['4f', [...o.face.skin, o.face.age]],
  hair: ['4f', [...o.face.hair, o.face.style]],
  face: ['4f', [o.face.beard, o.face.brows, o.face.eyes, o.face.fem]],
  shape: ['4f', o.face.shape],
});

export class Characters {
  private hero!: { skin: Block; body: Part; shadow: Part; capeVAO: WebGLVertexArrayObject; capeB: WebGLBuffer; prevB: WebGLBuffer };
  private crowd!: { near: Part[]; far: Part[]; skins: Block[] };
  /** people drawn this frame */
  private seen: number[] = [];
  private people!: People;
  private wanderer!: Character;

  constructor(
    private readonly gpu: GPU,
    private readonly q: Quality,
  ) {
    const r = (n: string, vs: string, fs?: string) => gpu.program(n, { vs, fs });
    r('hero', 'skin_vs', 'hero_fs');
    r('cape', 'cape_vs', 'cloth_fs');
    r('shHero', 'sh_skin_vs');
    r('shCape', 'sh_cape_vs');
    r('npc', 'skin_vs', 'hero_fs');
    r('shNpc', 'sh_skin_vs');
  }
  /** wanderer: the player's character; mesh: the skinned body (buildBody); people: who walks the valley */
  init(wanderer: Character, mesh: MeshData, people: People) {
    this.wanderer = wanderer;
    const G = this.gpu,
      g = G.g,
      cape = this.wanderer.cape!,
      vb = G.buffer('ARRAY_BUFFER', mesh.vertices),
      hat = mesh.hat ?? mesh.indices.length,
      kit = mesh.kit ?? mesh.indices.length;
    const part = (ix: Uint32Array): Part => {
      const vao = g.createVertexArray();
      g.bindVertexArray(vao);
      G.attributes(vb, 48, SKIN);
      G.buffer('ELEMENT_ARRAY_BUFFER', ix);
      return { vao, count: ix.length };
    };
    const simpler = (ix: Uint32Array, cell: number, strict = true) => part(simplify(mesh.vertices, 12, ix, cell, strict));
    const body = this.q.heroCell ? simpler(mesh.indices, this.q.heroCell) : part(mesh.indices),
      shadow = simpler(mesh.indices, this.q.heroShadowCell, false);
    const capeVAO = g.createVertexArray();
    g.bindVertexArray(capeVAO);
    const capeB = G.buffer('ARRAY_BUFFER', cape.vertices.byteLength, 'DYNAMIC_DRAW'),
      prevB = G.buffer('ARRAY_BUFFER', cape.previous.byteLength, 'DYNAMIC_DRAW');
    G.attributes(capeB, 40, MESH);
    G.attributes(prevB, 16, [[4, 4]]);
    G.buffer('ELEMENT_ARRAY_BUFFER', cape.indices);
    this.hero = { skin: new Block(G, 'Skin', 1), body, shadow, capeVAO, capeB, prevB };
    this.people = people;
    const bare = mesh.indices.subarray(0, hat),
      hatted = mesh.indices.subarray(0, kit);
    this.crowd = {
      near: [simpler(bare, NEAR_CELL), simpler(hatted, NEAR_CELL)],
      far: [simpler(bare, FAR_CELL), simpler(hatted, FAR_CELL)],
      skins: people.walkers.map(() => new Block(G, 'Skin', 1)),
    };
    g.bindVertexArray(null);
  }
  /** Bones and cape of this frame, and the bones of the people near the camera and in view */
  upload(cam: Vec3, fwd: Vec3) {
    const g = this.gpu.g,
      h = this.hero,
      { skin, cape } = this.wanderer;
    h.skin.f.set(skin);
    h.skin.upload();
    if (cape) {
      g.bindBuffer(g.ARRAY_BUFFER, h.capeB);
      g.bufferSubData(g.ARRAY_BUFFER, 0, cape.vertices);
      g.bindBuffer(g.ARRAY_BUFFER, h.prevB);
      g.bufferSubData(g.ARRAY_BUFFER, 0, cape.previous);
    }
    this.seen = [];
    this.people.walkers.forEach((w, k) => {
      if (!w.near) return;
      const p = w.body.pos,
        d = [p[0] - cam[0], p[1] + 0.9 - cam[1], p[2] - cam[2]],
        l = Math.hypot(d[0], d[1], d[2]);
      if (l > MAX_DIST || (l > 3 && (d[0] * fwd[0] + d[1] * fwd[1] + d[2] * fwd[2]) / l < 0.35)) return;
      this.crowd.skins[k].f.set(w.body.skin);
      this.crowd.skins[k].upload();
      this.seen.push(k);
    });
  }
  draw(mat: Textures, cam: Vec3) {
    const G = this.gpu,
      g = G.g,
      h = this.hero;
    h.skin.bind();
    G.use('hero', mat, look(WANDERER, seenFrom(cam, this.wanderer.pos))); // gone rather than seen from inside, in a tight corner
    this.#part(h.body);
    G.use('cape', mat);
    this.#cape();
    for (const k of this.seen) {
      const w = this.people.walkers[k],
        p = w.body.pos;
      G.use('npc', mat, look(w.outfit, seenFrom(cam, p)));
      this.#person(k, Math.hypot(p[0] - cam[0], p[2] - cam[2]) > FAR);
    }
    g.bindVertexArray(null);
  }
  /** The wanderer into the first three cascades, the people only into the nearer two */
  drawShadow(c: number, vp: Uniforms, cam: Vec3) {
    const G = this.gpu,
      h = this.hero;
    if (c < 3) {
      h.skin.bind();
      G.use('shHero', {}, vp);
      this.#part(h.shadow);
      G.use('shCape', {}, vp);
      this.#cape();
    }
    if (c < 2) {
      for (const k of this.seen) {
        const p = this.people.walkers[k].body.pos;
        if (Math.hypot(p[0] - cam[0], p[2] - cam[2]) < SHADOW_DIST) {
          const f = this.people.walkers[k].outfit.face;
          G.use('shNpc', {}, { ...vp, hair: ['4f', [...f.hair, f.style]] });
          this.#person(k, true);
        }
      }
    }
  }
  #part(p: Part) {
    const g = this.gpu.g;
    g.bindVertexArray(p.vao);
    g.drawElements(g.TRIANGLES, p.count, g.UNSIGNED_INT, 0);
  }
  #cape() {
    const g = this.gpu.g,
      { open, spread, indices } = this.wanderer.cape!,
      from = open > 0 ? 0 : spread, // rolled up, only the roll
      to = open < 1 ? indices.length : spread;
    g.bindVertexArray(this.hero.capeVAO);
    g.drawElements(g.TRIANGLES, to - from, g.UNSIGNED_INT, from * 4);
  }
  #person(k: number, far: boolean) {
    const w = this.people.walkers[k];
    this.crowd.skins[k].bind();
    this.#part((far ? this.crowd.far : this.crowd.near)[w.outfit.hat ? 1 : 0]);
  }
}
