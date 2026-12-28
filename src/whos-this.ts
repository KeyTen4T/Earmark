// "Who's this again?": who is speaking in a paragraph of the read-along, who else is there, and a
// reminder of one of them. Pure, like quiz.ts, and under the same rule: only text up to the
// listener's spot is sent. The paragraph being read is on the screen, so here the spot includes it.
//
// Books often leave out who speaks, so a name search is not enough:
// - The AI gets the run of text around the paragraph, and must quote what gives the speaker away.
// - A second request picks the speaker from the same text without being told the first answer. When
//   they differ, or the name is not in the text sent, more text is tried once; then it is "unclear".
import type { ReadalongRecord } from './readalong/anchors';
import { plain, str } from './quiz';
import type { TextTarget } from './previously';

export type Person = { name: string; also: string[]; note: string };
export type Speaker =
  | { kind: 'none' }     // nobody speaks in this paragraph
  | { kind: 'unclear' }
  | { kind: 'person'; name: string; to?: string };
/** `checked` is false when the second look could not be done. `usedTo`: end of the text it was made from. */
export type Scene = { speaker: Speaker; people: Person[]; checked: boolean; usedTo: number };
export type Reminder = { lines: string[]; checked: boolean };
/** Paragraphs `[from, to)` have been heard; `at` is the one asked about. */
export type Heard = { paragraphs: string[]; from: number; at: number; to: number };
type Ask = (prompt: string, check: boolean) => Promise<any>;

/** Characters before and after the paragraph: a small first try, then a wider one. */
export const NEAR = { before: 4_500, after: 1_200 };
export const WIDE = { before: 11_000, after: 2_000 };
const MAX_PARA = 2_500;
/** Characters of passages for one reminder. */
export const REMINDER_CHARS = 10_000;
const PASSAGE_CHARS = 1_400;
const MAX_PEOPLE = 8;
const MAX_LINES = 4;
export const NARRATOR = 'The narrator';

const isNarrator = (name: string) => /^(?:the )?narrator$/.test(plain(name));

/** What may be used for a paragraph, or why nothing can. `current` is the paragraph being read. */
export function heardAround(t: Pick<TextTarget, 'fromFile'>, record: ReadalongRecord, paragraphs: string[], at: number, current: number): Heard | 'ahead' | 'outside' {
  if (at > current) return 'ahead';
  const first = record.files.find((f) => f.id === t.fromFile)?.anchors[0];
  if (!first || at < first[1] || current >= paragraphs.length) return 'outside';
  return { paragraphs, from: first[1], at, to: current + 1 };
}

/** Paragraphs a resume may go back: playback rewinds a little after a pause. */
const REWIND = 4;
/**
 * The paragraph that counts as being read. Closing the sheet resumes a little earlier, which would
 * make the paragraph just asked about one that is "not reached yet". `last` was already allowed.
 */
export const settleSpot = (current: number, last: number | undefined) =>
  (last != null && current < last && last - current <= REWIND ? last : current);

type Stretch = { before: string[]; marked: string; after: string[]; text: string; usedTo: number; whole: boolean };

/** The text around the paragraph, never outside what was heard. `whole`: there is no more to add before it. */
export function stretch(h: Heard, size: { before: number; after: number }): Stretch {
  const before: string[] = [], after: string[] = [];
  let left = size.before, i = h.at - 1;
  for (; i >= h.from && left > 0; i--) {
    const p = h.paragraphs[i].trim();
    if (!p) continue;
    before.unshift(p.slice(-left));
    left -= p.length + 1;
  }
  left = size.after;
  let j = h.at + 1;
  for (; j < h.to && left > 0; j++) {
    const p = h.paragraphs[j].trim();
    if (!p) continue;
    after.push(p.slice(0, left));
    left -= p.length + 1;
  }
  const marked = h.paragraphs[h.at].trim().slice(0, MAX_PARA);
  return { before, marked, after, text: [...before, marked, ...after].join('\n'), usedTo: j, whole: i < h.from };
}

const shown = (s: Stretch) => [...s.before, `>>> ${s.marked} <<<`, ...s.after].join('\n');

const HOW = 'Novels often leave out who speaks. Work it out from the whole text: who takes turns, who was just spoken to, what each one knows and wants, and "he said" or "she said" traced back to a name.';
const ONLY = 'Use ONLY the text. You may know this book: never use or hint at anything that is not in the text, because the listener may not know the rest.';

export function scenePrompt(t: Pick<TextTarget, 'title' | 'author'>, s: Stretch): string {
  return [
    `Below is a part of the novel "${t.title}"${t.author ? ` by ${t.author}` : ''}, one paragraph per line. A listener asks about the paragraph between >>> and <<<: who is speaking in it, and who is there.`,
    HOW,
    '"people": everyone who is present or spoken about in or right around the marked paragraph, also those only called "he" or "she" there. "name": the fullest name the text uses for them. If the text never names them, use the words it uses, such as "the hooded man". "also": other names the text uses for the same person, only if the text shows it is the same person. "note": at most 10 words on what they are doing here.',
    `"speaker": the "name" of the one who says the words in the marked paragraph, or "${NARRATOR}" for an "I" without a name; "none" if nobody speaks in it; "unclear" if the text does not settle it. Never guess: "unclear" is a good answer.`,
    'If the text hides who somebody is, do not name them, even if you can tell.',
    '"to": the "name" of the one spoken to, or "". "quote": 4 to 20 consecutive words copied exactly from the text that show best who speaks.',
    ONLY,
    'Answer with JSON only: {"speaker":"...","to":"...","quote":"...","people":[{"name":"...","also":["..."],"note":"..."}]}',
    '',
    'TEXT',
    shown(s),
  ].join('\n');
}

export type Draft = { speaker: Speaker; people: Person[] };

/** The usable part of an answer: only names that are really in the text, and a speaker with a quote. */
export function readScene(out: any, text: string): Draft | null {
  if (!out || typeof out !== 'object') return null;
  const hay = ` ${plain(text)} `;
  const inText = (name: string) => !!plain(name) && hay.includes(` ${plain(name)} `);
  const people: Person[] = [];
  const find = (name: string) => people.find((p) => [p.name, ...p.also].some((n) => plain(n) === plain(name)));
  for (const x of Array.isArray(out.people) ? out.people : []) {
    const given = str(x?.name);
    const name = isNarrator(given) ? NARRATOR : given;
    if (people.length >= MAX_PEOPLE || PRONOUN.test(name) || (name !== NARRATOR && !inText(name)) || find(name)) continue;
    const also = (Array.isArray(x?.also) ? x.also.map(str) : [])
      .filter((a: string, i: number, all: string[]) => /^\p{Lu}/u.test(a) && !PRONOUN.test(a) && inText(a) && plain(a) !== plain(name) && !find(a) && all.indexOf(a) === i);
    people.push({ name, also, note: str(x?.note) });
  }
  const said = str(out.speaker);
  let speaker: Speaker = { kind: 'unclear' };
  if (plain(said) === 'none') speaker = { kind: 'none' };
  else {
    const who = find(isNarrator(said) ? NARRATOR : said);
    const quote = plain(str(out.quote));
    if (who && quote.split(' ').length >= 3 && hay.includes(` ${quote} `)) {
      const to = find(str(out.to));
      speaker = { kind: 'person', name: who.name, ...(to && to !== who ? { to: to.name } : {}) };
    }
  }
  return { speaker, people };
}
const PRONOUN = /^(?:i|me|he|him|she|her|they|them|it|we|us|you|sir|madam|ma.?am)$/i;

/** People in an order that does not give the first answer away. */
const options = (people: Person[]) => [...people].sort((a, b) => (plain(a.name) < plain(b.name) ? -1 : 1));

export function sceneCheckPrompt(d: Draft, s: Stretch): string {
  return [
    'Below is a part of a novel, one paragraph per line. Who says the words in the paragraph between >>> and <<<, and to whom?',
    HOW,
    'Answer with the letter of a person. Use "none" if nobody speaks in that paragraph, "other" if it is someone who is not listed, and "unclear" if the text does not settle it. "wrong": the letters of people whose other names or note the text contradicts.',
    ONLY,
    'Answer with JSON only: {"speaker":"A","to":"B","wrong":[]}',
    '',
    ...options(d.people).map((p, i) => `${LETTERS[i]}) ${p.name}${p.also.length ? ` (also ${p.also.join(', ')})` : ''}${p.note ? `: ${p.note}` : ''}`),
    '',
    'TEXT',
    shown(s),
  ].join('\n');
}
const LETTERS = 'ABCDEFGH';

/** The draft as far as the second look agrees with it, or null when its answer was unusable. */
export function applySceneCheck(d: Draft, out: any): Draft | null {
  const said = str(out?.speaker).toUpperCase();
  if (!said) return null;
  const list = options(d.people);
  const at = (x: unknown) => { const l = str(x).toUpperCase(); return l.length === 1 ? list[LETTERS.indexOf(l)] : undefined; };
  let speaker: Speaker = { kind: 'unclear' };
  if (d.speaker.kind === 'none' && said === 'NONE') speaker = d.speaker;
  if (d.speaker.kind === 'person' && at(said)?.name === d.speaker.name) {
    speaker = d.speaker.to && at(out.to)?.name === d.speaker.to ? d.speaker : { kind: 'person', name: d.speaker.name };
  }
  const wrong = new Set((Array.isArray(out.wrong) ? out.wrong : []).map((x: unknown) => at(x)?.name));
  // Someone described wrongly keeps their name, which is in the text, and loses the rest.
  return { speaker, people: d.people.map((p) => (wrong.has(p.name) ? { name: p.name, also: [], note: '' } : p)) };
}

/** Who speaks and who is there. Throws with a message for the listener. */
export async function makeScene(t: Pick<TextTarget, 'title' | 'author'>, h: Heard, ask: Ask): Promise<Scene> {
  const look = async (size: typeof NEAR): Promise<Scene & { whole: boolean }> => {
    const s = stretch(h, size);
    const draft = readScene(await ask(scenePrompt(t, s), false), s.text);
    if (!draft) throw new Error('The AI’s answer couldn’t be read. Try again.');
    const rest = { usedTo: s.usedTo, whole: s.whole };
    if (!draft.people.length) return { ...draft, checked: true, ...rest };
    // An "unclear" from the small try is asked again with more text, so it needs no second look yet.
    if (draft.speaker.kind === 'unclear' && size === NEAR && !s.whole) return { ...draft, checked: false, ...rest };
    const kept = applySceneCheck(draft, await ask(sceneCheckPrompt(draft, s), true).catch(() => null));
    return { ...(kept ?? draft), checked: !!kept, ...rest };
  };
  const { whole, ...near } = await look(NEAR);
  if (near.speaker.kind !== 'unclear' || whole) return near;
  try {
    const { whole: _, ...wide } = await look(WIDE);
    return wide.people.length || wide.speaker.kind !== 'unclear' ? wide : { ...near, usedTo: wide.usedTo };
  } catch { return near; } // a usage limit, say: the people are still worth showing
}

// ---- the reminder ----

/** Words with their capitals, so that "Will" and "Rose" are not found in "will" and "rose". */
const words = (s: string) => ` ${s.normalize('NFKD').replace(/\p{M}+/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** The heard paragraphs that mention somebody by one of these names. */
export function mentions(h: Heard, names: string[]): number[] {
  const terms = names.map((n) => ({ low: !/^\p{Lu}/u.test(n), term: words(n) })).filter((x) => x.term.trim())
    .map((x) => ({ low: x.low, term: x.low ? x.term.toLowerCase() : x.term }));
  const found: number[] = [];
  for (let i = h.from; i < h.to; i++) {
    const p = words(h.paragraphs[i]);
    if (terms.some((x) => (x.low ? p.toLowerCase() : p).includes(x.term))) found.push(i);
  }
  return found;
}

/**
 * Whole stretches of text about somebody, in story order: where they first appear, the latest ones,
 * and in between the busiest of each part. However long the book is, the total stays the same.
 */
export function passagesAbout(h: Heard, names: string[]): string[] {
  const at = mentions(h, names);
  if (!at.length) return [];
  const used = new Set<number>();
  const spans: { from: number; to: number }[] = [];
  let total = 0;
  const take = (i: number, size = PASSAGE_CHARS) => {
    if (used.has(i) || total >= REMINDER_CHARS) return;
    // One paragraph before, for "he said" and whoever is answered, then onward until it is full.
    let from = i, to = i, n = 0;
    if (i > h.from && !used.has(i - 1)) from = i - 1;
    for (let k = from; k < h.to && !used.has(k) && (k <= i || n < size); k++) { n += Math.min(h.paragraphs[k].length, size); to = k + 1; }
    for (let k = from; k < to; k++) used.add(k);
    spans.push({ from, to });
    total += n;
  };
  take(at[0], PASSAGE_CHARS * 1.5);
  take(at[at.length - 1]);
  // The latest scene is often the one on the screen, so also the last one well before it.
  const earlier = at.filter((i) => i < at[at.length - 1] - 30);
  if (earlier.length) take(earlier[earlier.length - 1]);
  const parts = 4, first = at[0], size = (at[at.length - 1] - first + 1) / parts;
  for (let b = 0; b < parts; b++) {
    const mine = at.filter((i) => !used.has(i) && Math.min(parts - 1, Math.floor((i - first) / size)) === b);
    let best = -1, most = 0;
    for (let x = 0, y = 0; x < mine.length; x++) {
      while (y < mine.length && mine[y] < mine[x] + 8) y++;
      if (y - x > most) { most = y - x; best = mine[x]; }
    }
    if (best >= 0) take(best);
  }
  const out: string[] = [];
  let left = REMINDER_CHARS;
  for (const s of spans.sort((a, b) => a.from - b.from)) {
    const text = h.paragraphs.slice(s.from, s.to).map((p) => p.trim().slice(0, PASSAGE_CHARS)).filter(Boolean).join('\n').slice(0, left);
    if (text) out.push(text);
    left -= text.length;
    if (left <= 0) break;
  }
  return out;
}

export function reminderPrompt(t: Pick<TextTarget, 'title' | 'author'>, who: Person, passages: string[]): string {
  return [
    `A listener of the novel "${t.title}"${t.author ? ` by ${t.author}` : ''} has forgotten who "${who.name}"${who.also.length ? ` (also ${who.also.join(', ')})` : ''} is. Below are passages from the part they have heard, in story order, not all of it.`,
    `"lines": 2 to ${MAX_LINES} short sentences, about 50 words together: first who this is and how they are connected to the others, then what they did that matters, last where they were most recently. Each sentence must make sense by itself, so use names instead of "he" or "she". Plain words, no opinions.`,
    `${HOW} Do not give ${who.name} words or deeds that may be somebody else's, and mind others with the same surname. Leave out what the passages do not settle.`,
    ONLY,
    'Every line has the number of its "passage" and a "quote": 5 to 20 consecutive words copied exactly from that passage that prove it.',
    'Answer with JSON only: {"lines":[{"text":"...","passage":1,"quote":"..."}]}',
    '',
    ...passages.map((p, i) => `PASSAGE ${i + 1}\n${p}\n`),
  ].join('\n');
}

export type ReminderLine = { text: string; passage: number };

/** Lines whose quote really is in the passage they name. */
export function readReminder(out: any, passages: string[]): ReminderLine[] {
  const texts = passages.map((p) => ` ${plain(p)} `);
  const good: ReminderLine[] = [];
  for (const x of Array.isArray(out?.lines) ? out.lines : []) {
    const text = str(x?.text), quote = plain(str(x?.quote)), passage = Number(x?.passage) - 1;
    if (!text || quote.split(' ').length < 4 || !texts[passage]?.includes(` ${quote} `)) continue;
    good.push({ text, passage });
  }
  return good.slice(0, MAX_LINES);
}

/** Each line with its whole passage: one paragraph either side is too little to tell who "he" is. */
export function reminderCheckPrompt(who: Person, lines: ReminderLine[], passages: string[]): string {
  const used = [...new Set(lines.map((l) => l.passage))].sort((a, b) => a - b);
  return [
    `Check statements about "${who.name}"${who.also.length ? ` (also ${who.also.join(', ')})` : ''} against passages from a novel. "ok" is false if the passage contradicts the statement, if it is really about somebody else, if it mixes up who said or did what, or if it adds a fact the passage does not hold. Otherwise "ok" is true.`,
    HOW,
    'Answer with JSON only: {"lines":[{"n":1,"ok":true}]}',
    '',
    ...used.map((i) => `PASSAGE ${i + 1}\n${passages[i]}\n`),
    'STATEMENTS',
    ...lines.map((l, i) => `${i + 1}. (passage ${l.passage + 1}) ${l.text}`),
  ].join('\n');
}

export function applyReminderCheck(lines: ReminderLine[], out: any): ReminderLine[] | null {
  if (!Array.isArray(out?.lines)) return null;
  const said = new Map<number, unknown>(out.lines.map((x: any) => [Number(x?.n), x?.ok]));
  if (!lines.some((_, i) => said.has(i + 1))) return null;
  return lines.filter((_, i) => said.get(i + 1) === true);
}

/** A few sentences on one person. Throws with a message for the listener. */
export async function makeReminder(t: Pick<TextTarget, 'title' | 'author'>, h: Heard, who: Person, ask: Ask): Promise<Reminder> {
  const passages = passagesAbout(h, [who.name, ...who.also]);
  if (!passages.length) throw new Error('There is nothing about them in the part you have heard.');
  const drafts = readReminder(await ask(reminderPrompt(t, who, passages), false), passages);
  const kept = drafts.length ? applyReminderCheck(drafts, await ask(reminderCheckPrompt(who, drafts, passages), true).catch(() => null)) : null;
  const lines = (kept ?? drafts).map((l) => l.text);
  if (!lines.length) throw new Error('The book doesn’t say enough about them yet to be sure.');
  return { lines, checked: !!kept };
}

// ---- without the AI ----

const NOT_NAMES = new Set(('I Mr Mrs Ms Miss Dr Sir Lady Lord God Chapter Monday Tuesday Wednesday Thursday Friday Saturday Sunday '
  + 'January February March April May June July August September October November December English French German').split(' '));

/** Likely names around the paragraph, nearest first: capitals inside a sentence, used more than once. */
export function likelyNames(h: Heard, max = 6): string[] {
  const near = [h.at];
  for (let d = 1; d <= 8; d++) { if (h.at - d >= h.from) near.push(h.at - d); if (h.at + d < h.to) near.push(h.at + d); }
  const out: string[] = [];
  for (const i of near) {
    for (const m of h.paragraphs[i].matchAll(/[\p{Ll},;]\s+((?:\p{Lu}[\p{L}’'-]*\p{Ll})(?:\s+\p{Lu}[\p{L}’'-]*\p{Ll})*)/gu)) {
      const name = m[1].replace(/[’']s$/, '').split(/\s+/).filter((w) => !NOT_NAMES.has(w)).join(' ');
      if (name.length < 2 || out.some((o) => words(o).includes(words(name)) || words(name).includes(words(o)))) continue;
      if (mentions(h, [name]).length < 2) continue;
      out.push(name);
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** The sentence that first mentions a name, and the latest one before the paragraph asked about. */
export function firstAndLatest(h: Heard, name: string): { first: string; latest?: string } | null {
  const at = mentions(h, [name]);
  if (!at.length) return null;
  const say = (i: number) => {
    const all = h.paragraphs[i].trim().split(/(?<=[.!?…]["”’']?)\s+/);
    const text = all.find((s) => words(s).includes(words(name))) ?? all[0];
    return text.length > 240 ? `${text.slice(0, 240).trimEnd()}…` : text;
  };
  const before = at.filter((i) => i < h.at && i !== at[0]);
  return { first: say(at[0]), ...(before.length ? { latest: say(before[before.length - 1]) } : {}) };
}
