import test from 'node:test';
import assert from 'node:assert/strict';
import { dayTime, monthWeeks, shiftMonth } from '../src/calendar';
import { readToDate } from '../src/hardcover-math';

const now = new Date(2026, 11, 23, 9).getTime();

test('a month is laid out in whole weeks from Sunday', () => {
  const feb = monthWeeks({ year: 2024, month: 1 }); // 1 Feb 2024 was a Thursday, in a leap year
  assert.deepEqual(feb[0], [null, null, null, null, 1, 2, 3]);
  assert.deepEqual(feb[4], [25, 26, 27, 28, 29, null, null]);
  assert.ok(feb.every((w) => w.length === 7));
  assert.equal(monthWeeks({ year: 2026, month: 1 }).length, 4); // starts on a Sunday, 28 days
});

test('months stop at the current one and January 1970, and a day to come or before 1970 cannot be picked', () => {
  assert.deepEqual(shiftMonth({ year: 2026, month: 0 }, -1, now), { year: 2025, month: 11 });
  assert.deepEqual(shiftMonth({ year: 2026, month: 5 }, 12, now), { year: 2026, month: 11 });
  assert.deepEqual(shiftMonth({ year: 1970, month: 0 }, -1, now), { year: 1970, month: 0 });
  assert.deepEqual(shiftMonth({ year: 1970, month: 5 }, -12, now), { year: 1970, month: 0 });
  assert.equal(dayTime({ year: 2026, month: 11 }, 24, now), null);
  assert.equal(dayTime({ year: 2026, month: 11 }, 23, now), now);
  assert.equal(new Date(dayTime({ year: 2024, month: 2 }, 5, now)!).getDate(), 5);
  assert.equal(dayTime({ year: 1969, month: 11 }, 31, now), null);
  assert.equal(dayTime({ year: 1970, month: 0 }, 1, now), new Date(1970, 0, 1, 12).getTime());
});

test('a picked date goes to the right read on Hardcover', () => {
  const r = (id: number, finished_at: string | null) => ({ id, finished_at });
  assert.equal(readToDate([r(1, '2024-03-05')], '2024-03-05', { edit: false }), null);
  assert.deepEqual(readToDate([r(1, '2020-01-01'), r(2, null)], '2024-03-05', { edit: false }), { update: 2 });
  assert.deepEqual(readToDate([r(1, '2020-01-01')], '2024-03-05', { edit: false }), 'insert');
  assert.deepEqual(readToDate([r(1, '2026-12-23')], '2024-03-05', { edit: true }), { update: 1 });
  assert.deepEqual(readToDate([r(1, '2020-01-01'), r(2, '2026-12-23')], '2024-03-05', { edit: true, was: '2026-12-23' }), { update: 2 });
  assert.deepEqual(readToDate([r(1, '2020-01-01'), r(2, '2021-01-01')], '2024-03-05', { edit: true }), 'insert');
  assert.deepEqual(readToDate([], '2024-03-05', { edit: true }), 'insert');
});
