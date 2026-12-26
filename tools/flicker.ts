// Test helper: where do successive frames of a still camera differ? Draws the first frame darkened, with the largest change of each pixel over
// the frames on top in red to yellow, and prints how much of the picture changes. Leaves and grass always move; stone and wood must not.
// Use: node tools/flicker.ts out.png frame60.png frame61.png frame62.png ...   (test.html?frames=60, 61, 62 with cam= or look=)
import { writeFileSync } from 'node:fs';
import { dataUrl, withPage } from './images.ts';

const [out, ...files] = process.argv.slice(2);
if (!out || files.length < 2) {
  console.log('usage: node tools/flicker.ts out.png a.png b.png ...');
  process.exit(64);
}
const r = await withPage(page =>
  page.evaluate(
    async urls => {
      const px: ImageData[] = [];
      for (const u of urls) {
        const i = await new Promise<HTMLImageElement>(r =>
          Object.assign(new Image(), { onload: (e: Event) => r(e.target as HTMLImageElement), src: u }),
        );
        const c = Object.assign(document.createElement('canvas'), { width: i.naturalWidth, height: i.naturalHeight }),
          g = c.getContext('2d', { colorSpace: 'srgb' })!;
        g.drawImage(i, 0, 0);
        px.push(g.getImageData(0, 0, c.width, c.height));
      }
      const { width, height } = px[0],
        res = new ImageData(width, height);
      let over = 0;
      for (let k = 0; k < width * height * 4; k += 4) {
        let d = 0;
        for (let c = 0; c < 3; c++) {
          const v = px.map(p => p.data[k + c]);
          d = Math.max(d, Math.max(...v) - Math.min(...v));
        }
        if (d > 12) over++;
        const heat = Math.min(1, Math.max(0, d - 6) / 40);
        for (let c = 0; c < 3; c++)
          res.data[k + c] = px[0].data[k + c] * 0.45 * (1 - heat) + [255, 255 * Math.max(0, heat * 2 - 1), 0][c] * heat;
        res.data[k + 3] = 255;
      }
      const c = Object.assign(document.createElement('canvas'), { width, height });
      c.getContext('2d')!.putImageData(res, 0, 0);
      return { url: c.toDataURL('image/png'), over: over / (width * height) };
    },
    files.map(f => dataUrl(f)),
  ),
);
writeFileSync(out, Buffer.from(r.url.split(',')[1], 'base64'));
console.log(`${out}  changing by more than 12: ${(r.over * 100).toFixed(2)} % of the picture`);
