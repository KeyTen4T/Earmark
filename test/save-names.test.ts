import test from 'node:test';
import assert from 'node:assert/strict';
import { distinct, fileName, folderName, safeName } from '../src/downloads/save-names';

test('save names: nothing a file system refuses is left', () => {
  assert.equal(safeName('What: If? <1/2>'), 'What If 1 2');
  assert.equal(safeName('  ...  '), 'Book');
  assert.equal(safeName('Vol. 1.'), 'Vol. 1');
  assert.equal(safeName('../../etc'), 'etc');
  assert.equal(Array.from(safeName('é'.repeat(300))).length, 120);
});

test('save names: a file keeps its own name and ending', () => {
  assert.equal(fileName('Some Release [x]/CD 1/01 - Start.mp3'), '01 - Start.mp3');
  assert.equal(fileName(`${'a'.repeat(300)}.m4b`), `${'a'.repeat(120)}.m4b`);
  assert.equal(folderName('Dune', 'Frank Herbert'), 'Frank Herbert - Dune');
  assert.equal(folderName('Dune'), 'Dune');
});

test('save names: two alike do not replace each other', () => {
  assert.deepEqual(distinct(['01.mp3', '01.MP3', '01.mp3', '02.mp3']), ['01.mp3', '01 (2).MP3', '01 (3).mp3', '02.mp3']);
});

test('save names: a long name in Japanese still fits a file system, which counts bytes', () => {
  const size = (s: string) => new TextEncoder().encode(s).length;
  assert.ok(size(folderName('日'.repeat(150), '本'.repeat(20))) <= 240);
  const file = fileName(`${'日'.repeat(150)}.m4b`);
  assert.ok(size(file) <= 250 && file.endsWith('日.m4b'));
  assert.ok(size(fileName(`${'😀'.repeat(100)}.mp3`)) <= 250);
});
