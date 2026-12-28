// Keeps an e-reader and the audiobook at the same place, as one step of each sync (src/sync/index.ts). Whatever goes wrong
// here is kept to itself: the ordinary sync goes on as if there were no reader.
import type { TBTorrent } from '../torbox';
import { chapterList } from '../torbox';
import type { SyncDoc } from '../sync/merge';
import { createFiles, findGist, readFiles, writeFile } from '../sync/github';
import { loadKindleGist, saveKindleGist } from '../storage';
import { displayAuthor, displayTitle } from '../book-name';
import { inSlices } from '../slices';
import type { ReadalongRecord } from '../readalong/anchors';
import { FROM_READER, TO_READER, parseFromReader, parseToReader, withBook, type ReaderSpot, type ToReader } from './format';
import { audioAt, paragraphHeard, paragraphNear, placeSteps, probesOf, type Places } from './places';

export type ReaderFiles = { gist: string; to: ToReader; from: Record<string, ReaderSpot> };

/** A sync somebody waits for before playing is not held up longer than this for the reader's place. */
const READ_MS = 4000;
const TURN_MS = 6000;
/** While a book plays the reader is told its place this often; at a pause, at once. */
const TELL_MS = 5 * 60_000;

let lastTold = 0;

const within = <T,>(ms: number, work: Promise<T>): Promise<T | null> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([work.catch(() => null), new Promise<null>((r) => { timer = setTimeout(() => r(null), ms); })]).finally(() => clearTimeout(timer));
};

type Loaded = { places: Places; wordToPara: Int32Array };
const texts = new Map<string, Promise<Loaded>>();

/** The book's text and paths, from this device's copy of the EPUB or, the first time, from the debrid service. */
export function loadText(hash: string, record: ReadalongRecord): Promise<Loaded> {
  const key = `${hash}|${record.epub.paragraphsSha1}`;
  let text = texts.get(key);
  if (!text) {
    text = (async () => {
      const { loadParagraphs, loadedEpub } = await import('../readalong/source');
      const { wordToPara, sha1Ok } = await loadParagraphs(hash, record);
      const bytes = sha1Ok ? await loadedEpub(hash) : null;
      if (!bytes) throw new Error('No matching EPUB on this device');
      return { places: await inSlices(placeSteps(bytes)), wordToPara };
    })();
    texts.clear(); // one book at a time is enough, and they are large
    texts.set(key, text);
    text.catch(() => texts.delete(key));
  }
  return text;
}

/** What the gist says, or null when this is off or can't be read now. Never fails. */
export async function readReader(token: string): Promise<ReaderFiles | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), READ_MS);
  try {
    const gist = await loadKindleGist();
    if (!gist) return null;
    const files = await readFiles(token, gist, stop.signal);
    return { gist, to: parseToReader(files[TO_READER]), from: parseFromReader(files[FROM_READER], Date.now()) };
  } catch { return null; } finally { clearTimeout(timer); }
}

/** The document with the reader's places in it, where they are later than the last listening. */
export async function applyReader(doc: SyncDoc, files: ReaderFiles | null, books: Map<string, TBTorrent>): Promise<SyncDoc> {
  let progress = doc.progress;
  for (const [hash, spot] of Object.entries(files?.from ?? {})) {
    const was = doc.progress[hash], record = doc.readalong[hash]?.value, book = books.get(hash);
    // A finished book stays finished: leafing through it afterwards is not listening.
    if (!record || !book || record.epub.paragraphsSha1 !== spot.epub || was?.finished || (was && was.updated >= spot.at)) continue;
    const text = await within(TURN_MS, loadText(hash, record));
    const para = text && paragraphNear(text.places, spot.xp, spot.check);
    const audio = text && para !== null ? audioAt(record, text.wordToPara, para) : null;
    const chapters = chapterList(book);
    const chapterIndex = audio ? chapters.findIndex((c) => c.id === audio.fileId) : -1;
    if (!audio || chapterIndex < 0) continue;
    progress = { ...progress, [hash]: { ...audio, chapterIndex, chapterCount: chapters.length, updated: spot.at } };
  }
  return progress === doc.progress ? doc : { ...doc, progress };
}

/** One at a time: two syncs that both wrote what they had read before would undo each other. */
let writing: Promise<void> = Promise.resolve();

/** Tells the reader where the book listened to last is. Never fails. */
export const writeReader = (...what: Parameters<typeof tellReader>): Promise<void> => (writing = writing.then(() => tellReader(...what)));

async function tellReader(token: string, doc: SyncDoc, files: ReaderFiles, books: Map<string, TBTorrent>, now: boolean): Promise<void> {
  try {
    if (!now && Date.now() - lastTold < TELL_MS) return;
    const [hash, spot] = Object.entries(doc.progress)
      .filter(([h, p]) => !p.finished && books.has(h) && doc.readalong[h]?.value)
      .sort((a, b) => b[1].updated - a[1].updated)[0] ?? [];
    if (!hash || !spot || spot.updated === files.from[hash]?.at) return; // the reader's own place needs no telling
    if ((files.to.books[hash]?.at ?? 0) >= spot.updated) return;
    const record = doc.readalong[hash].value!, book = books.get(hash)!;
    const { places, wordToPara } = await loadText(hash, record);
    const para = paragraphHeard(record, wordToPara, spot.fileId, spot.position);
    const place = para === null ? undefined : places.paragraphs[para];
    if (!place) return;
    const meta = doc.meta[hash]?.value;
    // Read again: finding the text can take minutes, and another device may have written meanwhile.
    const to = parseToReader((await readFiles(token, files.gist))[TO_READER]);
    if ((to.books[hash]?.at ?? 0) >= spot.updated) return;
    const next = withBook(to, hash, {
      title: displayTitle(book.name, meta ?? undefined), author: displayAuthor(book.name, meta ?? undefined), epub: record.epub.paragraphsSha1,
      probes: probesOf(places), xp: place[0], check: place[1], at: spot.updated,
    });
    if (!next) return;
    await writeFile(token, files.gist, TO_READER, JSON.stringify(next));
    lastTold = Date.now();
  } catch { /* told at a later sync */ }
}

/** Turns this on, with the gist another device made for it if there is one. */
export async function connectReader(token: string): Promise<void> {
  const id = (await findGist(token, undefined, TO_READER))
    ?? (await createFiles(token, 'Earmark and e-reader', { [TO_READER]: '{"v":1,"books":{}}', [FROM_READER]: '{"v":1,"books":{}}' }));
  await saveKindleGist(id);
}
export const disconnectReader = () => saveKindleGist(null);
