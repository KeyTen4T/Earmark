// Books the user finished elsewhere (Hardcover or a Goodreads export): the entries the Finished shelf
// shows beside library books, the strict match against a library book, and the pure decision that
// folds an import into the library and the shelf. Pure: no React Native or Expo imports, so the Node
// test runner can exercise it (test/reading-history.test.ts).
import { cleanBookTitle } from './ratings-match';
import { normalizeRating } from './shelf';

export type ReadSource = 'hardcover' | 'goodreads' | 'earmark';

/** One book finished elsewhere. `id` is stable per source, e.g. `hc:123`, `gr:456` or `em:title|author`. */
export type ReadElsewhere = {
  id: string;
  source: ReadSource;
  title: string;
  author?: string;
  cover?: string;
  finishedAt?: number;
  rating?: number;
};

/** The fields an import needs from a library book; the caller fills these from meta and progress. */
export type LibraryBook = {
  hash: string;
  title: string;
  author?: string;
  finished: boolean;
  rating?: number;
  finishedAt?: number;
};

/**
 * A name reduced to what identifies it. Ids are made of it, so what it gives for Latin names must never change. One
 * with letters of another script keeps them all: without them every Russian or Japanese book was the same one.
 */
const normalise = (s: string) => {
  const plain = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return /(?![\u0000-\u036f\u1d00-\u1eff\u2000-\u2bff\ufb00-\ufb06])\p{L}/u.test(plain)
    ? s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
    : plain.replace(/[^a-z0-9]+/g, ' ').trim();
};

const titleKey = (s: string) => normalise(cleanBookTitle(s));

/** The stable id for a book marked read from Discover without TorBox. */
export function earmarkEntryId(title: string, author?: string): string {
  return `em:${normalise(title)}|${normalise(author ?? '')}`;
}

/** Whether a book is on the shelf as one marked read here, also under the id versions up to 1.3.54 gave it. */
export function markedRead(shelf: ReadElsewhere[], title: string, author?: string): boolean {
  const id = earmarkEntryId(title, author);
  return shelf.some((e) => e.id === id || (e.source === 'earmark' && e.title === title && (e.author ?? '') === (author ?? '')));
}

/** Author surnames, lowercased, from "A, B" / "A & B" / "A and B" / "A/B". */
function surnames(author?: string): string[] {
  return String(author ?? '')
    .split(/\s*(?:,|&|\band\b|\/)\s*/i)
    .map((a) => normalise(a).split(' ').filter(Boolean).pop() ?? '')
    .filter(Boolean);
}

/**
 * Whether an imported book is a library book: the cleaned titles are equal and, when both sides name
 * an author, they share a surname. A missing author on one side leaves the title to decide.
 */
export function sameLibraryBook(a: { title: string; author?: string }, b: { title: string; author?: string }): boolean {
  const ta = titleKey(a.title), tb = titleKey(b.title);
  if (!ta || ta !== tb) return false;
  const sa = surnames(a.author), sb = surnames(b.author);
  if (!sa.length || !sb.length) return true;
  const set = new Set(sa);
  return sb.some((s) => set.has(s));
}

/** A rating or finish date to write onto a finished library book, only where it is empty. */
export type ImportFill = { hash: string; rating?: number; finishedAt?: number };

export type ImportPlan = {
  found: number;
  matchedFinished: number;
  gainRating: number;
  gainDate: number;
  skippedUnfinished: number;
  added: number;
  updated: number;
  fills: ImportFill[];
  entries: ReadElsewhere[];
  /** The shelf the plan was made from. */
  base: ReadElsewhere[];
};

/**
 * The shelf after an import, for a shelf that may have changed since the plan was made (a sync, a book marked read):
 * only what the import itself adds, changes or takes off is applied.
 */
export function shelfAfterImport(plan: Pick<ImportPlan, 'base' | 'entries'>, now: ReadElsewhere[]): ReadElsewhere[] {
  const base = new Map(plan.base.map((e) => [e.id, e]));
  const planned = new Map(plan.entries.map((e) => [e.id, e]));
  const out = new Map(now.filter((e) => planned.has(e.id) || !base.has(e.id)).map((e) => [e.id, e]));
  for (const [id, e] of planned) if (base.get(id) !== e) out.set(id, e); // untouched entries are the same objects
  return [...out.values()];
}

/**
 * Folds imported books into the library and the shelf. A book matching a finished library book has its
 * blank rating and/or finish date filled; one matching an unfinished library book is skipped; anything
 * else becomes (or stays) a "read elsewhere" entry. An id the user removed stays removed. Idempotent:
 * importing the same source twice changes nothing after the first time.
 */
export function planReadingImport(
  found: ReadElsewhere[], library: LibraryBook[], existing: ReadElsewhere[], removed: string[] = [],
): ImportPlan {
  const removedSet = new Set(removed);
  const matched = new Set<string>();
  const fills: ImportFill[] = [];
  let matchedFinished = 0, gainRating = 0, gainDate = 0, skippedUnfinished = 0;

  for (const f of found) {
    const book = library.find((b) => sameLibraryBook(f, b));
    if (!book) continue;
    matched.add(f.id);
    if (!book.finished) { skippedUnfinished++; continue; }
    matchedFinished++;
    const fill: ImportFill = { hash: book.hash };
    const rating = normalizeRating(f.rating);
    if (rating != null && book.rating == null) { fill.rating = rating; gainRating++; }
    if (f.finishedAt != null && book.finishedAt == null) { fill.finishedAt = f.finishedAt; gainDate++; }
    if (fill.rating != null || fill.finishedAt != null) fills.push(fill);
  }

  // An entry that now matches a library book, or that the user removed, no longer belongs on the shelf.
  const entries = existing.filter((e) => !removedSet.has(e.id) && !matched.has(e.id));
  const byId = new Map(entries.map((e) => [e.id, e]));
  let added = 0, updated = 0;
  for (const f of found) {
    if (matched.has(f.id) || removedSet.has(f.id)) continue;
    const old = byId.get(f.id);
    if (old) updated++; else added++;
    byId.set(f.id, old?.cover ? { ...f, cover: old.cover } : f); // the cover may be one the user picked
  }
  return { found: found.length, matchedFinished, gainRating, gainDate, skippedUnfinished, added, updated, fills, entries: [...byId.values()], base: existing };
}

// ---- Hardcover's "read" books ----

/** A `user_books` row as returned by hardcover.ts's history query. */
export type HcHistoryRow = {
  rating?: number | string | null;
  book?: {
    id?: number;
    title?: string | null;
    image?: { url?: string | null } | null;
    contributions?: { author?: { name?: string | null } | null }[] | null;
  } | null;
  user_book_reads?: { finished_at?: string | null }[] | null;
};

/** A Date from Hardcover's `YYYY-MM-DD` finish date, built from local parts so it lands on that day. */
export function parseFinishedDate(s?: string | null): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s ?? ''));
  if (!m) return undefined;
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  return Number.isFinite(at) ? at : undefined;
}

/** Turns Hardcover history rows into entries; a row without a book id or title is dropped. */
export function mapHardcoverHistory(rows: unknown): ReadElsewhere[] {
  if (!Array.isArray(rows)) return [];
  const out: ReadElsewhere[] = [];
  for (const r of rows) {
    const row = (r ?? {}) as HcHistoryRow;
    const book = row.book ?? {};
    const bookId = book.id;
    const title = typeof book.title === 'string' ? book.title.trim() : '';
    if (bookId == null || !title) continue;
    const authors = (book.contributions ?? [])
      .map((c) => c?.author?.name)
      .filter((n): n is string => typeof n === 'string' && !!n.trim());
    let finishedAt: number | undefined;
    for (const read of row.user_book_reads ?? []) {
      const at = parseFinishedDate(read?.finished_at);
      if (at != null && (finishedAt == null || at > finishedAt)) finishedAt = at;
    }
    const rawRating = typeof row.rating === 'string' ? Number(row.rating) : row.rating;
    out.push({
      id: `hc:${bookId}`, source: 'hardcover', title,
      author: authors.length ? authors.join(', ') : undefined,
      cover: typeof book.image?.url === 'string' && book.image.url ? book.image.url : undefined,
      finishedAt,
      rating: normalizeRating(rawRating),
    });
  }
  return out;
}
