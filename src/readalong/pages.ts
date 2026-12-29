// Dividing a read-along's text into the pages of the Book style. Pure: no react-native imports.
//
// Every line of a page is equally high and there is no gap between paragraphs (they are indented instead), so a page
// is simply so many lines, and where one starts is a paragraph and a line in it. Turning a page forward and back
// again therefore always lands on the same page. How many lines a paragraph takes is only known once it has been
// laid out at the page's width; `lines` answers undefined for one that hasn't been, and so do the functions here.

/** A line of the book: the paragraph, and the line in it from 0. */
export type Spot = { para: number; line: number };
/** How many lines a paragraph takes at this width, or undefined while it has not been laid out. */
export type LineCount = (para: number) => number | undefined;
/** Part of a paragraph on a page: `count` lines of it, starting at `from`. */
export type Piece = { para: number; from: number; count: number };

export const compareSpots = (a: Spot, b: Spot) => a.para - b.para || a.line - b.line;

/** The spot `n` lines further on, or the end of the book ({ para: N, line: 0 }). Undefined while that isn't known. */
export function forward(from: Spot, n: number, lines: LineCount, N: number): Spot | undefined {
  let { para, line } = from;
  let left = n;
  while (para < N) {
    const has = lines(para);
    if (has === undefined) return undefined;
    if (left < has - line) return { para, line: line + left };
    left -= has - line;
    para++;
    line = 0;
  }
  return { para: N, line: 0 };
}

/** The spot `n` lines back, or the start of the book. Undefined while that isn't known. */
export function backward(from: Spot, n: number, lines: LineCount): Spot | undefined {
  let { para, line } = from;
  let left = n;
  while (left > line) {
    if (para === 0) return { para: 0, line: 0 };
    left -= line;
    para--;
    const has = lines(para);
    if (has === undefined) return undefined;
    line = has;
  }
  return { para, line: line - left };
}

/** What a page of `n` lines starting at `from` holds. Stops at a paragraph that has not been laid out. */
export function pagePieces(from: Spot, n: number, lines: LineCount, N: number): Piece[] {
  const out: Piece[] = [];
  let { para, line } = from;
  let left = n;
  while (left > 0 && para < N) {
    const has = lines(para);
    if (has === undefined) break;
    const count = Math.min(left, has - line);
    if (count > 0) out.push({ para, from: line, count });
    left -= count;
    para++;
    line = 0;
  }
  return out;
}

/** The line of a paragraph its `word`-th word (from 0) is on, taking its words to be spread evenly over its lines. */
export function lineOfWord(word: number, words: number, lines: number): number {
  if (!(words > 0) || !(lines > 0)) return 0;
  return Math.max(0, Math.min(lines - 1, Math.floor((word / words) * lines)));
}

/** A place that outlasts another width or text size: how far into a paragraph, and how many lines are to stand above it. */
export type Place = { para: number; share: number; above: number };

/** Where the pages start that have `place` on them. Undefined while the paragraphs up to it have not been laid out. */
export function openAt(place: Place, size: number, lines: LineCount): Spot | undefined {
  const has = lines(place.para);
  if (has === undefined) return undefined;
  const line = Math.max(0, Math.min(has - 1, Math.floor(place.share * has + 1e-6)));
  return backward({ para: place.para, line }, Math.max(0, Math.min(size - 1, place.above)), lines);
}

/**
 * The paragraphs still to be laid out before `ahead` lines after `from` and `behind` lines before it are known: at
 * most one run each way, so the caller asks again once those are in.
 */
export function toMeasure(from: Spot, behind: number, ahead: number, lines: LineCount, N: number, chunk = 24): number[] {
  const out: number[] = [];
  let left = ahead;
  for (let p = from.para; p < N && left > 0; p++) {
    const has = lines(p);
    if (has === undefined) {
      for (let q = p; q < Math.min(N, p + chunk); q++) if (lines(q) === undefined) out.push(q);
      break;
    }
    left -= p === from.para ? has - from.line : has;
  }
  left = behind - from.line;
  for (let p = from.para - 1; p >= 0 && left > 0; p--) {
    const has = lines(p);
    if (has === undefined) {
      for (let q = p; q > Math.max(-1, p - chunk); q--) if (lines(q) === undefined) out.push(q);
      break;
    }
    left -= has;
  }
  return out;
}

export type Follow =
  | { kind: 'stay' }
  /** One page (or spread) on or back, which keeps the pages where they are. */
  | { kind: 'turn'; to: Spot }
  /** Somewhere else in the book: the pages are counted from there. */
  | { kind: 'jump'; to: Spot };

/** Where the open pages (`size` lines from `at`) should go so that `spot` is on them. */
export function followSpot(at: Spot, spot: Spot, size: number, lines: LineCount, N: number): Follow {
  const inside = (from: Spot | undefined): from is Spot => {
    if (!from || compareSpots(spot, from) < 0) return false;
    const end = forward(from, size, lines, N);
    return !!end && compareSpots(spot, end) < 0;
  };
  if (inside(at)) return { kind: 'stay' };
  const next = forward(at, size, lines, N);
  if (inside(next)) return { kind: 'turn', to: next };
  const prev = backward(at, size, lines);
  if (inside(prev)) return { kind: 'turn', to: prev };
  // Deep in a paragraph longer than a page, the page that line is on.
  return { kind: 'jump', to: { para: spot.para, line: Math.floor(spot.line / size) * size } };
}

/** Which page of the open two `spot` is on: 0 the left one, 1 the right one. */
export function sideOf(at: Spot, spot: Spot, perPage: number, lines: LineCount, N: number): 0 | 1 {
  const right = forward(at, perPage, lines, N);
  return right && right.para < N && compareSpots(spot, right) >= 0 ? 1 : 0;
}

/**
 * How far outside a paragraph a finger may be and still press it (`pressRetentionOffset`), where Android slides the book
 * to its right page by itself. React Native then still takes that page to lie `pageW` further right, and would drop any
 * press whose finger moves a hair. The rest is its own default.
 */
export const pressReach = (pageW: number) => ({ left: pageW + 20, right: 20, top: 20, bottom: 30 });
