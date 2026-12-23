import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortShelves, torboxLine } from '../src/library-shelves';
import { isSetAside, parseSetAside } from '../src/set-aside';
import { emptyDoc, mergeDocs, parseDoc } from '../src/sync/merge';
import { replaceDoc } from '../src/backup';

const ids = (l: { id: number }[]) => l.map((b) => b.id);

test('library-shelves: a book moves from Want to listen to In progress to Finished by itself', () => {
  const books = [{ id: 1 }];
  assert.deepEqual(ids(sortShelves(books, {}).new), [1]);
  const started = sortShelves(books, { 1: { updated: 5 } });
  assert.deepEqual([ids(started.new), ids(started.listening), ids(started.done)], [[], [1], []]);
  const done = sortShelves(books, { 1: { updated: 6, finished: true } });
  assert.deepEqual([ids(done.new), ids(done.listening), ids(done.done)], [[], [], [1]]);
});

test('library-shelves: In progress has the last played first, the others keep their order', () => {
  const books = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];
  const s = sortShelves(books, { 1: { updated: 10 }, 3: { updated: 30 }, 5: { updated: 20 } });
  assert.deepEqual(ids(s.listening), [3, 5, 1]);
  assert.deepEqual(ids(s.new), [2, 4]);
});

test('library-shelves: one line for what TorBox is working on', () => {
  assert.equal(torboxLine([], 0), '');
  assert.equal(torboxLine([{ title: 'Dune', progress: 0.426 }], 0), 'Preparing Dune · 43%');
  assert.equal(torboxLine([{ title: 'Dune' }], 1), 'Preparing Dune · 1 unavailable in TorBox');
  assert.equal(torboxLine([{ title: 'A' }, { title: 'B' }], 0), 'Preparing 2 books');
});

test('set-aside: a started book put back waits under Want to listen until it is played again', () => {
  const books = [{ id: 1, hash: 'AA' }, { id: 2, hash: 'bb' }, { id: 3, hash: 'cc' }];
  const progress = { 2: { updated: 10 }, 3: { updated: 10 } };
  const s = sortShelves(books, progress, { bb: 20, cc: 30 });
  assert.deepEqual(ids(s.new), [3, 2, 1]);
  assert.deepEqual(ids(s.listening), []);
  // Played again on any device: the progress is the newer of the two.
  assert.deepEqual(ids(sortShelves(books, { ...progress, 2: { updated: 21 } }, { bb: 20, cc: 30 }).listening), [2]);
  // Finished stays finished.
  assert.deepEqual(ids(sortShelves(books, { 2: { updated: 10, finished: true } }, { bb: 20 }).done), [2]);
});

test('set-aside: junk is dropped and hashes are lower-cased', () => {
  assert.deepEqual(parseSetAside({ AB: 5, x: 'no', y: null, z: -1, n: NaN }), { ab: 5 });
  assert.deepEqual(parseSetAside(null), {});
  assert.equal(isSetAside(5, undefined), false);
});

test('set-aside: syncs with the later moment winning, and older documents have none', () => {
  const a = { ...emptyDoc(), setAside: { x: 5, y: 9 } }, b = { ...emptyDoc(), setAside: { x: 7 } };
  assert.deepEqual(mergeDocs(a, b).setAside, { x: 7, y: 9 });
  assert.deepEqual(mergeDocs(a, b), mergeDocs(b, a));
  assert.deepEqual(mergeDocs(a, parseDoc({ v: 1 })).setAside, a.setAside);
  assert.deepEqual(parseDoc(JSON.parse(JSON.stringify(a))).setAside, a.setAside);
});

test('set-aside: restoring a backup keeps the books that were put back in it, and only those', () => {
  const p = (updated: number) => ({ fileId: 0, chapterIndex: 0, chapterCount: 1, position: 1, duration: 2, updated });
  const file = { ...emptyDoc(), progress: { x: p(5), y: p(5) }, setAside: { x: 6, y: 4 } };
  const out = replaceDoc({ ...emptyDoc(), setAside: { y: 50 } }, file, 99);
  assert.equal(isSetAside(out.setAside.x, out.progress.x), true);
  assert.equal(isSetAside(out.setAside.y ?? 50, out.progress.y), false);
});
