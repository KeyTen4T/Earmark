import { test } from 'node:test';
import assert from 'node:assert/strict';
import { endNight, fadeVolume, isFading, offerBedtime, parseBedtime, sampleNight, sleepLeft, spotStart, startNight, touchNight, type Moment, type Night } from '../src/bedtime';

const T0 = 1_000_000;
/** A moment `s` seconds of listening in, in a book of 1000 s files. */
const at = (s: number, over: Partial<Moment> = {}): Moment =>
  ({ bookId: 1, index: Math.floor(s / 1000), position: s % 1000, seekBase: null, at: T0 + s * 1000, heard: s, ...over });
const listen = (n: Night, from: number, to: number) => {
  for (let s = from; s <= to; s++) n = sampleNight(n, at(s));
  return n;
};
const chapter = { position: 0, end: 0, rate: 1 };

test('bedtime: time left by the clock, or to the end of the chapter at the current speed', () => {
  assert.equal(sleepLeft(null, 0, chapter), null);
  assert.equal(sleepLeft({ kind: 'minutes', endsAt: 90_000 }, 30_000, chapter), 60);
  assert.equal(sleepLeft({ kind: 'chapter' }, 0, { position: 80, end: 100, rate: 2 }), 10);
  assert.equal(sleepLeft({ kind: 'chapter' }, 0, chapter), null, 'length not known yet');
});

test('bedtime: full volume until the fade, silent at the end, never without the setting', () => {
  const s = { kind: 'minutes', endsAt: 0 } as const;
  assert.equal(fadeVolume(s, 31, true), 1);
  assert.equal(fadeVolume(s, 30, true), 1);
  assert.equal(fadeVolume(s, 15, true), 0.25);
  assert.equal(fadeVolume(s, 0, true), 0);
  assert.equal(fadeVolume(s, -5, true), 0);
  assert.equal(fadeVolume(s, 5, false), 1);
  assert.equal(fadeVolume(null, null, true), 1);
  assert.equal(fadeVolume({ kind: 'chapter' }, 11, true), 1);
  assert.equal(isFading({ kind: 'chapter' }, null, true), false);
});

test('bedtime: the four spots, across files', () => {
  let n = listen(startNight(at(500)), 500, 900);
  n = listen(touchNight(n, at(900)), 900, 2300);
  const b = endNight(n, at(2300))!;
  assert.deepEqual(b.spots.map((s) => s.kind), ['set', 'touch', 'half', 'stop']);
  assert.deepEqual(b.spots.map((s) => s.back), [1800, 1400, b.spots[2].back, 0]);
  assert.ok(Math.abs(b.spots[2].back - 700) <= 30);
  assert.equal(b.spots[2].index, 1);
  assert.equal(b.stoppedAt, T0 + 2300_000);
});

test('bedtime: setting the timer and putting the phone down is one spot', () => {
  const n = listen(touchNight(startNight(at(0)), at(20)), 0, 900);
  assert.deepEqual(endNight(n, at(900))!.spots.map((s) => s.kind), ['set', 'half', 'stop']);
});

test('bedtime: a touch just before the stop leaves no halfway', () => {
  const n = touchNight(listen(startNight(at(0)), 0, 900), at(800));
  assert.deepEqual(endNight(n, at(900))!.spots.map((s) => s.kind), ['set', 'touch', 'stop']);
});

test('bedtime: nothing to offer when nothing was heard, or in another book', () => {
  assert.equal(endNight(startNight(at(0)), at(30)), null);
  assert.equal(endNight(startNight(at(0)), at(900, { bookId: 2 })), null);
});

test('bedtime: a spot ahead of the stop is left out', () => {
  const n = touchNight(startNight(at(5000, { heard: 0 })), at(100, { heard: 100 }));
  assert.deepEqual(endNight(n, at(900))!.spots.map((s) => s.kind).slice(0, 1), ['touch']);
});

test('bedtime: a very long night is thinned, not cut', () => {
  const n = listen(startNight(at(0)), 0, 30_000);
  assert.ok(n.trail.length <= 240);
  assert.equal(n.trail[0].heard, 0);
  assert.ok(n.trail[n.trail.length - 1].heard > 29_900);
});

test('bedtime: offered in the same book until listened past, or well after choosing', () => {
  const b = endNight(listen(startNight(at(0)), 0, 900), at(900))!;
  const now = { bookId: 1, index: 0, position: 880, at: T0 };
  assert.equal(offerBedtime(b, now), true);
  assert.equal(offerBedtime(null, now), false);
  assert.equal(offerBedtime(b, { ...now, bookId: 2 }), false);
  assert.equal(offerBedtime(b, { ...now, position: 1201 }), false);
  assert.equal(offerBedtime(b, { ...now, index: 1, position: 0 }), false);
  assert.equal(offerBedtime({ ...b, pickedAt: T0 }, { ...now, at: T0 + 60_000 }), true);
  assert.equal(offerBedtime({ ...b, pickedAt: T0 }, { ...now, at: T0 + 601_000 }), false);
});

test('bedtime: spots start a little early, never before the file', () => {
  assert.equal(spotStart({ kind: 'touch' }, 100), 95);
  assert.equal(spotStart({ kind: 'stop' }, 100), 80);
  assert.equal(spotStart({ kind: 'set' }, 2), 0);
});

test('bedtime: a stored record survives, anything else is dropped', () => {
  const b = endNight(listen(startNight(at(0)), 0, 900), at(900), true)!;
  assert.deepEqual(parseBedtime(JSON.parse(JSON.stringify(b))), b);
  for (const bad of [null, 3, {}, { ...b, spots: [] }, { ...b, spots: [...b.spots, { kind: 'x' }] }]) assert.equal(parseBedtime(bad), null);
});

test('bedtime: a timer that stopped at the end of a file is still offered at the start of the next one', () => {
  const b = endNight(listen(startNight(at(0)), 0, 900), at(900), false, true)!;
  const now = { bookId: 1, index: 1, position: 0, at: T0 };
  assert.equal(offerBedtime(b, now), true);
  assert.equal(offerBedtime(b, { ...now, position: 301 }), false); // listened on: the thread is found
  assert.equal(offerBedtime(b, { ...now, index: 2 }), false);
  assert.equal(offerBedtime(b, { ...now, index: 0, position: 880 }), true);
  assert.deepEqual(parseBedtime(JSON.parse(JSON.stringify(b))), b);
});
