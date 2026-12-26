// Getting the next book of a series ready: which download in the library comes next, and when to start on it.
// Pure. The order comes from Audible's catalog where it knows the series, else from a number in the names,
// which counts only between books by the same author that share a word of their titles.
import { authorsShareSurname, titlesPlausiblyMatch } from './hardcover-api';

export type SeriesInfo = { asin: string; name: string; sequence: number };
export type SeriesCandidate = { id: number; name: string; title: string; author?: string; series?: SeriesInfo | null };

/** How far through a book (by its files) the next one is got ready: late enough to be sure, early enough to finish. */
export const READY_AT = 0.85;

/** How long to wait before trying again after a failed attempt to get the next book ready. */
export const READY_RETRY_MS = 5 * 60_000;

/** One attempt per book at a time; an answered attempt is final, a failed one can be retried later. */
export class ReadyAttempts {
  private state = new Map<number, 'running' | 'done' | number>();

  /** Claims the next try for `id` if none is running, done, or cooling down. */
  take(id: number, now: number): boolean {
    const s = this.state.get(id);
    if (s === 'running' || s === 'done') return false;
    if (typeof s === 'number' && now < s) return false;
    this.state.set(id, 'running');
    return true;
  }

  answered(id: number): void {
    this.state.set(id, 'done');
  }

  failed(id: number, now: number): void {
    this.state.set(id, now + READY_RETRY_MS);
  }
}

export function shouldGetReady(index: number, count: number, position: number, duration: number): boolean {
  if (count <= 0 || !(duration > 0) || index < 0 || index >= count) return false;
  return (index + Math.min(1, position / duration)) / count >= READY_AT;
}

const WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const NUM = `(\\d{1,2}(?:\\.\\d)?|${WORDS.join('|')})`;
const value = (s: string) => (WORDS.includes(s.toLowerCase()) ? WORDS.indexOf(s.toLowerCase()) + 1 : Number(s));
const MARKS = [
  new RegExp(`\\b(?:book|bk|vol(?:ume)?|no|number)\\.?\\s*${NUM}\\b`, 'i'), // "Book 2", "Vol. 3"
  new RegExp(`#\\s*${NUM}\\b`, 'i'), // "#2"
  new RegExp(`\\(\\s*[^()]*?\\b${NUM}\\s*\\)`, 'i'), // "(Harry Potter 2)"
  new RegExp(`^\\s*${NUM}\\s*[-–—.:]\\s+`, 'i'), // "02 - Title"
  new RegExp(`\\b[\\p{L}]+\\s+${NUM}\\s*[-–—:]\\s+`, 'iu'), // "Discworld 05 - Mort"
  new RegExp(`\\b[\\p{L}]+\\s+${NUM}\\s*$`, 'iu'), // "Harry Potter 2"
];

/** The book's number in its series as the name gives it, or null. Never a year or a part of one book. */
export function nameNumber(name: string): number | null {
  const clean = name.replace(/\b(?:19|20)\d\d\b/g, ' ').replace(/\b(?:part|pt|disc|cd|chapter|track)\.?\s*\d+(?:\s*(?:of|\/)\s*\d+)?/gi, ' ');
  for (const mark of MARKS) {
    const m = mark.exec(clean);
    if (m) { const n = value(m[1]); if (n > 0 && n < 100) return n; }
  }
  return null;
}

const COMMON = new Set(('the and with from that this into over book books series volume part novel audiobook audio unabridged '
  + 'abridged narrated read edition full cast collection complete saga chronicles trilogy').split(' '));
const words = (s: string) => new Set(s.toLowerCase().normalize('NFKD').replace(/\p{M}+/gu, '').split(/[^\p{L}]+/u)
  .filter((w) => w.length >= 4 && !COMMON.has(w)));

/** Whether two names share a word that is not the author's: "Harry Potter 1" and "Harry Potter 2", not "Mort" and "Sourcery". */
export function shareWord(a: string, b: string, author = ''): boolean {
  const own = words(author), wb = words(b);
  return [...words(a)].some((w) => !own.has(w) && wb.has(w));
}

const sameSeries = (a: SeriesInfo, b: SeriesInfo) => a.asin === b.asin || (!!a.name && a.name.toLowerCase() === b.name.toLowerCase());

/** The download that comes right after `current` in its series, or null when nothing surely does. */
export function nextInSeries<T extends SeriesCandidate>(current: SeriesCandidate, candidates: T[]): T | null {
  const mine = candidates.filter((c) => c.id !== current.id && authorsShareSurname(current.author, c.author));
  const s = current.series;
  if (s) {
    // A novella numbered 1.5 between 1 and 2 counts as next; a gap (no book 2, but a book 3) does not.
    const after = mine.filter((c) => c.series && sameSeries(c.series, s) && c.series.sequence > s.sequence && c.series.sequence <= s.sequence + 1)
      .sort((a, b) => a.series!.sequence - b.series!.sequence);
    if (after.length) return after[0];
  }
  const n = nameNumber(current.name) ?? nameNumber(current.title);
  if (n == null) return null;
  return mine.find((c) => {
    if (c.series && s && !sameSeries(c.series, s)) return false; // Audible knows it is another series
    const m = nameNumber(c.name) ?? nameNumber(c.title);
    return m != null && m > n && m <= n + 1 && (shareWord(current.name, c.name, current.author) || shareWord(current.title, c.title, current.author));
  }) ?? null;
}

/** The series of the edition that matches this book in an Audible catalog answer, or null. */
export function readSeries(body: unknown, title: string, author?: string): SeriesInfo | null {
  const products: any[] = Array.isArray((body as any)?.products) ? (body as any).products : [];
  for (const p of products) {
    const authors = (Array.isArray(p?.authors) ? p.authors : []).map((a: any) => String(a?.name ?? '')).filter(Boolean);
    const pt = String(p?.title ?? '').replace(/\s*[\[(][^\])]*\b(?:edition|narrated by|read by)\b[^\])]*[\])]/gi, '').replace(/\s*,\s*book\s+\d+(?:\.\d+)?\s*$/i, '');
    if (!pt || !titlesPlausiblyMatch(title, pt) || (author && !authorsShareSurname(author, authors))) continue;
    for (const x of Array.isArray(p?.series) ? p.series : []) {
      const sequence = Number(String(x?.sequence ?? '').trim());
      if (x?.asin && Number.isFinite(sequence) && sequence > 0) return { asin: String(x.asin), name: String(x?.title ?? ''), sequence };
    }
    // Another edition of the same book may carry the series.
  }
  return null;
}
