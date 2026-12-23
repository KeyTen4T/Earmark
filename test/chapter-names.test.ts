import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tidyChapterNames as tidy, chapterNumbers, fmtLength, secondsPerByte, embeddedLengths, chapterRows, stripWeights } from '../src/chapter-names';

test('chapter-names: drops track numbers and the book title', () => {
  assert.deepEqual(tidy(['01 - Prologue', '02 - Chapter 2', '03 - The Salt Gate']), ['Prologue', 'Chapter 2', 'The Salt Gate']);
  assert.deepEqual(tidy(['Dune - 01 - Arrakis', 'Dune - 02 - Muad’Dib']), ['Arrakis', 'Muad’Dib']);
  assert.deepEqual(tidy(['Salt Road 01', 'Salt Road 02', 'Salt Road 10']), ['Chapter 1', 'Chapter 2', 'Chapter 10']);
  assert.deepEqual(tidy(['001', '002']), ['Chapter 1', 'Chapter 2']);
  assert.deepEqual(tidy(['1-01 Dawn', '1-02 Noon', '2-01 Dusk']), ['Dawn', 'Noon', 'Dusk']);
  assert.deepEqual(tidy(['Salt Road - chapter 01', 'Salt Road - chapter 02']), ['Chapter 1', 'Chapter 2']);
});

test('chapter-names: leaves alone what may be part of the name', () => {
  for (const list of [
    ['Chapter 1', 'Chapter 2', 'Chapter 3'],
    ['Part 1', 'Part 2'],
    ['1984', 'Animal Farm'],
    ['12 Rules', 'Beyond Order'],
    ['02 - B', '01 - A'],
    ['The Hobbit', 'The Two Towers'],
    ['05 - Whole Book'],
    [],
  ]) assert.deepEqual(tidy(list), list);
  assert.deepEqual(tidy(['1984', '2001', '2010']), ['1984', '2001', '2010']);
  assert.deepEqual(tidy(['Dune', 'Dune Messiah']), ['Dune', 'Dune Messiah']);
});

test('chapter-names: a number only beside names without one', () => {
  assert.deepEqual(chapterNumbers(['The Salt Gate', 'Dusk', 'Five Little Pigs', 'Chapter 4']), ['1', '2', '3', '']);
  // Most have their own, so the others get none: the place in the list would not agree with it.
  assert.deepEqual(chapterNumbers(['Prologue', 'One', 'Twelve', 'Twenty-one', 'Epilogue']), ['', '', '', '', '']);
  assert.deepEqual(chapterNumbers(['Prologue', 'Chapter One', 'Two: The Gate']), ['', '', '']);
});

test('chapter-names: the year before each title of a series goes', () => {
  assert.deepEqual(tidy(['1965 - Dune', '1969 - Dune Messiah']), ['Dune', 'Dune Messiah']);
  assert.deepEqual(tidy(['1965 - Dune', 'Dune Messiah']), ['1965 - Dune', 'Dune Messiah']);
});

test('chapter-names: lengths', () => {
  assert.equal(fmtLength(1500), '25 min');
  assert.equal(fmtLength(3900), '1 h 5 min');
  assert.equal(fmtLength(7200), '2 h');
  assert.equal(fmtLength(20), 'Under 1 min');
  assert.equal(fmtLength(0), '');
  assert.equal(fmtLength(null), '');
  assert.equal(secondsPerByte(1200, 600), 2);
  assert.equal(secondsPerByte(0, 600), null);
  assert.equal(secondsPerByte(1200, undefined), null);
  assert.deepEqual(embeddedLengths([0, 60, 200], 300), [60, 140, 100]);
  assert.deepEqual(embeddedLengths([0, 60], 0), [60, null]);
});

test('chapter-names: finished chapters fold', () => {
  const keys = (...a: [number, number, boolean]) => chapterRows(...a).map((r) => r.key);
  assert.deepEqual(keys(5, 3, false), ['fold', 'c3', 'c4']);
  assert.deepEqual(keys(5, 3, true), ['fold', 'c0', 'c1', 'c2', 'c3', 'c4']);
  assert.deepEqual(keys(3, 1, false), ['c0', 'c1', 'c2']);
  assert.deepEqual(keys(2, 0, false), ['c0', 'c1']);
  assert.deepEqual(keys(2, -1, false), ['c0', 'c1']);
});

test('chapter-names: pieces of the book strip', () => {
  assert.deepEqual(stripWeights([10, 30, 20]), [0.5, 1.5, 1]);
  assert.deepEqual(stripWeights([10, 30, null]), [0.5, 1.5, 1]);
  assert.deepEqual(stripWeights([0, 0]), [1, 1]);
  assert.equal(stripWeights([10]), null);
  assert.equal(stripWeights(Array(41).fill(5)), null);
  assert.equal(stripWeights(Array(40).fill(5))?.length, 40);
});
