// Which books the debrid service is still preparing, so the listener can be told when one is ready. Pure, so the Node
// tests can run it; the glue is in ./ready-source.ts.
import { isReady, isStuck, type TBTorrent } from './torbox';

/** By hash. `seen`: the account's list has shown it as being prepared; one just added can take a while to appear. */
export type Watched = Record<string, { name: string; since: number; seen?: boolean }>;

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** A book sent to the service that never showed up in the account. It can wait there for a free slot, unlisted. */
export const UNLISTED_MS = 3 * DAY;
/** After this long nobody is likely to share it any more: it stays watched while the app is open, but is not asked for. */
export const GIVE_UP_MS = 14 * DAY;

/** A book was just sent to the service. */
export function watchAdded(w: Watched, hash: string, name: string, now: number): Watched {
  const key = hash.toLowerCase();
  return w[key] ? w : { ...w, [key]: { name, since: now } };
}

/**
 * Compares the account's list with what was being prepared. `ready` are the ones to tell about: one that was ready the
 * first time it was listed is left out while the listener is looking (`open`), as they just added it themselves.
 */
export function checkWatched(w: Watched, books: TBTorrent[], now: number, open: boolean): { next: Watched; ready: TBTorrent[] } {
  const next: Watched = {};
  const ready: TBTorrent[] = [];
  const listed = new Set<string>();
  for (const b of books) {
    const key = b.hash?.toLowerCase();
    if (!key || listed.has(key)) continue;
    listed.add(key);
    const had = w[key];
    if (isReady(b)) { if (had && (had.seen || !open)) ready.push(b); }
    else if (!isStuck(b)) next[key] = { name: b.name, since: had?.since ?? now, seen: true };
  }
  for (const [key, had] of Object.entries(w)) {
    // Listed before and gone now: removed. Never listed: still on its way, for a while.
    if (!listed.has(key) && !had.seen && now - had.since < UNLISTED_MS) next[key] = had;
  }
  return { next, ready };
}

/** How long to wait before asking again while the app is closed, or null when there is nothing to ask about. */
export function nextCheckMs(w: Watched, now: number): number | null {
  const ages = Object.values(w).map((x) => now - x.since).filter((age) => age < GIVE_UP_MS);
  if (!ages.length) return null;
  const youngest = Math.min(...ages);
  return youngest < HOUR ? 5 * MIN : youngest < DAY ? 15 * MIN : HOUR;
}

/** Whether two of these say the same, so nothing needs writing. */
export const sameWatched = (a: Watched, b: Watched): boolean => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every((k) => b[k] && a[k].name === b[k].name && a[k].since === b[k].since && !!a[k].seen === !!b[k].seen);
};
