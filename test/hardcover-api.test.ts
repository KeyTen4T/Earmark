import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hardcoverErrorMessage, hcLinksToSave, linksNeedingCatchUp, titlesPlausiblyMatch, authorsShareSurname,
  pickMatchingEdition, pickMatchingBook,
} from '../src/hardcover-api';

test('Hardcover error mapping covers auth, scopes, rate limits and GraphQL errors', () => {
  assert.equal(hardcoverErrorMessage(429, null), 'Hardcover rate limit reached; try again in a minute');
  assert.equal(hardcoverErrorMessage(401, { errors: [{ message: 'x' }] }), 'Hardcover rejected the token (it may have expired)');
  assert.equal(hardcoverErrorMessage(403, { error: 'insufficient_scope', scope: 'read:library' }),
    'Your Hardcover token is missing the read:library permission; create a token with read:library and write:library');
  assert.equal(hardcoverErrorMessage(403, { error: 'other' }), 'Hardcover rejected the token');
  assert.equal(hardcoverErrorMessage(200, { errors: [{ message: 'Bad input' }] }), 'Bad input');
  assert.equal(hardcoverErrorMessage(200, { errors: ['request_exceeds_capacity'], message: 'busy' }), 'request_exceeds_capacity');
  assert.equal(hardcoverErrorMessage(200, { data: { me: { id: 1 } } }), null);
  assert.equal(hardcoverErrorMessage(500, null), null);
});

test('Hardcover catch-up chooses only unfinished links whose local progress is finished', () => {
  const links: Record<string, { userBookId: number; finished?: boolean }> = {
    '10': { userBookId: 1, finished: false },
    '11': { userBookId: 2, finished: true },
    '12': { userBookId: 3 },
    '13': { userBookId: 4 },
    bad: { userBookId: 5 },
  };
  const progress: Record<string, { finished?: boolean }> = {
    '10': { finished: true },
    '11': { finished: true },
    '12': { finished: false },
    '13': {},
    bad: { finished: true },
  };
  assert.deepEqual(linksNeedingCatchUp(links, progress).map((x) => [x.torrentId, x.link.userBookId]), [[10, 1]]);

  // A link's finished flag already true means the catch-up has nothing to do.
  assert.deepEqual(linksNeedingCatchUp({ '10': { finished: true } }, { '10': { finished: true } }), []);
  assert.deepEqual(linksNeedingCatchUp({ '10': { finished: false } }, {}), []);
});

test('saving Hardcover links stamps only added, changed or removed ones', () => {
  const link = (over: Record<string, unknown> = {}) => ({
    bookId: 1, title: 'Dune', authors: ['Frank Herbert'], userBookId: 2, hash: 'AA'.repeat(20), ...over,
  });
  const before = { '1': link(), '2': link({ userBookId: 3, hash: 'BB'.repeat(20) }) };
  // Same values in another key order, with the hash in another case: nothing changed.
  const reordered = { hash: 'aa'.repeat(20), userBookId: 2, authors: ['Frank Herbert'], title: 'Dune', bookId: 1 };
  let out = hcLinksToSave(before, { '1': reordered, '2': link({ userBookId: 3, hash: 'bb'.repeat(20) }) });
  assert.deepEqual(out.changedHashes, []);
  assert.deepEqual(out.next, {
    '1': link({ hash: 'aa'.repeat(20) }),
    '2': link({ userBookId: 3, hash: 'bb'.repeat(20) }),
  });

  // A changed field stamps only that link's hash.
  out = hcLinksToSave(before, { '1': link(), '2': link({ userBookId: 3, hash: 'bb'.repeat(20), readId: 9 }) });
  assert.deepEqual(out.changedHashes, ['bb'.repeat(20)]);

  // Removing a link stamps its old hash; adding one stamps its hash.
  out = hcLinksToSave(before, { '1': link() });
  assert.deepEqual(out.changedHashes, ['bb'.repeat(20)]);
  out = hcLinksToSave({}, { '1': link() });
  assert.deepEqual(out.changedHashes, ['aa'.repeat(20)]);

  // An older link without a hash still saves, and unchanged stamps nothing.
  const older = { bookId: 1, title: 'Dune', authors: [], userBookId: 2 };
  out = hcLinksToSave({ '5': older }, { '5': { userBookId: 2, authors: [], title: 'Dune', bookId: 1 } });
  assert.deepEqual(out.changedHashes, []);
  assert.deepEqual(out.next['5'], older);
});

test('Hardcover title matching accepts the same book and rejects a wrong edition', () => {
  assert.equal(titlesPlausiblyMatch('Dune Messiah', 'Dune Messiah (Unabridged)'), true);
  assert.equal(titlesPlausiblyMatch('DUNE: Messiah!', 'dune messiah unabridged'), true);
  assert.equal(titlesPlausiblyMatch('Dune', 'Dune Messiah'), false);
  assert.equal(titlesPlausiblyMatch('Dune Messiah', 'Dune'), false);
  assert.equal(titlesPlausiblyMatch('Dune', 'Dune: Book One in the Dune Chronicles'), true);
  assert.equal(titlesPlausiblyMatch('Project Hail Mary', 'Project Hail Mary: A Novel'), true);
  assert.equal(titlesPlausiblyMatch('The Martian', 'Martian'), true);
  assert.equal(titlesPlausiblyMatch('Children of Dune', 'Dune'), false);
  assert.equal(titlesPlausiblyMatch("Frank Herbert's Dune Saga Collection", 'Chapterhouse: Dune'), false);
  assert.equal(titlesPlausiblyMatch('The Quiet Machine', 'Glass Harbor'), false);
  assert.equal(titlesPlausiblyMatch('', 'Dune'), false);
});

test('Hardcover edition and search picking require a matching title and shared surname', () => {
  const editions = [
    { id: 1, title: 'Chapterhouse: Dune', audio_seconds: 60120 },
    { id: 2, title: 'Dune Messiah (Unabridged)', audio_seconds: 30000 },
  ];
  assert.equal(pickMatchingEdition('Dune Messiah', editions)?.id, 2);
  assert.equal(pickMatchingEdition('Glass Harbor', editions), undefined);
  assert.equal(pickMatchingEdition('Frank Herbert\'s Dune Saga Collection', editions), undefined);

  assert.equal(authorsShareSurname('Frank Herbert', ['Brian Herbert', 'Kevin J. Anderson']), true);
  assert.equal(authorsShareSurname('Ada Vance', ['Cy Marsh']), false);
  const books = [
    { id: 1, title: 'Chapterhouse: Dune', authors: ['Frank Herbert'] },
    { id: 2, title: 'Dune Messiah', authors: ['Frank Herbert'] },
    { id: 3, title: 'Dune Messiah', authors: ['Someone Else'] },
  ];
  assert.equal(pickMatchingBook('Dune Messiah', 'Frank Herbert', books)?.id, 2);
  assert.equal(pickMatchingBook('Dune', 'Frank Herbert', [{ id: 11, title: 'Dune Messiah', authors: ['Frank Herbert'] }, { id: 12, title: 'Dune', authors: ['Frank Herbert'] }])?.id, 12);
  assert.equal(pickMatchingBook('Dune Messiah', undefined, books), undefined);
  assert.equal(pickMatchingBook('Dune Messiah', 'Ada Vance', books), undefined);
});
