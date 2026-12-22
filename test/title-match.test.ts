import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSameBook, matchTitle, cleanCatalogTitle, dedupeCandidates } from '../src/title-match';

test('title-match: accepts a title and author that both appear in the name', () => {
  assert.deepEqual(
    matchTitle('Andy Weir - Project Hail Mary [Unabridged] [MP3 64kbps]', [{ title: 'Project Hail Mary', author: 'Andy Weir' }]),
    { title: 'Project Hail Mary', author: 'Andy Weir' },
  );
  assert.deepEqual(
    matchTitle('Dune.Frank.Herbert.Audiobook.mp3', [{ title: 'Dune', author: 'Frank Herbert' }]),
    { title: 'Dune', author: 'Frank Herbert' },
  );
  assert.deepEqual(
    matchTitle('The Hobbit - J R R Tolkien', [{ title: 'The Hobbit', author: 'J.R.R. Tolkien' }]),
    { title: 'The Hobbit', author: 'J.R.R. Tolkien' },
  );
});

test('title-match: rejects a different book by the same author', () => {
  assert.equal(matchTitle('Dune Frank Herbert Audiobook', [{ title: 'Dune Messiah', author: 'Frank Herbert' }]), undefined);
});

test('title-match: rejects a candidate by a different author', () => {
  assert.equal(matchTitle('Dune - Frank Herbert', [{ title: 'Dune', author: 'Kevin J. Anderson' }]), undefined);
});

test('title-match: prefers the longest accepted title and needs no author for a clear name', () => {
  assert.deepEqual(
    matchTitle('The Hobbit - J R R Tolkien', [{ title: 'The Hobbit', author: 'J.R.R. Tolkien' }, { title: 'Hobbit', author: 'J.R.R. Tolkien' }]),
    { title: 'The Hobbit', author: 'J.R.R. Tolkien' },
  );
  assert.deepEqual(matchTitle('The.Hobbit.1937.Audiobook.MP3', [{ title: 'The Hobbit' }]), { title: 'The Hobbit' });
});

test('title-match: returns undefined when nothing passes', () => {
  assert.equal(matchTitle('Some Unknown Recording', [{ title: 'An Entirely Different Book', author: 'Nobody Here' }]), undefined);
});

test('title-match: a series name or a sibling is not the book', () => {
  const dune = { title: 'Dune', author: 'Frank Herbert' };
  assert.equal(matchTitle('Dune Messiah - Frank Herbert', [dune]), undefined);
  assert.equal(matchTitle('Frank Herbert - Dune 2', [dune]), undefined);
  assert.equal(matchTitle('Harry Potter - Opus 5 1ch Encode', [{ title: "Harry Potter and the Sorcerer's Stone", author: 'J.K. Rowling' }]), undefined);
  assert.equal(matchTitle('Harry Potter - Opus 5 1ch Encode', [{ title: 'Harry Potter', author: 'J.K. Rowling' }]), undefined);
  assert.equal(matchTitle('Dune Messiah - Frank Herbert', [dune, { title: 'Dune Messiah', author: 'Frank Herbert' }])?.title, 'Dune Messiah');
});

test('title-match: finds the title among narrator, series, year and track number', () => {
  const m = (n: string, title: string, author: string) => matchTitle(n, [{ title, author }])?.title;
  assert.equal(m('Frank Herbert-Dune-Read by George Guidall', 'Dune (Unabridged)', 'Frank Herbert'), 'Dune');
  assert.equal(m('Brandon Sanderson - The Stormlight Archive 1 - The Way of Kings', 'The Way of Kings: The Stormlight Archive, Book 1 (Unabridged)', 'Brandon Sanderson'), 'The Way of Kings');
  assert.equal(m('01 Dune (1965) - Frank Herbert', 'Dune', 'Frank Herbert'), 'Dune');
  assert.equal(m('George Orwell - 1984', '1984', 'George Orwell'), '1984');
  assert.equal(m('Spider-Man - Jane Doe', 'Spider-Man', 'Jane Doe'), 'Spider-Man');
  assert.equal(m('Good Omens - Neil Gaiman', 'Good Omens', 'Neil Gaiman & Terry Pratchett'), 'Good Omens');
});

test('title-match: the surname must be there besides the title, and extra fields pass through', () => {
  assert.equal(matchTitle('The King', [{ title: 'The King', author: 'Stephen King' }]), undefined);
  assert.deepEqual(matchTitle('Andy Weir - Artemis', [{ title: 'Artemis: A Novel', author: 'Andy Weir', cover: 'c' }]),
    { title: 'Artemis', author: 'Andy Weir', cover: 'c' });
});

test('cleanCatalogTitle keeps real subtitles', () => {
  assert.equal(cleanCatalogTitle('Dune: House Atreides (Unabridged)'), 'Dune: House Atreides');
  assert.equal(cleanCatalogTitle('Sapiens: A Brief History of Humankind'), 'Sapiens: A Brief History of Humankind');
  assert.equal(cleanCatalogTitle('The Book Thief'), 'The Book Thief');
});

test('dedupeCandidates keeps the first of each title and author', () => {
  const out = dedupeCandidates([
    { title: 'Project Hail Mary (Unabridged)', author: 'Andy Weir', n: 1 },
    { title: 'project hail mary', author: 'andy weir', n: 2 },
    { title: 'Project Hail Mary', author: 'Nobody', n: 3 },
  ]);
  assert.deepEqual(out.map((c) => c.n), [1, 3]);
});

test('isSameBook wants the same title, and a shared surname when the author is known', () => {
  assert.equal(isSameBook({ title: 'My Own Recording' }, { title: "Written in My Own Heart's Blood", author: 'Diana Gabaldon' }), false);
  assert.equal(isSameBook({ title: 'Harry Potter' }, { title: "Harry Potter and the Philosopher's Stone", author: 'J. K. Rowling' }), false);
  assert.equal(isSameBook({ title: 'Dune', author: 'Frank Herbert' }, { title: 'Dune', author: 'Frank Herbert' }), true);
  assert.equal(isSameBook({ title: 'The Hobbit', author: 'J R R Tolkien' }, { title: 'Hobbit (Unabridged)', author: 'J.R.R. Tolkien, Alan Lee' }), true);
  assert.equal(isSameBook({ title: 'Legacy', author: 'Greg Bear' }, { title: 'Legacy', author: 'Nora Roberts' }), false);
  assert.equal(isSameBook({ title: 'Project Hail Mary' }, { title: 'Project Hail Mary', author: 'Andy Weir' }), true); // no author to go by
  assert.equal(isSameBook({ title: '' }, { title: '' }), false);
});
