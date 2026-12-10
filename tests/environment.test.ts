import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Environment, WEATHER } from '../src/game/environment.js';

const cam = { pos: [0, 2, 0], fwd: [0, 0, -1] },
  ground = () => 0;
const env = () => {
  const e = new Environment();
  e.autoWeather = false;
  return e;
};

test('the clock runs a whole day in dayLength seconds, nights faster than days', () => {
  const e = env();
  e.dayLength = 300;
  e.setHour(12);
  let t = 0,
    night = 0,
    hours = 0;
  while (hours < 24) {
    const h = e.hour;
    e.update(0.1, cam, ground);
    t += 0.1;
    hours += (e.hour - h + 24) % 24;
    if (e.night > 0.5) night += 0.1;
  }
  assert.ok(t > 285 && t < 315, `a day took ${t.toFixed(0)} s`);
  assert.ok(night > 60 && night < 120, `the night took ${night.toFixed(0)} s`);
});
test('the clock stops and starts', () => {
  const e = env();
  e.setHour(10);
  assert.match(e.toggleClock(), /stands at 10:00/);
  e.update(5, cam, ground);
  assert.equal(e.hour, 10);
  e.toggleClock();
  e.update(5, cam, ground);
  assert.ok(e.hour > 10);
});
test('the weather drifts by itself among the four kinds, and blends into the new one', () => {
  const e = new Environment();
  e.dayLength = 0;
  const seen = new Set<number>();
  for (let t = 0; t < 3000; t++) {
    e.update(1, cam, ground);
    seen.add(e.index);
  }
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3]);
  const w = WEATHER[e.index];
  assert.ok(Math.abs(e.now.rain - w.rain) < 0.2);
});
test('night is dark and day is light; the key light is never below the horizon', () => {
  const e = env();
  e.setHour(12);
  e.update(0, cam, ground);
  assert.equal(e.night, 0);
  const day = e.keyColor[1];
  e.setHour(1);
  e.update(0, cam, ground);
  assert.equal(e.night, 1);
  assert.ok(e.keyColor[1] > 0 && e.keyColor[1] < day / 10, `moon ${e.keyColor[1]}, sun ${day}`);
  assert.ok(e.keyDir[1] > 0);
});
