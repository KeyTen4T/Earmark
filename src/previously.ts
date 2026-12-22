// "Previously on…": a few sentences on what was happening just before the listener's spot. Pure, like
// quiz.ts, and under the same two rules: only text before the spot is sent, and every sentence must
// quote it, which a second request then checks.
import { around, heardRange, plain, str, type QuizTarget } from './quiz';
import type { ReadalongRecord } from './readalong/anchors';

export type TextTarget = Extract<QuizTarget, { kind: 'text' }>;
/** `checked` is false when the second look could not be done. */
export type Previously = { lines: string[]; people: { name: string; who: string }[]; checked: boolean };
type Line = { text: string; name?: string; source: string };

/** Characters sent, about a quarter of an hour of audio. */
export const RECAP_CHARS = 14_000;
const MIN_CHARS = 1_500;
const MAX_LINES = 5;
const MAX_PEOPLE = 3;

/** The last whole paragraphs of the heard range, or '' when too little has been heard. */
export function lastStretch(paragraphs: string[], range: { from: number; to: number }): string {
  const out: string[] = [];
  let length = 0;
  for (let i = range.to - 1; i >= range.from; i--) {
    const p = paragraphs[i].trim();
    if (!p) continue;
    if (length && length + p.length > RECAP_CHARS) break;
    out.unshift(p.slice(-RECAP_CHARS));
    length += p.length + 1;
  }
  return length >= MIN_CHARS ? out.join('\n') : '';
}

export function previouslyPrompt(t: TextTarget, text: string): string {
  return [
    `A listener comes back to the audiobook "${t.title}"${t.author ? ` by ${t.author}` : ''} after some days away. Below is the part they heard last, in order. Remind them where the story was.`,
    `"lines": 3 to ${MAX_LINES} short sentences, in story order, about 70 words together: what was going on, what was decided or found out, and how things stood at the very end of the text. The last sentence is about the end of the text. Each sentence must make sense by itself, so use names instead of "he" or "she". Present tense, plain words, no opinions.`,
    `"people": up to ${MAX_PEOPLE} people from the text who are easy to forget, not the main character, each with "who": at most 12 words on who they are, as far as the text says.`,
    'Use ONLY the text. You may know this book: never use, mention or hint at anything that is not in the text, because the listener may not know the rest.',
    'Every line and person has a "quote": 6 to 20 consecutive words copied exactly from the text that prove it.',
    'Answer with JSON only: {"lines":[{"text":"...","quote":"..."}],"people":[{"name":"...","who":"...","quote":"..."}]}',
    '',
    'TEXT',
    text,
  ].join('\n');
}

/** Lines and people whose quote really is in the text. */
export function readPreviously(out: any, text: string): Line[] {
  const hay = ` ${plain(text)} `;
  const take = (list: unknown, max: number, make: (x: any) => { text: string; name?: string } | null): Line[] => {
    const good: Line[] = [];
    for (const x of Array.isArray(list) ? list : []) {
      const made = make(x);
      const quote = plain(str(x?.quote));
      if (!made || quote.split(' ').length < 5 || !hay.includes(` ${quote} `)) continue;
      good.push({ ...made, source: around(text, quote) });
    }
    return good.slice(0, max);
  };
  const seen = new Set<string>();
  return [
    ...take(out?.lines, MAX_LINES, (x) => (str(x?.text) ? { text: str(x.text) } : null)),
    ...take(out?.people, MAX_PEOPLE, (x) => {
      const name = str(x?.name), who = str(x?.who);
      if (!name || !who || seen.has(plain(name)) || !hay.includes(` ${plain(name)} `)) return null;
      seen.add(plain(name));
      return { name, text: who };
    }),
  ];
}

export function previouslyCheckPrompt(lines: Line[]): string {
  return [
    'Check each statement against its TEXT from a novel. "ok" is false if the TEXT contradicts it, if it mixes up who did what, or if it adds a fact about the story that the TEXT does not hold. Otherwise "ok" is true.',
    'Answer with JSON only: {"lines":[{"n":1,"ok":true}]}',
    '',
    ...lines.map((l, i) => `${i + 1}. ${l.name ? `${l.name}: ` : ''}${l.text}\nTEXT: ${l.source}\n`),
  ].join('\n');
}

/** The lines the second look agreed with, or null when its answer was unusable. */
export function applyPreviouslyCheck(lines: Line[], out: any): Line[] | null {
  if (!Array.isArray(out?.lines)) return null;
  const said = new Map<number, unknown>(out.lines.map((x: any) => [Number(x?.n), x?.ok]));
  if (!lines.some((_, i) => said.has(i + 1))) return null;
  return lines.filter((_, i) => said.get(i + 1) === true);
}

/** Makes the recap. Throws with a message for the listener. */
export async function makePreviously(
  t: TextTarget,
  book: { record: ReadalongRecord; paragraphs: string[]; wordToPara: Int32Array | number[] },
  ask: (prompt: string, check: boolean) => Promise<any>,
): Promise<Previously> {
  const range = heardRange(t, book.record, book.wordToPara);
  const text = range ? lastStretch(book.paragraphs, range) : '';
  if (!text) throw new Error('There isn’t enough of this book behind you to recap yet.');
  const drafts = readPreviously(await ask(previouslyPrompt(t, text), false), text);
  const kept = drafts.length ? applyPreviouslyCheck(drafts, await ask(previouslyCheckPrompt(drafts), true).catch(() => null)) : null;
  const good = kept ?? drafts;
  const lines = good.filter((l) => !l.name).map((l) => l.text);
  if (lines.length < 2) throw new Error('The recap couldn’t be checked against the book. Try again.');
  return { lines, people: good.filter((l) => l.name).map((l) => ({ name: l.name!, who: l.text })), checked: !!kept };
}
