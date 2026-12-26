// The days of a month laid out in weeks, for picking when a book was finished. Pure (test/calendar.test.ts).

export type Month = { year: number; month: number }; // month 0-11
export const monthOf = (ms: number): Month => { const d = new Date(ms); return { year: d.getFullYear(), month: d.getMonth() }; };

/** Weeks from Sunday, with null where a day belongs to another month. */
export function monthWeeks({ year, month }: Month): (number | null)[][] {
  const first = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

/** Moves by whole months, stopping at the month `now` is in and at January 1970. */
export function shiftMonth(m: Month, by: number, now: number): Month {
  const last = monthOf(now);
  const n = Math.max(1970 * 12, Math.min(last.year * 12 + last.month, m.year * 12 + m.month + by));
  return { year: Math.floor(n / 12), month: n % 12 };
}

/** Noon, so the day stays the same in nearby time zones and over a clock change; null for a day still to come or a time at or before 1970. */
export function dayTime(m: Month, day: number, now: number): number | null {
  if (new Date(m.year, m.month, day).getTime() > now) return null;
  const at = Math.min(now, new Date(m.year, m.month, day, 12).getTime());
  return at > 0 ? at : null;
}
