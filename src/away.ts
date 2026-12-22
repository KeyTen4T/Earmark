// Coming back to a book after days away: when to offer "Previously on…". Pure, with a tiny in-memory
// store, because the player learns about the gap and a bar on the player screen shows it.

/** Shorter breaks than this need no recap. */
export const AWAY_MS = 2 * 24 * 3600_000;
/** The offer goes away by itself: someone still listening after this has found the thread. */
export const OFFER_MS = 10 * 60_000;

export type Away = { bookId: number; days: number; at: number };

/** The gap since a book was last played, when it is long enough and there is something to recap. */
export function awayFrom(bookId: number, saved: { updated: number; position: number; chapterIndex: number; finished?: boolean } | undefined, now: number): Away | null {
  if (!saved || saved.finished || !(saved.updated > 0) || (saved.chapterIndex === 0 && saved.position < 300)) return null;
  const gap = now - saved.updated;
  return gap >= AWAY_MS ? { bookId, days: Math.floor(gap / (24 * 3600_000)), at: now } : null;
}

export function awayText(days: number): string {
  if (days < 14) return `${days} days`;
  if (days < 60) return `${Math.floor(days / 7)} weeks`;
  if (days < 365) return `${Math.floor(days / 30)} months`;
  return 'over a year';
}

let away: Away | null = null;
const listeners = new Set<() => void>();
export const getAway = () => away;
export const onAway = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export function setAway(a: Away | null) { away = a; listeners.forEach((l) => l()); }
/** A book was opened: a new gap replaces the offer; opening the same book again keeps it. */
export function noteOpened(bookId: number, a: Away | null) {
  if (a || away?.bookId !== bookId) setAway(a);
}
