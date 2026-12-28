// The buildings are made away from the main thread, several at once, from the moment the page opens: each is made from its seed alone and does
// not need to know the land. Without workers (in tests, or if a browser refuses them) they are made here, one after the other
import { MAT, type MeshData } from './mesh.js';
import type { Parts } from './parts.js';
import { compact, simplify } from './simplify.js';
import { makePagoda } from './buildings.js';
import { PLAN_COUNT, plan, type Plan } from './village.js';

/** Something that can be drawn: a Mesh, or one already finished by a worker */
export interface Shape {
  build(): MeshData;
}
type Made<P> = Omit<P, 'mesh'> & { mesh: Shape };
export type MadePlan = Made<Plan>;
export interface Buildings {
  pagoda: Made<Parts>;
  /** in the order sites refer to them (village.ts) */
  plans: MadePlan[];
}
/** How coarse the versions for the distance and for shadows are (quality.ts) */
export interface Cells {
  /** of the model itself, m; 0: as made, with a simpler version for the distance */
  full: number;
  low: number;
  shadow: number;
  coarsest: number;
  coarsestShadow: number;
}

/** Piece 0 is the pagoda, the others the plans */
const PIECES = 1 + PLAN_COUNT;
const piece = (k: number): Parts | Plan => {
  if (k) return plan(k - 1);
  const p = makePagoda();
  p.mesh.grime();
  return p;
};
const together = (all: Made<Parts>[]): Buildings => ({ pagoda: all[0], plans: all.slice(1) as MadePlan[] });
export const buildHere = () => together(Array.from({ length: PIECES }, (_, k) => piece(k)));

/** With its simpler versions. A house brings its whole yard, so its radius is large: cells any coarser than `coarsest` would swallow poles and
 *  tools, shadows and all */
export function withSimpler(m: MeshData, c: Cells): MeshData {
  if (m.shadow) return m; // a worker has done it
  // not the cloth: its front and back are closer than that, and would come to lie in each other
  if (c.full)
    m = { ...m, ...compact(m.vertices, 10, simplify(m.vertices, 10, m.indices, Math.min(m.radius / 120, c.full), true, MAT.CLOTH)) };
  const at = (cell: number, most: number, strict: boolean) => simplify(m.vertices, 10, m.indices, Math.min(m.radius / cell, most), strict);
  return { ...m, low: c.full ? undefined : at(c.low, c.coarsest, true), shadow: at(c.shadow, c.coarsestShadow, false) };
}

/** What goes to a worker and what comes back */
interface Order {
  k: number;
  cells: Cells;
}
interface Delivery {
  k: number;
  rest: Omit<Parts, 'mesh'>;
  data: MeshData;
}
/** The worker's side (builders-worker.ts) */
export function deliver({ k, cells }: Order): [Delivery, ArrayBufferLike[]] {
  const { mesh, ...rest } = piece(k),
    made = mesh.build();
  mesh.clear(); // twice as large as what it became
  const data = withSimpler(made, cells);
  return [{ k, rest, data }, [data.vertices, data.indices, data.low, data.shadow].flatMap(a => (a ? [a.buffer] : []))];
}
/** hands: how many workers at most */
export function buildInBackground(cells: Cells, hands: number): Promise<Buildings> {
  const all: Made<Parts>[] = [],
    // the pagoda and the large houses first
    waiting = Array.from({ length: PIECES }, (_, k) => k);
  return new Promise(done => {
    let left = PIECES;
    const put = (k: number, p: Made<Parts>) => {
        if (all[k]) return;
        all[k] = p;
        if (!--left) done(together(all));
      },
      hire = () => {
        const w = new Worker(new URL('./builders-worker.js', import.meta.url), { type: 'module' });
        let on = -1;
        const next = () => {
          on = waiting.shift() ?? -1;
          if (on < 0) w.terminate();
          else w.postMessage({ k: on, cells } satisfies Order);
        };
        w.onmessage = e => {
          const { k, rest, data } = e.data as Delivery;
          put(k, { ...rest, mesh: { build: () => data } });
          next();
        };
        w.onerror = e => {
          e.preventDefault();
          w.terminate();
          // what it was at, and if it was the last one all the rest, is made here
          put(on, piece(on));
          for (let k; (k = waiting.shift()) !== undefined;) put(k, piece(k));
        };
        next();
      };
    try {
      for (let i = 0; i < hands; i++) hire();
    } catch {
      for (let k = 0; k < PIECES; k++) if (!all[k]) put(k, piece(k));
    }
  });
}
