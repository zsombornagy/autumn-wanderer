// Counts what the first pictures of a page draw on a phone, by shader: calls, instances and triangles. A phone's graphics chip keeps all the
// triangles of a pass in memory before it draws them
//   node tools/triangles.ts <url> [pictures to skip]
import { devices, webkit } from 'playwright';

const [url, skip = '2'] = process.argv.slice(2);
const browser = await webkit.launch(),
  page = await (await browser.newContext({ ...devices['iPhone 15'] })).newPage();
await page.addInitScript(() => {
  const P = WebGL2RenderingContext.prototype as any,
    names = new Map<object, string>(),
    source = new Map<object, string>();
  const w = globalThis as any;
  w.pictures = [];
  let now: Record<string, { calls: number; n: number; tris: number }> = {},
    program: object | null = null;
  const wrap = (name: string, f: (a: any[]) => void) => {
    const o = P[name];
    P[name] = function (...a: any[]) {
      f(a);
      return o.apply(this, a);
    };
  };
  wrap('shaderSource', a => source.set(a[0], a[1]));
  // a program is known by the functions its shaders call last
  wrap('attachShader', a => {
    const main = source.get(a[1])!.slice(source.get(a[1])!.lastIndexOf('void main'));
    const f = [...main.matchAll(/\b([a-z]\w*_(?:vs|fs)|[a-z]\w+)\s*\(/gi)]
      .map(m => m[1])
      .filter(x => !/^(main|if|for|vec\d|send\w*|receive\w*|place|float)$/.test(x));
    names.set(a[0], `${names.get(a[0]) ?? ''} ${f.at(-1) ?? '-'}`);
  });
  wrap('useProgram', a => (program = a[0]));
  const count = (mode: number, n: number, k: number) => {
    const e = (now[names.get(program!) ?? '?'] ??= { calls: 0, n: 0, tris: 0 });
    e.calls++;
    e.n += k;
    e.tris += (mode === 4 ? n / 3 : mode === 5 ? n - 2 : 0) * k;
  };
  wrap('drawArrays', a => count(a[0], a[2], 1));
  wrap('drawElements', a => count(a[0], a[1], 1));
  wrap('drawArraysInstanced', a => count(a[0], a[2], a[3]));
  wrap('drawElementsInstanced', a => count(a[0], a[1], a[4]));
  const raf = w.requestAnimationFrame.bind(w);
  w.requestAnimationFrame = (f: FrameRequestCallback) =>
    raf(t => {
      now = {};
      f(t);
      if (Object.keys(now).length > 8) w.pictures.push(now);
    });
});
await page.goto(url);
await page.waitForFunction(k => (globalThis as any).pictures.length > k, +skip, { timeout: 45000 });
const all = (await page.evaluate(() => (globalThis as any).pictures)) as Record<string, { calls: number; n: number; tris: number }>[];
all
  .slice(0, +skip + 1)
  .forEach((p, i) =>
    console.log(`picture ${i + 1}: ${(Object.values(p).reduce((a, e) => a + e.tris, 0) / 1e6).toFixed(2)} million triangles`),
  );
for (const [k, e] of Object.entries(all[+skip])
  .sort((a, b) => b[1].tris - a[1].tris)
  .slice(0, 14))
  console.log(
    `${(e.tris / 1000).toFixed(0).padStart(6)} thousand  ${String(e.calls).padStart(4)} calls ${String(e.n).padStart(7)} instances  ${k}`,
  );
await browser.close();
