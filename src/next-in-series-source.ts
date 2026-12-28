// The glue for getting the next book of a series ready: Audible's catalog, the library and the downloads.
import { Platform } from 'react-native';
import { displayAuthor, displayTitle } from './book-name';
import { fetchWithTimeout } from './fetch-timeout';
import { authorsShareSurname } from './hardcover-api';
import { sortShelves } from './library-shelves';
import { ReadyAttempts, nextInSeries, readSeries, shouldGetReady, type SeriesInfo } from './next-in-series';
import { getApiKey, loadHiddenBooks, loadMeta, loadProgress, loadSeriesReadied, loadSetAside, noteSeriesReadied, type BookMeta } from './storage';
import { isReady, type TBTorrent } from './torbox';
import { getDownloads, queueBook, waitsForWifi } from './downloads';
import { bookKey, isComplete } from './downloads/state';
import { toast } from './components/ui';
import { goMobile } from './components/DownloadControls';
import { listBooks } from './debrid';

const TIMEOUT_MS = 8_000;
/** Same-author books looked up on Audible for one search; the rest go by their names. */
const MAX_LOOKUPS = 6;

// Kept until the app closes. A failed lookup is not kept, so it is tried again next time.
const series = new Map<string, SeriesInfo | null>();

async function seriesOf(title: string, author?: string): Promise<SeriesInfo | null | undefined> {
  const key = `${title}|${author ?? ''}`.toLowerCase();
  if (series.has(key)) return series.get(key);
  const q = [`title=${encodeURIComponent(title)}`, author ? `author=${encodeURIComponent(author)}` : '',
    'num_results=10', 'products_sort_by=Relevance', 'response_groups=series,contributors,product_attrs'].filter(Boolean).join('&');
  try {
    const res = await fetchWithTimeout(`https://api.audible.com/1.0/catalog/products?${q}`, {}, TIMEOUT_MS);
    if (!res.ok) return undefined;
    const found = readSeries(await res.json(), title, author);
    series.set(key, found);
    return found;
  } catch { return undefined; }
}

const found = new Map<number, number | null>(); // book id → the next one's id

/** The download that comes next after `book` in its series, among the books not started yet. */
export async function findNextInSeries(book: TBTorrent, library: TBTorrent[]): Promise<TBTorrent | null> {
  if (found.has(book.id)) return library.find((b) => b.id === found.get(book.id)) ?? null;
  const [meta, progress, aside, hidden] = await Promise.all([loadMeta(), loadProgress(), loadSetAside(), loadHiddenBooks()]);
  const metaOf = (b: TBTorrent): BookMeta => meta[b.hash?.toLowerCase() ?? ''] ?? {};
  const hiddenSet = new Set(hidden.map((h) => h.toLowerCase()));
  const describe = (b: TBTorrent) => ({ id: b.id, name: b.name, title: displayTitle(b.name, metaOf(b)), author: displayAuthor(b.name, metaOf(b)) });
  const current = describe(book);
  const waiting = sortShelves(library.filter((b) => b.id !== book.id && isReady(b) && !hiddenSet.has(b.hash?.toLowerCase() ?? '')), progress, aside).new;
  // Names first: no lookup needed when they settle it, and Audible may not know the book.
  const candidates = waiting.map(describe);
  const mine = candidates.filter((c) => authorsShareSurname(current.author, c.author));
  const own = await seriesOf(current.title, current.author);
  const withSeries = own
    ? await Promise.all(mine.slice(0, MAX_LOOKUPS).map(async (c) => ({ ...c, series: await seriesOf(c.title, c.author) })))
    : [];
  const pick = nextInSeries({ ...current, series: own }, [...withSeries, ...candidates.filter((c) => !withSeries.some((w) => w.id === c.id))]);
  const next = pick ? waiting.find((b) => b.id === pick.id) ?? null : null;
  // An Audible that could not be reached may know better later, so an empty answer then is not kept.
  if (next || own !== undefined) found.set(book.id, next?.id ?? null);
  return next;
}

const attempts = new ReadyAttempts();

/**
 * Called as the player saves its place: late in a downloaded book, downloads the next one of its series so it
 * is ready offline. Only for a book downloaded on this device, only once answered per book, and never one the user
 * removed after it was got ready before.
 */
export async function readyNextInSeries(book: TBTorrent, index: number, count: number, position: number, duration: number): Promise<void> {
  if (Platform.OS === 'web' || !shouldGetReady(index, count, position, duration) || !attempts.take(book.id, Date.now())) return;
  const downloads = getDownloads();
  const own = book.hash ? downloads[bookKey(book.hash)] : undefined;
  if (!own || !isComplete(own)) { attempts.answered(book.id); return; } // streamed: the next one streams just as well
  try {
    const token = await getApiKey();
    if (!token) { attempts.failed(book.id, Date.now()); return; }
    const next = await findNextInSeries(book, await listBooks(token));
    if (!next?.hash || downloads[bookKey(next.hash)]) { attempts.answered(book.id); return; }
    if ((await loadSeriesReadied()).includes(next.hash.toLowerCase())) { attempts.answered(book.id); return; }
    const meta = (await loadMeta())[next.hash.toLowerCase()] ?? {};
    await queueBook(next);
    await noteSeriesReadied(next.hash);
    attempts.answered(book.id);
    const title = displayTitle(next.name, meta);
    if (waitsForWifi(getDownloads()[bookKey(next.hash)])) {
      toast(`${title}, next in the series, will download on Wi-Fi`, 'ok', () => goMobile(next.hash), 'Use mobile data');
    } else {
      toast(`Downloading ${title}, next in the series`);
    }
  } catch (e: any) {
    // Not enough space, most likely; the user can start it by hand.
    if (/space/i.test(e?.message ?? '')) {
      attempts.answered(book.id);
      toast(`The next book in the series wasn’t downloaded: ${e.message}`, 'err');
    } else {
      attempts.failed(book.id, Date.now());
    }
  }
}
