// Test helper: loads a page in a browser, prints what it logs, and saves a screenshot when it logs DONE.
// Use: node tools/render.ts <url> <out.png> [timeout s] [width] [height]
//      ENGINE=chromium to use Chromium rather than WebKit (the default, the engine of Safari)
import { chromium, webkit } from 'playwright';

const [url, out, timeout = '400', width = '1280', height = '720'] = process.argv.slice(2);
if (!url || !out) {
  console.log('usage: node tools/render.ts <url> <out.png> [timeout s] [width] [height]');
  process.exit(64);
}
const engine = process.env.ENGINE === 'chromium' ? chromium : webkit;
const browser = await engine.launch(engine === chromium ? { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] } : {});
const page = await browser.newPage({ viewport: { width: +width, height: +height } });
const done = new Promise<void>(resolve =>
  page.on('console', m => {
    const t = m.text();
    console.log(t);
    if (t.startsWith('DONE')) resolve();
  }),
);
page.on('pageerror', e => console.log('page error:', e.message));
const timer = setTimeout(async () => {
  console.log('TIMEOUT');
  await browser.close();
  process.exit(2);
}, +timeout * 1000);
await page.goto(url);
await done;
clearTimeout(timer);
await page.screenshot({ path: out });
await browser.close();
