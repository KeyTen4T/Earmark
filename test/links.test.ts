import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLinks } from '../src/player/links';

test('a link asked for ahead is used once it is wanted, and only while it is young', async () => {
  let n = 0, t = 0;
  const links = createLinks(async () => `u${++n}`, () => t);
  links.warm('k', 1, 2);
  assert.deepEqual(await links.get('k', 1, 2), { url: 'u1', at: 0 });
  assert.equal((await links.get('k', 1, 3)).url, 'u2');
  assert.equal((await links.get('other', 1, 2)).url, 'u3');
  assert.equal((await links.get('k', 1, 2, true)).url, 'u4', 'after a failure a new one is asked for');
  assert.equal((await links.get('k', 1, 2)).url, 'u4');
  t = 61 * 60 * 1000;
  assert.deepEqual(await links.get('k', 1, 2), { url: 'u5', at: t });
});

test('a failed link is not kept', async () => {
  let fail = true;
  const links = createLinks(async () => { if (fail) throw new Error('no'); return 'ok'; });
  links.warm('k', 1, 1);
  await new Promise((r) => setTimeout(r, 0));
  fail = false;
  assert.equal((await links.get('k', 1, 1)).url, 'ok');
});
