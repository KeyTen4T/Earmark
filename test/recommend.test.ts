import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, isKnownBook, noKeyPick, tasteHistory } from '../src/recommend';

test('recommend: tasteHistory includes listening and finished books, gone books and read-elsewhere', () => {
  const out = tasteHistory({
    library: [
      { hash: 'h1', title: 'Dune', author: 'Frank Herbert', status: 'finished', percent: 100 },
      { hash: 'h2', title: 'Mistborn', author: 'Brandon Sanderson', status: 'listening', percent: 42 },
      { hash: 'h3', title: 'Unstarted', author: 'Someone Else', status: 'not started', percent: 0 },
      { hash: 'h4', title: 'Dune Messiah', author: 'Frank Herbert', status: 'finished', percent: 100 },
    ],
    meta: {
      h1: { title: 'Dune', author: 'Frank Herbert', rating: 4.5, finishedAt: 100 },
      h2: { title: 'Mistborn', author: 'Brandon Sanderson' },
      h3: {},
      h4: { title: 'Dune Messiah', author: 'Frank Herbert', finished: true },
      hgone: { title: 'The Gone Book', author: 'Ada Vance', finishedAt: 200, rating: 5 },
      hlegacy: { title: 'Legacy Gone', author: 'Bo Stone', finished: true },
    },
    readElsewhere: [
      { title: 'Elsewhere Book', author: 'Cy Marsh', rating: 3.5 },
      { title: 'Dune (Unabridged)', author: 'Frank Herbert', rating: 5 }, // duplicate of Dune
      { title: 'Dune', author: 'Another Author', rating: 4 }, // same title, different author
    ],
  });
  assert.deepEqual(out.map((h) => [h.title, h.status, h.percent, h.rating]), [
    ['Dune', 'finished', undefined, 4.5],
    ['Mistborn', 'listening', 42, undefined],
    ['Dune Messiah', 'finished', undefined, undefined],
    ['The Gone Book', 'finished', undefined, 5],
    ['Legacy Gone', 'finished', undefined, undefined],
    ['Elsewhere Book', 'finished', undefined, 3.5],
    ['Dune', 'finished', undefined, 4],
  ]);
});

test('recommend: a known book excludes same title and author but keeps a sequel and another author', () => {
  const dune = [{ title: 'Dune', author: 'Frank Herbert' }];
  assert.equal(isKnownBook({ title: 'Dune', author: 'Frank Herbert' }, dune), true);
  assert.equal(isKnownBook({ title: 'Dune (Unabridged)', author: 'Frank Herbert' }, dune), true);
  assert.equal(isKnownBook({ title: 'Dune Messiah', author: 'Frank Herbert' }, dune), false);
  assert.equal(isKnownBook({ title: 'Dune', author: 'Ada Vance' }, dune), false);
  // A missing author leaves the title to decide.
  assert.equal(isKnownBook({ title: 'Dune' }, dune), true);
  assert.equal(isKnownBook({ title: 'Dune Messiah' }, dune), false);
  // Another book by the same author is still a different book.
  assert.equal(isKnownBook({ title: 'Children of Dune', author: 'Frank Herbert' }, dune), false);
});

test('recommend: no-key pick prefers authors of loved or unrated finished/listening books', () => {
  const history = [
    { title: 'Dune', author: 'Frank Herbert', status: 'finished' as const, rating: 4.5 },
    { title: 'Mistborn', author: 'Brandon Sanderson', status: 'listening' as const, percent: 40 },
    { title: 'Low Rated', author: 'Ada Vance', status: 'finished' as const, rating: 2 },
  ];
  const candidates = [
    { id: 'a', title: 'A', author: 'Ada Vance' },
    { id: 'b', title: 'B', author: 'Brian Herbert' },
    { id: 'c', title: 'C', author: 'Brandon Sanderson' },
  ];
  assert.equal(noKeyPick(candidates, history, () => 0)?.id, 'b');
  assert.equal(noKeyPick(candidates, history, () => 0.99)?.id, 'c');

  // A rating below 4 does not earn the preference; with no preferred author, pick from all at random.
  const lowOnly = [
    { id: 'x', title: 'X', author: 'Ada Vance' },
    { id: 'y', title: 'Y', author: 'Someone Else' },
  ];
  assert.equal(noKeyPick(lowOnly, history, () => 0)?.id, 'x');
  assert.equal(noKeyPick(lowOnly, history, () => 0.99)?.id, 'y');
});

test('recommend: buildPrompt shows ratings and asks to favour loved books and avoid read/listening ones', () => {
  const prompt = buildPrompt([
    { title: 'Dune', author: 'Frank Herbert', status: 'finished', rating: 4.5 },
    { title: 'Mistborn', author: 'Brandon Sanderson', status: 'listening', percent: 42.4 },
    { title: 'Low', author: 'Ada Vance', status: 'finished', rating: 2 },
  ], [{ id: '1', title: 'Hyperion', author: 'Dan Simmons' }], []);
  assert.match(prompt, /- Dune by Frank Herbert \(finished, rated 4\.5\/5\)/);
  assert.match(prompt, /- Mistborn by Brandon Sanderson \(listening, 42% through\)/);
  assert.match(prompt, /Favour .*rated highly/);
  assert.match(prompt, /Never suggest a book they have finished or are listening to, nor another edition of one\./);
});
