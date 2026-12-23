// Which Library shelf a book stands on, and in what order. Free of React Native and storage imports so the Node test
// runner can exercise it (test/library-shelves.test.ts).

export type ShelfKey = 'listening' | 'new' | 'done';

/** The parts of a progress record that decide the shelf. Structural, so a storage `Progress` can be passed unchanged. */
type ShelfProgress = { finished?: boolean; updated: number };

export const SHELF_NAMES: Record<ShelfKey, string> = { listening: 'In progress', new: 'Want to listen', done: 'Finished' };

/**
 * Every book on exactly one shelf, worked out from its progress alone, so playing or finishing a book moves it
 * without anything being filed. In progress has the last one played first; the others keep the order given.
 */
export function sortShelves<T extends { id: number }>(books: T[], progress: Record<string, ShelfProgress | undefined>): Record<ShelfKey, T[]> {
  const out: Record<ShelfKey, T[]> = { listening: [], new: [], done: [] };
  for (const b of books) {
    const p = progress[b.id];
    out[!p ? 'new' : p.finished ? 'done' : 'listening'].push(b);
  }
  out.listening.sort((a, b) => progress[b.id]!.updated - progress[a.id]!.updated);
  return out;
}

/** The one line that stands for everything TorBox is still working on or has given up on, or '' when there is nothing. */
export function torboxLine(preparing: { title: string; progress?: number }[], unavailable: number): string {
  const bits: string[] = [];
  if (preparing.length === 1) {
    const [b] = preparing;
    bits.push(`Preparing ${b.title}${b.progress ? ` · ${Math.round(b.progress * 100)}%` : ''}`);
  } else if (preparing.length) bits.push(`Preparing ${preparing.length} books`);
  if (unavailable) bits.push(`${unavailable} unavailable in TorBox`);
  return bits.join(' · ');
}
