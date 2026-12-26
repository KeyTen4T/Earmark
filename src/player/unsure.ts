// How a place is saved while it is not yet known whether another device is further on (the sync is slow or failing).
// It is saved, so nothing is lost if the app closes, but only just newer than the last place known here: anything
// really listened to elsewhere since then still wins. Pure (test/unsure.test.ts).

export type Unsure = {
  /** The time of the newest place this device knew of when it began to play. */
  newest: number;
  began: number;
  /** The player's count of seconds heard at that moment. */
  heard: number;
};

/** Listening on this long (book seconds) without an answer makes the place here the listener's own, as with no connection. */
export const OWN_AFTER = 180;
/** Pauses between further tries. The last one repeats. */
const RETRY_MS = [3_000, 5_000, 10_000, 20_000, 60_000];
const MAX_TRIES = 30;

/** The time a place is saved with until the answer comes. */
export const holdingStamp = (u: Unsure): number => u.newest + 1;

/**
 * Whether the place is the listener's own by now: listened on from for a while, or picked by hand. `movedAt` is the time
 * of the last move that went far; a small skip says nothing about where the book should be.
 */
export const isOwn = (u: Unsure, movedAt: number, heard: number): boolean => movedAt >= u.began || heard - u.heard >= OWN_AFTER;

/** How long to wait before try number `n` (from 0); null to stop trying until the book is played again. */
export const retryDelay = (n: number): number | null => (n >= MAX_TRIES ? null : RETRY_MS[Math.min(n, RETRY_MS.length - 1)]);
