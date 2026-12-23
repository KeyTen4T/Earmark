// "Back to 21:05" after a jump: where the listener was before moving around the book. Pure, so the Node test
// runner covers it (test/jump.test.ts). Distances and ages are in book seconds; `heard` is the player's running
// count of seconds really played, so time spent paused does not count.

type Spot = { index: number; position: number };
/** `at`: `heard` at the latest move. `offer`: that move ended far enough away to offer the way back. */
export type Jump = Spot & { bookId: number; at: number; offer: boolean; ahead: boolean };

/** A move shorter than this, such as one press of a skip button, is not worth undoing. */
export const FAR = 60;
/** Listening this long after a move means the listener settled there; until then moves count as one search. */
export const SETTLED = 60;
/** The offer goes away after this much listening. */
export const KEPT = 300;

const far = (a: Spot, b: Spot) => a.index !== b.index || Math.abs(a.position - b.position) > FAR;
const later = (a: Spot, b: Spot) => a.index > b.index || (a.index === b.index && a.position > b.position);

/** The state after the listener moved. A run of moves keeps the spot it began at. */
export function noteJump(prev: Jump | null, bookId: number, from: Spot, to: Spot, heard: number): Jump | null {
  if (from.index === to.index && from.position === to.position) return prev;
  const mine = prev?.bookId === bookId ? prev : null;
  const searching = !!mine && heard - mine.at < SETTLED;
  // A small skip long after a jump must not take that jump's way back away.
  if (mine?.offer && !searching && !far(from, to)) return mine;
  const start = searching ? mine! : from;
  return { bookId, index: start.index, position: start.position, at: heard, offer: far(start, to), ahead: later(start, to) };
}

/** Whether the way back has served its time: listened on for a while, or played up to the spot again. */
export const jumpOver = (j: Jump, now: Spot, heard: number) => heard - j.at > KEPT || (j.ahead && !later(j, now));
