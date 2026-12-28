// Which Library shelf a book stands on, and in what order. Free of React Native and storage imports so the Node test
// runner can exercise it (test/library-shelves.test.ts).

import { isSetAside, type SetAside } from './set-aside';
import { debridName } from './debrid/service';

export type ShelfKey = 'listening' | 'device' | 'new' | 'done';

/** The parts of a progress record that decide the shelf. Structural, so a storage `Progress` can be passed unchanged. */
type ShelfProgress = { finished?: boolean; updated: number };

export const SHELF_NAMES: Record<ShelfKey, string> = { listening: 'In progress', device: 'On this device', new: 'Want to listen', done: 'Finished' };

/**
 * Every book on exactly one shelf, worked out from its progress alone, so playing or finishing a book moves it
 * without anything being filed. A started book that was put back stands first under Want to listen until it is played
 * again. One from this device that was never played has a shelf of its own. In progress has the last one played first; the others keep the order given.
 */
export function sortShelves<T extends { id: number; hash?: string; local?: boolean }>(books: T[], progress: Record<string, ShelfProgress | undefined>, setAside: SetAside = {}): Record<ShelfKey, T[]> {
  const asideAt = (b: T) => setAside[b.hash?.toLowerCase() ?? ''];
  const aside: T[] = [];
  const out: Record<ShelfKey, T[]> = { listening: [], device: [], new: [], done: [] };
  for (const b of books) {
    const p = progress[b.id];
    if (isSetAside(asideAt(b), p)) aside.push(b);
    else out[!p ? (b.local ? 'device' : 'new') : p.finished ? 'done' : 'listening'].push(b);
  }
  out.listening.sort((a, b) => progress[b.id]!.updated - progress[a.id]!.updated);
  out.new.unshift(...aside.sort((a, b) => asideAt(b) - asideAt(a)));
  return out;
}

/** The one line that stands for everything TorBox is still working on or has given up on, or '' when there is nothing. */
export function torboxLine(preparing: { title: string; progress?: number }[], unavailable: number): string {
  const bits: string[] = [];
  if (preparing.length === 1) {
    const [b] = preparing;
    bits.push(`Preparing ${b.title}${b.progress ? ` · ${Math.round(b.progress * 100)}%` : ''}`);
  } else if (preparing.length) bits.push(`Preparing ${preparing.length} books`);
  if (unavailable) bits.push(`${unavailable} unavailable in ${debridName()}`);
  return bits.join(' · ');
}
