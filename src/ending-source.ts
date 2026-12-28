// The ending waiting to be seen, and what its page needs from the device. The rules are in ending.ts.
import type { CatalogBook } from './catalog';
import { displayAuthor, displayTitle } from './book-name';
import type { Clip } from './clips';
import { daysListened, pickNext, type Ending } from './ending';
import { getHcToken, setUserBookRating } from './hardcover';
import { sortShelves } from './library-shelves';
import { savedNotStarted } from './saved-books';
import { queueRating } from './rating-queue';
import { rateSeriesBook } from './series-shelf';
import { findNextInSeries } from './next-in-series-source';
import { loadClips, loadEnding, loadHiddenBooks, loadListeningLog, loadMeta, loadProgress, loadReadElsewhere, loadSetAside, loadWishlist, saveEnding, saveMeta, type BookMeta } from './storage';
import { isReady, type TBTorrent } from './torbox';
import { sameBook } from './year-review';
import { loadYearReview } from './year-review-source';

let ending: Ending | null = null;
let touched = false;
const listeners = new Set<() => void>();
export const getEnding = () => ending;
export const onEnding = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
/** Kept in storage too: a book that ended overnight is still there to be looked at in the morning. */
export function setEnding(e: Ending | null) {
  touched = true;
  ending = e;
  listeners.forEach((l) => l());
  void saveEnding(e).catch(() => {});
}
/** The one from before the app was closed, unless something has happened since. */
export async function restoreEnding() {
  const saved = await loadEnding();
  if (touched || !saved) return;
  ending = saved;
  listeners.forEach((l) => l());
}

export type NextUp = { title: string; author?: string; cover?: string; sameAuthor: boolean; inSeries?: boolean; book?: TBTorrent; saved?: CatalogBook };
export type EndingDetails = { rating?: number; days: number | null; nth: number; clips: Clip[]; next: NextUp | null };

export async function endingDetails(e: Ending, library: TBTorrent[]): Promise<EndingDetails> {
  const [log, meta, clips, elsewhere, review] = await Promise.all([
    loadListeningLog(), loadMeta(), loadClips(), loadReadElsewhere(),
    loadYearReview(library, new Date(e.at).getFullYear()),
  ]);
  const own = meta[e.hash] ?? {};
  // The finish may still be on its way to storage, so the book counts itself when it is not there yet.
  const nth = review.finished.length + (review.finished.some((b) => sameBook(b, e)) ? 0 : 1);
  return {
    rating: e.entryId ? elsewhere.find((x) => x.id === e.entryId)?.rating : own.rating,
    // The log is kept per download, so it can't say how long one book of a series took.
    days: e.entryId ? null : daysListened(log, [...new Set([...(own.torrentIds ?? []), e.bookId])], e.length),
    nth,
    clips: clips.filter((c) => c.hash === e.hash && (!e.entryId || c.fileId === e.fileId)).sort((a, b) => a.fileIndex - b.fileIndex || a.position - b.position),
    next: null,
  };
}

/** The next book to offer for an ending; the online series lookup can take a while. */
export async function endingNext(e: Ending, library: TBTorrent[]): Promise<NextUp | null> {
  const [meta, progress, elsewhere, aside, hidden, wishlist] = await Promise.all([
    loadMeta(), loadProgress(), loadReadElsewhere(), loadSetAside(), loadHiddenBooks(), loadWishlist(),
  ]);
  const metaOf = (b: TBTorrent): BookMeta => meta[b.hash?.toLowerCase() ?? ''] ?? {};
  const hiddenSet = new Set(hidden.map((h) => h.toLowerCase()));
  const shown = library.filter((b) => b.id !== e.bookId && isReady(b) && !hiddenSet.has(b.hash?.toLowerCase() ?? ''));
  const waiting: Omit<NextUp, 'sameAuthor'>[] = [
    ...sortShelves(shown, progress, aside).new.map((b) => ({ title: displayTitle(b.name, metaOf(b)), author: displayAuthor(b.name, metaOf(b)), cover: metaOf(b).cover, book: b })),
    ...savedNotStarted(wishlist, [...library.map((b) => ({ title: displayTitle(b.name, metaOf(b)), author: displayAuthor(b.name, metaOf(b)) })), ...elsewhere])
      .map((b) => ({ title: b.title, author: b.author, cover: b.cover, saved: b })),
  ];
  // The next book of its series, when it is a download of its own: not for a book inside a series download.
  const current = e.entryId ? undefined : library.find((b) => b.id === e.bookId);
  const series = current ? await findNextInSeries(current, library).catch(() => null) : null;
  const inSeries = series && waiting.find((w) => w.book?.id === series.id);
  const next = inSeries ? { pick: inSeries, sameAuthor: true } : pickNext(e.author, waiting);
  return next && { ...next.pick, sameAuthor: next.sameAuthor, ...(inSeries ? { inSeries: true } : {}) };
}

export async function loadEndingRating(e: Ending): Promise<number | undefined> {
  return e.entryId ? (await loadReadElsewhere()).find((x) => x.id === e.entryId)?.rating : (await loadMeta())[e.hash]?.rating;
}

/** A tap on a star: kept on the Finished shelf, and sent to the linked Hardcover book. Returns all meta when it changed. */
export async function rateEnding(e: Ending, rating: number | undefined): Promise<Record<string, BookMeta> | null> {
  const all = e.entryId ? (await rateSeriesBook(e.entryId, rating), null) : await saveMeta(e.hash, { rating });
  if (e.hardcoverId !== undefined) {
    const id = e.hardcoverId;
    void queueRating(id, rating ?? null, async (bookId, value) => {
      if (!(await getHcToken())) return;
      await setUserBookRating(bookId, value);
    }).catch((err) => console.warn('Hardcover rating failed', err));
  }
  return all;
}

