// What Earmark and an e-reader tell each other, through a gist of two small files: Earmark writes TO_READER, the
// KOReader plugin (tools/koreader/earmark.koplugin) writes FROM_READER, and neither ever writes the other's.
// No text of the book goes in: places are paths in the EPUB, with a number to check that the text there is the same.
// Pure: no react-native or expo imports.

export const TO_READER = 'earmark-to-reader.json';
export const FROM_READER = 'earmark-from-reader.json';
/** Books waiting on the read-along server for the reader to download (src/kindle/send.ts). Only Earmark writes it. */
export const BOOKS = 'earmark-books.json';
const KEEP_BOOKS = 10;

/** A paragraph's path and the number `checkOf` gives for its text. */
export type Probe = [xp: string, check: number];
export type BookForReader = {
  title: string;
  author?: string;
  /** SHA-1 of the paragraphs, so a place is never applied to another edition. */
  epub: string;
  /** Paragraphs spread over the book; the reader's file is the same one when all match. */
  probes: Probe[];
  xp: string;
  check: number;
  /** When this place was listened to (ms). */
  at: number;
};
export type ToReader = { v: 1; books: Record<string, BookForReader> };
/** `check` comes from a copy of the book whose paragraphs are numbered differently: `xp` is then only near the place. */
export type ReaderSpot = { xp: string; at: number; epub: string; check?: number };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const parse = (text: string | undefined): Record<string, unknown> => {
  try { const v = JSON.parse(text ?? ''); return isObj(v) && isObj(v.books) ? v.books : {}; } catch { return {}; }
};

/**
 * A number for a paragraph's text, from its first 60 ASCII letters and digits, so that spaces, quotes and accents, which two
 * readers may give differently, don't count. 0 when there are too few to tell. `core.check` in the plugin must do the same.
 */
export function checkOf(text: string): number {
  let hash = 5381, n = 0;
  for (let i = 0; i < text.length && n < 60; i++) {
    let c = text.charCodeAt(i);
    if (c >= 65 && c <= 90) c += 32;
    if (!((c >= 97 && c <= 122) || (c >= 48 && c <= 57))) continue;
    hash = (hash * 33 + c) % 4294967296;
    n++;
  }
  return n < 12 ? 0 : hash;
}

/** Where one book waits. `code` opens that book and nothing else, until the reader has it or `expires` (ms). */
export type Waiting = { id: string; title: string; author?: string; url: string; code: string; size: number; expires: number };

/** The file of waiting books with this one in it, by the audiobook's hash. Those that have expired go. */
export function withWaiting(text: string | undefined, key: string, book: Waiting, now: number): string {
  const books = Object.entries(parse(text)).filter(([k, b]) => k !== key && isObj(b) && typeof b.expires === 'number' && b.expires > now);
  return JSON.stringify({ v: 1, books: Object.fromEntries([...books, [key, book]]) });
}

export function parseToReader(text: string | undefined): ToReader {
  const books: ToReader['books'] = {};
  for (const [key, b] of Object.entries(parse(text))) {
    if (isObj(b) && typeof b.xp === 'string' && typeof b.at === 'number' && Array.isArray(b.probes)) books[key] = b as unknown as BookForReader;
  }
  return { v: 1, books };
}

/** The reader's places. One from the future would beat all listening until then, so it waits; clocks may differ a little. */
export function parseFromReader(text: string | undefined, now: number): Record<string, ReaderSpot> {
  const out: Record<string, ReaderSpot> = {};
  for (const [key, b] of Object.entries(parse(text))) {
    if (!isObj(b) || typeof b.xp !== 'string' || typeof b.epub !== 'string' || typeof b.at !== 'number' || !(b.at > 0) || b.at > now + 5 * 60_000) continue;
    out[key.toLowerCase()] = { xp: b.xp, epub: b.epub, at: b.at, ...(typeof b.check === 'number' && b.check > 0 ? { check: b.check } : {}) };
  }
  return out;
}

/** The file with this book's place, or null when it already says so or knows a later one. */
export function withBook(file: ToReader, key: string, book: BookForReader): ToReader | null {
  const had = file.books[key];
  if (had && had.epub === book.epub && (had.at > book.at || had.xp === book.xp)) return null;
  const books = Object.entries({ ...file.books, [key]: book }).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP_BOOKS);
  return { v: 1, books: Object.fromEntries(books) };
}
