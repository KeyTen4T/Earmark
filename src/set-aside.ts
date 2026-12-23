// Books put back under Want to listen after being started: info-hash -> when. Free of React Native and storage imports
// so the Node test runner can exercise it (test/library-shelves.test.ts).
//
// Only the moment is kept, and the progress is left alone. So the place in the book survives, and playing it again,
// which stamps the progress later than that moment, brings it back to In progress with nothing to undo.

export type SetAside = Record<string, number>;

/** True while the book has not been played since it was put back. */
export function isSetAside(at: number | undefined, progress: { finished?: boolean; updated: number } | undefined): boolean {
  return !!at && !!progress && !progress.finished && at >= progress.updated;
}

/** Drops anything that is not a real time, so a hand-edited or damaged file does no harm. */
export function parseSetAside(raw: unknown): SetAside {
  const out: SetAside = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [hash, at] of Object.entries(raw)) if (typeof at === 'number' && Number.isFinite(at) && at > 0) out[hash.toLowerCase()] = at;
  return out;
}

/** The later moment wins for each book. */
export function mergeSetAside(a: SetAside, b: SetAside): SetAside {
  const out = { ...a };
  for (const [hash, at] of Object.entries(b)) out[hash] = Math.max(out[hash] ?? 0, at);
  return out;
}

/** For a backup's Replace, which stamps every progress record `now`: books still put back in the file stay so. */
export function restampSetAside(setAside: SetAside, progress: Record<string, { finished?: boolean; updated: number }>, now: number): SetAside {
  return Object.fromEntries(Object.entries(setAside).filter(([hash, at]) => isSetAside(at, progress[hash])).map(([hash]) => [hash, now]));
}
