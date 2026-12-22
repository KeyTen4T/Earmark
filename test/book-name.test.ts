import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBookName, parsedDetails, isBareHash, displayTitle, displayAuthor, magnetDisplayName, chapterLabel } from '../src/book-name';

const parse = (n: string) => { const { title, author, narrator } = parseBookName(n); return [title, author, narrator]; };

test('parseBookName splits author, title and narrator', () => {
  assert.deepEqual(parse('Frank Herbert-Dune-Read by George Guidall'), ['Dune', 'Frank Herbert', 'George Guidall']);
  assert.deepEqual(parse('Andy Weir - Project Hail Mary'), ['Project Hail Mary', 'Andy Weir', undefined]);
  assert.deepEqual(parse('Andy Weir - Project Hail Mary (2021) [Ray Porter] 64kbps'), ['Project Hail Mary', 'Andy Weir', 'Ray Porter']);
  assert.deepEqual(parse('The Lord of the Rings (Chapterized) - Narrated by Andy Serkis - J R R Tolkien'),
    ['The Lord of the Rings', 'J R R Tolkien', 'Andy Serkis']);
  assert.deepEqual(parse('The Hobbit - J.R.R. Tolkien (Unabridged) - read by Rob Inglis'), ['The Hobbit', 'J R R Tolkien', 'Rob Inglis']);
  assert.deepEqual(parse('Stephen King - The Stand'), ['The Stand', 'Stephen King', undefined]);
  assert.deepEqual(parse('Émile Zola - Germinal'), ['Germinal', 'Émile Zola', undefined]);
  assert.deepEqual(parse('Dune (read by Scott Brick)'), ['Dune', undefined, 'Scott Brick']);
});

test('parseBookName leaves the author out when it cannot tell', () => {
  assert.deepEqual(parse('Harry Potter - Opus 5.1ch Encode'), ['Harry Potter', undefined, undefined]);
  assert.deepEqual(parse('Harry Potter - Opus 5 1ch Encode').slice(1), [undefined, undefined]);
  // Both sides could be a person: nothing is claimed.
  assert.deepEqual(parse('Dune Messiah - Frank Herbert'), ['Dune Messiah - Frank Herbert', undefined, undefined]);
});

test('parseBookName keeps titles that look like noise', () => {
  assert.deepEqual(parse('George Orwell - 1984'), ['1984', 'George Orwell', undefined]);
  assert.deepEqual(parse('1984 - George Orwell (2013)'), ['1984', 'George Orwell', undefined]);
  assert.equal(parseBookName('1984').title, '1984');
  assert.equal(parseBookName('2001 A Space Odyssey').title, '2001 A Space Odyssey');
  assert.equal(parseBookName('Stereo Hearts').title, 'Stereo Hearts');
  assert.equal(parseBookName('Dune 1965').title, 'Dune');
  assert.equal(parseBookName('Spider-Man').title, 'Spider-Man');
});

test('parseBookName survives a hash and an empty string', () => {
  assert.deepEqual(parseBookName(''), { title: '', query: '' });
  assert.equal(parseBookName('a'.repeat(40)).title, 'a'.repeat(40));
});

test('parsedDetails marks its source and carries only what was found', () => {
  assert.deepEqual(parsedDetails('Andy Weir - Artemis'), { title: 'Artemis', author: 'Andy Weir', detailsSource: 'parsed' });
  assert.deepEqual(parsedDetails('Artemis.m4b'), { title: 'Artemis', detailsSource: 'parsed' });
});

test('isBareHash spots a torrent TorBox has no name for', () => {
  assert.equal(isBareHash('A'.repeat(40)), true);
  assert.equal(isBareHash('', 'x'), true);
  assert.equal(isBareHash('Dune', 'a'.repeat(40)), false);
});

test('displayTitle and displayAuthor use the saved details, then the parsed name', () => {
  const raw = 'Frank Herbert-Dune-Read by George Guidall';
  assert.equal(displayTitle(raw, { title: 'My Dune' }), 'My Dune');
  assert.equal(displayTitle(raw, { title: ' ' }), 'Dune');
  assert.equal(displayAuthor(raw, { author: 'F. Herbert' }), 'F. Herbert');
  assert.equal(displayAuthor(raw, {}), 'Frank Herbert');
  assert.equal(displayAuthor(raw), 'Frank Herbert');
  assert.equal(displayAuthor(raw, { author: '' }), undefined); // cleared by the user
});

test('magnetDisplayName decodes dn', () => {
  assert.equal(magnetDisplayName('magnet:?xt=urn:btih:abc&dn=Andy+Weir%20-%20Artemis&tr=x'), 'Andy Weir - Artemis');
  assert.equal(magnetDisplayName('magnet:?xt=urn:btih:abc&dn=100%'), '100%');
  assert.equal(magnetDisplayName('magnet:?xt=urn:btih:abc'), undefined);
});

test('chapterLabel counts', () => { assert.equal(chapterLabel(1), '1 chapter'); assert.equal(chapterLabel(2), '2 chapters'); });
