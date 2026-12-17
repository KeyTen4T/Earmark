import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hardcoverErrorMessage, linksNeedingCatchUp } from '../src/hardcover-api';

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
