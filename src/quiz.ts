// "Catch me up": a short multiple-choice quiz on what the listener has already heard, each question
// with a recap for when it is missed. Pure: no react-native, expo or storage imports, so the Node
// test runner covers it (test/quiz.test.ts). The platform glue is in quiz-source.ts.
//
// Two rules hold everywhere:
// - Never past the listener's spot. Only text before it is sent, so the AI cannot quote what comes
//   next. It may still know a famous book by itself, which is why the prompt forbids it too.
// - A question made from the book's text must quote it, and the quote must really be in the passage
//   it names; otherwise the question is dropped. That proves the source, not the reasoning.

import { locate, type ReadalongRecord } from './readalong/anchors';
import { parseBookName } from './book-name';

export type QuizTarget =
  /** From the book's own text: first file, last file, and the second reached in the last one (null = all of it). */
  | { kind: 'text'; key: string; label: string; title: string; author?: string; fromFile: number; toFile: number; until: number | null }
  /** From what the AI remembers of a book the listener has finished. */
  | { kind: 'memory'; key: string; label: string; title: string; author?: string };

export type QuizQuestion = { question: string; options: string[]; answer: number; recap: string };
export type Quiz = { questions: QuizQuestion[]; fromText: boolean };

export const QUIZ_LENGTH = 8;
/** Characters of book text per quiz, about 4,500 tokens: Groq allows 8,000 a minute, answer included. */
export const TEXT_BUDGET = 18_000;
const PASSAGES = 9;
const MIN_HEARD_CHARS = 6_000;
/** Read-along timing is a little loose, so stop short of the listener's spot; much looser on MP3s that need a seek map. */
const MARGIN = 60;
const MARGIN_SEEK_MAP = 300;

export type QuizBook = {
  title: string;
  author?: string;
  /** Audio files in play order, with display names. */
  files: { id: number; name: string }[];
  /** Several books in one download, one per file. */
  series: boolean;
  at?: { fileId: number; position: number };
  finished?: boolean;
  record?: ReadalongRecord | null;
};

/**
 * The book's title from one file of a series download: "02 - Dune Messiah", "Book 2: Dune Messiah" and
 * "Frank Herbert - Dune 2 - Dune Messiah" are all "Dune Messiah". A title like "1984" stays.
 */
export function fileTitle(name: string, author = ''): string {
  const bare = name.replace(/^\s*(?:(?:book|vol(?:ume)?\.?)\s*\d+(?:\.\d+)?\s*[-–—:._)]*|0\d+\s+|\d{1,3}\s*[-–—._)]+)\s*(?=\S)/i, '');
  const all = bare.split(/\s+[-–—]\s+/);
  const others = all.filter((p) => plain(p) !== plain(author));
  const parts = others.length ? others : all;
  const unnumbered = parts.filter((p) => !/(?:^|\s)#?\d{1,2}$/.test(p.trim()));
  return parseBookName((unnumbered.length ? unnumbered : parts).join(' - ')).title || name;
}

/** What this listener can be quizzed on, most useful first. Empty when there is nothing safe to ask. */
export function quizTargets(b: QuizBook): QuizTarget[] {
  const cur = b.finished ? b.files.length - 1 : b.files.findIndex((f) => f.id === b.at?.fileId);
  if (cur < 0) return [];
  const until = b.finished ? null : b.at!.position;
  const timed = (id: number) => !!b.record?.files.some((f) => f.id === id && f.anchors.length > 0);
  const author = b.author || undefined;

  if (b.series) {
    const out: QuizTarget[] = [];
    // The current book first, then the ones before it, nearest first.
    for (let i = cur; i >= 0; i--) {
      const f = b.files[i];
      const title = fileTitle(f.name, author);
      const whole = i < cur || !!b.finished;
      if (timed(f.id)) out.push({ kind: 'text', key: `t:${f.id}`, label: whole ? title : `${title}, up to where you are`, title, author, fromFile: f.id, toFile: f.id, until: whole ? null : until });
      else if (whole) out.push({ kind: 'memory', key: `m:${f.id}`, label: title, title, author });
    }
    return out;
  }

  const heard = b.files.slice(0, cur + 1).filter((f) => timed(f.id));
  if (heard.length) {
    const last = heard[heard.length - 1];
    return [{
      kind: 'text', key: 't', label: b.finished ? b.title : `${b.title}, up to where you are`, title: b.title, author,
      fromFile: heard[0].id, toFile: last.id, until: last.id === b.files[cur].id ? until : null,
    }];
  }
  return b.finished ? [{ kind: 'memory', key: 'm', label: b.title, title: b.title, author }] : [];
}

/** The paragraphs `[from, to)` a text target covers, or null when the timing cannot say. */
export function heardRange(t: Extract<QuizTarget, { kind: 'text' }>, record: ReadalongRecord, wordToPara: Int32Array | number[]): { from: number; to: number } | null {
  const first = record.files.find((f) => f.id === t.fromFile);
  const last = record.files.find((f) => f.id === t.toFile);
  if (!first?.anchors.length || !last?.anchors.length) return null;
  const from = first.anchors[0][1];
  let to: number;
  if (t.until == null) to = last.anchors[last.anchors.length - 1][1] + 1;
  else {
    const spot = t.until - (last.seek ? MARGIN_SEEK_MAP : MARGIN);
    if (spot <= 0) {
      // Barely into this file: everything before it has still been heard.
      if (t.fromFile === t.toFile) return null;
      to = last.anchors[0][1];
    } else {
      const here = locate(record, wordToPara, t.toFile, spot);
      if (!here) return null;
      to = here.para; // not the paragraph itself: it may be half heard
    }
  }
  return to > from ? { from, to } : null;
}

/** Capitalised words that are not opening a sentence: a cheap stand-in for names of people and places. */
const namesIn = (s: string): string[] => [...s.matchAll(/(?<=[\p{Ll},;] )\p{Lu}[\p{Ll}'’]{2,}/gu)].map((m) => m[0]);

/**
 * Passages spread evenly over the heard text. The range is cut into equal parts and each gives the
 * stretch that mentions the most of the book's recurring names, so a passage is about someone.
 * `random` shifts the parts, so another quiz on the same range reads other passages.
 */
export function pickPassages(paragraphs: string[], range: { from: number; to: number }, random: () => number = Math.random): string[] {
  const text = paragraphs.slice(range.from, range.to).map((p) => p.trim()).filter(Boolean);
  const total = text.reduce((n, p) => n + p.length + 1, 0);
  if (total < MIN_HEARD_CHARS) return [];
  if (total <= TEXT_BUDGET) return [text.join('\n')];

  const count = new Map<string, number>();
  for (const p of text) for (const n of namesIn(p)) count.set(n, (count.get(n) ?? 0) + 1);
  const score = (p: string) => new Set(namesIn(p).filter((n) => (count.get(n) ?? 0) >= 3)).size;

  // Windows of whole paragraphs, each about one passage long.
  const size = Math.floor(TEXT_BUDGET / PASSAGES);
  const windows: { text: string; score: number }[] = [];
  let buf: string[] = [], len = 0;
  const flush = () => { if (len >= size / 3) windows.push({ text: buf.join('\n').slice(0, size), score: buf.reduce((n, p) => n + score(p), 0) }); buf = []; len = 0; };
  for (const p of text) {
    if (len && len + p.length > size) flush();
    buf.push(p); len += p.length + 1;
  }
  flush();

  const out: string[] = [];
  const shift = random();
  const step = windows.length / PASSAGES;
  let start = 0;
  for (let i = 0; i < PASSAGES; i++) {
    const end = i === PASSAGES - 1 ? windows.length : Math.min(windows.length, Math.max(start + 1, Math.round((i + 0.5 + shift / 2) * step)));
    const part = windows.slice(start, end);
    start = end;
    if (part.length) out.push(part.reduce((best, w) => (w.score > best.score ? w : best)).text);
  }
  return out;
}

const SHAPE = '{"questions":[{"question":"...","options":["...","...","...","..."],"answer":0,"recap":"..."';

export function quizPrompt(t: QuizTarget, passages: string[]): string {
  const book = `"${t.title}"${t.author ? ` by ${t.author}` : ''}`;
  const common = [
    `Write ${QUIZ_LENGTH + 2} multiple-choice questions that help an audiobook listener remember the story: who people are, what they want, which side they are on, what happened and why it matters later. No trivia about wording, numbers or scenery.`,
    'Each has exactly 4 short options with one clearly right answer; "answer" is its position from 0. The wrong options must be believable but definitely wrong. Do not give the answer away in the question.',
    '"recap" is 2 or 3 plain sentences for someone who got it wrong: the right answer and the background needed to follow the story. Write it in your own words.',
  ];
  if (t.kind === 'memory') {
    return [
      `The listener has finished ${book} and is about to go on with the series.`,
      ...common,
      `Use only what happens in ${book} itself. Never mention or hint at anything from later books or from films. Leave out anything you are not certain of; fewer questions are fine. If you do not know this book well, answer {"questions":[]}.`,
      `Answer with JSON only: ${SHAPE}}]}`,
    ].join('\n');
  }
  return [
    `Below are passages, in order, from the part of ${book} the listener has already heard.`,
    ...common,
    'Use ONLY the passages. You may know this book: never use, mention or hint at anything that is not in them, because the listener has not heard the rest. Spread the questions over the passages.',
    '"passage" is the number of the passage that proves the answer, and "quote" is 6 to 20 consecutive words copied exactly from it.',
    `Answer with JSON only: ${SHAPE},"passage":1,"quote":"..."}]}`,
    '',
    ...passages.map((p, i) => `PASSAGE ${i + 1}\n${p}\n`),
  ].join('\n');
}

const plain = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const str = (x: unknown) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '');

/** The usable questions in an answer, their options shuffled. `passages` is null for a memory quiz. */
export function readQuiz(out: any, passages: string[] | null, random: () => number = Math.random): QuizQuestion[] {
  const texts = passages?.map((p) => ` ${plain(p)} `);
  const seen = new Set<string>();
  const good: QuizQuestion[] = [];
  for (const q of Array.isArray(out?.questions) ? out.questions : []) {
    const question = str(q?.question), recap = str(q?.recap);
    const options: string[] = Array.isArray(q?.options) ? q.options.map(str) : [];
    if (!question || !recap || seen.has(plain(question))) continue;
    if (options.length !== 4 || options.some((o) => !o) || new Set(options.map(plain)).size !== 4) continue;
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer > 3) continue;
    if (texts) {
      const quote = plain(str(q.quote));
      const text = texts[q.passage - 1];
      if (!text || quote.split(' ').length < 5 || !text.includes(` ${quote} `)) continue;
    }
    seen.add(plain(question));
    // Models favour one position for the right answer.
    const order = [0, 1, 2, 3];
    for (let i = 3; i > 0; i--) { const j = Math.min(i, Math.floor(random() * (i + 1))); [order[i], order[j]] = [order[j], order[i]]; }
    good.push({ question, options: order.map((i) => options[i]), answer: order.indexOf(q.answer), recap });
    if (good.length === QUIZ_LENGTH) break;
  }
  return good;
}

/** Fewer than this is not worth calling a quiz. */
export const MIN_QUESTIONS = 3;

/**
 * Makes a quiz. `ask` sends the prompt and returns the parsed JSON. `text` is needed for a text
 * target. Throws with a message for the listener.
 */
export async function makeQuiz(
  t: QuizTarget,
  text: { record: ReadalongRecord; paragraphs: string[]; wordToPara: Int32Array | number[] } | null,
  ask: (prompt: string) => Promise<any>,
  random: () => number = Math.random,
): Promise<Quiz> {
  let passages: string[] | null = null;
  if (t.kind === 'text') {
    const range = text && heardRange(t, text.record, text.wordToPara);
    if (!text || !range) throw new Error('The read-along isn’t timed up to your spot yet. Try again a little later.');
    passages = pickPassages(text.paragraphs, range, random);
    if (!passages.length) throw new Error('You haven’t heard enough of this book for a quiz yet.');
  }
  const questions = readQuiz(await ask(quizPrompt(t, passages ?? [])), passages, random);
  if (questions.length < MIN_QUESTIONS) {
    throw new Error(t.kind === 'text' ? 'Too few questions could be checked against the book. Try again.' : 'The AI doesn’t know this book well enough for a quiz.');
  }
  return { questions, fromText: !!passages };
}
