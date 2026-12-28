// "Save files to a folder": copies a downloaded book's audio, and its EPUB when there is one, out of the app's own
// storage into a folder the listener picks, where any app can open them. The app plays only from its own copy, so
// nothing done to the saved files can break the book; afterwards it offers to remove that copy, as the two take twice
// the space. Android only.
import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { getDownloads, localUriFor } from './downloads';
import { bookKey, isComplete, usedBytes } from './downloads/state';
import { distinct, fileName, folderName, safeName } from './downloads/save-names';
import { displayAuthor, displayTitle } from './book-name';
import { pickEpub } from './quiz';
import { savedEpubFile } from './readalong/source';
import { copyInto } from './surround';
import { getApiKey, loadQuizEbooks, loadReadalongEffective, type BookMeta } from './storage';
import { isReady, type TBTorrent } from './torbox';
import { debridName, findInAccount, getStreamUrl, listTorrents, listWebDownloads } from './debrid';

export type Saved = { folder: string; audio: number; epubs: number; /** Why an EPUB that exists was not saved. */ epubError?: string };

let busy = false;

/** Whether the book's menu offers it: everything is on this device. */
export function canSaveFiles(hash: string | undefined): boolean {
  const rec = hash ? getDownloads()[bookKey(hash)] : undefined;
  return Platform.OS === 'android' && !!rec && isComplete(rec);
}

/** `sure`: the one its read-along was made from. The others were found by where they are or by name. */
export type Epub = { name: string; hash: string; fileId: number; sure: boolean };

/**
 * The book's EPUBs: the one its read-along was built from, any inside the audiobook's own download, and one in TorBox
 * by the same name. Without a connection only the first can be told.
 */
export async function findEpubs(book: TBTorrent, title: string, author: string | undefined): Promise<Epub[]> {
  const out = new Map<string, Epub>();
  const add = (hash: string, fileId: number, name?: string, sure = false) => {
    const key = `${hash.toLowerCase()}:${fileId}`;
    if (!out.has(key)) out.set(key, { hash: hash.toLowerCase(), fileId, sure, name: name ? fileName(name, title) : `${safeName(title)}.epub` });
  };
  const token = await getApiKey();
  const [torrents, web] = token
    ? await Promise.all([listTorrents(token), listWebDownloads(token)].map((l) => l.catch(() => [] as TBTorrent[]))) : [[], []];
  const all = [...torrents, ...web];
  const nameOf = (hash: string, id: number) =>
    all.find((t) => t.hash?.toLowerCase() === hash.toLowerCase())?.files?.find((f) => f.id === id)?.name;

  const record = await loadReadalongEffective(book.hash);
  if (record?.epub.hash) add(record.epub.hash, record.epub.fileId, nameOf(record.epub.hash, record.epub.fileId), true);
  const own = all.find((t) => t.hash?.toLowerCase() === book.hash.toLowerCase()) ?? book;
  for (const f of own.files ?? []) if (/\.epub$/i.test(f.name)) add(book.hash, f.id, f.name);
  for (const [key, e] of Object.entries(await loadQuizEbooks())) {
    if (key.startsWith(`${book.hash.toLowerCase()}|`)) add(e.hash, e.fileId, nameOf(e.hash, e.fileId));
  }
  if (!out.size) {
    for (const t of all.filter(isReady)) {
      const e = pickEpub(t, title, author);
      if (e) { add(e.hash, e.fileId, nameOf(e.hash, e.fileId)); break; }
    }
  }
  return [...out.values()];
}

/** The EPUB as a file to copy from: the read-along's own copy, else a fresh download the caller deletes. */
async function epubToCopy(book: TBTorrent, e: Epub): Promise<{ file: File; temporary: boolean }> {
  const saved = await savedEpubFile(book.hash.toLowerCase(), e.hash, e.fileId);
  if (saved) return { file: saved, temporary: false };
  const token = await getApiKey();
  const torrent = token && await findInAccount(token, e.hash);
  if (!token || !torrent) throw new Error(`it is no longer in your ${debridName()}`);
  const temp = new File(Paths.cache, `save-${Date.now()}-${e.fileId}.epub`);
  await File.downloadFileAsync(await getStreamUrl(token, torrent.id, e.fileId), temp, { idempotent: true });
  return { file: temp, temporary: true };
}

/**
 * Asks for a folder and copies the book into a new one inside it. Null when no folder was picked. `onStart` fires once
 * the copying begins. When the audio cannot all be copied, what was copied is removed again and it throws.
 */
export async function saveBookFiles(book: TBTorrent, meta: BookMeta, onStart: (folder: string) => void): Promise<Saved | null> {
  if (busy) throw new Error('Another book is still being saved');
  const rec = getDownloads()[bookKey(book.hash)];
  if (!rec || !isComplete(rec)) throw new Error('Download the book first');
  busy = true;
  try {
    let picked: Directory;
    try { picked = await Directory.pickDirectoryAsync(); } catch (e: any) {
      if (/cancel/i.test(`${e?.code} ${e?.message}`)) return null;
      throw new Error('Couldn’t open the folder picker on this device');
    }
    const title = displayTitle(book.name, meta);
    const author = displayAuthor(book.name, meta);
    const folder = folderName(title, author);
    onStart(folder);
    const epubs = await findEpubs(book, title, author);
    const names = distinct([...rec.files.map((f) => fileName(f.name)), ...epubs.map((e) => e.name)]);
    const dir = picked.createDirectory(folder);
    // The plain type keeps Android from adding an ending of its own to a name.
    const made: File[] = [];
    const put = async (from: File, name: string) => {
      const to = dir.createFile(name, 'application/octet-stream');
      made.push(to);
      try {
        const size = from.size;
        if (await copyInto(from.uri, to.uri) !== size) throw new Error('a file wasn’t copied completely');
      } catch (e) {
        try { to.delete(); } catch { /* never got there */ }
        const at = made.indexOf(to);
        if (at >= 0) made.splice(at, 1);
        throw e;
      }
    };
    try {
      for (const [i, f] of rec.files.entries()) {
        const uri = localUriFor(rec.hash, f.id);
        if (!uri) throw new Error('part of the download is missing');
        await put(new File(uri), names[i]);
      }
    } catch (e: any) {
      // Only what was put there now: some folders come from an app that hands back one that already existed.
      for (const f of made) try { f.delete(); } catch { /* never got there */ }
      try { if (!dir.list().length) dir.delete(); } catch { /* the folder may be gone */ }
      throw new Error(`Couldn’t save the book: ${e?.message ?? e}`);
    }
    const out: Saved = { folder, audio: rec.files.length, epubs: 0 };
    for (const [i, e] of epubs.entries()) {
      let from: { file: File; temporary: boolean } | null = null;
      try {
        from = await epubToCopy(book, e);
        await put(from.file, names[rec.files.length + i]);
        out.epubs++;
      } catch (err: any) {
        out.epubError = err?.message ?? String(err);
      } finally {
        if (from?.temporary) try { from.file.delete(); } catch { /* ignore */ }
      }
    }
    return out;
  } finally {
    busy = false;
  }
}

/**
 * The bytes freed by removing the app's own copy of a book just saved, or 0 when that must not be offered: the copy is
 * gone or no longer whole, or the account couldn't be asked or no longer has the book, which then couldn't be played.
 */
export async function removableCopy(hash: string): Promise<number> {
  const token = await getApiKey();
  const there = token ? await findInAccount(token, hash).catch(() => undefined) : undefined;
  if (!there || !isReady(there) || !canSaveFiles(hash)) return 0;
  return usedBytes(getDownloads()[bookKey(hash)]);
}

export function savedText(s: Saved): string {
  const what = s.epubs ? `audio and ${s.epubs === 1 ? 'the EPUB' : `${s.epubs} EPUBs`}` : 'audio';
  return `Saved the ${what} in “${s.folder}”${s.epubError ? `. An EPUB couldn’t be saved: ${s.epubError}` : ''}`;
}
