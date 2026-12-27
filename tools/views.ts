// Test helper: renders views of test.html one after the other and tiles them into one sheet. Two at once lose the graphics context.
// Use: node tools/views.ts out.jpg <columns> <width of each> "frames=20&still&goto=6" "..."     (`npm run build` first)
// It starts tools/serve.py for itself on a port of its own, and stops it again
import { execFile, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile),
  root = resolve(import.meta.dirname, '..'),
  [out, cols, width, ...views] = process.argv.slice(2);
if (!out || !views.length) {
  console.log('usage: node tools/views.ts out.jpg <columns> <width of each> "<parameters of test.html>" ...');
  process.exit(64);
}
const port = 8766,
  server = spawn('python3', [join(root, 'tools/serve.py'), String(port)], { stdio: ['ignore', 'pipe', 'ignore'] }),
  dir = mkdtempSync(join(tmpdir(), 'views-'));
try {
  await new Promise((up, down) => {
    server.stdout.once('data', up);
    server.once('exit', () => down(new Error(`nothing serves port ${port}`)));
  });
  const files: string[] = [];
  for (const v of views) {
    const file = join(dir, `${files.length}.png`),
      { stdout } = await run('node', [join(root, 'tools/render.ts'), `http://127.0.0.1:${port}/test.html?${v}`, file, '90']);
    for (const l of stdout.split('\n')) if (/error|fail|DONE|frame incl/i.test(l)) console.log(l.slice(0, 200));
    files.push(file);
  }
  await run('node', [join(root, 'tools/sheet.ts'), resolve(out), cols, width, ...files]);
} finally {
  server.kill();
  rmSync(dir, { recursive: true });
}
