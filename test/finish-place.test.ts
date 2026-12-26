import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishedPlace, reopenedPlace } from '../src/finish-place';

const place = (over = {}) => ({ fileId: 12, chapterIndex: 1, chapterCount: 3, position: 400, duration: 900, updated: 5, ...over });

test('finish place: marking finished and taking it back keeps the place', () => {
  const done = finishedPlace(place(), [11, 12, 13], 50);
  assert.deepEqual(done, place({ updated: 50, finished: true }));
  assert.deepEqual(reopenedPlace(done, [11, 12, 13], 60), place({ updated: 60, finished: false }));
});

test('finish place: a one-file book keeps its place unless it was heard to the end', () => {
  const one = place({ fileId: 7, chapterIndex: 0, chapterCount: 1 });
  assert.equal(reopenedPlace(finishedPlace(one, [7], 50), [7], 60).position, 400);
  assert.equal(reopenedPlace({ ...one, position: 890, finished: true }, [7], 60).position, 0);
});

test('finish place: a book standing at its last file starts over', () => {
  const p = reopenedPlace(place({ fileId: 13, chapterIndex: 2, finished: true }), [11, 12, 13], 60);
  assert.deepEqual([p.fileId, p.chapterIndex, p.position, p.finished], [11, 0, 0, false]);
});

test('finish place: a book never started has no place to go back to', () => {
  const done = finishedPlace(undefined, [11, 12, 13], 50);
  assert.deepEqual([done.fileId, done.chapterIndex, done.finished], [13, 2, true]);
  assert.equal(reopenedPlace(done, [11, 12, 13], 60).chapterIndex, 0);
});

test('finish place: a file the book no longer has', () => {
  assert.equal(reopenedPlace(place({ fileId: 99, chapterCount: 9 }), [11, 12], 60).chapterIndex, 0);
});
