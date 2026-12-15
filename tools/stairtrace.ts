// Walks the wanderer up one flight of the pagoda's stairs, without drawing, and prints each frame's height, the camera's height and
// the rig's state (or HIP=1: the hip height above the feet), to see where a climb bobs. Flight number as the argument (default 1):
//   npx esbuild tools/stairtrace.ts --bundle --platform=node --format=esm --outfile=/tmp/stairtrace.mjs && node /tmp/stairtrace.mjs 2
import { Character } from '../src/game/character.js';
import { CameraRig } from '../src/game/camera.js';
import { Environment } from '../src/game/environment.js';
import { steer } from '../src/game/input.js';
import { Collision } from '../src/world/collision.js';
import { solidOf } from '../src/world/parts.js';
import { PAGODA_STOREYS as P, makePagoda } from '../src/world/buildings.js';
import { transform } from '../src/math.js';
const c = new Collision(() => 0),
  at = { x: 0, y: 0, z: 0, yaw: 0 },
  p = makePagoda();
for (const b of p.floors) c.addFloor(solidOf(at, b));
for (const b of p.solids) c.addWall(solidOf(at, b));
const env = new Environment(),
  g = +(process.argv[2] ?? 1),
  s = P.stairOf(g);
const hero = new Character(c),
  rig = new CameraRig();
hero.teleport((s.x0 + s.x1) / 2, s.zS + 0.8, Math.PI, P.floorOf(g) + 0.1);
rig.reset(hero.pos);
rig.yaw = 0;
for (let i = 0; i < 260; i++) {
  hero.indoors = hero.cramped = true;
  hero.update(1 / 60, steer(new Set(), null, rig.yaw, 1.8), env, rig.yaw);
  const cam = rig.update(1 / 60, hero, c);
  const hip = transform(hero.skin, 0, [0, 0.95, 0])[1] - hero.pos[1];
  if (process.env.HIP) {
    if (i > 30) console.log(i, 'hip', hip.toFixed(3), 'sink', hero.sink.toFixed(3), 'y', hero.pos[1].toFixed(3));
    continue;
  }
  if (i % 3 === 0)
    console.log(
      i,
      'hero y',
      hero.pos[1].toFixed(3),
      'z',
      hero.pos[2].toFixed(2),
      'fly',
      +hero.flying,
      'vy',
      hero.vy.toFixed(2),
      'cam y',
      cam.pos[1].toFixed(3),
      'boom',
      rig.boom.toFixed(2),
      'rise',
      rig.rise.toFixed(2),
      '→',
      rig.goalRise,
      'side',
      rig.side.toFixed(2),
      'lift',
      rig.lift.toFixed(2),
      'fwdY',
      cam.fwd[1].toFixed(2),
    );
}
