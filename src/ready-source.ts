// Tells the listener when the debrid service has finished preparing a book: with a message while the app is open, with a
// notification otherwise. While it is closed Android starts `checkReady` now and then (./background.ts), later than asked
// when the phone is asleep.
import { appOpen, notify, readyCheckIn } from './background';
import { displayTitle } from './book-name';
import { toast } from './components/ui';
import { debridName, listBooks } from './debrid';
import { checkWatched, nextCheckMs, sameWatched, watchAdded, type Watched } from './ready-watch';
import { getApiKey, loadMeta, loadWatched, saveWatched } from './storage';
import type { TBTorrent } from './torbox';
import { serial } from './write-queue';

async function change(fn: (w: Watched) => Watched): Promise<void> {
  const next = await serial(async () => {
    const was = await loadWatched();
    const now = fn(was);
    if (!sameWatched(was, now)) await saveWatched(now);
    return now;
  });
  readyCheckIn(nextCheckMs(next, Date.now()));
}

/** A book was just sent to the debrid service. */
export const watchForReady = (hash: string, name = ''): Promise<void> => change((w) => watchAdded(w, hash, name, Date.now()));

/** Called with every fresh list from the account. */
export async function noteReady(books: TBTorrent[]): Promise<void> {
  const open = appOpen();
  let ready: TBTorrent[] = [];
  await change((w) => { const r = checkWatched(w, books, Date.now(), open); ready = r.ready; return r.next; });
  if (!ready.length) return;
  const meta = await loadMeta();
  const titles = ready.map((b) => displayTitle(b.name, meta[b.hash?.toLowerCase() ?? '']));
  if (open) toast(titles.length === 1 ? `“${titles[0]}” is ready to play` : `${titles.length} books are ready to play`);
  else ready.forEach((b, i) => notify(`ready:${b.hash.toLowerCase()}`, titles[i], `Ready to play. ${debridName()} has finished preparing it.`));
}

/** Run by Android while the app is closed. Never throws: Android would not hear that the work is over. */
export async function checkReady(): Promise<void> {
  try {
    const token = await getApiKey();
    if (!token) { readyCheckIn(null); return; }
    if (nextCheckMs(await loadWatched(), Date.now()) === null) { readyCheckIn(null); return; }
    await noteReady(await listBooks(token));
  } catch {
    // No answer this time: asked again as if nothing had changed.
    const w = await loadWatched().catch(() => ({}));
    readyCheckIn(nextCheckMs(w, Date.now()) ?? 15 * 60_000);
  }
}
