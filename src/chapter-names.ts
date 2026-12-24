// What the chapter list shows: file names made readable, and lengths worked out from file sizes. Pure, so the
// Node test runner covers it. For display only: the quiz, the read-along and the series shelf read the raw
// names (`chapterTitle`), where a number or the book's title is a clue.

const LABEL = 'chapter|part|book|track|disc|disk|cd|section|side|volume|episode|act';
const LEAD = /^(\d{1,3})(?:\s*[-–—.:)_]+\s*|\s+|$)/;
const DISC_LEAD = /^(\d{1,2})[-.](\d{1,3})(?:\s*[-–—.:)_]+\s*|\s+|$)/;

/** The part every name starts with, up to its last separator: "Dune - 01" and "Dune - 02" share "Dune - ". */
function sharedStart(names: string[]): number {
  let n = names[0].length;
  for (const name of names) {
    let i = 0;
    while (i < n && i < name.length && name[i] === names[0][i]) i++;
    n = i;
  }
  const same = names[0].slice(0, n);
  const cut = Math.max(...[' - ', ' – ', ' — ', ': '].map((sep) => { const i = same.lastIndexOf(sep); return i < 0 ? 0 : i + sep.length; }));
  if (cut) return cut;
  // "Salt Road 01", "Salt Road 02": no separator, but only the number differs. "Chapter 1" keeps its word.
  const words = /^(.*\D\s)\d*$/.exec(same)?.[1] ?? '';
  return words && !new RegExp(`\\b(?:${LABEL})\\.?\\s*$`, 'i').test(words) && names.every((x) => /^\d{1,3}(?!\d)/.test(x.slice(words.length))) ? words.length : 0;
}

/** "1965 - Dune", "1969 - Dune Messiah": the year a book came out, before its title. */
const YEAR_LEAD = /^(?:1[89]|20)\d\d\s+[-–—]\s+(?=\S)/;

const rising = (keys: number[]) => keys.every((k, i) => i === 0 || k > keys[i - 1]);

/**
 * Readable names for a book's chapters, in order. A leading number goes only when every name has one and they
 * count upwards, so "1984" or "12 Rules" in an unnumbered list stays whole. Anything unclear is left alone.
 */
export function tidyChapterNames(raw: string[]): string[] {
  const names = raw.map((n) => n.replace(/\s+/g, ' ').trim());
  if (names.length < 2) return names;
  if (names.every((n) => YEAR_LEAD.test(n))) return names.map((n) => n.replace(YEAR_LEAD, ''));
  const start = sharedStart(names);
  let out = names.map((n) => n.slice(start));
  if (out.some((n) => !n)) out = names;

  const discs = out.map((n) => DISC_LEAD.exec(n));
  const leads = out.map((n) => LEAD.exec(n));
  if (discs.every(Boolean) && rising(discs.map((m) => Number(m![1]) * 1000 + Number(m![2])))) {
    out = out.map((n, i) => n.slice(discs[i]![0].length) || `Chapter ${i + 1}`);
  } else if (leads.every(Boolean) && rising(leads.map((m) => Number(m![1])))) {
    out = out.map((n, i) => n.slice(leads[i]![0].length) || `Chapter ${Number(leads[i]![1])}`);
  }
  // "chapter 05" -> "Chapter 5"
  const label = new RegExp(`^(${LABEL})\\s*0*(\\d+)\\b`, 'i');
  return out.map((n) => n.replace(label, (_m, word: string, num: string) => `${word === word.toUpperCase() && word.length < 3 ? word : word[0].toUpperCase() + word.slice(1).toLowerCase()} ${num}`));
}

/**
 * "The Return of the King Book 5" comes after "The Two Towers Book 3", though not in the alphabet. Only when the
 * names end in every number from 1 up, each once, and none starts with a number, which would be the order meant.
 */
export function byBookNumber<T>(items: T[], name: (item: T) => string): T[] {
  const keyed = items.map((item) => ({ item, n: /^\d/.test(name(item)) ? 0 : Number(/\b(?:book|part|vol(?:ume)?)\.?\s*(\d{1,2})[)\]]?\s*$/i.exec(name(item))?.[1] ?? 0) }))
    .sort((a, b) => a.n - b.n);
  return items.length > 1 && keyed.every((k, i) => k.n === i + 1) ? keyed.map((k) => k.item) : items;
}

const UNIT = 'one|two|three|four|five|six|seven|eight|nine';
const WORD_NUMBER = `(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\\s-]+(?:${UNIT}))?|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|${UNIT})`;
/** "5", "Five", "Chapter Five", "Five: The Gate"; not "Five Little Pigs". */
const NUMBERED = new RegExp(`\\d|^(?:${LABEL})\\s+${WORD_NUMBER}\\b|^${WORD_NUMBER}\\s*(?:$|[:.–—]|-\\s)`, 'i');

/**
 * The number shown beside each name. None when most names carry their own: after a prologue the place in the list
 * is another number, and "16 Fourteen" confuses.
 */
export function chapterNumbers(names: string[]): string[] {
  const own = names.map((n) => NUMBERED.test(n));
  const most = own.filter(Boolean).length * 2 >= names.length;
  return names.map((_, i) => (most || own[i] ? '' : String(i + 1)));
}

/** "25 min", "1 h 5 min"; empty when the length is not known. */
export function fmtLength(seconds: number | null | undefined): string {
  if (!seconds || !(seconds > 0) || !Number.isFinite(seconds)) return '';
  const mins = Math.round(seconds / 60);
  if (mins < 1) return 'Under 1 min';
  const h = Math.floor(mins / 60), m = mins % 60;
  return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
}

/** Seconds per byte of the loaded file, for estimating the others; null until its length is known. */
export const secondsPerByte = (duration: number, size: number | undefined): number | null =>
  (duration > 0 && size && size > 0 ? duration / size : null);

/** Lengths of chapters inside one file, exact except that the last needs the file's own length. */
export function embeddedLengths(starts: number[], duration: number): (number | null)[] {
  return starts.map((s, i) => { const end = i + 1 < starts.length ? starts[i + 1] : duration; return end > s ? end - s : null; });
}

/** One row of the list: a fold for what is finished, a chapter by index, or a file that holds chapters or has yet to. */
export type ChapterRow = { kind: 'fold'; key: 'fold'; count: number } | { kind: 'chapter'; key: string; index: number }
  | { kind: 'files'; key: 'files'; count: number } | { kind: 'file'; key: string; index: number };

/** Finished chapters fold into one row; a single one is shown, as folding it would save nothing. */
export function chapterRows(count: number, current: number, open: boolean): ChapterRow[] {
  const done = Math.max(0, Math.min(current, count));
  const fold = done > 1;
  const rows: ChapterRow[] = fold ? [{ kind: 'fold', key: 'fold', count: done }] : [];
  for (let i = fold && !open ? done : 0; i < count; i++) rows.push({ kind: 'chapter', key: `c${i}`, index: i });
  return rows;
}

/** Several files, the current one with chapters inside: every file is a heading, and only this one's chapters show. */
export function fileRows(files: number, file: number, count: number, current: number, open: { files: boolean; chapters: boolean }): ChapterRow[] {
  const heading = (index: number): ChapterRow => ({ kind: 'file', key: `f${index}`, index });
  const before = Array.from({ length: Math.max(0, file) }, (_, i) => heading(i));
  const fold: ChapterRow[] = before.length > 1 ? [{ kind: 'files', key: 'files', count: before.length }] : [];
  return [...fold, ...(fold.length && !open.files ? [] : before), heading(file), ...chapterRows(count, current, open.chapters),
    ...Array.from({ length: Math.max(0, files - file - 1) }, (_, i) => heading(file + 1 + i))];
}

/** More pieces than this would blur together on a phone, so the strip becomes one plain bar. */
export const MAX_PIECES = 40;

/** How wide each chapter's piece of the book strip is; null when a plain bar is better. */
export function stripWeights(lengths: (number | null | undefined)[]): number[] | null {
  if (lengths.length < 2 || lengths.length > MAX_PIECES) return null;
  const known = lengths.filter((n): n is number => !!n && n > 0);
  const mean = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  return lengths.map((n) => (n && n > 0 ? n : mean) / mean); // one of unknown length is drawn as average
}
