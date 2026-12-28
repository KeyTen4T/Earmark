// Turns torrent names into book facts (title, author, narrator) and decides what the screens show.
// Pure: no react-native/expo imports, so the Node test runner can load it (test/book-name.test.ts).
// Matching a name to a catalogue result lives in title-match.ts.
import { prettyName } from './titles';
import type { BookMeta } from './storage';

export type ParsedName = { title: string; author?: string; narrator?: string; query: string };

const LITTLE_WORDS = /^(?:the|a|an|and|of|in|on|to|for|at|from|with)$/i;

/** 2 to 4 capitalised words, initials allowed, e.g. "J R R Tolkien". "The Stand" is not a name. */
export function isPersonName(s: string): boolean {
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 4) return false;
  return words.every((w) => /^\p{Lu}[\p{L}'’.-]*$/u.test(w) && !(LITTLE_WORDS.test(w) && w.length > 1));
}

/** How much more like a name than a title something looks, for when both sides of a dash could be a person. */
function nameScore(s: string): number {
  let score = 0;
  if (/(?:^|\s)\p{Lu}\.?(?:\s|$)/u.test(s)) score += 2; // initials: "J R R", "F. Scott"
  if (s.split(/\s+/).filter(Boolean).length === 2) score += 1;
  return score;
}

const tidy = (s: string) => s.replace(/\s{2,}/g, ' ').trim().replace(/^[\s\-–—:|,]+|[\s\-–—:|,]+$/g, '');

/**
 * Best-effort book details from a torrent name. When the shape is unclear the author is left unset
 * and the title keeps the whole text, rather than guessing.
 */
export function parseBookName(name: string): ParsedName {
  const raw = (name ?? '').trim();
  if (!raw) return { title: '', query: '' };

  let s = prettyName(raw);
  let narrator: string | undefined;

  // "read by X", "narrated by X", "performed by X" or "narr. X", up to the next dash or bracket.
  const by = /[\[(]?\b(?:(?:read|narrated|performed)\s+by|narr\.?)\s+([^\-–—|\[\]()]+)[\])]?/i.exec(s);
  if (by) {
    narrator = tidy(by[1]) || undefined;
    s = `${s.slice(0, by.index)} - ${s.slice(by.index + by[0].length)}`;
  } else {
    // A bracketed person's name, e.g. "[Ray Porter]".
    const bracket = /\[([^\]]+)\]/.exec(s);
    if (bracket && isPersonName(bracket[1].trim())) {
      narrator = tidy(bracket[1]);
      s = `${s.slice(0, bracket.index)} ${s.slice(bracket.index + bracket[0].length)}`;
    }
  }

  // What prettyName leaves in: chapter marks, "1ch", bracketed years. A bare year goes only when it
  // trails other words in its part, so "George Orwell - 1984" keeps its title.
  s = s
    .replace(/\bchapteri[sz]ed\b/gi, ' ')
    .replace(/\b(?:\d\s)?\d{1,2}\s?ch(?:annels?)?\b/gi, ' ')
    .replace(/[\[(]\s*(?:1[5-9]\d\d|20[0-2]\d)\s*[\])]/g, ' ')
    .replace(/(\p{L}[^\-–—|]*?)\s+(?:19\d\d|20[0-2]\d)(?=\s*(?:$|\s[-–—|]\s))/gu, '$1')
    .replace(/[\[(]\s*[\])]/g, ' ')
    .replace(/(?:\s+[-–—|](?=\s))+/g, ' -');
  s = tidy(s);

  let parts = s.split(/\s+[-–—|]\s+/).map(tidy).filter(Boolean);
  if (parts.length < 2) {
    // A bare hyphen only separates when one side looks like a name: "Frank Herbert-Dune". On the right it needs
    // initials too ("Emma-J. Austen"), or "The Half-Blood Prince" would be a book by Blood Prince.
    const bare = s.split(/[-–—|]/).map(tidy).filter(Boolean);
    if (bare.length === 2 && (isPersonName(bare[0]) || (isPersonName(bare[1]) && nameScore(bare[1]) >= 2))) parts = bare;
  }

  let title = s;
  let author: string | undefined;
  if (parts.length === 2) {
    const [a, b] = parts;
    const left = isPersonName(a), right = isPersonName(b);
    if (left && right) {
      const d = nameScore(a) - nameScore(b);
      if (d > 0) { author = a; title = b; } else if (d < 0) { author = b; title = a; }
    } else if (left) { author = a; title = b; }
    else if (right) { author = b; title = a; }
  }
  title = tidy(title) || prettyName(raw);
  return { title, author, narrator, query: [title, author].filter(Boolean).join(' ') };
}

/** The details to store for a book whose only source is its torrent name. */
export function parsedDetails(name: string): BookMeta {
  const p = parseBookName(name);
  const out: BookMeta = { title: p.title, detailsSource: 'parsed' };
  if (p.author) out.author = p.author;
  if (p.narrator) out.narrator = p.narrator;
  return out;
}

/** True when TorBox only knows the torrent by its info-hash: it has not fetched the metadata yet. */
export function isBareHash(name: string, hash?: string): boolean {
  const n = (name ?? '').trim().toLowerCase();
  return !n || /^[0-9a-f]{40}$/.test(n) || n === (hash ?? '').trim().toLowerCase();
}

/** The title to show: the saved one, else the parsed one, else the tidied torrent name. */
export function displayTitle(name: string, meta?: Pick<BookMeta, 'title'>): string {
  return (meta?.title ?? '').trim() || parseBookName(name).title || prettyName(name);
}

/**
 * The author to show. A saved author wins even when it is empty (the user cleared it); the parsed
 * name is only used when nothing was ever saved.
 */
export function displayAuthor(name: string, meta?: Pick<BookMeta, 'title' | 'author'>): string | undefined {
  if (typeof meta?.author === 'string') return meta.author.trim() || undefined;
  return parseBookName(name).author;
}

/** The display name in a magnet link's `dn=`, decoded as a query string, or undefined. */
export function magnetDisplayName(magnet: string): string | undefined {
  const m = /[?&]dn=([^&]*)/i.exec(magnet ?? '');
  if (!m) return undefined;
  let raw = m[1].replace(/\+/g, ' ');
  try { raw = decodeURIComponent(raw); } catch { /* malformed escape: keep it as typed */ }
  return raw.trim() || undefined;
}

/** "1 chapter" / "N chapters". */
export const chapterLabel = (n: number) => (n === 1 ? '1 chapter' : `${n} chapters`);
