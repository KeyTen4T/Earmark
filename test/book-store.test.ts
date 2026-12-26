import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookStore, type KeyValue } from '../src/book-store';

type Fake = KeyValue & { data: Map<string, string>; failGet?: (key: string) => Error | undefined; failSet?: (key: string) => boolean; most: number };
function fake(start: Record<string, unknown> = {}): Fake {
  const data = new Map(Object.entries(start).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const size = () => [...data.values()].reduce((n, v) => n + v.length, 0);
  const kv: Fake = {
    data, most: size(),
    async getItem(k) { const e = kv.failGet?.(k); if (e) throw e; return data.get(k) ?? null; },
    async setItem(k, v) { if (kv.failSet?.(k)) throw new Error('database or disk is full'); data.set(k, v); kv.most = Math.max(kv.most, size()); },
    async removeItem(k) { data.delete(k); },
    async getAllKeys() { return [...data.keys()]; },
    async multiGet(keys) { return Promise.all(keys.map(async (k) => [k, await kv.getItem(k)] as const)); },
  };
  return kv;
}
const store = (kv: KeyValue, bad: string[] = []) => bookStore<{ n: number | string }>(kv, 'readalong', async (k) => { bad.push(k); });

test('book store: the old map is taken apart once, and nothing else is touched', async () => {
  const kv = fake({ readalong: { AA: { n: 1 }, bb: { n: 2 } }, readalong_pending: { x: 1 }, 'readalong_partial:aa': { n: 9 } });
  const s = store(kv);
  assert.deepEqual(await s.get('aa'), { n: 1 });
  assert.deepEqual(await s.all(), { aa: { n: 1 }, bb: { n: 2 } });
  assert.deepEqual([...kv.data.keys()].sort(), ['readalong:aa', 'readalong:bb', 'readalong_partial:aa', 'readalong_pending']);
});

test('book store: moving never holds everything twice', async () => {
  const all = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`h${i}`, { n: 'x'.repeat(1000) }]));
  const kv = fake({ readalong: all });
  const before = kv.most;
  assert.equal(Object.keys(await store(kv).all()).length, 10);
  assert.ok(kv.most < before * 1.2, `${kv.most} against ${before}`);
});

test('book store: a move cut short goes on where it stopped, and newer records win', async () => {
  const kv = fake({ readalong: { aa: { n: 1 }, bb: { n: 2 }, cc: { n: 3 } } });
  kv.failSet = (k) => k === 'readalong:bb';
  const s = store(kv);
  await assert.rejects(s.all());
  await assert.rejects(s.remove('cc'), 'a removal must not be undone by the rest of the move');
  kv.failSet = undefined;
  kv.data.set('readalong:cc', JSON.stringify({ n: 33 }));
  assert.deepEqual(await s.all(), { aa: { n: 1 }, bb: { n: 2 }, cc: { n: 33 } });
  await s.remove('CC');
  assert.equal(await store(kv).get('cc'), null);
});

test('book store: a failed read rejects instead of looking empty; a map too big to read is given up', async () => {
  const kv = fake({ readalong: { aa: { n: 1 } } });
  kv.failGet = () => new Error('disk I/O error');
  const s = store(kv);
  await assert.rejects(s.all());
  kv.failGet = undefined;
  assert.deepEqual(await s.all(), { aa: { n: 1 } });

  const big = fake({ readalong: { aa: { n: 1 } } });
  big.failGet = (k) => (k === 'readalong' ? new Error('Row too big to fit into CursorWindow requiredPos=0') : undefined);
  const b = store(big);
  assert.deepEqual(await b.all(), {});
  await b.set('BB', { n: 2 });
  assert.deepEqual(await b.all(), { bb: { n: 2 } });
});

test('book store: unreadable text is reported and costs only its own book', async () => {
  const bad: string[] = [];
  const kv = fake({ 'readalong:aa': '{oops', 'readalong:bb': { n: 2 } });
  assert.deepEqual(await store(kv, bad).all(), { bb: { n: 2 } });
  assert.deepEqual(bad, ['readalong:aa']);
  const map = fake({ readalong: '{oops' });
  assert.deepEqual(await store(map, bad).all(), {});
  assert.deepEqual(bad, ['readalong:aa', 'readalong']);
});
