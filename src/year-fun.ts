// The playful half of the year in review: what the hours compare to, what kind of listener this is,
// and the guessing game. Pure, and worked out on the device. Every line must stay true of the numbers
// it is made from; tests in test/year-fun.test.ts.
import type { YearReview } from './year-review';

const HOUR = 3600;
const WORDS_PER_HOUR = 9300; // narration runs at about 155 words a minute
const round = (n: number) => (n >= 10 ? Math.round(n) : Math.round(n * 2) / 2);
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n.toLocaleString('en')} times`);

/** A small repeatable random source, so a year keeps its jokes and another year gets others. */
export function seeded(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function shuffled<X>(list: X[], random: () => number): X[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/** Each finishes "Your hours are enough to …". Approximate lengths, so the counts are rounded. */
const ACTIVITIES: { hours: number; say: (n: number) => string }[] = [
  { hours: 1.55, say: (n) => `circle the Earth ${times(n)} on the space station` },
  { hours: 11.4, say: (n) => `watch the extended Lord of the Rings trilogy ${times(n)}` },
  { hours: 76, say: (n) => (n < 2 ? 'ride Apollo 11 all the way to the Moon' : `ride Apollo 11 to the Moon ${times(n)}`) },
  { hours: 42, say: (n) => (n < 2 ? 'drive from New York to Los Angeles' : `drive between New York and Los Angeles ${times(n)}`) },
  { hours: 3.25, say: (n) => `watch Titanic ${times(n)}, iceberg and all` },
];
const BOOKS: { words: number; title: string }[] = [
  { words: 47_000, title: 'The Great Gatsby' }, { words: 209_000, title: 'Moby-Dick' }, { words: 587_000, title: 'War and Peace' },
];

/** Up to two things the year's hours would also have covered, most fitting first. */
export function activities(r: YearReview): string[] {
  const h = r.seconds / HOUR;
  // Between one and sixty of something is easy to picture; "900 times" is not.
  return shuffled(ACTIVITIES.filter((a) => h / a.hours >= 1 && h / a.hours <= 60), seeded(r.year))
    .slice(0, 2).map((a) => a.say(Math.floor(h / a.hours)));
}

/** "You heard about 600,000 words. That's roughly War and Peace." or null for a short year. */
export function wordsLine(r: YearReview): string | null {
  const words = (r.seconds / HOUR) * WORDS_PER_HOUR;
  const book = [...BOOKS].reverse().find((b) => words / b.words >= 0.95);
  if (!book) return null;
  const n = round(words / book.words);
  const shown = words >= 1e6 ? `${(words / 1e6).toFixed(1).replace(/\.0$/, '')} million` : (Math.round(words / 10_000) * 10_000).toLocaleString('en');
  return `You heard about ${shown} words. That’s roughly ${n === 1 ? `one ${book.title}` : `${n} times ${book.title}`}.`;
}

/** Time saved by listening faster than normal speed, when it is worth a mention. */
export function savedLine(r: YearReview): string | null {
  const h = Math.floor(r.saved / HOUR);
  return h >= 1 ? `Listening faster than normal saved you about ${h} ${h === 1 ? 'hour' : 'hours'}.` : null;
}

/** For the top narrator. Several narrators can share a book, so this is about the books, not the voice alone. */
export function narratorLine(r: YearReview): string | null {
  const n = r.narrators[0];
  if (!n || n.seconds < 5 * HOUR) return null;
  const h = Math.round(n.seconds / HOUR);
  return h >= 42 ? `${h} hours of books with this voice. That’s longer than a full work week.`
    : h >= 24 ? `${h} hours of books with this voice. That’s more than a whole day and night.`
    : `${h} hours of books with this voice.`;
}

export type ListenerType = { name: string; icon: 'moon' | 'sunny' | 'heart' | 'compass' | 'flash' | 'calendar' | 'headset'; why: string; tease: string };

/** What kind of listener the year shows. The first that clearly fits wins; `why` is the evidence. */
export function listenerType(r: YearReview): ListenerType {
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  if (r.nightShare !== null && r.nightShare >= 0.45) {
    return { name: 'The Night Owl', icon: 'moon', why: `${pct(r.nightShare)} of your listening happened between 10 pm and 4 am.`, tease: '“One more chapter” is a lie you tell yourself nightly.' };
  }
  if (r.morningShare !== null && r.morningShare >= 0.45) {
    return { name: 'The Early Bird', icon: 'sunny', why: `${pct(r.morningShare)} of your listening happened between 5 and 9 in the morning.`, tease: 'Other people have coffee. You have plot.' };
  }
  const top = r.authors[0];
  if (top && r.topAuthorShare >= 0.5 && top.seconds >= 10 * HOUR) {
    return { name: 'The Loyalist', icon: 'heart', why: `${top.name} got about ${pct(r.topAuthorShare)} of your listening time.`, tease: 'Some people read around. You moved in.' };
  }
  if (r.bookCount >= 5 && r.authorCount / r.bookCount >= 0.8) {
    return { name: 'The Explorer', icon: 'compass', why: `${r.bookCount} books by ${r.authorCount} different authors.`, tease: 'Your to-read list has no idea what’s coming next.' };
  }
  if (r.activeDays >= 5 && r.bigDayShare >= 0.5 && (r.biggestDay?.seconds ?? 0) >= 4 * HOUR) {
    return { name: 'The Marathoner', icon: 'flash', why: `Your three biggest days made up ${pct(r.bigDayShare)} of your listening.`, tease: 'Nothing for days, then a whole book before dinner.' };
  }
  if (r.streak >= 7) {
    return { name: 'The Regular', icon: 'calendar', why: `You listened ${r.streak} days in a row.`, tease: 'Rain, shine or laundry, you showed up.' };
  }
  return { name: 'The Free Spirit', icon: 'headset', why: 'No pattern we could pin on you, and we looked.', tease: 'You listen when you feel like it. Good.' };
}

export type Guess = { options: { title: string; cover?: string }[]; answer: number };
/** "Which book got most of your time?", or null without at least three books to pick from. */
export function guessGame(r: YearReview): Guess | null {
  const top = r.topBooks[0];
  // A clear winner only: with two nearly level, a fair guess would be marked wrong.
  if (!top || top.seconds < HOUR / 2 || (r.topBooks[1] && r.topBooks[1].seconds > top.seconds * 0.9)) return null;
  const key = (s: string) => s.toLowerCase().trim();
  const others: { title: string; author?: string; cover?: string }[] = [];
  for (const b of [...r.topBooks.slice(1), ...r.finished]) {
    // "Dune" is part of the "Dune Saga" download: it would be a second right answer.
    const inside = !!b.author && b.author === top.author && !r.topBooks.some((t) => t.title === b.title);
    if (!inside && key(b.title) !== key(top.title) && !others.some((o) => key(o.title) === key(b.title))) others.push(b);
  }
  if (others.length < 2) return null;
  const options = shuffled([top, ...others.slice(0, 3)], seeded(r.year + 7)).map(({ title, cover }) => ({ title, cover }));
  return { options, answer: options.findIndex((o) => o.title === top.title) };
}
