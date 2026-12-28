import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { groupBooks, isLocalBook, localTorrent, mergeFound } from '../src/local-books';
import { sortShelves } from '../src/library-shelves';
import { chapterList, isReady } from '../src/torbox';

const f = (p: string, size = 10) => ({ path: p, size, uri: `content://x/${p}` });
const names = (paths: string[], root = 'Audiobooks', size = 10) => groupBooks(paths.map((p) => f(p, size)), root, 1).map((b) => [b.name, b.files.length]);

test('local books: a folder is a book, named after its author’s folder too', () => {
  assert.deepEqual(names(['Frank Herbert/Dune/01.mp3', 'Frank Herbert/Dune/02.mp3', 'Frank Herbert/Dune/cover.jpg', 'Emma/a.mp3', 'Emma/b.mp3']),
    [['Emma', 2], ['Frank Herbert - Dune', 2]]);
  assert.deepEqual(names(['01.mp3', '02.mp3'], 'Dune'), [['Dune', 2]]);
});

test('local books: discs are parts of one book, in order', () => {
  const [b, ...more] = groupBooks(['Dune/CD 10/01.mp3', 'Dune/CD 2/01.mp3', 'Dune/CD 1/02.mp3', 'Dune/CD 1/01.mp3'].map((p) => f(p)), 'A', 1);
  assert.equal(more.length, 0);
  assert.deepEqual(b.files.map((x) => x.name), ['Dune/CD 1/01.mp3', 'Dune/CD 1/02.mp3', 'Dune/CD 2/01.mp3', 'Dune/CD 10/01.mp3']);
  assert.deepEqual(names(['1984/a.mp3', 'Emma/a.mp3']), [['1984', 1], ['Emma', 1]]);
});

test('local books: single-file books side by side stay apart, chapters stay together', () => {
  assert.deepEqual(names(['Dune.m4b', 'Emma.m4b']), [['Dune', 1], ['Emma', 1]]);
  assert.deepEqual(names(['Jane Austen/Emma.m4b', 'Jane Austen/Persuasion.m4b']), [['Jane Austen - Emma', 1], ['Jane Austen - Persuasion', 1]]);
  assert.deepEqual(names(['Dune part 1.m4b', 'Dune part 2.m4b'], 'Dune'), [['Dune', 2]]);
  assert.deepEqual(names(['1 The Boy.m4b', '2 The Girl.m4b'], 'Dune'), [['Dune', 2]]);
  assert.deepEqual(names(['1 The Final Empire.m4b', '2 The Well.m4b'], 'Mistborn', 4e8).length, 2);
  assert.deepEqual(names(['Dune 01.mp3', 'Dune 02.mp3'], ''), [['Dune', 2]]); // picked one by one
});

test('local books: the same files are the same book wherever they are, and play like any other', () => {
  const [a] = groupBooks([f('Dune/2.mp3'), f('Dune/1.mp3')], 'X', 1), [b] = groupBooks([f('Sci/Dune/1.mp3'), f('Sci/Dune/2.mp3')], 'Y', 2);
  assert.equal(a.hash, b.hash);
  assert.ok(isLocalBook(a) && !isLocalBook({ ...a, files: [] }) && !isLocalBook(null));
  const t = localTorrent(a);
  assert.ok(isReady(t) && t.local && Number.isSafeInteger(t.id) && t.id > 0);
  assert.deepEqual(chapterList(t).map((x) => x.id), [1, 2]);
});

test('local books: a folder that gets another chapter is still the same book', () => {
  const known = groupBooks([f('Dune/1.mp3'), f('Dune/3.mp3')], 'X', 1);
  const [now] = mergeFound(known, groupBooks([f('Dune/1.mp3'), f('Dune/2.mp3'), f('Dune/3.mp3')], 'X', 9));
  assert.equal(now.hash, known[0].hash);
  assert.equal(now.added, 1);
  assert.deepEqual(now.files.map((x) => [x.uri.slice(-5), x.id]), [['1.mp3', 1], ['2.mp3', 3], ['3.mp3', 2]]);
  assert.deepEqual(mergeFound(known, groupBooks([f('Dune/1.mp3'), f('Dune/3.mp3')], 'X', 9)), []);
});

test('local books: a folder split in two stays one known book and one new one', () => {
  const known = groupBooks([f('Dune/1.mp3'), f('Dune/2.mp3')], 'X', 1);
  const uri = (n: number) => known[0].files[n].uri;
  const half = (hash: string, n: number) => ({ ...known[0], hash: hash.repeat(40), files: [{ ...known[0].files[n], uri: uri(n) }] });
  const out = mergeFound(known, [half('a', 0), half('b', 1)]);
  assert.deepEqual(out.map((b) => b.hash), [known[0].hash, 'b'.repeat(40)]);
  // One found under its own hash keeps its record, whichever comes first.
  assert.deepEqual(mergeFound(known, [half('a', 0), known[0]]).map((b) => b.hash), ['a'.repeat(40)]);
});

test('local books: their own shelf until they are played', () => {
  const books = [{ id: 1, local: true }, { id: 2 }];
  assert.deepEqual(sortShelves(books, {}).device, [books[0]]);
  assert.deepEqual(sortShelves(books, {}).new, [books[1]]);
  assert.deepEqual(sortShelves(books, { 1: { updated: 1 } }).listening, [books[0]]);
  assert.deepEqual(sortShelves(books, { 1: { updated: 1, finished: true } }).done, [books[0]]);
});

test('local files on the desktop: only audio the user picked is served, in parts when asked', async () => {
  const { createLocalFiles } = createRequire(import.meta.url)('../desktop/local-files.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'earmark-local-'));
  try {
    const at = (p: string) => path.join(root, p);
    fs.mkdirSync(at('books/Emma #1'), { recursive: true });
    fs.writeFileSync(at('books/Emma #1/1 100%.mp3'), '0123456789');
    fs.writeFileSync(at('books/notes.txt'), 'x');
    fs.writeFileSync(at('secret.mp3'), 'secret');
    fs.symlinkSync(at('secret.mp3'), at('books/link.mp3'));
    fs.mkdirSync(at('books-2')); fs.writeFileSync(at('books-2/b.mp3'), 'x');
    let answer: string[] = [at('books')];
    const l = createLocalFiles({ store: () => at('data/list.json'), choose: async () => answer, origin: 'app://earmark' });
    await assert.rejects(l.scan(at('books')), /not picked/);
    const p = await l.pick('folder');
    assert.deepEqual(p.files.map((x: any) => [x.path, x.size]), [['Emma #1/1 100%.mp3', 10]]);
    const get = (url: string, range?: string) => l.serve(new Request(url, range ? { headers: { range } } : {}));
    assert.equal(await get(p.files[0].uri).text(), '0123456789');
    const part = get(p.files[0].uri, 'bytes=2-4');
    assert.deepEqual([part.status, part.headers.get('content-range'), await part.text()], [206, 'bytes 2-4/10', '234']);
    assert.equal(await get(p.files[0].uri, 'bytes=-3').text(), '789');
    assert.equal(get(p.files[0].uri, 'bytes=99-').status, 416);
    const url = (file: string) => `app://earmark/local-file/${encodeURIComponent(file)}`;
    for (const no of ['secret.mp3', 'books/notes.txt', 'books/link.mp3', 'books/../secret.mp3', 'books-2/b.mp3']) assert.equal(get(url(`${root}/${no}`)).status, 404, no);
    assert.equal(l.serve(new Request('app://earmark/index.html')), null);
    answer = [];
    assert.equal(await l.pick('files'), null);
  } finally { fs.rmSync(root, { recursive: true }); }
});
