import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepSame, packLibrary, unpackLibrary } from '../src/library-copy';
import { chapterList, chapterTitle, isReady, looksLikeAudiobook } from '../src/torbox';

const book = { id: 5, name: 'Dune', hash: 'ab', size: 9, download_finished: true, download_present: true, progress: 1, download_speed: 3, files: [
  { id: 1, name: 'Dune/02.mp3', short_name: '02.mp3', size: 4, mimetype: 'audio/mpeg' }, { id: 2, name: 'Dune/01', short_name: 'One', size: 5, mimetype: 'audio/mpeg' }] };

test('the kept list plays and reads like the real one', () => {
  const [b] = unpackLibrary(packLibrary([book]));
  assert.ok(isReady(b) && looksLikeAudiobook(b));
  assert.deepEqual(chapterList(b).map((f) => [f.id, chapterTitle(f)]), chapterList(book).map((f) => [f.id, chapterTitle(f)]));
  assert.ok(!packLibrary([book])!.includes('"02.mp3"'));
});

test('a huge library is not kept, and damaged text is an empty list', () => {
  assert.equal(packLibrary(Array.from({ length: 9000 }, () => ({ ...book, name: 'x'.repeat(100) }))), null);
  assert.deepEqual(unpackLibrary('{oops'), []);
  assert.deepEqual(unpackLibrary(null), []);
  assert.deepEqual(unpackLibrary('[{"id":1}]'), []);
});

test('the same data keeps its identity', () => {
  const a = { x: [1] };
  assert.equal(keepSame(a, { x: [1] }), a);
  assert.notEqual(keepSame(a, { x: [2] }), a);
});
