// Clips: moments saved from a book, with the words from the read-along and the listener's own note.
// Pure: no react-native/expo imports, so it runs under the Node test runner.
import { normalizeWords } from './readalong/anchors';

export type Clip = {
  id: string;
  /** Info-hash of the torrent, lowercase. */
  hash: string;
  fileId: number;
  /** Place of the file in the book, for when a re-added torrent numbers its files differently. */
  fileIndex: number;
  /** Seconds into the file when the button was pressed. */
  position: number;
  /** `position` is true audio time (the file has an MP3 seek map), not one player's reported time. */
  exact?: boolean;
  book: string;
  author?: string;
  chapter?: string;
  quote?: string;
  note?: string;
  created: number;
};

/** A clip starts this long before the press: people press just after the good part. */
export const CLIP_LEAD = 12;
const QUOTE_MAX = 500;

export const clipStart = (c: Pick<Clip, 'position'>) => Math.max(0, c.position - CLIP_LEAD);

/** Validates a synced clip; null (dropped) when it is malformed. */
export function clipFields(v: Record<string, unknown>): Clip | null {
  const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
  if (typeof v.id !== 'string' || !v.id || typeof v.hash !== 'string' || !v.hash) return null;
  if (!num(v.fileId) || !num(v.position) || !num(v.created)) return null;
  const out: Clip = {
    id: v.id, hash: v.hash.toLowerCase(), fileId: v.fileId, fileIndex: num(v.fileIndex) ? v.fileIndex : 0,
    position: v.position, book: typeof v.book === 'string' ? v.book : '', created: v.created,
  };
  if (v.exact === true) out.exact = true;
  for (const k of ['author', 'chapter', 'quote', 'note'] as const) {
    const s = v[k];
    if (typeof s === 'string' && s) out[k] = s;
  }
  return out;
}

/** Sentences of a paragraph; joined back they are the paragraph. */
export function sentences(text: string): string[] {
  return (text.match(/[^.!?…]*(?:[.!?…]+["'”’)\]]*(?=\s|$)\s*|[.!?…]+|$)/g) ?? [])
    .filter(Boolean)
    // A stop inside a word or number ("3.5", "U.S.A") is not an end: glue it to what follows.
    .reduce<string[]>((out, part) => {
      const last = out[out.length - 1];
      if (last && !/\s$/.test(last)) out[out.length - 1] = last + part;
      else out.push(part);
      return out;
    }, []);
}

/** The whole sentences containing the words `from`..`to` (global word indexes); the end is kept when it is long. */
export function quoteBetween(paragraphs: string[], wordToPara: ArrayLike<number>, from: number, to: number): string {
  if (!wordToPara.length) return '';
  const clamp = (w: number) => Math.max(0, Math.min(wordToPara.length - 1, w));
  const a = clamp(Math.min(from, to));
  const b = clamp(to);
  let word = a;
  while (word > 0 && wordToPara[word - 1] === wordToPara[a]) word--; // first word of the first paragraph
  const picked: string[] = [];
  for (let p = wordToPara[a]; p <= wordToPara[b]; p++) {
    for (const s of sentences(paragraphs[p] ?? '')) {
      const n = normalizeWords(s).length;
      if (n && word <= b && word + n > a) picked.push(s.trim());
      word += n;
    }
  }
  while (picked.length > 1 && picked.join(' ').length > QUOTE_MAX) picked.shift();
  const text = picked.join(' ');
  return text.length > QUOTE_MAX ? `…${text.slice(text.length - QUOTE_MAX).replace(/^\S*\s/, '')}` : text;
}

/** Clips by book: the book clipped most recently first, each book's clips in listening order. */
export function clipsByBook(clips: Clip[]): { hash: string; book: string; author?: string; clips: Clip[] }[] {
  const groups = new Map<string, Clip[]>();
  for (const c of clips) groups.set(c.hash, [...(groups.get(c.hash) ?? []), c]);
  const newest = (list: Clip[]) => list.reduce((a, c) => (c.created > a.created ? c : a));
  return [...groups.entries()]
    .sort((a, b) => newest(b[1]).created - newest(a[1]).created)
    .map(([hash, list]) => ({
      hash, book: newest(list).book, author: newest(list).author,
      clips: [...list].sort((a, b) => a.fileIndex - b.fileIndex || a.position - b.position || a.created - b.created),
    }));
}

/** Plain text of a set of clips, for sharing or pasting into a notes app. */
export function clipsText(clips: Clip[], time: (s: number) => string): string {
  return clipsByBook(clips).map((g) => [
    g.author ? `${g.book} by ${g.author}` : g.book,
    ...g.clips.map((c) => [
      [c.chapter, time(c.position)].filter(Boolean).join(' · '),
      c.quote ? `“${c.quote}”` : '', c.note ? `Note: ${c.note}` : '',
    ].filter(Boolean).join('\n')),
  ].join('\n\n')).join('\n\n\n');
}

/** Where the listener was before playing a clip. `ahead`: that spot is later in the book than the clip. */
export type ReturnSpot = { bookId: number; index: number; position: number; ahead: boolean };

export const isAhead = (a: { index: number; position: number }, b: { index: number; position: number }) =>
  a.index > b.index || (a.index === b.index && a.position > b.position);

/** Whether to offer the way back: same book, and not yet listened past the spot. */
export function showReturn(spot: ReturnSpot | null, now: { bookId?: number; index: number; position: number }): boolean {
  return !!spot && spot.bookId === now.bookId && (!spot.ahead || isAhead(spot, now));
}
