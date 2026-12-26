// Stream links, asked for ahead of time. A link takes a third of a second or more to make, and it is known early which
// one comes next (the book on the Continue card, the next file), so it can be waiting when play is tapped. Pure.

export type StreamLink = { url: string; at: number };
type Fetch = (token: string, torrentId: number, fileId: number) => Promise<string>;

/** A link this old is asked for again: the services let them run out after a few hours. */
export const LINK_TTL_MS = 2 * 60 * 60 * 1000;
/** One that was fetched ahead is only used while it still has a good while to go. */
const WARM_TTL_MS = 60 * 60 * 1000;
const MAX = 20;

export function createLinks(fetchUrl: Fetch, now: () => number = Date.now) {
  const kept = new Map<string, { at: number; link: Promise<StreamLink> }>();
  const keyOf = (token: string, t: number, f: number) => `${token}|${t}|${f}`;

  const ask = (key: string, token: string, t: number, f: number): Promise<StreamLink> => {
    const at = now();
    const link = fetchUrl(token, t, f).then((url) => ({ url, at }));
    const entry = { at, link };
    kept.delete(key);
    kept.set(key, entry);
    if (kept.size > MAX) kept.delete(kept.keys().next().value!);
    link.catch(() => { if (kept.get(key) === entry) kept.delete(key); }); // a failure is not kept
    return link;
  };

  return {
    /** A link to play now. `fresh` skips one that is waiting: it may be the very one that failed. */
    get(token: string, torrentId: number, fileId: number, fresh = false): Promise<StreamLink> {
      const key = keyOf(token, torrentId, fileId);
      const hit = fresh ? undefined : kept.get(key);
      return hit && now() - hit.at < WARM_TTL_MS ? hit.link : ask(key, token, torrentId, fileId);
    },
    /** Has a link ready for later. Never throws. */
    warm(token: string, torrentId: number, fileId: number): void {
      void this.get(token, torrentId, fileId).catch(() => {});
    },
  };
}
