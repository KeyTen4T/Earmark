// Hardcover (hardcover.app) reading tracker, via its GraphQL API.
// Docs: https://docs.hardcover.app/api/getting-started/
import { getSecret, setSecret, deleteSecret } from './secure';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { mapHardcoverHistory, type ReadElsewhere } from './reading-history';
import { serial } from './write-queue';
import { fetchWithTimeout } from './fetch-timeout';
import { makeTurns } from './turns';
import { hardcoverErrorMessage, hcLinksToSave, linksNeedingCatchUp, pickMatchingEdition } from './hardcover-api';
import { hasRange, nextRange, listenedSeconds, rangeProgress, reachedRangeEnd, type HcRange, undatedReads, readToDate } from './hardcover-math';
import { emitLocalChange } from './sync/events';
import { loadStamps, saveStamps } from './storage';
import { shouldApplyRemoteStamp } from './remote-progress';

const URL = 'https://api.hardcover.app/v1/graphql';
const KEY = 'hardcover_token';
export const STATUS = { WANT: 1, READING: 2, READ: 3, DNF: 5 } as const;
const AUDIOBOOK_FORMAT = 2;

let cachedToken: string | null | undefined;
export async function getHcToken() {
  if (cachedToken === undefined) cachedToken = await getSecret(KEY);
  return cachedToken;
}
export async function setHcToken(t: string | null) {
  const clean = t ? t.trim().replace(/^bearer\s+/i, '') : null;
  cachedToken = clean;
  if (clean) await setSecret(KEY, clean);
  else await deleteSecret(KEY);
}

export async function gql<T>(query: string, variables: Record<string, unknown> = {}, token?: string | null): Promise<T> {
  const t = token ?? (await getHcToken());
  if (!t) throw new Error('Hardcover is not connected');
  const res = await fetchWithTimeout(URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${t}`, 'user-agent': 'Earmark audiobook player (Android)' },
    body: JSON.stringify({ query, variables }),
  }, 20_000);
  let text: string;
  try { text = await res.text(); } catch { throw new Error(`Hardcover returned HTTP ${res.status}`); }
  let json: any = null;
  if (text) try { json = JSON.parse(text); } catch { json = null; }
  const mapped = hardcoverErrorMessage(res.status, json);
  if (mapped) throw new Error(mapped);
  if (!res.ok) throw new Error(`Hardcover returned HTTP ${res.status}`);
  if (!json || typeof json !== 'object') throw new Error(`Hardcover returned HTTP ${res.status}`);
  return json.data as T;
}

const first = <T,>(v: T | T[] | null | undefined): T | undefined => (Array.isArray(v) ? v[0] : v ?? undefined);

export type HcUser = { id: number; username: string };
export async function fetchMe(token?: string): Promise<HcUser> {
  const d = await gql<{ me: HcUser | HcUser[] }>('query { me { id username } }', {}, token);
  const me = first(d.me);
  if (!me) throw new Error('Hardcover did not return a user');
  await AsyncStorage.setItem('hc_user', JSON.stringify(me));
  return me;
}
export async function cachedMe(): Promise<HcUser | null> {
  const raw = await AsyncStorage.getItem('hc_user');
  if (raw) return JSON.parse(raw);
  try { return await fetchMe(); } catch { return null; }
}

export type HcBook = { id: number; title: string; authors: string[]; image?: string; year?: number; slug?: string; hasAudio?: boolean };
export async function searchBooks(q: string): Promise<HcBook[]> {
  const d = await gql<{ search: { error?: string; results: any } }>(
    'query Search($q: String!) { search(query: $q, query_type: "Book", per_page: 15) { error results } }', { q });
  if (d.search.error) throw new Error(d.search.error);
  const results = typeof d.search.results === 'string' ? JSON.parse(d.search.results) : d.search.results;
  return (results?.hits ?? []).map((h: any) => {
    const doc = h.document ?? {};
    return {
      id: Number(doc.id),
      title: doc.title ?? 'Untitled',
      authors: doc.author_names ?? [],
      image: doc.image?.url ?? undefined,
      year: doc.release_year ?? undefined,
      slug: doc.slug,
      hasAudio: doc.has_audiobook ?? (doc.audio_seconds ?? 0) > 0,
    } as HcBook;
  }).filter((b: HcBook) => b.id);
}

// ---- "Import reading history": the signed-in user's books marked Read ----
// Written from the queries already in this file and src/ratings.ts and Hardcover's published schema.
// It has NOT been run against the API by the author (it needs the user's token).
const HC_HISTORY_QUERY = `query ReadingHistory($userId: Int!, $status: Int!, $limit: Int!, $offset: Int!) {
  user_books(
    where: { user_id: { _eq: $userId }, status_id: { _eq: $status } }
    order_by: { id: asc }
    limit: $limit
    offset: $offset
  ) {
    id
    rating
    book {
      id
      title
      image { url }
      contributions { author { name } }
    }
    user_book_reads(order_by: { finished_at: desc }, limit: 5) { finished_at }
  }
}`;
export const HC_HISTORY_CAP = 2000;
const HC_HISTORY_PAGE = 100;

/**
 * Every book the user has marked Read on Hardcover, paged through until the list ends or
 * {@link HC_HISTORY_CAP} is reached. Needs a token; without one the GraphQL call throws.
 */
export async function fetchHardcoverHistory(): Promise<ReadElsewhere[]> {
  const me = await cachedMe();
  if (!me) throw new Error('Could not load your Hardcover account');
  const out: ReadElsewhere[] = [];
  for (let offset = 0; offset < HC_HISTORY_CAP; offset += HC_HISTORY_PAGE) {
    const d = await gql<{ user_books: unknown[] }>(HC_HISTORY_QUERY, {
      userId: me.id, status: STATUS.READ, limit: HC_HISTORY_PAGE, offset,
    });
    const rows = d.user_books ?? [];
    out.push(...mapHardcoverHistory(rows));
    if (rows.length < HC_HISTORY_PAGE) break;
  }
  return out.slice(0, HC_HISTORY_CAP);
}

// ---- Link between a TorBox torrent and a Hardcover book ----
export type HcLink = {
  bookId: number;
  title: string;
  authors: string[];
  image?: string;
  slug?: string;
  editionId?: number;
  audioSeconds?: number;
  userBookId: number;
  readId?: number;
  lastSyncedSeconds?: number;
  lastSyncedAt?: number;
  finished?: boolean;
  /** Info-hash of the torrent, stored so link updates and backups know the sync key too. */
  hash?: string;
  /** Inclusive range of torrent file indexes linked to this book; absent means the whole torrent. */
  fromIndex?: number;
  toIndex?: number;
};
const normHash = (h?: string | null): string | undefined => (h ? h.toLowerCase() : undefined);
const validIndex = (n: unknown): number | undefined =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : undefined;

async function loadLinks(): Promise<Record<string, HcLink>> {
  const raw = await AsyncStorage.getItem('hc_links');
  return raw ? JSON.parse(raw) : {};
}
export async function getLink(torrentId: number) { return (await loadLinks())[String(torrentId)]; }

/** Stamps one book hash as changed locally, for the next sync, without nesting a queued call. */
async function stampLinkHash(hash: string, now = Date.now()) {
  const stamps = await loadStamps();
  stamps.hcLinks[hash] = now;
  await saveStamps(stamps);
}

async function putLink(torrentId: number, l: HcLink | null, hash?: string) {
  // Shares storage.ts's write queue: backup import and a sync push can both touch hc_links.
  await serial(async () => {
    const all = await loadLinks();
    const key = String(torrentId);
    const h = normHash(hash ?? l?.hash ?? all[key]?.hash);
    if (l) all[key] = h ? { ...l, hash: h } : l; else delete all[key];
    await AsyncStorage.setItem('hc_links', JSON.stringify(all));
    if (h) await stampLinkHash(h);
    emitLocalChange();
  });
}
export const unlink = (torrentId: number, hash?: string) => putLink(torrentId, null, hash);

/**
 * Changes the file range of an existing link without unlinking it. Stamps the hash like any other
 * local write and clears the last sync markers so the next progress tick is sent again.
 */
export async function updateLinkRange(torrentId: number, range: HcRange | null | undefined, hash?: string): Promise<HcLink | null> {
  let saved: HcLink | null = null;
  await serial(async () => {
    const all = await loadLinks();
    const key = String(torrentId);
    const current = all[key];
    if (!current) return;
    const next: HcLink = { ...current };
    delete next.fromIndex;
    delete next.toIndex;
    const fromIndex = validIndex(range?.fromIndex);
    const toIndex = validIndex(range?.toIndex);
    if (fromIndex !== undefined) next.fromIndex = fromIndex;
    if (toIndex !== undefined) next.toIndex = toIndex;
    delete next.lastSyncedSeconds;
    delete next.lastSyncedAt;
    delete next.finished;
    lastPushed.delete(`${torrentId}:${current.userBookId}`);
    const h = normHash(hash ?? current.hash);
    if (h) next.hash = h;
    all[key] = next;
    await AsyncStorage.setItem('hc_links', JSON.stringify(all));
    if (h) await stampLinkHash(h);
    emitLocalChange();
    saved = next;
  });
  return saved;
}

type SyncLinkUpdate = { readId?: number | null; finished?: boolean };

/**
 * When this device last pushed progress for a link (key `torrentId:userBookId`). Device-local and
 * in memory: the old `lastSyncedAt` / `lastSyncedSeconds` link fields synced, so one device's
 * throttle held back another's pushes, and writing them re-uploaded the sync document each time.
 */
const lastPushed = new Map<string, { at: number; seconds: number }>();

/** Updates only the fields a sync changed, and never recreates a link removed or relinked meanwhile. */
async function updateSyncedLink(torrentId: number, userBookId: number, patch: SyncLinkUpdate, hash?: string): Promise<boolean> {
  let saved = false;
  await serial(async () => {
    const all = await loadLinks();
    const key = String(torrentId);
    const current = all[key];
    if (!current || current.userBookId !== userBookId) return;
    const next = { ...current };
    if (patch.readId !== undefined) {
      if (patch.readId === null) delete next.readId;
      else next.readId = patch.readId;
    }
    if (patch.finished !== undefined) next.finished = patch.finished;
    const h = normHash(hash ?? current.hash);
    if (h) next.hash = h;
    all[key] = next;
    await AsyncStorage.setItem('hc_links', JSON.stringify(all));
    if (h) await stampLinkHash(h);
    emitLocalChange();
    saved = true;
  });
  return saved;
}

/** All torrent <-> Hardcover links, for a backup. Not secret: contains no token. */
export const loadHcLinks = (): Promise<Record<string, HcLink>> => loadLinks();
/** Writes the links from a backup import, stamping only added, changed or removed hashes and scheduling sync. */
export const saveHcLinks = (all: Record<string, HcLink>) => serial(async () => {
  const before = await loadLinks();
  const { next, changedHashes } = hcLinksToSave(before, all);
  await AsyncStorage.setItem('hc_links', JSON.stringify(next));
  if (changedHashes.length) {
    const stamps = await loadStamps();
    const now = Date.now();
    for (const h of changedHashes) stamps.hcLinks[h] = now;
    await saveStamps(stamps);
  }
  emitLocalChange();
});

/** Applies remote Hardcover links by hash/torrent id, keeping remote stamps so they do not echo back. */
export async function applyRemoteHcLinks(entries: { id: number; hash: string; value: HcLink | null; updated: number }[]) {
  if (!entries.length) return;
  await serial(async () => {
    const all = await loadLinks();
    const stamps = await loadStamps();
    let changed = false;
    for (const e of entries) {
      const hash = normHash(e.hash);
      if (!hash) continue;
      if (!shouldApplyRemoteStamp(stamps.hcLinks[hash], e.updated)) continue;
      const key = String(e.id);
      if (e.value === null) delete all[key];
      else all[key] = { ...e.value, hash };
      stamps.hcLinks[hash] = e.updated;
      changed = true;
    }
    if (changed) {
      await AsyncStorage.setItem('hc_links', JSON.stringify(all));
      await saveStamps(stamps);
    }
  });
}

type ReadInProgress = { id: number; progress_seconds: number | null };

async function bookStatus(userBookId: number): Promise<number | undefined> {
  const d = await gql<{ user_books?: { status_id: number }[] }>(
    `query St($id: Int!) { user_books(where: { id: { _eq: $id } }, limit: 1) { status_id } }`, { id: userBookId });
  return d.user_books?.[0]?.status_id;
}

async function findReadInProgress(userBookId: number): Promise<ReadInProgress | undefined> {
  const d = await gql<{ user_book_reads?: ReadInProgress[] }>(
    `query R($ub: Int!) { user_book_reads(where: { user_book_id: { _eq: $ub }, finished_at: { _is_null: true } }, order_by: { id: desc }, limit: 1) { id progress_seconds } }`,
    { ub: userBookId });
  return d.user_book_reads?.[0];
}

async function setBookStatus(userBookId: number, statusId: number) {
  const r = await gql<{ update_user_book?: { error?: string | null; user_book?: { id: number; status_id?: number } | null } }>(
    `mutation S($id: Int!, $s: Int!) { update_user_book(id: $id, object: { status_id: $s }) { error user_book { id status_id } } }`,
    { id: userBookId, s: statusId });
  if (r.update_user_book?.error) throw new Error(r.update_user_book.error);
}

async function updateReadProgress(readId: number, object: Record<string, unknown>): Promise<number> {
  const r = await gql<{ update_user_book_read?: { error?: string | null; user_book_read?: { id: number; progress_seconds?: number | null; started_at?: string | null; finished_at?: string | null } | null } }>(
    `mutation U($id: Int!, $o: DatesReadInput!) { update_user_book_read(id: $id, object: $o) { error user_book_read { id progress_seconds started_at finished_at } } }`,
    { id: readId, o: object });
  if (r.update_user_book_read?.error) throw new Error(r.update_user_book_read.error);
  return r.update_user_book_read?.user_book_read?.id ?? readId;
}

/** Links a torrent to a Hardcover book, marks it Currently Reading and opens a read session. */
export async function linkBook(torrentId: number, book: HcBook, hash?: string, range?: HcRange): Promise<HcLink> {
  const me = await cachedMe();
  if (!me) throw new Error('Could not load your Hardcover account');

  // Prefer an audiobook edition whose title matches the chosen book, so a wrong edition (a different
  // book's audio, as Hardcover sometimes has) is skipped. Optional: linking works without an edition.
  let edition: { id: number; title?: string | null; audio_seconds: number | null } | undefined;
  try {
    const ed = await gql<{ editions: { id: number; title?: string | null; audio_seconds: number | null }[] }>(
      `query Ed($b: Int!, $f: Int!) { editions(where: { book_id: { _eq: $b }, reading_format_id: { _eq: $f } }, limit: 10) { id title audio_seconds } }`,
      { b: book.id, f: AUDIOBOOK_FORMAT });
    edition = pickMatchingEdition(book.title, ed.editions ?? []);
  } catch { edition = undefined; }

  const existing = await gql<{ user_books: { id: number; status_id: number; edition_id: number | null }[] }>(
    `query UB($b: Int!, $u: Int!) { user_books(where: { book_id: { _eq: $b }, user_id: { _eq: $u } }, limit: 1) { id status_id edition_id } }`,
    { b: book.id, u: me.id });

  let userBookId: number;
  const ub = existing.user_books?.[0];
  if (ub) {
    userBookId = ub.id;
    if (ub.status_id !== STATUS.READING) await setBookStatus(ub.id, STATUS.READING);
  } else {
    const object: Record<string, unknown> = { book_id: book.id, status_id: STATUS.READING };
    if (edition) object.edition_id = edition.id;
    const ins = await gql<{ insert_user_book?: { error?: string | null; user_book?: { id: number } | null } }>(
      `mutation I($o: UserBookCreateInput!) { insert_user_book(object: $o) { error user_book { id } } }`, { o: object });
    if (ins.insert_user_book?.error) throw new Error(ins.insert_user_book.error);
    const id = ins.insert_user_book?.user_book?.id;
    if (!id) throw new Error('Hardcover did not return the new user book');
    userBookId = id;
  }

  const read = await findReadInProgress(userBookId);

  const fromIndex = validIndex(range?.fromIndex);
  const toIndex = validIndex(range?.toIndex);
  const link: HcLink = {
    bookId: book.id, title: book.title, authors: book.authors, image: book.image, slug: book.slug,
    userBookId, readId: read?.id, hash: normHash(hash),
    ...(fromIndex !== undefined ? { fromIndex } : {}),
    ...(toIndex !== undefined ? { toIndex } : {}),
  };
  if (edition) {
    link.editionId = edition.id;
    if (edition.audio_seconds != null) link.audioSeconds = edition.audio_seconds;
  }
  await putLink(torrentId, link, hash);
  return link;
}

export { listenedSeconds, type HcRange };

// One request at a time per book. A progress push that finds one running is dropped, the next is never far off;
// finishing and un-finishing wait their turn, because nothing sends them again.
const turns = makeTurns<number>();

// ---- Last sync failure, so the player can show it. Cleared on the next successful sync. ----
export type HcSyncError = { message: string; at: number };
let syncError: HcSyncError | null = null;
const syncErrorListeners = new Set<(e: HcSyncError | null) => void>();
const notifySyncError = () => { for (const l of syncErrorListeners) l(syncError); };
export function subscribeHcSyncError(fn: (e: HcSyncError | null) => void): () => void {
  syncErrorListeners.add(fn);
  fn(syncError);
  return () => { syncErrorListeners.delete(fn); };
}
function setSyncError(message: string | null) {
  if (!message && !syncError) return;
  syncError = message ? { message, at: Date.now() } : null;
  notifySyncError();
}

/** Fired once when a range link's linked book is marked Read because playback moved past its range. */
export type HcRangeFinished = { torrentId: number; link: HcLink; nextRange: { fromIndex: number; toIndex: number } };
const rangeFinishedListeners = new Set<(e: HcRangeFinished) => void>();
export function subscribeHcRangeFinished(fn: (e: HcRangeFinished) => void): () => void {
  rangeFinishedListeners.add(fn);
  return () => { rangeFinishedListeners.delete(fn); };
}
function notifyRangeFinished(e: HcRangeFinished) {
  for (const fn of Array.from(rangeFinishedListeners)) {
    try { fn(e); } catch { /* one listener must not break the others */ }
  }
}

/** Pushes progress to Hardcover. Throttled per book; pass force on pause/finish. */
export type Spot = { sizes: number[]; index: number; position: number; duration: number };
export async function syncProgress(torrentId: number, spot: Spot, finished: boolean, force = false, hash?: string) {
  // At a file's end it may be the last of a linked range: that finishes a book, and nothing may come after to repeat it.
  const mayFinish = finished || (spot.duration > 0 && spot.position >= spot.duration - 30);
  if (!mayFinish && turns.busy(torrentId)) return;
  return turns.take(torrentId, () => pushProgress(torrentId, spot, finished, force, hash));
}

async function pushProgress(torrentId: number, spot: Spot, finished: boolean, force: boolean, hash?: string) {
  if (!(await getHcToken())) return;
  const link = await getLink(torrentId);
  if (!link) return;
  const range = hasRange(link) ? { fromIndex: link.fromIndex, toIndex: link.toIndex } : undefined;
  const progress = rangeProgress(spot.sizes, spot.index, spot.position, spot.duration, range, link.audioSeconds);
  if (progress.where === 'before') return;
  const rangeDone = progress.where === 'after'
    || reachedRangeEnd(spot.index, spot.position, spot.duration, range, spot.sizes.length);
  const finishing = progress.where === 'in' ? (finished || rangeDone) : rangeDone;
  if (link.finished && (finished || finishing)) return;
  const seconds = finishing && link.audioSeconds
    ? link.audioSeconds
    : progress.seconds;
  const now = Date.now();
  const pushKey = `${torrentId}:${link.userBookId}`;
  const last = lastPushed.get(pushKey);
  if (!force && !finishing && last && now - last.at < 120_000) return;
  if (!finishing && last && Math.abs(seconds - last.seconds) < 30) return;

  try {
    const object: Record<string, unknown> = { progress_seconds: Math.max(0, Math.round(seconds)) };
    if (link.editionId) object.edition_id = link.editionId;

    // Check every time that the book is on Currently Reading and has a read in progress. The stored
    // readId is not trusted: links made before 1.3.21 point at reads Earmark inserted itself, which
    // Hardcover does not show, and the user may have moved the book to another shelf since.
    const [statusId, open] = await Promise.all([bookStatus(link.userBookId), findReadInProgress(link.userBookId)]);
    let read = open;
    if (statusId !== STATUS.READING || !read) {
      await setBookStatus(link.userBookId, STATUS.READING);
      read = read ?? await findReadInProgress(link.userBookId);
    }
    if (!read) throw new Error('Hardcover did not return a read in progress');
    const readId = await updateReadProgress(read.id, object);
    // Status 3 lets the server finish the read and set its finished date itself.
    if (finishing) await setBookStatus(link.userBookId, STATUS.READ);

    lastPushed.set(pushKey, { at: now, seconds });
    // Only a change other devices need is written to the synced link: a throttle-only write would
    // stamp the link and upload the whole sync document every two minutes while playing.
    const update: SyncLinkUpdate = {};
    if (readId !== link.readId) update.readId = readId;
    if (finishing) update.finished = true;
    else if (link.finished) update.finished = false; // listened to again: its next end has to count as well
    const saved = update.readId !== undefined || update.finished !== undefined
      ? await updateSyncedLink(torrentId, link.userBookId, update, hash)
      : true;
    setSyncError(null);
    if (saved && finishing && !link.finished && range) {
      const next = nextRange(spot.sizes.length, range);
      if (next) notifyRangeFinished({ torrentId, link, nextRange: next });
    }
  } catch (e: any) {
    console.warn('Hardcover sync failed', e);
    setSyncError(e?.message ?? 'Hardcover sync failed');
  }
}

/** Marks a linked book Read or Currently Reading on Hardcover. */
export function syncFinished(torrentId: number, finished: boolean, hash?: string): Promise<void> {
  return turns.take(torrentId, () => pushFinished(torrentId, finished, hash));
}

async function pushFinished(torrentId: number, finished: boolean, hash?: string) {
  if (!(await getHcToken())) return;
  const link = await getLink(torrentId);
  if (!link) return;
  try {
    await setBookStatus(link.userBookId, finished ? STATUS.READ : STATUS.READING);
    await updateSyncedLink(torrentId, link.userBookId, finished
      ? { finished: true }
      : { finished: false, readId: null }, hash);
    setSyncError(null);
  } catch (e: any) {
    console.warn('Hardcover finished sync failed', e);
    setSyncError(e?.message ?? 'Hardcover sync failed');
  }
}

/**
 * One-time catch-up for books already finished locally before finish syncing existed: marks each
 * linked book Read on Hardcover, sequentially to stay gentle on the rate limit.
 */
export async function reconcileFinished(progress: Record<string, { finished?: boolean }>, hashForTorrent?: (torrentId: number) => string | undefined) {
  if (!(await getHcToken())) return;
  const links = await loadLinks();
  for (const { torrentId } of linksNeedingCatchUp(links, progress)) {
    await syncFinished(torrentId, true, hashForTorrent?.(torrentId));
  }
}

/** Removes the user's copy of a book from Hardcover, deleting its reading dates and rating there. */
export async function deleteHardcoverBook(userBookId: number): Promise<void> {
  const r = await gql<{ delete_user_book?: { id?: number } | null }>(
    `mutation D($id: Int!) { delete_user_book(id: $id) { id } }`, { id: userBookId });
  if (!r.delete_user_book?.id) throw new Error('Hardcover did not delete the book');
}

/** Sets or clears the rating on a Hardcover user_book. Throws on failure for the caller to report. */
export async function setUserBookRating(userBookId: number, rating: number | null): Promise<void> {
  const r = await gql<{ update_user_book?: { error?: string | null; user_book?: { id: number } | null } }>(
    `mutation R($id: Int!, $r: numeric) { update_user_book(id: $id, object: { rating: $r }) { error user_book { id } } }`,
    { id: userBookId, r: rating });
  if (r.update_user_book?.error) throw new Error(r.update_user_book.error);
}

type ReadDates = { id: number; started_at?: string | null; finished_at: string | null };
async function readDates(userBookId: number): Promise<ReadDates[]> {
  const d = await gql<{ user_book_reads?: ReadDates[] }>(
    `query RD($ub: Int!) { user_book_reads(where: { user_book_id: { _eq: $ub } }, order_by: { id: desc }) { id started_at finished_at } }`, { ub: userBookId });
  return d.user_book_reads ?? [];
}
async function insertRead(userBookId: number, date: string) {
  const r = await gql<{ insert_user_book_read?: { error?: string | null } | null }>(
    `mutation IR($ub: Int!, $o: DatesReadInput!) { insert_user_book_read(user_book_id: $ub, user_book_read: $o) { error } }`, { ub: userBookId, o: { finished_at: date } });
  if (r.insert_user_book_read?.error) throw new Error(r.insert_user_book_read.error);
}
async function deleteRead(id: number) {
  const r = await gql<{ delete_user_book_read?: { error?: string | null } | null }>(
    `mutation DR($id: Int!) { delete_user_book_read(id: $id) { error } }`, { id });
  if (r.delete_user_book_read?.error) throw new Error(r.delete_user_book_read.error);
}

/** A read's new end. One that began after that day loses its beginning, which can't be right. */
const endsOn = (reads: ReadDates[], id: number, date: string) => {
  const started = reads.find((r) => r.id === id)?.started_at;
  return { finished_at: date, ...(started && started.slice(0, 10) > date ? { started_at: null } : {}) };
};

/**
 * Hardcover dates a book today when it becomes Read. For one read earlier that is wrong, so the day given replaces it;
 * without one, the read Hardcover just made is deleted, and one that was open before only loses its end. `before` is
 * what was there first; reads with a date of their own are never touched.
 */
async function redateRead(userBookId: number, before: ReadDates[], date?: string): Promise<void> {
  for (let i = 0; i < 4; i++) {
    const after = await readDates(userBookId);
    const fresh = undatedReads(before, after);
    for (const id of fresh.reopen) await updateReadProgress(id, date ? endsOn(after, id, date) : { finished_at: null });
    for (const id of fresh.remove) {
      if (!date) await deleteRead(id);
      else await updateReadProgress(id, endsOn(after, id, date));
    }
    if (fresh.reopen.length || fresh.remove.length) return;
    await new Promise((done) => setTimeout(done, 700)); // Hardcover may add the read a moment later
  }
  if (date) await insertRead(userBookId, date);
}

/** When a book was read: today, on a day (YYYY-MM-DD), or at some unknown time. `edit` corrects the day `was`. */
export type ReadWhen = 'today' | { date?: string; edit?: boolean; was?: string };

/** Marks a Hardcover book Read for the signed-in user, inserting a user_book when none exists. */
export async function markHardcoverBookRead(bookId: number, rating?: number | null, when: ReadWhen = 'today'): Promise<void> {
  const me = await cachedMe();
  if (!me) throw new Error('Could not load your Hardcover account');
  const existing = await gql<{ user_books: { id: number; status_id: number }[] }>(
    `query UB($b: Int!, $u: Int!) { user_books(where: { book_id: { _eq: $b }, user_id: { _eq: $u } }, limit: 1) { id status_id } }`,
    { b: bookId, u: me.id });
  const ub = existing.user_books?.[0];
  let userBookId: number;
  if (ub) {
    userBookId = ub.id;
    if (ub.status_id !== STATUS.READ) {
      const before = when === 'today' ? [] : await readDates(userBookId);
      await setBookStatus(userBookId, STATUS.READ);
      if (when !== 'today') await redateRead(userBookId, before, when.date);
    } else if (when !== 'today' && when.date) {
      const reads = await readDates(userBookId);
      const to = readToDate(reads, when.date, { edit: !!when.edit, was: when.was });
      if (to === 'insert') await insertRead(userBookId, when.date);
      else if (to) await updateReadProgress(to.update, endsOn(reads, to.update, when.date));
    }
  } else {
    const ins = await gql<{ insert_user_book?: { error?: string | null; user_book?: { id: number } | null } }>(
      `mutation I($o: UserBookCreateInput!) { insert_user_book(object: $o) { error user_book { id } } }`,
      { o: { book_id: bookId, status_id: STATUS.READ } });
    if (ins.insert_user_book?.error) throw new Error(ins.insert_user_book.error);
    const id = ins.insert_user_book?.user_book?.id;
    if (!id) throw new Error('Hardcover did not return the new user book');
    userBookId = id;
    if (when !== 'today') await redateRead(userBookId, [], when.date);
  }
  if (rating != null) await setUserBookRating(userBookId, rating);
}

/**
 * Pushes the user's own rating (0.5–5 half steps, or null to clear) to a linked book's `user_book`.
 * Unlinked books are local-only. Failures are reported like a progress sync and never block the
 * local rating. Note: this mutation is written from Hardcover's published schema and has not been run
 * against the API by the author.
 */
export async function syncRating(torrentId: number, rating: number | null) {
  if (!(await getHcToken())) return;
  const link = await getLink(torrentId);
  if (!link) return;
  try {
    await setUserBookRating(link.userBookId, rating);
    setSyncError(null);
  } catch (e: any) {
    console.warn('Hardcover rating sync failed', e);
    setSyncError(e?.message ?? 'Hardcover rating sync failed');
  }
}
