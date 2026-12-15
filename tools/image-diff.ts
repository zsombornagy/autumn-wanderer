// Test helper: compares two images of the same size and prints how far apart they are.
// Use: node tools/image-diff.ts a.png b.png  ->  "max 12  mean 0.031  over8 0.0012" (channel values 0..255; over8: share of pixels off by more than 8)
//      with a third argument, also lists where the pixels off by more than 8 are, in a grid of 8 x 8 cells
import { dataUrl, withPage } from './images.ts';

const [a, b, cells] = process.argv.slice(2);
if (!a || !b) {
  console.log('usage: node tools/image-diff.ts a.png b.png [cells]');
  process.exit(64);
}
const r = await withPage(page =>
  page.evaluate(
    async urls => {
      const px = await Promise.all(
        urls.map(async u => {
          const i = await new Promise<HTMLImageElement>(r =>
            Object.assign(new Image(), { onload: (e: Event) => r(e.target as HTMLImageElement), src: u }),
          );
          const c = Object.assign(document.createElement('canvas'), { width: i.naturalWidth, height: i.naturalHeight }),
            g = c.getContext('2d', { colorSpace: 'srgb' })!;
          g.drawImage(i, 0, 0);
          return g.getImageData(0, 0, c.width, c.height);
        }),
      );
      const [p, q] = px,
        w = p.width,
        h = p.height;
      if (w !== q.width || h !== q.height) throw new Error(`sizes differ: ${w}x${h} vs ${q.width}x${q.height}`);
      let mx = 0,
        sum = 0,
        over = 0;
      const grid = new Array(64).fill(0);
      for (let k = 0; k < w * h; k++) {
        let worst = 0;
        for (let ch = 0; ch < 3; ch++) {
          const d = Math.abs(p.data[k * 4 + ch] - q.data[k * 4 + ch]);
          sum += d;
          worst = Math.max(worst, d);
        }
        mx = Math.max(mx, worst);
        if (worst > 8) {
          over++;
          grid[Math.floor(((Math.floor(k / w) * 8) / h) | 0) * 8 + ((((k % w) * 8) / w) | 0)]++;
        }
      }
      return { mx, mean: sum / (w * h) / 3, over: over / (w * h), grid };
    },
    [dataUrl(a), dataUrl(b)],
  ),
);
console.log(`max ${r.mx}  mean ${r.mean.toFixed(3)}  over8 ${r.over.toFixed(4)}`);
if (cells)
  for (let row = 0; row < 8; row++)
    console.log(
      r.grid
        .slice(row * 8, row * 8 + 8)
        .map(n => String(n).padStart(6))
        .join(''),
    );
