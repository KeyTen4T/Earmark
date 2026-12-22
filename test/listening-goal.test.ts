import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goalHours, goalProgress, newerGoal, parseGoal, MAX_GOAL_HOURS } from '../src/listening-goal';
import type { ListeningLog } from '../src/listening-log';
import { emptyDoc, mergeDocs, parseDoc } from '../src/sync/merge';
import { replaceDoc } from '../src/backup';

const at = (day: number, hour = 12) => new Date(2026, 5, day, hour).getTime(); // 15 June 2026 is a Monday
const H = 3600;

test('goal: adds real time over devices and books, Monday to Sunday only', () => {
  const log: ListeningLog = {
    phone: { '2026-06-14': { '1': { book: 9 * H, wall: 9 * H } }, '2026-06-15': { '1': { book: 2 * H, wall: H } } },
    tv: { '2026-06-17': { '1': { book: H, wall: H / 2 }, '2': { book: H, wall: H / 2 } } },
  };
  const p = goalProgress(log, 5, at(17))!;
  assert.equal(p.done, 2 * H);
  assert.equal(p.text, '2 h of 5 h');
  assert.equal(p.fraction, 0.4);
  assert.equal(p.met, false);
  assert.equal(p.detail, '3 h to go, about 36 min a day until Sunday');
  assert.equal(goalProgress(log, 5, at(21, 23))!.done, 2 * H); // still the same week late on Sunday
  assert.equal(goalProgress(log, 5, at(22, 0))!.done, 0); // a new one on Monday
});

test('goal: reached only when it really is, and never past a full bar', () => {
  const day = (wall: number): ListeningLog => ({ a: { '2026-06-21': { '1': { book: wall, wall } } } });
  const almost = goalProgress(day(3 * H - 20), 3, at(21))!;
  assert.equal(almost.met, false);
  assert.equal(almost.text, '2 h 59 min of 3 h');
  assert.equal(almost.detail, '1 min to go, and today is the last day');
  assert.equal(goalProgress(day(3 * H), 3, at(21))!.met, true);
  assert.equal(goalProgress(day(9 * H), 3, at(21))!.fraction, 1);
});

test('goal: none set, and junk values', () => {
  assert.equal(goalProgress({}, 0, at(17)), null);
  assert.equal(goalHours(-2), 0);
  assert.equal(goalHours(NaN), 0);
  assert.equal(goalHours(0.2), 1);
  assert.equal(goalHours(1e9), MAX_GOAL_HOURS);
  for (const bad of [undefined, null, 5, 'x', {}, { value: '5', updated: 1 }]) assert.deepEqual(parseGoal(bad), { value: 0, updated: 0 });
});

test('goal: sync keeps the later change, including a removal, in either order', () => {
  const old = { value: 5, updated: 10 }, removed = { value: 0, updated: 20 };
  assert.deepEqual(newerGoal(old, removed), removed);
  const a = { ...emptyDoc(), listeningGoal: old }, b = { ...emptyDoc(), listeningGoal: removed };
  assert.deepEqual(mergeDocs(a, b).listeningGoal, removed);
  assert.deepEqual(mergeDocs(b, a).listeningGoal, removed);
  // A document from a version without goals never clears one.
  assert.deepEqual(mergeDocs(a, parseDoc({ v: 1 })).listeningGoal, old);
  assert.deepEqual(parseDoc(JSON.parse(JSON.stringify(a))).listeningGoal, old);
});

test('goal: restoring a backup brings its goal back, but one made before goals leaves yours', () => {
  const device = { ...emptyDoc(), listeningGoal: { value: 5, updated: 10 } };
  assert.deepEqual(replaceDoc(device, { ...emptyDoc(), listeningGoal: { value: 2, updated: 4 } }, 99).listeningGoal, { value: 2, updated: 99 });
  assert.deepEqual(replaceDoc(device, emptyDoc(), 99).listeningGoal, { value: 5, updated: 10 });
});
