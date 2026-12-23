import test from 'node:test';
import assert from 'node:assert/strict';
import { daysListened, extrasFrom, offerFinish, ordinal, parseEnding, pickNext, ENDING_KEPT_MS, SERIES_CARD_MS, type Ending } from '../src/ending';

test('extras are only what closes a book, and credits alone are not worth asking about', () => {
  assert.equal(extrasFrom(['Chapter 1', 'Chapter 2', 'Appendix I: The Ecology of Dune', 'Glossary', 'End Credits']), 2);
  assert.equal(extrasFrom(['Chapter 1', '12 - Terminology of the Imperium']), 1);
  assert.equal(extrasFrom(['Chapter 1', 'About the Author']), 1);
  assert.equal(extrasFrom(['Chapter 1', 'Epilogue', 'End Credits']), null);
  assert.equal(extrasFrom(['Opening Credits', 'Glossary', 'Chapter 1', 'Epilogue']), null);
  assert.equal(extrasFrom(['Chapter 1', 'The Appendix Thief', 'Notes from Underground', 'Bonuses']), null);
  assert.equal(extrasFrom(['Glossary']), null);
  assert.equal(extrasFrom([]), null);
});

test('finishing is offered in the extras, or when stopped near the end of the closing file', () => {
  const at = (over = {}) => offerFinish({ names: ['Chapter 47', 'Chapter 48'], current: 1, position: 74_000, duration: 75_700, closing: true, playing: false, ...over });
  assert.equal(at(), 'stopped');
  assert.equal(at({ playing: true }), null);
  assert.equal(at({ position: 60_000 }), null);
  assert.equal(at({ closing: false }), null);
  assert.equal(at({ position: 75_699 }), null);
  assert.equal(at({ names: ['Chapter 47', 'Glossary'], playing: true }), 'extras');
  assert.equal(at({ names: ['Chapter 47', 'Glossary'], current: 0, playing: true }), null);
  assert.equal(at({ duration: 0, position: 0 }), null);
});

test('days listened count over devices, and are left out when tracking missed most of the book', () => {
  const leaf = (book: number) => ({ book, wall: book });
  const log = { phone: { '2026-12-01': { 7: leaf(1000), 8: leaf(50) }, '2026-12-02': { 7: leaf(500) } }, desktop: { '2026-12-02': { 7: leaf(300) }, '2026-12-05': { 9: leaf(200) } } };
  assert.equal(daysListened(log, [7, 9], 3000), 3);
  assert.equal(daysListened(log, [7], 9000), null);
  assert.equal(daysListened(log, [1], 100), null);
});

test('what is next is by the same author when there is one', () => {
  const waiting = [{ t: 'Kindred', author: 'Octavia E. Butler' }, { t: 'Heretics', author: 'Brian & Frank Herbert' }];
  assert.deepEqual(pickNext('Frank Herbert', waiting), { pick: waiting[1], sameAuthor: true });
  assert.deepEqual(pickNext('Ann Leckie', waiting), { pick: waiting[0], sameAuthor: false });
  assert.deepEqual(pickNext(undefined, waiting), { pick: waiting[0], sameAuthor: false });
  assert.equal(pickNext('x', []), null);
});

test('a stored ending is dropped when malformed or old', () => {
  const e: Ending = { kind: 'book', bookId: 1, hash: 'a', fileId: 0, fileIndex: 0, title: 'Dune', length: 10, at: 1000 };
  assert.equal(parseEnding(e, 2000), e);
  assert.equal(parseEnding(e, 1000 + ENDING_KEPT_MS), null);
  assert.equal(parseEnding({ ...e, kind: 'series' }, 1000 + SERIES_CARD_MS), null);
  assert.equal(parseEnding({ ...e, title: 3 }, 2000), null);
  assert.equal(parseEnding(null, 0), null);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 103, 111].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '103rd', '111th']);
});
