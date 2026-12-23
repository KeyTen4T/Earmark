// Saving, filling in and playing clips. The rules are in clips.ts.
import { Platform } from 'react-native';
import { clipStart, isAhead, quoteBetween, showReturn, CLIP_LEAD, type Clip, type ReturnSpot } from './clips';
import { addClip, updateClip, loadProgress, loadReadalongEffective, type BookMeta } from './storage';
import { chapterList, type TBTorrent } from './torbox';
import { displayAuthor } from './book-name';
import { readalongTime, readalongSeekTarget } from './player/seekbase';
import { locate } from './readalong/anchors';
import type { SeekModel } from './readalong/mp3seek';

const model: SeekModel | null = Platform.OS === 'android' ? 'media3' : Platform.OS === 'web' ? 'ffmpeg' : null;
export const clipHash = (b: TBTorrent) => (b.hash || `id:${b.id}`).toLowerCase();

type Now = {
  book: TBTorrent | null; meta: BookMeta; index: number; seekBase: number | null;
  chapterName: string; fileName: string; displayTitle: string;
};

/** Saves the current moment at once; the words from a read-along follow when they have been found. */
export async function clipNow(p: Now, position: number): Promise<Clip | null> {
  const book = p.book;
  const file = book && chapterList(book)[p.index];
  if (!book || !file) return null;
  const hash = clipHash(book);
  const created = Date.now();
  const record = await loadReadalongEffective(hash).catch(() => null);
  const seek = record?.files.find((f) => f.id === file.id)?.seek ?? null;
  const seconds = Math.max(0, readalongTime(seek, model, p.seekBase, position));
  const clip: Clip = {
    id: `${created.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    hash, fileId: file.id, fileIndex: p.index, position: seconds, book: p.displayTitle, created,
  };
  if (seek && model) clip.exact = true;
  const author = displayAuthor(book.name, p.meta);
  if (author) clip.author = author;
  const chapter = [p.fileName, p.chapterName].filter(Boolean).join(' · ');
  if (chapter) clip.chapter = chapter;
  await addClip(clip);
  if (record) {
    void (async () => {
      const { loadParagraphs } = await import('./readalong/source');
      const { paragraphs, wordToPara } = await loadParagraphs(hash, record);
      const to = locate(record, wordToPara, file.id, seconds);
      if (!to) return;
      const from = locate(record, wordToPara, file.id, Math.max(0, seconds - CLIP_LEAD)) ?? to;
      const quote = quoteBetween(paragraphs, wordToPara, from.word, to.word);
      if (quote) await updateClip(clip.id, { quote });
    })().catch(() => {}); // the clip stands without its words
  }
  return clip;
}

// The way back after playing a clip. In memory: it matters for this listening session only.
let spot: ReturnSpot | null = null;
const spotListeners = new Set<() => void>();
export const getReturnSpot = () => spot;
export const setReturnSpot = (s: ReturnSpot | null) => { spot = s; spotListeners.forEach((l) => l()); };
export const onReturnSpot = (l: () => void) => { spotListeners.add(l); return () => { spotListeners.delete(l); }; };

type Player = {
  book: TBTorrent | null; index: number;
  open: (b: TBTorrent, m: BookMeta, o: { autoplay: boolean; chapter: number; position: number }) => Promise<void>;
};

/** Plays from a little before the clip, remembering the listener's place. False when its file is gone. */
export async function playClip(clip: Clip, book: TBTorrent, meta: BookMeta, player: Player, position: number): Promise<boolean> {
  const files = chapterList(book);
  let index = files.findIndex((f) => f.id === clip.fileId);
  if (index < 0) index = clip.fileIndex;
  if (!files[index]) return false;
  let start = clipStart(clip);
  if (clip.exact) {
    const record = await loadReadalongEffective(clip.hash).catch(() => null);
    start = Math.max(0, readalongSeekTarget(record?.files.find((f) => f.id === files[index].id)?.seek, model, start));
  }
  let from: { index: number; position: number } | null = null;
  if (player.book?.id === book.id) from = { index: player.index, position };
  else {
    const saved = (await loadProgress())[String(book.id)];
    const at = saved && !saved.finished ? files.findIndex((f) => f.id === saved.fileId) : -1;
    if (at >= 0) from = { index: at, position: saved.position };
  }
  // Going from clip to clip keeps the first place, the one the listener left.
  if (!from || !showReturn(spot, { bookId: book.id, ...from })) {
    setReturnSpot(from ? { bookId: book.id, ...from, ahead: isAhead(from, { index, position: start }) } : null);
  }
  void player.open(book, meta, { autoplay: true, chapter: index, position: start });
  return true;
}
