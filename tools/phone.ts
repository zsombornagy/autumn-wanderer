// Opens a page the way an iPhone does (touch, upright, 3 pixels to a point) in Playwright's WebKit: what it says, how far it gets, and what it
// asks of memory. The iPhone's own limits are not imitated: there a page is ended at some hundred MB, here it goes on
//   node tools/phone.ts <url> [out.png] [seconds]
import { execFileSync, spawnSync } from 'node:child_process';
import { devices, webkit } from 'playwright';

const [url, out, seconds = '20'] = process.argv.slice(2);
const browser = await webkit.launch(),
  context = await browser.newContext({ ...devices['iPhone 15'] }),
  page = await context.newPage();
page.on('console', m => console.log(`[${m.type()}]`, m.text().slice(0, 1500)));
page.on('pageerror', e => console.log('[error]', e.message));
page.on('requestfailed', r => console.log('[not loaded]', r.url(), r.failure()?.errorText));
page.on('crash', () => console.log('[crash]'));
// counts what is handed to the graphics card: textures by their format, and buffers
await page.addInitScript(() => {
  const P = WebGL2RenderingContext.prototype,
    sum = { textures: 0, buffers: 0, most: 0 },
    of = new Map<object, number>(),
    what = new Map<object, string>(),
    bound = new Map<number, object | null>(),
    bytes: Record<number, number> = {};
  for (const [n, b] of Object.entries({
    R8: 1,
    RG8: 2,
    RGBA8: 4,
    SRGB8_ALPHA8: 4,
    R16F: 2,
    RG16F: 4,
    RGBA16F: 8,
    R32F: 4,
    RG32F: 8,
    RGBA32F: 16,
    R11F_G11F_B10F: 4,
    RGB10_A2: 4,
    DEPTH_COMPONENT16: 2,
    DEPTH_COMPONENT24: 4,
    DEPTH_COMPONENT32F: 4,
    R8UI: 1,
    R16UI: 2,
    R32UI: 4,
    RGBA8_SNORM: 4,
    RG8_SNORM: 2,
  }))
    bytes[(P as unknown as Record<string, number>)[n]] = b;
  const add = (kind: 'textures' | 'buffers', o: object, b: number, as = kind as string) => {
    what.set(o, as);
    sum[kind] += b - (of.get(o) ?? 0);
    of.set(o, b);
    sum.most = Math.max(sum.most, sum.textures + sum.buffers);
  };
  const wrap = (name: string, before: (a: any[]) => void) => {
    const f = (P as any)[name];
    (P as any)[name] = function (...a: any[]) {
      before(a);
      return f.apply(this, a);
    };
  };
  const name = (f: number) => Object.keys(P).find(k => /\d/.test(k) && (P as any)[k] === f) ?? f;
  const size = (mips: number, f: number, w: number, h: number, d: number) => {
    let b = 0;
    if (!bytes[f]) console.log('unknown format', f);
    for (let i = 0; i < mips; i++) b += Math.max(1, w >> i) * Math.max(1, h >> i) * d * (bytes[f] ?? 4);
    return b;
  };
  wrap('bindTexture', a => bound.set(a[0], a[1]));
  wrap('bindBuffer', a => bound.set(a[0], a[1]));
  wrap('texStorage2D', a =>
    add('textures', bound.get(a[0])!, size(a[1], a[2], a[3], a[4], 1), `${name(a[2])} ${a[3]}x${a[4]}, ${a[1]} mips`),
  );
  wrap('texStorage3D', a =>
    add('textures', bound.get(a[0])!, size(a[1], a[2], a[3], a[4], a[5]), `${name(a[2])} ${a[3]}x${a[4]}x${a[5]}, ${a[1]} mips`),
  );
  wrap('bufferData', a => bound.get(a[0]) && add('buffers', bound.get(a[0])!, typeof a[1] === 'number' ? a[1] : a[1].byteLength));
  for (const [n, k] of [
    ['deleteTexture', 'textures'],
    ['deleteBuffer', 'buffers'],
  ] as const)
    wrap(n, a => a[0] && of.has(a[0]) && add(k, a[0], 0));
  (globalThis as any).memory = sum;
  (globalThis as any).biggest = () => {
    const by = new Map<string, { n: number; b: number }>();
    for (const [o, b] of of) {
      const k = what.get(o)!,
        e = by.get(k) ?? { n: 0, b: 0 };
      by.set(k, { n: e.n + (b ? 1 : 0), b: e.b + b });
    }
    return [...by]
      .sort((a, b) => b[1].b - a[1].b)
      .slice(0, 25)
      .map(([k, e]) => `${(e.b / 1e6).toFixed(1)} MB  ${e.n} x ${k}`)
      .join('\n');
  };
});
/** What macOS counts for the page's process and the one that draws, MB: now, and the most so far */
const footprint = () => {
  const list = execFileSync('ps', ['-axo', 'pid=,comm=']).toString();
  return [...list.matchAll(/(\d+) (.*playwright.*(WebContent|GPU).*)/g)]
    .map(([, pid, , kind]) => {
      const f = spawnSync('footprint', ['-p', pid]).stdout.toString(),
        peak = f.match(/phys_footprint_peak: (.*)/)?.[1],
        now = f.match(/phys_footprint: (.*)/)?.[1];
      return `${kind} ${now} (most ${peak})`;
    })
    .join(', ');
};
const t0 = Date.now();
await page.goto(url);
let was = '';
while (Date.now() - t0 < +seconds * 1000) {
  const now = await page.evaluate(() => {
    const m = (globalThis as any).memory,
      mb = (b: number) => Math.round(b / 1e6);
    return `${document.body.className} | ${document.getElementById('loading')?.hidden ? 'loaded' : (document.getElementById('loading')?.textContent ?? '')} | textures ${mb(m.textures)} MB, buffers ${mb(m.buffers)} MB, most at once ${mb(m.most)} MB`;
  });
  if (now !== was) console.log(`${((Date.now() - t0) / 1000).toFixed(1)} s  ${(was = now)}`);
  await page.waitForTimeout(150);
}
console.log(footprint());
console.log(await page.evaluate(() => (globalThis as any).biggest()));
if (out) await page.screenshot({ path: out });
await browser.close();
