import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Frames, Pace, type Limit } from '../src/pace.js';

/** A screen with so many refreshes a second and a card that needs work(i) ms for frame i, one after the other. As browsers do, no call comes
 *  while three frames wait. What is seen over the last seconds, and how the world moved */
function play(hz: number, work: (i: number) => number, o: { limit?: Limit; wait?: boolean; seconds?: number } = {}) {
  const p = new Pace(),
    seen = new Frames(),
    moved: number[] = [],
    done: number[] = [];
  p.limit = o.limit ?? 'auto';
  p.wait = o.wait ?? true;
  let free = 0,
    last = 0,
    changes = 0;
  const seconds = o.seconds ?? 20;
  for (let k = 0; k < seconds * hz; k++) {
    const now = (k * 1000) / hz,
      pending = done.filter(t => t > now).length;
    if (pending >= 3) continue;
    const was = p.every,
      ms = p.tick(now, pending);
    if (p.every !== was && k > (seconds * hz) / 2) changes++;
    if (!ms) continue;
    free = Math.max(free, now + 4) + work(done.length);
    done.push(free);
    if (now > (seconds - 3) * 1000) moved.push(ms);
    seen.add(now - last, 4);
    last = now;
  }
  return { ...seen.sum, every: p.every, refresh: p.refresh, goal: p.goal, moved, changes, struggles: p.struggles };
}
const rough = (i: number) => 21 + 3 * Math.sin(i * 2.4); // 18 to 24 ms

test('as fast as they come, frames of 21 ms on a 120 Hz screen are uneven', () => {
  const r = play(120, rough, { limit: 0, wait: false });
  assert.ok(r.uneven > 30, `${r.uneven} % uneven`);
});
test('auto finds the pace that the card can hold, and holds it', () => {
  const r = play(120, rough);
  assert.equal(r.every, 3);
  assert.ok(Math.abs(r.fps - 40) < 0.5, `${r.fps} fps`);
  assert.ok(r.uneven < 3, `${r.uneven} % uneven`);
  assert.ok(Math.max(...r.moved) - Math.min(...r.moved) < 0.01, 'the world moves on evenly');
});
test('auto on a 60 Hz screen: 60 if the card can, else 30', () => {
  assert.ok(Math.abs(play(60, () => 11).fps - 60) < 1);
  const slow = play(60, rough);
  assert.ok(Math.abs(slow.fps - 30) < 1, `${slow.fps} fps`);
  assert.ok(slow.uneven < 4, `${slow.uneven} %`);
});
test('auto goes back up when the card has less to do, and does not try when it has not', () => {
  assert.equal(play(120, i => (i < 200 ? 30 : 10), { seconds: 60 }).every, 2);
  assert.ok(play(120, rough, { seconds: 120 }).changes === 0);
});
test('a limit is kept, to what the screen can show evenly', () => {
  assert.ok(Math.abs(play(120, () => 5, { limit: 30 }).fps - 30) < 0.5);
  assert.ok(Math.abs(play(120, () => 5, { limit: 40 }).fps - 40) < 0.5);
  assert.ok(Math.abs(play(60, () => 5, { limit: 40 }).fps - 30) < 0.5); // 40 does not go into 60
  assert.ok(Math.abs(play(120, () => 5, { limit: 60 }).fps - 60) < 1);
  assert.ok(Math.abs(play(120, () => 3, { limit: 0 }).fps - 120) < 2);
});
test('it says when only a lower resolution would help', () => {
  const nearly = (i: number) => (i % 8 ? 12 : 40); // the average is within a refresh, but one in eight takes too long
  assert.ok(play(60, nearly, { limit: 60 }).struggles);
  assert.ok(!play(60, nearly).struggles, 'auto may slow down instead');
  assert.ok(!play(60, () => 12, { limit: 60 }).struggles);
  assert.ok(!play(60, rough, { seconds: 3 }).struggles, 'late frames before a change of pace do not count after it');
});
test('the counter counts frames over time: a burst does not raise it', () => {
  const f = new Frames();
  for (let i = 0; i < 60; i++) f.add([9, 9, 50][i % 3], 4);
  assert.ok(Math.abs(f.sum.fps - 1000 / (68 / 3)) < 1);
  assert.ok(f.sum.uneven > 60);
});
