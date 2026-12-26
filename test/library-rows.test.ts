import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardRows, finishedRows, bookMetrics, updateBookMetrics } from '../src/library-rows';
import { savedNotStarted, sameSaved } from '../src/saved-books';
import type { TBTorrent } from '../src/torbox';
import type { DownloadBook } from '../src/downloads/state';

const book = (id: number, name: string, files: { id: number; name: string; size: number }[] = []): TBTorrent => ({
  id,
  name,
  hash: `h${id}`,
  size: files.reduce((n, f) => n + f.size, 0),
  download_finished: true,
  download_present: true,
  progress: 1,
  download_state: 'cached',
  files: files.map((f) => ({ ...f, mimetype: 'audio/mpeg' })),
});

test('library-rows: cardRows groups books into rows of cols and clamps cols', () => {
  const books = [1, 2, 3, 4, 5].map((n) => book(n, `Book ${n}`));
  const rows = cardRows(books, 2);
  assert.deepEqual(rows.map((r) => r.kind), ['cards', 'cards', 'cards']);
  assert.deepEqual(rows.map((r) => (r.kind === 'cards' ? r.books.map((b) => b.id) : [])), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(rows.map((r) => r.key), ['cards-1', 'cards-3', 'cards-5']);
  // a zero or negative column count still yields one book per row
  assert.equal(cardRows(books, 0).length, 5);
  assert.equal(cardRows(books, -3).length, 5);
  assert.deepEqual(cardRows([], 4), []);
});

test('library-rows: finishedRows puts a heading before each year group', () => {
  const groups = [
    { year: 2026, label: '2026 · 2 books', books: [{ key: 'b1' }, { key: 'b2' }] },
    { year: null, label: 'Earlier', books: [{ key: 'e1' }] },
  ];
  const rows = finishedRows(groups, (g) => g.key);
  assert.deepEqual(rows.map((r) => r.kind), ['heading', 'item', 'item', 'heading', 'item']);
  assert.equal(rows[0].kind === 'heading' && rows[0].label, '2026 · 2 books');
  const items = rows.filter((r) => r.kind === 'item') as Extract<(typeof rows)[number], { kind: 'item' }>[];
  assert.deepEqual(items.map((r) => r.key), ['b1', 'b2', 'e1']);
  assert.deepEqual(items.map((r) => r.index), [0, 1, 0]);
  assert.equal(rows[3].key, 'year-earlier');
});

test('library-rows: bookMetrics computes fraction, remaining time and the spoken label', () => {
  const b = book(7, 'Dune', [
    { id: 1, name: '01.mp3', size: 100 },
    { id: 2, name: '02.mp3', size: 600 },
    { id: 3, name: '03.mp3', size: 300 },
  ]);
  const progress = { chapterIndex: 1, position: 300, duration: 600, chapterCount: 3 };
  const m = bookMetrics({ book: b, progress, meta: { author: 'Frank Herbert' } });
  assert.equal(m.chapterCount, 3);
  assert.deepEqual(m.sizes, [100, 600, 300]);
  assert.equal(m.fraction, 0.4);
  assert.equal(m.leftSeconds, 600);
  assert.equal(m.finished, false);
  assert.equal(m.hasProgress, true);
  assert.equal(m.title, 'Dune');
  assert.equal(m.label, 'Dune, Frank Herbert, 40% listened');

  const done = bookMetrics({ book: b, progress: { ...progress, finished: true }, meta: {} });
  assert.equal(done.finished, true);
  assert.equal(done.fraction, 1);
  assert.equal(done.leftSeconds, null);
  assert.equal(done.label, 'Dune, finished');

  const playing = bookMetrics({ book: b, meta: {}, nowPlayingId: 7 });
  assert.equal(playing.playing, true);
  assert.equal(playing.hasProgress, false);
  assert.equal(playing.fraction, 0);
  assert.equal(playing.leftSeconds, null);
  assert.equal(playing.label, 'Dune, now playing');
});

test('library-rows: updateBookMetrics reuses unchanged cards and the previous Map', () => {
  const books = [book(1, 'One'), book(2, 'Two'), book(3, 'Three')];
  const progress = { chapterIndex: 0, position: 10, duration: 100, chapterCount: 2 };
  const meta = { title: 'One saved' };
  const inputs = [
    { book: books[0], progress, meta },
    { book: books[1], progress },
    { book: books[2] }, // no meta entry: must compare undefined before the {} fallback
  ];
  const first = updateBookMetrics(null, inputs);
  // Fresh input wrappers but the same underlying entries: every card object and the Map are reused.
  const second = updateBookMetrics(first, inputs.map((i) => ({ ...i })));
  assert.equal(second.map, first.map);
  for (const id of [1, 2, 3]) assert.equal(second.map.get(id), first.map.get(id));
});

test('library-rows: one changed download changes only that book', () => {
  const books = [book(1, 'One'), book(2, 'Two'), book(3, 'Three')];
  const dl = (hash: string, updated: number): DownloadBook => ({
    id: 1, hash, name: hash, files: [], status: 'downloading', added: 0, updated,
  });
  const d1 = dl('h1', 1);
  const d2 = dl('h2', 1);
  const first = updateBookMetrics(null, [
    { book: books[0], download: d1 },
    { book: books[1], download: d2 },
    { book: books[2] },
  ]);
  const d2next = dl('h2', 2);
  const next = updateBookMetrics(first, [
    { book: books[0], download: d1 },
    { book: books[1], download: d2next },
    { book: books[2] },
  ]);
  assert.notEqual(next.map, first.map);
  assert.equal(next.map.get(1), first.map.get(1));
  assert.notEqual(next.map.get(2), first.map.get(2));
  assert.equal(next.map.get(3), first.map.get(3));
  assert.equal(next.map.get(2)!.download, d2next);
});

test('library-rows: changing the playing book changes only the two concerned', () => {
  const books = [book(1, 'One'), book(2, 'Two'), book(3, 'Three')];
  const at = (nowPlayingId: number) => books.map((b) => ({ book: b, nowPlayingId }));
  const first = updateBookMetrics(null, at(1));
  const next = updateBookMetrics(first, at(2));
  assert.notEqual(next.map.get(1), first.map.get(1));
  assert.notEqual(next.map.get(2), first.map.get(2));
  assert.equal(next.map.get(3), first.map.get(3));
  assert.equal(first.map.get(1)!.playing, true);
  assert.equal(first.map.get(2)!.playing, false);
  assert.equal(next.map.get(1)!.playing, false);
  assert.equal(next.map.get(2)!.playing, true);
});

test('library-rows: books no longer present drop out of the metrics map', () => {
  const books = [book(1, 'One'), book(2, 'Two'), book(3, 'Three')];
  const first = updateBookMetrics(null, books.map((b) => ({ book: b })));
  const next = updateBookMetrics(first, [{ book: books[0] }, { book: books[2] }]);
  assert.notEqual(next.map, first.map);
  assert.deepEqual([...next.map.keys()], [1, 3]);
  assert.equal(next.map.has(2), false);
  assert.equal(next.map.get(1), first.map.get(1));
  assert.equal(next.map.get(3), first.map.get(3));
});

test('saved-books: lists saved books that are not already in the library', () => {
  const saved = [
    { id: '1', title: 'Dune Messiah', author: 'Frank Herbert' },
    { id: '2', title: 'Dune (Unabridged)', author: 'Frank Herbert' },
    { id: '3', title: 'Winter Letters', author: 'Ana Voss' },
  ];
  const known = [{ title: 'Dune', author: 'Frank Herbert' }];
  const ids = (q?: string) => savedNotStarted(saved, known, q).map((b) => b.id);
  assert.deepEqual(ids(), ['1', '3']);
  assert.deepEqual(ids('voss winter'), ['3']);
  assert.deepEqual(ids('unabridged'), []);
  assert.deepEqual(savedNotStarted(saved, []).length, 3);
});

test('saved-books: sameSaved notices an added, removed or reordered book', () => {
  const a = { id: '1', title: 'A' }, b = { id: '2', title: 'B' };
  assert.equal(sameSaved([a, b], [{ ...a }, { ...b }]), true);
  assert.equal(sameSaved([a, b], [b, a]), false);
  assert.equal(sameSaved([a, b], [a]), false);
});
