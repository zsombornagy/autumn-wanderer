// How far the wanderer's clothes reach round the trunk, along the tilted loop on which the rolled cloak lies (src/game/bundle.ts): over the right shoulder,
// down the back to the left hip, up across the chest. Prints one radius for each step of the angle. Run like tools/capesim.ts
import { buildBody } from '../src/game/body.js';
import { CENTRE, STEPS, UP_LOOP } from '../src/game/bundle.js';
const { vertices: f } = buildBody(),
  u = new Uint32Array(f.buffer),
  b = new Uint8Array(f.buffer),
  out = new Array<number>(STEPS).fill(0),
  /** the jacket; the thin end of the roll lies on the upper edge of the sash */
  PARTS = [1],
  ARM = 10,
  side = [UP_LOOP[1], -UP_LOOP[0]]; // out of the loop's plane, in x and y
for (let v = 0; v < f.length; v += 12) {
  if (!PARTS.includes(u[v + 9] >>> 16)) continue;
  let arm = 0;
  for (let k = 0; k < 4; k++) if (b[v * 4 + 40 + k] >= ARM) arm += b[v * 4 + 44 + k];
  if (arm > 110) continue;
  const q = [0, 1, 2].map(a => f[v + a] - CENTRE[a]);
  if (Math.abs(q[0] * side[0] + q[1] * side[1]) > 0.03) continue;
  const up = q[0] * UP_LOOP[0] + q[1] * UP_LOOP[1],
    k = (Math.atan2(q[2], up) / (2 * Math.PI)) * STEPS,
    r = Math.hypot(up, q[2]);
  for (const e of [Math.floor(k), Math.ceil(k)]) out[(e + STEPS) % STEPS] = Math.max(out[(e + STEPS) % STEPS], r);
}
console.log(out.map(r => +r.toFixed(3)).join(', '));
