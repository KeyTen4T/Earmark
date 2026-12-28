import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkWatched, nextCheckMs, watchAdded, UNLISTED_MS, GIVE_UP_MS } from '../src/ready-watch';
import type { TBTorrent } from '../src/torbox';

const book = (hash: string, state: Partial<TBTorrent> = {}): TBTorrent => ({
  id: 1, name: `Book ${hash}`, hash, size: 1, download_finished: false, download_present: false,
  progress: 0, download_state: 'downloading', files: null, ...state,
});
const ready = (hash: string, name = '') =>
  book(hash, { name, download_finished: true, download_present: true, download_state: 'downloaded', progress: 1 });

test('ready-watch: preparing then ready is told once', () => {
  const t0 = 1_000_000;
  const w = watchAdded({}, 'ABC', 'Dune', t0);
  const first = checkWatched(w, [book('abc', { name: 'Dune' })], t0 + 1000, true);
  assert.deepEqual(first.ready, []);
  assert.equal(first.next.abc?.seen, true);
  assert.equal(first.next.abc?.since, t0);
  const done = ready('ABC', 'Dune');
  const second = checkWatched(first.next, [done], t0 + 2000, true);
  assert.deepEqual(second.ready.map((b) => b.hash), ['ABC']);
  assert.deepEqual(second.next, {});
  // The same book listed as ready again says nothing more.
  const again = checkWatched(second.next, [done], t0 + 3000, false);
  assert.deepEqual(again.ready, []);
  assert.deepEqual(again.next, {});
});

test('ready-watch: one ready at first listing is told only when the app is closed', () => {
  const t0 = 1_000_000;
  const w = watchAdded({}, 'abc', 'Dune', t0);
  const done = ready('abc', 'Dune');
  const open = checkWatched(w, [done], t0 + 1000, true);
  assert.deepEqual(open.ready, []);
  assert.deepEqual(open.next, {});
  const closed = checkWatched(w, [done], t0 + 1000, false);
  assert.deepEqual(closed.ready.map((b) => b.hash), ['abc']);
  assert.deepEqual(closed.next, {});
});

test('ready-watch: a stuck or removed book is dropped silently', () => {
  const t0 = 1_000_000;
  const w = watchAdded({}, 'abc', 'Dune', t0);
  const stuck = book('abc', { download_state: 'expired' });
  const s = checkWatched(w, [stuck], t0 + 1000, false);
  assert.deepEqual(s.ready, []);
  assert.deepEqual(s.next, {});

  const seen = checkWatched(w, [book('abc')], t0 + 1000, true).next;
  assert.equal(seen.abc?.seen, true);
  const gone = checkWatched(seen, [], t0 + 2000, true);
  assert.deepEqual(gone.ready, []);
  assert.deepEqual(gone.next, {});
  const seenStuck = checkWatched(seen, [stuck], t0 + 2000, false);
  assert.deepEqual(seenStuck.ready, []);
  assert.deepEqual(seenStuck.next, {});
});

test('ready-watch: an unlisted new book is kept for UNLISTED_MS then dropped', () => {
  const t0 = 1_000_000;
  const w = watchAdded({}, 'abc', 'Dune', t0);
  const before = checkWatched(w, [], t0 + UNLISTED_MS - 1, true);
  assert.deepEqual(Object.keys(before.next), ['abc']);
  assert.equal(before.next.abc?.seen, undefined);
  assert.deepEqual(before.ready, []);
  const at = checkWatched(w, [], t0 + UNLISTED_MS, true);
  assert.deepEqual(at.ready, []);
  assert.deepEqual(at.next, {});
  const after = checkWatched(w, [], t0 + UNLISTED_MS + 1, false);
  assert.deepEqual(after.ready, []);
  assert.deepEqual(after.next, {});
});

test('ready-watch: nextCheckMs steps 5 minutes, 15 minutes, 1 hour, then null', () => {
  const now = 20 * 24 * 60 * 60_000;
  const at = (age: number) => ({ a: { name: 'A', since: now - age } });
  assert.equal(nextCheckMs({}, now), null);
  assert.equal(nextCheckMs(at(0), now), 5 * 60_000);
  assert.equal(nextCheckMs(at(59 * 60_000), now), 5 * 60_000);
  assert.equal(nextCheckMs(at(60 * 60_000), now), 15 * 60_000);
  assert.equal(nextCheckMs(at(23 * 60 * 60_000), now), 15 * 60_000);
  assert.equal(nextCheckMs(at(24 * 60 * 60_000), now), 60 * 60_000);
  assert.equal(nextCheckMs(at(GIVE_UP_MS - 1), now), 60 * 60_000);
  assert.equal(nextCheckMs(at(GIVE_UP_MS), now), null);
  assert.equal(nextCheckMs(at(GIVE_UP_MS + 1), now), null);
  assert.equal(nextCheckMs({ ...at(2 * 24 * 60 * 60_000), b: { name: 'B', since: now - 60_000 } }, now), 5 * 60_000);
  assert.equal(nextCheckMs({ a: { name: 'A', since: now - GIVE_UP_MS }, b: { name: 'B', since: now - 2 * 24 * 60 * 60_000 } }, now), 60 * 60_000);
});
