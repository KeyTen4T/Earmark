import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrollTicks } from '../src/scroll-ticks';

const STEP = 100;
/** Moves from one place to another, `by` at a time, and counts the ticks. */
const drag = (t: ReturnType<typeof scrollTicks>, from: number, to: number, by = 5) => {
  let n = 0;
  const dir = Math.sign(to - from);
  for (let x = from; dir > 0 ? x <= to : x >= to; x += dir * by) if (t.move(x, STEP)) n++;
  return n;
};

test('one tick for each cover that goes by, both ways', () => {
  const t = scrollTicks();
  t.hold(0, STEP);
  assert.equal(drag(t, 0, 300), 3);
  assert.equal(drag(t, 300, 0), 3);
});

test('the glide after a flick ticks for every cover too, but a shelf nobody has touched stays quiet', () => {
  const t = scrollTicks();
  assert.equal(drag(t, 0, 500), 0);
  t.hold(500, STEP);
  assert.equal(drag(t, 500, 540), 0); // the flick itself, less than a cover
  assert.equal(drag(t, 540, 1500, 23), 10); // the glide
  // Catching it again starts from where it is.
  t.hold(1500, STEP);
  assert.equal(t.move(1505, STEP), false);
});

test('a finger resting between two covers does not chatter', () => {
  const t = scrollTicks();
  t.hold(0, STEP);
  let n = 0;
  for (let i = 0; i < 50; i++) if (t.move(i % 2 ? 48 : 53, STEP)) n++;
  assert.equal(n, 0);
  assert.equal(t.move(61, STEP), true);
  for (let i = 0; i < 50; i++) if (t.move(i % 2 ? 48 : 53, STEP)) n++;
  assert.equal(n, 0);
});

test('a fast drag ticks for every cover too, with no limit', () => {
  const t = scrollTicks();
  t.hold(0, STEP);
  assert.equal(drag(t, 0, 6000, 100), 60);
});

test('a shelf not measured yet gives none', () => {
  const t = scrollTicks();
  t.hold(0, 0);
  assert.equal(t.move(50, 0), false);
});
