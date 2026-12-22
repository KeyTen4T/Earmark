// The glue between "Catch me up" and the app: the book's files, read-along, saved position and AI key.
import { chapterList, chapterTitle, type TBTorrent } from './torbox';
import { getAiKey, loadProgress, loadReadalongEffective, type BookMeta } from './storage';
import { displayAuthor, displayTitle } from './book-name';
import { looksLikeSeries } from './readalong/scope';
import { loadParagraphs } from './readalong/source';
import { askJson } from './recommend';
import { makeQuiz, quizTargets, type Quiz, type QuizTarget } from './quiz';

/** `live` is the player's position when this book is loaded; otherwise the saved one is used. */
export async function loadQuizTargets(book: TBTorrent, meta: BookMeta, live?: { fileId: number; position: number }): Promise<{ targets: QuizTarget[]; hasKey: boolean }> {
  const [progress, record, key] = await Promise.all([
    loadProgress(), book.hash ? loadReadalongEffective(book.hash) : null, getAiKey(),
  ]);
  const saved = progress[String(book.id)];
  const files = chapterList(book);
  return {
    hasKey: !!key,
    targets: quizTargets({
      title: displayTitle(book.name, meta),
      author: displayAuthor(book.name, meta),
      files: files.map((f) => ({ id: f.id, name: chapterTitle(f) })),
      series: files.length > 1 && looksLikeSeries(files, book.name),
      at: live ?? (saved && { fileId: saved.fileId, position: saved.position }),
      finished: !!saved?.finished,
      record,
    }),
  };
}

export async function createQuiz(book: TBTorrent, target: QuizTarget): Promise<Quiz> {
  const key = await getAiKey();
  if (!key) throw new Error('Add a free AI key in Settings → Personal picks first.');
  let text = null;
  if (target.kind === 'text') {
    const record = await loadReadalongEffective(book.hash);
    if (!record) throw new Error('This book has no read-along any more.');
    const { paragraphs, wordToPara, sha1Ok } = await loadParagraphs(book.hash, record);
    // Timing made for another edition points at the wrong paragraphs, which could spoil the story.
    if (!sha1Ok) throw new Error('The book’s text has changed since its read-along was made. Rebuild the read-along first.');
    text = { record, paragraphs, wordToPara };
  }
  return makeQuiz(target, text, async (prompt) => (await askJson(key, prompt, undefined, 0.6)).out);
}
