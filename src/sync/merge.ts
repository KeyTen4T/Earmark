// The pure half of cross-device sync: the shape of the sync document, tolerant parsing, and a
// per-record last-write-wins merge. Deliberately free of React Native, Expo and fetch imports so
// it runs under the plain Node test runner (test/sync.test.ts).

import { parsePurchased, type Purchased } from '../purchased';
import { mergeSetAside, parseSetAside, type SetAside } from '../set-aside';
import { parseEbookServers, type EbookServerMap } from '../readalong/ebook-servers';
import type { ReadalongRecord } from '../readalong/anchors';
import type { ReadElsewhere, ReadSource } from '../reading-history';
import { clipFields, type Clip } from '../clips';
import { decodeSeekMap } from '../readalong/mp3seek';
import { NO_GOAL, newerGoal, parseGoal, type ListeningGoal } from '../listening-goal';
import { parseListening, mergeListening, parseListeningHours, mergeListeningHours, type ListeningHours, parseListeningEstimate, mergeListeningEstimates, type ListeningLog, type ListeningEstimate } from '../listening-log';

export const SYNC_VERSION = 1;

export type ProgressRecord = {
  fileId: number;
  chapterIndex: number;
  chapterCount: number;
  position: number;
  duration: number;
  updated: number;
  finished?: boolean;
};

export type MetaFields = { title?: string; author?: string; narrator?: string; cover?: string; finishedAt?: number; rating?: number; finished?: boolean; torrentIds?: number[]; torrentName?: string; detailsSource?: 'discover' | 'auto' | 'parsed' | 'user' };

/** Mirrors HcLink in ../hardcover; repeated here so merge stays dependency-free. */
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
  hash?: string;
  /** Inclusive range of torrent file indexes linked to this book; absent means the whole torrent. */
  fromIndex?: number;
  toIndex?: number;
};

/** Mirrors CatalogBook in ../catalog; repeated here so merge stays dependency-free. */
export type CatalogBook = {
  id: string;
  title: string;
  author?: string;
  cover?: string;
  description?: string;
  genre?: string;
  year?: string;
  price?: string;
  url?: string;
  previewUrl?: string;
};

export type SettingsFields = { rate: number; skipBack: number; skipForward: number };

/**
 * The read-along builder's EPUB search address, a single stamped string. `''` is a real value (the
 * user cleared it), distinct from "never set", which carries stamp 0 and so loses to anything real.
 * It is a top-level key on purpose: older versions normalise `settings` to exactly its three fields
 * and would drop a field hidden inside it, but they carry unknown top-level keys through untouched.
 */
export type EbookSearch = { value: string; updated: number };

/** One synced record. `value: null` is a tombstone: the record was deleted on some device. */
export type Stamped<T> = { value: T | null; updated: number };

export type SyncDoc = {
  v: number;
  progress: Record<string, ProgressRecord>;
  meta: Record<string, Stamped<MetaFields>>;
  hidden: Record<string, Stamped<boolean>>;
  wishlist: Record<string, Stamped<CatalogBook>>;
  settings: Stamped<SettingsFields>;
  ebookSearch: EbookSearch;
  /** Every EPUB server by address, of which `ebookSearch` is the first, for versions that know only one. */
  ebookServers: EbookServerMap;
  readalong: Record<string, Stamped<ReadalongRecord>>;
  /**
   * Hardcover links by info-hash; `value: null` is a tombstone so an unlink survives the merge and
   * is not undone by another device still holding the link.
   */
  hcLinks: Record<string, Stamped<HcLink>>;
  /**
   * Books finished elsewhere, keyed by their stable ReadElsewhere id; `value: null` is the tombstone
   * for a removed entry so a removal survives the merge.
   */
  readElsewhere: Record<string, Stamped<ReadElsewhere>>;
  /** Clips by id; `value: null` is the tombstone of a deleted one. */
  clips: Record<string, Stamped<Clip>>;
  /**
   * Per-device listening log: `{ [deviceId]: { ['YYYY-MM-DD']: { [torrentId]: { book, wall } } } }`.
   * Another top-level key like ebookSearch: older versions carry unknown keys through untouched.
   */
  listening: ListeningLog;
  /**
   * The one-time estimate of listening that predates the log, or null. Same top-level-key treatment
   * as `listening`; two devices that each built one converge on the earliest (see the merge).
   */
  listeningEstimate: ListeningEstimate | null;
  /** Listening by hour of the day, per device and year; merged like `listening`. */
  listeningHours: ListeningHours;
  /** The weekly listening goal in hours; a removed goal is 0 with a stamp. */
  listeningGoal: ListeningGoal;
  /** When a started book was put back under Want to listen, by info-hash; the later moment wins. */
  setAside: SetAside;
  /** Books marked as bought, by info-hash (src/purchased.ts). */
  purchased: Purchased;
  [key: string]: unknown;
};

export function emptyDoc(): SyncDoc {
  return {
    v: SYNC_VERSION, progress: {}, meta: {}, hidden: {}, wishlist: {},
    settings: { value: null, updated: 0 }, ebookSearch: { value: '', updated: 0 }, ebookServers: {}, readalong: {},
    hcLinks: {}, readElsewhere: {}, clips: {}, listening: {}, listeningEstimate: null, listeningHours: {},
    listeningGoal: { ...NO_GOAL }, setAside: {}, purchased: {},
  };
}

export function isTooNew(doc: SyncDoc): boolean {
  return (doc.v || 0) > SYNC_VERSION;
}

/** Deterministic JSON, with object keys sorted, for equality checks and tie-breaks. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  // Match JSON.stringify by dropping undefined-valued keys, so an explicit `undefined` and a missing
  // field compare equal and don't cause a spurious rewrite on every sync.
  return `{${Object.keys(obj).filter((k) => obj[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const num = (x: unknown, fallback = 0): number => (typeof x === 'number' && Number.isFinite(x) ? x : fallback);

function metaFields(v: Record<string, unknown>): MetaFields {
  const out: MetaFields = {};
  if (typeof v.title === 'string') out.title = v.title;
  if (typeof v.author === 'string') out.author = v.author;
  if (typeof v.narrator === 'string') out.narrator = v.narrator;
  if (typeof v.cover === 'string') out.cover = v.cover;
  if (typeof v.finishedAt === 'number' && Number.isFinite(v.finishedAt) && v.finishedAt > 0) out.finishedAt = v.finishedAt;
  if (typeof v.rating === 'number' && Number.isFinite(v.rating)) out.rating = v.rating;
  if (typeof v.finished === 'boolean') out.finished = v.finished;
  if (Array.isArray(v.torrentIds)) {
    const ids: number[] = [];
    for (const id of v.torrentIds) {
      if (typeof id === 'number' && Number.isInteger(id) && id > 0 && !ids.includes(id)) ids.push(id);
      if (ids.length >= 10) break;
    }
    if (ids.length) out.torrentIds = ids;
  }
  if (typeof v.torrentName === 'string' && v.torrentName) out.torrentName = v.torrentName.slice(0, 300);
  if (v.detailsSource === 'discover' || v.detailsSource === 'auto' || v.detailsSource === 'parsed' || v.detailsSource === 'user') out.detailsSource = v.detailsSource;
  return out;
}

/** Validates a Hardcover link's shape; returns null (dropped) when bookId/userBookId are not numeric. */
export function hcLinkFields(v: Record<string, unknown>): HcLink | null {
  if (typeof v.bookId !== 'number' || !Number.isFinite(v.bookId)) return null;
  if (typeof v.userBookId !== 'number' || !Number.isFinite(v.userBookId)) return null;
  const out: HcLink = {
    bookId: v.bookId,
    title: typeof v.title === 'string' ? v.title : '',
    authors: Array.isArray(v.authors) ? v.authors.filter((a): a is string => typeof a === 'string') : [],
    userBookId: v.userBookId,
  };
  if (typeof v.image === 'string') out.image = v.image;
  if (typeof v.slug === 'string') out.slug = v.slug;
  if (typeof v.editionId === 'number' && Number.isFinite(v.editionId)) out.editionId = v.editionId;
  if (typeof v.audioSeconds === 'number' && Number.isFinite(v.audioSeconds)) out.audioSeconds = v.audioSeconds;
  if (typeof v.readId === 'number' && Number.isFinite(v.readId)) out.readId = v.readId;
  if (typeof v.lastSyncedSeconds === 'number' && Number.isFinite(v.lastSyncedSeconds)) out.lastSyncedSeconds = v.lastSyncedSeconds;
  if (typeof v.lastSyncedAt === 'number' && Number.isFinite(v.lastSyncedAt)) out.lastSyncedAt = v.lastSyncedAt;
  if (typeof v.finished === 'boolean') out.finished = v.finished;
  if (typeof v.hash === 'string' && v.hash) out.hash = v.hash.toLowerCase();
  if (typeof v.fromIndex === 'number' && Number.isInteger(v.fromIndex) && v.fromIndex >= 0) out.fromIndex = v.fromIndex;
  if (typeof v.toIndex === 'number' && Number.isInteger(v.toIndex) && v.toIndex >= 0) out.toIndex = v.toIndex;
  return out;
}

/** Validates a read-elsewhere entry's shape; returns null (dropped) when it is malformed. */
export function readElsewhereFields(v: Record<string, unknown>): ReadElsewhere | null {
  const id = typeof v.id === 'string' ? v.id : '';
  const title = typeof v.title === 'string' ? v.title : '';
  const source: ReadSource | null = v.source === 'hardcover' || v.source === 'goodreads' || v.source === 'earmark' ? v.source : null;
  if (!id || !source || !title) return null;
  const out: ReadElsewhere = { id, source, title };
  if (typeof v.author === 'string' && v.author) out.author = v.author;
  if (typeof v.cover === 'string' && v.cover) out.cover = v.cover;
  if (typeof v.finishedAt === 'number' && Number.isFinite(v.finishedAt) && v.finishedAt > 0) out.finishedAt = v.finishedAt;
  if (typeof v.rating === 'number' && Number.isFinite(v.rating) && v.rating >= 0.5) out.rating = v.rating;
  return out;
}

/** Validates a read-along record's shape; returns null (dropped) when it is malformed. */
export function readalongRecord(v: Record<string, unknown>): ReadalongRecord | null {
  if (!isObj(v.epub) || !Array.isArray(v.files)) return null;
  const e = v.epub;
  if (typeof e.hash !== 'string' || typeof e.paragraphsSha1 !== 'string') return null;
  if (typeof e.fileId !== 'number' || typeof e.paragraphs !== 'number') return null;
  const files: ReadalongRecord['files'] = [];
  for (const f of v.files) {
    if (!isObj(f) || typeof f.id !== 'number' || typeof f.duration !== 'number' || !Array.isArray(f.anchors)) return null;
    const anchors: ReadalongRecord['files'][number]['anchors'] = [];
    for (const a of f.anchors) {
      if (!Array.isArray(a) || a.length < 3) return null;
      if (typeof a[0] !== 'number' || typeof a[1] !== 'number' || typeof a[2] !== 'number') return null;
      anchors.push([a[0], a[1], a[2]]);
    }
    const seek = decodeSeekMap(f.seek);
    files.push({ id: f.id, duration: f.duration, anchors, ...(seek ? { seek } : {}) });
  }
  return {
    epub: {
      hash: e.hash,
      fileId: e.fileId,
      title: typeof e.title === 'string' ? e.title : '',
      paragraphs: e.paragraphs,
      paragraphsSha1: e.paragraphsSha1,
    },
    files,
    // Word-timed (v2) records carry `timing: 2`; anything else is left unmarked so it is corrected
    // at read time. Unknown/absent values are simply dropped, so older apps don't choke.
    ...(v.timing === 2 ? { timing: 2 } : {}),
    created: num(v.created),
  };
}

/**
 * Reads whatever a gist holds into a well-formed document. Unknown top-level keys are kept, and a
 * malformed record is dropped rather than throwing, so a hand-edited or future file can't crash us.
 */
export function parseDoc(raw: unknown): SyncDoc {
  const doc = emptyDoc();
  if (!isObj(raw)) return doc;
  doc.v = num(raw.v, SYNC_VERSION);

  if (isObj(raw.progress)) {
    for (const [key, val] of Object.entries(raw.progress)) {
      if (!isObj(val)) continue;
      const rec: ProgressRecord = {
        fileId: num(val.fileId), chapterIndex: num(val.chapterIndex), chapterCount: num(val.chapterCount),
        position: num(val.position), duration: num(val.duration), updated: num(val.updated),
      };
      if (typeof val.finished === 'boolean') rec.finished = val.finished;
      doc.progress[key] = rec;
    }
  }
  if (isObj(raw.meta)) {
    for (const [key, val] of Object.entries(raw.meta)) {
      if (!isObj(val)) continue;
      doc.meta[key.toLowerCase()] = {
        value: isObj(val.value) ? metaFields(val.value) : null,
        updated: num(val.updated),
      };
    }
  }
  if (isObj(raw.hidden)) {
    for (const [key, val] of Object.entries(raw.hidden)) {
      if (!isObj(val)) continue;
      doc.hidden[key.toLowerCase()] = { value: val.value === true, updated: num(val.updated) };
    }
  }
  if (isObj(raw.wishlist)) {
    for (const [key, val] of Object.entries(raw.wishlist)) {
      if (!isObj(val)) continue;
      doc.wishlist[key] = { value: isObj(val.value) ? (val.value as unknown as CatalogBook) : null, updated: num(val.updated) };
    }
  }
  if (isObj(raw.settings)) {
    const sv = isObj(raw.settings.value) ? raw.settings.value : null;
    doc.settings = {
      value: sv ? { rate: num(sv.rate, 1), skipBack: num(sv.skipBack, 15), skipForward: num(sv.skipForward, 30) } : null,
      updated: num(raw.settings.updated),
    };
  }
  // A missing or malformed key (an older document, or junk) keeps the never-set default: value '' and
  // stamp 0, which loses to any real value.
  if (isObj(raw.ebookSearch) && typeof raw.ebookSearch.value === 'string') {
    doc.ebookSearch = { value: raw.ebookSearch.value, updated: num(raw.ebookSearch.updated) };
  }
  doc.ebookServers = parseEbookServers(raw.ebookServers);
  if (isObj(raw.readalong)) {
    for (const [key, val] of Object.entries(raw.readalong)) {
      if (!isObj(val)) continue;
      const k = key.toLowerCase();
      if (val.value === null) { doc.readalong[k] = { value: null, updated: num(val.updated) }; continue; }
      const rec = isObj(val.value) ? readalongRecord(val.value) : null;
      if (!rec) continue; // malformed record: drop rather than throw
      doc.readalong[k] = { value: rec, updated: num(val.updated) };
    }
  }
  if (isObj(raw.hcLinks)) {
    for (const [key, val] of Object.entries(raw.hcLinks)) {
      if (!isObj(val)) continue;
      const k = key.toLowerCase();
      if (val.value === null) { doc.hcLinks[k] = { value: null, updated: num(val.updated) }; continue; }
      const link = isObj(val.value) ? hcLinkFields(val.value) : null;
      if (!link) continue; // malformed record: drop rather than throw
      doc.hcLinks[k] = { value: link, updated: num(val.updated) };
    }
  }
  if (isObj(raw.readElsewhere)) {
    for (const [key, val] of Object.entries(raw.readElsewhere)) {
      if (!isObj(val)) continue;
      if (val.value === null) { doc.readElsewhere[key] = { value: null, updated: num(val.updated) }; continue; }
      const entry = isObj(val.value) ? readElsewhereFields(val.value) : null;
      if (!entry) continue; // malformed record: drop rather than throw
      doc.readElsewhere[key] = { value: entry, updated: num(val.updated) };
    }
  }
  if (isObj(raw.clips)) {
    for (const [key, val] of Object.entries(raw.clips)) {
      if (!isObj(val)) continue;
      if (val.value === null) { doc.clips[key] = { value: null, updated: num(val.updated) }; continue; }
      const clip = isObj(val.value) ? clipFields(val.value) : null;
      if (clip) doc.clips[key] = { value: clip, updated: num(val.updated) };
    }
  }
  // Malformed devices, days or leaves are dropped; a missing key leaves the empty log.
  doc.listening = parseListening(raw.listening);
  doc.listeningEstimate = parseListeningEstimate(raw.listeningEstimate);
  doc.listeningHours = parseListeningHours(raw.listeningHours);
  doc.listeningGoal = parseGoal(raw.listeningGoal);
  doc.setAside = parseSetAside(raw.setAside);
  doc.purchased = parsePurchased(raw.purchased);
  for (const key of Object.keys(raw)) if (!(key in doc)) doc[key] = raw[key];
  return doc;
}

function newerStamped<T>(a: Stamped<T>, b: Stamped<T>): Stamped<T> {
  if (a.updated !== b.updated) return a.updated > b.updated ? a : b;
  // Equal times: pick deterministically so the merge is commutative regardless of argument order.
  return stableStringify(a) >= stableStringify(b) ? a : b;
}

/** Like newerStamped, but the value is always a string (no tombstone: clearing is `''`). */
function newerEbookSearch(a: EbookSearch, b: EbookSearch): EbookSearch {
  if (a.updated !== b.updated) return a.updated > b.updated ? a : b;
  return stableStringify(a) >= stableStringify(b) ? a : b;
}

export function mergeStamped<T>(a: Record<string, Stamped<T>>, b: Record<string, Stamped<T>>): Record<string, Stamped<T>> {
  const out: Record<string, Stamped<T>> = {};
  for (const key of Object.keys(a)) out[key] = a[key];
  for (const key of Object.keys(b)) out[key] = key in out ? newerStamped(out[key], b[key]) : b[key];
  return out;
}

/**
 * Book details: the newer record wins, but one that has no cover takes the other's. No cover only means that device
 * found none; a cover removed by hand is `''` and stays removed. Between equally old records the cover is left out of
 * the choice, or taking one over would change which record wins the next time.
 */
function newerMeta(a: Stamped<MetaFields>, b: Stamped<MetaFields>): Stamped<MetaFields> {
  const bare = (r: Stamped<MetaFields>) => stableStringify(r.value && { ...r.value, cover: undefined });
  const tied = a.updated === b.updated && bare(a) !== bare(b);
  const won = tied ? (bare(a) > bare(b) ? a : b) : newerStamped(a, b);
  const cover = (won === a ? b : a).value?.cover;
  return won.value && won.value.cover === undefined && cover !== undefined ? { ...won, value: { ...won.value, cover } } : won;
}

function mergeMeta(a: Record<string, Stamped<MetaFields>>, b: Record<string, Stamped<MetaFields>>): Record<string, Stamped<MetaFields>> {
  const out = { ...a };
  for (const key of Object.keys(b)) out[key] = key in out ? newerMeta(out[key], b[key]) : b[key];
  return out;
}

function newerProgress(a: ProgressRecord, b: ProgressRecord): ProgressRecord {
  if ((a.updated || 0) !== (b.updated || 0)) return (a.updated || 0) > (b.updated || 0) ? a : b;
  return stableStringify(a) >= stableStringify(b) ? a : b;
}

function mergeProgress(a: Record<string, ProgressRecord>, b: Record<string, ProgressRecord>): Record<string, ProgressRecord> {
  const out: Record<string, ProgressRecord> = { ...a };
  for (const key of Object.keys(b)) out[key] = key in out ? newerProgress(out[key], b[key]) : b[key];
  return out;
}

const KNOWN = new Set(['v', 'progress', 'meta', 'hidden', 'wishlist', 'settings', 'ebookSearch', 'ebookServers', 'readalong', 'hcLinks', 'readElsewhere', 'clips', 'listening', 'listeningEstimate', 'listeningHours', 'listeningGoal', 'setAside', 'purchased']);

/** Per-record last-write-wins merge. Idempotent and commutative. */
export function mergeDocs(a: SyncDoc, b: SyncDoc): SyncDoc {
  const out = emptyDoc();
  out.v = Math.max(a.v || 0, b.v || 0) || SYNC_VERSION;
  out.progress = mergeProgress(a.progress, b.progress);
  out.meta = mergeMeta(a.meta, b.meta);
  out.hidden = mergeStamped(a.hidden, b.hidden);
  out.wishlist = mergeStamped(a.wishlist, b.wishlist);
  out.settings = newerStamped(a.settings, b.settings);
  out.ebookSearch = newerEbookSearch(a.ebookSearch, b.ebookSearch);
  out.ebookServers = mergeStamped(a.ebookServers ?? {}, b.ebookServers ?? {});
  out.readalong = mergeStamped(a.readalong, b.readalong);
  out.hcLinks = mergeStamped(a.hcLinks ?? {}, b.hcLinks ?? {});
  out.readElsewhere = mergeStamped(a.readElsewhere ?? {}, b.readElsewhere ?? {});
  out.clips = mergeStamped(a.clips ?? {}, b.clips ?? {});
  out.listening = mergeListening(a.listening ?? {}, b.listening ?? {});
  out.listeningEstimate = mergeListeningEstimates(a.listeningEstimate ?? null, b.listeningEstimate ?? null);
  out.listeningHours = mergeListeningHours(a.listeningHours ?? {}, b.listeningHours ?? {});
  out.listeningGoal = newerGoal(a.listeningGoal ?? NO_GOAL, b.listeningGoal ?? NO_GOAL);
  out.setAside = mergeSetAside(a.setAside ?? {}, b.setAside ?? {});
  out.purchased = mergeStamped(a.purchased ?? {}, b.purchased ?? {});

  // Unknown top-level keys (a future version may add some) are preserved with a deterministic pick.
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (KNOWN.has(key)) continue;
    const av = (a as Record<string, unknown>)[key];
    const bv = (b as Record<string, unknown>)[key];
    out[key] = key in a && key in b ? (stableStringify(av) >= stableStringify(bv) ? av : bv) : key in a ? av : bv;
  }
  return out;
}

export function docEquals(a: SyncDoc, b: SyncDoc): boolean {
  return stableStringify(a) === stableStringify(b);
}
