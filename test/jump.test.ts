import test from 'node:test';
import assert from 'node:assert/strict';
import { FAR, KEPT, SETTLED, jumpOver, noteJump } from '../src/player/jump';

const at = (position: number, index = 0) => ({ index, position });

test('a long move or another chapter offers the way back, one skip does not', () => {
  assert.equal(noteJump(null, 1, at(1000), at(1030), 0)!.offer, false);
  assert.equal(noteJump(null, 1, at(1000), at(1000 + FAR), 0)!.offer, false);
  const j = noteJump(null, 1, at(1000), at(2000), 0)!;
  assert.deepEqual([j.offer, j.position, j.ahead], [true, 1000, false]);
  assert.equal(noteJump(null, 1, at(5), at(0, 1), 0)!.offer, true);
  assert.equal(noteJump(null, 1, at(5), at(5), 0), null);
});

test('a run of moves keeps the first spot, and coming back by hand ends the offer', () => {
  let j = noteJump(null, 1, at(1000), at(1030), 0);
  j = noteJump(j, 1, at(1031), at(1061), 1);
  j = noteJump(j, 1, at(1062), at(1092), 2)!; // three skips add up
  assert.deepEqual([j.offer, j.position], [true, 1000]);
  j = noteJump(j, 1, at(1100), at(0, 3), 10)!;
  assert.deepEqual([j.index, j.position], [0, 1000]);
  assert.equal(noteJump(j, 1, at(9, 3), at(1010), 19)!.offer, false);
});

test('small skips never become an offer just by listening on', () => {
  const j = noteJump(null, 1, at(1000), at(1030), 0)!;
  assert.equal(j.offer, false);
});

test('once settled, a new jump starts from there and a skip leaves the old offer alone', () => {
  const j = noteJump(null, 1, at(1000), at(3000), 0)!;
  assert.equal(noteJump(j, 1, at(3000 + SETTLED), at(3015 + SETTLED), SETTLED), j);
  assert.equal(noteJump(j, 1, at(3000 + SETTLED), at(9000), SETTLED)!.position, 3000 + SETTLED);
  assert.equal(noteJump(j, 2, at(50), at(900), 1)!.position, 50); // another book
});

test('the offer ends after a while, or when playback reaches the spot again', () => {
  const on = noteJump(null, 1, at(1000), at(3000), 0)!;
  assert.equal(jumpOver(on, at(3000 + KEPT), KEPT), false);
  assert.equal(jumpOver(on, at(3001 + KEPT), KEPT + 1), true);
  const back = noteJump(null, 1, at(1000), at(900), 0)!;
  assert.equal(jumpOver(back, at(999), 99), false);
  assert.equal(jumpOver(back, at(1000), 100), true);
});
