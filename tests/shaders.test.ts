import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockLayout, shader, shaderNames } from '../src/render/shaders.js';

test('every shader entry point assembles, with the shared code it uses', () => {
  const names = shaderNames();
  assert.ok(names.length > 40, `${names.length} entry points`);
  for (const n of names) {
    const s = shader(n);
    assert.ok(s.src.startsWith('#version 300 es'), n);
    assert.ok(/\bvoid\s+main\s*\(/.test(s.src), `${n} has a main()`);
  }
});
test('the frame and skin uniform blocks are laid out without gaps', () => {
  for (const b of ['FrameBlock', 'SkinBlock']) {
    const { at, size } = blockLayout(b),
      offsets = Object.values(at);
    assert.ok(size > 0 && size % 4 === 0, b);
    assert.equal(new Set(offsets).size, offsets.length, `${b}: two members at one offset`);
    assert.ok(
      offsets.every(o => o % 4 === 0 && o < size),
      b,
    );
  }
});
test('what only static meshes may be flagged with is not read by the shaders of people: there the same bits name parts of the body', () => {
  for (const n of ['hero_fs', 'cloth_fs']) {
    const { src } = shader(n);
    assert.equal(src.split('MATF_DAYLIT').length - 1, src.includes('#define MATF_DAYLIT') ? 1 : 0, n);
  }
});
