import test from 'node:test';
import assert from 'node:assert/strict';
import { chaptersFromAudnexus, lookedLately, LOOKUP_RULES, lookupChapters, lookupNames, pickEditions, sectionFromAudnexus, wantsLookup } from '../src/chapters/lookup';
import { byBookNumber, fileRows } from '../src/chapter-names';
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

test('what Audible adds to a title does not hide the edition', () => {
  const stone = "Harry Potter and the Sorcerer's Stone";
  const listed = [product('B00000DALE', `${stone}, Book 1`, 498, 'J.K. Rowling'), product('B00000CAST', `${stone} (Full-Cast Edition)`, 521, 'J.K. Rowling')];
  for (const author of ['J.K. Rowling', undefined]) {
    assert.deepEqual(pickEditions({ title: stone, author, duration: 498 * 60 }, { products: listed }).map((p) => p.asin), ['B00000DALE']);
    assert.deepEqual(pickEditions({ title: stone, author, duration: 521 * 60 }, { products: listed }).map((p) => p.asin), ['B00000CAST']);
  }
  assert.deepEqual(pickEditions({ title: 'Harry Potter and the Chamber of Secrets', duration: 498 * 60 }, { products: listed }), []);
});

test('the British catalogue is asked when the American one has no match', async () => {
  const asked: string[] = [];
  const fake = (async (url: string) => {
    asked.push(url);
    if (url.includes('audible.com')) return reply({ products: [] });
    return url.includes('audible.co.uk') ? reply({ products }) : reply(times(1262 * 60));
  }) as unknown as typeof fetch;
  assert.equal((await lookupChapters({ title: 'Dune', author: 'Frank Herbert', duration: 1262 * 60 }, fake))!.length, 3);
  assert.equal(asked.length, 3);
  assert.ok(asked[2].endsWith('region=uk'));
});

test('an empty answer holds for a month, unless older rules gave it', () => {
  const day = 86_400_000, now = 100 * day;
  assert.equal(lookedLately({ looked: now - day, rules: LOOKUP_RULES }, now), true);
  assert.equal(lookedLately({ looked: now - 31 * day, rules: LOOKUP_RULES }, now), false);
  assert.equal(lookedLately({ looked: now - day }, now), false);
  assert.equal(lookedLately({}, now), false);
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

test('a hyphen inside a word does not cut the title', () => {
  assert.equal(fileTitle('Harry Potter and the Half-Blood Prince [Opus 5.1ch Encode]', 'J.K. Rowling'), 'Harry Potter and the Half-Blood Prince');
});

test('only the current file is unfolded into chapters', () => {
  const keys = (files: number, file: number, count: number, current: number, open = { files: false, chapters: false }) => fileRows(files, file, count, current, open).map((r) => r.key);
  assert.deepEqual(keys(3, 0, 2, 0), ['f0', 'c0', 'c1', 'f1', 'f2']);
  assert.deepEqual(keys(3, 1, 3, 2), ['f0', 'f1', 'fold', 'c2', 'f2']);
  assert.deepEqual(keys(4, 2, 1, 0), ['files', 'f2', 'c0', 'f3']);
  assert.deepEqual(keys(4, 2, 1, 0, { files: true, chapters: false }), ['files', 'f0', 'f1', 'f2', 'c0', 'f3']);
});

// The Lord of the Rings as six files, "The Two Towers Book 3" and so on, while Audible sells three volumes.
const towers = {
  isAccurate: true, runtimeLengthMs: 74_803_000, brandIntroDurationMs: 4000, brandOutroDurationMs: 5000,
  chapters: [['Opening Credits', 0], ['Book Three', 67], ['Chapter 1: The Departure of Boromir', 71], ['Chapter 2', 1791], ['Book Four', 42_960], ['Chapter 1: The Taming of Smeagol', 42_963], ['End Credits', 74_775]]
    .map(([title, s]) => ({ title, startOffsetMs: Number(s) * 1000 })),
};

test('a file that is one Book of a volume gets that part of its chapters', () => {
  const three = sectionFromAudnexus(towers, { kind: 'book', number: 3 }, 42_961)!;
  assert.deepEqual(three.map((c) => c.start), [0, 67, 71, 1791]);
  assert.deepEqual(sectionFromAudnexus(towers, { kind: 'book', number: 3 }, 42_956)!.map((c) => c.start), [0, 63, 67, 1787]);
  const four = sectionFromAudnexus(towers, { kind: 'book', number: 4 }, 31_843)!;
  assert.deepEqual(four.map((c) => [c.title, c.start]), [['Book Four', 0], ['Chapter 1: The Taming of Smeagol', 3], ['End Credits', 31_815]]);
  assert.equal(sectionFromAudnexus(towers, { kind: 'book', number: 4 }, 42_961), null); // the other half's length
  assert.equal(sectionFromAudnexus(towers, { kind: 'book', number: 5 }, 31_843), null);
  assert.equal(sectionFromAudnexus(towers, { kind: 'part', number: 3 }, 42_961), null);
});

test('a name gives its volume, its Book and the title after a series', () => {
  assert.deepEqual(lookupNames('The Two Towers Book 3', 'J.R.R. Tolkien', true), { title: 'The Two Towers', section: { kind: 'book', number: 3 } });
  const long = lookupNames('The Lord of the Rings - The Two Towers - Book IV', 'J.R.R. Tolkien', true);
  assert.deepEqual([long.also, long.section], ['The Two Towers', { kind: 'book', number: 4 }]);
  assert.deepEqual(lookupNames('Dune'), { title: 'Dune' });
  assert.deepEqual(lookupNames('Book 1', '', true).section, undefined);
});

test('a lookup falls back to the title after the series, then to a part of the volume', async () => {
  const fake = (async (url: string) => (!url.includes('audible') ? reply(towers)
    : reply({ products: url.includes('title=The%20Two') ? [product('1705047580', 'The Two Towers', 1246, 'J.R.R. Tolkien')] : [] }))) as unknown as typeof fetch;
  const ask = (name: string, author: string | undefined, duration: number) => lookupChapters({ ...lookupNames(name, author, true), author, duration }, fake);
  assert.equal((await ask('The Lord of the Rings - The Two Towers Book 3', 'J.R.R. Tolkien', 42_960))!.length, 4);
  assert.equal((await ask('The Lord of the Rings - The Two Towers', 'J.R.R. Tolkien', 74_800))!.length, 7);
  assert.equal(await ask('The Two Towers Book 3', undefined, 42_960), null);
  assert.equal(await ask('The Two Towers Book 3', 'J.R.R. Tolkien', 40_000), null);
});

test('files go by the Book their names end in, only when that is surely the order', () => {
  const order = (names: string[]) => byBookNumber(names, (n) => n);
  assert.deepEqual(order(['Fellowship Book 1', 'Fellowship Book 2', 'Return Book 5', 'Return Book 6', 'Towers Book 3', 'Towers Book 4']).map((n) => n.slice(-1)).join(''), '123456');
  for (const same of [['A Part 1', 'A Part 2', 'B Part 1', 'B Part 2'], ['01 - Z Book 2', '02 - A Book 1'], ['Z Book 3', 'A Book 1'], ['Dune', 'Dune Messiah']]) assert.deepEqual(order(same), same);
});
