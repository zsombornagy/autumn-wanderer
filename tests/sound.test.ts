import assert from 'node:assert/strict';
import test from 'node:test';
import { makeNoise, type Ctx } from '../src/audio/synth.js';

test('the noise loops without a jump or a dip where it wraps', () => {
  const sampleRate = 24000,
    ctx = {
      sampleRate,
      createBuffer: (_: number, n: number) => {
        const d = new Float32Array(n);
        return { getChannelData: () => d };
      },
    } as unknown as Ctx;
  for (const [name, buf] of Object.entries(makeNoise(ctx))) {
    const d = buf.getChannelData(0) as Float32Array,
      n = d.length,
      rms = (from: number, len: number) => {
        let s = 0;
        for (let i = 0; i < len; i++) s += d[(from + i + n) % n] ** 2;
        return Math.sqrt(s / len);
      };
    if (name === 'brown') {
      let step = 0;
      for (let i = 1; i < n; i++) step = Math.max(step, Math.abs(d[i] - d[i - 1]));
      assert.ok(Math.abs(d[0] - d[n - 1]) <= step, 'no jump');
    } else {
      const k = sampleRate * 0.1;
      assert.ok(rms(-k / 2, k) > 0.85 * rms(n / 2, k * 10), `${name}: no dip`);
      assert.ok(rms(0, k) > 0.85 * rms(n / 2, k * 10), `${name}: no dip`);
    }
  }
});
