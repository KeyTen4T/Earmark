import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayName, hourName, people, reviewCards, reviewYear, yearReview, type ReviewBook, type ReviewInput } from '../src/year-review';
import { addListeningHour, mergeListeningHours, parseListeningHours, sumListeningHours, type ListeningHours } from '../src/listening-log';

const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();
const H = 3600;
const book = (key: string, title: string, over: Partial<ReviewBook> = {}): ReviewBook => ({ key, title, torrentIds: [], ...over });
const input = (over: Partial<ReviewInput> = {}): ReviewInput => ({ year: 2026, now: at(2026, 12, 22), log: {}, estimate: null, hours: {}, books: [], parts: [], ...over });

test('hours add up over devices, the estimate and re-added torrents, for this year only', () => {
  const r = yearReview(input({
    log: {
      phone: { '2026-11-01': { 1: { book: 2 * H, wall: H } }, '2025-12-31': { 1: { book: 50 * H, wall: H } } },
      desk: { '2026-11-01': { 2: { book: H, wall: H } }, '2026-11-02': { 9: { book: H, wall: H } } },
    },
    estimate: { createdAt: 1, source: 'history', days: { '2026-10-07': { 1: 11 * H } }, books: { 1: { seconds: 5 * H, at: at(2025, 6, 1) } } },
    books: [book('a', 'Dune', { torrentIds: ['1', '2'], author: 'Frank Herbert' })],
  }));
  assert.equal(r.seconds, 15 * H);
  assert.equal(r.estimated, 11 * H);
  assert.deepEqual(r.topBooks, [{ title: 'Dune', author: 'Frank Herbert', cover: undefined, seconds: 14 * H, estimated: true }]); // id 9 has no name
  assert.deepEqual(r.biggestDay, { day: '2026-11-01', seconds: 3 * H }); // not the estimate's 11 hours
  assert.equal(r.streak, 2);
  assert.equal(r.trackedFrom, null); // tracking began the year before
});

test('says when tracking missed the start of the year', () => {
  const from = (day: string) => yearReview(input({ log: { p: { [day]: { 1: { book: H, wall: H } } } } })).trackedFrom;
  assert.equal(from('2026-10-07'), '2026-10-07');
  assert.equal(from('2026-01-03'), null);
});

test('finished books count once, in the year they were finished', () => {
  const r = yearReview(input({ books: [
    book('a', 'Dune', { author: 'Frank Herbert', finishedAt: at(2026, 3, 1), torrentIds: ['1'] }),
    book('b', 'Dune', { author: 'Herbert, Frank', finishedAt: at(2026, 2, 1), rating: 4.5, cover: 'c' }),
    book('c', 'Dune', { author: 'Someone Else', finishedAt: at(2026, 1, 1) }),
    book('d', 'Old', { finishedAt: at(2025, 12, 31) }),
    book('e', 'Undated'),
  ] }));
  assert.deepEqual(r.finished.map((b) => b.key), ['a', 'c']);
  assert.equal(r.finished[0].rating, 4.5);
  assert.deepEqual(r.rated.map((b) => b.key), ['a']);
});

test('a finished book inside a series download counts only when it must be from this year', () => {
  const parts = [{ torrentId: '1', title: 'Dune', author: 'Frank Herbert' }];
  const log = { p: { '2026-11-01': { 1: { book: H, wall: H } } } };
  const saga = book('s', 'Dune Saga', { torrentIds: ['1'], author: 'Frank Herbert' });
  assert.deepEqual(yearReview(input({ log, parts, books: [saga] })).finished.map((b) => b.title), ['Dune']);
  assert.equal(yearReview(input({ log: { p: { ...log.p, '2025-11-01': { 1: { book: H, wall: H } } } }, parts, books: [saga] })).finished.length, 0);
  assert.equal(yearReview(input({ parts, books: [saga] })).finished.length, 0); // never listened to here
  const elsewhere = book('x', 'Dune', { author: 'Frank Herbert', finishedAt: at(2024, 1, 1) });
  assert.equal(yearReview(input({ log, parts, books: [saga, elsewhere] })).finished.length, 0);
});

test('people: credits split into names, and rank by listening', () => {
  assert.deepEqual(people('Terry Pratchett & Neil Gaiman'), ['Terry Pratchett', 'Neil Gaiman']);
  assert.deepEqual(people('Scott Brick, Simon Vance, Full Cast'), ['Scott Brick', 'Simon Vance']);
  assert.deepEqual(people('Herbert, Frank'), ['Herbert, Frank']);
  assert.deepEqual(people('Various Authors'), []);
  const r = yearReview(input({
    log: { p: { '2026-11-01': { 1: { book: 20 * H, wall: H }, 2: { book: 2 * H, wall: H } } } },
    books: [
      book('a', 'Dune', { author: 'Frank Herbert', narrator: 'Scott Brick', torrentIds: ['1'] }),
      book('b', 'It', { author: 'Stephen King', torrentIds: ['2'], finishedAt: at(2026, 11, 2) }),
      book('c', 'Emma', { author: 'Jane Austen', finishedAt: at(2026, 4, 2) }),
    ],
  }));
  assert.deepEqual(r.authors, [
    { name: 'Frank Herbert', books: 0, seconds: 20 * H },
    { name: 'Jane Austen', books: 1, seconds: 0 },
    { name: 'Stephen King', books: 1, seconds: 2 * H },
  ]);
  assert.deepEqual(r.narrators.map((p) => p.name), ['Scott Brick']);
});

test('time of day: recorded per device, merged by the larger number, needs enough listening', () => {
  const a: ListeningHours = {};
  addListeningHour(a, 'p', new Date(2026, 10, 1, 22, 30).getTime(), 4 * H);
  addListeningHour(a, 'p', new Date(2026, 10, 1, 8).getTime(), H);
  addListeningHour(a, '', Date.now(), 5);
  addListeningHour(a, 'p', Date.now(), -5);
  assert.equal(yearReview(input({ hours: a })).peakHour, 22);
  assert.equal(yearReview(input({ year: 2025, hours: a })).peakHour, null);
  assert.deepEqual(mergeListeningHours(a, a), a);
  assert.equal(sumListeningHours(a, a).p['2026'][22], 8 * H);
  assert.deepEqual(parseListeningHours(JSON.parse(JSON.stringify(a))), a);
  assert.deepEqual(parseListeningHours({ p: { 2026: [1, 2], x: [] }, q: 4 }), {});
});

test('cards appear only with something to say', () => {
  assert.deepEqual(reviewCards(yearReview(input())), []);
  const onlyFinished = yearReview(input({ books: [book('a', 'Dune', { finishedAt: at(2026, 3, 1) })] }));
  assert.deepEqual(reviewCards(onlyFinished), ['finished', 'summary']);
  assert.equal(reviewYear(at(2027, 1, 15)), 2026);
  assert.equal(reviewYear(at(2026, 12, 22)), 2026);
  assert.deepEqual([dayName('2026-10-07'), hourName(0), hourName(12), hourName(22)], ['7 October', 'midnight', 'noon', '10 pm']);
});

test('a device with the name of an object’s insides reaches no other object', () => {
  const day = Array(24).fill(1);
  parseListeningHours(JSON.parse(JSON.stringify({ x: { 2026: day } }).replace('"x"', '"__proto__"')));
  parseListeningHours({ constructor: { 2026: day } });
  assert.equal(({} as any)[2026], undefined);
  assert.equal((Object as any)[2026], undefined);
});
