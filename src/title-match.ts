// Matches a catalogue search candidate against a torrent name, so a library book that arrived
// without metadata can be given a title (and author) it can trust. Pure: no React Native or Expo
// imports, so the Node test runner can exercise it.

import { prettyName } from './titles';

export type TitleCandidate = { title: string; author?: string };

// Release noise that never helps tell one book from another.
const NOISE = new Set([
  'audiobook', 'audiobooks', 'unabridged', 'abridged', 'retail',
  'mp3', 'm4b', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'opus', 'kbps', 'read', 'narrated',
]);

/** Lowercase, strip diacritics and punctuation, collapse whitespace. */
function normalise(s: string): string {
  return s
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const words = (s: string) => normalise(s).split(' ').filter(Boolean);

/** Every word of `needle` appears as a whole word in `hay`; a name word is used at most once. */
function containsWords(hay: string[], needle: string[]): boolean {
  const pool = [...hay];
  for (const w of needle) {
    const i = pool.indexOf(w);
    if (i < 0) return false;
    pool.splice(i, 1);
  }
  return true;
}

const LITTLE = new Set(['the', 'a', 'an', 'and', 'of', 'by']);
const core = (ws: string[]) => ws.filter((w) => !LITTLE.has(w));

/** Drops edition and series tails from a catalogue title: "(Unabridged)", ": A Novel", ": The Stormlight Archive, Book 1". */
export function cleanCatalogTitle(title: string): string {
  return (title ?? '')
    .replace(/\s*[\[(][^\])]*\b(?:unabridged|abridged|audio\s?book)\b[^\])]*[\])]/gi, '')
    .replace(/\s*:\s*(?:a novel|[^:]*\b(?:book|volume|vol\.?)\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten))\s*$/i, '')
    .replace(/\s*[\[(][^\])]*\b(?:book|volume|vol\.?|#)\s*\d+[^\])]*[\])]\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** The parts of a torrent name between dashes, brackets, commas and colons, without the narrator. */
function segments(torrentName: string): string[][] {
  return prettyName(torrentName)
    .replace(/\b(?:read|narrated|performed)\s+by\b[^\-–—|\[\]()]*/gi, ' - ')
    .split(/[-–—|:,\[\](){}]+/)
    .map(words)
    .filter((w) => w.length);
}

/**
 * Whether the title is the whole of one part of the name (or of neighbouring parts), leaving aside
 * the author, release noise, a year and a leading track number. "Dune" is not the whole of
 * "Dune Messiah", so the first book of a series is not mistaken for a later one.
 */
function fillsSegment(segs: string[][], title: string[], author: string[]): boolean {
  const want = core(title);
  const keep = new Set(want);
  const drop = new Set(author);
  const bare = segs.map((seg) => core(seg).filter((w, i) => keep.has(w) || !(
    drop.has(w) || NOISE.has(w) || /^(?:1[5-9]\d\d|20[0-2]\d)$/.test(w) || (i === 0 && /^\d{1,3}$/.test(w)))));
  const target = want.join(' ');
  for (let i = 0; i < bare.length; i++) {
    for (let j = i; j < bare.length; j++) if (bare.slice(i, j + 1).flat().join(' ') === target) return true;
  }
  return false;
}

/**
 * Picks the best candidate whose title is a whole part of the torrent name, and whose author's
 * surname appears there too when one is given. Prefers the longest title. Returns undefined rather
 * than guess: a wrong title is worse than leaving the parsed torrent name. The returned title has its
 * edition and series tail removed; every other field of the candidate is passed through.
 */
export function matchTitle<T extends TitleCandidate>(torrentName: string, candidates: T[]): T | undefined {
  const name = words(torrentName);
  const segs = segments(torrentName);
  const meaningful = name.filter((w) => !NOISE.has(w) && !/^\d+$/.test(w));
  let best: T | undefined;
  let bestLen = -1;
  for (const c of candidates) {
    const clean = cleanCatalogTitle(c.title);
    const title = words(clean);
    if (!core(title).length || title.join('').length < 3) continue; // a two-letter title is too easy to misread
    const author = words(c.author ?? '');
    if (!containsWords(name, core(title)) || !fillsSegment(segs, title, author)) continue;
    if (author.length) {
      // Any credited author will do, but the surname must be there besides the title's own words ("King" in "The King").
      if (!surnamesOf(c.author).some((w) => containsWords(name, [...core(title), w]))) continue;
    } else if (title.length < meaningful.length / 2) {
      continue; // no author to confirm it: the title has to account for most of the name
    }
    const len = title.join(' ').length;
    if (len > bestLen) { bestLen = len; best = { ...c, title: clean }; }
  }
  return best;
}

/** The last word of every credited author: catalogues list "Terry Pratchett & Neil Gaiman" in either order. */
const surnamesOf = (author?: string) =>
  (author ?? '').split(/\s*(?:&|,|;|\band\b)\s*/i).map((a) => words(a).pop()).filter(Boolean) as string[];

/**
 * Whether a catalogue result is the book with these details: the same title, leaving aside "the",
 * punctuation and edition tails, and a shared author surname when the book's author is known.
 */
export function isSameBook(book: TitleCandidate, c: TitleCandidate): boolean {
  const title = (t: string) => core(words(cleanCatalogTitle(t))).join(' ');
  const want = title(book.title);
  if (!want || want !== title(c.title)) return false;
  const known = surnamesOf(book.author);
  return !known.length || surnamesOf(c.author).some((s) => known.includes(s));
}

/** Drops catalogue results that are the same title and author, keeping the first. */
export function dedupeCandidates<T extends TitleCandidate>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((c) => {
    const key = `${core(words(cleanCatalogTitle(c.title))).join(' ')}|${words(c.author ?? '').join(' ')}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
