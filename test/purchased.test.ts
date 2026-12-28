import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPurchased, parsePurchased, restorePurchased } from '../src/purchased';
import { docEquals, emptyDoc, mergeDocs, parseDoc } from '../src/sync/merge';
import { replaceDoc } from '../src/backup';

const on = (updated: number) => ({ value: true, updated }), off = (updated: number) => ({ value: false, updated });

test('purchased: damaged entries are dropped, marks are not', () => {
  assert.deepEqual(parsePurchased({ AB: on(5), x: 'no', y: null, z: { value: true } }), { ab: on(5), z: on(0) });
  assert.deepEqual(parsePurchased(null), {});
  assert.ok(isPurchased({ ab: on(1) }, 'AB') && !isPurchased({ ab: off(1) }, 'ab') && !isPurchased({}, undefined));
});

test('purchased: the later choice wins on every device, and an older version leaves it alone', () => {
  const a = { ...emptyDoc(), purchased: { x: on(5), y: on(5) } }, b = { ...emptyDoc(), purchased: { x: off(7), y: off(3) } };
  assert.deepEqual(mergeDocs(a, b).purchased, { x: off(7), y: on(5) });
  assert.deepEqual(mergeDocs(b, a).purchased, mergeDocs(a, b).purchased);
  assert.deepEqual(mergeDocs(a, parseDoc({ v: 1 })).purchased, a.purchased);
  assert.ok(docEquals(parseDoc(JSON.parse(JSON.stringify(a))), a));
});

test('purchased: replacing everything from a backup loses no mark', () => {
  assert.deepEqual(restorePurchased({ a: on(1), b: off(2) }, { b: on(1), c: off(1) }, 9), { a: on(1), b: on(9) });
  assert.deepEqual(replaceDoc({ ...emptyDoc(), purchased: { a: on(1) } }, emptyDoc(), 9).purchased, { a: on(1) });
});
