// Several books in one download: which files are whole books, and which of those are finished. Pure.
//
// Stricter than looksLikeSeries (a guess the read-along and the quiz can live with), because what is
// found here goes on the Finished shelf: one book cut into chapters or parts must never become many.
import { fileTitle } from './quiz';
import { sameBook } from './year-review';
import type { ReadElsewhere } from './reading-history';

export type SeriesFile = { id: number; name: string; size?: number };
export type SeriesBook = { fileId: number; title: string };

/** Even at 32 kbps this is about seven hours; chapters are far smaller. */
const BOOK_BYTES = 100 * 1024 * 1024;
const NUMBER = '(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|[ivx]+)';
const PIECE = new RegExp(`\\b(?:part|pt|disc|disk|cd|chapters?|track|section|side|volume|vol|book|act)\\.?\\s*${NUMBER}\\b|\\b\\d+\\b`, 'gi');
const bare = (title: string) => title.toLowerCase().replace(PIECE, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The books in a download, one per file in order, or null when the files are not surely whole books. */
export function seriesBooks(files: SeriesFile[], author = ''): SeriesBook[] | null {
  if (files.length < 2 || files.some((f) => (f.size ?? 0) < BOOK_BYTES)) return null;
  const books = files.map((f) => ({ fileId: f.id, title: fileTitle(f.name, author) }));
  // "Kings Part 1" and "Kings Part 2" are one book, and "Book 1" names none.
  const names = books.map((b) => bare(b.title));
  return names.every(Boolean) && new Set(names).size === names.length ? books : null;
}

/** Being this far into a later file means the earlier ones are done, not that it was tapped by mistake. */
export const SETTLED_IN = 600;

export type SeriesProgress = { fileId: number; position: number; finished?: boolean };
/** The finished books of a series download. Only the last one of a finished download has a date. */
export function finishedInSeries(books: SeriesBook[], p: SeriesProgress | undefined, finishedAt?: number): (SeriesBook & { finishedAt?: number })[] {
  if (p?.finished || (!p && finishedAt)) return books.map((b, i) => (i === books.length - 1 && finishedAt ? { ...b, finishedAt } : b));
  const at = books.findIndex((b) => b.fileId === p?.fileId);
  return at > 0 && p!.position >= SETTLED_IN ? books.slice(0, at) : [];
}

/** Whether the user took this book off the shelf, whatever author it was saved with. */
export const wasRemoved = (removed: string[], id: string) =>
  removed.some((x) => x === id || (id.includes('|') && x.startsWith(id.slice(0, id.indexOf('|') + 1))));

/**
 * The shelf with newly finished books added: `list` is null when nothing changes, `fresh` the ids
 * that are new and `dated` those that were there without a date. A book already there keeps all it
 * has; one the user removed stays away.
 */
export function addToShelf(shelf: ReadElsewhere[], removed: string[], entries: ReadElsewhere[]): { list: ReadElsewhere[] | null; fresh: string[]; dated: string[] } {
  let list = shelf;
  const fresh: string[] = [], dated: string[] = [];
  for (const e of entries) {
    const old = list.find((x) => x.id === e.id || sameBook(x, e));
    if (old) {
      if (old.finishedAt || !e.finishedAt) continue;
      list = list.map((x) => (x === old ? { ...x, finishedAt: e.finishedAt } : x));
      dated.push(old.id);
    } else if (!wasRemoved(removed, e.id)) {
      list = [...list, e];
      fresh.push(e.id);
    }
  }
  return { list: fresh.length || dated.length ? list : null, fresh, dated };
}
