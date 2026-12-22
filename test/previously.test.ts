import test from 'node:test';
import assert from 'node:assert/strict';
import { awayFrom, awayText, getAway, noteOpened, setAway, AWAY_MS } from '../src/away';
import { lastStretch, makePreviously, previouslyPrompt, readPreviously, RECAP_CHARS, type TextTarget } from '../src/previously';
import { buildWordIndex } from '../src/readalong/anchors';

const saved = (over = {}) => ({ updated: 1000, position: 900, chapterIndex: 0, ...over });

test('a recap is offered after days away, not after a break, at the start, or when finished', () => {
  const now = 1000 + AWAY_MS;
  assert.deepEqual(awayFrom(7, saved(), now), { bookId: 7, days: 2, at: now });
  assert.equal(awayFrom(7, saved(), now - 1), null);
  assert.equal(awayFrom(7, saved({ position: 100 }), now), null);
  assert.ok(awayFrom(7, saved({ position: 100, chapterIndex: 3 }), now));
  assert.equal(awayFrom(7, saved({ finished: true }), now), null);
  assert.equal(awayFrom(7, undefined, now), null);
  assert.equal(awayFrom(7, saved({ updated: 0 }), now), null);
  assert.deepEqual([2, 13, 14, 59, 60, 364, 400].map(awayText), ['2 days', '13 days', '2 weeks', '8 weeks', '2 months', '12 months', 'over a year']);
});

test('opening the same book again keeps the offer; another book clears it', () => {
  const a = { bookId: 1, days: 3, at: 5 };
  setAway(null);
  noteOpened(1, a); assert.equal(getAway(), a);
  noteOpened(1, null); assert.equal(getAway(), a);
  noteOpened(2, null); assert.equal(getAway(), null);
});

// 200 paragraphs of 20 words, one word a second, in one file.
const paragraphs = Array.from({ length: 200 }, (_, i) => `Scene${i} opens and the old steersman tells Irulan about plan${i} while the guards wait outside the gate of house${i}.`);
const wordToPara = buildWordIndex(paragraphs);
const per = wordToPara.length / 200;
const record: any = { epub: {}, timing: 2, files: [{ id: 1, duration: 99999, anchors: paragraphs.map((_, i) => [i * per, i, i * per]) }] };
const target: TextTarget = { kind: 'text', key: 't', label: 'x', title: 'Dune Messiah', author: 'Frank Herbert', fromFile: 1, toFile: 1, until: 100 * per + 60 };
const line = (i: number, text = `Plan ${i} is told.`) => ({ text, quote: `tells Irulan about plan${i} while the guards wait` });

test('only the last stretch before the spot is sent', async () => {
  let sent = '';
  const out = await makePreviously(target, { record, paragraphs, wordToPara }, async (p, check) => {
    if (check) return { lines: [{ n: 1, ok: true }, { n: 2, ok: false }, { n: 3, ok: true }, { n: 4, ok: true }] };
    sent = p;
    return { lines: [line(97), line(98), line(99)], people: [{ name: 'Irulan', who: 'hears the plan', quote: 'steersman tells Irulan about plan99 while the guards' }] };
  });
  assert.ok(sent.includes('Scene99 ') && !sent.includes('Scene100') && !sent.includes('Scene150'));
  assert.deepEqual(out, { lines: ['Plan 97 is told.', 'Plan 99 is told.'], people: [{ name: 'Irulan', who: 'hears the plan' }], checked: true });
  const long = lastStretch(paragraphs.map((p) => p.repeat(3)), { from: 0, to: 150 });
  assert.ok(long.length <= RECAP_CHARS && long.includes('Scene149 ') && !long.includes('Scene0 '));
});

test('made-up quotes and people are dropped, and nothing is shown when too little is left', async () => {
  const text = paragraphs.slice(0, 100).join('\n');
  const got = readPreviously({ lines: [line(5), line(150), { text: 'No quote' }, null], people: [{ name: 'Alia', who: 'x', quote: line(5).quote }, { name: 'Irulan', who: 'y', quote: line(5).quote }, { name: 'irulan', who: 'z', quote: line(6).quote }] }, text);
  assert.deepEqual(got.map((g) => [g.name, g.text]), [[undefined, 'Plan 5 is told.'], ['Irulan', 'y']]);
  assert.deepEqual(readPreviously(null, text), []);
  const book = { record, paragraphs, wordToPara };
  await assert.rejects(makePreviously(target, book, async () => ({ lines: [line(150)] })), /couldn’t be checked/);
  await assert.rejects(makePreviously({ ...target, until: 70 }, book, async () => null), /isn’t enough/);
  // A second look that fails (a usage limit, say) does not lose the recap.
  const out = await makePreviously(target, book, async (_p, check) => { if (check) throw new Error('limit'); return { lines: [line(97), line(98)] }; });
  assert.equal(out.checked, false);
  assert.match(previouslyPrompt(target, 'T'), /never use, mention or hint/);
});
