// Cross-device sync through one private GitHub gist. This module is the coordinator: it translates
// between the local storage shape and the sync document, runs merge cycles one at a time, and owns
// the debounce/coalescing. Network trouble is swallowed (the last error is surfaced in Settings) so
// it can never interrupt playback.
import {
  emptyDoc, parseDoc, mergeDocs, docEquals, isTooNew, stableStringify,
  type SyncDoc, type ProgressRecord, type CatalogBook,
} from './merge';
import { findGist, createGist, readGist, writeGist, verifyToken, GistMissing, createFiles, readFiles, writeFile } from './github';
import { PLACES_FILE, lightEnough, mergePlaces, newerGist, parsePlaces, placesGist, placesText, samePlaces, type Places, type PlacesGist } from './places';
import { emitSyncApplied, onLocalChange, onSyncApplied } from './events';
import { replaceDoc } from '../backup';
import type { TBTorrent } from '../torbox';
import {
  loadProgress, applyRemoteProgress, removeProgress, loadMeta, applyRemoteMeta,
  loadHiddenBooks, applyRemoteHidden, loadWishlist, applyRemoteWishlist,
  loadSettings, applyRemoteSettings, loadEbookSearchUrl, applyRemoteEbookSearch, loadEbookServerMap, applyRemoteEbookServers,
  loadStamps, readFailures, loadAllReadalong, applyRemoteReadalong,
  loadReadElsewhere, applyRemoteReadElsewhere, loadClips, applyRemoteClips,
  loadListeningLog, applyRemoteListening, loadListeningHours, applyRemoteListeningHours, loadListeningGoal, applyRemoteListeningGoal, loadSetAside, applyRemoteSetAside, loadPurchased, applyRemotePurchased, loadListeningEstimate, applyRemoteListeningEstimate,
  loadGistId, saveGistId, clearGistId, loadPlacesGist, savePlacesGist, getGithubToken, setGithubToken, clearGithubToken,
} from '../storage';
import { loadHcLinks, applyRemoteHcLinks, type HcLink } from '../hardcover';
import { withRetries } from '../retry';
import { readReader, applyReader, writeReader, type ReaderFiles } from '../kindle';
import { stripPartial } from '../readalong/anchors';
import type { ReadElsewhere } from '../reading-history';
import type { Clip } from '../clips';

export { onSyncApplied };

export type SyncStatus = {
  connected: boolean;
  busy: boolean;
  lastSyncAt: number;
  error: string;
  versionTooNew: boolean;
};

let status: SyncStatus = { connected: false, busy: false, lastSyncAt: 0, error: '', versionTooNew: false };
const statusListeners = new Set<(s: SyncStatus) => void>();
const notifyStatus = () => { for (const l of statusListeners) l(status); };
const setStatus = (patch: Partial<SyncStatus>) => { status = { ...status, ...patch }; notifyStatus(); };

export const getSyncStatus = (): SyncStatus => status;
/**
 * The GitHub token sync is using, or null. Callers must send it as a header and never log it or put
 * it in a URL. Used by the one-time estimate, which reads the gist's revision history.
 */
export const getSyncToken = (): string | null => token;
export function subscribeSyncStatus(fn: (s: SyncStatus) => void): () => void {
  statusListeners.add(fn);
  fn(status);
  return () => { statusListeners.delete(fn); };
}

// ---- Module state ----
let token: string | null = null;
let idToHash = new Map<number, string>();
let hashToId = new Map<string, number>();
let hashToBook = new Map<string, TBTorrent>();
let libraryKnown = false;
let running = false;
let queued = false;
let queuedWhole = false; // someone waiting for the next run needs all of it
// The run queued behind the current cycle, shared by every caller that asked meanwhile.
let nextCycle: Promise<boolean> | null = null;
let resolveNext: ((answered: boolean) => void) | null = null;
let lastAttempt = 0;
let wholeAt = 0; // when the whole document was last asked for
let wholeFailed = false;
// The whole document as it was last seen or written, so that an unchanged one is not sent again. In memory only.
let seen: { token: string; id: string; etag: string; doc: SyncDoc } | null = null;
let debounce: ReturnType<typeof setTimeout> | null = null;
let initPromise: Promise<void> | null = null;
let listening = false;
// The last save was a pause or the like: an e-reader may be opened next, so it is told the place at once.
let paused = false;

/** Reads the stored token and starts listening for local edits. Safe to call repeatedly. Rejects when it can't be read. */
export function initSync(): Promise<void> {
  return (initPromise ??= (async () => {
    if (!listening) { listening = true; onLocalChange(() => scheduleSync()); }
    try { token = await withRetries(getGithubToken); } catch (e) {
      // Not the same as sync being off: nothing is known, and the next call tries again.
      initPromise = null;
      setStatus({ error: 'Sync is paused: its saved token couldn’t be read. Earmark will try again.' });
      throw e;
    }
    setStatus({ connected: !!token, error: '' });
  })());
}

/** The library (torrent id <-> info-hash) is how local progress is translated to the gist. */
export function setSyncLibrary(books: TBTorrent[], known = true): void {
  if (!known && libraryKnown) return; // the list kept from last time never replaces the real one
  const idTo = new Map<number, string>();
  const hashTo = new Map<string, number>();
  for (const b of books) {
    if (!b.hash) continue;
    const h = b.hash.toLowerCase();
    idTo.set(b.id, h);
    hashTo.set(h, b.id);
  }
  idToHash = idTo;
  hashToId = hashTo;
  hashToBook = new Map(books.filter((b) => b.hash).map((b) => [b.hash.toLowerCase(), b]));
  libraryKnown ||= known;
}

/**
 * Whether TorBox's list has arrived since the app started. Progress and Hardcover links are kept by torrent id, so
 * until then a backup would be made without them, or restored without them.
 */
export const isLibraryKnown = (): boolean => libraryKnown;

/** Debounced sync after the user edits meta / hidden / wishlist / settings (~5s). */
export function scheduleSync(): void {
  if (!token) return;
  if (debounce) clearTimeout(debounce);
  debounce = setTimeout(() => { debounce = null; void syncNow(); }, 5000);
}

/**
 * Progress save trigger: immediate on pause/stop/chapter/finish, otherwise at most every 60s. While the book goes on
 * playing (not `atRest`) only the places are sent.
 */
export function syncAfterProgress(force: boolean, atRest = true): void {
  if (!token) return;
  if (force) paused = true;
  if (force || Date.now() - lastAttempt > 60_000) void syncNow({ light: lightEnough(atRest, wholeAt, Date.now()) });
}

/**
 * Runs one full cycle. Serialised: a request arriving mid-cycle is coalesced into one more run, and
 * the returned promise settles only after a cycle that started after the request (so a caller that
 * awaits it sees remote data, not a cycle that read the gist before it asked). With `timeoutMs`, a
 * caller that has to wait for the running cycle stops waiting after that long overall.
 *
 * `light` is for a save during playback: only the places, unless they have no file of their own yet.
 *
 * True when the other devices' data was read (or there is none to read: sync is off, or written by a newer version);
 * false when it is still unknown.
 */
export async function syncNow(opts: { timeoutMs?: number; onRead?: () => void; light?: boolean } = {}): Promise<boolean> {
  try { await initSync(); } catch { if (!token) return false; }
  if (!token) return true;
  let answered = false;
  if (running) {
    queued = true;
    if (!opts.light) queuedWhole = true;
    const next = (nextCycle ??= new Promise<boolean>((resolve) => { resolveNext = resolve; }));
    if (!opts.timeoutMs) return next;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const gaveUp = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), opts.timeoutMs); });
    return Promise.race([next, gaveUp]).finally(() => clearTimeout(timer));
  }
  running = true;
  const mine = token;
  lastAttempt = Date.now();
  setStatus({ busy: true });
  let light = false;
  try {
    const small = opts.light && seen?.token === mine ? await loadPlacesGist() : null;
    light = !!small;
    if (!light) wholeAt = Date.now();
    const onRead = () => { answered = true; opts.onRead?.(); };
    const result = await (small ? runLight(mine, small, onRead) : runCycle(opts.timeoutMs, onRead));
    answered = true;
    if (!light) wholeFailed = false;
    if (token !== mine) { if (result.changed) emitSyncApplied(); } // disconnected meanwhile
    else if (result.tooNew) setStatus({ error: 'This sync was written by a newer version of Earmark. Update the app.', versionTooNew: true });
    else {
      // The places getting through says nothing about what failed with the whole document.
      setStatus({ ...(light && wholeFailed ? {} : { error: '', versionTooNew: false }), lastSyncAt: Date.now() });
      if (result.changed) emitSyncApplied();
    }
  } catch (e: any) {
    if (!light) wholeFailed = true;
    if (light && e instanceof GistMissing) seen = null; // the next sync is a whole one, which makes the small file again
    if (token === mine) setStatus({ error: e?.name === 'AbortError' || e?.name === 'TimeoutError' ? 'Sync timed out' : (e?.message ?? 'Sync failed') });
  } finally {
    running = false;
    setStatus({ busy: false });
    if (queued) {
      // The coalesced run: everyone who asked during this cycle waits on it.
      const resolve = resolveNext;
      const whole = queuedWhole;
      queued = false; queuedWhole = false; nextCycle = null; resolveNext = null;
      // Told as soon as the others' data is in: on a slow line sending this device's own can take as long again.
      void syncNow({ light: !whole, onRead: () => resolve?.(true) }).then((ok) => resolve?.(ok), () => resolve?.(false)); // a waiter's own timeout only bounds its wait, not this run
    }
  }
  return answered;
}

export async function connectSync(raw: string): Promise<void> {
  const t = raw.trim();
  if (!t) throw new Error('Enter a GitHub token');
  await verifyToken(t);
  const local = await buildLocalDoc();
  const id = (await findGist(t)) ?? (await createGist(t, JSON.stringify(local)));
  await setGithubToken(t);
  await saveGistId(id);
  await savePlacesGist(null); // the document says which it is
  seen = null;
  token = t;
  setStatus({ connected: true, error: '', versionTooNew: false });
  await syncNow();
}

export async function disconnectSync(): Promise<void> {
  token = null;
  await clearGithubToken();
  await clearGistId();
  await savePlacesGist(null);
  seen = null;
  setStatus({ connected: false, error: '', versionTooNew: false, lastSyncAt: 0 });
}

// ---- The places only ----
type Read = { gist: PlacesGist; places: Places | null };
const readPlaces = async (t: string, gist: PlacesGist, signal?: AbortSignal): Promise<Read> =>
  ({ gist, places: parsePlaces((await readFiles(t, gist.value, signal))[PLACES_FILE]) });

/** Reads, merges and writes the small file. Everything in it reaches the whole document with a later sync. */
async function runLight(t: string, gist: PlacesGist, onRead: () => void): Promise<{ tooNew: boolean; changed: boolean }> {
  const failed = readFailures();
  const stored = await loadProgress();
  if (readFailures() !== failed) throw new Error('Some saved data couldn’t be read');
  const { places } = await readPlaces(t, gist);
  if (token !== t) return { tooNew: false, changed: false };
  if (!places) return { tooNew: true, changed: false };
  const local: Places = {};
  for (const [id, p] of Object.entries(stored)) {
    const hash = idToHash.get(Number(id));
    if (hash) local[hash] = p;
  }
  const merged = mergePlaces(local, places);
  const changed = await applyPlaces(merged, local);
  onRead();
  if (token === t && !samePlaces(merged, places)) await writeFile(t, gist.value, PLACES_FILE, placesText(merged));
  return { tooNew: false, changed };
}

/** Stores the places that are not this device's own. */
async function applyPlaces(merged: Places, local: Places): Promise<boolean> {
  const entries: { id: number; p: ProgressRecord }[] = [];
  for (const [hash, p] of Object.entries(merged)) {
    const id = hashToId.get(hash);
    if (id === undefined) continue; // remote-only record: keep it in the gist, not on this device
    if (!same(local[hash], p)) entries.push({ id, p });
  }
  if (entries.length) await applyRemoteProgress(entries);
  return entries.length > 0;
}

// ---- One cycle: read, merge, apply, write only if the merged doc differs from remote ----
/** `onRead` runs once the other devices' data is stored here, before this device's own is sent. */
async function runCycle(timeoutMs?: number, onRead?: () => void): Promise<{ tooNew: boolean; changed: boolean }> {
  const t = token;
  if (!t) return { tooNew: false, changed: false };
  const controller = new AbortController();
  const timer = timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const signal = controller.signal;
  // Disconnected, or connected to another account, while this cycle was waiting: it must not go on for the old one.
  const over = () => token !== t;
  const nothing = { tooNew: false, changed: false };
  try {
    const local = await buildLocalDoc();
    let id = await loadGistId();
    if (over()) return nothing;
    if (!id) {
      id = await findGist(t, signal);
      if (over()) return nothing;
      id ??= await createGist(t, JSON.stringify(local), signal);
      if (over()) return nothing;
      await saveGistId(id);
    }

    const reader: Promise<ReaderFiles | null> = readReader(t); // never fails: without an answer the cycle goes on as if there were none
    // Both at once. A failure of the small file is looked at once the document has been dealt with.
    const known = await loadPlacesGist();
    const ask = (g: PlacesGist) => readPlaces(t, g, signal).then((read) => ({ read, error: null }), (error: unknown) => ({ read: null, error }));
    const early = known && ask(known);

    let remote: SyncDoc;
    try {
      remote = await readDoc(t, id, signal);
    } catch (e) {
      if (!(e instanceof GistMissing)) throw e;
      id = await findGist(t, signal); // cached id went stale
      if (over()) return nothing;
      id ??= await createGist(t, JSON.stringify(local), signal);
      if (over()) return nothing;
      await saveGistId(id);
      remote = await readDoc(t, id, signal);
    }

    if (isTooNew(remote)) return { tooNew: true, changed: false }; // never write over a document from a newer app version

    const agreed = newerGist(known, placesGist(remote));
    let small = agreed && (agreed.value === known?.value ? await early : await ask(agreed));
    // Deleted, or not made yet. Without one, syncing goes on as before there was one.
    if (!small || small.error instanceof GistMissing) small = null;
    if (over()) return nothing;

    let merged = mergeDocs(local, remote);
    if (small?.read?.places) merged = { ...merged, progress: mergePlaces(merged.progress, small.read.places) };
    // A page turned on an e-reader later than the last listening counts as one more device's place.
    const answer = await reader;
    merged = await applyReader(merged, answer, hashToBook);
    if (over()) return nothing;
    let gist = small ? agreed : null;
    if (!gist) {
      const value = await createFiles(t, 'Earmark places', { [PLACES_FILE]: placesText(merged.progress) }, signal).catch(() => null);
      if (value) gist = { updated: Math.max(Date.now(), (agreed?.updated ?? 0) + 1), value };
      if (over()) return nothing;
    }
    if (gist) merged.placesGist = gist;
    const changed = await applyMerged(merged, local);
    // Without the small file's answer a newer place may be in it: whoever waits for the others' data must not go on yet.
    if (!small?.error) onRead?.();
    if (over()) return { tooNew: false, changed };
    if (gist && gist.value !== known?.value) await savePlacesGist(gist);
    if (small?.read?.places && !samePlaces(merged.progress, small.read.places)) await writeFile(t, small.read.gist.value, PLACES_FILE, placesText(merged.progress), signal);
    // Places that came with the small file alone are no reason to send all of this: the next change takes them along.
    if (!docEquals({ ...merged, progress: mergePlaces(local.progress, remote.progress) }, remote)) {
      seen = null;
      const etag = await writeGist(t, id, JSON.stringify(merged), signal);
      if (!over()) seen = { token: t, id, etag, doc: merged };
    }
    if (!over() && answer) { void writeReader(t, merged, answer, hashToBook, paused); paused = false; }
    if (small?.error) { if (changed) emitSyncApplied(); throw small.error; }
    return { tooNew: false, changed };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function readDoc(t: string, id: string, signal: AbortSignal): Promise<SyncDoc> {
  const last = seen?.token === t && seen.id === id ? seen : null;
  const read = await readGist(t, id, signal, last?.etag);
  if (read === 'unchanged') return last!.doc;
  let doc = emptyDoc();
  if (read.content) {
    try { doc = parseDoc(JSON.parse(read.content)); }
    catch { throw new Error('The sync gist is not valid JSON'); }
  }
  if (token === t) seen = { token: t, id, etag: read.etag, doc };
  return doc;
}

const stampAt = (s: number | undefined) => Math.max(s ?? 0, 1); // pre-existing data: any real edit beats it

/** Local storage -> sync document. Progress is keyed by info-hash via the library list. */
export async function buildLocalDoc(): Promise<SyncDoc> {
  const failed = readFailures();
  const [progress, meta, hidden, wishlist, settings, ebookUrl, stamps, readalong, hcLinks, readElsewhere, listening, estimate, listeningHours, clips, goal, setAside, purchased, ebookServers] = await Promise.all([
    loadProgress(), loadMeta(), loadHiddenBooks(), loadWishlist(), loadSettings(), loadEbookSearchUrl(), loadStamps(), loadAllReadalong(), loadHcLinks(), loadReadElsewhere(), loadListeningLog(), loadListeningEstimate(), loadListeningHours(), loadClips(), loadListeningGoal(), loadSetAside(), loadPurchased(), loadEbookServerMap(),
  ]);
  // A stamp without its record means "removed": what could not be read must not be sent as that.
  if (readFailures() !== failed) throw new Error('Some saved data couldn’t be read');
  const doc = emptyDoc();

  // Skip progress for torrents not in the library; those never leave the gist from this device.
  for (const [id, p] of Object.entries(progress)) {
    const hash = idToHash.get(Number(id));
    if (hash) doc.progress[hash] = p;
  }
  for (const [hash, m] of Object.entries(meta)) {
    const key = hash.toLowerCase();
    const { coverChecked, detailsChecked, ...fields } = m;
    if (!Object.keys(fields).length) continue; // these two alone are device-local bookkeeping, not synced
    doc.meta[key] = { value: fields, updated: stampAt(stamps.meta[key]) };
  }
  for (const [hash, updated] of Object.entries(stamps.meta)) if (!(hash in doc.meta)) doc.meta[hash] = { value: null, updated: stampAt(updated) };

  const hiddenSet = new Set(hidden.map((h) => h.toLowerCase()));
  for (const hash of hiddenSet) doc.hidden[hash] = { value: true, updated: stampAt(stamps.hidden[hash]) };
  for (const [hash, updated] of Object.entries(stamps.hidden)) if (!hiddenSet.has(hash)) doc.hidden[hash] = { value: false, updated: stampAt(updated) };

  const wishIds = new Set(wishlist.map((b) => String(b.id)));
  for (const b of wishlist) doc.wishlist[String(b.id)] = { value: b as unknown as CatalogBook, updated: stampAt(stamps.wishlist[String(b.id)]) };
  for (const id of Object.keys(stamps.wishlist)) if (!wishIds.has(id)) doc.wishlist[id] = { value: null, updated: stampAt(stamps.wishlist[id]) };

  doc.settings = { value: { rate: settings.rate, skipBack: settings.skipBack, skipForward: settings.skipForward }, updated: stampAt(stamps.settings) };

  // A device that never set the address carries stamp 0, so any synced value (which is stamped when
  // it changes) wins the merge. A deliberate clear is `''` with a fresh stamp and wins in turn.
  // An address typed in before this was synced has no stamp: it counts as an edit (1) so it reaches a
  // device that never had one (0), while any stamped change still beats it.
  doc.ebookSearch = { value: ebookUrl, updated: stamps.ebookSearch || (ebookUrl ? 1 : 0) };
  doc.ebookServers = ebookServers;

  for (const [hash, rec] of Object.entries(readalong)) doc.readalong[hash.toLowerCase()] = { value: stripPartial(rec), updated: stampAt(stamps.readalong[hash.toLowerCase()]) };
  for (const [hash, updated] of Object.entries(stamps.readalong)) if (!(hash in doc.readalong)) doc.readalong[hash] = { value: null, updated: stampAt(updated) };

  // Links are stored by torrent id; translate to info-hash through the library like progress.
  const localLinkHashes = new Set<string>();
  for (const [id, link] of Object.entries(hcLinks)) {
    const hash = idToHash.get(Number(id));
    if (hash) {
      localLinkHashes.add(hash);
      doc.hcLinks[hash] = { value: { ...link, hash }, updated: stampAt(stamps.hcLinks[hash]) };
    } else if (link.hash) {
      localLinkHashes.add(link.hash.toLowerCase());
    }
  }
  for (const [hash, updated] of Object.entries(stamps.hcLinks)) {
    const key = hash.toLowerCase();
    if (!(key in doc.hcLinks) && !localLinkHashes.has(key)) doc.hcLinks[key] = { value: null, updated: stampAt(updated) };
  }

  const readElsewhereIds = new Set(readElsewhere.map((e) => e.id));
  for (const entry of readElsewhere) {
    doc.readElsewhere[entry.id] = { value: entry, updated: stampAt(stamps.readElsewhere[entry.id]) };
  }
  for (const [id, updated] of Object.entries(stamps.readElsewhere)) {
    if (!readElsewhereIds.has(id)) doc.readElsewhere[id] = { value: null, updated: stampAt(updated) };
  }

  for (const c of clips) doc.clips[c.id] = { value: c, updated: stampAt(stamps.clips[c.id]) };
  for (const [id, updated] of Object.entries(stamps.clips)) if (!(id in doc.clips)) doc.clips[id] = { value: null, updated: stampAt(updated) };

  doc.listening = listening;
  doc.listeningEstimate = estimate;
  doc.listeningHours = listeningHours;
  doc.listeningGoal = goal;
  doc.setAside = setAside;
  doc.purchased = purchased;

  return doc;
}

/** Writes the parts of the merged document that the remote side won. Returns true if anything changed. */
async function applyMerged(merged: SyncDoc, local: SyncDoc): Promise<boolean> {
  let changed = await applyPlaces(merged.progress, local.progress);

  const meta = diffMap(merged.meta, local.meta, (hash, e) => ({ hash, value: e.value, updated: e.updated }));
  if (meta.length) { await applyRemoteMeta(meta); changed = true; }

  const hidden = diffMap(merged.hidden, local.hidden, (hash, e) => ({ hash, value: e.value === true, updated: e.updated }));
  if (hidden.length) { await applyRemoteHidden(hidden); changed = true; }

  const wishlist = diffMap(merged.wishlist, local.wishlist, (id, e) => ({ id, value: e.value, updated: e.updated }));
  if (wishlist.length) { await applyRemoteWishlist(wishlist); changed = true; }

  const readalong = diffMap(merged.readalong, local.readalong, (hash, e) => ({ hash, value: e.value, updated: e.updated }));
  if (readalong.length) { await applyRemoteReadalong(readalong); changed = true; }

  const hcEntries: { id: number; hash: string; value: HcLink | null; updated: number }[] = [];
  for (const [hash, e] of Object.entries(merged.hcLinks)) {
    if (hash in local.hcLinks && same(local.hcLinks[hash], e)) continue;
    const id = hashToId.get(hash);
    if (id === undefined) continue; // remote-only link: keep it in the gist, not on this device
    hcEntries.push({ id, hash, value: e.value, updated: e.updated });
  }
  if (hcEntries.length) { await applyRemoteHcLinks(hcEntries); changed = true; }

  const readElsewhereEntries: { id: string; value: ReadElsewhere | null; updated: number }[] = [];
  for (const [id, e] of Object.entries(merged.readElsewhere)) {
    if (id in local.readElsewhere && same(local.readElsewhere[id], e)) continue;
    readElsewhereEntries.push({ id, value: e.value, updated: e.updated });
  }
  if (readElsewhereEntries.length) { await applyRemoteReadElsewhere(readElsewhereEntries); changed = true; }

  const clipEntries: { id: string; value: Clip | null; updated: number }[] = [];
  for (const [id, e] of Object.entries(merged.clips)) {
    if (!(id in local.clips && same(local.clips[id], e))) clipEntries.push({ id, value: e.value, updated: e.updated });
  }
  if (clipEntries.length) { await applyRemoteClips(clipEntries); changed = true; }

  if (!same(local.settings, merged.settings)) { await applyRemoteSettings(merged.settings.value, merged.settings.updated); changed = true; }
  if (!same(local.ebookSearch, merged.ebookSearch)) { await applyRemoteEbookSearch(merged.ebookSearch.value, merged.ebookSearch.updated); changed = true; }
  if (!same(local.ebookServers, merged.ebookServers)) { await applyRemoteEbookServers(merged.ebookServers); changed = true; }
  if (!same(local.listening, merged.listening)) { await applyRemoteListening(merged.listening); changed = true; }
  if (!same(local.listeningHours, merged.listeningHours)) { await applyRemoteListeningHours(merged.listeningHours); changed = true; }
  if (!same(local.listeningGoal, merged.listeningGoal)) { await applyRemoteListeningGoal(merged.listeningGoal); changed = true; }
  if (!same(local.purchased, merged.purchased)) { await applyRemotePurchased(merged.purchased); changed = true; }
  if (!same(local.setAside, merged.setAside)) { await applyRemoteSetAside(merged.setAside); changed = true; }
  if (!same(local.listeningEstimate, merged.listeningEstimate)) { await applyRemoteListeningEstimate(merged.listeningEstimate); changed = true; }
  return changed;
}

function same(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

function diffMap<T, U>(merged: Record<string, T>, local: Record<string, T>, toEntry: (key: string, entry: T) => U): U[] {
  const out: U[] = [];
  for (const key of Object.keys(merged)) {
    if (key in local && same(local[key], merged[key])) continue;
    out.push(toEntry(key, merged[key]));
  }
  return out;
}

/**
 * Writes a backup's sync document into local storage. Merge loses to newer local records; Replace
 * re-stamps every restored record and tombstones every device record the file lacked, so the next
 * sync pushes the restored state instead of the gist overwriting it.
 */
export async function applyBackupSync(doc: SyncDoc, mode: 'merge' | 'replace'): Promise<void> {
  const local = await buildLocalDoc();
  const next = mode === 'replace' ? replaceDoc(local, doc, Date.now()) : mergeDocs(local, doc);
  const changed = await applyMerged(next, local);
  if (mode === 'replace') {
    // Progress carries no tombstone in the sync format, so device-only progress is deleted here.
    const gone = Object.keys(local.progress)
      .filter((hash) => !(hash in doc.progress))
      .map((hash) => hashToId.get(hash))
      .filter((id): id is number => id !== undefined);
    if (gone.length) { await removeProgress(gone); }
  }
  if (changed || mode === 'replace') emitSyncApplied();
}
