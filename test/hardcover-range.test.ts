import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rangeProgress, listenedSeconds, reachedRangeEnd, nextRange, rangeSummary, undatedReads } from '../src/hardcover-math';
import { hcLinkFields, parseDoc, emptyDoc } from '../src/sync/merge';

test('rangeProgress: before, in and after a file range', () => {
  const sizes = [100, 200, 200];
  assert.deepEqual(rangeProgress(sizes, 0, 50, 100, { fromIndex: 1, toIndex: 1 }),
    { where: 'before', seconds: 0 });
  assert.deepEqual(rangeProgress(sizes, 1, 30, 200, { fromIndex: 1, toIndex: 1 }),
    { where: 'in', seconds: 30 });
  assert.deepEqual(rangeProgress(sizes, 2, 30, 200, { fromIndex: 0, toIndex: 1 }),
    { where: 'after', seconds: 300 });
});

test('rangeProgress: real time across files of different sizes', () => {
  // Current file: 300 bytes, 600 s -> 2 s/byte. 100 bytes before it in the range = 200 s, plus 30 s.
  assert.deepEqual(rangeProgress([100, 300, 100], 1, 30, 600, { fromIndex: 0, toIndex: 2 }),
    { where: 'in', seconds: 230 });
  // Starting the range at the current file excludes the earlier file.
  assert.deepEqual(rangeProgress([100, 300, 100], 1, 30, 600, { fromIndex: 1, toIndex: 2 }),
    { where: 'in', seconds: 30 });
  // All files of an 'after' range use the current file's seconds-per-byte.
  assert.deepEqual(rangeProgress([100, 300, 100], 2, 10, 200, { fromIndex: 0, toIndex: 1 }),
    { where: 'after', seconds: 800 });
});

test('rangeProgress: whole-torrent links use real listening time too', () => {
  assert.deepEqual(rangeProgress([100, 100, 100], 1, 300, 600),
    { where: 'in', seconds: 900 });
  assert.deepEqual(rangeProgress([500], 0, 3600, 7200),
    { where: 'in', seconds: 3600 });
  assert.equal(listenedSeconds([100, 100, 100], 1, 300, 600), 900);
});

test('rangeProgress: caps at the linked edition length when known', () => {
  assert.deepEqual(rangeProgress([100, 100, 100], 1, 300, 600, undefined, 3000),
    { where: 'in', seconds: 900 });
  assert.deepEqual(rangeProgress([100, 100, 100], 1, 300, 600, undefined, 500),
    { where: 'in', seconds: 500 });
  assert.equal(listenedSeconds([100, 100, 100], 1, 300, 600, 500), 500);
});

test('reachedRangeEnd: within 30 s of toIndex counts as finished, whole-torrent links do not', () => {
  const range = { fromIndex: 0, toIndex: 1 };
  assert.equal(reachedRangeEnd(1, 570, 600, range, 3), true);
  assert.equal(reachedRangeEnd(1, 569, 600, range, 3), false);
  assert.equal(reachedRangeEnd(0, 600, 600, range, 3), false);
  assert.equal(reachedRangeEnd(1, 570, 0, range, 3), false);
  assert.equal(reachedRangeEnd(2, 570, 600, undefined, 3), false);
});

test('nextRange suggests the same number of files after the old range', () => {
  assert.deepEqual(nextRange(6, { fromIndex: 0, toIndex: 0 }), { fromIndex: 1, toIndex: 1 });
  assert.deepEqual(nextRange(6, { fromIndex: 1, toIndex: 2 }), { fromIndex: 3, toIndex: 4 });
  assert.deepEqual(nextRange(6, { fromIndex: 4, toIndex: 5 }), null);
  assert.equal(nextRange(6, undefined), null);
  assert.equal(rangeSummary({ fromIndex: 0, toIndex: 0 }, 6), 'Covers chapter 1 of 6');
  assert.equal(rangeSummary({ fromIndex: 1, toIndex: 2 }, 6), 'Covers chapters 2–3 of 6');
});

test('hcLinkFields keeps valid fromIndex/toIndex and drops bad values', () => {
  const base = { bookId: 1, userBookId: 2, title: 'Dune', authors: ['Frank Herbert'] };
  assert.deepEqual(hcLinkFields({ ...base, fromIndex: 1, toIndex: 4 }),
    { ...base, fromIndex: 1, toIndex: 4 });
  assert.deepEqual(hcLinkFields({ ...base, fromIndex: -1, toIndex: 1.5 }), base);
  assert.deepEqual(hcLinkFields({ ...base, fromIndex: '1', toIndex: null }), base);
  assert.deepEqual(hcLinkFields({ ...base, fromIndex: NaN, toIndex: Infinity }), base);

  const parsed = parseDoc({
    ...emptyDoc(),
    hcLinks: {
      a: { value: { ...base, fromIndex: 2, toIndex: 3 }, updated: 10 },
      b: { value: { ...base, fromIndex: -2, toIndex: 'x' }, updated: 10 },
    },
  });
  assert.equal(parsed.hcLinks.a.value?.fromIndex, 2);
  assert.equal(parsed.hcLinks.a.value?.toIndex, 3);
  assert.equal(parsed.hcLinks.b.value?.fromIndex, undefined);
  assert.equal(parsed.hcLinks.b.value?.toIndex, undefined);
});

test('only the finish date Hardcover filled in by itself is taken off', () => {
  const before = [{ id: 1, finished_at: '2020-05-01' }, { id: 2, finished_at: null }];
  assert.deepEqual(undatedReads(before, [{ id: 1, finished_at: '2020-05-01' }, { id: 2, finished_at: '2026-12-23' }]), { remove: [], reopen: [2] });
  assert.deepEqual(undatedReads(before, [...before, { id: 3, finished_at: '2026-12-23' }]), { remove: [3], reopen: [] });
  assert.deepEqual(undatedReads([], [{ id: 4, finished_at: null }]), { remove: [], reopen: [] });
});
