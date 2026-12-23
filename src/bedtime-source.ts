// The spots of the last night: kept on this device, shown by the player, and played from. The rules are in bedtime.ts.
import { Platform } from 'react-native';
import { spotStart, type Bedtime, type Spot } from './bedtime';
import { quoteBetween, sentences } from './clips';
import { loadBedtime, loadReadalongEffective, saveBedtime } from './storage';
import { chapterList, type TBTorrent } from './torbox';
import { clipHash } from './clip-source';
import { readalongSeekTarget, readalongTime } from './player/seekbase';
import { locate } from './readalong/anchors';
import type { SeekModel } from './readalong/mp3seek';

const model: SeekModel | null = Platform.OS === 'android' ? 'media3' : Platform.OS === 'web' ? 'ffmpeg' : null;
/** Seconds of audio whose words are looked at for a spot's sentence. */
const QUOTE_SECONDS = 6;

let bedtime: Bedtime | null = null;
let touched = false; // set since the app started, so a slow first read must not bring an old one back
const listeners = new Set<() => void>();
const put = (b: Bedtime | null) => { bedtime = b; listeners.forEach((l) => l()); };
export const getBedtime = () => bedtime;
export const onBedtime = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export function setBedtime(b: Bedtime | null) {
  touched = true;
  if (!b && !bedtime) { void saveBedtime(null).catch(() => {}); return; }
  put(b);
  void saveBedtime(b).catch(() => {});
}
void loadBedtime().then((b) => { if (b && !touched) put(b); }, () => {});

/** The sentence being read at each spot, where the book has a read-along; '' where it has none. */
export async function spotQuotes(book: TBTorrent, spots: Spot[]): Promise<string[]> {
  const hash = clipHash(book);
  const record = await loadReadalongEffective(hash).catch(() => null);
  if (!record) return spots.map(() => '');
  const files = chapterList(book);
  const { loadParagraphs } = await import('./readalong/source');
  const { paragraphs, wordToPara } = await loadParagraphs(hash, record);
  return spots.map((s) => {
    const id = files[s.index]?.id;
    if (id === undefined) return '';
    const time = readalongTime(record.files.find((f) => f.id === id)?.seek, model, s.seekBase, s.position);
    const to = locate(record, wordToPara, id, Math.max(0, time));
    if (!to) return '';
    const from = locate(record, wordToPara, id, Math.max(0, time - QUOTE_SECONDS)) ?? to;
    const all = sentences(quoteBetween(paragraphs, wordToPara, from.word, to.word));
    return (all[all.length - 1] ?? '').trim();
  });
}

/** Where to start playing for a spot. An MP3 whose seeking is off by a known amount is corrected for it. */
export async function spotTarget(book: TBTorrent, s: Spot): Promise<number> {
  const record = await loadReadalongEffective(clipHash(book)).catch(() => null);
  const id = chapterList(book)[s.index]?.id;
  const seek = record?.files.find((f) => f.id === id)?.seek;
  return Math.max(0, readalongSeekTarget(seek, model, spotStart(s, readalongTime(seek, model, s.seekBase, s.position))));
}
