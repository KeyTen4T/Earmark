// The pure half of offline downloads: the queue, the per-file state machine and the "is this file
// done / which files still need downloading" decisions. Deliberately free of React Native, Expo and
// storage imports so the Node test runner (test/downloads.test.ts) can exercise it directly, and so
// the file-system/network half in ./index.ts stays a thin driver around it.

import { distinct, fileName, folderName } from './save-names';

export type FileStatus = 'pending' | 'downloading' | 'done' | 'failed';
export type BookStatus = 'queued' | 'downloading' | 'paused' | 'failed' | 'complete';

export type DownloadFile = {
  id: number;
  name: string;
  size: number;
  /** TorBox's mime type, kept so a reconstructed offline book still recognizes the chapter. */
  mimetype?: string;
  status: FileStatus;
  /** Bytes written so far, for the progress indicator. */
  received: number;
  /** Bytes of its unfinished download known to be on the disk for good: where it goes on after a stop or a restart. */
  kept?: number;
  /** Failed attempts for this file; reset on manual resume or success. */
  attempts: number;
  error?: string;
  /** Its name in the book's folder in the shared folder. Without one the file is in the app's own storage. */
  saved?: string;
};

export type DownloadBook = {
  /** TorBox torrent id, needed to request fresh stream links. */
  id: number;
  /** Info hash, lowercased. Also the on-disk folder name. */
  hash: string;
  name: string;
  /** Audio files in chapter order. */
  files: DownloadFile[];
  status: BookStatus;
  error?: string;
  /** The book's folder in the shared folder (./shared-folder), once anything of it is there. */
  folder?: string;
  /** "Download anyway": this one may use mobile data. */
  anyNetwork?: boolean;
  /** Insertion time, so the queue stays FIFO. */
  added: number;
  updated: number;
};

/** The persisted document, keyed by lowercased info hash. */
export type Downloads = Record<string, DownloadBook>;

/** How many times one file is retried before the whole book is marked failed. */
export const MAX_FILE_ATTEMPTS = 3;

/** Backoff before each retry, indexed by the attempt that just failed. */
export const BACKOFF_MS = [2_000, 5_000, 10_000];

/** Kept free on top of a book's remaining bytes before a download may start. */
export const DISK_MARGIN_BYTES = 200 * 1024 * 1024;

/**
 * Whether a download may proceed. Unknown free space (null) is never blocked: we cannot know, and a
 * full disk is exactly 0, which must fail. Otherwise the needed bytes plus the margin must fit.
 */
export function enoughSpace(free: number | null, needed: number, margin: number): boolean {
  return free === null || free >= needed + margin;
}

export const bookKey = (hash: string) => hash.toLowerCase();

export function backoffMs(attempt: number): number {
  const i = Math.min(Math.max(attempt, 1), BACKOFF_MS.length) - 1;
  return BACKOFF_MS[i];
}

/** A fresh, queued record for a book, every file pending. */
export function createBook(
  input: { id: number; hash: string; name: string; files: { id: number; name: string; size: number; mimetype?: string }[] },
  now = Date.now(),
): DownloadBook {
  return {
    id: input.id,
    hash: bookKey(input.hash),
    name: input.name,
    files: input.files.map((f) => ({ id: f.id, name: f.name, size: f.size, mimetype: f.mimetype, status: 'pending' as const, received: 0, attempts: 0 })),
    status: 'queued',
    added: now,
    updated: now,
  };
}

export function get(downloads: Downloads, hash: string): DownloadBook | undefined {
  return downloads[bookKey(hash)];
}

export function upsert(downloads: Downloads, book: DownloadBook): Downloads {
  return { ...downloads, [book.hash]: book };
}

/** A book removed from TorBox and added again has a new number there; links are asked for by it. Same object when nothing changed. */
export function takeIds(downloads: Downloads, books: { id: number; hash?: string }[]): Downloads {
  let next = downloads;
  for (const { id, hash } of books) {
    const have = hash ? next[bookKey(hash)] : undefined;
    if (have && have.id !== id) next = upsert(next, { ...have, id });
  }
  return next;
}

/**
 * A record for a book whose files are on the disk but which fell off the list, or null when none of them is whole.
 * It waits as paused if some are missing: nothing starts downloading by itself.
 */
export function adopt(fresh: DownloadBook, onDisk: Record<number, number>, now = Date.now()): DownloadBook | null {
  const book = verifyFiles({ ...fresh, status: 'paused' }, onDisk, now);
  return book.files.some((f) => f.status === 'done') ? book : null;
}

export function remove(downloads: Downloads, hash: string): Downloads {
  const key = bookKey(hash);
  if (!(key in downloads)) return downloads;
  const next = { ...downloads };
  delete next[key];
  return next;
}

// ---- The shared folder ----

/** What a book's folder holds, kept in the app's own storage too, so its files are found if the list is lost. */
export type SharedNote = { folder: string; names: Record<number, string> };

/**
 * Signs that mean something in a file's address are left out, as not everything that reads one undoes them. The rest
 * here expo-file-system leaves as they are in an address, and Android then refuses the file.
 */
const plain = (name: string) => name.replace(/[[{]/g, '(').replace(/[\]}]/g, ')').replace(/[%#^`]+/g, ' ');

/** The folder a book has, unless it has no finished file and a name Android refuses: then it is to get another. */
export const keptFolder = (book: DownloadBook): string | undefined =>
  book.folder && (plain(book.folder) === book.folder || book.files.some((f) => f.status === 'done' && f.saved)) ? book.folder : undefined;

/** A readable folder name that no other book has; `exists` says what else is there. */
export function sharedFolderName(title: string, author: string | undefined, downloads: Downloads, exists: (name: string) => boolean): string {
  const taken = new Set(Object.values(downloads).map((b) => b.folder?.toLowerCase()));
  const base = folderName(plain(title), author && plain(author));
  let out = base;
  for (let n = 2; taken.has(out.toLowerCase()) || exists(out); n++) out = `${base} (${n})`;
  return out;
}

/**
 * The name of every file of the book in its folder: always the same for the same book. Discs that each begin at "01"
 * are numbered through, as other players go by the names. A file that has a
 * place keeps it, or a later version naming files differently would lose sight of it. Not one that isn't there yet
 * under a name Android refuses (`plain`), which 1.3.58 and 1.3.59 gave: it could never be put there.
 */
export function sharedNames(book: DownloadBook): Record<number, string> {
  const own = book.files.map((f) => fileName(plain(f.name)));
  const alike = new Set(own.map((n) => n.toLowerCase())).size < own.length;
  const digits = Math.max(2, String(own.length).length);
  const names = distinct(alike ? own.map((n, i) => fileName(`${String(i + 1).padStart(digits, '0')} - ${n}`)) : own);
  return Object.fromEntries(book.files.map((f, i) => [f.id, f.saved && (f.status === 'done' || plain(f.saved) === f.saved) ? f.saved : names[i]]));
}

/** Says where a file is or will be: under `name` in the shared folder, or, without one, in the app's own storage. */
export function placeFile(book: DownloadBook, fileId: number, name: string | undefined): DownloadBook {
  return { ...book, files: book.files.map((f) => (f.id === fileId ? { ...f, saved: name } : f)) };
}

/** Finished files still in the app's own storage, smallest first: each one moved makes room for the next. */
export function filesToMove(downloads: Downloads): { hash: string; id: number; size: number }[] {
  return Object.values(downloads)
    .flatMap((b) => b.files.filter((f) => f.status === 'done' && !f.saved).map((f) => ({ hash: b.hash, id: f.id, size: f.size })))
    .sort((a, b) => a.size - b.size);
}

// ---- Queries ----

export function usedBytes(book: DownloadBook): number {
  return book.files.reduce((n, f) => n + (f.status === 'done' ? f.size : 0), 0);
}

/** Bytes still to fetch: every file that is not finished, less what is kept of it. */
export function remainingBytes(book: DownloadBook): number {
  return book.files.reduce((n, f) => n + (f.status === 'done' ? 0 : Math.max(0, f.size - (f.kept ?? 0))), 0);
}

export function progressFraction(book: DownloadBook): number {
  const total = book.files.reduce((n, f) => n + f.size, 0);
  if (total <= 0) return 1;
  const got = book.files.reduce((n, f) => n + (f.status === 'done' ? f.size : Math.min(Math.max(f.received, 0), f.size)), 0);
  return Math.min(1, got / total);
}

export function isComplete(book: DownloadBook): boolean {
  return book.files.length > 0 && book.files.every((f) => f.status === 'done');
}

/** A file is done only when the bytes on disk match TorBox exactly. */
export function sizeMatches(file: DownloadFile, actualBytes: number): boolean {
  return actualBytes === file.size;
}

export function isChapterDownloaded(book: DownloadBook | undefined, fileId: number): boolean {
  return !!book?.files.some((f) => f.id === fileId && f.status === 'done');
}

/** Local playback when the chapter is finished; otherwise it must be streamed. */
export function chapterSource(book: DownloadBook | undefined, fileId: number): 'local' | 'stream' {
  return isChapterDownloaded(book, fileId) ? 'local' : 'stream';
}

/** The next file to fetch: the first one not finished, in chapter order. */
export function currentFile(book: DownloadBook): DownloadFile | undefined {
  return book.files.find((f) => f.status !== 'done');
}

export function activeBook(downloads: Downloads): DownloadBook | undefined {
  return Object.values(downloads).find((b) => b.status === 'downloading');
}

/** What the phone is on: `wifi` and `online` are null when that cannot be told, which never holds a download back. */
export type Net = { wifiOnly: boolean; wifi: boolean | null; online?: boolean | null };

/** Whether the setting lets the book use the network the phone is on, if any. */
const mayUse = (book: DownloadBook, net: Net): boolean => !net.wifiOnly || net.wifi !== false || !!book.anyNetwork;

export const mayDownload = (book: DownloadBook, net: Net): boolean => net.online !== false && mayUse(book, net);

/** Why a queued book does not start: 'wifi' is the one mobile data would solve. Null when it is only its turn it waits for. */
export function waitsFor(book: DownloadBook | undefined, net: Net): 'wifi' | 'connection' | null {
  if (book?.status !== 'queued') return null;
  return !mayUse(book, net) ? 'wifi' : net.online === false ? 'connection' : null;
}

/**
 * What the downloads ask of Android: to be kept running, to be started again once there is a network (`any`, or Wi-Fi
 * only), or nothing.
 */
export function wanted(downloads: Downloads, net: Net): { need: 'run' | 'wait' | 'none'; any: boolean } {
  const open = Object.values(downloads).filter((b) => b.status === 'downloading' || b.status === 'queued');
  const need = !open.length ? 'none' : activeBook(downloads) || nextQueued(downloads, net) ? 'run' : 'wait';
  return { need, any: open.length > 0 && (!net.wifiOnly || open.some((b) => b.anyNetwork)) };
}

/** One book downloads at a time: the oldest queued record that may use this network goes next. */
export function nextQueued(downloads: Downloads, net: Net = { wifiOnly: false, wifi: null }): DownloadBook | undefined {
  return Object.values(downloads)
    .filter((b) => b.status === 'queued' && mayDownload(b, net))
    .sort((a, b) => a.added - b.added || a.id - b.id)[0];
}

export function totalBytes(downloads: Downloads): number {
  return Object.values(downloads).reduce((n, b) => n + usedBytes(b), 0);
}

// ---- Transitions ----

export function setBookStatus(book: DownloadBook, status: BookStatus, error?: string, now = Date.now()): DownloadBook {
  return { ...book, status, error: status === 'failed' ? error : undefined, updated: now };
}

export function start(book: DownloadBook, now = Date.now()): DownloadBook {
  return { ...book, status: 'downloading', error: undefined, updated: now };
}

/** Its network went away: back in the queue, where it waits for one without counting as a failed attempt. */
export function hold(book: DownloadBook, now = Date.now()): DownloadBook {
  return { ...pause(book, now), status: 'queued', anyNetwork: book.anyNetwork };
}

/** Manual pause: the in-flight file goes back to pending and waits for a resume. */
export function pause(book: DownloadBook, now = Date.now()): DownloadBook {
  return {
    ...book,
    status: 'paused',
    anyNetwork: undefined, // resuming later, maybe elsewhere, asks again
    files: book.files.map((f) => (f.status === 'downloading' ? { ...f, status: 'pending' as const, received: f.kept ?? 0 } : f)),
    updated: now,
  };
}

/** Manual resume: finished files are kept, anything failed or interrupted is retried. */
export function resume(book: DownloadBook, now = Date.now()): DownloadBook {
  const files = book.files.map((f) =>
    f.status === 'failed' || f.status === 'downloading'
      ? { ...f, status: 'pending' as const, received: f.kept ?? 0, attempts: 0, error: undefined }
      : f);
  const complete = files.length > 0 && files.every((f) => f.status === 'done');
  return { ...book, files, status: complete ? 'complete' : 'queued', error: undefined, updated: now };
}

export function beginFile(book: DownloadBook, fileId: number, now = Date.now()): DownloadBook {
  return {
    ...book,
    files: book.files.map((f) => (f.id === fileId ? { ...f, status: 'downloading' as const, received: f.kept ?? 0, error: undefined } : f)),
    updated: now,
  };
}

export function recordBytes(book: DownloadBook, fileId: number, received: number): DownloadBook {
  return {
    ...book,
    files: book.files.map((f) => (f.id === fileId && f.status === 'downloading' ? { ...f, received: Math.max(0, received) } : f)),
  };
}

/** Notes how much of an unfinished file is on the disk for good; 0 when it has to begin again. */
export function keepBytes(book: DownloadBook, fileId: number, kept: number): DownloadBook {
  return {
    ...book,
    files: book.files.map((f) => (f.id !== fileId || f.status === 'done' ? f
      : { ...f, kept: kept || undefined, received: f.status === 'downloading' ? f.received : kept })),
  };
}

/**
 * Where an unfinished file goes on, given the size of what is on the disk (null when nothing is). Past `kept` the bytes
 * may never have reached the disk, as after a power cut, so they are fetched again. 0 is from the start.
 */
export function resumeAt(file: DownloadFile, onDisk: number | null): number {
  const at = Math.min(file.kept ?? 0, onDisk ?? 0);
  return at > 0 && at <= file.size ? at : 0;
}

/** Marks a file finished. Callers must have checked sizeMatches first (or use settleFile). */
export function completeFile(book: DownloadBook, fileId: number, now = Date.now()): DownloadBook {
  const files = book.files.map((f) =>
    f.id === fileId ? { ...f, status: 'done' as const, received: f.size, kept: undefined, attempts: 0, error: undefined } : f);
  const complete = files.length > 0 && files.every((f) => f.status === 'done');
  return { ...book, files, status: complete ? 'complete' : book.status, error: complete ? undefined : book.error, updated: now };
}

/** An attempt that got this much further is no sign that the next one will fail. */
export const GAIN_BYTES = 1024 * 1024;

/**
 * Records a failed attempt; after MAX_FILE_ATTEMPTS the whole book is failed. The count starts over when the attempt
 * `gained` ground: a long download on a poor connection breaks off many times and still gets there.
 */
export function failFile(book: DownloadBook, fileId: number, error: string, now = Date.now(), gained = 0): DownloadBook {
  const files = book.files.map((f) => (f.id === fileId ? { ...f, attempts: gained >= GAIN_BYTES ? 1 : f.attempts + 1, error } : f));
  const f = files.find((x) => x.id === fileId);
  const capped = !!f && f.attempts >= MAX_FILE_ATTEMPTS;
  return {
    ...book,
    files: files.map((x) => (x.id === fileId ? { ...x, status: (capped ? 'failed' : 'pending') as FileStatus } : x)),
    status: capped ? 'failed' : book.status,
    error: capped ? error : book.error,
    updated: now,
  };
}

/** A finished transfer whose on-disk size is wrong counts as a failure, not a done file. */
export function settleFile(book: DownloadBook, fileId: number, actualBytes: number, now = Date.now()): DownloadBook {
  const f = book.files.find((x) => x.id === fileId);
  if (!f) return book;
  if (sizeMatches(f, actualBytes)) return completeFile(book, fileId, now);
  return failFile(keepBytes(book, fileId, 0), fileId, 'Downloaded file didn’t match its expected size', now);
}

/** Settles a file into a paused or queued record without resuming it; a finished book still completes. */
export function settleStoppedFile(book: DownloadBook, fileId: number, actualBytes: number, now = Date.now()): DownloadBook {
  const next = settleFile(book, fileId, actualBytes, now);
  return next.status === 'complete' ? next : { ...next, status: book.status };
}

/** Reconciles a record with what is actually on disk; anything short is queued to download again. */
export function verifyFiles(book: DownloadBook, onDisk: Record<number, number>, now = Date.now()): DownloadBook {
  const files = book.files.map((f) => {
    if (sizeMatches(f, onDisk[f.id] ?? -1)) {
      return { ...f, status: 'done' as const, received: f.size, kept: undefined, attempts: 0, error: undefined };
    }
    if (f.status === 'done') return { ...f, status: 'pending' as const, received: 0, kept: undefined, error: undefined };
    return f;
  });
  const complete = files.length > 0 && files.every((f) => f.status === 'done');
  let status = book.status;
  if (complete) status = 'complete';
  else if (status === 'complete') status = 'paused'; // files vanished under a finished book
  return { ...book, files, status, updated: now };
}

/** A local file failed to play: forget it so it is fetched again, without auto-starting. */
export function markForRedownload(book: DownloadBook, fileId: number, now = Date.now()): DownloadBook {
  const files = book.files.map((f) =>
    f.id === fileId ? { ...f, status: 'pending' as const, received: 0, kept: undefined, attempts: 0, error: undefined } : f);
  return {
    ...book,
    files,
    status: book.status === 'complete' ? 'paused' : book.status,
    error: undefined,
    updated: now,
  };
}

/**
 * On launch, a book left mid-download is no longer running. It shows as paused unless it was the one
 * actively downloading when the app closed, in which case its hash is returned so the caller may
 * resume it. Queued books that were never started are never auto-started.
 */
export function reconcileAfterRestart(downloads: Downloads, now = Date.now()): { downloads: Downloads; resume: string[] } {
  const resume: string[] = [];
  const out: Downloads = {};
  for (const book of Object.values(downloads)) {
    if (book.status === 'downloading') {
      resume.push(book.hash);
      out[book.hash] = {
        ...book,
        status: 'paused',
        files: book.files.map((f) => (f.status === 'downloading' ? { ...f, status: 'pending' as const, received: f.kept ?? 0 } : f)),
        updated: now,
      };
    } else {
      out[book.hash] = book;
    }
  }
  return { downloads: out, resume };
}

/** File extension for the on-disk name, e.g. ".m4b". Falls back to ".bin". */
export function fileExt(name: string): string {
  const m = /\.([a-z0-9]{1,8})$/i.exec(name);
  return m ? `.${m[1].toLowerCase()}` : '.bin';
}
