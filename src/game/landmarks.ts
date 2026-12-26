// The places worth going straight to, for looking at one thing without walking there: the keys 1 to 9 and the list on G (places.ts).
// Built from where the world put things, so they follow a building that moves
import { PAGODA_STOREYS, PAGODA_YAW } from '../world/buildings.js';
import { toWorld } from '../world/parts.js';
import { TORII } from '../world/placement.js';
import type { Kind } from '../world/village.js';
import type { World } from '../world/world.js';

export interface Landmark {
  name: string;
  x: number;
  z: number;
  /** about where the feet are, to choose between floors above each other; without it, the highest */
  y?: number;
  /** the way the wanderer faces */
  heading: number;
}
/** Where the wanderer starts */
export const START: Landmark = { name: 'The meadow, where it starts', x: 0.6, z: 146, heading: Math.PI };
/** How many of them have a number key */
export const KEYED = 9;

/** All of them: first the nine with a key, then the pagoda's other storeys and the rest of the buildings, in the order the path passes
 *  them, those out in the hills last */
export function landmarks(world: World): Landmark[] {
  const [x, y, z] = world.pagoda,
    { floorOf, innerOf } = PAGODA_STOREYS,
    /** `front` metres before the pagoda's centre, `aside` to the right of it seen from outside; turned: 0 looks out of its door, PI in through it */
    pagoda = (name: string, front: number, up: number, turned: number, aside = 0): Landmark => {
      const p = toWorld({ x, y, z, yaw: PAGODA_YAW }, [aside, up, front]);
      return { name, x: p[0], y: p[1] + 0.1, z: p[2], heading: PAGODA_YAW + turned };
    },
    storey = (f: number, what: string) => pagoda(`Pagoda, storey ${f + 1}: ${what}`, innerOf(f) - 0.5, floorOf(f), 0, -0.6), // beside the pillar, or the camera would be in it
    seen = new Map<string, number>(),
    built = world.sites
      .map(s => ({ s, way: world.path.closest(s.x, s.z) }))
      .sort((a, b) => +(a.way.d > 25) - +(b.way.d > 25) || a.way.s - b.way.s)
      .map(({ s }) => {
        // before its front, looking at it; a little aside of a small one, not to hide it
        const { kind, name, radius } = world.plans[s.plan],
          p = toWorld(s, radius < 2 ? [-1, 0, radius + 1.6] : [0, 0, radius + 2]),
          n = (seen.get(name) ?? 0) + 1;
        seen.set(name, n);
        return { kind, at: { name: n > 1 ? `${name} ${n}` : name, x: p[0], z: p[2], heading: s.yaw + Math.PI } };
      }),
    /** the water's edge before the gate in the lake */
    shore = () => {
      let z = TORII[2] + 10;
      while (z < START.z && world.heightAt(TORII[0], z) < 0.2) z += 0.5;
      return z;
    },
    first = (kind: Kind) => built.find(b => b.kind === kind)?.at,
    keyed = [
      START,
      { name: 'The gate in the lake', x: TORII[0], z: shore(), heading: Math.PI },
      { name: 'The pier', x: world.pier[0], z: world.pier[2] - 1, heading: Math.PI },
      first('house'),
      first('hall'),
      first('ruin'),
      pagoda('The pagoda', 14.5, 0, Math.PI),
      pagoda('Pagoda, the hall', 3.2, floorOf(0), Math.PI),
      storey(4, 'the bell'),
    ].filter(l => l !== undefined);
  return [
    ...keyed,
    storey(1, 'the sutras'),
    storey(2, 'the meditation room'),
    storey(3, 'the shrine'),
    ...built.map(b => b.at).filter(l => !keyed.includes(l)),
  ];
}
