// Renders one of the synthesised sounds offline through the same master chain as the game, writes it as a WAV to listen to, and prints
// its peak level, loudness (RMS while it sounds), how many samples clip, and how jagged it is (the largest jump from one sample to the
// next, which is what a crackle is), and for steps how much of the sound lies above 2 kHz (bright, tiring) and how much they differ from each
// other in loudness. Either a thunder at a distance, or eight walking steps on a footing, `wet-` in front of it for rain-soaked ground:
//   node tools/listen.ts out.wav [distance m = 300 | grass | path | wood | stone | water | wet-path ...] [seconds = 14]
import { chromium } from 'playwright';
import { build } from 'esbuild';
import { writeFileSync } from 'node:fs';

const [out = 'thunder.wav', what = '300', seconds = isNaN(+what) ? '4' : '14'] = process.argv.slice(2);
const code = (
  await build({
    stdin: {
      contents: `import { makeNoise, step, thunder } from './src/audio/synth.ts'; import { MIX } from './src/audio/soundscape.ts'; import { master } from './src/audio/soundscape.ts';
        window.listen = async (what, seconds) => {
          const sr = 48000, c = new OfflineAudioContext(1, sr * seconds, sr), m = master(c, 0.9), n = makeNoise(c);
          if (isNaN(+what)) for (let i = 0; i < 8; i++) step(c, m, n, 0.2 + i * 0.43, what.replace('wet-', ''), MIX.steps, 0, what.startsWith('wet-') ? 1 : 0); // the keyboard walk's pace
          else thunder(c, m, n, 0.2, +what, MIX.thunder);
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
const d = Float32Array.from(await page.evaluate(([a, b]) => (window as any).listen(a, b), [what, +seconds] as const));
await browser.close();
let peak = 0,
  clip = 0,
  jump = 0,
  sum = 0,
  heard = 0;
for (let i = 0; i < d.length; i++) {
  peak = Math.max(peak, Math.abs(d[i]));
  if (Math.abs(d[i]) > 0.002) ((sum += d[i] * d[i]), heard++);
  if (Math.abs(d[i]) >= 0.999) clip++;
  if (i) jump = Math.max(jump, Math.abs(d[i] - d[i - 1]));
}
console.log(
  `peak ${peak.toFixed(3)}, loudness ${Math.sqrt(sum / Math.max(heard, 1)).toFixed(3)}, clipped samples ${clip}, largest sample-to-sample jump ${jump.toFixed(3)}`,
);
if (isNaN(+what)) {
  const k = 1 - Math.exp((-2 * Math.PI * 2000) / 48000),
    each = new Float32Array(8);
  let low = 0,
    high = 0,
    all = 0;
  for (let i = 0; i < d.length; i++) {
    low += (d[i] - low) * k;
    high += (d[i] - low) ** 2;
    all += d[i] ** 2;
    const s = Math.floor((i / 48000 - 0.2) / 0.43);
    if (s >= 0 && s < 8) each[s] += d[i] ** 2;
  }
  const db = [...each].map(e => 10 * Math.log10(e + 1e-9));
  console.log(
    `above 2 kHz ${((100 * high) / all).toFixed(0)} %, the loudest step ${(Math.max(...db) - Math.min(...db)).toFixed(1)} dB over the softest`,
  );
}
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
