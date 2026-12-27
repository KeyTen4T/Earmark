// Where the read-along view gets its book text: the EPUB bytes live on disk (desktop: saved by the
// Electron shell; Android: cached under Paths.document), never in the synced record. This module is
// the thin platform glue around that; the parse-and-check step is pure (`paragraphSource`) so it can
// be tested directly.
//
// Platform-only modules (react-native, expo-file-system, storage, torbox) are imported lazily inside
// the functions, so this file stays importable by the Node test runner for its pure helpers.

import { wordIndexSteps, type ReadalongRecord } from './anchors';
import { atOnce, inSlices } from '../slices';
import { epubSteps, paragraphsSha1Steps } from './epub';
import { readalongBridge } from './desktop';
import { largestEpub } from './scope';
import type { TBTorrent, TBFile } from '../torbox';
import { debridName } from '../debrid';

/** A read-along's paragraph list, plus the word -> paragraph map and whether the EPUB still matches. */
export type ParagraphSource = {
  paragraphs: string[];
  wordToPara: Int32Array;
  sha1Ok: boolean;
};

/** Session cache, keyed by audio hash + the record's paragraph hash (a rebuild invalidates it). */
const cache = new Map<string, ParagraphSource>();

/**
 * Parses EPUB bytes into the view's source, and checks that the text still matches the record's
 * `paragraphsSha1`. Pure. An empty recorded hash (older records) is treated as a match, so no
 * spurious warning is shown.
 */
export function paragraphSource(bytes: Uint8Array, expectedSha1: string): ParagraphSource {
  return atOnce(sourceSteps(bytes, expectedSha1)).source;
}

/** The same without holding up the screen: a whole novel takes a phone a good moment. */
const parseParagraphSource = (bytes: Uint8Array, expectedSha1: string) => inSlices(sourceSteps(bytes, expectedSha1));

/** Parses once, keeping the computed hash too so an old copy can be checked without re-parsing it. */
function* sourceSteps(bytes: Uint8Array, expectedSha1: string): Generator<void, { source: ParagraphSource; actualSha1: string }> {
  let paragraphs: string[];
  try {
    paragraphs = (yield* epubSteps(bytes)).paragraphs;
  } catch (e) {
    throw new Error(`Couldn't read the EPUB: ${e instanceof Error ? e.message : String(e)}`);
  }
  const actualSha1 = yield* paragraphsSha1Steps(paragraphs);
  return {
    source: {
      paragraphs,
      wordToPara: yield* wordIndexSteps(paragraphs),
      sha1Ok: !expectedSha1 || actualSha1 === expectedSha1,
    },
    actualSha1,
  };
}

/** An EPUB small enough to read into memory on a phone. */
export function isUsableEpub(file: { name: string; size?: number }): boolean {
  return /\.epub$/i.test(file.name) && (file.size ?? 0) <= MAX_EPUB_BYTES;
}
const MAX_EPUB_BYTES = 50 * 1024 * 1024;

/** The TorBox torrent the record's EPUB came from, by info-hash. Pure. */
export function findEpubTorrent(torrents: TBTorrent[], hash: string): TBTorrent | undefined {
  const want = hash.trim().toLowerCase();
  if (!want) return undefined;
  return torrents.find((t) => t.hash?.toLowerCase() === want);
}

/** Reads the TorBox API key, with a message the read-along view can show. */
async function requireToken(): Promise<string> {
  const { getApiKey } = await import('../storage');
  const token = await getApiKey();
  if (!token) throw new Error(`Add your ${debridName()} API key in Settings to download the EPUB.`);
  return token;
}

/**
 * A direct download URL for the record's EPUB file. Throws a readable message when the torrent or
 * file is no longer in the account (the old read-along's EPUB torrent may have been removed).
 */
async function epubUrl(record: ReadalongRecord): Promise<string> {
  const token = await requireToken();
  const { listTorrents, getStreamUrl } = await import('../debrid');
  const torrent = findEpubTorrent(await listTorrents(token), record.epub.hash);
  if (!torrent) throw new Error(`The EPUB is no longer in your ${debridName()}. Rebuild the read-along on the desktop.`);
  const files = torrent.files ?? [];
  const file = files.find((f) => f.id === record.epub.fileId) ?? largestEpub(files);
  if (!file) throw new Error(`The EPUB file is missing from ${debridName()}. Rebuild the read-along on the desktop.`);
  // Never pull anything else into memory: read-alongs saved by 1.3.0-beta.1 pointed at the
  // audiobook torrent, whose file 0 is a whole audiobook.
  if (!isUsableEpub(file)) throw new Error('This read-along points at the wrong file. Rebuild it on the desktop.');
  return getStreamUrl(token, torrent.id, file.id);
}

async function loadDesktop(audioHash: string, record: ReadalongRecord, onDownload?: () => void): Promise<ParagraphSource> {
  const bridge = readalongBridge();
  if (!bridge) throw new Error('Read-along viewing is only available on the desktop app and on Android.');
  const saved = await bridge.readEpub(audioHash);
  if (saved && saved.length) return (await parseParagraphSource(saved, record.epub.paragraphsSha1)).source;
  onDownload?.();
  return (await parseParagraphSource(await bridge.fetchEpub(await epubUrl(record), audioHash), record.epub.paragraphsSha1)).source;
}

async function loadAndroid(audioHash: string, record: ReadalongRecord, onDownload?: () => void): Promise<ParagraphSource> {
  const want = epubSource(record.epub.hash, record.epub.fileId);
  const sha1 = record.epub.paragraphsSha1;
  const saved = await savedEpub(audioHash);
  // Parse a saved copy at most once: the same text answers the hash check and is then shown.
  let savedParsed: { source: ParagraphSource; actualSha1: string } | null = null;
  let savedError: unknown = null;
  let parseFailed = false;
  const parseSaved = async () => {
    if (savedParsed) return savedParsed;
    if (!saved || parseFailed) return null;
    try {
      savedParsed = await parseParagraphSource(saved.bytes, sha1);
    } catch (e) {
      parseFailed = true;
      savedError = e;
    }
    return savedParsed;
  };
  if (saved) {
    // The text is only needed when the note does not settle it, but then before the check, which can't wait.
    const parsed = saved.source !== want && sha1 ? await parseSaved() : null;
    const check = checkSavedCopy(saved.source, want, sha1, () => parsed?.actualSha1 ?? null);
    if (check.fits) {
      const parsed = await parseSaved();
      if (!parsed) throw savedError;
      if (check.writeNote) await writeSavedEpubNote(audioHash, want);
      return parsed.source;
    }
  }
  let bytes: Uint8Array;
  try {
    bytes = await downloadAndroid(() => epubUrl(record), audioHash, want, onDownload);
  } catch (e) {
    // The view says when the text does not match the read-along, which is better than nothing offline.
    if (saved && sha1) {
      const parsed = await parseSaved();
      if (parsed) return parsed.source;
      throw savedError;
    }
    throw e;
  }
  return (await parseParagraphSource(bytes, sha1)).source;
}

/** Names the EPUB a saved copy came from. Pure. */
export const epubSource = (hash: string, fileId: number): string => `${hash.trim().toLowerCase()}:${fileId}`;

/**
 * Whether the copy saved for an audiobook is the EPUB its read-along was built from, and whether its
 * missing note may be written now. A build for another EPUB replaces the copy, and one saved before
 * 1.3.47 does not say where it came from: its text decides then. Only a note-less copy matched by a
 * non-empty recorded hash earns a note. Pure.
 */
export function checkSavedCopy(
  source: string | null,
  want: string,
  sha1: string,
  actualSha1: () => string | null,
): { fits: boolean; writeNote: boolean } {
  if (source === want) return { fits: true, writeNote: false };
  if (!sha1) return { fits: source === null, writeNote: false }; // nothing to compare with: trust an old copy, as before
  const fits = actualSha1() === sha1;
  return { fits, writeNote: fits && source === null };
}

/** Whether the copy saved for an audiobook fits its read-along. Pure. */
export function savedFits(source: string | null, want: string, sha1: string, actualSha1: () => string | null): boolean {
  return checkSavedCopy(source, want, sha1, actualSha1).fits;
}

/**
 * Downloads an EPUB's bytes to the device, reusing the phone's on-disk cache (or the desktop
 * bridge). `audioHash` names the cached file so a later reading view finds the same copy.
 */
export async function fetchEpubBytes(
  torrent: TBTorrent,
  file: TBFile,
  audioHash: string,
  onDownload?: () => void,
): Promise<Uint8Array> {
  const { getApiKey } = await import('../storage');
  const token = await getApiKey();
  if (!token) throw new Error(`Add your ${debridName()} API key in Settings to download the EPUB.`);
  const { getStreamUrl } = await import('../debrid');
  const url = () => getStreamUrl(token, torrent.id, file.id);

  const bridge = readalongBridge();
  if (bridge) {
    const link = await url();
    onDownload?.();
    return bridge.fetchEpub(link, audioHash);
  }
  const { Platform } = await import('react-native');
  if (Platform.OS === 'android') {
    const want = epubSource(torrent.hash ?? '', file.id);
    const saved = await savedEpub(audioHash);
    return saved?.source === want ? saved.bytes : downloadAndroid(url, audioHash, want, onDownload);
  }
  throw new Error('Building on the server needs the Android app or the desktop app.');
}

/** Where the phone keeps an audiobook's EPUB, and beside it a note of which EPUB that is. */
async function epubFiles(audioHash: string) {
  const { Directory, File, Paths } = await import('expo-file-system');
  const dir = new Directory(Paths.document, 'readalong');
  return { File, dir, file: new File(dir, `${audioHash}.epub`), note: new File(dir, `${audioHash}.epub.source`) };
}

/** Names the EPUB a verified old copy came from; failure only costs a re-check on the next open. */
async function writeSavedEpubNote(audioHash: string, source: string): Promise<void> {
  try {
    const { note } = await epubFiles(audioHash);
    note.write(source);
  } catch { /* ignore */ }
}

async function savedEpub(audioHash: string): Promise<{ bytes: Uint8Array; source: string | null } | null> {
  const { file, note } = await epubFiles(audioHash);
  if (!file.exists) return null;
  // 1.3.0-beta.1 could save a whole audiobook here; drop anything too big to be the EPUB.
  if ((file.size ?? 0) > MAX_EPUB_BYTES) { file.delete(); return null; }
  return { bytes: await file.bytes(), source: note.exists ? (await note.text()).trim() : null };
}

/** The EPUB behind `loadParagraphs`, once that has put it on this device. */
export async function loadedEpub(audioHash: string): Promise<Uint8Array | null> {
  const { Platform } = await import('react-native');
  if (Platform.OS === 'android') return (await savedEpub(audioHash))?.bytes ?? null;
  return (await readalongBridge()?.readEpub(audioHash)) ?? null;
}

/** The phone's copy of an audiobook's EPUB as a file, when it is known to be this one. */
export async function savedEpubFile(audioHash: string, hash: string, fileId: number) {
  const { file, note } = await epubFiles(audioHash);
  return file.exists && note.exists && (await note.text()).trim() === epubSource(hash, fileId) ? file : null;
}

/** Downloads an EPUB into the app's read-along folder and returns its bytes. Throws a readable error. */
async function downloadAndroid(url: () => Promise<string>, audioHash: string, source: string, onDownload?: () => void): Promise<Uint8Array> {
  const { File, dir, file, note } = await epubFiles(audioHash);
  const link = await url();
  if (!dir.exists) dir.create({ intermediates: true });
  onDownload?.();
  const temp = new File(dir, `${audioHash}.epub.part`);
  if (temp.exists) temp.delete();
  try {
    await File.downloadFileAsync(link, temp, { idempotent: true });
    if ((temp.size ?? 0) > MAX_EPUB_BYTES) throw new Error('the file is too large to be the EPUB');
    // The note goes first and comes back last: a copy without one is never taken for an EPUB it is not.
    if (note.exists) note.delete();
    if (file.exists) file.delete();
    await temp.move(file, { overwrite: true });
    note.write(source);
  } catch (e) {
    try { if (temp.exists) temp.delete(); } catch { /* ignore */ }
    throw new Error(`Couldn't download the EPUB: ${e instanceof Error ? e.message : String(e)}`);
  }
  return new File(dir, `${audioHash}.epub`).bytes();
}

/**
 * The paragraphs for `audioHash`, downloading and parsing the EPUB the first time. `onDownload` fires
 * just before a download starts, so the view can say "Downloading the EPUB…". Cached per hash for
 * the session. Throws a readable error when the EPUB can't be found or read.
 */
export async function loadParagraphs(
  audioHash: string,
  record: ReadalongRecord,
  onDownload?: () => void,
): Promise<ParagraphSource> {
  const key = `${audioHash.toLowerCase()}|${record.epub.paragraphsSha1}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const { Platform } = await import('react-native');
  const source = Platform.OS === 'android'
    ? await loadAndroid(audioHash, record, onDownload)
    : await loadDesktop(audioHash, record, onDownload);

  cache.set(key, source);
  return source;
}
