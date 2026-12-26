// Pure helpers for the virtualised Library grid: how the shelf is cut into rows for the list, and
// the per-book numbers a card draws. Deliberately free of React Native, Expo and storage imports so
// the Node test runner (test/library-rows.test.ts) can exercise it directly.

import { chapterList } from './torbox';
import { sizeWeightedFraction, remainingBookSeconds } from './book-math';
import { displayAuthor, displayTitle } from './book-name';
import type { TBTorrent } from './torbox';
import type { DownloadBook } from './downloads/state';

/** The progress fields a card needs. Structural, so a storage `Progress` can be passed unchanged. */
export type ProgressLike = {
  chapterIndex: number;
  position: number;
  duration: number;
  chapterCount: number;
  finished?: boolean;
};

/** The book-detail fields a card needs. Structural, so a storage `BookMeta` can be passed unchanged. */
export type MetaLike = { title?: string; author?: string; cover?: string };

/** The numbers and labels one library card draws, computed once per change of the data below. */
export type BookMetrics = {
  sizes: number[];
  chapterCount: number;
  /** Overall fraction listened, 0..1, size-weighted when sizes are known. */
  fraction: number;
  /** Estimated seconds left in the whole book, or null when it cannot be estimated. */
  leftSeconds: number | null;
  title: string;
  author?: string;
  cover?: string;
  finished: boolean;
  /** True when there is a stored progress record (even at 0), so an empty bar still shows. */
  hasProgress: boolean;
  /** True when this book is the one the player has loaded. */
  playing: boolean;
  download?: DownloadBook;
  /** One spoken description for a card: title, author, then how far along it is. */
  label: string;
};

/**
 * The per-book card metrics. Every expensive or repetition-prone bit of the card render (the
 * chapter list, the size-weighted fraction, the remaining time, the accessibility label) is done
 * here once, so a card is a plain render of the returned numbers.
 */
export function bookMetrics(input: {
  book: TBTorrent;
  progress?: ProgressLike;
  meta?: MetaLike;
  download?: DownloadBook;
  /** TorBox id of the book the player has loaded, so a card can mark itself "now playing". */
  nowPlayingId?: number;
}): BookMetrics {
  const { book } = input;
  const files = chapterList(book);
  const sizes = files.map((f) => f.size);
  const p = input.progress;
  const md = input.meta ?? {};
  const title = displayTitle(book.name, md);
  const author = displayAuthor(book.name, md);
  const fraction = p
    ? sizeWeightedFraction(sizes, p.chapterIndex, p.position, p.duration, p.chapterCount, p.finished)
    : 0;
  const leftSeconds = p && !p.finished
    ? remainingBookSeconds(sizes, p.chapterIndex, p.position, p.duration, p.chapterCount)
    : null;
  const finished = !!p?.finished;
  const playing = input.nowPlayingId === book.id;

  const bits = [title];
  if (author) bits.push(author);
  if (finished) bits.push('finished');
  else if (playing) bits.push('now playing');
  else if (p) bits.push(`${Math.round(fraction * 100)}% listened`);

  return {
    sizes,
    chapterCount: files.length,
    fraction,
    leftSeconds,
    title,
    author,
    cover: md.cover,
    finished,
    hasProgress: !!p,
    playing,
    download: input.download,
    label: bits.join(', '),
  };
}

/** One book's raw inputs for `bookMetrics`, before any `meta ?? {}` fallback. */
export type BookMetricsInput = {
  book: TBTorrent;
  progress?: ProgressLike;
  meta?: MetaLike;
  download?: DownloadBook;
  nowPlayingId?: number;
};

type MetricsEntry = {
  book: TBTorrent;
  progress?: ProgressLike;
  meta?: MetaLike;
  download?: DownloadBook;
  playing: boolean;
  metrics: BookMetrics;
};

/** Previous per-book metrics and the raw inputs that made them, so unchanged cards can be reused. */
export type BookMetricsState = {
  map: Map<number, BookMetrics>;
  entries: Map<number, MetricsEntry>;
};

/**
 * Builds the next per-book metrics map, reusing the previous BookMetrics object for a book whose
 * own inputs (book, progress entry, meta entry, download record, playing flag) are unchanged.
 * bookMetrics reads nothing else that can change (no theme, time, settings or module state). Pure.
 * Books no longer present drop out; when every entry is reused and the set of books is the same,
 * the previous Map is returned.
 */
export function updateBookMetrics(prev: BookMetricsState | null, inputs: BookMetricsInput[]): BookMetricsState {
  const map = new Map<number, BookMetrics>();
  const entries = new Map<number, MetricsEntry>();
  let allReused = prev !== null;
  let sameSet = prev !== null && inputs.length === prev.map.size;
  for (const input of inputs) {
    const { book, progress, meta, download } = input;
    const playing = input.nowPlayingId === book.id;
    const old = prev?.entries.get(book.id);
    if (old && old.book === book && old.progress === progress && old.meta === meta && old.download === download && old.playing === playing) {
      map.set(book.id, old.metrics);
      entries.set(book.id, old);
    } else {
      allReused = false;
      const metrics = bookMetrics({
        book,
        progress,
        meta: meta ?? {},
        download,
        nowPlayingId: input.nowPlayingId,
      });
      map.set(book.id, metrics);
      entries.set(book.id, { book, progress, meta, download, playing, metrics });
    }
    if (prev && !prev.map.has(book.id)) sameSet = false;
  }
  if (prev && allReused && sameSet && map.size === prev.map.size) return prev;
  return { map, entries };
}

/** One row of the virtualised list: a section heading, a row of grid cards, or a single item row. */
export type LibraryRow<T> =
  | { kind: 'heading'; key: string; label: string }
  | { kind: 'cards'; key: string; books: T[] }
  | { kind: 'item'; key: string; index: number; item: T };

/**
 * Groups books into rows of at most `cols` cards, keeping their order. `cols` is clamped to at least
 * one so a zero-width first layout still produces one card per row rather than nothing.
 */
export function cardRows<T extends { id: number | string }>(books: T[], cols: number): LibraryRow<T>[] {
  const n = Math.max(1, Math.floor(cols) || 1);
  const rows: LibraryRow<T>[] = [];
  for (let i = 0; i < books.length; i += n) {
    const slice = books.slice(i, i + n);
    rows.push({ kind: 'cards', key: `cards-${slice[0].id}`, books: slice });
  }
  return rows;
}

/** One heading per finished-shelf year group, each followed by its books as item rows. */
export type FinishedGroup<T> = { year: number | null; label: string; books: T[] };

export function finishedRows<T>(groups: FinishedGroup<T>[], itemKey: (item: T) => string): LibraryRow<T>[] {
  const rows: LibraryRow<T>[] = [];
  for (const g of groups) {
    rows.push({ kind: 'heading', key: `year-${g.year ?? 'earlier'}`, label: g.label });
    g.books.forEach((item, index) => rows.push({ kind: 'item', key: itemKey(item), index, item }));
  }
  return rows;
}
