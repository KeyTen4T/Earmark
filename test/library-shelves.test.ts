import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortShelves, torboxLine } from '../src/library-shelves';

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
