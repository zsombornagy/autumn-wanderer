// Renders one of the synthesised sounds offline (a thunder at a distance, by default) through the same master chain as the game, writes
// it as a WAV to listen to, and prints its peak level, how many samples clip, and how jagged it is (the largest jump from one sample to
// the next, which is what a crackle is). Use: node tools/listen.ts out.wav [distance m = 300] [seconds = 14]
import { chromium } from 'playwright';
import { build } from 'esbuild';
import { writeFileSync } from 'node:fs';

const [out = 'thunder.wav', distance = '300', seconds = '14'] = process.argv.slice(2);
const code = (
  await build({
    stdin: {
      contents: `import { makeNoise, thunder } from './src/audio/synth.ts'; import { master } from './src/audio/soundscape.ts';
        window.listen = async (distance, seconds) => {
          const sr = 48000, c = new OfflineAudioContext(1, sr * seconds, sr), m = master(c, 0.9);
          thunder(c, m, makeNoise(c), 0.2, distance, 0.75);
          return Array.from((await c.startRendering()).getChannelData(0));
        };`,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    write: false,
  })
).outputFiles[0].text;
const browser = await chromium.launch(),
  page = await browser.newPage();
await page.setContent(`<script>${code}</script>`);
const d = Float32Array.from(await page.evaluate(([a, b]) => (window as any).listen(a, b), [+distance, +seconds]));
await browser.close();
let peak = 0,
  clip = 0,
  jump = 0;
for (let i = 0; i < d.length; i++) {
  peak = Math.max(peak, Math.abs(d[i]));
  if (Math.abs(d[i]) >= 0.999) clip++;
  if (i) jump = Math.max(jump, Math.abs(d[i] - d[i - 1]));
}
console.log(`peak ${peak.toFixed(3)}, clipped samples ${clip}, largest sample-to-sample jump ${jump.toFixed(3)}`);
const n = d.length,
  b = Buffer.alloc(44 + n * 2);
b.write('RIFF', 0);
b.writeUInt32LE(36 + n * 2, 4);
b.write('WAVEfmt ', 8);
b.writeUInt32LE(16, 16);
b.writeUInt16LE(1, 20);
b.writeUInt16LE(1, 22);
b.writeUInt32LE(48000, 24);
b.writeUInt32LE(96000, 28);
b.writeUInt16LE(2, 32);
b.writeUInt16LE(16, 34);
b.write('data', 36);
b.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, d[i])) * 32767), 44 + i * 2);
writeFileSync(out, b);
