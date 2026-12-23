// The glue between "The story so far" and the app.
import { Platform } from 'react-native';
import { getAiKey, loadFileChapters, loadStories, saveChapterStory, type BookMeta } from './storage';
import { chapterList, chapterTitle, type TBTorrent } from './torbox';
import { tidyChapterNames } from './chapter-names';
import { askJson } from './recommend';
import { bookTargets, heardText } from './quiz-source';
import { readalongSeekTarget } from './player/seekbase';
import type { TextTarget } from './previously';
import { makeChapterStory, paragraphTime, storyChapters, type ChapterStory, type StoryChapter, type StoryFile } from './story';

export type StoryBook = {
  hash: string; hasKey: boolean; divided: boolean; here: string | null;
  chapters: StoryChapter[]; saved: Record<string, ChapterStory>;
  target: TextTarget; text: Awaited<ReturnType<typeof heardText>>;
};

/** What there is to tell at the listener's place; null when the book has no read-along there. */
export async function loadStory(book: TBTorrent, meta: BookMeta, place: { fileId: number; position: number }): Promise<StoryBook | null> {
  const { targets, hasKey } = await bookTargets(book, meta, place);
  const texts = targets.filter((t): t is TextTarget => t.kind === 'text');
  // A finished book that is being heard again has one target, which ends at its last file.
  const target = texts.find((t) => t.toFile === place.fileId) ?? texts.find((t) => t.key === 't');
  if (!target) return null;
  const hash = book.hash.toLowerCase();
  const [text, inside, all] = await Promise.all([heardText(book), loadFileChapters(hash), loadStories()]);
  const list = chapterList(book);
  const names = tidyChapterNames(list.map(chapterTitle));
  const files: StoryFile[] = list.map((f, index) => {
    const marks = inside.get(f.id)?.chapters;
    const titles = marks ? tidyChapterNames(marks.map((c) => c.title)) : [];
    return { id: f.id, index, name: names[index], chapters: marks?.map((c, i) => ({ title: titles[i], start: c.start })) ?? null };
  });
  const own = all[hash];
  return {
    ...storyChapters(target, text, files), hash, hasKey, target, text,
    saved: own?.text === text.record.epub.paragraphsSha1 ? own.chapters : {},
  };
}

/** Pauses after a usage limit, which is counted per minute. */
const WAIT_MS = 61_000;
const MAX_WAITS = 3;

/**
 * Sums up the finished chapters that are still missing, the latest first, saving each. Stops when `signal` aborts.
 * Throws what the AI service says when it will not go on.
 */
export async function fillStory(b: StoryBook, signal: AbortSignal, on: {
  start: (key: string) => void; done: (key: string, story: ChapterStory | null) => void; waiting: (yes: boolean) => void;
}): Promise<void> {
  const key = await getAiKey();
  if (!key) throw new Error('Add a free AI key in Settings → Personal picks first.');
  // Waiting happens per request: a long chapter takes several, and starting it over would hit the limit again.
  const ask = async (prompt: string, check: boolean) => {
    for (let waits = 0; ; waits++) {
      signal.throwIfAborted?.();
      try { return (await askJson(key, prompt, undefined, check ? 0 : 0.2, 'low', check)).out; } catch (e: any) {
        if (e?.status !== 429 || waits >= MAX_WAITS || signal.aborted) throw e;
        on.waiting(true);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, WAIT_MS);
          signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
        });
        if (signal.aborted) throw e;
        on.waiting(false);
      }
    }
  };
  for (const c of b.chapters.filter((x) => x.heard && !b.saved[x.key]).reverse()) {
    if (signal.aborted) return;
    on.start(c.key);
    const story = await makeChapterStory(b.target, b.text, c, ask);
    if (story) await saveChapterStory(b.hash, b.text.record.epub.paragraphsSha1, c.key, story);
    if (!signal.aborted) on.done(c.key, story);
  }
}

/** The player's second for the first mention of somebody. */
export function personTime(b: StoryBook, c: StoryChapter, para: number): number {
  const model = Platform.OS === 'android' ? 'media3' as const : Platform.OS === 'web' ? 'ffmpeg' as const : null;
  const seek = b.text.record.files.find((f) => f.id === c.fileId)?.seek;
  return Math.max(0, readalongSeekTarget(seek, model, paragraphTime(b.text, c, para)));
}
