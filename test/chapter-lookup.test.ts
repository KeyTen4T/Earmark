import test from 'node:test';
import assert from 'node:assert/strict';
import { chaptersFromAudnexus, lookupChapters, pickEditions, wantsLookup } from '../src/chapters/lookup';
import { fileRows } from '../src/chapter-names';
import { fileTitle } from '../src/quiz';

const product = (asin: string, title: string, minutes: number, author = 'Frank Herbert') =>
  ({ asin, title, runtime_length_min: minutes, authors: [{ name: author }] });
const products = [product('B00000MESS', 'Dune Messiah', 537), product('B000000OLD', 'Dune', 1262), product('B000000NEW', 'Dune', 1415)];
const times = (runtime: number, over = {}) => ({
  isAccurate: true, runtimeLengthMs: runtime * 1000, brandIntroDurationMs: 4000, brandOutroDurationMs: 5000,
  chapters: [{ title: 'Opening Credits', startOffsetMs: 0 }, { title: 'Chapter 1', startOffsetMs: 60_000 }, { title: 'Chapter 2', startOffsetMs: 1_860_000 }], ...over,
});
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test('only the edition with the same title, author and length is picked', () => {
  const book = { title: 'Dune', author: 'Frank Herbert', duration: 1262 * 60 };
  assert.deepEqual(pickEditions(book, { products }).map((p) => p.asin), ['B000000OLD']);
  assert.deepEqual(pickEditions({ ...book, duration: 1300 * 60 }, { products }), []);
  assert.deepEqual(pickEditions({ ...book, title: 'Dune Messiah' }, { products }), []);
  assert.deepEqual(pickEditions({ ...book, author: 'Brian Herbertson' }, { products }), []);
  assert.deepEqual(pickEditions(book, { products: null }), []);
});

test('chapter times move back when the opening clip was cut off, and another length gives none', () => {
  assert.deepEqual(chaptersFromAudnexus(times(7200), 7200)!.map((c) => c.start), [0, 60, 1860]);
  assert.deepEqual(chaptersFromAudnexus(times(7200), 7191)!.map((c) => c.start), [0, 56, 1856]);
  assert.deepEqual(chaptersFromAudnexus(times(7200), 7195)!.map((c) => c.start), [0, 60, 1860]);
  assert.equal(chaptersFromAudnexus(times(7200), 7100), null);
  assert.equal(chaptersFromAudnexus(times(7200, { isAccurate: false }), 7200), null);
  assert.equal(chaptersFromAudnexus(times(7200, { chapters: 'x' }), 7200), null);
});

test('a lookup asks for the edition, then its chapters; a failing service throws so it can be retried', async () => {
  const asked: string[] = [];
  const fake = (async (url: string) => { asked.push(url); return url.includes('audible') ? reply({ products }) : reply(times(1262 * 60)); }) as unknown as typeof fetch;
  const book = { title: 'Dune', author: 'Frank Herbert', duration: 1262 * 60 + 3 };
  assert.equal((await lookupChapters(book, fake))!.length, 3);
  assert.equal(asked.length, 2);
  assert.ok(asked[1].includes('B000000OLD'));
  const missing = (async (url: string) => (url.includes('audible') ? reply({ products }) : reply({}, 404))) as unknown as typeof fetch;
  assert.equal(await lookupChapters(book, missing), null);
  await assert.rejects(lookupChapters(book, (async () => reply({}, 503)) as unknown as typeof fetch));
});

test('a file with real chapters of its own is not looked up', () => {
  const own = Array.from({ length: 40 }, (_, i) => ({ title: `${i}`, start: i * 1800 }));
  assert.equal(wantsLookup(own, 72_000), false);
  assert.equal(wantsLookup(own.slice(0, 2), 72_000), true); // two halves are not chapters
  assert.equal(wantsLookup(null, 72_000), true);
  assert.equal(wantsLookup(null, 600), false);
});

test('files of a series give the title to look up', () => {
  for (const n of ['02 - Dune Messiah', 'Book 2 - Dune Messiah', 'Frank Herbert - Dune 2 - Dune Messiah']) assert.equal(fileTitle(n, 'Frank Herbert'), 'Dune Messiah');
});

test('only the current file is unfolded into chapters', () => {
  const keys = (files: number, file: number, count: number, current: number, open = { files: false, chapters: false }) => fileRows(files, file, count, current, open).map((r) => r.key);
  assert.deepEqual(keys(3, 0, 2, 0), ['f0', 'c0', 'c1', 'f1', 'f2']);
  assert.deepEqual(keys(3, 1, 3, 2), ['f0', 'f1', 'fold', 'c2', 'f2']);
  assert.deepEqual(keys(4, 2, 1, 0), ['files', 'f2', 'c0', 'f3']);
  assert.deepEqual(keys(4, 2, 1, 0, { files: true, chapters: false }), ['files', 'f0', 'f1', 'f2', 'c0', 'f3']);
});
