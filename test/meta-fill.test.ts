import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverQuery, fillOnlyMissing } from '../src/meta-fill';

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
