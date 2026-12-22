// The glue between "Previously on…" and the app.
import { getAiKey, type BookMeta } from './storage';
import type { TBTorrent } from './torbox';
import { askJson } from './recommend';
import { bookTargets, heardText } from './quiz-source';
import { makePreviously, type Previously, type TextTarget } from './previously';

type Live = { fileId: number; position: number };

/** What can be recapped at this spot, or why nothing can. */
export async function recapTarget(book: TBTorrent, meta: BookMeta, live: Live): Promise<{ target: TextTarget | null; hasKey: boolean }> {
  const { targets, hasKey } = await bookTargets(book, meta, live);
  // It has to reach the listener's own file: an earlier one would recap the wrong part.
  const target = targets.find((t): t is TextTarget => t.kind === 'text' && t.toFile === live.fileId) ?? null;
  return { target, hasKey };
}

// The last recap, so opening it again at the same spot costs nothing.
let last: { id: string; position: number; recap: Previously } | null = null;
const SAME_SPOT = 180;

export async function createPreviously(book: TBTorrent, target: TextTarget, live: Live): Promise<Previously> {
  const id = `${book.id}|${live.fileId}`;
  if (last?.id === id && Math.abs(last.position - live.position) < SAME_SPOT) return last.recap;
  const key = await getAiKey();
  if (!key) throw new Error('Add a free AI key in Settings → Personal picks first.');
  const recap = await makePreviously(target, await heardText(book), async (prompt, check) => (
    await askJson(key, prompt, undefined, check ? 0 : 0.3, 'low', check)
  ).out);
  if (recap.checked) last = { id, position: live.position, recap };
  return recap;
}
