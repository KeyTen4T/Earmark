// Chapter times for a recording that carries none of its own: the same edition is found in Audible's public
// catalogue, and its chapter times come from Audnexus (both free, without a key). A list from another recording
// would put every chapter in the wrong place, so title, author and running time must all agree, or there is none.
// No react-native/expo imports: the Node test runner feeds it a fake fetch.
import { fetchWithTimeout } from '../fetch-timeout';
import { authorsShareSurname, titlesPlausiblyMatch } from '../hardcover-api';
import { fileTitle } from '../quiz';
import { isSameBook } from '../title-match';
import { normalizeChapters, type EmbeddedChapter } from './embedded';

/** "Book 3" of a volume that Audible sells whole. */
export type Section = { kind: string; number: number };
export type LookupBook = {
  title: string; author?: string; /** The file's length in seconds. */ duration: number;
  /** Tried when `title` finds nothing: "The Two Towers" of "The Lord of the Rings - The Two Towers". */ also?: string;
  /** What the file's name says it is a part of. */ section?: Section;
};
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
export const LOOKUP_RULES = 3;
const LOOKUP_AGAIN_MS = 30 * 24 * 60 * 60 * 1000;
/** Whether these rules already asked about a file within the last month. */
export const lookedLately = (f: { looked?: number; rules?: number }, now: number): boolean =>
  !!f.looked && f.rules === LOOKUP_RULES && now - f.looked < LOOKUP_AGAIN_MS;

/** A title without what Audible adds to tell editions apart: ", Book 1", "(Full-Cast Edition)", "(Narrated by X)". */
const plainTitle = (title: string): string => title
  .replace(/\s*[\[(][^\])]*\b(?:edition|narrated by|read by)\b[^\])]*[\])]/gi, '')
  .replace(/\s*,\s*book\s+\d+(?:\.\d+)?\s*$/i, '')
  .trim() || title;

const WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii'];
const NUMBER = `(\\d{1,2}|${[...WORDS, ...ROMAN].join('|')})`;
const numberOf = (s: string): number => {
  const w = s.toLowerCase();
  return Number(w) || WORDS.indexOf(w) + 1 || ROMAN.indexOf(w) + 1;
};
const SECTION_END = new RegExp(`^(.*\\S)[\\s,(\\[–—-]+(book|part)\\s+${NUMBER}[)\\]]?\\s*$`, 'i');
const SECTION_START = new RegExp(`^\\s*(book|part)\\s+${NUMBER}\\b`, 'i');

/** What to look for, from a title or the name of one file of a set: "The Two Towers Book 3" is Book 3 of "The Two Towers". */
export function lookupNames(name: string, author = '', inSet = false): Pick<LookupBook, 'title' | 'also' | 'section'> {
  const m = SECTION_END.exec(name);
  const whole = m ? m[1] : name;
  const title = inSet ? fileTitle(whole, author) : whole;
  const last = title.split(/\s+[-–—]\s+|:\s+/).pop()!.trim();
  return { title, ...(last && last !== title ? { also: last } : {}), ...(m ? { section: { kind: m[2].toLowerCase(), number: numberOf(m[3]) } } : {}) };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** The editions of this book by this author, whatever their length. */
function sameTitle(book: LookupBook, body: unknown): Product[] {
  const title = plainTitle(book.title);
  return list((body as any)?.products)
    .map((p): Product => ({ asin: str(p?.asin), title: str(p?.title), authors: list(p?.authors).map((a) => str(a?.name)).filter(Boolean), minutes: num(p?.runtime_length_min) }))
    .filter((p) => /^[A-Z0-9]{10}$/.test(p.asin))
    .filter((p) => (book.author ? authorsShareSurname(book.author, p.authors) && titlesPlausiblyMatch(title, plainTitle(p.title))
      : isSameBook({ title }, { title: plainTitle(p.title) })));
}

/** The editions that could be this recording, the nearest in length first. */
export function pickEditions(book: LookupBook, body: unknown): Product[] {
  const minutes = book.duration / 60;
  return sameTitle(book, body)
    .filter((p) => Math.abs(p.minutes - minutes) <= MINUTE_SLACK)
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

/** The longer editions a file named "Book 3" could be cut from. Without a known author there is too little to go by. */
export function pickVolumes(book: LookupBook, body: unknown): Product[] {
  if (!book.section || !book.author) return [];
  return sameTitle(book, body).filter((p) => p.minutes > book.duration / 60 + MINUTE_SLACK).slice(0, MAX_ASKED);
}

/** The chapters of one "Book" of an edition, or null when its own marks do not give that part this file's length. */
export function sectionFromAudnexus(body: unknown, section: Section, duration: number): EmbeddedChapter[] | null {
  const b = body as any;
  const runtime = num(b?.runtimeLengthMs) / 1000;
  if (!(runtime > 0) || !(duration > 0) || b?.isAccurate === false) return null;
  const all = list(b?.chapters)
    .filter((c) => typeof c?.startOffsetMs === 'number' && Number.isFinite(c.startOffsetMs))
    .map((c) => ({ title: str(c.title), start: c.startOffsetMs / 1000 }))
    .sort((x, y) => x.start - y.start);
  const marks = all.flatMap((c) => {
    const m = SECTION_START.exec(c.title);
    return m && m[1].toLowerCase() === section.kind ? [{ number: numberOf(m[2]), start: c.start }] : [];
  });
  const at = marks.findIndex((m) => m.number === section.number);
  if (at < 0) return null;
  // What comes before the first mark (credits, a prologue) belongs to the first part.
  const first = marks[0].number === section.number;
  const next = marks.slice(at).find((m) => m.number !== section.number);
  const from = first ? 0 : marks[at].start, to = next ? next.start : runtime;
  const intro = first ? num(b?.brandIntroDurationMs) / 1000 : 0, outro = next ? 0 : num(b?.brandOutroDurationMs) / 1000;
  const [best] = [{ cut: 0, shift: 0 }, { cut: intro, shift: intro }, { cut: outro, shift: 0 }, { cut: intro + outro, shift: intro }]
    .map((o) => ({ shift: o.shift, off: Math.abs(to - from - o.cut - duration) }))
    .sort((x, y) => x.off - y.off);
  if (best.off > RUNTIME_SLACK) return null;
  return normalizeChapters(all.filter((c) => c.start >= from && c.start < to)
    .map((c) => ({ title: c.title, start: Math.max(0, c.start - from - best.shift) }))
    .filter((c) => c.start < duration));
}

/** The chapters of this recording, or null when no edition surely matches. Throws when a service can't be reached. */
export async function lookupChapters(book: LookupBook, fetchImpl: typeof fetch = fetch): Promise<EmbeddedChapter[] | null> {
  if (!book.title.trim() || !(book.duration > 0)) return null;
  const get = async (url: string): Promise<unknown> => {
    const res = await fetchWithTimeout(url, {}, TIMEOUT_MS, fetchImpl as any);
    if (res.status === 404) return null; // a book Audnexus does not have
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  for (const title of [book.title, book.also].filter((t): t is string => !!t?.trim())) {
    const wanted = { ...book, title };
    const q = [`title=${encodeURIComponent(title)}`, book.author ? `author=${encodeURIComponent(book.author)}` : '',
      'num_results=20', 'products_sort_by=Relevance', 'response_groups=product_attrs,product_desc,contributors'].filter(Boolean).join('&');
    for (const { api, region } of STORES) {
      const products = await get(`https://${api}/1.0/catalog/products?${q}`);
      const times = (p: Product) => get(`https://api.audnex.us/books/${p.asin}/chapters?region=${region}`);
      for (const p of pickEditions(wanted, products)) {
        const found = chaptersFromAudnexus(await times(p), book.duration);
        if (found) return found;
      }
      for (const p of pickVolumes(wanted, products)) {
        const found = sectionFromAudnexus(await times(p), book.section!, book.duration);
        if (found) return found;
      }
    }
  }
  return null;
}
