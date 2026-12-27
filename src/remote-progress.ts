// The freshness rule for progress records arriving from sync. Pure, so the Node test runner can
// exercise it directly (test/remote-progress.test.ts).

/** The only thing the comparison needs from a progress record. */
type Stamped = { updated: number };

/**
 * Whether an incoming sync record should overwrite the one stored now. The player keeps saving
 * progress while a sync request is in flight, so by the time the remote records are applied the
 * local record for that book can already be newer; in that case the incoming record is skipped.
 * Equal stamps are applied, matching the merge's deterministic tie-break.
 */
export function shouldApplyRemoteProgress(local: Stamped | undefined, incoming: Stamped): boolean {
  return !local || local.updated <= incoming.updated;
}

/**
 * The same freshness rule for the stamped local records (meta entries, hidden books, wishlist,
 * read-along, synced settings and the EPUB search address). A local edit made while a sync request
 * is in flight has a newer stamp, so the older incoming value must not erase it. A missing local
 * stamp counts as 0, so any incoming record wins; equal stamps are applied.
 */
export function shouldApplyRemoteStamp(localStamp: number | undefined, incoming: number): boolean {
  return localStamp === undefined || localStamp <= incoming;
}

/**
 * The stamp for details filled in automatically. On a book nobody has edited here it is the lowest one, so a
 * guess made before the first sync never beats what was chosen on another device.
 */
export const autoStamp = (current: number | undefined, now: number): number => ((current ?? 0) <= 1 ? 1 : now);
