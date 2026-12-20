// Every villager's face in one picture, to judge the faces together: docs/img/faces.jpg, a row of fronts and a row of three-quarter
// views per five villagers, hats off, standing still, in the morning light.
// Use: node tools/faces.ts [out.jpg]   (needs tools/serve.py running; each face alone: test.html?face=1.6,ANGLE,11&still&bare&who=N)
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile),
  out = process.argv[2] ?? 'docs/img/faces.jpg',
  dir = mkdtempSync(join(tmpdir(), 'faces-')),
  N = 15, // villagers (people.ts, the stretches)
  ANGLES = [0, 35];

const jobs = ANGLES.flatMap(a =>
  Array.from({ length: N }, (_, i) => ({ a, i, file: join(dir, `${a}-${String(i).padStart(2, '0')}.png`) })),
);
let next = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let j; (j = jobs[next++]);) {
      const q = `http://127.0.0.1:8765/test.html?frames=40&time=10.5&face=1.6,${j.a},11&still&bare&who=${j.i}`;
      await run('node', ['tools/render.ts', q, j.file, '300', '960', '720']);
    }
  }),
);
// five to a row: fronts, then the same five from the side
const order = Array.from({ length: Math.ceil(N / 5) }, (_, r) =>
  ANGLES.flatMap(a => jobs.filter(j => j.a === a && Math.floor(j.i / 5) === r).map(j => j.file)),
).flat();
await run('node', ['tools/sheet.ts', out, '5', '480', ...order]);
rmSync(dir, { recursive: true });
console.log(out);
