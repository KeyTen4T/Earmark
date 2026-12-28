// After a book is sent to TorBox it can take a while to show up in the account's list (and a cached
// one is briefly listed as finished with no files, which the audiobook filter hides). Until it shows,
// the library is re-read on a short timer. Pure, so the Node tests can run it.

export const ADD_POLL_MS = 4_000;
/** How long to keep looking for a book whose hash is known. */
export const ADD_WAIT_MS = 3 * 60_000;
/** How long to keep re-reading after an add with no hash to look for (a pasted magnet or .torrent). */
export const ADD_BLIND_MS = 45_000;

export type Awaited = { hashes: string[]; until: number; blindUntil?: number };
export const NOT_WAITING: Awaited = { hashes: [], until: 0 };

/** Start (or extend) the wait for a book that was just added. */
export function awaitAdded(a: Awaited, hash: string | undefined, now: number): Awaited {
  const h = hash?.toLowerCase();
  if (!h) {
    const blindUntil = Math.max(a.blindUntil ?? 0, now + ADD_BLIND_MS);
    return { ...a, until: Math.max(a.until, blindUntil), blindUntil };
  }
  const hashes = !a.hashes.includes(h) ? [...a.hashes, h] : a.hashes;
  return { ...a, hashes, until: Math.max(a.until, now + ADD_WAIT_MS) };
}

/** Drop the books that have arrived; the wait ends when its time is up or every known one is listed. */
export function settleAwaited(a: Awaited, listed: (string | undefined)[], now: number): Awaited {
  if (now >= a.until) return NOT_WAITING;
  const have = new Set(listed.map((h) => h?.toLowerCase()));
  const hashes = a.hashes.filter((h) => !have.has(h));
  const pendingBlind = a.blindUntil ?? (a.hashes.length ? undefined : a.until);
  const blindUntil = pendingBlind !== undefined && now < pendingBlind ? pendingBlind : undefined;
  if (!hashes.length) {
    // Nothing known is left to look for; a blind add still keeps its own short wait.
    if (blindUntil === undefined) return NOT_WAITING;
    return { hashes: [], until: blindUntil, blindUntil };
  }
  return { hashes, until: a.until, ...(blindUntil !== undefined ? { blindUntil } : {}) };
}

export const stillWaiting = (a: Awaited, now: number): boolean => now < Math.max(a.until, a.blindUntil ?? 0);
