import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activities, guessGame, listenerType, narratorLine, savedLine, wordsLine } from '../src/year-fun';
import { applyInsideCheck, insideKey, insidePrompt, makeInside, readInside } from '../src/year-inside';
import { reviewCards, yearReview, type YearReview } from '../src/year-review';

const H = 3600;
const empty = yearReview({ year: 2026, now: new Date(2026, 11, 22).getTime(), log: {}, estimate: null, hours: {}, books: [], parts: [] });
const r = (over: Partial<YearReview> = {}): YearReview => ({ ...empty, ...over });
const b = (title: string, author = 'A B') => ({ key: title, title, author });
const t = (title: string, seconds: number, author = 'Frank Herbert') => ({ title, author, seconds, estimated: false });

test('comparisons never claim more than the hours cover', () => {
  const sizes: [RegExp, number][] = [[/space station/, 1.55], [/Lord of the Rings/, 11.4], [/Apollo/, 76], [/Los Angeles/, 42], [/Titanic/, 3.25]];
  for (const h of [1, 2, 12, 43, 65, 152, 900]) for (const year of [2026, 2027, 2028]) for (const line of activities(r({ year, seconds: h * H }))) {
    const size = sizes.find(([re]) => re.test(line))![1];
    const n = / once|to the Moon$|from New York/.test(line) ? 1 : / twice/.test(line) ? 2 : Number(/([\d,]+) times/.exec(line)![1].replace(',', ''));
    assert.ok(n * size <= h && (n + 1) * size > h, `${h} h: ${line}`);
  }
  assert.deepEqual(activities(r({ seconds: H })), []);
  assert.deepEqual(activities(r({ seconds: 65 * H })), activities(r({ seconds: 65 * H })));
  assert.equal(wordsLine(r({ seconds: 65 * H })), 'You heard about 600,000 words. That’s roughly one War and Peace.');
  assert.match(wordsLine(r({ seconds: 200 * H }))!, /1\.9 million words.*3 times War and Peace/);
  assert.equal(wordsLine(r({ seconds: 2 * H })), null);
  assert.equal(savedLine(r({ saved: 3000 })), null);
  assert.match(savedLine(r({ saved: 9.6 * H }))!, /about 9 hours/);
  assert.match(narratorLine(r({ narrators: [{ name: 'S', books: 0, seconds: 65 * H }] }))!, /65 hours.*work week/);
});

test('a listener type needs evidence', () => {
  const name = (over: Partial<YearReview>) => listenerType(r(over)).name;
  const loyal = { authors: [{ name: 'Frank Herbert', books: 1, seconds: 60 * H }], topAuthorShare: 0.92 };
  assert.equal(name({ nightShare: 0.6, ...loyal }), 'The Night Owl');
  assert.equal(name({ nightShare: 0.2, morningShare: 0.5 }), 'The Early Bird');
  assert.equal(listenerType(r(loyal)).why, 'Frank Herbert got about 92% of your listening time.');
  assert.equal(name({ ...loyal, topAuthorShare: 0.3, bookCount: 8, authorCount: 7 }), 'The Explorer');
  assert.equal(name({ activeDays: 9, bigDayShare: 0.6, biggestDay: { day: '2026-11-01', seconds: 6 * H } }), 'The Marathoner');
  assert.equal(name({ streak: 12 }), 'The Regular');
  assert.equal(name({}), 'The Free Spirit');
});

test('the review works out shares and saved time', () => {
  const night = Array(24).fill(0); night[23] = 8 * H; night[14] = 2 * H;
  const y = yearReview({
    year: 2026, now: Date.now(), estimate: null, hours: { p: { 2026: night } },
    log: { p: { '2026-11-01': { 1: { book: 6 * H, wall: 4 * H } }, '2026-11-02': { 2: { book: 2 * H, wall: 2 * H } } } },
    books: [
      { key: 's', title: 'Dune Saga', author: 'Frank Herbert', torrentIds: ['1'] },
      { key: 'e', title: 'Emma', author: 'Jane Austen', torrentIds: ['2'] },
    ],
    parts: [{ torrentId: '1', title: 'Dune', author: 'Frank Herbert' }],
  });
  assert.deepEqual([y.saved, y.nightShare, y.morningShare, y.topAuthorShare, y.bookCount, y.authorCount, y.bigDayShare], [2 * H, 0.8, 0, 0.75, 2, 2, 1]);
});

test('the guess has one right answer', () => {
  const g = guessGame(r({ topBooks: [t('Dune Saga', 60 * H), t('Emma', 5 * H, 'Jane Austen')], finished: [b('Dune', 'Frank Herbert'), b('Emma', 'Jane Austen'), b('Piranesi'), b('It'), b('X')] }))!;
  assert.equal(g.options.length, 4);
  assert.equal(g.options[g.answer].title, 'Dune Saga');
  assert.ok(!g.options.some((o) => o.title === 'Dune'));
  assert.equal(guessGame(r({ topBooks: [t('A', 60 * H), t('B', 59 * H)], finished: [b('C'), b('D')] })), null); // too close to be fair
  assert.equal(guessGame(r({ topBooks: [t('A', 60 * H)], finished: [b('C')] })), null);
});

test('the AI card shows only confirmed lines about finished books', async () => {
  const books = [{ title: 'Dune', author: 'Frank Herbert' }, { title: 'Piranesi', author: 'Susanna Clarke' }];
  const draft = {
    places: [{ book: 1, place: 'Arrakis' }, { book: 2, place: 'A house of endless halls' }, { book: 9, place: 'Narnia' }, { book: 1, place: 'Caladan' }],
    awards: [{ book: 1, award: 'Worst place to forget your water bottle', winner: 'Arrakis' }, { book: 1, award: '', winner: 'x' }],
  };
  const read = readInside(draft, books);
  assert.deepEqual(read.places.map((p) => p.place), ['Arrakis', 'A house of endless halls']); // one per book, known books only
  assert.equal(read.awards.length, 1);
  assert.deepEqual(applyInsideCheck(read, { lines: [{ n: 1, ok: true }, { n: 2, ok: false }, { n: 3, ok: true }] }), { places: [read.places[0]], awards: read.awards });
  assert.equal(applyInsideCheck(read, { lines: [{ n: 1, ok: true }, { n: 2, ok: 'true' }] }), null);
  assert.equal(applyInsideCheck(read, null), null);
  assert.deepEqual(readInside(null, books), { places: [], awards: [] });
  assert.match(insidePrompt(books), /No spoilers/);
  assert.equal(insideKey(books), insideKey([...books].reverse()));
  await assert.rejects(makeInside(books, async (_p, check) => { if (check) throw new Error('limit'); return draft; })); // no check, no card
  assert.equal(await makeInside([], async () => draft), null);
});

test('the AI card and the type have their place in the order', () => {
  const y = r({ seconds: 65 * H, topBooks: [t('Dune', 60 * H)], finished: [b('Dune')] });
  assert.deepEqual(reviewCards(y, true), ['topBook', 'time', 'finished', 'inside', 'type', 'summary']);
  assert.ok(!reviewCards(y).includes('inside'));
});
