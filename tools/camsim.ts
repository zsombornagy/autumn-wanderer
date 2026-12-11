// Walks the wanderer through the pagoda with the camera following, without drawing anything, and reports how smoothly the camera moves:
// the largest jump it makes in a frame beyond the wanderer's own move, and how often it jumps. Run: see the README (tools)
import { Character } from '../src/game/character.js';
import { CameraRig } from '../src/game/camera.js';
import { Environment } from '../src/game/environment.js';
import { steer } from '../src/game/input.js';
import { Collision } from '../src/world/collision.js';
import { solidOf } from '../src/world/parts.js';
import { PAGODA_STOREYS as P, makePagoda } from '../src/world/buildings.js';
import { World } from '../src/world/world.js';
import { Path } from '../src/world/path.js';
import { RES, layPath } from '../src/world/terrain.js';
import { chooseSites } from '../src/world/village.js';
import { PAGODA } from '../src/world/world.js';

let c = new Collision(() => 0),
  at = { x: 0, y: 0, z: 0, yaw: 0 },
  p = makePagoda();
for (const b of p.floors) c.addFloor(solidOf(at, b));
for (const b of p.solids) c.addWall(solidOf(at, b));
const env = new Environment(),
  dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

let valley: World | null = null;
/** storey, x, z, heading (degrees), walking speed, camera turn (degrees a second), frames */
function run(name: string, f: number, x: number, z: number, hd: number, speed: number, turn: number, frames: number) {
  const hero = new Character(c),
    rig = new CameraRig(),
    rad = Math.PI / 180;
  hero.teleport(x, z, hd * rad, valley ? c.ground(x, z) + 0.1 : P.floorOf(f) + 0.1);
  rig.reset(hero.pos);
  rig.yaw = Math.PI - hd * rad;
  let prev: number[] | null = null,
    prevAt: number[] = [],
    worst = 0,
    worstAt = 0,
    why = '',
    last = '',
    jumps = 0,
    near = 99;
  const t0 = performance.now();
  for (let i = 0; i < frames; i++) {
    rig.yaw += (turn * rad) / 60;
    const hw = P.outer(Math.max(0, Math.min(4, Math.floor((hero.pos[1] - 1) / 5.45))));
    hero.indoors = valley
      ? valley.indoors([hero.pos[0], hero.pos[1] + 1.2, hero.pos[2]])
      : Math.abs(hero.pos[0]) < hw - 0.3 && Math.abs(hero.pos[2]) < hw - 0.3;
    hero.cramped = valley
      ? hero.indoors || valley.indoors([hero.pos[0], hero.pos[1] + 1.2, hero.pos[2]], 1.8)
      : Math.abs(hero.pos[0]) < hw + 1.8 && Math.abs(hero.pos[2]) < hw + 1.8;
    hero.update(1 / 60, steer(new Set(), null, rig.yaw, speed), env, rig.yaw);
    const cam = rig.update(1 / 60, hero, c).pos,
      state = `boom ${rig.boom.toFixed(2)} side ${rig.side.toFixed(2)}→${rig.goalSide.toFixed(2)} rise ${rig.rise.toFixed(2)}→${rig.goalRise} at ${hero.pos.map(v => v.toFixed(2))}`;
    if (prev && i > 40) {
      const j = dist(cam, prev) - dist(hero.pos, prevAt);
      if (j > worst) ((worst = j), (worstAt = i), (why = `${last}  ⇒  ${state}`));
      if (j > 0.15) jumps++;
      near = Math.min(near, dist(cam, [hero.pos[0], hero.pos[1] + 1.45, hero.pos[2]]));
    }
    prev = cam;
    last = state;
    prevAt = hero.pos;
  }
  const ms = (performance.now() - t0) / frames;
  console.log(
    `${name.padEnd(22)} worst ${worst.toFixed(2)} m (frame ${worstAt}), jumps over 15 cm: ${jumps}, closest ${near.toFixed(2)} m, ended at y ${hero.pos[1].toFixed(1)}, ${ms.toFixed(2)} ms a frame`,
  );
  if (process.env.WHY) console.log('   ', why);
}
const args = process.argv.slice(2);
if (args[0] === 'valley') {
  // out in the valley (on a plain: the land's shape comes from the GPU): about the woods, rocks and houses along the path
  const h = new Float32Array(RES * RES).fill(5),
    path = new Path(layPath(h, PAGODA));
  valley = await World.build({ h, path, sites: chooseSites(h, path, PAGODA).sites }, async () => {});
  c = valley.collision;
  for (let s = 20; s < path.length; s += 60) {
    const q = path.at(s);
    run(`circles at ${s} m`, 0, q.x + 3, q.z, 0, 3, 60, 600);
    run(`slow circles at ${s} m`, 0, q.x - 4, q.z + 2, 90, 1.6, 35, 600);
  }
} else if (args.length) run('custom', ...(args.map(Number) as [number, number, number, number, number, number, number]));
else {
  run('climb the hall stair', 0, -3.45, 4.1, 180, 1.8, 0, 300);
  for (let g = 1; g < 4; g++) {
    const s = P.stairOf(g);
    run(`climb stair ${g}`, g, (s.x0 + s.x1) / 2, s.zS + 0.6, 180, 1.8, 0, 300);
  }
  for (let f = 0; f < 5; f++) run(`circles on storey ${f}`, f, 0.5, 1, 30, 1.6, 50, 600);
  for (let f = 0; f < 5; f++) run(`circles, faster ${f}`, f, -1, -0.5, 200, 3, 80, 600);
}
