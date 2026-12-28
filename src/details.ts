// Book details from the catalogues: the automatic lookup for books that did not come through
// Discover, and the search behind the Edit details sheet. Only ever reads from Hardcover.
// Docs: https://performance-partners.apple.com/search-api · https://openlibrary.org/dev/docs/api/search
import type { TBTorrent } from './torbox';
import { saveAutoDetails, type BookMeta } from './storage';
import { fetchWithTimeout } from './fetch-timeout';
import { getHcToken, searchBooks } from './hardcover';
import { isBareHash, parseBookName, parsedDetails } from './book-name';
import { dedupeCandidates, matchTitle } from './title-match';
import { needsDetails } from './meta-fill';

const FAILED_RETRY_MS = 10 * 60 * 1000; // the library refreshes every few seconds at times: don't hammer a source that refused
const inFlight = new Set<string>();
const failedAt = new Map<string, number>();

export type DetailsCandidate = { title: string; author?: string; cover?: string; source: string };

async function getJSON(url: string) {
  const res = await fetchWithTimeout(url, { headers: { 'User-Agent': 'Earmark audiobook app' } }, 20_000);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function apple(q: string): Promise<DetailsCandidate[]> {
  const json = await getJSON(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=audiobook&limit=10`);
  return ((json.results ?? []) as any[]).filter((r) => r.collectionName).map((r) => ({
    title: String(r.collectionName),
    author: r.artistName ? String(r.artistName) : undefined,
    cover: r.artworkUrl100 ? String(r.artworkUrl100).replace(/\/\d+x\d+bb\./, '/600x600bb.') : undefined,
    source: 'Apple Books',
  }));
}

async function openLibrary(q: string): Promise<DetailsCandidate[]> {
  const json = await getJSON(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=10&fields=title,author_name,cover_i`);
  return ((json.docs ?? []) as any[]).filter((d) => d.title).map((d) => ({
    title: String(d.title),
    author: d.author_name?.[0] ? String(d.author_name[0]) : undefined,
    cover: d.cover_i ? `https://covers.openlibrary.org/b/id/${Number(d.cover_i)}-M.jpg` : undefined,
    source: 'Open Library',
  }));
}

/** Null unless the user has connected Hardcover: not asked, rather than an empty answer. */
async function hardcover(q: string): Promise<DetailsCandidate[] | null> {
  if (!(await getHcToken())) return null;
  return (await searchBooks(q)).map((b) => ({ title: b.title, author: b.authors?.[0], cover: b.image, source: 'Hardcover' }));
}

const SOURCES: ((q: string) => Promise<DetailsCandidate[] | null>)[] = [apple, openLibrary, hardcover];

/** Every source's results for the Edit details sheet, one row per book. Throws only when every source asked failed. */
export async function searchCandidates(query: string): Promise<DetailsCandidate[]> {
  const settled = await Promise.allSettled(SOURCES.map((s) => s(query)));
  const results: DetailsCandidate[] = [];
  let asked = 0, failed = 0;
  for (const r of settled) {
    if (r.status === 'rejected') { asked++; failed++; }
    else if (r.value !== null) { asked++; results.push(...r.value); }
  }
  if (asked > 0 && failed === asked) throw new Error('Could not reach the book catalogues');
  return dedupeCandidates(results);
}

/**
 * Looks one torrent name up, a source at a time until one plainly has the book. Falls back to the
 * parsed name; null when a source could not be reached, so a no-match made offline is not kept.
 */
export async function lookupDetails(name: string): Promise<BookMeta | null> {
  const parsed = parseBookName(name);
  let failed = false;
  for (const source of SOURCES) {
    let match: DetailsCandidate | undefined;
    try {
      const found = await source(parsed.query);
      match = found ? matchTitle(name, found) : undefined;
    } catch { failed = true; }
    if (!match) continue;
    const out: BookMeta = { title: match.title, detailsSource: 'auto', detailsChecked: Date.now() };
    const author = match.author ?? parsed.author;
    if (author) out.author = author;
    if (parsed.narrator) out.narrator = parsed.narrator;
    if (match.cover) out.cover = match.cover;
    return out;
  }
  return failed ? null : { ...parsedDetails(name), detailsChecked: Date.now() };
}

/** The name to look a book up by, or null while TorBox only knows its hash and nobody has named it. */
export const lookupName = (b: TBTorrent, m?: BookMeta) =>
  (!isBareHash(b.name, b.hash) ? b.name : [m?.title, m?.author].filter(Boolean).join(' - ') || null);

/** Looks up books that only have their torrent name, three at a time, and saves what it finds. */
export async function fillMissingDetails(
  books: TBTorrent[], meta: Record<string, BookMeta>, onFound: (all: Record<string, BookMeta>) => void,
) {
  const now = Date.now();
  const queue = books.filter((b) => {
    const key = b.hash?.toLowerCase();
    return !!key && !inFlight.has(key) && now - (failedAt.get(key) ?? 0) > FAILED_RETRY_MS && needsDetails(b.name, key, meta[key], now);
  });
  if (!queue.length) return;
  const keys = queue.map((b) => b.hash.toLowerCase());
  keys.forEach((k) => inFlight.add(k));
  const names = Object.fromEntries(queue.map((b) => [b.hash.toLowerCase(), b.name]));
  const found: Record<string, BookMeta> = {};
  try {
    await Promise.all(Array.from({ length: 3 }, async () => {
      for (let b = queue.shift(); b; b = queue.shift()) {
        const key = b.hash.toLowerCase();
        const patch = await lookupDetails(b.name).catch(() => null);
        if (patch) found[key] = patch; else failedAt.set(key, Date.now());
      }
    }));
    if (Object.keys(found).length) onFound(await saveAutoDetails(found, names));
  } finally {
    keys.forEach((k) => inFlight.delete(k));
  }
}
