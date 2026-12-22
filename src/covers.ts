// Covers for library books: an automatic Open Library lookup for books that still have none once
// their details are known (details.ts brings one along when it finds the book), plus the sources the cover picker searches.
// Docs: https://openlibrary.org/dev/docs/api/search · https://performance-partners.apple.com/search-api
import type { TBTorrent } from './torbox';
import { BookMeta, fillMissingMeta } from './storage';
import { fetchWithTimeout } from './fetch-timeout';
import { getHcToken, searchBooks } from './hardcover';
import { coverQuery, needsDetails } from './meta-fill';
import { displayAuthor, displayTitle, isBareHash } from './book-name';
import { isSameBook } from './title-match';
export { coverQuery };

const RETRY_MS = 7 * 24 * 3600 * 1000; // re-try books with no match after a week
const inFlight = new Set<string>(); // the library refreshes often; don't look the same book up twice at once

async function getJSON(url: string) {
  const res = await fetchWithTimeout(url, { headers: { 'User-Agent': 'Earmark audiobook app' } }, 20_000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
const olCover = (id: number) => `https://covers.openlibrary.org/b/id/${id}-M.jpg`;

type OlDoc = { title?: string; author_name?: string[]; cover_i?: number };

async function lookup(query: string): Promise<OlDoc[]> {
  const json = await getJSON(`https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=10&fields=title,author_name,cover_i`);
  return (json.docs as OlDoc[] | undefined) ?? [];
}

// ---- Cover picker: several sources searched side by side ----

export type CoverOption = { uri: string; label?: string };
export type CoverSource = { name: string; search: (query: string) => Promise<CoverOption[]> };

/** Audiobook editions on Apple Books: square art, usually the actual audiobook cover. */
const apple: CoverSource = {
  name: 'Apple Books audiobooks',
  async search(q) {
    const json = await getJSON(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=audiobook&limit=18`);
    return (json.results ?? [])
      .filter((r: any) => r.artworkUrl100)
      .map((r: any) => ({ uri: String(r.artworkUrl100).replace(/\/\d+x\d+bb\./, '/600x600bb.'), label: r.collectionName }));
  },
};

/** Open Library: every edition of the best match (English first), then covers of other matching works. */
const openLibrary: CoverSource = {
  name: 'Open Library',
  async search(q) {
    const json = await getJSON(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=8&fields=key,title,cover_i`);
    const docs: { key?: string; title?: string; cover_i?: number }[] = json.docs ?? [];
    let editions: CoverOption[] = [];
    if (docs[0]?.key) {
      try {
        const ed = await getJSON(`https://openlibrary.org${docs[0].key}/editions.json?limit=100`);
        const english = (e: any) => !e.languages || e.languages.some((l: any) => l.key === '/languages/eng');
        editions = (ed.entries ?? [])
          .filter((e: any) => e.covers?.[0] > 0)
          .sort((a: any, b: any) => Number(english(b)) - Number(english(a)))
          .slice(0, 24)
          .map((e: any) => ({ uri: olCover(e.covers[0]), label: e.title }));
      } catch { /* the work-level covers below still help */ }
    }
    const works = docs.filter((d) => d.cover_i).map((d) => ({ uri: olCover(d.cover_i!), label: d.title }));
    return [...editions, ...works];
  },
};

/** Hardcover, only when the user has connected it in Settings. */
const hardcover: CoverSource = {
  name: 'Hardcover',
  async search(q) {
    if (!(await getHcToken())) return [];
    return (await searchBooks(q)).filter((b) => b.image).map((b) => ({ uri: b.image!, label: b.title }));
  },
};

export const COVER_SOURCES = [apple, openLibrary, hardcover];

/** The cover of exactly this book, or undefined. */
export async function findCover(title: string, author?: string): Promise<string | undefined> {
  const doc = (await lookup(coverQuery([title, author].filter(Boolean).join(' ')))).find((d) => d.cover_i && isSameBook({ title, author }, { title: d.title ?? '', author: d.author_name?.join(', ') }));
  return doc && olCover(doc.cover_i!);
}

/**
 * Looks up covers a few at a time. Results (including "no match") are saved so each book is only
 * searched once; onFound is called once with everything new. Only a result with the book's own title
 * and author counts: no cover is better than another book's. An existing cover is never overwritten.
 */
export async function fillMissingCovers(
  books: TBTorrent[], meta: Record<string, BookMeta>, onFound: (found: Record<string, BookMeta>) => void,
) {
  const now = Date.now();
  const todo = books.filter((b) => {
    const m = b.hash ? meta[b.hash.toLowerCase()] : undefined;
    if (!b.hash || inFlight.has(b.hash.toLowerCase())) return false;
    // cover === '' means the user removed it in the picker: leave it alone. A book whose details are
    // still to be looked up waits for those, so nothing is searched twice.
    if (!m?.title && isBareHash(b.name, b.hash)) return false; // nothing to search by yet
    return m?.cover === undefined && !(m?.coverChecked && now - m.coverChecked < RETRY_MS) && !needsDetails(b.name, b.hash, m, now);
  });
  if (!todo.length) return;
  todo.forEach((b) => inFlight.add(b.hash.toLowerCase()));

  const found: Record<string, BookMeta> = {};
  const queue = [...todo];
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let b = queue.shift(); b; b = queue.shift()) {
      const hash = b.hash.toLowerCase();
      const existing = meta[hash] ?? {};
      const book = { title: displayTitle(b.name, existing), author: displayAuthor(b.name, existing) };
      const q = coverQuery(`${book.title} ${book.author ?? ''}`);
      try {
        const docs = q ? await lookup(q) : [];
        const coverId = docs.find((d) => d.cover_i && d.title && isSameBook(book, { title: d.title, author: d.author_name?.join(', ') }))?.cover_i;
        // A lookup that found nothing waits a week before trying again.
        const entry: BookMeta = coverId ? { cover: olCover(coverId) } : { coverChecked: now };
        found[hash] = entry;
      } catch {
        // Network trouble: leave it unmarked so the next refresh tries again.
      }
    }
  }));
  try {
    if (Object.keys(found).length) onFound(await fillMissingMeta(found));
  } finally {
    todo.forEach((b) => inFlight.delete(b.hash.toLowerCase()));
  }
}
