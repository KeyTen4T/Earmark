// Which books are likely to be tapped next, so their links can be made ready. Pure.

type Placed = { updated?: number; finished?: boolean };

/** Books begun and not finished, the one listened to last first. `first` (the Continue card's) leads whatever its place says. */
export function likelyBooks<B extends { id: number }>(books: readonly B[], progress: Record<string, Placed | undefined>, first: number | undefined, max: number): B[] {
  const at = (b: B) => (b.id === first ? Infinity : progress[b.id]?.updated ?? 0);
  return books.filter((b) => b.id === first || (progress[b.id] && !progress[b.id]!.finished))
    .sort((a, b) => (at(a) === at(b) ? 0 : at(b) - at(a)))
    .slice(0, max);
}
