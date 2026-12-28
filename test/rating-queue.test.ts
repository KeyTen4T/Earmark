import test from 'node:test';
import assert from 'node:assert/strict';
import { queueRating } from '../src/rating-queue';

const later = () => { let done!: () => void; const wait = new Promise<void>((r) => { done = r; }); return { wait, done }; };

test('rating queue: ratings for one book go one after another, and a waiting one is skipped by a newer tap', async () => {
  const sent: string[] = [];
  const block = later();
  const send = async (id: number, rating: number | null) => { sent.push(`${id}:${rating}`); if (rating === 4) await block.wait; };
  const first = queueRating(101, 4, send);
  const second = queueRating(101, 3, send);
  const third = queueRating(101, 5, send);
  assert.deepEqual(sent, ['101:4']);
  assert.equal(await second, false); // replaced before it was sent
  block.done();
  assert.equal(await first, true);
  assert.equal(await third, true);
  assert.deepEqual(sent, ['101:4', '101:5']);
});

test('rating queue: different books do not wait for each other, and a failure does not block the next rating', async () => {
  const sent: string[] = [];
  const block = later();
  const slow = queueRating(102, 4, async (id, rating) => { sent.push(`${id}:${rating}`); await block.wait; throw new Error('no'); });
  const other = await queueRating(103, 5, async (id, rating) => { sent.push(`${id}:${rating}`); });
  assert.equal(other, true);
  const next = queueRating(102, 2, async (id, rating) => { sent.push(`${id}:${rating}`); });
  block.done();
  await assert.rejects(slow, /no/);
  assert.equal(await next, true);
  assert.deepEqual(sent, ['102:4', '103:5', '102:2']);
});
