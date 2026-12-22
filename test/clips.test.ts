import test from 'node:test';
import assert from 'node:assert/strict';
import { clipFields, clipsByBook, clipsText, quoteBetween, sentences, showReturn, type Clip } from '../src/clips';
import { buildWordIndex } from '../src/readalong/anchors';
import { emptyDoc, mergeDocs, parseDoc } from '../src/sync/merge';
import { replaceDoc } from '../src/backup';

const clip = (id: string, over: Partial<Clip> = {}): Clip =>
  ({ id, hash: 'aa', fileId: 1, fileIndex: 0, position: 100, book: 'Dune', created: 1, ...over });

test('sentences keep the paragraph intact and do not break inside numbers', () => {
  const p = 'He paid 3.5 marks. “Run!” she said. Why?… Nobody knew';
  assert.equal(sentences(p).join(''), p);
  assert.deepEqual(sentences(p).map((s) => s.trim()), ['He paid 3.5 marks.', '“Run!”', 'she said.', 'Why?…', 'Nobody knew']);
  assert.deepEqual(sentences(''), []);
});

test('a quote is whole sentences, may cross a paragraph, and keeps its end when long', () => {
  const paras = ['One two three. Four five six. Seven eight.', 'Nine ten. Eleven twelve.'];
  const map = buildWordIndex(paras);
  assert.equal(quoteBetween(paras, map, 4, 4), 'Four five six.');
  assert.equal(quoteBetween(paras, map, 5, 8), 'Four five six. Seven eight. Nine ten.');
  assert.equal(quoteBetween(paras, map, 0, 0), 'One two three.');
  assert.equal(quoteBetween(paras, map, 11, 999), 'Eleven twelve.');
  assert.equal(quoteBetween([], [], 0, 5), '');
  const long = ['word '.repeat(300) + 'end.'];
  const q = quoteBetween(long, buildWordIndex(long), 0, 300);
  assert.ok(q.length <= 501 && q.startsWith('…') && q.endsWith('end.'));
});

test('clips group by book, newest book first, in listening order inside', () => {
  const g = clipsByBook([clip('a', { position: 50 }), clip('b', { hash: 'bb', book: 'Emma', created: 5 }), clip('c', { position: 10, created: 3 }), clip('d', { fileIndex: 1, position: 1 })]);
  assert.deepEqual(g.map((x) => [x.book, x.clips.map((c) => c.id)]), [['Emma', ['b']], ['Dune', ['c', 'a', 'd']]]);
  assert.equal(clipsText([clip('a', { author: 'Frank Herbert', chapter: 'One', quote: 'Fear is.', note: 'wow' })], (s) => `${s}s`),
    'Dune by Frank Herbert\n\nOne · 100s\n“Fear is.”\nNote: wow');
});

test('the way back shows until that spot is reached again', () => {
  const spot = { bookId: 1, index: 3, position: 500, ahead: true };
  assert.ok(showReturn(spot, { bookId: 1, index: 1, position: 900 }));
  assert.ok(!showReturn(spot, { bookId: 1, index: 3, position: 501 }));
  assert.ok(!showReturn(spot, { bookId: 2, index: 0, position: 0 }));
  assert.ok(showReturn({ ...spot, ahead: false }, { bookId: 1, index: 4, position: 0 }));
  assert.ok(!showReturn(null, { index: 0, position: 0 }));
});

test('clips sync: newest edit wins, a deletion survives, malformed ones are dropped', () => {
  const doc = (clips: any) => parseDoc({ v: 1, clips });
  const a = doc({ x: { value: clip('x', { note: 'old' }), updated: 5 }, y: { value: clip('y'), updated: 5 }, bad: { value: { id: 'bad' }, updated: 9 } });
  const b = doc({ x: { value: clip('x', { note: 'new' }), updated: 6 }, y: { value: null, updated: 7 }, z: { value: clip('z'), updated: 1 } });
  const m = mergeDocs(a, b);
  assert.deepEqual(m, mergeDocs(b, a));
  assert.equal(m.clips.x.value?.note, 'new');
  assert.equal(m.clips.y.value, null);
  assert.ok(m.clips.z.value && !('bad' in m.clips));
  assert.equal(clipFields({ ...clip('q'), position: NaN }), null);
  // An older gist or backup has no clips at all.
  assert.deepEqual(parseDoc({ v: 1 }).clips, {});
});

test('restoring a backup by Replace brings its clips back and removes the others', () => {
  const dev = { ...emptyDoc(), clips: { mine: { value: clip('mine'), updated: 3 } } };
  const out = replaceDoc(dev, { ...emptyDoc(), clips: { file: { value: clip('file'), updated: 1 } } }, 1000);
  assert.deepEqual(out.clips, { mine: { value: null, updated: 1000 }, file: { value: clip('file'), updated: 1000 } });
});
