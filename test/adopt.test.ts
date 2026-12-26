import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adoptSaved, spotAfterOpening } from '../src/player/adopt';

// Adopting newer saved progress from another device is pure: only a newer, unfinished record that
// moves to another file or by more than 5 s wins, and the target carries the resume rewind.
// Boundaries are `< 5 s`, `< 1 min`, `< 5 min`, `< 1 h`, else for the rewind.

const NOW = 20 * 60 * 60_000;

function input(overrides: Record<string, any> = {}) {
  const explicitMissing = 'saved' in overrides && (overrides.saved === null || overrides.saved === undefined);
  const saved = explicitMissing
    ? overrides.saved
    : {
        fileId: 2,
        position: 1000,
        updated: NOW - 10 * 60_000,
        finished: false,
        ...(overrides.saved ?? {}),
      };
  return {
    saved,
    lastSave: NOW - 24 * 60 * 60_000,
    fileIds: [1, 2, 3],
    currentIndex: 0,
    currentPosition: 500,
    now: NOW,
    rewindAfterPause: true,
    ...overrides,
    saved,
  };
}

test('adoptSaved: a newer position in another file wins with the rewind', () => {
  // 10 min old → rewindFor = 10 s.
  assert.deepEqual(adoptSaved(input()), { fileIndex: 1, position: 990 });
});

test('adoptSaved: a newer position on the same file wins only when more than 5 s away', () => {
  assert.deepEqual(
    adoptSaved(input({ saved: { fileId: 1, position: 1500, updated: NOW - 10 * 60_000 }, currentIndex: 0, currentPosition: 1490 })),
    { fileIndex: 0, position: 1490 },
  );
  // Exactly 5 s away is close enough not to move.
  assert.equal(
    adoptSaved(input({ saved: { fileId: 1, position: 1500, updated: NOW - 10 * 60_000 }, currentIndex: 0, currentPosition: 1495 })),
    null,
  );
});

test('adoptSaved: a record no newer than our own last save is ignored', () => {
  const updated = NOW - 10 * 60_000;
  // Echo of our own save and an older remote record both lose.
  assert.equal(adoptSaved(input({ saved: { updated }, lastSave: updated })), null);
  assert.equal(adoptSaved(input({ saved: { updated }, lastSave: updated + 1 })), null);
  // One millisecond newer still counts.
  assert.deepEqual(adoptSaved(input({ saved: { updated }, lastSave: updated - 1 })), { fileIndex: 1, position: 990 });
});

test('adoptSaved: finished records and missing saved records are ignored', () => {
  assert.equal(adoptSaved(input({ saved: { finished: true } })), null);
  assert.equal(adoptSaved(input({ saved: null })), null);
  assert.equal(adoptSaved(input({ saved: undefined })), null);
});

test('adoptSaved: a saved file id that is not a loaded chapter is ignored', () => {
  assert.equal(adoptSaved(input({ saved: { fileId: 99 } })), null);
});

test('adoptSaved: with rewindAfterPause off the target only backs up 3 s', () => {
  assert.deepEqual(
    adoptSaved(input({ rewindAfterPause: false })),
    { fileIndex: 1, position: 997 },
  );
});

test('adoptSaved: with rewindAfterPause on the age of the save picks the rewind', () => {
  // 3 s old → rewindFor = 0, but adoptSaved always backs up at least 3 s.
  assert.deepEqual(adoptSaved(input({ saved: { updated: NOW - 3_000 } })), { fileIndex: 1, position: 997 });
  // 1 min old → 5 s.
  assert.deepEqual(adoptSaved(input({ saved: { updated: NOW - 60_000 } })), { fileIndex: 1, position: 995 });
  // 2 h old → 20 s.
  assert.deepEqual(adoptSaved(input({ saved: { updated: NOW - 2 * 60 * 60_000 } })), { fileIndex: 1, position: 980 });
});

test('adoptSaved: the rewound position never goes below the start of the file', () => {
  assert.deepEqual(
    adoptSaved(input({ saved: { position: 5, updated: NOW - 2 * 60 * 60_000 } })),
    { fileIndex: 1, position: 0 },
  );
});

test('after opening: a newer spot is taken, an older one or one of a finished book is not', () => {
  const at = { lastSave: 1000, fileIds: [1, 2, 3], currentIndex: 0, currentPosition: 10, now: 2000, rewindAfterPause: false };
  assert.deepEqual(spotAfterOpening({ ...at, saved: { fileId: 2, position: 100, updated: 1500 } }, false), { fileIndex: 1, position: 97 });
  assert.equal(spotAfterOpening({ ...at, saved: { fileId: 2, position: 100, updated: 1000 } }, false), null);
  assert.equal(spotAfterOpening({ ...at, saved: undefined }, false), null);
  const done = { fileId: 3, position: 100, updated: 1500, finished: true };
  assert.deepEqual(spotAfterOpening({ ...at, saved: done }, false), { fileIndex: 0, position: 0 });
  assert.equal(spotAfterOpening({ ...at, saved: done }, true), null);
});

test('a spot from a device on another debrid service is found by its chapter number', () => {
  const at = { lastSave: 0, fileIds: [71, 72], currentIndex: 0, currentPosition: 0, now: 2000, rewindAfterPause: false };
  const saved = { fileId: 5, position: 100, updated: 1500, chapterIndex: 1 };
  assert.deepEqual(adoptSaved({ ...at, saved: { ...saved, chapterCount: 2 } }), { fileIndex: 1, position: 97 });
  assert.equal(adoptSaved({ ...at, saved: { ...saved, chapterCount: 9 } }), null);
});
