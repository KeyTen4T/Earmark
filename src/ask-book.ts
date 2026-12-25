// "Ask the book": a question in the listener's own words, answered from the part of the book they have heard.
// Pure, like quiz.ts and whos-this.ts, and under the same rules: only text before the listener's spot is sent,
// the answer must quote it, and a second request checks that the quotes really bear it out.
//
// A whole book is too long to send, so the passages are picked first: the stretches where the question's rarer
// words meet, where its rarest one first appears, and the latest stretch, for "who is he?" and "why did she go?".
import { plain, str } from './quiz';
import type { TextTarget } from './previously';

/** Paragraphs `[from, to)` of the book, as far as it has been heard. */
export type AskRange = { from: number; to: number };
export type AskPassage = { text: string; from: number; to: number };
/** `para`: where the first quote that bears the answer out is, to play it from. */
export type Answer =
  | { kind: 'answer'; text: string; para: number | null; checked: boolean }
  | { kind: 'unknown' };
type Ask = (prompt: string, check: boolean) => Promise<any>;

/** Characters of passages for one question: Groq allows 8,000 tokens a minute. */
export const ASK_CHARS = 11_000;
/** The latest stretch, always sent. */
export const LATEST_CHARS = 2_500;
const WINDOW_CHARS = 1_600;
export const MAX_QUESTION = 300;
/** Words of an answer: a recap of the latest stretch may take more. */
const MAX_WORDS = 60, RECAP_WORDS = 100;

const STOP = new Set((
  'a an the and or but if of to in on at by for from with about into over after before again then than so as is are was were be been being '
  + 'am do does did done have has had having i me my we our you your he him his she her it its they them their this that these those there here '
  + 'what which who whom whose why how when where whats whos wheres hows can could would should will shall may might must not no yes '
  + 'just very really ever still yet also any some all each much many more most other such only own same too up down out off once '
  + 'tell remind know remember forget forgot happen happened happens say said says mean means thing things again book story chapter '
  + 'person people guy girl man woman one ones get got go going went come came make made like oh ok okay please'
).split(' '));

/** A word cut to what its forms share, so that "keys" finds "key" and "betrayed" finds "betray". */
const stem = (w: string) => (/(?:ss|us|is)$/.test(w) ? w
  : w.length > 5 && w.endsWith('ing') ? w.slice(0, -3)
    : w.length > 4 && w.endsWith('ed') ? w.slice(0, -2)
      : /(?:s|x|z|ch|sh)es$/.test(w) ? w.slice(0, -2)
        : w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
const terms = (s: string) => plain(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w)).map(stem);
const stems = (s: string) => new Set(plain(s).split(' ').map(stem));

/** The question's words worth looking for, the rarest first, with how much a match is worth. */
export function weighWords(paragraphs: string[], range: AskRange, question: string, has = (i: number) => stems(paragraphs[i])): { term: string; weight: number }[] {
  const asked = [...new Set(terms(question))];
  if (!asked.length) return [];
  const count = new Map(asked.map((w) => [w, 0]));
  for (let i = range.from; i < range.to; i++) {
    const have = has(i);
    for (const w of asked) if (have.has(w)) count.set(w, count.get(w)! + 1);
  }
  const n = Math.max(1, range.to - range.from);
  return asked.filter((w) => count.get(w)! > 0)
    .map((w) => ({ term: w, weight: Math.log(1 + n / count.get(w)!) }))
    .sort((a, b) => b.weight - a.weight);
}

/** "What just happened?", "the last chapter": answered from the latest stretch alone, as much of it as fits. */
export const isRecent = (question: string) => /\b(?:last|previous|latest|recent|this) (?:chapter|part|bit|scene|section|few minutes)\b|\bjust (?:happen|heard|listen|said)|\bso far\b|\brecap\b|\bcatch me up\b|\bwhere (?:was|were|am|are) (?:i|we)\b|\bremind me what\b/i.test(question);

/** Passages for a question, in story order and inside `range` only. */
export function pickPassages(paragraphs: string[], range: AskRange, question: string): AskPassage[] {
  if (range.to <= range.from) return [];
  const used = new Set<number>();
  const spans: { from: number; to: number }[] = [];
  let total = 0;
  const take = (from: number, to: number) => {
    from = Math.max(range.from, from); to = Math.min(range.to, to);
    while (from < to && used.has(from)) from++;
    while (to > from && used.has(to - 1)) to--;
    if (to <= from) return;
    let n = 0, end = from;
    for (; end < to && total + n < ASK_CHARS; end++) n += paragraphs[end].length + 1;
    if (end <= from) return;
    for (let k = from; k < end; k++) used.add(k);
    spans.push({ from, to: end });
    total += n;
  };
  /** Paragraphs around `i`: one before, for who is talking, and on until there is enough. */
  const around = (i: number) => {
    let to = i + 1, n = paragraphs[i].length;
    while (to < range.to && n < WINDOW_CHARS) n += paragraphs[to++].length;
    take(i - 1, to);
  };

  // The latest stretch first: it is what the listener is most likely asking about.
  const recent = isRecent(question);
  let from = range.to, n = 0;
  while (from > range.from && n < (recent ? ASK_CHARS : LATEST_CHARS)) n += paragraphs[--from].length + 1;
  // Up to the very spot, so it is counted back from there and not cut at its end, where the newest part is.
  if (recent) { spans.push({ from, to: range.to }); return out(); }
  take(from, range.to);

  // Each paragraph's words, worked out once: a long book has thousands of paragraphs.
  const sets: (Set<string> | undefined)[] = [];
  const has = (i: number) => (sets[i - range.from] ??= stems(paragraphs[i]));
  const words = weighWords(paragraphs, range, question, has);
  if (words.length) {
    // Where the rarest word first comes up: "who is Tobin?" is best answered where Tobin is met.
    for (let i = range.from; i < range.to; i++) if (has(i).has(words[0].term)) { around(i); break; }
    // Then each paragraph by the words found in it and its neighbours, the more different ones the better.
    const scores: { i: number; score: number }[] = [];
    for (let i = range.from; i < range.to; i++) {
      const here = has(i);
      if (!words.some((w) => here.has(w.term))) continue;
      const near = new Set([...here, ...(i > range.from ? has(i - 1) : []), ...(i + 1 < range.to ? has(i + 1) : [])]);
      const found = words.filter((w) => near.has(w.term));
      // Later is a little better: what the story says last about something is usually what is meant.
      scores.push({ i, score: found.reduce((s, w) => s + w.weight, 0) * found.length + (i - range.from) / (range.to - range.from) * 0.1 });
    }
    for (const { i } of scores.sort((a, b) => b.score - a.score)) {
      if (total >= ASK_CHARS) break;
      if (!used.has(i)) around(i);
    }
  }
  return out();

  function out(): AskPassage[] {
    return spans.sort((a, b) => a.from - b.from).map((s) => ({
      from: s.from, to: s.to, text: paragraphs.slice(s.from, s.to).map((p) => p.trim()).filter(Boolean).join('\n'),
    })).filter((p) => p.text);
  }
}

const ONLY = 'Use ONLY the passages. You may know this book: never use, mention or hint at anything that is not in them, because the listener has not heard the rest. Never guess what happens later.';

export function askPrompt(t: Pick<TextTarget, 'title' | 'author'>, question: string, passages: AskPassage[]): string {
  return [
    `A listener of the audiobook "${t.title}"${t.author ? ` by ${t.author}` : ''} asks a question. Below are passages from the part they have heard, in story order, not all of it. The last passage is where they are now.`,
    isRecent(question)
      ? `"answer": 3 to 5 short sentences in story order, at most ${RECAP_WORDS} words, on what happens in the passage, ending with how things stand at its very end. Use names instead of "he" or "she". Plain words, no opinions.`
      : `"answer": 1 to 3 short sentences, at most ${MAX_WORDS} words, that answer the question as far as the passages do. Use names instead of "he" or "she" when it is not clear. Plain words, no opinions.`,
    '"found": false when the passages do not answer it, or only by guessing; then "answer" is "". "Not yet known" is a good answer, and a question about what will happen is answered only with what the passages already say.',
    ONLY,
    '"quotes": 1 to 3 that prove the answer, each with the number of its "passage" and "text": 5 to 20 consecutive words copied exactly from that passage.',
    'Answer with JSON only: {"found":true,"answer":"...","quotes":[{"passage":1,"text":"..."}]}',
    '',
    `QUESTION: ${question.slice(0, MAX_QUESTION)}`,
    '',
    ...passages.map((p, i) => `PASSAGE ${i + 1}\n${p.text}\n`),
  ].join('\n');
}

export type Draft = { text: string; quotes: { passage: number; text: string }[] };

/**
 * Which passage a quote is in, or -1. Models misnumber passages and change a word or two, so another passage
 * counts too, and so does a quote whose first or last five words are there.
 */
export function findQuote(passages: AskPassage[], named: number, quote: string): { passage: number; text: string } {
  const words = plain(quote).split(' ').filter(Boolean);
  if (words.length < 4) return { passage: -1, text: '' };
  const hay = passages.map((p) => ` ${plain(p.text)} `);
  const order = [named, ...hay.keys()].filter((i, k, all) => hay[i] != null && all.indexOf(i) === k);
  for (const piece of [words, words.slice(0, 5), words.slice(-5)]) {
    if (piece.length < 4) continue;
    const at = order.find((i) => hay[i].includes(` ${piece.join(' ')} `));
    if (at != null) return { passage: at, text: piece.join(' ') };
  }
  return { passage: -1, text: '' };
}

/**
 * The answer and the quotes of it that are found in the passages. With none found the answer is still kept,
 * and the second request has to vouch for it against all the passages.
 */
export function readAnswer(out: any, passages: AskPassage[], question = ''): Draft | null | 'unknown' {
  if (!out || typeof out !== 'object') return null;
  const text = str(out.answer);
  if (out.found === false || !text) return 'unknown';
  if (text.split(' ').length > (isRecent(question) ? RECAP_WORDS : MAX_WORDS) * 1.5) return null;
  const quotes: Draft['quotes'] = [];
  for (const q of Array.isArray(out.quotes) ? out.quotes : []) {
    const found = findQuote(passages, Number(q?.passage) - 1, str(q?.text));
    if (found.passage >= 0) quotes.push(found);
  }
  return { text, quotes: quotes.slice(0, 3) };
}

/** The answer against the passages it quotes, without the question's slant. */
export function answerCheckPrompt(question: string, d: Draft, passages: AskPassage[]): string {
  const used = d.quotes.length ? [...new Set(d.quotes.map((q) => q.passage))].sort((a, b) => a - b) : [...passages.keys()];
  return [
    'Check an answer to a question about a novel against passages from it.',
    '"ok" is false if a passage contradicts the answer, if the answer mixes up who said or did what, if it adds a fact the passages do not hold, or if it does not answer the question. Otherwise "ok" is true.',
    'Answer with JSON only: {"ok":true}',
    '',
    ...used.map((i) => `PASSAGE ${i + 1}\n${passages[i].text}\n`),
    `QUESTION: ${question.slice(0, MAX_QUESTION)}`,
    `ANSWER: ${d.text}`,
  ].join('\n');
}

/** The paragraph a quote comes from. */
export function quotePara(paragraphs: string[], p: AskPassage, quote: string): number {
  const said = ` ${plain(quote)} `;
  for (let i = p.from; i < p.to; i++) if (` ${plain(paragraphs[i])} `.includes(said)) return i;
  // Split over two paragraphs: the start of it is in the first.
  const head = ` ${plain(quote).split(' ').slice(0, 3).join(' ')} `;
  for (let i = p.from; i < p.to; i++) if (` ${plain(paragraphs[i])} `.includes(head)) return i;
  return p.from;
}

/** Answers a question from the heard part. What `ask` throws is passed on, with a message for the listener. */
export async function makeAnswer(t: Pick<TextTarget, 'title' | 'author'>, paragraphs: string[], range: AskRange, question: string, ask: Ask): Promise<Answer> {
  const q = question.trim().slice(0, MAX_QUESTION);
  if (terms(q).length === 0 && q.split(/\s+/).length < 3) throw new Error('Ask a little more, such as “Who is Tobin?”');
  const passages = pickPassages(paragraphs, range, q);
  if (!passages.length) throw new Error('You haven’t heard enough of this book yet.');
  const draft = readAnswer(await ask(askPrompt(t, q, passages), false), passages, q);
  if (draft === null) throw new Error('The AI’s answer couldn’t be read. Try again.');
  if (draft === 'unknown') return { kind: 'unknown' };
  const check = await ask(answerCheckPrompt(q, draft, passages), true).catch(() => null);
  if (check && check.ok === false) return { kind: 'unknown' };
  const first = draft.quotes[0];
  // Without a quote found, only the second look can vouch for it.
  if (!first && check?.ok !== true) throw new Error('The AI’s answer couldn’t be checked against the book. Try again in a moment.');
  return {
    kind: 'answer', text: draft.text, checked: check?.ok === true,
    para: first ? quotePara(paragraphs, passages[first.passage], first.text) : null,
  };
}
