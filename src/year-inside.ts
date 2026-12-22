// "Your year inside the books": places visited and awards, written by the user's own AI. Pure; the
// caller sends the prompts. A second request judges every line, and only confirmed ones are shown:
// here a wrong fact is worse than no card.
export type InsideBook = { title: string; author?: string };
export type Place = { place: string; book: string };
export type Award = { award: string; winner: string; book: string };
export type Inside = { places: Place[]; awards: Award[] };

export const MAX_BOOKS = 12;
const name = (b: InsideBook) => (b.author ? `"${b.title}" by ${b.author}` : `"${b.title}"`);

/** Changes when the finished books do, so an old answer is not reused. */
export const insideKey = (books: InsideBook[]) => books.slice(0, MAX_BOOKS).map((b) => b.title.toLowerCase()).sort().join('|');

export function insidePrompt(books: InsideBook[]): string {
  return [
    'Someone finished these audiobooks this year. Write playful lines for their year in review.',
    ...books.slice(0, MAX_BOOKS).map((b, i) => `${i + 1}. ${name(b)}`),
    '',
    '"places": up to 5 memorable settings from these books, each 1 to 6 words, like "a foggy Baker Street". At most one per book.',
    '"awards": up to 4 funny made-up awards. "award" is the category, like "Least relaxing flatmate" for Sherlock Holmes; "winner" is a character, place or thing from that book. Write your own, do not reuse these examples.',
    'Each has "book", the number of its book. Everything must be true of that book itself, not of its sequels or films. Leave out any book you do not know well.',
    'No spoilers: nothing about endings, deaths, twists or secret identities. Be warm and witty, never crude, and do not explain the joke.',
    'Answer with JSON only: {"places":[{"book":1,"place":"..."}],"awards":[{"book":1,"award":"...","winner":"..."}]}',
  ].join('\n');
}

const str = (x: unknown, max: number): string => {
  const s = typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '';
  return s.length <= max ? s : '';
};

export function readInside(out: any, books: InsideBook[]): Inside {
  const at = (n: unknown) => books.slice(0, MAX_BOOKS)[Number(n) - 1]?.title;
  const places: Place[] = [], awards: Award[] = [];
  for (const p of Array.isArray(out?.places) ? out.places : []) {
    const place = str(p?.place, 60), book = at(p?.book);
    if (place && book && places.length < 5 && !places.some((x) => x.book === book || x.place.toLowerCase() === place.toLowerCase())) places.push({ place, book });
  }
  for (const a of Array.isArray(out?.awards) ? out.awards : []) {
    const award = str(a?.award, 90), winner = str(a?.winner, 60), book = at(a?.book);
    if (award && winner && book && awards.length < 4) awards.push({ award, winner, book });
  }
  return { places, awards };
}

export function insideCheckPrompt(d: Inside, books: InsideBook[]): string {
  const full = (title: string) => name(books.find((b) => b.title === title) ?? { title });
  return [
    'Check these lines about books. "ok" is true only if the place, character or thing really is in that book, the joke fits it, and nothing gives away an ending, death, twist or secret identity. If you are not sure, "ok" is false.',
    ...[...d.places.map((p) => `${full(p.book)} is set partly in: ${p.place}`), ...d.awards.map((a) => `In ${full(a.book)}, the award "${a.award}" goes to: ${a.winner}`)].map((l, i) => `${i + 1}. ${l}`),
    'Answer with JSON only: {"lines":[{"n":1,"ok":true}]}',
  ].join('\n');
}

/** What the second look confirmed, or null when too little is left for a card. */
export function applyInsideCheck(d: Inside, out: any): Inside | null {
  const ok = new Set((Array.isArray(out?.lines) ? out.lines : []).filter((l: any) => l?.ok === true).map((l: any) => Number(l.n)));
  const places = d.places.filter((_, i) => ok.has(i + 1));
  const awards = d.awards.filter((_, i) => ok.has(d.places.length + i + 1));
  return places.length + awards.length >= 2 ? { places, awards } : null;
}

export async function makeInside(books: InsideBook[], ask: (prompt: string, check: boolean) => Promise<any>): Promise<Inside | null> {
  if (!books.length) return null;
  const draft = readInside(await ask(insidePrompt(books), false), books);
  if (draft.places.length + draft.awards.length < 2) return null;
  return applyInsideCheck(draft, await ask(insideCheckPrompt(draft, books), true));
}
