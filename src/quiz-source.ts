// The glue between "Quiz me" and the app: the book's files, read-along, saved position, ebooks in
// TorBox and the AI key.
import { chapterList, chapterTitle, isReady, type TBTorrent } from './torbox';
import { getAiKey, getApiKey, loadProgress, loadQuizEbooks, loadReadalongEffective, saveQuizEbook, type BookMeta } from './storage';
import { displayAuthor, displayTitle } from './book-name';
import { looksLikeSeries } from './readalong/scope';
import { fetchEpubBytes, loadParagraphs } from './readalong/source';
import { parseEpub, paragraphsSha1 } from './readalong/epub';
import { readalongBridge } from './readalong/desktop';
import { ensureEpubInTorbox } from './readalong/create';
import type { EbookCandidate } from './readalong/ebookSearch';
import { askJson } from './recommend';
import { makeQuiz, pickEpub, pickedEpub, quizTargets, storyRange, type Quiz, type QuizEbook, type QuizTarget } from './quiz';
import { debridName, findInAccount, listTorrents, listWebDownloads } from './debrid';

export type FinishedTarget = Extract<QuizTarget, { kind: 'memory' }>;

/** A finished book on the shelf that is not in TorBox. `id` is its info-hash or shelf entry id. */
export type ShelfBook = { id: string; title: string; author?: string };
/** What a quiz is about: a TorBox book, or one that is only on the Finished shelf. */
export type QuizSubject = TBTorrent | ShelfBook;

const isTorrent = (s: QuizSubject): s is TBTorrent => 'hash' in s;
const ebookKey = (s: QuizSubject, t: QuizTarget) => `${isTorrent(s) ? s.hash.toLowerCase() : s.id}|${t.key}`;

/** The one quiz a book outside TorBox can have: it is finished, and there is no read-along to use. */
export async function loadShelfTargets(book: ShelfBook): Promise<{ targets: QuizTarget[]; hasKey: boolean }> {
  const targets: QuizTarget[] = [{ kind: 'memory', key: 'm', label: book.title, title: book.title, author: book.author || undefined }];
  const key = await getAiKey();
  return { hasKey: !!key, targets: key ? await withEbooks(book, targets) : targets };
}

/**
 * What the listener has heard of a book, without looking for ebooks. `live` is the player's position
 * when this book is loaded; otherwise the saved one is used.
 */
export async function bookTargets(book: TBTorrent, meta: BookMeta, live?: { fileId: number; position: number }): Promise<{ targets: QuizTarget[]; hasKey: boolean }> {
  const [progress, record, key] = await Promise.all([
    loadProgress(), book.hash ? loadReadalongEffective(book.hash) : null, getAiKey(),
  ]);
  const saved = progress[String(book.id)];
  const files = chapterList(book);
  const targets = quizTargets({
    title: displayTitle(book.name, meta),
    author: displayAuthor(book.name, meta),
    files: files.map((f) => ({ id: f.id, name: chapterTitle(f) })),
    series: files.length > 1 && looksLikeSeries(files, book.name),
    at: live ?? (saved && { fileId: saved.fileId, position: saved.position }),
    // Marked finished by hand or on another device, a book may have no finished progress here.
    finished: !!saved?.finished || (!live && !saved && !!(meta.finished || meta.finishedAt)),
    record,
  });
  return { hasKey: !!key, targets };
}

export async function loadQuizTargets(book: TBTorrent, meta: BookMeta, live?: { fileId: number; position: number }): Promise<{ targets: QuizTarget[]; hasKey: boolean }> {
  const { targets, hasKey } = await bookTargets(book, meta, live);
  return { hasKey, targets: hasKey ? await withEbooks(book, targets) : targets };
}

/** Notes which finished books have their ebook in TorBox. Without a connection they stay as they are. */
async function withEbooks(book: QuizSubject, targets: QuizTarget[]): Promise<QuizTarget[]> {
  const token = targets.some((t) => t.kind === 'memory') && await getApiKey();
  if (!token) return targets;
  const [torrents, web, picked] = await Promise.all([
    listTorrents(token).catch(() => [] as TBTorrent[]), listWebDownloads(token).catch(() => [] as TBTorrent[]), loadQuizEbooks(),
  ]);
  const ready = [...torrents, ...web].filter(isReady);
  return targets.map((t) => {
    if (t.kind !== 'memory') return t;
    const mine = picked[ebookKey(book, t)];
    if (mine && ready.some((x) => x.hash?.toLowerCase() === mine.hash)) return { ...t, ebook: mine };
    for (const x of ready) {
      const ebook = pickEpub(x, t.title, t.author);
      if (ebook) return { ...t, ebook };
    }
    return t;
  });
}

const parsed = new Map<string, { title: string; paragraphs: string[] }>();

async function loadEbook(ebook: QuizEbook): Promise<{ title: string; paragraphs: string[] }> {
  // The file is kept under its own name: saving it under the audiobook's hash would replace the
  // EPUB of that book's read-along.
  const id = paragraphsSha1(['quiz', ebook.hash, String(ebook.fileId)]);
  const hit = parsed.get(id);
  if (hit) return hit;
  let bytes = await readalongBridge()?.readEpub(id);
  if (!bytes?.length) {
    const torrent = await findInAccount((await getApiKey()) ?? '', ebook.hash);
    const file = torrent?.files?.find((f) => f.id === ebook.fileId);
    if (!torrent || !file) throw new Error(`The ebook is no longer in your ${debridName()}.`);
    bytes = await fetchEpubBytes(torrent, file, id);
  }
  const out = parseEpub(bytes);
  parsed.clear(); // keep only the EPUB used last
  parsed.set(id, out);
  return out;
}

/** Puts a searched ebook to use for a finished book: adds it to TorBox if needed, checks it, remembers it. */
export async function useEbook(book: QuizSubject, target: FinishedTarget, candidate: EbookCandidate, say: (text: string) => void, check: () => void): Promise<FinishedTarget> {
  const { torrent } = await ensureEpubInTorbox(candidate, check, say);
  const ebook = pickedEpub(torrent, target.title, target.author);
  if (!ebook) throw new Error(`Couldn’t tell which file in that download is “${target.title}”. Try another result.`);
  say('Reading the ebook…');
  const { title, paragraphs } = await loadEbook(ebook);
  storyRange(title, paragraphs, target.title); // refuses a box set
  await saveQuizEbook(ebookKey(book, target), ebook);
  return { ...target, ebook };
}

/** A book's text with its read-along timing. */
export async function heardText(book: TBTorrent) {
  const record = await loadReadalongEffective(book.hash);
  if (!record) throw new Error('This book has no read-along any more.');
  const { paragraphs, wordToPara, sha1Ok } = await loadParagraphs(book.hash, record);
  // Timing made for another edition points at the wrong paragraphs, which could spoil the story.
  if (!sha1Ok) throw new Error('The book’s text has changed since its read-along was made. Rebuild the read-along first.');
  return { record, paragraphs, wordToPara };
}

export async function createQuiz(book: QuizSubject, target: QuizTarget): Promise<Quiz> {
  const key = await getAiKey();
  if (!key) throw new Error('Add a free AI key in Settings → AI features first.');
  let text = null, ebook = null;
  if (target.kind === 'memory') ebook = target.ebook ? await loadEbook(target.ebook) : null;
  else {
    if (!isTorrent(book)) throw new Error(`This book is no longer in your ${debridName()}.`);
    text = await heardText(book);
  }
  // Without passages the prompt is short, so there is room for the model to think longer.
  const effort = text || ebook ? 'low' : 'medium';
  return makeQuiz(target, text, async (prompt, check) => (
    // The check goes to the smaller model when it has the text in front of it; from memory it needs the big one.
    check ? await askJson(key, prompt, undefined, 0, effort, effort === 'low') : await askJson(key, prompt, undefined, 0.6, effort)
  ).out, undefined, ebook);
}
