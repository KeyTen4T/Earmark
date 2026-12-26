import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdingStamp, isOwn, OWN_AFTER, retryDelay } from '../src/player/unsure';
import { emptyDoc, mergeDocs } from '../src/sync/merge';

const u = { newest: 1000, began: 9000, heard: 50 };
const place = (chapterIndex: number, updated: number) => ({ fileId: chapterIndex, chapterIndex, chapterCount: 9, position: 1, duration: 10, updated });
const merged = (here: number, there: number) => mergeDocs({ ...emptyDoc(), progress: { h: place(1, here) } }, { ...emptyDoc(), progress: { h: place(2, there) } }).progress.h.chapterIndex;

test('a place saved before the answer loses to listening elsewhere, and beats what was known already', () => {
  assert.equal(merged(holdingStamp(u), 5000), 2);
  assert.equal(merged(holdingStamp(u), 1000), 1);
  assert.equal(merged(holdingStamp({ ...u, newest: 0 }), 5000), 2);
});

test('a spot picked by hand, or a few minutes of listening, makes the place the listener’s own', () => {
  assert.equal(isOwn(u, 0, 50), false);
  assert.equal(isOwn(u, 8999, 50 + OWN_AFTER - 1), false);
  assert.equal(isOwn(u, 9001, 50), true);
  assert.equal(isOwn(u, 0, 50 + OWN_AFTER), true);
});

test('tries come quickly at first, then once a minute, and end', () => {
  assert.ok(retryDelay(0)! < retryDelay(3)!);
  assert.equal(retryDelay(10), 60_000);
  assert.equal(retryDelay(30), null);
});
