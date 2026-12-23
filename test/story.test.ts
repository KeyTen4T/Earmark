import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWordIndex } from '../src/readalong/anchors';
import type { TextTarget } from '../src/previously';
import { chapterParts, firstMet, makeChapterStory, PART_CHARS, storyChapters, storyPlace, withChapter, type StoryFile } from '../src/story';

// 200 paragraphs of 20 words, one word a second; chapters of 40 paragraphs (800 s).
const paragraphs = Array.from({ length: 200 }, (_, i) => `Scene${i} opens and the old steersman tells Irulan about plan${i} while the guards wait outside the gate of house${i}.`);
paragraphs[50] = 'Then Duncan Idaho opens the door and the old steersman tells him about plan50 while the guards wait outside the house.';
const wordToPara = buildWordIndex(paragraphs);
const per = wordToPara.length / 200;
const word = (i: number) => wordToPara.indexOf(i);
const anchors = (a: number, b: number) => Array.from({ length: b - a }, (_, k) => [word(a + k) - word(a), a + k, word(a + k)]);
const one: any = { epub: {}, timing: 2, files: [{ id: 1, duration: 200 * per, anchors: anchors(0, 200) }] };
const text = { record: one, paragraphs, wordToPara };
const marks = [0, 1, 2, 3, 4].map((i) => ({ title: `Chapter ${i + 1}`, start: word(i * 40) }));
const files: StoryFile[] = [{ id: 1, index: 0, name: 'Dune', chapters: marks }];
const target = (until: number | null): TextTarget => ({ kind: 'text', key: 't', label: 'x', title: 'Dune', fromFile: 1, toFile: 1, until });
const line = (i: number) => ({ text: `Plan ${i} is told.`, quote: `about plan${i} while the guards wait outside the` });

test('only chapters that end before the spot count as heard', () => {
  const at = (until: number | null) => storyChapters(target(until), text, files);
  const mid = at(word(100));
  assert.deepEqual(mid.chapters.map((c) => c.heard), [true, true, false, false, false]);
  assert.equal(mid.here, 'Chapter 3');
  assert.deepEqual([mid.chapters[1].from, mid.chapters[1].to], [40, 80]);
  // Just over the line the timing is too loose to be sure.
  assert.deepEqual(at(word(80) + 20).chapters.map((c) => c.heard), [true, false, false, false, false]);
  assert.deepEqual(at(30).chapters.filter((c) => c.heard), []);
  const all = at(null);
  assert.ok(all.chapters.every((c) => c.heard) && all.here === null);
});

test('the story ends at the spot, or before a jump ahead', () => {
  const now = { index: 1, position: 500 }, before = { index: 1, position: 100 }, after = { index: 2, position: 10 };
  assert.equal(storyPlace(now, null, null), now);
  assert.equal(storyPlace(now, before, null), before);
  assert.equal(storyPlace(now, after, null), now);
  assert.equal(storyPlace(now, before, after), after);
});

test('files as chapters: the one being heard and later ones stay out', () => {
  const record: any = { epub: {}, timing: 2, files: [0, 1, 2].map((i) => ({ id: i + 1, duration: 40 * per, anchors: anchors(i * 40, i * 40 + 40) })) };
  const list: StoryFile[] = [0, 1, 2].map((i) => ({ id: i + 1, index: i, name: `Part ${i + 1}`, chapters: null }));
  const r = storyChapters({ ...target(400), toFile: 2 }, { record, paragraphs, wordToPara }, list);
  assert.deepEqual(r.chapters.map((c) => [c.name, c.heard]), [['Part 1', true], ['Part 2', false]]);
  assert.equal(r.here, 'Part 2');
  assert.equal(storyChapters(target(400), text, [{ ...files[0], chapters: null }]).divided, false);
});

test('nothing past the chapter is sent, and an unheard chapter is never sent at all', async () => {
  const sent: string[] = [];
  const ask = async (p: string, check: boolean) => {
    if (check) return { lines: [{ n: 1, ok: true }, { n: 2, ok: false }] };
    sent.push(p);
    return { lines: [line(41), line(45), { text: 'Made up.', quote: 'these words are nowhere in the book at all' }], people: [{ name: 'Duncan Idaho' }, { name: 'Irulan' }, { name: 'Paul' }] };
  };
  const { chapters } = storyChapters(target(word(100)), text, files);
  const out = await makeChapterStory(target(word(100)), text, chapters[1], ask);
  assert.ok(sent.length === 1 && sent[0].includes('Scene40 ') && sent[0].includes('Scene79 ') && !sent[0].includes('Scene80 ') && !sent[0].includes('Scene39 '));
  // Irulan was there from the start, and Paul is not in the text.
  assert.deepEqual(out, { lines: ['Plan 41 is told.'], people: [{ name: 'Duncan Idaho', para: 50 }] });
  assert.equal(await makeChapterStory(target(word(100)), text, chapters[2], ask), null);
  assert.equal(sent.length, 1);
});

test('nothing unchecked is kept, and a refusal is passed on', async () => {
  const { chapters } = storyChapters(target(null), text, files);
  assert.equal(await makeChapterStory(target(null), text, chapters[1], async (_p, check) => (check ? null : { lines: [line(41)] })), null);
  await assert.rejects(makeChapterStory(target(null), text, chapters[1], async (_p, check) => { if (check) throw new Error('limit'); return { lines: [line(41)] }; }), /limit/);
});

test('somebody met before under another name is not new', () => {
  const p = ['Old Harker sat down.', 'Nothing.', 'Jonathan Harker stood up.'];
  assert.deepEqual(firstMet([{ people: [{ name: 'Jonathan Harker', also: ['Harker'] }] }], p, { from: 2, to: 3 }, 0), []);
  assert.deepEqual(firstMet([{ people: [{ name: 'Jonathan Harker' }] }], p, { from: 2, to: 3 }, 0), [{ name: 'Jonathan Harker', para: 2 }]);
});

test('a long chapter is cut into even parts, and a huge one is sampled', () => {
  const p = Array.from({ length: 1000 }, () => 'x'.repeat(200));
  const parts = chapterParts(p, { from: 0, to: 100 });
  assert.equal(parts.length, 2);
  assert.ok(Math.abs(parts[0].length - parts[1].length) < 500 && parts[0].length < PART_CHARS);
  assert.equal(chapterParts(p, { from: 0, to: 1000 }).length, 8);
});

test('another edition starts afresh, and only the latest books are kept', () => {
  const s = { lines: ['a'], people: [] };
  let all = withChapter({}, 'h', 'sha1', 'k1', s, 1);
  all = withChapter(all, 'h', 'sha1', 'k2', s, 2);
  assert.deepEqual(Object.keys(all.h.chapters), ['k1', 'k2']);
  assert.deepEqual(Object.keys(withChapter(all, 'h', 'other', 'k3', s, 3).h.chapters), ['k3']);
  for (let i = 0; i < 25; i++) all = withChapter(all, `b${i}`, 'x', 'k', s, 10 + i);
  assert.ok(Object.keys(all).length === 20 && !all.h && !!all.b24);
});
