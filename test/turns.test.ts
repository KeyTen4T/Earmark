import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTurns } from '../src/turns';

const later = () => { let done!: () => void; const wait = new Promise<void>((r) => { done = r; }); return { wait, done }; };

test('turns: a job waits for the one before it, and keeps the order asked for', async () => {
  const t = makeTurns<number>();
  const said: string[] = [];
  const a = later();
  const first = t.take(1, async () => { await a.wait; said.push('progress'); });
  const second = t.take(1, async () => { said.push('finished'); });
  const third = t.take(1, async () => { said.push('not finished'); });
  assert.equal(t.busy(1), true);
  await Promise.resolve();
  assert.deepEqual(said, []);
  a.done();
  await Promise.all([first, second, third]);
  assert.deepEqual(said, ['progress', 'finished', 'not finished']);
  await Promise.resolve();
  assert.equal(t.busy(1), false);
});

test('turns: keys do not wait for each other, and a failure does not block the next job', async () => {
  const t = makeTurns<number>();
  const a = later();
  const slow = t.take(1, async () => { await a.wait; throw new Error('no'); });
  assert.equal(await t.take(2, async () => 'other book'), 'other book');
  const next = t.take(1, async () => 'went through');
  a.done();
  await assert.rejects(slow, /no/);
  assert.equal(await next, 'went through');
});
