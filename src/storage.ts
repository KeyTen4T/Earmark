import AsyncStorage from '@react-native-async-storage/async-storage';
import { withChapter, type ChapterStory, type SavedStories } from './story';
import { getSecret, setSecret, deleteSecret } from './secure';
import type { ScraperDef } from './scrapers/engine';
import type { CatalogBook } from './catalog';
import type { Downloads } from './downloads/state';
import type { EmbeddedChapter } from './chapters/embedded';
import { parseEnding, type Ending } from './ending';
import type { ReadalongRecord } from './readalong/anchors';
import { effectiveReadalong, stripPartial } from './readalong/anchors';
import type { PendingJobs } from './readalong/pending';
import type { ReadElsewhere } from './reading-history';
import type { Clip } from './clips';
import { emitListeningChange, emitLocalChange } from './sync/events';
import { clipMemory, parseClipMemory } from './clip-memory';
import { parseBedtime, type Bedtime } from './bedtime';
import { goalHours, newerGoal, parseGoal, type ListeningGoal } from './listening-goal';
import { sizeWeightedFraction } from './book-math';
import { bookStore } from './book-store';
import { PERSONAL_SOURCES, withPersonal } from './scrapers/personal';
import { parseAutoBackup, type AutoBackup } from './auto-backup';
import { parseStored } from './json-store';
import { mergeRemoteBuiltins } from './scrapers/merge';
import { dropServer, listServers, parseEbookServers, putServer, serverId, type EbookServer, type EbookServerMap, type EbookServerState } from './readalong/ebook-servers';
import { mergeStamped } from './sync/merge';
import { storedTheme, type ThemeName } from './theme';
import { readSize, storedReadStyle, type ReadStyle } from './read-style';
import { currentTask, serial } from './write-queue';
import { forgetDebrid, rememberService, setDebridStore, setRemovalGuard } from './debrid';
import { packLibrary, unpackLibrary } from './library-copy';
import { carryProgress } from './progress-carry';
import type { TBTorrent } from './torbox';
import type { LocalBook } from './local-books';
import type { Watched } from './ready-watch';
import type { PlacesGist } from './sync/places';
import { isPurchased, parsePurchased, type Purchased } from './purchased';
import { mergeSetAside, parseSetAside, type SetAside } from './set-aside';
import { applyDetails, fillOnlyMissing } from './meta-fill';
import { autoStamp, shouldApplyRemoteProgress, shouldApplyRemoteStamp } from './remote-progress';
import { addToShelf } from './series-books';
import { sameServer } from './readalong/server';
import type { Inside } from './year-inside';
import { mergeSettings, syncedSettingsChanged, type Settings } from './settings';
import { addListeningLog, mergeListening, mergeListeningEstimates, mergeListeningHours, sumListeningHours, type ListeningHours, type ListeningLog, type ListeningEstimate } from './listening-log';

const KEY = 'torbox_api_key';
// Any debrid service's key, in the form ./debrid/service makes (the name is from when there was only TorBox).
export const getApiKey = async () => { const k = await getSecret(KEY); rememberService(k); return k; };
export const setApiKey = async (k: string) => { await setSecret(KEY, k); rememberService(k); };
export const clearApiKey = async () => { await deleteSecret(KEY); rememberService(null); await forgetDebrid(); copied = null; await AsyncStorage.removeItem(LIBRARY_COPY); await AsyncStorage.removeItem('ready_watch'); };
setDebridStore({ load: () => getJSON<any>('debrid_files', null), save: async (v) => {
  const text = JSON.stringify(v);
  if (text.length <= 1_000_000) await AsyncStorage.setItem('debrid_files', text); // else asked for again next time
} });

// ---- Audiobooks from this device (src/local-books-source.ts). Of this device only: never synced, never in a backup. ----
export const localBookStore = bookStore<LocalBook>(AsyncStorage, 'local_book', (key, raw) => keepCorrupt(key, raw));
/** The folders they were picked from, looked through again on a refresh. */
export const loadLocalFolders = () => getJSON<string[]>('local_folders', []);
export const saveLocalFolders = (change: (all: string[]) => string[]) => serial(async () => setJSON('local_folders', change(await loadLocalFolders())));
/** Books taken off the list whose files are still there: finding them again must not bring them back. */
export const loadLocalRemoved = () => getJSON<string[]>('local_removed', []);
export const saveLocalRemoved = (change: (all: string[]) => string[]) => serial(async () => setJSON('local_removed', change(await loadLocalRemoved())));

// ---- The last library list of this account (src/library-copy.ts), shown at start until the real one arrives. ----
const LIBRARY_COPY = 'library_copy';
let copied: string | null = null;
export const loadLibraryCopy = async (): Promise<TBTorrent[]> => {
  const text = await AsyncStorage.getItem(LIBRARY_COPY).catch(() => null);
  copied ??= text; // the same list coming in again needs no saving
  return unpackLibrary(text);
};
export async function saveLibraryCopy(books: TBTorrent[]) {
  const text = packLibrary(books);
  if (text === copied) return;
  await (text ? AsyncStorage.setItem(LIBRARY_COPY, text) : AsyncStorage.removeItem(LIBRARY_COPY));
  copied = text;
}

// Key for the AI service (Gemini, Groq or Grok) behind Ask the book, recaps, quizzes and "Surprise me". Encrypted, like the TorBox key.
const AI_KEY = 'ai_api_key';
export const getAiKey = () => getSecret(AI_KEY);
const aiKeyWatchers = new Set<() => void>();
export const onAiKeyChange = (f: () => void) => { aiKeyWatchers.add(f); return () => { aiKeyWatchers.delete(f); }; };
export const setAiKey = async (k: string | null) => {
  await (k ? setSecret(AI_KEY, k) : deleteSecret(AI_KEY));
  aiKeyWatchers.forEach((f) => f());
};

// ---- GitHub gist sync token, kept in the same secure storage as the TorBox key ----
const GH_KEY = 'github_sync_token';
export const getGithubToken = () => getSecret(GH_KEY);
export const setGithubToken = (t: string) => setSecret(GH_KEY, t);
export const clearGithubToken = () => deleteSecret(GH_KEY);

// Keys whose stored value could not be read this session. App shows one toast about them; read-and-clear.
const corruptKeys: string[] = [];
export function takeCorruptKeys(): string[] {
  return corruptKeys.splice(0, corruptKeys.length);
}

/** Keeps the unreadable text under a backup key, so the next write does not silently destroy it. */
async function keepCorrupt(key: string, raw: string) {
  const label = key.split(':')[0]; // a read-along's key ends in its book's hash
  if (!corruptKeys.includes(label)) corruptKeys.push(label);
  await AsyncStorage.setItem(`corrupt:${key}`, raw);
}

// A read that failed is not an empty value. What is shown makes do with the fallback, but a queued change that
// started from it must not be saved (it would replace everything that is there), and sync must not send it.
const unread = new Map<string, number>(); // key -> the queued function during which reading it failed
let failures = 0;
/** Goes up each time something stored could not be read. */
export const readFailures = (): number => failures;
function couldNotRead(key: string) {
  failures++;
  unread.set(key, currentTask());
}

const readItem = (key: string) => AsyncStorage.getItem(key).catch(() => AsyncStorage.getItem(key));

async function getJSON<T>(key: string, fallback: T): Promise<T> {
  let raw: string | null;
  try { raw = await readItem(key); } catch { couldNotRead(key); return fallback; }
  const { value, corrupt } = parseStored(raw, fallback);
  if (corrupt && raw) await keepCorrupt(key, raw).catch(() => { /* best effort */ });
  return value;
}
async function setJSON(key: string, v: unknown): Promise<void> {
  const task = currentTask();
  if (task && unread.get(key) === task) throw new Error('Saved data couldn’t be read, so this change was not saved.');
  await AsyncStorage.setItem(key, JSON.stringify(v));
}

// ---- Automatic backups (src/auto-backup.ts). Of this device only: never synced and never in a backup. ----
/** The gist an e-reader shares with this device; null while that is off (src/kindle). */
export const loadKindleGist = () => getJSON<string | null>('kindle_gist', null);
export const saveKindleGist = (id: string | null) => (id ? setJSON('kindle_gist', id) : AsyncStorage.removeItem('kindle_gist'));
export const loadAutoBackup = async () => parseAutoBackup(await getJSON<unknown>('auto_backup', null));
export const saveAutoBackup = (s: AutoBackup) => setJSON('auto_backup', s);

// ---- The gist Earmark found or created. Cached so the token alone is enough to reconnect. ----
export const loadGistId = () => getJSON<string | null>('sync_gist_id', null);
export const saveGistId = (id: string) => setJSON('sync_gist_id', id);
export const clearGistId = () => AsyncStorage.removeItem('sync_gist_id');
/** The gist with only the places (src/sync/places.ts). */
export const loadPlacesGist = () => getJSON<PlacesGist | null>('sync_places_gist', null);
export const savePlacesGist = (g: PlacesGist | null) => (g ? setJSON('sync_places_gist', g) : AsyncStorage.removeItem('sync_places_gist'));

// ---- Sync stamps: when each non-progress record last changed locally, for last-write-wins. ----
// Progress carries its own `updated`; meta/hidden/wishlist/settings/hcLinks do not, so they are stamped here.
export type SyncStamps = {
  meta: Record<string, number>;
  hidden: Record<string, number>;
  wishlist: Record<string, number>;
  settings: number;
  ebookSearch: number;
  readalong: Record<string, number>;
  hcLinks: Record<string, number>;
  readElsewhere: Record<string, number>;
  clips: Record<string, number>;
};
export async function loadStamps(): Promise<SyncStamps> {
  const s = await getJSON<Partial<SyncStamps>>('sync_stamps', {});
  return {
    meta: s.meta ?? {}, hidden: s.hidden ?? {}, wishlist: s.wishlist ?? {},
    settings: s.settings ?? 0, ebookSearch: s.ebookSearch ?? 0, readalong: s.readalong ?? {},
    hcLinks: s.hcLinks ?? {}, readElsewhere: s.readElsewhere ?? {}, clips: s.clips ?? {},
  };
}
export const saveStamps = (s: SyncStamps) => setJSON('sync_stamps', s);

// ---- Listening progress, keyed by torrent id ----
export type Progress = {
  fileId: number;
  chapterIndex: number;
  chapterCount: number;
  position: number;
  duration: number;
  updated: number;
  finished?: boolean;
};
export const loadProgress = () => getJSON<Record<string, Progress>>('progress', {});
/** `unlessNewer` leaves a newer place alone, such as one a sync has just brought in. */
export async function saveProgress(torrentId: number, p: Progress, unlessNewer = false) {
  await serial(async () => {
    const all = await loadProgress();
    if (unlessNewer && all[String(torrentId)]?.updated > p.updated) return;
    all[String(torrentId)] = p;
    await setJSON('progress', all);
  });
}
/** Moves places saved under ids a book no longer has (another debrid service, or added again) to its present one. */
export async function carryOverProgress(books: TBTorrent[], meta: Record<string, BookMeta>): Promise<Record<string, Progress>> {
  return serial(async () => {
    const failed = readFailures();
    const all = await loadProgress();
    if (readFailures() !== failed) throw new Error('The saved places couldn’t be read'); // that is not "none": writing now would drop them
    const next = carryProgress(books, all, (hash) => meta[hash]?.torrentIds);
    if (next !== all) await setJSON('progress', next);
    return next;
  });
}
/** Writes progress that came from sync, exactly as received (its own `updated` is the stamp). */
export async function applyRemoteProgress(entries: { id: number; p: Progress }[]) {
  if (!entries.length) return;
  await serial(async () => {
    const all = await loadProgress();
    let changed = false;
    for (const { id, p } of entries) {
      const key = String(id);
      // The player may have saved a newer position while the sync request was in flight.
      if (!shouldApplyRemoteProgress(all[key], p)) continue;
      all[key] = p;
      changed = true;
    }
    if (changed) await setJSON('progress', all);
  });
}
/** Deletes progress for the given torrent ids; used by a backup Replace. */
export async function removeProgress(ids: number[]) {
  if (!ids.length) return;
  await serial(async () => {
    const all = await loadProgress();
    for (const id of ids) delete all[String(id)];
    await setJSON('progress', all);
  });
}

// ---- Started books put back under Want to listen, by info-hash (see set-aside.ts) ----
export const loadSetAside = async (): Promise<SetAside> => parseSetAside(await getJSON<unknown>('set_aside', {}));
/** `lastPlayed` is the progress record's time, in case another device's clock runs ahead of this one's. */
export async function setBookAside(hash: string, lastPlayed: number) {
  await serial(async () => {
    const all = await loadSetAside();
    await setJSON('set_aside', { ...all, [hash.toLowerCase()]: Math.max(Date.now(), lastPlayed) });
    emitLocalChange();
  });
}
export async function applyRemoteSetAside(remote: SetAside) {
  await serial(async () => { await setJSON('set_aside', mergeSetAside(await loadSetAside(), remote)); });
}

// ---- Books marked as bought, by info-hash (see purchased.ts) ----
export const loadPurchased = async (): Promise<Purchased> => parsePurchased(await getJSON<unknown>('purchased', {}));
export async function setPurchased(hash: string, value: boolean) {
  await serial(async () => {
    const all = await loadPurchased(), key = hash.toLowerCase();
    await setJSON('purchased', { ...all, [key]: { value, updated: Math.max(Date.now(), (all[key]?.updated ?? 0) + 1) } });
    emitLocalChange();
  });
}
export async function applyRemotePurchased(remote: Purchased) {
  await serial(async () => { await setJSON('purchased', mergeStamped(await loadPurchased(), remote)); });
}
/** Asked right before a book is removed from the account. Rejects when the marks can't be read: that is not "not bought". */
export async function mayRemove(hash: string): Promise<boolean> {
  const { value, corrupt } = parseStored<unknown>(await readItem('purchased'), {});
  if (corrupt) throw new Error('The purchased marks couldn’t be read, so nothing was removed.');
  return !isPurchased(parsePurchased(value), hash);
}
setRemovalGuard(mayRemove);

// ---- Offline downloads (device-local; deliberately absent from the sync document) ----
export const loadDownloads = () => getJSON<Downloads>('downloads', {});
export const saveDownloads = (d: Downloads) => setJSON('downloads', d);
/** The saved queue and how it was read. Anything but `ok` says nothing about which files are on the disk. */
export async function readDownloads(): Promise<{ downloads: Downloads; read: 'ok' | 'gone' | 'failed' }> {
  let raw: string | null;
  try { raw = await readItem('downloads'); } catch { return { downloads: {}, read: 'failed' }; }
  const { value, corrupt } = parseStored<Downloads | null>(raw, null);
  if (corrupt && raw) await keepCorrupt('downloads', raw).catch(() => { /* best effort */ });
  return value ? { downloads: value, read: 'ok' } : { downloads: {}, read: 'gone' };
}
/** Folders of downloads that fell off the list when it could not be read; they are not cleared away. */
export const loadStrayDownloads = () => getJSON<string[]>('downloads_stray', []);
export const saveStrayDownloads = (hashes: string[]) => setJSON('downloads_stray', hashes);
/** "Download on Wi-Fi only": on unless turned off. */
export const loadWifiOnly = async () => (await getJSON<unknown>('downloads_wifi_only', true)) !== false;
export const saveWifiOnly = (on: boolean) => setJSON('downloads_wifi_only', on);

// ---- Telling when a book is ready (device-local) ----
export const loadWatched = () => getJSON<Watched>('ready_watch', {});
export const saveWatched = (w: Watched) => setJSON('ready_watch', w);
/** Whether this device was asked to allow notifications. */
export const loadAskedToNotify = async () => (await getJSON<unknown>('notify_asked', false)) === true;
export const saveAskedToNotify = () => setJSON('notify_asked', true);
/**
 * Overall book progress, 0..1. Pass the book's audio file sizes (chapterList(book)) to weight each
 * chapter by size; without them this falls back to treating every chapter as the same length.
 */
export const bookFraction = (p?: Progress, sizes?: number[]) =>
  !p ? 0 : sizeWeightedFraction(sizes, p.chapterIndex, p.position, p.duration, p.chapterCount, p.finished);

// ---- Chapters inside a book's files (device-local; not synced, not in backups) ----
// Keyed by info-hash + file id so each file is read once. `chapters: null` means the file has none of its own
// and none were found online either; `looked` is when the online lookup last answered,
// and `rules` which version of it (LOOKUP_RULES).
// The version lets a future parser change invalidate everything at once.
// 2: up to 1.3.63 a file's chapter pictures could be read as names.
export const EMBEDDED_CACHE_VERSION = 2;
export type FileChapters = { chapters: EmbeddedChapter[] | null; looked?: number; rules?: number };
type EmbeddedCache = Record<string, FileChapters & { v: number }>;
const embeddedKey = (hash: string, fileId: number) => `${hash.toLowerCase()}:${fileId}`;
const loadEmbeddedCache = () => getJSON<EmbeddedCache>('embedded_chapters', {});
/** What is known about a book's files, by file id. A file that is missing has never been read. */
export async function loadFileChapters(hash: string): Promise<Map<number, FileChapters>> {
  const start = embeddedKey(hash, 0).slice(0, -1);
  return new Map(Object.entries(await loadEmbeddedCache())
    .filter(([k, e]) => k.startsWith(start) && e?.v === EMBEDDED_CACHE_VERSION)
    .map(([k, e]) => [Number(k.slice(start.length)), { chapters: e.chapters, looked: e.looked, rules: e.rules }]));
}
export async function saveFileChapters(hash: string, fileId: number, found: FileChapters) {
  await serial(async () => {
    const all = await loadEmbeddedCache();
    all[embeddedKey(hash, fileId)] = { v: EMBEDDED_CACHE_VERSION, ...found };
    await setJSON('embedded_chapters', all);
  });
}

// ---- Book metadata (cover/author) remembered from search, keyed by info-hash ----
// coverChecked: when a cover lookup last found nothing (ms), so it isn't repeated on every refresh.
// finishedAt: ms epoch the book was marked finished; cleared when it is un-finished. rating: the
// user's own 0.5–5 half-star rating, or absent. finished: legacy marker for a book finished before
// finish dates were stored; cleared when it is un-finished. torrentIds: TorBox torrent ids this
// info-hash has lived under, kept so listening stats can name a book after its torrent leaves TorBox.
// detailsSource: where the title came from (absent on records older than this field, which came from
// Discover or the user). detailsChecked: when the automatic details lookup last ran; device-local.
// All ride the same meta stamp; a change to torrentIds is a real edit for metaChanged.
export type BookMeta = { title?: string; author?: string; narrator?: string; cover?: string; coverChecked?: number; finishedAt?: number; rating?: number; finished?: boolean; torrentIds?: number[]; torrentName?: string; detailsSource?: 'discover' | 'auto' | 'parsed' | 'user'; detailsChecked?: number };
export const loadMeta = () => getJSON<Record<string, BookMeta>>('meta', {});
export const saveMeta = (hash: string, m: BookMeta) => saveMetaMany({ [hash]: m });

// `coverChecked` and `detailsChecked` are device-local bookkeeping: a change to them alone is not a real edit.
const metaKey = (m: BookMeta) => { const { coverChecked, detailsChecked, ...rest } = m; return JSON.stringify(rest, Object.keys(rest).sort()); };
const metaChanged = (before: BookMeta | undefined, after: BookMeta) => metaKey(before ?? {}) !== metaKey(after);

/** Merges several books' metadata in one write; returns the full updated map. `onlyBlanks`: what a book has by now stays. */
export async function saveMetaMany(patch: Record<string, BookMeta>, onlyBlanks = false) {
  return serial(async () => {
    const all = await loadMeta();
    const stamps = await loadStamps();
    const now = Date.now();
    let changed = false;
    for (const [hash, m] of Object.entries(patch)) {
      const key = hash.toLowerCase();
      const before = all[key];
      const after = onlyBlanks ? { ...m, ...before } : { ...before, ...m };
      all[key] = after;
      if (metaChanged(before, after)) { stamps.meta[key] = now; changed = true; }
    }
    await setJSON('meta', all);
    if (changed) { await saveStamps(stamps); emitLocalChange(); }
    return all;
  });
}
/**
 * Fills fields from a background lookup only where the current record still has them missing;
 * changes made while the lookup was in flight are preserved. Returns the full updated map.
 */
export const fillMissingMeta = (patch: Record<string, BookMeta>) => updateMeta(patch, fillOnlyMissing);
/** Saves automatic details lookups, by the rules of `applyDetails`. `names`: torrent name by hash. */
export const saveAutoDetails = (patch: Record<string, BookMeta>, names: Record<string, string>) =>
  updateMeta(patch, (cur, m, key) => applyDetails(names[key] ?? '', cur, m));

async function updateMeta(patch: Record<string, BookMeta>, apply: (cur: BookMeta | undefined, m: BookMeta, key: string) => BookMeta) {
  return serial(async () => {
    const all = await loadMeta();
    const stamps = await loadStamps();
    const now = Date.now();
    let changed = false;
    for (const [hash, m] of Object.entries(patch)) {
      const key = hash.toLowerCase();
      const before = all[key];
      const after = apply(before, m, key);
      all[key] = after;
      if (metaChanged(before, after)) { stamps.meta[key] = autoStamp(stamps.meta[key], now); changed = true; }
    }
    await setJSON('meta', all);
    if (changed) { await saveStamps(stamps); emitLocalChange(); }
    return all;
  });
}
/** Writes metadata from sync, stamped with the remote time and never re-stamped locally. */
export async function applyRemoteMeta(entries: { hash: string; value: BookMeta | null; updated: number }[]) {
  if (!entries.length) return;
  await serial(async () => {
    const all = await loadMeta();
    const stamps = await loadStamps();
    let changed = false;
    for (const e of entries) {
      const key = e.hash.toLowerCase();
      // The user may have edited this book locally while the sync request was in flight.
      if (!shouldApplyRemoteStamp(stamps.meta[key], e.updated)) continue;
      if (e.value === null) delete all[key];
      else {
        // Fields the other device has no value for keep the local one (a cover found here, say), except
        // the finish date, finished flag and rating: those are cleared by hand, so the winning record decides them.
        const { finishedAt: _f, rating: _r, finished: _done, ...kept } = all[key] ?? {};
        all[key] = { ...kept, ...e.value };
      }
      stamps.meta[key] = e.updated;
      changed = true;
    }
    if (changed) { await setJSON('meta', all); await saveStamps(stamps); }
  });
}

// ---- Next books of a series already got ready on this device (info-hashes), so a download the user removed
// is never started again. Device-local, not synced: downloads are per device. ----
const READIED_MAX = 100;
export const loadSeriesReadied = () => getJSON<string[]>('series_readied', []);
/** Notes a book as got ready; false when it already was. */
export async function noteSeriesReadied(hash: string): Promise<boolean> {
  return serial(async () => {
    const all = await loadSeriesReadied();
    const key = hash.toLowerCase();
    if (all.includes(key)) return false;
    await setJSON('series_readied', [...all, key].slice(-READIED_MAX));
    return true;
  });
}

// ---- Books the user moved out of the main library (info-hashes). Local only; TorBox is untouched. ----
export const loadHiddenBooks = () => getJSON<string[]>('hidden_books', []);
const writeHidden = (hashes: string[]) => setJSON('hidden_books', hashes);
/** Hides or shows one book and answers the list as it is now. Never the whole list from a screen: a book another
 * device hid a moment ago would be missing from it, and count as unhidden here. */
export async function hideBook(hash: string, hide: boolean): Promise<string[]> {
  return serial(async () => {
    const h = hash.toLowerCase();
    const before = [...new Set((await loadHiddenBooks()).map((x) => x.toLowerCase()))];
    if (before.includes(h) === hide) return before;
    const after = hide ? [...before, h] : before.filter((x) => x !== h);
    await writeHidden(after);
    const stamps = await loadStamps();
    stamps.hidden[h] = Date.now(); // a removal's stamp is its tombstone
    await saveStamps(stamps);
    emitLocalChange();
    return after;
  });
}
export async function applyRemoteHidden(entries: { hash: string; value: boolean; updated: number }[]) {
  if (!entries.length) return;
  await serial(async () => {
    const set = new Set((await loadHiddenBooks()).map((h) => h.toLowerCase()));
    const stamps = await loadStamps();
    let changed = false;
    for (const e of entries) {
      const h = e.hash.toLowerCase();
      if (!shouldApplyRemoteStamp(stamps.hidden[h], e.updated)) continue;
      if (e.value) set.add(h); else set.delete(h);
      stamps.hidden[h] = e.updated;
      changed = true;
    }
    if (changed) { await writeHidden([...set]); await saveStamps(stamps); }
  });
}

// ---- "Want to listen": books saved from the catalogue search ----
export const loadWishlist = () => getJSON<CatalogBook[]>('wishlist', []);
const writeWishlist = (books: CatalogBook[]) => setJSON('wishlist', books);
/** Saves or removes one book and answers the list as it is now (one at a time for the reason `hideBook` gives). */
export async function setWanted(book: CatalogBook, want: boolean): Promise<CatalogBook[]> {
  return serial(async () => {
    const id = String(book.id);
    const before = await loadWishlist();
    if (before.some((b) => String(b.id) === id) === want) return before;
    const after = want ? [book, ...before] : before.filter((b) => String(b.id) !== id);
    await writeWishlist(after);
    const stamps = await loadStamps();
    stamps.wishlist[id] = Date.now(); // a removal's stamp is its tombstone
    await saveStamps(stamps);
    emitLocalChange();
    return after;
  });
}
export async function applyRemoteWishlist(entries: { id: string; value: CatalogBook | null; updated: number }[]) {
  if (!entries.length) return;
  await serial(async () => {
    const map = new Map((await loadWishlist()).map((b) => [String(b.id), b]));
    const stamps = await loadStamps();
    let changed = false;
    for (const e of entries) {
      if (!shouldApplyRemoteStamp(stamps.wishlist[e.id], e.updated)) continue;
      if (e.value) map.set(e.id, e.value); else map.delete(e.id);
      stamps.wishlist[e.id] = e.updated;
      changed = true;
    }
    if (changed) { await writeWishlist([...map.values()]); await saveStamps(stamps); }
  });
}

// ---- Read-along records (anchors from tools/readalong), one entry per info-hash ----
const readalongs = bookStore<ReadalongRecord>(AsyncStorage, 'readalong', keepCorrupt);
// Partial records: the anchors computed so far while a build is still running, shown until the final record
// arrives (which clears them). Device-local, never in a backup, and stored apart from `readalong` so that they
// can never reach the sync document.
const partials = bookStore<ReadalongRecord>(AsyncStorage, 'readalong_partial', keepCorrupt);

export const loadAllReadalong = (): Promise<Record<string, ReadalongRecord>> =>
  readalongs.all().catch(() => { couldNotRead('readalong'); return {}; });
/** The stored read-along record for one book, or null. */
export const loadReadalong = (hash: string): Promise<ReadalongRecord | null> => readalongs.get(hash).catch(() => null);
/** Saves a record for one book, stamps it now and tells sync there is a local change. */
export async function saveReadalong(hash: string, record: ReadalongRecord) {
  await serial(async () => {
    const stamps = await loadStamps();
    await readalongs.set(hash, stripPartial(record)); // a partial must never enter the synced store
    stamps.readalong[hash.toLowerCase()] = Date.now();
    await saveStamps(stamps);
    await partials.remove(hash); // the final record supersedes it
    emitLocalChange();
  });
}
/** Deletes a book's record; the local stamp acts as a tombstone so the delete syncs. */
export async function deleteReadalong(hash: string) {
  await serial(async () => {
    const stamps = await loadStamps();
    await readalongs.remove(hash);
    stamps.readalong[hash.toLowerCase()] = Date.now();
    await saveStamps(stamps);
    await partials.remove(hash);
    emitLocalChange();
  });
}
/** Writes read-along records that came from sync, stamped with the remote time. */
export async function applyRemoteReadalong(entries: { hash: string; value: ReadalongRecord | null; updated: number }[]) {
  if (!entries.length) return;
  await serial(async () => {
    const stamps = await loadStamps();
    let changed = false;
    for (const e of entries) {
      const key = e.hash.toLowerCase();
      if (!shouldApplyRemoteStamp(stamps.readalong[key], e.updated)) continue;
      if (e.value === null) await readalongs.remove(key);
      else await readalongs.set(key, stripPartial(e.value));
      await partials.remove(key); // superseded by a final record and by a delete alike
      stamps.readalong[key] = e.updated;
      changed = true;
    }
    if (changed) await saveStamps(stamps);
  });
}

/** The stored partial for one book, or null. */
export const loadReadalongPartial = (hash: string): Promise<ReadalongRecord | null> => partials.get(hash).catch(() => null);
/**
 * Saves a partial for one book. No stamp, no sync change, not in backups.
 * `jobId` is the server build it came from: false, and nothing saved, when that was cancelled or ended while it was
 * being fetched. Nothing would come after it to replace a partial saved then.
 */
export async function saveReadalongPartial(hash: string, record: ReadalongRecord, jobId?: string): Promise<boolean> {
  return serial(async () => {
    if (jobId && (await loadPendingJobs())[hash.toLowerCase()]?.jobId !== jobId) return false;
    await partials.set(hash, record);
    return true;
  });
}
/** Drops a book's partial. */
export async function clearReadalongPartial(hash: string) {
  await serial(() => partials.remove(hash));
}
/** The record the player should use: see `effectiveReadalong`. */
export async function loadReadalongEffective(hash: string): Promise<ReadalongRecord | null> {
  const [record, partial] = await Promise.all([loadReadalong(hash), loadReadalongPartial(hash)]);
  return effectiveReadalong(record, partial);
}

// ---- Listening log: seconds listened per device, local day and book. Syncs and rides a backup. ----
// The player accumulates in memory and flushes here. Each flush adds its delta; a sync merge takes
// the larger leaf (see src/listening-log.ts), so every device only ever grows its own leaves.
export const loadListeningLog = () => getJSON<ListeningLog>('listening_log', {});

/** Adds the player's in-memory pending log to storage. Additive: repeated flushes must not double-count. */
export async function flushListening(patch: ListeningLog, hours: ListeningHours = {}) {
  if (!patch || !Object.keys(patch).length) return;
  await serial(async () => {
    const all = await loadListeningLog();
    addListeningLog(all, patch);
    await setJSON('listening_log', all);
    if (Object.keys(hours).length) await setJSON('listening_hours', sumListeningHours(await loadListeningHours(), hours));
  });
  emitListeningChange();
}

// ---- The weekly listening goal: hours a week with its own stamp (0 = none). Synced. ----
export const loadListeningGoal = async (): Promise<ListeningGoal> => parseGoal(await getJSON<unknown>('listening_goal', null));
export async function saveListeningGoal(hours: number) {
  await serial(async () => {
    const value = goalHours(hours);
    if ((await loadListeningGoal()).value === value) return;
    await setJSON('listening_goal', { value, updated: Date.now() });
    emitLocalChange();
  });
  emitListeningChange();
}
/** Writes the goal that came from sync, unless this device changed it later. */
export async function applyRemoteListeningGoal(goal: ListeningGoal) {
  await serial(async () => { await setJSON('listening_goal', newerGoal(await loadListeningGoal(), goal)); });
}

/** Listening by local hour of the day, for the year in review. Synced and merged like the log. */
export const loadListeningHours = () => getJSON<ListeningHours>('listening_hours', {});
export async function applyRemoteListeningHours(hours: ListeningHours) {
  await serial(async () => { await setJSON('listening_hours', mergeListeningHours(await loadListeningHours(), hours)); });
}

/** Writes the merged log that came from sync, taking the larger leaf per device/day/book. */
export async function applyRemoteListening(log: ListeningLog) {
  await serial(async () => {
    const all = await loadListeningLog();
    await setJSON('listening_log', mergeListening(all, log));
  });
}

// ---- The one-time estimate of listening done before tracking (synced; frozen once created) ----
export const loadListeningEstimate = () => getJSON<ListeningEstimate | null>('listening_estimate', null);
/** Writes the snapshot the controller built. Only the controller writes it, and only once. */
export async function saveListeningEstimate(est: ListeningEstimate | null) {
  await serial(async () => { await setJSON('listening_estimate', est); });
}
/** Applies a snapshot from sync, keeping the earlier one so two devices converge on a single one. */
export async function applyRemoteListeningEstimate(est: ListeningEstimate | null) {
  await serial(async () => {
    const local = await loadListeningEstimate();
    await setJSON('listening_estimate', mergeListeningEstimates(local, est));
  });
}

// ---- The device id the listening log is keyed by. Random, generated once, device-local (never in
// backups: a restored id would merge this device's log into another one's). ----
const DEVICE_ID_KEY = 'listening_device_id';
function randomDeviceId(): string {
  const rand = () => Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}-${rand()}${rand()}`;
}
export async function loadDeviceId(): Promise<string> {
  return serial(async () => {
    const existing = await getJSON<string>(DEVICE_ID_KEY, '');
    if (existing) return existing;
    const id = randomDeviceId();
    await setJSON(DEVICE_ID_KEY, id);
    return id;
  });
}

// ---- Read-along build server (the URL is plain storage; the token is a secret) ----
const READALONG_SERVER_TOKEN = 'readalong_server_token';
const READALONG_SERVER_URL = 'readalong_server_url';
export const loadReadalongServerUrl = () => getJSON<string>(READALONG_SERVER_URL, '');
/** The token belongs to the server it was entered for: another address, also one out of a backup, never gets it. */
export async function saveReadalongServerUrl(url: string) {
  if (!sameServer(await loadReadalongServerUrl(), url)) await deleteSecret(READALONG_SERVER_TOKEN);
  await setJSON(READALONG_SERVER_URL, url.trim());
}
export const getReadalongServerToken = () => getSecret(READALONG_SERVER_TOKEN);
export const setReadalongServerToken = (token: string) => setSecret(READALONG_SERVER_TOKEN, token.trim());
export async function clearReadalongServer() {
  await AsyncStorage.removeItem(READALONG_SERVER_URL);
  await deleteSecret(READALONG_SERVER_TOKEN);
}

// ---- Narrators the user follows (device-local; deliberately absent from the sync document) ----
// Stored as typed, compared through src/narrators' normaliser. Included in a backup, never a setup file.
export const loadFavNarrators = () => getJSON<string[]>('fav_narrators', []);
export const saveFavNarrators = (list: string[]) => setJSON('fav_narrators', list);

/** The ebook picked for a quiz on a finished book, by `audio hash|quiz target`. Device-local. */
type QuizEbooks = Record<string, { hash: string; fileId: number }>;
export const loadQuizEbooks = () => getJSON<QuizEbooks>('quiz_ebooks', {});
export const saveQuizEbook = (key: string, ebook: QuizEbooks[string]) =>
  serial(async () => setJSON('quiz_ebooks', { ...(await loadQuizEbooks()), [key]: ebook }));

// ---- "The story so far", chapter by chapter, so a chapter is only ever written once. Device-local. ----
export const loadStories = () => getJSON<SavedStories>('stories', {});
export const saveChapterStory = (hash: string, text: string, key: string, story: ChapterStory) =>
  serial(async () => setJSON('stories', withChapter(await loadStories(), hash, text, key, story, Date.now())));

// ---- The AI card of the year in review, kept so reopening it costs nothing. Device-local. ----
type SavedInside = Record<string, { key: string; inside: Inside | null }>;
export const loadYearInside = () => getJSON<SavedInside>('year_inside', {});
export const saveYearInside = (year: number, entry: SavedInside[string]) =>
  serial(async () => setJSON('year_inside', { ...(await loadYearInside()), [year]: entry }));

// ---- Books finished elsewhere (imported from Hardcover/Goodreads, or marked read in Discover from
// Earmark). Synced by id; a full backup carries them and a setup file does not. `read_elsewhere_removed`
// remembers ids the user took off the shelf, so re-importing the same source does not bring them back.
export const loadReadElsewhere = () => getJSON<ReadElsewhere[]>('read_elsewhere', []);
export const loadRemovedReadElsewhere = () => getJSON<string[]>('read_elsewhere_removed', []);
export const saveRemovedReadElsewhere = (ids: string[]) => setJSON('read_elsewhere_removed', ids);

const sameReadEntry = (a: ReadElsewhere, b: ReadElsewhere) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Saves the whole list, stamping only entries added, edited or removed, and emitting a local change. What is left out
 * counts as removed on every device, so a caller holding an older copy passes a function of the list as it is now.
 */
export async function saveReadElsewhere(next: ReadElsewhere[] | ((now: ReadElsewhere[]) => ReadElsewhere[])): Promise<ReadElsewhere[]> {
  return serial(async () => {
    const [before, removed] = await Promise.all([loadReadElsewhere(), loadRemovedReadElsewhere()]);
    const list = typeof next === 'function' ? next(before) : next;
    const beforeById = new Map(before.map((e) => [e.id, e]));
    const afterIds = new Set(list.map((e) => e.id));
    const stamps = await loadStamps();
    const now = Date.now();
    let changed = false;
    for (const e of list) {
      const old = beforeById.get(e.id);
      if (!old || !sameReadEntry(old, e)) { stamps.readElsewhere[e.id] = now; changed = true; }
    }
    for (const id of beforeById.keys()) {
      if (!afterIds.has(id)) { stamps.readElsewhere[id] = now; changed = true; }
    }
    // Putting an entry back on the shelf cancels an earlier removal tombstone.
    const nextRemoved = removed.filter((id) => !afterIds.has(id));
    await setJSON('read_elsewhere', list);
    if (nextRemoved.length !== removed.length) await saveRemovedReadElsewhere(nextRemoved);
    if (changed) { await saveStamps(stamps); emitLocalChange(); }
    return list;
  });
}

/** Adds or replaces one entry, clears any removal tombstone for it and emits a local change. */
export async function addReadElsewhere(entry: ReadElsewhere): Promise<ReadElsewhere[]> {
  let next: ReadElsewhere[] = [];
  await serial(async () => {
    const [list, removed] = await Promise.all([loadReadElsewhere(), loadRemovedReadElsewhere()]);
    const i = list.findIndex((e) => e.id === entry.id);
    next = i >= 0 ? list.map((e) => (e.id === entry.id ? entry : e)) : [...list, entry];
    const nextRemoved = removed.filter((id) => id !== entry.id);
    if (nextRemoved.length !== removed.length) await saveRemovedReadElsewhere(nextRemoved);
    const stamps = await loadStamps();
    stamps.readElsewhere[entry.id] = Date.now();
    await setJSON('read_elsewhere', next);
    await saveStamps(stamps);
    emitLocalChange();
  });
  return next;
}

/**
 * Adds finished books of a series download by the rules of `addToShelf`; null when nothing changed.
 * Unless `live`, new entries get no stamp, so what another device knows about the same book (a date,
 * a rating, its removal) wins the next sync.
 */
export async function addSeriesEntries(entries: ReadElsewhere[], live: boolean): Promise<ReadElsewhere[] | null> {
  return serial(async () => {
    const [shelf, removed] = await Promise.all([loadReadElsewhere(), loadRemovedReadElsewhere()]);
    const { list, fresh, dated } = addToShelf(shelf, removed, entries);
    if (!list) return null;
    const stamps = await loadStamps();
    for (const id of live ? [...fresh, ...dated] : dated) stamps.readElsewhere[id] = Date.now();
    await setJSON('read_elsewhere', list);
    await saveStamps(stamps);
    emitLocalChange();
    return list;
  });
}

/** Sets a shelf entry's rating; null when it is not on the shelf (yet). */
export const rateReadElsewhere = (id: string, rating: number | undefined) => editReadElsewhere(id, { rating });
/** Changes some fields of a shelf entry; null when it is not on the shelf. */
export async function editReadElsewhere(id: string, patch: Partial<ReadElsewhere>): Promise<ReadElsewhere[] | null> {
  return serial(async () => {
    const list = await loadReadElsewhere();
    if (!list.some((e) => e.id === id)) return null;
    const next = list.map((e) => (e.id === id ? { ...e, ...patch } : e));
    const stamps = await loadStamps();
    stamps.readElsewhere[id] = Date.now();
    await setJSON('read_elsewhere', next);
    await saveStamps(stamps);
    emitLocalChange();
    return next;
  });
}

/** Takes one entry off the shelf and remembers its id, so a later import does not restore it. */
export async function removeReadElsewhere(id: string): Promise<ReadElsewhere[]> {
  return serial(async () => {
    const [list, removed] = await Promise.all([loadReadElsewhere(), loadRemovedReadElsewhere()]);
    const next = list.filter((e) => e.id !== id);
    const added = !removed.includes(id);
    const nextRemoved = added ? [...removed, id] : removed;
    const stamps = await loadStamps();
    stamps.readElsewhere[id] = Date.now();
    await setJSON('read_elsewhere', next);
    if (added) await saveRemovedReadElsewhere(nextRemoved);
    await saveStamps(stamps);
    emitLocalChange();
    return next;
  });
}

/** Applies synced read-elsewhere entries/tombstones, skipping entries with a newer local stamp. */
export async function applyRemoteReadElsewhere(entries: { id: string; value: ReadElsewhere | null; updated: number }[]) {
  if (!entries.length) return;
  await serial(async () => {
    const [list, removed] = await Promise.all([loadReadElsewhere(), loadRemovedReadElsewhere()]);
    const stamps = await loadStamps();
    let next = [...list];
    let nextRemoved = [...removed];
    let changed = false;
    let removedChanged = false;
    for (const e of entries) {
      if (!shouldApplyRemoteStamp(stamps.readElsewhere[e.id], e.updated)) continue;
      if (e.value === null) {
        next = next.filter((x) => x.id !== e.id);
        if (!nextRemoved.includes(e.id)) { nextRemoved.push(e.id); removedChanged = true; }
      } else {
        const i = next.findIndex((x) => x.id === e.id);
        next = i >= 0 ? next.map((x) => (x.id === e.id ? e.value! : x)) : [...next, e.value];
        const filtered = nextRemoved.filter((id) => id !== e.id);
        if (filtered.length !== nextRemoved.length) { nextRemoved = filtered; removedChanged = true; }
      }
      stamps.readElsewhere[e.id] = e.updated;
      changed = true;
    }
    if (changed) {
      await setJSON('read_elsewhere', next);
      if (removedChanged) await saveRemovedReadElsewhere(nextRemoved);
      await saveStamps(stamps);
    }
  });
}

// ---- Clips: saved moments with a note. Synced per clip; a stamp without a clip is its removal. ----
export const loadClips = () => getJSON<Clip[]>('clips', []);
const clipListeners = new Set<() => void>();
export const onClips = (l: () => void) => { clipListeners.add(l); return () => { clipListeners.delete(l); }; };

/** One queued change to the list; `change` returns null when there is nothing to do. */
async function changeClip(id: string, change: (list: Clip[]) => Clip[] | null) {
  await serial(async () => {
    const next = change(await loadClips());
    if (!next) return;
    const stamps = await loadStamps();
    stamps.clips[id] = Date.now();
    await setJSON('clips', next);
    await saveStamps(stamps);
    emitLocalChange();
  });
  clipListeners.forEach((l) => l());
}
export const addClip = (clip: Clip) => changeClip(clip.id, (list) => [...list, clip]);
export const removeClip = (id: string) => changeClip(id, (list) => (list.some((c) => c.id === id) ? list.filter((c) => c.id !== id) : null));
/** Changes the note or the quote; a clip removed in the meantime stays removed. */
export const updateClip = (id: string, patch: Pick<Clip, 'note'> | Pick<Clip, 'quote'>) =>
  changeClip(id, (list) => (list.some((c) => c.id === id) ? list.map((c) => (c.id === id ? { ...c, ...patch } : c)) : null));

/** The old clip that is back today, if any (rules in clip-memory.ts). Device-local, never synced. */
export async function todaysClip(playable: ReadonlySet<string>): Promise<Clip | null> {
  return serial(async () => {
    const before = parseClipMemory(await getJSON<unknown>('clip_memory', null));
    const { clip, state } = clipMemory(await loadClips(), before, playable, Date.now());
    if (state !== before) await setJSON('clip_memory', state);
    return clip;
  });
}
export async function dismissClipMemory(id: string) {
  await serial(async () => {
    const state = parseClipMemory(await getJSON<unknown>('clip_memory', null));
    if (state.id === id) await setJSON('clip_memory', { ...state, dismissed: true });
  });
}

/** Where the sleep timer last stopped a book, and the spots before it. This device only. */
/** A finished book whose page has not been closed yet. Device-local. */
export const loadEnding = async () => parseEnding(await getJSON<unknown>('ending', null), Date.now());
export async function saveEnding(e: Ending | null) {
  await serial(() => setJSON('ending', e));
}

export const loadBedtime = async () => parseBedtime(await getJSON<unknown>('bedtime', null));
export async function saveBedtime(b: Bedtime | null) {
  await serial(() => setJSON('bedtime', b));
}

/** Applies synced clips and removals, skipping any with a newer local stamp. */
export async function applyRemoteClips(entries: { id: string; value: Clip | null; updated: number }[]) {
  if (!entries.length) return;
  await serial(async () => {
    const [list, stamps] = await Promise.all([loadClips(), loadStamps()]);
    const byId = new Map(list.map((c) => [c.id, c]));
    for (const e of entries) {
      if (!shouldApplyRemoteStamp(stamps.clips[e.id], e.updated)) continue;
      if (e.value) byId.set(e.id, e.value); else byId.delete(e.id);
      stamps.clips[e.id] = e.updated;
    }
    await setJSON('clips', [...byId.values()]);
    await saveStamps(stamps);
  });
  clipListeners.forEach((l) => l());
}

// ---- EPUB search address for the read-along builder (synced like the playback settings) ----
const EBOOK_SEARCH_URL_KEY = 'ebook_search_url';
export const loadEbookSearchUrl = () => getJSON<string>(EBOOK_SEARCH_URL_KEY, '');
/**
 * Saves the address. A real change (typing one, or clearing a set one by hand) is stamped now and
 * tells sync there is a local edit; saving the same value again is not a change and is not stamped,
 * so a device that has never set the address keeps stamp 0 and loses to anything synced.
 */
export async function saveEbookSearchUrl(url: string) {
  await serial(async () => {
    const trimmed = url.trim();
    const before = await loadEbookSearchUrl();
    await setJSON(EBOOK_SEARCH_URL_KEY, trimmed);
    if (before !== trimmed) {
      const stamps = await loadStamps();
      stamps.ebookSearch = Date.now();
      await saveStamps(stamps);
      emitLocalChange();
    }
  });
}
/** Writes an address that came from sync, stamped with the remote time and never re-stamped locally. */
export async function applyRemoteEbookSearch(value: string, updated: number) {
  await serial(async () => {
    const stamps = await loadStamps();
    if (!shouldApplyRemoteStamp(stamps.ebookSearch, updated)) return;
    await setJSON(EBOOK_SEARCH_URL_KEY, value);
    stamps.ebookSearch = updated;
    await saveStamps(stamps);
  });
}

// ---- All EPUB servers, of which the address above is the first (src/readalong/ebook-servers.ts) ----
export const loadEbookServerMap = async () => parseEbookServers(await getJSON<unknown>('ebook_servers', {}));
export async function loadEbookServers(): Promise<EbookServer[]> {
  const [first, saved] = await Promise.all([loadEbookSearchUrl(), loadEbookServerMap()]);
  return listServers({ first, saved });
}
/** The servers a search asks: the ones switched on here. */
export async function loadActiveEbookServers(): Promise<EbookServer[]> {
  const [all, off] = await Promise.all([loadEbookServers(), loadDisabled()]);
  return all.filter((s) => !off.includes(serverId(s.url)));
}
async function changeEbookServers(change: (s: EbookServerState) => EbookServerState): Promise<EbookServer[]> {
  return serial(async () => {
    const was = { first: await loadEbookSearchUrl(), saved: await loadEbookServerMap() };
    const next = change(was);
    await setJSON('ebook_servers', next.saved);
    if (next.first !== was.first) {
      await setJSON(EBOOK_SEARCH_URL_KEY, next.first);
      const stamps = await loadStamps();
      stamps.ebookSearch = Date.now();
      await saveStamps(stamps);
    }
    emitLocalChange();
    return listServers(next);
  });
}
/** Adds a server, or changes the one at `was`. Both return the list as it is now. */
export const putEbookServer = (server: EbookServer, was: string | null = null) => changeEbookServers((s) => putServer(s, server, was, Date.now()));
export const removeEbookServer = (url: string) => changeEbookServers((s) => dropServer(s, url, Date.now()));
export async function applyRemoteEbookServers(remote: EbookServerMap) {
  await serial(async () => { await setJSON('ebook_servers', mergeStamped(await loadEbookServerMap(), remote)); });
}

// ---- Pending server builds, keyed by audiobook hash (device-local, not synced) ----
export const loadPendingJobs = () => getJSON<PendingJobs>('readalong_pending', {});
/** Changes the remembered jobs as they are now: a check of an older copy, seconds in the asking, must not undo a new one. */
export const changePendingJobs = (change: (all: PendingJobs) => PendingJobs) => serial(async () => {
  const all = await loadPendingJobs();
  const next = change(all);
  if (next !== all) await setJSON('readalong_pending', next);
});

// ---- Update check (device-local; deliberately absent from the sync document) ----
export const loadUpdateCheckedAt = () => getJSON<number>('update_checked_at', 0);
export const saveUpdateCheckedAt = (t: number) => setJSON('update_checked_at', t);
export const loadDismissedUpdate = () => getJSON<string>('update_dismissed', '');
export const saveDismissedUpdate = (version: string) => setJSON('update_dismissed', version);

// ---- The version the app last ran (device-local; drives the one-time "what's new" sheet) ----
export const loadLastVersion = () => getJSON<string>('last_version', '');
export const saveLastVersion = (version: string) => setJSON('last_version', version);

// ---- Scrapers ----
export const loadUserScrapers = () => getJSON<ScraperDef[]>('scrapers', []);
export const saveUserScrapers = (s: ScraperDef[]) => setJSON('scrapers', s);
/** Sources allowed to use their own server at home (`homePermit`). Device-local: never synced, shared or backed up. */
export const loadHomePermits = () => getJSON<Record<string, string>>('sources_home', {});
export const saveHomePermit = (id: string, permit: string | null) => serial(async () => {
  const all = { ...await loadHomePermits() };
  if (permit) all[id] = permit; else delete all[id];
  await setJSON('sources_home', all);
  return all;
});
export const loadDisabled = () => getJSON<string[]>('scrapers_disabled', []);
export const saveDisabled = (ids: string[]) => setJSON('scrapers_disabled', ids);

/**
 * One-time migration from the old hosted-manifest built-ins: fold any definitions saved under
 * `scrapers_remote_builtin` into the user's own sources, then drop that key. Returns the user's
 * sources after the merge. After this they are ordinary sources that can be disabled or deleted.
 */
export async function migrateRemoteBuiltins(): Promise<ScraperDef[]> {
  return serial(async () => {
    const saved = await getJSON<ScraperDef[]>('scrapers_remote_builtin', []);
    const user = await loadUserScrapers();
    if (!saved.length) return user;
    const merged = mergeRemoteBuiltins(saved, user);
    await saveUserScrapers(merged);
    await AsyncStorage.removeItem('scrapers_remote_builtin');
    return merged;
  });
}

/** What a personal build brings along becomes the user's own, once: switching it off or deleting it later stays so. */
export const takePersonalSources = (): Promise<void> => serial(async () => {
  if (!PERSONAL_SOURCES.length) return;
  const given = await getJSON<string[]>('personal_given', []), user = await loadUserScrapers();
  const next = withPersonal(user, given);
  if (next === user) return;
  await saveUserScrapers(next);
  await setJSON('personal_given', [...new Set([...given, ...PERSONAL_SOURCES.map((s) => s.id)])]);
});

// ---- The look (device-local: a phone and a TV in different rooms may want different ones) ----
export const loadThemeName = async (): Promise<ThemeName> => storedTheme(await getJSON<unknown>('theme', 'ember'));
export const saveThemeName = (name: ThemeName) => setJSON('theme', name);
/** "Match the phone's dark mode", off unless turned on. */
export const loadThemeFollow = async () => (await getJSON<unknown>('theme_follow', false)) === true;
export const saveThemeFollow = (on: boolean) => setJSON('theme_follow', on);
/** How the read-along shows the text: device-local too. */
export const loadReadStyle = async (): Promise<ReadStyle> => storedReadStyle(await getJSON<unknown>('read_style', 'scroll'));
export const saveReadStyle = (style: ReadStyle) => setJSON('read_style', style);
export const loadReadSize = async (): Promise<number> => readSize(await getJSON<unknown>('read_size', 1));
export const saveReadSize = (size: number) => setJSON('read_size', size);

// ---- Misc settings ----
// seekStep: seconds the seek bar moves per Left/Right press of a TV remote. Device-local, like
// lastBookId, surround and rewindAfterPause, so only the synced playback fields count as a real change.
export type { Settings } from './settings';
export const loadSettings = async () => mergeSettings(await getJSON<Partial<Settings>>('settings', {}));
export async function saveSettings(patch: Partial<Settings>) {
  await serial(async () => {
    const before = await loadSettings();
    const after = { ...before, ...patch };
    await setJSON('settings', after);
    if (syncedSettingsChanged(before, after)) {
      const stamps = await loadStamps();
      stamps.settings = Date.now();
      await saveStamps(stamps);
      emitLocalChange();
    }
  });
}
export async function applyRemoteSettings(value: Pick<Settings, 'rate' | 'skipBack' | 'skipForward'> | null, updated: number) {
  await serial(async () => {
    const stamps = await loadStamps();
    if (!shouldApplyRemoteStamp(stamps.settings, updated)) return;
    if (value) {
      const current = await loadSettings();
      await setJSON('settings', { ...current, rate: value.rate, skipBack: value.skipBack, skipForward: value.skipForward });
    }
    stamps.settings = updated;
    await saveStamps(stamps);
  });
}
