// The "Want to listen" books the Library lists under All and Not started. Free of React Native and storage imports so
// the Node test runner can exercise it (test/library-rows.test.ts).

import type { CatalogBook } from './catalog';
import { isKnownBook, type KnownBook } from './recommend';

/**
 * Saved books still to be added, in the order they were saved. One that is already in the library, being
 * prepared, or finished is left out: it has its own place there, and showing it twice would only confuse.
 */
export function savedNotStarted(saved: CatalogBook[], known: KnownBook[], query = ''): CatalogBook[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return saved.filter((b) => {
    const hay = `${b.title} ${b.author ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w)) && !isKnownBook(b, known);
  });
}

/** True when two saved lists hold the same books in the same order, so a reload changes nothing on screen. */
export function sameSaved(a: CatalogBook[], b: CatalogBook[]): boolean {
  return a.length === b.length && a.every((x, i) => x.id === b[i].id);
}
