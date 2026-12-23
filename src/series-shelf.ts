// Puts each finished book of a series download on the Finished shelf by itself, as a "read elsewhere"
// entry: those already sync, take a rating and a cover, and can be removed for good.
import { chapterList, chapterTitle, type TBTorrent } from './torbox';
import { displayAuthor, displayTitle } from './book-name';
import { findCover } from './covers';
import { earmarkEntryId, type ReadElsewhere } from './reading-history';
import { addToShelf, finishedInSeries, seriesBooks, type SeriesBook } from './series-books';
import { bookFinishedAt } from './shelf';
import { addSeriesEntries, rateReadElsewhere, loadMeta, loadReadElsewhere, loadRemovedReadElsewhere, type BookMeta, type Progress } from './storage';

export type BookSeries = { title: string; author?: string; books: (SeriesBook & { id: string })[] };

/** The whole books inside a download, with their shelf ids, or null when it is one book. */
export function bookSeries(t: TBTorrent, meta: BookMeta = {}): BookSeries | null {
  const author = displayAuthor(t.name, meta);
  const books = seriesBooks(chapterList(t).map((f) => ({ id: f.id, name: chapterTitle(f), size: f.size })), author);
  return books && { title: displayTitle(t.name, meta), author, books: books.map((b) => ({ ...b, id: earmarkEntryId(b.title, author) })) };
}

const listeners = new Set<(list: ReadElsewhere[]) => void>();
/** Called with the new shelf whenever this module adds to it. */
export function onSeriesShelf(fn: (list: ReadElsewhere[]) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

// Bounded, so a book finished on a poor connection is still saved before the app is closed.
const quickCover = (e: ReadElsewhere) => Promise.race([
  findCover(e.title, e.author).catch(() => undefined),
  new Promise<undefined>((done) => setTimeout(done, 5000)),
]);

const adding = new Set<string>(); // an entry waiting for its cover must not be looked up twice

async function add(entries: ReadElsewhere[], live: boolean) {
  const [shelf, removed] = await Promise.all([loadReadElsewhere(), loadRemovedReadElsewhere()]);
  const wanted = new Set(addToShelf(shelf, removed, entries).fresh);
  const todo = entries.filter((e) => live || !adding.has(e.id));
  const fresh = todo.filter((e) => wanted.has(e.id));
  fresh.forEach((e) => adding.add(e.id));
  try {
    // The cover comes first, so the entry is written (and synced) once and whole.
    const covers = new Map(await Promise.all(fresh.map(async (e) => [e.id, await quickCover(e)] as const)));
    const list = await addSeriesEntries(todo.map((e) => ({ ...e, cover: covers.get(e.id) })), live);
    if (list) for (const fn of listeners) fn(list);
  } finally { fresh.forEach((e) => adding.delete(e.id)); }
}

/** The shelf changed in the player: shows it to the Library too. */
export const shareSeriesShelf = (list: ReadElsewhere[]) => { for (const fn of listeners) fn(list); };

/** Rates a book of a series. One that has just ended is still waiting for its cover, so it is given a while to appear. */
export async function rateSeriesBook(id: string, rating: number | undefined): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const list = await rateReadElsewhere(id, rating);
    if (list) { shareSeriesShelf(list); return; }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error('The book is not on the Finished shelf');
}

/** The player reached the end of a file: when that file is a whole book, it was finished now. */
export async function finishedSeriesFile(t: TBTorrent, fileId: number): Promise<void> {
  const finishedAt = Date.now();
  const series = bookSeries(t, (await loadMeta())[t.hash?.toLowerCase() ?? '']);
  const b = series?.books.find((x) => x.fileId === fileId);
  if (b) await add([{ id: b.id, source: 'earmark', title: b.title, author: series!.author, finishedAt }], true);
}

/** Books the listener is already past, e.g. from before this existed. Their dates are not known. */
export async function catchUpSeries(library: TBTorrent[], meta: Record<string, BookMeta>, progress: Record<string, Progress>): Promise<void> {
  const entries: ReadElsewhere[] = [];
  for (const t of library) {
    const m = meta[t.hash?.toLowerCase() ?? ''] ?? {};
    const p = progress[String(t.id)];
    if (!p && !m.finishedAt) continue;
    const series = bookSeries(t, m);
    if (!series) continue;
    for (const b of finishedInSeries(series.books, p, bookFinishedAt(m, p))) {
      entries.push({ id: earmarkEntryId(b.title, series.author), source: 'earmark', title: b.title, author: series.author, ...(b.finishedAt ? { finishedAt: b.finishedAt } : {}) });
    }
  }
  if (entries.length) await add(entries, false);
}
