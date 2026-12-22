// The glue between "Who's this again?" and the app.
import type { BookMeta } from './storage';
import { getAiKey } from './storage';
import type { TBTorrent } from './torbox';
import { askJson } from './recommend';
import { bookTargets, heardText } from './quiz-source';
import { plain } from './quiz';
import type { TextTarget } from './previously';
import { heardAround, makeReminder, makeScene, settleSpot, type Heard, type Person, type Reminder, type Scene } from './whos-this';

/** The paragraph asked about and the one being read, in the file that is playing. */
export type WhoSpot = { fileId: number; para: number; current: number };
export type WhoContext = { id: string; target: TextTarget; heard: Heard; hasKey: boolean };

let last: { id: string; current: number } | null = null;

/** What may be used at this spot. Throws with a message for the listener. */
export async function whoContext(book: TBTorrent, meta: BookMeta, spot: WhoSpot): Promise<WhoContext> {
  // Only which files were heard is taken from this; the spot itself comes from the paragraph.
  const { targets, hasKey } = await bookTargets(book, meta, { fileId: spot.fileId, position: 0 });
  const texts = targets.filter((t): t is TextTarget => t.kind === 'text');
  // A finished book that is being heard again has one target, which ends at its last file.
  const target = texts.find((t) => t.toFile === spot.fileId) ?? texts.find((t) => t.key === 't');
  if (!target) throw new Error('This part of the book has no read-along yet.');
  const { record, paragraphs } = await heardText(book);
  const id = `${book.id}|${target.key}`;
  const current = settleSpot(spot.current, last?.id === id ? last.current : undefined);
  const heard = heardAround(target, record, paragraphs, spot.para, current);
  if (heard === 'ahead') throw new Error('You haven’t reached this paragraph yet, so looking it up could spoil something.');
  if (heard === 'outside') throw new Error('This paragraph is outside the part you have been listening to.');
  last = { id, current };
  return { id, target, heard, hasKey };
}

// Answers are kept until the app closes, so looking again costs nothing. An answer made further on in
// the book is never shown to someone who has gone back.
const scenes = new Map<string, Scene>();
const reminders = new Map<string, { to: number; reminder: Reminder }>();
/** Paragraphs a reminder stays good for. */
const FRESH = 60;

async function asker() {
  const key = await getAiKey();
  if (!key) throw new Error('Add a free AI key in Settings → Personal picks first.');
  return async (prompt: string, check: boolean) => (await askJson(key, prompt, undefined, check ? 0 : 0.2, 'low', check)).out;
}

export async function findScene(c: WhoContext): Promise<Scene> {
  const id = `${c.id}|${c.heard.at}`;
  const hit = scenes.get(id);
  // What was unclear may be settled by what has been heard since.
  if (hit && hit.usedTo <= c.heard.to && (hit.speaker.kind !== 'unclear' || hit.usedTo === c.heard.to)) return hit;
  const scene = await makeScene(c.target, c.heard, await asker());
  if (scene.checked) scenes.set(id, scene);
  return scene;
}

export async function findReminder(c: WhoContext, who: Person): Promise<Reminder> {
  const id = `${c.id}|${[who.name, ...who.also].map(plain).sort().join('|')}`;
  const hit = reminders.get(id);
  if (hit && hit.to <= c.heard.to && c.heard.to - hit.to < FRESH) return hit.reminder;
  const reminder = await makeReminder(c.target, c.heard, who, await asker());
  if (reminder.checked) reminders.set(id, { to: c.heard.to, reminder });
  return reminder;
}
