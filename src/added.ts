// Which search results were sent to the debrid service from Discover. One that has been in the library and is no longer
// there was removed, so it can be sent again. Pure, so the Node tests can run it.

/** 'adding' while it is being sent; then the torrent's hash, and whether the library has listed it yet. */
export type Sent = 'adding' | { hash?: string; seen: boolean };

/** Notes which ones the library lists. The same object when nothing changed. */
export function noteListed(sent: Record<string, Sent>, inLibrary: Set<string>): Record<string, Sent> {
  let next = sent;
  for (const [id, s] of Object.entries(sent)) {
    if (s === 'adding' || s.seen || !s.hash || !inLibrary.has(s.hash.toLowerCase())) continue;
    if (next === sent) next = { ...sent };
    next[id] = { ...s, seen: true };
  }
  return next;
}

/** What a result shows. One the library has not listed yet still counts as added: that can take a while. */
export function sentState(s: Sent | undefined, inLibrary: Set<string>): 'adding' | 'added' | undefined {
  if (!s || s === 'adding') return s;
  return !s.seen || (!!s.hash && inLibrary.has(s.hash.toLowerCase())) ? 'added' : undefined;
}
