// Between a spot in the audio and a place in the EPUB as KOReader names it ("/body/DocFragment[3]/body/div/p[12]"):
// the book's third file, and in it the twelfth <p> of the only <div>. Pure: no react-native or expo imports.
import { parseDocument } from 'htmlparser2';
import { locate, timeForWord, type ReadalongRecord } from '../readalong/anchors';
import { blockText, epubSteps, isElement, type DomNode } from '../readalong/epub';
import { checkOf, type Probe } from './format';

export type Places = {
  /** Each paragraph's path and check. */
  paragraphs: Probe[];
  /** For every element down to the paragraphs, the first paragraph in or after it. */
  at: Map<string, number>;
};

/** How far on a paragraph is looked for in the reader's version of a file before it is given up. */
const AHEAD = 40;

export function* placeSteps(bytes: Uint8Array): Generator<void, Places> {
  const paragraphs: Probe[] = [];
  const at = new Map<string, number>();
  let fragments = 0;
  yield* epubSteps(bytes, (texts, html) => {
    const fragment = `/body/DocFragment[${++fragments}]`;
    const first = paragraphs.length;
    // KOReader takes "<a/>" as closed, where the read-along's parser goes on inside it. The paragraphs and their numbers have
    // to stay as the read-along has them, so the file is read again as KOReader does, for the paths alone.
    const root = parseDocument(html, { recognizeSelfClosing: true }) as unknown as DomNode;
    const elements: [path: string, block: number][] = [];
    const blocks: { path: string; text: string }[] = [];
    walk(find(root, 'body') ?? root, `${fragment}/body`, elements, blocks);

    // Each of the read-along's paragraphs with the reader's: nearly always one to one.
    const paragraphOf: number[] = []; // by block
    let next = 0;
    for (const text of texts) {
      let hit = next;
      while (hit < blocks.length && hit < next + AHEAD && blocks[hit].text !== text) hit++;
      const found = hit < blocks.length && blocks[hit].text === text;
      // One the reader has no place for goes by the one before it, so that its check fits what is there.
      const block = blocks[found ? hit : Math.max(0, next - 1)];
      paragraphs.push(block ? [block.path, checkOf(block.text)] : [`${fragment}/body`, 0]);
      if (found) { while (next <= hit) paragraphOf[next++] = paragraphs.length - 1; }
    }
    at.set(fragment, first);
    for (const [path, block] of elements) at.set(path, paragraphOf[block] ?? paragraphs.length);
  });
  return { paragraphs, at };
}

/** Lists the elements down to the paragraphs, each with the first paragraph in or after it, by the paths KOReader gives them. */
function walk(node: DomNode, path: string, elements: [string, number][], blocks: { path: string; text: string }[]): void {
  elements.push([path, blocks.length]);
  const text = blockText(node);
  if (text) { blocks.push({ path, text }); return; } // what is inside is found by the paragraph itself
  const children = (node.children ?? []).filter(isElement);
  const total = new Map<string, number>(), seen = new Map<string, number>();
  for (const c of children) total.set(c.name!, (total.get(c.name!) ?? 0) + 1);
  for (const c of children) {
    const n = (seen.get(c.name!) ?? 0) + 1;
    seen.set(c.name!, n);
    walk(c, `${path}/${c.name}${total.get(c.name!)! > 1 ? `[${n}]` : ''}`, elements, blocks); // numbered only among several, as KOReader does
  }
}

function find(node: DomNode, name: string): DomNode | undefined {
  for (const c of node.children ?? []) if (isElement(c)) { const hit = c.name === name ? c : find(c, name); if (hit) return hit; }
  return undefined;
}

/** The paragraph a place from the reader is in, or the next one after it; null when it isn't a place in this book. */
export function paragraphAt(places: Places, xp: string): number | null {
  // Down to elements: "…/p[3]/text()[2].57" and "…/p[3].0" are both in p[3]. A lone one may also be written "p[1]".
  let path = xp.replace(/\/text\(\).*$/, '').replace(/\.\d+$/, '');
  while (path.split('/').length > 2) {
    const tidy = path.replace(/^(\/body\/DocFragment)(?=\/|$)/, '$1[1]');
    const hit = places.at.get(tidy) ?? places.at.get(tidy.replace(/\[1\](?=$)/, '')) ?? places.at.get(tidy.replace(/(\/(?!DocFragment)[^/[]+)\[1\]/g, '$1'));
    if (hit !== undefined) return places.paragraphs.length ? Math.min(hit, places.paragraphs.length - 1) : null;
    path = path.slice(0, path.lastIndexOf('/'));
  }
  return null;
}

/** How far around a place from another copy of the book its paragraph is looked for. */
const AROUND = 60;

/** As `paragraphAt`, but the nearest paragraph with this check, when the reader gave one. */
export function paragraphNear(places: Places, xp: string, check?: number): number | null {
  const at = paragraphAt(places, xp);
  if (at === null || !check) return at;
  for (let d = 0; d <= AROUND; d++) for (const i of [at + d, at - d]) if (places.paragraphs[i]?.[1] === check) return i;
  return at;
}

/** Up to five paragraphs spread over the book whose text can be told apart. */
export function probesOf(places: Places): Probe[] {
  const usable = places.paragraphs.filter(([, check]) => check !== 0);
  if (usable.length <= 5) return usable;
  return [0.1, 0.3, 0.5, 0.7, 0.9].map((f) => usable[Math.floor(usable.length * f)]);
}

/** The first word of a paragraph, or of the next one that has any. */
export function firstWord(wordToPara: Int32Array | number[], para: number): number {
  let lo = 0, hi = wordToPara.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (wordToPara[mid] < para) lo = mid + 1; else hi = mid; }
  return Math.min(lo, Math.max(0, wordToPara.length - 1));
}

/** Where a paragraph is read out: the file whose timed words hold it, else the nearest one. */
export function audioAt(record: ReadalongRecord, wordToPara: Int32Array | number[], para: number): { fileId: number; position: number; duration: number } | null {
  if (!wordToPara.length) return null;
  const word = firstWord(wordToPara, para);
  let best: ReadalongRecord['files'][number] | null = null, gap = Infinity;
  for (const f of record.files) {
    if (!f.anchors.length) continue;
    const first = f.anchors[0][2], last = f.anchors[f.anchors.length - 1][2];
    const away = word < first ? first - word : word > last ? word - last : 0;
    if (away < gap) { best = f; gap = away; }
  }
  const position = best && timeForWord(record, best.id, word);
  return best && position !== null ? { fileId: best.id, position, duration: best.duration } : null;
}

/** The paragraph being read out at a spot, or null where the audio isn't timed. */
export const paragraphHeard = (record: ReadalongRecord, wordToPara: Int32Array | number[], fileId: number, position: number): number | null =>
  locate(record, wordToPara, fileId, position)?.para ?? null;
