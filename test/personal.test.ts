import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PERSONAL_SOURCES, withPersonal } from '../src/scrapers/personal';
import { POST_SITE } from './post-site';

test('personal sources: none are ever committed', () => assert.deepEqual(PERSONAL_SOURCES, []));

test('personal sources: added once, after which they are the user’s to delete', () => {
  const mine = [{ ...POST_SITE, id: 'mine' }];
  assert.deepEqual(withPersonal(mine, [], [POST_SITE]).map((s) => s.id), ['mine', 'posts']);
  assert.equal(withPersonal(mine, ['posts'], [POST_SITE]), mine);
  assert.deepEqual(withPersonal([{ ...POST_SITE, name: 'Old' }], [], [POST_SITE]), [POST_SITE]);
  assert.equal(withPersonal(mine, [], []), mine);
});
