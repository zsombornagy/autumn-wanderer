// Test helper: tiles images into one sheet, each scaled to the same width.
// Use: node tools/sheet.ts out.png|out.jpg <columns> <width of each> a.png b.jpg ...
import { writeFileSync } from 'node:fs';
import { dataUrl, withPage } from './images.ts';

const [out, cols, width, ...files] = process.argv.slice(2);
if (!out || !files.length) {
  console.log('usage: node tools/sheet.ts out.png|out.jpg <columns> <width of each> a.png b.jpg ...');
  process.exit(64);
}
const jpeg = /\.jpe?g$/i.test(out);
const url = await withPage(page =>
  page.evaluate(
    async ({ urls, cols, W, jpeg }) => {
      const imgs = await Promise.all(
        urls.map(
          u =>
            new Promise<HTMLImageElement>(r =>
              Object.assign(new Image(), { onload: (e: Event) => r(e.target as HTMLImageElement), src: u }),
            ),
        ),
      );
      const hs = imgs.map(i => Math.round((W * i.naturalHeight) / i.naturalWidth)),
        rows = Math.ceil(imgs.length / cols);
      const rowH = Array.from({ length: rows }, (_, r) => Math.max(...hs.slice(r * cols, r * cols + cols)));
      const c = Object.assign(document.createElement('canvas'), {
          width: W * Math.min(cols, imgs.length),
          height: rowH.reduce((a, b) => a + b, 0),
        }),
        g = c.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      let y = 0;
      for (let r = 0; r < rows; y += rowH[r++])
        for (let k = 0; k < cols && r * cols + k < imgs.length; k++) g.drawImage(imgs[r * cols + k], k * W, y, W, hs[r * cols + k]);
      return c.toDataURL(jpeg ? 'image/jpeg' : 'image/png', 0.88);
    },
    { urls: files.map(dataUrl), cols: +cols, W: +width, jpeg },
  ),
);
writeFileSync(out, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
