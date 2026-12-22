import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyDetails, coverQuery, fillOnlyMissing, isParsedOnly, needsDetails } from '../src/meta-fill';

test('coverQuery strips brackets, release tags, years and separators', () => {
  assert.equal(
    coverQuery('Andy Weir - Project Hail Mary (2021) [Ray Porter] 64kbps'),
    'Andy Weir Project Hail Mary',
  );
  assert.equal(coverQuery('Dune - Frank Herbert - Audiobook - MP3 64kbps'), 'Dune Frank Herbert');
  assert.equal(coverQuery('The Hobbit - J.R.R. Tolkien (Unabridged) - read by Rob Inglis'), 'The Hobbit J R R Tolkien');
  assert.equal(coverQuery('Dune (Frank Herbert) [1965]'), 'Dune');
  assert.equal(coverQuery(''), '');
});

test('fillOnlyMissing fills all fields on a new record', () => {
  assert.deepEqual(
    fillOnlyMissing(undefined, { cover: 'https://c', title: 'Dune', author: 'Frank Herbert', coverChecked: 123 }),
    { cover: 'https://c', title: 'Dune', author: 'Frank Herbert', coverChecked: 123 },
  );
});

test('fillOnlyMissing keeps values the user or a sync already set', () => {
  const current = { cover: 'https://mine', title: 'My Title', author: 'My Author', finishedAt: 9, rating: 4 };
  const snapshot = { ...current };
  assert.deepEqual(
    fillOnlyMissing(current, { cover: 'https://lookup', title: 'Lookup', author: 'Lookup Author', coverChecked: 123 }),
    { ...current, coverChecked: 123 },
  );
  // The input record is not mutated.
  assert.deepEqual(current, snapshot);
});

test('fillOnlyMissing treats a removed cover as set, but fills empty title/author', () => {
  assert.deepEqual(
    fillOnlyMissing({ cover: '', title: '', author: '' }, { cover: 'https://lookup', title: 'Dune', author: 'Frank Herbert', coverChecked: 123 }),
    { cover: '', title: 'Dune', author: 'Frank Herbert', coverChecked: 123 },
  );
});

test('fillOnlyMissing leaves absent fields alone and keeps an existing coverChecked without a new one', () => {
  assert.deepEqual(fillOnlyMissing({ coverChecked: 1 }, {}), { coverChecked: 1 });
  assert.deepEqual(fillOnlyMissing(undefined, {}), {});
  assert.deepEqual(fillOnlyMissing({ title: 'Dune' }, { author: 'Frank Herbert' }), { title: 'Dune', author: 'Frank Herbert' });
});

const NAME = 'Frank Herbert-Dune-Read by George Guidall';
const HASH = 'a'.repeat(40);
const NOW = 1_800_000_000_000;
const AUTO = { title: 'Dune', author: 'Frank Herbert', cover: 'c', detailsSource: 'auto' as const, detailsChecked: NOW };

test('fillOnlyMissing leaves an author cleared beside a title alone, and a source only follows its title', () => {
  const user = { title: 'Mine', author: '', narrator: '', detailsSource: 'user' as const };
  assert.deepEqual(fillOnlyMissing(user, { title: 'Dune', author: 'X', narrator: 'Y', detailsSource: 'parsed' }), user);
  assert.deepEqual(fillOnlyMissing({}, { title: 'Dune', detailsSource: 'parsed' }), { title: 'Dune', detailsSource: 'parsed' });
});

test('needsDetails looks up untitled and parsed books, at most weekly', () => {
  assert.equal(needsDetails(NAME, HASH, undefined, NOW), true);
  assert.equal(needsDetails(NAME, HASH, { detailsChecked: NOW - 1000 }, NOW), false);
  assert.equal(needsDetails(NAME, HASH, { title: 'Dune', detailsSource: 'parsed' }, NOW), true);
  assert.equal(needsDetails(NAME, HASH, { title: 'Dune', detailsSource: 'parsed', detailsChecked: NOW - 8 * 86400_000 }, NOW), true);
  assert.equal(needsDetails(HASH, HASH, undefined, NOW), false); // no name yet
  for (const detailsSource of ['auto', 'discover', 'user'] as const) assert.equal(needsDetails(NAME, HASH, { title: 'Dune', detailsSource }, NOW), false);
  assert.equal(needsDetails(NAME, HASH, { title: 'Dune' }, NOW), false); // saved before sources existed
});

test('isParsedOnly: an edit synced by an older app is not mistaken for a parse', () => {
  assert.equal(isParsedOnly(NAME, { title: 'My Dune', detailsSource: 'parsed' }), false);
  // The tidied torrent name an earlier version saved on finishing may still be improved.
  assert.equal(isParsedOnly('Dune.Frank.Herbert.mp3', { title: 'Dune Frank Herbert' }), true);
  assert.equal(isParsedOnly('Dune.Frank.Herbert.mp3', { title: 'Dune Frank Herbert', author: 'Me' }), false);
});

test('applyDetails replaces a parse but never what someone chose', () => {
  assert.deepEqual(applyDetails(NAME, { title: 'Dune', detailsSource: 'parsed', rating: 4 }, AUTO), { ...AUTO, rating: 4 });
  for (const cur of [{ title: 'Mine', detailsSource: 'user' as const }, { title: 'Mine' }]) {
    assert.deepEqual(applyDetails(NAME, cur, AUTO), { ...cur, cover: 'c', detailsChecked: NOW });
  }
  assert.deepEqual(applyDetails(NAME, { author: 'Me', cover: '' }, AUTO), { ...AUTO, author: 'Me', cover: '' });
  assert.deepEqual(applyDetails(NAME, undefined, AUTO), AUTO);
});
