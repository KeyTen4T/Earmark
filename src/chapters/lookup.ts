// Chapter times for a recording that carries none of its own: the same edition is found in Audible's public
// catalogue, and its chapter times come from Audnexus (both free, without a key). A list from another recording
// would put every chapter in the wrong place, so title, author and running time must all agree, or there is none.
// No react-native/expo imports: the Node test runner feeds it a fake fetch.
import { fetchWithTimeout } from '../fetch-timeout';
import { authorsShareSurname, titlesPlausiblyMatch } from '../hardcover-api';
import { isSameBook } from '../title-match';
import { normalizeChapters, type EmbeddedChapter } from './embedded';

export type LookupBook = { title: string; author?: string; /** The file's length in seconds. */ duration: number };
/** The catalogues asked, in order: some editions are sold in one country only ("Philosopher's Stone" is British). */
const STORES = [{ api: 'api.audible.com', region: 'us' }, { api: 'api.audible.co.uk', region: 'uk' }];
type Product = { asin: string; title: string; authors: string[]; minutes: number };

/** Files may differ from the edition by this much, on top of the short "This is Audible" clips. */
export const RUNTIME_SLACK = 30;
/** Audible gives whole minutes, so this only picks what is worth asking Audnexus about. */
const MINUTE_SLACK = 2;
const MAX_ASKED = 3;
const TIMEOUT_MS = 15_000;

/** Longer chapters than this on average are discs or parts rather than chapters. */
const COARSE_SECONDS = 2 * 3600;
/** Whether what the file itself says about its chapters leaves something to look up. */
export const wantsLookup = (own: EmbeddedChapter[] | null, duration: number): boolean =>
  duration >= 1800 && (!own || duration / own.length > COARSE_SECONDS);

/** Raise this when the lookup learns to find more, so files that came up empty are asked about again. */
export const LOOKUP_RULES = 2;
const LOOKUP_AGAIN_MS = 30 * 24 * 60 * 60 * 1000;
/** Whether these rules already asked about a file within the last month. */
export const lookedLately = (f: { looked?: number; rules?: number }, now: number): boolean =>
  !!f.looked && f.rules === LOOKUP_RULES && now - f.looked < LOOKUP_AGAIN_MS;

/** A title without what Audible adds to tell editions apart: ", Book 1", "(Full-Cast Edition)", "(Narrated by X)". */
const plainTitle = (title: string): string => title
  .replace(/\s*[\[(][^\])]*\b(?:edition|narrated by|read by)\b[^\])]*[\])]/gi, '')
  .replace(/\s*,\s*book\s+\d+(?:\.\d+)?\s*$/i, '')
  .trim() || title;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** The editions that could be this recording, the nearest in length first. */
export function pickEditions(book: LookupBook, body: unknown): Product[] {
  const minutes = book.duration / 60;
  const title = plainTitle(book.title);
  return list((body as any)?.products)
    .map((p): Product => ({ asin: str(p?.asin), title: str(p?.title), authors: list(p?.authors).map((a) => str(a?.name)).filter(Boolean), minutes: num(p?.runtime_length_min) }))
    .filter((p) => /^[A-Z0-9]{10}$/.test(p.asin) && Math.abs(p.minutes - minutes) <= MINUTE_SLACK)
    .filter((p) => (book.author ? authorsShareSurname(book.author, p.authors) && titlesPlausiblyMatch(title, plainTitle(p.title))
      : isSameBook({ title }, { title: plainTitle(p.title) })))
    .sort((a, b) => Math.abs(a.minutes - minutes) - Math.abs(b.minutes - minutes))
    .slice(0, MAX_ASKED);
}

/** Audnexus's answer as chapters of this file, or null when the recording is not the same length. */
export function chaptersFromAudnexus(body: unknown, duration: number): EmbeddedChapter[] | null {
  const b = body as any;
  const runtime = num(b?.runtimeLengthMs) / 1000;
  const intro = num(b?.brandIntroDurationMs) / 1000, outro = num(b?.brandOutroDurationMs) / 1000;
  if (!(runtime > 0) || !(duration > 0) || b?.isAccurate === false) return null;
  // Copies often have Audible's opening or closing clip cut off; the nearest of these says which.
  const [best] = [{ cut: 0, shift: 0 }, { cut: intro, shift: intro }, { cut: outro, shift: 0 }, { cut: intro + outro, shift: intro }]
    .map((o) => ({ shift: o.shift, off: Math.abs(runtime - o.cut - duration) }))
    .sort((x, y) => x.off - y.off);
  if (best.off > RUNTIME_SLACK) return null;
  const raw = list(b?.chapters)
    .filter((c) => typeof c?.startOffsetMs === 'number' && Number.isFinite(c.startOffsetMs))
    .map((c) => ({ title: str(c.title), start: Math.max(0, c.startOffsetMs / 1000 - best.shift) }))
    .filter((c) => c.start < duration);
  return normalizeChapters(raw);
}

/** The chapters of this recording, or null when no edition surely matches. Throws when a service can't be reached. */
export async function lookupChapters(book: LookupBook, fetchImpl: typeof fetch = fetch): Promise<EmbeddedChapter[] | null> {
  if (!book.title.trim() || !(book.duration > 0)) return null;
  const q = [`title=${encodeURIComponent(book.title)}`, book.author ? `author=${encodeURIComponent(book.author)}` : '',
    'num_results=20', 'products_sort_by=Relevance', 'response_groups=product_attrs,product_desc,contributors'].filter(Boolean).join('&');
  const get = async (url: string): Promise<unknown> => {
    const res = await fetchWithTimeout(url, {}, TIMEOUT_MS, fetchImpl as any);
    if (res.status === 404) return null; // a book Audnexus does not have
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  for (const { api, region } of STORES) {
    for (const p of pickEditions(book, await get(`https://${api}/1.0/catalog/products?${q}`))) {
      const found = chaptersFromAudnexus(await get(`https://api.audnex.us/books/${p.asin}/chapters?region=${region}`), book.duration);
      if (found) return found;
    }
  }
  return null;
}
