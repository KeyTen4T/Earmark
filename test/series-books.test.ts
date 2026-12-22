import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addToShelf, finishedInSeries, seriesBooks } from '../src/series-books';
import type { ReadElsewhere } from '../src/reading-history';

const files = (names: string[], mb = 400) => names.map((name, i) => ({ id: i + 1, name, size: mb * 1024 * 1024 }));
const titles = (names: string[], mb?: number) => seriesBooks(files(names, mb), 'Frank Herbert')?.map((b) => b.title) ?? null;

test('files are books only when they surely are', () => {
  assert.deepEqual(titles(['01 - Dune', '02 - Dune Messiah', '03 - Children of Dune']), ['Dune', 'Dune Messiah', 'Children of Dune']);
  assert.deepEqual(titles(['Frank Herbert - Dune 1 - Dune', 'Frank Herbert - Dune 2 - Dune Messiah']), ['Dune', 'Dune Messiah']);
  assert.equal(titles(['01 - Dune', '02 - Dune Messiah'], 30), null); // chapter-sized
  assert.equal(titles(['Dune Part 1', 'Dune Part 2']), null);
  assert.equal(titles(['Part One', 'Part Two']), null);
  assert.equal(titles(['Dune CD1', 'Dune CD2']), null);
  assert.equal(titles(['Book 1', 'Book 2']), null);
  assert.equal(titles(['Dune']), null);
});

test('books before the current one are finished once the listener has settled in', () => {
  const books = seriesBooks(files(['01 - Dune', '02 - Dune Messiah', '03 - Children of Dune']), 'Frank Herbert')!;
  const done = (p: any, at?: number) => finishedInSeries(books, p, at).map((b) => [b.title, b.finishedAt]);
  assert.deepEqual(done({ fileId: 2, position: 5000 }), [['Dune', undefined]]);
  assert.deepEqual(done({ fileId: 2, position: 60 }), []);
  assert.deepEqual(done({ fileId: 1, position: 5000 }), []);
  assert.deepEqual(done({ fileId: 99, position: 5000 }), []);
  assert.deepEqual(done({ fileId: 3, position: 1, finished: true }, 77), [['Dune', undefined], ['Dune Messiah', undefined], ['Children of Dune', 77]]);
  assert.deepEqual(done(undefined), []);
});

test('the shelf gains new books and missing dates, and loses nothing', () => {
  const e = (title: string, over: Partial<ReadElsewhere> = {}): ReadElsewhere => ({ id: `em:${title.toLowerCase()}|frank herbert`, source: 'earmark', title, author: 'Frank Herbert', ...over });
  const rated = e('Dune', { id: 'hc:1', rating: 5 });
  const r = addToShelf([rated], [], [e('Dune', { finishedAt: 9 }), e('Dune Messiah', { finishedAt: 9 })]);
  assert.deepEqual(r.list, [{ ...rated, finishedAt: 9 }, e('Dune Messiah', { finishedAt: 9 })]);
  assert.deepEqual([r.fresh, r.dated], [['em:dune messiah|frank herbert'], ['hc:1']]);
  assert.equal(addToShelf([{ ...rated, finishedAt: 3 }], [], [e('Dune', { finishedAt: 9 })]).list, null);
  assert.equal(addToShelf([], ['em:dune|'], [e('Dune')]).list, null); // removed by the user
  assert.equal(addToShelf([], ['em:dune messiah|x'], [e('Dune')]).fresh.length, 1);
});
