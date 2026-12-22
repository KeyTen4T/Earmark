// The year in review: what a listener's year adds up to, and which cards are worth showing. Pure:
// no React Native, Expo or storage imports, so the Node test runner covers it (test/year-review.test.ts).
//
// Numbers are only as good as their source, and the cards say which is which:
// - hours: the listening log plus the one-time estimate of what came before it;
// - biggest day and streak: the log alone. The estimate puts a book's whole past on the day sync
//   first saw it, which would win "biggest day" without being one;
// - finished books: dated entries of the Finished shelf, plus books inside a series download that the
//   listener has moved past, which carry no date and count only when all listening to that download
//   falls in this year.
import { dayIndex, localDay, STREAK_MIN_WALL, type ListeningEstimate, type ListeningHours, type ListeningLog } from './listening-log';

export type ReviewBook = {
  key: string;
  title: string;
  author?: string;
  narrator?: string;
  cover?: string;
  finishedAt?: number;
  rating?: number;
  /** The TorBox ids its listening was logged under. Empty for a book read elsewhere. */
  torrentIds: string[];
};
/** A book inside a series download that is done, while the download as a whole is not. */
export type ReviewPart = { torrentId: string; title: string; author?: string };

export type ReviewInput = {
  year: number;
  now: number;
  log: ListeningLog;
  estimate: ListeningEstimate | null;
  hours: ListeningHours;
  books: ReviewBook[];
  parts: ReviewPart[];
};

export type ReviewTop = { title: string; author?: string; cover?: string; seconds: number; estimated: boolean };
export type ReviewPerson = { name: string; books: number; seconds: number };
export type ReviewFinished = { key: string; title: string; author?: string; cover?: string; rating?: number };

export type YearReview = {
  year: number;
  /** The year is still running. */
  soFar: boolean;
  seconds: number;
  /** How much of `seconds` is the estimate. */
  estimated: number;
  /** First tracked day when tracking missed the start of the year, else null. */
  trackedFrom: string | null;
  finished: ReviewFinished[];
  topBooks: ReviewTop[];
  authors: ReviewPerson[];
  narrators: ReviewPerson[];
  biggestDay: { day: string; seconds: number } | null;
  streak: number;
  /** Local hour (0-23) with the most listening, or null when too little is known. */
  peakHour: number | null;
  rated: ReviewFinished[];
  /** Tracked book time beyond the clock time it took: what a faster speed saved. */
  saved: number;
  /** Share of listening at 10 pm to 4 am, and at 5 to 9 am; null when too little is known. */
  nightShare: number | null;
  morningShare: number | null;
  /** The first author's share of the listening that has a known book. */
  topAuthorShare: number;
  /** Different books listened to or finished, and the authors behind them. */
  bookCount: number;
  authorCount: number;
  activeDays: number;
  /** Share of the tracked listening that the three biggest days made up. */
  bigDayShare: number;
};

const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
const NOT_A_PERSON = /^(?:various|unknown|anonymous|n a|full cast|a full cast|full cast recording|multiple|others?)(?: (?:authors?|narrators?|artists?|readers?))?$/;

/** The people in a credit line. "Herbert, Frank" stays one person: only full names split at a comma. */
export function people(credit?: string): string[] {
  const out: string[] = [];
  for (const chunk of (credit ?? '').split(/\s*(?:;|&|\band\b|\bwith\b)\s*/i)) {
    const parts = chunk.split(/\s*,\s*/).filter(Boolean);
    for (const p of parts.every((x) => x.includes(' ')) ? parts : [chunk]) {
      const name = p.trim();
      if (name && !NOT_A_PERSON.test(plain(name)) && !out.some((x) => plain(x) === plain(name))) out.push(name);
    }
  }
  return out;
}

/** The same book on two shelves (TorBox and read elsewhere) must count once. */
export const sameBook = (a: { title: string; author?: string }, b: { title: string; author?: string }) => {
  if (plain(a.title) !== plain(b.title)) return false;
  if (!a.author || !b.author) return true;
  const last = (s: string) => new Set(people(s).map((p) => plain(p.includes(',') ? p.split(',')[0] : p).split(' ').pop()));
  const mine = last(a.author);
  return [...last(b.author)].some((x) => mine.has(x));
};

/** A finished book with no recorded time still has to rank somewhere among authors. Never shown. */
const NOMINAL_BOOK = 10 * 3600;
const PEAK_MIN = 5 * 3600;

export function yearReview(input: ReviewInput): YearReview {
  const { year, now, log, estimate } = input;
  const y = String(year);
  const inYear = (at?: number): at is number => !!num(at) && new Date(at as number).getFullYear() === year;

  // Seconds per torrent id in the year, and which ids were also listened to in another year.
  const tracked = new Map<string, number>(), guessed = new Map<string, number>(), otherYears = new Set<string>();
  const add = (m: Map<string, number>, id: string, s: number) => { if (s > 0) m.set(id, (m.get(id) ?? 0) + s); };
  const days = new Map<string, { book: number; wall: number }>();
  for (const device of Object.values(log ?? {})) for (const [day, torrents] of Object.entries(device ?? {})) {
    for (const [id, leaf] of Object.entries(torrents ?? {})) {
      if (!day.startsWith(`${y}-`)) { if (num(leaf.book)) otherYears.add(id); continue; }
      add(tracked, id, num(leaf.book));
      const d = days.get(day) ?? { book: 0, wall: 0 };
      d.book += num(leaf.book); d.wall += num(leaf.wall);
      days.set(day, d);
    }
  }
  const guess = (id: string, day: string, s: number) => { if (day.startsWith(`${y}-`)) add(guessed, id, s); else if (s > 0) otherYears.add(id); };
  for (const [day, torrents] of Object.entries(estimate?.days ?? {})) for (const [id, s] of Object.entries(torrents)) guess(id, day, num(s));
  for (const [id, b] of Object.entries(estimate?.books ?? {})) if (num(b.at)) guess(id, localDay(b.at), num(b.seconds));
  const sum = (m: Map<string, number>) => [...m.values()].reduce((n, s) => n + s, 0);
  const estimated = sum(guessed);

  // Tracking counts as missing the start of the year when its first day of all comes after the first week.
  let first: string | null = null;
  for (const device of Object.values(log ?? {})) for (const day of Object.keys(device ?? {})) if (!first || day < first) first = day;
  const trackedFrom = first && first.startsWith(`${y}-`) && first > `${y}-01-07` ? first : null;

  // Finished in the year, newest first, each book once.
  const finished: ReviewBook[] = [];
  for (const b of input.books.filter((x) => inYear(x.finishedAt)).sort((a, b) => b.finishedAt! - a.finishedAt!)) {
    const same = finished.find((x) => sameBook(x, b));
    if (!same) { finished.push({ ...b }); continue; }
    same.cover ??= b.cover; same.rating ??= b.rating; same.author ??= b.author; same.narrator ??= b.narrator;
    same.torrentIds = [...same.torrentIds, ...b.torrentIds];
  }
  for (const p of input.parts) {
    const heard = (tracked.get(p.torrentId) ?? 0) + (guessed.get(p.torrentId) ?? 0);
    // Finished on another date elsewhere on the shelf, or possibly in an earlier year: leave it out.
    if (!heard || otherYears.has(p.torrentId) || input.books.some((b) => num(b.finishedAt) && sameBook(b, p))) continue;
    if (finished.some((b) => sameBook(b, p))) continue;
    // Its undated entry on the shelf may have a cover and a rating.
    const known = input.books.find((b) => !b.torrentIds.length && sameBook(b, p));
    finished.push({ key: `part:${p.torrentId}:${plain(p.title)}`, title: p.title, author: p.author, cover: known?.cover, rating: known?.rating, torrentIds: [] });
  }

  // Listening per book: ids of the same book are added up, and an id nobody can name is left out.
  const heard: { book: ReviewBook; seconds: number; estimated: boolean }[] = [];
  for (const book of input.books) {
    const ids = [...new Set(book.torrentIds)];
    const seconds = ids.reduce((n, id) => n + (tracked.get(id) ?? 0) + (guessed.get(id) ?? 0), 0);
    if (seconds > 0) heard.push({ book, seconds, estimated: ids.some((id) => guessed.has(id)) });
  }
  heard.sort((a, b) => b.seconds - a.seconds);

  const rank = (field: 'author' | 'narrator'): ReviewPerson[] => {
    const by = new Map<string, ReviewPerson & { weight: number }>();
    const credit = (line: string | undefined, seconds: number, books: number, weight: number) => {
      for (const name of people(line)) {
        const p = by.get(plain(name)) ?? { name, books: 0, seconds: 0, weight: 0 };
        p.books += books; p.seconds += seconds; p.weight += weight;
        by.set(plain(name), p);
      }
    };
    for (const h of heard) credit(h.book[field], h.seconds, 0, h.seconds);
    for (const f of finished) {
      const known = heard.some((h) => h.book.key === f.key || sameBook(h.book, f)) || f.key.startsWith('part:');
      credit(f[field], 0, 1, known ? 0 : NOMINAL_BOOK);
    }
    return [...by.values()].sort((a, b) => b.weight - a.weight || b.books - a.books || a.name.localeCompare(b.name))
      .slice(0, 5).map(({ weight: _w, ...p }) => p);
  };

  let biggestDay: YearReview['biggestDay'] = null;
  for (const [day, t] of days) if (t.book > (biggestDay?.seconds ?? 0)) biggestDay = { day, seconds: t.book };
  let streak = 0, run = 0, prev = NaN;
  for (const i of [...days].filter(([, t]) => t.wall >= STREAK_MIN_WALL).map(([d]) => dayIndex(d)!).sort((a, b) => a - b)) {
    run = i === prev + 1 ? run + 1 : 1;
    prev = i;
    streak = Math.max(streak, run);
  }

  const byHour = new Array<number>(24).fill(0);
  for (const device of Object.values(input.hours ?? {})) (device?.[y] ?? []).forEach((s, h) => { if (h < 24) byHour[h] += num(s); });
  const hourTotal = byHour.reduce((n, s) => n + s, 0);
  const share = (hours: number[]) => (hourTotal >= PEAK_MIN ? hours.reduce((n, h) => n + byHour[h], 0) / hourTotal : null);
  const peakHour = hourTotal >= PEAK_MIN ? byHour.indexOf(Math.max(...byHour)) : null;

  const all: ReviewBook[] = [];
  // A series download and the books in it are not different books: its finished ones stand for it.
  const seriesIds = new Set(input.parts.map((p) => p.torrentId));
  for (const b of [...finished, ...heard.map((h) => h.book).filter((b) => !b.torrentIds.some((id) => seriesIds.has(id)))]) if (!all.some((x) => sameBook(x, b))) all.push(b);
  const authors = rank('author');
  const dayBooks = [...days.values()].map((d) => d.book).sort((a, b) => b - a);
  const trackedBook = dayBooks.reduce((n, s) => n + s, 0);
  const heardTotal = heard.reduce((n, h) => n + h.seconds, 0);

  const show = ({ key, title, author, cover, rating }: ReviewBook): ReviewFinished => ({ key, title, author, cover, rating });
  return {
    year, soFar: new Date(now).getFullYear() === year,
    seconds: sum(tracked) + estimated, estimated, trackedFrom,
    finished: finished.map(show),
    topBooks: heard.slice(0, 5).map((h) => ({ title: h.book.title, author: h.book.author, cover: h.book.cover, seconds: h.seconds, estimated: h.estimated })),
    authors, narrators: rank('narrator'),
    biggestDay, streak, peakHour,
    saved: Math.max(0, trackedBook - [...days.values()].reduce((n, d) => n + d.wall, 0)),
    nightShare: share([22, 23, 0, 1, 2, 3]), morningShare: share([5, 6, 7, 8]),
    topAuthorShare: heardTotal > 0 && authors[0] ? authors[0].seconds / heardTotal : 0,
    bookCount: all.length, authorCount: new Set(all.flatMap((b) => people(b.author).map(plain))).size,
    activeDays: days.size, bigDayShare: trackedBook > 0 ? (dayBooks[0] + (dayBooks[1] ?? 0) + (dayBooks[2] ?? 0)) / trackedBook : 0,
    rated: finished.filter((b) => num(b.rating)).sort((a, b) => b.rating! - a.rating!).slice(0, 5).map(show),
  };
}

/** The year to offer: the one just ended through January, otherwise the current one. */
export function reviewYear(now: number): number {
  const d = new Date(now);
  return d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear();
}
/** December and January, when the Library points at it. The stats screen has it all year. */
export const reviewSeason = (now: number) => [0, 11].includes(new Date(now).getMonth());

export type ReviewCard = 'topBook' | 'time' | 'finished' | 'people' | 'inside' | 'rated' | 'rhythm' | 'type' | 'summary';
/** The cards with something real to say, in order. Empty when the year holds nothing yet. */
export function reviewCards(r: YearReview, inside = false): ReviewCard[] {
  const cards: ReviewCard[] = [];
  if (r.topBooks.length && r.topBooks[0].seconds >= 1800) cards.push('topBook');
  if (r.seconds >= 3600) cards.push('time');
  if (r.finished.length) cards.push('finished');
  if (r.authors.length || r.narrators.length) cards.push('people');
  if (inside) cards.push('inside');
  if (r.rated.length) cards.push('rated');
  if (r.streak >= 2 || (r.biggestDay && r.biggestDay.seconds >= 1800)) cards.push('rhythm');
  if (r.seconds >= 5 * 3600 || r.finished.length >= 3) cards.push('type');
  return r.seconds >= 3600 || r.finished.length ? [...cards, 'summary'] : [];
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "7 October" for a `YYYY-MM-DD` day. */
export function dayName(day: string): string {
  const [, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}
/** "10 pm", "midnight" or "noon". */
export function hourName(h: number): string {
  return h === 0 ? 'midnight' : h === 12 ? 'noon' : `${h % 12} ${h < 12 ? 'am' : 'pm'}`;
}
