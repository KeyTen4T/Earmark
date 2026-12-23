// "The story so far": what happened in each chapter the listener has finished, and who they met there.
// Pure, like quiz.ts and previously.ts, and under the same rules: only text before the listener's spot is sent,
// and every line must quote it, which a second request then checks. Here an unchecked line is never kept,
// because these are saved.
import { heardRange, plain, str } from './quiz';
import { applyPreviouslyCheck, previouslyCheckPrompt, readPreviously, type TextTarget } from './previously';
import { mentions } from './whos-this';
import { locate, paragraphStartWord, timeForWord, type ReadalongRecord } from './readalong/anchors';

/** An audio file in play order with the chapters inside it, if any. */
export type StoryFile = { id: number; index: number; name: string; chapters: { title: string; start: number }[] | null };
type Text = { record: ReadalongRecord; paragraphs: string[]; wordToPara: Int32Array | number[] };

/** A chapter, and the paragraphs `[from, to)` it covers. */
export type StoryChapter = {
  key: string; name: string; fileId: number; index: number; start: number;
  from: number; to: number;
  /** All of it lies before the listener's spot. */
  heard: boolean;
};
export type StoryPerson = { name: string; /** Where the text first names them. */ para: number };
export type ChapterStory = { lines: string[]; people: StoryPerson[] };

type Spot = { index: number; position: number };
/**
 * Where the story ends: at the listener's spot, or where they came from after jumping ahead, so that what lies in
 * between is not told. Going back ends it at the earlier spot; while a clip plays, `clip` is the place they left.
 */
export function storyPlace(now: Spot, jump: Spot | null, clip: Spot | null): Spot {
  if (clip) return clip;
  return jump && (jump.index < now.index || (jump.index === now.index && jump.position < now.position)) ? jump : now;
}

/** Less text than this is an opening credit or a part title. */
const MIN_CHARS = 1_200;
/** One request's worth: Groq allows 8,000 tokens a minute. */
export const PART_CHARS = 14_000;
/** Of a very long chapter, this many parts spread over it are read. */
const MAX_PARTS = 8;
const MAX_PEOPLE = 5;

/**
 * The chapters of the book being heard that have text to go with them, in order. `here` is the name of the one the
 * listener is in, null when they are all behind.
 */
export function storyChapters(t: TextTarget, text: Text, files: StoryFile[]): { chapters: StoryChapter[]; here: string | null; divided: boolean } {
  const { record, paragraphs, wordToPara } = text;
  const range = heardRange(t, record, wordToPara);
  const a = files.findIndex((f) => f.id === t.fromFile), z = files.findIndex((f) => f.id === t.toFile);
  const mine = a < 0 || z < a ? [] : files.slice(a, z + 1);
  const chapters: StoryChapter[] = [];
  let here: string | null = null;
  for (const f of mine) {
    const timed = record.files.find((x) => x.id === f.id);
    const last = timed?.anchors[timed.anchors.length - 1];
    const marks = f.chapters?.length ? f.chapters : [{ title: f.name, start: 0 }];
    const open = f.id === t.toFile && t.until != null; // the file the listener is in
    marks.forEach((m, i) => {
      const end = marks[i + 1]?.start ?? null;
      const passed = !open || (end != null && end <= t.until!);
      if (!passed && here === null) here = m.title;
      if (!timed || !last) return;
      const from = locate(record, wordToPara, f.id, m.start)?.para;
      // Without a known end, the last anchor is as far as the timing reaches.
      const to = end == null ? last[1] + 1 : locate(record, wordToPara, f.id, end)?.para;
      if (from == null || to == null) return; // a read-along still being built has no timing here
      const lo = Math.max(from, record.files.find((x) => x.id === t.fromFile)!.anchors[0]?.[1] ?? 0);
      if (paragraphs.slice(lo, to).reduce((n, p) => n + p.length, 0) < MIN_CHARS) return;
      chapters.push({
        key: `${f.id}:${Math.round(m.start)}:${end == null ? 'end' : Math.round(end)}`,
        name: m.title, fileId: f.id, index: f.index, start: m.start, from: lo, to, heard: passed && !!range && to <= range.to,
      });
    });
  }
  return { chapters, here, divided: mine.length > 1 || mine.some((f) => (f.chapters?.length ?? 0) > 1) };
}

/** A chapter's text in parts of about one request each. */
export function chapterParts(paragraphs: string[], c: Pick<StoryChapter, 'from' | 'to'>): string[] {
  const all = paragraphs.slice(c.from, c.to).map((p) => p.trim()).filter(Boolean).map((p) => p.slice(0, PART_CHARS));
  const total = all.reduce((n, p) => n + p.length + 1, 0);
  // Even parts, so that a chapter just over the limit does not end in a scrap.
  const size = total / Math.max(1, Math.ceil(total / PART_CHARS));
  const parts: string[] = [];
  let now = '';
  for (const p of all) {
    if (now && now.length + p.length / 2 > size) { parts.push(now); now = ''; }
    now += (now ? '\n' : '') + p;
  }
  if (now) parts.push(now);
  if (parts.length <= MAX_PARTS) return parts;
  return Array.from({ length: MAX_PARTS }, (_, i) => parts[Math.round((i * (parts.length - 1)) / (MAX_PARTS - 1))]);
}

/** Lines asked of each part, so that a chapter stays at two to four, or one a part when it is very long. */
const linesFor = (parts: number) => (parts === 1 ? 3 : parts <= 2 ? 2 : 1);

export function storyPrompt(t: Pick<TextTarget, 'title' | 'author'>, text: string, lines: number): string {
  return [
    `Below is a part of the novel "${t.title}"${t.author ? ` by ${t.author}` : ''} that a listener has already heard. Write their notes on it.`,
    `"lines": ${lines === 1 ? 'exactly 1 short sentence' : `${lines - 1} to ${lines} short sentences, in story order`}: what happens that matters for the story. At most 22 words each. Each sentence must make sense by itself, so use names instead of "he" or "she". Present tense, plain words, no opinions.`,
    `"people": up to ${MAX_PEOPLE} people who matter in this part. "name": the fullest name the text uses for them, a real name and not a description. "also": other names the text uses for the same person, only if the text shows it is the same person. If the text hides who somebody is, leave them out, even if you can tell.`,
    'Use ONLY the text. You may know this book: never use, mention or hint at anything that is not in the text, because the listener may not know the rest.',
    'Every line has a "quote": 6 to 20 consecutive words copied exactly from the text that prove it.',
    'Answer with JSON only: {"lines":[{"text":"...","quote":"..."}],"people":[{"name":"...","also":["..."]}]}',
    '',
    'TEXT',
    text,
  ].join('\n');
}

const PRONOUN = /^(?:i|me|he|him|she|her|they|them|it|we|us|you|sir|madam|ma.?am|(?:the )?narrator)$/i;

/** The people named in an answer whose first mention in the whole book falls in this chapter. */
export function firstMet(answers: any[], paragraphs: string[], c: Pick<StoryChapter, 'from' | 'to'>, bookFrom: number): StoryPerson[] {
  const heard = { paragraphs, from: bookFrom, at: c.from, to: c.to };
  const out: StoryPerson[] = [];
  const seen = new Set<string>();
  for (const x of answers.flatMap((a) => (Array.isArray(a?.people) ? a.people : []))) {
    const names = [str(x?.name), ...(Array.isArray(x?.also) ? x.also.map(str) : [])].filter((n) => /^\p{Lu}/u.test(n) && !PRONOUN.test(n));
    if (!str(x?.name) || names[0] !== str(x.name) || names.some((n) => seen.has(plain(n)))) continue;
    if (!mentions({ ...heard, from: c.from }, [names[0]]).length) continue; // not in this text at all
    names.forEach((n) => seen.add(plain(n)));
    const para = mentions(heard, names)[0];
    if (para >= c.from) out.push({ name: names[0], para });
  }
  return out.sort((a, b) => a.para - b.para);
}

/** Where to look for a first mention from: a read-along that starts mid-book must not make old friends new. */
export function bookStart(t: TextTarget, record: ReadalongRecord): number {
  const first = record.files.find((f) => f.id === t.fromFile)?.anchors[0];
  return first && first[0] < 300 && record.files[0]?.id === t.fromFile ? first[1] : 0;
}

/** Sums up one chapter. Null when nothing in the answers could be proved. What `ask` throws is passed on. */
export async function makeChapterStory(t: TextTarget, text: Text, c: StoryChapter, ask: (prompt: string, check: boolean) => Promise<any>): Promise<ChapterStory | null> {
  if (!c.heard) return null; // never, whatever the caller asks
  const parts = chapterParts(text.paragraphs, c);
  const answers: any[] = [];
  const drafts: ReturnType<typeof readPreviously> = [];
  for (const part of parts) {
    const max = linesFor(parts.length);
    const out = await ask(storyPrompt(t, part, max), false);
    answers.push(out);
    drafts.push(...readPreviously({ lines: out?.lines }, part).slice(0, max));
  }
  const kept = drafts.length ? applyPreviouslyCheck(drafts, await ask(previouslyCheckPrompt(drafts), true)) : null;
  if (!kept?.length) return null;
  return { lines: kept.map((l) => l.text), people: firstMet(answers, text.paragraphs, c, bookStart(t, text.record)) };
}

/** The second in the file at which a paragraph is read; the chapter's start when the timing cannot say. */
export function paragraphTime(text: Text, c: StoryChapter, para: number): number {
  return timeForWord(text.record, c.fileId, paragraphStartWord(text.wordToPara, para)) ?? c.start;
}

// ---- what is kept ----

/** Per book (info-hash): the text it was made from, and its chapters by key. */
export type SavedStories = Record<string, { text: string; at: number; chapters: Record<string, ChapterStory> }>;
const MAX_BOOKS = 20;

export function withChapter(all: SavedStories, hash: string, text: string, key: string, story: ChapterStory, now: number): SavedStories {
  const old = all[hash]?.text === text ? all[hash].chapters : {}; // another edition: its paragraphs are numbered differently
  const next = { ...all, [hash]: { text, at: now, chapters: { ...old, [key]: story } } };
  return Object.fromEntries(Object.entries(next).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_BOOKS));
}
