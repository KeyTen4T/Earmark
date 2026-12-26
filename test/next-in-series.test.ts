import test from 'node:test';
import assert from 'node:assert/strict';
import { READY_RETRY_MS, ReadyAttempts, nameNumber, nextInSeries, readSeries, shareWord, shouldGetReady, type SeriesCandidate } from '../src/next-in-series';

test('ready attempts guard parallel runs and retry a failure only after five minutes', () => {
  const attempts = new ReadyAttempts();
  assert.equal(attempts.take(1, 0), true);
  assert.equal(attempts.take(1, 0), false); // still running
  attempts.failed(1, 1000);
  assert.equal(attempts.take(1, 1000 + READY_RETRY_MS - 1), false);
  assert.equal(attempts.take(1, 1000 + READY_RETRY_MS), true);
  assert.equal(attempts.take(1, 1000 + READY_RETRY_MS), false); // running again
  attempts.answered(1);
  assert.equal(attempts.take(1, 1000 + 10 * READY_RETRY_MS), false); // answered: never again
  assert.equal(attempts.take(2, 0), true);
});

test('the next book is got ready late in a book, by its files', () => {
  assert.equal(shouldGetReady(0, 1, 80, 100), false);
  assert.equal(shouldGetReady(0, 1, 86, 100), true);
  assert.equal(shouldGetReady(16, 20, 10, 100), false); // 80.5%
  assert.equal(shouldGetReady(17, 20, 0, 100), true); // 85%
  assert.equal(shouldGetReady(0, 1, 50, 0), false, 'duration not known yet');
  assert.equal(shouldGetReady(0, 0, 50, 100), false);
});

test('a series number from a name, but never a year or a part', () => {
  const cases: [string, number | null][] = [
    ['Harry Potter Book 2 - Chamber of Secrets', 2], ['The Expanse #3: Abaddon’s Gate', 3], ['Mort (Discworld 4)', 4],
    ['02 - The Fellowship', 2], ['Discworld 05 - Sourcery', 5], ['Wheel of Time, Book Two', 2], ['Vol. 1.5 The Novella', 1.5],
    ['Project Hail Mary (2021)', null], ['Dune Part 2 of 3', null], ['The Martian', null], ['Mistborn Book One (2006) Part 3', 1],
  ];
  for (const [name, n] of cases) assert.equal(nameNumber(name), n, name);
});

test('names share a word, not counting the author’s', () => {
  assert.ok(shareWord('Harry Potter 1 - Stone', 'Harry Potter 2 - Chamber'));
  assert.ok(!shareWord('Terry Pratchett - Mort', 'Terry Pratchett - Sourcery', 'Terry Pratchett'));
  assert.ok(!shareWord('The Book of One', 'The Book of Two'), 'only common words');
});

const hp = (id: number, n: number, extra: Partial<SeriesCandidate> = {}): SeriesCandidate =>
  ({ id, name: `J.K. Rowling - Harry Potter ${n}`, title: `Harry Potter ${n}`, author: 'J.K. Rowling', ...extra });

test('by names: the very next number, same author, a shared word', () => {
  const lib = [hp(3, 3), hp(2, 2), { id: 9, name: 'Other Writer - Harry Potter 2', title: 'Harry Potter 2', author: 'Other Writer' }];
  assert.equal(nextInSeries(hp(1, 1), lib)?.id, 2);
  assert.equal(nextInSeries(hp(1, 1), [hp(3, 3)]), null, 'a gap is not next');
  assert.equal(nextInSeries(hp(2, 2), lib)?.id, 3);
  assert.equal(nextInSeries(hp(2, 2), [hp(2, 2)]), null, 'not itself');
  const pratchett = (id: number, name: string) => ({ id, name, title: name.split(' - ')[1], author: 'Terry Pratchett' });
  assert.equal(nextInSeries(pratchett(1, 'Terry Pratchett - Mort (Discworld 4)'), [pratchett(2, 'Terry Pratchett - Sourcery (Witches 5)')]), null, 'no shared word');
  assert.equal(nextInSeries({ id: 1, name: 'J.K. Rowling - Stone', title: 'Stone', author: 'J.K. Rowling' }, lib), null, 'no number');
});

test('by Audible’s series: its order wins, and a novella counts', () => {
  const s = (sequence: number, asin = 'S1') => ({ asin, name: asin === 'S1' ? 'Harry Potter' : 'Cormoran Strike', sequence });
  const chamber = { id: 2, name: 'Rowling - Chamber of Secrets', title: 'Chamber of Secrets', author: 'J. K. Rowling', series: s(2) };
  const novella = { id: 5, name: 'Rowling - Tales', title: 'Tales', author: 'J. K. Rowling', series: s(1.5) };
  const other = { id: 7, name: 'Rowling - Cuckoo 2', title: 'The Silkworm', author: 'Robert Galbraith, J. K. Rowling', series: s(2, 'S9') };
  const stone = { id: 1, name: 'Rowling - Philosopher’s Stone', title: 'Philosopher’s Stone', author: 'J.K. Rowling', series: s(1) };
  assert.equal(nextInSeries(stone, [other, chamber])?.id, 2);
  assert.equal(nextInSeries(stone, [chamber, novella])?.id, 5);
  assert.equal(nextInSeries(stone, [other]), null, 'another series');
  assert.equal(nextInSeries({ ...stone, name: 'Harry Potter 1' }, [{ ...other, name: 'Harry Potter 2' }]), null, 'names lose to Audible');
});

test('reading the series from an Audible answer', () => {
  const body = { products: [
    { title: 'Some Other Book', authors: [{ name: 'J.K. Rowling' }], series: [{ asin: 'X', title: 'X', sequence: '9' }] },
    { title: 'Harry Potter and the Chamber of Secrets, Book 2', authors: [{ name: 'J.K. Rowling' }] },
    { title: 'Harry Potter and the Chamber of Secrets (Full-Cast Edition)', authors: [{ name: 'J.K. Rowling' }], series: [{ asin: 'B0HP', title: 'Harry Potter', sequence: '2' }] },
  ] };
  assert.deepEqual(readSeries(body, 'Harry Potter and the Chamber of Secrets', 'J. K. Rowling'), { asin: 'B0HP', name: 'Harry Potter', sequence: 2 });
  assert.equal(readSeries(body, 'Harry Potter and the Chamber of Secrets', 'Someone Else'), null);
  assert.equal(readSeries({ products: [{ title: 'Dune', authors: [{ name: 'Frank Herbert' }], series: [{ asin: 'D', sequence: '1-3' }] }] }, 'Dune', 'Frank Herbert'), null);
  assert.equal(readSeries(null, 'Dune'), null);
});
