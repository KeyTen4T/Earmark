// When a book is over, and what is shown then. Pure: no react-native/expo or storage imports, so the Node test runner
// covers it (test/ending.test.ts). Storing and rating are in ending-source.ts.
//
// The end of the recording is not the end of the story: a glossary, an appendix or a sample of the next book can follow
// for an hour, and a listener who stops there has finished. So the player offers to finish the book by hand as well.
import type { ListeningLog } from './listening-log';

export type Ending = {
  /** `series`: a book inside a download that goes on with the next one. */
  kind: 'book' | 'series';
  bookId: number;
  hash: string;
  fileId: number;
  fileIndex: number;
  title: string;
  author?: string;
  cover?: string;
  /** Its place on the Finished shelf when it is one book of a series download. */
  entryId?: string;
  /** The linked Hardcover book it was, if any. */
  hardcoverId?: number;
  /** About how long the book is, in seconds; 0 when unknown. */
  length: number;
  at: number;
};

/** An ending nobody has seen for this long is old news. */
export const ENDING_KEPT_MS = 14 * 24 * 3600_000;
/** The card between two books is about what just happened. */
export const SERIES_CARD_MS = 12 * 3600_000;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function parseEnding(raw: unknown, now: number): Ending | null {
  const e = raw as Ending | null;
  if (!e || (e.kind !== 'book' && e.kind !== 'series') || typeof e.title !== 'string' || !e.title || typeof e.hash !== 'string') return null;
  if (![e.bookId, e.fileId, e.fileIndex, e.length, e.at].every(num)) return null;
  return now - e.at < (e.kind === 'series' ? SERIES_CARD_MS : ENDING_KEPT_MS) ? e : null;
}

// An epilogue or an afterword inside the story's world is still the story, so neither is here.
const EXTRAS = /^(?:(?:the\s+)?(?:appendi(?:x|ces)|glossary|terminology|acknowledge?ments?|bibliography|endnotes|dramatis personae)\b|(?:end|closing)\s+credits\b|credits$|about the (?:author|narrator)s?\b|author['’]?s? notes?\b|(?:a\s+)?(?:note|word)s? from the (?:author|publisher)\b|also by\b|(?:a\s+)?(?:preview|sample|excerpt)\b|bonus\b|copyright\b)/i;
const CREDITS = /credits/i;
const plain = (name: string) => name.replace(/^\s*(?:chapter\s*)?\d+\s*[-–—.:)]*\s*/i, '').trim() || name.trim();

/** Index of the first of the extras that close a book, or null. Credits alone are a minute, not worth asking about. */
export function extrasFrom(names: string[]): number | null {
  let first = names.length;
  while (first > 0 && EXTRAS.test(plain(names[first - 1]))) first--;
  return first > 0 && first < names.length && names.slice(first).some((n) => !CREDITS.test(n)) ? first : null;
}

/** Stopping from here on is worth asking about. Dune's last chapter starts at 95%, with nothing marking what follows the story. */
export const NEAR_END = 0.95;
/** Going on to the next book from here on means this one is done. */
export const MOVED_ON = 0.9;
const LONG_ENOUGH = 1800;

export type EndSpot = {
  /** The names of what the player lists as chapters, and the one playing. */
  names: string[]; current: number;
  /** Place in the loaded file. */
  position: number; duration: number;
  /** The loaded file is the book's last, or a whole book of a series. */
  closing: boolean;
  playing: boolean;
};

/** Whether to offer finishing the book here, and why: its extras are playing, or the listener stopped near the end. */
export function offerFinish(s: EndSpot): 'extras' | 'stopped' | null {
  const extras = extrasFrom(s.names);
  if (extras !== null && s.current >= extras) return 'extras';
  return s.closing && !s.playing && s.duration >= LONG_ENOUGH && s.position >= s.duration * NEAR_END && s.position < s.duration - 2 ? 'stopped' : null;
}

/** On how many days the book was listened to; null when tracking missed too much of it to say. */
export function daysListened(log: ListeningLog, torrentIds: number[], length: number): number | null {
  const ids = torrentIds.map(String);
  const days = new Set<string>();
  let heard = 0;
  for (const device of Object.values(log)) {
    for (const [day, books] of Object.entries(device)) {
      for (const id of ids) {
        const leaf = books[id];
        if (leaf?.book > 0) { days.add(day); heard += leaf.book; }
      }
    }
  }
  return days.size && length > 0 && heard >= length / 2 ? days.size : null;
}

/** 1st, 2nd, 3rd, 11th, 22nd. */
export function ordinal(n: number): string {
  const tens = n % 100;
  return `${n}${tens > 10 && tens < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

const surnames = (author?: string) => (author ?? '').toLowerCase().split(/\s*(?:,|&|\band\b|\/)\s*/).map((a) => a.trim().split(/\s+/).pop()).filter(Boolean);

/** What to offer next: something by the same author first, else the first on the list. */
export function pickNext<T extends { author?: string }>(author: string | undefined, waiting: T[]): { pick: T; sameAuthor: boolean } | null {
  const mine = surnames(author);
  const same = waiting.find((b) => surnames(b.author).some((s) => mine.includes(s)));
  return same ? { pick: same, sameAuthor: true } : waiting[0] ? { pick: waiting[0], sameAuthor: false } : null;
}
