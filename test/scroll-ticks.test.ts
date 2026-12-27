import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrollTicks, TICK_GAP_MS } from '../src/scroll-ticks';

const STEP = 100;
/** Moves from one place to another in small steps, `ms` apart, and counts the ticks. */
const drag = (t: ReturnType<typeof scrollTicks>, from: number, to: number, start: number, ms = 16, by = 5) => {
  let n = 0;
  const dir = Math.sign(to - from);
  for (let x = from, now = start; dir > 0 ? x <= to : x >= to; x += dir * by, now += ms) if (t.move(x, STEP, now)) n++;
  return n;
};

test('one tick for each cover that goes by, both ways', () => {
  const t = scrollTicks();
  t.hold(0, STEP);
  assert.equal(drag(t, 0, 300, 0), 3);
  assert.equal(drag(t, 300, 0, 10_000), 3);
});

test('nothing in the glide after the finger lets go, nor for a scroll nobody holds', () => {
  const t = scrollTicks();
  assert.equal(drag(t, 0, 500, 0), 0);
  t.hold(500, STEP);
  t.letGo();
  assert.equal(drag(t, 500, 1500, 10_000), 0);
  // Taking hold again starts from where the glide ended.
  t.hold(1500, STEP);
  assert.equal(t.move(1505, STEP, 20_000), false);
});

test('a finger resting between two covers does not chatter', () => {
  const t = scrollTicks();
  t.hold(0, STEP);
  let n = 0;
  for (let i = 0; i < 50; i++) if (t.move(i % 2 ? 48 : 53, STEP, i * 100)) n++;
  assert.equal(n, 0);
  assert.equal(t.move(61, STEP, 6000), true);
  for (let i = 0; i < 50; i++) if (t.move(i % 2 ? 48 : 53, STEP, 7000 + i * 100)) n++;
  assert.equal(n, 0);
});

test('a fast drag never ticks faster than the limit', () => {
  const t = scrollTicks();
  t.hold(0, STEP);
  const n = drag(t, 0, 6000, 0, 16, 100); // a cover every 16 ms, for 60 covers
  assert.ok(n > 0 && n <= Math.ceil((60 * 16) / TICK_GAP_MS), String(n));
});

test('a shelf not measured yet gives none', () => {
  const t = scrollTicks();
  t.hold(0, 0);
  assert.equal(t.move(50, 0, 0), false);
});
