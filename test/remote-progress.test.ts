import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldApplyRemoteProgress, shouldApplyRemoteStamp } from '../src/remote-progress';

test('remote progress: applies when there is no local record', () => {
  assert.equal(shouldApplyRemoteProgress(undefined, { updated: 5 }), true);
});

test('remote progress: applies when the incoming record is newer or the same age', () => {
  assert.equal(shouldApplyRemoteProgress({ updated: 1 }, { updated: 2 }), true);
  assert.equal(shouldApplyRemoteProgress({ updated: 3 }, { updated: 3 }), true);
});

test('remote progress: skips an incoming record the local one has outlived', () => {
  assert.equal(shouldApplyRemoteProgress({ updated: 10 }, { updated: 4 }), false);
});

test('remote stamps: applies when there is no local stamp', () => {
  assert.equal(shouldApplyRemoteStamp(undefined, 5), true);
  assert.equal(shouldApplyRemoteStamp(undefined, 0), true);
});

test('remote stamps: applies when the incoming stamp is newer or equal', () => {
  assert.equal(shouldApplyRemoteStamp(1, 2), true);
  assert.equal(shouldApplyRemoteStamp(3, 3), true);
  assert.equal(shouldApplyRemoteStamp(0, 1), true);
});

test('remote stamps: skips an incoming stamp older than a local edit', () => {
  assert.equal(shouldApplyRemoteStamp(10, 4), false);
  assert.equal(shouldApplyRemoteStamp(2, 1), false);
});
