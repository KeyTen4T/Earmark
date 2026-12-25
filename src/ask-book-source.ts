// The glue between "Ask the book" and the app.
import { Platform } from 'react-native';
import { getAiKey, type BookMeta } from './storage';
import type { TBTorrent } from './torbox';
import { askJson } from './recommend';
import { bookTargets, heardText } from './quiz-source';
import { heardRange, plain } from './quiz';
import { readalongSeekTarget } from './player/seekbase';
import { paragraphStartWord, timeForWord } from './readalong/anchors';
import type { TextTarget } from './previously';
import { makeAnswer, type Answer, type AskRange } from './ask-book';

export type AskBook = {
  id: string; target: TextTarget; range: AskRange | null; hasKey: boolean;
  text: Awaited<ReturnType<typeof heardText>>;
};

/** What may be used at the listener's place; null when the book has no read-along there. */
export async function loadAsk(book: TBTorrent, meta: BookMeta, place: { fileId: number; position: number }): Promise<AskBook | null> {
  const { targets, hasKey } = await bookTargets(book, meta, place);
  const texts = targets.filter((t): t is TextTarget => t.kind === 'text');
  // A finished book that is being heard again has one target, which ends at its last file.
  const target = texts.find((t) => t.toFile === place.fileId) ?? texts.find((t) => t.key === 't');
  if (!target) return null;
  const text = await heardText(book);
  return { id: `${book.id}|${target.key}`, target, text, hasKey, range: heardRange(target, text.record, text.wordToPara) };
}

// Answers are kept until the app closes. One made further on in the book is never shown to someone who has
// gone back, and one made well before the spot is asked again: more may be known by now.
const answers = new Map<string, { to: number; answer: Answer }>();
const FRESH = 40;

export async function askBook(b: AskBook, question: string): Promise<Answer> {
  if (!b.range) throw new Error('You haven’t heard enough of this book yet.');
  const id = `${b.id}|${plain(question)}`;
  const hit = answers.get(id);
  if (hit && hit.to <= b.range.to && b.range.to - hit.to < FRESH) return hit.answer;
  const key = await getAiKey();
  if (!key) throw new Error('Add a free AI key in Settings → Personal picks first.');
  const answer = await makeAnswer(b.target, b.text.paragraphs, b.range, question,
    async (prompt, check) => (await askJson(key, prompt, undefined, check ? 0 : 0.2, 'low', check)).out);
  if (answer.kind === 'unknown' || answer.checked) answers.set(id, { to: b.range.to, answer });
  return answer;
}

/** Where a paragraph is read: the file and the player's second in it, or null when the timing cannot say. */
export function answerPlace(b: AskBook, para: number): { fileId: number; at: number } | null {
  const { record, wordToPara } = b.text;
  // The last file that starts at or before the paragraph.
  const file = [...record.files].reverse().find((f) => f.anchors.length && f.anchors[0][1] <= para);
  if (!file) return null;
  const at = timeForWord(record, file.id, paragraphStartWord(wordToPara, para));
  if (at == null) return null;
  const model = Platform.OS === 'android' ? 'media3' as const : Platform.OS === 'web' ? 'ffmpeg' as const : null;
  // A little before, so the sentence is heard from its start.
  return { fileId: file.id, at: Math.max(0, readalongSeekTarget(file.seek, model, at) - 2) };
}
