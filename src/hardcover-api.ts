// Pure Hardcover API helpers (no react-native/expo imports), so tests can exercise them in Node.

import { stableStringify } from './sync/merge';

const normalise = (s: string) =>
  String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/['’]s\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

const NOISE = /\b(unabridged|abridged|audiobook|audio book|audio edition|a novel|novel)\b/g;

/** The title without bracketed parts, edition noise, punctuation, case or a leading article. */
function coreTitle(title: string): string {
  const stripped = String(title ?? '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ');
  return normalise(stripped).replace(NOISE, ' ').replace(/\s+/g, ' ').trim().replace(/^(the|a|an) /, '');
}

/** The part before a subtitle (": ..." or " - ..."), as a core title. */
function mainTitle(title: string): string {
  const head = String(title ?? '').split(/:| - | – | — /)[0];
  return coreTitle(head);
}

/**
 * Whether two titles name the same book: equal once bracketed parts ("(Unabridged)"), edition noise,
 * punctuation and case are dropped, or equal before a subtitle ("Project Hail Mary: A Novel"). A title
 * that merely contains the other is not enough: "Dune" must not match "Dune Messiah", and
 * "Chapterhouse: Dune" must not match "Frank Herbert's Dune Saga Collection".
 */
export function titlesPlausiblyMatch(a: string, b: string): boolean {
  const ca = coreTitle(a), cb = coreTitle(b);
  if (!ca || !cb) return false;
  if (ca === cb) return true;
  const ma = mainTitle(a), mb = mainTitle(b);
  return (!!ma && (ma === cb || ma === mb)) || (!!mb && mb === ca);
}

/** Author surnames, lowercased, from arrays or "A, B" / "A & B" / "A and B" / "A/B". */
function surnameSet(authors: string | string[] | undefined | null): Set<string> {
  const list = Array.isArray(authors) ? authors : [authors ?? ''];
  const out = new Set<string>();
  for (const author of list) {
    for (const person of String(author ?? '').split(/\s*(?:,|&|\band\b|\/)\s*/i)) {
      const words = normalise(person).split(' ').filter(Boolean);
      const surname = words[words.length - 1];
      if (surname) out.add(surname);
    }
  }
  return out;
}

/** Whether two author lists/strings share at least one surname. */
export function authorsShareSurname(a: string | string[] | undefined | null, b: string | string[] | undefined | null): boolean {
  const sa = surnameSet(a), sb = surnameSet(b);
  if (!sa.size || !sb.size) return false;
  for (const s of sa) if (sb.has(s)) return true;
  return false;
}

/** The first audiobook edition whose title plausibly matches the chosen book's title. */
export function pickMatchingEdition<T extends { title?: string | null }>(bookTitle: string, editions: T[]): T | undefined {
  return editions.find((e) => typeof e.title === 'string' && titlesPlausiblyMatch(bookTitle, e.title));
}

/** The first Hardcover search hit whose title and author match the local book. */
export function pickMatchingBook<T extends { title: string; authors?: string[] | null }>(
  title: string, author: string | undefined | null, books: T[],
): T | undefined {
  if (!String(author ?? '').trim()) return undefined;
  return books.find((b) => titlesPlausiblyMatch(title, b.title) && authorsShareSurname(author, b.authors));
}

/** Maps an HTTP status and a parsed JSON body to a user-facing error, or null if there is none. */
export function hardcoverErrorMessage(status: number, body: unknown): string | null {
  const b = body && typeof body === 'object' ? body as Record<string, unknown> : null;
  if (status === 429) return 'Hardcover rate limit reached; try again in a minute';
  if (status === 401) return 'Hardcover rejected the token (it may have expired)';
  if (status === 403) {
    if (b?.error === 'insufficient_scope') {
      const raw = b.scope;
      const scope = typeof raw === 'string' && raw.trim()
        ? raw.trim()
        : Array.isArray(raw) && raw.length ? raw.join(' ')
        : 'required';
      return `Your Hardcover token is missing the ${scope} permission; create a token with read:library and write:library`;
    }
    return 'Hardcover rejected the token';
  }
  const errors = b?.errors;
  if (Array.isArray(errors) && errors.length) {
    const first = errors[0] as any;
    if (typeof first === 'string') return first || 'Hardcover error';
    if (typeof first?.message === 'string' && first.message) return first.message;
    return 'Hardcover error';
  }
  return null;
}

/**
 * Builds the links to save and the hashes whose stored link really changed. Hashes are normalised and
 * values compared without key order, so restoring identical links stamps nothing.
 */
export function hcLinksToSave<T extends { hash?: string }>(
  before: Record<string, T>,
  all: Record<string, T>,
): { next: Record<string, T>; changedHashes: string[] } {
  const lower = (link: T | undefined): T | undefined => {
    const h = link?.hash?.toLowerCase();
    return link && h ? { ...link, hash: h } : link;
  };
  const next: Record<string, T> = {};
  const changed = new Set<string>();
  for (const [id, link] of Object.entries(all)) {
    const old = lower(before[id]);
    const h = (link?.hash ?? before[id]?.hash)?.toLowerCase();
    const stored = (h ? { ...link, hash: h } : link) as T;
    next[id] = stored;
    if (!old || stableStringify(old) !== stableStringify(stored)) {
      if (h) changed.add(h);
      if (old?.hash) changed.add(old.hash);
    }
  }
  for (const [id, old] of Object.entries(before)) {
    if (id in next) continue;
    const h = old?.hash?.toLowerCase();
    if (h) changed.add(h);
  }
  return { next, changedHashes: [...changed] };
}

type LinkFinished = { finished?: boolean };

/**
 * The stored links whose local progress is finished but whose Hardcover link is not: the one-time
 * catch-up list. Returned in stored key order with numeric torrent ids.
 */
export function linksNeedingCatchUp<T extends LinkFinished>(
  links: Record<string, T>,
  progress: Record<string, { finished?: boolean }>,
): { torrentId: number; link: T }[] {
  const out: { torrentId: number; link: T }[] = [];
  for (const [key, link] of Object.entries(links)) {
    if (!link || link.finished) continue;
    if (progress[key]?.finished !== true) continue;
    const torrentId = Number(key);
    if (!Number.isInteger(torrentId)) continue;
    out.push({ torrentId, link });
  }
  return out;
}
